'use client';
// Les alertes de toute l'entreprise (§14.8, §14.11) : une liste pour tous les domaines, et le constat qu'une personne
// signale. Sans responsable d'abord, puis la plus grave, puis la plus urgente. Les droits affichés ne sont qu'une aide.
import {
  earliestDay,
  textLimits,
  alertDomains,
  alertScopes,
  alertSeverities,
  type AlertDomain,
  type AlertScope,
  type AlertSeverity,
  type AlertsResponse,
  type AssetSummaryResponse,
  type ContractResponse,
  type PlacesResponse,
} from '@nexttransit/contracts';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Link, useRouter } from '../../i18n/navigation';
import { card } from '../card';
import { AlertItem } from './alert-parts';
import { Submit, useSubmit } from './asset-maintenance';
import { askedOf, Failed, Labeled, Loading, nowIn, PageHead, RefusalText, useActive, useLoad, type Active, type Asked } from './common';
import { ShortList } from './views';

export function AlertLinks({ current }: { current: 'alerts' | 'exceptions' | 'rules' }) {
  const t = useTranslations('Alerts.nav');
  const links = [
    ['alerts', '/alerts'],
    ['exceptions', '/exceptions'],
    ['rules', '/alerts/rules'],
  ] as const;
  return links
    .filter(([name]) => name !== current)
    .map(([name, href]) => (
      <Link key={name} className="button secondary" href={href}>
        {t(name)}
      </Link>
    ));
}

interface Choice {
  scope: AlertScope;
  state: 'open' | 'closed';
  domain: AlertDomain | '';
  severity: AlertSeverity | '';
  page: number;
}

/** Seuls les critères choisis partent dans l'adresse. */
export function queryOf(choice: Record<string, string | number>): string {
  return new URLSearchParams(
    Object.entries(choice).flatMap(([name, value]) => (value === '' ? [] : [[name, String(value)]])),
  ).toString();
}

export function AlertRegister({ asked }: { asked: { scope: Asked; severity: Asked } }) {
  const t = useTranslations('Alerts');
  const { active, failure } = useActive();
  const [choice, setChoice] = useState<Choice>({
    scope: askedOf(alertScopes, asked.scope) ?? 'all',
    state: 'open',
    domain: '',
    severity: askedOf(alertSeverities, asked.severity) ?? '',
    page: 1,
  });
  const { data, failure: loadFailure } = useLoad<AlertsResponse>(active ? `/alerts?${queryOf({ ...choice })}` : null);
  const problem = failure ?? loadFailure;
  if (problem) return <Failed failure={problem} />;
  if (!active || !data) return <Loading />;
  // Un autre critère repart de la première page.
  const pick = (change: Partial<Choice>) => { setChoice({ ...choice, page: 1, ...change }); };
  const { open } = data;
  return (
    <div className="stack">
      <PageHead title={t('title')} lead={t('lead')}>
        {data.canObserve && (
          <Link className="button" href="/alerts/new">
            {t('nav.observe')}
          </Link>
        )}
        <AlertLinks current="alerts" />
      </PageHead>

      {data.triage.map(({ place, critical, budget }) => (
        <p key={place} className="warning" role="status">
          <strong>{t('triage')}</strong> {t.rich('triageText', { place: () => <bdi>{place}</bdi>, critical, budget })}
        </p>
      ))}

      <section {...card('evidence')} aria-labelledby="alerts-summary">
        <h2 id="alerts-summary">{t('summary')}</h2>
        <dl className="tiles tiles-short">
          {(['total', 'unowned', 'overdue', 'critical', 'mine'] as const).map((name) => (
            <div key={name} className="tile">
              <dt>{t(`count.${name}`)}</dt>
              <dd>
                <span className="tile-value number">{open[name]}</span>
              </dd>
            </div>
          ))}
        </dl>
        {open.total === 0 && <p className="hint">{t('zeroHint')}</p>}
      </section>

      <section {...card('decision')} aria-labelledby="alerts-list">
        <h2 id="alerts-list">{t(choice.state === 'open' ? 'openList' : 'closedList')}</h2>
        <div className="filters">
          <button type="button" className="secondary" aria-pressed={choice.scope === 'all' && choice.state === 'open'} onClick={() => { pick({ scope: 'all', state: 'open' }); }}>
            {t('filter.all')}
          </button>
          {active.permissions.includes('alert.treat') && (
            <button type="button" className="secondary" aria-pressed={choice.scope === 'waiting' && choice.state === 'open'} onClick={() => { pick({ scope: 'waiting', state: 'open' }); }}>
              {t('filter.waiting')}
            </button>
          )}
          <button type="button" className="secondary" aria-pressed={choice.scope === 'mine' && choice.state === 'open'} onClick={() => { pick({ scope: 'mine', state: 'open' }); }}>
            {t('filter.mine')}
          </button>
          <button type="button" className="secondary" aria-pressed={choice.state === 'closed'} onClick={() => { pick({ scope: 'all', state: 'closed' }); }}>
            {t('filter.closed')}
          </button>
        </div>
        <div className="grid-3">
          <Labeled id="alerts-domain" label={t('filter.domain')}>
            <select id="alerts-domain" value={choice.domain} onChange={(event) => { pick({ domain: event.target.value as AlertDomain | '' }); }}>
              <option value="">{t('filter.everyDomain')}</option>
              {alertDomains.map((one) => (
                <option key={one} value={one}>
                  {t(`domain.${one}`)}
                </option>
              ))}
            </select>
          </Labeled>
          <Labeled id="alerts-severity" label={t('filter.severity')}>
            <select id="alerts-severity" value={choice.severity} onChange={(event) => { pick({ severity: event.target.value as AlertSeverity | '' }); }}>
              <option value="">{t('filter.everySeverity')}</option>
              {alertSeverities.map((one) => (
                <option key={one} value={one}>
                  {t(`severity.${one}`)}
                </option>
              ))}
            </select>
          </Labeled>
        </div>
        {data.items.length === 0 ? (
          <p className="muted">{t('empty')}</p>
        ) : (
          <ShortList items={data.items} key={queryOf({ ...choice, page: 1 })} tall rest={{ part: data.page, more: data.truncated, onPart: (page) => { setChoice({ ...choice, page }); } }}>
            {(shown) => (
              <ul className="defect-list">
                {shown.map((alert) => (
                  <AlertItem key={alert.id} alert={alert} active={active} />
                ))}
              </ul>
            )}
          </ShortList>
        )}
      </section>
    </div>
  );
}

// ————— Signaler un constat —————

export interface ObservedSubject {
  asset?: string;
  contract?: string;
}

export function ObservationForm({ asset, contract }: ObservedSubject) {
  const t = useTranslations('Alerts.observe');
  const { active, failure } = useActive();
  const chosen = asset !== undefined ? `/assets/${asset}` : contract !== undefined ? `/contracts/${contract}` : null;
  const record = useLoad<AssetSummaryResponse | ContractResponse>(active ? chosen : null);
  const places = useLoad<PlacesResponse>(active && chosen === null ? '/places?for=alert.treat' : null);
  const problem = failure ?? record.failure ?? places.failure;
  if (problem) return <Failed failure={problem} />;
  if (!active || (chosen === null ? !places.data : !record.data)) return <Loading />;
  const label = record.data === null ? null : 'internalCode' in record.data ? record.data.internalCode : record.data.code;
  return (
    <div className="stack">
      <p>
        <Link href="/alerts">{t('back')}</Link>
      </p>
      <PageHead title={t('title')} lead={t('lead')} />
      <Observation
        active={active}
        kind={asset !== undefined ? 'ASSET' : contract !== undefined ? 'CONTRACT' : 'NODE'}
        recordId={asset ?? contract ?? null}
        label={label}
        places={(places.data ?? []).filter(({ closed }) => !closed)}
      />
    </div>
  );
}

function Observation({
  active,
  kind,
  recordId,
  label,
  places,
}: {
  active: Active;
  kind: 'ASSET' | 'CONTRACT' | 'NODE';
  recordId: string | null;
  label: string | null;
  places: PlacesResponse;
}) {
  const t = useTranslations('Alerts.observe');
  const a = useTranslations('Alerts');
  const fleet = useTranslations('Fleet');
  const router = useRouter();
  const today = nowIn(active.timeZone).slice(0, 10);
  const [nodeId, setNodeId] = useState('');
  const [domain, setDomain] = useState<AlertDomain | ''>(kind === 'ASSET' ? 'EQUIPMENT' : kind === 'CONTRACT' ? 'CONTRACT' : '');
  const [severity, setSeverity] = useState<AlertSeverity | ''>('');
  const [statement, setStatement] = useState('');
  const [observedOn, setObservedOn] = useState(today);
  const { busy, refusal, send } = useSubmit();
  return (
    <section {...card('decision')} aria-labelledby="observe-title">
      <h2 id="observe-title">{t('section')}</h2>
      <form
        aria-labelledby="observe-title"
        onSubmit={(event) => {
          event.preventDefault();
          send('/alerts', { subject: { kind, id: recordId ?? nodeId }, domain, severity, statement, observedOn }, (data) => {
            router.push(`/alerts/${(data as { alertId: string }).alertId}`);
            return Promise.resolve(t('sent'));
          });
        }}
      >
        {kind === 'NODE' ? (
          <Labeled id="observe-place" label={t('place')} hint={t('placeHint')}>
            <select id="observe-place" required aria-describedby="observe-place-hint" value={nodeId} onChange={(event) => { setNodeId(event.target.value); }}>
              <option value="">{fleet('choose')}</option>
              {places.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </Labeled>
        ) : (
          <p>
            {a(`subject.${kind}`)} <bdi>{label}</bdi>
          </p>
        )}
        <Labeled id="observe-statement" label={t('statement')} hint={t('statementHint')}>
          <textarea
            id="observe-statement"
            required
            maxLength={textLimits.observation}
            aria-describedby="observe-statement-hint"
            value={statement}
            onChange={(event) => { setStatement(event.target.value); }}
          />
        </Labeled>
        <div className="grid-3">
          <Labeled id="observe-domain" label={a('filter.domain')}>
            <select id="observe-domain" required value={domain} onChange={(event) => { setDomain(event.target.value as AlertDomain | ''); }}>
              <option value="">{fleet('choose')}</option>
              {alertDomains.map((one) => (
                <option key={one} value={one}>
                  {a(`domain.${one}`)}
                </option>
              ))}
            </select>
          </Labeled>
          <Labeled id="observe-severity" label={a('filter.severity')}>
            <select id="observe-severity" required value={severity} onChange={(event) => { setSeverity(event.target.value as AlertSeverity | ''); }}>
              <option value="">{fleet('choose')}</option>
              {alertSeverities.map((one) => (
                <option key={one} value={one}>
                  {a(`severity.${one}`)}
                </option>
              ))}
            </select>
          </Labeled>
          <Labeled id="observe-day" label={t('day')}>
            <input
              id="observe-day"
              type="date"
              required
              dir="ltr"
              min={earliestDay}
              max={today}
              value={observedOn}
              onChange={(event) => { setObservedOn(event.target.value); }}
            />
          </Labeled>
        </div>
        <p className="hint">{t('ownerHint')}</p>
        <RefusalText answer={refusal} />
        <Submit busy={busy}>{t('submit')}</Submit>
      </form>
    </section>
  );
}
