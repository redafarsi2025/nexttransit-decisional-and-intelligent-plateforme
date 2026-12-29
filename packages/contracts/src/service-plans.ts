// Entretiens préventifs (§21 « Calcul des échéances », S-FL-04, CAE-01 ; mission 3.5) : plans du client, dernier entretien
// connu, échéances. Les règles sont dans modules/maintenance et packages/calculation-engine : un contrat vérifie la forme.
import type { AssetClassId, AssetId, ServicePlanId, WorkOrderId } from '@nexttransit/domain';
import { z } from 'zod';
import { meterKinds, textLine } from './fleet.js';
import { lastPage, textLimits, usageDaysMaximum } from './limits.js';
import { assetSystemCode, longText, serviceCriterionKinds, workOrderStatuses } from './maintenance.js';

const id = <T extends string>() => z.uuid() as unknown as z.ZodType<T, string>;
const instant = z.iso.datetime({ offset: true });
/** Un jour qui existe au calendrier. */
const day = z.iso.date();
const count = z.number().int().nonnegative();
/** Décimale exacte en texte, avec un point. */
const decimal = z.string().regex(/^\d{1,9}(\.\d{1,3})?$/);
const kind = z.enum(serviceCriterionKinds);
const meterKind = z.enum(meterKinds);

/** À venir ; dans le préavis ; seuil atteint, dans la tolérance ; tolérance dépassée ; une donnée manque. */
export const serviceStates = ['OVERDUE', 'DUE', 'SOON', 'UPCOMING', 'UNKNOWN'] as const;
/** Ce qui empêche de calculer un critère. */
export const serviceGaps = ['NO_BASELINE', 'NO_BASELINE_METER', 'NO_READING', 'METER_BEHIND'] as const;
const state = z.enum(serviceStates);

/** Un critère : l'intervalle, le préavis avant l'échéance et la tolérance après, dans l'unité du genre. */
const criterion = z.strictObject({ kind, interval: decimal, notice: decimal, tolerance: decimal });
const content = {
  name: textLine(textLimits.name),
  /** Ce qu'il faut faire, dans les mots du client. */
  work: longText,
  systemCode: assetSystemCode.nullable(),
  /** Le premier seuil atteint compte ; un critère par genre. */
  criteria: z
    .array(criterion)
    .min(1)
    .max(serviceCriterionKinds.length)
    .refine((list) => new Set(list.map((one) => one.kind)).size === list.length),
};

export const servicePlanRequest = z
  .strictObject({
    /** Pour toute une classe, ou pour un seul actif : l'un des deux. */
    classId: id<AssetClassId>().nullable(),
    assetId: id<AssetId>().nullable(),
    /** Le plan de la classe que celui-ci remplace pour ce seul actif ; `null` : il s'ajoute. */
    replacesId: id<ServicePlanId>().nullable(),
    ...content,
  })
  .refine(({ classId, assetId }) => (classId === null) !== (assetId === null), { path: ['classId'] })
  .refine(({ assetId, replacesId }) => replacesId === null || assetId !== null, { path: ['replacesId'] });
/** Une version de plus : la cible ne change pas. `version` : celle que la personne a lue. */
export const servicePlanRevisionRequest = z.strictObject({ version: z.number().int().positive(), ...content });
export const servicePlanCreatedResponse = z.strictObject({ planId: id<ServicePlanId>() });

export const servicePlansResponse = z.strictObject({
  /** Un plan de classe vaut pour tout le client : il demande le droit sur tout le client. */
  canManageClasses: z.boolean(),
  /** Réglage du calcul donné par le client ; `null` : en attente, l'usage moyen part du dernier entretien. */
  setting: z.strictObject({ usageDays: count, changedAt: instant, changedBy: z.string().nullable() }).nullable(),
  /** Plans en vigueur, par nom. */
  items: z.array(
    z.strictObject({
      id: id<ServicePlanId>(),
      classId: id<AssetClassId>().nullable(),
      asset: z.strictObject({ id: id<AssetId>(), internalCode: z.string() }).nullable(),
      className: z.string(),
      replaces: z.strictObject({ id: id<ServicePlanId>(), name: z.string() }).nullable(),
      name: z.string(),
      work: z.string(),
      systemCode: assetSystemCode.nullable(),
      version: z.number().int().positive(),
      changedAt: instant,
      /** Qui a écrit cette version ; `null` : un ancien membre. */
      changedBy: z.string().nullable(),
      criteria: z.array(criterion),
      /** Équipements visibles et en service que ce plan suit. */
      assets: count,
      canManage: z.boolean(),
    }),
  ),
});

/** Jours de relevés sur lesquels se mesure l'usage quotidien moyen. Le client les donne : aucune valeur n'est supposée. */
export const serviceSettingRequest = z.strictObject({ usageDays: z.number().int().min(1).max(usageDaysMaximum) });

/** Le dernier entretien, déclaré. `doneOn` à `null` : inconnu, une déclaration fausse est ainsi retirée. */
export const serviceBaselineRequest = z
  .strictObject({
    planId: id<ServicePlanId>(),
    doneOn: day.nullable(),
    /** Compteurs de ce jour-là, seulement ceux qui sont connus. */
    meters: z
      .array(z.strictObject({ kind: meterKind, value: decimal }))
      .max(meterKinds.length)
      .refine((list) => new Set(list.map((one) => one.kind)).size === list.length),
  })
  .refine(({ doneOn, meters }) => doneOn !== null || meters.length === 0, { path: ['meters'] });

const point = z.strictObject({ on: day, value: z.string() });
export const serviceDueItem = z.strictObject({
  plan: z.strictObject({
    id: id<ServicePlanId>(),
    name: z.string(),
    work: z.string(),
    systemCode: assetSystemCode.nullable(),
    /** Le plan est propre à cet actif. */
    own: z.boolean(),
  }),
  asset: z.strictObject({ id: id<AssetId>(), internalCode: z.string(), className: z.string(), siteName: z.string() }),
  state,
  /** Le critère dont le seuil tombe le premier ; `null` : aucun n'est calculable. L'état peut venir d'un autre. */
  deciding: kind.nullable(),
  dueOn: day.nullable(),
  /** La date vient de l'usage moyen : une estimation, à montrer comme telle. */
  projected: z.boolean(),
  /** Le dernier relevé est d'avant l'échéance, mais l'usage moyen la dit sans doute atteinte. */
  likelyReached: z.boolean(),
  criteria: z.array(
    z.strictObject({
      ...criterion.shape,
      state,
      missing: z.enum(serviceGaps).nullable(),
      reference: point.nullable(),
      current: point.nullable(),
      dueValue: z.string().nullable(),
      /** Négatif une fois l'échéance passée. */
      remaining: z.string().nullable(),
      dueOn: day.nullable(),
      projected: z.boolean(),
      usage: z.strictObject({ perDay: z.string(), from: day, to: day }).nullable(),
      /** Aucun relevé depuis l'entretien : l'état se lit sur le compteur de l'entretien, à montrer comme une estimation. */
      unread: z.boolean(),
      likelyReached: z.boolean(),
    }),
  ),
  /** `null` : le dernier entretien n'est pas connu. */
  lastService: z
    .strictObject({
      doneOn: day,
      /** Dernière ligne écrite par une personne : elle se retire. Avec `workOrder`, elle complète l'ordre du même jour. */
      declared: z.boolean(),
      workOrder: z.strictObject({ id: id<WorkOrderId>(), number: z.number().int().positive() }).nullable(),
    })
    .nullable(),
  /** L'ordre ouvert qui traite déjà cet entretien. */
  workOrder: z
    .strictObject({ id: id<WorkOrderId>(), number: z.number().int().positive(), status: z.enum(workOrderStatuses) })
    .nullable(),
});
/** Jours sur lesquels se mesure l'usage quotidien moyen, réglés par le client ; `null` : depuis le dernier entretien. */
const usageDays = z.number().int().positive().nullable();
const formula = z.strictObject({ id: z.literal('CAE-01'), version: z.number().int().positive() });

/** `waiting` : dus ou en retard, sans ordre ouvert, là où la personne a le droit d'en proposer un. */
export const serviceDueShows = ['all', 'waiting'] as const;
export type ServiceDueShow = (typeof serviceDueShows)[number];
export const serviceDuesQuery = z.strictObject({
  show: z.enum(serviceDueShows).default('all'),
  state: state.optional(),
  page: z.coerce.number().int().min(1).max(lastPage).default(1),
});
/** Les échéances de tous les équipements en service visibles, la plus avancée d'abord. */
export const serviceDuesResponse = z.strictObject({
  formula,
  /** Le jour qu'il est chez le client : celui du calcul. */
  today: day,
  usageDays,
  counts: z.strictObject({ OVERDUE: count, DUE: count, SOON: count, UPCOMING: count, UNKNOWN: count }),
  /** Échéances que le dernier relevé ne dit pas atteintes, mais que l'usage moyen dit sans doute atteintes. */
  likelyReached: count,
  /** Échéances du choix `waiting`. */
  waiting: count,
  /** Équipements en service qu'aucun plan ne suit. */
  assetsWithoutPlan: count,
  /** Plans en vigueur que la personne peut lire ; zéro : rien à calculer. */
  plans: count,
  state: state.nullable(),
  items: z.array(serviceDueItem),
  page: z.number().int().positive(),
  pages: z.number().int().positive(),
});

/** Les échéances d'un actif, et ses entretiens faits par un ordre. */
export const assetServiceDuesResponse = z.strictObject({
  formula,
  today: day,
  usageDays,
  /** Faux pour un brouillon ou un actif sorti : aucune échéance n'est calculée. */
  inService: z.boolean(),
  canManage: z.boolean(),
  /** Dernier compteur valide de chaque genre suivi. */
  meters: z.array(z.strictObject({ kind: meterKind, last: point.nullable() })),
  items: z.array(serviceDueItem),
  history: z.array(
    z.strictObject({
      planId: id<ServicePlanId>(),
      planName: z.string(),
      doneOn: day,
      workOrder: z.strictObject({ id: id<WorkOrderId>(), number: z.number().int().positive() }),
      /** Vrai : fait dans la tolérance ; faux : au-delà ; `null` : on ne sait pas. */
      withinTolerance: z.boolean().nullable(),
      meters: z.array(z.strictObject({ kind: meterKind, ...point.shape })),
    }),
  ),
  truncated: z.boolean(),
});

export type ServiceCriterionKindCode = (typeof serviceCriterionKinds)[number];
export type ServiceStateCode = (typeof serviceStates)[number];
export type ServiceGapCode = (typeof serviceGaps)[number];
export type ServicePlansResponse = z.infer<typeof servicePlansResponse>;
export type ServiceDuesResponse = z.infer<typeof serviceDuesResponse>;
export type ServiceDueItem = ServiceDuesResponse['items'][number];
export type AssetServiceDuesResponse = z.infer<typeof assetServiceDuesResponse>;
