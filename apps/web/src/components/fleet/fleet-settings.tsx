'use client';
// Réglages du parc : les lieux (entités juridiques, sites et équipes) et les classes d'actifs, avec leurs compteurs et
// l'usage quotidien maximal donné par le client. Aucune classe ni limite n'est proposée d'office.
import {
  textLimits,
  identifierKinds,
  meterKinds,
  type AssetClassesResponse,
  type IdentifierKindCode,
  type MeterKindCode,
  type PlacesResponse,
} from '@nexttransit/contracts';
import { useTranslations } from 'next-intl';
import { useState, type SyntheticEvent } from 'react';
import { post, type Answer } from '../../lib/api';
import { card } from '../card';
import { Failed, Labeled, Loading, PageHead, RefusalText, useActive, useLoad } from './common';
import { ShortList, View, Views } from './views';

/** Un formulaire qui envoie une fois à la fois, et garde le refus de l'API pour l'afficher. */
export function useSend() {
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Answer<unknown> | null>(null);
  const send = (work: () => Promise<Answer<unknown>>, done: () => Promise<void> | void) => (event: SyntheticEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    void work().then(async (answer) => {
      setBusy(false);
      if (answer.ok) await done();
      else setRefusal(answer);
    });
  };
  return { busy, refusal, send };
}

export function SubmitButton({ busy, label }: { busy: boolean; label: string }) {
  const fleet = useTranslations('Fleet');
  return (
    <button type="submit" disabled={busy} aria-busy={busy}>
      {busy ? fleet('working') : label}
    </button>
  );
}

export function FleetSettings() {
  const t = useTranslations('Fleet.settings');
  const views = useTranslations('Views');
  const { active, failure } = useActive();
  const places = useLoad<PlacesResponse>(active ? '/places?for=asset.read' : null);
  const classes = useLoad<AssetClassesResponse>(active ? '/asset-classes' : null);
  const problem = failure ?? places.failure ?? classes.failure;
  if (problem) return <Failed failure={problem} />;
  if (!active || !places.data || !classes.data) return <Loading />;
  const can = (permission: string) => active.permissions.includes(permission);

  return (
    <div className="stack">
      <PageHead title={t('title')} lead={t('lead')} />
      <Views label={views('sections')} tabs={[{ id: 'places', label: views('tab.places') }, { id: 'classes', label: views('tab.classes') }]}>
        <View id="places">
          <Places places={places.data} canManage={can('organization.manage')} onChange={places.reload} />
        </View>
        <View id="classes">
          <Classes classes={classes.data} canManage={can('asset.manage')} onChange={classes.reload} />
        </View>
      </Views>
    </div>
  );
}

function Places({
  places,
  canManage,
  onChange,
}: {
  places: PlacesResponse;
  canManage: boolean;
  onChange: () => Promise<unknown>;
}) {
  const t = useTranslations('Fleet.settings');
  const fleet = useTranslations('Fleet');
  const entity = useSend();
  const site = useSend();
  const [entityCode, setEntityCode] = useState('');
  const [entityName, setEntityName] = useState('');
  const [parentId, setParent] = useState('');
  const [siteCode, setSiteCode] = useState('');
  const [siteName, setSiteName] = useState('');
  const parents = places.filter(({ type, closed }) => (type === 'LEGAL_ENTITY' || type === 'BUSINESS_UNIT') && !closed);
  const byId = new Map(places.map((place) => [place.id, place]));

  return (
    <section {...card('organization')} aria-labelledby="places-title">
      <h2 id="places-title">{t('placesTitle')}</h2>
      <p className="hint">{t('placesLead')}</p>
      {places.length === 0 ? (
        <p className="muted">{t('noPlaces')}</p>
      ) : (
        <ShortList items={places} text={({ name, code }) => [name, code]}>
          {(shown) => (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">{t('placeName')}</th>
                    <th scope="col">{t('placeCode')}</th>
                    <th scope="col">{t('placeType')}</th>
                    <th scope="col">{t('placeParent')}</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map(({ id, name, code, type, parentId: parent, closed }) => (
                    <tr key={id}>
                      <th scope="row">
                        <bdi>{name}</bdi> {closed && <span className="badge">{t('closed')}</span>}
                      </th>
                      <td>
                        <bdi dir="ltr">{code}</bdi>
                      </td>
                      <td>{t(`nodeType.${type}`)}</td>
                      <td>{parent ? <bdi>{byId.get(parent)?.name ?? ''}</bdi> : <span className="muted">{fleet('none')}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </ShortList>
      )}
      {canManage && (
        <div className="grid-2 align-start">
          <form
            onSubmit={entity.send(
              () => post('/organization/legal-entities', { code: entityCode, name: entityName }),
              async () => {
                setEntityCode('');
                setEntityName('');
                await onChange();
              },
            )}
          >
            <h3>{t('newEntity')}</h3>
            <Labeled id="entity-name" label={t('placeName')}>
              <input id="entity-name" required maxLength={textLimits.name} dir="auto" value={entityName} onChange={(event) => { setEntityName(event.target.value); }} />
            </Labeled>
            <Labeled id="entity-code" label={t('placeCode')} hint={t('codeHint')}>
              <input id="entity-code" required maxLength={textLimits.shortCode} dir="ltr" autoComplete="off" value={entityCode} onChange={(event) => { setEntityCode(event.target.value); }} />
            </Labeled>
            <RefusalText answer={entity.refusal} />
            <div className="actions">
              <SubmitButton busy={entity.busy} label={t('createEntity')} />
            </div>
          </form>
          <form
            onSubmit={site.send(
              () => post('/organization/sites', { parentId, code: siteCode, name: siteName }),
              async () => {
                setSiteCode('');
                setSiteName('');
                await onChange();
              },
            )}
          >
            <h3>{t('newSite')}</h3>
            {parents.length === 0 ? (
              <p className="muted">{t('needEntity')}</p>
            ) : (
              <>
                <Labeled id="site-parent" label={t('placeParent')}>
                  <select id="site-parent" required value={parentId} onChange={(event) => { setParent(event.target.value); }}>
                    <option value="">{fleet('choose')}</option>
                    {parents.map(({ id, name, code }) => (
                      <option key={id} value={id}>
                        {name} ({code})
                      </option>
                    ))}
                  </select>
                </Labeled>
                <Labeled id="site-name" label={t('placeName')}>
                  <input id="site-name" required maxLength={textLimits.name} dir="auto" value={siteName} onChange={(event) => { setSiteName(event.target.value); }} />
                </Labeled>
                <Labeled id="site-code" label={t('placeCode')} hint={t('codeHint')}>
                  <input id="site-code" required maxLength={textLimits.shortCode} dir="ltr" autoComplete="off" value={siteCode} onChange={(event) => { setSiteCode(event.target.value); }} />
                </Labeled>
                <RefusalText answer={site.refusal} />
                <div className="actions">
                  <SubmitButton busy={site.busy} label={t('createSite')} />
                </div>
              </>
            )}
          </form>
        </div>
      )}
      {canManage && <NewTeam places={places} onSaved={onChange} />}
    </section>
  );
}

/** Une équipe reçoit des équipements sans nommer personne (mission 3.7). */
function NewTeam({ places, onSaved }: { places: PlacesResponse; onSaved: () => Promise<unknown> }) {
  const t = useTranslations('Fleet.settings');
  const fleet = useTranslations('Fleet');
  const [parentId, setParent] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const { busy, refusal, send } = useSend();
  const parents = places.filter(({ type, closed }) => type !== 'TEAM' && !closed);
  if (parents.length === 0) return null;
  return (
    <details className="gesture">
      <summary>{t('newTeam')}</summary>
      <form
        onSubmit={send(
          () => post('/organization/teams', { parentId, code, name }),
          async () => {
            setCode('');
            setName('');
            await onSaved();
          },
        )}
      >
        <p className="hint">{t('teamLead')}</p>
        <div className="grid-2">
          <Labeled id="team-parent" label={t('placeParent')}>
            <select id="team-parent" required value={parentId} onChange={(event) => { setParent(event.target.value); }}>
              <option value="">{fleet('choose')}</option>
              {parents.map((place) => (
                <option key={place.id} value={place.id}>
                  {place.name} ({place.code})
                </option>
              ))}
            </select>
          </Labeled>
          <Labeled id="team-name" label={t('placeName')}>
            <input id="team-name" required maxLength={textLimits.name} dir="auto" value={name} onChange={(event) => { setName(event.target.value); }} />
          </Labeled>
          <Labeled id="team-code" label={t('placeCode')} hint={t('codeHint')}>
            <input id="team-code" required maxLength={textLimits.shortCode} dir="ltr" autoComplete="off" value={code} onChange={(event) => { setCode(event.target.value); }} />
          </Labeled>
        </div>
        <RefusalText answer={refusal} />
        <div className="actions">
          <SubmitButton busy={busy} label={t('createTeam')} />
        </div>
      </form>
    </details>
  );
}

function Classes({
  classes,
  canManage,
  onChange,
}: {
  classes: AssetClassesResponse;
  canManage: boolean;
  onChange: () => Promise<unknown>;
}) {
  const t = useTranslations('Fleet.settings');
  const assets = useTranslations('Assets');
  const creation = useSend();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [meters, setMeters] = useState<Partial<Record<MeterKindCode, string>>>({});
  const [required, setRequired] = useState<IdentifierKindCode[]>([]);

  return (
    <section {...card('asset')} aria-labelledby="classes-title">
      <h2 id="classes-title">{t('classesTitle')}</h2>
      <p className="hint">{t('classesLead')}</p>
      {classes.length === 0 ? (
        <p className="muted">{t('noClasses')}</p>
      ) : (
        <ShortList items={classes} tall text={({ name, code }) => [name, code]}>
          {(shown) => (
            <ul className="class-list">
              {shown.map((one) => (
                <li key={one.id}>
                  <p className="class-name">
                    <bdi>{one.name}</bdi> <span className="muted">({one.code})</span>
                  </p>
                  <p className="hint">
                    {one.requiredIdentifiers.length === 0
                      ? t('noRequiredIdentifiers')
                      : t('requiredIdentifiers', {
                          list: one.requiredIdentifiers.map((kind) => assets(`identifierKind.${kind}`)).join(' · '),
                        })}
                  </p>
                  {one.meters.length === 0 ? (
                    <p className="muted">{t('noMeters')}</p>
                  ) : (
                    <ul className="meter-limits">
                      {one.meters.map(({ kind, maxDailyUsage }) => (
                        <DailyMaximum
                          key={kind}
                          classId={one.id}
                          kind={kind}
                          value={maxDailyUsage}
                          canManage={canManage}
                          onChange={onChange}
                        />
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          )}
        </ShortList>
      )}
      {canManage && (
        <form
          onSubmit={creation.send(
            () =>
              post('/asset-classes', {
                code,
                name,
                meters: meterKinds.flatMap((kind) => {
                  const limit = meters[kind];
                  return limit === undefined ? [] : [{ kind, maxDailyUsage: limit === '' ? null : limit }];
                }),
                requiredIdentifiers: required,
              }),
            async () => {
              setCode('');
              setName('');
              setMeters({});
              setRequired([]);
              await onChange();
            },
          )}
        >
          <h3>{t('newClass')}</h3>
          <div className="grid-2">
            <Labeled id="class-name" label={t('className')}>
              <input id="class-name" required maxLength={textLimits.name} dir="auto" value={name} onChange={(event) => { setName(event.target.value); }} />
            </Labeled>
            <Labeled id="class-code" label={t('classCode')} hint={t('classCodeHint')}>
              <input id="class-code" required maxLength={textLimits.shortCode} dir="ltr" autoComplete="off" value={code} onChange={(event) => { setCode(event.target.value); }} />
            </Labeled>
          </div>
          <fieldset>
            <legend>{t('meters')}</legend>
            <p className="hint">{t('metersHint')}</p>
            {meterKinds.map((kind) => {
              const chosen = meters[kind] !== undefined;
              return (
                <div className="grid-2" key={kind}>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={chosen}
                      onChange={(event) => {
                        const { checked } = event.target;
                        setMeters((current) =>
                          checked
                            ? { ...current, [kind]: '' }
                            : Object.fromEntries(Object.entries(current).filter(([one]) => one !== kind)),
                        );
                      }}
                    />
                    {assets(`meterKind.${kind}`)}
                  </label>
                  {chosen && (
                    <Labeled id={`limit-${kind}`} label={t('maxDaily', { unit: assets(`unit.${kind === 'KM' ? 'KM' : kind === 'HOURS' ? 'H' : 'CYCLE'}`) })} hint={t('maxDailyHint')}>
                      <input
                        id={`limit-${kind}`}
                        inputMode="decimal"
                        pattern="\d{1,12}(\.\d{1,6})?"
                        dir="ltr"
                        value={meters[kind] ?? ''}
                        onChange={(event) => {
                          const { value } = event.target;
                          setMeters((current) => ({ ...current, [kind]: value }));
                        }}
                      />
                    </Labeled>
                  )}
                </div>
              );
            })}
          </fieldset>
          <fieldset>
            <legend>{t('identifiers')}</legend>
            <p className="hint">{t('identifiersHint')}</p>
            <div className="checks">
              {identifierKinds.map((kind) => (
                <label className="check" key={kind}>
                  <input
                    type="checkbox"
                    checked={required.includes(kind)}
                    onChange={(event) => {
                      const { checked } = event.target;
                      setRequired((current) => (checked ? [...current, kind] : current.filter((one) => one !== kind)));
                    }}
                  />
                  {assets(`identifierKind.${kind}`)}
                </label>
              ))}
            </div>
          </fieldset>
          <RefusalText answer={creation.refusal} />
          <div className="actions">
            <SubmitButton busy={creation.busy} label={t('createClass')} />
          </div>
        </form>
      )}
    </section>
  );
}

function DailyMaximum({
  classId,
  kind,
  value,
  canManage,
  onChange,
}: {
  classId: string;
  kind: MeterKindCode;
  value: string | null;
  canManage: boolean;
  onChange: () => Promise<unknown>;
}) {
  const t = useTranslations('Fleet.settings');
  const assets = useTranslations('Assets');
  const unit = assets(`unit.${kind === 'KM' ? 'KM' : kind === 'HOURS' ? 'H' : 'CYCLE'}`);
  const [editing, setEditing] = useState(false);
  const [limit, setLimit] = useState(value ?? '');
  const change = useSend();
  const id = `daily-${classId}-${kind}`;
  return (
    <li>
      <span className="meter-name">{assets(`meterKind.${kind}`)}</span>{' '}
      <span>
        {value === null ? t('noLimit') : t('limit', { value, unit })}
      </span>
      {canManage && !editing && (
        <button type="button" className="link" onClick={() => { setEditing(true); }}>
          {t('changeLimit')}
        </button>
      )}
      {editing && (
        <form
          className="inline-form"
          onSubmit={change.send(
            () => post(`/asset-classes/${classId}/daily-maximum`, { kind, maxDailyUsage: limit === '' ? null : limit }),
            async () => {
              setEditing(false);
              await onChange();
            },
          )}
        >
          <Labeled id={id} label={t('maxDaily', { unit })} hint={t('limitChangeHint')}>
            <input
              id={id}
              inputMode="decimal"
              pattern="\d{1,12}(\.\d{1,6})?"
              dir="ltr"
              value={limit}
              onChange={(event) => { setLimit(event.target.value); }}
            />
          </Labeled>
          <RefusalText answer={change.refusal} />
          <div className="actions">
            <SubmitButton busy={change.busy} label={t('saveLimit')} />
            <button type="button" className="secondary" onClick={() => { setEditing(false); }}>
              {t('cancel')}
            </button>
          </div>
        </form>
      )}
    </li>
  );
}
