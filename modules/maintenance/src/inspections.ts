// Inspections mesurées (§21, ARB-34, S-FL-07, S-FL-19 ; mission 3.6) : une personne mesure à la main, la base compare à la
// limite en vigueur et garde le jugement du jour. Une mesure ne se réécrit pas : fausse, elle s'écarte avec son motif, et la
// valeur juste s'écrit à côté. La tendance d'usure (3.20) lira ces mesures, sans celles qui sont écartées.
import { judgedKey, type EngineRuleCode, type RuleFinding, type RuleReport } from '@nexttransit/contracts';
import { activeTenant, sql, tenantToday, type InspectionVerdict, type TenantTransaction } from '@nexttransit/database';
import {
  AccessDenied,
  type AssetId,
  type InspectionId,
  type InspectionMeasurementId,
  type MeasurementPointId,
  type MembershipId,
  type OperationalEntityId,
  type OrgNodeId,
} from '@nexttransit/domain';
import { randomUUID } from 'node:crypto';
import { refuse, translated, type Caller, type MaintenanceRefusal, type Reader } from './caller.js';
import { exactValue, limitsOf, recordAuthors, type Limits, type MeasurementPoint } from './measurement-points.js';
import { recordMaintenanceEvent } from './outbox.js';
import { targetOf } from './places.js';
import { pastInstant, reason } from './values.js';

const refusals: Record<string, MaintenanceRefusal> = {
  inspection_asset_retired: 'maintenance.asset_retired',
  inspection_future: 'maintenance.date_future',
  inspection_inspected_at_check: 'maintenance.date_invalid',
  measurement_point_retired: 'maintenance.point_retired',
  measurement_point_other_class: 'maintenance.point_other_class',
  // Un point absent chez ce client ne se distingue pas d'un point d'une autre classe.
  inspection_measurement_point_fkey: 'maintenance.point_other_class',
  inspection_measurement_kept_key: 'maintenance.value_invalid',
  inspection_measurement_discarded: 'maintenance.measurement_discarded',
};

export interface NewInspection {
  assetId: AssetId;
  inspectedAt: Date;
  note: string | null;
  measurements: readonly { pointId: MeasurementPointId; value: string }[];
}
export interface JudgedMeasurement {
  id: InspectionMeasurementId;
  pointId: MeasurementPointId;
  verdict: InspectionVerdict;
}

/** Enregistre une inspection et ses mesures en une fois (`inspection.record`). Le compteur se relève dans le module Actifs. */
export async function recordInspection(
  transaction: TenantTransaction,
  caller: Caller,
  { assetId, inspectedAt, note, measurements }: NewInspection,
): Promise<{ inspectionId: InspectionId; measurements: JudgedMeasurement[] }> {
  const target = await targetOf(transaction, assetId);
  if (!(await caller.can('inspection.record', target.site))) throw new AccessDenied();
  if (target.lifecycle === 'RETIRED') refuse('maintenance.asset_retired');
  if (measurements.length === 0) refuse('maintenance.inspection_empty');
  const at = pastInstant(inspectedAt);
  const values = measurements.map(({ pointId, value }) => ({ pointId, value: exactValue(value, 'maintenance.value_invalid') }));
  const { inspectionId, judged } = await translated(async () => {
    const inspection = await transaction
      .insertInto('maintenance.inspection')
      .values({ tenant_id: activeTenant, asset_id: target.id, inspected_at: at, note: reason(note), recorded_by: caller.membershipId })
      .returning('id')
      .executeTakeFirstOrThrow();
    const rows = await transaction
      .insertInto('maintenance.inspection_measurement')
      .values(
        values.map(({ pointId, value }) => ({
          tenant_id: activeTenant,
          inspection_id: inspection.id,
          asset_id: target.id,
          point_id: pointId,
          value,
          replaces_id: null,
          recorded_by: caller.membershipId,
        })),
      )
      .returning(['id', 'point_id', 'value', 'verdict'])
      .execute();
    return { inspectionId: inspection.id, judged: rows };
  }, refusals);
  const points = await transaction
    .selectFrom('maintenance.measurement_point')
    .select(['id', 'system_code', 'unit_code'])
    .where('id', 'in', judged.map(({ point_id }) => point_id))
    .execute();
  const byId = new Map(points.map((point) => [point.id, point]));
  await recordMaintenanceEvent(transaction, {
    type: 'InspectionCompleted',
    aggregateType: 'inspection',
    aggregateId: inspectionId,
    aggregateVersion: 1,
    payload: {
      assetId: target.id,
      inspectedAt: at.toISOString(),
      measurements: judged.flatMap(({ id, point_id, value, verdict }) => {
        const point = byId.get(point_id);
        return point
          ? [{ measurementId: id, pointId: point_id, systemCode: point.system_code, unitCode: point.unit_code, value, verdict }]
          : [];
      }),
    },
    occurredAt: at,
    actor: caller.userId,
    target,
    channel: caller.channel,
    correlationId: randomUUID(),
  });
  return { inspectionId, measurements: judged.map(({ id, point_id, verdict }) => ({ id, pointId: point_id, verdict })) };
}

/**
 * Écarte une mesure fausse, avec son motif : elle reste lisible et ne compte plus. Son auteur l'écarte ; celle d'un autre
 * demande `inspection_limit.manage`. `value` : la valeur juste, jugée avec la limite du jour de la mesure.
 */
export async function discardMeasurement(
  transaction: TenantTransaction,
  caller: Caller,
  { measurementId, reason: text, value }: { measurementId: InspectionMeasurementId; reason: string; value: string | null },
): Promise<{ id: InspectionMeasurementId; verdict: InspectionVerdict } | null> {
  const found = await transaction
    .selectFrom('maintenance.inspection_measurement')
    .select(['inspection_id', 'asset_id', 'point_id', 'recorded_by', 'discarded_at'])
    .where('id', '=', measurementId)
    .forNoKeyUpdate()
    .executeTakeFirst();
  if (!found) throw new AccessDenied();
  const { site } = await targetOf(transaction, found.asset_id);
  const allowed = (await caller.can('inspection.record', site)) && found.recorded_by === caller.membershipId;
  if (!allowed && !(await caller.can('inspection_limit.manage', site))) throw new AccessDenied();
  if (found.discarded_at !== null) refuse('maintenance.measurement_discarded');
  const why = reason(text) ?? refuse('maintenance.reason_required');
  const exact = value === null ? null : exactValue(value, 'maintenance.value_invalid');
  return translated(async () => {
    await transaction
      .updateTable('maintenance.inspection_measurement')
      .set({ discarded_by: caller.membershipId, discarded_at: new Date(), discard_reason: why })
      .where('id', '=', measurementId)
      .execute();
    if (exact === null) return null;
    return transaction
      .insertInto('maintenance.inspection_measurement')
      .values({
        tenant_id: activeTenant,
        inspection_id: found.inspection_id,
        asset_id: found.asset_id,
        point_id: found.point_id,
        value: exact,
        replaces_id: measurementId,
        recorded_by: caller.membershipId,
      })
      .returning(['id', 'verdict'])
      .executeTakeFirstOrThrow();
  }, refusals);
}

export type RedoReason = 'EXPIRED' | 'NEVER';
export interface Followed {
  limits: Limits | null;
  /**
   * Dernière mesure valable. `verdict` la compare aux limites d'aujourd'hui, pour qu'une limite fixée ou durcie après elle se
   * voie ; `recordedVerdict` est le jugement figé à sa saisie.
   */
  latest: { id: InspectionMeasurementId; value: string; measuredAt: Date; verdict: InspectionVerdict; recordedVerdict: InspectionVerdict } | null;
  /** À refaire, selon la durée de validité donnée par le client ; sans durée, rien n'est dit. */
  redo: RedoReason | null;
  /** « AAAA-MM-JJ », au calendrier du client. */
  validUntil: string | null;
}

interface FollowedRow {
  limits: Limits | null;
  latestId: InspectionMeasurementId | null;
  value: string;
  measuredAt: Date;
  verdict: InspectionVerdict;
  recordedVerdict: InspectionVerdict;
  redo: RedoReason | null;
  validUntil: string | null;
}
const followedOf = ({ limits, latestId, value, measuredAt, verdict, recordedVerdict, redo, validUntil }: FollowedRow): Followed => ({
  limits,
  latest: latestId === null ? null : { id: latestId, value, measuredAt, verdict, recordedVerdict },
  redo,
  validUntil,
});

const pointColumns = sql`p.id AS "pointId", p.system_code AS "systemCode", p.name, p.position, p.method, p.conditions, p.unit_code AS "unitCode"`;
type PointRow = Omit<MeasurementPoint, 'id'> & { pointId: MeasurementPointId };
const pointOf = ({ pointId, systemCode, name, position, method, conditions, unitCode }: PointRow): MeasurementPoint => ({
  id: pointId,
  systemCode,
  name,
  position,
  method,
  conditions,
  unitCode,
});

/** Chaque point en vigueur `p` de la classe d'un actif `a` : son réglage `l`, sa dernière mesure valable `m`. */
const followedPoints = (today: string) => sql`
  JOIN maintenance.measurement_point p ON p.tenant_id = a.tenant_id AND p.class_id = a.class_id AND p.retired_at IS NULL
  LEFT JOIN LATERAL maintenance.limit_in_force(p.tenant_id, p.id, a.id) l ON true
  LEFT JOIN LATERAL (
    SELECT x.id, x.value, x.measured_at, x.recorded_at, x.verdict AS recorded_verdict,
      maintenance.judge_measurement(x.value, l.low_limit, l.low_warning, l.high_warning, l.high_limit) AS verdict,
      (x.measured_at AT TIME ZONE (SELECT t.timezone FROM iam.tenant t WHERE t.tenant_id = x.tenant_id))::date + l.validity_days AS valid_until
    FROM maintenance.inspection_measurement x
    WHERE x.tenant_id = a.tenant_id AND x.asset_id = a.id AND x.point_id = p.id AND x.discarded_at IS NULL
    ORDER BY x.measured_at DESC, x.id DESC LIMIT 1
  ) m ON true
  CROSS JOIN LATERAL (
    SELECT CASE WHEN l.validity_days IS NULL THEN NULL WHEN m.id IS NULL THEN 'NEVER'
      WHEN ${today}::date > m.valid_until THEN 'EXPIRED' END AS redo
  ) r`;
const followedColumns = sql`${limitsOf('l')} AS limits, m.id AS "latestId", trim_scale(m.value)::text AS value,
  m.measured_at AS "measuredAt", m.verdict, m.recorded_verdict AS "recordedVerdict", r.redo, to_char(m.valid_until, 'YYYY-MM-DD') AS "validUntil"`;

/** Les points de la classe d'un actif que la personne peut lire, avec leur dernière mesure valable. */
export async function followedPointsOf(
  transaction: TenantTransaction,
  reader: Reader,
  assetId: AssetId,
): Promise<(MeasurementPoint & Followed)[]> {
  const { rows } = await sql<PointRow & FollowedRow>`
    SELECT ${pointColumns}, ${followedColumns}
    FROM assets.asset a
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    ${followedPoints(await tenantToday(transaction))}
    WHERE a.id = ${assetId} AND e.org_node_id IN ${reader.visibleNodes('asset.read')}
    ORDER BY lower(p.name), lower(coalesce(p.position, '')), p.id`.execute(transaction);
  return rows.map((row) => ({ ...pointOf(row), ...followedOf(row) }));
}

export type MeasurementWatch = 'CRITICAL' | 'WARNING' | 'REDO';
export interface WatchedMeasurement extends Followed {
  asset: { id: AssetId; internalCode: string; className: string; siteName: string };
  point: MeasurementPoint;
}

/** Ce qui demande un regard, face aux limites d'aujourd'hui, sur les équipements en service visibles : limite atteinte, seuil d'alerte, mesure à refaire. */
export async function measurementsToWatch(
  transaction: TenantTransaction,
  reader: Reader,
  { watch, limit, offset }: { watch: MeasurementWatch | null; limit: number; offset: number },
): Promise<{ counts: Record<MeasurementWatch, number>; points: number; total: number; items: WatchedMeasurement[] }> {
  const nodes = reader.visibleNodes('asset.read');
  if (!(await reader.can('asset.read', null))) {
    const { rows } = await sql<{ allowed: boolean }>`SELECT EXISTS ${nodes} AS allowed`.execute(transaction);
    if (rows[0]?.allowed !== true) throw new AccessDenied();
  }
  const seen = sql`
    FROM assets.asset a
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    ${followedPoints(await tenantToday(transaction))}
    WHERE a.lifecycle IN ('ACTIVE', 'IN_TRANSFER') AND e.org_node_id IN ${nodes}`;
  const attention = sql`(m.verdict IN ('CRITICAL', 'WARNING') OR r.redo IS NOT NULL)`;
  const { rows: totals } = await sql<Record<MeasurementWatch, number> & { points: number; every: number }>`
    SELECT count(*) FILTER (WHERE m.verdict = 'CRITICAL')::int AS "CRITICAL",
      count(*) FILTER (WHERE m.verdict = 'WARNING')::int AS "WARNING", count(r.redo)::int AS "REDO",
      count(*) FILTER (WHERE ${attention})::int AS every,
      (SELECT count(*)::int FROM maintenance.measurement_point WHERE retired_at IS NULL) AS points ${seen}`.execute(transaction);
  const { points, every, ...counts } = totals[0] ?? { points: 0, every: 0, CRITICAL: 0, WARNING: 0, REDO: 0 };
  const chosen =
    watch === 'REDO'
      ? sql`r.redo IS NOT NULL`
      : watch === null
        ? attention
        : sql`m.verdict = ${watch}`;
  const { rows } = await sql<PointRow & FollowedRow & { asset: WatchedMeasurement['asset'] }>`
    SELECT ${pointColumns}, ${followedColumns}, json_build_object('id', a.id, 'internalCode', a.internal_code,
      'className', (SELECT k.name FROM assets.asset_class k WHERE k.tenant_id = a.tenant_id AND k.id = a.class_id),
      'siteName', (SELECT n.name FROM org.org_node n WHERE n.tenant_id = e.tenant_id AND n.id = e.org_node_id)) AS asset
    ${seen} AND ${chosen}
    ORDER BY CASE m.verdict WHEN 'CRITICAL' THEN 0 WHEN 'WARNING' THEN 1 ELSE 2 END, m.measured_at DESC NULLS LAST,
      a.internal_code, lower(p.name), lower(coalesce(p.position, '')), a.id, p.id
    LIMIT ${limit} OFFSET ${offset}`.execute(transaction);
  return { counts, points, total: watch === null ? every : counts[watch], items: rows.map((row) => ({ asset: row.asset, point: pointOf(row), ...followedOf(row) })) };
}

// ————— Pour le moteur d'alertes —————

/** Freins, roues et pneus ont leur règle (annexe J) ; tout autre point, ou un point sans système, se juge avec la dernière. */
const ownSystem = { 'P0-INS-02': 'BRAKES', 'P0-INS-03': 'WHEELS_TYRES' } as const;
export type InspectionRule = Extract<EngineRuleCode, `P0-INS-${string}`>;

/**
 * Les mesures qui ont atteint la limite du client, sur les équipements en service : la dernière de chaque point, si elle
 * n'est ni écartée ni trop ancienne, face aux limites d'aujourd'hui. Une mesure devenue trop ancienne ne conclut rien : ce
 * qu'elle avait montré reste à vérifier. Elle ne se compare qu'ici, dans la base, comme à l'écran des inspections.
 */
export async function findMeasurementsAtLimit(transaction: TenantTransaction, rule: InspectionRule): Promise<RuleReport> {
  const system = rule === 'P0-INS-04' ? null : ownSystem[rule];
  const { rows } = await sql<{
    assetId: AssetId;
    entityId: OperationalEntityId;
    code: string;
    pointId: MeasurementPointId;
    point: string;
    position: string | null;
    unitCode: string;
    limited: boolean;
    lowLimit: string | null;
    highLimit: string | null;
    measurementId: InspectionMeasurementId | null;
    value: string;
    measuredOn: string;
    verdict: InspectionVerdict;
    redo: 'NEVER' | 'EXPIRED' | null;
    validUntil: string | null;
    recordedAt: string;
    discarded: string[];
  }>`
    SELECT a.id AS "assetId", a.entity_id AS "entityId", a.internal_code AS code, p.id AS "pointId", p.name AS point, p.position,
      p.unit_code AS "unitCode", num_nonnulls(l.low_limit, l.high_limit) > 0 AS limited, trim_scale(l.low_limit)::text AS "lowLimit",
      trim_scale(l.high_limit)::text AS "highLimit", m.id AS "measurementId", trim_scale(m.value)::text AS value,
      to_char(m.measured_at AT TIME ZONE t.timezone, 'YYYY-MM-DD') AS "measuredOn", m.verdict, r.redo,
      to_char(m.valid_until, 'YYYY-MM-DD') AS "validUntil",
      to_char(m.recorded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "recordedAt",
      ARRAY(SELECT y.id::text FROM maintenance.inspection_measurement y WHERE y.tenant_id = a.tenant_id AND y.asset_id = a.id
        AND y.point_id = p.id AND y.discarded_at IS NOT NULL) AS discarded
    FROM assets.asset a
    JOIN iam.tenant t ON t.tenant_id = a.tenant_id
    ${followedPoints(await tenantToday(transaction))}
    WHERE a.lifecycle IN ('ACTIVE', 'IN_TRANSFER') AND ${
      system === null ? sql`(p.system_code IS NULL OR p.system_code <> ALL (${Object.values(ownSystem)}::text[]))` : sql`p.system_code = ${system}`
    }
    ORDER BY a.id, p.id`.execute(transaction);
  const findings: RuleFinding[] = [];
  const insufficient: RuleReport['insufficient'] = [];
  const judged = new Map<string, Readonly<Record<string, unknown>>>();
  const discarded = new Set(rows.flatMap((row) => row.discarded));
  let unseen = 0;
  for (const { assetId, entityId, code, pointId, measurementId, limited, redo, verdict, ...row } of rows) {
    const { point, position, unitCode, value, measuredOn, recordedAt, lowLimit, highLimit, validUntil } = row;
    // Un constat par équipement et par point : la clé de période porte le point.
    const periodKey = pointId.toUpperCase();
    const reached = limited && measurementId !== null && verdict === 'CRITICAL';
    if (reached && redo === null) {
      findings.push({
        recordType: 'ASSET',
        recordId: assetId,
        periodKey,
        subject: { entityId },
        label: code,
        responsibleId: null,
        facts: { kind: 'MEASUREMENT_AT_LIMIT', measurementId, recordedAt, point, position, unitCode, value, measuredOn, lowLimit, highLimit, validUntil },
        window: { from: measuredOn, to: null },
      });
    } else if (reached) {
      insufficient.push({ recordId: assetId, periodKey });
      judged.set(judgedKey(assetId, periodKey), { measurementId, lowLimit, highLimit });
    } else if (!limited || measurementId === null || redo !== null) unseen += 1;
    else judged.set(judgedKey(assetId, periodKey), { lowLimit, highLimit });
  }
  return {
    findings,
    periods: [...new Set(rows.map(({ pointId }) => pointId.toUpperCase()))],
    insufficient,
    unseen,
    judged,
    awaiting: !rows.some(({ limited }) => limited),
    // La mesure qui atteignait la limite a été écartée : ce qui suit ne dit pas que quelque chose a été réparé.
    undermined: (_record, _period, { measurementId }) => typeof measurementId === 'string' && discarded.has(measurementId),
    proof: 'recordedAt',
  };
}

export interface MeasurementSummary {
  id: InspectionMeasurementId;
  point: Pick<MeasurementPoint, 'id' | 'name' | 'position' | 'systemCode' | 'unitCode'>;
  value: string;
  verdict: InspectionVerdict;
  /** Le réglage du jour de la mesure. */
  limits: Limits | null;
  correction: boolean;
  discarded: { at: Date; by: string | null; reason: string } | null;
  canDiscard: boolean;
}
export interface InspectionSummary {
  id: InspectionId;
  inspectedAt: Date;
  note: string | null;
  recordedBy: string | null;
  measurements: MeasurementSummary[];
}

/** Inspections d'un actif, de la plus récente à la plus ancienne, mesures écartées comprises et marquées. */
export async function listInspections(
  transaction: TenantTransaction,
  reader: Reader,
  assetId: AssetId,
  { limit }: { limit: number },
): Promise<InspectionSummary[]> {
  const { rows: visits } = await sql<Omit<InspectionSummary, 'measurements'> & { author: MembershipId; site: OrgNodeId }>`
    SELECT i.id, i.inspected_at AS "inspectedAt", i.note, author.display_name AS "recordedBy", i.recorded_by AS author, e.org_node_id AS site
    FROM maintenance.inspection i
    JOIN assets.asset a ON a.tenant_id = i.tenant_id AND a.id = i.asset_id
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    LEFT JOIN iam.tenant_member_view author ON author.tenant_id = i.tenant_id AND author.membership_id = i.recorded_by
    WHERE i.asset_id = ${assetId} AND e.org_node_id IN ${reader.visibleNodes('asset.read')}
    ORDER BY i.inspected_at DESC, i.id DESC LIMIT ${limit}`.execute(transaction);
  const [first] = visits;
  if (!first) return [];
  const [manages, records] = [await reader.can('inspection_limit.manage', first.site), await reader.can('inspection.record', first.site)];
  const { rows } = await sql<
    Omit<MeasurementSummary, 'point' | 'discarded' | 'canDiscard'> &
      Omit<PointRow, 'method' | 'conditions'> & {
        inspectionId: InspectionId;
        author: MembershipId;
        discardedAt: Date | null;
        discarder: MembershipId | null;
        discardedBy: string | null;
        discardReason: string;
      }
  >`
    SELECT m.id, m.inspection_id AS "inspectionId", m.point_id AS "pointId", p.name, p.position, p.system_code AS "systemCode",
      p.unit_code AS "unitCode", trim_scale(m.value)::text AS value, m.verdict, ${limitsOf('l')} AS limits,
      m.replaces_id IS NOT NULL AS correction, m.recorded_by AS author, m.discarded_at AS "discardedAt",
      m.discarded_by AS discarder, by.display_name AS "discardedBy", m.discard_reason AS "discardReason"
    FROM maintenance.inspection_measurement m
    JOIN maintenance.measurement_point p ON p.tenant_id = m.tenant_id AND p.id = m.point_id
    LEFT JOIN maintenance.inspection_limit l ON l.tenant_id = m.tenant_id AND l.id = m.limit_id
    LEFT JOIN iam.tenant_member_view by ON by.tenant_id = m.tenant_id AND by.membership_id = m.discarded_by
    WHERE m.asset_id = ${assetId} AND m.inspection_id = ANY(${visits.map(({ id }) => id)}::uuid[])
    ORDER BY lower(p.name), lower(coalesce(p.position, '')), p.id, m.id`.execute(transaction);
  await recordAuthors(transaction, reader, [...visits.map(({ author }) => author), ...rows.map(({ discarder }) => discarder)]);
  return visits.map(({ id, inspectedAt, note, recordedBy }) => ({
    id,
    inspectedAt,
    note,
    recordedBy,
    measurements: rows
      .filter(({ inspectionId }) => inspectionId === id)
      .map((row) => ({
        id: row.id,
        point: { id: row.pointId, name: row.name, position: row.position, systemCode: row.systemCode, unitCode: row.unitCode },
        value: row.value,
        verdict: row.verdict,
        limits: row.limits,
        correction: row.correction,
        discarded: row.discardedAt === null ? null : { at: row.discardedAt, by: row.discardedBy, reason: row.discardReason },
        canDiscard: row.discardedAt === null && (manages || (records && row.author === reader.self)),
      })),
  }));
}
