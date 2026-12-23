// CX-DEC-01 : un dossier prêt attend une décision, et personne d'autre que ceux qui l'ont préparé n'a le droit de la
// prendre. Les congés et absences ne sont pas connus : un compte actif et habilité suffit à la règle.
import { ongoing, type RuleFinding } from '@nexttransit/contracts';
import { sql, tenantTimeZone, type TenantTransaction } from '@nexttransit/database';
import type { DecisionCaseId, MembershipId, OperationalEntityId, OrgNodeId } from '@nexttransit/domain';
import type { MembersWith } from './caller.js';

export async function findCasesWithoutDecider(transaction: TenantTransaction, membersWith: MembersWith): Promise<RuleFinding[]> {
  const { rows } = await sql<{
    id: DecisionCaseId;
    number: number;
    dueAt: Date;
    since: string;
    entityId: OperationalEntityId | null;
    nodeId: OrgNodeId;
    onContract: boolean;
    involved: MembershipId[];
  }>`
    SELECT c.id, c.number, c.due_at AS "dueAt", to_char(p.at AT TIME ZONE ${await tenantTimeZone(transaction)}::text, 'YYYY-MM-DD') AS since,
      e.id AS "entityId", coalesce(e.org_node_id, c.org_node_id) AS "nodeId", k.id IS NOT NULL AS "onContract", w.involved
    FROM decision.control_case c
    LEFT JOIN assets.asset a ON a.tenant_id = c.tenant_id AND a.id = c.asset_id
    LEFT JOIN commercial.contract k ON k.tenant_id = c.tenant_id AND k.id = c.contract_id
    LEFT JOIN org.operational_entity e ON e.tenant_id = c.tenant_id AND e.id = coalesce(a.entity_id, k.entity_id)
    CROSS JOIN LATERAL (
      SELECT max(s.at) AS at FROM decision.case_transition s
      WHERE s.tenant_id = c.tenant_id AND s.case_id = c.id AND s.to_status = 'PREPARED'
    ) p
    -- Les mêmes personnes que decision.guard_decision : celles qui ont instruit le dossier.
    CROSS JOIN LATERAL (
      SELECT array_agg(x.id) AS involved FROM (
        SELECT c.opened_by AS id
        UNION SELECT i.added_by FROM decision.case_item i WHERE i.tenant_id = c.tenant_id AND i.case_id = c.id
        UNION SELECT o.added_by FROM decision.decision_option o WHERE o.tenant_id = c.tenant_id AND o.case_id = c.id
        UNION SELECT h.added_by FROM decision.case_hypothesis h WHERE h.tenant_id = c.tenant_id AND h.case_id = c.id
        UNION SELECT s.actor_id FROM decision.case_transition s
          WHERE s.tenant_id = c.tenant_id AND s.case_id = c.id AND s.to_status = 'PREPARED'
      ) x
    ) w
    WHERE c.status = 'PREPARED' ORDER BY c.id`.execute(transaction);
  // Beaucoup de dossiers partagent le même lieu : la question des droits ne se pose qu'une fois par lieu.
  const deciders = new Map<string, readonly MembershipId[]>();
  const decidersOf = async (nodeId: OrgNodeId, onContract: boolean) => {
    const key = `${nodeId}/${String(onContract)}`;
    const found =
      deciders.get(key) ??
      (await membersWith(['decision_case.read', 'decision_case.decide', ...(onContract ? (['contract.read'] as const) : [])], nodeId));
    deciders.set(key, found);
    return found;
  };
  const findings: RuleFinding[] = [];
  for (const { id, number, dueAt, since, entityId, nodeId, onContract, involved } of rows) {
    if ((await decidersOf(nodeId, onContract)).some((one) => !involved.includes(one))) continue;
    findings.push({
      recordType: 'DECISION_CASE',
      recordId: id,
      periodKey: ongoing,
      subject: entityId === null ? { nodeId } : { entityId },
      label: String(number),
      ...(onContract && { permissions: ['contract.read'] }),
      // Le responsable du dossier est justement celui qui ne peut pas le décider seul : la règle nomme quelqu'un d'autre.
      responsibleId: null,
      facts: { kind: 'CASE_WITHOUT_DECIDER', number, dueAt: dueAt.toISOString() },
      window: { from: since, to: null },
    });
  }
  return findings;
}
