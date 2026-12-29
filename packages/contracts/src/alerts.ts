// Alertes, registre des exceptions et réglages des règles (§13.1, §14.8, §14.11, §14.12). Deux contrats : celui des
// modules qui lisent leurs faits, rendus au moteur (modules/decision) sans que l'un importe l'autre ; et celui de l'API,
// le même pour tous les domaines.
import type {
  AlertId,
  AssetId,
  ContractId,
  DecisionCaseId,
  ExpenseId,
  InspectionMeasurementId,
  MembershipId,
  OperationalEntityId,
  OrgNodeId,
  RuleExceptionId,
} from '@nexttransit/domain';
import { z } from 'zod';
import { localDateTime, optionalTextLine, textLine } from './fleet.js';
import { indicatorCodes, indicatorMeters } from './indicators.js';
import { alertPolicyMaximum, lastPage, lastWeekday, textLimits, waitDaysMaximum } from './limits.js';

const id = <T extends string>() => z.uuid() as unknown as z.ZodType<T, string>;
const instant = z.iso.datetime({ offset: true });
const day = z.iso.date();
const exact = z.string().regex(/^-?\d+(\.\d{1,6})?$/);
const count = z.int().nonnegative();

/** Les règles du catalogue, dans l'ordre d'affichage. Leurs définitions sont en base (decision.rule). */
export const ruleCodes = [
  'KP-TGT-01',
  'CN-END-01',
  'DC-OPN-01',
  'DQ-IMP-01',
  // Deux faits enregistrés qui se contredisent (docs/gate-0/08-regles-du-moteur.md, règles 1, 3, 4 et 5).
  'CX-STP-01',
  'CX-FUL-01',
  'CX-WKO-01',
  'CX-DEC-01',
  // Une limite du client est atteinte : une mesure d'inspection, puis le carburant (annexe J).
  'P0-INS-02',
  'P0-INS-03',
  'P0-INS-04',
  'P0-FUL-01',
  'P0-FUL-02',
  // Les six règles CAE (annexe H) : entretien, coût, panne qui revient, arrêt trop long, document, compteur.
  'CAE-01',
  'CAE-02',
  'CAE-03',
  'CAE-04',
  'CAE-05',
  'CAE-06',
  'HU-OBS-01',
  // La suite d'une décision (annexe J).
  'DC-ACT-01',
  'DC-OUT-01',
] as const;
export type RuleCode = (typeof ruleCodes)[number];
/** Celle des constats écrits par une personne. */
export const observationRule = 'HU-OBS-01';
export type EngineRuleCode = Exclude<RuleCode, typeof observationRule>;

/** Ce que certaines règles demandent au client de régler (decision.rule_parameter). Sans valeur, elles ne jugent rien. */
export const ruleParameterCodes = [
  'marginKm',
  'marginHours',
  'usedKm',
  'usedHours',
  'minimumAmount',
  'nearbyDays',
  'costMultiple',
  'minimumGroup',
  'periodDays',
  'repairCount',
  'windowDays',
  'stoppedDays',
  'withoutOrderDays',
] as const;
export type RuleParameterCode = (typeof ruleParameterCodes)[number];
/** `MONEY` : la devise du client ; `TIMES` : un nombre de fois ; `COUNT` : un nombre d'enregistrements. */
export const ruleParameterUnits = ['KM', 'HOURS', 'MONEY', 'DAYS', 'TIMES', 'COUNT'] as const;
export type RuleParameterUnit = (typeof ruleParameterUnits)[number];
/** Ce qui s'écrit sans décimale. */
export const isWholeUnit = (unit: RuleParameterUnit): boolean => unit === 'DAYS' || unit === 'COUNT';

export type RuleParameters = Partial<Record<RuleParameterCode, string>>;

/** Domaines d'une alerte : toute l'entreprise, pas seulement ses équipements. */
export const alertDomains = [
  'EQUIPMENT',
  'CONTRACT',
  'OPERATION',
  'PURCHASE',
  'STOCK',
  'SPENDING',
  'OBLIGATION',
  'DECISION',
  'DATA',
  'OTHER',
] as const;
export type AlertDomain = (typeof alertDomains)[number];
export const alertSeverities = ['CRITICAL', 'HIGH', 'MEDIUM', 'INFO'] as const;
export type AlertSeverity = (typeof alertSeverities)[number];
export const alertStatuses = ['RAISED', 'ACKNOWLEDGED', 'SNOOZED', 'CLOSED'] as const;
export type AlertStatus = (typeof alertStatuses)[number];
/** Le fait était-il vrai ? */
export const alertVerdicts = ['CONFIRMED', 'NOT_CONFIRMED', 'UNKNOWN'] as const;
export type AlertVerdict = (typeof alertVerdicts)[number];
/** La suite donnée ; aucune fermeture sans elle (S-12). */
export const alertOutcomes = ['ACTION_DONE', 'RISK_ACCEPTED', 'FALSE_ALARM', 'DATA_ERROR', 'DUPLICATE', 'REPLACED'] as const;
export type AlertOutcome = (typeof alertOutcomes)[number];
/** Verdicts que permet chaque suite : une fausse alerte n'est jamais « confirmée ». Tenu aussi par la base. */
export const outcomeVerdicts: Record<AlertOutcome, readonly AlertVerdict[]> = {
  ACTION_DONE: ['CONFIRMED', 'UNKNOWN'],
  RISK_ACCEPTED: ['CONFIRMED', 'UNKNOWN'],
  FALSE_ALARM: ['NOT_CONFIRMED'],
  DATA_ERROR: ['NOT_CONFIRMED'],
  DUPLICATE: alertVerdicts,
  REPLACED: alertVerdicts,
};
export const alertEventKinds = [
  'RAISED',
  'SCHEDULED',
  'CLEARED',
  'RETURNED',
  'UNCHECKED',
  'RECHECKED',
  'ACKNOWLEDGED',
  'ASSIGNED',
  'UNASSIGNED',
  'SNOOZED',
  'RESUMED',
  'ESCALATED',
  'VERIFIED',
  'CLOSED',
] as const;
export type AlertEventKind = (typeof alertEventKinds)[number];
export const alertLinkReasons = ['SAME_SUBJECT', 'SAME_PLACE'] as const;
export type AlertLinkReason = (typeof alertLinkReasons)[number];
export const alertRecords = ['ORG_NODE', 'CONTRACT', 'DECISION_CASE', 'IMPORT_BATCH', 'ASSET', 'EXPENSE', 'DECISION_ACTION'] as const;
export type AlertRecord = (typeof alertRecords)[number];
/** Droits que peut demander la lecture d'une alerte ou d'une exception, en plus de `alert.read` : ceux de ses données. */
export const alertDataPermissions = ['asset.read', 'contract.read', 'expense.read', 'fuel.read', 'import.read', 'decision_case.read'] as const;
export type AlertDataPermission = (typeof alertDataPermissions)[number];

/** Pourquoi un fait signalé par une règle CAE est moins sûr. Le fait reste signalé, et l'écran dit la raison. */
export const ruleDoubts = [
  /** L'échéance vient de l'usage moyen : aucun relevé ne la prouve. */
  'ESTIMATED',
  /** Des équipements de la même classe n'ont aucune dépense : la médiane ne les voit pas. */
  'MISSING_COSTS',
  /** Le système vient du signalement, sans constat de l'atelier. */
  'DECLARED_SYSTEM',
  /** Un arrêt planifié qui dépasse sa fin prévue : HYPOTHÈSE O-03. */
  'PLANNED_STOP',
  /** Un document plus récent ne dit pas sa date de fin. */
  'UNDATED_DOCUMENT',
  /** Un compteur qui repart de plus bas a peut-être été remplacé. */
  'METER_REPLACED',
] as const;
export type RuleDoubt = (typeof ruleDoubts)[number];
const doubt = z.enum(ruleDoubts).nullable();
/** Une étape datée, qui range les constats d'un même cycle : « 2026-05-01/2 ». */
const stage = z.string().regex(/^\d{4}-[0-9TZ:.-]+\/\d$/);

/** Les faits lus par une règle. Des codes et des nombres : aucun nom de personne ni de tiers. */
export const ruleFacts = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('INDICATOR_BELOW_TARGET'),
    indicator: z.enum(indicatorCodes),
    version: z.int().positive(),
    /** Hypothèse ouverte dont dépend la formule (« O-03 »). */
    assumption: z.string().nullable(),
    value: exact,
    target: exact,
    firstDay: day,
    lastDay: day,
  }),
  z.strictObject({ kind: z.literal('CONTRACT_PAST_END'), endsOn: day }),
  z.strictObject({ kind: z.literal('CASE_OVERDUE'), number: z.int().positive(), dueAt: instant }),
  /** `caseId` : le dossier où l'action se suit. */
  z.strictObject({ kind: z.literal('ACTION_OVERDUE'), caseId: id<DecisionCaseId>(), number: z.int().positive(), position: z.int().positive(), dueOn: day }),
  z.strictObject({ kind: z.literal('REVIEW_OVERDUE'), number: z.int().positive(), reviewOn: day }),
  z.strictObject({ kind: z.literal('IMPORT_BLOCKED'), invalid: z.int().positive() }),
  z.strictObject({ kind: z.literal('READINGS_QUARANTINED'), readings: z.int().positive(), lastAt: instant, doubt }),
  /** À l'arrêt, avec des pleins ou un compteur qui avance ; `null` : rien vu, ou compteur que l'équipement n'a pas. */
  z.strictObject({
    kind: z.literal('USED_WHILE_STOPPED'),
    stoppedAt: instant,
    fuelEntries: count,
    firstFuelOn: day.nullable(),
    lastFuelOn: day.nullable(),
    advancedKm: exact.nullable(),
    advancedHours: exact.nullable(),
    marginKm: exact.nullable(),
    marginHours: exact.nullable(),
  }),
  /** Usage depuis le dernier plein, jusqu'au dernier compteur connu ; `null` : compteur absent ou non réglé. */
  z.strictObject({
    kind: z.literal('USED_WITHOUT_FUEL'),
    lastFuelOn: day,
    seenOn: day,
    usedKm: exact.nullable(),
    usedHours: exact.nullable(),
    limitKm: exact.nullable(),
    limitHours: exact.nullable(),
  }),
  z.strictObject({
    kind: z.literal('REPAIR_WITHOUT_ORDER'),
    spentOn: day,
    nature: z.enum(['PARTS', 'EXTERNAL_WORKSHOP']),
    amount: exact,
    currency: z.string().regex(/^[A-Z]{3}$/),
    minimumAmount: exact,
    nearbyDays: count,
  }),
  /** La dernière mesure valable d'un point, avec la limite du client qu'elle atteint ; `null` : pas de limite de ce côté. */
  z.strictObject({
    kind: z.literal('MEASUREMENT_AT_LIMIT'),
    measurementId: id<InspectionMeasurementId>(),
    /** L'heure de la saisie, en UTC à la microseconde : elle dit si une mesure est nouvelle depuis la dernière alerte. */
    recordedAt: instant,
    point: z.string(),
    position: z.string().nullable(),
    unitCode: z.string(),
    value: exact,
    measuredOn: day,
    lowLimit: exact.nullable(),
    highLimit: exact.nullable(),
    /** `null` : le client n'a pas dit combien de jours une mesure vaut. */
    validUntil: day.nullable(),
  }),
  /** Litres au-delà de la consommation attendue et de l'écart admis, cumulés depuis que ces valeurs sont en vigueur. */
  z.strictObject({
    kind: z.literal('FUEL_TO_EXPLAIN'),
    since: day,
    litres: exact,
    limitLitres: exact,
    meter: z.enum(indicatorMeters),
    reference: exact,
    marginPercent: exact,
    /** Intervalles entre deux pleins complets : comparés, puis non jugés faute de litres. */
    compared: count,
    notCompared: count,
    /** Le plein qui termine le dernier intervalle comparé : le cumul se vérifie jusqu'à lui. */
    lastFillId: id<ExpenseId>(),
    /** Pleins comptés mais payés sur un autre site que celui de l'équipement aujourd'hui. */
    otherSites: count,
  }),
  /** L'équipement est dit ici : quand le plein est payé ailleurs que sur son site, l'alerte vise ce lieu. */
  z.strictObject({ kind: z.literal('FILL_OVER_TANK'), assetId: id<AssetId>(), asset: z.string(), spentOn: day, litres: exact, tankLitres: exact }),
  /** L'entretien d'un plan : l'état, le critère qui tombe le premier et ce qui reste, négatif une fois l'échéance passée. */
  z.strictObject({
    kind: z.literal('SERVICE_DUE'),
    plan: z.string(),
    state: z.enum(['UPCOMING', 'SOON', 'DUE', 'OVERDUE']),
    criterion: z.enum(['KM', 'HOURS', 'CYCLES', 'DAYS']),
    /** `null` pour des jours : l'échéance les dit déjà. */
    remaining: exact.nullable(),
    dueOn: day.nullable(),
    /** La date vient de l'usage moyen, pas du calendrier. */
    projected: z.boolean(),
    /** Ce que le client a réglé pour ce critère dans le plan. */
    notice: exact,
    tolerance: exact,
    lastDoneOn: day,
    /** L'ordre ouvert qui prévoit déjà cet entretien. */
    order: z.int().positive().nullable(),
    stage,
    doubt,
  }),
  /** Un écart observé à la médiane : jamais un gain possible. */
  z.strictObject({
    kind: z.literal('COST_ABOVE_GROUP'),
    className: z.string(),
    amount: exact,
    median: exact,
    currency: z.string().regex(/^[A-Z]{3}$/),
    /** Équipements comparés, puis ceux de la même classe sans aucune dépense sur ces jours. */
    compared: count,
    without: count,
    firstDay: day,
    lastDay: day,
    costMultiple: exact,
    minimumGroup: count,
    periodDays: count,
    doubt,
  }),
  z.strictObject({
    kind: z.literal('SAME_SYSTEM_REPAIRED'),
    /** Un code de la liste des systèmes, avec ses libellés dans les trois langues. */
    systemCode: z.string(),
    system: z.strictObject({ fr: z.string(), ar: z.string(), en: z.string() }),
    repairs: z.int().positive(),
    firstOn: day,
    lastOn: day,
    /** L'heure de la dernière remise en service. */
    lastAt: instant,
    repairCount: count,
    windowDays: count,
    doubt,
  }),
  z.strictObject({
    kind: z.literal('STOPPED_TOO_LONG'),
    stoppedAt: instant,
    /** Depuis quand les jours se comptent : la fin prévue d'un arrêt planifié, sinon son début. */
    countedFrom: instant,
    tooLong: z.boolean(),
    withoutOrder: z.boolean(),
    stoppedDays: count.nullable(),
    withoutOrderDays: count.nullable(),
    stage,
    doubt,
  }),
  z.strictObject({
    kind: z.literal('DOCUMENT_ENDING'),
    document: z.string(),
    until: day,
    expired: z.boolean(),
    /** Le préavis du client ; `null` : pas réglé, seul un document expiré se signale. */
    noticeDays: count.nullable(),
    stage,
    doubt,
  }),
  z.strictObject({ kind: z.literal('CASE_WITHOUT_DECIDER'), number: z.int().positive(), dueAt: instant }),
]);
export type RuleFacts = z.infer<typeof ruleFacts>;

// ————— Ce qu'un module rend au moteur —————

/** La règle juge l'état du moment, sans période. */
export const ongoing = 'ONGOING';

/** Un enregistrement que la règle juge non conforme. */
export interface RuleFinding {
  recordType: AlertRecord;
  recordId: string;
  /** La période jugée, ou `ongoing`. */
  periodKey: string;
  /**
   * L'entité opérationnelle en cause, ou à défaut un lieu. Les droits se lisent sur le lieu de l'entité ; `readAt` en donne
   * un autre, quand les faits en disent plus que ce lieu : une comparaison entre plusieurs sites.
   */
  subject: { entityId: OperationalEntityId; readAt?: OrgNodeId } | { nodeId: OrgNodeId };
  /** Un code ou un numéro, jamais une personne ni un tiers (loi 18-07). */
  label: string;
  /** Droits nécessaires en plus de ceux de la règle. */
  permissions?: readonly AlertDataPermission[];
  /** Qui répond de cet enregistrement, quand son module le sait. */
  responsibleId: MembershipId | null;
  facts: RuleFacts;
  /** Les jours que couvre le constat, au calendrier du client ; `to` à `null` : il dure encore. */
  window: { from: string; to: string | null };
}
export interface RuleReport {
  /** Tout ce qui n'est pas conforme maintenant : ce qui n'y est plus a cessé. */
  findings: RuleFinding[];
  /** Périodes vraiment jugées ; une exception d'une autre période s'arrête sans être corrigée. */
  periods: readonly string[];
  /** Ce que la règle n'a pas pu juger : rien n'est conclu, une exception ouverte le reste. */
  insufficient: { recordId: string; periodKey: string }[];
  /** Ce dont la règle ne sait rien, faute de donnée : compté « non jugé », sans retenir un constat dont la preuve est partie. */
  unseen?: number;
  /**
   * Les réglages du client, écrits aussi dans les faits de chaque constat. Un constat qui disparaît avec un autre réglage
   * n'est pas corrigé : il n'est plus vérifié.
   */
  settings?: Readonly<Record<string, unknown>>;
  /** Quand la règle ne suit que certains enregistrements : ceux qu'elle a regardés. Un constat sur un autre n'est plus vérifié. */
  followed?: ReadonlySet<string>;
  /**
   * Quand les limites changent d'un enregistrement à l'autre : ce que la règle a pu juger (`judgedKey`), avec les réglages
   * de chacun, écrits aussi dans les faits. Un constat absent de cette liste, ou jugé avec un autre réglage, n'est plus
   * vérifié ; il n'est pas dit corrigé.
   */
  judged?: ReadonlyMap<string, Readonly<Record<string, unknown>>>;
  /** Le client n'a donné nulle part la limite que la règle compare : elle ne juge rien, et l'écran le dit. */
  awaiting?: boolean;
  /** La preuve d'un constat, donnée avec ses faits, a-t-elle disparu ? Il n'est alors plus vérifié, même si tout paraît conforme. */
  undermined?: (recordId: string, periodKey: string, facts: Readonly<Record<string, unknown>>) => boolean;
  /**
   * Le fait qui range les preuves dans l'ordre. Une fois l'alerte close, seule une preuve plus récente en lève une autre.
   * `stage`, écrit « fait/degré », ne range que les degrés d'un même fait : l'alerte revient sur un degré plus haut, sur un
   * autre fait, ou sur le même s'il avait cessé entre-temps.
   */
  proof?: 'recordedAt' | 'stage' | 'lastAt';
}
export const judgedKey = (recordId: string, periodKey: string) => `${recordId}/${periodKey}`;

// ————— API —————

const member = z.strictObject({ membershipId: id<MembershipId>(), /** `null` : plus membre. */ name: z.string().nullable() });
const members = z.array(z.strictObject({ membershipId: id<MembershipId>(), name: z.string() }));
/** Ce que vise une alerte ; la fiche à ouvrir, s'il y en a une. */
const subject = z.strictObject({
  kind: z.enum(['ASSET', 'CONTRACT', 'ENTITY', 'NODE']),
  id: z.uuid(),
  label: z.string(),
  place: z.string(),
  nodeId: id<OrgNodeId>(),
});
const record = z.strictObject({ type: z.enum(alertRecords), id: z.uuid(), label: z.string() });
const window = z.strictObject({ from: day, to: day.nullable() });

const summary = {
  id: id<AlertId>(),
  number: z.int().positive(),
  ruleCode: z.enum(ruleCodes),
  domain: z.enum(alertDomains),
  severity: z.enum(alertSeverities),
  status: z.enum(alertStatuses),
  subject,
  /** `null` : le constat d'une personne. */
  record: record.nullable(),
  facts: ruleFacts.nullable(),
  statement: z.string().nullable(),
  window,
  /** `null` : sans responsable. */
  owner: member.nullable(),
  mine: z.boolean(),
  dueAt: instant.nullable(),
  overdue: z.boolean(),
  escalated: z.boolean(),
  snoozedUntil: instant.nullable(),
  /** Le fait a cessé : il reste à dire ce qu'il en était. */
  clearedAt: instant.nullable(),
  /** La règle ne vérifie plus ce fait : rien ne dit qu'il a cessé. */
  uncheckedAt: instant.nullable(),
  recurrences: count,
  raisedAt: instant,
  verdict: z.enum(alertVerdicts).nullable(),
  outcome: z.enum(alertOutcomes).nullable(),
  /** Dossier en cours ouvert depuis cette alerte, que la personne peut lire. */
  openCase: z.strictObject({ id: id<DecisionCaseId>(), number: z.int().positive() }).nullable(),
};
export const alertSummary = z.strictObject(summary);
/** `waiting` : à suivre par la personne, ou sans responsable et à sa portée ; ni reportées, ni closes. */
export const alertScopes = ['all', 'mine', 'waiting'] as const;
export type AlertScope = (typeof alertScopes)[number];
export const alertsQuery = z.strictObject({
  scope: z.enum(alertScopes).default('all'),
  state: z.enum(['open', 'closed']).default('open'),
  domain: z.enum(alertDomains).optional(),
  severity: z.enum(alertSeverities).optional(),
  page: z.coerce.number().int().min(1).max(lastPage).default(1),
});
export const alertsResponse = z.strictObject({
  items: z.array(alertSummary),
  page: z.int().positive(),
  truncated: z.boolean(),
  /** Alertes ouvertes que la personne peut lire, tous critères oubliés. */
  open: z.strictObject({ total: count, mine: count, unowned: count, overdue: count, critical: count }),
  /** Lieux où les alertes critiques dépassent le budget que le client a confirmé (S-19). Aucune n'est cachée. */
  triage: z.array(z.strictObject({ place: z.string(), critical: z.int().positive(), budget: z.int().positive() })),
  /** La personne peut écrire un constat quelque part. */
  canObserve: z.boolean(),
});
export const alertResponse = z.strictObject({
  ...summary,
  ruleVersion: z.int().positive(),
  version: z.int().positive(),
  /** Les faits d'aujourd'hui, s'ils ont changé depuis l'alerte. */
  factsNow: ruleFacts.nullable(),
  /** Dernière vérification du fait par le moteur ; `null` pour le constat d'une personne. */
  checkedAt: instant.nullable(),
  raisedBy: member.nullable(),
  escalation: member.nullable(),
  /** Vérifié par une autre personne que celle qui l'a signalé : le dossier peut alors conclure. */
  corroborated: z.boolean(),
  /** Rapprochées par une règle écrite ; aucune cause n'est affirmée. */
  related: z.array(z.strictObject({ reason: z.enum(alertLinkReasons), alert: alertSummary })),
  history: z.array(
    z.strictObject({
      kind: z.enum(alertEventKinds),
      at: instant,
      /** `null` : le moteur. */
      by: member.nullable(),
      owner: member.nullable(),
      until: instant.nullable(),
      verdict: z.enum(alertVerdicts).nullable(),
      outcome: z.enum(alertOutcomes).nullable(),
      note: z.string().nullable(),
    }),
  ),
  canTreat: z.boolean(),
  canDecide: z.boolean(),
  /** Ceux qui peuvent en répondre : ils ont le droit de traiter et de lire ses données, sur son lieu. */
  owners: members,
});

/** Le constat d'une personne, sur ce qu'elle a le droit de lire. */
export const observationRequest = z.strictObject({
  subject: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('ASSET'), id: id<AssetId>() }),
    z.strictObject({ kind: z.literal('CONTRACT'), id: id<ContractId>() }),
    z.strictObject({ kind: z.literal('NODE'), id: id<OrgNodeId>() }),
  ]),
  domain: z.enum(alertDomains),
  severity: z.enum(alertSeverities),
  statement: z
    .string()
    .trim()
    .min(1)
    .max(textLimits.observation)
    .regex(/^(?:[^\p{Cc}\p{Zl}\p{Zp}]|\n)+$/u),
  observedOn: day,
});
export const alertCreatedResponse = z.strictObject({ alertId: id<AlertId>(), number: z.int().positive() });

export const alertActionRequest = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('ACKNOWLEDGE') }),
  z.strictObject({ action: z.literal('ASSIGN'), ownerId: id<MembershipId>() }),
  /** Heure locale du client. */
  z.strictObject({ action: z.literal('SNOOZE'), until: localDateTime, note: textLine(textLimits.note) }),
  z.strictObject({ action: z.literal('RESUME') }),
  z.strictObject({ action: z.literal('VERIFY'), verdict: z.enum(alertVerdicts), note: optionalTextLine(textLimits.note) }),
  z.strictObject({
    action: z.literal('CLOSE'),
    outcome: z.enum(alertOutcomes),
    verdict: z.enum(alertVerdicts),
    /** Obligatoire, sauf quand l'action est faite. */
    note: optionalTextLine(textLimits.note),
  }),
]);
export type AlertAction = z.infer<typeof alertActionRequest>;

export const exceptionsQuery = z.strictObject({
  state: z.enum(['open', 'ended']).default('open'),
  domain: z.enum(alertDomains).optional(),
  node: id<OrgNodeId>().optional(),
  responsible: id<MembershipId>().optional(),
  page: z.coerce.number().int().min(1).max(lastPage).default(1),
});
export const exceptionsResponse = z.strictObject({
  items: z.array(
    z.strictObject({
      id: id<RuleExceptionId>(),
      ruleCode: z.enum(ruleCodes),
      domain: z.enum(alertDomains),
      subject,
      record,
      facts: ruleFacts,
      window,
      openedAt: instant,
      endedAt: instant.nullable(),
      endReason: z.enum(['PASS', 'NO_LONGER_CHECKED']).nullable(),
      responsible: member.nullable(),
      alert: z.strictObject({ id: id<AlertId>(), number: z.int().positive(), status: z.enum(alertStatuses) }).nullable(),
    }),
  ),
  page: z.int().positive(),
  truncated: z.boolean(),
  /** Ce que le registre a vérifié : sans vérification, une liste vide ne dit rien. */
  checks: z.array(
    z.strictObject({
      ruleCode: z.enum(ruleCodes),
      /** `null` : jamais vérifiée. */
      succeededAt: instant.nullable(),
      failed: z.boolean(),
      /** Le client n'a pas dit à partir de quand elle doit juger : elle ne juge rien. */
      awaiting: z.boolean(),
      /** `null` : la personne ne lit pas toute l'entreprise. */
      insufficient: count.nullable(),
    }),
  ),
  /** Pour filtrer : les lieux et les responsables des exceptions que la personne peut lire. */
  places: z.array(z.strictObject({ id: id<OrgNodeId>(), name: z.string() })),
  responsibles: members,
});

const policy = {
  /** Heures continues. */
  criticalHours: z.int().min(1).max(alertPolicyMaximum.criticalHours),
  /** Jours travaillés. */
  highDays: z.int().min(1).max(alertPolicyMaximum.highDays),
  mediumDays: z.int().min(1).max(alertPolicyMaximum.mediumDays),
  /** 1 : lundi, 7 : dimanche. */
  restDays: z
    .array(z.int().min(1).max(lastWeekday))
    .max(lastWeekday - 1)
    .refine((days) => new Set(days).size === days.length),
  criticalBudget: z.int().min(1).max(alertPolicyMaximum.criticalBudget),
};
export const alertPolicyRequest = z.strictObject(policy);
export type AlertPolicy = z.infer<typeof alertPolicyRequest>;

const setting = {
  mode: z.enum(['OBSERVATION', 'ACTIVE']),
  severity: z.enum(alertSeverities).nullable(),
  /** Jours d'attente entre le constat et l'alerte. */
  waitDays: z.int().min(0).max(waitDaysMaximum),
};
/** Décimale exacte et positive ; la base tient les bornes de chaque valeur. */
const parameterValue = z.string().regex(/^\d{1,13}(\.\d{1,2})?$/);
export const ruleSettingRequest = z
  .strictObject({
    ...setting,
    responsibleId: id<MembershipId>().nullable(),
    escalationId: id<MembershipId>().nullable(),
    /** Toutes les valeurs de la règle : une absente est retirée. */
    parameters: z.partialRecord(z.enum(ruleParameterCodes), parameterValue),
  })
  .refine(({ mode, severity }) => mode === 'OBSERVATION' || severity !== null, { path: ['severity'] })
  .refine(({ mode, responsibleId }) => mode === 'OBSERVATION' || responsibleId !== null, { path: ['responsibleId'] });
export const alertRulesResponse = z.strictObject({
  /** Celle des montants à régler. */
  currency: z.string().regex(/^[A-Z]{3}$/),
  /** `null` : jamais confirmés ; aucune règle ne peut alors alerter. */
  policy: z.strictObject({ ...policy, setAt: instant, setBy: z.string().nullable() }).nullable(),
  /**
   * Valeurs de départ des réglages de la plateforme (SD-07, SD-08, SD-11), à montrer comme des hypothèses : rien ne
   * s'applique avant la confirmation du client. `restDays` est `null` si aucun calendrier n'est connu pour son pays.
   */
  suggestedPolicy: z.strictObject({ ...policy, restDays: policy.restDays.nullable() }),
  rules: z.array(
    z.strictObject({
      code: z.enum(ruleCodes),
      version: z.int().positive(),
      domain: z.enum(alertDomains),
      source: z.enum(['ENGINE', 'PERSON']),
      suggestedSeverity: z.enum(alertSeverities),
      /** Faux : elle remplit le registre des exceptions, sans alerte possible pour l'instant. */
      raises: z.boolean(),
      ...setting,
      parameters: z.array(
        z.strictObject({
          code: z.enum(ruleParameterCodes),
          unit: z.enum(ruleParameterUnits),
          minimum: exact,
          maximum: exact,
          /** Une valeur au moins par groupe. */
          choice: z.string(),
          /** `null` : jamais réglée. */
          value: exact.nullable(),
        }),
      ),
      /** Un groupe n'a aucune valeur : la règle ne juge rien et ne peut pas alerter. */
      awaiting: z.boolean(),
      responsible: member.nullable(),
      escalation: member.nullable(),
      setBy: z.strictObject({ at: instant, name: z.string().nullable() }).nullable(),
      /** `null` : masqué, faute de droit sur les données de la règle. Exceptions en cours : autant d'alertes si la règle est activée sans attente. */
      openExceptions: count.nullable(),
      /** Issues notées à la fermeture. Des comptes, pas un taux : la mission 3.38 le calculera. */
      verdicts: z.strictObject({ confirmed: count, notConfirmed: count, unknown: count, open: count }).nullable(),
    }),
  ),
  canManage: z.boolean(),
  /** Pour nommer un responsable ; vide sans `canManage`. */
  members,
});

export type AlertSummary = z.infer<typeof alertSummary>;
export type AlertsResponse = z.infer<typeof alertsResponse>;
export type AlertResponse = z.infer<typeof alertResponse>;
export type ExceptionsResponse = z.infer<typeof exceptionsResponse>;
export type AlertRulesResponse = z.infer<typeof alertRulesResponse>;
