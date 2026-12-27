'use client';
// Réglages des dépenses : les postes du client, le prix au litre qu'il attend et le délai entre deux dépenses semblables.
// Rien n'est réglé d'office : sans réglage, un contrôle se dit « en attente ».
import {
  duplicateWindowMaximum,
  textLimits,
  expenseNatures,
  type ExpenseCategoriesResponse,
  type ExpenseNatureCode,
  type ExpenseSettingsResponse,
} from '@nexttransit/contracts';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { Link } from '../../i18n/navigation';
import { post } from '../../lib/api';
import { card } from '../card';
import { CalendarDate, Failed, Labeled, Loading, PageHead, RefusalText, useActive, useLoad } from './common';
import { ExpenseLinks } from './expense-costs';
import { SubmitButton, useSend } from './fleet-settings';
import { ShortList, View, Views } from './views';

type Category = ExpenseCategoriesResponse[number];

export function ExpenseSettings() {
  const t = useTranslations('Expenses.settings');
  const views = useTranslations('Views');
  const { active, failure } = useActive();
  const categories = useLoad<ExpenseCategoriesResponse>(active ? '/expense-categories' : null);
  const settings = useLoad<ExpenseSettingsResponse>(active ? '/expense-settings' : null);
  const problem = failure ?? categories.failure ?? settings.failure;
  if (problem) return <Failed failure={problem} />;
  if (!active || !categories.data || !settings.data) return <Loading />;
  const canManage = active.permissions.includes('expense.manage');
  return (
    <div className="stack">
      <PageHead title={t('title')} lead={t('lead')}>
        <ExpenseLinks active={active} current="settings" />
      </PageHead>
      <Views label={views('sections')} tabs={[{ id: 'categories', label: views('tab.categories') }, { id: 'checks', label: views('tab.checks') }]}>
        <View id="categories">
          <Categories categories={categories.data} settings={settings.data} canManage={canManage} onChange={categories.reload} />
        </View>
        <View id="checks">
          <Checks categories={categories.data} settings={settings.data}>
            {canManage && <DuplicateWindow value={settings.data.duplicateWindowDays} onChange={settings.reload} />}
          </Checks>
        </View>
      </Views>
    </div>
  );
}

/** L'état des trois contrôles, à côté d'un lot de dépenses : ce qui ne sera pas regardé se dit avant de publier. */
export function ExpenseChecks() {
  const t = useTranslations('Expenses.settings');
  const categories = useLoad<ExpenseCategoriesResponse>('/expense-categories');
  const settings = useLoad<ExpenseSettingsResponse>('/expense-settings');
  const failure = categories.failure ?? settings.failure;
  if (failure) return <Failed failure={failure} />;
  if (!categories.data || !settings.data) return <Loading />;
  return (
    <Checks categories={categories.data} settings={settings.data}>
      <p>
        <Link href="/expenses/settings">{t('change')}</Link>
      </p>
    </Checks>
  );
}

function Checks({
  categories,
  settings: { duplicateWindowDays: days },
  children,
}: {
  categories: ExpenseCategoriesResponse;
  settings: ExpenseSettingsResponse;
  children: ReactNode;
}) {
  const t = useTranslations('Expenses.settings');
  const byLitre = categories.filter(({ closed, pricedByLitre }) => !closed && pricedByLitre);
  const names = (some: Category[]) => some.map(({ name }) => name).join(', ');
  const priced = byLitre.filter(({ referencePrices }) => referencePrices.length > 0);
  const unpriced = byLitre.filter(({ referencePrices }) => referencePrices.length === 0);
  const state = (active: boolean) => (
    <span className={`badge ${active ? 'valid' : 'quarantined'}`}>{t(active ? 'active' : 'pending')}</span>
  );
  return (
    <section {...card('evidence')} aria-labelledby="checks-title">
      <h2 id="checks-title">{t('checksTitle')}</h2>
      <p className="hint">{t('checksLead')}</p>
      <ul className="class-list">
        <li>
          <p className="class-name">
            {t('twice')} {state(days !== null)}
          </p>
          <p className="hint">{days === null ? t('twicePending') : t('twiceActive', { days })}</p>
        </li>
        <li>
          <p className="class-name">
            {t('exit')} {state(true)}
          </p>
          <p className="hint">{t('exitActive')}</p>
        </li>
        <li>
          <p className="class-name">
            {t('litre')} {state(priced.length > 0)}
          </p>
          {priced.length > 0 && <p className="hint">{t('litreActive', { names: names(priced) })}</p>}
          {unpriced.length > 0 && <p className="hint">{t('litrePending', { names: names(unpriced) })}</p>}
          {byLitre.length === 0 && <p className="hint">{t('litreNone')}</p>}
        </li>
      </ul>
      {children}
    </section>
  );
}

function DuplicateWindow({ value, onChange }: { value: number | null; onChange: () => Promise<unknown> }) {
  const t = useTranslations('Expenses.settings');
  const [days, setDays] = useState(value === null ? '' : String(value));
  const [saved, setSaved] = useState(false);
  const { busy, refusal, send } = useSend();
  return (
    <form
      onSubmit={send(
        () => post('/expense-settings', { duplicateWindowDays: days === '' ? null : Number(days) }),
        async () => {
          setSaved(true);
          await onChange();
        },
      )}
    >
      <Labeled id="duplicate-window" label={t('window')} hint={t('windowHint', { windowMax: duplicateWindowMaximum })}>
        <input
          id="duplicate-window"
          type="number"
          min={0}
          max={duplicateWindowMaximum}
          step={1}
          dir="ltr"
          aria-describedby="duplicate-window-hint"
          value={days}
          onChange={(event) => {
            setDays(event.target.value);
            setSaved(false);
          }}
        />
      </Labeled>
      <RefusalText answer={refusal} />
      {saved && (
        <p className="success" role="status">
          {t('saved')}
        </p>
      )}
      <div className="actions">
        <SubmitButton busy={busy} label={t('saveWindow')} />
      </div>
    </form>
  );
}

function Categories({
  categories,
  settings,
  canManage,
  onChange,
}: {
  categories: ExpenseCategoriesResponse;
  settings: ExpenseSettingsResponse;
  canManage: boolean;
  onChange: () => Promise<unknown>;
}) {
  const t = useTranslations('Expenses.settings');
  const natures = useTranslations('Expenses.nature');
  const used = new Set(categories.filter(({ closed }) => !closed).map(({ nature }) => nature));
  const unused = expenseNatures.filter((nature) => nature !== 'OTHER' && !used.has(nature));
  return (
    <section {...card('money')} aria-labelledby="categories-title">
      <h2 id="categories-title">{t('categoriesTitle')}</h2>
      <p className="hint">{t('categoriesLead')}</p>
      {categories.length === 0 ? (
        <p className="muted">{t('noCategories')}</p>
      ) : (
        <ShortList items={categories} perPage={5} text={({ name, nature }) => [name, natures(nature)]}>
          {(shown) => (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">{t('name')}</th>
                    <th scope="col">{t('nature')}</th>
                    <th scope="col">{t('price')}</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((category) => (
                    <tr key={category.id}>
                      <th scope="row">
                        <bdi>{category.name}</bdi> {category.closed && <span className="badge">{t('closed')}</span>}
                        {canManage && !category.closed && <CloseCategory id={category.id} onDone={onChange} />}
                      </th>
                      <td>{natures(category.nature)}</td>
                      <td>
                        <Prices category={category} settings={settings} canManage={canManage && !category.closed} onChange={onChange} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </ShortList>
      )}
      {canManage && unused.length > 0 && <Starter key={unused.join()} natures={unused} open={categories.length === 0} onDone={onChange} />}
      {canManage && <NewCategory onDone={onChange} />}
    </section>
  );
}

/** Des postes proposés, dans la langue de la personne ; elle décoche ce qu'elle n'utilise pas. */
function Starter({
  natures,
  open,
  onDone,
}: {
  natures: ExpenseNatureCode[];
  open: boolean;
  onDone: () => Promise<unknown>;
}) {
  const t = useTranslations('Expenses.settings');
  const names = useTranslations('Expenses.nature');
  const [left, setLeft] = useState<ExpenseNatureCode[]>([]);
  const { busy, refusal, send } = useSend();
  const kept = natures.filter((nature) => !left.includes(nature));
  return (
    <details open={open}>
      <summary>{t('starterTitle')}</summary>
      <form
        onSubmit={send(
          () => post('/expense-categories', { categories: kept.map((nature) => ({ nature, name: names(nature) })) }),
          async () => { await onDone(); },
        )}
      >
        <p className="hint">{t('starterLead')}</p>
        <div className="checks">
          {natures.map((nature) => (
            <label className="check" key={nature}>
              <input
                type="checkbox"
                checked={!left.includes(nature)}
                onChange={(event) => {
                  const { checked } = event.target;
                  setLeft((current) => (checked ? current.filter((one) => one !== nature) : [...current, nature]));
                }}
              />
              {names(nature)}
            </label>
          ))}
        </div>
        <RefusalText answer={refusal} />
        {kept.length > 0 && (
          <div className="actions">
            <SubmitButton busy={busy} label={t('starter', { count: kept.length })} />
          </div>
        )}
      </form>
    </details>
  );
}

function NewCategory({ onDone }: { onDone: () => Promise<unknown> }) {
  const t = useTranslations('Expenses.settings');
  const fleet = useTranslations('Fleet');
  const natures = useTranslations('Expenses.nature');
  const [name, setName] = useState('');
  const [nature, setNature] = useState('');
  const { busy, refusal, send } = useSend();
  return (
    <form
      onSubmit={send(
        () => post('/expense-categories', { categories: [{ nature, name }] }),
        async () => {
          setName('');
          setNature('');
          await onDone();
        },
      )}
    >
      <h3>{t('newCategory')}</h3>
      <div className="grid-2">
        <Labeled id="category-name" label={t('name')}>
          <input id="category-name" required maxLength={textLimits.name} dir="auto" value={name} onChange={(event) => { setName(event.target.value); }} />
        </Labeled>
        <Labeled id="category-nature" label={t('nature')}>
          <select id="category-nature" required value={nature} onChange={(event) => { setNature(event.target.value); }}>
            <option value="">{fleet('choose')}</option>
            {expenseNatures.map((one) => (
              <option key={one} value={one}>
                {natures(one)}
              </option>
            ))}
          </select>
        </Labeled>
      </div>
      <RefusalText answer={refusal} />
      <div className="actions">
        <SubmitButton busy={busy} label={t('createCategory')} />
      </div>
    </form>
  );
}

function CloseCategory({ id, onDone }: { id: string; onDone: () => Promise<unknown> }) {
  const t = useTranslations('Expenses.settings');
  const fleet = useTranslations('Fleet');
  const [open, setOpen] = useState(false);
  const { busy, refusal, send } = useSend();
  if (!open) {
    return (
      <button type="button" className="link" onClick={() => { setOpen(true); }}>
        {t('close')}
      </button>
    );
  }
  return (
    <form className="inline-form" onSubmit={send(() => post(`/expense-categories/${id}/close`), async () => { await onDone(); })}>
      <p className="hint">{t('closeHint')}</p>
      <RefusalText answer={refusal} />
      <div className="actions">
        <SubmitButton busy={busy} label={t('confirmClose')} />
        <button type="button" className="secondary" onClick={() => { setOpen(false); }}>
          {fleet('cancel')}
        </button>
      </div>
    </form>
  );
}

function Prices({
  category,
  settings,
  canManage,
  onChange,
}: {
  category: Category;
  settings: ExpenseSettingsResponse;
  canManage: boolean;
  onChange: () => Promise<unknown>;
}) {
  const t = useTranslations('Expenses.settings');
  const fleet = useTranslations('Fleet');
  const [editing, setEditing] = useState(false);
  const [unitPrice, setPrice] = useState('');
  const [tolerancePercent, setTolerance] = useState('');
  const [currency, setCurrency] = useState(settings.currency);
  const [validFrom, setValidFrom] = useState('');
  const { busy, refusal, send } = useSend();
  if (!category.pricedByLitre) return <span className="muted">{t('notByLitre')}</span>;
  const id = (name: string) => `${name}-${category.id}`;
  return (
    <>
      {category.referencePrices.length === 0 ? (
        <span className="badge quarantined">{t('pending')}</span>
      ) : (
        <ul className="issues">
          {category.referencePrices.map((price) => (
            <li key={`${price.currency}-${price.validFrom}`}>
              {t('priceValue', { price: price.unitPrice, currency: price.currency, tolerance: price.tolerancePercent })}{' '}
              <CalendarDate value={price.validFrom} />
            </li>
          ))}
        </ul>
      )}
      {canManage && !editing && (
        <button type="button" className="link" onClick={() => { setEditing(true); }}>
          {t('setPrice')}
        </button>
      )}
      {editing && (
        <form
          className="inline-form"
          onSubmit={send(
            () => post(`/expense-categories/${category.id}/reference-price`, { currency, unitPrice, tolerancePercent, validFrom }),
            async () => {
              setEditing(false);
              setPrice('');
              setTolerance('');
              setValidFrom('');
              await onChange();
            },
          )}
        >
          <div className="grid-2">
            <Labeled id={id('unit')} label={t('unitPrice')}>
              <input id={id('unit')} required inputMode="decimal" pattern="\d{1,12}(\.\d{1,6})?" dir="ltr" autoComplete="off" value={unitPrice} onChange={(event) => { setPrice(event.target.value); }} />
            </Labeled>
            <Currency id={id('currency')} value={currency} onChange={setCurrency} />
            <Labeled id={id('tolerance')} label={t('tolerance')} hint={t('toleranceHint')}>
              <input id={id('tolerance')} required inputMode="decimal" pattern="\d{1,3}(\.\d{1,6})?" dir="ltr" autoComplete="off" value={tolerancePercent} onChange={(event) => { setTolerance(event.target.value); }} />
            </Labeled>
            <Labeled id={id('from')} label={t('validFrom')} hint={t('validFromHint')}>
              <input id={id('from')} type="date" required dir="ltr" value={validFrom} onChange={(event) => { setValidFrom(event.target.value); }} />
            </Labeled>
          </div>
          <RefusalText answer={refusal} />
          <div className="actions">
            <SubmitButton busy={busy} label={t('savePrice')} />
            <button type="button" className="secondary" onClick={() => { setEditing(false); }}>
              {fleet('cancel')}
            </button>
          </div>
        </form>
      )}
    </>
  );
}

function Currency({ id, value, onChange }: { id: string; value: string; onChange: (value: string) => void }) {
  const fields = useTranslations('Import.field');
  return (
    <Labeled id={id} label={fields('currency')}>
      <input
        id={id}
        required
        dir="ltr"
        pattern="[A-Z]{3}"
        maxLength={textLimits.currency}
        autoComplete="off"
        value={value}
        onChange={(event) => { onChange(event.target.value.toUpperCase()); }}
      />
    </Labeled>
  );
}
