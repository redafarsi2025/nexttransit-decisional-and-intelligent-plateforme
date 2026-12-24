// Le prix de l'attente (§13.7, §14.13 ; mission 3.13) : les lignes de coût d'une option, et le coût réel relevé à la
// revue. Les montants, les journées d'arrêt et les totaux sont calculés par la base.
import type { DowntimeEventId, ExpenseId } from '@nexttransit/domain';
import { z } from 'zod';
import { textLine } from './fleet.js';
import { amountPattern, listLimits, stopDaysPattern, textLimits } from './limits.js';

const id = <T extends string>() => z.uuid() as unknown as z.ZodType<T, string>;
const day = z.iso.date();
const instant = z.iso.datetime({ offset: true });
/** Décimale exacte en texte, dans la devise du client. */
const amount = z.string().regex(new RegExp(`^${amountPattern}$`));

/** Ce que fait une option d'agir, quand elle est l'un des choix comparés. « Ne rien faire » est un genre d'option. */
export const optionCourses = ['REPAIR', 'POSTPONE', 'REPLACE'] as const;
export type OptionCourseCode = (typeof optionCourses)[number];

const label = textLine(textLimits.title);
/** `null` : non estimé, jamais zéro. */
const estimated = amount.nullable();
export const optionCostRequest = z
  .array(
    z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('EXPENSE'), label, amount: estimated }),
      /** Journées d'arrêt prévues ; la base les chiffre au coût que le client a donné. Pour un équipement seulement. */
      z.strictObject({ kind: z.literal('STOP'), days: z.string().regex(new RegExp(`^${stopDaysPattern}$`)).nullable() }),
      /** Ce qui se reprend ou se revend : se déduit du coût. */
      z.strictObject({ kind: z.literal('RECOVERY'), label, amount: estimated }),
    ]),
  )
  .min(1)
  .max(listLimits.optionCosts);

const dailyCost = z.strictObject({
  amount: z.string(),
  currency: z.string(),
  validFrom: day,
  /** Donné pour cet équipement, ou pour toute sa classe. */
  scope: z.enum(['ASSET', 'CLASS']),
});
/** Le coût d'une journée d'arrêt : lisible, pas réglé par le client, ou illisible pour la personne. Trois cas à part. */
export const dailyCostState = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('KNOWN'), ...dailyCost.shape }),
  z.strictObject({ state: z.literal('UNSET') }),
  z.strictObject({ state: z.literal('HIDDEN') }),
]);
export const optionCosts = z.strictObject({
  lines: z.array(
    z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('EXPENSE'), label: z.string(), amount: z.string().nullable(), currency: z.string() }),
      z.strictObject({
        kind: z.literal('STOP'),
        days: z.string().nullable(),
        daily: dailyCostState,
        /** `null` : non estimé, sans coût réglé, dans une autre devise, ou masqué : `days` et `daily` disent pourquoi. */
        amount: z.string().nullable(),
      }),
      z.strictObject({ kind: z.literal('RECOVERY'), label: z.string(), amount: z.string().nullable(), currency: z.string() }),
    ]),
  ),
  /** Dépenses et journées d'arrêt, moins ce qui se reprend ; peut être négatif. `null` : non estimé, aucune dépense dite, ou masqué. */
  net: z.string().nullable(),
  /** Le total dépend d'un coût que la personne n'a pas le droit de lire. */
  hidden: z.boolean(),
});
/** L'équipement du dossier, maintenant : ce que coûte une journée de plus s'il est à l'arrêt. */
export const subjectNow = z.strictObject({
  /** Début de l'arrêt en cours ; `null` : il n'est pas à l'arrêt. */
  stoppedSince: instant.nullable(),
  daily: dailyCostState,
});

// ————— À la revue —————

export const actualCostRequest = z.strictObject({
  /** La personne dit que tout y est ; sinon le total ne se compare pas au coût prévu. */
  complete: z.boolean(),
  lines: z
    .array(
      z.discriminatedUnion('kind', [
        z.strictObject({ kind: z.literal('EXPENSE'), expenseId: id<ExpenseId>() }),
        z.strictObject({ kind: z.literal('STOP'), downtimeId: id<DowntimeEventId>() }),
        /** Sans enregistrement : un montant dépensé ou repris, montré comme déclaré. */
        z.strictObject({ kind: z.literal('DECLARED'), recovered: z.boolean(), label, amount }),
      ]),
    )
    .max(listLimits.reviewCosts),
});
const stopped = {
  downtimeId: id<DowntimeEventId>(),
  /** Début de la part comptée : celui de l'arrêt, ou la décision s'il durait déjà. */
  since: instant,
  ongoing: z.boolean(),
  /** Arrêt prévu à l'atelier : il compte aussi, mais l'écran le dit. */
  planned: z.boolean(),
  days: z.string(),
  amount: z.string().nullable(),
  currency: z.string().nullable(),
};
/** Ce que la personne peut compter : dépenses et arrêts depuis la décision, pour ce que vise le dossier. */
export const actualCostChoicesResponse = z.strictObject({
  expenses: z.array(
    z.strictObject({
      id: id<ExpenseId>(),
      spentOn: day,
      category: z.string(),
      amount: z.string(),
      currency: z.string(),
      /** Déjà citée comme preuve d'une action de cette décision. */
      proof: z.boolean(),
    }),
  ),
  stops: z.array(z.strictObject(stopped)),
  /** Il en reste que la liste ne montre pas. */
  truncated: z.boolean(),
  /** La personne lit-elle les dépenses, et le coût d'une journée d'arrêt, de ce lieu ? */
  readable: z.strictObject({ expenses: z.boolean(), stops: z.boolean() }),
});

/** Pourquoi l'écart ne se calcule pas : relevé incomplet, dépense annulée depuis, arrêts jamais prévus, montant inconnu ou dans une autre devise. */
export const gapBlocks = ['PARTIAL', 'CANCELLED', 'STOPS_NOT_PLANNED', 'UNKNOWN'] as const;
/** Le coût prévu de l'option choisie, et l'écart ; `null` : `gapBlocked` dit pourquoi. */
const comparison = {
  expected: z.string().nullable(),
  /** Réel moins prévu. */
  gap: z.string().nullable(),
  /** L'écart en pour cent du prévu, à une décimale ; `null` aussi quand le prévu est nul ou négatif. */
  gapPercent: z.string().nullable(),
};
export const actualCost = z.discriminatedUnion('state', [
  /** Personne ne l'a relevé. */
  z.strictObject({ state: z.literal('UNSAID') }),
  /** La personne n'a pas le droit de lire une de ses lignes. */
  z.strictObject({ state: z.literal('HIDDEN') }),
  z.strictObject({
    state: z.literal('READ'),
    complete: z.boolean(),
    /** `null` : une ligne n'a pas de montant dans la devise du client. */
    total: z.string().nullable(),
    /** Celle du total et du coût prévu ; `null` : ni l'un ni l'autre n'est chiffré. */
    currency: z.string().nullable(),
    ...comparison,
    gapBlocked: z.enum(gapBlocks).nullable(),
    lines: z.array(
      z.discriminatedUnion('kind', [
        z.strictObject({ kind: z.literal('EXPENSE'), expenseId: id<ExpenseId>(), spentOn: day, category: z.string(), amount: z.string(), currency: z.string(), /** Annulée depuis la revue. */ cancelled: z.boolean() }),
        z.strictObject({ kind: z.literal('STOP'), ...stopped }),
        z.strictObject({ kind: z.literal('DECLARED'), recovered: z.boolean(), label: z.string(), amount: z.string(), currency: z.string() }),
      ]),
    ),
  }),
]);
/** Une ligne de la liste « coût prévu, coût réel » : le dernier relevé complet d'une décision. */
export const comparedCost = z.strictObject({ actual: z.string(), currency: z.string(), expected: z.string(), gap: z.string(), gapPercent: z.string().nullable() });

export type OptionCostRequest = z.infer<typeof optionCostRequest>;
export type OptionCosts = z.infer<typeof optionCosts>;
export type DailyCostState = z.infer<typeof dailyCostState>;
export type SubjectNow = z.infer<typeof subjectNow>;
export type ActualCostRequest = z.infer<typeof actualCostRequest>;
export type ActualCostChoicesResponse = z.infer<typeof actualCostChoicesResponse>;
export type ActualCost = z.infer<typeof actualCost>;
