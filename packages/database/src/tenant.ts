// La seule façon d'ouvrir une transaction d'un client (document maître, §30.2).
import type { ReceptionMode } from '@nexttransit/contracts';
import { AccessDenied, RuleViolation, type DeviceId, type MembershipId, type TenantId, type UserId } from '@nexttransit/domain';
import { Kysely, PostgresDialect, sql, type RawBuilder, type Transaction } from 'kysely';
import pg from 'pg';
import type { Locale, Schema, TenantStatus } from './schema.js';

/**
 * Des connexions à la base, pour un seul rôle. Elle ne sait rien exécuter elle-même :
 * il faut `withTenant`, ou une fonction de connexion.
 */
export interface Database {
  close: () => Promise<void>;
}
export type TenantTransaction = Transaction<Schema>;

const connections = new WeakMap<Database, Kysely<Schema>>();

function connectionsOf(database: Database): Kysely<Schema> {
  const found = connections.get(database);
  if (!found) throw new Error("Base inconnue : l'ouvrir avec openDatabase");
  return found;
}

export function openDatabase(
  url: string,
  options: { maxConnections: number; onError: (error: Error) => void },
): Database {
  const pool = new pg.Pool({ connectionString: url, max: options.maxConnections });
  // Sans cet abonnement, la coupure d'une connexion au repos arrêterait le processus.
  pool.on('error', options.onError);
  // Pendant une transaction, la connexion n'a plus l'abonnement du pool : une coupure à ce moment arrêtait aussi
  // le processus. La requête en cours échoue de son côté ; ici, la coupure est seulement signalée.
  pool.on('connect', (client) => {
    client.on('error', options.onError);
  });
  const kysely = new Kysely<Schema>({ dialect: new PostgresDialect({ pool }) });
  const database: Database = { close: () => kysely.destroy() };
  connections.set(database, kysely);
  return database;
}

/** Le client de la transaction, pour remplir `tenant_id` sans le recevoir de l'appelant. */
export const activeTenant: RawBuilder<TenantId> = sql`current_setting('app.tenant_id')::uuid`;

/**
 * Met les changements d'accès et d'organisation d'un client l'un après l'autre. À appeler avant de vérifier
 * un droit : sinon, celui qui vient de le perdre s'en servirait dans une transaction ouverte au même moment.
 */
export async function lockTenant(transaction: TenantTransaction): Promise<void> {
  await transaction.selectFrom('iam.tenant').select('id').forNoKeyUpdate().execute();
}

/** Le message de PostgreSQL cite les valeurs refusées : seul le nom de la règle, ou le code d'erreur, sort. */
function withoutData(error: unknown): unknown {
  if (!(error instanceof pg.DatabaseError)) return error;
  if (error.code?.startsWith('22')) return new RuleViolation(error.code); // valeur mal formée
  if (!error.code?.startsWith('23')) return error;
  // Clé étrangère : l'objet visé n'existe pas chez ce client. Même réponse que pour un accès interdit.
  if (error.code === '23503') return new AccessDenied();
  return new RuleViolation(error.constraint ?? [error.table, error.column].join('.'));
}

/**
 * Exécute `work` pour un client, dans une transaction. Le client vient de l'accès vérifié ou de la tâche
 * vérifiée, jamais d'une requête. Le contexte s'éteint avec la transaction : la connexion revient nue.
 * L'acteur vient de la même vérification.
 */
/**
 * Qui agit, pour le journal d'audit et le carnet : une appartenance, ou une personne du support par son
 * accès temporaire. Sans acteur, la base inscrit PLATFORM (tâche, fonction de connexion).
 */
export type TransactionActor =
  | { kind: 'MEMBER'; membershipId: MembershipId }
  | { kind: 'SUPPORT'; userId: UserId };

export async function withTenant<T>(
  database: Database,
  tenantId: TenantId,
  work: (transaction: TenantTransaction) => Promise<T>,
  actor?: TransactionActor,
): Promise<T> {
  const transaction = connectionsOf(database)
    .transaction()
    // Écrit en clair : le verrou de iam.keep_tenant_admin compte sur ce niveau.
    .setIsolationLevel('read committed');
  try {
    return await transaction.execute(async (open) => {
      await sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`.execute(open);
      if (actor) {
        const actorId = actor.kind === 'MEMBER' ? actor.membershipId : actor.userId;
        await sql`SELECT set_config('app.actor_kind', ${actor.kind}, true),
          set_config('app.actor_id', ${actorId}, true)`.execute(open);
      }
      return work(open);
    });
  } catch (error) {
    throw withoutData(error);
  }
}

/** Fonctions étroites de nt_auth, seules utilisables avant que le client soit connu. */
export interface AuthFunctions {
  'iam.list_memberships': {
    parameters: [userId: UserId];
    row: {
      tenant_id: TenantId;
      tenant_name: string;
      tenant_status: TenantStatus;
      membership_status: 'ACTIVE' | 'SUSPENDED';
    };
  };
  'iam.resolve_access': {
    parameters: [userId: UserId, tenantId: TenantId];
    row: { kind: 'MEMBER' | 'SUPPORT'; membership_id: string | null };
  };
  'iam.find_credential': { parameters: [email: string]; row: { user_id: UserId; secret_hash: string } };
  'iam.open_session': {
    parameters: [
      userId: UserId,
      secretHash: string,
      tokenHash: Buffer,
      lifetimeSeconds: number,
      pendingSeconds: number,
    ];
    /** `pending` : un second facteur est attendu avant tout le reste. */
    row: { pending: boolean };
  };
  'iam.read_session': {
    parameters: [tokenHash: Buffer, idleSeconds: number];
    row: {
      user_id: UserId;
      email: string;
      display_name: string;
      /** La langue chez le client actif, même quand le second facteur y manque. */
      locale: Locale | null;
      factor_enabled: boolean;
      /** Le client actif exige un second facteur que cette session n'a pas vérifié : l'accès reste NULL. */
      factor_required: boolean;
    } & (
      | { tenant_id: TenantId; access_kind: 'MEMBER'; membership_id: MembershipId }
      | { tenant_id: TenantId; access_kind: 'SUPPORT'; membership_id: null }
      | { tenant_id: null; access_kind: null; membership_id: null }
    );
  };
  'iam.read_second_factor': {
    parameters: [tokenHash: Buffer];
    row: { user_id: UserId; secret_encrypted: Buffer; confirmed: boolean; pending: boolean };
  };
  'iam.start_second_factor': {
    parameters: [tokenHash: Buffer, secretEncrypted: Buffer];
    row: { started: true };
  };
  'iam.confirm_second_factor': {
    parameters: [
      tokenHash: Buffer,
      newTokenHash: Buffer,
      secretHash: string,
      secretEncrypted: Buffer,
      step: number,
      codeHashes: Buffer[],
    ];
    row: { email: string };
  };
  'iam.verify_second_factor': {
    parameters: [
      tokenHash: Buffer,
      newTokenHash: Buffer,
      secretEncrypted: Buffer,
      step: number | null,
      codeHash: Buffer | null,
      lifetimeSeconds: number,
    ];
    row: { recovery_codes_left: number };
  };
  'iam.remove_second_factor': {
    parameters: [
      tokenHash: Buffer,
      secretHash: string,
      secretEncrypted: Buffer,
      step: number | null,
      codeHash: Buffer | null,
    ];
    row: { email: string };
  };
  'iam.close_sessions': { parameters: [tokenHash: Buffer, everywhere: boolean]; row: { closed: true } };
  /** Fermée exprès, et non expirée. Aucune ligne : jeton inconnu. */
  'iam.session_revoked': { parameters: [tokenHash: Buffer]; row: { revoked: boolean } };
  'iam.switch_tenant': { parameters: [tokenHash: Buffer, tenantId: TenantId]; row: { switched: true } };
  'iam.create_account_token': {
    parameters: [purpose: TokenPurpose, email: string, tokenHash: Buffer, lifetimeSeconds: number];
    row: { created: true };
  };
  'iam.complete_signup': {
    parameters: [
      tokenHash: Buffer,
      displayName: string,
      secretHash: string,
      tenantName: string,
      countryCode: string,
      timezone: string,
      currency: string,
    ];
    row: { tenant_id: TenantId };
  };
  'iam.complete_recovery': { parameters: [tokenHash: Buffer, secretHash: string]; row: { email: string } };
  'iam.change_password': {
    parameters: [tokenHash: Buffer, currentHash: string, newHash: string];
    row: { changed: true };
  };
  'iam.find_invitation': {
    parameters: [tokenHash: Buffer];
    row: { tenant_id: TenantId; invitation_id: string };
  };
  'iam.accept_invitation': {
    parameters: [
      tokenHash: Buffer,
      userId: UserId | null,
      displayName: string | null,
      secretHash: string | null,
    ];
    row: { outcome: AcceptanceOutcome };
  };
}
export type TokenPurpose = 'SIGNUP' | 'RECOVERY';
export type AcceptanceOutcome =
  | 'ACCEPTED'
  | 'ACCOUNT_REQUIRED'
  | 'LOGIN_REQUIRED'
  | 'WRONG_ACCOUNT'
  | 'ALREADY_MEMBER';

export async function callAuthFunction<Name extends keyof AuthFunctions>(
  database: Database,
  name: Name,
  ...parameters: AuthFunctions[Name]['parameters']
): Promise<AuthFunctions[Name]['row'][]> {
  const call = sql<AuthFunctions[Name]['row']>`SELECT * FROM ${sql.table(name)}(${sql.join(parameters)})`;
  try {
    return (await call.execute(connectionsOf(database))).rows;
  } catch (error) {
    throw withoutData(error);
  }
}

/** Fonctions étroites de nt_worker, pour trouver le travail en attente sans lire un client. */
export interface WorkerFunctions {
  'events.tenants_with_pending_events': { parameters: []; row: { tenant_id: TenantId } };
  'decision.tenants_to_watch': { parameters: []; row: { tenant_id: TenantId } };
  /** Le mode de Flespi pour toute la plateforme. */
  'telemetry.platform_mode': { parameters: []; row: { mode: ReceptionMode } };
  /** Les boîtiers à lire, clients éteints ou suspendus exclus, et jusqu'où chacun a déjà été lu. */
  'telemetry.flespi_devices': {
    parameters: [];
    row: { tenant_id: TenantId; device_id: DeviceId; ident: string; assigned_at: Date; last_measured_at: Date | null };
  };
  /** Les clients qui ont eu un boîtier, même suspendus. */
  'telemetry.tenants_with_devices': { parameters: []; row: { tenant_id: TenantId } };
  /** Met à part les numéros attribués à personne chez Flespi. */
  'telemetry.note_unknown_devices': { parameters: [idents: string[], keepDays: number]; row: never };
  /** Synchronise l'identité numérique des boîtiers depuis l'API Traccar authentifiée. */
  'telemetry.sync_traccar_devices': { parameters: [devices: string]; row: never };
  /** Les boîtiers Traccar reliés à un IMEI actif et à un client d'essai. */
  'telemetry.traccar_devices': {
    parameters: [];
    parameters: [keepDays: number];
    row: { traccar_id: number; tenant_id: TenantId; device_id: DeviceId; ident: string; assigned_at: Date; released_at: Date | null; last_measured_at: Date | null };
  };
  /** Résout un identifiant Traccar selon l'IMEI attribué à la date de mesure. */
  'telemetry.traccar_target': {
    parameters: [traccarId: number, measuredAt: Date, keepDays: number];
    row: { traccar_id: number; tenant_id: TenantId; device_id: DeviceId; ident: string; assigned_at: Date; released_at: Date | null; last_measured_at: Date | null };
  };
  /** Quarantaine des identifiants Traccar sans correspondance. */
  'telemetry.note_unknown_traccar_devices': { parameters: [ids: number[]; keepDays: number]; row: never };
}

export async function callWorkerFunction<Name extends keyof WorkerFunctions>(
  database: Database,
  name: Name,
  ...parameters: WorkerFunctions[Name]['parameters']
): Promise<WorkerFunctions[Name]['row'][]> {
  const call = sql<WorkerFunctions[Name]['row']>`SELECT * FROM ${sql.table(name)}(${sql.join(parameters)})`;
  try {
    return (await call.execute(connectionsOf(database))).rows;
  } catch (error) {
    throw withoutData(error);
  }
}
