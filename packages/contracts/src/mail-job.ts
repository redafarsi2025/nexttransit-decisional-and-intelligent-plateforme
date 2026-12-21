// Les e-mails demandés par l'API et envoyés par le worker. Une tâche ne porte jamais de jeton :
// le worker le crée au moment de l'envoi.
import type { TenantId } from '@nexttransit/domain';
import { z } from 'zod';
import { emailAddress, locales } from './accounts.js';

export const mailQueueName = 'mail';

const recipient = { email: emailAddress, locale: z.enum(locales) };
export const mailJobSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('signup'), ...recipient }),
  z.strictObject({ kind: z.literal('recovery'), ...recipient }),
  z.strictObject({ kind: z.literal('password_changed'), ...recipient }),
  z.strictObject({ kind: z.literal('second_factor_enabled'), ...recipient }),
  z.strictObject({ kind: z.literal('second_factor_removed'), ...recipient }),
  z.strictObject({
    kind: z.literal('invitation'),
    tenantId: z.uuid() as unknown as z.ZodType<TenantId, string>,
    invitationId: z.uuid(),
  }),
]);
export type MailJob = z.infer<typeof mailJobSchema>;
