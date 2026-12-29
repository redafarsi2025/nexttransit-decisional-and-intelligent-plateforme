// Accueil de chaque personne, première partie (§31.5, §31.7, §31.8 ; mission 3.29) : ce qui attend un geste d'elle, dans
// son périmètre. Chaque compte s'ouvre sur les mêmes lignes, par le même filtre que sa liste. Aucun nom de personne.
import type { AlertId, AssetId, DecisionCaseId } from '@nexttransit/domain';
import { z } from 'zod';
import { alertDomains, alertSeverities, ruleCodes } from './alerts.js';
import { decisionCaseStatuses } from './decision.js';
import { fieldConflictKinds } from './field.js';
import { indicatorCodes } from './indicators.js';
import { listLimits } from './limits.js';
import { outcomeResults } from './follow-up.js';
import { defectToHandle, openWorkOrder, stoppedAsset } from './maintenance.js';
import { serviceDueItem } from './service-plans.js';

const id = <T extends string>() => z.uuid() as unknown as z.ZodType<T, string>;
const instant = z.iso.datetime({ offset: true });
const day = z.iso.date();
const count = z.int().nonnegative();
const lines = <T extends z.ZodType>(line: T) => z.array(line).max(listLimits.homeLines);

/** La question à laquelle l'accueil répond (§31.8), tirée des droits de la personne : jamais d'un nom de rôle. */
export const homeQuestions = ['DECIDE', 'WORKSHOP', 'REPAIR', 'TREAT', 'REPORT', 'READ'] as const;
export type HomeQuestion = (typeof homeQuestions)[number];
/** Premiers pas d'un nouveau client (§31.7), dans l'ordre. */
export const homeSteps = ['ORGANIZATION', 'ASSETS', 'READINGS', 'PLAN', 'DEFECT'] as const;
export type HomeStep = (typeof homeSteps)[number];

/** Événements publiés et actuellement couverts par le fil V1 de pilotage. */
export const homeChangeEventTypes = [
  'AssetCreated',
  'AssetImported',
  'AssetLifecycleChanged',
  'WorkOrderProposed',
  'WorkOrderApproved',
  'WorkStarted',
  'WorkPaused',
  'WorkSubmittedForVerification',
  'WorkOrderCancelled',
  'WorkOrderClosed',
  'VehicleReleased',
  'DecisionCaseOpened',
  'DecisionApproved',
  'ActionValidated',
  'OutcomeRecorded',
] as const;
export type HomeChangeEventType = (typeof homeChangeEventTypes)[number];
export const homeChangeSources = ['ASSETS', 'WORK_ORDERS', 'DECISIONS'] as const;
export type HomeChangeSource = (typeof homeChangeSources)[number];

const pilotageChange = z.strictObject({
  eventType: z.enum(homeChangeEventTypes),
  /** Actif, ordre ou dossier propriétaire ; aucune charge utile libre n'est exposée. */
  id: z.string().uuid(),
  /** Code d'équipement, numéro d'ordre ou numéro de dossier, filtré comme l'objet propriétaire. */
  subject: z.string(),
  recordedAt: instant,
});
const pilotageOutcome = z.strictObject({
  caseId: id<DecisionCaseId>(),
  number: z.int().positive(),
  result: z.enum(outcomeResults),
  reviewedAt: instant,
});

const caseLine = z.strictObject({
  id: id<DecisionCaseId>(),
  number: z.int().positive(),
  question: z.string(),
  /** Un code d'actif ou de contrat, ou le nom d'un lieu. */
  subject: z.string(),
  status: z.enum(decisionCaseStatuses),
  dueAt: instant,
  late: z.boolean(),
  /** La personne a instruit ce dossier prêt : une autre devrait en décider (§7.5). */
  prepared: z.boolean(),
});
const followLine = z.strictObject({
  kind: z.enum(['ACTION', 'REVIEW']),
  caseId: id<DecisionCaseId>(),
  number: z.int().positive(),
  /** L'action à faire, ou la question du dossier à revoir. */
  text: z.string(),
  subject: z.string(),
  dueOn: day,
  overdue: z.boolean(),
});
const alertLine = z.strictObject({
  id: id<AlertId>(),
  number: z.int().positive(),
  ruleCode: z.enum(ruleCodes),
  domain: z.enum(alertDomains),
  severity: z.enum(alertSeverities),
  subject: z.string(),
  place: z.string(),
  /** Le constat, quand une personne l'a signalé. */
  statement: z.string().nullable(),
  dueAt: instant.nullable(),
  overdue: z.boolean(),
  mine: z.boolean(),
});
const settleLine = z.strictObject({
  kind: z.enum([...fieldConflictKinds, 'DOUBLE']),
  id: z.uuid(),
  assetId: id<AssetId>(),
  assetCode: z.string(),
  since: instant,
});

export const homeCard = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('CASES'), toDecide: count, toPrepare: count, lines: lines(caseLine) }),
  z.strictObject({ kind: z.literal('FOLLOW_UP'), actions: count, reviews: count, lines: lines(followLine) }),
  z.strictObject({
    kind: z.literal('ALERTS'),
    waiting: count,
    critical: count,
    /** Règles qui alertent chez ce client ; zéro : l'absence d'alerte ne dit rien. */
    activeRules: count,
    /** Règles actives jamais passées, en échec, ou dont le dernier passage réussi est trop ancien. */
    unchecked: count,
    /** Règles actives qui n'ont pas tout jugé, faute de données ou d'un réglage ; `null` : cela se compte sur toute l'entreprise, que la personne ne lit pas en entier. */
    unjudged: count.nullable(),
    /** La plus ancienne dernière vérification réussie des règles actives ; `null` : aucune. */
    checkedAt: instant.nullable(),
    lines: lines(alertLine),
  }),
  z.strictObject({ kind: z.literal('ORDERS'), release: count, approve: count, work: count, /** Équipements à l'arrêt dans son périmètre. */ stopped: count, lines: lines(openWorkOrder) }),
  z.strictObject({ kind: z.literal('DEFECTS'), toTriage: count, /** Triées, sans ordre. */ toOrder: count, lines: lines(defectToHandle) }),
  z.strictObject({ kind: z.literal('SETTLE'), toSettle: count, lines: lines(settleLine) }),
  z.strictObject({
    kind: z.literal('SERVICES'),
    /** Dus ou en retard, sans ordre ouvert. */
    waiting: count,
    overdue: count,
    /** Sans ordre ouvert : une donnée manque pour dire où en est l'entretien, ou l'usage moyen le dit sans doute atteint. */
    unsure: count,
    plans: count,
    assetsWithoutPlan: count,
    lines: lines(serviceDueItem),
  }),
  z.strictObject({ kind: z.literal('STOPPED'), stopped: count, lines: lines(stoppedAsset) }),
  /** Indicateurs mis en avant par le registre ; l'écran lit chaque chiffre par sa route, avec ses preuves. */
  z.strictObject({ kind: z.literal('FIGURES'), codes: z.array(z.enum(indicatorCodes)).min(1).max(listLimits.homeLines) }),
]);
export const homeResponse = z.strictObject({
  readAt: instant,
  question: z.enum(homeQuestions),
  /** Les lieux les plus hauts où la personne lit des équipements, sinon l'organisation ; vide : aucun. */
  scope: z.strictObject({ places: z.array(z.string()).max(listLimits.homePlaces), more: count }),
  /** La personne peut signaler ou relever sur le terrain. */
  canRecord: z.boolean(),
  /** Lieux où les alertes critiques dépassent le budget que le client a confirmé (S-19). */
  triage: z.array(z.strictObject({ place: z.string(), critical: z.int().positive(), budget: z.int().positive() })),
  /** Le parcours d'un nouveau client ; `null` : terminé, ou réservé à qui l'installe. */
  start: z.array(z.strictObject({ step: z.enum(homeSteps), done: z.boolean() })).nullable(),
  /** Dans l'ordre de la question. Une carte absente : la personne n'a pas le droit de faire ces gestes. */
  cards: z.array(homeCard).max(listLimits.homeCards),
  /** Pilotage : sources consultées, événements réellement consignés et derniers résultats lisibles. */
  pilotage: z.strictObject({
    changesFrom: instant,
    coveredSources: z.array(z.enum(homeChangeSources)).max(homeChangeSources.length),
    changes: z.array(pilotageChange).max(listLimits.homeLines),
    changesTruncated: z.boolean(),
    outcomesVisible: z.boolean(),
    outcomes: z.array(pilotageOutcome).max(listLimits.homeLines),
    outcomesTruncated: z.boolean(),
  }),
});

export type HomeCard = z.infer<typeof homeCard>;
export type HomeCardOf<K extends HomeCard['kind']> = Extract<HomeCard, { kind: K }>;
export type HomeResponse = z.infer<typeof homeResponse>;
