// Contrôle d'une dépense avant de l'écrire, le même pour un fichier et pour une saisie : ce qui la rend impossible
// (rouge), et ce qu'une personne doit voir avant de la garder (ambre). Règles 7 à 9 de
// docs/gate-0/08-regles-du-moteur.md. Aucun seuil ici : le délai, le prix et l'écart viennent du client.
import type { RegistryIssue } from '@nexttransit/contracts';
import { activeTenant, sql, tenantCurrency, type ExpenseNature, type MeterKind, type TenantTransaction } from '@nexttransit/database';
import {
  normalizeCode,
  RuleViolation,
  type AssetId,
  type ExpenseCategoryId,
  type LegalEntityId,
  type OrgNodeId,
} from '@nexttransit/domain';
import type { Caller } from './caller.js';
import { currencyCode, recentDay, identifierCode, optionalName, positive, reading } from './values.js';

/** Une dépense à contrôler, en valeurs canoniques. Un champ absent ne l'est pas par défaut : il manque. */
export interface ExpenseLine {
  /** Numéro de la ligne du fichier ; 0 pour une saisie. */
  rowNumber: number;
  spent_on: string;
  /** Nom du poste, tel que le client l'écrit. */
  category: string;
  amount: string;
  currency?: string | undefined;
  asset_code?: string | undefined;
  site_code?: string | undefined;
  contract_code?: string | undefined;
  litres?: string | undefined;
  full_tank?: string | undefined;
  quantity?: string | undefined;
  km_value?: string | undefined;
  hours_value?: string | undefined;
  supplier?: string | undefined;
  invoice_number?: string | undefined;
  periodic?: string | undefined;
}

/** Où chercher : sous un nœud (le lot d'import), ou chez tout le client (`null`, une saisie). */
export interface ExpenseScope {
  root: OrgNodeId | null;
  /** Lieu d'une dépense qui ne nomme ni actif ni site. */
  defaultNode: OrgNodeId | null;
}

export interface ReviewedExpense {
  line: ExpenseLine;
  issues: RegistryIssue[];
  /** Ce que la ligne désigne ; `null` si elle est rouge. */
  target: { categoryId: ExpenseCategoryId; node: OrgNodeId; assetId: AssetId | null; currency: string } | null;
}

/** L'entité juridique d'un lot sans site : le nœud où commence sa portée. */
export async function legalEntityNode(transaction: TenantTransaction, id: LegalEntityId): Promise<OrgNodeId> {
  const { org_node_id } = await transaction
    .selectFrom('org.legal_entity')
    .select('org_node_id')
    .where('id', '=', id)
    .executeTakeFirstOrThrow();
  return org_node_id;
}

/** Les règles de forme de la saisie et de la base, champ par champ. */
const fieldChecks: readonly (readonly [keyof ExpenseLine, (value: string) => unknown])[] = [
  ['spent_on', recentDay],
  ['amount', positive],
  ['currency', currencyCode],
  ['contract_code', identifierCode],
  ['litres', positive],
  ['quantity', positive],
  ['km_value', reading],
  ['hours_value', reading],
  ['supplier', optionalName],
  ['invoice_number', identifierCode],
];
const meterFields = [
  ['km_value', 'KM'],
  ['hours_value', 'HOURS'],
] as const satisfies readonly (readonly [string, MeterKind])[];

function isRefused(check: () => unknown): boolean {
  try {
    check();
    return false;
  } catch (error) {
    if (error instanceof RuleViolation) return true;
    throw error;
  }
}

interface Category {
  id: ExpenseCategoryId;
  nature: ExpenseNature;
}
interface AssetFound {
  id: AssetId;
  site: OrgNodeId;
  kinds: Set<MeterKind>;
}

/** Postes ouverts, par le nom écrit dans la ligne : accents, majuscules et espaces ne comptent pas. */
async function categoriesNamed(transaction: TenantTransaction, names: string[]): Promise<Map<string, Category>> {
  const { rows } = await sql<{ asked: string; id: ExpenseCategoryId; nature: ExpenseNature }>`
    SELECT a.asked, c.id, c.nature
    FROM unnest(${names}::text[]) AS a(asked)
    JOIN assets.expense_category c ON c.name_key = assets.match_key(a.asked) AND c.closed_at IS NULL`.execute(transaction);
  return new Map(rows.map(({ asked, id, nature }) => [asked, { id, nature }]));
}

const scopeNodes = (root: OrgNodeId | null) => sql<OrgNodeId>`(
  WITH RECURSIVE scope AS (
    SELECT n.tenant_id, n.id FROM org.org_node n
    WHERE ${root === null ? sql`n.parent_id IS NULL` : sql`n.id = ${root}`}
    UNION ALL
    SELECT n.tenant_id, n.id FROM scope JOIN org.org_node n ON n.tenant_id = scope.tenant_id AND n.parent_id = scope.id
  )
  SELECT id FROM scope)`;

/**
 * Actifs que la personne peut charger d'une dépense dans cette portée, actifs sortis compris : une facture peut
 * arriver après la sortie. Hors de la portée, un actif est « inconnu », comme un actif qui n'existe pas.
 */
async function assetsNamed(
  transaction: TenantTransaction,
  caller: Caller,
  { root }: ExpenseScope,
  codes: string[],
): Promise<Map<string, AssetFound>> {
  if (codes.length === 0) return new Map();
  const { rows } = await sql<{ id: AssetId; internal_code: string; site: OrgNodeId; kinds: MeterKind[] }>`
    SELECT a.id, a.internal_code, e.org_node_id AS site,
      ARRAY(SELECT m.kind FROM assets.asset_meter m WHERE m.tenant_id = a.tenant_id AND m.asset_id = a.id) AS kinds
    FROM assets.asset a
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    WHERE a.internal_code = ANY(${codes}::text[])
      AND e.org_node_id IN ${scopeNodes(root)}
      AND e.org_node_id IN ${caller.visibleNodes('expense.manage')}`.execute(transaction);
  return new Map(rows.map(({ id, internal_code, site, kinds }) => [internal_code, { id, site, kinds: new Set(kinds) }]));
}

/** Lieux par leur code, sans tenir compte des majuscules. Deux lieux de même code ainsi lu : aucun n'est choisi. */
async function placesNamed(
  transaction: TenantTransaction,
  caller: Caller,
  { root }: ExpenseScope,
  codes: Set<string>,
): Promise<Map<string, OrgNodeId>> {
  const found = new Map<string, OrgNodeId>();
  if (codes.size === 0) return found;
  const { rows } = await sql<{ id: OrgNodeId; code: string }>`
    SELECT n.id, n.code FROM org.org_node n
    WHERE n.type <> 'TEAM' AND n.id IN ${scopeNodes(root)} AND n.id IN ${caller.visibleNodes('expense.manage')}`.execute(
    transaction,
  );
  const twice = new Set<string>();
  for (const { id, code } of rows) {
    const key = normalizeCode(code);
    if (found.has(key)) twice.add(key);
    found.set(key, id);
  }
  for (const key of twice) found.delete(key);
  return found;
}

/** Parmi ces codes, ceux qui ont une fiche de contrat ou de chantier que la personne peut lire, ouverte ou fermée. */
async function contractsNamed(transaction: TenantTransaction, caller: Caller, codes: string[]): Promise<Set<string>> {
  if (codes.length === 0) return new Set();
  const { rows } = await sql<{ code: string }>`
    SELECT k.code FROM commercial.contract k
    JOIN org.operational_entity e ON e.tenant_id = k.tenant_id AND e.id = k.entity_id
    WHERE k.code = ANY(${codes}::text[]) AND e.org_node_id IN ${caller.visibleNodes('contract.read')}`.execute(transaction);
  return new Set(rows.map(({ code }) => code));
}

interface Verdict {
  index: number;
  same_day: string | null;
  same_row: number | null;
  twice_day: string | null;
  /** Lieu de l'autre dépense, si ce n'est pas celui de la ligne. */
  twice_place: OrgNodeId | null;
  twice_row: number | null;
  exited: boolean;
  exited_on: string | null;
  after_exit: boolean | null;
  price: string | null;
  reference: string | null;
  tolerance: string | null;
  /** Contenance du réservoir ce jour-là, si le plein la dépasse. */
  tank: string | null;
  km_issue: string | null;
  hours_issue: string | null;
}

/** Deux dépenses que la règle 7 rapproche : mêmes fournisseur, montant et devise, à moins du délai du client. */
const looksTwice = (a: string, b: string) =>
  sql.raw(`${a}.supplier_key = ${b}.supplier_key AND ${a}.amount = ${b}.amount AND ${a}.currency = ${b}.currency
      AND NOT coalesce(${a}.periodic, false) AND NOT coalesce(${b}.periodic, false)
      AND (${a}.invoice_number IS NULL OR ${b}.invoice_number IS NULL OR ${a}.invoice_number = ${b}.invoice_number)`);

/** Deux dépenses que rien ne distingue : même jour, même poste, même rattachement, même montant, même facture. */
const looksSame = (a: string, b: string) =>
  sql.raw(`${b}.amount = ${a}.amount AND ${b}.currency = ${a}.currency AND ${b}.spent_on = ${a}.spent_on
      AND ${b}.category_id = ${a}.category_id AND ${b}.org_node_id = ${a}.org_node_id
      AND ${b}.asset_id IS NOT DISTINCT FROM ${a}.asset_id AND ${b}.contract_code IS NOT DISTINCT FROM ${a}.contract_code
      AND ${b}.supplier_key IS NOT DISTINCT FROM ${a}.supplier_key
      AND ${b}.invoice_number IS NOT DISTINCT FROM ${a}.invoice_number`);

/** Les contrôles ambre, en une requête pour tout le lot. */
async function judge(transaction: TenantTransaction, caller: Caller, reviewed: ReviewedExpense[]): Promise<Verdict[]> {
  const lines = reviewed.flatMap(({ line, target }, index) =>
    target === null
      ? []
      : [
          {
            index,
            row_number: line.rowNumber,
            spent_on: line.spent_on,
            category_id: target.categoryId,
            org_node_id: target.node,
            asset_id: target.assetId,
            contract_code: line.contract_code,
            amount: line.amount,
            currency: target.currency,
            litres: line.litres,
            km_value: line.km_value,
            hours_value: line.hours_value,
            supplier: line.supplier,
            invoice_number: line.invoice_number,
            periodic: line.periodic,
          },
        ],
  );
  if (lines.length === 0) return [];
  // Une dépense d'un lieu que la personne ne lit pas n'est pas citée : son existence serait dite.
  const { rows } = await sql<Verdict>`
    WITH line AS MATERIALIZED (
      SELECT v.*, assets.match_key(v.supplier) AS supplier_key
      FROM jsonb_to_recordset(${JSON.stringify(lines)}::jsonb) AS v(index integer, row_number integer, spent_on date,
        category_id uuid, org_node_id uuid, asset_id uuid, contract_code text, amount numeric, currency text,
        litres numeric, km_value numeric, hours_value numeric, supplier text, invoice_number text, periodic boolean)
    ),
    known AS MATERIALIZED (
      SELECT e.* FROM assets.expense e
      WHERE e.cancelled_at IS NULL AND e.amount IN (SELECT amount FROM line)
        AND e.org_node_id IN ${caller.visibleNodes('expense.read')}
    ),
    setting AS (
      SELECT s.duplicate_window_days AS days FROM assets.expense_setting s ORDER BY s.created_at DESC, s.id DESC LIMIT 1
    ),
    same AS (
      SELECT DISTINCT l.index, e.spent_on FROM line l
      JOIN known e ON ${looksSame('l', 'e')}
    ),
    same_line AS (
      SELECT DISTINCT ON (l.index) l.index, p.row_number FROM line l
      JOIN line p ON ${looksSame('l', 'p')} AND p.index < l.index
      ORDER BY l.index, p.index
    ),
    twice AS (
      -- Celle du même lieu d'abord : son avertissement se lit par toute personne qui lit la ligne.
      SELECT DISTINCT ON (l.index) l.index, e.spent_on, nullif(e.org_node_id, l.org_node_id) AS place FROM line l
      JOIN known e ON ${looksTwice('l', 'e')}
      JOIN setting s ON abs(e.spent_on - l.spent_on) <= s.days
      ORDER BY l.index, e.org_node_id <> l.org_node_id, abs(e.spent_on - l.spent_on), e.spent_on
    ),
    before AS (
      SELECT DISTINCT ON (l.index) l.index, p.row_number FROM line l
      JOIN line p ON ${looksTwice('l', 'p')} AND p.index < l.index
      JOIN setting s ON abs(p.spent_on - l.spent_on) <= s.days
      ORDER BY l.index, abs(p.spent_on - l.spent_on), p.index
    )
    SELECT l.index, to_char(same.spent_on, 'YYYY-MM-DD') AS same_day, same_line.row_number AS same_row,
      to_char(twice.spent_on, 'YYYY-MM-DD') AS twice_day, twice.place AS twice_place,
      before.row_number AS twice_row, coalesce(a.lifecycle = 'RETIRED', false) AS exited,
      to_char(a.exited_on, 'YYYY-MM-DD') AS exited_on, l.spent_on > a.exited_on AS after_exit,
      unusual.price, unusual.reference, unusual.tolerance, tank.litres AS tank,
      assets.expense_meter_issue(a.tenant_id, a.id, 'KM', l.km_value, l.spent_on) AS km_issue,
      assets.expense_meter_issue(a.tenant_id, a.id, 'HOURS', l.hours_value, l.spent_on) AS hours_issue
    FROM line l
    LEFT JOIN same ON same.index = l.index
    LEFT JOIN same_line ON same_line.index = l.index
    LEFT JOIN twice ON twice.index = l.index
    LEFT JOIN before ON before.index = l.index
    LEFT JOIN assets.asset a ON a.id = l.asset_id
    LEFT JOIN LATERAL (
      -- Comparaison par produits, sans division : aucun arrondi ne décide.
      SELECT trim_scale(round(l.amount / l.litres, 4))::text AS price, trim_scale(r.unit_price)::text AS reference,
        trim_scale(r.tolerance_percent)::text AS tolerance
      FROM (
        SELECT p.unit_price, p.tolerance_percent FROM assets.expense_reference_price p
        WHERE p.category_id = l.category_id AND p.currency = l.currency AND p.valid_from <= l.spent_on
        ORDER BY p.valid_from DESC LIMIT 1
      ) r
      WHERE abs(l.amount - r.unit_price * l.litres) * 100 > r.tolerance_percent * r.unit_price * l.litres
    ) unusual ON true
    LEFT JOIN LATERAL (
      SELECT trim_scale(s.tank_litres)::text AS litres
      FROM (
        SELECT f.tank_litres FROM assets.fuel_setting f
        WHERE f.asset_id = l.asset_id AND f.valid_from <= l.spent_on
        ORDER BY f.valid_from DESC, f.created_at DESC, f.id DESC LIMIT 1
      ) s
      JOIN assets.expense_category c ON c.id = l.category_id AND c.nature = 'FUEL'
      WHERE l.litres > s.tank_litres
    ) tank ON true
    ORDER BY l.index`.execute(transaction);
  return rows;
}

function warnings(verdict: Verdict): RegistryIssue[] {
  const amber = (code: RegistryIssue['code'], field: string, details?: Record<string, string>): RegistryIssue => ({
    code,
    severity: 'AMBER',
    field,
    ...(details && { details }),
  });
  const issues: RegistryIssue[] = [];
  // Une dépense identique dit déjà tout : la règle 7 ne la répète pas.
  if (verdict.same_day !== null) issues.push(amber('EXPENSE_EXISTS', 'amount', { date: verdict.same_day }));
  else if (verdict.twice_day !== null && verdict.twice_place !== null) {
    issues.push(amber('EXPENSE_TWICE_ELSEWHERE', 'amount', { date: verdict.twice_day, place: verdict.twice_place }));
  } else if (verdict.twice_day !== null) issues.push(amber('EXPENSE_TWICE', 'amount', { date: verdict.twice_day }));
  if (verdict.same_row !== null) issues.push(amber('EXPENSE_SAME_IN_FILE', 'amount', { row: String(verdict.same_row) }));
  else if (verdict.twice_row !== null) {
    issues.push(amber('EXPENSE_TWICE_IN_FILE', 'amount', { row: String(verdict.twice_row) }));
  }
  if (verdict.exited && verdict.exited_on === null) issues.push(amber('EXPENSE_EXIT_UNKNOWN', 'asset_code'));
  else if (verdict.after_exit === true && verdict.exited_on !== null) {
    issues.push(amber('EXPENSE_AFTER_EXIT', 'asset_code', { date: verdict.exited_on }));
  }
  if (verdict.price !== null && verdict.reference !== null && verdict.tolerance !== null) {
    const { price, reference, tolerance } = verdict;
    issues.push(amber('LITRE_PRICE_UNUSUAL', 'litres', { price, reference, tolerance }));
  }
  if (verdict.tank !== null) issues.push(amber('FUEL_OVER_TANK', 'litres', { tank: verdict.tank }));
  for (const [field, issue] of [['km_value', verdict.km_issue], ['hours_value', verdict.hours_issue]] as const) {
    if (issue === 'DECREASE') issues.push(amber('METER_DECREASE', field));
    else if (issue === 'JUMP') issues.push(amber('METER_JUMP', field));
  }
  return issues;
}

/**
 * Contrôle des dépenses, dans l'ordre reçu. Un seul contrôle à la fois par client : deux fichiers publiés au même
 * moment ne s'ignorent pas. Ne modifie rien.
 */
export async function reviewExpenses(
  transaction: TenantTransaction,
  caller: Caller,
  scope: ExpenseScope,
  lines: readonly ExpenseLine[],
): Promise<ReviewedExpense[]> {
  await sql`SELECT pg_advisory_xact_lock(hashtextextended('assets.expense_review:' || ${activeTenant}::text, 0))`.execute(
    transaction,
  );
  const unique = (pick: (line: ExpenseLine) => string | undefined) => [...new Set(lines.flatMap((line) => pick(line) ?? []))];
  const categories = await categoriesNamed(transaction, unique(({ category }) => category));
  const assets = await assetsNamed(transaction, caller, scope, unique(({ asset_code }) => asset_code));
  const places = await placesNamed(transaction, caller, scope, new Set(unique(({ site_code }) => site_code)));
  const contracts = await contractsNamed(transaction, caller, unique(({ contract_code }) => contract_code));
  const ownCurrency = await tenantCurrency(transaction);
  const reviewed = lines.map((line): ReviewedExpense => {
    const issues: RegistryIssue[] = [];
    const red = (code: RegistryIssue['code'], field: string) => issues.push({ code, severity: 'RED', field });
    for (const [field, check] of fieldChecks) {
      const value = line[field];
      if (typeof value === 'string' && isRefused(() => check(value))) red('VALUE_REFUSED', field);
    }
    const category = categories.get(line.category);
    if (!category) red('UNKNOWN_CATEGORY', 'category');
    const asset = line.asset_code === undefined ? undefined : assets.get(line.asset_code);
    if (line.asset_code !== undefined && !asset) red('UNKNOWN_ASSET', 'asset_code');
    const place = line.site_code === undefined ? undefined : places.get(line.site_code);
    if (line.site_code !== undefined && !place) red('UNKNOWN_SITE', 'site_code');
    if (asset && place && asset.site !== place) red('SITE_MISMATCH', 'site_code');
    for (const [field, kind] of meterFields) {
      if (asset && line[field] !== undefined && !asset.kinds.has(kind)) red('METER_NOT_IN_CLASS', field);
    }
    // Les salaires restent un montant global : ni actif ni fournisseur ne peuvent désigner quelqu'un.
    if (category?.nature === 'PAYROLL') {
      if (line.asset_code !== undefined) red('PAYROLL_NOT_GLOBAL', 'asset_code');
      if (line.supplier !== undefined) red('PAYROLL_NOT_GLOBAL', 'supplier');
    }
    // Un code sans fiche : ambre, la fiche peut venir après la dépense. Rouge pour des salaires : un code libre
    // pourrait nommer quelqu'un.
    const unregistered = line.contract_code !== undefined && !contracts.has(line.contract_code);
    if (unregistered && category?.nature === 'PAYROLL') red('UNKNOWN_CONTRACT', 'contract_code');
    const node = asset?.site ?? place ?? scope.defaultNode;
    // Sans lieu, c'est l'actif ou le site nommé qui est inconnu : son problème le dit déjà.
    const target =
      issues.length > 0 || !category || node === null
        ? null
        : { categoryId: category.id, node, assetId: asset?.id ?? null, currency: line.currency ?? ownCurrency };
    if (unregistered && target !== null) issues.push({ code: 'UNKNOWN_CONTRACT', severity: 'AMBER', field: 'contract_code' });
    return { line, issues, target };
  });
  for (const verdict of await judge(transaction, caller, reviewed)) {
    reviewed[verdict.index]?.issues.push(...warnings(verdict));
  }
  return reviewed;
}
