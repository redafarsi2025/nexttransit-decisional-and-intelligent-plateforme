// Pièces jointes comme preuves (mission 3.36, §30.8) : ce que l'API accepte et rend. Un fichier se joint à un seul
// enregistrement, dont le module dit qui peut le lire. Les règles sont dans modules/evidence et dans la base.
import type { AttachmentId } from '@nexttransit/domain';
import { z } from 'zod';
import { textLine } from './fleet.js';
import { textLimits } from './limits.js';

const id = <T extends string>() => z.uuid() as unknown as z.ZodType<T, string>;
const instant = z.iso.datetime({ offset: true });

export const attachmentTargets = ['EXPENSE', 'CONTRACT', 'ASSET_DOCUMENT', 'DEFECT', 'WORK_ORDER', 'INSPECTION', 'CASE'] as const;
export type AttachmentTargetKind = (typeof attachmentTargets)[number];
export interface AttachmentTarget {
  kind: AttachmentTargetKind;
  id: string;
}

/**
 * Ce que chaque enregistrement accepte, dans l'ordre proposé à l'écran ; la base refuse le reste. L'atelier lit les
 * anomalies, les ordres et les inspections, jamais les montants : aucune facture ni devis ne s'y joint.
 */
export const naturesOf = {
  EXPENSE: ['INVOICE', 'QUOTE', 'PHOTO', 'OTHER'],
  CONTRACT: ['SIGNED_DOCUMENT', 'QUOTE', 'INVOICE', 'PHOTO', 'OTHER'],
  ASSET_DOCUMENT: ['SIGNED_DOCUMENT', 'PHOTO', 'OTHER'],
  DEFECT: ['PHOTO', 'OTHER'],
  WORK_ORDER: ['PHOTO_AFTER', 'PHOTO', 'OTHER'],
  INSPECTION: ['PHOTO', 'OTHER'],
  CASE: ['QUOTE', 'INVOICE', 'SIGNED_DOCUMENT', 'PHOTO', 'OTHER'],
} as const satisfies Record<AttachmentTargetKind, readonly string[]>;
export const attachmentNatures = ['PHOTO', 'PHOTO_AFTER', 'INVOICE', 'QUOTE', 'SIGNED_DOCUMENT', 'OTHER'] as const;
export type AttachmentNature = (typeof attachmentNatures)[number];
/** Ce qui montre un montant. */
export const priceNatures: readonly AttachmentNature[] = ['INVOICE', 'QUOTE'];
/** Une photo est une image ; un document peut être un PDF ou la photo du papier. */
export const photoNatures: readonly AttachmentNature[] = ['PHOTO', 'PHOTO_AFTER'];
/** Les seuls types gardés, reconnus par leurs octets et jamais par leur nom. */
export const attachmentTypes = ['image/jpeg', 'image/png', 'application/pdf'] as const;
export type AttachmentType = (typeof attachmentTypes)[number];

const target = { target: z.enum(attachmentTargets), targetId: z.uuid() };
export const attachmentsQuery = z.strictObject(target);
/** Le fichier voyage en base64 dans le JSON : l'API n'accepte que du JSON (protection CSRF). */
export const attachmentRequest = z.strictObject({
  ...target,
  nature: z.enum(attachmentNatures),
  fileName: z.string().max(textLimits.fileName),
  /** Le fichier entier, ou l'envoi par morceaux qui le contient déjà (`POST /uploads/:id/parts`) : l'un des deux. */
  content: z.base64().optional(),
  uploadId: z.uuid().optional(),
}).refine(({ content, uploadId }) => (content === undefined) !== (uploadId === undefined), { path: ['content'] });
export const attachmentWithdrawalRequest = z.strictObject({ reason: textLine(textLimits.note) });
/** Un lien signé : sa fin de validité, en secondes depuis 1970, et sa signature. */
export const attachmentLinkQuery = z.strictObject({
  expires: z.coerce.number().int().positive(),
  signature: z.string().regex(/^[\w-]{43}$/),
});

export const attachmentsResponse = z.strictObject({
  items: z.array(
    z.strictObject({
      id: id<AttachmentId>(),
      nature: z.enum(attachmentNatures),
      fileName: z.string(),
      mimeType: z.enum(attachmentTypes),
      sizeBytes: z.int().positive(),
      addedAt: instant,
      /** `null` : cette personne n'est plus membre. */
      addedBy: z.string().nullable(),
      /** `null` : le fichier s'ouvre. Retiré, sa fiche reste et il ne s'ouvre plus. */
      withdrawn: z
        .strictObject({ at: instant, by: z.string().nullable(), reason: z.string() })
        .nullable(),
      canWithdraw: z.boolean(),
    }),
  ),
  /** La personne a le droit de joindre, et l'enregistrement est encore ouvert. */
  canAdd: z.boolean(),
  natures: z.array(z.enum(attachmentNatures)),
  /** Des factures ou des devis sont joints, que cette personne n'a pas le droit de lire. */
  pricesHidden: z.boolean(),
  /** Plus grand fichier accepté, en octets : un réglage de la plateforme. */
  maxBytes: z.int().positive(),
});
export type AttachmentsResponse = z.infer<typeof attachmentsResponse>;
export const attachmentLinkResponse = z.strictObject({ path: z.string(), expiresAt: instant });
export type AttachmentLinkResponse = z.infer<typeof attachmentLinkResponse>;

/** Ce que la personne peut faire des fichiers d'un enregistrement, dit par le module à qui il appartient. */
export interface AttachmentRights {
  read: boolean;
  add: boolean;
  /** Retirer le fichier d'une autre personne. */
  manage: boolean;
  /** Lire et joindre une facture ou un devis : le droit de lire les dépenses. */
  prices: boolean;
}
