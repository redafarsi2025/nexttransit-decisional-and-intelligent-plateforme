'use client';
// Ce qu'une personne doit trancher (§9.6) : une saisie du terrain arrivée sur une situation qui avait changé, et deux
// signalements qui se ressemblent. Les deux versions se lisent côte à côte ; rien ne se décide tout seul.
import { textLimits, type ToSettleResponse } from '@nexttransit/contracts';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Link } from '../../i18n/navigation';
import { post } from '../../lib/api';
import { card } from '../card';
import { SeverityBadge } from './asset-maintenance';
import { SystemBadge, type Systems } from './asset-systems';
import { Instant, Labeled, nowIn, RefusalText } from './common';
import { useSend } from './fleet-settings';
import { ShortList } from './views';

type Conflict = ToSettleResponse['conflicts'][number];
type Double = ToSettleResponse['doubles'][number];
interface Props {
  data: ToSettleResponse;
  systems: Systems;
  timeZone: string;
  onSettled: () => Promise<void>;
}

/** Ce qui attend cette personne ; le reste se lit, mais c'est à une autre de le trancher. */
export const settleCount = ({ conflicts, doubles }: ToSettleResponse) => [...conflicts, ...doubles].filter(({ canSettle }) => canSettle).length;

export function ToSettle({ data, systems, timeZone, onSettled }: Props) {
  const t = useTranslations('Field.settle');
  const fleet = useTranslations('Fleet');
  const items = [
    ...data.conflicts.map((conflict) => ({ id: conflict.id, conflict, double: null })),
    ...data.doubles.map((double) => ({ id: double.id, conflict: null, double })),
  ];
  return (
    <section {...card('decision')} aria-labelledby="to-settle">
      <h2 id="to-settle">{t('title')}</h2>
      {items.length === 0 ? (
        <p className="muted">{t('none')}</p>
      ) : (
        <>
          <p className="hint">{t('lead')}</p>
          <ShortList items={items} tall>
            {(shown) => (
              <ul className="defect-list">
                {shown.map(({ id, conflict, double }) => (
                  <li key={id}>
                    {conflict ? (
                      <ConflictItem conflict={conflict} timeZone={timeZone} onSettled={onSettled} />
                    ) : (
                      <DoubleItem double={double} systems={systems} timeZone={timeZone} onSettled={onSettled} />
                    )}
                  </li>
                ))}
              </ul>
            )}
          </ShortList>
        </>
      )}
      {data.truncated && <p className="hint">{fleet('truncated', { count: items.length })}</p>}
    </section>
  );
}

const AssetLink = ({ assetId, assetCode }: { assetId: string; assetCode: string }) => (
  <Link href={`/assets/${assetId}?view=state`}>
    <bdi>{assetCode}</bdi>
  </Link>
);

function ConflictItem({ conflict, timeZone, onSettled }: { conflict: Conflict; timeZone: string; onSettled: () => Promise<void> }) {
  const t = useTranslations('Field.settle');
  const m = useTranslations('Maintenance');
  const attachments = useTranslations('Attachments');
  const { stop, workOrder } = conflict;
  const [startedAt, setStartedAt] = useState(nowIn(timeZone, new Date(conflict.happenedAt)));
  const [moved, setMoved] = useState(false);
  const { busy, refusal, send } = useSend();
  const settle = (outcome: 'APPLIED' | 'KEPT') =>
    // Sans correction, le serveur garde l'heure exacte du terrain, secondes comprises.
    send(() => post(`/field-conflicts/${conflict.id}/settle`, { outcome, startedAt: outcome === 'APPLIED' && moved ? startedAt : null }), onSettled);
  const who = conflict.reportedBy ?? attachments('formerMember');
  return (
    <>
      <div className="defect-head">
        <AssetLink {...conflict} />
        <strong>{workOrder ? t('order', { number: workOrder.number }) : t('stop')}</strong>
      </div>
      <dl className="facts">
        <dt>{t('fromField')}</dt>
        <dd>
          {workOrder && m(`move.${workOrder.requested}`)}
          {stop && (
            <>
              {t('stopAsked')} <bdi className="description">{stop.description}</bdi>
            </>
          )}
          <span className="sub">
            {t.rich('by', { name: () => <bdi>{who}</bdi>, date: () => <Instant value={conflict.happenedAt} timeZone={timeZone} /> })}
          </span>
        </dd>
        <dt>{t('found')}</dt>
        <dd>
          {workOrder && (
            <>
              {t('orderFound', { seen: m(`woStatus.${workOrder.seen}`), found: m(`woStatus.${workOrder.found}`) })}
              {workOrder.status !== workOrder.found && <span className="sub">{t('orderNow', { status: m(`woStatus.${workOrder.status}`) })}</span>}
            </>
          )}
          {stop &&
            (stop.stoppedSince !== null
              ? t.rich('stoppedSince', { date: () => <Instant value={stop.stoppedSince} timeZone={timeZone} /> })
              : stop.lastReleasedAt === null
                ? t('neverStopped')
                : t.rich('stopFound', {
                    from: () => <Instant value={stop.lastStoppedAt} timeZone={timeZone} />,
                    to: () => <Instant value={stop.lastReleasedAt} timeZone={timeZone} />,
                  }))}
        </dd>
      </dl>
      {stop && conflict.timeDoubtful && <p className="warning">{t('timeDoubtful')}</p>}
      {conflict.canSettle ? (
        <form onSubmit={settle('APPLIED')}>
          {stop && (
            <Labeled id={`stop-${conflict.id}`} label={t('startedAt')} hint={t('startedAtHint', { timeZone })}>
              <input
                id={`stop-${conflict.id}`}
                type="datetime-local"
                required
                dir="ltr"
                aria-describedby={`stop-${conflict.id}-hint`}
                value={startedAt}
                onChange={(event) => {
                  setStartedAt(event.target.value);
                  setMoved(true);
                }}
              />
            </Labeled>
          )}
          {workOrder?.canApply === false && workOrder.status !== workOrder.requested && (
            <p className="hint">{t('cannotApply', { status: m(`woStatus.${workOrder.requested}`) })}</p>
          )}
          <RefusalText answer={refusal} />
          <div className="actions">
            {workOrder?.canApply !== false && (
              <button type="submit" disabled={busy} aria-busy={busy}>
                {workOrder ? t('applyOrder', { status: m(`woStatus.${workOrder.requested}`) }) : t('applyStop')}
              </button>
            )}
            <button type="button" className="secondary" disabled={busy} onClick={(event) => { settle('KEPT')(event); }}>
              {workOrder ? t('keepOrder', { status: m(`woStatus.${workOrder.status}`) }) : t('keepStop')}
            </button>
          </div>
        </form>
      ) : (
        <p className="hint">{t('notYours')}</p>
      )}
    </>
  );
}

function DoubleItem({ double, systems, timeZone, onSettled }: { double: Double; systems: Systems; timeZone: string; onSettled: () => Promise<void> }) {
  const t = useTranslations('Field.settle');
  const attachments = useTranslations('Attachments');
  const [reason, setReason] = useState('');
  const { busy, refusal, send } = useSend();
  const settle = (verdict: 'SAME' | 'DIFFERENT') =>
    send(() => post(`/defect-doubles/${double.id}/settle`, { verdict, reason: reason.trim() === '' ? null : reason }), onSettled);
  return (
    <>
      <div className="defect-head">
        <AssetLink {...double} />
        <strong>{t('double')}</strong>
      </div>
      <div className="grid-2 align-start">
        {[double.other, double.defect].map((one) => (
          <div key={one.id} className="choice">
            <div className="defect-head">
              <SeverityBadge severity={one.severity} />
              <SystemBadge systems={systems} code={one.systemCode} />
            </div>
            <p className="description">
              <bdi>{one.description}</bdi>
            </p>
            <p className="hint">
              {t.rich('by', {
                name: () => <bdi>{one.reportedBy ?? attachments('formerMember')}</bdi>,
                date: () => <Instant value={one.observedAt} timeZone={timeZone} />,
              })}
            </p>
          </div>
        ))}
      </div>
      <p className="hint">{t('doubleRule')}</p>
      {double.canSettle ? (
        <form onSubmit={settle('SAME')}>
          <Labeled id={`double-${double.id}`} label={t('reason')} hint={t('reasonHint')}>
            <input
              id={`double-${double.id}`}
              required
              maxLength={textLimits.note}
              autoComplete="off"
              aria-describedby={`double-${double.id}-hint`}
              value={reason}
              onChange={(event) => { setReason(event.target.value); }}
            />
          </Labeled>
          <RefusalText answer={refusal} />
          <div className="actions">
            <button type="submit" disabled={busy} aria-busy={busy}>
              {t('same')}
            </button>
            <button type="button" className="secondary" disabled={busy} onClick={(event) => { settle('DIFFERENT')(event); }}>
              {t('different')}
            </button>
          </div>
        </form>
      ) : (
        <p className="hint">{t('notYoursDouble')}</p>
      )}
    </>
  );
}
