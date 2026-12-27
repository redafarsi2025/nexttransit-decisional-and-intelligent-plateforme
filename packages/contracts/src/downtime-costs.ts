// Où partent les jours d'arrêt et ce qu'ils coûtent (FL-20, §16.5 ; mission 3.1). Les règles sont dans
// modules/maintenance et packages/calculation-engine : un contrat vérifie la forme.
import type { AssetClassId, AssetId, DowntimeEventId, WorkOrderId } from '@nexttransit/domain';
import { z } from 'zod';
import { optionalTextLine } from './fleet.js';
import { downtimeCauses } from './maintenance.js';
import { earliestDay, lastPage, textLimits } from './limits.js';

const id = <T extends string>() => z.uuid() as unknown as z.ZodType<T, string>;
const instant = z.iso.datetime({ offset: true });
/** Un jour qui existe au calendrier. */
const day = z.iso.date();
/** Durée exacte, en millisecondes entières ; l'écran l'affiche en jours. */
const duration = z.number().int().nonnegative();
const currency = z.string().regex(/^[A-Z]{3}$/);
const count = z.number().int().nonnegative();

/** Dans l'ordre où un arrêt les traverse ; chaque instant d'un arrêt est dans une seule étape. */
export const downtimeSteps = ['REPORT', 'TRIAGE', 'ORDER', 'APPROVE', 'START', 'PARTS', 'REPAIR', 'VERIFY', 'RELEASE'] as const;
const step = z.enum(downtimeSteps);

/** Les deux jours, inclus, au calendrier du client ; aucun des deux : le mois en cours. */
export const downtimeCostsQuery = z
  .strictObject({
    from: day.optional(),
    to: day.optional(),
    /** Seulement les arrêts qui ont du temps dans cette étape, le plus long dans cette étape d'abord. */
    step: step.optional(),
    page: z.coerce.number().int().min(1).max(lastPage).default(1),
  })
  .refine(({ from, to }) => (from === undefined) === (to === undefined), { path: ['to'] })
  .refine(({ from, to }) => from === undefined || to === undefined || from <= to, { path: ['to'] })
  // PostgreSQL ne connaît pas l'an 0, et aucun parc n'a d'arrêt enregistré avant 1900.
  .refine(({ from }) => from === undefined || from >= earliestDay, { path: ['from'] });

const time = {
  planned: duration,
  unplanned: duration,
  /** Estimation : temps non planifié × coût d'une journée. Une ligne par devise ; vide : rien n'a pu être chiffré. */
  costs: z.array(z.strictObject({ currency: z.string(), amount: z.string() })),
  /** Part du temps non planifié sans coût d'une journée d'arrêt : dans aucun montant. */
  uncosted: duration,
  /** Part du temps non planifié dont la personne ne peut pas lire le coût. */
  hidden: duration,
};

export const downtimeCostsResponse = z.strictObject({
  formula: z.strictObject({ id: z.literal('FL-20'), version: z.number().int().positive() }),
  period: z.strictObject({ firstDay: day, lastDay: day, from: instant, to: instant }),
  /** `stops` : tous les arrêts ; `unplannedStops` : ceux qui ont du temps non planifié, le nombre de FL-02. */
  total: z.strictObject({ ...time, stops: count, unplannedStops: count }),
  /** L'étape demandée, à laquelle `items` se limite. */
  step: step.nullable(),
  /** Seulement les étapes qui ont du temps. */
  steps: z.array(z.strictObject({ step, stops: count, ...time })),
  /** Classes sans coût pour une partie de leurs arrêts, le plus long temps d'abord. */
  withoutCost: z.array(z.strictObject({ classId: id<AssetClassId>(), className: z.string(), uncosted: duration })),
  items: z.array(
    z.strictObject({
      downtimeId: id<DowntimeEventId>(),
      assetId: id<AssetId>(),
      internalCode: z.string(),
      className: z.string(),
      /** Le site où cette part de l'arrêt a eu lieu : un arrêt à cheval sur un transfert a une ligne par site. */
      siteName: z.string(),
      /** `false` : l'actif est parti sur un site que la personne ne lit pas. */
      canOpen: z.boolean(),
      /** Une autre part de cet arrêt compte sur un autre site. */
      shared: z.boolean(),
      cause: z.enum(downtimeCauses),
      /** L'arrêt entier ; seule sa part dans la période, pendant le suivi de l'actif, est comptée. */
      startedAt: instant,
      plannedEndAt: instant.nullable(),
      /** `null` : encore immobilisé. */
      endedAt: instant.nullable(),
      /** Temps entre le constat et le signalement de l'anomalie qui l'a causé : avant l'arrêt, donc non compté. */
      reportDelay: duration.nullable(),
      workOrders: z.array(z.strictObject({ id: id<WorkOrderId>(), number: z.number().int().positive() })),
      ...time,
      steps: z.array(z.strictObject({ step, ...time })),
    }),
  ),
  page: z.number().int().positive(),
  pages: z.number().int().positive(),
});

// ————— Coût d'une journée d'arrêt —————

const cost = z.strictObject({ amount: z.string(), currency: z.string() }).nullable();
/** Qui l'a saisi et quand (§16.1) ; auteur `null` : un ancien membre. */
const history = z.array(z.strictObject({ validFrom: day, cost, enteredBy: z.string().nullable(), enteredAt: instant }));

export const downtimeRateRequest = z
  .strictObject({
    /** Pour toute une classe, ou pour un seul actif : l'un des deux. */
    classId: id<AssetClassId>().nullable(),
    assetCode: optionalTextLine(textLimits.code),
    /** Coût de 24 heures d'arrêt non planifié ; `null` : retiré à partir de ce jour. */
    cost: z.strictObject({ amount: z.string().regex(/^\d{1,12}(\.\d{1,6})?$/), currency }).nullable(),
    validFrom: day,
  })
  .refine(({ classId, assetCode }) => (classId === null) !== (assetCode === null), { path: ['classId'] });

export const downtimeRatesResponse = z.strictObject({
  /** Devise du client, proposée à la saisie. */
  currency: z.string(),
  /** Le jour qu'il est chez le client : un coût daté d'après ne vaut pas encore. */
  today: day,
  /** Le coût d'une classe vaut pour tout le client : il demande le droit sur tout le client. */
  canManageClasses: z.boolean(),
  /** Toutes les classes du client ; un historique vide : en attente de réglage. Du plus récent au plus ancien. */
  classes: z.array(z.strictObject({ classId: id<AssetClassId>(), name: z.string(), history })),
  /** Seulement les actifs qui ont, ou ont eu, un coût à eux. */
  assets: z.array(
    z.strictObject({ assetId: id<AssetId>(), internalCode: z.string(), className: z.string(), history }),
  ),
});

export type DowntimeStepCode = (typeof downtimeSteps)[number];
export type DowntimeCostsResponse = z.infer<typeof downtimeCostsResponse>;
export type DowntimeRatesResponse = z.infer<typeof downtimeRatesResponse>;
