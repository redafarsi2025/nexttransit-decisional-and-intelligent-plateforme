// Toute tâche d'un client passe par ici (document maître, §30.2).
import { withTenant, type Database, type TenantTransaction } from '@nexttransit/database';
import type { TenantId } from '@nexttransit/domain';
import { UnrecoverableError } from 'bullmq';
import { z } from 'zod';

/** Un seul client par tâche. La file peut être altérée : seul cet identifiant est lu, puis vérifié. */
const tenantJobSchema = z.looseObject({ tenantId: z.uuid() });

/**
 * Exécute `work` pour le client de la tâche, s'il existe et s'il est actif. Sinon la tâche échoue
 * définitivement, sans dire lequel des deux. `work` reçoit la transaction, jamais la base.
 */
export async function runTenantJob<T>(
  database: Database,
  jobData: unknown,
  work: (transaction: TenantTransaction) => Promise<T>,
): Promise<T> {
  const job = tenantJobSchema.safeParse(jobData);
  if (!job.success) throw new UnrecoverableError('Tâche sans client valide');
  return withTenant(database, job.data.tenantId as TenantId, async (transaction) => {
    const tenant = await transaction.selectFrom('iam.tenant').select('status').executeTakeFirst();
    if (tenant?.status !== 'ACTIVE') throw new UnrecoverableError('Client indisponible');
    return work(transaction);
  });
}
