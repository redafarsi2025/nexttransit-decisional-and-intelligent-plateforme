import type {
  EventId,
  EvidenceId,
  IngestionBatchId,
  LegalEntityId,
  OrgNodeId,
  SourceRecordId,
  TenantId,
  UserId,
  WorkflowId,
} from '@nexttransit/domain';
import { z } from 'zod';

/** Un uuid vérifié à l'exécution, typé par `packages/domain` à la compilation. */
const id = <T extends string>() => z.uuid() as unknown as z.ZodType<T, string>;
const utc = z.iso.datetime();
const text = z.string().trim().min(1);

export const sourceChannels = ['web', 'mobile', 'import', 'api', 'job'] as const;
export const sourceLevels = ['N0', 'N1', 'N2', 'N3'] as const;
/** Statuts du document maître, §7.2. */
export const qualityStatuses = [
  'VALID',
  'STALE',
  'OUT_OF_RANGE',
  'INCONSISTENT',
  'UNVERIFIED',
  'QUARANTINED',
  'MISSING',
  'INSUFFICIENT_DATA',
  'NOT_AVAILABLE',
] as const;

/**
 * Enveloppe minimale d'un événement (document maître, §8.1).
 * Un champ sans objet vaut `null` et doit être écrit : une absence ne passe pas inaperçue.
 */
const envelopeFields = z.strictObject({
  // Identité
  event_id: id<EventId>(),
  event_type: text,
  schema_version: z.int().positive(),
  idempotency_key: text,
  // Temps
  occurred_at: utc,
  recorded_at: utc,
  published_at: utc.nullable(),
  // Portée
  tenant_id: id<TenantId>(),
  legal_entity_id: id<LegalEntityId>().nullable(),
  org_scope: id<OrgNodeId>().nullable(),
  // Objet
  source_module: text,
  aggregate_type: text,
  aggregate_id: z.uuid(),
  aggregate_version: z.int().positive(),
  // Acteur
  actor_id: id<UserId>().nullable(),
  system_actor: text.nullable(),
  actor_role: text.nullable(),
  source_channel: z.enum(sourceChannels),
  // Enchaînement
  correlation_id: z.uuid(),
  causation_id: id<EventId>().nullable(),
  workflow_id: id<WorkflowId>().nullable(),
  // Provenance
  source_record_id: id<SourceRecordId>().nullable(),
  source_level: z.enum(sourceLevels).nullable(),
  ingestion_batch_id: id<IngestionBatchId>().nullable(),
  evidence_ids: z.array(id<EvidenceId>()),
  quality_status: z.enum(qualityStatuses).nullable(),
  // Contenu
  payload: z.record(z.string(), z.json()),
});

const oneActor = (event: { actor_id: unknown; system_actor: unknown }) =>
  (event.actor_id === null) !== (event.system_actor === null);
const oneActorRule = { error: 'actor_id ou system_actor doit être renseigné, pas les deux', path: ['actor_id'] };

export const eventEnvelopeSchema = envelopeFields.refine(oneActor, oneActorRule);

export type EventEnvelope = z.infer<typeof eventEnvelopeSchema>;

/**
 * Ce qu'un module écrit dans l'outbox. L'identifiant, l'heure d'écriture et la publication viennent de la
 * base ; le client vient de la transaction. Le type, son module et le contenu sont vérifiés par le catalogue.
 */
export const newEventFields = envelopeFields.omit({
  event_id: true,
  recorded_at: true,
  published_at: true,
  tenant_id: true,
});
export const newEventBase = newEventFields.refine(oneActor, oneActorRule);
