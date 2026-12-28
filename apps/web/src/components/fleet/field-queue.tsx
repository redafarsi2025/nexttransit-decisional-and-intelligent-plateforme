'use client';
// La file des saisies du téléphone (§9.6) : ce qui attend, ce qui est refusé et pourquoi, ce qui vient d'arriver. Une
// saisie refusée se corrige, se renvoie ou se supprime ; elle ne disparaît jamais seule.
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { dropEntries, retryEntry, withDependents, type Snapshot } from '../../lib/field-store';
import { blockedBy, type HeldEntry } from '../../lib/outbox';
import { card } from '../card';
import { Instant, RefusalText } from './common';
import { ShortList } from './views';

const order: Record<HeldEntry['state'], number> = { REFUSED: 0, WAITING: 1, TO_SETTLE: 2, RECEIVED: 3 };

export function FieldQueue({ entries, snapshot, blocked, onCorrect }: { entries: HeldEntry[]; snapshot: Snapshot; blocked: string | null; onCorrect: (entry: HeldEntry) => void }) {
  const t = useTranslations('Field.queue');
  const sorted = entries.toSorted((one, other) => order[one.state] - order[other.state] || one.rank - other.rank);
  return (
    <section {...card('evidence')} aria-labelledby="field-queue">
      <h2 id="field-queue">{t('title')}</h2>
      {entries.length === 0 ? (
        <p className="muted">{t('none')}</p>
      ) : (
        <ShortList items={sorted} tall>
          {(shown) => (
            <ul className="defect-list">
              {shown.map((entry) => (
                <EntryItem key={entry.id} entry={entry} all={entries} snapshot={snapshot} blocked={blocked === entry.id} onCorrect={onCorrect} />
              ))}
            </ul>
          )}
        </ShortList>
      )}
    </section>
  );
}

/** De quoi reconnaître la saisie : ce que la personne a écrit, tel quel. */
function gist({ body, fileName }: HeldEntry): string | null {
  const found = [fileName, body['description'], body['cause'], body['designation'], body['reason'], body['value'], body['note']].find((one) => typeof one === 'string' && one !== '');
  return typeof found === 'string' ? found : null;
}

function EntryItem({ entry, all, snapshot, blocked, onCorrect }: { entry: HeldEntry; all: HeldEntry[]; snapshot: Snapshot; blocked: boolean; onCorrect: (entry: HeldEntry) => void }) {
  const t = useTranslations('Field.queue');
  const m = useTranslations('Maintenance');
  const fleet = useTranslations('Fleet');
  const [asked, setAsked] = useState(false);
  const { state, refusal } = entry;
  const blocker = state === 'WAITING' ? blockedBy(entry, all) : null;
  const dependents = withDependents(entry.id, all);
  const text = gist(entry);
  // L'heure du geste, corrigée de l'écart mesuré avec le serveur.
  const at = new Date(Date.parse(entry.capturedAt) + (entry.clockGap ?? snapshot.clockGap));
  return (
    <li>
      <div className="defect-head">
        <strong>{t(`kind.${entry.kind}`)}</strong>
        <bdi>{entry.about}</bdi>
        <span className={`badge entry-${state.toLowerCase().replace('_', '-')}`}>{t(`state.${state}`)}</span>
      </div>
      {entry.kind === 'WORK_ORDER_STATUS' && <p className="description">{m(`move.${entry.body['to'] as 'IN_PROGRESS'}`)}</p>}
      {text !== null && (
        <p className="description">
          <bdi>{text}</bdi>
        </p>
      )}
      <p className="hint">{t.rich('at', { date: () => <Instant value={at.toISOString()} timeZone={snapshot.data.timeZone} /> })}</p>
      {blocker && <p className="warning">{t(blocker === 'GONE' ? 'blockedGone' : 'blocked')}</p>}
      {state === 'TO_SETTLE' && <p className="hint">{t('toSettle')}</p>}
      {refusal && <RefusalText answer={refusal} tooLarge={entry.fileName !== undefined} />}
      {(state === 'REFUSED' || state === 'WAITING') &&
        (asked ? (
          <div className="stack">
            <p className="warning" role="alert">
              {t('dropWarning', { count: dependents.length })}
            </p>
            <div className="actions">
              <button type="button" className="danger" onClick={() => { void dropEntries(dependents.map(({ id }) => id)); }}>
                {t('dropConfirm')}
              </button>
              <button type="button" className="secondary" onClick={() => { setAsked(false); }}>
                {fleet('cancel')}
              </button>
            </div>
          </div>
        ) : (
          <>
          {blocked && (
            <p className="warning" role="alert">
              {t('formBegun')}
            </p>
          )}
          <div className="actions">
            {state === 'REFUSED' && entry.form !== undefined && entry.kind !== 'WORK_ORDER_STATUS' && (
              <button type="button" onClick={() => { onCorrect(entry); }}>
                {t('correct')}
              </button>
            )}
            {state === 'REFUSED' && (
              <button type="button" className="secondary" onClick={() => { void retryEntry(entry); }}>
                {t('retry')}
              </button>
            )}
            <button type="button" className="link" onClick={() => { setAsked(true); }}>
              {t('drop')}
            </button>
          </div>
          </>
        ))}
    </li>
  );
}
