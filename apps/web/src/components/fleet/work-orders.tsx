'use client';
// Ordres de travail (§21, S-FL-06) : la liste d'un actif et la proposition d'un ordre sur sa fiche ; la fiche d'un
// ordre avec son chemin, le temps, les pièces, les constats, les éléments de clôture et la remise en service signée.
// Les droits affichés ne sont qu'une aide : l'API et la base décident.
import {
  textLimits,
  causalConfidences,
  workOrderKinds,
  type AssetSystemsResponse,
  type CausalConfidenceCode,
  type DefectsResponse,
  type WorkOrderCreatedResponse,
  type WorkOrderKindCode,
  type WorkOrderMoveCode,
  type WorkOrderResponse,
  type WorkOrdersResponse,
  type WorkOrderStatusCode,
} from '@nexttransit/contracts';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { Link } from '../../i18n/navigation';
import { card } from '../card';
import { Done, SeverityBadge, Submit, TimeField, useSubmit } from './asset-maintenance';
import { SystemBadge, systemCodeOf, SystemField, useSystemName, type Systems } from './asset-systems';
import { AttachmentsCard } from './attachments';
import { Failed, Instant, Labeled, Loading, PageHead, RefusalText, useActive, useLoad, type Active } from './common';
import { ShortList, View, Views } from './views';

type Defect = DefectsResponse['items'][number];
type Detail = WorkOrderResponse;

export function WorkOrderStatusBadge({ status }: { status: WorkOrderStatusCode }) {
  const m = useTranslations('Maintenance');
  return <span className={`badge work-order-${status.toLowerCase().replaceAll('_', '-')}`}>{m(`woStatus.${status}`)}</span>;
}

// ————— Sur la fiche de l'actif —————

export function WorkOrdersPanel({
  assetId,
  active,
  retired,
  list,
  defects,
  systems,
  onChanged,
}: {
  assetId: string;
  active: Active;
  retired: boolean;
  list: WorkOrdersResponse;
  defects: Defect[];
  systems: Systems;
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations('Maintenance.workOrders');
  const m = useTranslations('Maintenance');
  const fleet = useTranslations('Fleet');
  return (
    <section {...card('workshop')} aria-labelledby="work-orders-title">
      <h2 id="work-orders-title">{t('title')}</h2>
      {list.items.length === 0 ? (
        <p className="muted">{t('none')}</p>
      ) : (
        <ShortList items={list.items} tall>
          {(shown) => (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">{t('number', { number: '' }).trim()}</th>
                    <th scope="col">{t('status')}</th>
                    <th scope="col">{t('proposedAt')}</th>
                    <th scope="col">{t('closedAt')}</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((order) => (
                    <tr key={order.id}>
                      <td>
                        <Link href={`/work-orders/${order.id}`}>{t('number', { number: order.number })}</Link>
                        <p className="hint">
                          {m(`woKind.${order.kind}`)} · <bdi>{order.description}</bdi>
                        </p>
                      </td>
                      <td>
                        <WorkOrderStatusBadge status={order.status} />
                      </td>
                      <td>
                        <Instant value={order.proposedAt} timeZone={active.timeZone} />
                      </td>
                      <td>{order.closedAt === null ? '—' : <Instant value={order.closedAt} timeZone={active.timeZone} />}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </ShortList>
      )}
      {list.truncated && <p className="hint">{fleet('truncated', { count: list.items.length })}</p>}
      {!retired && active.permissions.includes('work_order.propose') && (
        <ProposeForm
          assetId={assetId}
          triaged={defects.filter(({ status }) => status === 'TRIAGED')}
          systems={systems}
          onChanged={onChanged}
        />
      )}
    </section>
  );
}

function ProposeForm({
  assetId,
  triaged,
  systems,
  onChanged,
}: {
  assetId: string;
  triaged: Defect[];
  systems: Systems;
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations('Maintenance.workOrders');
  const m = useTranslations('Maintenance');
  const fleet = useTranslations('Fleet');
  // Aucun type choisi d'office.
  const [kind, setKind] = useState<WorkOrderKindCode | ''>('');
  const [description, setDescription] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  const { busy, refusal, done, send } = useSubmit();
  return (
    <form
      aria-labelledby="propose-title"
      onSubmit={(event) => {
        event.preventDefault();
        send(`/assets/${assetId}/work-orders`, { kind, description, defectIds: chosen }, async (data) => {
          const { number } = data as WorkOrderCreatedResponse;
          setKind('');
          setDescription('');
          setChosen([]);
          await onChanged();
          return t('proposed', { number });
        });
      }}
    >
      <h3 id="propose-title">{t('propose')}</h3>
      <Labeled id="work-order-kind" label={t('kind')}>
        <select id="work-order-kind" required value={kind} onChange={(event) => { setKind(event.target.value as WorkOrderKindCode); }}>
          <option value="">{fleet('choose')}</option>
          {workOrderKinds.map((one) => (
            <option key={one} value={one}>
              {m(`woKind.${one}`)}
            </option>
          ))}
        </select>
      </Labeled>
      <Labeled id="work-order-description" label={t('description')} hint={t('descriptionHint')}>
        <textarea
          id="work-order-description"
          required
          maxLength={textLimits.text}
          aria-describedby="work-order-description-hint"
          value={description}
          onChange={(event) => { setDescription(event.target.value); }}
        />
      </Labeled>
      <fieldset className="field">
        <legend>{t('defects')}</legend>
        {triaged.length === 0 ? (
          <p className="muted">{t('noTriaged')}</p>
        ) : (
          triaged.map((defect) => (
            <label key={defect.id} className="check">
              <input
                type="checkbox"
                checked={chosen.includes(defect.id)}
                onChange={(event) => {
                  setChosen(event.target.checked ? [...chosen, defect.id] : chosen.filter((id) => id !== defect.id));
                }}
              />
              <SeverityBadge severity={defect.severity} /> <SystemBadge systems={systems} code={defect.systemCode} />{' '}
              <bdi>{defect.description}</bdi>
            </label>
          ))
        )}
        <p className="hint">{t('defectsHint')}</p>
      </fieldset>
      <RefusalText answer={refusal} />
      <Done text={done} />
      <Submit busy={busy}>{t('submit')}</Submit>
    </form>
  );
}

// ————— Fiche d'un ordre —————

/** Chemins proposés à l'écran selon l'état et les droits ; l'API refuse les autres. */
function movesFor(status: WorkOrderStatusCode, can: (permission: string) => boolean): WorkOrderMoveCode[] {
  const execute = can('work_order.execute');
  const manage = can('work_order.manage');
  const offered: Partial<Record<WorkOrderStatusCode, [WorkOrderMoveCode, boolean][]>> = {
    PROPOSED: [['APPROVED', manage], ['CANCELLED', manage]],
    APPROVED: [['IN_PROGRESS', execute], ['WAITING_PARTS', execute], ['CANCELLED', manage]],
    WAITING_PARTS: [['IN_PROGRESS', execute], ['CANCELLED', manage]],
    IN_PROGRESS: [['TO_VERIFY', execute], ['WAITING_PARTS', execute], ['CANCELLED', manage]],
  };
  return (offered[status] ?? []).filter(([, allowed]) => allowed).map(([move]) => move);
}

/** Une décimale exacte sans ses zéros de fin (« 4.000 » devient « 4 ») : la valeur reste la même. */
function exact(value: string): string {
  return value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value;
}

function minutesBetween(start: string, end: string): { hours: number; minutes: number } {
  const total = Math.round((Date.parse(end) - Date.parse(start)) / 60_000);
  return { hours: Math.floor(total / 60), minutes: total % 60 };
}

export function WorkOrderDetail({ id }: { id: string }) {
  const { active, failure } = useActive();
  if (failure) return <Failed failure={failure} />;
  if (!active) return <Loading />;
  return <WorkOrderPage id={id} active={active} />;
}

function WorkOrderPage({ id, active }: { id: string; active: Active }) {
  const views = useTranslations('Views');
  const t = useTranslations('Maintenance.workOrder');
  const m = useTranslations('Maintenance');
  const order = useLoad<Detail>(`/work-orders/${id}`);
  const systems = useLoad<AssetSystemsResponse>('/asset-systems');
  const problem = order.failure ?? systems.failure;
  if (problem) return <Failed failure={problem} />;
  if (!order.data || !systems.data) return <Loading />;
  const data = order.data;
  const systemList = systems.data.items;
  const can = (permission: string) => active.permissions.includes(permission);
  const reload = async () => {
    await order.reload();
  };
  const working = data.status === 'IN_PROGRESS' || data.status === 'WAITING_PARTS';
  const partsOpen = working || data.status === 'APPROVED';
  return (
    <div className="stack">
      <p>
        <Link href={`/assets/${data.assetId}`}>{t('back')}</Link>
      </p>
      <PageHead title={t('title', { number: data.number })} lead={<WorkOrderStatusBadge status={data.status} />} />
      <Views label={views('sections')} tabs={[{ id: 'order', label: views('tab.order') }, { id: 'work', label: views('tab.work') }, { id: 'findings', label: views('tab.findings') }]}>
        <View id="order">
          <div className="grid-2 align-start">
            <section {...card('workshop')} aria-labelledby="order-facts">
              <h2 id="order-facts">{t('description')}</h2>
              <dl className="facts">
                <dt>{t('asset')}</dt>
                <dd>
                  <bdi>{data.assetCode}</bdi>
                </dd>
                <dt>{t('kind')}</dt>
                <dd>{m(`woKind.${data.kind}`)}</dd>
                <dt>{t('description')}</dt>
                <dd className="description">
                  <bdi>{data.description}</bdi>
                </dd>
              </dl>
              <h3>{t('defects')}</h3>
              {data.defects.length === 0 ? (
                <p className="muted">{t('noDefects')}</p>
              ) : (
                <ul className="defect-list">
                  {data.defects.map((defect) => (
                    <li key={defect.id}>
                      <div className="defect-head">
                        <SeverityBadge severity={defect.severity} />
                        <SystemBadge systems={systemList} code={defect.systemCode} />
                        <span className="badge">{m(`status.${defect.status}`)}</span>
                      </div>
                      <p className="description">
                        <bdi>{defect.description}</bdi>
                      </p>
                    </li>
                  ))}
                </ul>
              )}
              {data.services.length > 0 && <Services order={data} />}
              <h3>{t('history')}</h3>
              <ul className="history">
                {data.history.map((change) => (
                  <li key={change.at + change.toStatus}>
                    <Instant value={change.at} timeZone={active.timeZone} />{' '}
                    {change.fromStatus === null
                      ? `${t('created')} · ${m(`woStatus.${change.toStatus}`)}`
                      : t('change', { from: m(`woStatus.${change.fromStatus}`), to: m(`woStatus.${change.toStatus}`) })}
                    {change.byMe && <> · {t('byMe')}</>}
                    {change.reason !== null && (
                      <>
                        {' · '}
                        <bdi>{change.reason}</bdi>
                      </>
                    )}
                  </li>
                ))}
              </ul>
              <MoveForms order={data} can={can} onChanged={reload} />
            </section>

            <section {...card('evidence')} aria-labelledby="order-closure">
              <h2 id="order-closure">{t('closure')}</h2>
              <ul className="closure">
                {(['LABOUR', 'PARTS', 'FINDING'] as const).map((element) => {
                  const missing = data.missing.includes(element);
                  return (
                    <li key={element} className={missing ? 'absent' : 'present'}>
                      {missing ? '✗' : '✓'} {m(`element.${element}`)} <span className="muted">({t(missing ? 'absent' : 'present')})</span>
                    </li>
                  );
                })}
              </ul>
              <p className="hint">{t('photoOptional')}</p>
              <ReleasePanel order={data} active={active} canRelease={can('work_order.release')} onChanged={reload} />
            </section>
          </div>

        </View>
        <View id="work" count={working ? data.missing.filter((one) => one !== 'FINDING').length : 0}>
          <div className="grid-2 align-start">
            <LabourPanel order={data} active={active} canRecord={working && data.labour !== null && can('work_order.execute')} onChanged={reload} />
            <PartsPanel order={data} canRecord={partsOpen && can('work_order.execute')} canDeclare={data.status === 'IN_PROGRESS' && can('work_order.execute')} onChanged={reload} />
          </div>
        </View>
        <View id="findings" count={working && data.missing.includes('FINDING') ? 1 : 0}>
          <FindingsPanel order={data} active={active} systems={systemList} canRecord={working && can('work_order.execute')} onChanged={reload} />
          <AttachmentsCard target="WORK_ORDER" targetId={data.id} active={active} />
        </View>
      </Views>
    </div>
  );
}

/** Ce que la signature clôt, et ce qu'il faut faire avant : sans relevé, la prochaine échéance part d'un compteur ancien. */
function Services({ order }: { order: Detail }) {
  const t = useTranslations('Services');
  return (
    <>
      <h3>{t('order.title')}</h3>
      <ul className="defect-list">
        {order.services.map(({ planId, name, work, kinds }) => (
          <li key={planId}>
            <div className="defect-head">
              <strong>
                <bdi>{name}</bdi>
              </strong>
              {kinds.map((kind) => (
                <span key={kind} className="badge">
                  {t(`kind.${kind}`)}
                </span>
              ))}
            </div>
            <p className="description">
              <bdi>{work}</bdi>
            </p>
          </li>
        ))}
      </ul>
      {order.status !== 'CLOSED' && order.status !== 'CANCELLED' && order.services.some(({ kinds }) => kinds.some((kind) => kind !== 'DAYS')) && (
        <p className="warning">
          {t.rich('order.reminder', { link: (text) => <Link href={`/assets/${order.assetId}`}>{text}</Link> })}
        </p>
      )}
    </>
  );
}

function MoveForms({ order, can, onChanged }: { order: Detail; can: (permission: string) => boolean; onChanged: () => Promise<void> }) {
  const t = useTranslations('Maintenance.workOrder');
  const m = useTranslations('Maintenance');
  const moves = movesFor(order.status, can);
  const [reason, setReason] = useState('');
  const { busy, refusal, done, send } = useSubmit();
  // Sans chemin à proposer, le formulaire reste le temps de dire que le dernier changement est fait.
  if (moves.length === 0 && done === null) return null;
  const go = (to: WorkOrderMoveCode) => {
    send(`/work-orders/${order.id}/status`, { to, reason }, async () => {
      setReason('');
      await onChanged();
      return t('moved');
    });
  };
  return (
    <form
      aria-label={t('actions')}
      onSubmit={(event) => {
        event.preventDefault();
      }}
    >
      {moves.length > 0 && <h3 id="move-title">{t('actions')}</h3>}
      {moves.includes('CANCELLED') && (
        <Labeled id="move-reason" label={t('reason')} hint={t('reasonHint')}>
          <input
            id="move-reason"
            maxLength={textLimits.note}
            aria-describedby="move-reason-hint"
            value={reason}
            onChange={(event) => { setReason(event.target.value); }}
          />
        </Labeled>
      )}
      <RefusalText answer={refusal} />
      <Done text={done} />
      <div className="actions">
        {moves.map((to) => (
          <button
            key={to}
            type="button"
            className={to === 'CANCELLED' ? 'secondary' : undefined}
            disabled={busy}
            aria-busy={busy}
            onClick={() => { go(to); }}
          >
            {m(`move.${to}`)}
          </button>
        ))}
      </div>
    </form>
  );
}

function LabourPanel({ order, active, canRecord, onChanged }: { order: Detail; active: Active; canRecord: boolean; onChanged: () => Promise<void> }) {
  const t = useTranslations('Maintenance.workOrder');
  const [startedAt, setStartedAt] = useState('');
  const [endedAt, setEndedAt] = useState('');
  const { busy, refusal, done, send } = useSubmit();
  return (
    <section {...card('time')} aria-labelledby="labour-title">
      <h2 id="labour-title">{t('labour')}</h2>
      {order.labour === null ? (
        <p className="muted">{t('labourReserved')}</p>
      ) : order.labour.length === 0 ? (
        <p className="muted">{t('noLabour')}</p>
      ) : (
        <ul className="history">
          {order.labour.map((entry) => (
            <li key={entry.startedAt + entry.endedAt}>
              {t.rich('period', {
                from: () => <Instant value={entry.startedAt} timeZone={active.timeZone} />,
                to: () => <Instant value={entry.endedAt} timeZone={active.timeZone} />,
              })}
              {' · '}
              {t('duration', minutesBetween(entry.startedAt, entry.endedAt))}
              {entry.byMe && <> · {t('mine')}</>}
            </li>
          ))}
        </ul>
      )}
      {canRecord && (
        <form
          aria-labelledby="labour-form-title"
          onSubmit={(event) => {
            event.preventDefault();
            send(`/work-orders/${order.id}/labour`, { startedAt, endedAt }, async () => {
              setStartedAt('');
              setEndedAt('');
              await onChanged();
              return t('labourDone');
            });
          }}
        >
          <h3 id="labour-form-title">{t('labourSubmit')}</h3>
          <p className="hint">{t('labourHint', { timeZone: active.timeZone })}</p>
          <TimeField id="labour-start" label={t('labourStart')} active={active} value={startedAt} onChange={setStartedAt} />
          <TimeField id="labour-end" label={t('labourEnd')} active={active} value={endedAt} onChange={setEndedAt} />
          <RefusalText answer={refusal} />
          <Done text={done} />
          <Submit busy={busy}>{t('labourSubmit')}</Submit>
        </form>
      )}
    </section>
  );
}

function PartsPanel({
  order,
  canRecord,
  canDeclare,
  onChanged,
}: {
  order: Detail;
  canRecord: boolean;
  canDeclare: boolean;
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations('Maintenance.workOrder');
  const [designation, setDesignation] = useState('');
  const [quantity, setQuantity] = useState('');
  const [supplier, setSupplier] = useState('');
  const [why, setWhy] = useState('');
  const part = useSubmit();
  const none = useSubmit();
  const declared = order.noPartsReason !== null;
  return (
    <section {...card('workshop')} aria-labelledby="parts-title">
      <h2 id="parts-title">{t('parts')}</h2>
      <p className="hint">{t('manual')}</p>
      {declared && (
        <p>
          <bdi>{t('noPartsDeclared', { reason: order.noPartsReason ?? '' })}</bdi>
        </p>
      )}
      {order.parts.length === 0 ? (
        !declared && <p className="muted">{t('noParts')}</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">{t('designation')}</th>
                <th scope="col">{t('quantity')}</th>
                <th scope="col">{t('supplier')}</th>
              </tr>
            </thead>
            <tbody>
              {order.parts.map((one) => (
                <tr key={one.at + one.designation}>
                  <td>
                    <bdi>{one.designation}</bdi>
                  </td>
                  <td dir="ltr">{exact(one.quantity)}</td>
                  <td>{one.supplier === null ? '—' : <bdi>{one.supplier}</bdi>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {canRecord && !declared && (
        <form
          aria-labelledby="part-form-title"
          onSubmit={(event) => {
            event.preventDefault();
            part.send(`/work-orders/${order.id}/parts`, { designation, quantity, supplier }, async () => {
              setDesignation('');
              setQuantity('');
              setSupplier('');
              await onChanged();
              return t('partDone');
            });
          }}
        >
          <h3 id="part-form-title">{t('partSubmit')}</h3>
          <Labeled id="part-designation" label={t('designation')}>
            <input id="part-designation" required maxLength={textLimits.title} value={designation} onChange={(event) => { setDesignation(event.target.value); }} />
          </Labeled>
          <Labeled id="part-quantity" label={t('quantity')} hint={t('quantityHint')}>
            <input
              id="part-quantity"
              required
              dir="ltr"
              inputMode="decimal"
              pattern="\d{1,9}(\.\d{1,3})?"
              aria-describedby="part-quantity-hint"
              value={quantity}
              onChange={(event) => { setQuantity(event.target.value); }}
            />
          </Labeled>
          <Labeled id="part-supplier" label={t('supplier')} hint={t('optional')}>
            <input
              id="part-supplier"
              maxLength={textLimits.title}
              aria-describedby="part-supplier-hint"
              value={supplier}
              onChange={(event) => { setSupplier(event.target.value); }}
            />
          </Labeled>
          <RefusalText answer={part.refusal} />
          <Done text={part.done} />
          <Submit busy={part.busy}>{t('partSubmit')}</Submit>
        </form>
      )}
      {canDeclare && !declared && order.parts.length === 0 && (
        <form
          aria-labelledby="no-parts-title"
          onSubmit={(event) => {
            event.preventDefault();
            none.send(`/work-orders/${order.id}/no-parts`, { reason: why }, async () => {
              setWhy('');
              await onChanged();
              return t('noPartsDone');
            });
          }}
        >
          <h3 id="no-parts-title">{t('noPartsTitle')}</h3>
          <Labeled id="no-parts-reason" label={t('noPartsReason')}>
            <input id="no-parts-reason" required maxLength={textLimits.note} value={why} onChange={(event) => { setWhy(event.target.value); }} />
          </Labeled>
          <RefusalText answer={none.refusal} />
          <Done text={none.done} />
          <Submit busy={none.busy}>{t('noPartsSubmit')}</Submit>
        </form>
      )}
    </section>
  );
}

function FindingsPanel({
  order,
  active,
  systems,
  canRecord,
  onChanged,
}: {
  order: Detail;
  active: Active;
  systems: Systems;
  canRecord: boolean;
  onChanged: () => Promise<void>;
}) {
  const sy = useTranslations('Maintenance.system');
  const systemName = useSystemName(systems);
  const t = useTranslations('Maintenance.workOrder');
  const m = useTranslations('Maintenance');
  const fleet = useTranslations('Fleet');
  const [cause, setCause] = useState('');
  const [confidence, setConfidence] = useState<CausalConfidenceCode | ''>('');
  const [system, setSystem] = useState('');
  const { busy, refusal, done, send } = useSubmit();
  return (
    <section {...card('evidence')} aria-labelledby="findings-title">
      <h2 id="findings-title">{t('findings')}</h2>
      {order.findings.length === 0 ? (
        <p className="muted">{t('noFindings')}</p>
      ) : (
        <ul className="defect-list">
          {order.findings.map((one) => (
            <li key={one.at + one.cause}>
              <p className="description">
                <bdi>{one.cause}</bdi>
              </p>
              <p className="hint">
                {sy('repairedIs', { system: systemName(one.systemCode) })} ·{' '}
                {t('confidenceIs', { confidence: m(`confidence.${one.confidence}`) })} ·{' '}
                <Instant value={one.at} timeZone={active.timeZone} />
              </p>
            </li>
          ))}
        </ul>
      )}
      {canRecord && (
        <form
          aria-labelledby="finding-form-title"
          onSubmit={(event) => {
            event.preventDefault();
            send(`/work-orders/${order.id}/findings`, { cause, confidence, systemCode: systemCodeOf(system) }, async () => {
              setCause('');
              setSystem('');
              setConfidence('');
              await onChanged();
              return t('findingDone');
            });
          }}
        >
          <h3 id="finding-form-title">{t('findingSubmit')}</h3>
          <Labeled id="finding-cause" label={t('cause')} hint={t('causeHint')}>
            <textarea
              id="finding-cause"
              required
              maxLength={textLimits.text}
              aria-describedby="finding-cause-hint"
              value={cause}
              onChange={(event) => { setCause(event.target.value); }}
            />
          </Labeled>
          <SystemField
            id="finding-system"
            label={sy('repaired')}
            hint={sy('repairedHint')}
            systems={systems}
            value={system}
            onChange={setSystem}
          />
          <Labeled id="finding-confidence" label={t('confidence')}>
            <select
              id="finding-confidence"
              required
              value={confidence}
              onChange={(event) => { setConfidence(event.target.value as CausalConfidenceCode); }}
            >
              <option value="">{fleet('choose')}</option>
              {causalConfidences.map((one) => (
                <option key={one} value={one}>
                  {m(`confidence.${one}`)}
                </option>
              ))}
            </select>
          </Labeled>
          <RefusalText answer={refusal} />
          <Done text={done} />
          <Submit busy={busy}>{t('findingSubmit')}</Submit>
        </form>
      )}
    </section>
  );
}

function ReleasePanel({ order, active, canRelease, onChanged }: { order: Detail; active: Active; canRelease: boolean; onChanged: () => Promise<void> }) {
  const t = useTranslations('Maintenance.workOrder');
  const [exceptionReason, setExceptionReason] = useState('');
  const [note, setNote] = useState('');
  const [failReason, setFailReason] = useState('');
  const sign = useSubmit();
  const fail = useSubmit();
  let body: ReactNode = null;
  if (order.release !== null) {
    body = (
      <dl className="facts">
        <dt>{t('signedAt')}</dt>
        <dd>
          <Instant value={order.release.signedAt} timeZone={active.timeZone} />
        </dd>
        <dt>{t('signer')}</dt>
        <dd>{t(order.release.byMe ? 'signedByMe' : 'signedByOther')}</dd>
        {order.release.exceptionReason !== null && (
          <>
            <dt>{t('exceptionReason')}</dt>
            <dd className="reason">
              <bdi>{order.release.exceptionReason}</bdi>
            </dd>
          </>
        )}
        {order.release.note !== null && (
          <>
            <dt>{t('note')}</dt>
            <dd>
              <bdi>{order.release.note}</bdi>
            </dd>
          </>
        )}
      </dl>
    );
  } else if (order.status === 'TO_VERIFY' && canRelease) {
    body = (
      <div className="stack">
        <form
          aria-labelledby="release-form-title"
          onSubmit={(event) => {
            event.preventDefault();
            sign.send(`/work-orders/${order.id}/release`, { exceptionReason: order.workedByMe ? exceptionReason : null, note }, async () => {
              await onChanged();
              return t('releaseDone');
            });
          }}
        >
          <h3 id="release-form-title">{t('releaseSubmit')}</h3>
          {order.workedByMe && (
            <>
              <p className="reason">{t('workedByMe')}</p>
              <Labeled id="release-exception" label={t('exceptionReason')}>
                <input
                  id="release-exception"
                  required
                  maxLength={textLimits.note}
                  value={exceptionReason}
                  onChange={(event) => { setExceptionReason(event.target.value); }}
                />
              </Labeled>
            </>
          )}
          <Labeled id="release-note" label={t('note')} hint={t('optional')}>
            <input
              id="release-note"
              maxLength={textLimits.note}
              aria-describedby="release-note-hint"
              value={note}
              onChange={(event) => { setNote(event.target.value); }}
            />
          </Labeled>
          <RefusalText answer={sign.refusal} />
          <Done text={sign.done} />
          <Submit busy={sign.busy}>{t('releaseSubmit')}</Submit>
        </form>
        <form
          aria-labelledby="fail-title"
          onSubmit={(event) => {
            event.preventDefault();
            fail.send(`/work-orders/${order.id}/status`, { to: 'IN_PROGRESS', reason: failReason }, async () => {
              setFailReason('');
              await onChanged();
              return t('failed');
            });
          }}
        >
          <h3 id="fail-title">{t('failTitle')}</h3>
          <Labeled id="fail-reason" label={t('failReason')}>
            <input id="fail-reason" required maxLength={textLimits.note} value={failReason} onChange={(event) => { setFailReason(event.target.value); }} />
          </Labeled>
          <RefusalText answer={fail.refusal} />
          <Done text={fail.done} />
          <Submit busy={fail.busy}>{t('failSubmit')}</Submit>
        </form>
      </div>
    );
  }
  return (
    <>
      <h3>{t('release')}</h3>
      <p className="hint">{t('releaseLead')}</p>
      {body}
    </>
  );
}
