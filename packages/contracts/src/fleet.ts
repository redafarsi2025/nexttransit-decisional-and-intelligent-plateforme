// Ce que l'API accepte et rend pour l'organisation, le registre des actifs, les relevés de compteur et l'import.
// Les règles métier restent dans les modules : un contrat vérifie la forme, le module refuse par un code stable.
import type {
  AssetClassId,
  AssetId,
  IngestionBatchId,
  LegalEntityId,
  MembershipId,
  MeterReadingId,
  OrgNodeId,
  SourceRecordId,
  SourceSystemId,
} from '@nexttransit/domain';
import { z } from 'zod';
import { sourceLevels } from './event-envelope.js';
import { textLimits } from './limits.js';

const id = <T extends string>() => z.uuid() as unknown as z.ZodType<T, string>;
const instant = z.iso.datetime({ offset: true });

export const meterKinds = ['KM', 'HOURS', 'CYCLES'] as const;
export const identifierKinds = ['REGISTRATION', 'CHASSIS', 'SERIAL_NUMBER'] as const;
export const assetLifecycles = ['DRAFT', 'ACTIVE', 'IN_TRANSFER', 'RETIRED'] as const;
export const importKinds = ['ASSET_REGISTER', 'METER_READING', 'EXPENSE', 'THIRD_PARTY', 'CONTRACT'] as const;
export const batchStatuses = ['RECEIVED', 'MAPPED', 'CHECKED', 'PUBLISHED', 'REJECTED'] as const;
export const recordStatuses = ['RECEIVED', 'VALID', 'WARNING', 'INVALID', 'EXCLUDED', 'PUBLISHED', 'DUPLICATE'] as const;
export const dateOrders = ['DMY', 'MDY', 'YMD'] as const;
export const decimalSeparators = [',', '.'] as const;

const meterKind = z.enum(meterKinds);
const identifierKind = z.enum(identifierKinds);

/** Un texte sur une ligne, sans caractère de contrôle : il peut finir dans un message ou un export. */
const line = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u);
/** Champ facultatif : vide ou `null` veut dire absent, jamais zéro ni texte par défaut. */
const optionalLine = (max: number) =>
  z
    .union([line(max), z.literal(''), z.null()])
    .transform((value) => (value === '' ? null : value))
    .nullable();
/** Décimale exacte en texte, avec un point : jamais un nombre à virgule flottante. */
const decimal = z.string().regex(/^\d{1,12}(\.\d{1,6})?$/);
/**
 * Heure locale du client, sans décalage (« 2026-12-21T08:30 ») : l'API la lit dans le fuseau du client actif,
 * jamais dans celui du navigateur ni du serveur.
 */
export const localDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/);
const calendarDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export { line as textLine, optionalLine as optionalTextLine };

// ————— Organisation —————

/** Permissions pour lesquelles un écran demande les lieux permis. */
export const placePurposes = [
  'asset.read',
  'asset.manage',
  'downtime_cost.read',
  'meter.record',
  'expense.read',
  'expense.manage',
  'contract.read',
  'contract.manage',
  'contract.confirm',
  'import.read',
  'import.manage',
  'alert.treat',
] as const;
export const placesQuery = z.strictObject({ for: z.enum(placePurposes) });
export const legalEntityRequest = z.strictObject({ code: line(textLimits.shortCode), name: line(textLimits.name) });
export const siteRequest = z.strictObject({ parentId: id<OrgNodeId>(), code: line(textLimits.shortCode), name: line(textLimits.name) });
export const placesResponse = z.array(
  z.strictObject({
    id: id<OrgNodeId>(),
    type: z.enum(['LEGAL_ENTITY', 'BUSINESS_UNIT', 'SITE', 'TEAM']),
    parentId: id<OrgNodeId>().nullable(),
    code: z.string(),
    name: z.string(),
    /** L'entité juridique qui porte ce lieu ; `null` s'il n'est rattaché à aucune. */
    legalEntityId: id<LegalEntityId>().nullable(),
    /** Terminé, ou dans un nœud terminé : il se lit, il ne change plus. */
    closed: z.boolean(),
  }),
);

// ————— Classes d'actifs —————

export const assetClassRequest = z.strictObject({
  code: line(textLimits.shortCode),
  name: line(textLimits.name),
  meters: z
    .array(z.strictObject({ kind: meterKind, maxDailyUsage: decimal.nullable() }))
    .max(meterKinds.length),
  requiredIdentifiers: z.array(identifierKind).max(identifierKinds.length),
});
/** `null` retire la limite : aucun saut n'est plus jugé pour ce compteur. */
export const dailyMaximumRequest = z.strictObject({ kind: meterKind, maxDailyUsage: decimal.nullable() });
export const assetClassesResponse = z.array(
  z.strictObject({
    id: id<AssetClassId>(),
    code: z.string(),
    name: z.string(),
    requiredIdentifiers: z.array(identifierKind),
    meters: z.array(z.strictObject({ kind: meterKind, maxDailyUsage: z.string().nullable() })),
  }),
);

// ————— Actifs —————

export const assetRequest = z.strictObject({
  siteNodeId: id<OrgNodeId>(),
  classId: id<AssetClassId>(),
  internalCode: line(textLimits.code),
  identifiers: z.strictObject({
    REGISTRATION: optionalLine(textLimits.code),
    CHASSIS: optionalLine(textLimits.code),
    SERIAL_NUMBER: optionalLine(textLimits.code),
  }),
  make: optionalLine(textLimits.name),
  model: optionalLine(textLimits.name),
  modelYear: z.number().int().nullable(),
  commissionedOn: calendarDate.nullable(),
  /** Premiers relevés, facultatifs, en heure locale du client. */
  readings: z
    .array(z.strictObject({ kind: meterKind, value: decimal, readAt: localDateTime }))
    .max(meterKinds.length),
});
export const readingRequest = z.strictObject({ kind: meterKind, value: decimal, readAt: localDateTime });

const missingField = z.enum([
  'make',
  'model',
  'modelYear',
  'commissionedOn',
  'REGISTRATION',
  'CHASSIS',
  'SERIAL_NUMBER',
  'reading.KM',
  'reading.HOURS',
  'reading.CYCLES',
]);
export const assetSummary = z.strictObject({
  id: id<AssetId>(),
  internalCode: z.string(),
  classId: id<AssetClassId>(),
  classCode: z.string(),
  className: z.string(),
  lifecycle: z.enum(assetLifecycles),
  siteNodeId: id<OrgNodeId>(),
  siteName: z.string(),
  legalEntityId: id<LegalEntityId>().nullable(),
  make: z.string().nullable(),
  model: z.string().nullable(),
  modelYear: z.number().nullable(),
  commissionedOn: z.string().nullable(),
  /** Jour de sortie du parc ; `null` : actif présent, ou jour inconnu. */
  exitedOn: z.string().nullable(),
  identifiers: z.array(z.strictObject({ kind: identifierKind, value: z.string() })),
  /** `lastValue: null` : aucun relevé valide, jamais zéro. */
  meters: z.array(
    z.strictObject({
      kind: meterKind,
      unitCode: z.string(),
      lastValue: z.string().nullable(),
      lastReadAt: instant.nullable(),
    }),
  ),
  missing: z.array(missingField),
  imported: z.boolean(),
});
/** `truncated` : la liste s'arrête à la taille de page ; il y a d'autres lignes. */
export const assetsResponse = z.strictObject({ items: z.array(assetSummary), truncated: z.boolean() });
export const readingsResponse = z.strictObject({
  items: z.array(
    z.strictObject({
      id: id<MeterReadingId>(),
      kind: meterKind,
      unitCode: z.string(),
      value: z.string(),
      readAt: instant,
      sourceLevel: z.enum(sourceLevels),
      imported: z.boolean(),
      quality: z.enum(['VALID', 'QUARANTINED']),
      qualityReason: z.enum(['DECREASE', 'JUMP']).nullable(),
    }),
  ),
  truncated: z.boolean(),
});
export const recordedReadingResponse = z.strictObject({
  id: id<MeterReadingId>(),
  quality: z.enum(['VALID', 'QUARANTINED']),
  qualityReason: z.enum(['DECREASE', 'JUMP']).nullable(),
});

// ————— Import —————

export const sourceRequest = z.strictObject({
  name: line(textLimits.name),
  sourceLevel: z.enum(sourceLevels),
});
export const sourcesResponse = z.array(
  z.strictObject({
    id: id<SourceSystemId>(),
    name: z.string(),
    sourceLevel: z.enum(sourceLevels),
    ownerId: id<MembershipId>(),
  }),
);
/** Le fichier voyage en base64 dans le JSON : l'API n'accepte que du JSON (protection CSRF). */
export const depositRequest = z.strictObject({
  sourceId: id<SourceSystemId>(),
  kind: z.enum(importKinds),
  legalEntityId: id<LegalEntityId>(),
  siteNodeId: id<OrgNodeId>().nullable(),
  fileName: z.string().max(textLimits.fileName),
  content: z.base64(),
});
export const mappingRequest = z.strictObject({
  fields: z.record(z.string().max(textLimits.code), z.string().max(textLimits.note)),
  dateOrder: z.enum(dateOrders),
  decimalSeparator: z.enum(decimalSeparators),
});
export const reasonRequest = z.strictObject({ reason: z.string().trim().min(1).max(textLimits.note) });
export const publicationRequest = z.strictObject({ acceptedWarnings: z.number().int().min(0) });
export const recordsQuery = z.strictObject({
  status: z.enum(recordStatuses).optional(),
  after: z.coerce.number().int().min(0).optional(),
});

const counts = z.strictObject(Object.fromEntries(recordStatuses.map((status) => [status, z.number()])) as Record<
  (typeof recordStatuses)[number],
  z.ZodNumber
>);
const batchSummary = {
  id: id<IngestionBatchId>(),
  sourceId: id<SourceSystemId>(),
  kind: z.enum(importKinds),
  fileName: z.string(),
  fileHash: z.string(),
  rowCount: z.number(),
  status: z.enum(batchStatuses),
  mappingVersion: z.number().nullable(),
  createdAt: instant,
  createdBy: id<MembershipId>(),
  decidedAt: instant.nullable(),
  decidedBy: id<MembershipId>().nullable(),
  rejectionReason: z.string().nullable(),
  acceptedWarnings: z.number().nullable(),
};
const mapping = z.strictObject({
  fields: z.record(z.string(), z.string()),
  dateOrder: z.enum(dateOrders),
  decimalSeparator: z.enum(decimalSeparators),
});
export const batchesResponse = z.array(z.strictObject(batchSummary));
export const batchResponse = z.strictObject({
  ...batchSummary,
  headers: z.array(z.string()),
  counts,
  /** Champs attendus pour cette nature, dans l'ordre de l'écran. */
  fields: z.array(z.strictObject({ name: z.string(), required: z.boolean() })),
  /** Correspondance du lot ; avant la première, la dernière de la source pour cette nature, proposée. */
  mapping: mapping.nullable(),
});
export const depositResponse = z.strictObject({ batchId: id<IngestionBatchId>(), rowCount: z.number() });
export const recordsResponse = z.strictObject({
  items: z.array(z.strictObject({
    id: id<SourceRecordId>(),
    rowNumber: z.number(),
    raw: z.array(z.string()),
    status: z.enum(recordStatuses),
    normalized: z.record(z.string(), z.string()).nullable(),
    issues: z.array(
      z.strictObject({
        code: z.string(),
        severity: z.enum(['RED', 'AMBER']),
        field: z.string().optional(),
        /** Faits à montrer avec le texte du problème (packages/contracts, RegistryIssue). */
        details: z.record(z.string(), z.string()).optional(),
      }),
    ),
    excludedAt: instant.nullable(),
    excludedBy: id<MembershipId>().nullable(),
    exclusionReason: z.string().nullable(),
  })),
  truncated: z.boolean(),
});
export const publicationResponse = z.strictObject({
  outcome: z.enum(['PUBLISHED', 'BLOCKED', 'NEEDS_ACCEPTANCE']),
  /** Lignes publiées par cette publication ; 0 si elle n'a pas eu lieu. */
  publishedCount: z.number(),
  counts,
});

export type PlacesResponse = z.infer<typeof placesResponse>;
export type AssetClassesResponse = z.infer<typeof assetClassesResponse>;
export type AssetSummaryResponse = z.infer<typeof assetSummary>;
export type AssetsResponse = z.infer<typeof assetsResponse>;
export type ReadingsResponse = z.infer<typeof readingsResponse>;
export type RecordedReadingResponse = z.infer<typeof recordedReadingResponse>;
export type SourcesResponse = z.infer<typeof sourcesResponse>;
export type BatchesResponse = z.infer<typeof batchesResponse>;
export type BatchResponse = z.infer<typeof batchResponse>;
export type DepositResponse = z.infer<typeof depositResponse>;
export type RecordsResponse = z.infer<typeof recordsResponse>;
export type PublicationResponse = z.infer<typeof publicationResponse>;
export type MeterKindCode = (typeof meterKinds)[number];
export type IdentifierKindCode = (typeof identifierKinds)[number];
export type ImportKindCode = (typeof importKinds)[number];
export type RecordStatusCode = (typeof recordStatuses)[number];
