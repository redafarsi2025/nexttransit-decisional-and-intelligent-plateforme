// Ce que l'API accepte et rend pour les dossiers et les décisions (§14.9, §14.10, §14.13, annexe D « Dossier de
// décision »). Les règles métier restent dans modules/decision et dans la base.
import type {
  AlertId,
  AssetId,
  ContractId,
  DecisionCaseId,
  DecisionId,
  DecisionOptionId,
  DefectId,
  DowntimeEventId,
  KpiResultId,
  WorkOrderId,
} from '@nexttransit/domain';
import { z } from 'zod';
import {
  alertDomains,
  alertOutcomes,
  alertSeverities,
  alertStatuses,
  alertVerdicts,
  ruleCodes,
  ruleFacts,
} from './alerts.js';
import { contractKinds, partySides } from './commercial.js';
import { localDateTime, optionalTextLine, textLine } from './fleet.js';
import { actionRequest, approvalOf, baselineRequest, decisionBaseline, decisionStrengths, followUp, membersToName, optionalParagraph, paragraph } from './follow-up.js';
import { indicatorCodes, indicatorEvidence, indicatorSummary } from './indicators.js';
import { defectSeverities, defectStatuses, downtimeCauses, workOrderStatuses } from './maintenance.js';
import { estimatedDelayMaximum, listLimits, textLimits } from './limits.js';
import { optionCostRequest, optionCosts, optionCourses, subjectNow } from './option-costs.js';

const id = <T extends string>() => z.uuid() as unknown as z.ZodType<T, string>;
const instant = z.iso.datetime({ offset: true });

/**
 * Annexe D : Ouvert → Instruit → Décidé, ou Abstention, ou Sans suite avec motif. Un dossier décidé reste figé : « En
 * action », « À revoir » et « Clos » se lisent de ses actions et de ses résultats (`followUp`).
 */
export const decisionCaseStatuses = ['OPEN', 'PREPARED', 'DECIDED', 'ABSTAINED', 'DROPPED'] as const;
/** États qu'une personne demande ; « Décidé » et « Abstention » viennent de la décision elle-même. */
export const decisionCaseMoves = ['PREPARED', 'OPEN', 'DROPPED'] as const;
export const evidenceKinds = ['DEFECT', 'DOWNTIME', 'STATEMENT', 'CONTRACT', 'INDICATOR', 'ALERT'] as const;
/** §7.5 : « haute » demande une source N2 ou N3, ou deux sources concordantes. Aucune n'existe encore. */
export const evidenceReliabilities = ['LOW', 'MEDIUM'] as const;
export const decisionOptionKinds = ['INSPECT', 'ACT', 'DO_NOTHING'] as const;
export const decisionKinds = ['CHOICE', 'ABSTENTION'] as const;
/** Ce qui manque pour soumettre : une preuve, une option d'agir ou d'inspecter, et « ne rien faire » (§14.9). */
export const caseElements = ['EVIDENCE', 'OPTION', 'DO_NOTHING'] as const;

export const decisionCaseRequest = z.strictObject({
  /** L'anomalie triée qui pose la question. */
  defectId: id<DefectId>(),
  question: textLine(textLimits.note),
  /** Heure locale du client avant laquelle il faut décider. */
  dueAt: localDateTime,
});
/** Un dossier ouvert depuis un contrat ou un chantier : sa fiche pose la question et devient la première preuve. */
export const contractCaseRequest = z.strictObject({ question: textLine(textLimits.note), dueAt: localDateTime });
export const evidenceRequest = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('DEFECT'), defectId: id<DefectId>() }),
  z.strictObject({ kind: z.literal('DOWNTIME'), downtimeId: id<DowntimeEventId>() }),
  z.strictObject({ kind: z.literal('STATEMENT'), statement: paragraph(textLimits.text) }),
  /** La fiche du contrat du dossier, telle qu'elle est maintenant. */
  z.strictObject({ kind: z.literal('CONTRACT') }),
  /** Une alerte du même sujet, ou rapprochée de l'alerte d'origine. */
  z.strictObject({ kind: z.literal('ALERT'), alertId: id<AlertId>() }),
  indicatorEvidence,
]);
export const decisionOptionRequest = z.strictObject({
  kind: z.enum(decisionOptionKinds),
  summary: textLine(textLimits.title),
  consequences: paragraph(textLimits.text),
  /** Décimale exacte en texte, dans la devise du client ; `null` : non estimé, jamais zéro. */
  estimatedCost: z.string().regex(/^\d{1,16}(\.\d{1,2})?$/).nullable(),
  estimatedDelayHours: z.int().min(0).max(estimatedDelayMaximum).nullable(),
  /** Réparer, reporter ou remplacer, pour une option d'agir ; `null` : une autre option. */
  course: z.enum(optionCourses).nullable().default(null),
  /** Lignes de coût ; `estimatedCost` est alors `null`, la base fait le total. `null` : un coût d'un bloc, ou inconnu. */
  costs: optionCostRequest.nullable().default(null),
  /** L'option que celle-ci corrige : elle reste au dossier, mais ne se choisit plus. */
  replacesId: id<DecisionOptionId>().nullable().default(null),
});
/** « Décider » : un dossier prérempli, relu par la personne avant de l'ouvrir. Il n'autorise aucune action. */
export const alertCaseRequest = z.strictObject({
  question: textLine(textLimits.note),
  dueAt: localDateTime,
  /** Alertes rapprochées à verser au dossier. */
  related: z.array(id<AlertId>()).max(listLimits.relatedAlerts),
  /** Causes possibles : des hypothèses, jamais des preuves. */
  causes: z.array(textLine(textLimits.note)).max(listLimits.causes),
  options: z.array(decisionOptionRequest).max(listLimits.options),
});
/** Les indicateurs cherchés : versés au dossier (`NO_DATA` : la preuve dit que la donnée manque), ou absents et pourquoi. */
export const alertCaseResponse = z.strictObject({
  caseId: id<DecisionCaseId>(),
  number: z.int().positive(),
  indicators: z.array(
    z.strictObject({ code: z.enum(indicatorCodes), state: z.enum(['CITED', 'NO_DATA', 'NOT_READABLE', 'TOO_LONG']) }),
  ),
});
export const hypothesisRequest = z.strictObject({ statement: textLine(textLimits.note) });

export const decisionCaseMoveRequest = z.strictObject({
  to: z.enum(decisionCaseMoves),
  /** Obligatoire pour renvoyer, reprendre ou classer sans suite. */
  reason: optionalTextLine(textLimits.note),
  /** Jugée à la soumission seulement. */
  reliability: z.enum(evidenceReliabilities).nullable(),
  /** Solidité de la décision et son motif, dits à la soumission seulement (§7.5, ARB-61). */
  strength: z.enum(decisionStrengths).nullable(),
  strengthReason: optionalTextLine(textLimits.note),
});
const decisionBase = {
  /** La version du dossier que la personne a lue. */
  caseVersion: z.int().positive(),
  reason: paragraph(textLimits.text),
  reviewOn: z.iso.date(),
  /** Obligatoire seulement si la personne a instruit le dossier (§15.4). */
  exceptionReason: optionalTextLine(textLimits.note),
};
export const decisionRequest = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('CHOICE'),
    ...decisionBase,
    optionId: id<DecisionOptionId>(),
    expectedEffect: paragraph(textLimits.text),
    /** Le point de départ auquel le résultat sera comparé (§13.5). */
    baseline: baselineRequest,
    /** Ce qui peut fausser la comparaison, dit maintenant. */
    confounders: optionalParagraph(textLimits.text),
    /** La première action ; `null` seulement pour « ne rien faire ». */
    action: actionRequest.nullable(),
  }),
  z.strictObject({ kind: z.literal('ABSTENTION'), ...decisionBase }),
]);

export const decisionCaseCreatedResponse = z.strictObject({ caseId: id<DecisionCaseId>(), number: z.int().positive() });
export const decisionCreatedResponse = z.strictObject({ decisionId: id<DecisionId>() });

const status = z.enum(decisionCaseStatuses);
const summary = z.strictObject({
  id: id<DecisionCaseId>(),
  number: z.int().positive(),
  /** `null` : le dossier porte sur une question sans actif (un achat, un contrat). */
  assetId: id<AssetId>().nullable(),
  assetCode: z.string().nullable(),
  /** Le contrat ou le chantier que vise le dossier ; `null` : il vise autre chose. */
  contract: z.strictObject({ id: id<ContractId>(), code: z.string(), kind: z.enum(contractKinds) }).nullable(),
  question: z.string(),
  status,
  dueAt: instant,
  openedAt: instant,
});
/** `decide` : prêts, et la personne a le droit d'en décider ; `prepare` : à instruire, et elle a le droit de le faire. */
export const decisionCaseShows = ['all', 'decide', 'prepare'] as const;
export type DecisionCaseShow = (typeof decisionCaseShows)[number];
export const decisionCasesQuery = z.strictObject({ show: z.enum(decisionCaseShows).default('all') });
export const decisionCasesResponse = z.strictObject({ items: z.array(summary), truncated: z.boolean() });

const evidenceBase = {
  id: z.uuid(),
  addedAt: instant,
  byMe: z.boolean(),
  /** Un second compte a confirmé le fait. */
  corroborated: z.boolean(),
};
export const decisionCaseResponse = z.strictObject({
  /** Repères de revue des réglages de la plateforme (SD-06, hypothèse), en jours : montrés, jamais appliqués. */
  suggestedReviewDays: z.array(z.int().positive()),
  ...summary.shape,
  reliability: z.enum(evidenceReliabilities).nullable(),
  /** `null` sur un dossier soumis : « non renseignée » (soumis avant qu'elle se dise). */
  strength: z.enum(decisionStrengths).nullable(),
  strengthReason: z.string().nullable(),
  /** Les plafonds du dossier, figés à son ouverture ; `null` : aucun. */
  approval: approvalOf.nullable(),
  /** À qui confier une action ici ; vide si la personne ne peut pas en prévoir. */
  owners: membersToName,
  /** La suite d'un choix ; `null` tant que rien n'est décidé. */
  followUp: followUp.nullable(),
  version: z.int().positive(),
  /** L'équipement du dossier, maintenant ; `null` : le dossier n'en vise pas. */
  subjectNow: subjectNow.nullable(),
  /** L'anomalie d'origine telle qu'elle est maintenant, et l'ordre qui la traite ; `null` sans anomalie d'origine. */
  origin: z.strictObject({
    defectId: id<DefectId>(),
    severity: z.enum(defectSeverities),
    status: z.enum(defectStatuses),
    workOrder: z
      .strictObject({ id: id<WorkOrderId>(), number: z.int().positive(), status: z.enum(workOrderStatuses) })
      .nullable(),
  }).nullable(),
  /** La fiche du contrat telle qu'elle est maintenant ; `null` si le dossier n'en vise pas. */
  contractNow: z
    .strictObject({
      confirmed: z.boolean(),
      closed: z.boolean(),
      /** Vrai : elle a changé depuis son dernier relevé dans le dossier. */
      changed: z.boolean(),
    })
    .nullable(),
  /** L'alerte qui a ouvert le dossier, telle qu'elle est maintenant ; `null` : aucune, ou illisible pour la personne. */
  originAlert: z
    .strictObject({ id: id<AlertId>(), number: z.int().positive(), status: z.enum(alertStatuses), severity: z.enum(alertSeverities) })
    .nullable(),
  /** Causes possibles, jamais comptées comme des preuves (« hypothèse »). */
  hypotheses: z.array(z.strictObject({ id: z.uuid(), statement: z.string(), addedAt: instant, byMe: z.boolean() })),
  /** Chaque preuve telle qu'elle était à son ajout. */
  evidence: z.array(
    z.discriminatedUnion('kind', [
      z.strictObject({
        ...evidenceBase,
        kind: z.literal('DEFECT'),
        defectId: id<DefectId>(),
        severity: z.enum(defectSeverities),
        /** Gravité du signalement : le tri a pu la changer. */
        reportedSeverity: z.enum(defectSeverities),
        status: z.enum(defectStatuses),
        description: z.string(),
        observedAt: instant,
      }),
      z.strictObject({
        ...evidenceBase,
        kind: z.literal('DOWNTIME'),
        downtimeId: id<DowntimeEventId>(),
        cause: z.enum(downtimeCauses),
        planned: z.boolean(),
        plannedEndAt: instant.nullable(),
        note: z.string().nullable(),
        startedAt: instant,
        endedAt: instant.nullable(),
      }),
      z.strictObject({ ...evidenceBase, kind: z.literal('STATEMENT'), statement: z.string() }),
      z.strictObject({
        ...evidenceBase,
        kind: z.literal('CONTRACT'),
        contractId: id<ContractId>(),
        contractKind: z.enum(contractKinds),
        code: z.string(),
        title: z.string(),
        side: z.enum(partySides).nullable(),
        /** Le tiers par son code seulement : son nom peut être celui d'une personne. */
        partyCode: z.string().nullable(),
        startsOn: z.iso.date().nullable(),
        endsOn: z.iso.date().nullable(),
        agreedAmount: z.string().nullable(),
        currency: z.string().nullable(),
        signedOn: z.iso.date().nullable(),
        documentRef: z.string().nullable(),
        closed: z.boolean(),
      }),
      z.strictObject({
        ...evidenceBase,
        kind: z.literal('INDICATOR'),
        resultId: id<KpiResultId>(),
        /** `null` : la personne n'a pas le droit de lire les données de ce chiffre. */
        result: indicatorSummary.nullable(),
      }),
      z.strictObject({
        ...evidenceBase,
        kind: z.literal('ALERT'),
        alertId: id<AlertId>(),
        /** L'alerte à son ajout ; `null` : la personne n'a pas le droit de lire ses données. */
        alert: z
          .strictObject({
            number: z.int().positive(),
            ruleCode: z.enum(ruleCodes),
            domain: z.enum(alertDomains),
            severity: z.enum(alertSeverities),
            status: z.enum(alertStatuses),
            label: z.string().nullable(),
            /** `null` : le constat d'une personne. */
            facts: ruleFacts.nullable(),
            statement: z.string().nullable(),
            window: z.strictObject({ from: z.iso.date(), to: z.iso.date().nullable() }),
            verdict: z.enum(alertVerdicts).nullable(),
            outcome: z.enum(alertOutcomes).nullable(),
          })
          .nullable(),
      }),
    ]),
  ),
  options: z.array(
    z.strictObject({
      id: id<DecisionOptionId>(),
      kind: z.enum(decisionOptionKinds),
      summary: z.string(),
      consequences: z.string(),
      course: z.enum(optionCourses).nullable(),
      /** L'argent à engager. Avec des lignes : les seules dépenses, sans arrêt ni reprise. C'est lui que le plafond compare. */
      estimatedCost: z.string().nullable(),
      currency: z.string().nullable(),
      estimatedDelayHours: z.int().nullable(),
      /** `null` : pas de lignes, le coût estimé a été donné d'un bloc, ou reste inconnu. */
      costs: optionCosts.nullable(),
      /** L'équipement roule encore et l'option le laisse ainsi : une panne reste possible, et n'est jamais chiffrée. */
      breakdownRisk: z.boolean(),
      /** L'option qui la corrige ; elle ne se choisit plus. */
      replacedBy: id<DecisionOptionId>().nullable(),
    }),
  ),
  missing: z.array(z.enum(caseElements)),
  history: z.array(
    z.strictObject({
      fromStatus: status.nullable(),
      toStatus: status,
      at: instant,
      reason: z.string().nullable(),
      byMe: z.boolean(),
    }),
  ),
  /** La personne connectée a instruit le dossier : elle ne décide qu'avec un motif d'exception. */
  preparedByMe: z.boolean(),
  decisions: z.array(
    z.strictObject({
      kind: z.enum(decisionKinds),
      optionId: id<DecisionOptionId>().nullable(),
      reason: z.string(),
      expectedEffect: z.string().nullable(),
      /** `null` : une abstention, ou une décision d'avant la mission 3.35. */
      baseline: decisionBaseline.nullable(),
      confounders: z.string().nullable(),
      reviewOn: z.iso.date(),
      exceptionReason: z.string().nullable(),
      decidedAt: instant,
      byMe: z.boolean(),
      /** Empreinte SHA-256 des données d'entrée figées (E-14). */
      inputsHash: z.string(),
    }),
  ),
});

export type DecisionCaseStatusCode = (typeof decisionCaseStatuses)[number];
export type DecisionCaseMoveCode = (typeof decisionCaseMoves)[number];
export type EvidenceReliabilityCode = (typeof evidenceReliabilities)[number];
export type DecisionOptionKindCode = (typeof decisionOptionKinds)[number];
export type DecisionCasesResponse = z.infer<typeof decisionCasesResponse>;
export type DecisionCaseResponse = z.infer<typeof decisionCaseResponse>;
export type DecisionCaseCreatedResponse = z.infer<typeof decisionCaseCreatedResponse>;
export type AlertCaseResponse = z.infer<typeof alertCaseResponse>;
