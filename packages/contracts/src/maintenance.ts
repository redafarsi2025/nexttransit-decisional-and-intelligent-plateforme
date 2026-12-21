// Ce que l'API accepte et rend pour les anomalies et les immobilisations (§11.6, §21, annexe D « Anomalie »).
// Les règles métier restent dans modules/maintenance : un contrat vérifie la forme, le module refuse par un code.
import type { AssetId, DefectId, DowntimeEventId } from '@nexttransit/domain';
import { z } from 'zod';
import { localDateTime, optionalTextLine, textLine } from './fleet.js';

const id = <T extends string>() => z.uuid() as unknown as z.ZodType<T, string>;
const instant = z.iso.datetime({ offset: true });

/** Gravités du §14.11 : agir aujourd'hui, cette semaine, à la prochaine routine, aucune action. */
export const defectSeverities = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const;
/** Annexe D (PROPOSÉ). `LINKED` et `RESOLVED` viennent avec l'ordre de travail (mission 2.4). */
export const defectStatuses = ['REPORTED', 'TRIAGED', 'LINKED', 'RESOLVED', 'REJECTED'] as const;
/** §11.6 : une panne n'est pas planifiée ; un créneau d'atelier ou un contrôle légal réservé l'est. */
export const downtimeCauses = ['BREAKDOWN', 'WORKSHOP_SLOT', 'LEGAL_INSPECTION'] as const;

const severity = z.enum(defectSeverities);

/** Ce que la personne a vu : plusieurs lignes permises, aucun autre caractère de contrôle. */
const description = z
  .string()
  .trim()
  .min(1)
  .max(2000)
  .regex(/^(?:[^\p{Cc}\p{Zl}\p{Zp}]|\n)+$/u);

export const defectRequest = z.strictObject({
  severity,
  description,
  /** Heure locale du client à laquelle l'anomalie a été vue. */
  observedAt: localDateTime,
  /** Déclarer en même temps l'actif immobilisé (panne), depuis l'heure où l'anomalie a été vue. */
  immobilize: z.boolean(),
});
export const triageRequest = z.strictObject({ severity, reason: optionalTextLine(500) });
export const rejectionRequest = z.strictObject({ reason: textLine(500) });
export const downtimeRequest = z.strictObject({
  cause: z.enum(downtimeCauses),
  startedAt: localDateTime,
  /** Obligatoire pour un arrêt planifié, absent pour une panne. */
  plannedEndAt: localDateTime.nullable(),
  /** Le motif de la déclaration (§11.6). */
  note: textLine(500),
});
export const downtimeEndRequest = z.strictObject({ endedAt: localDateTime, note: optionalTextLine(500) });

export const reportedDefectResponse = z.strictObject({
  defectId: id<DefectId>(),
  /** L'immobilisation déclarée avec l'anomalie ; `null` si aucune ne l'a été. */
  downtimeId: id<DowntimeEventId>().nullable(),
});
export const downtimeResponse = z.strictObject({ downtimeId: id<DowntimeEventId>() });

export const defectsResponse = z.strictObject({
  items: z.array(
    z.strictObject({
      id: id<DefectId>(),
      assetId: id<AssetId>(),
      severity,
      reportedSeverity: severity,
      status: z.enum(defectStatuses),
      description: z.string(),
      observedAt: instant,
      reportedAt: instant,
      /** La personne connectée l'a signalée : elle n'en baisse pas la gravité. */
      reportedByMe: z.boolean(),
      rejectionReason: z.string().nullable(),
      /** Changements de gravité et d'état, du plus ancien au plus récent. */
      history: z.array(
        z.strictObject({
          fromStatus: z.enum(defectStatuses),
          toStatus: z.enum(defectStatuses),
          fromSeverity: severity,
          toSeverity: severity,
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

export type DefectSeverityCode = (typeof defectSeverities)[number];
export type DefectStatusCode = (typeof defectStatuses)[number];
export type DowntimeCauseCode = (typeof downtimeCauses)[number];
export type DefectsResponse = z.infer<typeof defectsResponse>;
export type DowntimesResponse = z.infer<typeof downtimesResponse>;
export type ReportedDefectResponse = z.infer<typeof reportedDefectResponse>;
export type DowntimeResponse = z.infer<typeof downtimeResponse>;
