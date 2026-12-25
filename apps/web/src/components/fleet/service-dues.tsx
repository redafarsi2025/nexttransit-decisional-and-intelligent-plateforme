'use client';
// Les entretiens de tout le parc, le plus urgent d'abord (S-FL-04, CAE-01). Rien n'est rangé : la liste se recalcule à
// chaque lecture depuis les plans du client et le dernier relevé.
import { serviceStates, type ServiceDueItem, type ServiceDuesResponse, type ServiceStateCode } from '@nexttransit/contracts';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Link } from '../../i18n/navigation';
import { card } from '../card';
import { CalendarDate, dateText, Failed, Loading, PageHead, useActive, useLoad } from './common';
import { DueDetail, DueText, Method, StateBadge } from './service-parts';

export function ServiceDues() {
  const t = useTranslations('Services');
  const { active, failure } = useActive();
  const [state, setState] = useState<ServiceStateCode | null>(null);
  const [page, setPage] = useState(1);
  const query = new URLSearchParams({ page: String(page), ...(state && { state }) }).toString();
  const { data, failure: loadFailure } = useLoad<ServiceDuesResponse>(active ? `/service-dues?${query}` : null);
  if (failure) return <Failed failure={failure} />;
  if (!active) return <Loading />;
  const choose = (chosen: ServiceStateCode | null) => {
    setState(chosen);
    setPage(1);
  };
  return (
    <div className="stack">
      <PageHead title={t('title')} lead={t('lead')}>
        <Link className="button secondary" href="/preventive/plans">
          {t('plansLink')}
        </Link>
      </PageHead>
      {loadFailure ? <Failed failure={loadFailure} /> : data ? <Report data={data} onState={choose} onPage={setPage} /> : <Loading />}
    </div>
  );
}

function Report({ data, onState, onPage }: { data: ServiceDuesResponse; onState: (state: ServiceStateCode | null) => void; onPage: (page: number) => void }) {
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
          <button type="button" className="secondary" aria-pressed={data.state === null} onClick={() => { onState(null); }}>
            {t('list.count', { state: t('list.all'), count: String(total) })}
          </button>
          {serviceStates.map((one) => (
            <button key={one} type="button" className="secondary" aria-pressed={data.state === one} onClick={() => { onState(one); }}>
              {t('list.count', { state: t(`state.${one}`), count: String(data.counts[one]) })}
            </button>
          ))}
        </div>
        {data.likelyReached > 0 && <p className="warning">{t('list.likely', { count: data.likelyReached })}</p>}
        {data.assetsWithoutPlan > 0 && <p className="hint">{t('list.withoutPlan', { count: data.assetsWithoutPlan })}</p>}
      </section>
      <section {...card('workshop')} aria-labelledby="services-list">
        <h2 id="services-list">{t('list.title')}</h2>
        {data.items.length === 0 ? (
          <p className="muted">{t(total === 0 ? 'list.noAssets' : 'list.none')}</p>
        ) : (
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
                {data.items.map((due) => (
                  <DueRow key={`${due.asset.id} ${due.plan.id}`} due={due} />
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data.pages > 1 && (
          <div className="filters">
            <button type="button" className="secondary" disabled={data.page <= 1} onClick={() => { onPage(data.page - 1); }}>
              {t('list.previous')}
            </button>
            <button type="button" className="secondary" disabled={data.page >= data.pages} onClick={() => { onPage(data.page + 1); }}>
              {t('list.next')}
            </button>
            <p className="hint">{t('list.pages', { page: String(data.page), pages: String(data.pages) })}</p>
          </div>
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
