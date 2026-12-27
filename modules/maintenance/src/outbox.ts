// Événements du module (annexe C), écrits dans l'outbox de la transaction de la commande.
import type { NewEvent } from '@nexttransit/contracts';
import { recordEvent, type TenantTransaction } from '@nexttransit/database';
import type { UserId } from '@nexttransit/domain';
import type { Target } from './places.js';

export interface MaintenanceEvent {
  type:
    | 'DefectReported'
    | 'DefectTriaged'
    | 'DefectRejected'
    | 'DowntimeStarted'
    | 'DowntimeEnded'
    | 'WorkOrderProposed'
    | 'WorkOrderApproved'
    | 'WorkStarted'
    | 'WorkPaused'
    | 'WorkSubmittedForVerification'
    | 'WorkOrderCancelled'
    | 'WorkOrderClosed'
    | 'VehicleReleased'
    | 'InspectionCompleted';
  aggregateType: 'defect' | 'downtime_event' | 'work_order' | 'inspection';
  aggregateId: string;
  aggregateVersion: number;
  payload: NewEvent['payload'];
  occurredAt: Date;
  actor: UserId;
  target: Target;
  channel: 'web' | 'mobile' | 'api';
  correlationId: string;
}

export async function recordMaintenanceEvent(transaction: TenantTransaction, event: MaintenanceEvent): Promise<void> {
  await recordEvent(transaction, {
    event_type: event.type,
    schema_version: 1,
    idempotency_key: `maintenance:${event.aggregateType}:${event.aggregateId}:${event.type}:${String(event.aggregateVersion)}`,
    occurred_at: event.occurredAt.toISOString(),
    legal_entity_id: event.target.legalEntityId,
    org_scope: event.target.site,
    source_module: 'maintenance',
    aggregate_type: event.aggregateType,
    aggregate_id: event.aggregateId,
    aggregate_version: event.aggregateVersion,
    actor_id: event.actor,
    system_actor: null,
    actor_role: null,
    source_channel: event.channel,
    correlation_id: event.correlationId,
    causation_id: null,
    workflow_id: null,
    source_record_id: null,
    // Saisie par une personne, sans télématique.
    source_level: 'N0',
    ingestion_batch_id: null,
    evidence_ids: [],
    quality_status: null,
    payload: event.payload,
  });
}
