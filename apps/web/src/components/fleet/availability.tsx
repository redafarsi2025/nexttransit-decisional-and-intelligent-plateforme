'use client';
// Disponibilité du parc (FL-01) et immobilisation non planifiée (FL-02) sur une période choisie. Un actif sans aucun
// fait dans la période est « inconnu », jamais « disponible ». Aucune couleur de jugement : aucune cible n'est fixée.
import { earliestDay, type AvailabilityResponse } from '@nexttransit/contracts';
import { useLocale, useTranslations } from 'next-intl';
import { useState, type ReactNode, type SyntheticEvent } from 'react';
import { Link } from '../../i18n/navigation';
import { card } from '../card';
import { CalendarDate, Failed, Instant, Labeled, Loading, nowIn, PageHead, useActive, useLoad, type Active } from './common';
import { DefinitionLink } from './indicator-links';
import { dayLength } from '../../lib/days';
import { ShortList, View, Views } from './views';

const parts = ['available', 'planned', 'unplanned'] as const;
export interface Days {
  from: string;
  to: string;
}

/** Une durée exacte affichée en jours (ARB-38) ; une durée trop courte pour le dixième de jour ne devient pas zéro. */
export function useDays() {
  const locale = useLocale();
  const t = useTranslations('Availability');
  const format = new Intl.NumberFormat(locale, { style: 'unit', unit: 'day', unitDisplay: 'long', maximumFractionDigits: 1 });
  return (duration: number) => {
    const days = duration / dayLength;
    return days > 0 && days < 0.05 ? t('underTenth') : format.format(days);
  };
}

function Rate({ rate }: { rate: string | null }) {
  const locale = useLocale();
  const t = useTranslations('Availability');
  if (rate === null) return <span className="muted">{t('noData')}</span>;
  const format = new Intl.NumberFormat(locale, { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return <bdi className="number">{format.format(Number(rate) / 100)}</bdi>;
}

/** Le mois civil précédent, au calendrier du client. */
function lastMonth(today: string): Days {
  const [year, month] = today.split('-').map(Number) as [number, number];
  const day = (at: number) => new Date(at).toISOString().slice(0, 10);
  return { from: day(Date.UTC(year, month - 2, 1)), to: day(Date.UTC(year, month - 1, 0)) };
}

export function FleetAvailability() {
  const t = useTranslations('Availability');
  const { active, failure } = useActive();
  /** `null` : le mois en cours, choisi par l'API dans le fuseau du client. */
  const [days, setDays] = useState<Days | null>(null);
  const [page, setPage] = useState(1);
  const query = days ? `&from=${days.from}&to=${days.to}` : '';
  const choose = (chosen: Days | null) => {
    setDays(chosen);
    setPage(1);
  };
  const { data, failure: loadFailure } = useLoad<AvailabilityResponse>(active ? `/availability?page=${String(page)}${query}` : null);
  if (failure) return <Failed failure={failure} />;
  if (!active) return <Loading />;
  return (
    <div className="stack">
      <PageHead title={t('title')} lead={t('lead')} />
      <PeriodChoice active={active} days={days} onChange={choose} />
      {loadFailure ? <Failed failure={loadFailure} /> : data ? <Report data={data} active={active} onPage={setPage} /> : <Loading />}
    </div>
  );
}

export function PeriodChoice({ active, days, onChange }: { active: Active; days: Days | null; onChange: (days: Days | null) => void }) {
  const t = useTranslations('Availability.period');
  const today = nowIn(active.timeZone).slice(0, 10);
  const previous = lastMonth(today);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    onChange({ from, to });
  };
  return (
    <section {...card('organization')} aria-labelledby="availability-period">
      <h2 id="availability-period">{t('title')}</h2>
      <div className="filters">
        <button type="button" className="secondary" aria-pressed={days === null} onClick={() => { onChange(null); }}>
          {t('currentMonth')}
        </button>
        <button
          type="button"
          className="secondary"
          aria-pressed={days?.from === previous.from && days.to === previous.to}
          onClick={() => { onChange(previous); }}
        >
          {t('lastMonth')}
        </button>
      </div>
      <form onSubmit={submit}>
        <div className="grid-3 align-end">
          <Labeled id="availability-from" label={t('from')}>
            <input
              id="availability-from"
              type="date"
              required
              dir="ltr"
              min={earliestDay}
              max={today}
              value={from}
              onChange={(event) => { setFrom(event.target.value); }}
            />
          </Labeled>
          <Labeled id="availability-to" label={t('to')}>
            <input
              id="availability-to"
              type="date"
              required
              dir="ltr"
              min={from || earliestDay}
              max={today}
              value={to}
              onChange={(event) => { setTo(event.target.value); }}
            />
          </Labeled>
          <button type="submit">{t('apply')}</button>
        </div>
      </form>
    </section>
  );
}

/** O-03 décide de ce qui est planifié ou non : chaque valeur qui en dépend porte la marque. */
export function Hypothesis() {
  const t = useTranslations('Availability');
  return <span className="badge hypothesis">{t('hypothesis')}</span>;
}

function Report({ data, active, onPage }: { data: AvailabilityResponse; active: Active; onPage: (page: number) => void }) {
  const t = useTranslations('Availability');
  const views = useTranslations('Views');
  const inDays = useDays();
  const { fleet, counts, period } = data;
  return (
    <>
      <p className="hint">
        {t.rich('covered', {
          first: () => <CalendarDate value={period.firstDay} />,
          last: () => <CalendarDate value={period.lastDay} />,
          until: () => <Instant value={period.to} timeZone={active.timeZone} />,
        })}
      </p>
      <Views label={views('sections')} tabs={[{ id: 'fleet', label: views('tab.fleet') }, data.items.length > 0 && { id: 'assets', label: views('tab.assets') }]}>
        <View id="fleet">
          <section {...card('time')} aria-labelledby="availability-fleet">
            <h2 id="availability-fleet">{t('fleet')}</h2>
            {fleet.rate === null ? (
              <p>{t('noDataHint')}</p>
            ) : (
              <>
                <dl className="tiles">
                  <Tile label={t('rate')} value={<Rate rate={fleet.rate} />}>
                    {t('rateHint', { count: counts.measured, tracked: inDays(fleet.tracked) })}
                  </Tile>
                  <Tile label={<>{t('unplanned')} <Hypothesis /></>} value={inDays(fleet.unplanned)}>
                    {t('stops', { count: fleet.unplannedStops })}
                  </Tile>
                  <Tile label={<>{t('planned')} <Hypothesis /></>} value={inDays(fleet.planned)}>
                    {t('plannedHint')}
                  </Tile>
                </dl>
                <div className="share" aria-hidden="true">
                  {parts.map((part) =>
                    fleet[part] > 0 ? <span key={part} className={`share-${part}`} style={{ flexGrow: fleet[part] }} /> : null,
                  )}
                </div>
                <ul className="share-legend">
                  {parts.map((part) => (
                    <li key={part} className={`share-${part}`}>
                      {t('share', { part: t(part), duration: inDays(fleet[part]) })}
                      {part !== 'available' && <> <Hypothesis /></>}
                    </li>
                  ))}
                </ul>
                <p className="hint">{t('hypothesisHint')}</p>
              </>
            )}
            <Excluded counts={counts} />
          </section>
        </View>
          {data.items.length > 0 && (
            <View id="assets">
              <AssetTable data={data} active={active} onPage={onPage} />
            </View>
          )}
      </Views>
      <p className="hint">
        {t('method')} <DefinitionLink code="FL-01" version={data.formula.version} criteria={{ from: period.firstDay, to: period.lastDay }} />
      </p>
    </>
  );
}

export function Tile({ label, value, children }: { label: ReactNode; value: ReactNode; children: ReactNode }) {
  return (
    <div className="tile">
      <dt>{label}</dt>
      <dd>
        <span className="tile-value">{value}</span>
        <span className="hint">{children}</span>
      </dd>
    </div>
  );
}

/** Ce qui n'entre pas dans le taux, et pourquoi (§16.2). */
function Excluded({ counts }: { counts: AvailabilityResponse['counts'] }) {
  const t = useTranslations('Availability.excluded');
  if (counts.unknown + counts.draft + counts.outside === 0) return null;
  return (
    <div className="missing">
      <h3>{t('title')}</h3>
      <ul>
        {counts.unknown > 0 && <li>{t('unknown', { count: counts.unknown })}</li>}
        {counts.draft > 0 && (
          <li>
            {t('draft', { count: counts.draft })} <Link href="/assets">{t('draftLink')}</Link>
          </li>
        )}
        {counts.outside > 0 && <li>{t('outside', { count: counts.outside })}</li>}
      </ul>
    </div>
  );
}

function AssetTable({ data, active, onPage }: { data: AvailabilityResponse; active: Active; onPage: (page: number) => void }) {
  const t = useTranslations('Availability');
  const inDays = useDays();
  return (
    <section {...card('asset')} aria-labelledby="availability-assets">
      <h2 id="availability-assets">{t('assets')}</h2>
      {(data.pages > 1 || data.items.some(({ status }) => status === 'UNKNOWN')) && <p className="hint">{t('unknownLast')}</p>}
      <ShortList items={data.items} tall text={({ internalCode, className, siteName }) => [internalCode, className, siteName]} rest={{ part: data.page, parts: data.pages, more: data.page < data.pages, onPart: onPage }}>
        {(shown) => (
          <div className="table-wrap">
            <table>
              <caption className="visually-hidden">{t('assetsCaption')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('asset')}</th>
                  <th scope="col">{t('site')}</th>
                  <th scope="col">{t('state')} <Hypothesis /></th>
                  <th scope="col">{t('rate')}</th>
                  <th scope="col">{t('unplanned')} <Hypothesis /></th>
                  <th scope="col">{t('planned')} <Hypothesis /></th>
                  <th scope="col">{t('lastInformation')}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((item) => {
                  const state = item.leftAt !== null ? 'MOVED' : item.status === 'UNKNOWN' ? 'UNKNOWN' : item.stateAtEnd;
                  return (
                    <tr key={`${item.assetId}-${item.trackedSince}`}>
                      <th scope="row">
                        {item.canOpen ? (
                          <Link href={`/assets/${item.assetId}`}>
                            <bdi>{item.internalCode}</bdi>
                          </Link>
                        ) : (
                          <bdi>{item.internalCode}</bdi>
                        )}
                        <span className="sub">
                          <bdi>{item.className}</bdi>
                        </span>
                      </th>
                      <td>
                        <bdi>{item.siteName}</bdi>
                        {item.leftAt !== null && (
                          <span className="sub">{t.rich('leftOn', { date: () => <Instant value={item.leftAt} timeZone={active.timeZone} /> })}</span>
                        )}
                      </td>
                      <td>
                        <span className={`badge state-${(state ?? 'retired').toLowerCase()}`}>{t(`states.${state ?? 'RETIRED'}`)}</span>
                      </td>
                      {item.status === 'UNKNOWN' ? (
                        <td colSpan={3} className="muted">{t('unknownRow')}</td>
                      ) : (
                        <>
                          <td className="number-cell">
                            <Rate rate={item.totals.rate} />
                            {item.trackedSince > data.period.from && (
                              <span className="sub">
                                {t.rich('trackedSince', { date: () => <Instant value={item.trackedSince} timeZone={active.timeZone} /> })}
                              </span>
                            )}
                          </td>
                          <td className="number-cell">
                            {inDays(item.totals.unplanned)}
                            {item.totals.unplannedStops > 0 && (
                              <span className="sub">{t('stops', { count: item.totals.unplannedStops })}</span>
                            )}
                          </td>
                          <td className="number-cell">{inDays(item.totals.planned)}</td>
                        </>
                      )}
                      <td>
                        <Instant value={item.lastInformationAt} timeZone={active.timeZone} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </ShortList>
    </section>
  );
}
