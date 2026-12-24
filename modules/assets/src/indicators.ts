// Les indicateurs que calcule ce module pour le registre commun : dépenses renseignées (DP-01), coût d'un actif (FL-08)
// et coût par unité d'usage (FL-09). Chaque chiffre sort avec ses lignes : les dépenses qu'il compte, et celles du même
// sujet qu'il écarte, avec leur raison. Les critères sont ceux de la liste et des coûts (countedBy).
import { recordedSpending, unitCost } from '@nexttransit/calculation-engine';
import {
  indicatorLineLimit,
  indicatorMeters,
  type IndicatorGap,
  type IndicatorLine,
  type IndicatorMeter,
  type IndicatorQuestion,
  type IndicatorReading,
} from '@nexttransit/contracts';
import { sql, type TenantTransaction } from '@nexttransit/database';
import type { AssetId, ExpenseId, OrgNodeId } from '@nexttransit/domain';
import type { Reader } from './caller.js';
import { usageCosts, type MeterProof } from './expense-costs.js';
import { countedBy } from './expenses.js';

interface ExpenseRow {
  id: ExpenseId;
  day: string;
  amount: string;
  currency: string;
  category: string;
  nodeId: OrgNodeId;
  place: string;
  assetId: AssetId | null;
  cancelled: boolean;
  imported: boolean;
  setAside: boolean;
}

/** Toutes les dépenses du sujet dans la période, annulées et autres devises comprises : ce qui n'est pas compté se montre. */
async function expensesOf(
  transaction: TenantTransaction,
  reader: Reader,
  { subject, period }: IndicatorQuestion,
): Promise<ExpenseRow[]> {
  const where = countedBy(reader, {
    from: period.firstDay,
    to: period.lastDay,
    ...(subject.kind === 'ASSET' ? { asset: subject.id as AssetId } : {}),
    ...(subject.kind === 'CONTRACT' ? { contractCode: subject.code } : {}),
  });
  const { rows } = await sql<ExpenseRow>`
    SELECT e.id, to_char(e.spent_on, 'YYYY-MM-DD') AS day, trim_scale(e.amount)::text AS amount, e.currency,
      c.name AS category, e.org_node_id AS "nodeId", n.name AS place, e.asset_id AS "assetId",
      e.cancelled_at IS NOT NULL AS cancelled, e.source_record_id IS NOT NULL AS imported,
      (e.km_issue IS NOT NULL OR e.hours_issue IS NOT NULL) AS "setAside"
    FROM assets.expense e
    JOIN assets.expense_category c ON c.tenant_id = e.tenant_id AND c.id = e.category_id
    JOIN org.org_node n ON n.tenant_id = e.tenant_id AND n.id = e.org_node_id
    WHERE ${where} ${subject.kind === 'NODE' ? sql`AND e.org_node_id = ANY(${[...subject.nodes]}::uuid[])` : sql``}
    ORDER BY e.spent_on DESC, e.id DESC
    LIMIT ${indicatorLineLimit + 1}`.execute(transaction);
  return rows;
}

const lineOf = (row: ExpenseRow, reason: IndicatorLine['reason'], counted: boolean): IndicatorLine => ({
  counted,
  reason,
  recordType: 'EXPENSE',
  recordId: row.id,
  parentId: row.assetId,
  label: row.category,
  nodeId: row.nodeId,
  place: row.place,
  day: row.day,
  startedAt: null,
  endedAt: null,
  quantity: { value: row.amount, unit: 'MONEY', currency: row.currency },
  base: null,
  origin: row.imported ? 'IMPORT' : 'ENTRY',
});

/** Les mois de la période, « AAAA-MM », bornes comprises. */
function monthsBetween(firstDay: string, lastDay: string): string[] {
  const months: string[] = [];
  let [year = 0, month = 0] = firstDay.split('-').map(Number);
  for (;;) {
    const text = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
    if (text > lastDay.slice(0, 7)) return months;
    months.push(text);
    [year, month] = month === 12 ? [year + 1, 1] : [year, month + 1];
  }
}

/** Ce que les dépenses ne disent pas, à côté du chiffre. */
async function gapsOf(
  reader: Reader,
  { period, currency }: IndicatorQuestion,
  rows: readonly ExpenseRow[],
): Promise<IndicatorGap[]> {
  const live = rows.filter(({ cancelled }) => !cancelled);
  const filled = new Set(live.filter((row) => row.currency === currency).map(({ day }) => day.slice(0, 7)));
  const empty = monthsBetween(period.firstDay, period.lastDay).filter((month) => !filled.has(month)).length;
  const others = live.filter((row) => row.currency !== currency).length;
  return [
    ...(empty > 0 ? [{ code: 'MONTHS_WITHOUT_EXPENSE' as const, count: empty }] : []),
    ...(others > 0 ? [{ code: 'OTHER_CURRENCY' as const, count: others }] : []),
    // Une dépense peut porter le même actif ou le même contrat dans un lieu que la personne ne lit pas.
    ...((await reader.can('expense.read', null)) ? [] : [{ code: 'READABLE_PLACES_ONLY' as const }]),
  ];
}

const currenciesOf = (rows: readonly ExpenseRow[]) =>
  [...new Set(rows.filter(({ cancelled }) => !cancelled).map(({ currency }) => currency))].sort();

async function spending(
  transaction: TenantTransaction,
  reader: Reader,
  code: 'DP-01' | 'FL-08',
  question: IndicatorQuestion,
): Promise<IndicatorReading> {
  const rows = await expensesOf(transaction, reader, question);
  const lines = rows.map((row) => {
    const excluded = row.cancelled ? 'CANCELLED' : row.currency === question.currency ? null : 'OTHER_CURRENCY';
    return lineOf(row, excluded ?? 'SPENT', excluded === null);
  });
  const { formula, outcome } = recordedSpending(
    code,
    lines.flatMap(({ counted, quantity }) => (counted && quantity ? [quantity.value] : [])),
  );
  return {
    formula,
    outcome:
      outcome.status === 'COMPUTED'
        ? { status: 'COMPUTED', value: outcome.amount, numerator: outcome.amount, denominator: null }
        : outcome,
    lines,
    gaps: await gapsOf(reader, question, rows),
    currencies: currenciesOf(rows),
  };
}

/**
 * Le compteur d'un équipement qui sert de base à son coût d'usage quand la personne n'en choisit pas : le seul qu'il
 * porte, et le premier de la liste des indicateurs s'il en porte plusieurs. `null` : aucun compteur d'usage.
 */
export async function usageMeterOf(transaction: TenantTransaction, assetId: AssetId): Promise<IndicatorMeter | null> {
  const { rows } = await sql<{ kind: string }>`
    SELECT k.kind FROM assets.asset_meter k WHERE k.asset_id = ${assetId}`.execute(transaction);
  return indicatorMeters.find((meter) => rows.some(({ kind }) => kind === meter)) ?? null;
}

interface Place {
  code: string;
  nodeId: OrgNodeId;
  place: string;
}

async function placeOf(transaction: TenantTransaction, assetId: string): Promise<Place> {
  const { rows } = await sql<Place>`
    SELECT a.internal_code AS code, n.id AS "nodeId", n.name AS place FROM assets.asset a
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    JOIN org.org_node n ON n.tenant_id = e.tenant_id AND n.id = e.org_node_id
    WHERE a.id = ${assetId}`.execute(transaction);
  if (!rows[0]) throw new Error('Actif absent'); // vérifié par l'appelant
  return rows[0];
}

async function costPerUse(
  transaction: TenantTransaction,
  reader: Reader,
  question: IndicatorQuestion,
): Promise<IndicatorReading> {
  const { subject, period, currency, meter } = question;
  if (subject.kind !== 'ASSET') throw new Error('FL-09 se calcule pour un équipement');
  const rows = await expensesOf(transaction, reader, question);
  const uses = await usageCosts(transaction, reader, {
    from: period.firstDay,
    to: period.lastDay,
    shown: [{ currency, asset_id: subject.id }],
  });
  const use = uses.find((one) => one.use.kind === meter)?.use;
  const { first = null, last = null, conflict = null } = use ?? {};
  const between = ({ day }: ExpenseRow) => first !== null && last !== null && day > first.day && day <= last.day;
  const spent = recordedSpending(
    'FL-08',
    rows.filter((row) => !row.cancelled && row.currency === currency && between(row)).map(({ amount }) => amount),
  ).outcome;
  const { formula, outcome } = unitCost({ spent: spent.status === 'COMPUTED' ? spent.amount : null, first, last, conflict });
  const computed = outcome.status === 'COMPUTED' && spent.status === 'COMPUTED';
  // Pourquoi une ligne valable ne compte pas : l'usage manque, ou la dépense.
  const uncounted = outcome.status === 'COMPUTED' || outcome.missing === 'EXPENSES' ? 'NO_EXPENSE' : 'NO_USAGE';

  const lines = rows.map((row) => {
    if (row.cancelled) return lineOf(row, 'CANCELLED', false);
    if (row.currency !== currency) return lineOf(row, 'OTHER_CURRENCY', false);
    if (first && row.day <= first.day) return lineOf(row, 'BEFORE_FIRST_METER', false);
    if (last && row.day > last.day) return lineOf(row, 'AFTER_LAST_METER', false);
    return computed ? lineOf(row, 'SPENT', true) : lineOf(row, uncounted, false);
  });
  // Les deux compteurs font le dénominateur : le dernier s'ajoute, le premier se retranche.
  const asset = await placeOf(transaction, subject.id);
  const meterLine = ({ day, value, origin }: MeterProof, reason: 'FIRST_METER' | 'LAST_METER'): IndicatorLine => ({
    counted: computed,
    reason: computed ? reason : uncounted,
    recordType: origin === 'READING' ? 'METER_READING' : 'EXPENSE_METER',
    recordId: null,
    parentId: subject.id,
    label: asset.code,
    nodeId: asset.nodeId,
    place: asset.place,
    day,
    startedAt: null,
    endedAt: null,
    quantity: null,
    base: reason === 'FIRST_METER' && value !== '0' ? `-${value}` : value,
    origin: null,
  });
  const meters = [
    ...(last ? [meterLine(last, 'LAST_METER')] : []),
    ...(first && first.day !== last?.day ? [meterLine(first, 'FIRST_METER')] : []),
  ];
  const setAside = rows.filter((row) => row.setAside && !row.cancelled).length;
  return {
    formula,
    outcome: computed
      ? { status: 'COMPUTED', value: outcome.cost, numerator: spent.amount, denominator: outcome.usage }
      : { status: 'INSUFFICIENT_DATA', missing: outcome.status === 'COMPUTED' ? 'EXPENSES' : outcome.missing },
    lines: [...meters, ...lines],
    gaps: [
      ...(await gapsOf(reader, question, rows)),
      ...(setAside > 0 ? [{ code: 'SET_ASIDE_METERS' as const, count: setAside }] : []),
    ],
    currencies: currenciesOf(rows),
  };
}

/** Le lecteur a déjà le droit de lire le sujet : l'application le vérifie avant d'appeler. */
export const spendingIndicators = {
  'DP-01': (transaction: TenantTransaction, reader: Reader, question: IndicatorQuestion) =>
    spending(transaction, reader, 'DP-01', question),
  'FL-08': (transaction: TenantTransaction, reader: Reader, question: IndicatorQuestion) =>
    spending(transaction, reader, 'FL-08', question),
  'FL-09': costPerUse,
};
