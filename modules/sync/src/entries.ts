// Une saisie n'est reçue qu'une fois (§9.6). L'appareil lui donne un identifiant avant de l'envoyer ; le serveur l'inscrit
// dans la même transaction que ce qu'elle crée. Renvoyée, elle rend la première réponse et ne crée rien.
import { activeTenant, sql, type TenantTransaction } from '@nexttransit/database';
import type { MembershipId } from '@nexttransit/domain';
import { createHash } from 'node:crypto';
import { refuse, type Caller } from './caller.js';

/** Ce que l'appareil dit d'une saisie qu'il a gardée : ses heures sont celles de son horloge, même fausse. */
export interface Held {
  device: string;
  capturedAt: Date;
  sentAt: Date;
  author: MembershipId;
  /** Écart avec l'horloge du serveur, mesuré avant le geste, en millisecondes ; `null` : jamais mesuré. */
  clockGap: number | null;
}
export interface Entry {
  id: string;
  /** `null` : saisie faite en ligne. */
  held: Held | null;
}

/** Ce qui est demandé : sa nature et tout son contenu, l'enregistrement visé compris. */
export interface Request {
  kind: string;
  content: unknown;
}

const fingerprint = ({ kind, content }: Request) => createHash('sha256').update(JSON.stringify([kind, content])).digest('hex');

export interface ClockLimits {
  toleranceMinutes: number;
  heldDays: number;
}
export interface Happened {
  at: Date;
  /** L'horloge a changé entre le geste et l'envoi, ou la saisie a trop attendu : une personne vérifie l'heure. */
  doubtful: boolean;
}

/** L'heure de la base. */
export async function databaseNow(transaction: TenantTransaction): Promise<Date> {
  const { rows } = await sql<{ at: Date }>`SELECT statement_timestamp() AS at`.execute(transaction);
  const [now] = rows;
  if (!now) throw new Error('Heure de la base absente');
  return now.at;
}

/**
 * L'heure du geste, selon l'horloge de la base : l'appareil dit depuis combien de temps il garde la saisie. Une horloge
 * fausse d'un an donne donc la bonne heure, si elle n'a pas changé entre-temps ; l'écart mesuré avant le geste le dit.
 * S'il a changé, l'heure vient de cet écart, et elle est douteuse. Jamais future.
 */
export async function happenedAt(transaction: TenantTransaction, held: Held | null, { toleranceMinutes, heldDays }: ClockLimits): Promise<Happened> {
  const at = await databaseNow(transaction);
  if (!held) return { at, doubtful: false };
  const [now, captured, sent] = [at.getTime(), held.capturedAt.getTime(), held.sentAt.getTime()];
  const tolerance = toleranceMinutes * 60_000;
  const waited = sent - captured;
  const steady = held.clockGap !== null && Math.abs(now - sent - held.clockGap) <= tolerance && waited >= -tolerance;
  const found = steady || held.clockGap === null ? now - Math.max(0, waited) : captured + held.clockGap;
  return { at: new Date(Math.max(0, Math.min(now, found))), doubtful: !steady || waited > heldDays * 86_400_000 };
}

/** La première réponse, si cette saisie est déjà reçue. */
export async function received(
  transaction: TenantTransaction,
  { membershipId }: Caller,
  { id, held }: Entry,
  request: Request,
): Promise<{ response: unknown } | null> {
  // Un téléphone partagé garde l'auteur de chaque saisie : elle ne part jamais sous le nom d'un autre.
  if (held && held.author !== membershipId) refuse('sync.other_author');
  const known = await transaction
    .selectFrom('ops.sync_operation')
    .select(['request_sha256', 'created_by', 'response'])
    .where('id', '=', id)
    .executeTakeFirst();
  if (!known) return null;
  if (known.created_by !== membershipId) refuse('sync.other_author');
  if (known.request_sha256 !== fingerprint(request)) refuse('sync.entry_changed');
  return { response: known.response };
}

/**
 * Exécute `work` une seule fois pour cet identifiant. Deux envois simultanés se suivent : le second trouve la réponse du
 * premier. Un refus annule tout, l'inscription comprise : la saisie corrigée peut revenir.
 */
export async function once<T>(
  transaction: TenantTransaction,
  caller: Caller,
  entry: Entry,
  request: Request,
  work: () => Promise<T>,
  /** Une réponse qui n'a rien écrit ne s'inscrit pas : la personne corrige, et la même saisie revient. */
  written: (response: T) => boolean = () => true,
): Promise<{ response: T; again: boolean }> {
  await sql`SELECT pg_advisory_xact_lock(hashtextextended('ops.sync_operation:' || ${activeTenant}::text || ${entry.id}, 0))`.execute(
    transaction,
  );
  const known = await received(transaction, caller, entry, request);
  if (known) return { response: known.response as T, again: true };
  const response = await work();
  if (!written(response)) return { response, again: false };
  await transaction
    .insertInto('ops.sync_operation')
    .values({
      tenant_id: activeTenant,
      id: entry.id,
      kind: request.kind,
      request_sha256: fingerprint(request),
      created_by: caller.membershipId,
      device_id: entry.held?.device ?? null,
      captured_at: entry.held?.capturedAt ?? null,
      sent_at: entry.held?.sentAt ?? null,
      response: response === undefined ? null : JSON.stringify(response),
    })
    .execute();
  return { response, again: false };
}
