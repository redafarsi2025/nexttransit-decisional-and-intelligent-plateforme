// Catalogue des règles et leurs réglages par client (§14.8, ARB-57). Une règle commence en observation : elle remplit
// le registre des exceptions. Elle n'alerte qu'une fois sa gravité et son responsable confirmés par une personne.
import type {
  HomeCardOf,
  AlertDataPermission,
  AlertPolicy,
  AlertRulesResponse,
  AlertSeverity,
  EngineRuleCode,
  RuleParameters,
} from '@nexttransit/contracts';
import { activeTenant, recordProcessing, sql, tenantCurrency, type TenantTransaction } from '@nexttransit/database';
import { AccessDenied, type MembershipId, type OrgNodeId } from '@nexttransit/domain';
import { readableRow } from './alerts.js';
import { canEverywhere, refuse, translated, type Caller, type Reader } from './caller.js';

type Listed = AlertRulesResponse['rules'][number];
type Dated<T> = Omit<T, 'setBy'> & { setBy: { at: string; name: string | null } | null };

/**
 * Le client n'a pas donné ce que la règle `r` demande : un groupe de `rule_parameter` n'a aucune valeur dans son dernier
 * réglage. Elle ne juge alors rien, et l'écran le dit. Tenu aussi par la base à l'activation.
 */
export const awaitingSetting = sql<boolean>`EXISTS (
  SELECT FROM decision.rule_parameter p
  LEFT JOIN LATERAL (
    SELECT s.parameters FROM decision.rule_setting s WHERE s.rule_code = r.code ORDER BY s.created_at DESC, s.id DESC LIMIT 1
  ) g ON true
  WHERE p.rule_code = r.code GROUP BY p.choice HAVING NOT coalesce(bool_or(jsonb_exists(g.parameters, p.code)), false))`;

/** La même attente, dite aussi par le dernier passage d'une règle dont les limites se règlent ailleurs (inspections, carburant). */
export const awaitingLimits = sql<boolean>`(${awaitingSetting}
  OR EXISTS (SELECT FROM decision.rule_run u WHERE u.rule_code = r.code AND u.awaiting))`;

/** Ce que le client a réglé pour une règle, en décimales exactes ; `null` : pas encore, la règle ne juge rien. */
export async function readRuleParameters(transaction: TenantTransaction, code: EngineRuleCode): Promise<RuleParameters | null> {
  const { rows } = await sql<{ parameters: RuleParameters | null }>`
    SELECT CASE WHEN NOT ${awaitingSetting} THEN coalesce((
      SELECT s.parameters FROM decision.rule_setting s WHERE s.rule_code = r.code ORDER BY s.created_at DESC, s.id DESC LIMIT 1
    ), '{}') END AS parameters
    FROM decision.rule r WHERE r.code = ${code}`.execute(transaction);
  return rows[0]?.parameters ?? null;
}

/**
 * Ce que le moteur a vraiment vérifié : sans règle active, sans passage récent ou sans données, « aucune alerte » ne veut
 * rien dire. `staleMinutes` : au-delà, un passage réussi est trop ancien pour compter.
 */
export async function rulesChecked(
  transaction: TenantTransaction,
  reader: Reader,
  { staleMinutes }: { staleMinutes: number },
): Promise<Pick<HomeCardOf<'ALERTS'>, 'activeRules' | 'unchecked' | 'unjudged'> & { checkedAt: Date | null }> {
  const { rows: engine } = await sql<{ permissions: AlertDataPermission[]; unchecked: boolean; awaiting: boolean; insufficient: boolean; checkedAt: Date | null }>`
    SELECT r.permissions, u.status IS DISTINCT FROM 'OK' OR u.succeeded_at < statement_timestamp() - make_interval(mins => ${staleMinutes}) AS unchecked,
      ${awaitingLimits} AS awaiting, coalesce(u.insufficient, 0) > 0 AS insufficient, u.succeeded_at AS "checkedAt"
    FROM decision.rule r
    CROSS JOIN LATERAL (SELECT g.mode FROM decision.rule_setting g WHERE g.rule_code = r.code ORDER BY g.created_at DESC, g.id DESC LIMIT 1) g
    LEFT JOIN decision.rule_run u ON u.rule_code = r.code
    WHERE g.mode = 'ACTIVE' ORDER BY u.succeeded_at NULLS FIRST`.execute(transaction);
  // Comme au registre des exceptions : ce qui manque se compte sur toute l'entreprise, pour qui la lit en entier.
  const everywhere = await canEverywhere(reader, ['alert.read', ...new Set(engine.flatMap(({ permissions }) => permissions))]);
  return {
    activeRules: engine.length,
    unchecked: engine.filter(({ unchecked }) => unchecked).length,
    unjudged: everywhere || engine.length === 0 ? engine.filter(({ awaiting, insufficient }) => awaiting || insufficient).length : null,
    checkedAt: engine[0]?.checkedAt ?? null,
  };
}

/** Les règles et leurs réglages, avec les exceptions et les issues que la personne peut lire ; `null` : elles sont masquées. */
export async function listRules(transaction: TenantTransaction, reader: Reader): Promise<Omit<AlertRulesResponse, 'suggestedPolicy'>> {
  if (!(await reader.can('alert.read', null))) throw new AccessDenied();
  const canManage = await reader.can('alert_rule.manage', null);
  const { rows: policies } = await sql<NonNullable<AlertRulesResponse['policy']>>`
    SELECT p.critical_hours AS "criticalHours", p.high_days AS "highDays", p.medium_days AS "mediumDays",
      p.rest_days::integer[] AS "restDays", p.critical_budget AS "criticalBudget", p.created_at AS "setAt", w.display_name AS "setBy"
    FROM decision.alert_policy p
    LEFT JOIN iam.tenant_member_view w
      ON w.tenant_id = p.tenant_id AND w.membership_id = p.created_by AND w.status = 'ACTIVE'
    ORDER BY p.created_at DESC, p.id DESC LIMIT 1`.execute(transaction);
  const placed = sql`LEFT JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id`;
  const readable = readableRow(reader, 'alert.read', sql`coalesce(a.org_node_id, e.org_node_id)`, sql`a.permissions`);
  const { rows: found } = await sql<Dated<Listed> & { permissions: AlertDataPermission[] }>`
    SELECT r.code, v.version, r.domain, r.source, r.suggested_severity AS "suggestedSeverity", r.raises, r.permissions,
      coalesce(s.mode, 'OBSERVATION') AS mode, s.severity, coalesce(s.wait_days, 0) AS "waitDays",
      coalesce((SELECT json_agg(json_build_object('code', p.code, 'unit', p.unit, 'minimum', p.minimum::text,
          'maximum', p.maximum::text, 'choice', p.choice, 'value', s.parameters ->> p.code) ORDER BY p.position)
        FROM decision.rule_parameter p WHERE p.rule_code = r.code), '[]') AS parameters, ${awaitingLimits} AS awaiting,
      CASE WHEN s.responsible_id IS NOT NULL THEN
        json_build_object('membershipId', s.responsible_id, 'name', m.display_name) END AS responsible,
      CASE WHEN s.escalation_id IS NOT NULL THEN
        json_build_object('membershipId', s.escalation_id, 'name', e.display_name) END AS escalation,
      CASE WHEN s.id IS NOT NULL THEN json_build_object('at', s.created_at, 'name', w.display_name) END AS "setBy",
      (SELECT count(*)::integer FROM decision.rule_exception a ${placed}
        WHERE a.rule_code = r.code AND a.ended_at IS NULL AND ${readable}) AS "openExceptions",
      (SELECT json_build_object(
          'confirmed', count(*) FILTER (WHERE a.status = 'CLOSED' AND a.verdict = 'CONFIRMED'),
          'notConfirmed', count(*) FILTER (WHERE a.status = 'CLOSED' AND a.verdict = 'NOT_CONFIRMED'),
          'unknown', count(*) FILTER (WHERE a.status = 'CLOSED' AND a.verdict = 'UNKNOWN'),
          'open', count(*) FILTER (WHERE a.status <> 'CLOSED'))
        FROM decision.alert a ${placed} WHERE a.rule_code = r.code AND ${readable}) AS verdicts
    FROM decision.rule r
    CROSS JOIN LATERAL (
      SELECT * FROM decision.rule_version v WHERE v.rule_code = r.code ORDER BY v.version DESC LIMIT 1
    ) v
    -- La dernière ligne écrite vaut ; RLS borne au client.
    LEFT JOIN LATERAL (
      SELECT * FROM decision.rule_setting s WHERE s.rule_code = r.code ORDER BY s.created_at DESC, s.id DESC LIMIT 1
    ) s ON true
    LEFT JOIN iam.tenant_member_view m ON m.tenant_id = s.tenant_id AND m.membership_id = s.responsible_id AND m.status = 'ACTIVE'
    LEFT JOIN iam.tenant_member_view e ON e.tenant_id = s.tenant_id AND e.membership_id = s.escalation_id AND e.status = 'ACTIVE'
    LEFT JOIN iam.tenant_member_view w ON w.tenant_id = s.tenant_id AND w.membership_id = s.created_by AND w.status = 'ACTIVE'
    ORDER BY r.position`.execute(transaction);
  // Zéro voudrait dire « aucune » : sans droit sur les données de la règle, le compte se dit masqué.
  const rules: Listed[] = [];
  for (const { permissions, ...rule } of found) {
    rules.push((await canEverywhere(reader, permissions)) ? rule : { ...rule, openExceptions: null, verdicts: null });
  }
  const { rows: members } = canManage
    ? await sql<{ membershipId: MembershipId; name: string }>`
        SELECT m.membership_id AS "membershipId", m.display_name AS name FROM iam.tenant_member_view m
        WHERE m.status = 'ACTIVE' ORDER BY m.display_name, m.membership_id`.execute(transaction)
    : { rows: [] };
  await recordProcessing(transaction, {
    operation: 'READ',
    purpose: 'alert_administration',
    subjectType: 'membership',
    subjectIds: members.map(({ membershipId }) => membershipId),
  });
  return { currency: await tenantCurrency(transaction), policy: policies[0] ?? null, rules, canManage, members };
}

/** Confirme les délais, les jours de repos et le budget d'alertes critiques. Les anciens réglages restent. */
export async function setAlertPolicy(transaction: TenantTransaction, caller: Caller, policy: AlertPolicy): Promise<void> {
  if (!(await caller.can('alert_rule.manage', null))) throw new AccessDenied();
  await translated(() =>
    transaction
      .insertInto('decision.alert_policy')
      .values({
        tenant_id: activeTenant,
        critical_hours: policy.criticalHours,
        high_days: policy.highDays,
        medium_days: policy.mediumDays,
        rest_days: policy.restDays,
        critical_budget: policy.criticalBudget,
        created_by: caller.membershipId,
      })
      .execute(),
  );
}

export interface RuleChoice {
  mode: 'OBSERVATION' | 'ACTIVE';
  severity: AlertSeverity | null;
  waitDays: number;
  responsibleId: MembershipId | null;
  escalationId: MembershipId | null;
  /** Toutes les valeurs de la règle : une absente est retirée. */
  parameters: RuleParameters;
}

/** Une règle vaut partout : celle à qui ses alertes remontent doit pouvoir les lire dans chaque entité du client. */
async function checkEscalation(transaction: TenantTransaction, caller: Caller, code: EngineRuleCode, id: MembershipId): Promise<void> {
  const { permissions } = await transaction
    .selectFrom('decision.rule')
    .select('permissions')
    .where('code', '=', code)
    .executeTakeFirstOrThrow();
  const { rows: roots } = await sql<{ id: OrgNodeId }>`
    SELECT n.id FROM org.org_node n WHERE n.parent_id IS NULL AND (n.valid_to IS NULL OR n.valid_to > statement_timestamp())`.execute(transaction);
  for (const root of roots) {
    const able = await caller.membersWith(['alert.read', ...(permissions as AlertDataPermission[])], root.id);
    if (!able.includes(id)) refuse('decision.rule_escalation');
  }
}

/** Règle une règle du moteur. Le changement vaut pour les alertes à venir, pas pour celles déjà levées. */
export async function setRule(
  transaction: TenantTransaction,
  caller: Caller,
  code: EngineRuleCode,
  { mode, severity, waitDays, responsibleId, escalationId, parameters }: RuleChoice,
): Promise<void> {
  if (!(await caller.can('alert_rule.manage', null))) throw new AccessDenied();
  if (escalationId !== null) await checkEscalation(transaction, caller, code, escalationId);
  await translated(() =>
    transaction
      .insertInto('decision.rule_setting')
      .values({
        tenant_id: activeTenant,
        rule_code: code,
        mode,
        severity,
        responsible_id: responsibleId,
        escalation_id: escalationId,
        wait_days: waitDays,
        parameters: JSON.stringify(parameters),
        created_by: caller.membershipId,
      })
      .execute(),
  );
}
