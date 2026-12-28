'use client';
// Les dépenses une à une, avec leur origine : la ligne du fichier, ou la personne et la date. Une dépense annulée reste
// lisible avec son motif. Les critères sont dans l'adresse : c'est ici que s'ouvre chaque montant de la synthèse.
import { textLimits, type ExpenseCategoriesResponse, type ExpensesResponse, type PlacesResponse } from '@nexttransit/contracts';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState, type SyntheticEvent } from 'react';
import { Link, useRouter } from '../../i18n/navigation';
import { get, post, type Answer } from '../../lib/api';
import {
  CalendarDate,
  Failed,
  Instant,
  Labeled,
  Loading,
  MeterValue,
  Money,
  PageHead,
  RefusalText,
  useActive,
  useDynamic,
  useLoad,
  type Active,
} from './common';
import { card } from '../card';
import { AttachedFiles } from './attachments';
import { ExpenseLinks } from './expense-costs';
import { listHref, type Criteria } from './expense-criteria';
import { SubmitButton, useSend } from './fleet-settings';
import { ShortList } from './views';

type Expense = ExpensesResponse['items'][number];

export function ExpenseList({ query }: { query: Criteria }) {
  const t = useTranslations('Expenses.list');
  const { active, failure } = useActive();
  const categories = useLoad<ExpenseCategoriesResponse>(active ? '/expense-categories' : null);
  const places = useLoad<PlacesResponse>(active ? '/places?for=expense.read' : null);
  const [rows, setRows] = useState<Expense[]>([]);
  const [page, setPage] = useState<Omit<ExpensesResponse, 'items'> | null>(null);
  const [refusal, setRefusal] = useState<Answer<unknown> | null>(null);
  const criteriaText = new URLSearchParams(query).toString();
  const pageAfter = useCallback(
    async (after: string | null) => {
      const search = new URLSearchParams(criteriaText);
      if (after !== null) search.set('after', after);
      const answer = await get<ExpensesResponse>(`/expenses?${search.toString()}`);
      if (!answer.ok) {
        setRefusal(answer);
        return;
      }
      const { items, ...rest } = answer.data;
      setRefusal(null);
      setRows((current) => (after === null ? items : [...current, ...items]));
      setPage(rest);
    },
    [criteriaText],
  );
  const ready = active !== null;
  useEffect(() => {
    if (ready) void pageAfter(null);
  }, [ready, pageAfter]);

  const problem = failure ?? categories.failure ?? places.failure;
  if (problem) return <Failed failure={problem} />;
  if (!active || !categories.data || !places.data) return <Loading />;
  const canManage = active.permissions.includes('expense.manage');
  const last = rows.at(-1)?.id ?? null;

  return (
    <div className="stack">
      <PageHead title={t('title')} lead={t('lead')}>
        <ExpenseLinks active={active} current="list" />
      </PageHead>
      <Filters query={query} categories={categories.data} places={places.data} assetCode={rows[0]?.assetCode ?? null} />
      <RefusalText answer={refusal} />
      {!page && !refusal && <Loading />}
      {page && (
        <section {...card('money')} aria-labelledby="expenses-title">
          <h2 id="expenses-title">{t('caption')}</h2>
          <ul className="counts">
            {page.totals.map(({ currency, amount, count }) => (
              <li key={currency} className="count">
                <span className="count-value">
                  <Money amount={amount} currency={currency} />
                </span>{' '}
                {t('counted', { count })}
              </li>
            ))}
          </ul>
          {page.cancelledCount > 0 && <p className="hint">{t('cancelledCount', { count: page.cancelledCount })}</p>}
          {rows.length === 0 ? (
            <p className="muted">{t('empty')}</p>
          ) : (
            <ShortList key={criteriaText} items={rows} rest={{ more: page.truncated, onMore: () => { void pageAfter(last); } }}>
              {(shown) => (
                <Table
                  rows={shown}
                  active={active}
                  canManage={canManage}
                  canOpenBatch={active.permissions.includes('import.read') || active.permissions.includes('import.manage')}
                  onChange={() => pageAfter(null)}
                />
              )}
            </ShortList>
          )}
        </section>
      )}
    </div>
  );
}

function Filters({
  query,
  categories,
  places,
  assetCode,
}: {
  query: Criteria;
  categories: ExpenseCategoriesResponse;
  places: PlacesResponse;
  assetCode: string | null;
}) {
  const t = useTranslations('Expenses.list');
  const costs = useTranslations('Expenses.costs');
  const router = useRouter();
  const [chosen, setChosen] = useState<Criteria>(query);
  const set = (name: keyof Criteria) => (event: { target: { value: string } }) => {
    const { value } = event.target;
    setChosen((current) => ({ ...current, [name]: value }));
  };
  const apply = (event: SyntheticEvent) => {
    event.preventDefault();
    router.push(listHref(Object.fromEntries(Object.entries(chosen).filter(([, value]) => value !== ''))));
  };
  return (
    // Replié tant qu'aucun critère ne s'applique : une liste filtrée le dit toujours.
    <details {...card('organization')} open={Object.keys(query).length > 0}>
      <summary>{t('filters')}</summary>
      <form onSubmit={apply}>
        {(query.currency ?? query.asset ?? query.noContract ?? query.setAside ?? query.supplier) !== undefined && (
          <p>
            {query.currency && <span className="badge">{t('onlyCurrency', { currency: query.currency })}</span>}{' '}
            {query.asset && (
              <span className="badge">
                {query.asset === 'none'
                  ? t('withoutAsset')
                  : assetCode === null
                    ? t('onlyAsset')
                    : t('onlyAssetCode', { code: assetCode })}
              </span>
            )}{' '}
            {query.noContract && <span className="badge">{costs('noContract')}</span>}{' '}
            {query.setAside && <span className="badge">{t('setAsideOnly')}</span>}{' '}
            {query.supplier && <span className="badge">{t('onlySupplier')}</span>}
          </p>
        )}
        <div className="grid-3">
          <Labeled id="filter-from" label={costs('from')}>
            <input id="filter-from" type="date" dir="ltr" value={chosen.from ?? ''} onChange={set('from')} />
          </Labeled>
          <Labeled id="filter-to" label={costs('to')}>
            <input id="filter-to" type="date" dir="ltr" value={chosen.to ?? ''} onChange={set('to')} />
          </Labeled>
          <Labeled id="filter-category" label={costs('category')}>
            <select id="filter-category" value={chosen.category ?? ''} onChange={set('category')}>
              <option value="">{t('all')}</option>
              {categories.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </Labeled>
          <Labeled id="filter-node" label={costs('node')}>
            <select id="filter-node" value={chosen.node ?? ''} onChange={set('node')}>
              <option value="">{t('all')}</option>
              {places
                .filter(({ type }) => type !== 'TEAM')
                .map(({ id, name, code }) => (
                  <option key={id} value={id}>
                    {name} ({code})
                  </option>
                ))}
            </select>
          </Labeled>
          {!query.noContract && (
            <Labeled id="filter-contract" label={costs('contract')}>
              <input id="filter-contract" maxLength={textLimits.code} dir="auto" autoComplete="off" value={chosen.contract ?? ''} onChange={set('contract')} />
            </Labeled>
          )}
        </div>
        <div className="actions">
          <button type="submit">{t('apply')}</button>
          {Object.keys(query).length > 0 && (
            <Link className="button secondary" href={listHref({})}>
              {t('clear')}
            </Link>
          )}
        </div>
      </form>
    </details>
  );
}

function Table({
  rows,
  active,
  canManage,
  canOpenBatch,
  onChange,
}: {
  rows: readonly Expense[];
  active: Active;
  canManage: boolean;
  canOpenBatch: boolean;
  onChange: () => Promise<void>;
}) {
  const t = useTranslations('Expenses.list');
  const views = useTranslations('Views');
  const costs = useTranslations('Expenses.costs');
  return (
    <div className="table-wrap">
      <table className="expenses" aria-labelledby="expenses-title">
        <thead>
          <tr>
            <th scope="col">{t('date')}</th>
            <th scope="col">{costs('category')}</th>
            <th scope="col">{costs('amount')}</th>
            <th scope="col">{t('attachedTo')}</th>
            <th scope="col">{t('details')}</th>
            {canManage && <th scope="col">{t('action')}</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((expense) => (
            <tr key={expense.id} className={expense.cancelledAt === null ? undefined : 'cancelled'}>
              <td>
                <CalendarDate value={expense.spentOn} />
              </td>
              <th scope="row">
                <bdi>{expense.categoryName}</bdi>
              </th>
              <td className="number-cell">
                <span className="amount">
                  <Money amount={expense.amount} currency={expense.currency} />
                </span>
                {expense.cancelledAt !== null && <span className="badge">{t('cancelled')}</span>}
              </td>
              <td>
                {expense.assetId !== null && (
                  <span className="block">
                    <Link href={`/assets/${expense.assetId}`}>
                      <bdi>{expense.assetCode}</bdi>
                    </Link>
                  </span>
                )}
                <span className="block">
                  <bdi>{expense.nodeName}</bdi>
                </span>
                {expense.contractCode !== null && (
                  <span className="block">
                    <span className="muted">{costs('contract')}</span>{' '}
                    {expense.contractId === null ? (
                      <bdi>{expense.contractCode}</bdi>
                    ) : (
                      <Link href={`/contracts/${expense.contractId}`}>
                        <bdi>{expense.contractCode}</bdi>
                      </Link>
                    )}
                  </span>
                )}
              </td>
              <td>
                {/* Ouvert d'office quand il y a quelque chose à savoir : annulation, compteur écarté, contrôle accepté. */}
                <details className="use-detail" open={noteworthy(expense)}>
                  <summary>{views('detail')}</summary>
                  <Details expense={expense} />
                  <Origin expense={expense} timeZone={active.timeZone} canOpenBatch={canOpenBatch} />
                  <AttachedFiles target="EXPENSE" targetId={expense.id} active={active} />
                </details>
              </td>
              {canManage && <td>{expense.cancelledAt === null && <Cancel id={expense.id} onDone={onChange} />}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function noteworthy({ cancelledAt, kmIssue, hoursIssue, acceptedIssues }: Expense): boolean {
  return cancelledAt !== null || kmIssue !== null || hoursIssue !== null || acceptedIssues.length > 0;
}

function Details({ expense }: { expense: Expense }) {
  const t = useTranslations('Expenses.list');
  const fleet = useTranslations('Fleet');
  const fields = useTranslations('Import.field');
  const reasons = useTranslations('Assets.quarantineReason');
  const dynamic = useDynamic('Expenses');
  const meters = [
    { value: expense.kmValue, unit: 'KM', issue: expense.kmIssue },
    { value: expense.hoursValue, unit: 'H', issue: expense.hoursIssue },
  ];
  const facts = [
    { name: 'litres', value: expense.litres },
    { name: 'quantity', value: expense.quantity },
    { name: 'supplier', value: expense.supplier },
    { name: 'invoice_number', value: expense.invoiceNumber },
  ] as const;
  const lines = [
    ...facts.flatMap(({ name, value }) =>
      value === null
        ? []
        : [
            <li key={name}>
              <span className="muted">{fields(name)}</span> <bdi>{value}</bdi>
            </li>,
          ],
    ),
    ...(expense.fullTank === null ? [] : [<li key="full">{t(expense.fullTank ? 'fullTank' : 'partialTank')}</li>]),
    ...(expense.periodic === true ? [<li key="periodic">{t('periodic')}</li>] : []),
    ...meters.flatMap(({ value, unit, issue }) =>
      value === null
        ? []
        : [
            <li key={unit}>
              <MeterValue value={value} unitCode={unit} />
              {issue !== null && <span className="reason">{t('meterSetAside', { reason: reasons(issue) })}</span>}
            </li>,
          ],
    ),
    ...(expense.acceptedIssues.length === 0
      ? []
      : [
          <li key="accepted" className="issue-amber">
            {t('acceptedIssues')}{' '}
            {expense.acceptedIssues.map((code) => dynamic(`list.issue.${code}`) ?? t('issue.OTHER')).join(' · ')}
          </li>,
        ]),
  ];
  return lines.length === 0 ? <span className="muted">{fleet('none')}</span> : <ul className="issues">{lines}</ul>;
}

function Origin({ expense, timeZone, canOpenBatch }: { expense: Expense; timeZone: string; canOpenBatch: boolean }) {
  const t = useTranslations('Expenses.list');
  const { origin } = expense;
  return (
    <>
      {origin && (
        <span className="block">
          {t('fromFile', { row: origin.rowNumber })}{' '}
          {canOpenBatch ? (
            <Link href={`/imports/${origin.batchId}`}>
              <bdi>{origin.fileName}</bdi>
            </Link>
          ) : (
            <bdi>{origin.fileName}</bdi>
          )}
        </span>
      )}
      <span className="block">
        {t(origin ? 'published' : 'entered')} <Instant value={expense.createdAt} timeZone={timeZone} /> {t('by')}{' '}
        <bdi>{expense.createdBy ?? t('formerMember')}</bdi>
      </span>
      {expense.cancelledAt !== null && (
        <span className="reason">
          {t('cancelledOn')} <Instant value={expense.cancelledAt} timeZone={timeZone} /> {t('by')}{' '}
          <bdi>{expense.cancelledBy ?? t('formerMember')}</bdi>. {t('reason')} <bdi>{expense.cancelReason}</bdi>
        </span>
      )}
    </>
  );
}

function Cancel({ id, onDone }: { id: string; onDone: () => Promise<void> }) {
  const t = useTranslations('Expenses.list');
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const { busy, refusal, send } = useSend();
  if (!open) {
    return (
      <button type="button" className="link" onClick={() => { setOpen(true); }}>
        {t('cancel')}
      </button>
    );
  }
  const field = `cancel-${id}`;
  return (
    <form className="inline-form" onSubmit={send(() => post(`/expenses/${id}/cancel`, { reason }), onDone)}>
      <Labeled id={field} label={t('cancelReason')} hint={t('cancelHint')}>
        <input
          id={field}
          required
          maxLength={textLimits.note}
          dir="auto"
          aria-describedby={`${field}-hint`}
          value={reason}
          onChange={(event) => { setReason(event.target.value); }}
        />
      </Labeled>
      <RefusalText answer={refusal} />
      <div className="actions">
        <SubmitButton busy={busy} label={t('confirmCancel')} />
        <button type="button" className="secondary" onClick={() => { setOpen(false); }}>
          {t('keep')}
        </button>
      </div>
    </form>
  );
}
