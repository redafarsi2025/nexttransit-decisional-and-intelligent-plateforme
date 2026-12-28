'use client';
// Documents des équipements et leurs échéances. « Expiré », « bientôt » et « absent » sont trois états, chacun avec son
// mot ; une échéance que personne n'a écrite se dit « date à retrouver ». Aucun délai n'est proposé.
import {
  documentStates,
  earliestDay,
  latestDay,
  textLimits,
  type AssetDocumentsResponse,
  type DocumentsResponse,
  type DocumentState,
} from '@nexttransit/contracts';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Link } from '../../i18n/navigation';
import { card } from '../card';
import { Done, Submit, useSubmit } from './asset-maintenance';
import { AttachedFiles } from './attachments';
import { Tile } from './availability';
import { CalendarDate, Failed, Instant, Labeled, Loading, PageHead, RefusalText, useActive, useLoad, type Active } from './common';
import { ShortList, useToHandle } from './views';

type Cover = Pick<DocumentsResponse['items'][number], 'state' | 'until' | 'days' | 'next'>;

/** L'état, son mot, et la date qui l'explique. */
function State({ state, until, days, next, noticeDays }: Cover & { noticeDays: number | null }) {
  const t = useTranslations('Documents');
  return (
    <>
      <span className={`badge document-${state.toLowerCase()}`}>{t(`state.${state}`)}</span>
      {until !== null && days !== null && (
        <span className="sub">
          {t.rich(days < 0 ? 'expiredOn' : 'validUntil', { days: Math.abs(days), date: () => <CalendarDate value={until} /> })}
        </span>
      )}
      {next !== null && <span className="sub">{t.rich('nextFrom', { date: () => <CalendarDate value={next} /> })}</span>}
      {state === 'VALID' && until === null && <span className="sub">{t('withoutExpiry')}</span>}
      {/* Sans préavis, « bientôt » ne se juge pas : l'écran le dit au lieu de rassurer. */}
      {state === 'VALID' && until !== null && noticeDays === null && <span className="sub">{t('noNotice')}</span>}
    </>
  );
}

// ————— Tous les équipements —————

export function DocumentsOverview() {
  const t = useTranslations('Documents');
  const { active, failure } = useActive();
  const [state, setState] = useState<DocumentState | ''>('');
  const [typeId, setTypeId] = useState('');
  const [page, setPage] = useState(1);
  const query = new URLSearchParams({ page: String(page), ...(state && { state }), ...(typeId && { typeId }) });
  const { data, failure: loadFailure } = useLoad<DocumentsResponse>(active ? `/documents?${query.toString()}` : null);
  const problem = failure ?? loadFailure;
  if (problem) return <Failed failure={problem} />;
  if (!active || !data) return <Loading />;
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  return (
    <div className="stack">
      <PageHead title={t('title')} lead={t('lead')}>
        <Link className="button secondary" href="/documents/settings">
          {t('settingsLink')}
        </Link>
      </PageHead>
      <section {...card('evidence')} aria-labelledby="documents-counts">
        <h2 id="documents-counts">{t('countsTitle')}</h2>
        <dl className="tiles">
          {documentStates.map((one) => (
            <Tile key={one} label={t(`state.${one}`)} value={data.counts[one]}>
              {t(`stateHint.${one}`)}
            </Tile>
          ))}
        </dl>
        {data.nothingRequired && <p className="hint">{t('nothingRequired')}</p>}
        {data.types.some(({ noticeDays }) => noticeDays === null) && <p className="hint">{t('someWithoutNotice')}</p>}
      </section>
      <section {...card('asset')} aria-labelledby="documents-list">
        <h2 id="documents-list">{t('listTitle')}</h2>
        <div className="grid-2 choices">
          <Labeled id="documents-state" label={t('filterState')}>
            <select id="documents-state" value={state} onChange={(event) => { setState(event.target.value as DocumentState | ''); setPage(1); }}>
              <option value="">{t('all')}</option>
              {documentStates.map((one) => (
                <option key={one} value={one}>
                  {t(`state.${one}`)}
                </option>
              ))}
            </select>
          </Labeled>
          <Labeled id="documents-type" label={t('filterType')}>
            <select id="documents-type" value={typeId} onChange={(event) => { setTypeId(event.target.value); setPage(1); }}>
              <option value="">{t('all')}</option>
              {data.types.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </Labeled>
        </div>
        {data.items.length === 0 ? (
          <p className="muted">{t(state === '' && typeId === '' ? 'empty' : 'emptyFilter')}</p>
        ) : (
          <ShortList items={data.items} key={`${state} ${typeId}`} tall rest={{ part: page, parts: pages, more: page < pages, onPart: setPage }}>
            {(shown) => (
              <div className="table-wrap">
                <table>
                  <caption className="visually-hidden">{t('caption')}</caption>
                  <thead>
                    <tr>
                      <th scope="col">{t('equipment')}</th>
                      <th scope="col">{t('document')}</th>
                      <th scope="col">{t('stateLabel')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((one) => (
                      <tr key={`${one.assetId}-${one.type.id}`}>
                        <th scope="row">
                          <Link href={`/assets/${one.assetId}`}>
                            <bdi>{one.code}</bdi>
                          </Link>
                          <span className="sub">
                            <bdi>{one.className}</bdi> · <bdi>{one.place}</bdi>
                          </span>
                        </th>
                        <td>
                          <bdi>{one.type.name}</bdi>
                          <span className="sub">{t(one.required ? 'required' : 'notRequired')}</span>
                        </td>
                        <td>
                          <State {...one} noticeDays={one.type.noticeDays} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </ShortList>
        )}
        <p className="hint">{t('tracked', { count: data.assets })}</p>
      </section>
    </div>
  );
}

// ————— Un équipement —————

export function AssetDocuments({ assetId, active }: { assetId: string; active: Active }) {
  const t = useTranslations('Documents');
  const { data, failure, reload } = useLoad<AssetDocumentsResponse>(`/assets/${assetId}/documents`);
  // Expiré, absent, à dater ou bientôt expiré : cela se lit sur l'onglet, même fermé.
  useToHandle('custody', data?.states.filter(({ state }) => state !== 'VALID' && state !== 'UPCOMING').length ?? 0);
  return (
    <section {...card('evidence')} aria-labelledby="asset-documents">
      <h2 id="asset-documents">{t('title')}</h2>
      {failure && <Failed failure={failure} />}
      {!data && !failure && <Loading />}
      {data && (
        <>
          {data.states.length === 0 ? (
            <p className="muted">{t('assetEmpty')}</p>
          ) : (
            <ul className="issues">
              {data.states.map((one) => (
                <li key={one.type.id}>
                  <strong>
                    <bdi>{one.type.name}</bdi>
                  </strong>{' '}
                  <State {...one} noticeDays={one.type.noticeDays} />
                </li>
              ))}
            </ul>
          )}
          {data.canManage &&
            (data.types.length === 0 ? (
              <p className="hint">
                {t('noTypes')} <Link href="/documents/settings">{t('settingsLink')}</Link>
              </p>
            ) : (
              <DocumentForm assetId={assetId} types={data.types} onSaved={reload} />
            ))}
          {data.documents.length > 0 && (
            <details>
              <summary>{t('history', { count: data.documents.length })}</summary>
              <ShortList items={data.documents} tall>
                {(shown) => (
                  <ul className="issues">
                    {shown.map((one) => (
                      <Written key={one.id} one={one} active={active} canManage={data.canManage} onChanged={reload} />
                    ))}
                  </ul>
                )}
              </ShortList>
            </details>
          )}
        </>
      )}
    </section>
  );
}

function Written({
  one,
  active,
  canManage,
  onChanged,
}: {
  one: AssetDocumentsResponse['documents'][number];
  active: Active;
  canManage: boolean;
  onChanged: () => Promise<unknown>;
}) {
  const t = useTranslations('Documents');
  const { withdrawn } = one;
  const { timeZone } = active;
  return (
    <li>
      <bdi>{one.typeName}</bdi>
      {one.reference !== null && (
        <>
          {' · '}
          <bdi>{one.reference}</bdi>
        </>
      )}
      {one.issuer !== null && (
        <>
          {' · '}
          <bdi>{one.issuer}</bdi>
        </>
      )}{' '}
      {withdrawn && <span className="badge defect-rejected">{t('withdrawn')}</span>}
      <span className="sub">
        {one.validFrom !== null && <>{t.rich('from', { date: () => <CalendarDate value={one.validFrom ?? ''} /> })} </>}
        {one.expiresOn !== null
          ? t.rich('to', { date: () => <CalendarDate value={one.expiresOn ?? ''} /> })
          : t(one.withoutExpiry ? 'withoutExpiry' : 'undated')}
      </span>
      <span className="sub">
        {t.rich('entered', { name: () => <bdi>{one.enteredBy ?? t('formerMember')}</bdi>, date: () => <Instant value={one.enteredAt} timeZone={timeZone} /> })}
      </span>
      {withdrawn && (
        <span className="sub">
          {t.rich('withdrawnBy', {
            name: () => <bdi>{withdrawn.by ?? t('formerMember')}</bdi>,
            date: () => <Instant value={withdrawn.at} timeZone={timeZone} />,
            reason: () => <bdi>{withdrawn.reason}</bdi>,
          })}
        </span>
      )}
      <AttachedFiles target="ASSET_DOCUMENT" targetId={one.id} active={active} />
      {canManage && !withdrawn && (
        <ReasonForm
          id={`withdraw-${one.id}`}
          open={t('withdraw')}
          label={t('withdrawReason')}
          submit={t('withdrawSubmit')}
          path={`/documents/${one.id}/withdrawal`}
          onDone={onChanged}
        />
      )}
    </li>
  );
}

/** Un geste qui écarte ou annule demande son motif. Replié : il ne se fait pas par accident. */
export function ReasonForm({
  id,
  open,
  label,
  hint,
  submit,
  path,
  onDone,
}: {
  id: string;
  open: string;
  label: string;
  hint?: string;
  submit: string;
  path: string;
  onDone: () => Promise<unknown>;
}) {
  const [shown, setShown] = useState(false);
  const [reason, setReason] = useState('');
  const { busy, refusal, send } = useSubmit();
  if (!shown) {
    return (
      <button type="button" className="link" onClick={() => { setShown(true); }}>
        {open}
      </button>
    );
  }
  return (
    <form
      className="inline-form"
      onSubmit={(event) => {
        event.preventDefault();
        send(path, { reason }, async () => {
          await onDone();
          return '';
        });
      }}
    >
      <Labeled id={id} label={label} {...(hint !== undefined && { hint })}>
        <input id={id} required maxLength={textLimits.note} dir="auto" aria-describedby={hint === undefined ? undefined : `${id}-hint`} value={reason} onChange={(event) => { setReason(event.target.value); }} />
      </Labeled>
      <RefusalText answer={refusal} />
      <Submit busy={busy}>{submit}</Submit>
    </form>
  );
}

type Expiry = 'DATE' | 'NONE' | 'UNKNOWN';

function DocumentForm({ assetId, types, onSaved }: { assetId: string; types: AssetDocumentsResponse['types']; onSaved: () => Promise<unknown> }) {
  const t = useTranslations('Documents.form');
  const fleet = useTranslations('Fleet');
  const [typeId, setTypeId] = useState('');
  const [reference, setReference] = useState('');
  const [issuer, setIssuer] = useState('');
  const [validFrom, setValidFrom] = useState('');
  const [expiry, setExpiry] = useState<Expiry>('DATE');
  const [expiresOn, setExpiresOn] = useState('');
  const { busy, refusal, done, send } = useSubmit();
  const given = (value: string) => (value === '' ? null : value);
  return (
    <details>
      <summary>{t('title')}</summary>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const body = {
            typeId,
            reference: given(reference),
            issuer: given(issuer),
            validFrom: given(validFrom),
            expiresOn: expiry === 'DATE' ? given(expiresOn) : null,
            withoutExpiry: expiry === 'NONE',
          };
          send(`/assets/${assetId}/documents`, body, async () => {
            setReference('');
            setValidFrom('');
            setExpiresOn('');
            await onSaved();
            return t('saved');
          });
        }}
      >
        <p className="hint">{t('lead')}</p>
        <div className="grid-2">
          <Labeled id="document-type" label={t('type')}>
            <select id="document-type" required value={typeId} onChange={(event) => { setTypeId(event.target.value); }}>
              <option value="">{fleet('choose')}</option>
              {types.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </Labeled>
          <Labeled id="document-reference" label={t('reference')} hint={t('optional')}>
            <input id="document-reference" maxLength={textLimits.name} dir="auto" autoComplete="off" aria-describedby="document-reference-hint" value={reference} onChange={(event) => { setReference(event.target.value); }} />
          </Labeled>
          <Labeled id="document-issuer" label={t('issuer')} hint={t('optional')}>
            <input id="document-issuer" maxLength={textLimits.name} dir="auto" autoComplete="off" aria-describedby="document-issuer-hint" value={issuer} onChange={(event) => { setIssuer(event.target.value); }} />
          </Labeled>
          <Labeled id="document-from" label={t('from')} hint={t('fromHint')}>
            <input id="document-from" type="date" dir="ltr" min={earliestDay} max={latestDay} aria-describedby="document-from-hint" value={validFrom} onChange={(event) => { setValidFrom(event.target.value); }} />
          </Labeled>
          <Labeled id="document-expiry" label={t('expiry')}>
            <select id="document-expiry" value={expiry} onChange={(event) => { setExpiry(event.target.value as Expiry); }}>
              {(['DATE', 'NONE', 'UNKNOWN'] as const).map((one) => (
                <option key={one} value={one}>
                  {t(`expiryKind.${one}`)}
                </option>
              ))}
            </select>
          </Labeled>
          {expiry === 'DATE' && (
            <Labeled id="document-to" label={t('to')} hint={t('toHint')}>
              <input id="document-to" type="date" required dir="ltr" min={validFrom || earliestDay} max={latestDay} aria-describedby="document-to-hint" value={expiresOn} onChange={(event) => { setExpiresOn(event.target.value); }} />
            </Labeled>
          )}
        </div>
        <RefusalText answer={refusal} />
        <Submit busy={busy}>{t('submit')}</Submit>
        <Done text={done} />
      </form>
    </details>
  );
}
