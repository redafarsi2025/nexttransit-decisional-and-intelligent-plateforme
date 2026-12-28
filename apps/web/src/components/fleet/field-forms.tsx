'use client';
// Les formulaires de la saisie terrain (§9.6) : panne, compteur, contrôle, ordre de travail. Aucun n'attend le réseau :
// la saisie se garde sur le téléphone, puis part. Un formulaire commencé se retrouve tel quel, photos comprises.
import {
  causalConfidences,
  defectSeverities,
  fieldMoves,
  textLimits,
  type AttachmentTargetKind,
  type CausalConfidenceCode,
  type DefectSeverityCode,
  type FieldMove,
  type FieldResponse,
  type MeterKindCode,
  type WorkOrderStatusCode,
} from '@nexttransit/contracts';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useState, type ReactNode, type SyntheticEvent } from 'react';
import { hold, type NewEntry, type Photo, type Snapshot } from '../../lib/field-store';
import type { HeldEntry, Owner } from '../../lib/outbox';
import { Done, SeverityBadge, Submit, TimeField } from './asset-maintenance';
import { systemCodeOf, SystemField, useSystemName } from './asset-systems';
import { Instant, Labeled, MeterValue, nowIn, useCitedBounds } from './common';
import { serverNow, useDraft } from './field-state';
import { keyboardOf, measureOf, measurePattern, useUnitName } from './inspection-parts';

export type FieldAsset = FieldResponse['assets'][number];
export type FieldOrder = FieldResponse['workOrders'][number];
export interface FormProps {
  owner: Owner;
  snapshot: Snapshot;
  entries: HeldEntry[];
  asset: FieldAsset;
}
const positive = String.raw`\d{1,9}([.,]\d{1,3})?`;
const blank = (text: string) => (text.trim() === '' ? null : text);

/** Garde la saisie et ses photos d'un seul geste. Une saisie corrigée garde son identifiant : ses photos l'attendent. */
function useHold(owner: Owner, form: string, clear: () => Promise<void>, replaces: string | null) {
  const t = useTranslations('Field');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const submit = (entry: Omit<NewEntry, 'id' | 'form'>, values: object, photos: (id: string) => NewEntry[]) => (event: SyntheticEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setDone(null);
    setFailed(false);
    const id = replaces ?? crypto.randomUUID();
    void hold(owner, [{ ...entry, id, form: { form, values } }, ...photos(id)], form)
      .then(clear)
      .then(
        () => { setDone(t('kept')); },
        // Plus de place sur le téléphone : le formulaire reste rempli, rien n'est dit enregistré.
        () => { setFailed(true); },
      )
      .finally(() => { setBusy(false); });
  };
  const status = (
    <>
      {failed && (
        <p className="problem" role="alert">
          {t('notKept')}
        </p>
      )}
      <Done text={done} />
    </>
  );
  return { busy, submit, status };
}

/** Les photos choisies, avec leur nom. Elles partent après la saisie qu'elles prouvent. */
function PhotoField({ photos, onChange, max }: { photos: Photo[]; onChange: (photos: Photo[]) => void; max: number }) {
  const t = useTranslations('Field.photo');
  const attachments = useTranslations('Attachments');
  const locale = useLocale();
  const id = useId();
  const [refused, setRefused] = useState<'tooLarge' | 'unreadable' | null>(null);
  const size = new Intl.NumberFormat(locale, { numberingSystem: 'latn', style: 'unit', unit: 'megabyte', maximumFractionDigits: 1 }).format(max / 1024 / 1024);
  const add = async (files: File[]) => {
    const light = files.filter((file) => file.size <= max);
    setRefused(light.length < files.length ? 'tooLarge' : null);
    try {
      onChange([...photos, ...(await Promise.all(light.map(async (file) => ({ name: file.name.slice(-textLimits.fileName), bytes: await file.arrayBuffer() }))))]);
    } catch {
      setRefused('unreadable');
    }
  };
  return (
    <div className="field">
      <label htmlFor={id}>{t('label')}</label>
      <input
        id={id}
        type="file"
        multiple
        accept="image/jpeg,image/png"
        aria-describedby={`${id}-hint`}
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          // Reprendre la même photo après l'avoir retirée doit marcher.
          event.target.value = '';
          void add(files);
        }}
      />
      <p className="hint" id={`${id}-hint`}>
        {t('hint', { size })} {attachments('privacy')}
      </p>
      {refused && (
        <p className="problem" role="alert">
          {t(refused, { size })}
        </p>
      )}
      {photos.length > 0 && (
        <ul className="cells">
          {photos.map(({ name }, at) => (
            <li key={`${String(at)}-${name}`}>
              <bdi>{name}</bdi>{' '}
              <button type="button" className="link" onClick={() => { onChange(photos.filter((_, index) => index !== at)); }}>
                {t('remove')}
                <span className="visually-hidden"> {name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
const photoEntries = (photos: Photo[], target: AttachmentTargetKind, about: string, to: { id: string } | { entry: string; field: string }, nature: 'PHOTO' | 'PHOTO_AFTER' = 'PHOTO') =>
  photos.map((photo): NewEntry => ({
    kind: 'PHOTO',
    path: '/attachments',
    body: { target, nature, targetId: 'id' in to ? to.id : '' },
    needs: 'id' in to ? [] : [{ entry: to.entry, field: to.field, at: 'targetId' }],
    about,
    photo,
  }));

// ————— Panne —————

export function DefectForm({ owner, snapshot, asset }: FormProps) {
  const t = useTranslations('Maintenance.defects');
  const f = useTranslations('Field.defect');
  const sy = useTranslations('Maintenance.system');
  const m = useTranslations('Maintenance');
  const fleet = useTranslations('Fleet');
  const bounds = useCitedBounds();
  const { timeZone, systems, maxFileBytes } = snapshot.data;
  const systemName = useSystemName(systems);
  const form = `DEFECT:${asset.id}`;
  const draft = useDraft<{ severity: DefectSeverityCode | ''; system: string; description: string; observedAt: string; immobilize: boolean }>(owner, form, {
    severity: '',
    system: '',
    description: '',
    observedAt: nowIn(timeZone, serverNow(snapshot)),
    immobilize: false,
  });
  const { values, change, photos, changePhotos } = draft;
  const { busy, submit, status } = useHold(owner, form, draft.clear, draft.replaces);
  const canStop = asset.can.stop && asset.stoppedSince === null;
  const alike = asset.openDefects.filter(({ systemCode }) => values.system !== '' && systemCode === systemCodeOf(values.system));
  const body = {
    severity: values.severity,
    systemCode: systemCodeOf(values.system),
    description: values.description,
    observedAt: values.observedAt,
    immobilize: canStop && values.immobilize,
    seenStop: asset.stopVersion,
  };
  return (
    <form
      aria-label={t('report')}
      onSubmit={submit({ kind: 'DEFECT', path: `/assets/${asset.id}/defects`, body, about: asset.code }, values, (entry) =>
        photoEntries(photos, 'DEFECT', asset.code, { entry, field: 'defectId' }),
      )}
    >
      <Labeled id="field-severity" label={t('severity')} hint={t('severityHint')}>
        <select id="field-severity" required aria-describedby="field-severity-hint" value={values.severity} onChange={(event) => { change({ severity: event.target.value as DefectSeverityCode }); }}>
          <option value="">{fleet('choose')}</option>
          {defectSeverities.map((one) => (
            <option key={one} value={one}>
              {m(`severity.${one}`)}
            </option>
          ))}
        </select>
      </Labeled>
      <SystemField id="field-system" label={sy('label')} hint={sy('reportHint')} systems={systems} value={values.system} onChange={(system) => { change({ system }); }} />
      {alike.map(({ id, severity, systemCode, observedAt }) => (
        <p className="warning" key={id}>
          {f.rich('alike', {
            system: systemName(systemCode),
            date: () => <Instant value={observedAt} timeZone={timeZone} />,
            severity: () => <SeverityBadge severity={severity} />,
          })}
        </p>
      ))}
      <Labeled id="field-description" label={t('description')} hint={t('descriptionHint', bounds)}>
        <textarea
          id="field-description"
          required
          maxLength={textLimits.text}
          aria-describedby="field-description-hint"
          value={values.description}
          onChange={(event) => { change({ description: event.target.value }); }}
        />
      </Labeled>
      <PhotoField photos={photos} onChange={changePhotos} max={maxFileBytes} />
      <TimeField id="field-observed" label={t('observedAt')} active={{ timeZone }} value={values.observedAt} onChange={(observedAt) => { change({ observedAt }); }} now={() => serverNow(snapshot)} />
      {canStop && (
        <div className="field">
          <label className="check">
            <input type="checkbox" aria-describedby="field-immobilize-hint" checked={values.immobilize} onChange={(event) => { change({ immobilize: event.target.checked }); }} />
            {t('immobilize')}
          </label>
          <p className="hint" id="field-immobilize-hint">
            {f('immobilizeHint')}
          </p>
        </div>
      )}
      {status}
      <Submit busy={busy} disabled={!draft.ready}>
        {t('submit')}
      </Submit>
    </form>
  );
}

// ————— Compteur —————

export function ReadingForm({ owner, snapshot, asset }: FormProps) {
  const t = useTranslations('Fleet.reading');
  const f = useTranslations('Field.reading');
  const fleet = useTranslations('Fleet');
  const assets = useTranslations('Assets');
  const { timeZone } = snapshot.data;
  const form = `READING:${asset.id}`;
  const [only] = asset.meters;
  const draft = useDraft<{ kind: MeterKindCode | ''; value: string; readAt: string }>(owner, form, {
    kind: asset.meters.length === 1 && only ? only.kind : '',
    value: '',
    readAt: nowIn(timeZone, serverNow(snapshot)),
  });
  const { values, change } = draft;
  const { busy, submit, status } = useHold(owner, form, draft.clear, draft.replaces);
  const last = asset.meters.find(({ kind }) => kind === values.kind);
  return (
    <form
      aria-label={t('title')}
      onSubmit={submit({ kind: 'READING', path: `/assets/${asset.id}/readings`, body: { ...values, value: measureOf(values.value) }, about: asset.code }, values, () => [])}
    >
      <Labeled id="field-meter" label={t('meter')}>
        <select id="field-meter" required value={values.kind} onChange={(event) => { change({ kind: event.target.value as MeterKindCode }); }}>
          <option value="">{fleet('choose')}</option>
          {asset.meters.map(({ kind }) => (
            <option key={kind} value={kind}>
              {assets(`meterKind.${kind}`)}
            </option>
          ))}
        </select>
      </Labeled>
      <Labeled
        id="field-value"
        label={t('value')}
        hint={
          last &&
          (last.lastValue === null
            ? f('noLast')
            : f.rich('last', {
                value: () => <MeterValue value={last.lastValue} unitCode={last.unitCode} />,
                date: () => <Instant value={last.lastReadAt} timeZone={timeZone} />,
              }))
        }
      >
        <input
          id="field-value"
          required
          inputMode="decimal"
          pattern={positive}
          dir="ltr"
          autoComplete="off"
          aria-describedby={last && 'field-value-hint'}
          value={values.value}
          onChange={(event) => { change({ value: event.target.value }); }}
        />
      </Labeled>
      <TimeField id="field-read-at" label={t('readAt')} active={{ timeZone }} value={values.readAt} onChange={(readAt) => { change({ readAt }); }} now={() => serverNow(snapshot)} />
      {status}
      <Submit busy={busy} disabled={!draft.ready}>
        {t('submit')}
      </Submit>
    </form>
  );
}

// ————— Contrôle —————

export function InspectionForm({ owner, snapshot, asset }: FormProps) {
  const t = useTranslations('Inspections.record');
  const assets = useTranslations('Assets');
  const { timeZone, units, maxFileBytes } = snapshot.data;
  const unit = useUnitName(units);
  const points = snapshot.data.points.filter(({ classId }) => classId === asset.classId);
  const form = `INSPECTION:${asset.id}`;
  const draft = useDraft<{ inspectedAt: string; note: string; measures: Partial<Record<string, string>>; meters: Partial<Record<MeterKindCode, string>> }>(owner, form, {
    inspectedAt: nowIn(timeZone, serverNow(snapshot)),
    note: '',
    measures: {},
    meters: {},
  });
  const { values, change, photos, changePhotos } = draft;
  const { busy, submit, status } = useHold(owner, form, draft.clear, draft.replaces);
  const measurements = points.flatMap(({ id }) => {
    const value = blank(values.measures[id] ?? '');
    return value === null ? [] : [{ pointId: id, value: measureOf(value) }];
  });
  const readings = asset.meters.flatMap(({ kind }) => {
    const value = blank(values.meters[kind] ?? '');
    return value === null ? [] : [{ kind, value: measureOf(value) }];
  });
  const body = { inspectedAt: values.inspectedAt, note: blank(values.note), measurements, readings };
  return (
    <form
      aria-label={t('title')}
      onSubmit={submit({ kind: 'INSPECTION', path: `/assets/${asset.id}/inspections`, body, about: asset.code }, values, (entry) =>
        photoEntries(photos, 'INSPECTION', asset.code, { entry, field: 'inspectionId' }),
      )}
    >
      <p className="hint">{t('hint')}</p>
      <div className="grid-2 align-start">
        {points.map(({ id, name, position, method, unitCode }) => (
          <Labeled key={id} id={`field-${id}`} label={t('value', { point: position === null ? name : t('pointAt', { name, position }), unit: unit(unitCode) })} hint={<bdi>{method}</bdi>}>
            <input
              id={`field-${id}`}
              required={measurements.length === 0}
              inputMode={keyboardOf(unitCode)}
              pattern={measurePattern}
              dir="ltr"
              autoComplete="off"
              aria-describedby={`field-${id}-hint`}
              value={values.measures[id] ?? ''}
              onChange={(event) => { change({ measures: { ...values.measures, [id]: event.target.value } }); }}
            />
          </Labeled>
        ))}
        {asset.can.read &&
          asset.meters.map(({ kind, unitCode }) => (
            <Labeled key={kind} id={`field-meter-${kind}`} label={t('meter', { kind: assets(`meterKind.${kind}`), unit: unit(unitCode) })} hint={t('metersHint')}>
              <input
                id={`field-meter-${kind}`}
                inputMode="decimal"
                pattern={positive}
                dir="ltr"
                autoComplete="off"
                aria-describedby={`field-meter-${kind}-hint`}
                value={values.meters[kind] ?? ''}
                onChange={(event) => { change({ meters: { ...values.meters, [kind]: event.target.value } }); }}
              />
            </Labeled>
          ))}
      </div>
      <Labeled id="field-note" label={t('note')}>
        <input id="field-note" maxLength={textLimits.note} autoComplete="off" value={values.note} onChange={(event) => { change({ note: event.target.value }); }} />
      </Labeled>
      <PhotoField photos={photos} onChange={changePhotos} max={maxFileBytes} />
      <TimeField id="field-inspected-at" label={t('inspectedAt')} active={{ timeZone }} value={values.inspectedAt} onChange={(inspectedAt) => { change({ inspectedAt }); }} now={() => serverNow(snapshot)} />
      {status}
      <Submit busy={busy} disabled={!draft.ready}>
        {t('submit')}
      </Submit>
    </form>
  );
}

// ————— Ordre de travail —————

interface OrderNow {
  status: WorkOrderStatusCode;
  noParts: boolean;
  /** Version à présenter au prochain changement, et la saisie en attente qui la donnera. */
  step: number;
  after: string | null;
}
/** L'ordre tel qu'il sera une fois les saisies en attente reçues, ou reçues depuis la dernière lecture. */
export function orderNow(order: FieldOrder, entries: HeldEntry[], { readAt }: Snapshot): OrderNow {
  const own = entries.filter(
    ({ path, state, receivedAt }) => path.startsWith(`/work-orders/${order.id}/`) && (state === 'WAITING' || (state === 'RECEIVED' && receivedAt !== undefined && receivedAt > readAt)),
  );
  const last = own.findLast(({ kind }) => kind === 'WORK_ORDER_STATUS');
  return {
    status: (last?.body['to'] as WorkOrderStatusCode | undefined) ?? order.status,
    noParts: order.noParts || own.some(({ kind }) => kind === 'NO_PARTS'),
    step: order.step,
    after: last?.id ?? null,
  };
}
const movesFrom: Partial<Record<WorkOrderStatusCode, readonly FieldMove[]>> = {
  APPROVED: ['IN_PROGRESS', 'WAITING_PARTS'],
  WAITING_PARTS: ['IN_PROGRESS'],
  IN_PROGRESS: ['TO_VERIFY', 'WAITING_PARTS'],
};

const orderForms = ['labour', 'part', 'noParts', 'finding', 'photo'] as const;
type OrderForm = (typeof orderForms)[number];

export function OrderForms({ order, ...props }: FormProps & { order: FieldOrder }) {
  const t = useTranslations('Field.order');
  const m = useTranslations('Maintenance');
  const w = useTranslations('Maintenance.workOrder');
  const { owner, snapshot, entries, asset } = props;
  const [chosen, setChosen] = useState<OrderForm | null>(null);
  const now = orderNow(order, entries, snapshot);
  const about = `${asset.code} · ${String(order.number)}`;
  const moves = (movesFrom[now.status] ?? []).filter((one) => fieldMoves.includes(one));
  const { busy, submit, status } = useHold(owner, `MOVE:${order.id}`, () => Promise.resolve(), null);
  const working = now.status === 'IN_PROGRESS' || now.status === 'WAITING_PARTS';
  const offered: Record<OrderForm, boolean> = {
    labour: working,
    part: (working || now.status === 'APPROVED') && !now.noParts,
    noParts: now.status === 'IN_PROGRESS' && !now.noParts,
    finding: working,
    photo: now.status !== 'PROPOSED',
  };
  const labels: Record<OrderForm, string> = {
    labour: w('labourSubmit'),
    part: w('partSubmit'),
    noParts: w('noPartsTitle'),
    finding: w('findingSubmit'),
    photo: t('photoAfter'),
  };
  const form = chosen !== null && offered[chosen] ? chosen : null;
  const part = { ...props, order, about };
  return (
    <li>
      <div className="defect-head">
        <strong>{m('workOrders.number', { number: order.number })}</strong>
        <span className="badge">{m(`woKind.${order.kind}`)}</span>
        <span className={`badge work-order-${now.status.toLowerCase().replaceAll('_', '-')}`}>{m(`woStatus.${now.status}`)}</span>
      </div>
      <p className="description">
        <bdi>{order.description}</bdi>
      </p>
      {moves.length > 0 && (
        <div className="actions">
          {moves.map((to) => (
            <button
              key={to}
              type="button"
              className={to === 'WAITING_PARTS' ? 'secondary' : undefined}
              disabled={busy}
              onClick={(event) => {
                submit(
                  {
                    kind: 'WORK_ORDER_STATUS',
                    path: `/work-orders/${order.id}/status`,
                    body: { to, reason: null, seen: { status: now.status, step: now.step } },
                    needs: now.after === null ? [] : [{ entry: now.after, field: 'step', at: 'seen.step' }],
                    about,
                  },
                  {},
                  () => [],
                )(event);
              }}
            >
              {m(`move.${to}`)}
            </button>
          ))}
        </div>
      )}
      {status}
      <div className="filters" role="group" aria-label={t('add')}>
        {orderForms
          .filter((one) => offered[one])
          .map((one) => (
            <button key={one} type="button" className="secondary" aria-pressed={form === one} onClick={() => { setChosen(form === one ? null : one); }}>
              {labels[one]}
            </button>
          ))}
      </div>
      {form === 'labour' && <LabourForm {...part} label={labels.labour} />}
      {form === 'part' && <PartForm {...part} label={labels.part} />}
      {form === 'noParts' && <NoPartsForm {...part} label={labels.noParts} />}
      {form === 'finding' && <FindingForm {...part} label={labels.finding} />}
      {form === 'photo' && <PhotoAfterForm {...part} label={labels.photo} />}
    </li>
  );
}
type OrderFormProps = FormProps & { order: FieldOrder; about: string; label: string };

function LabourForm({ owner, snapshot, order, about, label }: OrderFormProps) {
  const t = useTranslations('Maintenance.workOrder');
  const { timeZone } = snapshot.data;
  const form = `LABOUR:${order.id}`;
  const draft = useDraft(owner, form, { startedAt: '', endedAt: '' });
  const { values, change } = draft;
  const { busy, submit, status } = useHold(owner, form, draft.clear, draft.replaces);
  const now = () => serverNow(snapshot);
  return (
    <form aria-label={label} onSubmit={submit({ kind: 'LABOUR', path: `/work-orders/${order.id}/labour`, body: values, about }, values, () => [])}>
      <TimeField id={`labour-start-${order.id}`} label={t('labourStart')} active={{ timeZone }} value={values.startedAt} onChange={(startedAt) => { change({ startedAt }); }} now={now} />
      <TimeField id={`labour-end-${order.id}`} label={t('labourEnd')} active={{ timeZone }} value={values.endedAt} onChange={(endedAt) => { change({ endedAt }); }} now={now} />
      {status}
      <Submit busy={busy} disabled={!draft.ready}>
        {label}
      </Submit>
    </form>
  );
}

function PartForm({ owner, order, about, label }: OrderFormProps) {
  const t = useTranslations('Maintenance.workOrder');
  const form = `PART:${order.id}`;
  const draft = useDraft(owner, form, { designation: '', quantity: '', supplier: '' });
  const { values, change } = draft;
  const { busy, submit, status } = useHold(owner, form, draft.clear, draft.replaces);
  const id = (name: string) => `${name}-${order.id}`;
  return (
    <form
      aria-label={label}
      onSubmit={submit(
        { kind: 'PART', path: `/work-orders/${order.id}/parts`, body: { ...values, quantity: measureOf(values.quantity), supplier: blank(values.supplier) }, about },
        values,
        () => [],
      )}
    >
      <Labeled id={id('designation')} label={t('designation')}>
        <input id={id('designation')} required maxLength={textLimits.title} value={values.designation} onChange={(event) => { change({ designation: event.target.value }); }} />
      </Labeled>
      <Labeled id={id('quantity')} label={t('quantity')}>
        <input id={id('quantity')} required dir="ltr" inputMode="decimal" pattern={positive} value={values.quantity} onChange={(event) => { change({ quantity: event.target.value }); }} />
      </Labeled>
      <Labeled id={id('supplier')} label={t('supplier')} hint={t('optional')}>
        <input id={id('supplier')} maxLength={textLimits.title} aria-describedby={`${id('supplier')}-hint`} value={values.supplier} onChange={(event) => { change({ supplier: event.target.value }); }} />
      </Labeled>
      {status}
      <Submit busy={busy} disabled={!draft.ready}>
        {label}
      </Submit>
    </form>
  );
}

function NoPartsForm({ owner, order, about, label }: OrderFormProps) {
  const t = useTranslations('Maintenance.workOrder');
  const form = `NO_PARTS:${order.id}`;
  const draft = useDraft(owner, form, { reason: '' });
  const { values, change } = draft;
  const { busy, submit, status } = useHold(owner, form, draft.clear, draft.replaces);
  return (
    <form aria-label={label} onSubmit={submit({ kind: 'NO_PARTS', path: `/work-orders/${order.id}/no-parts`, body: values, about }, values, () => [])}>
      <Labeled id={`reason-${order.id}`} label={t('noPartsReason')}>
        <input id={`reason-${order.id}`} required maxLength={textLimits.note} value={values.reason} onChange={(event) => { change({ reason: event.target.value }); }} />
      </Labeled>
      {status}
      <Submit busy={busy} disabled={!draft.ready}>
        {t('noPartsSubmit')}
      </Submit>
    </form>
  );
}

function FindingForm({ owner, snapshot, order, about, label }: OrderFormProps) {
  const t = useTranslations('Maintenance.workOrder');
  const sy = useTranslations('Maintenance.system');
  const m = useTranslations('Maintenance');
  const fleet = useTranslations('Fleet');
  const form = `FINDING:${order.id}`;
  const draft = useDraft<{ cause: string; system: string; confidence: CausalConfidenceCode | '' }>(owner, form, { cause: '', system: '', confidence: '' });
  const { values, change } = draft;
  const { busy, submit, status } = useHold(owner, form, draft.clear, draft.replaces);
  const id = (name: string) => `${name}-${order.id}`;
  const body = { cause: values.cause, confidence: values.confidence, systemCode: systemCodeOf(values.system) };
  return (
    <form aria-label={label} onSubmit={submit({ kind: 'FINDING', path: `/work-orders/${order.id}/findings`, body, about }, values, () => [])}>
      <Labeled id={id('cause')} label={t('cause')} hint={t('causeHint')}>
        <textarea id={id('cause')} required maxLength={textLimits.text} aria-describedby={`${id('cause')}-hint`} value={values.cause} onChange={(event) => { change({ cause: event.target.value }); }} />
      </Labeled>
      <SystemField id={id('system')} label={sy('repaired')} hint={sy('repairedHint')} systems={snapshot.data.systems} value={values.system} onChange={(system) => { change({ system }); }} />
      <Labeled id={id('confidence')} label={t('confidence')}>
        <select id={id('confidence')} required value={values.confidence} onChange={(event) => { change({ confidence: event.target.value as CausalConfidenceCode }); }}>
          <option value="">{fleet('choose')}</option>
          {causalConfidences.map((one) => (
            <option key={one} value={one}>
              {m(`confidence.${one}`)}
            </option>
          ))}
        </select>
      </Labeled>
      {status}
      <Submit busy={busy} disabled={!draft.ready}>
        {label}
      </Submit>
    </form>
  );
}

function PhotoAfterForm({ owner, snapshot, order, about, label }: OrderFormProps): ReactNode {
  const t = useTranslations('Field');
  const form = `PHOTO_AFTER:${order.id}`;
  const { photos, changePhotos, clear, ready } = useDraft(owner, form, {});
  const [state, setState] = useState<'kept' | 'notKept' | null>(null);
  return (
    <form
      aria-label={label}
      onSubmit={(event) => {
        event.preventDefault();
        if (photos.length === 0) return;
        void hold(owner, photoEntries(photos, 'WORK_ORDER', about, { id: order.id }, 'PHOTO_AFTER'), form)
          .then(clear)
          .then(() => { setState('kept'); }, () => { setState('notKept'); });
      }}
    >
      <PhotoField photos={photos} onChange={changePhotos} max={snapshot.data.maxFileBytes} />
      {state === 'notKept' && (
        <p className="problem" role="alert">
          {t('notKept')}
        </p>
      )}
      <Done text={state === 'kept' ? t('kept') : null} />
      <Submit busy={false} disabled={!ready || photos.length === 0}>
        {label}
      </Submit>
    </form>
  );
}
