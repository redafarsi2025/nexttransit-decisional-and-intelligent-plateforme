'use client';
// Les entretiens de tout le parc, le plus urgent d'abord (S-FL-04, CAE-01). Rien n'est rangé : la liste se recalcule à
// chaque lecture depuis les plans du client et le dernier relevé.
import { serviceDueShows, serviceStates, type ServiceDueItem, type ServiceDueShow, type ServiceDuesResponse, type ServiceStateCode } from '@nexttransit/contracts';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Link } from '../../i18n/navigation';
import { card } from '../card';
import { askedOf, CalendarDate, dateText, Failed, Loading, PageHead, useActive, useLoad, type Asked } from './common';
import { DueDetail, DueText, Method, StateBadge } from './service-parts';
import { ShortList } from './views';

export function ServiceDues({ asked }: { asked: { show: Asked; state: Asked } }) {
  const t = useTranslations('Services');
  const { active, failure } = useActive();
  const [state, setState] = useState<ServiceStateCode | null>(askedOf(serviceStates, asked.state) ?? null);
  const [show, setShow] = useState(askedOf(serviceDueShows, asked.show) ?? 'all');
  const [page, setPage] = useState(1);
  const query = new URLSearchParams({ page: String(page), show, ...(state && { state }) }).toString();
  const { data, failure: loadFailure } = useLoad<ServiceDuesResponse>(active ? `/service-dues?${query}` : null);
  if (failure) return <Failed failure={failure} />;
  if (!active) return <Loading />;
  /** Les nombres par état parlent de tout le parc : en choisir un quitte « En attente de moi ». */
  const choose = (chosen: ServiceStateCode | null, chosenShow: ServiceDueShow = 'all') => {
    setState(chosen);
    setShow(chosenShow);
    setPage(1);
  };
  return (
    <div className="stack">
      <PageHead title={t('title')} lead={t('lead')}>
        <Link className="button secondary" href="/preventive/plans">
          {t('plansLink')}
        </Link>
      </PageHead>
      {loadFailure ? <Failed failure={loadFailure} /> : data ? <Report data={data} show={show} onState={choose} onPage={setPage} /> : <Loading />}
    </div>
  );
}

function Report({ data, show, onState, onPage }: { data: ServiceDuesResponse; show: ServiceDueShow; onState: (state: ServiceStateCode | null, show?: ServiceDueShow) => void; onPage: (page: number) => void }) {
  const t = useTranslations('Services');
  const locale = useLocale();
  if (data.plans === 0) {
    return (
      <div className="empty">
        <h2>{t('list.noPlans')}</h2>
        <p>{t('list.noPlansHint')}</p>
      </div>
    );
  }
  const total = Object.values(data.counts).reduce((sum, count) => sum + count, 0);
  return (
    <>
      <section {...card('time')} aria-labelledby="services-situation">
        <h2 id="services-situation">{t('list.situation', { date: dateText(locale, data.today) })}</h2>
        <div className="filters" role="group" aria-label={t('list.filters')}>
          <button type="button" className="secondary" aria-pressed={show === 'all' && data.state === null} onClick={() => { onState(null); }}>
            {t('list.count', { state: t('list.all'), count: String(total) })}
          </button>
          {(show === 'waiting' || data.waiting > 0) && (
            <button type="button" className="secondary" aria-pressed={show === 'waiting'} onClick={() => { onState(null, 'waiting'); }}>
              {t('list.count', { state: t('list.waiting'), count: String(data.waiting) })}
            </button>
          )}
          {serviceStates.map((one) => (
            <button key={one} type="button" className="secondary" aria-pressed={show === 'all' && data.state === one} onClick={() => { onState(one); }}>
              {t('list.count', { state: t(`state.${one}`), count: String(data.counts[one]) })}
            </button>
          ))}
        </div>
        {show === 'waiting' && (
          <p className="hint">
            {t('list.waitingHint')} {data.state !== null && t('list.only', { state: t(`state.${data.state}`) })}
          </p>
        )}
        {data.likelyReached > 0 && <p className="warning">{t('list.likely', { count: data.likelyReached })}</p>}
        {data.assetsWithoutPlan > 0 && <p className="hint">{t('list.withoutPlan', { count: data.assetsWithoutPlan })}</p>}
      </section>
      <section {...card('workshop')} aria-labelledby="services-list">
        <h2 id="services-list">{t('list.title')}</h2>
        {data.items.length === 0 ? (
          <p className="muted">{t(total === 0 ? 'list.noAssets' : 'list.none')}</p>
        ) : (
          <ShortList items={data.items} key={`${show} ${data.state ?? ''}`} tall text={({ asset, plan }) => [asset.internalCode, asset.className, asset.siteName, plan.name]} rest={{ part: data.page, parts: data.pages, more: data.page < data.pages, onPart: onPage }}>
            {(shown) => (
              <div className="table-wrap">
                <table className="dues">
                  <caption className="visually-hidden">{t('list.caption')}</caption>
                  <thead>
                    <tr>
                      <th scope="col">{t('list.asset')}</th>
                      <th scope="col">{t('list.service')}</th>
                      <th scope="col">{t('list.state')}</th>
                      <th scope="col">{t('list.due')}</th>
                      <th scope="col">{t('list.last')}</th>
                      <th scope="col">{t('list.order')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((due) => (
                      <DueRow key={`${due.asset.id} ${due.plan.id}`} due={due} />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </ShortList>
        )}
      </section>
      <Method formula={data.formula} usageDays={data.usageDays} />
    </>
  );
}

function DueRow({ due }: { due: ServiceDueItem }) {
  const t = useTranslations('Services');
  const maintenance = useTranslations('Maintenance');
  return (
    <tr>
      <th scope="row">
        <Link href={`/assets/${due.asset.id}`}>
          <bdi>{due.asset.internalCode}</bdi>
        </Link>
        <span className="sub">
          <bdi>{due.asset.className}</bdi>
        </span>
        <span className="sub">
          <bdi>{due.asset.siteName}</bdi>
        </span>
      </th>
      <td>
        <bdi>{due.plan.name}</bdi>
        {due.plan.own && <span className="sub">{t('asset.own')}</span>}
      </td>
      <td>
        <StateBadge state={due.state} />
      </td>
      <td>
        <DueText due={due} />
        <DueDetail due={due} />
      </td>
      <td>{due.lastService ? <CalendarDate value={due.lastService.doneOn} /> : <span className="muted">{t('list.unknownLast')}</span>}</td>
      <td>
        {due.workOrder ? (
          <>
            <Link href={`/work-orders/${due.workOrder.id}`}>{maintenance('workOrders.number', { number: String(due.workOrder.number) })}</Link>
            <span className="sub">{maintenance(`woStatus.${due.workOrder.status}`)}</span>
          </>
        ) : (
          <span className="muted">{t('list.noOrder')}</span>
        )}
      </td>
    </tr>
  );
}
