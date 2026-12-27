// Documents d'un équipement (mission 3.7) : assurance, vignette, contrôle technique et ce que le client ajoute, avec
// leurs échéances. Aucun fichier (mission 3.36). Les règles sont dans modules/assets et packages/calculation-engine.
import type { AssetClassId, AssetDocumentId, AssetId, DocumentTypeId } from '@nexttransit/domain';
import { z } from 'zod';
import { optionalTextLine, textLine } from './fleet.js';
import { documentNoticeMaximum, earliestDay, lastPage, latestDay, textLimits } from './limits.js';

const id = <T extends string>() => z.uuid() as unknown as z.ZodType<T, string>;
const instant = z.iso.datetime({ offset: true });
const day = z.iso.date();
const enteredDay = day.refine((value) => value >= earliestDay && value <= latestDay);
const count = z.number().int().nonnegative();

export const documentNatures = ['INSURANCE', 'TECHNICAL_INSPECTION', 'VEHICLE_TAX', 'OTHER'] as const;
/**
 * `EXPIRED`, `EXPIRING` (« bientôt ») et `ABSENT` sont trois états. `UNDATED` : l'échéance reste à retrouver.
 * `UPCOMING` : le seul document écrit n'a pas commencé. L'ordre est celui de l'attention.
 */
export const documentStates = ['EXPIRED', 'ABSENT', 'UNDATED', 'UPCOMING', 'EXPIRING', 'VALID'] as const;

const noticeDays = z.number().int().min(0).max(documentNoticeMaximum).nullable();
/** `noticeDays` à `null` : pas réglé, « bientôt » ne se juge pas. */
export const documentTypeRequest = z.strictObject({ nature: z.enum(documentNatures), name: textLine(textLimits.name), noticeDays });
export const documentNoticeRequest = z.strictObject({ noticeDays });
/** Dit si chaque équipement de la classe doit avoir ce document. */
export const documentRequirementRequest = z.strictObject({
  classId: id<AssetClassId>(),
  typeId: id<DocumentTypeId>(),
  required: z.boolean(),
});

export const assetDocumentRequest = z
  .strictObject({
    typeId: id<DocumentTypeId>(),
    reference: optionalTextLine(textLimits.name),
    issuer: optionalTextLine(textLimits.name),
    /** `null` : inconnu. Sans échéance et sans l'affirmer, la date reste à retrouver. */
    validFrom: enteredDay.nullable(),
    expiresOn: enteredDay.nullable(),
    withoutExpiry: z.boolean(),
  })
  .refine(({ validFrom, expiresOn }) => validFrom === null || expiresOn === null || validFrom <= expiresOn, { path: ['expiresOn'] })
  .refine(({ expiresOn, withoutExpiry }) => !withoutExpiry || expiresOn === null, { path: ['withoutExpiry'] });
export const withdrawalRequest = z.strictObject({ reason: textLine(textLimits.note) });

export const documentsQuery = z.strictObject({
  state: z.enum(documentStates).optional(),
  typeId: z.uuid().optional(),
  page: z.coerce.number().int().min(1).max(lastPage).default(1),
});

const type = {
  id: id<DocumentTypeId>(),
  nature: z.enum(documentNatures),
  name: z.string(),
  noticeDays,
};
export const documentTypesResponse = z.strictObject({
  items: z.array(z.strictObject({ ...type, closed: z.boolean(), requiredFor: z.array(id<AssetClassId>()) })),
  classes: z.array(z.strictObject({ id: id<AssetClassId>(), code: z.string(), name: z.string() })),
  canManage: z.boolean(),
});

const cover = {
  state: z.enum(documentStates),
  /** Dernier jour couvert, renouvellements déjà écrits compris. */
  until: day.nullable(),
  /** Jours jusqu'à cette date ; négatif : depuis. */
  days: z.number().int().nullable(),
  /** Le prochain document déjà écrit, quand aucun ne vaut aujourd'hui. */
  next: day.nullable(),
};
export const documentsResponse = z.strictObject({
  /** Tous les couples équipement et document suivis, avant le filtre d'état. */
  counts: z.strictObject({
    EXPIRED: count,
    ABSENT: count,
    UNDATED: count,
    UPCOMING: count,
    EXPIRING: count,
    VALID: count,
  }),
  items: z.array(
    z.strictObject({
      assetId: id<AssetId>(),
      code: z.string(),
      className: z.string(),
      place: z.string(),
      type: z.strictObject(type),
      /** La classe l'exige ; sinon, il est suivi parce que quelqu'un l'a écrit. */
      required: z.boolean(),
      ...cover,
    }),
  ),
  total: count,
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  types: z.array(z.strictObject(type)),
  /** Aucune classe n'exige de document : aucun ne peut être dit absent. */
  nothingRequired: z.boolean(),
  /** Équipements lus, brouillons compris, sans ceux sortis du parc. */
  assets: count,
});

export const assetDocumentsResponse = z.strictObject({
  assetId: id<AssetId>(),
  code: z.string(),
  today: day,
  states: z.array(z.strictObject({ type: z.strictObject(type), required: z.boolean(), ...cover })),
  /** Tout ce qui a été écrit, du plus récent au plus ancien, documents écartés compris. */
  documents: z.array(
    z.strictObject({
      id: id<AssetDocumentId>(),
      typeName: z.string(),
      nature: z.enum(documentNatures),
      reference: z.string().nullable(),
      issuer: z.string().nullable(),
      validFrom: day.nullable(),
      expiresOn: day.nullable(),
      withoutExpiry: z.boolean(),
      /** `null` : un ancien membre. */
      enteredBy: z.string().nullable(),
      enteredAt: instant,
      withdrawn: z.strictObject({ by: z.string().nullable(), at: instant, reason: z.string() }).nullable(),
    }),
  ),
  /** Documents qu'une saisie peut choisir. */
  types: z.array(z.strictObject(type)),
  canManage: z.boolean(),
});

export type DocumentNature = (typeof documentNatures)[number];
export type DocumentState = (typeof documentStates)[number];
export type DocumentTypesResponse = z.infer<typeof documentTypesResponse>;
export type DocumentsResponse = z.infer<typeof documentsResponse>;
export type AssetDocumentsResponse = z.infer<typeof assetDocumentsResponse>;
export type AssetDocumentRequest = z.infer<typeof assetDocumentRequest>;
export type DocumentsQuery = z.infer<typeof documentsQuery>;
