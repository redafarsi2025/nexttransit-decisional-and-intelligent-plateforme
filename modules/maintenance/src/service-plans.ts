// Plans d'entretien du client et dernier entretien connu (§21, S-FL-04, ARB-39). Un plan vaut pour une classe d'actifs ou
// pour un actif ; il se modifie par une version de plus. Ni bibliothèque de constructeur, ni valeur par défaut.
import { textLimits } from '@nexttransit/contracts';
import { activeTenant, recordProcessing, sql, type MeterKind, type Expression, type ServiceCriterionKind, type TenantTransaction } from '@nexttransit/database';
import { AccessDenied, type AssetClassId, type AssetId, type MembershipId, type OrgNodeId, type ServicePlanId } from '@nexttransit/domain';
import { refuse, translated, type Caller, type MaintenanceRefusal, type Reader } from './caller.js';
import { targetOf } from './places.js';
import { calendarDay, description, textLine } from './values.js';

export interface PlanCriterion {
  kind: ServiceCriterionKind;
  /** Décimales exactes, dans l'unité du genre ; des jours entiers pour `DAYS`. */
  interval: string;
  notice: string;
  tolerance: string;
}
export interface PlanContent {
  name: string;
  work: string;
  systemCode: string | null;
  /** Le premier seuil atteint compte ; un critère par genre. */
  criteria: readonly PlanCriterion[];
}
export interface NewServicePlan extends PlanContent {
  classId: AssetClassId | null;
  assetId: AssetId | null;
  /** Le plan de la classe que celui-ci remplace pour ce seul actif. */
  replacesId: ServicePlanId | null;
}

const refusals: Record<string, MaintenanceRefusal> = {
  asset_system_retired: 'maintenance.system_unknown',
  service_plan_system_fkey: 'maintenance.system_unknown',
  service_plan_name_key: 'maintenance.plan_name_used',
  service_plan_asset_retired: 'maintenance.asset_retired',
  service_plan_retired: 'maintenance.plan_retired',
  service_plan_replaces_other: 'maintenance.plan_replaces',
  service_plan_replaces_key: 'maintenance.plan_replaces',
  service_plan_replaces_fkey: 'maintenance.plan_replaces',
  service_plan_criterion_key: 'maintenance.plan_criteria',
  service_plan_criterion_margins: 'maintenance.plan_margins',
  service_plan_criterion_days: 'maintenance.plan_margins',
  service_plan_criterion_interval_value_check: 'maintenance.plan_margins',
  service_plan_criterion_notice_check: 'maintenance.plan_margins',
  service_plan_criterion_tolerance_check: 'maintenance.plan_margins',
  service_plan_criterion_meter: 'maintenance.plan_meter',
  service_plan_not_applied: 'maintenance.plan_not_applied',
  service_baseline_plan_fkey: 'maintenance.plan_not_applied',
  service_baseline_asset_retired: 'maintenance.asset_retired',
  service_baseline_future: 'maintenance.date_future',
  service_baseline_before_order: 'maintenance.baseline_before_order',
  service_baseline_proven: 'maintenance.baseline_proven',
};

/** Une décimale exacte, sans signe : un texte mal écrit est refusé, il ne devient pas zéro. */
function decimal(text: string, refusal: MaintenanceRefusal): string {
  if (!/^\d{1,9}(\.\d{1,3})?$/.test(text)) refuse(refusal);
  return text;
}

async function writeCriteria(transaction: TenantTransaction, planId: ServicePlanId, criteria: readonly PlanCriterion[]) {
  if (criteria.length === 0) refuse('maintenance.plan_criteria');
  await translated(
    () =>
      transaction
        .insertInto('maintenance.service_plan_criterion')
        .values(
          criteria.map(({ kind, interval, notice, tolerance }) => ({
            tenant_id: activeTenant,
            plan_id: planId,
            kind,
            interval_value: decimal(interval, 'maintenance.plan_margins'),
            notice: decimal(notice, 'maintenance.plan_margins'),
            tolerance: decimal(tolerance, 'maintenance.plan_margins'),
          })),
        )
        .execute(),
    refusals,
  );
}

/** Celui d'une classe vaut pour tout le client et demande le droit sur tout le client ; celui d'un actif, sur son site. */
export async function createServicePlan(
  transaction: TenantTransaction,
  caller: Caller,
  { classId, assetId, replacesId, name, work, systemCode, criteria }: NewServicePlan,
): Promise<ServicePlanId> {
  if ((classId === null) === (assetId === null)) refuse('maintenance.plan_target');
  if (assetId !== null) {
    const target = await targetOf(transaction, assetId);
    if (!(await caller.can('service_plan.manage', target.site))) throw new AccessDenied();
  } else {
    if (!(await caller.can('service_plan.manage', null))) throw new AccessDenied();
    const { rows } = await sql<{ id: AssetClassId }>`SELECT id FROM assets.asset_class WHERE id = ${classId}`.execute(transaction);
    if (rows.length === 0) throw new AccessDenied();
  }
  const { id } = await translated(
    () =>
      transaction
        .insertInto('maintenance.service_plan')
        .values({
          tenant_id: activeTenant,
          class_id: classId,
          asset_id: assetId,
          replaces_id: replacesId,
          name: textLine(name, textLimits.name),
          work: description(work),
          system_code: systemCode,
          created_by: caller.membershipId,
          changed_by: caller.membershipId,
        })
        .returning('id')
        .executeTakeFirstOrThrow(),
    refusals,
  );
  await writeCriteria(transaction, id, criteria);
  return id;
}

/** Le plan en vigueur, verrouillé ; refus d'accès s'il n'existe pas ou si la personne ne le gère pas. */
async function forChange(transaction: TenantTransaction, caller: Caller, planId: ServicePlanId): Promise<{ version: number }> {
  const plan = await transaction
    .selectFrom('maintenance.service_plan')
    .select(['asset_id', 'version', 'retired_at'])
    .where('id', '=', planId)
    .forNoKeyUpdate()
    .executeTakeFirst();
  if (!plan) throw new AccessDenied();
  const node = plan.asset_id === null ? null : (await targetOf(transaction, plan.asset_id)).site;
  if (!(await caller.can('service_plan.manage', node))) throw new AccessDenied();
  if (plan.retired_at !== null) refuse('maintenance.plan_retired');
  return { version: plan.version };
}

/** Une version de plus : le nouvel intervalle vaut depuis le dernier entretien connu. Les versions d'avant restent. */
export async function reviseServicePlan(
  transaction: TenantTransaction,
  caller: Caller,
  { planId, version, name, work, systemCode, criteria }: PlanContent & { planId: ServicePlanId; version: number },
): Promise<void> {
  const plan = await forChange(transaction, caller, planId);
  // Quelqu'un d'autre l'a modifié depuis que la personne l'a lu : elle relit avant d'écrire par-dessus.
  if (plan.version !== version) refuse('maintenance.plan_changed');
  await translated(
    () =>
      transaction
        .updateTable('maintenance.service_plan')
        .set({ name: textLine(name, textLimits.name), work: description(work), system_code: systemCode, changed_by: caller.membershipId })
        .where('id', '=', planId)
        .execute(),
    refusals,
  );
  await writeCriteria(transaction, planId, criteria);
}

/** Le plan ne produit plus d'échéance. Un ordre déjà ouvert le termine ; l'historique reste. */
export async function retireServicePlan(transaction: TenantTransaction, caller: Caller, planId: ServicePlanId): Promise<void> {
  await forChange(transaction, caller, planId);
  await transaction
    .updateTable('maintenance.service_plan')
    .set({ retired_at: new Date(), changed_by: caller.membershipId })
    .where('id', '=', planId)
    .execute();
}

export interface NewServiceBaseline {
  planId: ServicePlanId;
  assetId: AssetId;
  /** Jour de l'entretien, au calendrier du client ; `null` retire les déclarations, et laisse l'entretien d'un ordre. */
  doneOn: string | null;
  meters: readonly { kind: MeterKind; value: string }[];
}

/** Déclare le dernier entretien fait avant l'application, ou en dehors d'un ordre (`service_plan.manage`). */
export async function declareServiceBaseline(
  transaction: TenantTransaction,
  caller: Caller,
  { planId, assetId, doneOn, meters }: NewServiceBaseline,
): Promise<void> {
  const target = await targetOf(transaction, assetId);
  if (!(await caller.can('service_plan.manage', target.site))) throw new AccessDenied();
  const day = doneOn === null ? null : calendarDay(doneOn);
  if (day === null && meters.length > 0) refuse('maintenance.date_invalid');
  const of = (kind: MeterKind) => {
    const found = meters.find((one) => one.kind === kind);
    return found ? decimal(found.value, 'maintenance.meter_value_invalid') : null;
  };
  const [km, hours, cycles] = [of('KM'), of('HOURS'), of('CYCLES')];
  await translated(
    () =>
      transaction
        .insertInto('maintenance.service_baseline')
        .values({
          tenant_id: activeTenant,
          plan_id: planId,
          asset_id: assetId,
          done_on: day,
          km_value: km,
          km_on: km && day,
          hours_value: hours,
          hours_on: hours && day,
          cycles_value: cycles,
          cycles_on: cycles && day,
          created_by: caller.membershipId,
        })
        .execute(),
    refusals,
  );
}

export interface ServiceSetting {
  /** Jours de relevés sur lesquels se mesure l'usage quotidien moyen. */
  usageDays: number;
  changedAt: Date;
  changedBy: string | null;
}

/** Les noms des auteurs sont montrés : leur lecture s'inscrit au carnet (loi 18-07). */
const recordAuthors = (transaction: TenantTransaction, { self }: Reader, authors: readonly MembershipId[]) =>
  recordProcessing(transaction, {
    operation: 'READ',
    purpose: 'service_plan_follow_up',
    subjectType: 'membership',
    subjectIds: [...new Set(authors)].filter((id) => id !== self),
  });

/** Les jours réglés, sans leur auteur ; `null` : le client n'a rien donné, et rien n'est supposé à sa place. */
export async function serviceUsageDays(transaction: TenantTransaction): Promise<number | null> {
  const { rows } = await sql<{ days: number }>`
    SELECT usage_days AS days FROM maintenance.service_setting ORDER BY created_at DESC, id DESC LIMIT 1`.execute(transaction);
  return rows[0]?.days ?? null;
}

/** Le réglage en vigueur, avec son auteur. */
export async function readServiceSetting(transaction: TenantTransaction, reader: Reader): Promise<ServiceSetting | null> {
  const { rows } = await sql<ServiceSetting & { author: MembershipId }>`
    SELECT s.usage_days AS "usageDays", s.created_at AS "changedAt", author.display_name AS "changedBy", s.created_by AS author
    FROM maintenance.service_setting s
    LEFT JOIN iam.tenant_member_view author ON author.tenant_id = s.tenant_id AND author.membership_id = s.created_by
    ORDER BY s.created_at DESC, s.id DESC LIMIT 1`.execute(transaction);
  const [found] = rows;
  if (!found) return null;
  await recordAuthors(transaction, reader, [found.author]);
  const { usageDays, changedAt, changedBy } = found;
  return { usageDays, changedAt, changedBy };
}

/** Il vaut pour tout le client : il demande le droit sur tout le client. */
export async function changeServiceSetting(transaction: TenantTransaction, caller: Caller, usageDays: number): Promise<void> {
  if (!(await caller.can('service_plan.manage', null))) throw new AccessDenied();
  await transaction
    .insertInto('maintenance.service_setting')
    .values({ tenant_id: activeTenant, usage_days: usageDays, created_by: caller.membershipId })
    .execute();
}

export interface ServicePlanSummary {
  id: ServicePlanId;
  classId: AssetClassId | null;
  asset: { id: AssetId; internalCode: string } | null;
  className: string;
  replaces: { id: ServicePlanId; name: string } | null;
  name: string;
  work: string;
  systemCode: string | null;
  version: number;
  changedAt: Date;
  changedBy: string | null;
  criteria: PlanCriterion[];
  canManage: boolean;
}

/** Les critères de la version en vigueur, dans l'ordre d'affichage, en JSON. */
export const currentCriteria = sql<PlanCriterion[]>`(
  SELECT coalesce(json_agg(json_build_object('kind', c.kind, 'interval', trim_scale(c.interval_value)::text,
    'notice', trim_scale(c.notice)::text, 'tolerance', trim_scale(c.tolerance)::text)
    ORDER BY array_position(ARRAY['KM', 'HOURS', 'CYCLES', 'DAYS'], c.kind)), '[]')
  FROM maintenance.service_plan_criterion c
  WHERE c.tenant_id = p.tenant_id AND c.plan_id = p.id AND c.plan_version = p.version)`;

/** Lire des actifs, au moins quelque part, permet de lire les plans des classes. */
async function readable(transaction: TenantTransaction, reader: Reader): Promise<Expression<OrgNodeId>> {
  const nodes = reader.visibleNodes('asset.read');
  if (!(await reader.can('asset.read', null))) {
    const { rows } = await sql<{ allowed: boolean }>`SELECT EXISTS ${nodes} AS allowed`.execute(transaction);
    if (rows[0]?.allowed !== true) throw new AccessDenied();
  }
  return nodes;
}

/** Combien de plans en vigueur la personne peut lire. */
export async function countServicePlans(transaction: TenantTransaction, reader: Reader): Promise<number> {
  const nodes = await readable(transaction, reader);
  const { rows } = await sql<{ count: number }>`
    SELECT count(*)::int AS count FROM maintenance.service_plan p
    LEFT JOIN assets.asset a ON a.tenant_id = p.tenant_id AND a.id = p.asset_id
    LEFT JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    WHERE p.retired_at IS NULL AND (p.asset_id IS NULL OR (e.org_node_id IN ${nodes} AND a.lifecycle <> 'RETIRED'))`.execute(transaction);
  return rows[0]?.count ?? 0;
}

/** Plans en vigueur : ceux des classes, lisibles par qui lit des actifs, et ceux des actifs visibles. */
export async function listServicePlans(
  transaction: TenantTransaction,
  reader: Reader,
): Promise<{ canManageClasses: boolean; items: ServicePlanSummary[] }> {
  const nodes = await readable(transaction, reader);
  const canManageClasses = await reader.can('service_plan.manage', null);
  const { rows } = await sql<ServicePlanSummary & { author: MembershipId }>`
    SELECT p.id, p.class_id AS "classId",
      CASE WHEN a.id IS NOT NULL THEN json_build_object('id', a.id, 'internalCode', a.internal_code) END AS asset,
      k.name AS "className", CASE WHEN r.id IS NOT NULL THEN json_build_object('id', r.id, 'name', r.name) END AS replaces,
      p.name, p.work, p.system_code AS "systemCode", p.version, p.changed_at AS "changedAt",
      author.display_name AS "changedBy", p.changed_by AS author, ${currentCriteria} AS criteria,
      CASE WHEN a.id IS NULL THEN ${canManageClasses}::boolean
        ELSE e.org_node_id IN ${reader.visibleNodes('service_plan.manage')} END AS "canManage"
    FROM maintenance.service_plan p
    LEFT JOIN assets.asset a ON a.tenant_id = p.tenant_id AND a.id = p.asset_id
    LEFT JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    JOIN assets.asset_class k ON k.tenant_id = p.tenant_id AND k.id = coalesce(p.class_id, a.class_id)
    LEFT JOIN maintenance.service_plan r ON r.tenant_id = p.tenant_id AND r.id = p.replaces_id
    LEFT JOIN iam.tenant_member_view author ON author.tenant_id = p.tenant_id AND author.membership_id = p.changed_by
    WHERE p.retired_at IS NULL AND (p.asset_id IS NULL OR (e.org_node_id IN ${nodes} AND a.lifecycle <> 'RETIRED'))
    ORDER BY lower(p.name), p.id`.execute(transaction);
  const written = rows.map(({ author, ...plan }) => ({ author, plan }));
  await recordAuthors(transaction, reader, written.map(({ author }) => author));
  return { canManageClasses, items: written.map(({ plan }) => plan) };
}
