// Ce que le chargement utilise du produit : l'API réelle, appelée comme le fait l'écran, et les fonctions de compte.
// Aucune règle n'est contournée pour écrire un fait. Seules les heures d'enregistrement sont ensuite reculées
// (`at`), sinon tout l'historique fictif semblerait saisi à la minute du chargement.
import { openDatabase, withTenant, type Database } from '@nexttransit/database';
import { checkAntivirus } from '@nexttransit/evidence';
import type { AssignableRole, DeviceId, TenantId } from '@nexttransit/domain';
import { settings } from '@nexttransit/settings';
import {
  acceptInvitation,
  completeSignup,
  confirmSecondFactor,
  inviteMember,
  issueAccountToken,
  issueInvitationToken,
  login,
  readSession,
  secondFactorKey,
  startSecondFactor,
  type Session,
} from '@nexttransit/identity';
import { judgeMessages, receiveFlespiMessages } from '@nexttransit/telemetry';
import pg from 'pg';
import { createApp } from '../../apps/api/dist/app.js';
import type { ApiConfig } from '../../apps/api/dist/config.js';
import { runAlertEngine } from '../../apps/workers/dist/alerts.js';
import { assignDevice, setTenantMode } from '../telemetry-settings.ts';
import { fromBase32, hotp, stepAt } from '../../modules/identity/dist/second-factor.js';
import { timezone } from './calendar.ts';

export interface DemoTarget {
  api: ApiConfig;
  /** Connexion de nt_worker, qui seule pose le jeton d'une invitation. */
  workerDatabaseUrl: string;
  /** Superutilisateur de la base du poste, sur la base du produit : heures reculées et retrait. */
  adminDatabaseUrl: string;
  /** Attente de l'antivirus, avant de charger sans les fichiers ; trois minutes par défaut. */
  antivirusWaitSeconds?: number;
}

export interface NewTenant {
  name: string;
  admin: { email: string; displayName: string };
  members: { email: string; displayName: string; role: AssignableRole }[];
}

export interface OpenTenant {
  /** Envoie une requête au nom d'une personne du client, connue par son adresse. */
  call: <T = null>(email: string, method: 'GET' | 'POST', url: string, body?: unknown) => Promise<T>;
  /** Exécute `work`, puis recule à cette heure locale tout ce que la base a daté pendant ce temps. */
  at: <T>(moment: string, work: () => Promise<T>) => Promise<T>;
  /** Un passage du moteur d'alertes, comme le worker en fait toutes les quelques minutes. */
  watch: () => Promise<void>;
  /** Les boîtiers GPS : ce que l'exploitant règle sur le serveur, et des messages reçus comme s'ils venaient de Flespi. */
  gps: {
    /** Déclare le client fictif, et lui ouvre les positions d'essai. */
    open: () => Promise<void>;
    assign: (ident: string) => Promise<string>;
    /** Heure de la mesure en millisecondes, latitude et longitude. */
    receive: (deviceId: string, measures: readonly (readonly [at: number, place: readonly [number, number]])[]) => Promise<void>;
  };
  /** Pour que l'administrateur puisse se connecter : sa clé d'application d'authentification et ses codes de secours. */
  secondFactor: { secret: string; recoveryCodes: string[] };
}

export interface DemoSession {
  openTenant: (tenant: NewTenant, password: string) => Promise<OpenTenant>;
  /** Pourquoi aucun fichier ne peut se joindre ; `null` : tout est prêt. */
  filesFault: string | null;
  /** La réception des positions est éteinte sur ce serveur : aucune n'entrera. */
  gpsClosed: boolean;
  close: () => Promise<void>;
}

/** Schémas dont les heures d'enregistrement se reculent. Ni les journaux ni les accès : ils disent la vérité. */
const datedSchemas = ['org', 'assets', 'ingest', 'maintenance', 'commercial', 'decision', 'evidence', 'kpi', 'telemetry'];
/** Un réglage de l'exploitant se date de lui-même, et une position garde l'heure où elle est arrivée ici. */
const undated = ['telemetry.tenant_setting', 'telemetry.telemetry_inbox', 'telemetry.gps_position'];

/** Le temps que l'antivirus, au démarrage, charge ses signatures et va chercher les nouvelles. */
const antivirusWaitSeconds = 180;

const cookieName = '__Host-nexttransit';

function found<T>(what: string, value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error(`Démonstration : ${what}`);
  return value;
}

/**
 * Recule les heures posées par la base chez ce seul client. Les contraintes CHECK et UNIQUE restent vérifiées ; les
 * déclencheurs et les clés étrangères ne le sont pas, mais aucun identifiant ne change.
 */
async function backdate(admin: pg.Client, tenantId: TenantId, since: string, moment: string): Promise<void> {
  const { rows: tables } = await admin.query<{ name: string; columns: string[] }>(
    `SELECT format('%I.%I', c.table_schema, c.table_name) AS name,
       array_agg(quote_ident(c.column_name) ORDER BY c.ordinal_position)::text[] AS columns
     FROM information_schema.columns c
     JOIN information_schema.tables t USING (table_schema, table_name)
     WHERE c.table_schema = ANY($1) AND t.table_type = 'BASE TABLE' AND c.data_type = 'timestamp with time zone'
       -- Un délai se recule à part, en jours : il peut retomber sur l'heure du chargement sans en être une.
       AND NOT (c.table_schema = 'decision' AND c.column_name = 'due_at')
       AND format('%I.%I', c.table_schema, c.table_name) <> ALL($2)
       AND EXISTS (SELECT FROM information_schema.columns k
         WHERE k.table_schema = c.table_schema AND k.table_name = c.table_name AND k.column_name = 'tenant_id')
     GROUP BY 1`,
    [datedSchemas, undated],
  );
  await admin.query('BEGIN');
  try {
    // Sans les déclencheurs : ils refusent de réécrire un historique, et dateraient de nouveau à maintenant.
    await admin.query('SET LOCAL session_replication_role = replica');
    const { rows: [clock] } = await admin.query<{ now: string }>('SELECT clock_timestamp()::text AS now');
    const values = [tenantId, since, found('heure de la base absente', clock).now, moment, timezone];
    // Un dossier ouvert dans le passé avait son échéance à ce moment-là : elle recule d'autant de jours que l'ouverture.
    await admin.query(
      `UPDATE decision.control_case SET due_at = due_at
         - (($3::timestamptz AT TIME ZONE $5)::date - ($4::timestamp)::date) * interval '1 day'
       WHERE tenant_id = $1 AND opened_at BETWEEN $2::timestamptz AND $3::timestamptz`,
      values,
    );
    // De même, le délai d'une alerte. Critique, il se compte en heures : il suit l'heure de l'alerte, sinon une
    // démonstration chargée le matin le ferait finir avant qu'il commence.
    await admin.query(
      `UPDATE decision.alert SET due_at = CASE
           WHEN severity = 'CRITICAL' THEN ($4::timestamp AT TIME ZONE $5) + (due_at - raised_at)
           ELSE due_at - (($3::timestamptz AT TIME ZONE $5)::date - ($4::timestamp)::date) * interval '1 day' END
       WHERE tenant_id = $1 AND raised_at BETWEEN $2::timestamptz AND $3::timestamptz`,
      values,
    );
    // Et les jours fixés pour la suite d'une décision : sa revue et ses actions, le jour où quelqu'un les fixe.
    for (const [table, column, fixedAt] of [
      ['decision', 'review_on', 'decided_at'],
      ['outcome', 'next_review_on', 'reviewed_at'],
      ['action', 'due_on', 'planned_at'],
      ['action_event', 'due_on', `CASE WHEN kind = 'PLANNED' THEN at END`],
    ] as const) {
      await admin.query(
        `UPDATE decision.${table} SET ${column} = ${column} - (($3::timestamptz AT TIME ZONE $5)::date - ($4::timestamp)::date)
         WHERE tenant_id = $1 AND ${fixedAt} BETWEEN $2::timestamptz AND $3::timestamptz`,
        values,
      );
    }
    // Un entretien clos par un ordre a eu lieu le jour de la signature : la base a écrit celui du chargement.
    await admin.query(
      `UPDATE maintenance.service_baseline SET done_on = ($4::timestamp)::date
       WHERE tenant_id = $1 AND source = 'WORK_ORDER' AND created_at BETWEEN $2::timestamptz AND $3::timestamptz AND $5::text IS NOT NULL`,
      values,
    );
    await admin.query(
      `UPDATE maintenance.due_item SET done_on = ($4::timestamp)::date
       WHERE tenant_id = $1 AND completed_at BETWEEN $2::timestamptz AND $3::timestamptz AND $5::text IS NOT NULL`,
      values,
    );
    for (const { name, columns } of tables) {
      const isRecent = (column: string) => `${column} BETWEEN $2::timestamptz AND $3::timestamptz`;
      await admin.query(
        `UPDATE ${name} SET ${columns
          .map((column) => `${column} = CASE WHEN ${isRecent(column)} THEN $4::timestamp AT TIME ZONE $5 ELSE ${column} END`)
          .join(', ')} WHERE tenant_id = $1 AND (${columns.map(isRecent).join(' OR ')})`,
        values,
      );
    }
    await admin.query('COMMIT');
  } catch (error) {
    await admin.query('ROLLBACK');
    throw error;
  }
}

async function antivirusFault({ files }: ApiConfig, waitSeconds: number): Promise<string | null> {
  const deadline = Date.now() + waitSeconds * 1000;
  for (;;) {
    const fault = await checkAntivirus(files.antivirus).then(() => null, (error: unknown) => (error instanceof Error ? error.message : String(error)));
    if (fault === null || Date.now() >= deadline) return fault;
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}

export async function openDemoSession(target: DemoTarget): Promise<DemoSession> {
  const open = (url: string): Database =>
    openDatabase(url, {
      maxConnections: 2,
      onError: (error) => {
        console.error(error.message);
      },
    });
  const [auth, app, worker] = [target.api.authDatabaseUrl, target.api.appDatabaseUrl, target.workerDatabaseUrl].map(open) as [
    Database,
    Database,
    Database,
  ];
  const filesFault = await antivirusFault(target.api, target.antivirusWaitSeconds ?? antivirusWaitSeconds);
  const key = secondFactorKey(target.api.secondFactorKey);
  const admin = new pg.Client({ connectionString: target.adminDatabaseUrl });
  await admin.connect();
  const { rows: [platform] } = await admin.query<{ mode: string }>('SELECT mode FROM telemetry.platform_mode()');
  const gpsClosed = platform?.mode !== 'TEST_ONLY';
  const server = await createApp(target.api);
  await server.init();

  const enter = async (email: string, password: string): Promise<Session> => {
    const { token } = found(`connexion refusée à ${email}`, await login(auth, email, password));
    return found(`session absente pour ${email}`, await readSession(auth, token));
  };

  async function openTenant({ name, admin: founder, members }: NewTenant, password: string): Promise<OpenTenant> {
    // Les fonctions du produit, sans passer par l'envoi d'e-mails : ces adresses n'existent pas (RFC 2606).
    const signup = found(`compte ${founder.email} déjà présent`, await issueAccountToken(auth, 'SIGNUP', founder.email));
    const organization = { name, countryCode: 'DZ', timezone, currency: 'DZD' };
    const tenantId = found(
      'inscription refusée',
      await completeSignup(auth, signup, { displayName: founder.displayName, password }, organization),
    );

    const first = await enter(founder.email, password);
    const { secret } = found('second facteur refusé', await startSecondFactor(auth, key, first));
    const code = hotp(found('clé illisible', fromBase32(secret)), stepAt(Date.now()));
    const factor = found('code refusé', await confirmSecondFactor(auth, key, first, password, code));
    const tokens = new Map([[founder.email, factor.token]]);
    const { actor } = found('administrateur sans accès', (await readSession(auth, factor.token))?.access);

    for (const { email, displayName, role } of members) {
      const invitation = await withTenant(app, tenantId, (tx) => inviteMember(tx, actor, { email, role, node: null }), actor);
      const message = await withTenant(worker, tenantId, (tx) => issueInvitationToken(tx, invitation));
      const { token } = found(`invitation de ${email} refusée`, message);
      const outcome = await acceptInvitation({ auth, api: app }, token, null, { displayName, password });
      if (outcome !== 'ACCEPTED') throw new Error(`Démonstration : invitation de ${email} : ${outcome}`);
      tokens.set(email, (await enter(email, password)).token);
    }

    const call: OpenTenant['call'] = async <T>(email: string, method: 'GET' | 'POST', url: string, body?: unknown) => {
      const token = found(`personne inconnue ${email}`, tokens.get(email));
      const answer = await server.inject({
        method,
        url,
        headers: { origin: target.api.webOrigin, 'content-type': 'application/json', cookie: `${cookieName}=${token}` },
        ...(method === 'POST' && { payload: JSON.stringify(body ?? {}) }),
      });
      if (answer.statusCode >= 300) {
        throw new Error(`Démonstration : ${email}, ${method} ${url} : ${String(answer.statusCode)} ${answer.body}`);
      }
      return (answer.body === '' ? null : answer.json()) as T;
    };
    const at: OpenTenant['at'] = async (moment, work) => {
      const { rows: [clock] } = await admin.query<{ now: string }>('SELECT clock_timestamp()::text AS now');
      const result = await work();
      await backdate(admin, tenantId, found('heure de la base absente', clock).now, moment);
      return result;
    };
    const watch: OpenTenant['watch'] = async () => {
      const failed = await runAlertEngine(worker, { tenantId });
      if (failed.length > 0) throw new Error(`Démonstration : règles en défaut : ${failed.join(', ')}`);
    };
    const operator = { by: 'Chargement de la démonstration', reason: 'Client fictif de démonstration' };
    const idents = new Map<string, { ident: string; assignedAt: Date }>();
    const gps: OpenTenant['gps'] = {
      open: async () => { await setTenantMode(admin, tenantId, { ...operator, fictitious: true, mode: 'TEST_ONLY' }); },
      assign: async (ident) => {
        const id = await assignDevice(admin, tenantId, ident, operator);
        idents.set(id, { ident, assignedAt: new Date(0) });
        return id;
      },
      receive: async (deviceId, measures) => {
        if (gpsClosed) return;
        const { ident, assignedAt } = found(`boîtier inconnu ${deviceId}`, idents.get(deviceId));
        const messages = measures.map(([time, [latitude, longitude]]) => ({
          ident,
          timestamp: Math.floor(time / 1000),
          'position.latitude': latitude,
          'position.longitude': longitude,
          'position.valid': true,
        }));
        const { clockToleranceMinutes } = settings.telemetry;
        await withTenant(worker, tenantId, async (tx) => {
          await receiveFlespiMessages(tx, { id: deviceId as DeviceId, ident, assignedAt }, messages);
          await judgeMessages(tx, { clockToleranceMinutes, limit: messages.length });
        });
      },
    };
    return { call, at, watch, gps, secondFactor: { secret, recoveryCodes: factor.recoveryCodes } };
  }

  return {
    openTenant,
    filesFault,
    gpsClosed,
    close: async () => {
      await server.close();
      await Promise.all([auth.close(), app.close(), worker.close(), admin.end()]);
    },
  };
}
