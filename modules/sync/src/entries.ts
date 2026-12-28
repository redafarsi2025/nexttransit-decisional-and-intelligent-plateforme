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

/**
 * L'heure du geste, selon l'horloge de la base : l'appareil dit depuis combien de temps il garde la saisie, et seul cet
 * écart est cru. Une horloge fausse d'un an donne donc la bonne heure. Jamais future.
 */
export async function happenedAt(transaction: TenantTransaction, held: Held | null): Promise<Date> {
  const waited = held ? Math.max(0, held.sentAt.getTime() - held.capturedAt.getTime()) : 0;
  const { rows } = await sql<{ at: Date }>`SELECT statement_timestamp() AS at`.execute(transaction);
  const [now] = rows;
  if (!now) throw new Error('Heure de la base absente');
  return new Date(now.at.getTime() - waited);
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
