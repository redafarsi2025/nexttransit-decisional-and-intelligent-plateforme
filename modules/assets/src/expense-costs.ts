// Ce que coûtent l'entreprise et ses équipements, d'après les dépenses renseignées. Calculé à la lecture, dans les
// lieux que la personne voit. Aucune somme entre deux devises ; à côté de chaque coût, la part renseignée.
// Les critères sont ceux de la liste (countedBy) : chaque montant s'ouvre sur les dépenses qu'il compte.
import { unitCost, type UnitCost } from '@nexttransit/calculation-engine';
import { sql, type ExpenseNature, type MeterKind, type TenantTransaction } from '@nexttransit/database';
import type { AssetId, ContractId, ExpenseCategoryId, OrgNodeId } from '@nexttransit/domain';
import type { Reader } from './caller.js';
import { refuse } from './caller.js';
import { countedBy, readableContracts } from './expenses.js';
import { calendarDate } from './values.js';

interface Amount {
  amount: string;
  count: number;
}

/** Un compteur retenu, avec ce qui l'a dit : un relevé, ou une dépense qui l'écrit. */
export interface MeterProof {
  day: string;
  value: string;
  origin: 'READING' | 'EXPENSE';
}

export interface UseCost {
  kind: Exclude<MeterKind, 'CYCLES'>;
  /** Dates des dépenses comptées ; `null` si l'usage n'est pas mesuré. */
  from: string | null;
  to: string | null;
  /** Premier et dernier compteurs de la période : leur écart est l'usage. */
  first: MeterProof | null;
  last: MeterProof | null;
  /** Deux compteurs voisins qui se contredisent : rien n'est calculé. */
  conflict: { before: MeterProof; after: MeterProof } | null;
  result: UnitCost['outcome'];
  /** Le même calcul pour chaque poste qui a une dépense entre ces deux compteurs. */
  categories: (Litres & { categoryId: ExpenseCategoryId; name: string; amount: string; cost: string })[];
}

/** Litres écrits, et le nombre de dépenses qui les disent ; `null` : aucune, ce qui n'est pas zéro litre. */
export interface Litres {
  litres: string | null;
  litresCount: number;
}

export interface AssetCost extends Amount {
  assetId: AssetId;
  assetCode: string;
  /** Mois de la période où cet actif a au moins une dépense, dans cette devise. */
  months: number;
  /** Un coût par compteur de l'actif. */
  perUse: UseCost[];
}

export interface CurrencyCosts extends Amount {
  currency: string;
  /** Part de chaque poste, en pour cent du total de cette devise, à une décimale. */
  categories: (Amount & Litres & { categoryId: ExpenseCategoryId; name: string; nature: ExpenseNature; share: string })[];
  /** `monthsFilled` : mois de la période où ce lieu, ou ce contrat, a au moins une dépense. */
  nodes: (Amount & { nodeId: OrgNodeId; name: string; monthsFilled: number })[];
  /** `contractCode` à `null` : dépenses sans contrat ni chantier. */
  contracts: (Amount & {
    contractCode: string | null;
    /** La fiche et son intitulé ; `null` : aucune que la personne puisse lire. */
    contractId: ContractId | null;
    title: string | null;
    monthsFilled: number;
  })[];
  /** Chaque mois de la période ; `amount` à `null` : aucune dépense renseignée, ce qui n'est pas zéro. */
  months: { month: string; amount: string | null; count: number }[];
  assets: AssetCost[];
  /** Vrai : seuls les actifs les plus coûteux sont rendus. */
  assetsTruncated: boolean;
  /** Dépenses rattachées à aucun actif : montrées à part, jamais réparties. */
  withoutAsset: Amount | null;
}

export interface CostSummary {
  from: string;
  to: string;
  currencies: CurrencyCosts[];
  coverage: {
    months: number;
    /** Mois où au moins une dépense est renseignée, toutes devises. */
    monthsWithExpense: number;
    /** Actifs en service dans la période, et ceux qui ont au moins une dépense. */
    assets: number;
    assetsWithExpense: number;
    /** Dépenses dont un compteur est écarté de l'usage (baisse ou saut). */
    setAsideMeters: number;
  };
}

type Dimension = 'category' | 'node' | 'contract' | 'month' | 'asset' | 'total';
interface GroupRow {
  currency: string;
  dimension: Dimension;
  id: string | null;
  label: string | null;
  nature: ExpenseNature | null;
  contract_id: ContractId | null;
  contract_title: string | null;
  amount: string;
  count: number;
  share: string;
  months: number;
  litres: string | null;
  litres_count: number;
}

interface UsageRow {
  asset_id: AssetId;
  currency: string;
  kind: Exclude<MeterKind, 'CYCLES'>;
  first: MeterProof | null;
  last: MeterProof | null;
  conflict: { before: MeterProof; after: MeterProof } | null;
  from_day: string | null;
  spent: string | null;
  categories: { id: ExpenseCategoryId; name: string; amount: string; litres: string | null; litres_count: number }[];
}

/**
 * Le premier et le dernier compteurs de la période, et les deux voisins qui se contredisent : pour `a` (assets.asset), `k`
 * (assets.asset_meter) et `l` (assets.asset_class_meter). Le jour garde sa plus grande valeur.
 */
const metersBetween = ({ from, to }: { from: string; to: string }) => sql`CROSS JOIN LATERAL (
    SELECT min(d.day) AS first_day, max(d.day) AS last_day, (array_agg(d.proof ORDER BY d.day))[1] AS first,
      (array_agg(d.proof ORDER BY d.day DESC))[1] AS last,
      (array_agg(json_build_object('before', d.previous, 'after', d.proof) ORDER BY d.day) FILTER (
        WHERE d.low < d.previous_value OR d.value - d.previous_value > l.max_daily_usage * (d.day - d.previous_day + 1)
      ))[1] AS conflict
    FROM (
      SELECT o.*, lag(o.day) OVER w AS previous_day, lag(o.value) OVER w AS previous_value,
        lag(o.proof) OVER w AS previous
      FROM (
        SELECT DISTINCT ON (m.day) m.day, m.value, min(m.value) OVER (PARTITION BY m.day) AS low,
          json_build_object('day', to_char(m.day, 'YYYY-MM-DD'), 'value', trim_scale(m.value)::text,
            'origin', m.origin) AS proof
        FROM assets.meter_points(a.tenant_id, a.id, k.kind) m
        WHERE m.day BETWEEN ${from}::date AND ${to}::date
        ORDER BY m.day, m.value DESC, m.origin DESC
      ) o WINDOW w AS (ORDER BY o.day)
    ) d
  )`;

/**
 * Coût par unité d'usage (FL-09) de quelques actifs, dans une devise, pour chacun de leurs compteurs en km ou en heures.
 * Entre le premier et le dernier compteur de la période : la plus grande valeur de chaque jour. Chaque dépense a été
 * jugée à son écriture, mais un relevé arrivé depuis peut la contredire : les voisins sont revus ici.
 */
export async function usageCosts(
  transaction: TenantTransaction,
  reader: Reader,
  { from, to, shown }: { from: string; to: string; shown: readonly { currency: string; asset_id: string | null }[] },
): Promise<{ assetId: AssetId; currency: string; use: UseCost }[]> {
  if (shown.length === 0) return [];
  const counted = sql`e.cancelled_at IS NULL AND ${countedBy(reader, { from, to })}`;
  const { rows: usage } = await sql<UsageRow>`
    SELECT s.asset_id, s.currency, k.kind, p.first, p.last, p.conflict,
      to_char(p.first_day + 1, 'YYYY-MM-DD') AS from_day, trim_scale(c.amount)::text AS spent, c.categories
    FROM jsonb_to_recordset(${JSON.stringify(shown)}::jsonb) AS s(currency text, asset_id uuid)
    JOIN assets.asset a ON a.id = s.asset_id
    JOIN assets.asset_meter k ON k.tenant_id = a.tenant_id AND k.asset_id = a.id AND k.kind IN ('KM', 'HOURS')
    LEFT JOIN assets.asset_class_meter l ON l.tenant_id = a.tenant_id AND l.class_id = a.class_id AND l.kind = k.kind
    ${metersBetween({ from, to })} p
    CROSS JOIN LATERAL (
      SELECT sum(g.amount) AS amount, coalesce(json_agg(json_build_object('id', g.id, 'name', g.name,
        'amount', trim_scale(g.amount)::text, 'litres', trim_scale(g.litres)::text, 'litres_count', g.litres_count)
        ORDER BY g.amount DESC, g.name), '[]') AS categories
      FROM (
        SELECT t.id, t.name, sum(e.amount) AS amount, sum(e.litres) AS litres, count(e.litres)::integer AS litres_count
        FROM assets.expense e
        JOIN assets.expense_category t ON t.tenant_id = e.tenant_id AND t.id = e.category_id
        WHERE ${counted} AND e.asset_id = s.asset_id AND e.currency = s.currency
          AND e.spent_on > p.first_day AND e.spent_on <= p.last_day
        GROUP BY t.id, t.name
      ) g
    ) c
    ORDER BY k.kind`.execute(transaction);
  const useCost = ({ kind, first, last, conflict, from_day, spent, categories }: UsageRow): UseCost => {
    const costOf = (amount: string | null) => unitCost({ spent: amount, first, last, conflict }).outcome;
    const result = costOf(spent);
    const computed = result.status === 'COMPUTED';
    return {
      kind,
      from: computed ? from_day : null,
      to: computed && last ? last.day : null,
      first,
      last,
      conflict,
      result,
      categories: categories.flatMap(({ id, name, amount, litres, litres_count }) => {
        const one = costOf(amount);
        return one.status === 'COMPUTED'
          ? [{ categoryId: id, name, amount, cost: one.cost, litres, litresCount: litres_count }]
          : [];
      }),
    };
  };
  return usage.map((row) => ({ assetId: row.asset_id, currency: row.currency, use: useCost(row) }));
}

/** L'usage mesuré d'un équipement dans une période : l'écart entre ses deux compteurs. */
export interface MeasuredUse {
  assetId: AssetId;
  code: string;
  nodeId: OrgNodeId;
  place: string;
  first: MeterProof | null;
  last: MeterProof | null;
  /** `null` : un seul compteur, aucune avance, ou deux voisins qui se contredisent. */
  usage: string | null;
}

/**
 * L'usage de chaque équipement lisible de la même classe que `assetId`, lui compris, pour un compteur (FL-15).
 */
export async function classUsage(
  transaction: TenantTransaction,
  reader: Reader,
  { assetId, meter, from, to }: { assetId: AssetId; meter: UseCost['kind']; from: string; to: string },
): Promise<MeasuredUse[]> {
  const { rows } = await sql<MeasuredUse & { conflict: unknown }>`
    SELECT a.id AS "assetId", a.internal_code AS code, n.id AS "nodeId", n.name AS place, p.first, p.last, p.conflict,
      trim_scale((p.last ->> 'value')::numeric - (p.first ->> 'value')::numeric)::text AS usage
    FROM assets.asset self
    JOIN assets.asset a ON a.tenant_id = self.tenant_id AND a.class_id = self.class_id AND a.activated_at IS NOT NULL
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    JOIN org.org_node n ON n.tenant_id = e.tenant_id AND n.id = e.org_node_id
    JOIN assets.asset_meter k ON k.tenant_id = a.tenant_id AND k.asset_id = a.id AND k.kind = ${meter}
    LEFT JOIN assets.asset_class_meter l ON l.tenant_id = a.tenant_id AND l.class_id = a.class_id AND l.kind = k.kind
    ${metersBetween({ from, to })} p
    WHERE self.id = ${assetId} AND n.id IN ${reader.visibleNodes('asset.read')}
    ORDER BY a.internal_code, a.id`.execute(transaction);
  return rows.map(({ conflict, usage, ...one }) => ({ ...one, usage: conflict !== null || usage === '0' ? null : usage }));
}

export async function readCosts(
  transaction: TenantTransaction,
  reader: Reader,
  { from, to, assetLimit }: { from: string; to: string; assetLimit: number },
): Promise<CostSummary> {
  if (calendarDate(from) === null || calendarDate(to) === null || from > to) refuse('assets.date_invalid');
  const counted = sql`e.cancelled_at IS NULL AND ${countedBy(reader, { from, to })}`;
  const { rows: groups } = await sql<GroupRow>`
    WITH spent AS MATERIALIZED (
      SELECT e.currency, e.amount, e.litres, e.category_id, e.org_node_id, e.contract_code, e.asset_id,
        to_char(e.spent_on, 'YYYY-MM') AS month
      FROM assets.expense e WHERE ${counted}
    ),
    line AS (
      SELECT s.currency, s.amount, s.litres, s.month, d.dimension, d.id
      FROM spent s CROSS JOIN LATERAL (VALUES
        ('total', NULL), ('category', s.category_id::text), ('node', s.org_node_id::text),
        ('contract', s.contract_code), ('month', s.month), ('asset', s.asset_id::text)
      ) AS d(dimension, id)
    ),
    grouped AS (
      SELECT currency, dimension, id, sum(amount) AS amount, count(*)::integer AS count,
        count(DISTINCT month)::integer AS months, sum(litres) AS litres, count(litres)::integer AS litres_count
      FROM line GROUP BY currency, dimension, id
    )
    SELECT g.currency, g.dimension, g.id, coalesce(c.name, n.name, a.internal_code) AS label, c.nature,
      k.id AS contract_id, k.title AS contract_title,
      trim_scale(g.amount)::text AS amount, g.count, g.months,
      trim_scale(g.litres)::text AS litres, g.litres_count,
      round(g.amount * 100 / t.amount, 1)::text AS share
    FROM grouped g
    JOIN grouped t ON t.currency = g.currency AND t.dimension = 'total'
    -- Comparés en texte : PostgreSQL peut lire g.id avant d'écarter les autres dimensions, et un mois n'est pas un uuid.
    LEFT JOIN assets.expense_category c ON g.dimension = 'category' AND c.id::text = g.id
    LEFT JOIN org.org_node n ON g.dimension = 'node' AND n.id::text = g.id
    LEFT JOIN assets.asset a ON g.dimension = 'asset' AND a.id::text = g.id
    LEFT JOIN (${readableContracts(reader)}) k ON g.dimension = 'contract' AND k.code = g.id
    ORDER BY g.currency, g.dimension, g.amount DESC, label, g.id`.execute(transaction);
  const { rows: calendar } = await sql<{ month: string }>`
    SELECT to_char(m, 'YYYY-MM') AS month
    FROM generate_series(date_trunc('month', ${from}::timestamp), ${to}::timestamp, interval '1 month') m
    ORDER BY m`.execute(transaction);
  const { rows: covered } = await sql<{ assets: number; with_expense: number; set_aside: number }>`
    WITH spent AS (
      SELECT DISTINCT e.asset_id FROM assets.expense e WHERE e.asset_id IS NOT NULL AND ${counted}
    )
    SELECT count(*)::integer AS assets, (count(*) FILTER (WHERE s.asset_id IS NOT NULL))::integer AS with_expense,
      (SELECT count(*)::integer FROM assets.expense e
       WHERE ${counted} AND (e.km_issue IS NOT NULL OR e.hours_issue IS NOT NULL)) AS set_aside
    FROM assets.asset a
    JOIN org.operational_entity o ON o.tenant_id = a.tenant_id AND o.id = a.entity_id
    LEFT JOIN spent s ON s.asset_id = a.id
    WHERE o.org_node_id IN ${reader.visibleNodes('expense.read')}
      -- Un actif mis en service après la période n'y manque pas ; un actif sorti à une date inconnue n'est pas compté.
      AND (s.asset_id IS NOT NULL OR (coalesce(a.commissioned_on <= ${to}::date, true)
        AND (a.lifecycle IN ('ACTIVE', 'IN_TRANSFER') OR a.exited_on >= ${from}::date)))`.execute(
    transaction,
  );

  const currencies = [...new Set(groups.map(({ currency }) => currency))];
  const of = (currency: string, dimension: Dimension) =>
    groups.filter((row) => row.currency === currency && row.dimension === dimension);
  const shown = currencies.flatMap((currency) =>
    of(currency, 'asset').filter(({ id }) => id !== null).slice(0, assetLimit).map(({ id }) => ({ currency, asset_id: id })),
  );
  const uses = await usageCosts(transaction, reader, { from, to, shown });
  const costOf = (row: GroupRow, currency: string): AssetCost => ({
    assetId: row.id as AssetId,
    assetCode: row.label ?? '',
    amount: row.amount,
    count: row.count,
    months: row.months,
    perUse: uses.filter((one) => one.assetId === row.id && one.currency === currency).map(({ use }) => use),
  });
  const coverage = covered[0];
  const months = calendar.map(({ month }) => month);
  return {
    from,
    to,
    currencies: currencies.map((currency) => {
      const total = of(currency, 'total')[0];
      const assets = of(currency, 'asset').filter(({ id }) => id !== null);
      const without = of(currency, 'asset').find(({ id }) => id === null);
      const byMonth = new Map(of(currency, 'month').map((row) => [row.id, row]));
      return {
        currency,
        amount: total?.amount ?? '',
        count: total?.count ?? 0,
        categories: of(currency, 'category').map(({ id, label, nature, amount, count, share, litres, litres_count }) => ({
          categoryId: id as ExpenseCategoryId,
          name: label ?? '',
          nature: nature ?? 'OTHER',
          amount,
          count,
          share,
          litres,
          litresCount: litres_count,
        })),
        nodes: of(currency, 'node').map(({ id, label, amount, count, months: filled }) => ({
          nodeId: id as OrgNodeId,
          name: label ?? '',
          amount,
          count,
          monthsFilled: filled,
        })),
        contracts: of(currency, 'contract').map(({ id, contract_id, contract_title, amount, count, months: filled }) => ({
          contractCode: id,
          contractId: contract_id,
          title: contract_title,
          amount,
          count,
          monthsFilled: filled,
        })),
        months: months.map((month) => ({ month, amount: byMonth.get(month)?.amount ?? null, count: byMonth.get(month)?.count ?? 0 })),
        assets: assets.slice(0, assetLimit).map((row) => costOf(row, currency)),
        assetsTruncated: assets.length > assetLimit,
        withoutAsset: without ? { amount: without.amount, count: without.count } : null,
      };
    }),
    coverage: {
      months: months.length,
      monthsWithExpense: new Set(groups.filter(({ dimension }) => dimension === 'month').map(({ id }) => id)).size,
      assets: coverage?.assets ?? 0,
      assetsWithExpense: coverage?.with_expense ?? 0,
      setAsideMeters: coverage?.set_aside ?? 0,
    },
  };
}
