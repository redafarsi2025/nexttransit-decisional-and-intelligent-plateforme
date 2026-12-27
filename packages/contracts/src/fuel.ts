// Gasoil sans boîtier (mission 3.4) : consommation entre deux pleins complets (FL-10), pleins plus grands que le
// réservoir, cumul des écarts avec la référence du client. Les règles sont dans modules/assets et
// packages/calculation-engine : un contrat vérifie la forme.
import type { AssetId, ExpenseId } from '@nexttransit/domain';
import { z } from 'zod';
import { indicatorMeters } from './indicators.js';
import { earliestDay, latestDay } from './limits.js';

const id = <T extends string>() => z.uuid() as unknown as z.ZodType<T, string>;
const instant = z.iso.datetime({ offset: true });
/** Un jour qui existe au calendrier. */
const day = z.iso.date();
/** Décimale exacte en texte, avec un point. */
const decimal = z.string().regex(/^\d{1,12}(\.\d{1,6})?$/);
const positive = decimal.regex(/[1-9]/);
const count = z.number().int().nonnegative();
const meter = z.enum(indicatorMeters);

/** Les deux jours, inclus, au calendrier du client ; aucun des deux : le mois en cours. */
export const fuelQuery = z
  .strictObject({ from: day.optional(), to: day.optional() })
  .refine(({ from, to }) => (from === undefined) === (to === undefined), { path: ['to'] })
  .refine(({ from, to }) => from === undefined || to === undefined || from <= to, { path: ['to'] })
  .refine(({ from }) => from === undefined || from >= earliestDay, { path: ['from'] });

/** Ce que le client dit d'un équipement ; `null` : pas réglé. Un réglage vaut en entier, sans reprendre le précédent. */
const setting = {
  tankLitres: positive.nullable(),
  /** Consommation attendue : litres aux 100 km, ou par heure. */
  reference: z.strictObject({ meter, value: positive }).nullable(),
  /** Écart admis à chaque plein, en pour cent de ce qui est attendu ; demande une référence. */
  marginPercent: decimal.nullable(),
  /** Cumul à partir duquel regarder, en litres ; demande un écart admis. */
  limitLitres: positive.nullable(),
};
export const fuelSettingRequest = z
  .strictObject({ ...setting, validFrom: day })
  .refine(({ validFrom }) => validFrom >= earliestDay && validFrom <= latestDay, { path: ['validFrom'] })
  .refine(({ marginPercent, reference }) => marginPercent === null || reference !== null, { path: ['marginPercent'] })
  .refine(({ limitLitres, marginPercent }) => limitLitres === null || marginPercent !== null, { path: ['limitLitres'] });

/** Réglages qu'un équipement attend encore : sans eux, la comparaison concernée ne se fait pas. */
export const fuelSettingsMissing = ['TANK', 'REFERENCE', 'MARGIN', 'LIMIT'] as const;
/** Pourquoi un plein complet ne sert pas de borne. Ses litres comptent quand même. */
export const unusedFullTankReasons = ['NO_METER', 'SET_ASIDE', 'CONTRADICTED', 'SAME_DAY'] as const;

const consumption = z.discriminatedUnion('status', [
  z.strictObject({
    status: z.literal('COMPUTED'),
    /** Litres aux 100 km, ou par heure. */
    value: z.string(),
    litres: z.string(),
    usage: z.string(),
  }),
  z.strictObject({ status: z.literal('INSUFFICIENT_DATA'), missing: z.enum(['TWO_FULL_TANKS', 'LITRES', 'USAGE']) }),
]);
const drift = z.strictObject({
  /** Le cumul part de zéro ce jour-là : premier jour de la référence et de l'écart admis en vigueur. */
  since: day,
  /** Litres à expliquer ; `null` : pas d'écart admis, ou aucun intervalle comparé. */
  total: z.string().nullable(),
  /** Vrai au-dessus de la limite ; `null` : pas de limite, ou rien à comparer. */
  over: z.boolean().nullable(),
  /** Intervalles comparés, et ceux qui ne l'ont pas été faute de litres. */
  compared: count,
  notCompared: count,
  /** Ce que valent ces litres au prix moyen payé, estimation ; `null` : aucun litre à expliquer, ou deux devises. */
  worth: z.strictObject({ amount: z.string(), currency: z.string() }).nullable(),
  /** Cette valeur existe peut-être, mais la personne ne lit pas toutes ces dépenses. */
  worthHidden: z.boolean(),
});
const summary = {
  assetId: id<AssetId>(),
  code: z.string(),
  className: z.string(),
  place: z.string(),
  /** Compteur de la mesure ; `null` : l'équipement n'a ni kilomètres ni heures. */
  meter: meter.nullable(),
  /** Pleins de la période, litres écrits, et pleins qui ne les disent pas. */
  fills: count,
  litres: z.string().nullable(),
  withoutLitres: count,
  /** Pleins dont on ne sait pas s'ils sont complets. */
  notSaid: count,
  consumption,
  /** Consommation attendue par le client, en vigueur aujourd'hui. */
  reference: setting.reference,
  /** Pleins de la période plus grands que le réservoir dit ce jour-là. */
  overTank: count,
  /** Pleins de la période comparés au réservoir ; les autres ne disent pas leurs litres, ou datent d'avant la contenance. */
  tankCompared: count,
  missingSettings: z.array(z.enum(fuelSettingsMissing)),
  /** `null` : aucune référence en vigueur. */
  drift: drift.nullable(),
};
const period = z.strictObject({ firstDay: day, lastDay: day });

export const fuelResponse = z.strictObject({
  formula: z.strictObject({ id: z.literal('FL-10'), version: z.number().int().positive() }),
  period,
  /** Ceux qui demandent un regard d'abord. */
  assets: z.array(z.strictObject(summary)),
  /** Il y en a d'autres : seuls les premiers sont rendus. */
  truncated: z.boolean(),
  /** Équipements en service sans aucun plein dans la période : leur consommation est inconnue, pas nulle. */
  withoutFuel: count,
  /** La personne ne lit pas toutes les dépenses du client : un plein écrit ailleurs manquerait. */
  partial: z.boolean(),
});

const point = z.strictObject({ day, meter: z.string() });
export const assetFuelResponse = z.strictObject({
  formula: z.strictObject({ id: z.literal('FL-10'), version: z.number().int().positive() }),
  period,
  ...summary,
  partial: z.boolean(),
  /** Compteurs de l'équipement que peut suivre une référence. */
  meters: z.array(meter),
  /** Du plus récent au plus ancien : ceux de la période, et ceux que compte le cumul. */
  intervals: z.array(
    z.strictObject({
      from: point,
      to: point,
      fills: count,
      /** `null` : un plein ne dit pas ses litres. */
      litres: z.string().nullable(),
      usage: z.string(),
      /** Consommation de ce seul intervalle ; `null` : litres ou usage absents. */
      value: z.string().nullable(),
      inPeriod: z.boolean(),
      /** Face à la référence en vigueur ; `null` : pas comparé. */
      gap: z.strictObject({ expected: z.string(), litres: z.string(), total: z.string().nullable(), over: z.boolean().nullable() }).nullable(),
    }),
  ),
  /** Pleins de la période plus grands que le réservoir. */
  largeFills: z.array(z.strictObject({ expenseId: id<ExpenseId>(), day, litres: z.string(), tankLitres: z.string() })),
  /** Pleins complets de la période qui n'ont pas pu servir de borne. */
  unusedFullTanks: z.array(z.strictObject({ expenseId: id<ExpenseId>(), day, reason: z.enum(unusedFullTankReasons) })),
  /** Réglages, du plus récent au plus ancien ; `current` : celui qui vaut aujourd'hui. */
  settings: z.array(
    z.strictObject({
      validFrom: day,
      ...setting,
      current: z.boolean(),
      /** `null` : un ancien membre. */
      enteredBy: z.string().nullable(),
      enteredAt: instant,
    }),
  ),
  canManage: z.boolean(),
  /** Le jour qu'il est chez le client. */
  today: day,
});

export type FuelSettingMissing = (typeof fuelSettingsMissing)[number];
export type UnusedFullTankReason = (typeof unusedFullTankReasons)[number];
export type FuelResponse = z.infer<typeof fuelResponse>;
export type AssetFuelResponse = z.infer<typeof assetFuelResponse>;
export type FuelSettingRequest = z.infer<typeof fuelSettingRequest>;
