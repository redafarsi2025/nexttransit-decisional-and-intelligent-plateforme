// Dépenses de l'entreprise : postes, réglages, saisie, annulation, liste et coûts. Les règles sont dans modules/assets ;
// un fichier de dépenses passe par le centre d'import.
import {
  cancelExpense,
  closeExpenseCategory,
  createExpenseCategories,
  listExpenseCategories,
  listExpenses,
  listUnregisteredContracts,
  readCosts,
  readExpenseSettings,
  recordExpense,
  setExpenseSettings,
  setReferencePrice,
} from '@nexttransit/assets';
import {
  expenseCancellationRequest,
  expenseCategoriesRequest,
  expenseRequest,
  expenseSettingsRequest,
  expensesQuery,
  expenseSummaryQuery,
  referencePriceRequest,
} from '@nexttransit/contracts';
import { tenantCurrency, tenantToday } from '@nexttransit/database';
import type { ExpenseCategoryId, ExpenseId } from '@nexttransit/domain';
import type { Session } from '@nexttransit/identity';
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentSession } from './access.guard.js';
import { page, pageSize } from './assets.controller.js';
import { Backend } from './backend.js';
import { readers, writers } from './callers.js';
import { CurrentEntry, type SentEntry } from './entry.js';
import { Valid } from './valid.pipe.js';

const uuid = new Valid(z.uuid());

@Controller()
export class ExpensesController {
  constructor(@Inject(Backend) private readonly backend: Backend) {}

  @Get('expense-categories')
  categories(@CurrentSession() session: Session) {
    return this.backend.inActiveTenant(session, (transaction, actor) =>
      listExpenseCategories(transaction, readers(transaction, actor).assets),
    );
  }

  @Post('expense-categories')
  async createCategories(
    @CurrentSession() session: Session,
    @Body(new Valid(expenseCategoriesRequest)) { categories }: z.infer<typeof expenseCategoriesRequest>,
  ) {
    const categoryIds = await this.backend.inActiveTenant(session, (transaction, actor) =>
      createExpenseCategories(transaction, writers(transaction, actor, session).assets, categories),
    );
    return { categoryIds };
  }

  @Post('expense-categories/:id/close')
  @HttpCode(204)
  async closeCategory(@CurrentSession() session: Session, @Param('id', uuid) id: string): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      closeExpenseCategory(transaction, writers(transaction, actor, session).assets, id as ExpenseCategoryId),
    );
  }

  @Post('expense-categories/:id/reference-price')
  @HttpCode(204)
  async referencePrice(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(referencePriceRequest)) body: z.infer<typeof referencePriceRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      setReferencePrice(transaction, writers(transaction, actor, session).assets, {
        categoryId: id as ExpenseCategoryId,
        ...body,
      }),
    );
  }

  @Get('expense-settings')
  settings(@CurrentSession() session: Session) {
    return this.backend.inActiveTenant(session, async (transaction, actor) => ({
      ...(await readExpenseSettings(transaction, readers(transaction, actor).assets)),
      currency: await tenantCurrency(transaction),
      today: await tenantToday(transaction),
    }));
  }

  @Post('expense-settings')
  @HttpCode(204)
  async changeSettings(
    @CurrentSession() session: Session,
    @Body(new Valid(expenseSettingsRequest)) body: z.infer<typeof expenseSettingsRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      setExpenseSettings(transaction, writers(transaction, actor, session).assets, body),
    );
  }

  @Get('expenses')
  async expenses(
    @CurrentSession() session: Session,
    @Query(new Valid(expensesQuery)) query: z.infer<typeof expensesQuery>,
  ) {
    const { from, to, currency, category, node, asset, contract, noContract, setAside, supplier, after } = query;
    const { expenses, totals, cancelledCount } = await this.backend.inActiveTenant(session, (transaction, actor) =>
      listExpenses(
        transaction,
        readers(transaction, actor).assets,
        {
          from,
          to,
          currency,
          categoryId: category,
          nodeId: node,
          asset,
          contractCode: noContract ? null : contract,
          setAside: setAside === '1',
          supplierId: supplier,
        },
        { limit: pageSize + 1, after },
      ),
    );
    return { ...page(expenses), totals, cancelledCount };
  }

  @Post('expenses')
  @HttpCode(200)
  record(@CurrentSession() session: Session, @CurrentEntry() entry: SentEntry | null, @Body(new Valid(expenseRequest)) body: z.infer<typeof expenseRequest>) {
    return this.backend.receive(
      session,
      entry,
      { kind: 'EXPENSE', content: body },
      (transaction, actor) => recordExpense(transaction, writers(transaction, actor, session).assets, body),
      ({ outcome }) => outcome === 'RECORDED',
    );
  }

  @Post('expenses/:id/cancel')
  @HttpCode(204)
  async cancel(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(expenseCancellationRequest)) { reason }: z.infer<typeof expenseCancellationRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      cancelExpense(transaction, writers(transaction, actor, session).assets, id as ExpenseId, reason),
    );
  }

  /** Les codes de contrat que des dépenses citent, sans fiche que la personne puisse lire. */
  @Get('unregistered-contract-codes')
  async unregisteredContracts(@CurrentSession() session: Session) {
    return page(
      await this.backend.inActiveTenant(session, (transaction, actor) =>
        listUnregisteredContracts(transaction, readers(transaction, actor).assets, { limit: pageSize + 1 }),
      ),
    );
  }

  @Get('expense-summary')
  summary(
    @CurrentSession() session: Session,
    @Query(new Valid(expenseSummaryQuery)) { from, to }: z.infer<typeof expenseSummaryQuery>,
  ) {
    return this.backend.inActiveTenant(session, (transaction, actor) =>
      readCosts(transaction, readers(transaction, actor).assets, { from, to, assetLimit: pageSize }),
    );
  }
}
