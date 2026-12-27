'use client';
// Où est chaque équipement et qui l'a. Une arrivée se confirme ; une date donne la réponse « qui l'avait ». Le nom d'une
// personne ne s'écrit qu'avec la formalité de l'entreprise (loi 18-07) et ne se montre qu'à qui a le droit de le lire.
// Aucun classement, aucun jugement sur une personne.
import {
  personKinds,
  textLimits,
  type AssetCustodyResponse,
  type CustodyResponse,
  type PeopleResponse,
  type PersonKind,
  type PlacesResponse,
} from '@nexttransit/contracts';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Link } from '../../i18n/navigation';
import { post } from '../../lib/api';
import { card } from '../card';
import { Done, Submit, TimeField, useSubmit } from './asset-maintenance';
import { Tile } from './availability';
import { Failed, Instant, Labeled, Loading, PageHead, RefusalText, useActive, useLoad, type Active } from './common';
import { ReasonForm } from './documents';
import { SubmitButton, useSend } from './fleet-settings';
import { ShortList, useToHandle, View, Views } from './views';

type Holder = CustodyResponse['assets'][number]['holder'];
type Movement = NonNullable<AssetCustodyResponse['movement']>;

/** Qui a l'équipement : son nom, ou « une personne » pour qui ne peut pas lire le nom. */
function HolderName({ holder }: { holder: Holder }) {
  const t = useTranslations('Custody');
  if (holder === null) return <span className="muted">{t('nobody')}</span>;
  if (holder.name === null) return <span className="muted">{t('hiddenName')}</span>;
  return (
    <>
      <bdi>{holder.name}</bdi> <span className="muted">({t(`holderKind.${holder.kind}`)})</span>
    </>
  );
}

const Route = ({ from, to }: Pick<Movement, 'from' | 'to'>) => {
  const t = useTranslations('Custody');
  return <>{t.rich('route', { from: () => <bdi>{from.name}</bdi>, to: () => <bdi>{to.name}</bdi> })}</>;
};

/** Un transfert en cours : le site qui reçoit confirme, celui qui envoie annule. */
function OpenMovement({ movement, active, onChanged }: { movement: Movement; active: Active; onChanged: () => Promise<unknown> }) {
  const t = useTranslations('Custody');
  const [arrivedAt, setArrivedAt] = useState('');
  const { busy, refusal, send } = useSubmit();
  return (
    <>
      <span className="sub">
        <Route {...movement} /> · {t.rich('departed', { date: () => <Instant value={movement.departedAt} timeZone={active.timeZone} /> })}
      </span>
      {movement.reason !== null && (
        <span className="sub">
          <bdi>{movement.reason}</bdi>
        </span>
      )}
      {movement.canReceive ? (
        <form
          className="inline-form"
          onSubmit={(event) => {
            event.preventDefault();
            send(`/movements/${movement.id}/arrival`, { arrivedAt }, async () => {
              await onChanged();
              return '';
            });
          }}
        >
          <TimeField id={`arrival-${movement.id}`} label={t('arrivedAt')} active={active} value={arrivedAt} onChange={setArrivedAt} />
          <p className="hint">{t('arrivalHint')}</p>
          <RefusalText answer={refusal} />
          <Submit busy={busy}>{t('confirmArrival')}</Submit>
        </form>
      ) : (
        <span className="sub">{t('waitingReceiver')}</span>
      )}
      {movement.canCancel && (
        <ReasonForm
          id={`cancel-${movement.id}`}
          open={t('cancelMovement')}
          label={t('cancelReason')}
          hint={t('noName')}
          submit={t('cancelSubmit')}
          path={`/movements/${movement.id}/cancellation`}
          onDone={onChanged}
        />
      )}
    </>
  );
}

// ————— Tout le parc —————

export function CustodyOverview() {
  const t = useTranslations('Custody');
  const views = useTranslations('Views');
  const fleet = useTranslations('Fleet');
  const { active, failure } = useActive();
  const { data, failure: loadFailure, reload } = useLoad<CustodyResponse>(active ? '/custody' : null);
  const problem = failure ?? loadFailure;
  if (problem) return <Failed failure={problem} />;
  if (!active || !data) return <Loading />;
  const managesPeople = active.permissions.includes('assignment.manage');
  return (
    <div className="stack">
      <PageHead title={t('title')} lead={t('lead')} />
      <Views
        label={views('sections')}
        tabs={[{ id: 'held', label: views('tab.held') }, { id: 'route', label: views('tab.route') }, managesPeople && { id: 'people', label: views('tab.people') }]}
      >
        <View id="held">
          <section {...card('asset')} aria-labelledby="custody-assets">
            <h2 id="custody-assets">{t('assetsTitle')}</h2>
            <dl className="tiles">
              <Tile label={t('held')} value={data.held}>
                {t('heldHint')}
              </Tile>
              <Tile label={t('free')} value={data.free}>
                {t('freeHint')}
              </Tile>
            </dl>
            {data.assets.length === 0 ? (
              <p className="muted">{t('noAssets')}</p>
            ) : (
              <ShortList items={data.assets} tall cut={data.truncated} text={({ code, className, site, holder }) => [code, className, site.name, holder?.name ?? null]}>
                {(shown) => (
                  <div className="table-wrap">
                    <table>
                      <caption className="visually-hidden">{t('assetsTitle')}</caption>
                      <thead>
                        <tr>
                          <th scope="col">{t('equipment')}</th>
                          <th scope="col">{t('where')}</th>
                          <th scope="col">{t('who')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {shown.map((one) => (
                          <tr key={one.assetId}>
                            <th scope="row">
                              <Link href={`/assets/${one.assetId}`}>
                                <bdi>{one.code}</bdi>
                              </Link>
                              <span className="sub">
                                <bdi>{one.className}</bdi>
                              </span>
                            </th>
                            <td>
                              <bdi>{one.site.name}</bdi> {one.enRoute && <span className="badge document-expiring">{t('enRoute')}</span>}
                            </td>
                            <td>
                              <HolderName holder={one.holder} />
                              {one.since !== null && (
                                <span className="sub">{t.rich('since', { date: () => <Instant value={one.since} timeZone={active.timeZone} /> })}</span>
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
            {data.truncated && <p className="hint">{fleet('truncated', { count: data.assets.length })}</p>}
            {!data.canReadNames && <p className="hint">{t('namesHidden')}</p>}
          </section>
        </View>
        <View id="route" count={data.enRoute.length}>
          <section {...card('time')} aria-labelledby="custody-route">
            <h2 id="custody-route">{t('enRouteTitle')}</h2>
            <p className="hint">{t('enRouteLead')}</p>
            {data.enRoute.length === 0 ? (
              <p className="muted">{t('noneEnRoute')}</p>
            ) : (
              <ShortList items={data.enRoute} tall text={({ code, className }) => [code, className]}>
                {(shown) => (
                  <ul className="class-list">
                    {shown.map((one) => (
                      <li key={one.id}>
                        <strong>{one.canOpen ? <Link href={`/assets/${one.assetId}`}><bdi>{one.code}</bdi></Link> : <bdi>{one.code}</bdi>}</strong>{' '}
                        <span className="muted">
                          (<bdi>{one.className}</bdi>)
                        </span>
                        <OpenMovement movement={one} active={active} onChanged={reload} />
                      </li>
                    ))}
                  </ul>
                )}
              </ShortList>
            )}
          </section>
        </View>
        {managesPeople && (
          <View id="people">
            <People active={active} />
          </View>
        )}
      </Views>
    </div>
  );
}

// ————— Personnes (loi 18-07) —————

function People({ active }: { active: Active }) {
  const t = useTranslations('Custody.people');
  const { data, failure, reload } = useLoad<PeopleResponse>('/people');
  return (
    <section {...card('organization')} aria-labelledby="custody-people">
      <h2 id="custody-people">{t('title')}</h2>
      <p className="hint">{t('lead')}</p>
      {failure && <Failed failure={failure} />}
      {!data && !failure && <Loading />}
      {data && (
        <>
          <p>
            <span className={`badge ${data.policy?.allowed ? 'valid' : ''}`}>{t(data.policy?.allowed ? 'allowed' : 'notAllowed')}</span>
            {data.policy?.allowed && data.policy.legalReference !== null && (
              <span className="sub">
                {t.rich('reference', { value: () => <bdi>{data.policy?.legalReference}</bdi> })}{' '}
                {t.rich('setOn', { date: () => <Instant value={data.policy?.setAt ?? null} timeZone={active.timeZone} /> })}
              </span>
            )}
          </p>
          {!data.policy?.allowed && <p className="hint">{t('withoutPolicy')}</p>}
          {data.canAuthorize && <PolicyForm key={data.policy?.setAt ?? ''} allowed={data.policy?.allowed ?? false} onSaved={reload} />}
          {data.people.length > 0 && (
            <ShortList items={data.people} tall text={({ name, employer }) => [name, employer]}>
              {(shown) => (
                <ul className="class-list">
                  {shown.map((one) => (
                    <PersonLine key={`${one.id}-${one.name}-${one.kind}-${one.employer ?? ''}`} person={one} onChanged={reload} />
                  ))}
                </ul>
              )}
            </ShortList>
          )}
          {data.policy?.allowed && (
            <details>
              <summary>{t('new')}</summary>
              <PersonForm key={data.people.length} path="/people" submit={t('create')} onSaved={reload} />
            </details>
          )}
        </>
      )}
    </section>
  );
}

function PolicyForm({ allowed, onSaved }: { allowed: boolean; onSaved: () => Promise<unknown> }) {
  const t = useTranslations('Custody.people');
  const [reference, setReference] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const { busy, refusal, send } = useSend();
  return (
    <details>
      <summary>{t(allowed ? 'stop' : 'authorize')}</summary>
      <form
        onSubmit={send(
          () => post('/people-policy', { allowed: !allowed, legalReference: allowed ? null : reference }),
          async () => {
            await onSaved();
          },
        )}
      >
        <p className="hint">{t(allowed ? 'stopLead' : 'authorizeLead')}</p>
        {!allowed && (
          <>
            <Labeled id="policy-reference" label={t('referenceLabel')} hint={t('referenceHint')}>
              <input id="policy-reference" required maxLength={textLimits.title} dir="auto" autoComplete="off" aria-describedby="policy-reference-hint" value={reference} onChange={(event) => { setReference(event.target.value); }} />
            </Labeled>
            <label className="check">
              <input type="checkbox" required checked={confirmed} onChange={(event) => { setConfirmed(event.target.checked); }} />
              {t('authorizeConfirm')}
            </label>
          </>
        )}
        <RefusalText answer={refusal} />
        <div className="actions">
          <SubmitButton busy={busy} label={t(allowed ? 'stopSubmit' : 'authorizeSubmit')} />
        </div>
      </form>
    </details>
  );
}

type Person = PeopleResponse['people'][number];

function PersonLine({ person, onChanged }: { person: Person; onChanged: () => Promise<unknown> }) {
  const t = useTranslations('Custody.people');
  const [editing, setEditing] = useState(false);
  const { busy, refusal, send } = useSend();
  return (
    <li>
      <bdi>{person.name}</bdi>{' '}
      <span className="muted">
        ({t(`kind.${person.kind}`)}
        {person.employer !== null && (
          <>
            {' · '}
            <bdi>{person.employer}</bdi>
          </>
        )}
        )
      </span>
      {editing ? (
        <>
          <PersonForm path={`/people/${person.id}`} person={person} submit={t('save')} onSaved={onChanged} />
          <form
            className="inline-form"
            onSubmit={send(
              () => post(`/people/${person.id}/departure`),
              async () => {
                await onChanged();
              },
            )}
          >
            <p className="hint">{t('leaveLead')}</p>
            <RefusalText answer={refusal} />
            <div className="actions">
              <SubmitButton busy={busy} label={t('leave')} />
              <button type="button" className="secondary" onClick={() => { setEditing(false); }}>
                {t('cancel')}
              </button>
            </div>
          </form>
        </>
      ) : (
        <>
          {' '}
          <button type="button" className="link" onClick={() => { setEditing(true); }}>
            {t('edit')}
          </button>
        </>
      )}
    </li>
  );
}

function PersonForm({ path, person, submit, onSaved }: { path: string; person?: Person; submit: string; onSaved: () => Promise<unknown> }) {
  const t = useTranslations('Custody.people');
  const [name, setName] = useState(person?.name ?? '');
  const [kind, setKind] = useState<PersonKind>(person?.kind ?? 'DRIVER');
  const [employer, setEmployer] = useState(person?.employer ?? '');
  const { busy, refusal, send } = useSend();
  const id = person?.id ?? 'new';
  return (
    <form
      className="inline-form"
      onSubmit={send(
        () => post(path, { name, kind, employer: employer === '' ? null : employer }),
        async () => {
          await onSaved();
        },
      )}
    >
      <div className="grid-2">
        <Labeled id={`person-name-${id}`} label={t('name')} hint={t('nameHint')}>
          <input id={`person-name-${id}`} required maxLength={textLimits.name} dir="auto" autoComplete="off" aria-describedby={`person-name-${id}-hint`} value={name} onChange={(event) => { setName(event.target.value); }} />
        </Labeled>
        <Labeled id={`person-kind-${id}`} label={t('kindLabel')}>
          <select id={`person-kind-${id}`} value={kind} onChange={(event) => { setKind(event.target.value as PersonKind); }}>
            {personKinds.map((one) => (
              <option key={one} value={one}>
                {t(`kind.${one}`)}
              </option>
            ))}
          </select>
        </Labeled>
        <Labeled id={`person-employer-${id}`} label={t('employer')} hint={t('employerHint')}>
          <input id={`person-employer-${id}`} maxLength={textLimits.name} dir="auto" autoComplete="off" aria-describedby={`person-employer-${id}-hint`} value={employer} onChange={(event) => { setEmployer(event.target.value); }} />
        </Labeled>
      </div>
      <RefusalText answer={refusal} />
      <div className="actions">
        <SubmitButton busy={busy} label={submit} />
      </div>
    </form>
  );
}

// ————— Un équipement —————

export function AssetCustody({ assetId, active, onMoved }: { assetId: string; active: Active; onMoved: () => Promise<unknown> }) {
  const t = useTranslations('Custody');
  const [at, setAt] = useState('');
  // `turn` : la même date se relit à chaque recherche, et après un changement.
  const [asked, setAsked] = useState({ at: '', turn: 0 });
  const { data, failure, reload } = useLoad<AssetCustodyResponse>(`/assets/${assetId}/custody`);
  const changed = async () => {
    await Promise.all([reload(), onMoved()]);
    setAsked(({ at: day, turn }) => ({ at: day, turn: turn + 1 }));
  };
  // Un trajet dont personne n'a confirmé l'arrivée se lit sur l'onglet, même fermé.
  useToHandle('custody', data?.movement ? 1 : 0);
  const current = data?.assignments.find(({ endsAt, voided }) => endsAt === null && voided === null);
  return (
    <section {...card('asset')} aria-labelledby="asset-custody">
      <h2 id="asset-custody">{t('assetTitle')}</h2>
      {failure && <Failed failure={failure} />}
      {!data && !failure && <Loading />}
      {data && (
        <>
          <dl className="facts">
            <dt>{t('where')}</dt>
            <dd>
              {data.answer.exited ? <span className="muted">{t('exited')}</span> : <bdi>{data.site.name}</bdi>} {data.movement && <span className="badge document-expiring">{t('enRoute')}</span>}
            </dd>
            <dt>{t('who')}</dt>
            <dd>
              <HolderName holder={current?.holder ?? null} />
              {current && <span className="sub">{t.rich('since', { date: () => <Instant value={current.startsAt} timeZone={active.timeZone} /> })}</span>}
            </dd>
          </dl>
          {data.movement && <OpenMovement movement={data.movement} active={active} onChanged={changed} />}
          {current && data.canAssign && <Return assignmentId={current.id} active={active} onChanged={changed} />}
          {data.canTransfer && !data.movement && <Departure assetId={assetId} siteId={data.site.id} active={active} onChanged={changed} />}
          {data.canAssign && !data.movement && <Handover assetId={assetId} past={current !== undefined} active={active} onChanged={changed} />}

          <details className="gesture">
            <summary>{t('question')}</summary>
            <form
              className="inline-form"
              onSubmit={(event) => {
                event.preventDefault();
                setAsked(({ turn }) => ({ at, turn: turn + 1 }));
              }}
            >
              <TimeField id="custody-at" label={t('at')} active={active} value={at} onChange={setAt} />
              <Submit busy={false}>{t('ask')}</Submit>
            </form>
            {asked.at !== '' && <Answered key={asked.turn} assetId={assetId} at={asked.at} active={active} />}
          </details>

          {data.movements.length + data.assignments.length > 0 && <History data={data} active={active} onChanged={changed} />}
          {!data.canReadNames && data.assignments.some(({ holder }) => holder.name === null) && <p className="hint">{t('namesHidden')}</p>}
        </>
      )}
    </section>
  );
}

/** Une question par date : la réponse d'une autre date ne reste jamais à l'écran pendant la recherche. */
function Answered({ assetId, at, active }: { assetId: string; at: string; active: Active }) {
  const t = useTranslations('Custody');
  const { data, failure } = useLoad<AssetCustodyResponse>(`/assets/${assetId}/custody?at=${at}`);
  if (failure) return <Failed failure={failure} />;
  if (!data) return <Loading />;
  const { answer } = data;
  return (
    <div role="status">
      <p>{t.rich('answerAt', { date: () => <Instant value={answer.at} timeZone={active.timeZone} /> })}</p>
      <dl className="facts">
        <dt>{t('where')}</dt>
        <dd>
          {answer.site ? (
            <bdi>{answer.site.name}</bdi>
          ) : answer.transit ? (
            <>
              <span className="badge document-expiring">{t('enRoute')}</span> <Route {...answer.transit} />
            </>
          ) : answer.exited ? (
            <span className="muted">{t('exited')}</span>
          ) : (
            <span className="muted">{t('unknownPlace')}</span>
          )}
        </dd>
        <dt>{t('who')}</dt>
        <dd>
          <HolderName holder={answer.holder} />
        </dd>
      </dl>
    </div>
  );
}

function History({ data, active, onChanged }: { data: AssetCustodyResponse; active: Active; onChanged: () => Promise<unknown> }) {
  const t = useTranslations('Custody');
  const fleet = useTranslations('Fleet');
  const instant = (value: string) => () => <Instant value={value} timeZone={active.timeZone} />;
  return (
    <details>
      <summary>{t('history')}</summary>
      {data.assignments.length > 0 && (
        <>
          <h3>{t('assignments')}</h3>
          <ShortList items={data.assignments} tall>
            {(shown) => (
              <ul className="issues">
                {shown.map((one) => (
                  <li key={one.id}>
                    <HolderName holder={one.holder} /> {one.voided && <span className="badge defect-rejected">{t('voided')}</span>}
                    <span className="sub">
                      {one.endsAt === null
                        ? t.rich('since', { date: instant(one.startsAt) })
                        : t.rich('period', { from: instant(one.startsAt), to: instant(one.endsAt) })}
                    </span>
                    {one.voided !== null && one.voided.reason !== null && (
                      <span className="sub">
                        <bdi>{one.voided.reason}</bdi>
                      </span>
                    )}
                    {!one.voided && data.canAssign && (
                      <ReasonForm
                        id={`void-${one.id}`}
                        open={t('void')}
                        label={t('voidReason')}
                        hint={t('noName')}
                        submit={t('voidSubmit')}
                        path={`/assignments/${one.id}/void`}
                        onDone={onChanged}
                      />
                    )}
                  </li>
                ))}
              </ul>
            )}
          </ShortList>
        </>
      )}
      {data.movements.length > 0 && (
        <>
          <h3>{t('movements')}</h3>
          <ShortList items={data.movements} tall>
            {(shown) => (
              <ul className="issues">
                {shown.map((one) => (
                  <li key={one.id}>
                    <Route {...one} /> {one.cancelled && <span className="badge defect-rejected">{t('cancelled')}</span>}
                    <span className="sub">
                      {t.rich('departed', { date: instant(one.departedAt) })}
                      {one.arrivedAt !== null && (
                        <>
                          {' · '}
                          {t.rich('arrived', { date: instant(one.arrivedAt), name: () => <bdi>{one.receivedBy ?? t('formerMember')}</bdi> })}
                        </>
                      )}
                    </span>
                    {one.cancelled && (
                      <span className="sub">
                        <bdi>{one.cancelled.reason}</bdi>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </ShortList>
        </>
      )}
      {data.truncated && <p className="hint">{fleet('truncated', { count: Math.max(data.movements.length, data.assignments.length) })}</p>}
    </details>
  );
}

function Departure({ assetId, siteId, active, onChanged }: { assetId: string; siteId: string; active: Active; onChanged: () => Promise<unknown> }) {
  const t = useTranslations('Custody.departure');
  const fleet = useTranslations('Fleet');
  const [open, setOpen] = useState(false);
  const places = useLoad<PlacesResponse>(open ? '/places?for=asset.read' : null);
  const [toSiteId, setTo] = useState('');
  const [departedAt, setDepartedAt] = useState('');
  const [reason, setReason] = useState('');
  const { busy, refusal, send } = useSubmit();
  const sites = (places.data ?? []).filter(({ id, type, closed }) => type === 'SITE' && !closed && id !== siteId);
  return (
    <details onToggle={(event) => { setOpen(event.currentTarget.open); }}>
      <summary>{t('title')}</summary>
      {places.failure && <Failed failure={places.failure} />}
      {places.data && sites.length === 0 && <p className="muted">{t('noSite')}</p>}
      {sites.length > 0 && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            send(`/assets/${assetId}/movements`, { toSiteId, departedAt, reason: reason === '' ? null : reason }, async () => {
              await onChanged();
              return '';
            });
          }}
        >
          <p className="hint">{t('lead')}</p>
          <Labeled id="departure-to" label={t('to')}>
            <select id="departure-to" required value={toSiteId} onChange={(event) => { setTo(event.target.value); }}>
              <option value="">{fleet('choose')}</option>
              {sites.map(({ id, name, code }) => (
                <option key={id} value={id}>
                  {name} ({code})
                </option>
              ))}
            </select>
          </Labeled>
          <TimeField id="departure-at" label={t('at')} active={active} value={departedAt} onChange={setDepartedAt} />
          <Labeled id="departure-reason" label={t('reason')} hint={t('reasonHint')}>
            <input id="departure-reason" maxLength={textLimits.note} dir="auto" aria-describedby="departure-reason-hint" value={reason} onChange={(event) => { setReason(event.target.value); }} />
          </Labeled>
          <RefusalText answer={refusal} />
          <Submit busy={busy}>{t('submit')}</Submit>
        </form>
      )}
    </details>
  );
}

/** Confier l'équipement : à une équipe toujours, à une personne si l'entreprise l'a permis. `past` : quelqu'un l'a déjà. */
function Handover({ assetId, past, active, onChanged }: { assetId: string; past: boolean; active: Active; onChanged: () => Promise<unknown> }) {
  const t = useTranslations('Custody.handover');
  const fleet = useTranslations('Fleet');
  const [open, setOpen] = useState(false);
  const places = useLoad<PlacesResponse>(open ? '/places?for=asset.read' : null);
  // Chaque lecture des noms s'inscrit au carnet : la liste ne se charge qu'à l'ouverture.
  const people = useLoad<PeopleResponse>(open ? '/people' : null);
  const [choice, setChoice] = useState('');
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const { busy, refusal, done, send } = useSubmit();
  const teams = (places.data ?? []).filter(({ type, closed }) => type === 'TEAM' && !closed);
  const named = people.data?.policy?.allowed ? people.data.people : [];
  const failure = places.failure ?? people.failure;
  return (
    <details onToggle={(event) => { setOpen(event.currentTarget.open); }}>
      <summary>{t(past ? 'pastTitle' : 'title')}</summary>
      {failure && <Failed failure={failure} />}
      {open && !failure && (!places.data || !people.data) && <Loading />}
      {places.data && people.data && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const [kind, id] = choice.split(':');
            send(`/assets/${assetId}/assignments`, { holder: { kind, id }, startsAt, endsAt: endsAt === '' ? null : endsAt }, async () => {
              setChoice('');
              setStartsAt('');
              setEndsAt('');
              await onChanged();
              return t('saved');
            });
          }}
        >
          <p className="hint">{t(people.data.policy?.allowed ? 'lead' : 'teamsOnly')}</p>
          {teams.length + named.length === 0 ? (
            <p className="muted">{t('noHolder')}</p>
          ) : (
            <>
              <Labeled id="handover-to" label={t('to')}>
                <select id="handover-to" required value={choice} onChange={(event) => { setChoice(event.target.value); }}>
                  <option value="">{fleet('choose')}</option>
                  {teams.length > 0 && (
                    <optgroup label={t('teams')}>
                      {teams.map(({ id, name }) => (
                        <option key={id} value={`TEAM:${id}`}>
                          {name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {named.length > 0 && (
                    <optgroup label={t('people')}>
                      {named.map(({ id, name }) => (
                        <option key={id} value={`PERSON:${id}`}>
                          {name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </Labeled>
              <TimeField id="handover-from" label={t('from')} active={active} value={startsAt} onChange={setStartsAt} />
              <TimeField id="handover-until" label={t('until')} active={active} value={endsAt} onChange={setEndsAt} required={past} />
              {!past && <p className="hint">{t('untilHint')}</p>}
              <RefusalText answer={refusal} />
              <Submit busy={busy}>{t('submit')}</Submit>
            </>
          )}
          <Done text={done} />
        </form>
      )}
    </details>
  );
}

function Return({ assignmentId, active, onChanged }: { assignmentId: string; active: Active; onChanged: () => Promise<unknown> }) {
  const t = useTranslations('Custody');
  const [endsAt, setEndsAt] = useState('');
  const { busy, refusal, send } = useSubmit();
  return (
    <details>
      <summary>{t('return')}</summary>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          send(`/assignments/${assignmentId}/end`, { endsAt }, async () => {
            await onChanged();
            return '';
          });
        }}
      >
        <TimeField id="return-at" label={t('returnedAt')} active={active} value={endsAt} onChange={setEndsAt} />
        <RefusalText answer={refusal} />
        <Submit busy={busy}>{t('returnSubmit')}</Submit>
      </form>
    </details>
  );
}
