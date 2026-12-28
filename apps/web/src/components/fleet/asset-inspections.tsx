'use client';
// Les inspections mesurées d'un actif, sur sa fiche : dernière mesure de chaque point face à la limite, saisie d'une
// inspection, mesure écartée avec son motif, limites propres à l'actif. La base compare ; l'écran ne juge rien.
import {
  textLimits,
  type AssetInspectionsResponse,
  type InspectionRecordedResponse,
  type MeterKindCode,
} from '@nexttransit/contracts';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Link } from '../../i18n/navigation';
import { post } from '../../lib/api';
import { card } from '../card';
import { Done, Submit, TimeField, useSubmit } from './asset-maintenance';
import { SystemBadge, type Systems } from './asset-systems';
import { AttachedFiles } from './attachments';
import { Instant, Labeled, MeterValue, RefusalText, type Active } from './common';
import { useSend } from './fleet-settings';
import { keyboardOf, LatestText, limitReached, LimitsText, measureOf, measurePattern, PointName, useMeasure, useUnitName, VerdictBadge, type FollowedPoint, type Units } from './inspection-parts';
import { LimitForm } from './measurement-points';
import { ShortList } from './views';

const unitOf = { KM: 'KM', HOURS: 'H', CYCLES: 'CYCLE' } as const;

interface Props {
  assetId: string;
  active: Active;
  data: AssetInspectionsResponse;
  systems: Systems;
  units: Units;
  /** Prépare le signalement d'une anomalie avec cette mesure ; `null` : la personne ne peut pas signaler. */
  onReport: ((point: FollowedPoint) => void) | null;
  onChanged: () => Promise<void>;
}

export function AssetInspections(props: Props) {
  const { assetId, active, data, units, onChanged } = props;
  const t = useTranslations('Inspections');
  // Une limite atteinte se lit d'abord, jamais à la deuxième page.
  const rank = (point: FollowedPoint) => (point.latest?.verdict === 'CRITICAL' ? 0 : limitReached(point) ? 1 : 2);
  const points = data.points.toSorted((one, other) => rank(one) - rank(other));
  return (
    <section {...card('workshop')} aria-labelledby="asset-inspections">
      <h2 id="asset-inspections">{t('asset.title')}</h2>
      {data.points.length === 0 ? (
        <p className="muted">
          {t('asset.none')} <Link href="/inspections/points">{t('pointsLink')}</Link>
        </p>
      ) : (
        <ShortList items={points} tall text={({ name, position }) => [name, position]}>
          {(shown) => (
            <ul className="defect-list">
              {shown.map((point) => (
                <PointCard key={point.id} point={point} {...props} />
              ))}
            </ul>
          )}
        </ShortList>
      )}
      {data.canRecord && data.points.length > 0 && <RecordForm assetId={assetId} active={active} data={data} units={units} onChanged={onChanged} />}
      {(data.points.length > 0 || data.inspections.length > 0) && <History active={active} data={data} units={units} onChanged={onChanged} />}
    </section>
  );
}

function PointCard({ point, assetId, active, data, systems, units, onReport, onChanged }: Props & { point: FollowedPoint }) {
  const t = useTranslations('Inspections');
  const unit = useUnitName(units);
  const [editing, setEditing] = useState(false);
  const { busy, refusal, send } = useSend();
  const own = point.limits?.own === true ? point.limits : null;
  const reached = limitReached(point);
  return (
    <li>
      <div className="defect-head">
        <strong>
          <PointName point={point} />
        </strong>
        <SystemBadge systems={systems} code={point.systemCode} />
      </div>
      <div className="grid-2">
        <div>
          <LatestText point={point} units={units} active={active} />
        </div>
        <div>
          <LimitsText limits={point.limits} unitCode={point.unitCode} units={units} />
          {own && <span className="sub">{t('limits.own')}</span>}
        </div>
      </div>
      {(data.canManage || (reached && onReport)) && !editing && (
        <div className="actions">
          {reached && onReport && (
            <button type="button" className="secondary" onClick={() => { onReport(point); }}>
              {t('asset.report')}
            </button>
          )}
          {data.canManage && (
            <button type="button" className="link" onClick={() => { setEditing(true); }}>
              {t(own ? 'asset.changeOwn' : 'asset.giveOwn')}
            </button>
          )}
          {data.canManage && own && (
            <form onSubmit={send(() => post(`/measurement-points/${point.id}/limits/return`, { assetId, seenId: own.id }), onChanged)}>
              <button type="submit" className="link" disabled={busy} aria-busy={busy}>
                {t('asset.backToClass')}
              </button>
            </form>
          )}
        </div>
      )}
      <RefusalText answer={refusal} />
      {editing && (
        <>
          <p className="hint">{t('asset.ownHint')}</p>
          <LimitForm
            id={`own-${point.id}`}
            path={`/measurement-points/${point.id}/limits`}
            assetId={assetId}
            limits={point.limits}
            unit={unit(point.unitCode)}
            onSaved={onChanged}
            onClose={() => { setEditing(false); }}
          />
        </>
      )}
    </li>
  );
}

function RecordForm({ assetId, active, data, units, onChanged }: Pick<Props, 'assetId' | 'active' | 'data' | 'units' | 'onChanged'>) {
  const t = useTranslations('Inspections.record');
  const assets = useTranslations('Assets');
  const unit = useUnitName(units);
  const [inspectedAt, setInspectedAt] = useState('');
  const [note, setNote] = useState('');
  const [values, setValues] = useState<Partial<Record<string, string>>>({});
  const [meters, setMeters] = useState<Partial<Record<MeterKindCode, string>>>({});
  const { busy, refusal, done, send } = useSubmit();
  const measurements = data.points.flatMap(({ id }) => {
    const value = values[id]?.trim() ?? '';
    return value === '' ? [] : [{ pointId: id, value: measureOf(value) }];
  });
  const readings = data.meters.flatMap((kind) => {
    const value = meters[kind]?.trim() ?? '';
    return value === '' ? [] : [{ kind, value: measureOf(value) }];
  });
  return (
    <details className="gesture">
      <summary>{t('title')}</summary>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          send(`/assets/${assetId}/inspections`, { inspectedAt, note: note.trim() === '' ? null : note, measurements, readings }, async (answer) => {
            const recorded = answer as InspectionRecordedResponse;
            const reached = recorded.measurements.filter(({ verdict }) => verdict === 'CRITICAL').length;
            const doubtful = recorded.readings.some(({ quality }) => quality === 'QUARANTINED');
            setInspectedAt('');
            setNote('');
            setValues({});
            setMeters({});
            await onChanged();
            return [t('saved', { count: recorded.measurements.length }), ...(reached > 0 ? [t('reached', { count: reached })] : []), ...(doubtful ? [t('doubtful')] : [])].join(' ');
          });
        }}
      >
        <p className="hint">{t('hint')}</p>
        <TimeField id="inspection-at" label={t('inspectedAt')} active={active} value={inspectedAt} onChange={setInspectedAt} />
        <div className="grid-2 align-start">
          {data.points.map(({ id, name, position, method, conditions, unitCode, limits, latest }) => (
            <Labeled
              key={id}
              id={`measure-${id}`}
              label={t('value', { point: position === null ? name : t('pointAt', { name, position }), unit: unit(unitCode) })}
              hint={
                <>
                  <bdi>{method}</bdi>
                  {conditions !== null && (
                    <span className="block">
                      <bdi>{conditions}</bdi>
                    </span>
                  )}
                </>
              }
            >
              <input
                id={`measure-${id}`}
                // Au moins une mesure ; un point non mesuré reste vide.
                required={measurements.length === 0}
                inputMode={keyboardOf(unitCode, limits?.lowLimit, limits?.lowWarning, latest?.value)}
                pattern={measurePattern}
                dir="ltr"
                autoComplete="off"
                aria-describedby={`measure-${id}-hint`}
                value={values[id] ?? ''}
                onChange={(event) => { setValues({ ...values, [id]: event.target.value }); }}
              />
            </Labeled>
          ))}
        </div>
        {data.meters.length > 0 && (
          <fieldset className="field">
            <legend>{t('meters')}</legend>
            <p className="hint">{t('metersHint')}</p>
            <div className="grid-2">
              {data.meters.map((kind) => (
                <Labeled key={kind} id={`inspection-${kind}`} label={t('meter', { kind: assets(`meterKind.${kind}`), unit: assets(`unit.${unitOf[kind]}`) })}>
                  <input
                    id={`inspection-${kind}`}
                    inputMode="decimal"
                    pattern="\d{1,9}([.,]\d{1,3})?"
                    dir="ltr"
                    autoComplete="off"
                    value={meters[kind] ?? ''}
                    onChange={(event) => { setMeters({ ...meters, [kind]: event.target.value }); }}
                  />
                </Labeled>
              ))}
            </div>
          </fieldset>
        )}
        <Labeled id="inspection-note" label={t('note')}>
          <input id="inspection-note" maxLength={textLimits.note} autoComplete="off" value={note} onChange={(event) => { setNote(event.target.value); }} />
        </Labeled>
        <RefusalText answer={refusal} />
        <Done text={done} />
        <Submit busy={busy}>{t('submit')}</Submit>
      </form>
    </details>
  );
}

type Inspection = AssetInspectionsResponse['inspections'][number];
type Measurement = Inspection['measurements'][number];

function History({ active, data, units, onChanged }: Pick<Props, 'active' | 'data' | 'units' | 'onChanged'>) {
  const t = useTranslations('Inspections');
  const fleet = useTranslations('Fleet');
  const assets = useTranslations('Assets');
  return (
    <details className="gesture">
      <summary>{t('history.title')}</summary>
      {data.inspections.length === 0 ? (
        <p className="muted">{t('history.none')}</p>
      ) : (
        <div className="table-wrap">
          <ShortList items={data.inspections} tall>
            {(shown) => (
              <table className="stacked">
                <thead>
                  <tr>
                    <th scope="col">{t('history.inspection')}</th>
                    <th scope="col">{t('history.measurements')}</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map(({ id, inspectedAt, recordedBy, note, readings, measurements }) => (
                    <tr key={id}>
                      <td>
                        <strong>
                          <Instant value={inspectedAt} timeZone={active.timeZone} />
                        </strong>
                        <span className="sub">{t.rich('history.by', { name: () => <bdi>{recordedBy ?? fleet('none')}</bdi> })}</span>
                        {readings.map(({ kind, value, quality }) => (
                          <span className="sub" key={kind}>
                            {assets(`meterKind.${kind}`)} <MeterValue value={value} unitCode={unitOf[kind]} />
                            {quality === 'QUARANTINED' && <span className="badge quarantined">{assets(`quality.${quality}`)}</span>}
                          </span>
                        ))}
                        {note !== null && (
                          <span className="sub">
                            <bdi>{note}</bdi>
                          </span>
                        )}
                      </td>
                      <td data-label={t('history.measurements')}>
                        <ul className="cells">
                          {measurements.map((measurement) => (
                            <MeasurementLine key={measurement.id} measurement={measurement} units={units} onChanged={onChanged} />
                          ))}
                        </ul>
                        <AttachedFiles target="INSPECTION" targetId={id} active={active} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </ShortList>
        </div>
      )}
      {data.truncated && <p className="hint">{fleet('truncated', { count: data.inspections.length })}</p>}
    </details>
  );
}

function MeasurementLine({ measurement, units, onChanged }: { measurement: Measurement; units: Units; onChanged: () => Promise<void> }) {
  const t = useTranslations('Inspections.history');
  const record = useTranslations('Inspections.record');
  const fleet = useTranslations('Fleet');
  const measure = useMeasure(units);
  const [open, setOpen] = useState(false);
  const { point, value, verdict, correction, discarded, canDiscard } = measurement;
  return (
    <li>
      <strong className={discarded ? 'number struck' : 'number'}>{measure(point.unitCode, value)}</strong>{' '}
      {discarded ? <span className="badge">{t('discarded')}</span> : <VerdictBadge verdict={verdict} />}
      <span className="sub">
        <bdi>{point.position === null ? point.name : record('pointAt', { name: point.name, position: point.position })}</bdi>
      </span>
      {correction && <span className="sub">{t('correction')}</span>}
      {discarded && (
        <span className="reason">
          {t.rich('discardedBy', { name: () => <bdi>{discarded.by ?? fleet('none')}</bdi>, reason: () => <bdi>{discarded.reason}</bdi> })}
        </span>
      )}
      {canDiscard && !open && (
        <span className="actions">
          <button type="button" className="link" onClick={() => { setOpen(true); }}>
            {t('discard')}
          </button>
        </span>
      )}
      {open && <DiscardForm measurement={measurement} units={units} onChanged={onChanged} onClose={() => { setOpen(false); }} />}
    </li>
  );
}

/** Écarter ne supprime rien : la mesure reste lisible, avec qui l'a écartée et pourquoi. */
function DiscardForm({ measurement: { id, point, value: wrong, limits }, units, onChanged, onClose }: { measurement: Measurement; units: Units; onChanged: () => Promise<void>; onClose: () => void }) {
  const t = useTranslations('Inspections.history');
  const fleet = useTranslations('Fleet');
  const unit = useUnitName(units);
  const [reason, setReason] = useState('');
  const [value, setValue] = useState('');
  const { busy, refusal, send } = useSend();
  return (
    <form
      className="inline-form"
      onSubmit={send(
        () => post(`/inspection-measurements/${id}/discard`, { reason, value: value.trim() === '' ? null : measureOf(value) }),
        async () => {
          onClose();
          await onChanged();
        },
      )}
    >
      <Labeled id={`discard-reason-${id}`} label={t('reason')} hint={t('reasonHint')}>
        <input id={`discard-reason-${id}`} required maxLength={textLimits.note} autoComplete="off" aria-describedby={`discard-reason-${id}-hint`} value={reason} onChange={(event) => { setReason(event.target.value); }} />
      </Labeled>
      <Labeled id={`discard-value-${id}`} label={t('rightValue', { unit: unit(point.unitCode) })} hint={t('rightValueHint')}>
        <input id={`discard-value-${id}`} inputMode={keyboardOf(point.unitCode, limits?.lowLimit, limits?.lowWarning, wrong)} pattern={measurePattern} dir="ltr" autoComplete="off" aria-describedby={`discard-value-${id}-hint`} value={value} onChange={(event) => { setValue(event.target.value); }} />
      </Labeled>
      <RefusalText answer={refusal} />
      <div className="actions">
        <button type="submit" disabled={busy} aria-busy={busy}>
          {busy ? fleet('working') : t('confirmDiscard')}
        </button>
        <button type="button" className="secondary" onClick={onClose}>
          {fleet('cancel')}
        </button>
      </div>
    </form>
  );
}
