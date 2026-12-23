// La publication de l'outbox vers les consommateurs, par le worker. Une tâche ne porte que deux
// identifiants : l'événement est relu dans le journal du client, jamais pris dans la file.
import type { EventId, TenantId } from '@nexttransit/domain';
import { z } from 'zod';

export const eventQueueName = 'events';
/** Tâche répétée qui publie l'outbox de chaque client. */
export const eventRelayQueueName = 'events-relay';
/** Un passage du moteur d'alertes par client, et la tâche répétée qui les met en file. */
export const alertQueueName = 'alerts';
export const alertWatchQueueName = 'alerts-watch';

export const eventJobSchema = z.strictObject({
  tenantId: z.uuid() as unknown as z.ZodType<TenantId, string>,
  eventId: z.uuid() as unknown as z.ZodType<EventId, string>,
});
export type EventJob = z.infer<typeof eventJobSchema>;
