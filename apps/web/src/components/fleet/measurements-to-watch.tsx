'use client';
// Les mesures qui demandent un regard, sur tout le parc (mission 3.6) : une limite du client atteinte, un seuil d'alerte
// atteint, une mesure à refaire. Rien n'est rangé : la liste se relit depuis la dernière mesure de chaque point.
import { measurementWatches, type MeasurementUnitsResponse, type MeasurementWatchCode, type MeasurementWatchResponse } from '@nexttransit/contracts';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Link } from '../../i18n/navigation';
import { card } from '../card';
import { Failed, Loading, PageHead, useActive, useLoad, type Active } from './common';
import { LatestText, LimitsText, PointName, type Units } from './inspection-parts';

export function MeasurementsToWatch() {
  const t = useTranslations('Inspections');
  const { active, failure } = useActive();
  const [watch, setWatch] = useState<MeasurementWatchCode | null>(null);
  const [page, setPage] = useState(1);
  const query = new URLSearchParams({ page: String(page), ...(watch && { watch }) }).toString();
  const list = useLoad<MeasurementWatchResponse>(active ? `/measurements-to-watch?${query}` : null);
  const units = useLoad<MeasurementUnitsResponse>(active ? '/measurement-units' : null);
  if (failure) return <Failed failure={failure} />;
  if (!active) return <Loading />;
  const problem = list.failure ?? units.failure;
  return (
    <div className="stack">
      <PageHead title={t('title')} lead={t('lead')}>
        <Link className="button secondary" href="/inspections/points">
          {t('pointsLink')}
        </Link>
      </PageHead>
      {problem ? (
        <Failed failure={problem} />
      ) : list.data && units.data ? (
        <Report
          data={list.data}
          units={units.data.items}
          active={active}
          onWatch={(chosen) => {
            setWatch(chosen);
            setPage(1);
          }}
          onPage={setPage}
        />
      ) : (
        <Loading />
      )}
    </div>
  );
}

function Report({
  data,
  units,
  active,
  onWatch,
  onPage,
}: {
  data: MeasurementWatchResponse;
  units: Units;
  active: Active;
  onWatch: (watch: MeasurementWatchCode | null) => void;
  onPage: (page: number) => void;
}) {
  const t = useTranslations('Inspections');
  if (data.points === 0) {
    return (
      <div className="empty">
        <h2>{t('list.noPoints')}</h2>
        <p>{t('list.noPointsHint')}</p>
      </div>
    );
  }
  const total = Object.values(data.counts).reduce((sum, count) => sum + count, 0);
  return (
    <section {...card('workshop')} aria-labelledby="measurements-list">
      <h2 id="measurements-list">{t('list.title')}</h2>
      <div className="filters" role="group" aria-label={t('list.filters')}>
        <button type="button" className="secondary" aria-pressed={data.watch === null} onClick={() => { onWatch(null); }}>
          {t('list.all')}
        </button>
        {measurementWatches.map((one) => (
          <button key={one} type="button" className="secondary" aria-pressed={data.watch === one} onClick={() => { onWatch(one); }}>
            {t('list.count', { state: t(`watch.${one}`), count: String(data.counts[one]) })}
          </button>
        ))}
      </div>
      {data.items.length === 0 ? (
        <p className="muted">{t(total === 0 ? 'list.nothing' : 'list.none')}</p>
      ) : (
        <div className="table-wrap">
          <table className="stacked">
            <caption className="visually-hidden">{t('list.caption')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('list.asset')}</th>
                <th scope="col">{t('list.point')}</th>
                <th scope="col">{t('list.latest')}</th>
                <th scope="col">{t('list.limits')}</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((one) => (
                <tr key={`${one.asset.id} ${one.point.id}`}>
                  <td>
                    <strong>
                      <Link href={`/assets/${one.asset.id}`}>
                        <bdi>{one.asset.internalCode}</bdi>
                      </Link>
                    </strong>
                    <span className="sub">
                      <bdi>{one.asset.className}</bdi>
                    </span>
                    <span className="sub">
                      <bdi>{one.asset.siteName}</bdi>
                    </span>
                  </td>
                  <td data-label={t('list.point')}>
                    <PointName point={one.point} />
                  </td>
                  <td data-label={t('list.latest')}>
                    <LatestText point={{ ...one, unitCode: one.point.unitCode }} units={units} active={active} />
                  </td>
                  <td data-label={t('list.limits')}>
                    <LimitsText limits={one.limits} unitCode={one.point.unitCode} units={units} />
                    {one.limits?.own && <span className="sub">{t('limits.own')}</span>}
                  </td>
                </tr>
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
  );
}
