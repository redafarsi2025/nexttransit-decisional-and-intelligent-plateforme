'use client';
// Contrats et chantiers : la liste, la création, et la fiche avec sa confirmation d'après le document signé, ses
// dépenses et ses dossiers de décision. Les droits affichés ne sont qu'une aide : l'API et la base décident.
import {
  textLimits,
  contractKinds,
  partySides,
  type ContractKindCode,
  type ContractResponse,
  type ContractsResponse,
  type CreatedContractResponse,
  type DecisionCasesResponse,
  type ExpensesResponse,
  type PartySideCode,
  type PlacesResponse,
  type ThirdPartiesResponse,
  type UnregisteredContractsResponse,
} from '@nexttransit/contracts';
import { useLocale, useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { Link, useRouter } from '../../i18n/navigation';
import { post } from '../../lib/api';
import {
  CalendarDate,
  dateText,
  Failed,
  Instant,
  Labeled,
  Loading,
  Money,
  PageHead,
  RefusalText,
  useActive,
  useLoad,
  type Active,
} from './common';
import { card } from '../card';
import { AttachmentsCard } from './attachments';
import { ContractCasesPanel } from './decision-cases';
import { listHref } from './expense-criteria';
import { SubjectIndicators } from './indicators';
import { SubmitButton, useSend } from './fleet-settings';
import { usePages } from './pages';
import { ShortList, View, Views } from './views';

type Contract = ContractsResponse['items'][number];

export function CommercialLinks({ active, current }: { active: Active; current: 'contracts' | 'parties' | 'form' }) {
  const t = useTranslations('Contracts.nav');
  const can = (permission: string) => active.permissions.includes(permission);
  const links = [
    { name: 'newContract', href: '/contracts/new', shown: current === 'contracts' && can('contract.manage'), main: true },
    { name: 'newParty', href: '/third-parties/new', shown: current === 'parties' && can('contract.manage'), main: true },
    { name: 'contracts', href: '/contracts', shown: current !== 'contracts', main: false },
    { name: 'parties', href: '/third-parties', shown: current !== 'parties', main: false },
    { name: 'import', href: '/imports', shown: current !== 'form' && can('contract.manage') && can('import.manage'), main: false },
  ] as const;
  return links
    .filter(({ shown }) => shown)
    .map(({ name, href, main }) => (
      <Link key={name} className={main ? 'button' : 'button secondary'} href={href}>
        {t(name)}
      </Link>
    ));
}

function ConfirmedBadge({ confirmed }: { confirmed: boolean }) {
  const t = useTranslations('Contracts');
  return <span className={confirmed ? 'badge valid' : 'badge draft'}>{t(confirmed ? 'confirmed' : 'unconfirmed')}</span>;
}

/** Les deux bornes connues ou non : une fin non renseignée n'est pas « sans fin ». */
function Period({ startsOn, endsOn }: { startsOn: string | null; endsOn: string | null }) {
  const t = useTranslations('Contracts');
  const list = useTranslations('Contracts.list');
  const locale = useLocale();
  if (startsOn === null && endsOn === null) return <span className="muted">{t('unsaid')}</span>;
  return (
    <>
      <span className="block">{startsOn === null ? list('startUnknown') : list('from', { date: dateText(locale, startsOn) })}</span>
      <span className="block">{endsOn === null ? list('endUnknown') : list('to', { date: dateText(locale, endsOn) })}</span>
    </>
  );
}

function PartyLink({ party }: { party: Contract['party'] }) {
  const t = useTranslations('Contracts');
  if (party === null) return <span className="muted">{t('unsaid')}</span>;
  return (
    <>
      <Link href={`/third-parties/${party.id}`}>
        <bdi>{party.name}</bdi>
      </Link>{' '}
      <span className="sub">
        {t(`side.${party.side}`)} · <bdi>{party.code}</bdi>
      </span>
    </>
  );
}

/** `withParty` : faux sur la fiche du tiers, où il serait répété à chaque ligne. */
export function ContractsTable({ rows, withParty, more, onMore }: { rows: Contract[]; withParty: boolean; more: boolean; onMore: () => void }) {
  const t = useTranslations('Contracts.list');
  const c = useTranslations('Contracts');
  return (
    <ShortList items={rows} text={({ code, title, party, nodeName }) => [code, title, party?.name ?? null, nodeName]} rest={{ more, onMore }}>
      {(shown) => (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">{t('code')}</th>
                <th scope="col">{t('name')}</th>
                {withParty && <th scope="col">{t('party')}</th>}
                <th scope="col">{t('place')}</th>
                <th scope="col">{t('period')}</th>
                <th scope="col">{t('amount')}</th>
                <th scope="col">{t('state')}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((one) => (
                <tr key={one.id}>
                  <th scope="row">
                    <Link href={`/contracts/${one.id}`}>
                      <bdi className="record-code">{one.code}</bdi>
                    </Link>
                    <span className="sub">{c(`kind.${one.kind}`)}</span>
                  </th>
                  <td>
                    <bdi>{one.title}</bdi>
                  </td>
                  {withParty && (
                    <td>
                      <PartyLink party={one.party} />
                    </td>
                  )}
                  <td>
                    <bdi>{one.nodeName}</bdi>
                  </td>
                  <td>
                    <Period startsOn={one.startsOn} endsOn={one.endsOn} />
                  </td>
                  <td className="number-cell">
                    {one.agreedAmount === null || one.currency === null ? (
                      <span className="muted">{c('unsaid')}</span>
                    ) : (
                      <Money amount={one.agreedAmount} currency={one.currency} />
                    )}
                  </td>
                  <td>
                    <ConfirmedBadge confirmed={one.confirmed} />{' '}
                    {one.closed && <span className="badge retired">{c('closed')}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </ShortList>
  );
}

export function ContractRegister() {
  const views = useTranslations('Views');
  const t = useTranslations('Contracts.list');
  const { active, failure } = useActive();
  const { rows, truncated, refusal, next } = usePages('contracts', active ? {} : null);
  const codes = useLoad<UnregisteredContractsResponse>(
    active?.permissions.includes('expense.read') ? '/unregistered-contract-codes' : null,
  );
  if (failure) return <Failed failure={failure} />;
  if (!active) return <Loading />;
  const canManage = active.permissions.includes('contract.manage');
  return (
    <div className="stack">
      <PageHead title={t('title')} lead={t('lead')}>
        <CommercialLinks active={active} current="contracts" />
      </PageHead>
      <RefusalText answer={refusal} />
      {rows === null && !refusal && <Loading />}
      {rows?.length === 0 && (
        <div className="empty">
          <h2>{t('empty')}</h2>
          {canManage && <p>{t('emptyHint')}</p>}
        </div>
      )}
      <Views
        label={views('sections')}
        tabs={[
          rows !== null && rows.length > 0 && { id: 'records', label: views('tab.records') },
          codes.data !== null && codes.data.items.length > 0 && { id: 'codes', label: views('tab.codes') },
        ]}
      >
        {rows !== null && rows.length > 0 && (
          <View id="records">
            <section {...card('contract')} aria-labelledby="contracts-title">
              <h2 id="contracts-title">{t('records')}</h2>
              <ContractsTable rows={rows} withParty more={truncated} onMore={next} />
            </section>
          </View>
        )}
        {codes.data !== null && codes.data.items.length > 0 && (
          <View id="codes" count={codes.data.items.length}>
            <Unregistered codes={codes.data} canManage={canManage} />
          </View>
        )}
      </Views>
    </div>
  );
}

function Unregistered({ codes, canManage }: { codes: UnregisteredContractsResponse; canManage: boolean }) {
  const t = useTranslations('Contracts.list');
  return (
    <section {...card('evidence')} aria-labelledby="codes-title">
      <h2 id="codes-title">{t('unregistered')}</h2>
      <p className="hint">{t('unregisteredHint')}</p>
      <ShortList items={codes.items} cut={codes.truncated}>
        {(shown) => (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">{t('code')}</th>
                  <th scope="col">{t('expenses')}</th>
                  <th scope="col">{t('dates')}</th>
                  <th scope="col">{t('totals')}</th>
                  {canManage && <th scope="col">{t('action')}</th>}
                </tr>
              </thead>
              <tbody>
                {shown.map(({ code, count, firstOn, lastOn, totals }) => (
                  <tr key={code}>
                    <th scope="row">
                      <bdi className="record-code">{code}</bdi>
                    </th>
                    <td className="number-cell">
                      <Link href={listHref({ contract: code })}>{count}</Link>
                    </td>
                    <td>
                      <CalendarDate value={firstOn} />
                      {lastOn !== firstOn && (
                        <>
                          {' – '}
                          <CalendarDate value={lastOn} />
                        </>
                      )}
                    </td>
                    <td className="number-cell">
                      {totals.map(({ currency, amount }) => (
                        <span key={currency} className="block">
                          <Money amount={amount} currency={currency} />
                        </span>
                      ))}
                    </td>
                    {canManage && (
                      <td>
                        <Link href={`/contracts/new?${new URLSearchParams({ code }).toString()}`}>{t('createRecord')}</Link>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </ShortList>
      {codes.truncated && <p className="hint">{t('unregisteredTruncated', { count: codes.items.length })}</p>}
    </section>
  );
}

// ————— Saisie et modification —————

const text = (value: string | null | undefined) => value ?? '';
const known = (value: string) => (value === '' ? null : value);

function useDetails(contract: ContractResponse | null, firstNode: string) {
  const [values, setValues] = useState({
    kind: contract?.kind ?? 'CONTRACT',
    title: text(contract?.title),
    nodeId: contract?.nodeId ?? firstNode,
    side: text(contract?.party?.side),
    partyCode: text(contract?.party?.code),
    startsOn: text(contract?.startsOn),
    endsOn: text(contract?.endsOn),
    agreedAmount: text(contract?.agreedAmount),
    currency: text(contract?.currency),
    signedOn: text(contract?.signedOn),
    documentRef: text(contract?.documentRef),
  });
  const set = (name: keyof typeof values) => (event: { target: { value: string } }) => {
    const { value } = event.target;
    setValues((current) => ({ ...current, [name]: value }));
  };
  const { side, partyCode, kind, title, nodeId, currency, ...rest } = values;
  const body = {
    kind,
    title,
    nodeId,
    party: side === '' ? null : { side, code: partyCode },
    startsOn: known(rest.startsOn),
    endsOn: known(rest.endsOn),
    agreedAmount: known(rest.agreedAmount),
    currency: known(currency.trim().toUpperCase()),
    signedOn: known(rest.signedOn),
    documentRef: known(rest.documentRef),
  };
  return { values, set, body };
}

function DetailFields({
  form: { values, set },
  nodes,
  code,
}: {
  form: ReturnType<typeof useDetails>;
  nodes: PlacesResponse;
  /** Le champ du code, à la création seulement. */
  code?: ReactNode;
}) {
  const t = useTranslations('Contracts.form');
  const c = useTranslations('Contracts');
  const fleet = useTranslations('Fleet');
  // Les noms ne se lisent que si la personne choisit un client ou un fournisseur.
  const parties = useLoad<ThirdPartiesResponse>(values.side === '' ? null : `/third-parties?role=${values.side as PartySideCode}`);
  return (
    <>
      <fieldset {...card('contract')}>
        <legend>{t('what')}</legend>
        <div className="grid-2">
          <Labeled id="contract-kind" label={t('kind')}>
            <select id="contract-kind" value={values.kind} onChange={set('kind')}>
              {contractKinds.map((kind: ContractKindCode) => (
                <option key={kind} value={kind}>
                  {c(`kind.${kind}`)}
                </option>
              ))}
            </select>
          </Labeled>
          {code}
          <Labeled id="contract-title" label={t('name')} hint={t('nameHint')}>
            <input
              id="contract-title"
              required
              maxLength={textLimits.title}
              dir="auto"
              autoComplete="off"
              aria-describedby="contract-title-hint"
              value={values.title}
              onChange={set('title')}
            />
          </Labeled>
          <Labeled id="contract-node" label={t('place')}>
            <select id="contract-node" required value={values.nodeId} onChange={set('nodeId')}>
              <option value="">{fleet('choose')}</option>
              {nodes.map(({ id, name, code: nodeCode }) => (
                <option key={id} value={id}>
                  {name} ({nodeCode})
                </option>
              ))}
            </select>
          </Labeled>
        </div>
      </fieldset>
      <fieldset {...card('contract')}>
        <legend>{t('with')}</legend>
        <div className="grid-2">
          <Labeled id="contract-side" label={t('side')}>
            <select id="contract-side" value={values.side} onChange={set('side')}>
              <option value="">{t('nobody')}</option>
              {partySides.map((side) => (
                <option key={side} value={side}>
                  {c(`side.${side}`)}
                </option>
              ))}
            </select>
          </Labeled>
          {values.side !== '' && (
            <Labeled id="contract-party" label={t('partyCode')} hint={t('partyHint')}>
              <input
                id="contract-party"
                required
                maxLength={textLimits.code}
                dir="auto"
                autoComplete="off"
                list="contract-parties"
                aria-describedby="contract-party-hint"
                value={values.partyCode}
                onChange={set('partyCode')}
              />
              <datalist id="contract-parties">
                {(parties.data?.items ?? [])
                  .filter(({ closed }) => !closed)
                  .map(({ id, code: partyCode, name }) => (
                    <option key={id} value={partyCode}>
                      {name}
                    </option>
                  ))}
              </datalist>
            </Labeled>
          )}
        </div>
        <p className="hint">
          <Link href="/third-parties/new">{t('createParty')}</Link>
        </p>
      </fieldset>
      <fieldset {...card('money')}>
        <legend>{t('terms')}</legend>
        <div className="grid-2">
          <Labeled id="contract-starts" label={t('startsOn')}>
            <input id="contract-starts" type="date" dir="ltr" value={values.startsOn} onChange={set('startsOn')} />
          </Labeled>
          <Labeled id="contract-ends" label={t('endsOn')}>
            <input id="contract-ends" type="date" dir="ltr" value={values.endsOn} onChange={set('endsOn')} />
          </Labeled>
          <Labeled id="contract-amount" label={t('amount')} hint={t('amountHint')}>
            <input
              id="contract-amount"
              dir="ltr"
              inputMode="decimal"
              pattern="\d{1,12}(\.\d{1,6})?"
              aria-describedby="contract-amount-hint"
              value={values.agreedAmount}
              onChange={set('agreedAmount')}
            />
          </Labeled>
          <Labeled id="contract-currency" label={t('currency')} hint={t('currencyHint')}>
            <input
              id="contract-currency"
              dir="ltr"
              maxLength={textLimits.currency}
              pattern="[A-Za-z]{3}"
              autoComplete="off"
              aria-describedby="contract-currency-hint"
              value={values.currency}
              onChange={set('currency')}
            />
          </Labeled>
        </div>
      </fieldset>
      <fieldset {...card('evidence')}>
        <legend>{t('document')}</legend>
        <p className="hint">{t('documentLead')}</p>
        <div className="grid-2">
          <Labeled id="contract-signed" label={t('signedOn')}>
            <input id="contract-signed" type="date" dir="ltr" value={values.signedOn} onChange={set('signedOn')} />
          </Labeled>
          <Labeled id="contract-document" label={t('documentRef')} hint={t('documentRefHint')}>
            <input
              id="contract-document"
              maxLength={textLimits.name}
              dir="auto"
              autoComplete="off"
              aria-describedby="contract-document-hint"
              value={values.documentRef}
              onChange={set('documentRef')}
            />
          </Labeled>
        </div>
      </fieldset>
    </>
  );
}

/** Lieux où une fiche peut se rattacher : ouverts, et pas une équipe. */
const usable = (places: PlacesResponse) => places.filter(({ type, closed }) => type !== 'TEAM' && !closed);

export function ContractForm({ code }: { code: string }) {
  const t = useTranslations('Contracts.form');
  const { active, failure } = useActive();
  const places = useLoad<PlacesResponse>(active ? '/places?for=contract.manage' : null);
  const problem = failure ?? places.failure;
  if (problem) return <Failed failure={problem} />;
  if (!active || !places.data) return <Loading />;
  const nodes = usable(places.data);
  return (
    <div className="stack">
      <PageHead title={t('title')} lead={t('lead')}>
        <CommercialLinks active={active} current="form" />
      </PageHead>
      {nodes.length === 0 ? <p className="empty">{t('needPlace')}</p> : <NewContract nodes={nodes} askedCode={code} />}
    </div>
  );
}

function NewContract({ nodes, askedCode }: { nodes: PlacesResponse; askedCode: string }) {
  const t = useTranslations('Contracts.form');
  const router = useRouter();
  const form = useDetails(null, '');
  const [code, setCode] = useState(askedCode);
  const { busy, refusal, send } = useSend();
  const [created, setCreated] = useState(false);
  return (
    <form
      onSubmit={send(
        async () => {
          const answer = await post<CreatedContractResponse>('/contracts', { code, ...form.body });
          if (answer.ok) {
            setCreated(true);
            router.push(`/contracts/${answer.data.contractId}`);
          }
          return answer;
        },
        () => undefined,
      )}
    >
      <DetailFields
        form={form}
        nodes={nodes}
        code={
          <Labeled id="contract-code" label={t('code')} hint={t('codeHint')}>
            <input
              id="contract-code"
              required
              maxLength={textLimits.code}
              dir="auto"
              autoComplete="off"
              aria-describedby="contract-code-hint"
              value={code}
              onChange={(event) => { setCode(event.target.value); }}
            />
          </Labeled>
        }
      />
      <RefusalText answer={refusal} />
      <div className="actions">
        <SubmitButton busy={busy || created} label={t('submit')} />
      </div>
    </form>
  );
}

// ————— Fiche —————

export function ContractDetail({ id }: { id: string }) {
  const { active, failure } = useActive();
  if (failure) return <Failed failure={failure} />;
  if (!active) return <Loading />;
  return <ContractPage id={id} active={active} />;
}

function ContractPage({ id, active }: { id: string; active: Active }) {
  const views = useTranslations('Views');
  const t = useTranslations('Contracts.contract');
  const c = useTranslations('Contracts');
  const list = useTranslations('Contracts.list');
  const f = useTranslations('Contracts.form');
  const observe = useTranslations('Alerts.nav');
  const { data, failure, reload } = useLoad<ContractResponse>(`/contracts/${id}`);
  const can = (permission: string) => active.permissions.includes(permission);
  const cases = useLoad<DecisionCasesResponse>(can('decision_case.read') ? `/contracts/${id}/decision-cases` : null);
  if (failure) return <Failed failure={failure} />;
  if (!data) return <Loading />;
  const refresh = async () => {
    await reload();
  };
  const unsaid = <span className="muted">{c('unsaid')}</span>;
  return (
    <div className="stack">
      <p>
        <Link href="/contracts">{t('back')}</Link>
      </p>
      <PageHead
        title={
          <>
            {c(`kind.${data.kind}`)} <bdi>{data.code}</bdi>
          </>
        }
        lead={<bdi>{data.title}</bdi>}
      >
        <ConfirmedBadge confirmed={data.confirmed} />
        {data.closed && <span className="badge retired">{c('closed')}</span>}
        {can('alert.treat') && (
          <Link className="button secondary" href={`/alerts/new?contract=${id}`}>
            {observe('observe')}
          </Link>
        )}
      </PageHead>
      <Views label={views('sections')} tabs={[{ id: 'record', label: views('tab.record') }, { id: 'money', label: views('tab.money') }, (cases.data !== null || cases.failure !== null) && { id: 'cases', label: views('tab.cases') }]}>
        <View id="record">
          <div className="grid-2 align-start">
            <section {...card('contract')} aria-labelledby="contract-record">
              <h2 id="contract-record">{t('record')}</h2>
              <dl className="facts">
                <dt>{list('party')}</dt>
                <dd>
                  <PartyLink party={data.party} />
                </dd>
                <dt>{list('place')}</dt>
                <dd>
                  <bdi>{data.nodeName}</bdi>
                </dd>
                <dt>{list('period')}</dt>
                <dd>
                  <Period startsOn={data.startsOn} endsOn={data.endsOn} />
                </dd>
                <dt>{list('amount')}</dt>
                <dd>
                  {data.agreedAmount === null || data.currency === null ? unsaid : <Money amount={data.agreedAmount} currency={data.currency} />}
                </dd>
                <dt>{f('signedOn')}</dt>
                <dd>{data.signedOn === null ? unsaid : <CalendarDate value={data.signedOn} />}</dd>
                <dt>{f('documentRef')}</dt>
                <dd>{data.documentRef === null ? unsaid : <bdi>{data.documentRef}</bdi>}</dd>
                <dt>{t('origin')}</dt>
                <dd>{c(data.imported ? 'imported' : 'entered')}</dd>
                <dt>{t('createdAt')}</dt>
                <dd>
                  <Instant value={data.createdAt} timeZone={active.timeZone} />
                </dd>
                {data.closedAt !== null && (
                  <>
                    <dt>{t('closedAt')}</dt>
                    <dd>
                      <Instant value={data.closedAt} timeZone={active.timeZone} />
                    </dd>
                  </>
                )}
              </dl>
            </section>
            <Confirmation key={data.version} data={data} active={active} onChanged={refresh} />
          </div>
          <AttachmentsCard target="CONTRACT" targetId={id} active={active} />
          {can('contract.manage') && !data.closed && <EditContract key={`edit-${String(data.version)}`} data={data} onChanged={refresh} />}
          {can('contract.manage') && <Closing path={`/contracts/${id}/status`} record={data} onChanged={refresh} />}
        </View>
        <View id="money">
          {can('expense.read') && (
            <SpentPanel title={t('expenses')} hint={t('expensesHint')} none={t('noExpense')} criteria={{ contract: data.code }} />
          )}
          <SubjectIndicators subject={{ contract: id }} active={active} />
        </View>
        {(cases.data !== null || cases.failure !== null) && (
        <View id="cases">
          {cases.failure !== null && <Failed failure={cases.failure} />}
          {cases.data !== null && (
            <ContractCasesPanel
              contract={data}
              active={active}
              list={cases.data}
              onChanged={async () => {
                await cases.reload();
              }}
            />
          )}
        </View>
        )}
      </Views>
    </div>
  );
}

/** Une autre personne compare la fiche au document signé : c'est ce qui permet de décider dessus. */
function Confirmation({ data, active, onChanged }: { data: ContractResponse; active: Active; onChanged: () => Promise<void> }) {
  const t = useTranslations('Contracts.contract');
  const [checked, setChecked] = useState(false);
  const { busy, refusal, send } = useSend();
  const missingDocument = data.signedOn === null || data.documentRef === null;
  const missingParty = data.kind === 'CONTRACT' && data.party === null;
  let body: ReactNode;
  if (data.confirmed) {
    body = (
      <p>
        {t('confirmedAt')} <Instant value={data.confirmedAt} timeZone={active.timeZone} /> {t(data.confirmedByMe ? 'byMe' : 'byOther')}.
      </p>
    );
  } else if (data.closed) {
    body = <p>{t('notConfirmed')}</p>;
  } else if (missingDocument || missingParty) {
    body = (
      <>
        <p>{t('notConfirmed')}</p>
        {missingDocument && <p className="warning">{t('needsDocument')}</p>}
        {missingParty && <p className="warning">{t('needsParty')}</p>}
      </>
    );
  } else if (data.writtenByMe || !active.permissions.includes('contract.confirm')) {
    body = (
      <>
        <p>{t('notConfirmed')}</p>
        <p className="warning">{t(data.writtenByMe ? 'ownRecord' : 'waiting')}</p>
      </>
    );
  } else {
    body = (
      <form onSubmit={send(() => post(`/contracts/${data.id}/confirmation`, { version: data.version }), onChanged)}>
        <p>{t('notConfirmed')}</p>
        <label className="check">
          <input type="checkbox" required checked={checked} onChange={(event) => { setChecked(event.target.checked); }} />
          {t('check')}
        </label>
        <RefusalText answer={refusal} />
        <div className="actions">
          <SubmitButton busy={busy} label={t('confirm')} />
        </div>
      </form>
    );
  }
  return (
    <section {...card('evidence')} aria-labelledby="confirmation-title">
      <h2 id="confirmation-title">{t('confirmation')}</h2>
      {body}
      <p className="hint">{t('confirmationHint')}</p>
    </section>
  );
}

function EditContract({ data, onChanged }: { data: ContractResponse; onChanged: () => Promise<void> }) {
  const t = useTranslations('Contracts');
  const f = useTranslations('Contracts.form');
  const places = useLoad<PlacesResponse>('/places?for=contract.manage');
  const form = useDetails(data, data.nodeId);
  const { busy, refusal, send } = useSend();
  if (!places.data) return null;
  // Son lieu actuel peut être fermé : la fiche se corrige encore sans en changer.
  const nodes = places.data.filter(({ id, type, closed }) => id === data.nodeId || (type !== 'TEAM' && !closed));
  // La personne n'a le droit de modifier que sur ses lieux.
  if (!nodes.some(({ id }) => id === data.nodeId)) return null;
  return (
    <details {...card('organization')}>
      <summary>{t('edit')}</summary>
      {data.confirmed && <p className="warning">{f('unconfirms')}</p>}
      <form onSubmit={send(() => post(`/contracts/${data.id}/details`, { ...form.body, version: data.version }), onChanged)}>
        <DetailFields form={form} nodes={nodes} />
        <RefusalText answer={refusal} />
        <div className="actions">
          <SubmitButton busy={busy} label={t('save')} />
        </div>
      </form>
    </details>
  );
}

/** Fermer ou rouvrir une fiche, dans la version que la personne a lue. */
export function Closing({
  path,
  record: { closed, version },
  onChanged,
}: {
  path: string;
  record: { closed: boolean; version: number };
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations('Contracts');
  const { busy, refusal, send } = useSend();
  return (
    <details {...card('organization')}>
      <summary>{t(closed ? 'reopen' : 'otherActions')}</summary>
      <form onSubmit={send(() => post(path, { closed: !closed, version }), onChanged)}>
        {!closed && <p className="hint">{t('closeHint')}</p>}
        <RefusalText answer={refusal} />
        <div className="actions">
          <SubmitButton busy={busy} label={t(closed ? 'reopen' : 'close')} />
        </div>
      </form>
    </details>
  );
}

/** Le total des dépenses d'un contrat ou d'un fournisseur ; il s'ouvre sur les dépenses qu'il compte. */
export function SpentPanel({
  title,
  hint,
  none,
  warning,
  criteria,
}: {
  title: string;
  hint: string;
  none: string;
  /** Ces dépenses ne sont pas forcément celles de cette fiche : aucun total, seulement la liste. */
  warning?: string | undefined;
  criteria: { contract: string } | { supplier: string };
}) {
  const t = useTranslations('Contracts.contract');
  const list = useTranslations('Expenses.list');
  const { data, failure } = useLoad<ExpensesResponse>(`/expenses?${new URLSearchParams(criteria).toString()}`);
  return (
    <section {...card('money')} aria-labelledby="spent-title">
      <h2 id="spent-title">{title}</h2>
      <p className="hint">{hint}</p>
      {warning !== undefined && <p className="warning">{warning}</p>}
      {failure !== null && <Failed failure={failure} />}
      {data?.totals.length === 0 && <p className="muted">{none}</p>}
      {data !== null && data.totals.length > 0 && (
        <>
          {warning === undefined && (
            <ul className="counts">
              {data.totals.map(({ currency, amount, count }) => (
                <li key={currency} className="count">
                  <span className="count-value">
                    <Money amount={amount} currency={currency} />
                  </span>{' '}
                  {list('counted', { count })}
                </li>
              ))}
            </ul>
          )}
          <p>
            <Link href={listHref(criteria)}>{t('openExpenses')}</Link>
          </p>
        </>
      )}
    </section>
  );
}
