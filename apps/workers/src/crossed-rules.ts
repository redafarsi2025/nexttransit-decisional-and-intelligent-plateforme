// Les règles qui rapprochent deux faits enregistrés et qui se contredisent (docs/gate-0/08-regles-du-moteur.md, règles 1,
// 3 et 4). Chaque module donne ses faits ; ici ils se comparent à ce que le client a réglé. Sans réglage, rien n'est jugé.
// Un constat dit deux faits à vérifier : jamais une faute, ni une personne.
import { repairExpenses, useSinceFuel, useWhileStopped } from '@nexttransit/assets';
import { compareExact } from '@nexttransit/calculation-engine';
import { ongoing, type RuleFinding, type RuleParameters, type RuleReport } from '@nexttransit/contracts';
import { tenantCurrency, tenantToday, type TenantTransaction } from '@nexttransit/database';
import { readRuleParameters } from '@nexttransit/decision';
import { coveredByOrder, firstOrderDay, openStops } from '@nexttransit/maintenance';

type Judged = RuleReport & { insufficient: { recordId: string; periodKey: string }[] };

/** En attente de réglage : aucune période jugée, une exception d'avant s'arrête sans être dite corrigée. */
const awaiting: RuleReport = { findings: [], periods: [], insufficient: [] };
const judging = (): Judged => ({ findings: [], periods: [ongoing], insufficient: [] });
const unknown = (recordId: string) => ({ recordId, periodKey: ongoing });

const more = (value: string | null, limit: string | undefined) => value !== null && limit !== undefined && compareExact(value, limit) > 0;
const reached = (value: string | null, limit: string | undefined) =>
  value !== null && limit !== undefined && compareExact(value, limit) >= 0;

const valueOf = <Meter extends { kind: 'KM' | 'HOURS' }>(meters: readonly Meter[], kind: Meter['kind']) =>
  meters.find((meter) => meter.kind === kind);

/**
 * CX-STP-01, à l'arrêt mais utilisé : un plein après le jour où l'arrêt commence, ou un compteur qui avance pendant
 * l'arrêt de plus que la marge du client. Une seule preuve suffit, et les deux ne font qu'un constat. Une avance qui a pu
 * avoir lieu avant l'arrêt ne prouve rien : elle est comptée « non jugée ».
 */
export async function usedWhileStopped(transaction: TenantTransaction): Promise<RuleReport> {
  const margins = await readRuleParameters(transaction, 'CX-STP-01');
  if (margins === null) return awaiting;
  const report = judging();
  const marginOf = { KM: margins.marginKm, HOURS: margins.marginHours };
  for (const stopped of await useWhileStopped(transaction, await openStops(transaction))) {
    const { assetId, entityId, code, startedAt, startedOn, fuel, meters } = stopped;
    const beyond = (kind: 'KM' | 'HOURS') => {
      const during = valueOf(meters, kind)?.during ?? null;
      return more(during, marginOf[kind]) ? during : null;
    };
    const [advancedKm, advancedHours] = [beyond('KM'), beyond('HOURS')];
    if (fuel === null && advancedKm === null && advancedHours === null) {
      const maybeBefore = meters.some(({ kind, sinceBefore }) => more(sinceBefore, marginOf[kind]));
      // Il a bougé, mais dans une unité pour laquelle le client n'a pas donné de marge : rien ne dit que c'est normal.
      const unset = meters.every(({ kind }) => marginOf[kind] === undefined);
      const moved = meters.some(({ during, sinceBefore }) => more(during, '0') || more(sinceBefore, '0'));
      if (maybeBefore || (unset && moved)) report.insufficient.push(unknown(assetId));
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
        marginKm: margins.marginKm ?? null,
        marginHours: margins.marginHours ?? null,
      },
      window: { from: startedOn, to: null },
    });
  }
  return report;
}

/**
 * CX-FUL-01, roule sans plein enregistré : l'usage depuis le dernier plein atteint ce que le client a fixé. Un
 * équipement sans aucun plein connu n'est pas jugé, car ses pleins ne sont pas suivis. Tant que les pleins des derniers
 * jours ne sont peut-être pas saisis, rien n'est conclu.
 */
export async function usedWithoutFuel(transaction: TenantTransaction): Promise<RuleReport> {
  const limits = await readRuleParameters(transaction, 'CX-FUL-01');
  if (limits === null) return awaiting;
  const report = judging();
  const limitOf = { KM: limits.usedKm, HOURS: limits.usedHours };
  for (const { assetId, entityId, code, lastFuelOn, meters } of await useSinceFuel(transaction)) {
    const beyond = meters.filter(({ kind, checked }) => reached(checked, limitOf[kind]));
    const seenOn = beyond.flatMap(({ checkedOn }) => checkedOn ?? []).sort().at(-1);
    if (seenOn === undefined) {
      const readable = meters.some(({ kind }) => limitOf[kind] !== undefined);
      if (!readable || meters.some(({ kind, latest }) => reached(latest, limitOf[kind]))) report.insufficient.push(unknown(assetId));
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
        limitKm: limits.usedKm ?? null,
        limitHours: limits.usedHours ?? null,
      },
      window: { from: lastFuelOn, to: null },
    });
  }
  return report;
}

/**
 * CX-WKO-01, réparation sans ordre de travail : une dépense de pièces ou d'atelier d'au moins le montant du client, et
 * aucun ordre du même équipement dans les jours autour. Elle attend que ces jours soient passés, et ne regarde pas les
 * dépenses d'avant le premier ordre du client : il n'écrivait pas encore d'ordres.
 */
export async function repairedWithoutOrder(transaction: TenantTransaction): Promise<RuleReport> {
  const settings = await readRuleParameters(transaction, 'CX-WKO-01');
  if (settings === null) return awaiting;
  const { minimumAmount, nearbyDays } = settings as Required<RuleParameters>;
  const report = judging();
  const from = await firstOrderDay(transaction);
  if (from === null) return report;
  const days = Number(nearbyDays);
  const currency = await tenantCurrency(transaction);
  const until = dayBefore(await tenantToday(transaction), days + 1);
  const expenses = await repairExpenses(transaction, { from, until, minimum: minimumAmount, currency });
  const dated = expenses.flatMap(({ id, asset, spentOn }) => (asset === null ? [] : [{ id, assetId: asset.id, on: spentOn }]));
  const covered = await coveredByOrder(transaction, dated, days);
  for (const { id, spentOn, nature, amount, currency: paidIn, asset } of expenses) {
    if (covered.has(id)) continue;
    if (asset === null || paidIn !== currency) {
      report.insufficient.push(unknown(id));
      continue;
    }
    report.findings.push(repair({ id, spentOn, nature, amount, currency }, asset, { minimumAmount, nearbyDays: days }));
  }
  return report;
}

type Repair = Extract<RuleFinding['facts'], { kind: 'REPAIR_WITHOUT_ORDER' }>;
type Repaired = NonNullable<Awaited<ReturnType<typeof repairExpenses>>[number]['asset']>;

function repair(
  { id, ...expense }: Pick<Repair, 'spentOn' | 'nature' | 'amount' | 'currency'> & { id: string },
  { entityId, code }: Repaired,
  settings: Pick<Repair, 'minimumAmount' | 'nearbyDays'>,
): RuleFinding {
  return {
    recordType: 'EXPENSE',
    recordId: id,
    periodKey: ongoing,
    subject: { entityId },
    // L'équipement réparé, jamais le fournisseur, qui peut être une personne.
    label: code,
    responsibleId: null,
    facts: { kind: 'REPAIR_WITHOUT_ORDER', ...expense, ...settings },
    window: { from: expense.spentOn, to: expense.spentOn },
  };
}

function dayBefore(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}
