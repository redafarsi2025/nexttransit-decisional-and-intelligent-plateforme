// Registre commun des indicateurs (§16.1, §16.2). Deux contrats : celui des modules qui calculent un indicateur, rendu
// au registre (modules/kpi) sans que l'un importe l'autre ; et celui de l'API, le même pour tous les indicateurs.
import type { KpiResultId, MembershipId, OrgNodeId } from '@nexttransit/domain';
import { z } from 'zod';
import { earliestDay, lastPage } from './limits.js';

const id = <T extends string>() => z.uuid() as unknown as z.ZodType<T, string>;
const instant = z.iso.datetime({ offset: true });
/** Un jour qui existe au calendrier ; PostgreSQL ne connaît pas l'an 0. */
const day = z.iso.date();
const currency = z.string().regex(/^[A-Z]{3}$/);
/** Décimale exacte en texte, avec son signe : une part de ligne peut se retrancher. */
const exact = z.string().regex(/^-?\d+(\.\d{1,6})?$/);

/** Les indicateurs du registre, dans l'ordre d'affichage. Leurs définitions sont en base (kpi_definition). */
export const indicatorCodes = ['FL-01', 'FL-02', 'FL-20', 'DP-01', 'FL-08', 'FL-09', 'FL-10', 'FL-03', 'FL-04', 'FL-07', 'FL-14', 'FL-15'] as const;
export type IndicatorCode = (typeof indicatorCodes)[number];
/** Tout ce que la personne lit, un lieu et ce qu'il contient, un équipement, un contrat ou un chantier. */
export const indicatorSubjects = ['ALL', 'NODE', 'ASSET', 'CONTRACT'] as const;
export type IndicatorSubjectKind = (typeof indicatorSubjects)[number];
/**
 * Durées en millisecondes entières, pourcentages et montants en décimales. `PERCENT` : une part de temps ; `SHARE` : une part
 * d'un nombre d'enregistrements ; `COUNT` : ce nombre ; `USE_PER_FAILURE` : l'usage moyen entre deux pannes.
 */
export const indicatorUnits = ['PERCENT', 'DURATION', 'MONEY', 'MONEY_PER_USE', 'LITRES_PER_USE', 'SHARE', 'COUNT', 'USE_PER_FAILURE'] as const;
type IndicatorUnit = (typeof indicatorUnits)[number];
export const indicatorDomains = ['EQUIPMENT', 'SPENDING'] as const;
export const indicatorStewards = ['ASSETS', 'MAINTENANCE', 'CONTROLLING'] as const;
export const indicatorDirections = ['UP', 'DOWN', 'NEUTRAL'] as const;
export const indicatorNatures = ['CALCULATED', 'ESTIMATED'] as const;
export const indicatorMeters = ['KM', 'HOURS'] as const;
/** Unités qui se rapportent au compteur choisi. */
export const isPerUse = (unit: IndicatorUnit): boolean => unit === 'MONEY_PER_USE' || unit === 'LITRES_PER_USE' || unit === 'USE_PER_FAILURE';
/** Ce que portent les lignes d'un indicateur : un taux se compte en durées, un coût en montants. */
export const indicatorLineUnits = ['DURATION', 'MONEY', 'LITRES', 'COUNT', 'USE'] as const;
export type IndicatorLineUnit = (typeof indicatorLineUnits)[number];
export const lineUnitOf = {
  PERCENT: 'DURATION',
  DURATION: 'DURATION',
  MONEY: 'MONEY',
  MONEY_PER_USE: 'MONEY',
  LITRES_PER_USE: 'LITRES',
  SHARE: 'COUNT',
  COUNT: 'COUNT',
  USE_PER_FAILURE: 'USE',
} as const satisfies Record<IndicatorUnit, IndicatorLineUnit>;
/** Ce que compte le dénominateur d'un rapport : du temps suivi, un usage, ou un nombre d'enregistrements. */
export const baseUnitOf = {
  PERCENT: 'DURATION',
  DURATION: 'COUNT',
  MONEY: 'COUNT',
  MONEY_PER_USE: 'USE',
  LITRES_PER_USE: 'USE',
  SHARE: 'COUNT',
  COUNT: 'COUNT',
  USE_PER_FAILURE: 'COUNT',
} as const satisfies Record<IndicatorUnit, IndicatorLineUnit>;
export type IndicatorMeter = (typeof indicatorMeters)[number];

/** Droits que peut demander la lecture d'un indicateur : ceux de ses données, dits par sa définition. */
export const indicatorPermissions = ['asset.read', 'downtime_cost.read', 'expense.read', 'fuel.read'] as const;
export type IndicatorPermission = (typeof indicatorPermissions)[number];

/** Ce qui empêche le calcul : une donnée absente n'est jamais zéro. */
export const indicatorMissing = [
  'TRACKED_ASSETS',
  'DAILY_COST',
  'EXPENSES',
  'TWO_READINGS',
  'CONSISTENT_READINGS',
  'USAGE',
  'TWO_FULL_TANKS',
  'LITRES',
  'SERVICE_PLANS',
  'KNOWN_DUES',
  'SERVICES',
  'TODAY',
  'REPAIR_WINDOW',
  'NAMED_REPAIRS',
  'REPAIRS',
  'ENOUGH_FAILURES',
] as const;
export type IndicatorMissing = (typeof indicatorMissing)[number];
/** Ce que le calcul n'a pas pu voir ou compter, à côté de sa valeur. */
export const indicatorGaps = [
  'UNKNOWN_STATE',
  'NO_DAILY_COST',
  'COST_HIDDEN',
  'OTHER_CURRENCY',
  'OTHER_COST_CURRENCY',
  'MONTHS_WITHOUT_EXPENSE',
  'SET_ASIDE_METERS',
  'FULL_TANK_NOT_SAID',
  'FULL_TANK_WITHOUT_METER',
  'WITHOUT_LITRES',
  'READABLE_PLACES_ONLY',
  'UNKNOWN_DUES',
  'UNKNOWN_TOLERANCE',
  'REPAIR_WINDOW',
  'UNNAMED_SYSTEM',
  'NEVER_STARTED',
  'WITHOUT_USAGE',
  'MINIMUM_FAILURES',
] as const;
export const indicatorRecords = ['ASSET', 'DOWNTIME', 'EXPENSE', 'METER_READING', 'EXPENSE_METER', 'WORK_ORDER', 'SERVICE'] as const;
/** Pourquoi une ligne compte. */
export const countedReasons = ['TRACKED_TIME', 'UNPLANNED', 'PLANNED', 'SPENT', 'FIRST_METER', 'LAST_METER', 'FUEL_USED', 'ON_TIME', 'LATE', 'OVERDUE', 'REPEATED', 'NOT_REPEATED', 'REPAIRED', 'USED', 'FAILURE'] as const;
/** Pourquoi une ligne est écartée. Un arrêt planifié compte pour FL-01, pas pour FL-02. */
export const excludedReasons = [
  'UNKNOWN_STATE',
  'NOT_ACTIVATED',
  'OUTSIDE_PERIOD',
  'PLANNED',
  'NO_DAILY_COST',
  'COST_HIDDEN',
  'OTHER_CURRENCY',
  'CANCELLED',
  'BEFORE_FIRST_METER',
  'AFTER_LAST_METER',
  'NO_USAGE',
  'NO_EXPENSE',
  'BEFORE_FULL_TANK',
  'AFTER_FULL_TANK',
  'NOT_MEASURED',
  'UNKNOWN_DUE',
  'UNKNOWN_TOLERANCE',
  'UNNAMED_SYSTEM',
  'NEVER_STARTED',
  'NO_WINDOW',
  'TOO_FEW_FAILURES',
] as const;
export type IndicatorReason = (typeof countedReasons)[number] | (typeof excludedReasons)[number];

const gap = z.strictObject({
  code: z.enum(indicatorGaps),
  count: z.number().int().positive().optional(),
  /** En millisecondes. */
  duration: z.number().int().positive().optional(),
});
export type IndicatorGap = z.infer<typeof gap>;

// ————— Ce qu'un module rend au registre —————

export type IndicatorSubject =
  | { kind: 'ALL' }
  /** Le lieu et tout ce qu'il contient. */
  | { kind: 'NODE'; id: OrgNodeId; nodes: readonly OrgNodeId[] }
  | { kind: 'ASSET'; id: string }
  /** Une dépense cite son contrat par son code. */
  | { kind: 'CONTRACT'; id: string; code: string };

export interface IndicatorQuestion {
  subject: IndicatorSubject;
  /** `to` est exclu et jamais dans le futur ; les jours sont inclus, au calendrier du client. */
  period: { from: Date; to: Date; firstDay: string; lastDay: string };
  /** Aucune somme entre deux devises : l'indicateur se calcule dans une seule. */
  currency: string;
  /** Pour un indicateur par unité d'usage ; `null` pour les autres indicateurs. */
  meter: IndicatorMeter | null;
}

/** Une ligne de la source, comptée ou écartée. Son libellé ne nomme ni une personne, ni un fournisseur (loi 18-07). */
export interface IndicatorLine {
  counted: boolean;
  reason: IndicatorReason;
  recordType: (typeof indicatorRecords)[number];
  recordId: string | null;
  /** L'enregistrement dont la page montre celui-ci. */
  parentId: string | null;
  label: string;
  /** Le lieu qui dit qui peut lire cette ligne. */
  nodeId: OrgNodeId;
  place: string;
  day: string | null;
  startedAt: Date | null;
  endedAt: Date | null;
  /** Part de la ligne dans le numérateur : comptées, elles en font la somme, à l'arrondi d'un montant près. */
  quantity: { value: string; unit: 'DURATION' | 'LITRES' | 'COUNT' | 'USE' } | { value: string; unit: 'MONEY'; currency: string } | null;
  /** Part dans le dénominateur d'un ratio : comptées, elles en font la somme exacte. */
  base: string | null;
  origin: 'ENTRY' | 'IMPORT' | null;
}

export interface IndicatorReading {
  formula: { id: IndicatorCode; version: number };
  outcome:
    | { status: 'COMPUTED'; value: string; numerator: string; denominator: string | null }
    | { status: 'INSUFFICIENT_DATA'; missing: IndicatorMissing };
  lines: IndicatorLine[];
  gaps: IndicatorGap[];
  /** Devises où il peut se calculer, sur ce sujet et cette période. */
  currencies: string[];
}

// ————— API —————

const code = z.enum(indicatorCodes);
const setting = {
  /** `null` : le client n'a pas fixé de cible. */
  target: exact.nullable(),
  /** `null` : le client n'a nommé personne ; `name` à `null` : la personne n'est plus membre. */
  responsible: z.strictObject({ membershipId: id<MembershipId>(), name: z.string().nullable() }).nullable(),
};
const definition = {
  code,
  version: z.number().int().positive(),
  since: day,
  /** Hypothèse ouverte dont dépend la formule (« O-03 »). */
  assumption: z.string().nullable(),
  domain: z.enum(indicatorDomains),
  steward: z.enum(indicatorStewards),
  unit: z.enum(indicatorUnits),
  direction: z.enum(indicatorDirections),
  nature: z.enum(indicatorNatures),
  aggregation: z.enum(['SUM', 'RATIO']),
  subjects: z.array(z.enum(indicatorSubjects)),
  acceptsTarget: z.boolean(),
};

export const indicatorsResponse = z.strictObject({
  indicators: z.array(
    z.strictObject({
      ...definition,
      highlighted: z.boolean(),
      ...setting,
      /** Qui a écrit ce réglage, et quand (§16.1) ; `null` : aucun réglage. `name` à `null` : plus membre. */
      setBy: z.strictObject({ at: instant, name: z.string().nullable() }).nullable(),
      /** La personne a, quelque part, le droit de lire ses données. */
      readable: z.boolean(),
    }),
  ),
  canManage: z.boolean(),
  /** Les membres actifs, pour nommer un responsable ; vide sans `canManage`. */
  members: z.array(z.strictObject({ membershipId: id<MembershipId>(), name: z.string() })),
});
export const indicatorSettingRequest = z.strictObject({
  target: z
    .string()
    .regex(/^\d{1,12}(\.\d{1,6})?$/)
    .nullable(),
  responsibleId: id<MembershipId>().nullable(),
});

const question = {
  from: day.optional(),
  to: day.optional(),
  currency: currency.optional(),
  meter: z.enum(indicatorMeters).optional(),
};
const linesPart = {
  part: z.enum(['counted', 'excluded']).default('counted'),
  page: z.coerce.number().int().min(1).max(lastPage).default(1),
};
/** Un sujet au plus ; aucun : tout ce que la personne lit. Aucun jour : le mois en cours. */
export const indicatorQuery = z
  .strictObject({
    ...question,
    asset: z.uuid().optional(),
    contract: z.uuid().optional(),
    node: z.uuid().optional(),
    ...linesPart,
  })
  .refine(({ from, to }) => (from === undefined) === (to === undefined), { path: ['to'] })
  .refine(({ from, to }) => from === undefined || to === undefined || from <= to, { path: ['to'] })
  .refine(({ from }) => from === undefined || from >= earliestDay, { path: ['from'] })
  .refine(({ asset, contract, node }) => [asset, contract, node].filter((one) => one !== undefined).length <= 1, {
    path: ['asset'],
  });
export const indicatorResultQuery = z.strictObject(linesPart);

const facts = {
  ...definition,
  target: setting.target,
  subject: z.strictObject({ kind: z.enum(indicatorSubjects), id: z.uuid().nullable(), label: z.string().nullable() }),
  period: z.strictObject({ firstDay: day, lastDay: day, from: instant, to: instant }),
  currency: currency.nullable(),
  meter: z.enum(indicatorMeters).nullable(),
  outcome: z.discriminatedUnion('status', [
    z.strictObject({
      status: z.literal('COMPUTED'),
      value: exact,
      numerator: exact,
      denominator: exact.nullable(),
      /** `null` : pas de cible. */
      targetReached: z.boolean().nullable(),
    }),
    z.strictObject({ status: z.literal('INSUFFICIENT_DATA'), missing: z.enum(indicatorMissing) }),
  ]),
  gaps: z.array(gap),
};
const line = z.strictObject({
  reason: z.enum([...new Set([...countedReasons, ...excludedReasons])]),
  recordType: z.enum(indicatorRecords),
  recordId: z.uuid().nullable(),
  parentId: z.uuid().nullable(),
  label: z.string(),
  place: z.string(),
  day: day.nullable(),
  startedAt: instant.nullable(),
  endedAt: instant.nullable(),
  quantity: exact.nullable(),
  unit: z.enum(indicatorLineUnits).nullable(),
  currency: currency.nullable(),
  base: exact.nullable(),
  origin: z.enum(['ENTRY', 'IMPORT']).nullable(),
});
/** Le panneau de preuves (§16.2), le même pour un calcul du moment et pour un résultat figé. */
export const indicatorResponse = z.strictObject({
  ...facts,
  /** Celui d'aujourd'hui ; un résultat figé n'en garde pas : toujours `null`, et l'écran n'en dit rien. */
  responsible: setting.responsible,
  /** Devises où il peut se calculer ; vide pour un résultat figé. */
  currencies: z.array(currency),
  /** `null` : calculé à l'instant, avec les données d'aujourd'hui. */
  frozen: z
    .strictObject({ id: id<KpiResultId>(), computedAt: instant, computedBy: z.string().nullable() })
    .nullable(),
  /** Valeur moins somme des lignes comptées, chacune arrondie au centième ; `null` : aucun écart. */
  rounding: exact.nullable(),
  counts: z.strictObject({ counted: z.number().int().nonnegative(), excluded: z.number().int().nonnegative() }),
  part: z.enum(['counted', 'excluded']),
  lines: z.array(line),
  page: z.number().int().positive(),
  pages: z.number().int().positive(),
});
export type IndicatorsResponse = z.infer<typeof indicatorsResponse>;
export type IndicatorResponse = z.infer<typeof indicatorResponse>;

/** Un indicateur calculé et figé comme preuve : son sujet est celui du dossier. */
export const indicatorEvidence = z
  .strictObject({
    kind: z.literal('INDICATOR'),
    code,
    from: day,
    to: day,
    /** `null` : la devise du client. */
    currency: currency.nullable(),
    /** `null` : le compteur que porte l'équipement. */
    meter: z.enum(indicatorMeters).nullable(),
  })
  .refine(({ from, to }) => from >= earliestDay && from <= to, { path: ['to'] });
/** Ce qu'un dossier montre d'un résultat figé. */
export const indicatorSummary = z.strictObject(facts);
export type IndicatorSummary = z.infer<typeof indicatorSummary>;
