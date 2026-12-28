// Fichiers joints comme preuves (mission 3.36). L'ordre protège : le droit d'abord, puis la taille, le type réel,
// l'antivirus, le nettoyage, et seulement alors le stockage et la fiche. Rien de non contrôlé n'est jamais gardé.
import {
  naturesOf,
  priceNatures,
  type AttachmentLinkResponse,
  type AttachmentNature,
  type AttachmentRights,
  type AttachmentsResponse,
  type AttachmentTarget,
  type AttachmentTargetKind,
  type AttachmentType,
} from '@nexttransit/contracts';
import { activeTenant, recordProcessing, sql, type TenantTransaction } from '@nexttransit/database';
import { AccessDenied, type AttachmentId, type TenantId } from '@nexttransit/domain';
import { createHash, randomBytes } from 'node:crypto';
import { scan, type AntivirusSettings } from './antivirus.js';
import { FilesUnavailable, refuse, translated, type Caller, type Reader } from './caller.js';
import { readContent } from './file-content.js';
import { storedName } from './file-name.js';
import { isLinkValid, signLink, type LinkHolder, type LinkKey } from './link.js';
import type { FileStorage } from './storage.js';

/** Ce que l'application prête au module pour garder et rendre un fichier. */
export interface Files {
  storage: FileStorage;
  antivirus: AntivirusSettings;
  maxBytes: number;
  linkKey: LinkKey;
  linkSeconds: number;
}
/** Exécute un travail dans une transaction du client actif, avec la personne qui agit. */
export type Within<C extends Reader> = <T>(work: (transaction: TenantTransaction, person: C) => Promise<T>) => Promise<T>;

/** Exécute l'écriture d'une fiche au plus une fois. */
export type WriteOnce = (
  transaction: TenantTransaction,
  write: () => Promise<AttachmentId>,
) => Promise<{ id: AttachmentId; written: boolean }>;

const targetColumn = {
  EXPENSE: 'expense_id',
  CONTRACT: 'contract_id',
  ASSET_DOCUMENT: 'asset_document_id',
  DEFECT: 'defect_id',
  WORK_ORDER: 'work_order_id',
  INSPECTION: 'inspection_id',
  CASE: 'case_id',
} as const satisfies Record<AttachmentTargetKind, string>;
const targetKinds = Object.keys(targetColumn) as AttachmentTargetKind[];

const evidencePurpose = 'evidence_record';
/** Une photo peut montrer quelqu'un, un document peut nommer quelqu'un : chaque dépôt et chaque lecture va au carnet. */
const recordFile = (transaction: TenantTransaction, operation: 'COLLECT' | 'READ', id: AttachmentId) =>
  recordProcessing(transaction, { operation, purpose: evidencePurpose, subjectType: 'attachment', subjectIds: [id] });

// ————— Joindre —————

interface CheckedFile {
  name: string;
  type: AttachmentType;
  bytes: Buffer;
  sha256: string;
  scannedWith: string;
}

/** Vérifie un fichier reçu et rend ce qui peut être gardé. Aucune écriture. */
export async function checkFile(
  { antivirus, maxBytes }: Pick<Files, 'antivirus' | 'maxBytes'>,
  { fileName, received }: { fileName: string; received: Buffer },
): Promise<CheckedFile> {
  if (received.length > maxBytes) refuse('evidence.file_too_large');
  // Le contenu dit d'abord s'il est d'un type admis : l'antivirus ne lit que ce qui pourrait être gardé.
  const { type, bytes } = readContent(received);
  // Ce qui a été reçu, puis ce qui sera gardé s'il diffère : ce que quelqu'un ouvrira a toujours été contrôlé lui-même.
  let scannedWith = '';
  for (const content of bytes === received ? [received] : [received, bytes]) {
    const verdict = await scan(antivirus, content);
    if (verdict.found === 'MALWARE') refuse('evidence.file_infected');
    if (verdict.found === 'PROTECTED') refuse('evidence.file_protected');
    scannedWith = verdict.scannedWith;
  }
  return { name: storedName(fileName, type), type, bytes, sha256: createHash('sha256').update(bytes).digest('hex'), scannedWith };
}

const showsPrice = (nature: AttachmentNature) => priceNatures.includes(nature);
/** Lit-elle ce fichier : l'enregistrement, et les montants s'il en montre. */
const reads = (rights: AttachmentRights, nature: AttachmentNature) => rights.read && (rights.prices || !showsPrice(nature));

/** L'enregistrement accepte-t-il encore un fichier ? Répondu par la base, sous son verrou. */
async function isOpen(transaction: TenantTransaction, { kind, id }: AttachmentTarget): Promise<boolean> {
  const { rows } = await sql<{ open: boolean | null }>`
    SELECT evidence.target_open(jsonb_populate_record(NULL::evidence.attachment,
      jsonb_build_object('tenant_id', ${activeTenant}, ${sql.lit(targetColumn[kind])}, ${id}::uuid))) AS open`.execute(transaction);
  return rows[0]?.open === true;
}

async function demandAdd(transaction: TenantTransaction, caller: Caller, target: AttachmentTarget, nature: AttachmentNature): Promise<void> {
  const rights = await caller.rightsOn(target);
  if (!rights.add || !rights.read) throw new AccessDenied();
  if (!(naturesOf[target.kind] as readonly AttachmentNature[]).includes(nature)) refuse('evidence.nature_refused');
  if (!reads(rights, nature)) throw new AccessDenied();
  if (!(await isOpen(transaction, target))) refuse('evidence.record_closed');
}

/**
 * Joint un fichier à un enregistrement. Le droit et l'enregistrement se vérifient avant de lire le fichier, puis de
 * nouveau en écrivant sa fiche : ils ont pu changer pendant le contrôle. Une fiche refusée ne laisse pas de fichier derrière elle.
 */
export async function attachFile(
  files: Files,
  within: Within<Caller>,
  tenantId: TenantId,
  { target, nature, fileName, received }: { target: AttachmentTarget; nature: AttachmentNature; fileName: string; received: Buffer },
  /** Écrit la fiche une seule fois pour une même saisie ; `written: false` : une autre demande l'a déjà écrite. */
  once: WriteOnce = async (_transaction, write) => ({ id: await write(), written: true }),
): Promise<AttachmentId> {
  await within((transaction, caller) => demandAdd(transaction, caller, target, nature));
  const file = await checkFile(files, { fileName, received });
  const key = `${tenantId}/${randomBytes(32).toString('hex')}`;
  try {
    // Dans l'essai : une réponse perdue peut cacher un fichier bien arrivé.
    await files.storage.put(key, file.bytes, file.type);
    const { id, written } = await within((transaction, caller) =>
      once(transaction, async () => {
        await demandAdd(transaction, caller, target, nature);
        const row = await translated(() =>
          transaction
            .insertInto('evidence.attachment')
            .values({
              tenant_id: activeTenant,
              [targetColumn[target.kind]]: target.id,
              nature,
              file_name: file.name,
              mime_type: file.type,
              size_bytes: file.bytes.length,
              sha256: file.sha256,
              storage_key: key,
              scanned_with: file.scannedWith,
              created_by: caller.self,
            })
            .returning('id')
            .executeTakeFirstOrThrow(),
        );
        await recordFile(transaction, 'COLLECT', row.id);
        return row.id;
      }),
    );
    if (!written) await files.storage.remove(key).catch(() => undefined);
    return id;
  } catch (error) {
    // Le refus prime : un fichier sans fiche ne s'ouvre jamais, même si le stockage ne répond plus.
    await files.storage.remove(key).catch(() => undefined);
    throw error;
  }
}

// ————— Lire —————

/** Les fichiers d'un enregistrement, les retirés en dernier. */
export async function listAttachments(
  transaction: TenantTransaction,
  reader: Reader,
  target: AttachmentTarget,
  { maxBytes }: Pick<Files, 'maxBytes'>,
): Promise<Row> {
  const rights = await reader.rightsOn(target);
  if (!rights.read) throw new AccessDenied();
  const column = targetColumn[target.kind];
  const nameOf = (member: string) => sql`(SELECT m.display_name FROM iam.tenant_member_view m
    WHERE m.membership_id = ${sql.ref(member)} AND m.status = 'ACTIVE')`;
  const { rows } = await sql<Omit<Row['items'][number], 'canWithdraw'> & { mine: boolean; kept: boolean }>`
    SELECT a.id, a.nature, a.file_name AS "fileName", a.mime_type AS "mimeType", a.size_bytes AS "sizeBytes", a.created_at AS "addedAt",
      ${nameOf('a.created_by')} AS "addedBy", a.created_by IS NOT DISTINCT FROM ${reader.self}::uuid AS mine,
      evidence.withdrawal_refusal(a) IS NOT NULL AS kept,
      CASE WHEN a.withdrawn_at IS NOT NULL THEN json_build_object('at', a.withdrawn_at, 'by', ${nameOf('a.withdrawn_by')},
        'reason', a.withdrawn_reason) END AS withdrawn
    FROM evidence.attachment a WHERE a.${sql.ref(column)} = ${target.id}
    ORDER BY a.withdrawn_at IS NOT NULL, a.created_at DESC, a.id DESC`.execute(transaction);
  const shown = rows.filter(({ nature }) => reads(rights, nature));
  return {
    items: shown.map(({ mine, kept, ...item }) => ({
      ...item,
      withdrawn: item.withdrawn && { ...item.withdrawn, at: new Date(item.withdrawn.at).toISOString() },
      canWithdraw: item.withdrawn === null && !kept && ((mine && rights.add) || rights.manage),
    })),
    canAdd: rights.add && (await isOpen(transaction, target)),
    natures: naturesOf[target.kind].filter((nature) => reads(rights, nature)),
    pricesHidden: shown.length < rows.length,
    maxBytes,
  };
}
/** Les instants sortent en objets Date ; l'API les écrit en ISO. */
type Row = Omit<AttachmentsResponse, 'items'> & { items: (Omit<AttachmentsResponse['items'][number], 'addedAt'> & { addedAt: Date })[] };

/** La fiche d'un fichier et ce que la personne peut en faire ; refus d'accès si elle ne lit pas son enregistrement. */
async function readable(transaction: TenantTransaction, reader: Reader, id: AttachmentId) {
  const found = await transaction.selectFrom('evidence.attachment').selectAll().where('id', '=', id).executeTakeFirst();
  const kind = found && targetKinds.find((one) => found[targetColumn[one]] !== null);
  const targetId = found && kind && found[targetColumn[kind]];
  if (!found || !kind || !targetId) throw new AccessDenied();
  const rights = await reader.rightsOn({ kind, id: targetId });
  if (!reads(rights, found.nature)) throw new AccessDenied();
  return { file: found, rights };
}

/** Un lien signé vers un fichier, pour cette personne et pour peu de temps. */
export async function linkTo(
  transaction: TenantTransaction,
  reader: Reader,
  { linkKey, linkSeconds }: Pick<Files, 'linkKey' | 'linkSeconds'>,
  holder: LinkHolder,
  id: AttachmentId,
): Promise<AttachmentLinkResponse> {
  const { file } = await readable(transaction, reader, id);
  if (file.withdrawn_at !== null) refuse('evidence.file_withdrawn');
  const expires = Math.floor(Date.now() / 1000) + linkSeconds;
  return {
    path: `/attachments/${id}/content?expires=${String(expires)}&signature=${signLink(linkKey, holder, id, expires)}`,
    expiresAt: new Date(expires * 1000).toISOString(),
  };
}

export interface OpenedFile {
  name: string;
  type: AttachmentType;
  bytes: Buffer;
}

/** Ouvre un fichier par son lien : la signature, puis les droits de maintenant, puis l'empreinte de ce qui est rendu. */
export async function openAttachment(
  files: Files,
  within: Within<Reader>,
  holder: LinkHolder,
  id: AttachmentId,
  link: { expires: number; signature: string },
): Promise<OpenedFile> {
  if (!isLinkValid(files.linkKey, holder, id, link, Date.now() / 1000)) throw new AccessDenied();
  const file = await within(async (transaction, reader) => {
    const found = await readable(transaction, reader, id);
    if (found.file.withdrawn_at !== null) refuse('evidence.file_withdrawn');
    await recordFile(transaction, 'READ', id);
    return found.file;
  });
  const bytes = await files.storage.get(file.storage_key);
  if (bytes === null) throw new FilesUnavailable('Fichier absent du stockage');
  // Un fichier changé dans le stockage n'est plus la preuve : il n'est pas rendu.
  if (createHash('sha256').update(bytes).digest('hex') !== file.sha256) throw new FilesUnavailable('Fichier changé dans le stockage');
  return { name: file.file_name, type: file.mime_type, bytes };
}

// ————— Retirer —————

/** Retire un fichier joint par erreur (son auteur, ou qui gère l'enregistrement). Il ne s'ouvre plus ; sa fiche reste. */
export async function withdrawAttachment(transaction: TenantTransaction, caller: Caller, id: AttachmentId, reason: string): Promise<void> {
  const { file, rights } = await readable(transaction, caller, id);
  if (!rights.manage && !(rights.add && file.created_by === caller.self)) throw new AccessDenied();
  await translated(() =>
    transaction.updateTable('evidence.attachment').set({ withdrawn_by: caller.self, withdrawn_reason: reason }).where('id', '=', id).execute(),
  );
}
