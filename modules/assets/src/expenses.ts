// Dépenses de l'entreprise : importées ou saisies, jamais modifiées. Une erreur s'annule avec son motif, et reste
// lisible. Ce n'est pas une comptabilité : aucune écriture, aucun impôt (docs/gate-0/PLAN_DE_DEVELOPPEMENT.md).
import type { RegistryBatch, RegistryIssue, RegistryRow } from '@nexttransit/contracts';
import { activeTenant, sql, tenantToday, type ExpenseNature, type TenantTransaction } from '@nexttransit/database';
import {
  AccessDenied,
  normalizeCode,
  type AssetId,
  type ContractId,
  type ExpenseCategoryId,
  type ExpenseId,
  type IngestionBatchId,
  type OrgNodeId,
  type SourceRecordId,
  type ThirdPartyId,
} from '@nexttransit/domain';
import { refuse, translated, type Caller, type Reader } from './caller.js';
import { legalEntityNode, reviewExpenses, type ExpenseLine, type ReviewedExpense } from './expense-review.js';
import type { ImportedFrom } from './readings.js';
import { calendarDate, optionalName } from './values.js';

interface Accepted {
  reviewed: ReviewedExpense;
  importedFrom: ImportedFrom | null;
  acceptedIssues: string[];
}

const yesOrNo = (value: string | undefined) => (value === undefined ? null : value === 'true');

/** Écrit des dépenses contrôlées, de la plus ancienne à la plus récente. */
async function insertExpenses(transaction: TenantTransaction, caller: Caller, accepted: Accepted[]): Promise<ExpenseId[]> {
  const rows = [...accepted]
    .sort((a, b) => (a.reviewed.line.spent_on < b.reviewed.line.spent_on ? -1 : a.reviewed.line.spent_on > b.reviewed.line.spent_on ? 1 : 0))
    .map(({ reviewed: { line, target }, importedFrom, acceptedIssues }) => {
      if (target === null) throw new AccessDenied(); // contrôlée juste avant : ne passe jamais ici
      return {
        tenant_id: activeTenant,
        spent_on: line.spent_on,
        category_id: target.categoryId,
        org_node_id: target.node,
        asset_id: target.assetId,
        contract_code: line.contract_code ?? null,
        amount: line.amount,
        currency: target.currency,
        quantity: line.quantity ?? null,
        litres: line.litres ?? null,
        full_tank: yesOrNo(line.full_tank),
        periodic: yesOrNo(line.periodic),
        km_value: line.km_value ?? null,
        hours_value: line.hours_value ?? null,
        supplier: optionalName(line.supplier),
        invoice_number: line.invoice_number ?? null,
        source_level: importedFrom?.sourceLevel ?? ('N0'),
        source_id: importedFrom?.sourceId ?? null,
        source_record_id: importedFrom?.sourceRecordId ?? null,
        accepted_issues: acceptedIssues,
        created_by: caller.membershipId,
      };
    });
  const packetRows = 500; // lignes par ordre INSERT
  // La base juge un compteur d'après les dépenses déjà écrites : celles qui en portent un partent une par une.
  const packets: (typeof rows)[] = [];
  for (const row of rows) {
    const last = packets.at(-1);
    const metered = row.km_value !== null || row.hours_value !== null;
    if (metered || last === undefined || last.length >= packetRows || last[0]?.km_value != null || last[0]?.hours_value != null) {
      packets.push([row]);
    } else last.push(row);
  }
  const ids: ExpenseId[] = [];
  for (const packet of packets) {
    const written = await translated(
      () => transaction.insertInto('assets.expense').values(packet).returning('id').execute(),
      { expense_category_open: 'assets.expense_category_closed' },
    );
    ids.push(...written.map(({ id }) => id));
  }
  return ids;
}

// ————— Import —————

const lineOf = ({ rowNumber, values }: RegistryRow): ExpenseLine => ({
  ...values,
  rowNumber,
  spent_on: values['spent_on'] ?? '',
  category: values['category'] ?? '',
  amount: values['amount'] ?? '',
});

async function reviewRows(transaction: TenantTransaction, caller: Caller, batch: RegistryBatch, rows: readonly RegistryRow[]) {
  const root = batch.siteNodeId ?? (await legalEntityNode(transaction, batch.legalEntityId));
  if (!(await caller.can('expense.manage', root))) throw new AccessDenied();
  return reviewExpenses(transaction, caller, { root, defaultNode: root }, rows.map(lineOf));
}

export async function reviewExpenseRows(
  transaction: TenantTransaction,
  caller: Caller,
  batch: RegistryBatch,
  rows: readonly RegistryRow[],
): Promise<Map<SourceRecordId, RegistryIssue[]>> {
  const reviewed = await reviewRows(transaction, caller, batch, rows);
  return new Map(rows.map(({ recordId }, index) => [recordId, reviewed[index]?.issues ?? []]));
}

export async function applyExpenseRows(
  transaction: TenantTransaction,
  caller: Caller,
  batch: RegistryBatch,
  rows: readonly RegistryRow[],
): Promise<void> {
  const reviewed = await reviewRows(transaction, caller, batch, rows);
  await insertExpenses(
    transaction,
    caller,
    rows.flatMap(({ recordId }, index) => {
      const one = reviewed[index];
      // Les avertissements acceptés restent dans la ligne du lot, avec leur auteur.
      return one
        ? [{ reviewed: one, importedFrom: { sourceId: batch.sourceId, sourceRecordId: recordId, sourceLevel: batch.sourceLevel }, acceptedIssues: [] }]
        : [];
    }),
  );
}

/** Lignes publiées dont la dépense compte encore, là où la personne lit les dépenses. */
export async function standingExpenses(
  transaction: TenantTransaction,
  reader: Reader,
  records: readonly SourceRecordId[],
): Promise<Set<SourceRecordId>> {
  if (records.length === 0) return new Set();
  const { rows } = await sql<{ id: SourceRecordId }>`
    SELECT e.source_record_id AS id FROM assets.expense e
    WHERE e.source_record_id = ANY(${[...records]}::uuid[]) AND e.cancelled_at IS NULL
      AND e.org_node_id IN ${reader.visibleNodes('expense.read')}`.execute(transaction);
  return new Set(rows.map(({ id }) => id));
}

// ————— Saisie —————

export interface NewExpense {
  spentOn: string;
  categoryId: ExpenseCategoryId;
  amount: string;
  /** `null` : la devise du client. */
  currency: string | null;
  /** Identifiant interne de l'actif, s'il est connu. */
  assetCode: string | null;
  /** Site ou entité juridique. Avec un actif, son site suffit. */
  nodeId: OrgNodeId | null;
  contractCode: string | null;
  litres: string | null;
  fullTank: boolean | null;
  quantity: string | null;
  kmValue: string | null;
  hoursValue: string | null;
  supplier: string | null;
  invoiceNumber: string | null;
  periodic: boolean | null;
  /** Avertissements que la personne a vus et accepte. */
  acceptedIssues: string[];
}

export type ExpenseOutcome =
  | { outcome: 'RECORDED'; expenseId: ExpenseId; issues: RegistryIssue[] }
  /** Rien n'est écrit : la personne corrige (rouge), ou accepte ce qu'elle a vu (ambre). */
  | { outcome: 'REFUSED' | 'NEEDS_ACCEPTANCE'; issues: RegistryIssue[] };

/** Saisie d'une dépense, avec les mêmes contrôles que l'import. */
export async function recordExpense(transaction: TenantTransaction, caller: Caller, expense: NewExpense): Promise<ExpenseOutcome> {
  if (expense.assetCode === null && expense.nodeId === null) refuse('assets.expense_place_required');
  const category = await transaction
    .selectFrom('assets.expense_category')
    .select(['name', 'closed_at'])
    .where('id', '=', expense.categoryId)
    .executeTakeFirst();
  if (!category) throw new AccessDenied();
  if (category.closed_at !== null) refuse('assets.expense_category_closed');
  if (expense.nodeId !== null && !(await caller.can('expense.manage', expense.nodeId))) throw new AccessDenied();
  const code = (value: string | null) => (value === null || value.trim() === '' ? undefined : normalizeCode(value));
  const line: ExpenseLine = {
    rowNumber: 0,
    spent_on: expense.spentOn,
    category: category.name,
    amount: expense.amount,
    currency: code(expense.currency),
    asset_code: code(expense.assetCode),
    contract_code: code(expense.contractCode),
    litres: expense.litres ?? undefined,
    full_tank: expense.fullTank === null ? undefined : String(expense.fullTank),
    quantity: expense.quantity ?? undefined,
    km_value: expense.kmValue ?? undefined,
    hours_value: expense.hoursValue ?? undefined,
    supplier: optionalName(expense.supplier) ?? undefined,
    invoice_number: code(expense.invoiceNumber),
    periodic: expense.periodic === null ? undefined : String(expense.periodic),
  };
  // Un compteur sans actif n'a pas de sens : la saisie le dit sur son champ.
  const [reviewed] = await reviewExpenses(transaction, caller, { root: null, defaultNode: expense.nodeId }, [line]);
  if (!reviewed) throw new Error('Dépense non contrôlée');
  const issues = [...reviewed.issues];
  if (line.asset_code === undefined && (line.km_value !== undefined || line.hours_value !== undefined)) {
    issues.push({ code: 'UNKNOWN_ASSET', severity: 'RED', field: 'asset_code' });
  }
  if (calendarDate(line.spent_on) !== null && line.spent_on > (await tenantToday(transaction))) {
    issues.push({ code: 'VALUE_REFUSED', severity: 'RED', field: 'spent_on' });
  }
  if (reviewed.target && expense.nodeId !== null && reviewed.target.node !== expense.nodeId) {
    issues.push({ code: 'SITE_MISMATCH', severity: 'RED', field: 'site_code' });
  }
  if (issues.some(({ severity }) => severity === 'RED')) return { outcome: 'REFUSED', issues };
  const found = [...new Set(issues.map((issue) => issue.code))].sort();
  if (JSON.stringify(found) !== JSON.stringify([...new Set(expense.acceptedIssues)].sort())) {
    return { outcome: 'NEEDS_ACCEPTANCE', issues };
  }
  const [expenseId] = await insertExpenses(transaction, caller, [{ reviewed, importedFrom: null, acceptedIssues: found }]);
  if (!expenseId) throw new Error('Dépense non écrite');
  return { outcome: 'RECORDED', expenseId, issues };
}

/** Annule une dépense, avec son motif. Elle reste lisible et ne compte plus ; la bonne valeur est une nouvelle dépense. */
export async function cancelExpense(
  transaction: TenantTransaction,
  caller: Caller,
  expenseId: ExpenseId,
  reason: string,
): Promise<void> {
  const found = await transaction
    .selectFrom('assets.expense')
    .select('org_node_id')
    .where('id', '=', expenseId)
    .executeTakeFirst();
  if (!found || !(await caller.can('expense.manage', found.org_node_id))) throw new AccessDenied();
  const text = reason.trim();
  if (text === '') refuse('assets.expense_reason_required');
  await translated(
    () =>
      transaction
        .updateTable('assets.expense')
        .set({ cancelled_by: caller.membershipId, cancel_reason: text, version: sql`version + 1` })
        .where('id', '=', expenseId)
        .execute(),
    { expense_cancelled: 'assets.expense_cancelled' },
  );
}

// ————— Lecture —————

/** Bornes et critères d'une liste. Les mêmes que ceux des coûts : un coût s'ouvre sur les dépenses qu'il compte. */
export interface ExpenseFilter {
  from?: string | undefined;
  to?: string | undefined;
  currency?: string | undefined;
  categoryId?: ExpenseCategoryId | undefined;
  nodeId?: OrgNodeId | undefined;
  /** `none` : rattachée à aucun actif. */
  asset?: AssetId | 'none' | undefined;
  /** Code du contrat ou du chantier ; `null` : aucun. */
  contractCode?: string | null | undefined;
  /** Seulement les dépenses dont un compteur est écarté du calcul de l'usage. */
  setAside?: boolean | undefined;
  /** Un fournisseur, par sa fiche : les dépenses qui portent son nom, accents, majuscules et espaces ignorés. */
  supplierId?: ThirdPartyId | undefined;
}

export interface ExpenseSummary {
  id: ExpenseId;
  spentOn: string;
  categoryId: ExpenseCategoryId;
  categoryName: string;
  nature: ExpenseNature;
  nodeId: OrgNodeId;
  nodeName: string;
  assetId: AssetId | null;
  assetCode: string | null;
  contractCode: string | null;
  /** Fiche du contrat ou du chantier ; `null` : aucune que la personne puisse lire. */
  contractId: ContractId | null;
  amount: string;
  currency: string;
  quantity: string | null;
  litres: string | null;
  fullTank: boolean | null;
  periodic: boolean | null;
  kmValue: string | null;
  kmIssue: 'DECREASE' | 'JUMP' | null;
  hoursValue: string | null;
  hoursIssue: 'DECREASE' | 'JUMP' | null;
  supplier: string | null;
  invoiceNumber: string | null;
  /** Origine : la ligne d'un fichier importé, ou une saisie. */
  origin: { batchId: IngestionBatchId; fileName: string; rowNumber: number } | null;
  /** Codes des avertissements acceptés à la saisie ou à la publication. */
  acceptedIssues: string[];
  createdAt: Date;
  /** `null` : la personne n'est plus membre du client. */
  createdBy: string | null;
  cancelledAt: Date | null;
  cancelledBy: string | null;
  cancelReason: string | null;
}

/**
 * Ce que compte un critère, écrit une seule fois pour la liste et pour les coûts. `e` : la dépense. Avec `fuel.read`,
 * l'appelant ne montre que des litres : un montant demande `expense.read` sur le lieu de la dépense.
 */
export function countedBy(reader: Reader, filter: ExpenseFilter, permission: 'expense.read' | 'fuel.read' = 'expense.read') {
  const { from, to, currency, categoryId, nodeId, asset, contractCode, setAside, supplierId } = filter;
  return sql.join(
    [
      sql`e.org_node_id IN ${reader.visibleNodes(permission)}`,
      ...(from === undefined ? [] : [sql`e.spent_on >= ${calendarDate(from)}::date`]),
      ...(to === undefined ? [] : [sql`e.spent_on <= ${calendarDate(to)}::date`]),
      ...(currency === undefined ? [] : [sql`e.currency = ${currency}`]),
      ...(categoryId === undefined ? [] : [sql`e.category_id = ${categoryId}`]),
      ...(nodeId === undefined ? [] : [sql`e.org_node_id = ${nodeId}`]),
      ...(asset === undefined ? [] : [asset === 'none' ? sql`e.asset_id IS NULL` : sql`e.asset_id = ${asset}`]),
      ...(contractCode === undefined
        ? []
        : [contractCode === null ? sql`e.contract_code IS NULL` : sql`e.contract_code = ${contractCode}`]),
      ...(supplierId === undefined
        ? []
        : [sql`e.supplier_key = (SELECT p.name_key FROM commercial.third_party p WHERE p.id = ${supplierId})`]),
      ...(setAside === true ? [sql`(e.km_issue IS NOT NULL OR e.hours_issue IS NOT NULL)`] : []),
    ],
    sql` AND `,
  );
}

/** Les fiches de contrats et de chantiers que la personne lit, par le code que citent les dépenses. */
export const readableContracts = (reader: Reader) => sql`
  SELECT k.id, k.code, k.title FROM commercial.contract k
  JOIN org.operational_entity o ON o.tenant_id = k.tenant_id AND o.id = k.entity_id
  WHERE o.org_node_id IN ${reader.visibleNodes('contract.read')}`;

export interface ExpensePage {
  /** De la plus récente à la plus ancienne. */
  expenses: ExpenseSummary[];
  /** Tout ce que le critère compte, sur toutes les pages, sans les annulées ; une ligne par devise, jamais additionnées. */
  totals: { currency: string; amount: string; count: number }[];
  cancelledCount: number;
}

/** Dépenses d'un critère, annulées comprises et marquées : l'ancienne valeur reste lisible. */
export async function listExpenses(
  transaction: TenantTransaction,
  reader: Reader,
  filter: ExpenseFilter,
  { limit, after }: { limit: number; after?: ExpenseId | undefined },
): Promise<ExpensePage> {
  const where = countedBy(reader, filter);
  // L'autre dépense peut être dans un lieu que la personne ne lit pas : seul qui lit tout le client voit ces motifs.
  const restricted = (await reader.can('expense.read', null)) ? [] : ['EXPENSE_TWICE_ELSEWHERE', 'EXPENSE_TWICE_IN_FILE'];
  const { rows: expenses } = await sql<ExpenseSummary>`
    SELECT e.id, to_char(e.spent_on, 'YYYY-MM-DD') AS "spentOn", e.category_id AS "categoryId", c.name AS "categoryName",
      c.nature, e.org_node_id AS "nodeId", n.name AS "nodeName", e.asset_id AS "assetId", a.internal_code AS "assetCode",
      e.contract_code AS "contractCode", contract.id AS "contractId", e.amount::text AS amount, e.currency, e.quantity::text AS quantity,
      e.litres::text AS litres, e.full_tank AS "fullTank", e.periodic, e.km_value::text AS "kmValue",
      e.km_issue AS "kmIssue", e.hours_value::text AS "hoursValue", e.hours_issue AS "hoursIssue", e.supplier,
      e.invoice_number AS "invoiceNumber",
      CASE WHEN r.id IS NOT NULL THEN
        json_build_object('batchId', b.id, 'fileName', b.file_name, 'rowNumber', r.row_number) END AS origin,
      coalesce((SELECT jsonb_agg(DISTINCT code) FROM (
        SELECT unnest(e.accepted_issues) AS code UNION SELECT i ->> 'code' FROM jsonb_array_elements(r.issues) i
      ) found WHERE code <> ALL (${restricted}::text[])), '[]') AS "acceptedIssues",
      e.created_at AS "createdAt", author.display_name AS "createdBy",
      e.cancelled_at AS "cancelledAt", canceller.display_name AS "cancelledBy", e.cancel_reason AS "cancelReason"
    FROM assets.expense e
    JOIN assets.expense_category c ON c.tenant_id = e.tenant_id AND c.id = e.category_id
    JOIN org.org_node n ON n.tenant_id = e.tenant_id AND n.id = e.org_node_id
    LEFT JOIN assets.asset a ON a.tenant_id = e.tenant_id AND a.id = e.asset_id
    LEFT JOIN (${readableContracts(reader)}) contract ON contract.code = e.contract_code
    LEFT JOIN ingest.source_record r ON r.tenant_id = e.tenant_id AND r.id = e.source_record_id
    LEFT JOIN ingest.ingestion_batch b ON b.tenant_id = r.tenant_id AND b.id = r.batch_id
    LEFT JOIN iam.tenant_member_view author ON author.tenant_id = e.tenant_id AND author.membership_id = e.created_by
    LEFT JOIN iam.tenant_member_view canceller
      ON canceller.tenant_id = e.tenant_id AND canceller.membership_id = e.cancelled_by
    WHERE ${where} ${
      after === undefined
        ? sql``
        : sql`AND (e.spent_on, e.id) < (SELECT p.spent_on, p.id FROM assets.expense p WHERE p.id = ${after})`
    }
    ORDER BY e.spent_on DESC, e.id DESC
    LIMIT ${limit}`.execute(transaction);
  const { rows: totals } = await sql<{ currency: string; amount: string | null; count: number; cancelled: number }>`
    SELECT e.currency, trim_scale(sum(e.amount) FILTER (WHERE e.cancelled_at IS NULL))::text AS amount,
      (count(*) FILTER (WHERE e.cancelled_at IS NULL))::integer AS count,
      (count(*) FILTER (WHERE e.cancelled_at IS NOT NULL))::integer AS cancelled
    FROM assets.expense e WHERE ${where} GROUP BY e.currency ORDER BY e.currency`.execute(transaction);
  return {
    expenses,
    totals: totals.flatMap(({ currency, amount, count }) => (amount === null ? [] : [{ currency, amount, count }])),
    cancelledCount: totals.reduce((sum, { cancelled }) => sum + cancelled, 0),
  };
}

/** Un code de contrat que des dépenses citent, sans fiche que la personne puisse lire. */
export interface UnregisteredContract {
  code: string;
  count: number;
  firstOn: string;
  lastOn: string;
  totals: { currency: string; amount: string }[];
}

/** Les codes sans fiche des dépenses qui comptent, du plus cité au moins cité : de quoi créer les fiches qui manquent. */
export async function listUnregisteredContracts(
  transaction: TenantTransaction,
  reader: Reader,
  { limit }: { limit: number },
): Promise<UnregisteredContract[]> {
  const { rows } = await sql<UnregisteredContract>`
    SELECT s.code, sum(s.count)::integer AS count, min(s.first_on) AS "firstOn", max(s.last_on) AS "lastOn",
      json_agg(json_build_object('currency', s.currency, 'amount', s.amount) ORDER BY s.currency) AS totals
    FROM (
      SELECT e.contract_code AS code, e.currency, count(*) AS count, trim_scale(sum(e.amount))::text AS amount,
        to_char(min(e.spent_on), 'YYYY-MM-DD') AS first_on, to_char(max(e.spent_on), 'YYYY-MM-DD') AS last_on
      FROM assets.expense e
      WHERE e.cancelled_at IS NULL AND ${countedBy(reader, {})}
        AND e.contract_code IS NOT NULL AND e.contract_code NOT IN (SELECT r.code FROM (${readableContracts(reader)}) r)
      GROUP BY e.contract_code, e.currency
    ) s
    GROUP BY s.code ORDER BY count DESC, s.code LIMIT ${limit}`.execute(transaction);
  return rows;
}
