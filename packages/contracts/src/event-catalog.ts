// Catalogue des événements entre modules (document maître, annexe C et §33.7).
// Un type appartient à un seul module, le seul qui le publie. Chaque version de contenu est figée : une
// modification cassante devient une nouvelle version, et packages/contracts/events.lock.json le vérifie.
// Statuts : CONFIRMED vient des sources de l'annexe C ; PROPOSED attend l'accord de Redha.
import type { MembershipId } from '@nexttransit/domain';
import { z } from 'zod';
import { newEventBase } from './event-envelope.js';

/** Modules du §32.7 et de docs/agents.md, §4 (liste à confirmer par Redha). */
export const moduleNames = [
  'identity',
  'organization',
  'ingestion',
  'events',
  'assets',
  'maintenance',
  'decision',
  'kpi',
  'reports',
  'sync',
] as const;
export type ModuleName = (typeof moduleNames)[number];

interface CatalogEntry {
  module: ModuleName;
  status: 'CONFIRMED' | 'PROPOSED';
}
const confirmed = (module: ModuleName): CatalogEntry => ({ module, status: 'CONFIRMED' });
const proposed = (module: ModuleName): CatalogEntry => ({ module, status: 'PROPOSED' });

/** Lot V1 de l'annexe C, et les événements partagés qu'elle demande d'ajouter au socle. */
export const eventCatalog = {
  AssetCreated: confirmed('assets'),
  AssetImported: confirmed('assets'),
  AssetIdentityChanged: confirmed('assets'),
  AssetAssigned: confirmed('assets'),
  AssetTransferred: confirmed('assets'),
  AssetDocumentAdded: confirmed('assets'),
  AssetDocumentExpiring: confirmed('assets'),
  AssetLifecycleChanged: confirmed('assets'),
  AssetStateProjectionUpdated: confirmed('assets'),
  MeterReadingRecorded: confirmed('assets'),
  AssetDisposed: confirmed('assets'),
  DefectReported: confirmed('maintenance'),
  InspectionCompleted: confirmed('maintenance'),
  MaintenanceDue: confirmed('maintenance'),
  WorkOrderProposed: confirmed('maintenance'),
  WorkOrderApproved: confirmed('maintenance'),
  PartsReservationRequested: confirmed('maintenance'),
  PartsShortageRaised: confirmed('maintenance'),
  WorkStarted: confirmed('maintenance'),
  WorkPaused: confirmed('maintenance'),
  WorkSubmittedForVerification: confirmed('maintenance'),
  WorkOrderClosed: confirmed('maintenance'),
  WorkOrderCancelled: confirmed('maintenance'),
  // Concerne tout actif. L'annexe C propose « AssetReleased » avant le premier code : question ouverte.
  VehicleReleased: confirmed('maintenance'),
  RepeatFailureDetected: confirmed('maintenance'),
  TechnicalHoldRaised: confirmed('maintenance'),
  // Mission 2.3 : le tri et l'immobilisation n'ont pas d'événement dans l'annexe C. PROPOSÉS, à accepter par Redha.
  DefectTriaged: proposed('maintenance'),
  DefectRejected: proposed('maintenance'),
  DowntimeStarted: proposed('maintenance'),
  DowntimeEnded: proposed('maintenance'),
  AlertRaised: proposed('decision'),
  AlertClosed: proposed('decision'),
  DecisionCaseOpened: proposed('decision'),
  DecisionApproved: confirmed('decision'),
  ActionValidated: confirmed('decision'),
  OutcomeRecorded: confirmed('decision'),
} as const satisfies Record<string, CatalogEntry>;
export type EventType = keyof typeof eventCatalog;

const uuid = z.uuid();
const membership = z.uuid() as unknown as z.ZodType<MembershipId, string>;
const utc = z.iso.datetime();
/** Code stable en majuscules ; son libellé vient d'un référentiel traduit. */
const code = z.string().regex(/^[A-Z][A-Z0-9_]*$/);
/** Code d'une règle du catalogue (« CN-END-01 »), avant les règles CAE : versions 1 verrouillées. */
const firstRuleCode = z.string().regex(/^[A-Z0-9]{2}-[A-Z]{3}-\d{2}$/);
/** Code d'une règle du catalogue (« CN-END-01 », « CAE-01 »). */
const ruleCode = z.string().regex(/^(CAE|[A-Z0-9]{2}-[A-Z]{3})-\d{2}$/);
/** Décimale exacte, en texte : jamais un nombre flottant. */
const decimal = z.string().regex(/^-?\d{1,18}(\.\d{1,6})?$/);

// Contenus PROPOSÉS pour la première tranche (étape 2), tirés des colonnes de
// docs/gate-0/01-schema-noyau.md, partie 3.2. L'objet lui-même est `aggregate_id` dans l'enveloppe ;
// la provenance (lot, ligne, niveau, preuves, qualité) aussi. Le contenu ne porte que des identifiants et des
// codes : aucun nom de personne, aucun texte libre.
const alertRaised = (rule: typeof ruleCode) => z.strictObject({
  number: z.int().positive(),
  ruleCode: rule,
  ruleVersion: z.int().positive(),
  severity: code,
  domain: code,
  /** L'enregistrement en cause ; `null` : le constat d'une personne. */
  recordType: code.nullable(),
  recordId: uuid.nullable(),
  /** `null` : sans responsable. */
  ownerMembershipId: membership.nullable(),
  dueAt: utc.nullable(),
});
const assetRegistered = z.strictObject({
  entityId: uuid,
  classId: uuid,
  internalCode: z.string().trim().min(1),
  lifecycle: code,
});

/** Contenus par type, puis par version. Une version publiée ne change plus. */
export const eventPayloads = {
  AssetCreated: { 1: assetRegistered },
  AssetImported: { 1: assetRegistered },
  MeterReadingRecorded: {
    1: z.strictObject({
      assetId: uuid,
      assetMeterId: uuid,
      value: decimal,
      unitCode: code,
      readAt: utc,
      /** Le relevé que celui-ci corrige ; une correction est un nouveau relevé. */
      correctsId: uuid.nullable(),
    }),
  },
  AssetDocumentAdded: {
    1: z.strictObject({ documentId: uuid, typeId: uuid, nature: code, validFrom: z.iso.date().nullable(), expiresOn: z.iso.date().nullable() }),
  },
  /** Le départ, l'arrivée confirmée ou l'annulation : l'équipement n'a changé de site qu'à l'arrivée. */
  AssetTransferred: {
    1: z.strictObject({
      movementId: uuid,
      step: z.enum(['DEPARTED', 'ARRIVED', 'CANCELLED']),
      fromSiteId: uuid,
      toSiteId: uuid,
      at: utc,
    }),
  },
  /** Jamais qui : l'événement dit seulement si c'est une personne ou une équipe (loi 18-07). */
  AssetAssigned: {
    1: z.strictObject({ assignmentId: uuid, step: z.enum(['STARTED', 'ENDED', 'VOIDED']), holderKind: z.enum(['PERSON', 'TEAM']), at: utc }),
  },
  AssetLifecycleChanged: {
    1: z.strictObject({ from: code, to: code }),
  },
  DefectReported: {
    1: z.strictObject({
      assetId: uuid,
      severity: code,
      systemCode: code.nullable(),
      reportedAt: utc,
    }),
  },
  DefectTriaged: {
    1: z.strictObject({ assetId: uuid, fromSeverity: code, toSeverity: code }),
  },
  DefectRejected: {
    1: z.strictObject({ assetId: uuid, severity: code }),
  },
  // Mission 3.6 : contenu PROPOSÉ, à accepter par Redha. Une mesure écartée ensuite ne part dans aucun événement : qui
  // garde ces valeurs relit la mesure avant de s'en servir.
  InspectionCompleted: {
    1: z.strictObject({
      assetId: uuid,
      inspectedAt: utc,
      measurements: z
        .array(
          z.strictObject({
            measurementId: uuid,
            pointId: uuid,
            systemCode: code.nullable(),
            unitCode: code,
            value: decimal,
            verdict: code,
          }),
        )
        .min(1),
    }),
  },
  DowntimeStarted: {
    1: z.strictObject({
      assetId: uuid,
      cause: code,
      planned: z.boolean(),
      startedAt: utc,
      /** Fin prévue d'un arrêt planifié ; au-delà, l'arrêt compte comme non planifié (O-03, HYPOTHÈSE). */
      plannedEndAt: utc.nullable(),
      defectId: uuid.nullable(),
    }),
  },
  DowntimeEnded: {
    1: z.strictObject({ assetId: uuid, planned: z.boolean(), startedAt: utc, endedAt: utc }),
  },
  // Mission 2.4 : contenus des événements de l'ordre de travail (types CONFIRMÉS de l'annexe C, contenus PROPOSÉS,
  // à accepter par Redha). `from` dit d'où vient l'ordre : WorkStarted depuis TO_VERIFY est une vérification échouée.
  WorkOrderProposed: {
    1: z.strictObject({ assetId: uuid, number: z.int().positive(), kind: code, defectIds: z.array(uuid) }),
  },
  WorkOrderApproved: {
    1: z.strictObject({ assetId: uuid }),
  },
  WorkStarted: {
    1: z.strictObject({ assetId: uuid, from: code }),
  },
  WorkPaused: {
    /** Pause pour attendre des pièces : la durée est déduite de FL-14 (ARB-41). */
    1: z.strictObject({ assetId: uuid, from: code }),
  },
  WorkSubmittedForVerification: {
    1: z.strictObject({ assetId: uuid }),
  },
  WorkOrderCancelled: {
    1: z.strictObject({ assetId: uuid, from: code }),
  },
  WorkOrderClosed: {
    1: z.strictObject({ assetId: uuid, closedAt: utc }),
  },
  VehicleReleased: {
    1: z.strictObject({
      assetId: uuid,
      workOrderId: uuid,
      signedBy: membership,
      signedAt: utc,
      /** Signataire égal au technicien : motif obligatoire, sinon `false`. */
      withException: z.boolean(),
    }),
  },
  // Mission 3.25 : contenus PROPOSÉS, à accepter par Redha. Ni la personne qui signale, ni ce qu'elle écrit.
  // Version 2, mission 3.12 : le code d'une règle peut être « CAE-01 ».
  AlertRaised: {
    1: alertRaised(firstRuleCode),
    2: alertRaised(ruleCode),
  },
  AlertClosed: {
    1: z.strictObject({ ruleCode: firstRuleCode, outcome: code, verdict: code, closedBy: membership }),
    2: z.strictObject({ ruleCode, outcome: code, verdict: code, closedBy: membership }),
  },
  DecisionCaseOpened: {
    1: z.strictObject({ ownerMembershipId: membership, dueAt: utc.nullable() }),
  },
  DecisionApproved: {
    1: z.strictObject({
      caseId: uuid,
      decidedBy: membership,
      reviewOn: z.iso.date().nullable(),
      /** Empreinte SHA-256 des entrées, en hexadécimal (E-14). */
      inputsHash: z.string().regex(/^[0-9a-f]{64}$/),
    }),
  },
  // Mission 3.35, contenus PROPOSÉS : des identifiants et des codes, jamais un texte ni un nom.
  ActionValidated: {
    1: z.strictObject({ caseId: uuid, decisionId: uuid, validatedBy: membership, doneOn: z.iso.date(), proof: code }),
  },
  OutcomeRecorded: {
    1: z.strictObject({
      caseId: uuid,
      decisionId: uuid,
      result: code,
      reviewedBy: membership,
      /** `null` : le suivi est clos. */
      nextReviewOn: z.iso.date().nullable(),
    }),
  },
} as const satisfies Partial<Record<EventType, Record<number, z.ZodType>>>;

/** Le schéma d'un contenu, ou `undefined` si cette version n'existe pas. */
export function payloadSchema(type: string, version: number): z.ZodType | undefined {
  const versions = (eventPayloads as Partial<Record<string, Record<number, z.ZodType>>>)[type];
  return versions?.[version];
}

/** Un événement qu'un module peut écrire : type connu, publié par son module, contenu de sa version. */
export const newEventSchema = newEventBase.superRefine((event, context) => {
  const entry = (eventCatalog as Partial<Record<string, CatalogEntry>>)[event.event_type];
  if (!entry) {
    context.addIssue({ code: 'custom', path: ['event_type'], message: 'type absent du catalogue' });
    return;
  }
  if (entry.module !== event.source_module) {
    context.addIssue({ code: 'custom', path: ['source_module'], message: `publié par ${entry.module}` });
  }
  const schema = payloadSchema(event.event_type, event.schema_version);
  if (!schema) {
    context.addIssue({ code: 'custom', path: ['schema_version'], message: 'version sans contenu défini' });
    return;
  }
  const payload = schema.safeParse(event.payload);
  if (!payload.success) {
    for (const issue of payload.error.issues) {
      context.addIssue({ code: 'custom', path: ['payload', ...issue.path], message: issue.message });
    }
  }
});
export type NewEvent = z.input<typeof newEventSchema>;

/** Le schéma JSON de chaque version de contenu, clé « Type@version » : ce que le verrou compare. */
export function payloadJsonSchemas(): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(eventPayloads).flatMap(([type, versions]) =>
      Object.entries(versions as Record<string, z.ZodType>).map(([version, schema]) => [
        `${type}@${version}`,
        z.toJSONSchema(schema),
      ]),
    ),
  );
}
