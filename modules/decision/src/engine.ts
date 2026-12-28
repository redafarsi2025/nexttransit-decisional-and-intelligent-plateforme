// Le moteur d'alertes (§14.8, §14.12) : il reçoit ce que chaque règle trouve non conforme, tient le registre des
// exceptions, lève les alertes des règles activées et suit leurs délais. Il ne connaît aucun métier, ne juge pas si un
// fait est vrai et n'ouvre ni ordre ni dossier. La base tient les règles ; ici, l'ordre des gestes.
import { isDeepStrictEqual } from 'node:util';
import { judgedKey, type AlertDataPermission, type EngineRuleCode, type RuleFinding, type RuleReport } from '@nexttransit/contracts';
import { activeTenant, sql, type TenantTransaction } from '@nexttransit/database';
import type { AlertId, MembershipId, OrgNodeId, RuleExceptionId } from '@nexttransit/domain';
import type { MembersWith } from './caller.js';
import { recordDecisionEvent } from './outbox.js';
import { targetAt } from './places.js';

/** Le moteur n'est personne : il sait seulement à qui une alerte peut être confiée. */
export interface Engine {
  membersWith: MembersWith;
}

const factOf = (facts: unknown, name: string) => (facts as Record<string, unknown>)[name];

const keyOf = (one: { recordType: string; recordId: string; periodKey: string }) =>
  `${one.recordType}/${one.recordId}/${one.periodKey}`;

/** La preuve d'un constat en dit-elle plus que celle qu'une personne a déjà vue ? « fait/degré » pour `stage`. */
function saysMore(proof: NonNullable<RuleReport['proof']>, facts: unknown, seen: unknown): boolean {
  const [now, before] = [String(factOf(facts, proof)), String(factOf(seen, proof))];
  return proof === 'stage' ? now.split('/')[0] !== before.split('/')[0] || now > before : now > before;
}

/** Un seul passage à la fois par client et par règle ; le second s'en va, sans attendre. */
async function alone(transaction: TenantTransaction, what: string): Promise<boolean> {
  const { rows } = await sql<{ alone: boolean }>`
    SELECT pg_try_advisory_xact_lock(hashtextextended('decision.engine:' || ${activeTenant}::text || ':' || ${what}, 0)) AS alone`.execute(
    transaction,
  );
  return rows[0]?.alone === true;
}

/** Les périodes d'une règle dont une alerte est encore ouverte : elles se vérifient tant qu'elle n'est pas fermée. */
export async function followedPeriods(transaction: TenantTransaction, code: EngineRuleCode): Promise<string[]> {
  const { rows } = await sql<{ period: string }>`
    SELECT DISTINCT a.period_key AS period FROM decision.alert a
    WHERE a.rule_code = ${code} AND a.status <> 'CLOSED' ORDER BY 1`.execute(transaction);
  return rows.map(({ period }) => period);
}

/** Les enregistrements d'une règle dont une exception est ouverte : ceux qu'elle doit revoir, même s'ils sont devenus conformes. */
export async function followedRecords(transaction: TenantTransaction, code: EngineRuleCode): Promise<string[]> {
  const { rows } = await sql<{ id: string }>`
    SELECT DISTINCT x.record_id AS id FROM decision.rule_exception x
    WHERE x.rule_code = ${code} AND x.ended_at IS NULL ORDER BY 1`.execute(transaction);
  return rows.map(({ id }) => id);
}

interface OpenException {
  id: RuleExceptionId;
  recordType: string;
  recordId: string;
  periodKey: string;
  version: number;
  label: string;
  responsibleId: MembershipId | null;
  facts: unknown;
  from: string;
  to: string | null;
  /** L'alerte qu'elle a levée est close : une personne a dit ce qu'il en était. */
  settled: boolean;
}

/**
 * Lit ce qu'une règle trouve non conforme et met le registre à jour, puis lève les alertes si elle est activée. Ce qui n'est
 * plus dans le rapport a cessé, sauf ce que la règle dit n'avoir pas pu juger. Il n'est dit corrigé que si la règle le suit
 * encore, avec les mêmes réglages.
 */
export async function applyReport(
  transaction: TenantTransaction,
  engine: Engine,
  code: EngineRuleCode,
  /** Lit les faits : après le verrou, sinon un passage lent écrirait des faits déjà dépassés. */
  judge: () => Promise<RuleReport>,
): Promise<{ raised: number }> {
  if (!(await alone(transaction, code))) return { raised: 0 };
  const { findings, periods, insufficient, unseen = 0, settings = {}, followed, judged, undermined, awaiting = false, proof } = await judge();
  const { version } = await transaction
    .selectFrom('decision.rule_version')
    .select((eb) => eb.fn.max('version').as('version'))
    .where('rule_code', '=', code)
    .executeTakeFirstOrThrow();
  const { rows } = await sql<OpenException>`
    SELECT x.id, x.record_type AS "recordType", x.record_id AS "recordId", x.period_key AS "periodKey", x.rule_version AS version,
      x.label, x.responsible_id AS "responsibleId", x.facts, to_char(x.window_from, 'YYYY-MM-DD') AS "from",
      to_char(x.window_to, 'YYYY-MM-DD') AS "to",
      EXISTS (SELECT FROM decision.alert a WHERE a.tenant_id = x.tenant_id AND a.exception_id = x.id AND a.status = 'CLOSED') AS settled
    FROM decision.rule_exception x WHERE x.rule_code = ${code} AND x.ended_at IS NULL`.execute(transaction);
  const open = new Map(rows.map((row) => [keyOf(row), row]));
  const end = (id: RuleExceptionId, corrected: boolean) =>
    transaction
      .updateTable('decision.rule_exception')
      // Jugée par la version d'aujourd'hui, même si une plus ancienne l'avait ouverte.
      .set({ rule_version: version, end_reason: corrected ? 'PASS' : 'NO_LONGER_CHECKED' })
      .where('id', '=', id)
      .execute();
  for (const finding of findings) {
    const known = open.get(keyOf(finding));
    open.delete(keyOf(finding));
    // Une preuve plus récente, après que l'alerte a été close : le fait est revenu, il se signale à nouveau.
    const renewed = known?.settled === true && proof !== undefined && saysMore(proof, finding.facts, known.facts);
    if (known && !renewed) {
      await updateException(transaction, version, known, finding);
      continue;
    }
    if (known) await end(known.id, false);
    await openException(transaction, code, version, finding);
  }
  const unjudged = new Set(insufficient.map(({ recordId, periodKey }) => judgedKey(recordId, periodKey)));
  for (const { id, recordId, periodKey, facts } of open.values()) {
    // Trouvé avec d'autres valeurs que celles d'aujourd'hui : c'est le réglage qui a changé, pas le fait.
    const own = judged?.get(judgedKey(recordId, periodKey));
    const reset =
      Object.entries({ ...settings, ...own }).some(([key, value]) => factOf(facts, key) !== value) ||
      undermined?.(recordId, periodKey, facts as Record<string, unknown>) === true;
    if (!reset && unjudged.has(judgedKey(recordId, periodKey))) continue;
    const looked = (followed?.has(recordId) ?? true) && (judged === undefined || own !== undefined);
    await end(id, !reset && periods.includes(periodKey) && looked);
  }
  const raised = await raiseAlerts(transaction, engine, code, proof ?? null);
  await sql`
    INSERT INTO decision.rule_run (tenant_id, rule_code, ran_at, succeeded_at, status, failing, insufficient, awaiting)
    VALUES (${activeTenant}, ${code}, statement_timestamp(), statement_timestamp(), 'OK', ${findings.length}, ${insufficient.length + unseen}, ${awaiting})
    ON CONFLICT (tenant_id, rule_code) DO UPDATE SET ran_at = excluded.ran_at, succeeded_at = excluded.succeeded_at,
      status = 'OK', failing = excluded.failing, insufficient = excluded.insufficient, awaiting = excluded.awaiting`.execute(transaction);
  return { raised };
}

/** La règle n'a pas pu être vérifiée : le registre garde ce qu'il sait, et l'écran le dit. */
export async function recordFailure(transaction: TenantTransaction, code: EngineRuleCode): Promise<void> {
  await sql`
    INSERT INTO decision.rule_run (tenant_id, rule_code, ran_at, succeeded_at, status, failing, insufficient)
    VALUES (${activeTenant}, ${code}, statement_timestamp(), NULL, 'ERROR', 0, 0)
    ON CONFLICT (tenant_id, rule_code) DO UPDATE SET ran_at = excluded.ran_at, status = 'ERROR'`.execute(transaction);
}

async function openException(
  transaction: TenantTransaction,
  code: EngineRuleCode,
  version: number,
  { recordType, recordId, periodKey, subject, label, permissions, responsibleId, facts, window }: RuleFinding,
): Promise<void> {
  await transaction
    .insertInto('decision.rule_exception')
    .values({
      tenant_id: activeTenant,
      rule_code: code,
      rule_version: version,
      record_type: recordType,
      record_id: recordId,
      period_key: periodKey,
      entity_id: 'entityId' in subject ? subject.entityId : null,
      org_node_id: 'nodeId' in subject ? subject.nodeId : (subject.readAt ?? null),
      label,
      permissions: [...(permissions ?? [])],
      responsible_id: responsibleId,
      facts: JSON.stringify(facts),
      window_from: window.from,
      window_to: window.to,
    })
    .execute();
}

/** Rien n'est écrit si rien n'a changé : le moteur passe toutes les quelques minutes. */
async function updateException(
  transaction: TenantTransaction,
  version: number,
  known: OpenException,
  { label, responsibleId, facts, window }: RuleFinding,
): Promise<void> {
  const before = { version: known.version, label: known.label, responsibleId: known.responsibleId, facts: known.facts, from: known.from, to: known.to };
  if (isDeepStrictEqual(before, { version, label, responsibleId, facts, from: window.from, to: window.to })) return;
  await transaction
    .updateTable('decision.rule_exception')
    .set({
      rule_version: version,
      label,
      responsible_id: responsibleId,
      facts: JSON.stringify(facts),
      window_from: window.from,
      window_to: window.to,
    })
    .where('id', '=', known.id)
    .execute();
}

/**
 * Une alerte par exception en cours qui n'en a jamais eu, passé le temps d'attente choisi par le client. Quand la règle
 * range ses preuves, une alerte close sur le même enregistrement ne revient pas sur une preuve qu'une personne a déjà vue,
 * même si l'exception a cessé puis repris entre-temps. Pour « fait/degré », une correction constatée depuis efface ce qui a
 * été vu : le même fait revenu est un fait nouveau.
 */
async function raiseAlerts(transaction: TenantTransaction, engine: Engine, code: EngineRuleCode, proof: string | null): Promise<number> {
  const { rows } = await sql<{
    id: RuleExceptionId;
    place: OrgNodeId;
    permissions: AlertDataPermission[];
    candidates: (MembershipId | null)[];
  }>`
    WITH seen AS MATERIALIZED (
      SELECT a.record_type, a.record_id, a.period_key, p.base, max(p.proof COLLATE "C") AS last
      FROM decision.alert a LEFT JOIN decision.rule_exception y ON y.tenant_id = a.tenant_id AND y.id = a.exception_id
      CROSS JOIN LATERAL (
        SELECT f.proof, CASE WHEN ${proof}::text = 'stage' THEN split_part(f.proof, '/', 1) ELSE '' END AS base
        FROM (VALUES (a.facts ->> ${proof}), (y.facts ->> ${proof})) f (proof) WHERE f.proof IS NOT NULL
      ) p
      WHERE a.rule_code = ${code} AND a.status = 'CLOSED' AND ${proof}::text IS NOT NULL
        AND NOT (${proof}::text = 'stage' AND EXISTS (SELECT FROM decision.rule_exception c
          WHERE c.tenant_id = a.tenant_id AND c.rule_code = a.rule_code AND c.record_type = a.record_type AND c.record_id = a.record_id
            AND c.period_key = a.period_key AND c.end_reason = 'PASS' AND c.ended_at >= a.raised_at))
      GROUP BY a.record_type, a.record_id, a.period_key, p.base
    )
    SELECT x.id, coalesce(x.org_node_id, e.org_node_id) AS place, x.permissions,
      ARRAY[x.responsible_id, s.responsible_id] AS candidates
    FROM decision.rule_exception x
    JOIN decision.rule r ON r.code = x.rule_code AND r.raises
    CROSS JOIN LATERAL (
      SELECT * FROM decision.rule_setting s WHERE s.rule_code = x.rule_code ORDER BY s.created_at DESC, s.id DESC LIMIT 1
    ) s
    LEFT JOIN org.operational_entity e ON e.tenant_id = x.tenant_id AND e.id = x.entity_id
    WHERE x.rule_code = ${code} AND x.ended_at IS NULL AND s.mode = 'ACTIVE'
      AND x.opened_at <= statement_timestamp() - make_interval(days => s.wait_days)
      AND NOT EXISTS (SELECT FROM decision.alert a WHERE a.tenant_id = x.tenant_id AND a.exception_id = x.id)
      AND NOT EXISTS (SELECT FROM seen WHERE seen.record_type = x.record_type AND seen.record_id = x.record_id
        AND seen.period_key = x.period_key AND (x.facts ->> ${proof}) COLLATE "C" <= seen.last
        AND seen.base = CASE WHEN ${proof}::text = 'stage' THEN split_part(x.facts ->> ${proof}, '/', 1) ELSE '' END)
    ORDER BY x.id`.execute(transaction);
  for (const { id, place, permissions, candidates } of rows) {
    // Le responsable de l'enregistrement d'abord, puis celui de la règle ; aucun des deux n'a le droit : personne.
    const able = await engine.membersWith(['alert.read', 'alert.treat', ...permissions], place);
    const owner = candidates.find((one) => one !== null && able.includes(one)) ?? null;
    const alert = await transaction
      .insertInto('decision.alert')
      .values({ tenant_id: activeTenant, rule_code: code, exception_id: id, owner_id: owner })
      .returning(['id', 'number', 'rule_version', 'severity', 'domain', 'record_type', 'record_id', 'due_at', 'raised_at'])
      .executeTakeFirstOrThrow();
    await recordDecisionEvent(transaction, null, {
      type: 'AlertRaised',
      aggregateType: 'alert',
      aggregateId: alert.id,
      affairId: alert.id,
      payload: {
        number: alert.number,
        ruleCode: code,
        ruleVersion: alert.rule_version,
        severity: alert.severity,
        domain: alert.domain,
        recordType: alert.record_type,
        recordId: alert.record_id,
        ownerMembershipId: owner,
        dueAt: alert.due_at?.toISOString() ?? null,
      },
      occurredAt: alert.raised_at,
      target: await targetAt(transaction, place),
    });
  }
  return rows.length;
}

/** Ce que le temps change : un report fini, des délais confirmés depuis, un délai passé, une personne partie ou sans droit. */
export async function followAlerts(transaction: TenantTransaction, engine: Engine): Promise<void> {
  if (!(await alone(transaction, 'follow'))) return;
  await transaction
    .updateTable('decision.alert')
    .set({ status: 'ACKNOWLEDGED', changed_by: null })
    .where('status', '=', 'SNOOZED')
    .where('snoozed_until', '<=', sql<Date>`statement_timestamp()`)
    .execute();
  // Levée avant que le client ne confirme ses délais : elle n'avait pas d'échéance, la base la calcule.
  await transaction
    .updateTable('decision.alert')
    .set({ due_at: sql`statement_timestamp()`, changed_by: null })
    .where('status', 'in', ['RAISED', 'ACKNOWLEDGED'])
    .where('due_at', 'is', null)
    .where('severity', '<>', 'INFO')
    .where((eb) => eb.exists(eb.selectFrom('decision.alert_policy').select('id')))
    .execute();
  // Une personne agit peut-être en même temps : chaque écriture vérifie que l'alerte est encore telle qu'elle a été lue.
  const able = new Map<string, readonly MembershipId[]>();
  const membersWith = async (permissions: Parameters<MembersWith>[0], place: OrgNodeId) => {
    const key = [place, ...permissions].join(' ');
    const members = able.get(key) ?? (await engine.membersWith(permissions, place));
    able.set(key, members);
    return members;
  };
  // Un responsable qui n'a plus le droit de la traiter la perd : elle repasse en tête, « sans responsable ».
  const { rows } = await sql<{ id: AlertId; owner: MembershipId; place: OrgNodeId; permissions: AlertDataPermission[] }>`
    SELECT a.id, a.owner_id AS owner, coalesce(a.org_node_id, e.org_node_id) AS place, a.permissions
    FROM decision.alert a LEFT JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    WHERE a.status <> 'CLOSED' AND a.owner_id IS NOT NULL ORDER BY a.id`.execute(transaction);
  for (const { id, owner, place, permissions } of rows) {
    if ((await membersWith(['alert.read', 'alert.treat', ...permissions], place)).includes(owner)) continue;
    await transaction
      .updateTable('decision.alert')
      .set({ owner_id: null, changed_by: null })
      .where('id', '=', id)
      .where('owner_id', '=', owner)
      .where('status', '<>', 'CLOSED')
      .execute();
  }
  // Remontée à une personne qui ne peut plus la lire, elle resterait sans réponse : l'écran dit alors « personne ».
  const { rows: late } = await sql<{ id: AlertId; escalation: MembershipId | null; place: OrgNodeId; permissions: AlertDataPermission[] }>`
    SELECT a.id, a.escalation_id AS escalation, coalesce(a.org_node_id, e.org_node_id) AS place, a.permissions
    FROM decision.alert a LEFT JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    WHERE a.status IN ('RAISED', 'ACKNOWLEDGED') AND a.escalated_at IS NULL AND a.due_at <= statement_timestamp()
    ORDER BY a.id`.execute(transaction);
  for (const { id, escalation, place, permissions } of late) {
    const told = escalation !== null && (await membersWith(['alert.read', ...permissions], place)).includes(escalation);
    await transaction
      .updateTable('decision.alert')
      .set({ escalated_at: sql`statement_timestamp()`, changed_by: null, ...(escalation !== null && !told && { escalation_id: null }) })
      .where('id', '=', id)
      .where('status', 'in', ['RAISED', 'ACKNOWLEDGED'])
      .where('escalated_at', 'is', null)
      .where('due_at', '<=', sql<Date>`statement_timestamp()`)
      .execute();
  }
}
