// Le prix de l'attente (§13.7, §14.13 ; mission 3.13), côté lecture : les lignes de coût d'une option et l'état de
// l'équipement du dossier. La base chiffre et fait les totaux ; le coût d'une journée d'arrêt se lit avec son propre droit.
import type { DailyCostState, OptionCosts } from '@nexttransit/contracts';
import { sql, type OptionCostLine, type TenantTransaction } from '@nexttransit/database';
import type { AssetId } from '@nexttransit/domain';

type Daily = Extract<OptionCostLine, { kind: 'STOP' }>['daily'];

/** Pas réglé, illisible ou connu : trois cas à part. Sans le droit, on ne dit même pas s'il est réglé. */
const dailyState = (daily: Daily, readable: boolean): DailyCostState =>
  !readable ? { state: 'HIDDEN' } : daily === null ? { state: 'UNSET' } : { state: 'KNOWN', ...daily };

/** Les lignes d'une option pour cette personne ; sans le droit de lire le coût des arrêts, le total qui en dépend est masqué. */
export function costsFor(lines: readonly OptionCostLine[], net: string | null, readsStops: boolean): OptionCosts {
  const hidden = !readsStops && lines.some((line) => line.kind === 'STOP' && line.days !== null && Number(line.days) > 0);
  return {
    lines: lines.map((line) =>
      line.kind === 'STOP' ? { ...line, daily: dailyState(line.daily, readsStops), amount: hidden ? null : line.amount } : line,
    ),
    net: hidden ? null : net,
    hidden,
  };
}

export interface SubjectState {
  stoppedSince: Date | null;
  daily: DailyCostState;
}

/** L'équipement maintenant : à l'arrêt ou non, et ce que coûte une journée. */
export async function readSubjectNow(transaction: TenantTransaction, assetId: AssetId, readsStops: boolean): Promise<SubjectState> {
  const { rows } = await sql<{ stoppedSince: Date | null; daily: Daily }>`
    SELECT (SELECT e.started_at FROM maintenance.downtime_event e
        WHERE e.tenant_id = a.tenant_id AND e.asset_id = a.id AND e.ended_at IS NULL) AS "stoppedSince",
      decision.daily_stop_cost(a.tenant_id, a.id, decision.today(a.tenant_id)) AS daily
    FROM assets.asset a WHERE a.id = ${assetId}`.execute(transaction);
  return { stoppedSince: rows[0]?.stoppedSince ?? null, daily: dailyState(rows[0]?.daily ?? null, readsStops) };
}
