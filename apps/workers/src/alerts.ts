// Le moteur d'alertes en marche : pour chaque client, chaque règle lit ses faits dans le module qui les possède, puis
// modules/decision tient le registre et les alertes. Ici se réunissent les modules : aucun n'en connaît un autre.
import { documentsEnding, fillsOverTank, findQuarantinedReadings, fuelToExplain, listMeteredAssets, listTracking } from '@nexttransit/assets';
import { findContractsPastEnd } from '@nexttransit/commercial';
import {
  judgedKey,
  ongoing,
  type EngineRuleCode,
  type IndicatorCode,
  type IndicatorQuestion,
  type IndicatorReading,
  type RuleFinding,
  type RuleReport,
} from '@nexttransit/contracts';
import {
  callWorkerFunction,
  tenantCurrency,
  tenantPeriod,
  tenantToday,
  type Database,
  type TenantTransaction,
} from '@nexttransit/database';
import {
  applyReport,
  findCasesWithoutDecider,
  findOverdueActions,
  findOverdueCases,
  findOverdueReviews,
  followAlerts,
  followedPeriods,
  followedRecords,
  readRuleParameters,
  recordFailure,
  type Engine,
} from '@nexttransit/decision';
import { RuleViolation, type TenantId } from '@nexttransit/domain';
import { membersWith } from '@nexttransit/identity';
import { findBlockedBatches } from '@nexttransit/ingestion';
import { listTargets, targetReached, verifyReading, type IndicatorTarget } from '@nexttransit/kpi';
import { downtimeIndicators, findMeasurementsAtLimit, repairHistory, repairsRepeated, serviceIndicators, servicesDue, serviceUsageDays } from '@nexttransit/maintenance';
import { settings } from '@nexttransit/settings';
import { forgetParts } from '@nexttransit/sync';
import type { JobsOptions } from 'bullmq';
import { costAboveGroup, sameSystemRepaired, stoppedTooLong } from './cae-rules.js';
import { everything } from './everything.js';
import { repairedWithoutOrder, usedWhileStopped, usedWithoutFuel } from './crossed-rules.js';
import { runTenantJob } from './tenant-job.js';

/** Réglages techniques du passage, pas des seuils métier : ceux-là sont choisis par chaque client. */
export const alertWatch = {
  everyMs: settings.alerts.watchEveryMinutes * 60_000,
  // Une seule tâche en attente par client : un passage plus long que l'intervalle n'en empile pas d'autres.
  jobOptions: { removeOnComplete: true, removeOnFail: true } satisfies JobsOptions,
} as const;

export interface AlertQueue {
  add: (name: string, data: { tenantId: TenantId }, options: JobsOptions & { jobId: string }) => Promise<unknown>;
}

/** Met en file un passage pour chaque client qui a une règle à vérifier. */
export async function watchTenants(database: Database, queue: AlertQueue): Promise<number> {
  const tenants = await callWorkerFunction(database, 'decision.tenants_to_watch');
  for (const { tenant_id: tenantId } of tenants) {
    await queue.add('alerts', { tenantId }, { ...alertWatch.jobOptions, jobId: tenantId });
  }
  return tenants.length;
}

const now = async (find: Promise<RuleFinding[]>): Promise<RuleReport> => ({ findings: await find, periods: [ongoing], insufficient: [] });

const engineOf = (transaction: TenantTransaction): Engine => ({
  membersWith: (permissions, node) => membersWith(transaction, permissions, node),
});

/** Les équipements en service et leurs compteurs : ce que lisent les entretiens. */
const meteredAssets = async (transaction: TenantTransaction) =>
  listMeteredAssets(transaction, everything, { usageDays: await serviceUsageDays(transaction) });

const rules: Record<EngineRuleCode, (transaction: TenantTransaction) => Promise<RuleReport>> = {
  'KP-TGT-01': indicatorsBelowTarget,
  'CN-END-01': (transaction) => now(findContractsPastEnd(transaction)),
  'DC-OPN-01': (transaction) => now(findOverdueCases(transaction)),
  'DC-ACT-01': (transaction) => now(findOverdueActions(transaction)),
  'DC-OUT-01': (transaction) => now(findOverdueReviews(transaction)),
  'DQ-IMP-01': (transaction) => now(findBlockedBatches(transaction)),
  'CX-STP-01': usedWhileStopped,
  'CX-FUL-01': usedWithoutFuel,
  'CX-WKO-01': repairedWithoutOrder,
  'CX-DEC-01': (transaction) => now(findCasesWithoutDecider(transaction, engineOf(transaction).membersWith)),
  'P0-INS-02': (transaction) => findMeasurementsAtLimit(transaction, 'P0-INS-02'),
  'P0-INS-03': (transaction) => findMeasurementsAtLimit(transaction, 'P0-INS-03'),
  'P0-INS-04': (transaction) => findMeasurementsAtLimit(transaction, 'P0-INS-04'),
  'P0-FUL-01': (transaction) => fuelToExplain(transaction, everything),
  'P0-FUL-02': async (transaction) => fillsOverTank(transaction, await followedRecords(transaction, 'P0-FUL-02')),
  'CAE-01': async (transaction) => servicesDue(transaction, await meteredAssets(transaction)),
  'CAE-02': costAboveGroup,
  'CAE-03': sameSystemRepaired,
  'CAE-04': stoppedTooLong,
  'CAE-05': (transaction) => documentsEnding(transaction, everything),
  'CAE-06': findQuarantinedReadings,
};

/**
 * Un passage complet pour un client. Une transaction par règle : une règle en défaut n'arrête pas les autres, et le
 * registre dit qu'elle n'a pas été vérifiée. Rend les règles en défaut.
 */
export async function runAlertEngine(database: Database, jobData: unknown): Promise<EngineRuleCode[]> {
  const failed: EngineRuleCode[] = [];
  for (const code of Object.keys(rules) as EngineRuleCode[]) {
    try {
      await runTenantJob(database, jobData, (transaction) => applyReport(transaction, engineOf(transaction), code, () => rules[code](transaction)));
    } catch (error) {
      await runTenantJob(database, jobData, (transaction) => recordFailure(transaction, code));
      failed.push(code);
      // Ni le client ni une valeur, que le texte d'une erreur de la base peut citer : la règle, l'erreur et son code.
      console.error(`Règle ${code} non vérifiée : ${describe(error)}`);
    }
  }
  await runTenantJob(database, jobData, (transaction) => followAlerts(transaction, engineOf(transaction)));
  // Même quand plus personne n'envoie rien : des octets non contrôlés ne restent pas.
  await runTenantJob(database, jobData, (transaction) => forgetParts(transaction, { keepDays: settings.field.partKeepDays }));
  return failed;
}

function describe(error: unknown): string {
  if (!(error instanceof Error)) return 'erreur inconnue';
  const { code, constraint } = error as { code?: unknown; constraint?: unknown };
  return [error.name, code, constraint].filter((one) => typeof one === 'string').join(', ');
}

type Tracked = Awaited<ReturnType<typeof listTracking>>;
/** Lit une fois ce que tous les lieux partagent, puis répond lieu par lieu. */
type TargetSource = (
  transaction: TenantTransaction,
  tracked: Tracked,
  period: IndicatorQuestion['period'],
) => Promise<(question: IndicatorQuestion) => Promise<IndicatorReading> | IndicatorReading>;

/** Où se calcule un indicateur qui peut avoir une cible. Un indicateur absent d'ici n'est pas vérifié. */
const targeted: Partial<Record<IndicatorCode, TargetSource>> = {
  'FL-01': (transaction, tracked) => Promise.resolve((question) => downtimeIndicators['FL-01'](transaction, everything, question, tracked)),
  'FL-03': async (transaction) => {
    const equipment = await meteredAssets(transaction);
    return (question) => serviceIndicators['FL-03'](transaction, everything, question, equipment);
  },
  'FL-07': async (transaction, _tracked, period) => {
    const windowDays = (await readRuleParameters(transaction, 'CAE-03'))?.windowDays;
    const history = await repairHistory(transaction, everything, period, windowDays === undefined ? null : Number(windowDays));
    return (question) => repairsRepeated(history, question);
  },
};

/** `computed` : les lieux et les mois dont le chiffre a pu être calculé (`judgedKey`). */
type MonthlyReport = RuleReport & { periods: string[]; computed: Set<string> };

/**
 * KP-TGT-01 : le chiffre du registre, lieu par lieu, comparé à la cible du client. Le mois en cours n'est pas jugé : seul
 * le dernier mois complet l'est, et ceux dont une alerte est encore ouverte. Sans donnée, rien n'est conclu. Les ordres d'un
 * mois passé ne changent plus : sa part d'entretiens à temps ou de réparations répétées ne remonte que si un réglage ou le
 * parc a changé. Ce n'est pas une correction. Un arrêt déclaré après coup, lui, corrige le mois (FL-01).
 */
async function indicatorsBelowTarget(transaction: TenantTransaction): Promise<RuleReport> {
  const computed = new Set<string>();
  const report: MonthlyReport = {
    findings: [],
    periods: [],
    insufficient: [],
    computed,
    undermined: (siteId, periodKey) => !periodKey.startsWith('FL-01:') && computed.has(judgedKey(siteId, periodKey)),
  };
  const targets = (await listTargets(transaction)).filter(({ code }) => targeted[code] !== undefined);
  if (targets.length === 0) return report;
  const followed = await followedPeriods(transaction, 'KP-TGT-01');
  const [year, month] = (await tenantToday(transaction)).split('-').map(Number) as [number, number];
  const lastMonth = new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 7);
  for (const target of targets) {
    const mine = followed.filter((key) => key.startsWith(`${target.code}:`)).map((key) => key.slice(target.code.length + 1));
    for (const month of new Set([lastMonth, ...mine])) await judgeMonth(transaction, target, month, report);
  }
  return report;
}

async function judgeMonth(
  transaction: TenantTransaction,
  target: IndicatorTarget,
  month: string,
  report: MonthlyReport,
): Promise<void> {
  const source = targeted[target.code];
  const [year, number] = month.split('-').map(Number) as [number, number];
  const to = new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10);
  const period = await tenantPeriod(transaction, { from: `${month}-01`, to });
  if (!source || !period) return;
  const periodKey = `${target.code}:${month}`;
  report.periods.push(periodKey);
  const tracked = await listTracking(transaction, everything, { from: period.from, until: period.to });
  const currency = await tenantCurrency(transaction);
  const read = await source(transaction, tracked, period);
  for (const [siteId, label] of new Map(tracked.map((asset) => [asset.siteId, asset.siteName]))) {
    const question: IndicatorQuestion = { subject: { kind: 'NODE', id: siteId, nodes: [siteId] }, period, currency, meter: null };
    const reading = await read(question);
    if (reading.outcome.status !== 'COMPUTED' || !verified(target, question, reading)) {
      report.insufficient.push({ recordId: siteId, periodKey });
      continue;
    }
    report.computed.add(judgedKey(siteId, periodKey));
    const { value } = reading.outcome;
    if (targetReached(target, value, target.target) !== false) continue;
    report.findings.push({
      recordType: 'ORG_NODE',
      recordId: siteId,
      periodKey,
      subject: { nodeId: siteId },
      label,
      responsibleId: target.responsibleId,
      facts: {
        kind: 'INDICATOR_BELOW_TARGET',
        indicator: target.code,
        version: target.version,
        assumption: target.assumption,
        value,
        target: target.target,
        firstDay: period.firstDay,
        lastDay: period.lastDay,
      },
      window: { from: period.firstDay, to: period.lastDay },
    });
  }
}

/** Un chiffre que le registre refuse, faute de pouvoir montrer toutes ses lignes, ne conclut rien. */
function verified(target: IndicatorTarget, question: IndicatorQuestion, reading: Parameters<typeof verifyReading>[2]): boolean {
  try {
    verifyReading(target, question, reading);
    return true;
  } catch (error) {
    if (error instanceof RuleViolation) return false;
    throw error;
  }
}
