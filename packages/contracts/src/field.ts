// Saisie sans réseau (§9.6, mission 3.8) : ce que le téléphone garde pour travailler, ce qu'il renvoie, et ce qu'une
// personne doit trancher. Les saisies prennent les mêmes routes qu'à l'écran, avec les en-têtes ci-dessous.
import type {
  AssetClassId,
  AssetId,
  DefectDoubleId,
  DefectId,
  FieldConflictId,
  MeasurementPointId,
  MembershipId,
  WorkOrderId,
} from '@nexttransit/domain';
import { z } from 'zod';
import { assetLifecycles, localDateTime, meterKinds, optionalTextLine, textLine } from './fleet.js';
import { textLimits } from './limits.js';
import { assetSystemCode, assetSystemsResponse, defectSeverities, defectStatuses, workOrderKinds, workOrderStatuses } from './maintenance.js';
import { measurementUnitsResponse } from './inspections.js';

const id = <T extends string>() => z.uuid() as unknown as z.ZodType<T, string>;
const instant = z.iso.datetime({ offset: true });

/**
 * En-têtes d'une saisie. `key` : l'identifiant créé par l'appareil, le même à chaque nouvel essai. Les autres ne viennent
 * que d'une saisie gardée sur l'appareil ; `author` est l'appartenance de qui l'a faite.
 */
export const entryHeaders = {
  key: 'idempotency-key',
  device: 'entry-device',
  capturedAt: 'entry-captured-at',
  sentAt: 'entry-sent-at',
  author: 'entry-author',
  /** Écart mesuré avec l'horloge du serveur à la dernière lecture avant la saisie, en millisecondes. Absent : inconnu. */
  clockGap: 'entry-clock-gap',
} as const;
/** Posé sur la réponse quand la saisie était déjà reçue : rien de nouveau n'a été créé. */
export const alreadyReceivedHeader = 'entry-already-received';

/** Posé sur un refus 401 quand la session a été fermée exprès : le téléphone efface ce qu'il avait lu. */
export const sessionRevokedHeader = 'session-revoked';

export const entryKey = z.uuid();
export const heldEntry = z.strictObject({
  device: z.uuid(),
  capturedAt: instant,
  sentAt: instant,
  author: id<MembershipId>(),
  clockGap: z.string().regex(/^-?\d{1,14}$/).transform(Number).optional(),
});

// ————— Une photo envoyée par morceaux —————

export const uploadPartRequest = z.strictObject({
  /** Rang du premier octet : l'appareil reprend au total que le serveur lui a donné. */
  startsAt: z.number().int().nonnegative(),
  content: z.base64().min(1),
});
/** Octets reçus, depuis le début du fichier. */
export const uploadResponse = z.strictObject({ received: z.number().int().nonnegative() });

// ————— Changer un état sur la version vue —————

/** Ce qui se fait sans réseau. Approuver, annuler, vérifier et signer demandent le réseau. */
export const fieldMoves = ['WAITING_PARTS', 'IN_PROGRESS', 'TO_VERIFY'] as const;
export type FieldMove = (typeof fieldMoves)[number];
/** Fait ; déjà dans cet état ; ou les deux versions attendent qu'une personne choisisse. */
export const moveOutcomes = ['DONE', 'ALREADY', 'TO_SETTLE'] as const;
export const workOrderMoveResponse = z.strictObject({
  outcome: z.enum(moveOutcomes),
  /** Nombre de changements d'état de l'ordre : la version à présenter au prochain. */
  step: z.number().int().nonnegative(),
});

export type WorkOrderMoveResponse = z.infer<typeof workOrderMoveResponse>;

// ————— Ce que le téléphone garde —————

export const fieldResponse = z.strictObject({
  /** À qui sont les saisies faites avec ces données. */
  author: id<MembershipId>(),
  serverTime: instant,
  /** Le téléphone efface ce qu'il a lu après ce délai, même sans réseau : la durée de vie d'une session. */
  keepDays: z.number().int().positive(),
  timeZone: z.string(),
  maxFileBytes: z.number().int().positive(),
  partBytes: z.number().int().positive(),
  systems: assetSystemsResponse.shape.items,
  units: measurementUnitsResponse.shape.items,
  points: z.array(
    z.strictObject({
      id: id<MeasurementPointId>(),
      classId: id<AssetClassId>(),
      systemCode: assetSystemCode.nullable(),
      name: z.string(),
      position: z.string().nullable(),
      method: z.string(),
      unitCode: z.string(),
    }),
  ),
  assets: z.array(
    z.strictObject({
      id: id<AssetId>(),
      code: z.string(),
      classId: id<AssetClassId>(),
      className: z.string(),
      siteName: z.string(),
      lifecycle: z.enum(assetLifecycles),
      /** Ce que la personne peut saisir sur cet équipement. Le serveur le vérifie encore à l'envoi. */
      can: z.strictObject({ report: z.boolean(), stop: z.boolean(), read: z.boolean(), inspect: z.boolean() }),
      meters: z.array(
        z.strictObject({
          kind: z.enum(meterKinds),
          unitCode: z.string(),
          /** `null` : aucun relevé valide. */
          lastValue: z.string().nullable(),
          lastReadAt: instant.nullable(),
        }),
      ),
      /** Version des arrêts de l'équipement, à présenter quand on déclare un arrêt. */
      stopVersion: z.string(),
      stoppedSince: instant.nullable(),
      openDefects: z.array(
        z.strictObject({
          id: id<DefectId>(),
          severity: z.enum(defectSeverities),
          systemCode: assetSystemCode.nullable(),
          observedAt: instant,
        }),
      ),
    }),
  ),
  workOrders: z.array(
    z.strictObject({
      id: id<WorkOrderId>(),
      assetId: id<AssetId>(),
      number: z.number().int().positive(),
      kind: z.enum(workOrderKinds),
      status: z.enum(workOrderStatuses),
      step: z.number().int().nonnegative(),
      description: z.string(),
      /** Aucune pièce n'a été utilisée, dit et motivé. */
      noParts: z.boolean(),
    }),
  ),
  /** Il y a plus d'équipements ou d'ordres que ce que le téléphone garde. */
  truncated: z.boolean(),
});
export type FieldResponse = z.infer<typeof fieldResponse>;

// ————— À trancher —————

export const fieldConflictKinds = ['STOP', 'WORK_ORDER_STATUS'] as const;
export type FieldConflictKind = (typeof fieldConflictKinds)[number];
/** La version du terrain est appliquée, ou la situation trouvée est gardée. */
export const fieldConflictOutcomes = ['APPLIED', 'KEPT'] as const;
export type FieldConflictOutcome = (typeof fieldConflictOutcomes)[number];
export const defectDoubleVerdicts = ['SAME', 'DIFFERENT'] as const;
export type DefectDoubleVerdict = (typeof defectDoubleVerdicts)[number];

export const fieldConflictRequest = z.strictObject({
  outcome: z.enum(fieldConflictOutcomes),
  /** Début de l'arrêt, corrigé par la personne qui choisit ; `null` : l'heure du terrain. */
  startedAt: localDateTime.nullable(),
});
export const defectDoubleRequest = z.discriminatedUnion('verdict', [
  /** La même panne : une seule anomalie reste, l'autre est rejetée avec ce motif. */
  z.strictObject({ verdict: z.literal('SAME'), reason: textLine(textLimits.note) }),
  z.strictObject({ verdict: z.literal('DIFFERENT'), reason: optionalTextLine(textLimits.note) }),
]);

const about = { assetId: id<AssetId>(), assetCode: z.string() };
const defect = z.strictObject({
  id: id<DefectId>(),
  severity: z.enum(defectSeverities),
  status: z.enum(defectStatuses),
  systemCode: assetSystemCode.nullable(),
  description: z.string(),
  observedAt: instant,
  reportedAt: instant,
  /** `null` : la personne a quitté l'entreprise. */
  reportedBy: z.string().nullable(),
});
export const toSettleResponse = z.strictObject({
  conflicts: z.array(
    z.strictObject({
      ...about,
      id: id<FieldConflictId>(),
      kind: z.enum(fieldConflictKinds),
      happenedAt: instant,
      reportedAt: instant,
      reportedBy: z.string().nullable(),
      /** L'horloge du téléphone a changé, ou la saisie a trop attendu : l'heure est à vérifier par une personne. */
      timeDoubtful: z.boolean(),
      /** L'arrêt demandé par une anomalie : ce qu'elle dit, et les arrêts de l'équipement aujourd'hui. */
      stop: z
        .strictObject({
          defectId: id<DefectId>(),
          description: z.string(),
          stoppedSince: instant.nullable(),
          lastStoppedAt: instant.nullable(),
          lastReleasedAt: instant.nullable(),
        })
        .nullable(),
      workOrder: z
        .strictObject({
          id: id<WorkOrderId>(),
          number: z.number().int().positive(),
          requested: z.enum(fieldMoves),
          seen: z.enum(workOrderStatuses),
          found: z.enum(workOrderStatuses),
          status: z.enum(workOrderStatuses),
          /** Faux : l'ordre a trop avancé, ou est clos ; seule la situation d'aujourd'hui peut être gardée. */
          canApply: z.boolean(),
        })
        .nullable(),
      canSettle: z.boolean(),
    }),
  ),
  doubles: z.array(
    z.strictObject({ ...about, id: id<DefectDoubleId>(), defect, other: defect, canSettle: z.boolean() }),
  ),
  truncated: z.boolean(),
});
export type ToSettleResponse = z.infer<typeof toSettleResponse>;
