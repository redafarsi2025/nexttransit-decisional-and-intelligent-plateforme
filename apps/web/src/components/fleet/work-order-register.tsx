'use client';
// Tous les ordres de travail ouverts du périmètre, les anomalies à trier et les équipements à l'arrêt (mission 3.29) : les
// listes sur lesquelles s'ouvrent les nombres de l'accueil. Les gestes se font sur la fiche de l'ordre ou de l'équipement.
import { defectShows, workOrderShows, type DefectShow, type DefectsToHandleResponse, type OpenWorkOrdersResponse, type StoppedAssetsResponse, type WorkOrderShow } from '@nexttransit/contracts';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Link } from '../../i18n/navigation';
import { card } from '../card';
import { SeverityBadge } from './asset-maintenance';
import { askedOf, Failed, Instant, Loading, PageHead, useActive, useLoad, type Active, type Asked } from './common';
import { ShortList, View, Views } from './views';
import { WorkOrderStatusBadge } from './work-orders';

export function WorkOrderRegister({ asked }: { asked: { show: Asked; defects: Asked } }) {
  const t = useTranslations('Overview.orders');
  const views = useTranslations('Views');
  const { active, failure } = useActive();
  const [show, setShow] = useState(askedOf(workOrderShows, asked.show) ?? 'all');
  const [handle, setHandle] = useState(askedOf(defectShows, asked.defects) ?? 'all');
  const orders = useLoad<OpenWorkOrdersResponse>(active ? `/work-orders?show=${show}` : null);
  const defects = useLoad<DefectsToHandleResponse>(active ? `/defects-to-handle?show=${handle}` : null);
  const stops = useLoad<StoppedAssetsResponse>(active ? '/stopped-assets' : null);
  const problem = failure ?? orders.failure ?? defects.failure ?? stops.failure;
  if (problem) return <Failed failure={problem} />;
  if (!active || !orders.data || !defects.data || !stops.data) return <Loading />;
  const { triage, order } = defects.data.waiting;
  const handles = triage !== null || order !== null;
  return (
    <div className="stack">
      <PageHead title={t('title')} lead={t('lead')} />
      <Views label={views('sections')} tabs={[{ id: 'open', label: views('tab.open') }, handles && { id: 'triage', label: views('tab.triage') }, { id: 'stopped', label: views('tab.stopped') }]}>
        <View id="open">
          <Orders data={orders.data} show={show} active={active} onShow={setShow} />
        </View>
        {handles && (
          <View id="triage" count={(triage ?? 0) + (order ?? 0)}>
            <Defects data={defects.data} show={handle} active={active} onShow={setHandle} />
          </View>
        )}
        <View id="stopped">
          <Stops data={stops.data} active={active} />
        </View>
      </Views>
    </div>
  );
}

function AssetCell({ asset: { id, internalCode, siteName } }: { asset: { id: string; internalCode: string; siteName: string } }) {
  return (
    <>
      <Link href={`/assets/${id}?view=state`}>
        <bdi>{internalCode}</bdi>
      </Link>
      <span className="sub">
        <bdi>{siteName}</bdi>
      </span>
    </>
  );
}

function StoppedSince({ since, active }: { since: string | null; active: Active }) {
  const t = useTranslations('Overview.line');
  if (since === null) return null;
  return <span className="reason">{t.rich('stoppedSince', { date: () => <Instant value={since} timeZone={active.timeZone} /> })}</span>;
}

function Orders({ data, show, active, onShow }: { data: OpenWorkOrdersResponse; show: WorkOrderShow; active: Active; onShow: (show: WorkOrderShow) => void }) {
  const t = useTranslations('Overview.orders');
  const w = useTranslations('Maintenance.workOrders');
  const m = useTranslations('Maintenance');
  return (
    <section {...card('workshop')} aria-labelledby="open-orders">
      <h2 id="open-orders">{t('open')}</h2>
      <div className="filters" role="group" aria-label={t('filters')}>
        {workOrderShows.map((one) => {
          const count = one === 'all' ? data.open : data.waiting[one];
          return (
            count !== null && (
              <button key={one} type="button" className="secondary" aria-pressed={show === one} onClick={() => { onShow(one); }}>
                {t(`show.${one}`, { count: String(count) })}
              </button>
            )
          );
        })}
      </div>
      {data.items.length === 0 ? (
        <p className="muted">{t(show === 'all' ? 'noOpen' : 'noneWaiting')}</p>
      ) : (
        <ShortList key={show} items={data.items} cut={data.truncated} text={({ number, asset, description }) => [String(number), asset.internalCode, asset.siteName, description]}>
          {(shown) => (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">{t('order')}</th>
                    <th scope="col">{t('asset')}</th>
                    <th scope="col">{w('status')}</th>
                    <th scope="col">{t('severity')}</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((order) => (
                    <tr key={order.id}>
                      <td>
                        <Link href={`/work-orders/${order.id}`}>{w('number', { number: order.number })}</Link>
                        <p className="hint">
                          {m(`woKind.${order.kind}`)} · <bdi>{order.description}</bdi>
                        </p>
                      </td>
                      <td>
                        <AssetCell asset={order.asset} />
                        <StoppedSince since={order.stoppedSince} active={active} />
                      </td>
                      <td>
                        <WorkOrderStatusBadge status={order.status} />
                        <span className="sub">
                          <Instant value={order.since} timeZone={active.timeZone} />
                        </span>
                      </td>
                      <td>{order.severity === null ? <span className="muted">{t('noDefect')}</span> : <SeverityBadge severity={order.severity} />}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </ShortList>
      )}
      {data.truncated && <p className="hint">{t('truncated', { count: data.items.length })}</p>}
    </section>
  );
}

function Defects({ data, show, active, onShow }: { data: DefectsToHandleResponse; show: DefectShow; active: Active; onShow: (show: DefectShow) => void }) {
  const t = useTranslations('Overview.orders');
  const line = useTranslations('Overview.line');
  return (
    <section {...card('workshop')} aria-labelledby="defects-to-handle">
      <h2 id="defects-to-handle">{t('triage')}</h2>
      <p className="hint">{t('triageHint')}</p>
      <div className="filters" role="group" aria-label={t('defectFilters')}>
        {defectShows.map((one) => {
          const { triage, order } = data.waiting;
          const count = one === 'all' ? (triage ?? 0) + (order ?? 0) : data.waiting[one];
          return (
            count !== null && (
              <button key={one} type="button" className="secondary" aria-pressed={show === one} onClick={() => { onShow(one); }}>
                {t(`defects.${one}`, { count: String(count) })}
              </button>
            )
          );
        })}
      </div>
      {data.items.length === 0 ? (
        <p className="muted">{t('noTriage')}</p>
      ) : (
        <ShortList key={show} items={data.items} cut={data.truncated} text={({ asset, description }) => [asset.internalCode, asset.siteName, description]}>
          {(shown) => (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">{t('asset')}</th>
                    <th scope="col">{t('severity')}</th>
                    <th scope="col">{t('defect')}</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((defect) => (
                    <tr key={defect.id}>
                      <td>
                        <AssetCell asset={defect.asset} />
                        <StoppedSince since={defect.stoppedSince} active={active} />
                      </td>
                      <td>
                        <SeverityBadge severity={defect.severity} />
                        <span className="sub">{line(defect.waits)}</span>
                      </td>
                      <td>
                        <bdi>{defect.description}</bdi>
                        <span className="sub">
                          <Instant value={defect.observedAt} timeZone={active.timeZone} />
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </ShortList>
      )}
      {data.truncated && <p className="hint">{t('truncated', { count: data.items.length })}</p>}
    </section>
  );
}

function Stops({ data, active }: { data: StoppedAssetsResponse; active: Active }) {
  const t = useTranslations('Overview.orders');
  const home = useTranslations('Overview');
  const m = useTranslations('Maintenance');
  return (
    <section {...card('time')} aria-labelledby="stopped-assets">
      <h2 id="stopped-assets">{t('stopped')}</h2>
      <p className="hint">{home('stoppedHint')}</p>
      {data.items.length === 0 ? (
        <p className="muted">{t('noStopped')}</p>
      ) : (
        <ShortList items={data.items} cut={data.truncated} text={({ asset }) => [asset.internalCode, asset.siteName]}>
          {(shown) => (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">{t('asset')}</th>
                    <th scope="col">{m('downtime.cause')}</th>
                    <th scope="col">{m('downtime.startedAt')}</th>
                    <th scope="col">{m('downtime.plannedEndAt')}</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((stop) => (
                    <tr key={stop.id}>
                      <td>
                        <AssetCell asset={stop.asset} />
                      </td>
                      <td>
                        {m(`cause.${stop.cause}`)}
                        <span className="sub">{m(stop.planned ? 'downtime.planned' : 'downtime.unplanned')}</span>
                      </td>
                      <td>
                        <Instant value={stop.startedAt} timeZone={active.timeZone} />
                      </td>
                      <td>
                        <Instant value={stop.plannedEndAt} timeZone={active.timeZone} />
                        {stop.late && <span className="reason">{home('line.late')}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </ShortList>
      )}
      {data.truncated && <p className="hint">{t('truncated', { count: data.items.length })}</p>}
    </section>
  );
}
