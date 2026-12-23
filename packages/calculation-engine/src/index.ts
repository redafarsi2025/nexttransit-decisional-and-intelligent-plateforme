// Calculs partagés et versionnés. Des fonctions pures : aucune lecture de base, aucune horloge, aucun texte affiché.
// Aucune valeur par défaut non plus : limites, minimums et précisions viennent du client ou de son pack.
export type { Fitting, MeterReading, UsageUnit } from './part-usage.js';
export { unitCost, type MeterPoint, type UnitCost, type UnitCostInput } from './unit-cost.js';
export { unevenWear, type TireZone, type UnevenWear, type UnevenWearInput } from './uneven-wear.js';
export {
  wearTrend,
  type ExclusionReason,
  type Projection,
  type Range,
  type WearMeasurement,
  type WearOutcome,
  type WearTrend,
  type WearTrendInput,
  type WearTrendSettings,
} from './wear-trend.js';
