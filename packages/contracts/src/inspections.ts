// Inspections mesurées (§21 « Limites d'inspection », ARB-34 ; mission 3.6) : ce que le client mesure, ses limites, les
// mesures prises à la main. La base compare et juge : aucun jugement n'arrive dans une demande.
import type { AssetClassId, AssetId, InspectionId, InspectionLimitId, InspectionMeasurementId, MeasurementPointId } from '@nexttransit/domain';
import { z } from 'zod';
import { localDateTime, meterKinds, optionalTextLine, textLine } from './fleet.js';
import { lastPage, listLimits, textLimits, validityDaysMaximum } from './limits.js';
import { assetSystemCode } from './maintenance.js';

const id = <T extends string>() => z.uuid() as unknown as z.ZodType<T, string>;
const instant = z.iso.datetime({ offset: true });
const day = z.iso.date();
const count = z.number().int().nonnegative();
/** Décimale exacte en texte, avec un point ; une température peut être négative. */
const measure = z.string().regex(/^-?\d{1,9}(\.\d{1,3})?$/);
const positiveMeasure = z.string().regex(/^\d{1,9}(\.\d{1,3})?$/);
/** Code d'une unité de la liste commune (`GET /measurement-units`). */
const unitCode = z.string().max(textLimits.shortCode).regex(/^[A-Z][A-Z0-9_]*$/);
const meterKind = z.enum(meterKinds);
const distinct = (list: readonly string[]) => new Set(list).size === list.length;

/** Limite atteinte ou dépassée ; seuil d'alerte atteint ; dans les limites ; le client n'a fixé aucune limite. */
export const inspectionVerdicts = ['CRITICAL', 'WARNING', 'OK', 'NO_LIMIT'] as const;
/** Pourquoi une mesure est à refaire : trop ancienne selon la durée du client, ou jamais faite alors qu'il en a donné une. */
export const redoReasons = ['EXPIRED', 'NEVER'] as const;
/** Ce qui demande un regard : une limite, un seuil d'alerte, une mesure à refaire. */
export const measurementWatches = ['CRITICAL', 'WARNING', 'REDO'] as const;
const verdict = z.enum(inspectionVerdicts);

/** Unités dont une valeur courante passe sous zéro : le pavé décimal de certains téléphones n'a pas de signe moins. */
export const signedMeasurementUnits: readonly string[] = ['CELSIUS', 'AMPERE'];

/** Le réglage d'un point. `null` : pas encore donné, et rien n'est supposé à la place. */
const settings = {
  lowLimit: measure.nullable(),
  /** Prévient avant la limite ; il n'existe pas sans elle. */
  lowWarning: measure.nullable(),
  highWarning: measure.nullable(),
  highLimit: measure.nullable(),
  /** Écart le plus grand entre l'instrument et la vraie valeur, dans l'unité du point. */
  readingError: positiveMeasure.nullable(),
  /** Jours pendant lesquels une mesure vaut encore. */
  validityDays: z.number().int().min(1).max(validityDaysMaximum).nullable(),
};

export const measurementPointRequest = z.strictObject({
  classId: id<AssetClassId>(),
  systemCode: assetSystemCode.nullable(),
  name: textLine(textLimits.name),
  /** Où : « avant gauche ». */
  position: optionalTextLine(textLimits.name),
  /** Comment. */
  method: textLine(textLimits.note),
  conditions: optionalTextLine(textLimits.note),
  unitCode,
  ...settings,
});
export const measurementPointCreatedResponse = z.strictObject({ pointId: id<MeasurementPointId>() });
export const inspectionLimitRequest = z.strictObject({
  /** `null` : toute la classe du point. */
  assetId: id<AssetId>().nullable(),
  /** Le réglage que la personne a sous les yeux ; `null` : aucun. Un autre a écrit depuis : refus. */
  seenId: id<InspectionLimitId>().nullable(),
  ...settings,
});
/** L'actif reprend les limites de sa classe. */
export const inspectionLimitReturnRequest = z.strictObject({ assetId: id<AssetId>(), seenId: id<InspectionLimitId>() });

const limits = z.strictObject({
  id: id<InspectionLimitId>(),
  /** Propre à cet actif, à la place de celui de sa classe. */
  own: z.boolean(),
  lowLimit: z.string().nullable(),
  lowWarning: z.string().nullable(),
  highWarning: z.string().nullable(),
  highLimit: z.string().nullable(),
  readingError: z.string().nullable(),
  validityDays: count.nullable(),
});
const point = z.strictObject({
  id: id<MeasurementPointId>(),
  systemCode: assetSystemCode.nullable(),
  name: z.string(),
  position: z.string().nullable(),
  method: z.string(),
  conditions: z.string().nullable(),
  unitCode,
});

export const measurementPointsResponse = z.strictObject({
  /** Un point vaut pour toute une classe : il demande le droit sur tout le client. */
  canManage: z.boolean(),
  /** Points en vigueur, par classe puis par nom. */
  items: z.array(
    z.strictObject({
      ...point.shape,
      classId: id<AssetClassId>(),
      className: z.string(),
      /** `null` : en attente de réglage. */
      limits: limits.nullable(),
      changedAt: instant.nullable(),
      /** Qui a écrit ce réglage ; `null` : personne encore, ou un ancien membre. */
      changedBy: z.string().nullable(),
      /** Équipements visibles qui ont leurs propres limites. */
      assetsWithOwn: count,
    }),
  ),
});

const threeLanguages = z.strictObject({ fr: z.string(), ar: z.string(), en: z.string() });
/** Les unités de mesure, communes à tous les clients. Le libellé est le symbole, montré à côté de la valeur. */
export const measurementUnitsResponse = z.strictObject({
  items: z.array(z.strictObject({ code: unitCode, label: threeLanguages, examples: threeLanguages.nullable(), retired: z.boolean() })),
});

export const inspectionRequest = z.strictObject({
  /** Heure locale du client. */
  inspectedAt: localDateTime,
  note: optionalTextLine(textLimits.note),
  /** Seulement les points mesurés. */
  measurements: z
    .array(z.strictObject({ pointId: id<MeasurementPointId>(), value: measure }))
    .min(1)
    .max(listLimits.inspectionMeasurements)
    .refine((list) => distinct(list.map(({ pointId }) => pointId))),
  /** Compteurs relevés à la même heure : ils se gardent avec les autres relevés de l'actif. */
  readings: z
    .array(z.strictObject({ kind: meterKind, value: positiveMeasure }))
    .max(meterKinds.length)
    .refine((list) => distinct(list.map(({ kind }) => kind))),
});
const quality = z.enum(['VALID', 'QUARANTINED']);
export const inspectionRecordedResponse = z.strictObject({
  inspectionId: id<InspectionId>(),
  measurements: z.array(z.strictObject({ id: id<InspectionMeasurementId>(), pointId: id<MeasurementPointId>(), verdict })),
  /** Un relevé douteux n'empêche pas l'inspection ; il reste marqué. */
  readings: z.array(z.strictObject({ kind: meterKind, quality })),
});

export const discardMeasurementRequest = z.strictObject({
  reason: textLine(textLimits.note),
  /** La valeur juste, si elle est connue ; `null` : le point est à mesurer de nouveau. */
  value: measure.nullable(),
});
export const discardMeasurementResponse = z.strictObject({
  corrected: z.strictObject({ id: id<InspectionMeasurementId>(), verdict }).nullable(),
});

const latest = z.strictObject({
  id: id<InspectionMeasurementId>(),
  value: z.string(),
  measuredAt: instant,
  /** Face aux limites en vigueur aujourd'hui. */
  verdict,
  /** Le jugement figé à la saisie : il ne change jamais. Différent de `verdict` : les limites ont changé depuis. */
  recordedVerdict: verdict,
});
const followed = {
  limits: limits.nullable(),
  /** Dernière mesure valable ; `null` : aucune. */
  latest: latest.nullable(),
  redo: z.enum(redoReasons).nullable(),
  /** Dernier jour où la mesure vaut encore, selon la durée donnée par le client. */
  validUntil: day.nullable(),
};

export const assetInspectionsResponse = z.strictObject({
  canRecord: z.boolean(),
  canManage: z.boolean(),
  /** Compteurs que la personne peut relever en même temps. */
  meters: z.array(meterKind),
  /** Points en vigueur de la classe de l'actif. */
  points: z.array(z.strictObject({ ...point.shape, ...followed })),
  /** De la plus récente à la plus ancienne, mesures écartées comprises. */
  inspections: z.array(
    z.strictObject({
      id: id<InspectionId>(),
      inspectedAt: instant,
      note: z.string().nullable(),
      recordedBy: z.string().nullable(),
      readings: z.array(z.strictObject({ kind: meterKind, value: z.string(), quality })),
      measurements: z.array(
        z.strictObject({
          id: id<InspectionMeasurementId>(),
          point: point.pick({ id: true, name: true, position: true, systemCode: true, unitCode: true }),
          value: z.string(),
          verdict,
          /** Le réglage du jour de la mesure. */
          limits: limits.nullable(),
          /** Elle corrige une mesure écartée de la même inspection. */
          correction: z.boolean(),
          discarded: z.strictObject({ at: instant, by: z.string().nullable(), reason: z.string() }).nullable(),
          canDiscard: z.boolean(),
        }),
      ),
    }),
  ),
  truncated: z.boolean(),
});

export const measurementWatchQuery = z.strictObject({
  watch: z.enum(measurementWatches).optional(),
  page: z.coerce.number().int().min(1).max(lastPage).default(1),
});
/** Ce qui demande un regard, sur tous les équipements en service visibles ; la limite atteinte d'abord. */
export const measurementWatchResponse = z.strictObject({
  counts: z.strictObject({ CRITICAL: count, WARNING: count, REDO: count }),
  /** Points en vigueur ; zéro : rien à mesurer. */
  points: count,
  watch: z.enum(measurementWatches).nullable(),
  items: z.array(
    z.strictObject({
      asset: z.strictObject({ id: id<AssetId>(), internalCode: z.string(), className: z.string(), siteName: z.string() }),
      point,
      ...followed,
    }),
  ),
  page: z.number().int().positive(),
  pages: z.number().int().positive(),
});

export type InspectionVerdictCode = (typeof inspectionVerdicts)[number];
export type MeasurementWatchCode = (typeof measurementWatches)[number];
export type InspectionLimits = z.infer<typeof limits>;
export type MeasurementPointsResponse = z.infer<typeof measurementPointsResponse>;
export type MeasurementUnitsResponse = z.infer<typeof measurementUnitsResponse>;
export type InspectionRecordedResponse = z.infer<typeof inspectionRecordedResponse>;
export type DiscardMeasurementResponse = z.infer<typeof discardMeasurementResponse>;
export type AssetInspectionsResponse = z.infer<typeof assetInspectionsResponse>;
export type MeasurementWatchResponse = z.infer<typeof measurementWatchResponse>;
