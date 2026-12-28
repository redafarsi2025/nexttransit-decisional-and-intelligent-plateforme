// Un fichier envoyé par morceaux : après une coupure, l'appareil reprend au dernier morceau reçu. Ces octets ne sont pas
// encore contrôlés ; ils ne sont rendus à personne et disparaissent dès que le fichier est joint.
import { activeTenant, sql, type TenantTransaction } from '@nexttransit/database';
import { refuse, type Caller } from './caller.js';

export interface UploadLimits {
  maxBytes: number;
  /** Un morceau plus petit est le dernier de son fichier. */
  minimumBytes: number;
  /** Fichiers à demi envoyés gardés par personne. */
  pendingFiles: number;
  /** Pour tous les fichiers à demi envoyés du client. */
  tenantBytes: number;
  keepDays: number;
}

const partsOf = (transaction: TenantTransaction, { membershipId }: Caller, uploadId: string) =>
  transaction.selectFrom('ops.sync_upload_part').where('created_by', '=', membershipId).where('upload_id', '=', uploadId);

/** Octets reçus depuis le début ; zéro si rien n'est arrivé, ou si l'envoi abandonné a été effacé. */
export async function receivedBytes(transaction: TenantTransaction, caller: Caller, uploadId: string): Promise<number> {
  const { total } = await partsOf(transaction, caller, uploadId)
    .select(sql<number>`coalesce(sum(octet_length(bytes)), 0)::integer`.as('total'))
    .executeTakeFirstOrThrow();
  return total;
}

/** Garde un morceau s'il suit le précédent. Un morceau déjà reçu ne s'écrit pas deux fois. */
export async function receivePart(
  transaction: TenantTransaction,
  caller: Caller,
  { uploadId, startsAt, bytes }: { uploadId: string; startsAt: number; bytes: Buffer },
  { maxBytes, minimumBytes, pendingFiles, tenantBytes, keepDays }: UploadLimits,
): Promise<number> {
  // Un seul morceau à la fois pour une personne : le total et le plafond se lisent sans course.
  await sql`SELECT pg_advisory_xact_lock(hashtextextended('ops.sync_upload_part:' || ${caller.membershipId}, 0))`.execute(transaction);
  await forgetParts(transaction, { keepDays });
  const total = await receivedBytes(transaction, caller, uploadId);
  if (startsAt + bytes.length <= total) return total;
  if (startsAt !== total) refuse('sync.upload_gap');
  if (total + bytes.length > maxBytes) refuse('sync.upload_too_large');
  // Seul le dernier morceau est petit : après lui, le fichier est complet. Des miettes ne rempliraient pas la table.
  const last = await partsOf(transaction, caller, uploadId)
    .select(sql<number>`octet_length(bytes)`.as('size'))
    .orderBy('starts_at', 'desc')
    .limit(1)
    .executeTakeFirst();
  if (last && last.size < minimumBytes) refuse('sync.upload_part_small');
  const { files, held } = await transaction
    .selectFrom('ops.sync_upload_part')
    .select(sql<number>`(count(DISTINCT upload_id) FILTER (WHERE created_by = ${caller.membershipId} AND upload_id <> ${uploadId}))::integer`.as('files'))
    .select(sql<number>`coalesce(sum(octet_length(bytes)), 0)::float8`.as('held'))
    .executeTakeFirstOrThrow();
  if (files >= pendingFiles || held + bytes.length > tenantBytes) refuse('sync.uploads_full');
  await transaction
    .insertInto('ops.sync_upload_part')
    .values({ tenant_id: activeTenant, upload_id: uploadId, created_by: caller.membershipId, starts_at: startsAt, bytes })
    .execute();
  return total + bytes.length;
}

/** Le fichier entier, tel qu'il a été envoyé. */
export async function assembled(transaction: TenantTransaction, caller: Caller, uploadId: string): Promise<Buffer> {
  const parts = await partsOf(transaction, caller, uploadId).select('bytes').orderBy('starts_at').execute();
  if (parts.length === 0) refuse('sync.upload_missing');
  return Buffer.concat(parts.map(({ bytes }) => bytes));
}

export async function forgetUpload(transaction: TenantTransaction, { membershipId }: Caller, uploadId: string): Promise<void> {
  await transaction.deleteFrom('ops.sync_upload_part').where('created_by', '=', membershipId).where('upload_id', '=', uploadId).execute();
}

/** Efface un envoi abandonné, en entier : son dernier morceau est trop ancien. */
export async function forgetParts(transaction: TenantTransaction, { keepDays }: Pick<UploadLimits, 'keepDays'>): Promise<void> {
  await sql`
    DELETE FROM ops.sync_upload_part p
    WHERE p.created_at < statement_timestamp() - make_interval(days => ${keepDays})
      AND NOT EXISTS (
        SELECT FROM ops.sync_upload_part later
        WHERE later.tenant_id = p.tenant_id AND later.created_by = p.created_by AND later.upload_id = p.upload_id
          AND later.created_at >= statement_timestamp() - make_interval(days => ${keepDays})
      )`.execute(transaction);
}
