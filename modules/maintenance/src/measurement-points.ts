// Points de mesure du client et leurs limites (§21, ARB-34 ; mission 3.6). Un point dit quoi mesurer sur une classe
// d'actifs, où, comment et dans quelle unité. Ses limites valent pour la classe, ou pour un seul actif à sa place. Sans
// réglage, rien n'est supposé : la mesure se garde sans jugement.
import { textLimits } from '@nexttransit/contracts';
import { activeTenant, recordProcessing, sql, type RawBuilder, type TenantTransaction } from '@nexttransit/database';
import {
  AccessDenied,
  type AssetClassId,
  type AssetId,
  type InspectionLimitId,
  type MeasurementPointId,
  type MembershipId,
} from '@nexttransit/domain';
import { refuse, translated, type Caller, type MaintenanceRefusal, type Reader } from './caller.js';
import { targetOf } from './places.js';
import { reason, textLine } from './values.js';

export interface LimitSettings {
  /** Décimales exactes, dans l'unité du point. `null` : pas donné, et rien n'est supposé à la place. */
  lowLimit: string | null;
  /** Prévient avant la limite. */
  lowWarning: string | null;
  highWarning: string | null;
  highLimit: string | null;
  /** Écart le plus grand entre l'instrument et la vraie valeur. */
  readingError: string | null;
  /** Jours pendant lesquels une mesure vaut encore. */
  validityDays: number | null;
}
export interface Limits extends LimitSettings {
  id: InspectionLimitId;
  /** Propre à l'actif, à la place de celui de sa classe. */
  own: boolean;
}
export interface PointContent {
  systemCode: string | null;
  name: string;
  position: string | null;
  method: string;
  conditions: string | null;
  unitCode: string;
}
export interface MeasurementPoint extends PointContent {
  id: MeasurementPointId;
}

const pointRefusals: Record<string, MaintenanceRefusal> = {
  asset_system_retired: 'maintenance.system_unknown',
  measurement_point_system_fkey: 'maintenance.system_unknown',
  measurement_unit_retired: 'maintenance.unit_unknown',
  measurement_point_unit_fkey: 'maintenance.unit_unknown',
  measurement_point_name_key: 'maintenance.point_name_used',
  measurement_point_retired: 'maintenance.point_retired',
};
const limitRefusals: Record<string, MaintenanceRefusal> = {
  inspection_limit_order_check: 'maintenance.limits_invalid',
  inspection_limit_warning_check: 'maintenance.limits_invalid',
  inspection_limit_reading_error_check: 'maintenance.limits_invalid',
  inspection_limit_validity_days_check: 'maintenance.limits_invalid',
  inspection_asset_retired: 'maintenance.asset_retired',
  measurement_point_retired: 'maintenance.point_retired',
  measurement_point_other_class: 'maintenance.point_other_class',
};

/** Une décimale exacte : un texte mal écrit est refusé, il ne devient pas zéro. */
export function exactValue(text: string, refusal: MaintenanceRefusal): string {
  if (!/^-?\d{1,9}(\.\d{1,3})?$/.test(text)) refuse(refusal);
  return text;
}

/** Les réglages d'une ligne `l` de maintenance.inspection_limit, en JSON ; `null` sans ligne. */
export const limitsOf = (l: string): RawBuilder<Limits | null> => {
  const text = (column: string) => sql`trim_scale(${sql.ref(`${l}.${column}`)})::text`;
  return sql<Limits | null>`CASE WHEN ${sql.ref(`${l}.id`)} IS NOT NULL THEN json_build_object('id', ${sql.ref(`${l}.id`)},
    'own', ${sql.ref(`${l}.asset_id`)} IS NOT NULL, 'lowLimit', ${text('low_limit')}, 'lowWarning', ${text('low_warning')},
    'highWarning', ${text('high_warning')}, 'highLimit', ${text('high_limit')}, 'readingError', ${text('reading_error')},
    'validityDays', ${sql.ref(`${l}.validity_days`)}) END`;
};

/** Les noms des auteurs sont montrés : leur lecture s'inscrit au carnet (loi 18-07). */
export const recordAuthors = (transaction: TenantTransaction, { self }: Reader, authors: readonly (MembershipId | null)[]) =>
  recordProcessing(transaction, {
    operation: 'READ',
    purpose: 'inspection_follow_up',
    subjectType: 'membership',
    subjectIds: [...new Set(authors)].filter((id): id is MembershipId => id !== null && id !== self),
  });

async function writeLimits(
  transaction: TenantTransaction,
  caller: Caller,
  { pointId, assetId, settings }: { pointId: MeasurementPointId; assetId: AssetId | null; settings: LimitSettings | 'BACK_TO_CLASS' },
) {
  const exact = (text: string | null) => (text === null ? null : exactValue(text, 'maintenance.limits_invalid'));
  const given = settings === 'BACK_TO_CLASS' ? null : settings;
  await translated(
    () =>
      transaction
        .insertInto('maintenance.inspection_limit')
        .values({
          tenant_id: activeTenant,
          point_id: pointId,
          asset_id: assetId,
          back_to_class: given === null,
          low_limit: exact(given?.lowLimit ?? null),
          low_warning: exact(given?.lowWarning ?? null),
          high_warning: exact(given?.highWarning ?? null),
          high_limit: exact(given?.highLimit ?? null),
          reading_error: exact(given?.readingError ?? null),
          validity_days: given?.validityDays ?? null,
          created_by: caller.membershipId,
        })
        .execute(),
    limitRefusals,
  );
}

/** Un point vaut pour toute une classe : il demande le droit sur tout le client. */
export async function createMeasurementPoint(
  transaction: TenantTransaction,
  caller: Caller,
  { classId, systemCode, name, position, method, conditions, unitCode, ...settings }: PointContent & LimitSettings & { classId: AssetClassId },
): Promise<MeasurementPointId> {
  if (!(await caller.can('inspection_limit.manage', null))) throw new AccessDenied();
  const { rows } = await sql`SELECT FROM assets.asset_class WHERE id = ${classId}`.execute(transaction);
  if (rows.length === 0) throw new AccessDenied();
  const { id } = await translated(
    () =>
      transaction
        .insertInto('maintenance.measurement_point')
        .values({
          tenant_id: activeTenant,
          class_id: classId,
          system_code: systemCode,
          name: textLine(name, textLimits.name),
          position: position === null ? null : textLine(position, textLimits.name),
          method: textLine(method, textLimits.note),
          conditions: reason(conditions),
          unit_code: unitCode,
          created_by: caller.membershipId,
        })
        .returning('id')
        .executeTakeFirstOrThrow(),
    pointRefusals,
  );
  // Rien de réglé : aucune ligne, l'écran dit « en attente de réglage ».
  if (Object.values(settings).some((value) => value !== null)) await writeLimits(transaction, caller, { pointId: id, assetId: null, settings });
  return id;
}

/** Le point, verrouillé, et le réglage en vigueur pour la classe ou pour cet actif. Refus d'accès sans le droit de le changer. */
async function forChange(transaction: TenantTransaction, caller: Caller, pointId: MeasurementPointId, assetId: AssetId | null) {
  const node = assetId === null ? null : (await targetOf(transaction, assetId)).site;
  if (!(await caller.can('inspection_limit.manage', node))) throw new AccessDenied();
  const point = await transaction
    .selectFrom('maintenance.measurement_point')
    .select(['tenant_id', 'retired_at'])
    .where('id', '=', pointId)
    .forNoKeyUpdate()
    .executeTakeFirst();
  if (!point) throw new AccessDenied();
  if (point.retired_at !== null) refuse('maintenance.point_retired');
  const { rows } = await sql<{ id: InspectionLimitId; own: boolean }>`
    SELECT id, asset_id IS NOT NULL AS own FROM maintenance.limit_in_force(${point.tenant_id}, ${pointId}, ${assetId})`.execute(transaction);
  return rows[0] ?? null;
}

export interface LimitChange extends LimitSettings {
  pointId: MeasurementPointId;
  /** `null` : toute la classe du point. */
  assetId: AssetId | null;
  /** Le réglage que la personne a lu ; `null` : aucun. */
  seenId: InspectionLimitId | null;
}

/** Une ligne de plus : elle vaut pour les prochaines mesures. Celles d'avant gardent leur limite et leur jugement. */
export async function setInspectionLimit(
  transaction: TenantTransaction,
  caller: Caller,
  { pointId, assetId, seenId, ...settings }: LimitChange,
): Promise<void> {
  const current = await forChange(transaction, caller, pointId, assetId);
  // Quelqu'un d'autre l'a changé depuis que la personne l'a lu : elle relit avant d'écrire par-dessus.
  if ((current?.id ?? null) !== seenId) refuse('maintenance.limits_changed');
  await writeLimits(transaction, caller, { pointId, assetId, settings });
}

/** L'actif reprend les limites de sa classe. */
export async function returnToClassLimits(
  transaction: TenantTransaction,
  caller: Caller,
  { pointId, assetId, seenId }: { pointId: MeasurementPointId; assetId: AssetId; seenId: InspectionLimitId },
): Promise<void> {
  const current = await forChange(transaction, caller, pointId, assetId);
  if (current?.own !== true || current.id !== seenId) refuse('maintenance.limits_changed');
  await writeLimits(transaction, caller, { pointId, assetId, settings: 'BACK_TO_CLASS' });
}

/** Le point ne se mesure plus ; ses mesures restent. Pour changer de méthode ou d'unité, un autre point le suit. */
export async function retireMeasurementPoint(transaction: TenantTransaction, caller: Caller, pointId: MeasurementPointId): Promise<void> {
  await forChange(transaction, caller, pointId, null);
  await translated(
    () =>
      transaction
        .updateTable('maintenance.measurement_point')
        .set({ retired_by: caller.membershipId, retired_at: new Date() })
        .where('id', '=', pointId)
        .execute(),
    pointRefusals,
  );
}

export interface MeasurementPointSummary extends MeasurementPoint {
  classId: AssetClassId;
  className: string;
  limits: Limits | null;
  changedAt: Date | null;
  changedBy: string | null;
  /** Équipements visibles qui ont leurs propres limites. */
  assetsWithOwn: number;
}

/** Points en vigueur : lisibles par qui lit des actifs, au moins quelque part. */
export async function listMeasurementPoints(
  transaction: TenantTransaction,
  reader: Reader,
): Promise<{ canManage: boolean; items: MeasurementPointSummary[] }> {
  const nodes = reader.visibleNodes('asset.read');
  if (!(await reader.can('asset.read', null))) {
    const { rows } = await sql<{ allowed: boolean }>`SELECT EXISTS ${nodes} AS allowed`.execute(transaction);
    if (rows[0]?.allowed !== true) throw new AccessDenied();
  }
  const { rows } = await sql<MeasurementPointSummary & { author: MembershipId | null }>`
    SELECT p.id, p.class_id AS "classId", k.name AS "className", p.system_code AS "systemCode", p.name, p.position, p.method,
      p.conditions, p.unit_code AS "unitCode", ${limitsOf('l')} AS limits, l.created_at AS "changedAt",
      author.display_name AS "changedBy", l.created_by AS author, (
        SELECT count(*)::int FROM (
          SELECT DISTINCT ON (o.asset_id) o.tenant_id, o.asset_id, o.back_to_class FROM maintenance.inspection_limit o
          WHERE o.tenant_id = p.tenant_id AND o.point_id = p.id AND o.asset_id IS NOT NULL
          ORDER BY o.asset_id, o.created_at DESC, o.id DESC
        ) own
        JOIN assets.asset a ON a.tenant_id = own.tenant_id AND a.id = own.asset_id AND a.lifecycle <> 'RETIRED'
        JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
        WHERE NOT own.back_to_class AND e.org_node_id IN ${nodes}
      ) AS "assetsWithOwn"
    FROM maintenance.measurement_point p
    JOIN assets.asset_class k ON k.tenant_id = p.tenant_id AND k.id = p.class_id
    LEFT JOIN LATERAL maintenance.limit_in_force(p.tenant_id, p.id, NULL) l ON true
    LEFT JOIN iam.tenant_member_view author ON author.tenant_id = l.tenant_id AND author.membership_id = l.created_by
    WHERE p.retired_at IS NULL
    ORDER BY lower(k.name), lower(p.name), lower(coalesce(p.position, '')), p.id`.execute(transaction);
  const written = rows.map(({ author, ...point }) => ({ author, point }));
  await recordAuthors(transaction, reader, written.map(({ author }) => author));
  return { canManage: await reader.can('inspection_limit.manage', null), items: written.map(({ point }) => point) };
}

