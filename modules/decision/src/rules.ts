// Catalogue des règles et leurs réglages par client (§14.8, ARB-57). Une règle commence en observation : elle remplit
// le registre des exceptions. Elle n'alerte qu'une fois sa gravité et son responsable confirmés par une personne.
import type { AlertPolicy, AlertRulesResponse, AlertSeverity, EngineRuleCode } from '@nexttransit/contracts';
import { activeTenant, recordProcessing, sql, type TenantTransaction } from '@nexttransit/database';
import { AccessDenied, type MembershipId } from '@nexttransit/domain';
import { translated, type Caller, type Reader } from './caller.js';

type Listed = AlertRulesResponse['rules'][number];
type Dated<T> = Omit<T, 'setBy'> & { setBy: { at: string; name: string | null } | null };

/** Les règles et leurs réglages, avec le nombre d'exceptions et d'issues de tout le client. */
export async function listRules(transaction: TenantTransaction, reader: Reader): Promise<AlertRulesResponse> {
  if (!(await reader.can('alert.read', null))) throw new AccessDenied();
  const canManage = await reader.can('alert_rule.manage', null);
  const { rows: policies } = await sql<NonNullable<AlertRulesResponse['policy']>>`
    SELECT p.critical_hours AS "criticalHours", p.high_days AS "highDays", p.medium_days AS "mediumDays",
      p.rest_days::integer[] AS "restDays", p.critical_budget AS "criticalBudget", p.created_at AS "setAt", w.display_name AS "setBy"
    FROM decision.alert_policy p
    LEFT JOIN iam.tenant_member_view w
      ON w.tenant_id = p.tenant_id AND w.membership_id = p.created_by AND w.status = 'ACTIVE'
    ORDER BY p.created_at DESC, p.id DESC LIMIT 1`.execute(transaction);
  const { rows: rules } = await sql<Dated<Listed>>`
    SELECT r.code, v.version, r.domain, r.source, r.suggested_severity AS "suggestedSeverity", r.raises,
      coalesce(s.mode, 'OBSERVATION') AS mode, s.severity, coalesce(s.wait_days, 0) AS "waitDays",
      CASE WHEN s.responsible_id IS NOT NULL THEN
        json_build_object('membershipId', s.responsible_id, 'name', m.display_name) END AS responsible,
      CASE WHEN s.escalation_id IS NOT NULL THEN
        json_build_object('membershipId', s.escalation_id, 'name', e.display_name) END AS escalation,
      CASE WHEN s.id IS NOT NULL THEN json_build_object('at', s.created_at, 'name', w.display_name) END AS "setBy",
      (SELECT count(*)::integer FROM decision.rule_exception x WHERE x.rule_code = r.code AND x.ended_at IS NULL) AS "openExceptions",
      (SELECT json_build_object(
          'confirmed', count(*) FILTER (WHERE a.status = 'CLOSED' AND a.verdict = 'CONFIRMED'),
          'notConfirmed', count(*) FILTER (WHERE a.status = 'CLOSED' AND a.verdict = 'NOT_CONFIRMED'),
          'unknown', count(*) FILTER (WHERE a.status = 'CLOSED' AND a.verdict = 'UNKNOWN'),
          'open', count(*) FILTER (WHERE a.status <> 'CLOSED'))
        FROM decision.alert a WHERE a.rule_code = r.code) AS verdicts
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
  return { policy: policies[0] ?? null, rules, canManage, members };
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
}

/** Règle une règle du moteur. Le changement vaut pour les alertes à venir, pas pour celles déjà levées. */
export async function setRule(
  transaction: TenantTransaction,
  caller: Caller,
  code: EngineRuleCode,
  { mode, severity, waitDays, responsibleId, escalationId }: RuleChoice,
): Promise<void> {
  if (!(await caller.can('alert_rule.manage', null))) throw new AccessDenied();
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
        created_by: caller.membershipId,
      })
      .execute(),
  );
}
