'use client';
// Centre d'import (§9.8) : les sources, le dépôt d'un fichier CSV et les lots déjà déposés.
import {
  textLimits,
  importKinds,
  sourceLevels,
  type BatchesResponse,
  type DepositResponse,
  type ImportKindCode,
  type PlacesResponse,
  type SourcesResponse,
} from '@nexttransit/contracts';
import { useTranslations } from 'next-intl';
import { useState, type SyntheticEvent } from 'react';
import { Link, useRouter } from '../../i18n/navigation';
import { post, type Answer } from '../../lib/api';
import { card } from '../card';
import { Failed, Instant, Labeled, Loading, PageHead, RefusalText, useActive, useLoad } from './common';

/** Le contenu d'un fichier en base64, lu dans le navigateur : rien ne part avant l'envoi du formulaire. */
function base64Of(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const { result } = reader;
      resolve(typeof result === 'string' ? result.replace(/^data:[^,]*,/, '') : '');
    };
    reader.onerror = () => {
      reject(reader.error ?? new Error('file read failed'));
    };
    reader.readAsDataURL(file);
  });
}

const siteHints = {
  ASSET_REGISTER: 'siteRequired',
  METER_READING: 'siteOptional',
  EXPENSE: 'siteOptionalExpense',
  THIRD_PARTY: 'siteOptionalParty',
  CONTRACT: 'siteOptionalContract',
} as const satisfies Record<ImportKindCode, string>;

export function ImportCenter() {
  const t = useTranslations('Fleet.imports');
  const imports = useTranslations('Import');
  const { active, failure } = useActive();
  const sources = useLoad<SourcesResponse>(active ? '/import/sources' : null);
  const batches = useLoad<BatchesResponse>(active ? '/import/batches' : null);
  const places = useLoad<PlacesResponse>(active ? '/places?for=import.manage' : null);
  // Un fichier de dépenses, de tiers ou de contrats demande en plus le droit d'en écrire au lieu choisi.
  const canSpend = active?.permissions.includes('expense.manage') ?? false;
  const spending = useLoad<PlacesResponse>(canSpend ? '/places?for=expense.manage' : null);
  const canContract = active?.permissions.includes('contract.manage') ?? false;
  const contracting = useLoad<PlacesResponse>(canContract ? '/places?for=contract.manage' : null);
  const problem = failure ?? sources.failure ?? batches.failure ?? places.failure ?? spending.failure ?? contracting.failure;
  if (problem) return <Failed failure={problem} />;
  if (!active || !sources.data || !batches.data || !places.data || (canSpend && !spending.data) || (canContract && !contracting.data)) {
    return <Loading />;
  }
  const canManage = active.permissions.includes('import.manage');
  const sourceName = new Map(sources.data.map(({ id, name }) => [id, name]));

  return (
    <div className="stack">
      <PageHead title={t('title')} lead={t('lead')} />
      {canManage && <Deposit sources={sources.data} places={places.data} spending={spending.data ?? []} contracting={contracting.data ?? []} />}
      {canManage && <NewSource onCreated={sources.reload} />}
      <section {...card('evidence')} aria-labelledby="batches-title">
        <h2 id="batches-title">{t('batchesTitle')}</h2>
        {batches.data.length === 0 ? (
          <p className="muted">{t('noBatches')}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">{t('file')}</th>
                  <th scope="col">{t('kind')}</th>
                  <th scope="col">{t('source')}</th>
                  <th scope="col">{t('rows')}</th>
                  <th scope="col">{t('status')}</th>
                  <th scope="col">{t('depositedAt')}</th>
                </tr>
              </thead>
              <tbody>
                {batches.data.map((batch) => (
                  <tr key={batch.id}>
                    <th scope="row">
                      <Link href={`/imports/${batch.id}`}>
                        <bdi>{batch.fileName}</bdi>
                      </Link>
                    </th>
                    <td>{imports(`kind.${batch.kind}`)}</td>
                    <td>
                      <bdi>{sourceName.get(batch.sourceId) ?? ''}</bdi>
                    </td>
                    <td className="number-cell">
                      <bdi dir="ltr">{batch.rowCount}</bdi>
                    </td>
                    <td>
                      <span className={`badge batch-${batch.status.toLowerCase()}`}>{imports(`batchStatus.${batch.status}`)}</span>
                    </td>
                    <td>
                      <Instant value={batch.createdAt} timeZone={active.timeZone} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function Deposit({
  sources,
  places,
  spending,
  contracting,
}: {
  sources: SourcesResponse;
  places: PlacesResponse;
  spending: PlacesResponse;
  contracting: PlacesResponse;
}) {
  const t = useTranslations('Fleet.imports');
  const fleet = useTranslations('Fleet');
  const imports = useTranslations('Import');
  const router = useRouter();
  const [sourceId, setSource] = useState('');
  const [kind, setKind] = useState<ImportKindCode | ''>('');
  const [legalEntityId, setEntity] = useState('');
  const [siteNodeId, setSite] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Answer<unknown> | null>(null);
  /** Lieux où la personne peut écrire ce que porte cette nature ; `null` : le droit d'importer suffit ici. */
  const writable = (one: ImportKindCode | '') =>
    one === 'EXPENSE' ? spending : one === 'THIRD_PARTY' || one === 'CONTRACT' ? contracting : null;
  const kinds = importKinds.filter((one) => writable(one)?.length !== 0);
  const own = writable(kind)?.map(({ id }) => id);
  const allowed = own ? places.filter(({ id }) => own.includes(id)) : places;
  const entities = allowed.filter(({ type, closed, legalEntityId: entity }) => type === 'LEGAL_ENTITY' && !closed && entity);
  const sites = allowed.filter(({ type, closed, legalEntityId: entity }) => type === 'SITE' && !closed && entity === legalEntityId);

  if (sources.length === 0 || (kind === '' && entities.length === 0)) {
    return (
      <section {...card('evidence')} aria-labelledby="deposit-title">
        <h2 id="deposit-title">{t('depositTitle')}</h2>
        <p className="muted">{sources.length === 0 ? t('needSource') : t('needEntity')}</p>
      </section>
    );
  }

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (busy || !file) return;
    setBusy(true);
    setRefusal(null);
    void base64Of(file)
      .then((content) =>
        post<DepositResponse>('/import/batches', {
          sourceId,
          kind,
          legalEntityId,
          siteNodeId: siteNodeId === '' ? null : siteNodeId,
          fileName: file.name,
          content,
        }),
      )
      .then((answer) => {
        setBusy(false);
        if (answer.ok) router.push(`/imports/${answer.data.batchId}`);
        else setRefusal(answer);
      })
      .catch(() => {
        // Le navigateur n'a pas pu lire le fichier : rien n'est parti.
        setBusy(false);
        setRefusal({ ok: false, status: 0, error: 'internal' });
      });
  };

  return (
    <section {...card('evidence')} aria-labelledby="deposit-title">
      <h2 id="deposit-title">{t('depositTitle')}</h2>
      <p className="hint">{t('depositLead')}</p>
      <form onSubmit={submit}>
        <div className="grid-2">
          <Labeled id="deposit-source" label={t('source')}>
            <select id="deposit-source" required value={sourceId} onChange={(event) => { setSource(event.target.value); }}>
              <option value="">{fleet('choose')}</option>
              {sources.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </Labeled>
          <Labeled id="deposit-kind" label={t('kind')}>
            <select
              id="deposit-kind"
              required
              value={kind}
              onChange={(event) => {
                setKind(event.target.value as ImportKindCode);
                setEntity('');
                setSite('');
              }}
            >
              <option value="">{fleet('choose')}</option>
              {kinds.map((one) => (
                <option key={one} value={one}>
                  {imports(`kind.${one}`)}
                </option>
              ))}
            </select>
          </Labeled>
          <Labeled id="deposit-entity" label={t('entity')}>
            <select
              id="deposit-entity"
              required
              value={legalEntityId}
              onChange={(event) => {
                setEntity(event.target.value);
                setSite('');
              }}
            >
              <option value="">{fleet('choose')}</option>
              {entities.map(({ id, name, code, legalEntityId: entity }) => (
                <option key={id} value={entity ?? ''}>
                  {name} ({code})
                </option>
              ))}
            </select>
          </Labeled>
          <Labeled id="deposit-site" label={t('site')} hint={t(siteHints[kind === '' ? 'METER_READING' : kind])}>
            <select
              id="deposit-site"
              required={kind === 'ASSET_REGISTER'}
              value={siteNodeId}
              aria-describedby="deposit-site-hint"
              onChange={(event) => { setSite(event.target.value); }}
            >
              <option value="">{kind === 'ASSET_REGISTER' ? fleet('choose') : t('wholeEntity')}</option>
              {sites.map(({ id, name, code }) => (
                <option key={id} value={id}>
                  {name} ({code})
                </option>
              ))}
            </select>
          </Labeled>
        </div>
        <Labeled id="deposit-file" label={t('file')} hint={t('fileHint')}>
          <input
            id="deposit-file"
            type="file"
            required
            accept=".csv,.txt,text/csv"
            aria-describedby="deposit-file-hint"
            onChange={(event) => { setFile(event.target.files?.[0] ?? null); }}
          />
        </Labeled>
        <RefusalText answer={refusal} tooLarge />
        <div className="actions">
          <button type="submit" disabled={busy} aria-busy={busy}>
            {busy ? fleet('working') : t('deposit')}
          </button>
        </div>
      </form>
    </section>
  );
}

function NewSource({ onCreated }: { onCreated: () => Promise<unknown> }) {
  const t = useTranslations('Fleet.imports');
  const fleet = useTranslations('Fleet');
  const [name, setName] = useState('');
  const [sourceLevel, setLevel] = useState('');
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Answer<unknown> | null>(null);
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    void post('/import/sources', { name, sourceLevel }).then(async (answer) => {
      setBusy(false);
      if (!answer.ok) {
        setRefusal(answer);
        return;
      }
      setName('');
      setLevel('');
      await onCreated();
    });
  };
  return (
    <details {...card('organization')}>
      <summary>{t('newSource')}</summary>
      <form onSubmit={submit}>
        <p className="hint">{t('sourceLead')}</p>
        <div className="grid-2">
          <Labeled id="source-name" label={t('sourceName')}>
            <input id="source-name" required maxLength={textLimits.name} dir="auto" value={name} onChange={(event) => { setName(event.target.value); }} />
          </Labeled>
          <Labeled id="source-level" label={t('sourceLevel')} hint={t('sourceLevelHint')}>
            <select id="source-level" required value={sourceLevel} aria-describedby="source-level-hint" onChange={(event) => { setLevel(event.target.value); }}>
              <option value="">{fleet('choose')}</option>
              {sourceLevels.map((level) => (
                <option key={level} value={level}>
                  {t(`level.${level}`)}
                </option>
              ))}
            </select>
          </Labeled>
        </div>
        <RefusalText answer={refusal} />
        <div className="actions">
          <button type="submit" disabled={busy} aria-busy={busy}>
            {busy ? fleet('working') : t('createSource')}
          </button>
        </div>
      </form>
    </details>
  );
}
