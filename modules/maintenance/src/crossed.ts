// Ce que les règles croisées (mission 3.23) lisent dans la maintenance : les arrêts en cours, et les ordres de travail
// proches d'une date. L'application les rapproche des dépenses et des compteurs, que ce module ne connaît pas.
import { sql, tenantTimeZone, type TenantTransaction } from '@nexttransit/database';
import type { AssetId } from '@nexttransit/domain';

/** Les équipements déclarés à l'arrêt maintenant. */
export async function openStops(transaction: TenantTransaction): Promise<{ assetId: AssetId; startedAt: Date }[]> {
  const { rows } = await sql<{ assetId: AssetId; startedAt: Date }>`
    SELECT d.asset_id AS "assetId", d.started_at AS "startedAt" FROM maintenance.downtime_event d
    WHERE d.ended_at IS NULL ORDER BY d.asset_id`.execute(transaction);
  return rows;
}

/** Le jour du premier ordre de travail du client ; `null` : il n'en écrit pas encore. */
export async function firstOrderDay(transaction: TenantTransaction): Promise<string | null> {
  const { rows } = await sql<{ day: string | null }>`
    SELECT to_char(min(w.proposed_at) AT TIME ZONE ${await tenantTimeZone(transaction)}::text, 'YYYY-MM-DD') AS day
    FROM maintenance.work_order w`.execute(transaction);
  return rows[0]?.day ?? null;
}

export interface DatedWork {
  id: string;
  assetId: AssetId;
  on: string;
}

/** Parmi ces travaux datés, ceux dont l'équipement a un ordre, non annulé, en cours à moins de `days` jours de la date. */
export async function coveredByOrder(transaction: TenantTransaction, works: readonly DatedWork[], days: number): Promise<Set<string>> {
  if (works.length === 0) return new Set();
  const timeZone = await tenantTimeZone(transaction);
  const { rows } = await sql<{ id: string }>`
    SELECT x.id FROM jsonb_to_recordset(${JSON.stringify(works)}::jsonb) AS x(id text, "assetId" uuid, "on" date)
    WHERE EXISTS (
      SELECT FROM maintenance.work_order w WHERE w.asset_id = x."assetId" AND w.status <> 'CANCELLED'
        AND (w.proposed_at AT TIME ZONE ${timeZone}::text)::date <= x."on" + ${days}::integer
        AND (w.closed_at IS NULL OR (w.closed_at AT TIME ZONE ${timeZone}::text)::date >= x."on" - ${days}::integer)
    )`.execute(transaction);
  return new Set(rows.map(({ id }) => id));
}
