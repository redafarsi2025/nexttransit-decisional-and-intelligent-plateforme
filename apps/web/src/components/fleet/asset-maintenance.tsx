'use client';
// Anomalies et immobilisation d'un actif, sur sa fiche (§11.6, §21) : signaler, trier ou rejeter avec motif, déclarer
// une immobilisation et remettre en service. Les droits affichés ne sont qu'une aide : l'API et la base décident.
import {
  textLimits,
  defectSeverities,
  downtimeCauses,
  type AssetInspectionsResponse,
  type AssetServiceDuesResponse,
  type AssetSystemsResponse,
  type DecisionCasesResponse,
  type DefectSeverityCode,
  type DefectsResponse,
  type DowntimeCauseCode,
  type DowntimesResponse,
  type MeasurementUnitsResponse,
  type ReportedDefectResponse,
  type ToSettleResponse,
  type WorkOrdersResponse,
} from '@nexttransit/contracts';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type ReactNode, type SyntheticEvent } from 'react';
import { post, type Answer } from '../../lib/api';
import { card } from '../card';
import { AssetInspections } from './asset-inspections';
import { AssetServices } from './asset-services';
import { SystemBadge, systemAnswer, systemCodeOf, SystemField, useSystemName, type Systems } from './asset-systems';
import { AttachedFiles } from './attachments';
import { Failed, Instant, Labeled, Loading, nowIn, RefusalText, useCitedBounds, useLoad, type Active } from './common';
import { DecisionCasesPanel } from './decision-cases';
import { limitReached, useMeasure, type FollowedPoint } from './inspection-parts';
import { WorkOrdersPanel } from './work-orders';
import { settleCount, ToSettle } from './to-settle';
import { ShortList, useShowView, View } from './views';

type Defect = DefectsResponse['items'][number];
type Downtime = DowntimesResponse['items'][number];

/** Un signalement préparé depuis une mesure : la personne le relit, choisit la gravité, puis l'envoie. */
interface Draft {
  system: string;
  description: string;
  observedAt: string;
}

const rank: Record<DefectSeverityCode, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };

/** Envoie un formulaire une fois, garde le refus et dit quand c'est fait. */
export function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Answer<unknown> | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const send = (path: string, body: unknown, after: (data: unknown) => Promise<string>) => {
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    setDone(null);
    void post(path, body).then(async (answer) => {
      setBusy(false);
      if (!answer.ok) {
        setRefusal(answer);
        return;
      }
      setDone(await after(answer.data));
    });
  };
  return { busy, refusal, done, send };
}

/** Un arrêt planifié dont la fin, ou l'instant présent s'il dure, dépasse la fin prévue (O-03, HYPOTHÈSE). */
function overran(one: Downtime): boolean {
  if (!one.planned || one.plannedEndAt === null) return false;
  const end = one.endedAt === null ? Date.now() : Date.parse(one.endedAt);
  return end > Date.parse(one.plannedEndAt);
}

export function TimeField({
  id,
  label,
  active,
  value,
  onChange,
  required = true,
  now = () => new Date(),
}: {
  id: string;
  label: string;
  active: Pick<Active, 'timeZone'>;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  /** L'heure juste, quand l'horloge du téléphone ne l'est pas. */
  now?: () => Date;
}) {
  const t = useTranslations('Maintenance.defects');
  const fleet = useTranslations('Fleet');
  return (
    <Labeled id={id} label={label} hint={t('timeHint', { timeZone: active.timeZone })}>
      <div className="inline">
        <input
          id={id}
          type="datetime-local"
          required={required}
          dir="ltr"
          aria-describedby={`${id}-hint`}
          value={value}
          onChange={(event) => { onChange(event.target.value); }}
        />
        <button type="button" className="secondary" onClick={() => { onChange(nowIn(active.timeZone, now())); }}>
          {fleet('now')}
        </button>
      </div>
    </Labeled>
  );
}

export function Submit({ busy, disabled = false, children }: { busy: boolean; disabled?: boolean; children: ReactNode }) {
  const fleet = useTranslations('Fleet');
  return (
    <div className="actions">
      <button type="submit" disabled={busy || disabled} aria-busy={busy}>
        {busy ? fleet('working') : children}
      </button>
    </div>
  );
}

export function Done({ text }: { text: string | null }) {
  return text === null ? null : (
    <p className="success" role="status">
      {text}
    </p>
  );
}

export function AssetMaintenance({
  assetId,
  active,
  retired,
  services,
  inspections,
  onChanged,
  onInspected,
}: {
  assetId: string;
  active: Active;
  retired: boolean;
  services: AssetServiceDuesResponse;
  inspections: AssetInspectionsResponse;
  onChanged: () => Promise<void>;
  /** Une inspection relève aussi des compteurs : toute la fiche se relit. */
  onInspected: () => Promise<void>;
}) {
  const defects = useLoad<DefectsResponse>(`/assets/${assetId}/defects`);
  const downtimes = useLoad<DowntimesResponse>(`/assets/${assetId}/downtimes`);
  const orders = useLoad<WorkOrdersResponse>(`/assets/${assetId}/work-orders`);
  const systems = useLoad<AssetSystemsResponse>('/asset-systems');
  const units = useLoad<MeasurementUnitsResponse>('/measurement-units');
  const inspection = useTranslations('Inspections');
  const measure = useMeasure(units.data?.items ?? []);
  const showView = useShowView();
  const [draft, setDraft] = useState<Draft | null>(null);
  const readsCases = active.permissions.includes('decision_case.read');
  const cases = useLoad<DecisionCasesResponse>(readsCases ? `/assets/${assetId}/decision-cases` : null);
  const settle = useLoad<ToSettleResponse>(`/assets/${assetId}/to-settle`);
  const problem = settle.failure ?? defects.failure ?? downtimes.failure ?? orders.failure ?? systems.failure ?? units.failure ?? cases.failure;
  if (problem) return <Failed failure={problem} />;
  if (!settle.data || !defects.data || !downtimes.data || !orders.data || !systems.data || !units.data || (readsCases && !cases.data)) return <Loading />;
  // Un ordre de travail ouvert : la remise en service passe par sa signature (M-10), pas par la fin directe.
  const orderOpen = orders.data.items.some(({ status }) => status !== 'CLOSED' && status !== 'CANCELLED');
  const can = (permission: string) => active.permissions.includes(permission);
  const open = downtimes.data.items.find(({ endedAt }) => endedAt === null) ?? null;
  const reload = async () => {
    await Promise.all([settle.reload(), defects.reload(), downtimes.reload(), orders.reload(), cases.reload(), onChanged()]);
  };
  const report = ({ name, position, systemCode, unitCode, latest, limits }: FollowedPoint) => {
    if (!latest) return;
    showView('state');
    const near = (value: string | null | undefined, text: 'low' | 'high') => (value == null ? [] : [inspection(`limits.${text}`, { value: measure(unitCode, value) })]);
    setDraft({
      system: systemAnswer(systemCode),
      description: [
        inspection('asset.reportText', { point: position === null ? name : inspection('record.pointAt', { name, position }), value: measure(unitCode, latest.value) }),
        ...near(limits?.lowLimit, 'low'),
        ...near(limits?.highLimit, 'high'),
      ]
        .join('\n')
        // Les marques de sens de lecture servent à l'écran, pas à un texte enregistré.
        .replace(/[\u2068\u2069]/g, ''),
      observedAt: nowIn(active.timeZone, new Date(latest.measuredAt)),
    });
  };
  const canReport = !retired && can('defect.report');
  // Ce qui attend un geste se lit sur l'onglet, même fermé.
  const toSettle = settleCount(settle.data);
  const toTreat = toSettle + defects.data.items.filter(({ status }) => status === 'REPORTED' || status === 'TRIAGED').length + (open === null ? 0 : 1);
  const toService = services.items.filter(({ state }) => state === 'OVERDUE' || state === 'DUE').length + inspections.points.filter(limitReached).length;
  const ongoing = orders.data.items.filter(({ status }) => status !== 'CLOSED' && status !== 'CANCELLED').length;
  return (
    <>
    <View id="state" count={toTreat}>
      {toSettle > 0 && <ToSettle data={settle.data} systems={systems.data.items} timeZone={active.timeZone} onSettled={reload} />}
      <div className="grid-2 align-start">
        <DowntimePanel
          assetId={assetId}
          active={active}
          open={open}
          history={downtimes.data}
          canDeclare={!retired && (can('downtime.declare') || can('downtime.plan'))}
          canRelease={can('downtime.release')}
          orderOpen={orderOpen}
          onChanged={reload}
        />
        <DefectsPanel
          assetId={assetId}
          active={active}
          list={defects.data}
          systems={systems.data.items}
          draft={draft}
          canReport={canReport}
          canImmobilize={!retired && open === null && can('downtime.declare')}
          canTriage={can('defect.triage')}
          onChanged={reload}
        />
      </div>
    </View>
    <View id="care" count={toService}>
      <AssetInspections
        assetId={assetId}
        active={active}
        data={inspections}
        systems={systems.data.items}
        units={units.data.items}
        onReport={canReport ? report : null}
        onChanged={onInspected}
      />
      <AssetServices assetId={assetId} active={active} data={services} systems={systems.data.items} onChanged={reload} />
    </View>
    <View id="orders" count={ongoing}>
      <WorkOrdersPanel
        active={active}
        retired={retired}
        assetId={assetId}
        list={orders.data}
        defects={defects.data.items}
        systems={systems.data.items}
        onChanged={reload}
      />
      {cases.data && (
        <DecisionCasesPanel
          active={active}
          retired={retired}
          assetId={assetId}
          list={cases.data}
          defects={defects.data.items}
          onChanged={reload}
        />
      )}
    </View>
    </>
  );
}

export function SeverityBadge({ severity }: { severity: DefectSeverityCode }) {
  const t = useTranslations('Maintenance');
  return <span className={`badge severity-${severity.toLowerCase()}`}>{t(`severity.${severity}`)}</span>;
}

// ————— Immobilisation —————

function DowntimePanel({
  assetId,
  active,
  open,
  history,
  canDeclare,
  canRelease,
  orderOpen,
  onChanged,
}: {
  assetId: string;
  active: Active;
  open: Downtime | null;
  history: DowntimesResponse;
  canDeclare: boolean;
  canRelease: boolean;
  orderOpen: boolean;
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations('Maintenance.downtime');
  const m = useTranslations('Maintenance');
  const fleet = useTranslations('Fleet');
  return (
    <section {...card('time')} aria-labelledby="downtime-title">
      <h2 id="downtime-title">{t('title')}</h2>
      {open === null ? (
        <p className="muted">{t('available')}</p>
      ) : (
        <div className="stack">
          <p>
            <span className="badge immobilized">{t('immobilizedSince')}</span>{' '}
            <Instant value={open.startedAt} timeZone={active.timeZone} />
          </p>
          <dl className="facts">
            <dt>{t('cause')}</dt>
            <dd>
              {m(`cause.${open.cause}`)} <span className="muted">({t(open.planned ? 'planned' : 'unplanned')})</span>
            </dd>
            {open.plannedEndAt !== null && (
              <>
                <dt>{t('plannedEndAt')}</dt>
                <dd>
                  <Instant value={open.plannedEndAt} timeZone={active.timeZone} />
                </dd>
              </>
            )}
            {open.note !== null && (
              <>
                <dt>{t('note')}</dt>
                <dd>
                  <bdi>{open.note}</bdi>
                </dd>
              </>
            )}
          </dl>
          {open.planned && <p className="hint">{t('overrunHint')}</p>}
          {orderOpen && <p className="hint">{t('workOrderOpen')}</p>}
          {canRelease && !orderOpen && <EndForm downtime={open} active={active} onChanged={onChanged} />}
        </div>
      )}
      {open === null && canDeclare && <DeclareForm assetId={assetId} active={active} onChanged={onChanged} />}

      <h3>{t('history')}</h3>
      {history.items.length === 0 ? (
        <p className="muted">{t('none')}</p>
      ) : (
        <ShortList items={history.items} cut={history.truncated} tall>
          {(shown) => (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">{t('cause')}</th>
                    <th scope="col">{t('startedAt')}</th>
                    <th scope="col">{t('finish')}</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((one) => (
                    <tr key={one.id}>
                      <td>
                        {m(`cause.${one.cause}`)}
                        <p className="hint">{t(one.planned ? 'planned' : 'unplanned')}</p>
                        {overran(one) && <p className="reason">{t('overran')}</p>}
                      </td>
                      <td>
                        <Instant value={one.startedAt} timeZone={active.timeZone} />
                      </td>
                      <td>
                        {one.endedAt === null ? (
                          <span className="badge immobilized">{t('ongoing')}</span>
                        ) : (
                          <Instant value={one.endedAt} timeZone={active.timeZone} />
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
      {history.truncated && <p className="hint">{fleet('truncated', { count: history.items.length })}</p>}
    </section>
  );
}

function DeclareForm({ assetId, active, onChanged }: { assetId: string; active: Active; onChanged: () => Promise<void> }) {
  const t = useTranslations('Maintenance.downtime');
  const m = useTranslations('Maintenance');
  const fleet = useTranslations('Fleet');
  const causes = downtimeCauses.filter((cause) =>
    active.permissions.includes(cause === 'BREAKDOWN' ? 'downtime.declare' : 'downtime.plan'),
  );
  const [cause, setCause] = useState<DowntimeCauseCode | ''>(causes.length === 1 ? (causes[0] ?? '') : '');
  const [startedAt, setStartedAt] = useState('');
  const [plannedEndAt, setPlannedEndAt] = useState('');
  const [note, setNote] = useState('');
  const { busy, refusal, done, send } = useSubmit();
  const planned = cause !== '' && cause !== 'BREAKDOWN';
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    send(`/assets/${assetId}/downtimes`, { cause, startedAt, plannedEndAt: planned ? plannedEndAt : null, note }, async () => {
      setStartedAt('');
      setPlannedEndAt('');
      setNote('');
      await onChanged();
      return t('declared');
    });
  };
  return (
    <details className="gesture">
      <summary id="declare-title">{t('declare')}</summary>
      <form onSubmit={submit} aria-labelledby="declare-title">
        <Labeled id="downtime-cause" label={t('cause')}>
          <select id="downtime-cause" required value={cause} onChange={(event) => { setCause(event.target.value as DowntimeCauseCode); }}>
            <option value="">{fleet('choose')}</option>
            {causes.map((one) => (
              <option key={one} value={one}>
                {m(`cause.${one}`)}
              </option>
            ))}
          </select>
        </Labeled>
        <TimeField id="downtime-start" label={t('startedAt')} active={active} value={startedAt} onChange={setStartedAt} />
        {planned && (
          <>
            <Labeled id="downtime-planned-end" label={t('plannedEndAt')}>
              <input
                id="downtime-planned-end"
                type="datetime-local"
                required
                dir="ltr"
                value={plannedEndAt}
                onChange={(event) => { setPlannedEndAt(event.target.value); }}
              />
            </Labeled>
            <p className="hint">{t('overrunHint')}</p>
          </>
        )}
        <Labeled id="downtime-note" label={t('note')} hint={t('noteHint')}>
          <input
            id="downtime-note"
            required
            maxLength={textLimits.note}
            aria-describedby="downtime-note-hint"
            value={note}
            onChange={(event) => { setNote(event.target.value); }}
          />
        </Labeled>
        <RefusalText answer={refusal} />
        <Done text={done} />
        <Submit busy={busy}>{t('declareSubmit')}</Submit>
      </form>
    </details>
  );
}

function EndForm({ downtime, active, onChanged }: { downtime: Downtime; active: Active; onChanged: () => Promise<void> }) {
  const t = useTranslations('Maintenance.downtime');
  const [endedAt, setEndedAt] = useState('');
  const [note, setNote] = useState('');
  const { busy, refusal, done, send } = useSubmit();
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    send(`/downtimes/${downtime.id}/end`, { endedAt, note }, async () => {
      await onChanged();
      return t('ended');
    });
  };
  return (
    <form onSubmit={submit} aria-labelledby="end-title">
      <h3 id="end-title">{t('end')}</h3>
      <TimeField id="downtime-end" label={t('endedAt')} active={active} value={endedAt} onChange={setEndedAt} />
      <Labeled id="downtime-end-note" label={t('endNote')} hint={t('optionalHint')}>
        <input
          id="downtime-end-note"
          maxLength={textLimits.note}
          aria-describedby="downtime-end-note-hint"
          value={note}
          onChange={(event) => { setNote(event.target.value); }}
        />
      </Labeled>
      <RefusalText answer={refusal} />
      <Done text={done} />
      <Submit busy={busy}>{t('endSubmit')}</Submit>
    </form>
  );
}

// ————— Anomalies —————

function DefectsPanel({
  assetId,
  active,
  list,
  systems,
  draft,
  canReport,
  canImmobilize,
  canTriage,
  onChanged,
}: {
  assetId: string;
  active: Active;
  list: DefectsResponse;
  systems: Systems;
  draft: Draft | null;
  canReport: boolean;
  canImmobilize: boolean;
  canTriage: boolean;
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations('Maintenance.defects');
  const fleet = useTranslations('Fleet');
  return (
    <section {...card('workshop')} aria-labelledby="defects-title">
      <h2 id="defects-title">{t('title')}</h2>
      {canReport && (
        <ReportForm draft={draft} assetId={assetId} active={active} systems={systems} canImmobilize={canImmobilize} onChanged={onChanged} />
      )}
      {list.items.length === 0 ? (
        <p className="muted">{t('none')}</p>
      ) : (
        <ShortList items={list.items} cut={list.truncated} tall>
          {(shown) => (
            <ul className="defect-list">
              {shown.map((defect) => (
                <DefectItem
                  key={defect.id}
                  defect={defect}
                  active={active}
                  systems={systems}
                  canTriage={canTriage}
                  onChanged={onChanged}
                />
              ))}
            </ul>
          )}
        </ShortList>
      )}
      {list.truncated && <p className="hint">{fleet('truncated', { count: list.items.length })}</p>}
    </section>
  );
}

function ReportForm({
  draft,
  assetId,
  active,
  systems,
  canImmobilize,
  onChanged,
}: {
  draft: Draft | null;
  assetId: string;
  active: Active;
  systems: Systems;
  canImmobilize: boolean;
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations('Maintenance.defects');
  const sy = useTranslations('Maintenance.system');
  const m = useTranslations('Maintenance');
  const fleet = useTranslations('Fleet');
  const bounds = useCitedBounds();
  // Gravité obligatoire, jamais choisie d'office (§21, S-FL-07). Le système aussi se répond, « Je ne sais pas » compris.
  const [severity, setSeverity] = useState<DefectSeverityCode | ''>('');
  const [system, setSystem] = useState('');
  const [description, setDescription] = useState('');
  const [observedAt, setObservedAt] = useState('');
  const [immobilize, setImmobilize] = useState(false);
  const { busy, refusal, done, send } = useSubmit();
  const block = useRef<HTMLDetailsElement>(null);
  const severityField = useRef<HTMLSelectElement>(null);
  const [prepared, setPrepared] = useState<Draft | null>(null);
  if (draft !== prepared) {
    setPrepared(draft);
    if (draft) {
      // Un signalement déjà commencé reste : la mesure s'ajoute à la suite, sans remplacer aucune réponse.
      if (!description.includes(draft.description)) setDescription(description.trim() === '' ? draft.description : `${description.trimEnd()}\n${draft.description}`);
      if (system === '') setSystem(draft.system);
      if (observedAt === '') setObservedAt(draft.observedAt);
    }
  }
  // Venu d'une mesure : la gravité est la seule réponse qui manque.
  useEffect(() => {
    if (!draft) return;
    if (block.current) block.current.open = true;
    severityField.current?.focus();
  }, [draft]);
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    const body = { severity, systemCode: systemCodeOf(system), description, observedAt, immobilize: canImmobilize && immobilize };
    send(`/assets/${assetId}/defects`, body, async (data) => {
      const { stop, maybeDouble } = data as ReportedDefectResponse;
      setSeverity('');
      setSystem('');
      setDescription('');
      setObservedAt('');
      setImmobilize(false);
      await onChanged();
      return `${t(stop === null ? 'reported' : 'reportedImmobilized')}${maybeDouble ? ` ${t('maybeDouble')}` : ''}`;
    });
  };
  return (
    <details className="gesture" ref={block}>
      <summary id="report-title">{t('report')}</summary>
      <form onSubmit={submit} aria-labelledby="report-title">
        <Labeled id="defect-severity" label={t('severity')} hint={t('severityHint')}>
          <select
            id="defect-severity"
            required
            ref={severityField}
            aria-describedby="defect-severity-hint"
            value={severity}
            onChange={(event) => { setSeverity(event.target.value as DefectSeverityCode); }}
          >
            <option value="">{fleet('choose')}</option>
            {defectSeverities.map((one) => (
              <option key={one} value={one}>
                {m(`severity.${one}`)}
              </option>
            ))}
          </select>
        </Labeled>
        <SystemField id="defect-system" label={sy('label')} hint={sy('reportHint')} systems={systems} value={system} onChange={setSystem} />
        <Labeled id="defect-description" label={t('description')} hint={t('descriptionHint', bounds)}>
          <textarea
            id="defect-description"
            required
            maxLength={textLimits.text}
            aria-describedby="defect-description-hint"
            value={description}
            onChange={(event) => { setDescription(event.target.value); }}
          />
        </Labeled>
        <TimeField id="defect-observed" label={t('observedAt')} active={active} value={observedAt} onChange={setObservedAt} />
        {canImmobilize && (
          <div className="field">
            <label className="check">
              <input
                type="checkbox"
                aria-describedby="defect-immobilize-hint"
                checked={immobilize}
                onChange={(event) => { setImmobilize(event.target.checked); }}
              />
              {t('immobilize')}
            </label>
            <p className="hint" id="defect-immobilize-hint">
              {t('immobilizeHint')}
            </p>
          </div>
        )}
        <RefusalText answer={refusal} />
        <Done text={done} />
        <Submit busy={busy}>{t('submit')}</Submit>
      </form>
    </details>
  );
}

function DefectItem({
  defect,
  active,
  systems,
  canTriage,
  onChanged,
}: {
  defect: Defect;
  active: Active;
  systems: Systems;
  canTriage: boolean;
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations('Maintenance.defects');
  const m = useTranslations('Maintenance');
  const systemName = useSystemName(systems);
  const open = defect.status === 'REPORTED' || defect.status === 'TRIAGED';
  return (
    <li>
      <div className="defect-head">
        <SeverityBadge severity={defect.severity} />
        <SystemBadge systems={systems} code={defect.systemCode} />
        <span className={`badge defect-${defect.status.toLowerCase()}`}>{m(`status.${defect.status}`)}</span>
        {defect.reportedByMe && <span className="badge">{t('mine')}</span>}
      </div>
      <p className="description">
        <bdi>{defect.description}</bdi>
      </p>
      <p className="hint">
        {t('observed')} <Instant value={defect.observedAt} timeZone={active.timeZone} />
        {defect.reportedSeverity !== defect.severity && (
          <> · {t('reportedSeverity', { severity: m(`severity.${defect.reportedSeverity}`) })}</>
        )}
      </p>
      {defect.rejectionReason !== null && (
        <p className="hint">
          <bdi>{t('rejected', { reason: defect.rejectionReason })}</bdi>
        </p>
      )}
      {defect.history.length > 0 && (
        <details>
          <summary>{t('history')}</summary>
          <ul className="history">
            {defect.history.map((change) => (
              <li key={change.at + change.toStatus + change.toSeverity + systemAnswer(change.toSystemCode)}>
                <Instant value={change.at} timeZone={active.timeZone} />{' '}
                {t('change', { from: m(`status.${change.fromStatus}`), to: m(`status.${change.toStatus}`) })}
                {change.fromSeverity !== change.toSeverity && (
                  <>
                    {' · '}
                    {t('change', { from: m(`severity.${change.fromSeverity}`), to: m(`severity.${change.toSeverity}`) })}
                  </>
                )}
                {change.fromSystemCode !== change.toSystemCode && (
                  <>
                    {' · '}
                    {t('change', { from: systemName(change.fromSystemCode), to: systemName(change.toSystemCode) })}
                  </>
                )}
                {change.reason !== null && (
                  <>
                    {' · '}
                    <bdi>{change.reason}</bdi>
                  </>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      <AttachedFiles target="DEFECT" targetId={defect.id} active={active} />
      {canTriage && open && <TriageForms defect={defect} systems={systems} onChanged={onChanged} />}
    </li>
  );
}

function TriageForms({ defect, systems, onChanged }: { defect: Defect; systems: Systems; onChanged: () => Promise<void> }) {
  const t = useTranslations('Maintenance.defects');
  const sy = useTranslations('Maintenance.system');
  const m = useTranslations('Maintenance');
  // Le déclarant ne baisse pas la gravité : les gravités plus basses ne lui sont pas proposées.
  const offered = defectSeverities.filter((one) => !defect.reportedByMe || rank[one] >= rank[defect.severity]);
  // `null` : pas touché. Le champ suit alors la fiche rechargée, sans remettre ce qu'une autre personne a corrigé.
  const [chosenSeverity, setSeverity] = useState<DefectSeverityCode | null>(null);
  const [chosenSystem, setSystem] = useState<string | null>(null);
  const severity = chosenSeverity ?? defect.severity;
  // Au premier tri, un système encore inconnu se demande : le champ part vide.
  const asked = defect.status === 'REPORTED' && defect.systemCode === null;
  const system = chosenSystem ?? (asked ? '' : systemAnswer(defect.systemCode));
  const [reason, setReason] = useState('');
  const [rejection, setRejection] = useState('');
  const triage = useSubmit();
  const reject = useSubmit();
  const prefix = `defect-${defect.id}`;
  const lowering = rank[severity] < rank[defect.severity];
  return (
    <details>
      <summary>{t('triage')}</summary>
      <div className="stack">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const body = { severity, reason, ...(chosenSystem !== null && { systemCode: systemCodeOf(chosenSystem) }) };
            triage.send(`/defects/${defect.id}/triage`, body, async () => {
              setReason('');
              await onChanged();
              setSeverity(null);
              setSystem(null);
              return t('triaged');
            });
          }}
        >
          <Labeled id={`${prefix}-severity`} label={t('newSeverity')}>
            <select
              id={`${prefix}-severity`}
              value={severity}
              onChange={(event) => { setSeverity(event.target.value as DefectSeverityCode); }}
            >
              {offered.map((one) => (
                <option key={one} value={one}>
                  {m(`severity.${one}`)}
                </option>
              ))}
            </select>
          </Labeled>
          {defect.reportedByMe && <p className="hint">{t('lowerNotAllowed')}</p>}
          <SystemField
            id={`${prefix}-system`}
            label={sy('label')}
            hint={sy('triageHint')}
            systems={systems}
            value={system}
            onChange={setSystem}
          />
          <Labeled id={`${prefix}-reason`} label={t('reason')} hint={t('reasonHint')}>
            <input
              id={`${prefix}-reason`}
              required={lowering}
              maxLength={textLimits.note}
              aria-describedby={`${prefix}-reason-hint`}
              value={reason}
              onChange={(event) => { setReason(event.target.value); }}
            />
          </Labeled>
          <RefusalText answer={triage.refusal} />
          <Done text={triage.done} />
          <Submit busy={triage.busy}>{t('triageSubmit')}</Submit>
        </form>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            reject.send(`/defects/${defect.id}/reject`, { reason: rejection }, async () => {
              await onChanged();
              return t('rejectedDone');
            });
          }}
        >
          <Labeled id={`${prefix}-rejection`} label={t('rejectReason')}>
            <input
              id={`${prefix}-rejection`}
              required
              maxLength={textLimits.note}
              value={rejection}
              onChange={(event) => { setRejection(event.target.value); }}
            />
          </Labeled>
          <RefusalText answer={reject.refusal} />
          <Done text={reject.done} />
          <Submit busy={reject.busy}>{t('rejectSubmit')}</Submit>
        </form>
      </div>
    </details>
  );
}
