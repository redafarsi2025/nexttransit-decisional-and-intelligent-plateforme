// Ce que le client règle pour ses dépenses : ses postes, le prix au litre attendu, et le délai entre deux dépenses
// semblables. Rien n'est rempli d'office : sans réglage, la règle concernée reste « en attente de réglage ».
import { duplicateWindowMaximum } from '@nexttransit/contracts';
import { activeTenant, sql, type ExpenseNature, type TenantTransaction } from '@nexttransit/database';
import { AccessDenied, type ExpenseCategoryId } from '@nexttransit/domain';
import { refuse, translated, type Caller, type Reader } from './caller.js';
import { calendarDate, currencyCode, percent, positive, requiredName } from './values.js';

/** Natures qui se paient au litre : elles seules ont un prix au litre attendu. */
export const litreNatures: readonly ExpenseNature[] = ['FUEL', 'LUBRICANTS'];

const demandAll = async (caller: Caller) => {
  if (!(await caller.can('expense.manage', null))) throw new AccessDenied();
};

/** Postes et réglages valent pour tout le client : les lire demande de lire des dépenses quelque part. */
async function demandSome(transaction: TenantTransaction, reader: Reader): Promise<void> {
  if (await reader.can('expense.read', null)) return;
  const { rows } = await sql<{ allowed: boolean }>`
    SELECT EXISTS ${reader.visibleNodes('expense.read')} AS allowed`.execute(transaction);
  if (rows[0]?.allowed !== true) throw new AccessDenied();
}

export interface NewCategory {
  nature: ExpenseNature;
  name: string;
}

/** Crée des postes, tous ou aucun. */
export async function createExpenseCategories(
  transaction: TenantTransaction,
  caller: Caller,
  categories: readonly NewCategory[],
): Promise<ExpenseCategoryId[]> {
  await demandAll(caller);
  if (categories.length === 0) return [];
  const rows = await translated(
    () =>
      transaction
        .insertInto('assets.expense_category')
        .values(
          categories.map(({ nature, name }) => ({
            tenant_id: activeTenant,
            nature,
            name: requiredName(name),
            created_by: caller.membershipId,
          })),
        )
        .returning('id')
        .execute(),
    { expense_category_name_key: 'assets.expense_category_exists', expense_category_name_key_check: 'assets.name_invalid' },
  );
  return rows.map(({ id }) => id);
}

/** Ferme un poste, pour toujours : ses dépenses restent, il n'en reçoit plus, et son nom redevient libre. */
export async function closeExpenseCategory(
  transaction: TenantTransaction,
  caller: Caller,
  categoryId: ExpenseCategoryId,
): Promise<void> {
  await demandAll(caller);
  const changed = await translated(
    () =>
      transaction
        .updateTable('assets.expense_category')
        .set({ closed_by: caller.membershipId, version: sql`version + 1` })
        .where('id', '=', categoryId)
        .executeTakeFirst(),
    { expense_category_closed: 'assets.expense_category_closed' },
  );
  if (changed.numUpdatedRows === 0n) throw new AccessDenied();
}

export interface NewReferencePrice {
  categoryId: ExpenseCategoryId;
  currency: string;
  /** Prix d'un litre, en décimale exacte. */
  unitPrice: string;
  /** Écart permis de part et d'autre, en pour cent. */
  tolerancePercent: string;
  /** Premier jour où ce prix vaut. */
  validFrom: string;
}

/** Ajoute un prix au litre attendu. Le même jour, il remplace le précédent ; un autre jour, il s'ajoute. */
export async function setReferencePrice(
  transaction: TenantTransaction,
  caller: Caller,
  { categoryId, currency, unitPrice, tolerancePercent, validFrom }: NewReferencePrice,
): Promise<void> {
  await demandAll(caller);
  const category = await transaction
    .selectFrom('assets.expense_category')
    .select(['nature', 'closed_at'])
    .where('id', '=', categoryId)
    .executeTakeFirst();
  if (!category) throw new AccessDenied();
  if (category.closed_at !== null) refuse('assets.expense_category_closed');
  if (!litreNatures.includes(category.nature)) refuse('assets.expense_price_nature');
  const values = { unit_price: positive(unitPrice), tolerance_percent: percent(tolerancePercent) };
  await transaction
    .insertInto('assets.expense_reference_price')
    .values({
      tenant_id: activeTenant,
      category_id: categoryId,
      currency: currencyCode(currency),
      valid_from: calendarDate(validFrom) ?? refuse('assets.date_invalid'),
      ...values,
      created_by: caller.membershipId,
    })
    .onConflict((conflict) =>
      conflict
        .columns(['tenant_id', 'category_id', 'currency', 'valid_from'])
        .doUpdateSet({ ...values, version: sql`assets.expense_reference_price.version + 1` }),
    )
    .execute();
}

export interface ExpenseSettings {
  /** `null` : la règle de la dépense saisie deux fois attend son réglage. */
  duplicateWindowDays: number | null;
}

/** Un réglage s'ajoute aux précédents : le dernier vaut, l'historique reste. */
export async function setExpenseSettings(
  transaction: TenantTransaction,
  caller: Caller,
  { duplicateWindowDays }: ExpenseSettings,
): Promise<void> {
  await demandAll(caller);
  if (duplicateWindowDays !== null && !(Number.isInteger(duplicateWindowDays) && duplicateWindowDays >= 0 && duplicateWindowDays <= duplicateWindowMaximum)) {
    refuse('assets.expense_window_invalid');
  }
  await transaction
    .insertInto('assets.expense_setting')
    .values({ tenant_id: activeTenant, duplicate_window_days: duplicateWindowDays, created_by: caller.membershipId })
    .execute();
}

export async function readExpenseSettings(transaction: TenantTransaction, reader: Reader): Promise<ExpenseSettings> {
  await demandSome(transaction, reader);
  const found = await transaction
    .selectFrom('assets.expense_setting')
    .select('duplicate_window_days')
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .limit(1)
    .executeTakeFirst();
  return { duplicateWindowDays: found?.duplicate_window_days ?? null };
}

export interface CategorySummary {
  id: ExpenseCategoryId;
  nature: ExpenseNature;
  name: string;
  closed: boolean;
  /** Le poste peut recevoir un prix au litre attendu. */
  pricedByLitre: boolean;
  /** Du plus récent au plus ancien ; vide : la règle du prix au litre attend son réglage. */
  referencePrices: { currency: string; validFrom: string; unitPrice: string; tolerancePercent: string }[];
}

export async function listExpenseCategories(transaction: TenantTransaction, reader: Reader): Promise<CategorySummary[]> {
  await demandSome(transaction, reader);
  const { rows } = await sql<Omit<CategorySummary, 'pricedByLitre'>>`
    SELECT c.id, c.nature, c.name, c.closed_at IS NOT NULL AS closed,
      coalesce((SELECT json_agg(json_build_object('currency', p.currency,
          'validFrom', to_char(p.valid_from, 'YYYY-MM-DD'), 'unitPrice', trim_scale(p.unit_price)::text,
          'tolerancePercent', trim_scale(p.tolerance_percent)::text) ORDER BY p.valid_from DESC, p.currency)
        FROM assets.expense_reference_price p
        WHERE p.tenant_id = c.tenant_id AND p.category_id = c.id), '[]') AS "referencePrices"
    FROM assets.expense_category c
    ORDER BY c.closed_at IS NOT NULL, c.name_key, c.id`.execute(transaction);
  return rows.map((row) => ({ ...row, pricedByLitre: litreNatures.includes(row.nature) }));
}
