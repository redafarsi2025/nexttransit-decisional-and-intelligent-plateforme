// Publication de l'outbox et livraison aux consommateurs (document maître, §8.1).
// Une coupure à n'importe quel endroit ne perd rien et ne double rien :
// - l'outbox n'est marquée publiée qu'après l'envoi dans la file ; une coupure entre les deux renvoie l'événement ;
// - la file ne garde qu'une tâche par événement (son identifiant) ;
// - chaque consommateur écrit sa réception dans la transaction de son effet : une seconde livraison ne fait rien.
import { eventJobSchema, type EventJob } from '@nexttransit/contracts';
import {
  activeTenant,
  callWorkerFunction,
  readEvent,
  sql,
  withTenant,
  type Database,
  type EventConsumer,
} from '@nexttransit/database';
import type { EventId, TenantId } from '@nexttransit/domain';
import { settings } from '@nexttransit/settings';
import { UnrecoverableError, type JobsOptions } from 'bullmq';
import { runTenantJob } from './tenant-job.js';

const { batchSize, relayEverySeconds, attempts, firstRetrySeconds, keepDoneDays, keepFailedDays } = settings.events;
const daySeconds = 86_400;

/**
 * Réglages techniques de la livraison, pas des seuils métier. Après le dernier essai, l'événement passe en
 * lettre morte pour le consommateur qui échoue, et une alerte d'exploitation est écrite.
 */
export const eventDelivery = {
  /** Événements publiés par transaction de l'outbox. */
  batchSize,
  /** Intervalle de la publication, en millisecondes. */
  relayEveryMs: relayEverySeconds * 1000,
  jobOptions: {
    attempts,
    backoff: { type: 'exponential', delay: firstRetrySeconds * 1000 },
    removeOnComplete: { age: keepDoneDays * daySeconds },
    removeOnFail: { age: keepFailedDays * daySeconds },
  } satisfies JobsOptions,
} as const;

/** Ce dont la publication a besoin de la file : ajouter une tâche, identifiée par son événement. */
export interface EventQueue {
  add: (name: string, data: EventJob, options: JobsOptions & { jobId: string }) => Promise<unknown>;
}

export interface EventServices {
  /** Connexion de nt_worker. */
  jobs: Database;
  consumers: readonly EventConsumer[];
}

/** Publie l'outbox de chaque client qui a un événement en attente. Rend le nombre d'événements publiés. */
export async function relayEvents({ jobs }: EventServices, queue: EventQueue): Promise<number> {
  let published = 0;
  for (const { tenant_id: tenantId } of await callWorkerFunction(jobs, 'events.tenants_with_pending_events')) {
    published += await relayTenant(jobs, queue, tenantId);
  }
  return published;
}

async function relayTenant(jobs: Database, queue: EventQueue, tenantId: TenantId): Promise<number> {
  let total = 0;
  for (;;) {
    const count = await runTenantJob(jobs, { tenantId }, async (transaction) => {
      // Deux publications simultanées se partagent les lignes au lieu de les envoyer deux fois.
      const pending = await transaction
        .selectFrom('events.outbox_event')
        .select('id')
        .where('published_at', 'is', null)
        .orderBy('recorded_at')
        .orderBy('id')
        .limit(eventDelivery.batchSize)
        .forUpdate()
        .skipLocked()
        .execute();
      for (const { id } of pending) {
        await queue.add('event', { tenantId, eventId: id }, { ...eventDelivery.jobOptions, jobId: id });
      }
      if (pending.length > 0) {
        await transaction
          .updateTable('events.outbox_event')
          .set({ published_at: sql<Date>`now()` })
          .where('id', 'in', pending.map(({ id }) => id))
          .execute();
      }
      return pending.length;
    });
    total += count;
    if (count < eventDelivery.batchSize) return total;
  }
}

/** Ce que la livraison lit de la tâche BullMQ. */
export interface DeliveryAttempt {
  data: unknown;
  /** Essais déjà faits avant celui-ci. */
  attemptsMade: number;
  /** Essais permis en tout. */
  attempts: number;
}

/** Le nom de l'erreur, jamais son message : il pourrait citer une donnée. */
const codeOf = (error: unknown) =>
  (error instanceof Error ? error.name : 'UnknownError').replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 100) ||
  'UnknownError';

/** La tâche vise un événement qui n'est pas dans le journal de son client : altérée, elle ne se rejoue pas. */
class EventMissing extends UnrecoverableError {
  constructor() {
    super('Événement absent du journal du client');
    this.name = 'EventMissing';
  }
}

/**
 * Livre un événement à chaque consommateur qui l'attend, une fois. Un consommateur en échec, ou un client
 * devenu indisponible, n'arrête pas les autres ; au dernier essai, chaque échec devient une lettre morte.
 */
export async function deliverEvent({ jobs, consumers }: EventServices, attempt: DeliveryAttempt): Promise<void> {
  const parsed = eventJobSchema.safeParse(attempt.data);
  if (!parsed.success) throw new UnrecoverableError('Tâche illisible');
  const { tenantId, eventId } = parsed.data;
  const failed: { consumer: string; error: string }[] = [];
  for (const consumer of consumers) {
    try {
      await runTenantJob(jobs, { tenantId }, async (transaction) => {
        const event = await readEvent(transaction, eventId);
        if (!event) throw new EventMissing();
        if (!consumer.accepts.includes(event.event_type)) return;
        const receipt = await transaction
          .insertInto('events.consumer_receipt')
          .values({ tenant_id: activeTenant, consumer: consumer.name, event_id: eventId })
          .onConflict((conflict) => conflict.columns(['tenant_id', 'consumer', 'event_id']).doNothing())
          .returning('id')
          .executeTakeFirst();
        if (!receipt) return; // déjà traité
        await consumer.handle(transaction, event);
      });
    } catch (error) {
      if (error instanceof EventMissing) throw error;
      failed.push({ consumer: consumer.name, error: codeOf(error) });
    }
  }
  if (failed.length === 0) return;
  if (attempt.attemptsMade + 1 < attempt.attempts) {
    throw new Error(`Consommateurs en échec : ${failed.map(({ consumer }) => consumer).join(', ')}`);
  }
  const letters = await deadLetter(jobs, tenantId, eventId, failed, attempt.attemptsMade + 1, consumers);
  // Alerte d'exploitation : ni le contenu, ni le client, seulement l'événement et les consommateurs.
  if (letters.length > 0) console.error(`Événement ${eventId} en lettre morte pour : ${letters.join(', ')}`);
}

async function deadLetter(
  jobs: Database,
  tenantId: TenantId,
  eventId: EventId,
  failed: { consumer: string; error: string }[],
  attempts: number,
  consumers: readonly EventConsumer[],
): Promise<string[]> {
  // Sans vérifier que le client est actif : un client suspendu garde la trace de ce qu'il n'a pas reçu.
  // Seuls les consommateurs qui attendent cet événement ont une lettre morte.
  return withTenant(jobs, tenantId, async (transaction) => {
    const event = await readEvent(transaction, eventId);
    if (!event) throw new EventMissing();
    const expected = new Set(
      consumers.filter(({ accepts }) => accepts.includes(event.event_type)).map(({ name }) => name),
    );
    const letters = failed.filter(({ consumer }) => expected.has(consumer));
    for (const { consumer, error } of letters) {
      await transaction
        .insertInto('events.dead_letter')
        .values({ tenant_id: activeTenant, event_id: eventId, consumer, error, attempts })
        .onConflict((conflict) =>
          conflict
            .columns(['tenant_id', 'consumer', 'event_id'])
            .where('resolved_at', 'is', null)
            .doUpdateSet({
              error,
              attempts: sql<number>`events.dead_letter.attempts + ${attempts}`,
              failed_at: sql<Date>`clock_timestamp()`,
              version: sql<number>`events.dead_letter.version + 1`,
            }),
        )
        .execute();
    }
    return letters.map(({ consumer }) => consumer);
  });
}
