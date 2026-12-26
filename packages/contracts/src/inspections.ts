// Contrats des inspections mesurées (étape 3, mission 3.6).
// Une mesure se compare à la limite réglée par le client ; sans limite, elle se garde sans jugement (`NO_LIMIT`).
// Une mesure fausse ne s'efface jamais : elle s'écarte avec son motif.
import type {
  AssetClassId,
  AssetId,
  InspectionLimitId,
  InspectionMeasurementId,
} from '@nexttransit/domain';
import { z } from 'zod';
import { localDateTime, optionalTextLine, textLine } from './fleet.js';
import { textLimits } from './limits.js';
import { assetSystemCode } from './maintenance.js';

const id = <T extends string>() => z.uuid() as unknown as z.ZodType<T, string>;
const instant = z.iso.datetime({ offset: true });
const day = z.iso.date();

/** `MIN_OK` : >= seuil est conforme (ex. profondeur pneu) ; `MAX_OK` : <= seuil est conforme (ex. jeu, température). */
export const inspectionDirections = ['MIN_OK', 'MAX_OK'] as const;
export const inspectionVerdicts = ['OK', 'WARNING', 'CRITICAL', 'NO_LIMIT'] as const;

/** Code de mesure saisi en majuscules (ex. `TREAD_DEPTH`, `PAD_THICKNESS`, `BATTERY_VOLTAGE`). */
export const inspectionMetricCode = z
  .string()
  .max(textLimits.shortCode)
  .regex(/^[A-Z][A-Z0-9_]*$/);

/** Unité de mesure courte (ex. `mm`, `V`, `bar`, `C`). */
export const inspectionUnit = z.string().trim().min(1).max(16);

/** Valeur numérique exacte en texte (jusqu'à 4 décimales, sans arrondi flottant). */
export const inspectionValue = z.string().regex(/^-?\d{1,10}(\.\d{1,4})?$/);

export const inspectionLimitRequest = z
  .strictObject({
    classId: id<AssetClassId>().nullable(),
    assetId: id<AssetId>().nullable(),
    systemCode: assetSystemCode.nullish(),
    metricCode: inspectionMetricCode,
    unit: inspectionUnit,
    direction: z.enum(inspectionDirections),
    /** Premier jour d'application, au calendrier du client. */
    validFrom: day,
    /** Mettre les deux à `null` retire la limite à partir de `validFrom`. */
    warningLimit: inspectionValue.nullable(),
    criticalLimit: inspectionValue.nullable(),
  })
  .refine((data) => (data.classId === null) !== (data.assetId === null), {
    message: 'Choisir une classe d’actifs ou un actif, jamais les deux ni aucun',
  });

export const inspectionLimitResponse = z.strictObject({
  limitId: id<InspectionLimitId>(),
});

export const inspectionLimitsListResponse = z.strictObject({
  items: z.array(
    z.strictObject({
      id: id<InspectionLimitId>(),
      classId: id<AssetClassId>().nullable(),
      assetId: id<AssetId>().nullable(),
      systemCode: assetSystemCode.nullable(),
      metricCode: inspectionMetricCode,
      unit: z.string(),
      direction: z.enum(inspectionDirections),
      validFrom: day,
      warningLimit: z.string().nullable(),
      criticalLimit: z.string().nullable(),
      createdAt: instant,
      createdByName: z.string().nullable(),
    }),
  ),
});

export const inspectionMeasurementRequest = z.strictObject({
  systemCode: assetSystemCode.nullish(),
  metricCode: inspectionMetricCode,
  /** Position optionnelle (ex. `FL`, `RL_OUT`). */
  positionCode: optionalTextLine(textLimits.shortCode),
  value: inspectionValue,
  unit: inspectionUnit,
  /** Heure locale du client à laquelle la mesure a été prise. */
  measuredAt: localDateTime,
  note: optionalTextLine(textLimits.note),
});

export const inspectionMeasurementResponse = z.strictObject({
  measurementId: id<InspectionMeasurementId>(),
  verdict: z.enum(inspectionVerdicts),
  limitId: id<InspectionLimitId>().nullable(),
});

export const discardMeasurementRequest = z.strictObject({
  reason: textLine(textLimits.note),
});

export const inspectionMeasurementsListResponse = z.strictObject({
  items: z.array(
    z.strictObject({
      id: id<InspectionMeasurementId>(),
      assetId: id<AssetId>(),
      systemCode: assetSystemCode.nullable(),
      metricCode: inspectionMetricCode,
      positionCode: z.string().nullable(),
      value: z.string(),
      unit: z.string(),
      measuredAt: instant,
      recordedAt: instant,
      note: z.string().nullable(),
      limitId: id<InspectionLimitId>().nullable(),
      verdict: z.enum(inspectionVerdicts),
      discardedAt: instant.nullable(),
      discardReason: z.string().nullable(),
    }),
  ),
  truncated: z.boolean(),
});

export type InspectionLimitResponse = z.infer<typeof inspectionLimitResponse>;
export type InspectionLimitsListResponse = z.infer<typeof inspectionLimitsListResponse>;
export type InspectionMeasurementResponse = z.infer<typeof inspectionMeasurementResponse>;
export type InspectionMeasurementsListResponse = z.infer<typeof inspectionMeasurementsListResponse>;
