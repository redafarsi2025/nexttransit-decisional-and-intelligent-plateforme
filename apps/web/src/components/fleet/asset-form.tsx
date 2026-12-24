'use client';
// Ajouter un actif à la main, sans télématique : site, classe, identifiants et, s'ils sont connus, les premiers
// relevés. Rien n'est rempli d'office : un champ laissé vide est montré ensuite comme manquant.
import {
  modelYearRange,
  textLimits,
  identifierKinds,
  type AssetClassesResponse,
  type IdentifierKindCode,
  type MeterKindCode,
  type PlacesResponse,
} from '@nexttransit/contracts';
import { useTranslations } from 'next-intl';
import { useState, type SyntheticEvent } from 'react';
import { Link, useRouter } from '../../i18n/navigation';
import { post, type Answer } from '../../lib/api';
import { card } from '../card';
import { Failed, Labeled, Loading, nowIn, PageHead, RefusalText, useActive, useLoad } from './common';

type Readings = Partial<Record<MeterKindCode, { value: string; readAt: string }>>;

export function AssetForm() {
  const t = useTranslations('Fleet.newAsset');
  const fleet = useTranslations('Fleet');
  const assets = useTranslations('Assets');
  const router = useRouter();
  const { active, failure } = useActive();
  const places = useLoad<PlacesResponse>(active ? '/places?for=asset.manage' : null);
  const classes = useLoad<AssetClassesResponse>(active ? '/asset-classes' : null);
  const [siteNodeId, setSite] = useState('');
  const [classId, setClass] = useState('');
  const [internalCode, setCode] = useState('');
  const [identifiers, setIdentifiers] = useState<Record<IdentifierKindCode, string>>({
    REGISTRATION: '',
    CHASSIS: '',
    SERIAL_NUMBER: '',
  });
  const [make, setMake] = useState('');
  const [model, setModel] = useState('');
  const [modelYear, setYear] = useState('');
  const [commissionedOn, setCommissioned] = useState('');
  const [readings, setReadings] = useState<Readings>({});
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Answer<unknown> | null>(null);

  const problem = failure ?? places.failure ?? classes.failure;
  if (problem) return <Failed failure={problem} />;
  if (!active || !places.data || !classes.data) return <Loading />;
  const sites = places.data.filter(({ type, closed }) => type === 'SITE' && !closed);
  const chosen = classes.data.find(({ id }) => id === classId);

  if (sites.length === 0 || classes.data.length === 0) {
    return (
      <div className="stack">
        <PageHead title={t('title')} />
        <div className="empty">
          <p>{sites.length === 0 ? t('needSite') : t('needClass')}</p>
          <p>
            <Link href="/assets/settings">{t('openSettings')}</Link>
          </p>
        </div>
      </div>
    );
  }

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    const body = {
      siteNodeId,
      classId,
      internalCode,
      identifiers,
      make,
      model,
      modelYear: modelYear === '' ? null : Number(modelYear),
      commissionedOn: commissionedOn === '' ? null : commissionedOn,
      readings: (chosen?.meters ?? []).flatMap(({ kind }) => {
        const one = readings[kind];
        return one && one.value !== '' ? [{ kind, value: one.value, readAt: one.readAt }] : [];
      }),
    };
    void post<{ assetId: string }>('/assets', body).then((answer) => {
      setBusy(false);
      if (answer.ok) router.push(`/assets/${answer.data.assetId}`);
      else setRefusal(answer);
    });
  };
  const setReading = (kind: MeterKindCode, change: Partial<{ value: string; readAt: string }>) => {
    setReadings((current) => ({ ...current, [kind]: { value: '', readAt: '', ...current[kind], ...change } }));
  };

  return (
    <div className="stack">
      <PageHead title={t('title')} lead={t('lead')} />
      <form onSubmit={submit}>
        <fieldset {...card('asset')}>
          <legend>{t('identity')}</legend>
          <div className="grid-2">
            <Labeled id="asset-site" label={t('site')}>
              <select id="asset-site" required value={siteNodeId} onChange={(event) => { setSite(event.target.value); }}>
                <option value="">{fleet('choose')}</option>
                {sites.map(({ id, code, name }) => (
                  <option key={id} value={id}>
                    {name} ({code})
                  </option>
                ))}
              </select>
            </Labeled>
            <Labeled id="asset-class" label={t('class')} hint={t('classHint')}>
              <select
                id="asset-class"
                required
                value={classId}
                aria-describedby="asset-class-hint"
                onChange={(event) => {
                  setClass(event.target.value);
                  setReadings({});
                }}
              >
                <option value="">{fleet('choose')}</option>
                {classes.data.map(({ id, code, name }) => (
                  <option key={id} value={id}>
                    {name} ({code})
                  </option>
                ))}
              </select>
            </Labeled>
          </div>
          <Labeled id="asset-code" label={t('internalCode')} hint={t('internalCodeHint')}>
            <input
              id="asset-code"
              required
              maxLength={textLimits.code}
              dir="ltr"
              autoComplete="off"
              aria-describedby="asset-code-hint"
              value={internalCode}
              onChange={(event) => { setCode(event.target.value); }}
            />
          </Labeled>
        </fieldset>
        <fieldset {...card('evidence')}>
          <legend>{t('identifiers')}</legend>
          <div className="grid-3">
            {identifierKinds.map((kind) => (
              <Labeled
                key={kind}
                id={`asset-${kind}`}
                label={assets(`identifierKind.${kind}`)}
                hint={chosen?.requiredIdentifiers.includes(kind) ? t('requiredByClass') : undefined}
              >
                <input
                  id={`asset-${kind}`}
                  maxLength={textLimits.code}
                  dir="ltr"
                  autoComplete="off"
                  value={identifiers[kind]}
                  onChange={(event) => {
                    setIdentifiers((current) => ({ ...current, [kind]: event.target.value }));
                  }}
                />
              </Labeled>
            ))}
          </div>
        </fieldset>
        <fieldset {...card('asset')}>
          <legend>{t('description')}</legend>
          <div className="grid-2">
            <Labeled id="asset-make" label={assets('missing.make')}>
              <input id="asset-make" maxLength={textLimits.name} dir="auto" value={make} onChange={(event) => { setMake(event.target.value); }} />
            </Labeled>
            <Labeled id="asset-model" label={assets('missing.model')}>
              <input id="asset-model" maxLength={textLimits.name} dir="auto" value={model} onChange={(event) => { setModel(event.target.value); }} />
            </Labeled>
            <Labeled id="asset-year" label={assets('missing.modelYear')}>
              <input
                id="asset-year"
                type="number"
                inputMode="numeric"
                min={modelYearRange.min}
                max={modelYearRange.max}
                step={1}
                dir="ltr"
                value={modelYear}
                onChange={(event) => { setYear(event.target.value); }}
              />
            </Labeled>
            <Labeled id="asset-commissioned" label={assets('missing.commissionedOn')}>
              <input
                id="asset-commissioned"
                type="date"
                dir="ltr"
                value={commissionedOn}
                onChange={(event) => { setCommissioned(event.target.value); }}
              />
            </Labeled>
          </div>
        </fieldset>
        {chosen && chosen.meters.length > 0 && (
          <fieldset {...card('time')}>
            <legend>{t('firstReadings')}</legend>
            <p className="hint">{t('firstReadingsHint', { timeZone: active.timeZone })}</p>
            {chosen.meters.map(({ kind }) => {
              const one = readings[kind];
              const filled = (one?.value ?? '') !== '';
              return (
                <div className="grid-2" key={kind}>
                  <Labeled id={`reading-${kind}`} label={assets(`meterKind.${kind}`)} hint={t('valueHint')}>
                    <input
                      id={`reading-${kind}`}
                      inputMode="decimal"
                      pattern="\d{1,12}(\.\d{1,6})?"
                      dir="ltr"
                      value={one?.value ?? ''}
                      onChange={(event) => { setReading(kind, { value: event.target.value }); }}
                    />
                  </Labeled>
                  <Labeled id={`reading-at-${kind}`} label={t('readAt')}>
                    <div className="inline">
                      <input
                        id={`reading-at-${kind}`}
                        type="datetime-local"
                        dir="ltr"
                        required={filled}
                        value={one?.readAt ?? ''}
                        onChange={(event) => { setReading(kind, { readAt: event.target.value }); }}
                      />
                      <button type="button" className="secondary" onClick={() => { setReading(kind, { readAt: nowIn(active.timeZone) }); }}>
                        {fleet('now')}
                      </button>
                    </div>
                  </Labeled>
                </div>
              );
            })}
          </fieldset>
        )}
        <RefusalText answer={refusal} />
        <div className="actions">
          <button type="submit" disabled={busy} aria-busy={busy}>
            {busy ? fleet('working') : t('submit')}
          </button>
          <Link href="/assets" className="button secondary">
            {fleet('cancel')}
          </Link>
        </div>
      </form>
    </div>
  );
}
