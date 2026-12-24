// Le registre des exceptions (§14.12) : ce que les règles trouvent non conforme, par domaine, lieu et responsable, avec
// l'alerte liée s'il y en a une. Une exception ne demande rien à personne : c'est l'alerte qui le fait.
import { ongoing, type AlertDataPermission, type AlertDomain, type ExceptionsResponse, type RuleFinding } from '@nexttransit/contracts';
import { sql, tenantTimeZone, type TenantTransaction } from '@nexttransit/database';
import type { MembershipId, OrgNodeId } from '@nexttransit/domain';
import { memberJson, namesRead, readableRow, subjectJoins, subjectJson, windowJson } from './alerts.js';
import { canEverywhere, type Reader } from './caller.js';
import { awaitingSetting } from './rules.js';

export interface ExceptionFilter {
  state: 'open' | 'ended';
  domain?: AlertDomain | undefined;
  node?: OrgNodeId | undefined;
  responsible?: MembershipId | undefined;
  page: number;
  size: number;
}

type Listed = ExceptionsResponse['items'][number];

export async function listExceptions(
  transaction: TenantTransaction,
  reader: Reader,
  { state, domain, node, responsible, page, size }: ExceptionFilter,
): Promise<ExceptionsResponse> {
  // Celui que donne l'enregistrement, sinon celui de la règle.
  const answers = sql`coalesce(a.responsible_id, (SELECT s.responsible_id FROM decision.rule_setting s
    WHERE s.tenant_id = a.tenant_id AND s.rule_code = a.rule_code ORDER BY s.created_at DESC, s.id DESC LIMIT 1))`;
  const readable = sql`(${readableRow(reader, 'alert.read', sql`n.id`, sql`a.permissions`)} AND (a.ended_at IS NOT NULL) = ${state === 'ended'})`;
  const { rows } = await sql<Listed>`
    SELECT a.id, a.rule_code AS "ruleCode", r.domain, ${subjectJson} AS subject,
      json_build_object('type', a.record_type, 'id', a.record_id, 'label', a.label) AS record, a.facts, ${windowJson} AS "window",
      a.opened_at AS "openedAt", a.ended_at AS "endedAt", a.end_reason AS "endReason", ${memberJson(sql`q.id`)} AS responsible,
      (SELECT json_build_object('id', w.id, 'number', w.number, 'status', w.status) FROM decision.alert w
        WHERE w.tenant_id = a.tenant_id AND w.exception_id = a.id) AS alert
    FROM decision.rule_exception a ${subjectJoins} JOIN decision.rule r ON r.code = a.rule_code
    CROSS JOIN LATERAL (SELECT ${answers} AS id) q
    WHERE ${readable}
      AND (${domain ?? null}::text IS NULL OR r.domain = ${domain ?? null})
      AND (${node ?? null}::uuid IS NULL OR n.id = ${node ?? null})
      AND (${responsible ?? null}::uuid IS NULL OR q.id = ${responsible ?? null})
    ORDER BY ${state === 'ended' ? sql`a.ended_at` : sql`a.opened_at`} DESC, a.id DESC
    LIMIT ${size + 1} OFFSET ${(page - 1) * size}`.execute(transaction);
  const { rows: places } = await sql<ExceptionsResponse['places'][number]>`
    SELECT DISTINCT n.id, n.name FROM decision.rule_exception a ${subjectJoins} WHERE ${readable} ORDER BY 2, 1`.execute(transaction);
  const { rows: responsibles } = await sql<ExceptionsResponse['responsibles'][number]>`
    SELECT DISTINCT m.membership_id AS "membershipId", m.display_name AS name
    FROM decision.rule_exception a ${subjectJoins} CROSS JOIN LATERAL (SELECT ${answers} AS id) q
    JOIN iam.tenant_member_view m ON m.membership_id = q.id AND m.status = 'ACTIVE'
    WHERE ${readable} ORDER BY 2, 1`.execute(transaction);
  const { rows: checks } = await sql<ExceptionsResponse['checks'][number] & { permissions: AlertDataPermission[] }>`
    SELECT r.code AS "ruleCode", u.succeeded_at AS "succeededAt", coalesce(u.status = 'ERROR', false) AS failed,
      coalesce(u.insufficient, 0) AS insufficient, ${awaitingSetting} AS awaiting, r.permissions
    FROM decision.rule r LEFT JOIN decision.rule_run u ON u.rule_code = r.code
    WHERE r.source = 'ENGINE' ORDER BY r.position`.execute(transaction);
  await namesRead(
    transaction,
    reader,
    [...rows.map(({ responsible: one }) => one), ...responsibles].flatMap((one) => (one === null ? [] : [one.membershipId])),
  );
  // Compté sur toute l'entreprise : une personne qui n'en lit qu'une partie n'apprend rien du reste.
  const shown = [];
  for (const { permissions, insufficient, ...check } of checks) {
    const everywhere = await canEverywhere(reader, ['alert.read', ...permissions]);
    shown.push({ ...check, insufficient: everywhere ? insufficient : null });
  }
  return { items: rows.slice(0, size), page, truncated: rows.length > size, checks: shown, places, responsibles };
}

/**
 * Les dossiers sans suite : l'échéance est passée sans décision, ou la revue d'une abstention est passée sans reprise.
 * Cette règle lit les dossiers, que ce module possède ; les autres viennent de leur module.
 */
export async function findOverdueCases(transaction: TenantTransaction): Promise<RuleFinding[]> {
  const timeZone = await tenantTimeZone(transaction);
  const { rows } = await sql<{
    id: string;
    number: number;
    dueAt: Date;
    day: string;
    entityId: string | null;
    nodeId: string | null;
    onContract: boolean;
    ownerId: MembershipId;
  }>`
    SELECT c.id, c.number, d.at AS "dueAt", to_char(d.at AT TIME ZONE ${timeZone}::text, 'YYYY-MM-DD') AS day,
      coalesce(a.entity_id, k.entity_id) AS "entityId", c.org_node_id AS "nodeId", k.id IS NOT NULL AS "onContract", c.owner_id AS "ownerId"
    FROM decision.control_case c
    LEFT JOIN assets.asset a ON a.tenant_id = c.tenant_id AND a.id = c.asset_id
    LEFT JOIN commercial.contract k ON k.tenant_id = c.tenant_id AND k.id = c.contract_id
    CROSS JOIN LATERAL (
      SELECT CASE WHEN c.status = 'ABSTAINED' THEN (
        SELECT (x.review_on + 1)::timestamp AT TIME ZONE ${timeZone}::text FROM decision.decision x
        WHERE x.tenant_id = c.tenant_id AND x.case_id = c.id ORDER BY x.id DESC LIMIT 1
      ) ELSE c.due_at END AS at
    ) d
    WHERE c.status IN ('OPEN', 'PREPARED', 'ABSTAINED') AND d.at <= statement_timestamp()
    ORDER BY c.id`.execute(transaction);
  return rows.map(({ id, number, dueAt, day, entityId, nodeId, onContract, ownerId }) => ({
    recordType: 'DECISION_CASE',
    recordId: id,
    periodKey: ongoing,
    subject: (entityId === null ? { nodeId } : { entityId }) as RuleFinding['subject'],
    label: String(number),
    ...(onContract && { permissions: ['contract.read'] }),
    responsibleId: ownerId,
    facts: { kind: 'CASE_OVERDUE', number, dueAt: dueAt.toISOString() },
    window: { from: day, to: null },
  }));
}
