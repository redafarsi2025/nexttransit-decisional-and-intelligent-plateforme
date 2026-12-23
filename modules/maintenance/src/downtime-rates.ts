// Coût d'une journée d'arrêt, donné par le client pour une classe d'actifs ou pour un actif (§16.5, FL-20). En ajout
// seul : un nouveau coût s'ajoute avec son jour, l'historique reste. Aucun coût n'est proposé d'office.
import type { DailyCost } from '@nexttransit/calculation-engine';
import { activeTenant, sql, type TenantTransaction } from '@nexttransit/database';
import { AccessDenied, normalizeCode, type AssetClassId, type AssetId } from '@nexttransit/domain';
import { refuse, type Caller, type Reader } from './caller.js';
import { calendarDay, moneyAmount } from './values.js';

export interface NewDowntimeRate {
  /** Pour toute une classe ; `null` : pour l'actif nommé par `assetCode`. */
  classId: AssetClassId | null;
  assetCode: string | null;
  /** Coût de 24 heures d'arrêt non planifié ; `null` : retiré à partir de ce jour. */
  cost: { amount: string; currency: string } | null;
  /** Premier jour où il vaut, au calendrier du client. */
  validFrom: string;
}

/** Celui d'une classe vaut pour tout le client et demande le droit sur tout le client ; celui d'un actif, sur son site. */
export async function setDowntimeRate(
  transaction: TenantTransaction,
  caller: Caller,
  { classId, assetCode, cost, validFrom }: NewDowntimeRate,
): Promise<void> {
  if ((classId === null) === (assetCode === null)) refuse('maintenance.rate_target');
  let assetId: AssetId | null = null;
  if (classId !== null) {
    if (!(await caller.can('downtime_cost.manage', null))) throw new AccessDenied();
    const { rows } = await sql<{ id: AssetClassId }>`SELECT id FROM assets.asset_class WHERE id = ${classId}`.execute(transaction);
    if (rows.length === 0) throw new AccessDenied();
  } else {
    // Inconnu ou hors de portée : la même réponse, pour ne pas dire ce qui existe ailleurs.
    const { rows } = await sql<{ id: AssetId }>`
      SELECT a.id FROM assets.asset a
      JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
      WHERE a.internal_code = ${normalizeCode(assetCode ?? '')}
        AND e.org_node_id IN ${caller.visibleNodes('downtime_cost.manage')}`.execute(transaction);
    assetId = rows[0]?.id ?? refuse('maintenance.asset_unknown');
  }
  await transaction
    .insertInto('maintenance.downtime_rate')
    .values({
      tenant_id: activeTenant,
      class_id: classId,
      asset_id: assetId,
      valid_from: calendarDay(validFrom),
      daily_cost: cost && moneyAmount(cost.amount),
      currency: cost?.currency ?? null,
      created_by: caller.membershipId,
    })
    .execute();
}

export interface RateChange {
  validFrom: string;
  /** `null` : retiré à partir de ce jour. */
  cost: { amount: string; currency: string } | null;
  /** Qui l'a saisi, et quand (§16.1). `null` : un ancien membre. */
  enteredBy: string | null;
  enteredAt: Date;
}
export interface DowntimeRates {
  classes: { classId: AssetClassId; history: RateChange[] }[];
  assets: { assetId: AssetId; internalCode: string; classId: AssetClassId; history: RateChange[] }[];
}

/** Coûts donnés, du plus récent au plus ancien : ceux des classes, et ceux des actifs dont la personne lit le coût. */
export async function listDowntimeRates(transaction: TenantTransaction, reader: Reader): Promise<DowntimeRates> {
  const nodes = reader.visibleNodes('downtime_cost.read');
  if (!(await reader.can('downtime_cost.read', null))) {
    const { rows } = await sql<{ allowed: boolean }>`SELECT EXISTS ${nodes} AS allowed`.execute(transaction);
    if (rows[0]?.allowed !== true) throw new AccessDenied();
  }
  // Un coût corrigé le même jour ne vaut plus : seul le dernier écrit se montre, le journal d'audit garde l'autre.
  const history = (target: 'class_id' | 'asset_id') => sql`
    SELECT r.target, json_agg(json_build_object('validFrom', to_char(r.valid_from, 'YYYY-MM-DD'),
      'cost', CASE WHEN r.daily_cost IS NOT NULL
        THEN json_build_object('amount', trim_scale(r.daily_cost)::text, 'currency', r.currency) END,
      'enteredBy', author.display_name, 'enteredAt', r.created_at
    ) ORDER BY r.valid_from DESC) AS history
    FROM (
      SELECT DISTINCT ON (r.${sql.ref(target)}, r.valid_from) r.${sql.ref(target)} AS target, r.valid_from, r.daily_cost, r.currency,
        r.tenant_id, r.created_by, r.created_at
      FROM maintenance.downtime_rate r WHERE r.${sql.ref(target)} IS NOT NULL
      ORDER BY r.${sql.ref(target)}, r.valid_from, r.created_at DESC, r.id DESC
    ) r
    LEFT JOIN iam.tenant_member_view author ON author.tenant_id = r.tenant_id AND author.membership_id = r.created_by
    GROUP BY r.target`;
  const { rows: classes } = await sql<DowntimeRates['classes'][number]>`
    SELECT h.target AS "classId", h.history FROM (${history('class_id')}) h`.execute(transaction);
  const { rows: assets } = await sql<DowntimeRates['assets'][number]>`
    SELECT h.target AS "assetId", a.internal_code AS "internalCode", a.class_id AS "classId", h.history
    FROM (${history('asset_id')}) h
    JOIN assets.asset a ON a.id = h.target
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    WHERE e.org_node_id IN ${nodes}
    ORDER BY a.internal_code`.execute(transaction);
  // Le JSON de la base rend les heures en texte.
  const dated = <T extends { history: RateChange[] }>(targets: T[]): T[] =>
    targets.map((one) => ({ ...one, history: one.history.map((change) => ({ ...change, enteredAt: new Date(change.enteredAt) })) }));
  return { classes: dated(classes), assets: dated(assets) };
}

/** Les coûts de ces actifs et de ces classes, en instants du client. Droits : à l'appelant de n'y mettre que ce qui se lit. */
export async function costsInForce(
  transaction: TenantTransaction,
  { assetIds, classIds }: { assetIds: readonly AssetId[]; classIds: readonly AssetClassId[] },
): Promise<Map<AssetId | AssetClassId, DailyCost[]>> {
  const { rows } = await sql<{ target: AssetId | AssetClassId; from: Date; amount: string | null; currency: string | null }>`
    SELECT DISTINCT ON (target, r.valid_from) coalesce(r.asset_id, r.class_id) AS target,
      r.valid_from::timestamp AT TIME ZONE t.timezone AS "from", trim_scale(r.daily_cost)::text AS amount, r.currency
    FROM maintenance.downtime_rate r
    JOIN iam.tenant t ON t.tenant_id = r.tenant_id
    WHERE r.asset_id = ANY(${[...new Set(assetIds)]}::uuid[]) OR r.class_id = ANY(${[...new Set(classIds)]}::uuid[])
    ORDER BY target, r.valid_from, r.created_at DESC, r.id DESC`.execute(transaction);
  const costs = new Map<AssetId | AssetClassId, DailyCost[]>();
  for (const { target, from, amount, currency } of rows) {
    const change = { from: from.toISOString(), cost: amount !== null && currency !== null ? { amount, currency } : null };
    costs.set(target, [...(costs.get(target) ?? []), change]);
  }
  return costs;
}
