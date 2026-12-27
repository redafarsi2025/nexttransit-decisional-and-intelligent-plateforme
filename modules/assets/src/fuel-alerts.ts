// Ce que le carburant donne au moteur d'alertes (P0-FUL-01 et P0-FUL-02, annexe J). Les limites sont celles que le client a
// réglées par équipement (3.4) ; sans elles, rien n'est jugé. Un constat dit des litres à vérifier : jamais une cause, une
// personne ni un montant.
import { judgedKey, ongoing, type RuleFinding, type RuleReport } from '@nexttransit/contracts';
import { sql, tenantToday, type TenantTransaction } from '@nexttransit/database';
import type { AssetId, ExpenseId, OperationalEntityId, OrgNodeId } from '@nexttransit/domain';
import type { Reader } from './caller.js';
import { driftsInService } from './fuel.js';

/**
 * Les litres à expliquer dépassent la limite de l'équipement : le même calcul que l'écran « Carburant », sur tous ses pleins.
 * Le total suit l'équipement, comme son historique : qui ne lit que son site d'aujourd'hui apprend combien de pleins ont été
 * payés ailleurs. Une baisse ne vaut correction que si elle vient de pleins ajoutés après ceux qui avaient fait le constat.
 */
export async function fuelToExplain(transaction: TenantTransaction, reader: Reader): Promise<RuleReport> {
  const findings: RuleFinding[] = [];
  const judged = new Map<string, Readonly<Record<string, unknown>>>();
  const known = new Map<string, ReadonlyMap<string, string>>();
  let [limited, unseen] = [false, 0];
  for (const { assetId, entityId, code, setting, drift, totals, lastFillId, otherSites } of await driftsInService(transaction, reader)) {
    if (setting?.limitLitres != null) limited = true;
    if (setting?.reference == null || setting.marginPercent === null || setting.limitLitres === null || drift?.total == null || lastFillId === null) {
      unseen += 1;
      continue;
    }
    const { reference, marginPercent, limitLitres } = setting;
    const settings = { since: drift.since, meter: reference.meter, reference: reference.value, marginPercent, limitLitres, notCompared: drift.notCompared };
    // Le nombre d'intervalles non jugés compte comme un réglage : s'il change, une baisse du cumul ne prouve rien.
    judged.set(judgedKey(assetId, ongoing), settings);
    known.set(assetId, totals);
    if (drift.over !== true) {
      if (drift.notCompared > 0) unseen += 1;
      continue;
    }
    findings.push({
      recordType: 'ASSET',
      recordId: assetId,
      periodKey: ongoing,
      subject: { entityId },
      label: code,
      responsibleId: null,
      facts: { kind: 'FUEL_TO_EXPLAIN', litres: drift.total, compared: drift.compared, lastFillId, otherSites, ...settings },
      window: { from: drift.since, to: null },
    });
  }
  // Le même cumul doit se retrouver au plein du constat : sinon un plein ou un compteur a été réécrit, rien n'est expliqué.
  const undermined: RuleReport['undermined'] = (assetId, _period, { lastFillId, litres }) => known.get(assetId)?.get(String(lastFillId)) !== litres;
  return { findings, periods: [ongoing], insufficient: [], unseen, judged, undermined, awaiting: !limited };
}

/**
 * Les pleins plus grands que le réservoir en vigueur ce jour-là, depuis que le client l'a donné. Un plein annulé a cessé ;
 * un réservoir corrigé ne corrige pas le plein, il n'est plus vérifié. `followed` : les pleins déjà au registre.
 */
export async function fillsOverTank(transaction: TenantTransaction, followed: readonly string[]): Promise<RuleReport> {
  const today = await tenantToday(transaction);
  // Le réglage d'un jour vaut en entier ; le dernier écrit pour ce jour remplace les autres (3.4).
  const tanks = sql`tank AS MATERIALIZED (
    SELECT DISTINCT ON (f.asset_id, f.valid_from) f.valid_from, f.tank_litres FROM assets.fuel_setting f
    WHERE f.valid_from <= ${today}::date ORDER BY f.asset_id, f.valid_from, f.created_at DESC, f.id DESC
  ), fill AS MATERIALIZED (
    SELECT e.id, e.asset_id, e.org_node_id, e.spent_on, e.litres, e.cancelled_at IS NOT NULL AS cancelled, (
      SELECT f.tank_litres FROM assets.fuel_setting f WHERE f.tenant_id = e.tenant_id AND f.asset_id = e.asset_id AND f.valid_from <= e.spent_on
      ORDER BY f.valid_from DESC, f.created_at DESC, f.id DESC LIMIT 1
    ) AS tank_litres
    FROM assets.expense e
    JOIN assets.expense_category c ON c.tenant_id = e.tenant_id AND c.id = e.category_id AND c.nature = 'FUEL'
    WHERE e.asset_id IS NOT NULL
      AND (e.spent_on >= (SELECT min(t.valid_from) FROM tank t WHERE t.tank_litres IS NOT NULL) OR e.id = ANY(${[...followed]}::uuid[]))
  )`;
  const { rows: totals } = await sql<{ limited: boolean; unseen: number }>`
    WITH ${tanks}
    SELECT EXISTS (SELECT FROM tank t WHERE t.tank_litres IS NOT NULL) AS limited,
      (SELECT count(*)::integer FROM fill WHERE NOT cancelled AND (litres IS NULL OR tank_litres IS NULL)) AS unseen`.execute(transaction);
  const { rows } = await sql<{
    id: ExpenseId;
    assetId: AssetId;
    entityId: OperationalEntityId;
    code: string;
    elsewhere: OrgNodeId | null;
    spentOn: string;
    litres: string;
    tankLitres: string | null;
    cancelled: boolean;
    over: boolean;
  }>`
    WITH ${tanks}
    SELECT f.id, a.id AS "assetId", a.entity_id AS "entityId", a.internal_code AS code,
      CASE WHEN n.org_node_id <> f.org_node_id THEN f.org_node_id END AS elsewhere, to_char(f.spent_on, 'YYYY-MM-DD') AS "spentOn",
      trim_scale(f.litres)::text AS litres, trim_scale(f.tank_litres)::text AS "tankLitres", f.cancelled,
      NOT f.cancelled AND f.litres > f.tank_litres AS over
    FROM fill f
    JOIN assets.asset a ON a.id = f.asset_id
    JOIN org.operational_entity n ON n.tenant_id = a.tenant_id AND n.id = a.entity_id
    WHERE (NOT f.cancelled AND f.litres > f.tank_litres) OR f.id = ANY(${[...followed]}::uuid[])
    ORDER BY f.id`.execute(transaction);
  const findings: RuleFinding[] = [];
  const judged = new Map<string, Readonly<Record<string, unknown>>>();
  for (const { id, assetId, entityId, code, elsewhere, spentOn, litres, tankLitres, cancelled, over } of rows) {
    judged.set(judgedKey(id, ongoing), cancelled ? {} : { tankLitres });
    if (!over || tankLitres === null) continue;
    findings.push({
      recordType: 'EXPENSE',
      recordId: id,
      periodKey: ongoing,
      subject: elsewhere === null ? { entityId } : { nodeId: elsewhere },
      // L'équipement, jamais le fournisseur, qui peut être une personne.
      label: code,
      responsibleId: null,
      facts: { kind: 'FILL_OVER_TANK', assetId, asset: code, spentOn, litres, tankLitres },
      window: { from: spentOn, to: spentOn },
    });
  }
  const { limited, unseen } = totals[0] ?? { limited: false, unseen: 0 };
  return { findings, periods: [ongoing], insufficient: [], unseen, judged, awaiting: !limited };
}
