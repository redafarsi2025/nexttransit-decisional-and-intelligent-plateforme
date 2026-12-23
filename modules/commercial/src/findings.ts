// Ce que la règle CN-END-01 lit : les contrats et chantiers ouverts dont la date de fin est passée. La liste en compte
// déjà ; le moteur d'alertes en fait un fait à suivre, sans dire si le contrat est prolongé ou terminé.
import { ongoing, type RuleFinding } from '@nexttransit/contracts';
import { sql, tenantToday, type TenantTransaction } from '@nexttransit/database';
import type { ContractId, OperationalEntityId } from '@nexttransit/domain';

export async function findContractsPastEnd(transaction: TenantTransaction): Promise<RuleFinding[]> {
  const { rows } = await sql<{ id: ContractId; entityId: OperationalEntityId; code: string; endsOn: string }>`
    SELECT k.id, k.entity_id AS "entityId", k.code, to_char(k.ends_on, 'YYYY-MM-DD') AS "endsOn" FROM commercial.contract k
    WHERE k.closed_at IS NULL AND k.ends_on < ${await tenantToday(transaction)}::date ORDER BY k.id`.execute(transaction);
  return rows.map(({ id, entityId, code, endsOn }) => ({
    recordType: 'CONTRACT',
    recordId: id,
    periodKey: ongoing,
    subject: { entityId },
    label: code,
    // Aucun responsable de contrat n'existe encore : celui de la règle.
    responsibleId: null,
    facts: { kind: 'CONTRACT_PAST_END', endsOn },
    window: { from: endsOn, to: null },
  }));
}
