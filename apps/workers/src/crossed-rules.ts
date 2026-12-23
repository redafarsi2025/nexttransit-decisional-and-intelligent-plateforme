// Les règles qui rapprochent deux faits enregistrés et qui se contredisent (docs/gate-0/08-regles-du-moteur.md, règles 1,
// 3 et 4). Chaque module donne ses faits ; ici ils se comparent à ce que le client a réglé. Sans réglage, rien n'est jugé.
// Un constat dit deux faits à vérifier : jamais une faute, ni une personne.
import { repairExpenses, useSinceFuel, useWhileStopped } from '@nexttransit/assets';
import { compareExact } from '@nexttransit/calculation-engine';
import { ongoing, type RuleFinding, type RuleParameters, type RuleReport } from '@nexttransit/contracts';
import { tenantCurrency, tenantToday, type TenantTransaction } from '@nexttransit/database';
import { readRuleParameters } from '@nexttransit/decision';
import { coveredByOrder, firstOrderDay, openStops } from '@nexttransit/maintenance';

/** En attente de réglage : aucune période jugée, une exception d'avant s'arrête sans être dite corrigée. */
const awaiting: RuleReport = { findings: [], periods: [], insufficient: [] };
/** Les mêmes noms que dans les faits du constat : le moteur les compare. */
const judging = <Settings extends Record<string, unknown>>(settings: Settings) => ({
  findings: [] as RuleFinding[],
  periods: [ongoing],
  insufficient: [] as RuleReport['insufficient'],
  unseen: 0,
  settings,
});
const unknown = (recordId: string) => ({ recordId, periodKey: ongoing });

const more = (value: string | null, limit: string | undefined) => value !== null && limit !== undefined && compareExact(value, limit) > 0;
const reached = (value: string | null, limit: string | undefined) =>
  value !== null && limit !== undefined && compareExact(value, limit) >= 0;

const valueOf = <Meter extends { kind: 'KM' | 'HOURS' }>(meters: readonly Meter[], kind: Meter['kind']) =>
  meters.find((meter) => meter.kind === kind);

/**
 * CX-STP-01, à l'arrêt mais utilisé : un plein après le jour où l'arrêt commence, ou un compteur qui avance pendant
 * l'arrêt de plus que la marge du client. Une seule preuve suffit, et les deux ne font qu'un constat. Une avance qui a pu
 * avoir lieu avant l'arrêt ne prouve rien : elle est comptée « non jugée ». Chaque compteur se juge seul : l'un, immobile,
 * ne dit rien de l'autre.
 */
export async function usedWhileStopped(transaction: TenantTransaction): Promise<RuleReport> {
  const margins = await readRuleParameters(transaction, 'CX-STP-01');
  if (margins === null) return awaiting;
  const report = judging({ marginKm: margins.marginKm ?? null, marginHours: margins.marginHours ?? null });
  const marginOf = { KM: margins.marginKm, HOURS: margins.marginHours };
  for (const stopped of await useWhileStopped(transaction, await openStops(transaction))) {
    const { assetId, entityId, code, startedAt, startedOn, fuel, meters } = stopped;
    const beyond = (kind: 'KM' | 'HOURS') => {
      const during = valueOf(meters, kind)?.during ?? null;
      return more(during, marginOf[kind]) ? during : null;
    };
    const [advancedKm, advancedHours] = [beyond('KM'), beyond('HOURS')];
    if (fuel === null && advancedKm === null && advancedHours === null) {
      const doubtful = meters.some(({ kind, during, sinceBefore }) =>
        // Il a bougé dans une unité pour laquelle le client n'a pas donné de marge : rien ne dit que c'est normal.
        marginOf[kind] === undefined ? more(during, '0') || more(sinceBefore, '0') : more(sinceBefore, marginOf[kind]),
      );
      if (doubtful) report.insufficient.push(unknown(assetId));
      // Aucun compteur vu pendant l'arrêt : l'absence de plein ne suffit pas à dire qu'il n'a pas bougé.
      else if (meters.every(({ during }) => during === null)) report.unseen += 1;
      continue;
    }
    report.findings.push({
      recordType: 'ASSET',
      recordId: assetId,
      periodKey: ongoing,
      subject: { entityId },
      label: code,
      responsibleId: null,
      facts: {
        kind: 'USED_WHILE_STOPPED',
        stoppedAt: startedAt.toISOString(),
        fuelEntries: fuel?.entries ?? 0,
        firstFuelOn: fuel?.firstOn ?? null,
        lastFuelOn: fuel?.lastOn ?? null,
        advancedKm,
        advancedHours,
        ...report.settings,
      },
      window: { from: startedOn, to: null },
    });
  }
  return report;
}

/**
 * CX-FUL-01, roule sans plein enregistré : l'usage depuis le dernier plein atteint ce que le client a fixé. Un
 * équipement sans aucun plein connu n'est pas jugé, car ses pleins ne sont pas suivis. Tant que les pleins des derniers
 * jours ne sont peut-être pas saisis, rien n'est conclu. Les kilomètres ou les heures suffisent, dès que l'un des deux
 * réglés a avancé.
 */
export async function usedWithoutFuel(transaction: TenantTransaction): Promise<RuleReport> {
  const limits = await readRuleParameters(transaction, 'CX-FUL-01');
  if (limits === null) return awaiting;
  const report = judging({ limitKm: limits.usedKm ?? null, limitHours: limits.usedHours ?? null });
  const limitOf = { KM: limits.usedKm, HOURS: limits.usedHours };
  const fleet = await useSinceFuel(transaction);
  for (const { assetId, entityId, code, lastFuelOn, overdue, meters } of fleet) {
    const beyond = meters.filter(({ kind, checked }) => reached(checked, limitOf[kind]));
    const seenOn = beyond.flatMap(({ checkedOn }) => checkedOn ?? []).sort().at(-1);
    if (seenOn === undefined) {
      const moved = (set: boolean) => meters.some(({ kind, latest }) => (limitOf[kind] !== undefined) === set && more(latest, '0'));
      const notEntered = meters.some(({ kind, latest }) => reached(latest, limitOf[kind]));
      if (notEntered || (moved(false) && !moved(true))) report.insufficient.push(unknown(assetId));
      // Ni plein ni compteur depuis plus longtemps que d'habitude : personne ne sait s'il a roulé.
      else if (overdue && meters.every(({ latest }) => latest === null)) report.unseen += 1;
      continue;
    }
    report.findings.push({
      recordType: 'ASSET',
      recordId: assetId,
      periodKey: ongoing,
      subject: { entityId },
      label: code,
      responsibleId: null,
      facts: {
        kind: 'USED_WITHOUT_FUEL',
        lastFuelOn,
        seenOn,
        usedKm: valueOf(beyond, 'KM')?.checked ?? null,
        usedHours: valueOf(beyond, 'HOURS')?.checked ?? null,
        ...report.settings,
      },
      window: { from: lastFuelOn, to: null },
    });
  }
  // Un équipement sorti du parc, ou dont les pleins ne sont plus suivis, n'est pas « redevenu conforme ».
  return { ...report, followed: new Set(fleet.map(({ assetId }) => assetId)) };
}

/**
 * CX-WKO-01, réparation sans ordre de travail : une dépense de pièces ou d'atelier d'au moins le montant du client, et
 * aucun ordre du même équipement dans les jours autour. Elle attend que ces jours soient passés. Avant le premier ordre du
 * client, rien n'est conclu : il n'en écrivait pas encore.
 */
export async function repairedWithoutOrder(transaction: TenantTransaction): Promise<RuleReport> {
  const settings = await readRuleParameters(transaction, 'CX-WKO-01');
  if (settings === null) return awaiting;
  const { minimumAmount, nearbyDays } = settings as Required<RuleParameters>;
  const days = Number(nearbyDays);
  const report = judging({ minimumAmount, nearbyDays: days });
  const from = await firstOrderDay(transaction);
  const currency = await tenantCurrency(transaction);
  const until = dayBefore(await tenantToday(transaction), days + 1);
  const expenses = await repairExpenses(transaction, { until, minimum: minimumAmount, currency });
  const dated = expenses.flatMap(({ id, asset, spentOn }) => (asset === null ? [] : [{ id, assetId: asset.id, on: spentOn }]));
  const covered = await coveredByOrder(transaction, dated, days);
  for (const { id, spentOn, nature, amount, currency: paidIn, elsewhere, asset } of expenses) {
    if (covered.has(id)) continue;
    if (from === null || spentOn < from || asset === null || paidIn !== currency) {
      report.insufficient.push(unknown(id));
      continue;
    }
    report.findings.push({
      recordType: 'EXPENSE',
      recordId: id,
      periodKey: ongoing,
      subject: elsewhere === null ? { entityId: asset.entityId } : { nodeId: elsewhere },
      // L'équipement réparé, jamais le fournisseur, qui peut être une personne.
      label: asset.code,
      responsibleId: null,
      facts: { kind: 'REPAIR_WITHOUT_ORDER', spentOn, nature, amount, currency, ...report.settings },
      window: { from: spentOn, to: spentOn },
    });
  }
  return report;
}

function dayBefore(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}
