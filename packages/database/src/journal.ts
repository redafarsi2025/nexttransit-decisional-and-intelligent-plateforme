// Ce que tout module écrit dans les journaux du socle, dans sa propre transaction : ses événements, et la
// consultation des données personnelles (carnet de la loi 18-07). Le journal d'audit, lui, est tenu par la
// base, sans rien demander au module (ops.audit_row).
import { eventEnvelopeSchema, newEventSchema, type EventEnvelope, type NewEvent } from '@nexttransit/contracts';
import type { EventId } from '@nexttransit/domain';
import { sql } from 'kysely';
import { activeTenant, type TenantTransaction } from './tenant.js';

/**
 * Écrit un événement dans l'outbox, dans la transaction de la commande (S-02). Il entre dans le journal
 * chaîné du client à la validation ; annulée, la transaction n'en laisse aucune trace.
 */
export async function recordEvent(transaction: TenantTransaction, event: NewEvent): Promise<EventId> {
  const valid = newEventSchema.parse(event);
  const { id } = await transaction
    .insertInto('events.outbox_event')
    .values({ ...valid, tenant_id: activeTenant, occurred_at: new Date(valid.occurred_at) })
    .returning('id')
    .executeTakeFirstOrThrow();
  return id;
}

/** Opérations du carnet (art. 41 bis 3) : collecte, consultation, modification, communication, effacement. */
export type ProcessingOperation = 'COLLECT' | 'READ' | 'UPDATE' | 'COMMUNICATE' | 'ERASE';

export interface ProcessingEntry {
  operation: ProcessingOperation;
  /** Code de la finalité, en minuscules (`member_administration`). */
  purpose: string;
  /** Genre de la personne concernée (`membership`, `person`, `invitation`). */
  subjectType: string;
  subjectIds: readonly string[];
}

/**
 * Inscrit au carnet une opération sur les données de ces personnes (S-04). L'heure et l'acteur viennent de la
 * base et du contexte de la transaction, jamais de l'appelant.
 */
export async function recordProcessing(
  transaction: TenantTransaction,
  { operation, purpose, subjectType, subjectIds }: ProcessingEntry,
): Promise<void> {
  if (subjectIds.length === 0) return;
  await transaction
    .insertInto('privacy.processing_activity_log')
    .values(
      subjectIds.map((subjectId) => ({
        tenant_id: activeTenant,
        operation,
        purpose,
        subject_type: subjectType,
        subject_id: subjectId,
      })),
    )
    .execute();
}

/**
 * Inscrit au carnet la lecture par un écran qui se rafraîchit seul : la même personne qui relit le même sujet, pour la
 * même finalité, compte une fois par fenêtre de `minutes`. La première lecture est toujours inscrite. `day` : le jour des
 * données lues, quand la lecture en choisit un ; deux jours sont deux lectures.
 */
export async function recordRepeatedReading(
  transaction: TenantTransaction,
  { purpose, subjectType, subjectIds, minutes, day = null }: Omit<ProcessingEntry, 'operation'> & { minutes: number; day?: string | null },
): Promise<void> {
  if (subjectIds.length === 0) return;
  await sql`SELECT privacy.record_repeated_reading(${purpose}, ${subjectType}, ${subjectIds}::uuid[], ${minutes}, ${day}::date)`.execute(transaction);
}

/** Un consommateur d'événements, dans le module qui en a besoin. Son nom ne change plus : il clé ses réceptions. */
export interface EventConsumer {
  name: string;
  accepts: readonly string[];
  /** Exécuté au plus une fois par événement, dans la transaction de sa réception. */
  handle: (transaction: TenantTransaction, event: EventEnvelope) => Promise<void>;
}

/** Relit un événement du journal du client de la transaction ; `undefined` s'il n'y est pas. */
export async function readEvent(transaction: TenantTransaction, id: EventId): Promise<EventEnvelope | undefined> {
  const row = await transaction
    .selectFrom('events.event_log as e')
    .leftJoin('events.outbox_event as o', 'o.id', 'e.id')
    .selectAll('e')
    .select('o.published_at')
    .where('e.id', '=', id)
    .executeTakeFirst();
  if (!row) return undefined;
  // L'enveloppe n'a ni le numéro, ni les empreintes : le schéma strict refuserait tout champ de plus.
  const hidden = new Set(['id', 'tenant_sequence', 'previous_hash', 'payload_hash']);
  const envelope = Object.fromEntries(Object.entries(row).filter(([key]) => !hidden.has(key)));
  return eventEnvelopeSchema.parse({
    ...envelope,
    event_id: row.id,
    occurred_at: row.occurred_at.toISOString(),
    recorded_at: row.recorded_at.toISOString(),
    published_at: row.published_at?.toISOString() ?? null,
  });
}
