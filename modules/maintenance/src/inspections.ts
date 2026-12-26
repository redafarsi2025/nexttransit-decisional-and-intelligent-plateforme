// Inspections mesurées (étape 3, mission 3.6).
// Une mesure se compare à la limite réglée par le client (par actif, sinon par classe).
// Sans limite applicable (ou unité différente), la mesure est conservée avec verdict = 'NO_LIMIT'.
// Une mesure fausse ne s'efface jamais : elle s'écarte une seule fois avec son motif.
import { activeTenant, sql, type TenantTransaction } from '@nexttransit/database';
import {
  AccessDenied,
  type AssetClassId,
  type AssetId,
  type InspectionLimitId,
  type InspectionMeasurementId,
  type OrgNodeId,
} from '@nexttransit/domain';
import { refuse, translated, type Caller, type Reader } from './caller.js';
import { calendarDay, pastInstant } from './values.js';

export type InspectionDirection = 'MIN_OK' | 'MAX_OK';
export type InspectionVerdict = 'OK' | 'WARNING' | 'CRITICAL' | 'NO_LIMIT';

const SCALE = 10_000n;

/** Convertit une décimale exacte (max 4 décimales) en entier BigInt pour comparer sans erreur flottante. */
export function parseScaledDecimal(raw: string): bigint {
  const trimmed = raw.trim();
  const negative = trimmed.startsWith('-');
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const [wholePart = '0', fracPart = ''] = unsigned.split('.');
  const frac = fracPart.padEnd(4, '0').slice(0, 4);
  const magnitude = BigInt(wholePart) * SCALE + BigInt(frac);
  return negative ? -magnitude : magnitude;
}

/**
 * Évalue une mesure par rapport à une limite client, en arithmétique exacte.
 * Retourne `NO_LIMIT` si les deux seuils sont nuls (limite retirée).
 */
export function evaluateInspectionVerdict(
  direction: InspectionDirection,
  warningLimit: string | null,
  criticalLimit: string | null,
  measuredValue: string,
): InspectionVerdict {
  if (warningLimit === null && criticalLimit === null) return 'NO_LIMIT';
  const value = parseScaledDecimal(measuredValue);
  if (criticalLimit !== null) {
    const critical = parseScaledDecimal(criticalLimit);
    if (direction === 'MIN_OK' ? value < critical : value > critical) return 'CRITICAL';
  }
  if (warningLimit !== null) {
    const warning = parseScaledDecimal(warningLimit);
    if (direction === 'MIN_OK' ? value < warning : value > warning) return 'WARNING';
  }
  return 'OK';
}

const constraintRefusals = {
  inspection_limit_target_check: 'maintenance.inspection_target',
  inspection_limit_thresholds_order: 'maintenance.inspection_thresholds',
  asset_system_retired: 'maintenance.system_unknown',
  inspection_future_date: 'maintenance.date_future',
  inspection_already_discarded: 'maintenance.inspection_already_discarded',
  inspection_discard_reason_required: 'maintenance.reason_required',
} as const;

export interface NewInspectionLimit {
  classId: AssetClassId | null;
  assetId: AssetId | null;
  systemCode?: string | null | undefined;
  metricCode: string;
  unit: string;
  direction: InspectionDirection;
  validFrom: string;
  warningLimit: string | null;
  criticalLimit: string | null;
}

export async function setInspectionLimit(
  transaction: TenantTransaction,
  caller: Caller,
  input: NewInspectionLimit,
): Promise<InspectionLimitId> {
  if ((input.classId === null) === (input.assetId === null)) refuse('maintenance.inspection_target');
  if (input.warningLimit !== null && input.criticalLimit !== null) {
    const w = parseScaledDecimal(input.warningLimit);
    const c = parseScaledDecimal(input.criticalLimit);
    if (input.direction === 'MIN_OK' ? w < c : w > c) refuse('maintenance.inspection_thresholds');
  }
  if (input.classId !== null) {
    if (!(await caller.can('inspection_limit.manage', null))) throw new AccessDenied();
    const { rows } = await sql<{ id: AssetClassId }>`
      SELECT id FROM assets.asset_class WHERE id = ${input.classId}`.execute(transaction);
    if (rows.length === 0) throw new AccessDenied();
  } else {
    const { rows } = await sql<{ orgNodeId: OrgNodeId }>`
      SELECT e.org_node_id AS "orgNodeId"
      FROM assets.asset a
      JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
      WHERE a.id = ${input.assetId}
        AND e.org_node_id IN ${caller.visibleNodes('inspection_limit.manage')}`.execute(transaction);
    if (rows.length === 0) throw new AccessDenied();
  }
  return translated(async () => {
    const row = await transaction
      .insertInto('maintenance.inspection_limit')
      .values({
        tenant_id: activeTenant,
        class_id: input.classId,
        asset_id: input.assetId,
        system_code: input.systemCode ?? null,
        metric_code: input.metricCode,
        unit: input.unit.trim(),
        direction: input.direction,
        valid_from: calendarDay(input.validFrom),
        warning_limit: input.warningLimit,
        critical_limit: input.criticalLimit,
        created_by: caller.membershipId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }, constraintRefusals);
}

export interface InspectionLimitSummary {
  id: InspectionLimitId;
  classId: AssetClassId | null;
  assetId: AssetId | null;
  systemCode: string | null;
  metricCode: string;
  unit: string;
  direction: InspectionDirection;
  validFrom: string;
  warningLimit: string | null;
  criticalLimit: string | null;
  createdAt: Date;
  createdByName: string | null;
}

export async function listInspectionLimits(
  transaction: TenantTransaction,
  reader: Reader,
): Promise<InspectionLimitSummary[]> {
  const nodes = reader.visibleNodes('inspection.read');
  if (!(await reader.can('inspection.read', null))) {
    const { rows } = await sql<{ allowed: boolean }>`SELECT EXISTS ${nodes} AS allowed`.execute(transaction);
    if (rows[0]?.allowed !== true) throw new AccessDenied();
  }
  const { rows } = await sql<InspectionLimitSummary>`
    SELECT l.id,
      l.class_id AS "classId",
      l.asset_id AS "assetId",
      l.system_code AS "systemCode",
      l.metric_code AS "metricCode",
      l.unit,
      l.direction,
      to_char(l.valid_from, 'YYYY-MM-DD') AS "validFrom",
      trim_scale(l.warning_limit)::text AS "warningLimit",
      trim_scale(l.critical_limit)::text AS "criticalLimit",
      l.created_at AS "createdAt",
      author.display_name AS "createdByName"
    FROM maintenance.inspection_limit l
    LEFT JOIN assets.asset a ON a.tenant_id = l.tenant_id AND a.id = l.asset_id
    LEFT JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    LEFT JOIN iam.tenant_member_view author ON author.tenant_id = l.tenant_id AND author.membership_id = l.created_by
    WHERE l.class_id IS NOT NULL OR e.org_node_id IN ${nodes}
    ORDER BY l.metric_code, l.valid_from DESC, l.created_at DESC`.execute(transaction);
  return rows;
}

export interface NewInspectionMeasurement {
  systemCode?: string | null | undefined;
  metricCode: string;
  positionCode?: string | null | undefined;
  value: string;
  unit: string;
  measuredAt: Date;
  measuredDay: string;
  note?: string | null | undefined;
}

export interface RecordedInspection {
  measurementId: InspectionMeasurementId;
  verdict: InspectionVerdict;
  limitId: InspectionLimitId | null;
}

export async function recordInspectionMeasurement(
  transaction: TenantTransaction,
  caller: Caller,
  assetId: AssetId,
  input: NewInspectionMeasurement,
): Promise<RecordedInspection> {
  const { rows: assetRows } = await sql<{ classId: AssetClassId; orgNodeId: OrgNodeId }>`
    SELECT a.class_id AS "classId", e.org_node_id AS "orgNodeId"
    FROM assets.asset a
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    WHERE a.id = ${assetId}
      AND e.org_node_id IN ${caller.visibleNodes('inspection.record')}`.execute(transaction);
  const asset = assetRows[0];
  if (!asset) throw new AccessDenied();

  const measuredAt = pastInstant(input.measuredAt);
  const measuredDay = calendarDay(input.measuredDay);

  // L'actif l'emporte sur sa classe ; la dernière version valide ce jour-là s'applique.
  const { rows: limitRows } = await sql<{
    id: InspectionLimitId;
    direction: InspectionDirection;
    warningLimit: string | null;
    criticalLimit: string | null;
  }>`
    SELECT l.id,
      l.direction,
      trim_scale(l.warning_limit)::text AS "warningLimit",
      trim_scale(l.critical_limit)::text AS "criticalLimit"
    FROM maintenance.inspection_limit l
    WHERE l.metric_code = ${input.metricCode}
      AND l.unit = ${input.unit.trim()}
      AND l.valid_from <= ${measuredDay}::date
      AND (l.asset_id = ${assetId} OR l.class_id = ${asset.classId})
    ORDER BY (l.asset_id IS NOT NULL) DESC, l.valid_from DESC, l.created_at DESC, l.id DESC
    LIMIT 1`.execute(transaction);

  const activeLimit = limitRows[0];
  const verdict: InspectionVerdict = activeLimit
    ? evaluateInspectionVerdict(activeLimit.direction, activeLimit.warningLimit, activeLimit.criticalLimit, input.value)
    : 'NO_LIMIT';
  const appliedLimitId = activeLimit && verdict !== 'NO_LIMIT' ? activeLimit.id : null;

  return translated(async () => {
    const row = await transaction
      .insertInto('maintenance.inspection_measurement')
      .values({
        tenant_id: activeTenant,
        asset_id: assetId,
        system_code: input.systemCode ?? null,
        metric_code: input.metricCode,
        position_code: input.positionCode ?? null,
        value: input.value,
        unit: input.unit.trim(),
        measured_at: measuredAt,
        recorded_by: caller.membershipId,
        note: input.note ?? null,
        limit_id: appliedLimitId,
        verdict,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return { measurementId: row.id, verdict, limitId: appliedLimitId };
  }, constraintRefusals);
}

export async function discardInspectionMeasurement(
  transaction: TenantTransaction,
  caller: Caller,
  measurementId: InspectionMeasurementId,
  reason: string,
): Promise<void> {
  const trimmed = reason.trim();
  if (trimmed === '') refuse('maintenance.reason_required');
  const { rows } = await sql<{ id: InspectionMeasurementId }>`
    SELECT m.id
    FROM maintenance.inspection_measurement m
    JOIN assets.asset a ON a.tenant_id = m.tenant_id AND a.id = m.asset_id
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    WHERE m.id = ${measurementId}
      AND e.org_node_id IN ${caller.visibleNodes('inspection.record')}`.execute(transaction);
  if (rows.length === 0) refuse('maintenance.inspection_not_found');

  await translated(async () => {
    await transaction
      .updateTable('maintenance.inspection_measurement')
      .set({
        discarded_at: new Date(),
        discarded_by: caller.membershipId,
        discard_reason: trimmed,
      })
      .where('id', '=', measurementId)
      .execute();
  }, constraintRefusals);
}

export interface InspectionMeasurementSummary {
  id: InspectionMeasurementId;
  assetId: AssetId;
  systemCode: string | null;
  metricCode: string;
  positionCode: string | null;
  value: string;
  unit: string;
  measuredAt: Date;
  recordedAt: Date;
  note: string | null;
  limitId: InspectionLimitId | null;
  verdict: InspectionVerdict;
  discardedAt: Date | null;
  discardReason: string | null;
}

export async function listInspectionMeasurements(
  transaction: TenantTransaction,
  reader: Reader,
  assetId: AssetId,
  limit: number,
): Promise<{ items: InspectionMeasurementSummary[]; truncated: boolean }> {
  const { rows: assetRows } = await sql<{ id: AssetId }>`
    SELECT a.id
    FROM assets.asset a
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    WHERE a.id = ${assetId}
      AND e.org_node_id IN ${reader.visibleNodes('inspection.read')}`.execute(transaction);
  if (assetRows.length === 0) throw new AccessDenied();

  const { rows } = await sql<InspectionMeasurementSummary>`
    SELECT m.id,
      m.asset_id AS "assetId",
      m.system_code AS "systemCode",
      m.metric_code AS "metricCode",
      m.position_code AS "positionCode",
      trim_scale(m.value)::text AS value,
      m.unit,
      m.measured_at AS "measuredAt",
      m.recorded_at AS "recordedAt",
      m.note,
      m.limit_id AS "limitId",
      m.verdict,
      m.discarded_at AS "discardedAt",
      m.discard_reason AS "discardReason"
    FROM maintenance.inspection_measurement m
    WHERE m.asset_id = ${assetId}
    ORDER BY m.measured_at DESC, m.recorded_at DESC
    LIMIT ${limit + 1}`.execute(transaction);

  return { items: rows.slice(0, limit), truncated: rows.length > limit };
}
