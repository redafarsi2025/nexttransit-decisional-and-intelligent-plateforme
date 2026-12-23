// Ce que les règles croisées (mission 3.23) lisent dans les actifs : l'usage d'un équipement pendant un arrêt, l'usage
// depuis son dernier plein, et ses dépenses de réparation. Des faits datés, sans jugement : l'application les rapproche
// des arrêts et des ordres, que ce module ne connaît pas. Un compteur de dépense n'a pas d'heure : le jour où un arrêt
// commence ne prouve rien, on ne sait pas si le plein a eu lieu avant.
import { sql, tenantTimeZone, tenantToday, type TenantTransaction } from '@nexttransit/database';
import type { AssetId, ExpenseId, OperationalEntityId, OrgNodeId } from '@nexttransit/domain';

export interface Stop {
  assetId: AssetId;
  startedAt: Date;
}

export interface UseWhileStopped {
  assetId: AssetId;
  entityId: OperationalEntityId;
  code: string;
  startedAt: Date;
  /** Le jour où l'arrêt commence, au calendrier du client. */
  startedOn: string;
  fuel: { entries: number; firstOn: string; lastOn: string } | null;
  meters: {
    kind: 'KM' | 'HOURS';
    /** Entre la plus petite et la plus grande valeur vues pendant l'arrêt ; `null` : aucune valeur pendant l'arrêt. */
    during: string | null;
    /** Depuis la dernière valeur d'avant l'arrêt. Une partie a pu avoir lieu avant l'arrêt ; `null` : l'une des deux manque. */
    sinceBefore: string | null;
  }[];
}

/** Ce qu'on sait de l'usage de ces équipements depuis le début de leur arrêt. */
export async function useWhileStopped(transaction: TenantTransaction, stops: readonly Stop[]): Promise<UseWhileStopped[]> {
  if (stops.length === 0) return [];
  const timeZone = await tenantTimeZone(transaction);
  const { rows } = await sql<UseWhileStopped>`
    SELECT a.id AS "assetId", a.entity_id AS "entityId", a.internal_code AS code, s."startedAt",
      to_char(d.day, 'YYYY-MM-DD') AS "startedOn", f.fuel, m.meters
    FROM jsonb_to_recordset(${JSON.stringify(stops)}::jsonb) AS s("assetId" uuid, "startedAt" timestamptz)
    JOIN assets.asset a ON a.id = s."assetId"
    CROSS JOIN LATERAL (SELECT (s."startedAt" AT TIME ZONE ${timeZone}::text)::date AS day) d
    CROSS JOIN LATERAL (
      SELECT CASE WHEN count(*) > 0 THEN json_build_object('entries', count(*), 'firstOn', to_char(min(e.spent_on), 'YYYY-MM-DD'),
        'lastOn', to_char(max(e.spent_on), 'YYYY-MM-DD')) END AS fuel
      FROM assets.expense e JOIN assets.expense_category c ON c.tenant_id = e.tenant_id AND c.id = e.category_id AND c.nature = 'FUEL'
      WHERE e.tenant_id = a.tenant_id AND e.asset_id = a.id AND e.cancelled_at IS NULL AND e.spent_on > d.day
    ) f
    CROSS JOIN LATERAL (
      SELECT coalesce(json_agg(json_build_object('kind', k.kind, 'during', trim_scale(round(p.high - p.low, 6))::text,
        'sinceBefore', trim_scale(round(p.high - p.before, 6))::text) ORDER BY k.kind DESC), '[]') AS meters
      FROM assets.asset_meter k
      -- L'heure d'un relevé est connue : le jour même de l'arrêt, elle départage. Une dépense, non.
      CROSS JOIN LATERAL (
        SELECT max(x.value) FILTER (WHERE x.during) AS high, min(x.value) FILTER (WHERE x.during) AS low,
          max(x.value) FILTER (WHERE NOT x.during) AS before
        FROM (
          SELECT r.value, r.read_at >= s."startedAt" AS during FROM assets.meter_reading r
          WHERE r.tenant_id = k.tenant_id AND r.asset_meter_id = k.id AND r.quality = 'VALID'
          UNION ALL
          SELECT q.value, q.day > d.day FROM assets.meter_points(k.tenant_id, k.asset_id, k.kind) q WHERE q.origin = 'EXPENSE'
        ) x
      ) p
      WHERE k.tenant_id = a.tenant_id AND k.asset_id = a.id AND k.kind IN ('KM', 'HOURS')
    ) m
    ORDER BY a.id`.execute(transaction);
  return rows;
}

export interface UseSinceFuel {
  assetId: AssetId;
  entityId: OperationalEntityId;
  code: string;
  lastFuelOn: string;
  /** Sans plein depuis plus longtemps que jamais pour cet équipement, ou sans deux pleins pour comparer. */
  overdue: boolean;
  meters: {
    kind: 'KM' | 'HOURS';
    /** Usage prouvé jusqu'au dernier jour où l'on saisit des pleins ; `null` : aucun compteur connu depuis le plein. */
    checked: string | null;
    /** Le jour de ce dernier compteur. */
    checkedOn: string | null;
    /** Usage jusqu'au dernier compteur connu, même si les pleins de ces jours ne sont peut-être pas encore saisis. */
    latest: string | null;
  }[];
}

/**
 * L'usage de chaque équipement en service depuis son dernier plein. Celui qui n'a jamais eu de plein n'y est pas : ses
 * pleins ne sont pas suivis. Les pleins arrivent souvent par fichier, au mois : l'usage n'est « prouvé » que jusqu'au
 * dernier jour où un autre équipement du même site a un plein, ou à défaut un autre du client.
 */
export async function useSinceFuel(transaction: TenantTransaction): Promise<UseSinceFuel[]> {
  const { rows } = await sql<UseSinceFuel>`
    WITH fuelled AS MATERIALIZED (
      SELECT x.tenant_id, x.asset_id, max(x.day) AS day, max(x.day - x.previous) AS longest FROM (
        SELECT e.tenant_id, e.asset_id, e.spent_on AS day, lag(e.spent_on) OVER (PARTITION BY e.asset_id ORDER BY e.spent_on) AS previous
        FROM assets.expense e
        JOIN assets.expense_category c ON c.tenant_id = e.tenant_id AND c.id = e.category_id AND c.nature = 'FUEL'
        WHERE e.asset_id IS NOT NULL AND e.cancelled_at IS NULL
      ) x GROUP BY x.tenant_id, x.asset_id
    ), fleet AS MATERIALIZED (
      SELECT a.tenant_id, a.id, a.entity_id, a.internal_code, a.lifecycle, f.day, f.longest,
        -- Les deux derniers jours de plein du site, puis du client : le dernier d'un autre équipement est l'un des deux.
        nth_value(f.day, 1) OVER site AS site_first, nth_value(f.day, 2) OVER site AS site_second,
        nth_value(f.day, 1) OVER everyone AS first, nth_value(f.day, 2) OVER everyone AS second
      FROM fuelled f JOIN assets.asset a ON a.tenant_id = f.tenant_id AND a.id = f.asset_id
      JOIN org.operational_entity n ON n.tenant_id = a.tenant_id AND n.id = a.entity_id
      WINDOW site AS (PARTITION BY n.org_node_id ORDER BY f.day DESC ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING),
        everyone AS (ORDER BY f.day DESC ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING)
    )
    SELECT a.id AS "assetId", a.entity_id AS "entityId", a.internal_code AS code, to_char(a.day, 'YYYY-MM-DD') AS "lastFuelOn",
      coalesce(${await tenantToday(transaction)}::date - a.day > a.longest, true) AS overdue,
      (SELECT coalesce(json_agg(json_build_object('kind', k.kind, 'checked', trim_scale(round(p.checked - p.base, 6))::text,
          'checkedOn', to_char(p.checked_on, 'YYYY-MM-DD'), 'latest', trim_scale(round(p.latest - p.base, 6))::text) ORDER BY k.kind DESC), '[]')
        FROM assets.asset_meter k
        CROSS JOIN LATERAL (
          SELECT max(q.value) FILTER (WHERE q.day > a.day AND q.day <= h.day) AS checked,
            max(q.day) FILTER (WHERE q.day > a.day AND q.day <= h.day) AS checked_on,
            max(q.value) FILTER (WHERE q.day > a.day) AS latest,
            -- Le compteur du jour du plein ; à défaut le premier d'après, qui compte moins que l'usage réel, jamais plus.
            coalesce(max(q.value) FILTER (WHERE q.day = a.day), min(q.value) FILTER (WHERE q.day > a.day)) AS base
          FROM assets.meter_points(k.tenant_id, k.asset_id, k.kind) q
        ) p
        WHERE k.tenant_id = a.tenant_id AND k.asset_id = a.id AND k.kind IN ('KM', 'HOURS')) AS meters
    FROM fleet a
    CROSS JOIN LATERAL (
      SELECT coalesce(CASE WHEN a.day = a.site_first THEN a.site_second ELSE a.site_first END,
        CASE WHEN a.day = a.first THEN a.second ELSE a.first END) AS day
    ) h
    WHERE a.lifecycle IN ('ACTIVE', 'IN_TRANSFER') ORDER BY a.id`.execute(transaction);
  return rows;
}

export interface RepairExpense {
  id: ExpenseId;
  spentOn: string;
  nature: 'PARTS' | 'EXTERNAL_WORKSHOP';
  /** Décimale exacte. */
  amount: string;
  currency: string;
  /** Le lieu qui porte la dépense, s'il n'est pas celui de l'équipement : le montant ne se lit que là. */
  elsewhere: OrgNodeId | null;
  /** `null` : la dépense ne dit pas quel équipement elle répare. */
  asset: { id: AssetId; entityId: OperationalEntityId; code: string } | null;
}

/**
 * Les dépenses de pièces ou d'atelier d'au moins ce montant, jusqu'à ce jour. Une autre devise y est aussi, car son
 * montant ne se compare pas. Une dépense d'avant l'arrivée de l'équipement dans l'application n'y est pas.
 */
export async function repairExpenses(
  transaction: TenantTransaction,
  { until, minimum, currency }: { until: string; minimum: string; currency: string },
): Promise<RepairExpense[]> {
  const { rows } = await sql<RepairExpense>`
    SELECT e.id, to_char(e.spent_on, 'YYYY-MM-DD') AS "spentOn", c.nature, trim_scale(e.amount)::text AS amount, e.currency,
      CASE WHEN n.org_node_id <> e.org_node_id THEN e.org_node_id END AS elsewhere,
      CASE WHEN a.id IS NOT NULL THEN json_build_object('id', a.id, 'entityId', a.entity_id, 'code', a.internal_code) END AS asset
    FROM assets.expense e
    JOIN assets.expense_category c ON c.tenant_id = e.tenant_id AND c.id = e.category_id AND c.nature IN ('PARTS', 'EXTERNAL_WORKSHOP')
    LEFT JOIN assets.asset a ON a.tenant_id = e.tenant_id AND a.id = e.asset_id
    LEFT JOIN org.operational_entity n ON n.tenant_id = a.tenant_id AND n.id = a.entity_id
    WHERE e.cancelled_at IS NULL AND e.spent_on <= ${until}::date
      AND (e.currency <> ${currency} OR e.amount >= ${minimum}::numeric)
      AND (a.id IS NULL OR e.spent_on >= (a.activated_at AT TIME ZONE ${await tenantTimeZone(transaction)}::text)::date)
    ORDER BY e.id`.execute(transaction);
  return rows;
}
