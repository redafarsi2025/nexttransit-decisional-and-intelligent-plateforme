'use client';
// Où partent les jours d'arrêt : le temps et le coût estimé de chaque étape (FL-20). Chaque étape s'ouvre sur les arrêts
// qu'elle compte. Un temps sans coût se dit « en attente de réglage », jamais zéro.
import type { DowntimeCostsResponse, DowntimeStepCode } from '@nexttransit/contracts';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Link } from '../../i18n/navigation';
import { card } from '../card';
import { Hypothesis, PeriodChoice, Tile, useDays, type Days } from './availability';
import { CalendarDate, Failed, Instant, Loading, Money, PageHead, useActive, useLoad, type Active } from './common';
import { DefinitionLink } from './indicator-links';
import { dayLength } from '../../lib/days';
import { ShortList, useShowView, View, Views } from './views';

type Time = Pick<DowntimeCostsResponse['total'], 'planned' | 'unplanned' | 'costs' | 'uncosted' | 'hidden'>;
type Stop = DowntimeCostsResponse['items'][number];

export function DowntimeCosts() {
  const t = useTranslations('Downtime');
  const { active, failure } = useActive();
  /** `null` : le mois en cours, choisi par l'API dans le fuseau du client. */
  const [days, setDays] = useState<Days | null>(null);
  const [step, setStep] = useState<DowntimeStepCode | null>(null);
  const [page, setPage] = useState(1);
  const query = new URLSearchParams({ page: String(page), ...days, ...(step && { step }) }).toString();
  const { data, failure: loadFailure } = useLoad<DowntimeCostsResponse>(active ? `/downtime-costs?${query}` : null);
  if (failure) return <Failed failure={failure} />;
  if (!active) return <Loading />;
  const choosePeriod = (chosen: Days | null) => {
    setDays(chosen);
    setStep(null);
    setPage(1);
  };
  const chooseStep = (chosen: DowntimeStepCode | null) => {
    setStep(chosen);
    setPage(1);
  };
  return (
    <div className="stack">
      <PageHead title={t('title')} lead={t('lead')}>
        {active.permissions.includes('downtime_cost.read') && (
          <Link className="button secondary" href="/downtime/rates">
            {t('rates')}
          </Link>
        )}
      </PageHead>
      <PeriodChoice active={active} days={days} onChange={choosePeriod} />
      {loadFailure ? (
        <Failed failure={loadFailure} />
      ) : data ? (
        <Report data={data} active={active} onStep={chooseStep} onPage={setPage} />
      ) : (
        <Loading />
      )}
    </div>
  );
}

function Estimate() {
  const t = useTranslations('Downtime');
  return <span className="badge hypothesis">{t('estimate')}</span>;
}

/** Un coût estimé, avec à côté ce qui n'y est pas : temps sans coût, ou coût que la personne ne lit pas. */
function Cost({ time }: { time: Time }) {
  const t = useTranslations('Downtime');
  const inDays = useDays();
  if (time.unplanned === 0) return <span className="muted">{t('plannedOnly')}</span>;
  return (
    <>
      {time.costs.map((money) => (
        <span className="block" key={money.currency}>
          <Money {...money} />
        </span>
      ))}
      {time.uncosted > 0 && <span className="sub">{t('uncosted', { duration: inDays(time.uncosted) })}</span>}
      {time.hidden > 0 && <span className="sub">{t('hidden', { duration: inDays(time.hidden) })}</span>}
    </>
  );
}

interface ReportProps {
  data: DowntimeCostsResponse;
  active: Active;
  onStep: (step: DowntimeStepCode | null) => void;
  onPage: (page: number) => void;
}

function Report({ data, active, onStep, onPage }: ReportProps) {
  const t = useTranslations('Downtime');
  const shared = useTranslations('Availability');
  const inDays = useDays();
  const { period, total } = data;
  const money = active.permissions.includes('downtime_cost.read');
  const views = useTranslations('Views');
  return (
    <>
      <p className="hint">
        {shared.rich('covered', {
          first: () => <CalendarDate value={period.firstDay} />,
          last: () => <CalendarDate value={period.lastDay} />,
          until: () => <Instant value={period.to} timeZone={active.timeZone} />,
        })}
      </p>
      {total.stops === 0 ? (
        <div className="empty">
          <h2>{t('none')}</h2>
          <p>{t('noneHint')}</p>
        </div>
      ) : (
        <>
          <Views label={views('sections')} tabs={[{ id: 'summary', label: views('tab.summary') }, { id: 'steps', label: views('tab.steps') }, { id: 'stops', label: views('tab.stops') }]}>
            <View id="summary">
              <section {...card('money')} aria-labelledby="downtime-total">
                <h2 id="downtime-total">{t('total')}</h2>
                <dl className="tiles">
                  <Tile label={<>{shared('unplanned')} <Hypothesis /></>} value={inDays(total.unplanned)}>
                    {shared('stops', { count: total.unplannedStops })}
                  </Tile>
                  {money && (
                    <Tile label={<>{t('cost')} <Estimate /></>} value={<Cost time={total} />}>
                      {t('costHint')}
                    </Tile>
                  )}
                  <Tile label={<>{shared('planned')} <Hypothesis /></>} value={inDays(total.planned)}>
                    {t('plannedHint')}
                  </Tile>
                </dl>
                {!money && <p className="hint">{t('moneyHidden')}</p>}
                <WithoutCost missing={data.withoutCost} />
                <p className="hint">{t('hypothesisHint')}</p>
              </section>
            </View>
              <View id="steps">
                <Steps data={data} money={money} onStep={onStep} />
              </View>
              <View id="stops">
                <Stops data={data} active={active} money={money} onStep={onStep} onPage={onPage} />
              </View>
          </Views>
        </>
      )}
      <p className="hint">
        {t('method')}{' '}
        {money && <DefinitionLink code="FL-20" version={data.formula.version} criteria={{ from: period.firstDay, to: period.lastDay }} />}
      </p>
    </>
  );
}

function WithoutCost({ missing }: { missing: DowntimeCostsResponse['withoutCost'] }) {
  const t = useTranslations('Downtime.missing');
  const inDays = useDays();
  if (missing.length === 0) return null;
  return (
    <div className="missing">
      <h3>{t('title')}</h3>
      <p>{t('lead')}</p>
      <ul>
        {missing.map(({ classId, className, uncosted }) => (
          <li key={classId}>{t('item', { name: className, duration: inDays(uncosted) })}</li>
        ))}
      </ul>
      <p>
        <Link href="/downtime/rates">{t('link')}</Link>
      </p>
    </div>
  );
}

function Steps({ data, money, onStep }: { data: DowntimeCostsResponse; money: boolean; onStep: ReportProps['onStep'] }) {
  const t = useTranslations('Downtime');
  const shared = useTranslations('Availability');
  const names = useTranslations('Downtime.stepName');
  const hints = useTranslations('Downtime.stepHint');
  const inDays = useDays();
  const showView = useShowView();
  const longest = Math.max(...data.steps.map(({ unplanned }) => unplanned));
  return (
    <section {...card('workshop')} aria-labelledby="downtime-steps">
      <h2 id="downtime-steps">{t('steps')}</h2>
      <p className="hint">{t('stepsLead')}</p>
      <div className="table-wrap">
        <table>
          <caption className="visually-hidden">{t('stepsCaption')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('step')}</th>
              <th scope="col">{shared('unplanned')} <Hypothesis /></th>
              {money && <th scope="col">{t('cost')} <Estimate /></th>}
              <th scope="col">{shared('planned')} <Hypothesis /></th>
              <th scope="col">{t('stops')}</th>
            </tr>
          </thead>
          <tbody>
            {data.steps.map((one) => (
              <tr key={one.step}>
                <th scope="row">
                  <button
                    type="button"
                    className="link"
                    aria-pressed={data.step === one.step}
                    onClick={() => {
                      onStep(data.step === one.step ? null : one.step);
                      // Les arrêts de cette étape sont dans l'onglet voisin.
                      if (data.step !== one.step) showView('stops');
                    }}
                  >
                    {names(one.step)}
                  </button>
                  <span className="sub">{hints(one.step)}</span>
                </th>
                <td className="number-cell">
                  {inDays(one.unplanned)}
                  {one.unplanned > 0 && (
                    <span className="bar" aria-hidden="true">
                      <span style={{ inlineSize: `${String((100 * one.unplanned) / longest)}%` }} />
                    </span>
                  )}
                </td>
                {money && (
                  <td className="number-cell">
                    <Cost time={one} />
                  </td>
                )}
                <td className="number-cell">{inDays(one.planned)}</td>
                <td className="number-cell">{one.stops}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Stops({ data, active, money, onStep, onPage }: ReportProps & { money: boolean }) {
  const t = useTranslations('Downtime');
  const names = useTranslations('Downtime.stepName');
  return (
    <section {...card('time')} aria-labelledby="downtime-stops">
      <h2 id="downtime-stops">{data.step ? t('listOf', { step: names(data.step) }) : t('list')}</h2>
      {data.step && (
        <button type="button" className="link" onClick={() => { onStep(null); }}>
          {t('all')}
        </button>
      )}
      <ShortList items={data.items} key={data.step ?? ''} tall text={({ internalCode, className, siteName }) => [internalCode, className, siteName]} rest={{ part: data.page, parts: data.pages, more: data.page < data.pages, onPart: onPage }}>
        {(shown) => (
          <div className="table-wrap">
            <table>
              <caption className="visually-hidden">{t('listCaption')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('asset')}</th>
                  <th scope="col">{t('period')}</th>
                  <th scope="col">{t('time')} <Hypothesis /></th>
                  {money && <th scope="col">{t('cost')} <Estimate /></th>}
                  <th scope="col">{t('detail')}</th>
                  <th scope="col">{t('workOrders')}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((stop, index) => (
                  <StopRow key={`${stop.downtimeId}-${String(index)}`} stop={stop} chosen={data.step} active={active} money={money} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </ShortList>
    </section>
  );
}

/** Un délai que l'affichage en dixièmes de jour montrerait à zéro n'apprend rien. */
const visibleDelay = 0.05 * dayLength;

function StopRow({ stop, chosen, active, money }: { stop: Stop; chosen: DowntimeStepCode | null; active: Active; money: boolean }) {
  const t = useTranslations('Downtime');
  const names = useTranslations('Downtime.stepName');
  const maintenance = useTranslations('Maintenance');
  const inDays = useDays();
  return (
    <tr>
      <th scope="row">
        {stop.canOpen ? (
          <Link href={`/assets/${stop.assetId}`}>
            <bdi>{stop.internalCode}</bdi>
          </Link>
        ) : (
          <bdi>{stop.internalCode}</bdi>
        )}
        <span className="sub">
          <bdi>{stop.className}</bdi>
        </span>
        <span className="sub">
          <bdi>{stop.siteName}</bdi>
        </span>
      </th>
      <td>
        {maintenance(`cause.${stop.cause}`)}
        <span className="sub">
          <Instant value={stop.startedAt} timeZone={active.timeZone} />
        </span>
        <span className="sub">
          {stop.endedAt === null ? t('ongoing') : <Instant value={stop.endedAt} timeZone={active.timeZone} />}
        </span>
        {stop.reportDelay !== null && stop.reportDelay >= visibleDelay && (
          <span className="sub">{t('reportDelay', { duration: inDays(stop.reportDelay) })}</span>
        )}
      </td>
      <td className="number-cell">
        {inDays(stop.unplanned + stop.planned)}
        {stop.shared && <span className="sub">{t('shared')}</span>}
        {stop.planned > 0 && <span className="sub">{t('plannedPart', { duration: inDays(stop.planned) })}</span>}
      </td>
      {money && (
        <td className="number-cell">
          <Cost time={stop} />
        </td>
      )}
      <td>
        <ul className="cells">
          {stop.steps.map((one) => {
            const text = t('detailItem', { step: names(one.step), duration: inDays(one.unplanned + one.planned) });
            return <li key={one.step}>{one.step === chosen ? <strong>{text}</strong> : text}</li>;
          })}
        </ul>
      </td>
      <td>
        {stop.workOrders.map(({ id, number }) => {
          const label = maintenance('workOrders.number', { number: String(number) });
          return stop.canOpen ? (
            <Link className="block" key={id} href={`/work-orders/${id}`}>
              {label}
            </Link>
          ) : (
            <span className="block" key={id}>
              {label}
            </span>
          );
        })}
      </td>
    </tr>
  );
}
