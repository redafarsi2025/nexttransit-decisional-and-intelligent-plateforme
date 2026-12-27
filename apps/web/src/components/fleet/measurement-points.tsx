'use client';
// Ce que l'entreprise mesure sur chaque classe d'actifs, comment, et ses limites. Aucun point ni aucune limite n'est
// proposé. Un point ne se réécrit pas : ses mesures ne se compareraient plus entre elles.
import {
  textLimits,
  type AssetClassesResponse,
  type AssetSystemsResponse,
  type MeasurementPointsResponse,
  type MeasurementUnitsResponse,
} from '@nexttransit/contracts';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Link } from '../../i18n/navigation';
import { post } from '../../lib/api';
import { card } from '../card';
import { SystemBadge, systemCodeOf, SystemField, type Systems } from './asset-systems';
import { Failed, Instant, Labeled, Loading, PageHead, RefusalText, useActive, useLoad, type Active } from './common';
import { SubmitButton, useSend } from './fleet-settings';
import { givenLimits, LimitFields, limitsBody, LimitsText, noLimits, PointName, useUnitName, type Units } from './inspection-parts';

type Point = MeasurementPointsResponse['items'][number];
interface Common {
  active: Active;
  systems: Systems;
  units: Units;
  onSaved: (message: string) => Promise<void>;
}

export function MeasurementPoints() {
  const t = useTranslations('Inspections');
  const { active, failure } = useActive();
  const points = useLoad<MeasurementPointsResponse>(active ? '/measurement-points' : null);
  const classes = useLoad<AssetClassesResponse>(active ? '/asset-classes' : null);
  const systems = useLoad<AssetSystemsResponse>(active ? '/asset-systems' : null);
  const units = useLoad<MeasurementUnitsResponse>(active ? '/measurement-units' : null);
  const [done, setDone] = useState<string | null>(null);
  const problem = failure ?? points.failure ?? classes.failure ?? systems.failure ?? units.failure;
  if (problem) return <Failed failure={problem} />;
  if (!active || !points.data || !classes.data || !systems.data || !units.data) return <Loading />;
  const { items, canManage } = points.data;
  const common: Common = {
    active,
    systems: systems.data.items,
    units: units.data.items,
    onSaved: async (message) => {
      await points.reload();
      setDone(message);
    },
  };
  const followed = [...new Map(items.map(({ classId, className }) => [classId, className]))];
  return (
    <div className="stack">
      <PageHead title={t('points.title')} lead={t('points.lead')}>
        <Link className="button secondary" href="/inspections">
          {t('back')}
        </Link>
      </PageHead>
      {done && (
        <p className="success" role="status">
          {done}
        </p>
      )}
      {items.length === 0 && (
        <div className="empty">
          <h2>{t('list.noPoints')}</h2>
          <p>{t('list.noPointsHint')}</p>
        </div>
      )}
      {followed.map(([classId, className]) => (
        <section key={classId} {...card('workshop')} aria-labelledby={`points-${classId}`}>
          <h2 id={`points-${classId}`}>
            <bdi>{className}</bdi>
          </h2>
          <div className="table-wrap">
            <table className="stacked">
              <thead>
                <tr>
                  <th scope="col">{t('list.point')}</th>
                  <th scope="col">{t('points.method')}</th>
                  <th scope="col">{t('list.limits')}</th>
                </tr>
              </thead>
              <tbody>
                {items
                  .filter((point) => point.classId === classId)
                  .map((point) => (
                    <PointRow key={point.id} point={point} canManage={canManage} {...common} />
                  ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
      {canManage && <NewPoint classes={classes.data} {...common} />}
    </div>
  );
}

function PointRow({ point, canManage, active, systems, units, onSaved }: Common & { point: Point; canManage: boolean }) {
  const t = useTranslations('Inspections');
  const services = useTranslations('Fleet');
  const unit = useUnitName(units);
  const [editing, setEditing] = useState<'limits' | 'retire' | null>(null);
  const close = () => { setEditing(null); };
  return (
    <tr>
      <td>
        <strong>
          <PointName point={point} />
        </strong>
        <SystemBadge systems={systems} code={point.systemCode} />
        {canManage && editing === null && (
          <span className="actions">
            <button type="button" className="link" onClick={() => { setEditing('limits'); }}>
              {t('points.change')}
            </button>
            <button type="button" className="link" onClick={() => { setEditing('retire'); }}>
              {t('points.retire')}
            </button>
          </span>
        )}
        {editing === 'retire' && <RetireForm id={point.id} onSaved={() => onSaved(t('points.retired'))} onClose={close} />}
      </td>
      <td data-label={t('points.method')}>
        <bdi className="description">{point.method}</bdi>
        {point.conditions !== null && (
          <span className="sub">
            <bdi>{point.conditions}</bdi>
          </span>
        )}
        <span className="sub">{t('points.unit', { unit: unit(point.unitCode) })}</span>
      </td>
      <td data-label={t('list.limits')}>
        {editing === 'limits' ? (
          <LimitForm
            id={`limits-${point.id}`}
            path={`/measurement-points/${point.id}/limits`}
            assetId={null}
            limits={point.limits}
            unit={unit(point.unitCode)}
            onSaved={() => onSaved(t('points.changed'))}
            onClose={close}
          />
        ) : (
          <>
            <LimitsText limits={point.limits} unitCode={point.unitCode} units={units} />
            {point.changedAt !== null && (
              <span className="sub">
                {t.rich('points.changedBy', {
                  name: () => <bdi>{point.changedBy ?? services('none')}</bdi>,
                  date: () => <Instant value={point.changedAt} timeZone={active.timeZone} />,
                })}
              </span>
            )}
            {point.assetsWithOwn > 0 && <span className="sub">{t('points.withOwn', { count: point.assetsWithOwn })}</span>}
          </>
        )}
      </td>
    </tr>
  );
}

/** Remplace le réglage en entier, pour la classe ou pour un seul actif. Les mesures déjà prises gardent leur jugement. */
export function LimitForm({
  id,
  path,
  assetId,
  limits,
  unit,
  onSaved,
  onClose,
}: {
  id: string;
  path: string;
  assetId: string | null;
  limits: Point['limits'];
  unit: string;
  onSaved: () => Promise<void>;
  onClose: () => void;
}) {
  const t = useTranslations('Inspections.form');
  const fleet = useTranslations('Fleet');
  const [given, setGiven] = useState(() => givenLimits(limits));
  const { busy, refusal, send } = useSend();
  return (
    <form
      className="inline-form"
      onSubmit={send(
        () => post(path, { assetId, seenId: limits?.id ?? null, ...limitsBody(given) }),
        async () => {
          await onSaved();
          onClose();
        },
      )}
    >
      <LimitFields id={id} unit={unit} given={given} onChange={setGiven} />
      <p className="hint">{t('changeHint')}</p>
      <RefusalText answer={refusal} />
      <div className="actions">
        <SubmitButton busy={busy} label={t('saveLimits')} />
        <button type="button" className="secondary" onClick={onClose}>
          {fleet('cancel')}
        </button>
      </div>
    </form>
  );
}

function RetireForm({ id, onSaved, onClose }: { id: string; onSaved: () => Promise<void>; onClose: () => void }) {
  const t = useTranslations('Inspections.points');
  const fleet = useTranslations('Fleet');
  const { busy, refusal, send } = useSend();
  return (
    <form className="inline-form" onSubmit={send(() => post(`/measurement-points/${id}/retire`), onSaved)}>
      <p className="hint">{t('retireHint')}</p>
      <RefusalText answer={refusal} />
      <div className="actions">
        <button type="submit" className="danger" disabled={busy} aria-busy={busy}>
          {t('confirmRetire')}
        </button>
        <button type="button" className="secondary" onClick={onClose}>
          {fleet('cancel')}
        </button>
      </div>
    </form>
  );
}

const blank = { classId: '', name: '', position: '', method: '', conditions: '', unitCode: '', system: '' };

function NewPoint({ classes, systems, units, onSaved }: Common & { classes: AssetClassesResponse }) {
  const t = useTranslations('Inspections');
  const fleet = useTranslations('Fleet');
  const locale = useLocale();
  const unit = useUnitName(units);
  const [open, setOpen] = useState(false);
  const [given, setGiven] = useState(blank);
  const [limits, setLimits] = useState(noLimits);
  const { busy, refusal, send } = useSend();
  const set = (name: keyof typeof blank) => (event: { target: { value: string } }) => { setGiven({ ...given, [name]: event.target.value }); };
  const text = (name: 'name' | 'position' | 'method' | 'conditions', maxLength: number, required: boolean) => (
    <Labeled id={`point-${name}`} label={t(`form.${name}`)} hint={t(`form.${name}Hint`)}>
      <input id={`point-${name}`} required={required} maxLength={maxLength} autoComplete="off" aria-describedby={`point-${name}-hint`} value={given[name]} onChange={set(name)} />
    </Labeled>
  );
  if (!open) {
    return (
      <div className="actions">
        <button type="button" onClick={() => { setOpen(true); }}>
          {t('points.add')}
        </button>
      </div>
    );
  }
  const { system, ...content } = given;
  return (
    <section {...card('workshop')} aria-labelledby="point-new">
      <h2 id="point-new">{t('points.add')}</h2>
      <form
        onSubmit={send(
          () => post('/measurement-points', { ...content, systemCode: systemCodeOf(system), ...limitsBody(limits) }),
          async () => {
            // Le point suivant est souvent sur la même classe, avec la même méthode : seul l'emplacement change.
            setGiven({ ...given, position: '' });
            await onSaved(t('points.saved'));
          },
        )}
      >
        <p className="hint">{t('form.lead')}</p>
        <Labeled id="point-class" label={t('form.class')}>
          <select id="point-class" required value={given.classId} onChange={set('classId')}>
            <option value="">{fleet('choose')}</option>
            {classes.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </Labeled>
        <div className="grid-2">
          {text('name', textLimits.name, true)}
          {text('position', textLimits.name, false)}
        </div>
        <div className="grid-2">
          {text('method', textLimits.note, true)}
          {text('conditions', textLimits.note, false)}
        </div>
        <SystemField id="point-system" label={t('form.system')} hint={t('form.systemHint')} systems={systems} value={given.system} onChange={(value) => { setGiven({ ...given, system: value }); }} />
        <Labeled id="point-unit" label={t('form.unit')} hint={t('form.unitHint')}>
          <select id="point-unit" required aria-describedby="point-unit-hint" value={given.unitCode} onChange={set('unitCode')}>
            <option value="">{fleet('choose')}</option>
            {units
              .filter(({ retired }) => !retired)
              .map(({ code, label, examples }) => (
                <option key={code} value={code}>
                  {examples === null ? label[locale] : t('form.unitOption', { unit: label[locale], examples: examples[locale] })}
                </option>
              ))}
          </select>
        </Labeled>
        <LimitFields id="point-new" unit={given.unitCode === '' ? null : unit(given.unitCode)} given={limits} onChange={setLimits} />
        <RefusalText answer={refusal} />
        <div className="actions">
          <SubmitButton busy={busy} label={t('form.save')} />
          <button type="button" className="secondary" onClick={() => { setOpen(false); }}>
            {fleet('cancel')}
          </button>
        </div>
      </form>
    </section>
  );
}
