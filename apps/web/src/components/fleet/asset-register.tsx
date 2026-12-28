'use client';
// Registre du parc : chaque actif, son dernier relevé valide par compteur et ce qui reste à compléter.
import type { AssetsResponse, MeterKindCode } from '@nexttransit/contracts';
import { useTranslations } from 'next-intl';
import { Link } from '../../i18n/navigation';
import { card } from '../card';
import { Failed, Loading, MeterValue, PageHead, useActive, useLoad } from './common';
import { ShortList } from './views';

const shownMeters: MeterKindCode[] = ['KM', 'HOURS'];

export function AssetRegister() {
  const t = useTranslations('Fleet.register');
  const assets = useTranslations('Assets');
  const field = useTranslations('Field.labels');
  const { active, failure } = useActive();
  const { data, failure: loadFailure } = useLoad<AssetsResponse>(active ? '/assets' : null);
  const problem = failure ?? loadFailure;
  if (problem) return <Failed failure={problem} />;
  if (!active || !data) return <Loading />;
  const can = (permission: string) => active.permissions.includes(permission);

  return (
    <div className="stack">
      <PageHead title={t('title')} lead={t('lead')}>
        {can('asset.manage') && (
          <Link className="button" href="/assets/new">
            {t('add')}
          </Link>
        )}
        {can('import.manage') && (
          <Link className="button secondary" href="/imports">
            {t('import')}
          </Link>
        )}
        {data.items.length > 0 && (
          <Link className="button secondary" href="/assets/labels">
            {field('title')}
          </Link>
        )}
      </PageHead>
      {data.items.length === 0 ? (
        <div className="empty">
          <h2>{t('emptyTitle')}</h2>
          <p>{can('asset.manage') ? t('emptyManage') : t('emptyRead')}</p>
          {can('asset.manage') && (
            <p className="actions">
              <Link href="/assets/settings">{t('emptySettings')}</Link>
            </p>
          )}
        </div>
      ) : (
        <section {...card('asset')} aria-labelledby="assets-title">
          <h2 id="assets-title">{t('caption')}</h2>
          <ShortList items={data.items} cut={data.truncated} text={({ internalCode, className, siteName }) => [internalCode, className, siteName]}>
            {(shown) => (
              <div className="table-wrap">
                <table aria-labelledby="assets-title">
                  <thead>
                    <tr>
                      <th scope="col">{t('internalCode')}</th>
                      <th scope="col">{t('class')}</th>
                      <th scope="col">{t('site')}</th>
                      <th scope="col">{t('lifecycle')}</th>
                      {shownMeters.map((kind) => (
                        <th scope="col" key={kind}>
                          {assets(`meterKind.${kind}`)}
                        </th>
                      ))}
                      <th scope="col">{t('missing')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((asset) => (
                      <tr key={asset.id}>
                        <th scope="row">
                          <Link href={`/assets/${asset.id}`}>
                            <bdi>{asset.internalCode}</bdi>
                          </Link>
                        </th>
                        <td>
                          <bdi>{asset.className}</bdi>
                        </td>
                        <td>
                          <bdi>{asset.siteName}</bdi>
                        </td>
                        <td>
                          <span className={`badge ${asset.lifecycle.toLowerCase()}`}>{assets(`lifecycle.${asset.lifecycle}`)}</span>
                        </td>
                        {shownMeters.map((kind) => {
                          const meter = asset.meters.find((one) => one.kind === kind);
                          return (
                            <td key={kind} className="number-cell">
                              {meter ? <MeterValue value={meter.lastValue} unitCode={meter.unitCode} /> : <span className="muted">{t('noMeter')}</span>}
                            </td>
                          );
                        })}
                        <td>{asset.missing.length === 0 ? <span className="muted">{t('complete')}</span> : t('missingCount', { count: asset.missing.length })}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </ShortList>
          {data.truncated && <p className="hint">{t('truncated', { count: data.items.length })}</p>}
        </section>
      )}
    </div>
  );
}
