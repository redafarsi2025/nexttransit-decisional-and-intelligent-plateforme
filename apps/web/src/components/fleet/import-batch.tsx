'use client';
// Un lot importé, étape par étape (§9.8) : associer les colonnes, contrôler, décider ligne par ligne (exclure),
// puis publier ou rejeter. Une ligne rouge bloque ; une ligne ambre demande l'accord explicite de la personne.
import {
  textLimits,
  dateOrders,
  decimalSeparators,
  recordStatuses,
  type BatchResponse,
  type PublicationResponse,
  type RecordsResponse,
  type RecordStatusCode,
} from '@nexttransit/contracts';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState, type SyntheticEvent } from 'react';
import { Link } from '../../i18n/navigation';
import { get, post, type Answer } from '../../lib/api';
import {
  Failed,
  Instant,
  Labeled,
  Loading,
  PageHead,
  RefusalText,
  useActive,
  useDynamic,
  useIssueText,
  useLoad,
  type Active,
} from './common';
import { card, type Tone } from '../card';
import { ExpenseChecks } from './expense-settings';
import { ShortList, View, Views } from './views';

const openStatuses = ['RECEIVED', 'MAPPED', 'CHECKED'];
const closedRecords: RecordStatusCode[] = ['EXCLUDED', 'PUBLISHED', 'DUPLICATE'];

export function ImportBatch({ id }: { id: string }) {
  const views = useTranslations('Views');
  const t = useTranslations('Fleet.batch');
  const imports = useTranslations('Import');
  const { active, failure } = useActive();
  const batch = useLoad<BatchResponse>(active ? `/import/batches/${id}` : null);
  // Chaque étape change les lignes : la liste se relit à chaque nouvelle version du lot.
  const [round, setRound] = useState(0);
  const reload = async () => {
    await batch.reload();
    setRound((value) => value + 1);
  };
  const problem = failure ?? batch.failure;
  if (problem) {
    return (
      <div className="stack">
        <Failed failure={problem} />
        <p>
          <Link href="/imports">{t('back')}</Link>
        </p>
      </div>
    );
  }
  if (!active || !batch.data) return <Loading />;
  const data = batch.data;
  const canManage = active.permissions.includes('import.manage');
  const open = openStatuses.includes(data.status);

  return (
    <div className="stack">
      <p>
        <Link href="/imports">{t('back')}</Link>
      </p>
      <PageHead
        title={<bdi>{data.fileName}</bdi>}
        lead={
          <>
            {imports(`kind.${data.kind}`)} · {t('rowCount', { count: data.rowCount })} ·{' '}
            <span className={`badge batch-${data.status.toLowerCase()}`}>{imports(`batchStatus.${data.status}`)}</span>
          </>
        }
      />
      <p className="hint">
        {t('depositedAt')} <Instant value={data.createdAt} timeZone={active.timeZone} />
        {data.decidedAt && (
          <>
            {' · '}
            {t(data.status === 'REJECTED' ? 'rejectedAt' : 'publishedAt')}{' '}
            <Instant value={data.decidedAt} timeZone={active.timeZone} />
          </>
        )}
      </p>
      {data.rejectionReason !== null && (
        <p className="warning">
          {t('rejectionReason')} <bdi>{data.rejectionReason}</bdi>
        </p>
      )}
      {data.status !== 'RECEIVED' && <Counts counts={data.counts} />}
      {data.status === 'PUBLISHED' && <PublishedNote active={active} batch={data} />}
      {/* Une fois le lot contrôlé, ses lignes s'ouvrent d'abord : c'est ce qu'on relit avant de publier. */}
      <Views
        label={views('sections')}
        initial={data.status === 'CHECKED' ? 'rows' : undefined}
        tabs={[
          open && canManage && { id: 'mapping', label: views('tab.mapping') },
          data.status !== 'RECEIVED' && { id: 'rows', label: views('tab.rows') },
          open && canManage && data.status !== 'RECEIVED' && { id: 'publish', label: views('tab.publish') },
        ]}
      >
        {open && canManage && (
          <View id="mapping">
            <Mapping batch={data} onSaved={reload} />
            {data.kind === 'EXPENSE' && <ExpenseChecks />}
            {data.status !== 'RECEIVED' && <Check batch={data} onChecked={reload} />}
          </View>
        )}
        {data.status !== 'RECEIVED' && (
          <View id="rows">
            <Records batch={data} round={round} canExclude={open && canManage} onChange={reload} />
          </View>
        )}
        {open && canManage && data.status !== 'RECEIVED' && (
          <View id="publish">
            {data.status === 'CHECKED' && <Publish batch={data} onDone={reload} />}
            <Reject batchId={id} onDone={reload} />
          </View>
        )}
      </Views>
    </div>
  );
}

function Counts({ counts }: { counts: BatchResponse['counts'] }) {
  const imports = useTranslations('Import');
  const t = useTranslations('Fleet.batch');
  const shown = recordStatuses.filter((status) => counts[status] > 0);
  return (
    <ul className="counts" aria-label={t('countsLabel')}>
      {shown.map((status) => (
        <li key={status} className={`count record-${status.toLowerCase()}`}>
          <span className="count-value">{counts[status]}</span> {imports(`recordStatus.${status}`)}
        </li>
      ))}
    </ul>
  );
}

function Mapping({ batch, onSaved }: { batch: BatchResponse; onSaved: () => Promise<void> }) {
  const t = useTranslations('Fleet.batch');
  const fleet = useTranslations('Fleet');
  const dynamic = useDynamic('Import');
  // La correspondance du lot, ou celle proposée par la source ; sinon une colonne qui porte le nom exact du champ.
  const [fields, setFields] = useState<Record<string, string>>(() => {
    if (batch.mapping) return batch.mapping.fields;
    const byName = new Map(batch.headers.map((header) => [header.trim().toLowerCase(), header]));
    return Object.fromEntries(batch.fields.flatMap(({ name }) => (byName.has(name) ? [[name, byName.get(name) ?? '']] : [])));
  });
  const [dateOrder, setDateOrder] = useState<string>(batch.mapping?.dateOrder ?? '');
  const [decimalSeparator, setSeparator] = useState<string>(batch.mapping?.decimalSeparator ?? '');
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Answer<unknown> | null>(null);
  const [saved, setSaved] = useState(false);

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    setSaved(false);
    const chosen = Object.fromEntries(Object.entries(fields).filter(([, header]) => header !== ''));
    void post(`/import/batches/${batch.id}/mapping`, { fields: chosen, dateOrder, decimalSeparator }).then(async (answer) => {
      setBusy(false);
      if (!answer.ok) {
        setRefusal(answer);
        return;
      }
      setSaved(true);
      await onSaved();
    });
  };

  return (
    <section {...card('organization')} aria-labelledby="mapping-title">
      <h2 id="mapping-title">{t('mappingTitle')}</h2>
      <p className="hint">{batch.mapping && batch.status === 'RECEIVED' ? t('mappingProposed') : t('mappingLead')}</p>
      <form onSubmit={submit}>
        <div className="grid-3">
          {batch.fields.map(({ name, required }) => (
            <Labeled
              key={name}
              id={`map-${name}`}
              label={dynamic(`field.${name}`) ?? name}
              hint={required ? t('required') : undefined}
            >
              <select
                id={`map-${name}`}
                required={required}
                value={fields[name] ?? ''}
                onChange={(event) => {
                  const { value } = event.target;
                  setFields((current) => ({ ...current, [name]: value }));
                }}
              >
                <option value="">{t('unused')}</option>
                {batch.headers.map((header) => (
                  <option key={header} value={header}>
                    {header}
                  </option>
                ))}
              </select>
            </Labeled>
          ))}
        </div>
        <div className="grid-2">
          <Labeled id="map-date-order" label={t('dateOrder')} hint={t('dateOrderHint')}>
            <select id="map-date-order" required value={dateOrder} onChange={(event) => { setDateOrder(event.target.value); }}>
              <option value="">{fleet('choose')}</option>
              {dateOrders.map((order) => (
                <option key={order} value={order}>
                  {t(`order.${order}`)}
                </option>
              ))}
            </select>
          </Labeled>
          <Labeled id="map-separator" label={t('decimalSeparator')} hint={t('decimalSeparatorHint')}>
            <select id="map-separator" required value={decimalSeparator} onChange={(event) => { setSeparator(event.target.value); }}>
              <option value="">{fleet('choose')}</option>
              {decimalSeparators.map((separator) => (
                <option key={separator} value={separator}>
                  {t(separator === ',' ? 'separator.comma' : 'separator.point')}
                </option>
              ))}
            </select>
          </Labeled>
        </div>
        <RefusalText answer={refusal} />
        {saved && (
          <p className="success" role="status">
            {t('mappingSaved')}
          </p>
        )}
        <div className="actions">
          <button type="submit" disabled={busy} aria-busy={busy}>
            {busy ? fleet('working') : t('saveMapping')}
          </button>
        </div>
      </form>
    </section>
  );
}

function Check({ batch, onChecked }: { batch: BatchResponse; onChecked: () => Promise<void> }) {
  const t = useTranslations('Fleet.batch');
  const fleet = useTranslations('Fleet');
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Answer<unknown> | null>(null);
  const check = () => {
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    void post(`/import/batches/${batch.id}/check`).then(async (answer) => {
      setBusy(false);
      if (answer.ok) await onChecked();
      else setRefusal(answer);
    });
  };
  return (
    <section {...card('evidence')} aria-labelledby="check-title">
      <h2 id="check-title">{t('checkTitle')}</h2>
      <p className="hint">{t(batch.kind === 'EXPENSE' ? 'checkLeadExpense' : batch.kind === 'THIRD_PARTY' || batch.kind === 'CONTRACT' ? 'checkLeadRecords' : 'checkLead')}</p>
      <RefusalText answer={refusal} />
      <div className="actions">
        <button type="button" onClick={check} disabled={busy} aria-busy={busy}>
          {busy ? fleet('working') : t('check')}
        </button>
      </div>
    </section>
  );
}

/** Les lignes prennent la couleur de ce qu'elles décrivent. */
const recordTone = {
  ASSET_REGISTER: 'asset',
  METER_READING: 'time',
  EXPENSE: 'money',
  THIRD_PARTY: 'contract',
  CONTRACT: 'contract',
} as const satisfies Record<BatchResponse['kind'], Tone>;

function Records({
  batch,
  round,
  canExclude,
  onChange,
}: {
  batch: BatchResponse;
  round: number;
  canExclude: boolean;
  onChange: () => Promise<unknown>;
}) {
  const t = useTranslations('Fleet.batch');
  const fleet = useTranslations('Fleet');
  const imports = useTranslations('Import');
  const [filter, setFilter] = useState<RecordStatusCode | ''>('');
  const [rows, setRows] = useState<RecordsResponse['items']>([]);
  const [more, setMore] = useState(false);
  const [refusal, setRefusal] = useState<Answer<unknown> | null>(null);
  const pageOf = useCallback(
    async (after: number) => {
      const query = new URLSearchParams({ ...(filter && { status: filter }), ...(after > 0 && { after: String(after) }) });
      const text = query.toString();
      return get<RecordsResponse>(`/import/batches/${batch.id}/records${text === '' ? '' : `?${text}`}`);
    },
    [batch.id, filter],
  );
  useEffect(() => {
    void pageOf(0).then((answer) => {
      if (!answer.ok) {
        setRefusal(answer);
        return;
      }
      setRows(answer.data.items);
      setMore(answer.data.truncated);
    });
  }, [pageOf, round]);
  const next = () => {
    const last = rows.at(-1)?.rowNumber ?? 0;
    void pageOf(last).then((answer) => {
      if (!answer.ok) return;
      setRows((current) => [...current, ...answer.data.items]);
      setMore(answer.data.truncated);
    });
  };
  const issueText = useIssueText();

  return (
    <section {...card(recordTone[batch.kind])} aria-labelledby="records-title">
      <h2 id="records-title">{t('recordsTitle')}</h2>
      <div className="filters" role="group" aria-label={t('filterLabel')}>
        {(['', 'INVALID', 'WARNING', 'VALID', 'EXCLUDED', 'PUBLISHED', 'DUPLICATE'] as const).map((status) => (
          <button
            key={status}
            type="button"
            className="secondary"
            aria-pressed={filter === status}
            onClick={() => { setFilter(status); }}
          >
            {status === '' ? t('allRows') : imports(`recordStatus.${status}`)}
          </button>
        ))}
      </div>
      <RefusalText answer={refusal} />
      {rows.length === 0 ? (
        <p className="muted">{t('noRows')}</p>
      ) : (
        <ShortList items={rows} key={filter} perPage={5} rest={{ more, onMore: next }}>
          {(shown) => (
            <div className="table-wrap">
              <table className="records">
                <thead>
                  <tr>
                    <th scope="col">{t('row')}</th>
                    <th scope="col">{t('status')}</th>
                    <th scope="col">{t('issues')}</th>
                    <th scope="col">{t('cells')}</th>
                    {canExclude && <th scope="col">{t('action')}</th>}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((record) => (
                    <tr key={record.id} className={`record-${record.status.toLowerCase()}`}>
                      <th scope="row" className="number-cell">
                        <bdi dir="ltr">{record.rowNumber}</bdi>
                      </th>
                      <td>
                        <span className={`badge record-${record.status.toLowerCase()}`}>{imports(`recordStatus.${record.status}`)}</span>
                      </td>
                      <td>
                        {record.issues.length === 0 && record.exclusionReason === null ? (
                          <span className="muted">{fleet('none')}</span>
                        ) : (
                          <ul className="issues">
                            {record.issues.map((issue, index) => (
                              <li key={`${issue.code}-${String(index)}`} className={`issue-${issue.severity.toLowerCase()}`}>
                                <span className="visually-hidden">{imports(`severity.${issue.severity}`)}</span>
                                {issueText(issue)}
                              </li>
                            ))}
                            {record.exclusionReason !== null && (
                              <li>
                                {t('excludedBecause')} <bdi>{record.exclusionReason}</bdi>
                              </li>
                            )}
                          </ul>
                        )}
                      </td>
                      <td>
                        <ul className="cells cells-wide">
                          {batch.headers.map((header, index) => (
                            // Deux colonnes peuvent porter le même en-tête : la position les distingue.
                            <li key={`${String(index)}-${header}`}>
                              <span className="muted">{header}</span> <bdi>{record.raw[index] ?? ''}</bdi>
                            </li>
                          ))}
                        </ul>
                      </td>
                      {canExclude && (
                        <td>{!closedRecords.includes(record.status) && <Exclude recordId={record.id} onDone={onChange} />}</td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </ShortList>
      )}
    </section>
  );
}

function Exclude({ recordId, onDone }: { recordId: string; onDone: () => Promise<unknown> }) {
  const t = useTranslations('Fleet.batch');
  const fleet = useTranslations('Fleet');
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Answer<unknown> | null>(null);
  if (!open) {
    return (
      <button type="button" className="link" onClick={() => { setOpen(true); }}>
        {t('exclude')}
      </button>
    );
  }
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    void post(`/import/records/${recordId}/exclude`, { reason }).then(async (answer) => {
      setBusy(false);
      if (answer.ok) await onDone();
      else setRefusal(answer);
    });
  };
  const id = `exclude-${recordId}`;
  return (
    <form className="inline-form" onSubmit={submit}>
      <Labeled id={id} label={t('exclusionReason')} hint={t('exclusionHint')}>
        <input id={id} required maxLength={textLimits.note} dir="auto" value={reason} onChange={(event) => { setReason(event.target.value); }} />
      </Labeled>
      <RefusalText answer={refusal} />
      <div className="actions">
        <button type="submit" disabled={busy} aria-busy={busy}>
          {busy ? fleet('working') : t('confirmExclude')}
        </button>
        <button type="button" className="secondary" onClick={() => { setOpen(false); }}>
          {fleet('cancel')}
        </button>
      </div>
    </form>
  );
}

function Publish({ batch, onDone }: { batch: BatchResponse; onDone: () => Promise<unknown> }) {
  const t = useTranslations('Fleet.batch');
  const fleet = useTranslations('Fleet');
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Answer<unknown> | null>(null);
  const [outcome, setOutcome] = useState<PublicationResponse | null>(null);
  const { INVALID: invalid, WARNING: warnings, VALID: valid } = batch.counts;
  const publish = (event: SyntheticEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    setOutcome(null);
    // Le nombre de lignes ambre vues et acceptées : si le contrôle refait en trouve un autre, rien n'est publié.
    void post<PublicationResponse>(`/import/batches/${batch.id}/publish`, { acceptedWarnings: warnings }).then(async (answer) => {
      setBusy(false);
      setAccepted(false);
      if (!answer.ok) {
        setRefusal(answer);
        return;
      }
      setOutcome(answer.data);
      await onDone();
    });
  };
  return (
    <section {...card('decision')} aria-labelledby="publish-title">
      <h2 id="publish-title">{t('publishTitle')}</h2>
      {outcome && outcome.outcome !== 'PUBLISHED' && (
        <p className="warning" role="status">
          {t(outcome.outcome === 'BLOCKED' ? 'blocked' : 'needsAcceptance')}
        </p>
      )}
      {invalid > 0 ? (
        <p className="warning">{t('invalidLeft', { count: invalid })}</p>
      ) : (
        <form onSubmit={publish}>
          <p>{t('publishLead', { valid, warnings })}</p>
          {warnings > 0 && (
            <label className="check">
              <input type="checkbox" required checked={accepted} onChange={(event) => { setAccepted(event.target.checked); }} />
              {t('acceptWarnings', { count: warnings })}
            </label>
          )}
          <RefusalText answer={refusal} />
          <div className="actions">
            <button type="submit" disabled={busy} aria-busy={busy}>
              {busy ? fleet('working') : t('publish')}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

function Reject({ batchId, onDone }: { batchId: string; onDone: () => Promise<unknown> }) {
  const t = useTranslations('Fleet.batch');
  const fleet = useTranslations('Fleet');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Answer<unknown> | null>(null);
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    void post(`/import/batches/${batchId}/reject`, { reason }).then(async (answer) => {
      setBusy(false);
      if (answer.ok) await onDone();
      else setRefusal(answer);
    });
  };
  return (
    <details {...card('danger')}>
      <summary>{t('rejectTitle')}</summary>
      <form onSubmit={submit}>
        <p className="hint">{t('rejectLead')}</p>
        <Labeled id="reject-reason" label={t('rejectReason')}>
          <input id="reject-reason" required maxLength={textLimits.note} dir="auto" value={reason} onChange={(event) => { setReason(event.target.value); }} />
        </Labeled>
        <RefusalText answer={refusal} />
        <div className="actions">
          <button type="submit" className="danger" disabled={busy} aria-busy={busy}>
            {busy ? fleet('working') : t('reject')}
          </button>
        </div>
      </form>
    </details>
  );
}

/** Où se lisent les lignes publiées, et la permission qu'il faut pour y aller. */
const nextScreen = {
  ASSET_REGISTER: ['asset.read', '/assets', 'openRegister'],
  METER_READING: ['asset.read', '/assets', 'openRegister'],
  EXPENSE: ['expense.read', '/expenses', 'openExpenses'],
  THIRD_PARTY: ['contract.read', '/third-parties', 'openParties'],
  CONTRACT: ['contract.read', '/contracts', 'openContracts'],
} as const satisfies Record<BatchResponse['kind'], readonly [string, string, string]>;

function PublishedNote({ active, batch }: { active: Active; batch: BatchResponse }) {
  const t = useTranslations('Fleet.batch');
  const [permission, href, label] = nextScreen[batch.kind];
  return (
    <p className="success">
      {t('publishedNote', { published: batch.counts.PUBLISHED, duplicates: batch.counts.DUPLICATE })}{' '}
      {active.permissions.includes(permission) && <Link href={href}>{t(label)}</Link>}
    </p>
  );
}
