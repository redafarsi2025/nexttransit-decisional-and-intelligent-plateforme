// Les trois clients de démonstration, leurs comptes, leur chargement et leur retrait.
import { FileStorage } from '@nexttransit/evidence';
import type pg from 'pg';
import { withClient } from '../database.ts';
import { calendarFrom } from './calendar.ts';
import { chapters } from './chapters/index.ts';
import { sectors, type DemoSector } from './sectors.ts';
import { openDemoSession, type DemoTarget } from './session.ts';
import { play, roles, type Person, type Stage } from './story.ts';
import { usageOf } from './usage.ts';

/** Des fonctions, jamais des noms de personnes : personne ne doit se reconnaître (loi 18-07). */
const people: Record<Person, string> = {
  admin: 'Administrateur démo (fictif)',
  direction: 'Directeur général démo (fictif)',
  finances: 'Directeur financier démo (fictif)',
  parc: 'Responsable de parc démo (fictif)',
  atelier: 'Chef d’atelier démo (fictif)',
  technicien: 'Technicien démo (fictif)',
  conducteur: 'Conducteur démo (fictif)',
};
export const persons = Object.keys(people) as Person[];

/** Domaine réservé qui n'existera jamais (RFC 2606) : aucun e-mail ne peut partir vers quelqu'un. */
export const emailOf = (sector: DemoSector, person: Person) => `${person}@${sector.slug}.demo.invalid`;
const demoEmails = sectors.flatMap((sector) => persons.map((person) => emailOf(sector, person)));

export interface LoadedTenant {
  sector: DemoSector;
  /** Pour l'administrateur seul, qui se connecte avec un second facteur. */
  secondFactor: { secret: string; recoveryCodes: string[] };
}

/**
 * Raisons de ne pas toucher à cette base : la démonstration ne va que sur la base d'un poste, ou sur le serveur
 * d'essai, que `infra/trial/install.sh` déclare par TRIAL_SITE_ORIGIN. Là aussi, la base reste sur la même machine.
 */
export function targetFaults(env: NodeJS.ProcessEnv): string[] {
  const faults: string[] = [];
  if (env['NODE_ENV'] === 'production') faults.push('NODE_ENV vaut « production ».');
  const addresses = Object.entries(env).filter(([name]) => name === 'WEB_ORIGIN' || name.startsWith('DATABASE_URL_'));
  if (addresses.length < 2) faults.push('Réglages du poste absents : lancer « pnpm db:init ».');
  for (const [name, value] of addresses) {
    if (name === 'WEB_ORIGIN' && value !== undefined && value === env['TRIAL_SITE_ORIGIN']) continue;
    const url = URL.parse(value ?? '');
    const host = url?.hostname;
    // Le nom seul, jamais l'adresse : elle contient un mot de passe. Un paramètre peut désigner un autre serveur.
    if (url?.search !== '' || (host !== '127.0.0.1' && host !== 'localhost' && host !== '[::1]')) faults.push(`${name} ne désigne pas ce poste.`);
  }
  return faults;
}

/** Un client de démonstration se reconnaît à son nom exact et à son fondateur fictif, que personne n'a invité. */
async function demoTenants(client: pg.Client): Promise<string[]> {
  const { rows } = await client.query<{ tenant_id: string }>(
    `SELECT DISTINCT t.tenant_id FROM iam.tenant t
     JOIN iam.tenant_membership m ON m.tenant_id = t.tenant_id AND m.created_by IS NULL
     JOIN iam.user_identity u ON u.id = m.user_id
     JOIN unnest($1::text[], $2::text[]) AS demo(name, email) ON demo.name = t.name AND demo.email = u.email`,
    [sectors.map(({ tenantName }) => tenantName), sectors.map((sector) => emailOf(sector, 'admin'))],
  );
  return rows.map(({ tenant_id }) => tenant_id);
}

const demoAccounts = async (client: pg.Client) =>
  (await client.query<{ id: string }>('SELECT id FROM iam.user_identity WHERE email = ANY($1)', [demoEmails])).rows.map(({ id }) => id);

/**
 * Retire les clients de démonstration et leurs comptes, en une transaction ; rend le nombre de clients retirés.
 * Aucune ligne d'un autre client n'est touchée. Une vraie personne invitée dans la démonstration garde son compte.
 * Leurs fichiers quittent ensuite le stockage : seulement ceux que nomment les fiches retirées.
 */
export async function removeDemo({ api, adminDatabaseUrl }: Pick<DemoTarget, 'api' | 'adminDatabaseUrl'>): Promise<number> {
  const { count, keys } = await removeRows(adminDatabaseUrl);
  if (keys.length > 0) {
    const storage = new FileStorage(api.files.storage);
    try {
      for (const key of keys) await storage.remove(key);
    } catch {
      console.warn('Le stockage des fichiers ne répond pas : des fichiers fictifs y restent, sans fiche. Personne ne peut les ouvrir.');
    } finally {
      storage.close();
    }
  }
  return count;
}

function removeRows(adminDatabaseUrl: string): Promise<{ count: number; keys: string[] }> {
  return withClient(adminDatabaseUrl, async (client) => {
    await client.query('BEGIN');
    const tenants = await demoTenants(client);
    const users = await demoAccounts(client);
    const { rows: elsewhere } = await client.query<{ email: string }>(
      `SELECT DISTINCT u.email FROM iam.user_identity u
       WHERE u.id = ANY($1) AND (
         EXISTS (SELECT FROM iam.tenant_membership m WHERE m.user_id = u.id AND m.tenant_id <> ALL($2))
         OR EXISTS (SELECT FROM iam.support_access_grant g WHERE u.id IN (g.user_id, g.granted_by) AND g.tenant_id <> ALL($2)))`,
      [users, tenants],
    );
    if (elsewhere.length > 0) {
      throw new Error(
        `Rien n’a été retiré : ${elsewhere.map(({ email }) => email).join(', ')} appartient aussi à un client qui n’est pas de démonstration.`,
      );
    }
    const { rows: columns } = await client.query<{ name: string; column: string }>(
      `SELECT format('%I.%I', c.table_schema, c.table_name) AS name, c.column_name AS column
       FROM information_schema.columns c JOIN information_schema.tables t USING (table_schema, table_name)
       WHERE t.table_type = 'BASE TABLE' AND c.column_name IN ('tenant_id', 'user_id')
         AND c.table_schema NOT IN ('pg_catalog', 'information_schema')`,
    );
    const { rows: files } = await client.query<{ storage_key: string }>('SELECT storage_key FROM evidence.attachment WHERE tenant_id = ANY($1)', [tenants]);
    // Les déclencheurs refusent d'effacer un historique : juste pour un client, inutile pour un client fictif.
    await client.query('SET LOCAL session_replication_role = replica');
    const owned = columns.filter(({ column }) => column === 'tenant_id').map(({ name }) => name);
    for (const name of owned) await client.query(`DELETE FROM ${name} WHERE tenant_id = ANY($1)`, [tenants]);
    for (const { name, column } of columns) {
      if (column === 'user_id' && !owned.includes(name)) await client.query(`DELETE FROM ${name} WHERE user_id = ANY($1)`, [users]);
    }
    await client.query('UPDATE iam.session SET active_tenant_id = NULL WHERE active_tenant_id = ANY($1)', [tenants]);
    await client.query('DELETE FROM iam.account_token WHERE email = ANY($1)', [demoEmails]);
    await client.query('DELETE FROM iam.user_identity WHERE id = ANY($1)', [users]);
    await client.query('COMMIT');
    return { count: tenants.length, keys: files.map(({ storage_key }) => storage_key) };
  });
}

/** Crée les clients de démonstration, toujours neufs. Un échec retire tout ce qui venait d'être créé. */
export async function loadDemo(
  target: DemoTarget,
  password: string,
  { only = sectors, onTenant, restDay }: { only?: readonly DemoSector[]; onTenant?: (sector: DemoSector) => void; restDay?: number } = {},
): Promise<LoadedTenant[]> {
  const present = await withClient(target.adminDatabaseUrl, async (client) => (await demoTenants(client)).length + (await demoAccounts(client)).length);
  if (present > 0) throw new Error('La démonstration est déjà chargée : « pnpm demo:reset » la remet à neuf, « pnpm demo:remove » la retire.');
  const calendar = calendarFrom(new Date(), restDay);
  const loaded: LoadedTenant[] = [];
  try {
    const session = await openDemoSession(target);
    if (session.filesFault !== null) console.warn(`Aucun fichier joint dans cette démonstration : ${session.filesFault}. Recharger plus tard : pnpm demo:reset.`);
    if (session.gpsClosed) console.warn('Aucune position GPS dans cette démonstration : la réception est éteinte. Pour en voir : pnpm gps platform TEST_ONLY, puis pnpm demo:reset.');
    try {
      for (const sector of only) {
        onTenant?.(sector);
        const member = (person: Person) => ({ email: emailOf(sector, person), displayName: people[person] });
        const tenant = await session.openTenant(
          {
            name: sector.tenantName,
            admin: member('admin'),
            members: persons.flatMap((person) => {
              const role = roles[person];
              return role === 'TENANT_ADMIN' ? [] : [{ ...member(person), role }];
            }),
          },
          password,
        );
        const stage: Stage = {
          sector,
          calendar,
          usage: usageOf(sector, calendar),
          post: (person, url, body) => tenant.call(emailOf(sector, person), 'POST', url, body),
          get: (person, url) => tenant.call(emailOf(sector, person), 'GET', url),
          watch: tenant.watch,
          gps: tenant.gps,
          attach: async (person, record, { nature, fileName, bytes }) => {
            if (session.filesFault !== null) return null;
            const body = { ...record, nature, fileName, content: bytes.toString('base64') };
            return (await tenant.call<{ attachmentId: string }>(emailOf(sector, person), 'POST', '/attachments', body)).attachmentId;
          },
          ids: { entity: { nodeId: '', legalEntityId: '' }, source: '', sites: new Map(), assets: new Map(), services: new Map() },
        };
        // Un même parc en français et en arabe : le conducteur lit et écrit dans sa langue.
        await stage.post('conducteur', '/me/locale', { locale: 'ar' });
        await play(chapters.flatMap((chapter) => chapter(stage)), calendar, tenant.at);
        loaded.push({ sector, secondFactor: tenant.secondFactor });
      }
    } finally {
      await session.close();
    }
  } catch (error) {
    await removeDemo(target);
    throw error;
  }
  return loaded;
}
