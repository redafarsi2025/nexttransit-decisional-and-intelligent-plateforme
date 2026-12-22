// Événements du module (annexe C), écrits dans l'outbox de la transaction de la commande.
import type { NewEvent } from '@nexttransit/contracts';
import { recordEvent, type TenantTransaction } from '@nexttransit/database';
import type { DecisionCaseId } from '@nexttransit/domain';
import type { Caller } from './caller.js';
import type { Target } from './places.js';

export async function recordDecisionEvent(
  transaction: TenantTransaction,
  caller: Caller,
  event: {
    type: 'DecisionCaseOpened' | 'DecisionApproved';
    aggregateType: 'control_case' | 'decision';
    aggregateId: string;
    /** Le dossier relie les événements d'une même affaire. */
    caseId: DecisionCaseId;
    payload: NewEvent['payload'];
    occurredAt: Date;
    target: Target;
  },
): Promise<void> {
  await recordEvent(transaction, {
    event_type: event.type,
    schema_version: 1,
    // Un dossier s'ouvre une fois, une décision s'écrit une fois : leur version est toujours la première.
    idempotency_key: `decision:${event.aggregateType}:${event.aggregateId}:${event.type}:1`,
    occurred_at: event.occurredAt.toISOString(),
    legal_entity_id: event.target.legalEntityId,
    org_scope: event.target.site,
    source_module: 'decision',
    aggregate_type: event.aggregateType,
    aggregate_id: event.aggregateId,
    aggregate_version: 1,
    actor_id: caller.userId,
    system_actor: null,
    actor_role: null,
    source_channel: caller.channel,
    correlation_id: event.caseId,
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
