// Disponibilité du parc (FL-01) et immobilisation non planifiée (FL-02), §11.6, §16.3, ARB-38.
import type { AssetId } from '@nexttransit/domain';
import { z } from 'zod';
import { earliestDay, lastPage } from './limits.js';

const instant = z.iso.datetime({ offset: true });
/** Un jour qui existe au calendrier. */
const day = z.iso.date();
/** Durée exacte, en millisecondes entières ; l'écran l'affiche en jours. */
const duration = z.number().int().nonnegative();

/** Les deux jours, inclus, au calendrier du client ; aucun des deux : le mois en cours. */
export const availabilityQuery = z
  .strictObject({ from: day.optional(), to: day.optional(), page: z.coerce.number().int().min(1).max(lastPage).default(1) })
  .refine(({ from, to }) => (from === undefined) === (to === undefined), { path: ['to'] })
  .refine(({ from, to }) => from === undefined || to === undefined || from <= to, { path: ['to'] })
  // PostgreSQL ne connaît pas l'an 0, et aucun parc n'a d'arrêt enregistré avant 1900.
  .refine(({ from }) => from === undefined || from >= earliestDay, { path: ['from'] });

/** À la fin de la période ; `null` : sorti du parc avant. */
export const availabilityStates = ['AVAILABLE', 'PLANNED', 'UNPLANNED'] as const;

const totals = z.strictObject({
  /** Temps suivi : disponible + planifié + non planifié. */
  tracked: duration,
  available: duration,
  planned: duration,
  unplanned: duration,
  /** Arrêts qui ont du temps non planifié dans la période. */
  unplannedStops: z.number().int().nonnegative(),
  /** Pourcentage au dixième, arrondi vers le bas ; `null` : rien de mesuré, jamais zéro. */
  rate: z
    .string()
    .regex(/^\d{1,3}\.\d$/)
    .nullable(),
});
const assetFacts = {
  assetId: z.uuid() as unknown as z.ZodType<AssetId, string>,
  internalCode: z.string(),
  className: z.string(),
  /** Le site de cette ligne : un actif transféré a une ligne par site, chacune pour le temps qu'il y a passé. */
  siteName: z.string(),
  /** `false` : l'actif est parti sur un site que la personne ne lit pas. */
  canOpen: z.boolean(),
  /** Transféré vers un autre site avant la fin de la période ; `null` : non. */
  leftAt: instant.nullable(),
  /** Le suivi commence à l'activation de l'actif, ou à son arrivée sur ce site. */
  trackedSince: instant,
  /** Dernier fait connu avant la fin de la période ; `null` : aucun. */
  lastInformationAt: instant.nullable(),
};

export const availabilityResponse = z.strictObject({
  formula: z.strictObject({ id: z.literal('FL-01'), version: z.number().int().positive() }),
  period: z.strictObject({ firstDay: day, lastDay: day, from: instant, to: instant }),
  fleet: totals,
  counts: z.strictObject({
    measured: z.number().int().nonnegative(),
    /** Suivis, sans aucun fait dans la période depuis leur activation : hors du taux. */
    unknown: z.number().int().nonnegative(),
    /** Jamais activés. */
    draft: z.number().int().nonnegative(),
    /** Activés après la période ou sortis avant. */
    outside: z.number().int().nonnegative(),
  }),
  items: z.array(
    z.discriminatedUnion('status', [
      z.strictObject({
        ...assetFacts,
        status: z.literal('MEASURED'),
        totals,
        stateAtEnd: z.enum(availabilityStates).nullable(),
      }),
      z.strictObject({ ...assetFacts, status: z.literal('UNKNOWN') }),
    ]),
  ),
  /** Tous les actifs suivis se lisent, page par page ; les inconnus à la fin. */
  page: z.number().int().positive(),
  pages: z.number().int().positive(),
});

export type AvailabilityStateCode = (typeof availabilityStates)[number];
export type AvailabilityResponse = z.infer<typeof availabilityResponse>;
