'use client';
// Ce que coûte l'entreprise sur une période, d'après les dépenses renseignées. Chaque montant s'ouvre sur les dépenses
// qu'il compte, et la part renseignée reste à côté : ce qui n'a pas été saisi n'est jamais montré comme un zéro.
import type { ExpenseSettingsResponse, ExpenseSummaryResponse } from '@nexttransit/contracts';
import { useLocale, useTranslations } from 'next-intl';
import { useState, type ReactNode, type SyntheticEvent } from 'react';
import { Link, useRouter } from '../../i18n/navigation';
import { card, type Tone } from '../card';
import { CalendarDate, decimalText, Failed, Labeled, Loading, MeterValue, Money, PageHead, percentText, useActive, useLoad, type Active } from './common';
import { listHref, type Criteria } from './expense-criteria';
import { indicatorHref } from './indicator-criteria';
import { keepView, ShortList, View, Views } from './views';

type Currency = ExpenseSummaryResponse['currencies'][number];
type PerUse = Currency['assets'][number]['perUse'][number];
type MeterProof = NonNullable<PerUse['first']>;

/** Les façons de répartir le total, une par onglet. */
const breakdowns = ['category', 'month', 'asset', 'node', 'contract'] as const;

/** Douze mois : le mois du jour donné et les onze d'avant. Une période proposée, que la personne change. */
function lastTwelveMonths(today: string): { from: string; to: string } {
  const [year, month] = today.split('-').map(Number) as [number, number];
  const first = new Date(Date.UTC(year, month - 12, 1));
  return { from: first.toISOString().slice(0, 10), to: today };
}

export function ExpenseLinks({ active, current }: { active: Active; current: 'costs' | 'list' | 'new' | 'settings' }) {
  const t = useTranslations('Expenses.nav');
  const can = (permission: string) => active.permissions.includes(permission);
  const links = [
    { name: 'costs', href: '/expenses', shown: true },
    { name: 'list', href: '/expenses/list', shown: true },
    { name: 'new', href: '/expenses/new', shown: can('expense.manage') },
    { name: 'import', href: '/imports', shown: can('expense.manage') && can('import.manage') },
    { name: 'settings', href: '/expenses/settings', shown: true },
  ] as const;
  return links
    .filter(({ name, shown }) => shown && name !== current)
    .map(({ name, href }) => (
      <Link key={name} className="button secondary" href={href}>
        {t(name)}
      </Link>
    ));
}

export function ExpenseCosts(asked: { from: string | null; to: string | null }) {
  const t = useTranslations('Expenses.costs');
  const views = useTranslations('Views');
  const { active, failure } = useActive();
  const settings = useLoad<ExpenseSettingsResponse>(active ? '/expense-settings' : null);
  const today = settings.data?.today;
  const proposed = today === undefined ? null : lastTwelveMonths(today);
  const period = asked.from !== null && asked.to !== null ? { from: asked.from, to: asked.to } : proposed;
  const costs = useLoad<ExpenseSummaryResponse>(period && today ? `/expense-summary?${new URLSearchParams(period).toString()}` : null);
  const refused = failure ?? settings.failure;
  if (refused) return <Failed failure={refused} />;
  if (!active || !period || !today) return <Loading />;
  const { data } = costs;
  // Une autre période demandée : l'ancienne réponse ne s'affiche pas sous les nouvelles dates.
  const summary = data?.from === period.from && data.to === period.to ? data : null;

  return (
    <div className="stack">
      <PageHead title={t('title')} lead={t('lead')}>
        <ExpenseLinks active={active} current="costs" />
      </PageHead>
      <Period key={`${period.from}/${period.to}`} {...period} today={today} />
      {costs.failure && <Failed failure={costs.failure} />}
      {!summary && !costs.failure && <Loading />}
      {summary && (
        <div className="grid-2 align-start">
          {summary.currencies.map((one) => (
            <Total key={one.currency} costs={one} coverage={summary.coverage} period={period} several={summary.currencies.length > 1} />
          ))}
          <Coverage coverage={summary.coverage} period={period} />
        </div>
      )}
      {summary?.currencies.length === 0 && (
        <div className="empty">
          <h2>{t('empty')}</h2>
          <p>{t('emptyLead')}</p>
        </div>
      )}
      {summary && summary.currencies.length > 1 && <p className="hint">{t('currencies')}</p>}
      {summary && summary.currencies.length > 0 && (
        <Views label={views('sections')} tabs={breakdowns.map((by) => ({ id: by, label: views(`tab.${by}`) }))}>
          {breakdowns.map((by) => (
            <View key={by} id={by}>
              {summary.currencies.map((one) => (
                <Costs key={one.currency} by={by} costs={one} coverage={summary.coverage} period={period} several={summary.currencies.length > 1} />
              ))}
            </View>
          ))}
        </Views>
      )}
    </div>
  );
}

function Period({ from, to, today }: { from: string; to: string; today: string }) {
  const t = useTranslations('Expenses.costs');
  const shared = useTranslations('Availability.period');
  const router = useRouter();
  const [first, setFirst] = useState(from);
  const [last, setLast] = useState(to);
  const [invalid, setInvalid] = useState(false);
  const show = (event: SyntheticEvent) => {
    event.preventDefault();
    setInvalid(first > last);
    if (first <= last) router.push(keepView(`/expenses?${new URLSearchParams({ from: first, to: last }).toString()}`));
  };
  return (
    <form {...card('organization')} aria-labelledby="costs-period" onSubmit={show}>
      <h2 id="costs-period">{shared('title')}</h2>
      <div className="period">
        <Labeled id="costs-from" label={t('from')}>
          <input id="costs-from" type="date" required dir="ltr" max={today} value={first} onChange={(event) => { setFirst(event.target.value); }} />
        </Labeled>
        <Labeled id="costs-to" label={t('to')}>
          <input id="costs-to" type="date" required dir="ltr" value={last} onChange={(event) => { setLast(event.target.value); }} />
        </Labeled>
        <button type="submit">{t('show')}</button>
      </div>
      {invalid && (
        <p className="problem" role="alert">
          {t('periodInvalid')}
        </p>
      )}
    </form>
  );
}

function Coverage({
  coverage,
  period,
}: {
  coverage: ExpenseSummaryResponse['coverage'];
  period: { from: string; to: string };
}) {
  const t = useTranslations('Expenses.costs');
  return (
    <section {...card('evidence')} aria-labelledby="coverage-title">
      <h2 id="coverage-title">{t('coverage')}</h2>
      <dl className="facts">
        <dt>{t('monthsCovered')}</dt>
        <dd>{t('ofTotal', { part: coverage.monthsWithExpense, total: coverage.months })}</dd>
        <dt>{t('assetsCovered')}</dt>
        <dd>{t('ofTotal', { part: coverage.assetsWithExpense, total: coverage.assets })}</dd>
        {coverage.setAsideMeters > 0 && (
          <>
            <dt>{t('setAside')}</dt>
            <dd>
              <Link href={listHref({ ...period, setAside: '1' })}>{coverage.setAsideMeters}</Link>
            </dd>
          </>
        )}
      </dl>
      <p className="hint">{t('coverageHint')}</p>
    </section>
  );
}

interface CostsProps {
  costs: Currency;
  coverage: ExpenseSummaryResponse['coverage'];
  period: { from: string; to: string };
  several: boolean;
}

/** Un montant qui s'ouvre sur les dépenses qu'il compte. */
function Opened({ query, amount, currency, period }: { query: Criteria; amount: string; currency: string; period: CostsProps['period'] }) {
  return (
    <Link href={listHref({ ...period, currency, ...query })}>
      <Money amount={amount} currency={currency} />
    </Link>
  );
}

function Total({ costs, coverage, period, several }: CostsProps) {
  const t = useTranslations('Expenses.costs');
  const evidence = useTranslations('Indicators');
  const { currency } = costs;
  const id = `total-${currency}`;
  return (
    <section {...card('money')} aria-labelledby={id}>
      <h2 id={id}>{several ? t('totalIn', { currency }) : t('total')}</h2>
      <p className="total">
        <Opened query={{}} amount={costs.amount} currency={currency} period={period} />
      </p>
      <p className="hint">
        {t('basis', { count: costs.count, part: costs.months.filter(({ amount }) => amount !== null).length, total: coverage.months })}
      </p>
      <p>
        <Link href={indicatorHref('DP-01', { ...period, currency })}>{evidence('open')}</Link>
      </p>
    </section>
  );
}

function Costs({ by, costs, coverage, period, several }: CostsProps & { by: (typeof breakdowns)[number] }) {
  const t = useTranslations('Expenses.costs');
  const locale = useLocale();
  const { currency } = costs;
  const opened = (query: Criteria, amount: string) => <Opened query={query} amount={amount} currency={currency} period={period} />;
  const id = `${by}-${currency}`;
  /** Deux devises ne se mêlent jamais : chaque tableau dit la sienne. */
  const titled = (title: string) => (several ? `${title} · ${currency}` : title);
  const monthName = (month: string) =>
    new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));
  // Les bornes d'un mois, sans sortir de la période : le lien ouvre exactement ce que le montant compte.
  const monthBounds = (month: string) => {
    const [year, number] = month.split('-').map(Number) as [number, number];
    const last = new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10);
    const first = `${month}-01`;
    return { from: first < period.from ? period.from : first, to: last > period.to ? period.to : last };
  };
  const highest = Math.max(...costs.months.map(({ amount }) => Number(amount ?? 0)));
  // Une colonne de coût n'apparaît que si un équipement a ce compteur.
  const kinds = (['KM', 'HOURS'] as const).filter((kind) => costs.assets.some(({ perUse }) => perUse.some((one) => one.kind === kind)));
  const withLitres = costs.categories.some(({ litres }) => litres !== null);

  if (by === 'category') {
    return (
      <Breakdown
        id={id}
        tone="money"
        title={titled(t('byCategory'))}
        heads={[t('category'), t('amount'), t('share'), t('count'), ...(withLitres ? [t('litres')] : [])]}
        rows={costs.categories.map(({ categoryId, name, amount, share, count, litres, litresCount }) => ({
          key: categoryId,
          text: [name],
          cells: (
            <>
              <th scope="row">
                <bdi>{name}</bdi>
              </th>
              <td className="number-cell">{opened({ category: categoryId }, amount)}</td>
              <td>
                <Bar percent={Number(share)} />
                {/* Une part arrondie à zéro n'est pas nulle. */}
                {Number(share) === 0 ? (
                  t('less', { value: percentText(locale, '0.1') })
                ) : (
                  <bdi dir="ltr" className="number">{percentText(locale, share)}</bdi>
                )}
              </td>
              <td className="number-cell">{count}</td>
              {withLitres && (
                <td>
                  <LitresText litres={litres} count={litresCount} />
                </td>
              )}
            </>
          ),
        }))}
      />
    );
  }
  if (by === 'month') {
    return (
      <Breakdown
        id={id}
        tone="time"
        title={titled(t('byMonth'))}
        heads={[t('month'), t('amount'), t('count')]}
        rows={costs.months.map(({ month, amount, count }) => ({
          key: month,
          text: [monthName(month)],
          cells: (
            <>
              <th scope="row">{monthName(month)}</th>
              {amount === null ? (
                <td className="muted">{t('noExpense')}</td>
              ) : (
                <td>
                  <Bar percent={(Number(amount) / highest) * 100} />
                  {opened(monthBounds(month), amount)}
                </td>
              )}
              <td className="number-cell">{amount !== null && count}</td>
            </>
          ),
        }))}
      />
    );
  }
  if (by === 'asset') {
    return (
      <Breakdown
        id={id}
        tone="asset"
        title={titled(t('byAsset'))}
        lead={kinds.length > 0 ? t('perUseHint') : undefined}
        foot={costs.assetsTruncated ? t('assetsTruncated', { count: costs.assets.length }) : undefined}
        heads={[
          t('asset'),
          t('amount'),
          t('count'),
          t('monthsFilled'),
          ...kinds.map((kind) => t(kind === 'KM' ? 'perKm' : 'perHour')),
        ]}
        tall
        cut={costs.assetsTruncated}
        rows={costs.assets.map(({ assetId, assetCode, amount, count, months, perUse }) => ({
          key: assetId,
          text: [assetCode],
          cells: (
            <>
              <th scope="row">
                <bdi>{assetCode}</bdi>
              </th>
              <td className="number-cell">{opened({ asset: assetId }, amount)}</td>
              <td className="number-cell">{count}</td>
              <td className="number-cell">{t('ofTotal', { part: months, total: coverage.months })}</td>
              {kinds.map((kind) => (
                <td key={kind}>
                  <CostPerUse
                    use={perUse.find((one) => one.kind === kind)}
                    currency={currency}
                    assetId={assetId}
                    period={period}
                  />
                </td>
              ))}
            </>
          ),
        }))}
        apart={
          costs.withoutAsset && (
            <>
              <th scope="row">
                {t('withoutAsset')}
                <p className="hint">{t('withoutAssetHint')}</p>
              </th>
              <td className="number-cell">{opened({ asset: 'none' }, costs.withoutAsset.amount)}</td>
              <td className="number-cell">{costs.withoutAsset.count}</td>
              <td colSpan={1 + kinds.length} />
            </>
          )
        }
      />
    );
  }
  if (by === 'node') {
    return (
      <Breakdown
        id={id}
        tone="organization"
        title={titled(t('byNode'))}
        heads={[t('node'), t('amount'), t('count'), t('monthsFilled')]}
        rows={costs.nodes.map(({ nodeId, name, amount, count, monthsFilled }) => ({
          key: nodeId,
          text: [name],
          cells: (
            <>
              <th scope="row">
                <bdi>{name}</bdi>
              </th>
              <td className="number-cell">{opened({ node: nodeId }, amount)}</td>
              <td className="number-cell">{count}</td>
              <td className="number-cell">{t('ofTotal', { part: monthsFilled, total: coverage.months })}</td>
            </>
          ),
        }))}
      />
    );
  }
  const contractCells = ({ contractCode, contractId, title, amount, count, monthsFilled }: ExpenseCostsResponse['contracts'][number]) => (
      <>
        <th scope="row">
          {contractCode === null ? (
            t('noContract')
          ) : contractId === null ? (
            <bdi>{contractCode}</bdi>
          ) : (
            <Link href={`/contracts/${contractId}`}>
              <bdi>{contractCode}</bdi>
            </Link>
          )}
          {title !== null && (
            <span className="sub">
              <bdi>{title}</bdi>
            </span>
          )}
        </th>
        <td className="number-cell">
          {opened(contractCode === null ? { noContract: '1' } : { contract: contractCode }, amount)}
        </td>
        <td className="number-cell">{count}</td>
        <td className="number-cell">{t('ofTotal', { part: monthsFilled, total: coverage.months })}</td>
      </>
  );
  const alone = costs.contracts.find(({ contractCode }) => contractCode === null);
  return (
    <Breakdown
      id={id}
      tone="contract"
      title={titled(t('byContract'))}
      heads={[t('contract'), t('amount'), t('count'), t('monthsFilled')]}
      rows={costs.contracts.flatMap((one) => (one.contractCode === null ? [] : [{ key: one.contractCode, text: [one.contractCode, one.title], cells: contractCells(one) }]))}
      apart={alone && contractCells(alone)}
    />
  );
}

interface BreakdownRow {
  key: string;
  /** Ce que la recherche lit dans la ligne. */
  text: (string | null)[];
  cells: ReactNode;
}

function Breakdown({
  id,
  tone,
  title,
  lead,
  foot,
  heads,
  rows,
  apart,
  cut = false,
  tall = false,
}: {
  id: string;
  tone: Tone;
  title: string;
  lead?: string | undefined;
  foot?: string | undefined;
  heads: string[];
  rows: BreakdownRow[];
  cut?: boolean;
  /** Ce qui n'est rattaché à rien : écrit sous chaque page de la liste, jamais relégué à la dernière. */
  apart?: ReactNode;
  tall?: boolean;
}) {
  return (
    <section {...card(tone)} aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      {lead && <p className="hint">{lead}</p>}
      <ShortList items={rows} tall={tall} cut={cut} text={({ text }) => text}>
        {(shown) => (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  {heads.map((head) => (
                    <th scope="col" key={head}>
                      {head}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map(({ key, cells }) => (
                  <tr key={key}>{cells}</tr>
                ))}
                {apart && <tr>{apart}</tr>}
              </tbody>
            </table>
          </div>
        )}
      </ShortList>
      {foot && <p className="hint">{foot}</p>}
    </section>
  );
}

/** Un repère visuel seulement : la valeur exacte est écrite à côté. */
function Bar({ percent }: { percent: number }) {
  return (
    <span className="bar" aria-hidden="true">
      <span style={{ inlineSize: `${String(percent)}%` }} />
    </span>
  );
}

function LitresText({ litres, count }: { litres: string | null; count: number }) {
  const t = useTranslations('Expenses.costs');
  const locale = useLocale();
  if (litres === null) return <span className="muted">{t('noLitres')}</span>;
  return (
    <>
      <bdi dir="ltr" className="number">{decimalText(locale, litres)}</bdi>
      <span className="hint block">{t('litresFrom', { count })}</span>
    </>
  );
}

/** Un compteur retenu, qui s'ouvre sur ce qui l'a dit : la fiche de l'équipement, ou la dépense de ce jour. */
function Meter({ kind, meter, assetId }: { kind: PerUse['kind']; meter: MeterProof; assetId: string }) {
  const t = useTranslations('Expenses.costs');
  const reading = meter.origin === 'READING';
  return (
    <li>
      <Link href={reading ? `/assets/${assetId}` : listHref({ from: meter.day, to: meter.day, asset: assetId })}>
        <MeterValue value={meter.value} unitCode={kind === 'KM' ? 'KM' : 'H'} />
      </Link>{' '}
      <CalendarDate value={meter.day} /> ({t(reading ? 'reading' : 'fromExpense')})
    </li>
  );
}

/** Un coût exact, arrondi à quatre décimales : arrondi à zéro, il n'est pas nul. */
function UnitCost({ cost, currency }: { cost: string; currency: string }) {
  const t = useTranslations('Expenses.costs');
  const locale = useLocale();
  if (Number(cost) > 0) return <Money amount={cost} currency={currency} />;
  return t('less', { value: `${decimalText(locale, '0.0001')}\u00a0${currency}` });
}

function CostPerUse({
  use,
  currency,
  assetId,
  period,
}: {
  use: PerUse | undefined;
  currency: string;
  assetId: string;
  period: { from: string; to: string };
}) {
  const evidence = useTranslations('Indicators');
  const t = useTranslations('Expenses.costs');
  const locale = useLocale();
  if (!use) return <span className="muted">{t('noMeter')}</span>;
  const { kind, result, from, to, first, last, conflict } = use;
  // La définition et toutes les lignes, comptées ou écartées, sur la période demandée.
  const proof = <Link href={indicatorHref('FL-09', { ...period, currency, meter: kind, asset: assetId })}>{evidence('open')}</Link>;
  if (result.status === 'INSUFFICIENT_DATA' || from === null || to === null) {
    return (
      <>
        <span className="muted">
          {t('insufficient')}
          {result.status === 'INSUFFICIENT_DATA' && <span className="hint block">{t(`missing.${result.missing}`)}</span>}
        </span>
        {conflict && (
          <>
            <ul className="meters-used">
              <Meter kind={kind} meter={conflict.before} assetId={assetId} />
              <Meter kind={kind} meter={conflict.after} assetId={assetId} />
            </ul>
            {(conflict.before.origin === 'EXPENSE' || conflict.after.origin === 'EXPENSE') && (
              <p className="hint">{t('conflictHint')}</p>
            )}
          </>
        )}
        {proof}
      </>
    );
  }
  const counted = { from, to, currency, asset: assetId };
  return (
    <>
      <Link href={listHref(counted)}>
        <UnitCost cost={result.cost} currency={currency} />
      </Link>
      <span className="hint block">{t(kind === 'KM' ? 'usageKm' : 'usageHours', { usage: decimalText(locale, result.usage) })}</span>
      <details className="use-detail">
        <summary>{t('useDetail')}</summary>
        <p>{proof}</p>
        <p className="hint">{t('meters')}</p>
        <ul className="meters-used">
          {first && <Meter kind={kind} meter={first} assetId={assetId} />}
          {last && <Meter kind={kind} meter={last} assetId={assetId} />}
        </ul>
        <p className="hint">{t('perCategory')}</p>
        <ul className="meters-used">
          {use.categories.map(({ categoryId, name, cost, litres, litresCount }) => (
            <li key={categoryId}>
              <bdi>{name}</bdi>{' '}
              <Link href={listHref({ ...counted, category: categoryId })}>
                <UnitCost cost={cost} currency={currency} />
              </Link>
              {litres !== null && (
                <span className="hint block">
                  {t('litres')} <LitresText litres={litres} count={litresCount} />
                </span>
              )}
            </li>
          ))}
        </ul>
      </details>
    </>
  );
}
