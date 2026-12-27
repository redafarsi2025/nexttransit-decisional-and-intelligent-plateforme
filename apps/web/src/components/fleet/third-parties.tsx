'use client';
// Clients et fournisseurs : une fiche par tiers, commune à toute l'entreprise. Aucune coordonnée n'est demandée, et la
// lecture du nom d'une personne s'inscrit au registre des traitements (loi 18-07).
import {
  textLimits,
  legalNatures,
  partySides,
  type CreatedThirdPartyResponse,
  type LegalNatureCode,
  type PartySideCode,
  type ThirdPartyResponse,
} from '@nexttransit/contracts';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Link, useRouter } from '../../i18n/navigation';
import { post } from '../../lib/api';
import { card } from '../card';
import { Failed, Labeled, Loading, PageHead, RefusalText, useActive, useLoad, type Active } from './common';
import { Closing, CommercialLinks, ContractsTable, SpentPanel } from './contracts';
import { SubmitButton, useSend } from './fleet-settings';
import { usePages } from './pages';
import { ShortList } from './views';

type ThirdParty = ThirdPartyResponse;

function Roles({ party }: { party: ThirdParty }) {
  const t = useTranslations('Contracts.side');
  return [...(party.customer ? [t('CUSTOMER')] : []), ...(party.supplier ? [t('SUPPLIER')] : [])].join(' · ');
}

export function ThirdPartyRegister() {
  const t = useTranslations('Contracts.parties');
  const c = useTranslations('Contracts');
  const { active, failure } = useActive();
  const [role, setRole] = useState<PartySideCode | ''>('');
  const { rows, truncated, refusal, next } = usePages('third-parties', !active ? null : role === '' ? {} : { role });
  if (failure) return <Failed failure={failure} />;
  if (!active) return <Loading />;
  const choices = [['', t('all')], ['CUSTOMER', t('customers')], ['SUPPLIER', t('suppliers')]] as const;
  return (
    <div className="stack">
      <PageHead title={t('title')} lead={t('lead')}>
        <CommercialLinks active={active} current="parties" />
      </PageHead>
      <div className="filters" role="group" aria-label={t('filter')}>
        {choices.map(([value, label]) => (
          <button key={value} type="button" className="secondary" aria-pressed={role === value} onClick={() => { setRole(value); }}>
            {label}
          </button>
        ))}
      </div>
      <RefusalText answer={refusal} />
      {rows === null && !refusal && <Loading />}
      {rows?.length === 0 && <p className="empty">{t('empty')}</p>}
      {rows !== null && rows.length > 0 && (
        <section {...card('contract')} aria-labelledby="parties-title">
          <h2 id="parties-title">{t('records')}</h2>
          <ShortList items={rows} key={role} text={({ name, code }) => [name, code]} rest={{ more: truncated, onMore: next }}>
            {(shown) => (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">{t('name')}</th>
                      <th scope="col">{t('code')}</th>
                      <th scope="col">{t('roles')}</th>
                      <th scope="col">{t('nature')}</th>
                      <th scope="col">{t('state')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((one) => (
                      <tr key={one.id}>
                        <th scope="row">
                          <Link href={`/third-parties/${one.id}`}>
                            <bdi>{one.name}</bdi>
                          </Link>
                          {one.sameName > 0 && <span className="reason">{t('sameName', { count: one.sameName })}</span>}
                        </th>
                        <td>
                          <bdi>{one.code}</bdi>
                        </td>
                        <td>
                          <Roles party={one} />
                        </td>
                        <td>{c(`legalNature.${one.legalNature ?? 'UNSAID'}`)}</td>
                        <td>{one.closed ? <span className="badge retired">{c('closed')}</span> : t('open')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </ShortList>
        </section>
      )}
    </div>
  );
}

// ————— Saisie et modification —————

function useDetails(party: ThirdParty | null) {
  const [name, setName] = useState(party?.name ?? '');
  const [roles, setRoles] = useState({ CUSTOMER: party?.customer ?? false, SUPPLIER: party?.supplier ?? false });
  const [legalNature, setNature] = useState<LegalNatureCode | ''>(party?.legalNature ?? '');
  return {
    name,
    setName,
    roles,
    setRoles,
    legalNature,
    setNature,
    body: {
      name,
      customer: roles.CUSTOMER,
      supplier: roles.SUPPLIER,
      legalNature: legalNature === '' ? null : legalNature,
    },
  };
}

function DetailFields({ form }: { form: ReturnType<typeof useDetails> }) {
  const t = useTranslations('Contracts.party');
  const c = useTranslations('Contracts');
  return (
    <>
      <Labeled id="party-name" label={t('name')}>
        <input
          id="party-name"
          required
          maxLength={textLimits.name}
          dir="auto"
          autoComplete="off"
          value={form.name}
          onChange={(event) => { form.setName(event.target.value); }}
        />
      </Labeled>
      <fieldset>
        <legend>{t('roles')}</legend>
        <p className="hint">{t('rolesHint')}</p>
        <div className="checks">
          {partySides.map((side) => (
            <label key={side} className="check">
              <input
                type="checkbox"
                checked={form.roles[side]}
                onChange={(event) => {
                  const { checked } = event.target;
                  form.setRoles((current) => ({ ...current, [side]: checked }));
                }}
              />
              {c(`side.${side}`)}
            </label>
          ))}
        </div>
      </fieldset>
      <Labeled id="party-nature" label={t('nature')} hint={t('natureHint')}>
        <select
          id="party-nature"
          aria-describedby="party-nature-hint"
          value={form.legalNature}
          onChange={(event) => { form.setNature(event.target.value as LegalNatureCode | ''); }}
        >
          <option value="">{c('legalNature.UNSAID')}</option>
          {legalNatures.map((nature) => (
            <option key={nature} value={nature}>
              {c(`legalNature.${nature}`)}
            </option>
          ))}
        </select>
      </Labeled>
    </>
  );
}

export function ThirdPartyForm() {
  const t = useTranslations('Contracts.party');
  const c = useTranslations('Contracts');
  const router = useRouter();
  const { active, failure } = useActive();
  const form = useDetails(null);
  const [code, setCode] = useState('');
  const { busy, refusal, send } = useSend();
  const [created, setCreated] = useState(false);
  if (failure) return <Failed failure={failure} />;
  if (!active) return <Loading />;
  return (
    <div className="stack">
      <PageHead title={t('newTitle')} lead={t('newLead')}>
        <CommercialLinks active={active} current="form" />
      </PageHead>
      <form
        {...card('contract')}
        aria-labelledby="party-form"
        onSubmit={send(
          async () => {
            const answer = await post<CreatedThirdPartyResponse>('/third-parties', { code, ...form.body });
            if (answer.ok) {
              setCreated(true);
              router.push(`/third-parties/${answer.data.thirdPartyId}`);
            }
            return answer;
          },
          () => undefined,
        )}
      >
        <h2 id="party-form">{c('form.what')}</h2>
        <Labeled id="party-code" label={t('code')} hint={t('codeHint')}>
          <input
            id="party-code"
            required
            maxLength={textLimits.code}
            dir="auto"
            autoComplete="off"
            aria-describedby="party-code-hint"
            value={code}
            onChange={(event) => { setCode(event.target.value); }}
          />
        </Labeled>
        <DetailFields form={form} />
        <RefusalText answer={refusal} />
        <div className="actions">
          <SubmitButton busy={busy || created} label={t('submit')} />
        </div>
      </form>
    </div>
  );
}

// ————— Fiche —————

export function ThirdPartyDetail({ id }: { id: string }) {
  const { active, failure } = useActive();
  if (failure) return <Failed failure={failure} />;
  if (!active) return <Loading />;
  return <ThirdPartyPage id={id} active={active} />;
}

function ThirdPartyPage({ id, active }: { id: string; active: Active }) {
  const t = useTranslations('Contracts.party');
  const c = useTranslations('Contracts');
  const list = useTranslations('Contracts.parties');
  const { data, failure, reload } = useLoad<ThirdParty>(`/third-parties/${id}`);
  const contracts = usePages('contracts', { party: id });
  if (failure) return <Failed failure={failure} />;
  if (!data) return <Loading />;
  const can = (permission: string) => active.permissions.includes(permission);
  const refresh = async () => {
    await reload();
  };
  return (
    <div className="stack">
      <p>
        <Link href="/third-parties">{t('back')}</Link>
      </p>
      <PageHead title={<bdi>{data.name}</bdi>} lead={<Roles party={data} />}>
        {data.closed && <span className="badge retired">{c('closed')}</span>}
      </PageHead>
      <section {...card('contract')} aria-labelledby="party-record">
        <h2 id="party-record">{t('record')}</h2>
        <dl className="facts">
          <dt>{t('code')}</dt>
          <dd>
            <bdi>{data.code}</bdi>
          </dd>
          <dt>{t('nature')}</dt>
          <dd>{c(`legalNature.${data.legalNature ?? 'UNSAID'}`)}</dd>
          <dt>{c('contract.origin')}</dt>
          <dd>{c(data.imported ? 'imported' : 'entered')}</dd>
        </dl>
        {data.sameName > 0 && <p className="warning">{list('sameName', { count: data.sameName })}</p>}
      </section>
      <section {...card('contract')} aria-labelledby="party-contracts">
        <h2 id="party-contracts">{t('contracts')}</h2>
        <RefusalText answer={contracts.refusal} />
        {contracts.rows?.length === 0 && <p className="muted">{t('noContract')}</p>}
        {contracts.rows !== null && contracts.rows.length > 0 && <ContractsTable rows={contracts.rows} withParty={false} more={contracts.truncated} onMore={contracts.next} />}
      </section>
      {data.supplier && can('expense.read') && (
        <SpentPanel
          key={data.version}
          title={t('spent')}
          hint={t('spentHint')}
          none={t('noSpent')}
          warning={data.sameName > 0 ? t('spentShared') : undefined}
          criteria={{ supplier: data.id }}
        />
      )}
      {can('contract.manage') && !data.closed && <EditThirdParty key={data.version} data={data} onChanged={refresh} />}
      {can('contract.manage') && <Closing path={`/third-parties/${id}/status`} record={data} onChanged={refresh} />}
    </div>
  );
}

function EditThirdParty({ data, onChanged }: { data: ThirdParty; onChanged: () => Promise<void> }) {
  const t = useTranslations('Contracts');
  const form = useDetails(data);
  const { busy, refusal, send } = useSend();
  return (
    <details {...card('organization')}>
      <summary>{t('edit')}</summary>
      <form onSubmit={send(() => post(`/third-parties/${data.id}/details`, { ...form.body, version: data.version }), onChanged)}>
        <DetailFields form={form} />
        <RefusalText answer={refusal} />
        <div className="actions">
          <SubmitButton busy={busy} label={t('save')} />
        </div>
      </form>
    </details>
  );
}
