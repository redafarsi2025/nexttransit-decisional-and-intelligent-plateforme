// Ce que ce module donne aux règles CAE (annexe H) : l'entretien dû (CAE-01), la panne qui revient (CAE-03) et l'arrêt trop
// long ou sans ordre (CAE-04). Les limites sont celles du client : le préavis et la tolérance dans ses plans, le reste dans
// le réglage de la règle. Un constat ne dit ni la cause, ni une personne.
import { judgeRepeat, judgeService, judgeStop, type RuleResult } from '@nexttransit/calculation-engine';
import { judgedKey, ongoing, type RuleFinding, type RuleReport } from '@nexttransit/contracts';
import { shiftDay, sql, tenantPeriod, tenantTimeZone, tenantToday, type TenantTransaction } from '@nexttransit/database';
import type { AssetId, OperationalEntityId } from '@nexttransit/domain';
import type { Reader } from './caller.js';
import { closedRepairs, systemsOf } from './repairs.js';
import { serviceDuesOf, type AssetServiceDue, type ServicedAsset } from './service-dues.js';

const isSignalled = (result: RuleResult) => result === 'FAIL' || result === 'REVIEW_REQUIRED';

interface FollowedAsset {
  id: AssetId;
  entityId: OperationalEntityId;
  code: string;
}
/** Les équipements en service, avec l'entité que vise une alerte. */
async function assetsInService(transaction: TenantTransaction): Promise<Map<string, FollowedAsset>> {
  const { rows } = await sql<FollowedAsset>`
    SELECT a.id, a.entity_id AS "entityId", a.internal_code AS code FROM assets.asset a
    WHERE a.lifecycle IN ('ACTIVE', 'IN_TRANSFER')`.execute(transaction);
  return new Map(rows.map((row) => [row.id, row]));
}

// ————— CAE-01 —————

/** Le critère qui fait l'état ; le premier à échéance, s'il en est. */
function decidingCriterion({ state, deciding, criteria }: AssetServiceDue) {
  const able = criteria.filter((one) => (state === 'UPCOMING' ? one.likelyReached : one.state === state));
  return able.find(({ kind }) => kind === deciding) ?? able[0];
}

/**
 * CAE-01 : chaque entretien bientôt dû, dû ou en retard, d'après le premier seuil atteint de son plan. Un entretien fait
 * recommence le cycle. Sans dernier entretien ou sans compteur, rien n'est conclu. `equipment` vient du module Actifs.
 */
export async function servicesDue(transaction: TenantTransaction, equipment: readonly ServicedAsset[]): Promise<RuleReport> {
  const inService = await assetsInService(transaction);
  const { dues, assetsWithoutPlan } = await serviceDuesOf(transaction, equipment);
  const findings: RuleFinding[] = [];
  const insufficient: RuleReport['insufficient'] = [];
  const judged = new Map<string, Readonly<Record<string, unknown>>>();
  const lastDone = new Map<string, string>();
  for (const due of dues) {
    const asset = inService.get(due.asset.id);
    if (!asset) continue;
    // Un constat par équipement et par plan : la clé de période porte le plan.
    const periodKey = due.plan.id.toUpperCase();
    const { result, stage } = judgeService(due);
    const criterion = decidingCriterion(due);
    const doneOn = due.lastService?.doneOn;
    if (result === 'INSUFFICIENT_DATA' || doneOn === undefined) {
      insufficient.push({ recordId: asset.id, periodKey });
      continue;
    }
    judged.set(judgedKey(asset.id, periodKey), {});
    lastDone.set(judgedKey(asset.id, periodKey), doneOn);
    if (!isSignalled(result) || criterion === undefined || due.state === 'UNKNOWN') continue;
    findings.push({
      recordType: 'ASSET',
      recordId: asset.id,
      periodKey,
      subject: { entityId: asset.entityId },
      label: asset.code,
      responsibleId: null,
      facts: {
        kind: 'SERVICE_DUE',
        plan: due.plan.name,
        state: due.state,
        criterion: criterion.kind,
        remaining: criterion.kind === 'DAYS' ? null : criterion.remaining,
        dueOn: criterion.dueOn,
        projected: criterion.projected,
        notice: criterion.notice,
        tolerance: criterion.tolerance,
        lastDoneOn: doneOn,
        order: due.workOrder?.number ?? null,
        stage: `${doneOn}/${String(stage)}`,
        doubt: result === 'REVIEW_REQUIRED' ? 'ESTIMATED' : null,
      },
      window: { from: doneOn, to: null },
    });
  }
  // Plus dû sans qu'aucun entretien n'ait été fait : le plan ou un relevé a changé, rien n'est corrigé. Une échéance
  // seulement estimée se dément par un relevé.
  const undermined: RuleReport['undermined'] = (assetId, periodKey, { lastDoneOn, state }) => {
    const current = lastDone.get(judgedKey(assetId, periodKey));
    return current !== undefined && state !== 'UPCOMING' && current <= String(lastDoneOn);
  };
  return {
    findings,
    periods: [...new Set(dues.map(({ plan }) => plan.id.toUpperCase()))],
    insufficient,
    unseen: assetsWithoutPlan,
    judged,
    undermined,
    awaiting: dues.length === 0,
    proof: 'stage',
  };
}

// ————— CAE-03 —————

/** Un code de système sert de clé de période, qui n'admet pas le souligné. */
const periodOf = (systemCode: string) => systemCode.replaceAll('_', '-');

/**
 * CAE-03 : le même système du même équipement réparé au moins `repairCount` fois dans les derniers jours du client. Un ordre
 * qui touche deux systèmes compte pour chacun. Le constat rapproche des réparations ; il ne dit pas que la dernière est ratée.
 */
export async function systemsRepairedAgain(
  transaction: TenantTransaction,
  reader: Reader,
  settings: { repairCount: number; windowDays: number },
): Promise<RuleReport> {
  const inService = await assetsInService(transaction);
  const { rows: systems } = await sql<{ code: string; label: { fr: string; ar: string; en: string } }>`
    SELECT i.code, json_build_object('fr', i.label_fr, 'ar', i.label_ar, 'en', i.label_en) AS label
    FROM packs.taxonomy_item i WHERE i.taxonomy = 'ASSET_SYSTEM' ORDER BY i.position`.execute(transaction);
  const labels = new Map(systems.map(({ code, label }) => [code, label]));
  const today = await tenantToday(transaction);
  const period = await tenantPeriod(transaction, { from: shiftDay(today, -settings.windowDays), to: today });
  const repairs = period === null ? [] : await closedRepairs(transaction, reader, period);
  const findings: RuleFinding[] = [];
  const insufficient: RuleReport['insufficient'] = [];
  let unseen = 0;
  for (const [assetId, asset] of inService) {
    const mine = repairs.filter((repair) => repair.assetId === assetId);
    const unnamed = mine.filter((repair) => systemsOf(repair).length === 0).length;
    const touched = new Set(mine.flatMap(systemsOf));
    if (touched.size === 0 && unnamed >= settings.repairCount) unseen += 1;
    for (const systemCode of touched) {
      const same = mine.filter((repair) => systemsOf(repair).includes(systemCode));
      const found = same.filter((repair) => repair.found.includes(systemCode)).length;
      const result = judgeRepeat({ found, declared: same.length - found, unnamed, count: settings.repairCount });
      const periodKey = periodOf(systemCode);
      if (result === 'INSUFFICIENT_DATA') insufficient.push({ recordId: assetId, periodKey });
      const [first, last, system] = [same[0], same.at(-1), labels.get(systemCode)];
      if (!isSignalled(result) || !first || !last || !system) continue;
      findings.push({
        recordType: 'ASSET',
        recordId: assetId,
        periodKey,
        subject: { entityId: asset.entityId },
        label: asset.code,
        responsibleId: null,
        facts: {
          kind: 'SAME_SYSTEM_REPAIRED',
          systemCode,
          system,
          repairs: same.length,
          firstOn: first.closedOn,
          lastOn: last.closedOn,
          lastAt: last.closedAt.toISOString(),
          ...settings,
          doubt: result === 'REVIEW_REQUIRED' ? 'DECLARED_SYSTEM' : null,
        },
        window: { from: first.closedOn, to: last.closedOn },
      });
    }
  }
  return {
    findings,
    periods: systems.map(({ code }) => periodOf(code)),
    insufficient,
    unseen,
    settings,
    followed: new Set(inService.keys()),
    proof: 'lastAt',
  };
}

// ————— CAE-04 —————

/**
 * CAE-04 : un équipement à l'arrêt depuis au moins les jours du client, ou en panne sans aucun ordre de travail ouvert depuis
 * le début de l'arrêt. Un arrêt planifié ne se compte qu'après sa fin prévue. Un ordre préparé d'avance, sans arrêt, ne
 * déclenche rien : la règle part de l'arrêt, jamais de l'ordre. Un entretien prévu avant la panne ne la répare pas : seul
 * un ordre correctif, ou un ordre ouvert depuis l'arrêt, dit que l'atelier s'en occupe.
 */
export async function stopsTooLong(
  transaction: TenantTransaction,
  settings: { stoppedDays: number | null; withoutOrderDays: number | null },
): Promise<RuleReport> {
  const inService = await assetsInService(transaction);
  const timeZone = await tenantTimeZone(transaction);
  const { rows } = await sql<{ assetId: AssetId; startedAt: Date; startedOn: string; countedFrom: Date; days: number; planned: boolean; hasOrder: boolean }>`
    SELECT d.asset_id AS "assetId", d.started_at AS "startedAt", to_char(d.started_at AT TIME ZONE ${timeZone}::text, 'YYYY-MM-DD') AS "startedOn",
      c.since AS "countedFrom", floor(extract(epoch FROM statement_timestamp() - c.since) / 86400)::integer AS days, d.planned,
      EXISTS (SELECT FROM maintenance.work_order w WHERE w.tenant_id = d.tenant_id AND w.asset_id = d.asset_id
        AND w.status <> 'CANCELLED' AND (w.closed_at IS NULL OR w.closed_at >= d.started_at)
        AND (w.kind = 'CORRECTIVE' OR w.proposed_at >= d.started_at)) AS "hasOrder"
    FROM maintenance.downtime_event d
    CROSS JOIN LATERAL (SELECT CASE WHEN d.planned THEN d.planned_end_at ELSE d.started_at END AS since) c
    WHERE d.ended_at IS NULL ORDER BY d.asset_id`.execute(transaction);
  const findings: RuleFinding[] = [];
  for (const { assetId, startedAt, startedOn, countedFrom, ...stop } of rows) {
    const asset = inService.get(assetId);
    const { result, tooLong, withoutOrder } = judgeStop({ ...stop, ...settings });
    if (!asset || !isSignalled(result)) continue;
    findings.push({
      recordType: 'ASSET',
      recordId: assetId,
      periodKey: ongoing,
      subject: { entityId: asset.entityId },
      label: asset.code,
      responsibleId: null,
      facts: {
        kind: 'STOPPED_TOO_LONG',
        stoppedAt: startedAt.toISOString(),
        countedFrom: countedFrom.toISOString(),
        tooLong,
        withoutOrder,
        ...settings,
        // Close pour l'ordre qui manque, l'alerte revient si l'arrêt dure ensuite trop longtemps.
        stage: `${startedAt.toISOString()}/${tooLong ? '2' : '1'}`,
        doubt: result === 'REVIEW_REQUIRED' ? 'PLANNED_STOP' : null,
      },
      window: { from: startedOn, to: null },
    });
  }
  return { findings, periods: [ongoing], insufficient: [], settings, followed: new Set(inService.keys()), proof: 'stage' };
}
