// Calculs partagés et versionnés. Des fonctions pures : aucune lecture de base, aucune horloge, aucun texte affiché.
// Aucune valeur par défaut non plus : limites, minimums et précisions viennent du client ou de son pack.
export {
  fleetAvailability,
  unplannedFormula,
  type AssetAvailability,
  type AssetState,
  type Availability,
  type AvailabilityInput,
  type AvailabilityTotals,
  type Stop,
  type TrackedAsset,
} from './availability.js';
export {
  caeRuleVersions,
  classMedian,
  judgeCost,
  judgeDocument,
  judgeMeter,
  judgeRepeat,
  judgeService,
  judgeStop,
  type CostInput,
  type MeterInput,
  type RepeatInput,
  type RuleResult,
  type StopInput,
} from './cae-rules.js';
export { documentCover, type Cover, type CoverDocument, type CoverState } from './document-cover.js';
export {
  downtimeCost,
  stopSteps,
  type CostedStop,
  type DailyCost,
  type DowntimeCost,
  type Money,
  type StepTime,
  type StopStep,
  type StopTime,
  type StopTrack,
  type TrackStep,
} from './downtime-cost.js';
export {
  earliestFirst,
  serviceDue,
  serviceDueFormula,
  type CriterionDue,
  type ServiceBaseline,
  type ServiceCriterion,
  type ServiceCriterionKind,
  type ServiceDue,
  type ServiceDueInput,
  type ServiceGap,
  type ServiceMeter,
  type ServiceMeterKind,
  type ServicePoint,
  type ServiceState,
  type ServiceUsage,
} from './service-due.js';
export {
  maintenanceFormulas,
  meanDuration,
  repairDuration,
  repeatedRepairs,
  shareOf,
  usagePerFailure,
  type DatedRepair,
  type FailureInterval,
  type RepairStep,
} from './maintenance-indicators.js';
export { recordedSpending, type RecordedSpending } from './spending.js';
export { compareExact, subtractExact, sumExact } from './exact.js';
export {
  atAveragePrice,
  fuelConsumption,
  fuelDrift,
  fuelIntervals,
  type FillRole,
  type FuelConsumption,
  type FuelDrift,
  type FuelDriftSettings,
  type FuelFill,
  type FuelInterval,
} from './fuel-use.js';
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
