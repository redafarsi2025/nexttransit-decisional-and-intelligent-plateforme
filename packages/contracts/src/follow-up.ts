// De la décision au résultat (§13.5, §14.10, §14.13, §7.5) : ce que l'API accepte et rend pour les actions, les revues,
// la solidité et les plafonds. Les règles métier restent dans modules/decision et dans la base.
import {
  assignableRoles,
  type AttachmentId,
  type ContractId,
  type DecisionActionId,
  type DecisionCaseId,
  type ExpenseId,
  type KpiResultId,
  type MembershipId,
  type WorkOrderId,
} from '@nexttransit/domain';
import { z } from 'zod';
import { attachmentNatures } from './attachments.js';
import { optionalTextLine, textLine } from './fleet.js';
import { indicatorSummary } from './indicators.js';
import { textLimits } from './limits.js';
import { actualCost, actualCostRequest, comparedCost } from './option-costs.js';

const id = <T extends string>() => z.uuid() as unknown as z.ZodType<T, string>;
const instant = z.iso.datetime({ offset: true });
const day = z.iso.date();
/** Un texte sur plusieurs lignes, sans autre caractère de contrôle. */
export const paragraph = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^(?:[^\p{Cc}\p{Zl}\p{Zp}]|\n)+$/u);
export const optionalParagraph = (max: number) =>
  z.preprocess((text) => (typeof text === 'string' && text.trim() === '' ? null : text), paragraph(max).nullable());

/** §7.5, ARB-61 : jamais au-dessus de la fiabilité des preuves. « Forte » attend une fiabilité haute. */
export const decisionStrengths = ['WEAK', 'MEDIUM', 'STRONG'] as const;
export type DecisionStrengthCode = (typeof decisionStrengths)[number];
export const actionStatuses = ['OPEN', 'DONE', 'CANCELLED'] as const;
export type ActionStatusCode = (typeof actionStatuses)[number];
/** Un enregistrement, un fichier du dossier, ou à défaut une déclaration, montrée comme telle. */
export const actionProofKinds = ['WORK_ORDER', 'EXPENSE', 'CONTRACT', 'FILE', 'STATEMENT'] as const;
export type ActionProofKindCode = (typeof actionProofKinds)[number];
export const actionEventKinds = ['PLANNED', 'REASSIGNED', 'RESCHEDULED', 'DONE', 'CANCELLED'] as const;
export const outcomeResults = ['CONFIRMED', 'NOT_CONFIRMED', 'NOT_MEASURABLE'] as const;
export type OutcomeResultCode = (typeof outcomeResults)[number];
/** Où en est un dossier décidé (annexe D : En action, À revoir, Clos). `TO_PLAN` : rien n'est fait ni prévu. */
export const followUpStages = ['TO_PLAN', 'IN_ACTION', 'TO_REVIEW', 'CLOSED'] as const;
export type FollowUpStage = (typeof followUpStages)[number];

// ————— Demandes —————

export const baselineRequest = z.discriminatedUnion('kind', [
  /** Un indicateur calculé, déjà parmi les preuves du dossier. */
  z.strictObject({ kind: z.literal('INDICATOR'), itemId: z.uuid() }),
  z.strictObject({ kind: z.literal('STATEMENT'), statement: paragraph(textLimits.observation) }),
]);
export const actionRequest = z.strictObject({ summary: textLine(textLimits.title), ownerId: id<MembershipId>(), dueOn: day });
const proof = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('WORK_ORDER'), workOrderId: id<WorkOrderId>() }),
  z.strictObject({ kind: z.literal('EXPENSE'), expenseId: id<ExpenseId>() }),
  /** La fiche du contrat du dossier, changée depuis la décision. */
  z.strictObject({ kind: z.literal('CONTRACT'), doneOn: day }),
  /** Un fichier joint au dossier depuis la décision. */
  z.strictObject({ kind: z.literal('FILE'), attachmentId: id<AttachmentId>(), doneOn: day }),
  z.strictObject({ kind: z.literal('STATEMENT'), statement: paragraph(textLimits.text), doneOn: day }),
]);
/** La version de l'action que la personne a lue. */
const version = z.int().positive();
export const actionChangeRequest = z.discriminatedUnion('to', [
  z.strictObject({ to: z.literal('DONE'), version, proof, note: optionalTextLine(textLimits.note) }),
  z.strictObject({ to: z.literal('REASSIGNED'), version, ownerId: id<MembershipId>(), note: optionalTextLine(textLimits.note) }),
  z.strictObject({ to: z.literal('RESCHEDULED'), version, dueOn: day, note: textLine(textLimits.note) }),
  z.strictObject({ to: z.literal('CANCELLED'), version, note: textLine(textLimits.note) }),
]);
export const reviewRequest = z.strictObject({
  result: z.enum(outcomeResults),
  observation: paragraph(textLimits.text),
  /** Période sur laquelle recalculer l'indicateur de référence ; `null` : pas de chiffre. */
  period: z
    .strictObject({ from: day, to: day })
    .refine(({ from, to }) => from <= to, { path: ['to'] })
    .nullable(),
  distortions: optionalParagraph(textLimits.text),
  /** Obligatoire quand l'effet attendu n'est pas confirmé. */
  lesson: optionalParagraph(textLimits.observation),
  /** Une autre revue, à 90 jours par exemple ; `null` : le suivi se clôt. */
  nextReviewOn: day.nullable(),
  /** Ce que la décision a coûté jusqu'ici ; `null` : pas relevé. */
  costs: actualCostRequest.nullable().default(null),
});
const amount = z.string().regex(/^\d{1,16}(\.\d{1,2})?$/);
const role = z.enum(assignableRoles);
export const approvalLimitsRequest = z.strictObject({
  /** Un plafond par rôle qui décide ; `null` : sans plafond. */
  limits: z.array(z.strictObject({ role, amount: amount.nullable() })).min(1).max(assignableRoles.length),
});

// ————— Réponses —————

const member = z.strictObject({ membershipId: id<MembershipId>(), /** `null` : plus membre. */ name: z.string().nullable() });
export const membersToName = z.array(z.strictObject({ membershipId: id<MembershipId>(), name: z.string() }));
export const decisionBaseline = z.discriminatedUnion('kind', [
  /** Le chiffre est parmi les preuves du dossier, avec les droits de ses données. */
  z.strictObject({ kind: z.literal('INDICATOR'), itemId: z.uuid() }),
  z.strictObject({ kind: z.literal('STATEMENT'), statement: z.string() }),
]);
/** Jusqu'où la personne qui lit peut décider ce dossier. */
export const approvalOf = z.strictObject({
  /** Montant exact ; `null` avec `unlimited` faux : aucun de ses rôles ne décide dans ces plafonds. */
  limit: z.string().nullable(),
  unlimited: z.boolean(),
  currency: z.string(),
});
const action = {
  id: id<DecisionActionId>(),
  position: z.int().positive(),
  summary: z.string(),
  owner: member,
  mine: z.boolean(),
  dueOn: day,
  status: z.enum(actionStatuses),
  /** Ouverte et sa date est passée. */
  overdue: z.boolean(),
};
export const followUp = z.strictObject({
  stage: z.enum(followUpStages),
  /** La prochaine revue ; `null` : le suivi est clos. */
  reviewOn: day.nullable(),
  /** Le jour de la revue est arrivé. */
  reviewDue: z.boolean(),
  /** Le premier jour d'une mesure d'après : celui de la décision, ou de la dernière action faite. */
  measureFrom: day,
  today: day,
  actions: z.array(
    z.strictObject({
      ...action,
      version: z.int().positive(),
      doneOn: day.nullable(),
      proof: z
        .discriminatedUnion('kind', [
          z.strictObject({ kind: z.literal('WORK_ORDER'), workOrderId: id<WorkOrderId>(), number: z.int().positive() }),
          /** `expense` à `null` : la personne n'a pas le droit de lire les dépenses de ce lieu. */
          z.strictObject({
            kind: z.literal('EXPENSE'),
            expense: z
              .strictObject({ spentOn: day, amount: z.string(), currency: z.string(), /** Annulée depuis : elle ne prouve plus rien. */ cancelled: z.boolean() })
              .nullable(),
          }),
          z.strictObject({ kind: z.literal('CONTRACT'), contractId: id<ContractId>(), code: z.string() }),
          z.strictObject({
            kind: z.literal('FILE'),
            attachmentId: id<AttachmentId>(),
            fileName: z.string(),
            nature: z.enum(attachmentNatures),
            /** Retiré depuis : il ne s'ouvre plus et ne prouve plus rien. */
            withdrawn: z.boolean(),
          }),
          z.strictObject({ kind: z.literal('STATEMENT'), statement: z.string() }),
        ])
        .nullable(),
      history: z.array(
        z.strictObject({
          kind: z.enum(actionEventKinds),
          at: instant,
          actor: member,
          note: z.string().nullable(),
          owner: member,
          dueOn: day,
        }),
      ),
    }),
  ),
  outcomes: z.array(
    z.strictObject({
      position: z.int().positive(),
      result: z.enum(outcomeResults),
      observation: z.string(),
      /** L'indicateur de référence, recalculé pour cette revue et figé. */
      measure: z.discriminatedUnion('state', [
        z.strictObject({ state: z.literal('NONE') }),
        /** La personne n'a pas le droit de lire les données de ce chiffre. */
        z.strictObject({ state: z.literal('HIDDEN') }),
        z.strictObject({ state: z.literal('READ'), resultId: id<KpiResultId>(), result: indicatorSummary }),
      ]),
      /** Le coût réel depuis la décision, comparé au coût prévu de l'option choisie. */
      cost: actualCost,
      distortions: z.string().nullable(),
      lesson: z.string().nullable(),
      nextReviewOn: day.nullable(),
      reviewer: member,
      /** La même personne a décidé et revu : cela se voit. */
      byDecider: z.boolean(),
      reviewedAt: instant,
    }),
  ),
});
/** Enregistrements qui peuvent prouver une action : faits depuis la décision, pour ce que vise le dossier. */
export const actionProofsResponse = z.strictObject({
  workOrders: z.array(z.strictObject({ id: id<WorkOrderId>(), number: z.int().positive(), assetCode: z.string(), closedOn: day })),
  expenses: z.array(
    z.strictObject({ id: id<ExpenseId>(), spentOn: day, category: z.string(), amount: z.string(), currency: z.string() }),
  ),
  /** Fichiers joints au dossier depuis la décision. */
  files: z.array(z.strictObject({ id: id<AttachmentId>(), fileName: z.string(), nature: z.enum(attachmentNatures), addedOn: day })),
  /** Ce que dit la fiche du contrat a changé depuis la décision ; la confirmer ne compte pas. */
  contractChanged: z.boolean(),
  decidedOn: day,
  today: day,
});

const followedCase = z.strictObject({
  id: id<DecisionCaseId>(),
  number: z.int().positive(),
  question: z.string(),
  /** Un code d'actif ou de contrat, ou le nom d'un lieu. */
  subject: z.string(),
});
/** `waiting` : les actions de la personne et les revues arrivées à leur date qu'elle a le droit de faire. */
export const followUpShows = ['all', 'waiting'] as const;
export type FollowUpShow = (typeof followUpShows)[number];
export const followUpQuery = z.strictObject({ show: z.enum(followUpShows).default('all') });
export const followUpResponse = z.strictObject({
  /** Actions ouvertes : les siennes d'abord, puis la plus urgente. */
  actions: z.array(z.strictObject({ ...action, case: followedCase })),
  /** Décisions dont le suivi n'est pas clos, la revue la plus proche en tête. */
  reviews: z.array(z.strictObject({ case: followedCase, stage: z.enum(followUpStages), reviewOn: day, overdue: z.boolean() })),
  /** Dernier résultat dit de chaque décision que la personne peut lire. */
  results: z.strictObject({
    confirmed: z.int().nonnegative(),
    notConfirmed: z.int().nonnegative(),
    notMeasurable: z.int().nonnegative(),
  }),
  lessons: z.array(
    z.strictObject({ case: followedCase, result: z.enum(outcomeResults), lesson: z.string(), reviewedAt: instant }),
  ),
  /** Coût prévu et coût réel des dernières décisions revues dont le relevé est complet. */
  costs: z.array(z.strictObject({ case: followedCase, ...comparedCost.shape })),
  truncated: z.strictObject({ actions: z.boolean(), reviews: z.boolean(), costs: z.boolean() }),
});

export const approvalLimitsResponse = z.strictObject({
  /** `null` : le client n'a fixé aucun plafond ; tout rôle qui décide engage n'importe quel montant. */
  policy: z
    .strictObject({
      limits: z.array(z.strictObject({ role, amount: z.string().nullable() })),
      currency: z.string(),
      setAt: instant,
      setBy: z.string().nullable(),
    })
    .nullable(),
  /** Rôles qui décident, dans l'ordre du catalogue. */
  roles: z.array(role),
  currency: z.string(),
  canManage: z.boolean(),
});

export type ActionChangeRequest = z.infer<typeof actionChangeRequest>;
export type FollowUp = z.infer<typeof followUp>;
export type ActionProofsResponse = z.infer<typeof actionProofsResponse>;
export type FollowUpResponse = z.infer<typeof followUpResponse>;
export type ApprovalLimitsResponse = z.infer<typeof approvalLimitsResponse>;
export type ApprovalLimitsRequest = z.infer<typeof approvalLimitsRequest>;
export type ReviewRequest = z.infer<typeof reviewRequest>;
