// Ce que l'API accepte et rend pour les anomalies et les immobilisations (§11.6, §21, annexe D « Anomalie »).
// Les règles métier restent dans modules/maintenance : un contrat vérifie la forme, le module refuse par un code.
import type { AssetId, DefectId, DowntimeEventId, ServicePlanId, WorkOrderId } from '@nexttransit/domain';
import { z } from 'zod';
import { localDateTime, optionalTextLine, textLine } from './fleet.js';
import { listLimits, textLimits } from './limits.js';

const id = <T extends string>() => z.uuid() as unknown as z.ZodType<T, string>;
const instant = z.iso.datetime({ offset: true });

/** Gravités du §14.11 : agir aujourd'hui, cette semaine, à la prochaine routine, aucune action. */
export const defectSeverities = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const;
/** Annexe D (PROPOSÉ) : `LINKED` et `RESOLVED` suivent l'ordre de travail (mission 2.4). */
export const defectStatuses = ['REPORTED', 'TRIAGED', 'LINKED', 'RESOLVED', 'REJECTED'] as const;
/** §11.6 : une panne n'est pas planifiée ; un créneau d'atelier ou un contrôle légal réservé l'est. */
export const downtimeCauses = ['BREAKDOWN', 'WORKSHOP_SLOT', 'LEGAL_INSPECTION'] as const;

export const stopOutcomes = ['STARTED', 'ALREADY', 'TO_SETTLE'] as const;
export type StopOutcome = (typeof stopOutcomes)[number];

const severity = z.enum(defectSeverities);

/** Ce que la personne a vu : plusieurs lignes permises, aucun autre caractère de contrôle. */
export const longText = z
  .string()
  .trim()
  .min(1)
  .max(textLimits.text)
  .regex(/^(?:[^\p{Cc}\p{Zl}\p{Zp}]|\n)+$/u);

/** Code d'un système de la liste commune (`GET /asset-systems`) ; la base refuse un code inconnu ou retiré. */
export const assetSystemCode = z
  .string()
  .max(textLimits.shortCode)
  .regex(/^[A-Z][A-Z0-9_]*$/);

export const defectRequest = z.strictObject({
  severity,
  description: longText,
  /** Système touché ; `null` ou absent : non précisé, l'atelier complète au tri. */
  systemCode: assetSystemCode.nullish(),
  /** Heure locale du client à laquelle l'anomalie a été vue. */
  observedAt: localDateTime,
  /** Déclarer en même temps l'actif immobilisé (panne), depuis l'heure où l'anomalie a été vue. */
  immobilize: z.boolean(),
  /**
   * Saisie sans réseau : la version des arrêts que la personne voyait (`GET /field`). Si elle a changé, l'anomalie est
   * gardée et l'arrêt attend un choix. Absente : la personne est en ligne, un arrêt déjà ouvert se refuse.
   */
  seenStop: z.string().regex(/^\d{1,9}\/\d{1,9}$/).optional(),
});
export const triageRequest = z.strictObject({
  severity,
  reason: optionalTextLine(textLimits.note),
  /** Système touché ; absent : inchangé, `null` : non précisé. */
  systemCode: assetSystemCode.nullish(),
});
export const rejectionRequest = z.strictObject({ reason: textLine(textLimits.note) });
export const downtimeRequest = z.strictObject({
  cause: z.enum(downtimeCauses),
  startedAt: localDateTime,
  /** Obligatoire pour un arrêt planifié, absent pour une panne. */
  plannedEndAt: localDateTime.nullable(),
  /** Le motif de la déclaration (§11.6). */
  note: textLine(textLimits.note),
});
export const downtimeEndRequest = z.strictObject({ endedAt: localDateTime, note: optionalTextLine(textLimits.note) });

export const reportedDefectResponse = z.strictObject({
  defectId: id<DefectId>(),
  /** L'immobilisation déclarée avec l'anomalie ; `null` si aucune ne l'a été. */
  downtimeId: id<DowntimeEventId>().nullable(),
  /** L'arrêt demandé : déclaré, déjà en cours, ou à trancher ; `null` : aucun n'a été demandé. */
  stop: z.enum(stopOutcomes).nullable(),
  /** Une autre personne avait déjà signalé une panne du même système : les deux sont gardées. */
  maybeDouble: z.boolean(),
});
export const downtimeResponse = z.strictObject({ downtimeId: id<DowntimeEventId>() });

const threeLanguages = z.strictObject({ fr: z.string(), ar: z.string(), en: z.string() });
/** Les systèmes d'un équipement, communs à tous les clients, dans l'ordre d'affichage. */
export const assetSystemsResponse = z.strictObject({
  items: z.array(
    z.strictObject({
      code: assetSystemCode,
      label: threeLanguages,
      examples: threeLanguages.nullable(),
      /** Retiré : il nomme encore les anciennes anomalies, il ne se choisit plus. */
      retired: z.boolean(),
    }),
  ),
});

export const defectsResponse = z.strictObject({
  items: z.array(
    z.strictObject({
      id: id<DefectId>(),
      assetId: id<AssetId>(),
      severity,
      reportedSeverity: severity,
      status: z.enum(defectStatuses),
      /** `null` : système non précisé. */
      systemCode: assetSystemCode.nullable(),
      description: z.string(),
      observedAt: instant,
      reportedAt: instant,
      /** La personne connectée l'a signalée : elle n'en baisse pas la gravité. */
      reportedByMe: z.boolean(),
      rejectionReason: z.string().nullable(),
      /** L'ordre de travail qui la traite ; `null` tant qu'elle n'est rattachée à aucun. */
      workOrderId: id<WorkOrderId>().nullable(),
      /** Changements de gravité, de système et d'état, du plus ancien au plus récent. */
      history: z.array(
        z.strictObject({
          fromStatus: z.enum(defectStatuses),
          toStatus: z.enum(defectStatuses),
          fromSeverity: severity,
          toSeverity: severity,
          fromSystemCode: assetSystemCode.nullable(),
          toSystemCode: assetSystemCode.nullable(),
          at: instant,
          reason: z.string().nullable(),
        }),
      ),
    }),
  ),
  truncated: z.boolean(),
});
export const downtimesResponse = z.strictObject({
  items: z.array(
    z.strictObject({
      id: id<DowntimeEventId>(),
      assetId: id<AssetId>(),
      cause: z.enum(downtimeCauses),
      planned: z.boolean(),
      startedAt: instant,
      plannedEndAt: instant.nullable(),
      /** `null` : toujours immobilisé. */
      endedAt: instant.nullable(),
      defectId: id<DefectId>().nullable(),
      note: z.string().nullable(),
      endNote: z.string().nullable(),
    }),
  ),
  truncated: z.boolean(),
});

// ————— Ordre de travail (mission 2.4 ; §21, annexe D, M-07, M-10) —————

/** Ce qu'un plan d'entretien suit : kilomètres, heures moteur, cycles, jours. */
export const serviceCriterionKinds = ['KM', 'HOURS', 'CYCLES', 'DAYS'] as const;
export const workOrderKinds = ['CORRECTIVE', 'PREVENTIVE'] as const;
/** Annexe D : Proposé → Approuvé → En attente de pièces → En cours → À vérifier → Clos ; Annulé avec motif. */
export const workOrderStatuses = [
  'PROPOSED',
  'APPROVED',
  'WAITING_PARTS',
  'IN_PROGRESS',
  'TO_VERIFY',
  'CLOSED',
  'CANCELLED',
] as const;
/** États qu'une personne demande ; « Clos » ne s'obtient que par la remise en service signée. */
export const workOrderMoves = ['APPROVED', 'WAITING_PARTS', 'IN_PROGRESS', 'TO_VERIFY', 'CANCELLED'] as const;
/** Confiance dans la cause d'un constat (ARB-53). */
export const causalConfidences = ['UNKNOWN', 'POSSIBLE', 'SUPPORTED', 'CONFIRMED'] as const;
/** Éléments exigés pour proposer la fin et clore (M-07). La photo après réparation attend le stockage des fichiers. */
export const closureElements = ['LABOUR', 'PARTS', 'FINDING'] as const;

/** Décimale exacte en texte, avec un point, strictement positive : jamais un nombre à virgule flottante. */
const quantity = z
  .string()
  .regex(/^\d{1,9}(\.\d{1,3})?$/)
  .refine((value) => /[1-9]/.test(value));

export const workOrderRequest = z.strictObject({
  kind: z.enum(workOrderKinds),
  /** Le travail demandé ; il ne change plus une fois l'ordre proposé. */
  description: longText,
  /** Anomalies triées du même actif que l'ordre traite ; aucune pour un ordre proposé seul. */
  defectIds: z
    .array(id<DefectId>())
    .max(listLimits.workOrderDefects)
    .refine((ids) => new Set(ids).size === ids.length),
  /** Entretiens de l'actif que l'ordre traite, en un seul arrêt ; seulement pour un ordre préventif. Absent : aucun. */
  servicePlanIds: z
    .array(id<ServicePlanId>())
    .max(listLimits.workOrderServices)
    .refine((ids) => new Set(ids).size === ids.length)
    .optional(),
});
export const workOrderMoveRequest = z.strictObject({
  to: z.enum(workOrderMoves),
  /** Obligatoire pour annuler et pour renvoyer en cours après une vérification. */
  reason: optionalTextLine(textLimits.note),
  /**
   * Saisie sans réseau : l'état et le nombre de changements que la personne voyait (`GET /field`). S'ils ne sont plus les
   * mêmes, rien n'est appliqué et les deux versions attendent un choix. Absent : la personne est en ligne.
   */
  seen: z.strictObject({ status: z.enum(workOrderStatuses), step: z.int().nonnegative() }).optional(),
});
export const labourRequest = z.strictObject({ startedAt: localDateTime, endedAt: localDateTime });
export const partRequest = z.strictObject({
  designation: textLine(textLimits.title),
  quantity,
  supplier: optionalTextLine(textLimits.title),
});
export const noPartsRequest = z.strictObject({ reason: textLine(textLimits.note) });
export const findingRequest = z.strictObject({
  cause: longText,
  confidence: z.enum(causalConfidences),
  /** Système réparé : il peut différer de celui de l'anomalie. `null` ou absent : non précisé. */
  systemCode: assetSystemCode.nullish(),
});
export const releaseRequest = z.strictObject({
  /** Obligatoire seulement si la personne qui signe a saisi du temps sur l'ordre (§30.9). */
  exceptionReason: optionalTextLine(textLimits.note),
  note: optionalTextLine(textLimits.note),
});

export const workOrderCreatedResponse = z.strictObject({ workOrderId: id<WorkOrderId>(), number: z.int().positive() });

const workOrderStatus = z.enum(workOrderStatuses);
const workOrderSummary = z.strictObject({
  id: id<WorkOrderId>(),
  number: z.int().positive(),
  assetId: id<AssetId>(),
  kind: z.enum(workOrderKinds),
  description: z.string(),
  status: workOrderStatus,
  proposedAt: instant,
  closedAt: instant.nullable(),
});
export const workOrdersResponse = z.strictObject({ items: z.array(workOrderSummary), truncated: z.boolean() });
export const workOrderResponse = z.strictObject({
  ...workOrderSummary.shape,
  assetCode: z.string(),
  /** La personne connectée l'a proposé. */
  proposedByMe: z.boolean(),
  noPartsReason: z.string().nullable(),
  defects: z.array(
    z.strictObject({
      id: id<DefectId>(),
      severity,
      status: z.enum(defectStatuses),
      systemCode: assetSystemCode.nullable(),
      description: z.string(),
    }),
  ),
  /** Entretiens que l'ordre traite : sa clôture en fait le dernier entretien connu. */
  services: z.array(
    z.strictObject({ planId: id<ServicePlanId>(), name: z.string(), work: z.string(), kinds: z.array(z.enum(serviceCriterionKinds)) }),
  ),
  history: z.array(
    z.strictObject({
      fromStatus: workOrderStatus.nullable(),
      toStatus: workOrderStatus,
      at: instant,
      reason: z.string().nullable(),
      byMe: z.boolean(),
    }),
  ),
  /** `null` : le temps est réservé à l'atelier, et la personne n'en est pas. Une liste vide : aucun temps saisi. */
  labour: z.array(z.strictObject({ startedAt: instant, endedAt: instant, byMe: z.boolean() })).nullable(),
  parts: z.array(
    z.strictObject({ designation: z.string(), quantity: z.string(), supplier: z.string().nullable(), at: instant }),
  ),
  findings: z.array(
    z.strictObject({
      cause: z.string(),
      confidence: z.enum(causalConfidences),
      systemCode: assetSystemCode.nullable(),
      at: instant,
    }),
  ),
  /** Ce qui manque encore pour proposer la fin et clore. */
  missing: z.array(z.enum(closureElements)),
  /** La personne connectée a saisi du temps : elle ne signe qu'avec un motif d'exception. */
  workedByMe: z.boolean(),
  release: z
    .strictObject({
      signedAt: instant,
      byMe: z.boolean(),
      exceptionReason: z.string().nullable(),
      note: z.string().nullable(),
    })
    .nullable(),
});

// ————— Registre de l'atelier (mission 3.29) —————

/** Le geste qu'un ordre attend : signer la remise en service, approuver, faire avancer le travail. */
export const workOrderGestures = ['release', 'approve', 'work'] as const;
export type WorkOrderGesture = (typeof workOrderGestures)[number];
export const workOrderShows = ['all', ...workOrderGestures] as const;
export type WorkOrderShow = (typeof workOrderShows)[number];
export const workOrderRegisterQuery = z.strictObject({ show: z.enum(workOrderShows).default('all') });

const placedAsset = z.strictObject({ id: id<AssetId>(), internalCode: z.string(), siteName: z.string() });
/** Un ordre ouvert, sans aucun nom de personne. */
export const openWorkOrder = z.strictObject({
  id: id<WorkOrderId>(),
  number: z.int().positive(),
  asset: placedAsset,
  kind: z.enum(workOrderKinds),
  description: z.string(),
  status: workOrderStatus,
  /** Depuis quand l'ordre est dans cet état. */
  since: instant,
  /** La plus haute gravité des anomalies qu'il traite ; `null` : il n'en traite aucune. */
  severity: severity.nullable(),
  /** L'équipement est à l'arrêt depuis ; `null` : il ne l'est pas. */
  stoppedSince: instant.nullable(),
  /** La personne y a passé du temps : une autre devrait signer la remise en service (§30.9). */
  worked: z.boolean(),
});
export const openWorkOrdersResponse = z.strictObject({
  /** Équipement à l'arrêt d'abord, puis la plus haute gravité, puis le plus ancien. */
  items: z.array(openWorkOrder),
  truncated: z.boolean(),
  open: z.int().nonnegative(),
  /** Ordres qui attendent ce geste de la personne ; `null` : elle n'a ce droit nulle part. */
  waiting: z.strictObject({
    release: z.int().nonnegative().nullable(),
    approve: z.int().nonnegative().nullable(),
    work: z.int().nonnegative().nullable(),
  }),
});
/** Les gestes qu'une anomalie attend : la trier, puis proposer un ordre qui la répare. */
export const defectGestures = ['triage', 'order'] as const;
export type DefectGesture = (typeof defectGestures)[number];
export const defectShows = ['all', ...defectGestures] as const;
export type DefectShow = (typeof defectShows)[number];
export const defectsToHandleQuery = z.strictObject({ show: z.enum(defectShows).default('all') });
export const defectToHandle = z.strictObject({
  id: id<DefectId>(),
  waits: z.enum(defectGestures),
  asset: placedAsset,
  severity,
  systemCode: assetSystemCode.nullable(),
  description: z.string(),
  observedAt: instant,
  stoppedSince: instant.nullable(),
});
/** Anomalies que la personne a le droit de trier, ou triées et sans ordre là où elle peut en proposer un ; la plus grave d'abord. */
export const defectsToHandleResponse = z.strictObject({
  /** `null` : elle n'a ce droit nulle part. */
  waiting: z.strictObject({ triage: z.int().nonnegative().nullable(), order: z.int().nonnegative().nullable() }),
  items: z.array(defectToHandle),
  truncated: z.boolean(),
});
export const stoppedAsset = z.strictObject({
  id: id<DowntimeEventId>(),
  asset: placedAsset,
  cause: z.enum(downtimeCauses),
  planned: z.boolean(),
  startedAt: instant,
  plannedEndAt: instant.nullable(),
  /** La fin prévue est passée. */
  late: z.boolean(),
});
/** Équipements visibles à l'arrêt en ce moment, sans fin déclarée ; le plus ancien arrêt d'abord. */
export const stoppedAssetsResponse = z.strictObject({
  total: z.int().nonnegative(),
  items: z.array(stoppedAsset),
  truncated: z.boolean(),
});

export type OpenWorkOrder = z.infer<typeof openWorkOrder>;
export type OpenWorkOrdersResponse = z.infer<typeof openWorkOrdersResponse>;
export type DefectToHandle = z.infer<typeof defectToHandle>;
export type DefectsToHandleResponse = z.infer<typeof defectsToHandleResponse>;
export type StoppedAsset = z.infer<typeof stoppedAsset>;
export type StoppedAssetsResponse = z.infer<typeof stoppedAssetsResponse>;
export type DefectSeverityCode = (typeof defectSeverities)[number];
export type DefectStatusCode = (typeof defectStatuses)[number];
export type DowntimeCauseCode = (typeof downtimeCauses)[number];
export type AssetSystemsResponse = z.infer<typeof assetSystemsResponse>;
export type DefectsResponse = z.infer<typeof defectsResponse>;
export type DowntimesResponse = z.infer<typeof downtimesResponse>;
export type ReportedDefectResponse = z.infer<typeof reportedDefectResponse>;
export type DowntimeResponse = z.infer<typeof downtimeResponse>;
export type WorkOrderKindCode = (typeof workOrderKinds)[number];
export type WorkOrderStatusCode = (typeof workOrderStatuses)[number];
export type WorkOrderMoveCode = (typeof workOrderMoves)[number];
export type CausalConfidenceCode = (typeof causalConfidences)[number];
export type ClosureElementCode = (typeof closureElements)[number];
export type WorkOrdersResponse = z.infer<typeof workOrdersResponse>;
export type WorkOrderResponse = z.infer<typeof workOrderResponse>;
export type WorkOrderCreatedResponse = z.infer<typeof workOrderCreatedResponse>;
