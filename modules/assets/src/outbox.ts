// Événements du module (annexe C), écrits dans l'outbox de la transaction de la commande.
import type { NewEvent } from '@nexttransit/contracts';
import { recordEvent, type TenantTransaction } from '@nexttransit/database';
import type { IngestionBatchId, LegalEntityId, OrgNodeId, SourceRecordId, UserId } from '@nexttransit/domain';

/** D'où vient l'écriture : une saisie (niveau N0), ou une ligne d'un lot d'import publié. */
export type Provenance =
  | { channel: 'web' | 'mobile' | 'api'; correlationId: string }
  | {
      channel: 'import';
      batchId: IngestionBatchId;
      sourceRecordId: SourceRecordId;
      sourceLevel: 'N0' | 'N1' | 'N2' | 'N3';
    };

export interface AssetEvent {
  type:
    | 'AssetCreated'
    | 'AssetImported'
    | 'AssetLifecycleChanged'
    | 'MeterReadingRecorded'
    | 'AssetDocumentAdded'
    | 'AssetTransferred'
    | 'AssetAssigned';
  aggregateType: 'asset' | 'meter_reading' | 'asset_document' | 'asset_movement' | 'asset_assignment';
  aggregateId: string;
  aggregateVersion: number;
  payload: NewEvent['payload'];
  occurredAt: Date;
  actor: UserId;
  legalEntityId: LegalEntityId | null;
  site: OrgNodeId;
  provenance: Provenance;
  quality?: 'VALID' | 'QUARANTINED';
}

export async function recordAssetEvent(transaction: TenantTransaction, event: AssetEvent): Promise<void> {
  const { provenance } = event;
  const imported = provenance.channel === 'import';
  await recordEvent(transaction, {
    event_type: event.type,
    schema_version: 1,
    idempotency_key: `assets:${event.aggregateType}:${event.aggregateId}:${event.type}:${String(event.aggregateVersion)}`,
    occurred_at: event.occurredAt.toISOString(),
    legal_entity_id: event.legalEntityId,
    org_scope: event.site,
    source_module: 'assets',
    aggregate_type: event.aggregateType,
    aggregate_id: event.aggregateId,
    aggregate_version: event.aggregateVersion,
    actor_id: event.actor,
    system_actor: null,
    actor_role: null,
    source_channel: provenance.channel,
    // Toutes les écritures d'une même publication portent le lot comme corrélation.
    correlation_id: imported ? provenance.batchId : provenance.correlationId,
    causation_id: null,
    workflow_id: null,
    source_record_id: imported ? provenance.sourceRecordId : null,
    source_level: imported ? provenance.sourceLevel : 'N0',
    ingestion_batch_id: imported ? provenance.batchId : null,
    evidence_ids: [],
    quality_status: event.quality ?? null,
    payload: event.payload,
  });
}
