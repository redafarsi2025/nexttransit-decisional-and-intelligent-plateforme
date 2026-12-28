// Événements du module (annexe C), écrits dans l'outbox de la transaction de la commande.
import type { NewEvent } from '@nexttransit/contracts';
import { recordEvent, type TenantTransaction } from '@nexttransit/database';
import type { UserId } from '@nexttransit/domain';
import type { Caller } from './caller.js';
import type { Target } from './places.js';

export async function recordDecisionEvent(
  transaction: TenantTransaction,
  /** Qui agit ; `null` : le moteur d'alertes. */
  caller: Pick<Caller, 'channel'> & { userId: UserId } | null,
  event: {
    type: 'DecisionCaseOpened' | 'DecisionApproved' | 'AlertRaised' | 'AlertClosed' | 'ActionValidated' | 'OutcomeRecorded';
    aggregateType: 'control_case' | 'decision' | 'alert' | 'action' | 'outcome';
    aggregateId: string;
    /** Le dossier ou l'alerte relie les événements d'une même affaire. */
    affairId: string;
    /** Un dossier s'ouvre une fois, une décision s'écrit une fois : la première. Une alerte et une action changent avant leur fin. */
    version?: number;
    payload: NewEvent['payload'];
    occurredAt: Date;
    target: Target;
  },
): Promise<void> {
  await recordEvent(transaction, {
    event_type: event.type,
    // Version 2 des alertes : le code d'une règle CAE.
    schema_version: event.type === 'AlertRaised' || event.type === 'AlertClosed' ? 2 : 1,
    // Chacun de ces événements n'arrive qu'une fois à son objet.
    idempotency_key: `decision:${event.aggregateType}:${event.aggregateId}:${event.type}:1`,
    occurred_at: event.occurredAt.toISOString(),
    legal_entity_id: event.target.legalEntityId,
    org_scope: event.target.site,
    source_module: 'decision',
    aggregate_type: event.aggregateType,
    aggregate_id: event.aggregateId,
    aggregate_version: event.version ?? 1,
    actor_id: caller?.userId ?? null,
    system_actor: caller === null ? 'alert-engine' : null,
    actor_role: null,
    source_channel: caller?.channel ?? 'job',
    correlation_id: event.affairId,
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
