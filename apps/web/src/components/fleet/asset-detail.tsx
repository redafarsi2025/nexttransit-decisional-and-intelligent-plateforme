'use client';
// Fiche d'un actif : ce qui est connu et ce qui manque, ses compteurs, la saisie d'un relevé et l'historique des
// relevés. Un relevé en quarantaine reste visible, marqué, et ne compte pas.
import type {
  AssetInspectionsResponse,
  AssetServiceDuesResponse,
  AssetSummaryResponse,
  MeterKindCode,
  ReadingsResponse,
  RecordedReadingResponse,
} from '@nexttransit/contracts';
import { useTranslations } from 'next-intl';
import { useState, type SyntheticEvent, type ReactNode } from 'react';
import { Link } from '../../i18n/navigation';
import { post, type Answer } from '../../lib/api';
import { card } from '../card';
import { AssetMaintenance } from './asset-maintenance';
import { AssetCustody } from './custody';
import { AssetDocuments } from './documents';
import {
  CalendarDate,
  Failed,
  Instant,
  Labeled,
  Loading,
  MeterValue,
  nowIn,
  PageHead,
  RefusalText,
  useActive,
  useLoad,
  type Active,
} from './common';
import { SubjectIndicators } from './indicators';
import { useSend } from './fleet-settings';
import { ShortList, View, Views } from './views';

export function AssetDetail({ id }: { id: string }) {
  const t = useTranslations('Fleet.asset');
  const views = useTranslations('Views');
  const fleet = useTranslations('Fleet');
  const assets = useTranslations('Assets');
  const observe = useTranslations('Alerts.nav');
  const fuel = useTranslations('Fuel');
  const field = useTranslations('Field.labels');
  const { active, failure } = useActive();
  const asset = useLoad<AssetSummaryResponse>(active ? `/assets/${id}` : null);
  const readings = useLoad<ReadingsResponse>(active ? `/assets/${id}/readings` : null);
  const services = useLoad<AssetServiceDuesResponse>(active ? `/assets/${id}/service-dues` : null);
  const inspections = useLoad<AssetInspectionsResponse>(active ? `/assets/${id}/inspections` : null);
  const [activation, setActivation] = useState<Answer<unknown> | null>(null);
  const problem = failure ?? asset.failure ?? readings.failure ?? services.failure ?? inspections.failure;
  if (problem) {
    return (
      <div className="stack">
        <Failed failure={problem} />
        <p>
          <Link href="/assets">{t('back')}</Link>
        </p>
      </div>
    );
  }
  if (!active || !asset.data || !readings.data || !services.data || !inspections.data) return <Loading />;
  const data = asset.data;
  const can = (permission: string) => active.permissions.includes(permission);
  const reload = async () => {
    // Un relevé de plus déplace les échéances d'entretien.
    await Promise.all([asset.reload(), readings.reload(), services.reload(), inspections.reload()]);
  };
  const activate = () => {
    setActivation(null);
    void post(`/assets/${id}/activate`).then(async (answer) => {
      if (answer.ok) await reload();
      else setActivation(answer);
    });
  };

  return (
    <div className="stack">
      <p>
        <Link href="/assets">{t('back')}</Link>
      </p>
      <PageHead
        title={<bdi>{data.internalCode}</bdi>}
        lead={
          <>
            <span className={`badge ${data.lifecycle.toLowerCase()}`}>{assets(`lifecycle.${data.lifecycle}`)}</span>{' '}
            {data.imported && <span className="badge">{t('imported')}</span>}
          </>
        }
      >
        {data.lifecycle === 'DRAFT' && can('asset.manage') && (
          <button type="button" onClick={activate}>
            {t('activate')}
          </button>
        )}
        {can('expense.read') && (
          <Link className="button secondary" href={`/expenses/list?asset=${id}`}>
            {t('expenses')}
          </Link>
        )}
        {can('fuel.read') && data.meters.some(({ kind }) => kind !== 'CYCLES') && (
          <Link className="button secondary" href={`/fuel/${id}`}>
            {fuel('title')}
          </Link>
        )}
        {data.lifecycle !== 'RETIRED' && (
          <Link className="button secondary" href={`/assets/labels?asset=${id}`}>
            {field('open')}
          </Link>
        )}
        {can('alert.treat') && (
          <Link className="button secondary" href={`/alerts/new?asset=${id}`}>
            {observe('observe')}
          </Link>
        )}
      </PageHead>
      <RefusalText answer={activation} />
      {data.lifecycle === 'DRAFT' && <p className="hint">{t('draftHint')}</p>}

      <Views label={views('sections')} tabs={[{ id: 'summary', label: views('tab.summary') }, { id: 'state', label: views('tab.state') }, { id: 'care', label: views('tab.care') }, { id: 'orders', label: views('tab.orders') }, { id: 'custody', label: views('tab.custody') }, data.lifecycle !== 'DRAFT' && { id: 'figures', label: views('tab.figures') }, { id: 'readings', label: views('tab.readings') }]}>
        <View id="summary">
          <div className="grid-2 align-start">
            <section {...card('asset')} aria-labelledby="asset-facts">
              <h2 id="asset-facts">{t('facts')}</h2>
              <dl className="facts">
                <dt>{t('class')}</dt>
                <dd>
                  <bdi>{data.className}</bdi> <span className="muted">({data.classCode})</span>
                </dd>
                <dt>{t('site')}</dt>
                <dd>
                  <bdi>{data.siteName}</bdi>
                </dd>
                {data.identifiers.map(({ kind, value }) => (
                  <Fact key={kind} label={assets(`identifierKind.${kind}`)}>
                    <bdi dir="ltr">{value}</bdi>
                  </Fact>
                ))}
                {data.make !== null && <Fact label={assets('missing.make')}><bdi>{data.make}</bdi></Fact>}
                {data.model !== null && <Fact label={assets('missing.model')}><bdi>{data.model}</bdi></Fact>}
                {data.modelYear !== null && (
                  <Fact label={assets('missing.modelYear')}>
                    <bdi dir="ltr">{data.modelYear}</bdi>
                  </Fact>
                )}
                {data.commissionedOn !== null && (
                  <Fact label={assets('missing.commissionedOn')}>
                    <CalendarDate value={data.commissionedOn} />
                  </Fact>
                )}
                {data.lifecycle === 'RETIRED' && (
                  <Fact label={t('exitedOn')}>
                    {data.exitedOn === null ? <span className="muted">{t('exitUnknown')}</span> : <CalendarDate value={data.exitedOn} />}
                  </Fact>
                )}
              </dl>
              {data.missing.length > 0 && (
                <div className="missing">
                  <h3>{t('missing')}</h3>
                  <ul>
                    {data.missing.map((field) => (
                      <li key={field}>{assets(`missing.${field}`)}</li>
                    ))}
                  </ul>
                  <p className="hint">{t('missingHint')}</p>
                </div>
              )}
            </section>

            <section {...card('time')} aria-labelledby="asset-meters">
              <h2 id="asset-meters">{t('meters')}</h2>
              {data.meters.length === 0 ? (
                <p className="muted">{t('noMeters')}</p>
              ) : (
                <ul className="meters">
                  {data.meters.map(({ kind, unitCode, lastValue, lastReadAt }) => (
                    <li key={kind}>
                      <span className="meter-name">{assets(`meterKind.${kind}`)}</span>
                      <span className="meter-value">
                        <MeterValue value={lastValue} unitCode={unitCode} />
                      </span>
                      <span className="hint">
                        <Instant value={lastReadAt} timeZone={active.timeZone} />
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="hint">{t('lastValidHint')}</p>
              {can('meter.record') && data.lifecycle !== 'RETIRED' && data.meters.length > 0 && (
                <ReadingForm
                  assetId={id}
                  active={active}
                  kinds={data.meters.map(({ kind }) => kind)}
                  onRecorded={reload}
                />
              )}
            </section>
          </div>

          {data.lifecycle === 'ACTIVE' && can('asset.manage') && <Retirement assetId={id} onRetired={reload} />}
        </View>

        {data.lifecycle !== 'DRAFT' && (
          <View id="figures">
            <SubjectIndicators subject={{ asset: id }} active={active} />
          </View>
        )}

        <AssetMaintenance
          assetId={id}
          active={active}
          retired={data.lifecycle === 'RETIRED'}
          services={services.data}
          inspections={inspections.data}
          onChanged={async () => {
            await services.reload();
          }}
          onInspected={reload}
        />

        <View id="custody">
          <div className="grid-2 align-start">
            <AssetCustody assetId={id} active={active} onMoved={asset.reload} />
            <AssetDocuments assetId={id} active={active} />
          </div>
        </View>

        <View id="readings">
          <section {...card('time')} aria-labelledby="asset-readings">
            <h2 id="asset-readings">{t('readings')}</h2>
            {readings.data.items.length === 0 ? (
              <p className="muted">{t('noReadings')}</p>
            ) : (
              <ShortList items={readings.data.items} cut={readings.data.truncated}>
                {(shown) => (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th scope="col">{t('readAt')}</th>
                          <th scope="col">{t('meter')}</th>
                          <th scope="col">{t('value')}</th>
                          <th scope="col">{t('source')}</th>
                          <th scope="col">{t('quality')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {shown.map((reading) => (
                          <tr key={reading.id} className={reading.quality === 'QUARANTINED' ? 'quarantined' : undefined}>
                            <td>
                              <Instant value={reading.readAt} timeZone={active.timeZone} />
                            </td>
                            <td>{assets(`meterKind.${reading.kind}`)}</td>
                            <td className="number-cell">
                              <MeterValue value={reading.value} unitCode={reading.unitCode} />
                            </td>
                            <td>{t(reading.imported ? 'sourceImport' : 'sourceManual', { level: reading.sourceLevel })}</td>
                            <td>
                              <span className={`badge ${reading.quality.toLowerCase()}`}>{assets(`quality.${reading.quality}`)}</span>
                              {reading.qualityReason && (
                                <span className="reason">{assets(`quarantineReason.${reading.qualityReason}`)}</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </ShortList>
            )}
            {readings.data.truncated && <p className="hint">{fleet('truncated', { count: readings.data.items.length })}</p>}
          </section>
        </View>
      </Views>
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </>
  );
}

/** Actif → Sorti du parc, pour toujours. Le jour peut rester inconnu : l'écran le dit alors, il n'en choisit pas un. */
function Retirement({ assetId, onRetired }: { assetId: string; onRetired: () => Promise<void> }) {
  const t = useTranslations('Fleet.asset');
  const [exitedOn, setExitedOn] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const { busy, refusal, send } = useSend();
  return (
    <details {...card('danger')}>
      <summary>{t('retireTitle')}</summary>
      <form onSubmit={send(() => post(`/assets/${assetId}/retire`, { exitedOn: exitedOn === '' ? null : exitedOn }), onRetired)}>
        <p className="hint">{t('retireLead')}</p>
        <Labeled id="retire-date" label={t('retireDate')} hint={t('retireDateHint')}>
          <input
            id="retire-date"
            type="date"
            dir="ltr"
            aria-describedby="retire-date-hint"
            value={exitedOn}
            onChange={(event) => { setExitedOn(event.target.value); }}
          />
        </Labeled>
        <label className="check">
          <input type="checkbox" required checked={confirmed} onChange={(event) => { setConfirmed(event.target.checked); }} />
          {t('retireConfirm')}
        </label>
        <RefusalText answer={refusal} />
        <div className="actions">
          <button type="submit" className="danger" disabled={busy} aria-busy={busy}>
            {t('retire')}
          </button>
        </div>
      </form>
    </details>
  );
}

function ReadingForm({
  assetId,
  active,
  kinds,
  onRecorded,
}: {
  assetId: string;
  active: Active;
  kinds: MeterKindCode[];
  onRecorded: () => Promise<void>;
}) {
  const t = useTranslations('Fleet.reading');
  const fleet = useTranslations('Fleet');
  const assets = useTranslations('Assets');
  const [kind, setKind] = useState<MeterKindCode | ''>(kinds.length === 1 ? (kinds[0] ?? '') : '');
  const [value, setValue] = useState('');
  const [readAt, setReadAt] = useState('');
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Answer<unknown> | null>(null);
  const [result, setResult] = useState<RecordedReadingResponse | null>(null);

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    setResult(null);
    void post<RecordedReadingResponse>(`/assets/${assetId}/readings`, { kind, value, readAt }).then(async (answer) => {
      setBusy(false);
      if (!answer.ok) {
        setRefusal(answer);
        return;
      }
      setResult(answer.data);
      setValue('');
      setReadAt('');
      await onRecorded();
    });
  };

  return (
    <form onSubmit={submit} aria-labelledby="reading-title">
      <h3 id="reading-title">{t('title')}</h3>
      <div className="grid-2">
        <Labeled id="reading-kind" label={t('meter')}>
          <select
            id="reading-kind"
            required
            value={kind}
            onChange={(event) => { setKind(event.target.value as MeterKindCode); }}
          >
            <option value="">{fleet('choose')}</option>
            {kinds.map((one) => (
              <option key={one} value={one}>
                {assets(`meterKind.${one}`)}
              </option>
            ))}
          </select>
        </Labeled>
        <Labeled id="reading-value" label={t('value')} hint={t('valueHint')}>
          <input
            id="reading-value"
            required
            inputMode="decimal"
            pattern="\d{1,12}(\.\d{1,6})?"
            dir="ltr"
            autoComplete="off"
            aria-describedby="reading-value-hint"
            value={value}
            onChange={(event) => { setValue(event.target.value); }}
          />
        </Labeled>
      </div>
      <Labeled id="reading-at" label={t('readAt')} hint={t('readAtHint', { timeZone: active.timeZone })}>
        <div className="inline">
          <input
            id="reading-at"
            type="datetime-local"
            required
            dir="ltr"
            aria-describedby="reading-at-hint"
            value={readAt}
            onChange={(event) => { setReadAt(event.target.value); }}
          />
          <button type="button" className="secondary" onClick={() => { setReadAt(nowIn(active.timeZone)); }}>
            {fleet('now')}
          </button>
        </div>
      </Labeled>
      <RefusalText answer={refusal} />
      {result && (
        <p className={result.quality === 'VALID' ? 'success' : 'warning'} role="status">
          {result.quality === 'VALID'
            ? t('recorded')
            : result.qualityReason === null
              ? t('quarantinedPlain')
              : t('quarantined', { reason: assets(`quarantineReason.${result.qualityReason}`) })}
        </p>
      )}
      <div className="actions">
        <button type="submit" disabled={busy} aria-busy={busy}>
          {busy ? fleet('working') : t('submit')}
        </button>
      </div>
    </form>
  );
}
