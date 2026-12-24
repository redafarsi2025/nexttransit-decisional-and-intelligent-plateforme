// Le coût réel d'une décision, relevé à la revue et comparé au coût prévu (§13.7 ; mission 3.13). Chaque ligne est un
// enregistrement, ou à défaut un montant déclaré. La base vérifie, chiffre et fait le total ; le module contrôle les droits.
import type { ActualCost, ActualCostChoicesResponse, ActualCostRequest } from '@nexttransit/contracts';
import { sql, type RawBuilder, type TenantTransaction } from '@nexttransit/database';
import { AccessDenied, type DecisionCaseId, type DecisionId, type DowntimeEventId, type ExpenseId } from '@nexttransit/domain';
import { refuse, type Reader } from './caller.js';
import type { Target } from './places.js';
import { textLine } from './values.js';

export const dayOf = (column: RawBuilder<unknown>) => sql`to_char(${column}, 'YYYY-MM-DD')`;

/** Les dépenses faites depuis la décision, pour ce que vise le dossier, que la personne peut lire. */
export function provingExpenses(reader: Reader, target: Target, decisionId: DecisionId) {
  return sql`assets.expense e JOIN decision.decision d ON d.tenant_id = e.tenant_id AND d.id = ${decisionId}
    WHERE e.cancelled_at IS NULL AND e.spent_on >= decision.local_day(d.tenant_id, d.decided_at)
      AND e.org_node_id IN ${reader.visibleNodes('expense.read')}
      AND ${
        target.assetId !== null
          ? sql`e.asset_id = ${target.assetId}`
          : target.contractId !== null
            ? sql`e.contract_code = (SELECT k.code FROM commercial.contract k WHERE k.tenant_id = e.tenant_id AND k.id = ${target.contractId})`
            : sql`e.org_node_id IN (SELECT decision.places_under(e.tenant_id, ${target.site}))`
      }`;
}

/**
 * La personne lit tout ce que compte ce relevé : le coût d'une journée d'arrêt sur le lieu de l'équipement, et chaque
 * dépense citée. Pour un résultat « r » d'un dossier « c ».
 */
export const costsReadable = (reader: Reader) => sql<boolean>`(
  (c.asset_id IS NULL OR decision.case_place(c) IN ${reader.visibleNodes('downtime_cost.read')})
  AND NOT EXISTS (SELECT FROM jsonb_array_elements(r.cost_lines) l
    WHERE l ->> 'expenseId' IS NOT NULL AND NOT EXISTS (SELECT FROM assets.expense x
      WHERE x.tenant_id = r.tenant_id AND x.id::text = l ->> 'expenseId' AND x.org_node_id IN ${reader.visibleNodes('expense.read')})))`;

/** Réel et prévu d'un résultat « r » : l'écart n'existe que si le relevé est complet et les deux chiffrés, dans la même devise. */
export const comparable = sql`
  JOIN decision.decision d ON d.tenant_id = r.tenant_id AND d.id = r.decision_id
  JOIN decision.decision_option o ON o.tenant_id = d.tenant_id AND o.id = d.option_id
  CROSS JOIN LATERAL (SELECT CASE WHEN r.currency IS DISTINCT FROM o.currency AND r.currency IS NOT NULL THEN NULL
    WHEN o.cost_lines IS NULL THEN o.estimated_cost ELSE o.net_cost END AS cost) planned
  CROSS JOIN LATERAL (SELECT CASE WHEN r.cost_state = 'COMPLETE' THEN r.actual_cost - planned.cost END AS cost) difference
  CROSS JOIN LATERAL (SELECT r.actual_cost::text AS actual, coalesce(r.currency, o.currency) AS currency, planned.cost::text AS expected, difference.cost::text AS gap,
    CASE WHEN planned.cost > 0 THEN round(100 * difference.cost / planned.cost, 1)::text END AS "gapPercent") m`;

type ReadCost = Extract<ActualCost, { state: 'READ' }>;
type Line = ReadCost['lines'][number];
export type ActualCosts = ActualCost;

/** Une ligne telle que la base l'écrit. */
type StoredLine =
  | { kind: 'EXPENSE'; expenseId: ExpenseId; spentOn: string; category: string; amount: string; currency: string }
  | { kind: 'EXPENSE' | 'RECOVERY'; expenseId?: undefined; label: string; amount: string; currency: string }
  | { kind: 'STOP'; downtimeId: DowntimeEventId; since: string; ongoing: boolean; days: string; amount: string | null; currency: string | null };

const lineOf = (line: StoredLine): Line => {
  if (line.kind === 'STOP') return line;
  if (line.expenseId !== undefined) return line;
  return { kind: 'DECLARED', recovered: line.kind === 'RECOVERY', label: line.label, amount: line.amount, currency: line.currency };
};

/** Le coût réel de chaque revue d'un dossier que la personne lit déjà, par numéro de revue. */
export async function actualCosts(transaction: TenantTransaction, reader: Reader, caseId: DecisionCaseId): Promise<Map<number, ActualCost>> {
  const { rows } = await sql<Omit<ReadCost, 'state' | 'lines' | 'total'> & { position: number; readable: boolean; actual: string | null; lines: StoredLine[] }>`
    SELECT r.position, ${costsReadable(reader)} AS readable, r.cost_state = 'COMPLETE' AS complete, r.cost_lines AS lines,
      m.actual, m.currency, m.expected, m.gap, m."gapPercent"
    FROM decision.outcome r JOIN decision.control_case c ON c.tenant_id = r.tenant_id AND c.id = r.case_id ${comparable}
    WHERE r.case_id = ${caseId} AND r.cost_lines IS NOT NULL`.execute(transaction);
  return new Map(
    rows.map(({ position, readable, actual, lines, ...cost }) => [
      position,
      readable ? { state: 'READ', ...cost, total: actual, lines: lines.map(lineOf) } : { state: 'HIDDEN' },
    ]),
  );
}

/** Les droits de lire ce qui se compte ici : les dépenses, et pour un équipement le coût d'une journée d'arrêt. */
const readableFor = async (reader: Reader, target: Target) => ({
  expenses: await reader.can('expense.read', target.site),
  stops: target.assetId === null || (await reader.can('downtime_cost.read', target.site)),
});

/** Les arrêts de l'équipement depuis la décision, pour leur seule part d'après elle. */
const stopsSince = (target: Target, decisionId: DecisionId): RawBuilder<unknown> => sql`maintenance.downtime_event e
  JOIN decision.decision d ON d.tenant_id = e.tenant_id AND d.id = ${decisionId}
  CROSS JOIN LATERAL decision.stop_cost(e.tenant_id, e.asset_id, greatest(e.started_at, d.decided_at), coalesce(e.ended_at, statement_timestamp())) cost
  WHERE e.asset_id = ${target.assetId} AND coalesce(e.ended_at, 'infinity') > d.decided_at`;

export async function costChoices(
  transaction: TenantTransaction,
  reader: Reader,
  target: Target,
  decisionId: DecisionId,
  limit: number,
): Promise<Omit<ActualCostChoicesResponse, 'stops'> & { stops: (Omit<ActualCostChoicesResponse['stops'][number], 'since'> & { since: Date })[] }> {
  const readable = await readableFor(reader, target);
  const { rows: expenses } = await sql<ActualCostChoicesResponse['expenses'][number]>`
    SELECT e.id, ${dayOf(sql`e.spent_on`)} AS "spentOn", (SELECT g.name FROM assets.expense_category g
      WHERE g.tenant_id = e.tenant_id AND g.id = e.category_id) AS category, trim_scale(e.amount)::text AS amount, e.currency,
      EXISTS (SELECT FROM decision.action a WHERE a.tenant_id = e.tenant_id AND a.decision_id = d.id AND a.expense_id = e.id) AS proof
    FROM ${provingExpenses(reader, target, decisionId)} ORDER BY e.spent_on DESC, e.id DESC LIMIT ${limit + 1}`.execute(transaction);
  const { rows: stops } =
    target.assetId === null || !readable.stops
      ? { rows: [] }
      : await sql<Omit<ActualCostChoicesResponse['stops'][number], 'since'> & { since: Date }>`
        SELECT e.id AS "downtimeId", greatest(e.started_at, d.decided_at) AS since, e.ended_at IS NULL AS ongoing,
          cost.days::text AS days, cost.amount::text AS amount, cost.currency
        FROM ${stopsSince(target, decisionId)} ORDER BY e.started_at DESC LIMIT ${limit + 1}`.execute(transaction);
  return {
    expenses: expenses.slice(0, limit),
    stops: stops.slice(0, limit),
    truncated: expenses.length > limit || stops.length > limit,
    readable,
  };
}

/** Ce que la personne compte, en lignes pour la base : seulement ce qu'elle lit, et « complet » seulement si elle lit tout. */
export async function demandCosts(
  transaction: TenantTransaction,
  reader: Reader,
  target: Target,
  decisionId: DecisionId,
  { complete, lines }: ActualCostRequest,
): Promise<string> {
  const readable = await readableFor(reader, target);
  if (lines.some(({ kind }) => kind === 'STOP') && !readable.stops) throw new AccessDenied();
  if (complete && !(readable.expenses && readable.stops)) throw new AccessDenied();
  const cited = lines.flatMap((line) => (line.kind === 'EXPENSE' ? [line.expenseId] : []));
  if (cited.length > 0) {
    const { rows } = await sql`SELECT FROM ${provingExpenses(reader, target, decisionId)} AND e.id = ANY (${cited}::uuid[])`.execute(transaction);
    if (rows.length !== new Set(cited).size) refuse('decision.cost_record');
  }
  return JSON.stringify(
    lines.map((line) =>
      line.kind === 'DECLARED' ? { kind: line.recovered ? 'RECOVERY' : 'EXPENSE', label: textLine(line.label, 200), amount: line.amount } : line,
    ),
  );
}
