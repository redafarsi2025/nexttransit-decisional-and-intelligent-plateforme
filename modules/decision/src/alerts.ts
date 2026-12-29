// Les alertes (§14.8, §14.11, annexe J) : un fait à vérifier, une personne qui en répond, un délai, une suite. Une liste
// pour tous les domaines. La base tient les gestes et leur historique ; le module contrôle les droits et traduit les
// refus. Lire une alerte demande `alert.read` et les droits de ses données, sur le lieu de son sujet.
import {
  textLimits,
  alertDataPermissions,
  observationRule,
  type alertScopes,
  type AlertDataPermission,
  type AlertDomain,
  type AlertOutcome,
  type AlertResponse,
  type AlertSeverity,
  type AlertsResponse,
  type AlertStatus,
  type AlertSummary,
  type AlertVerdict,
  type HomeCardOf,
} from '@nexttransit/contracts';
import { activeTenant, recordProcessing, sql, type RawBuilder, type TenantTransaction } from '@nexttransit/database';
import { AccessDenied, type AlertId, type AssetId, type ContractId, type MembershipId, type OrgNodeId } from '@nexttransit/domain';
import { refuse, translated, type AlertPermission, type Caller, type Reader } from './caller.js';
import { recordDecisionEvent } from './outbox.js';
import { contractTarget, targetAt, targetOf } from './places.js';
import { paragraph, reason, textLine } from './values.js';

/** Une permission inconnue de ce code ferme la ligne : personne ne la lit tant qu'il ne sait pas la vérifier. */
export function readableRow(
  reader: Reader,
  permission: AlertPermission,
  place: RawBuilder<unknown>,
  needed: RawBuilder<unknown>,
): RawBuilder<boolean> {
  const checks = alertDataPermissions.map(
    (one) => sql`(NOT ${one}::text = ANY (${needed}) OR ${place} IN ${reader.visibleNodes(one)})`,
  );
  return sql<boolean>`(${place} IN ${reader.visibleNodes(permission)} AND ${needed} <@ ${[...alertDataPermissions]}::text[]
    AND ${sql.join(checks, sql` AND `)})`;
}

const placeOf = sql`coalesce(a.org_node_id, e.org_node_id)`;
const severityOrder = sql`array_position(ARRAY['CRITICAL', 'HIGH', 'MEDIUM', 'INFO'], a.severity)`;
const isOverdue = sql`(a.status IN ('RAISED', 'ACKNOWLEDGED') AND a.due_at IS NOT NULL AND a.due_at <= statement_timestamp())`;

/** Ce que vise une ligne « a » du registre ou des alertes : sa fiche si elle en a une, sinon son lieu. */
export const subjectJoins = sql`
  LEFT JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
  JOIN org.org_node n ON n.tenant_id = a.tenant_id AND n.id = coalesce(a.org_node_id, e.org_node_id)
  LEFT JOIN assets.asset s ON s.tenant_id = a.tenant_id AND s.entity_id = a.entity_id
  LEFT JOIN commercial.contract k ON k.tenant_id = a.tenant_id AND k.entity_id = a.entity_id`;
export const subjectJson = sql`json_build_object(
  'kind', CASE WHEN s.id IS NOT NULL THEN 'ASSET' WHEN k.id IS NOT NULL THEN 'CONTRACT' WHEN e.id IS NOT NULL THEN 'ENTITY' ELSE 'NODE' END,
  'id', coalesce(s.id, k.id, e.id, n.id), 'label', coalesce(s.internal_code, k.code, e.label, n.name), 'place', n.name, 'nodeId', n.id)`;
export const windowJson = sql`json_build_object('from', to_char(a.window_from, 'YYYY-MM-DD'), 'to', to_char(a.window_to, 'YYYY-MM-DD'))`;
const memberJson = (column: RawBuilder<unknown>) => sql`CASE WHEN ${column} IS NOT NULL THEN json_build_object('membershipId', ${column},
  'name', (SELECT m.display_name FROM iam.tenant_member_view m WHERE m.membership_id = ${column} AND m.status = 'ACTIVE')) END`;
export { memberJson };

const summaryColumns = (reader: Reader) => sql`
  a.id, a.number, a.rule_code AS "ruleCode", a.domain, a.severity, a.status, ${subjectJson} AS subject,
  CASE WHEN a.record_id IS NOT NULL THEN json_build_object('type', a.record_type, 'id', a.record_id, 'label', a.label) END AS record,
  CASE WHEN a.exception_id IS NOT NULL THEN a.facts END AS facts, a.statement, ${windowJson} AS "window",
  ${memberJson(sql`a.owner_id`)} AS owner, a.owner_id IS NOT DISTINCT FROM ${reader.self} AND a.owner_id IS NOT NULL AS mine,
  a.due_at AS "dueAt", ${isOverdue} AS overdue, a.escalated_at IS NOT NULL AS escalated, a.snoozed_until AS "snoozedUntil",
  a.cleared_at AS "clearedAt", (SELECT x.ended_at FROM decision.rule_exception x WHERE x.tenant_id = a.tenant_id
    AND x.id = a.exception_id AND x.end_reason = 'NO_LONGER_CHECKED') AS "uncheckedAt", a.recurrences, a.raised_at AS "raisedAt", a.verdict, a.outcome,
  (SELECT json_build_object('id', c.id, 'number', c.number) FROM decision.control_case c
    WHERE c.tenant_id = a.tenant_id AND c.origin_alert_id = a.id AND c.status IN ('OPEN', 'PREPARED', 'ABSTAINED')
      AND ${placeOf} IN ${reader.visibleNodes('decision_case.read')}) AS "openCase"`;

type Row<T> = { [K in keyof T]: Extract<T[K], null> extends never ? T[K] : T[K] };
/** Les instants sortent en objets Date ; l'API les écrit en ISO. */
type AlertRow = Row<AlertSummary>;

export interface AlertFilter {
  scope: (typeof alertScopes)[number];
  state: 'open' | 'closed';
  domain?: AlertDomain | undefined;
  severity?: AlertSeverity | undefined;
  page: number;
  size: number;
}

/** Celles dont la personne répond, et celles qui lui ont été remontées, délai passé. */
const followedBy = (reader: Reader) =>
  sql<boolean>`(a.owner_id = ${reader.self} OR (a.escalated_at IS NOT NULL AND a.escalation_id = ${reader.self}))`;
/** Celles qui attendent un geste de la personne : à suivre par elle, ou sans responsable, là où elle a le droit de les traiter. */
const awaited = (reader: Reader) => sql<boolean>`(a.status IN ('RAISED', 'ACKNOWLEDGED')
  AND coalesce(${followedBy(reader)} OR a.owner_id IS NULL, false) AND ${readableRow(reader, 'alert.treat', placeOf, sql`a.permissions`)})`;
const byUrgency = sql`${severityOrder}, a.due_at NULLS LAST, a.id`;

/** Lieux où les alertes critiques que la personne lit dépassent le budget que le client a confirmé (S-19). */
export async function alertTriage(transaction: TenantTransaction, reader: Reader): Promise<AlertsResponse['triage']> {
  const { rows } = await sql<AlertsResponse['triage'][number]>`
    SELECT n.name AS place, count(*)::integer AS critical, p.critical_budget AS budget
    FROM decision.alert a ${subjectJoins}
    CROSS JOIN (SELECT p.critical_budget FROM decision.alert_policy p ORDER BY p.created_at DESC, p.id DESC LIMIT 1) p
    WHERE ${readableRow(reader, 'alert.read', placeOf, sql`a.permissions`)} AND a.status <> 'CLOSED' AND a.severity = 'CRITICAL'
    GROUP BY n.id, n.name, p.critical_budget HAVING count(*) > p.critical_budget ORDER BY 2 DESC, 1`.execute(transaction);
  return rows;
}

type AwaitedAlert = Omit<HomeCardOf<'ALERTS'>['lines'][number], 'dueAt'> & { dueAt: Date | null };

/** Les alertes qui attendent la personne (`listAlerts`, portée `waiting`), sans aucun nom. */
export async function awaitedAlerts(
  transaction: TenantTransaction,
  reader: Reader,
  { limit }: { limit: number },
): Promise<Pick<HomeCardOf<'ALERTS'>, 'waiting' | 'critical'> & { lines: AwaitedAlert[] }> {
  const waiting = sql`${readableRow(reader, 'alert.read', placeOf, sql`a.permissions`)} AND ${awaited(reader)}`;
  const { rows: lines } = await sql<AwaitedAlert>`
    SELECT a.id, a.number, a.rule_code AS "ruleCode", a.domain, a.severity, coalesce(s.internal_code, k.code, e.label, n.name) AS subject,
      n.name AS place, a.statement, a.due_at AS "dueAt", ${isOverdue} AS overdue, coalesce(${followedBy(reader)}, false) AS mine
    FROM decision.alert a ${subjectJoins} WHERE ${waiting} ORDER BY ${byUrgency} LIMIT ${limit}`.execute(transaction);
  const { rows: counts } = await sql<{ waiting: number; critical: number }>`
    SELECT count(*)::integer AS waiting, (count(*) FILTER (WHERE a.severity = 'CRITICAL'))::integer AS critical
    FROM decision.alert a LEFT JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    WHERE ${waiting}`.execute(transaction);
  return { ...(counts[0] ?? { waiting: 0, critical: 0 }), lines };
}

/**
 * Les alertes que la personne peut lire. Ouvertes : sans responsable d'abord, puis la plus grave, puis la plus urgente.
 * « À suivre par moi » : `followedBy` ; « en attente de moi » : `awaited`, la plus grave d'abord.
 */
export async function listAlerts(
  transaction: TenantTransaction,
  reader: Reader,
  { scope, state, domain, severity, page, size }: AlertFilter,
): Promise<AlertsResponse> {
  const readable = readableRow(reader, 'alert.read', placeOf, sql`a.permissions`);
  const mine = followedBy(reader);
  const chosen = { all: sql`true`, mine, waiting: awaited(reader) }[scope];
  const { rows } = await sql<AlertRow>`
    SELECT ${summaryColumns(reader)} FROM decision.alert a ${subjectJoins}
    WHERE ${readable} AND (a.status = 'CLOSED') = ${state === 'closed'}
      AND ${chosen}
      AND (${domain ?? null}::text IS NULL OR a.domain = ${domain ?? null})
      AND (${severity ?? null}::text IS NULL OR a.severity = ${severity ?? null})
    ORDER BY ${
      state === 'closed'
        ? sql`a.closed_at DESC, a.id DESC`
        : scope === 'waiting'
          ? byUrgency
          : sql`a.status = 'SNOOZED', a.owner_id IS NOT NULL, ${byUrgency}`
    }
    LIMIT ${size + 1} OFFSET ${(page - 1) * size}`.execute(transaction);
  const { rows: counts } = await sql<AlertsResponse['open']>`
    SELECT count(*)::integer AS total, (count(*) FILTER (WHERE ${mine}))::integer AS mine,
      (count(*) FILTER (WHERE a.owner_id IS NULL))::integer AS unowned, (count(*) FILTER (WHERE ${isOverdue}))::integer AS overdue,
      (count(*) FILTER (WHERE a.severity = 'CRITICAL'))::integer AS critical
    FROM decision.alert a LEFT JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    WHERE ${readable} AND a.status <> 'CLOSED'`.execute(transaction);
  await namesRead(transaction, reader, rows.flatMap(({ owner }) => (owner === null ? [] : [owner.membershipId])));
  const { rows: treats } = await sql<{ somewhere: boolean }>`SELECT EXISTS ${reader.visibleNodes('alert.treat')} AS somewhere`.execute(transaction);
  return {
    items: rows.slice(0, size),
    page,
    truncated: rows.length > size,
    open: counts[0] ?? { total: 0, mine: 0, unowned: 0, overdue: 0, critical: 0 },
    triage: await alertTriage(transaction, reader),
    canObserve: reader.self !== null && treats[0]?.somewhere === true,
  };
}

/** Pour chaque lieu, le nombre d'alertes ouvertes que la personne peut lire. Un lieu absent n'en a aucune à lire. */
export async function openAlertCounts(
  transaction: TenantTransaction,
  reader: Reader,
): Promise<Map<OrgNodeId, { open: number; critical: number }>> {
  const { rows } = await sql<{ place: OrgNodeId; open: number; critical: number }>`
    SELECT ${placeOf} AS place, count(*)::integer AS open, (count(*) FILTER (WHERE a.severity = 'CRITICAL'))::integer AS critical
    FROM decision.alert a LEFT JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    WHERE a.status <> 'CLOSED' AND ${readableRow(reader, 'alert.read', placeOf, sql`a.permissions`)}
    GROUP BY 1`.execute(transaction);
  return new Map(rows.map(({ place, open, critical }) => [place, { open, critical }]));
}

interface AlertAt {
  id: AlertId;
  number: number;
  severity: AlertSeverity;
  /** L'équipement visé ; `null` : l'alerte vise le lieu, un contrat ou un chantier. */
  assetId: AssetId | null;
  label: string;
}
/** Les alertes ouvertes d'un lieu, la plus grave d'abord. */
export async function openAlertsAt(
  transaction: TenantTransaction,
  reader: Reader,
  place: OrgNodeId,
  { limit }: { limit: number },
): Promise<{ items: AlertAt[]; truncated: boolean }> {
  const { rows } = await sql<AlertAt>`
    SELECT a.id, a.number, a.severity, s.id AS "assetId", coalesce(s.internal_code, k.code, e.label, n.name) AS label
    FROM decision.alert a ${subjectJoins}
    WHERE a.status <> 'CLOSED' AND n.id = ${place} AND ${readableRow(reader, 'alert.read', placeOf, sql`a.permissions`)}
    ORDER BY ${severityOrder}, a.id LIMIT ${limit + 1}`.execute(transaction);
  return { items: rows.slice(0, limit), truncated: rows.length > limit };
}

/** Des noms affichés : la consultation s'inscrit au carnet (loi 18-07), sauf celle de son propre nom. */
export async function namesRead(transaction: TenantTransaction, reader: Reader, ids: readonly MembershipId[]): Promise<void> {
  await recordProcessing(transaction, {
    operation: 'READ',
    purpose: 'alert_follow_up',
    subjectType: 'membership',
    subjectIds: [...new Set(ids)].filter((one) => one !== reader.self),
  });
}

/** Les alertes de cette liste que la personne peut lire. */
export async function readableAlerts(transaction: TenantTransaction, reader: Reader, ids: readonly AlertId[]): Promise<Set<AlertId>> {
  if (ids.length === 0) return new Set();
  const { rows } = await sql<{ id: AlertId }>`
    SELECT a.id FROM decision.alert a LEFT JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    WHERE a.id = ANY (${[...ids]}::uuid[]) AND ${readableRow(reader, 'alert.read', placeOf, sql`a.permissions`)}`.execute(transaction);
  return new Set(rows.map(({ id }) => id));
}

/** Une alerte, son historique et celles que la base en a rapprochées. Qui a agi est inscrit au carnet (loi 18-07). */
export async function readAlert(transaction: TenantTransaction, reader: Reader, id: AlertId): Promise<AlertResponse> {
  const readable = readableRow(reader, 'alert.read', placeOf, sql`a.permissions`);
  const { rows } = await sql<
    AlertRow & Pick<AlertResponse, 'ruleVersion' | 'version' | 'factsNow' | 'checkedAt' | 'raisedBy' | 'escalation' | 'corroborated'> & {
        permissions: AlertDataPermission[];
      }
  >`
    SELECT ${summaryColumns(reader)}, a.rule_version AS "ruleVersion", a.version, a.permissions,
      CASE WHEN x.facts IS DISTINCT FROM a.facts AND x.ended_at IS NULL THEN x.facts END AS "factsNow",
      (SELECT r.succeeded_at FROM decision.rule_run r WHERE r.tenant_id = a.tenant_id AND r.rule_code = a.rule_code
        AND a.exception_id IS NOT NULL) AS "checkedAt",
      ${memberJson(sql`a.raised_by`)} AS "raisedBy", ${memberJson(sql`a.escalation_id`)} AS escalation,
      a.verdict IS NOT DISTINCT FROM 'CONFIRMED' AND a.verified_by IS DISTINCT FROM a.raised_by AS corroborated
    FROM decision.alert a ${subjectJoins}
    LEFT JOIN decision.rule_exception x ON x.tenant_id = a.tenant_id AND x.id = a.exception_id
    WHERE a.id = ${id} AND ${readable}`.execute(transaction);
  const [row] = rows;
  if (!row) throw new AccessDenied();
  const { permissions, ...alert } = row;
  const { rows: history } = await sql<AlertResponse['history'][number]>`
    SELECT h.kind, h.at, ${memberJson(sql`h.actor_id`)} AS by, ${memberJson(sql`h.owner_id`)} AS owner, h.until, h.verdict, h.outcome, h.note
    FROM decision.alert_event h WHERE h.alert_id = ${id} ORDER BY h.id`.execute(transaction);
  const { rows: related } = await sql<AlertRow & { reason: AlertResponse['related'][number]['reason'] }>`
    SELECT ${summaryColumns(reader)}, l.reason FROM decision.alert_link l
    JOIN decision.alert a ON a.tenant_id = l.tenant_id AND a.id = CASE WHEN l.alert_id = ${id} THEN l.related_id ELSE l.alert_id END
    ${subjectJoins}
    WHERE ${id} IN (l.alert_id, l.related_id) AND ${readable}
    ORDER BY a.status = 'CLOSED', ${severityOrder}, a.id`.execute(transaction);
  const place = alert.subject.nodeId;
  const may = await Promise.all(
    (['alert.treat', 'decision_case.prepare'] as const).map(async (permission) => reader.self !== null && (await reader.can(permission, place))),
  );
  const pending = alert.status !== 'CLOSED';
  const canTreat = may[0] === true && pending;
  const able = canTreat ? await reader.membersWith(['alert.read', 'alert.treat', ...permissions], place) : [];
  const { rows: owners } = await sql<{ membershipId: MembershipId; name: string }>`
    SELECT m.membership_id AS "membershipId", m.display_name AS name FROM iam.tenant_member_view m
    WHERE m.membership_id = ANY (${able}::uuid[]) AND m.status = 'ACTIVE' ORDER BY m.display_name, m.membership_id`.execute(transaction);
  const seen = [alert.owner, alert.raisedBy, alert.escalation, ...history.flatMap(({ by, owner }) => [by, owner]), ...owners];
  await namesRead(transaction, reader, seen.flatMap((one) => (one === null ? [] : [one.membershipId])));
  return {
    ...alert,
    history,
    related: related.map(({ reason: why, ...one }) => ({ reason: why, alert: one })),
    canTreat,
    canDecide: may[1] === true && pending && alert.openCase === null,
    owners,
  };
}

export interface NewObservation {
  subject: { kind: 'ASSET'; id: AssetId } | { kind: 'CONTRACT'; id: ContractId } | { kind: 'NODE'; id: OrgNodeId };
  domain: AlertDomain;
  severity: AlertSeverity;
  statement: string;
  /** Jour du constat, au calendrier du client. */
  observedOn: string;
}

/** Le constat d'une personne : elle en répond tant qu'elle ne le confie pas à une autre. */
export async function observe(
  transaction: TenantTransaction,
  caller: Caller,
  { subject, domain, severity, statement, observedOn }: NewObservation,
): Promise<{ alertId: AlertId; number: number }> {
  const target = await (subject.kind === 'ASSET'
    ? targetOf(transaction, subject.id)
    : subject.kind === 'CONTRACT'
      ? contractTarget(transaction, subject.id)
      : targetAt(transaction, subject.id));
  // Même réponse pour un sujet interdit et un sujet inexistant.
  const needed = { ASSET: ['asset.read'], CONTRACT: ['contract.read'], NODE: [] } as const;
  for (const permission of ['alert.treat', ...needed[subject.kind]] as const) {
    if (!(await caller.can(permission, target.site))) throw new AccessDenied();
  }
  const row = await translated(() =>
    transaction
      .insertInto('decision.alert')
      .values({
        tenant_id: activeTenant,
        rule_code: observationRule,
        domain,
        severity,
        entity_id: target.entityId,
        org_node_id: target.entityId === null ? target.site : null,
        statement: paragraph(statement, textLimits.observation),
        window_from: observedOn,
        window_to: null,
        owner_id: caller.membershipId,
        raised_by: caller.membershipId,
      })
      .returning(['id', 'number', 'rule_version', 'due_at', 'raised_at'])
      .executeTakeFirstOrThrow(),
  );
  await recordDecisionEvent(transaction, caller, {
    type: 'AlertRaised',
    aggregateType: 'alert',
    aggregateId: row.id,
    affairId: row.id,
    payload: {
      number: row.number,
      ruleCode: observationRule,
      ruleVersion: row.rule_version,
      severity,
      domain,
      recordType: null,
      recordId: null,
      ownerMembershipId: caller.membershipId,
      dueAt: row.due_at?.toISOString() ?? null,
    },
    occurredAt: row.raised_at,
    target,
  });
  return { alertId: row.id, number: row.number };
}

export type AlertGesture =
  | { action: 'ACKNOWLEDGE' }
  | { action: 'ASSIGN'; ownerId: MembershipId }
  | { action: 'SNOOZE'; until: Date; note: string }
  | { action: 'RESUME' }
  | { action: 'VERIFY'; verdict: AlertVerdict; note: string | null }
  | { action: 'CLOSE'; outcome: AlertOutcome; verdict: AlertVerdict; note: string | null };

/** L'alerte, verrouillée ; refus d'accès sans `alert.treat` et les droits de ses données sur son lieu. */
async function forTreatment(transaction: TenantTransaction, caller: Caller, id: AlertId) {
  const { rows } = await sql<{ place: OrgNodeId; permissions: AlertDataPermission[]; ruleCode: string; status: AlertStatus }>`
    SELECT ${placeOf} AS place, a.permissions, a.rule_code AS "ruleCode", a.status
    FROM decision.alert a LEFT JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    WHERE a.id = ${id} AND ${readableRow(caller, 'alert.treat', placeOf, sql`a.permissions`)}
    FOR NO KEY UPDATE OF a`.execute(transaction);
  if (!rows[0]) throw new AccessDenied();
  return rows[0];
}

/** Un geste sur une alerte ouverte : la prendre, la confier, la reporter, la reprendre, dire si le fait est vrai, la fermer. */
export async function treatAlert(transaction: TenantTransaction, caller: Caller, id: AlertId, gesture: AlertGesture): Promise<void> {
  const { place, permissions, ruleCode, status } = await forTreatment(transaction, caller, id);
  // Reprendre ne vaut que pour un report : sinon, ce serait une prise en charge sans responsable.
  if (gesture.action === 'RESUME' && status !== 'SNOOZED') refuse(status === 'CLOSED' ? 'decision.alert_closed' : 'decision.alert_transition');
  if (gesture.action === 'ASSIGN') {
    const able = await caller.membersWith(['alert.read', 'alert.treat', ...permissions], place);
    if (!able.includes(gesture.ownerId)) refuse('decision.alert_owner');
  }
  const change = () => {
    switch (gesture.action) {
      case 'ACKNOWLEDGE':
        // Prendre en charge une alerte sans responsable, c'est en répondre.
        return { status: 'ACKNOWLEDGED' as const, owner_id: sql<MembershipId>`coalesce(owner_id, ${caller.membershipId})` };
      case 'RESUME':
        return { status: 'ACKNOWLEDGED' as const };
      case 'ASSIGN':
        return { owner_id: gesture.ownerId };
      case 'SNOOZE':
        return { status: 'SNOOZED' as const, snoozed_until: gesture.until, note: textLine(gesture.note) };
      case 'VERIFY':
        return { verdict: gesture.verdict, verified_by: caller.membershipId, note: reason(gesture.note) };
      case 'CLOSE':
        return { status: 'CLOSED' as const, verdict: gesture.verdict, outcome: gesture.outcome, note: reason(gesture.note) };
    }
  };
  const row = await translated(() =>
    transaction
      .updateTable('decision.alert')
      .set({ ...change(), changed_by: caller.membershipId })
      .where('id', '=', id)
      .returning(['version', 'closed_at'])
      .executeTakeFirstOrThrow(),
  );
  if (gesture.action !== 'CLOSE' || row.closed_at === null) return;
  await recordProcessing(transaction, {
    operation: 'COLLECT',
    purpose: 'alert_follow_up',
    subjectType: 'membership',
    subjectIds: [caller.membershipId],
  });
  await recordDecisionEvent(transaction, caller, {
    type: 'AlertClosed',
    aggregateType: 'alert',
    aggregateId: id,
    affairId: id,
    version: row.version,
    payload: { ruleCode, outcome: gesture.outcome, verdict: gesture.verdict, closedBy: caller.membershipId },
    occurredAt: row.closed_at,
    target: await targetAt(transaction, place),
  });
}
