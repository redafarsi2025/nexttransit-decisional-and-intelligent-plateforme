'use client';

// Vue de travail commune : les objets restent fournis et autorisés par leurs modules propriétaires.
import type {
  AlertsResponse,
  AlertDomain,
  ExceptionsResponse,
  DefectsToHandleResponse,
} from '@nexttransit/contracts';
import { alertDomains } from '@nexttransit/contracts';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { Link } from '../../i18n/navigation';
import { card } from '../card';
import { Failed, Instant, Loading, PageHead, useActive, useLoad } from './common';

type Kind = 'alert' | 'exception' | 'defect';
type Signal = {
  key: string;
  kind: Kind;
  domain: AlertDomain;
  date: string;
  title: string;
  subtitle: string;
  severity: string;
  status: string;
  owner: string | null;
  href: string;
  description: string;
};

export function SignalsRegister() {
  const t = useTranslations('Signals');
  const alertsText = useTranslations('Alerts');
  const maintenanceText = useTranslations('Maintenance');
  const locale = useLocale();
  const { active, failure } = useActive();
  const canReadAlerts = active?.permissions.includes('alert.read') ?? false;
  const canReadDefects = active !== null
    && active.permissions.includes('asset.read')
    && (active.permissions.includes('defect.triage') || active.permissions.includes('work_order.propose'));
  const alerts = useLoad<AlertsResponse>(active && canReadAlerts ? '/alerts?scope=all&state=open&page=1' : null);
  const exceptions = useLoad<ExceptionsResponse>(active && canReadAlerts ? '/exceptions?state=open&page=1' : null);
  const defects = useLoad<DefectsToHandleResponse>(active && canReadDefects ? '/defects-to-handle?show=all' : null);
  const [kind, setKind] = useState<'all' | Kind>('all');
  const [domain, setDomain] = useState<AlertDomain | ''>('');
  const [selected, setSelected] = useState<string | null>(null);

  const problem = failure ?? alerts.failure ?? exceptions.failure ?? defects.failure;
  const rows = useMemo<Signal[]>(() => {
    const result: Signal[] = [];
    for (const one of alerts.data?.items ?? []) result.push({
      key: `alert:${one.id}`,
      kind: 'alert',
      domain: one.domain,
      date: one.raisedAt,
      title: alertsText(`rule.${one.ruleCode}.name`),
      subtitle: one.subject.label,
      severity: alertsText(`severity.${one.severity}`),
      status: alertsText(`status.${one.status}`),
      owner: one.owner?.name ?? null,
      href: `/alerts/${one.id}`,
      description: one.statement ?? one.subject.place,
    });
    const visibleAlertIds = new Set((alerts.data?.items ?? []).map(({ id }) => id));
    for (const one of exceptions.data?.items ?? []) {
      // Une exception liée à une alerte déjà visible est représentée par cette alerte, jamais comptée deux fois.
      if (one.alert !== null && visibleAlertIds.has(one.alert.id)) continue;
      result.push({
        key: `exception:${one.id}`,
        kind: 'exception',
        domain: one.domain,
        date: one.openedAt,
        title: alertsText(`rule.${one.ruleCode}.name`),
        subtitle: one.subject.label,
        severity: '—',
        status: t('opened'),
        owner: one.responsible?.name ?? null,
        href: one.alert === null ? '/exceptions' : `/alerts/${one.alert.id}`,
        description: one.subject.place,
      });
    }
    for (const one of defects.data?.items ?? []) {
      result.push({
        key: `defect:${one.id}`,
        kind: 'defect',
        domain: 'EQUIPMENT',
        date: one.observedAt,
        title: one.asset.internalCode,
        subtitle: one.asset.siteName,
        severity: maintenanceText(`severity.${one.severity}`),
        status: t(one.waits),
        owner: null,
        href: `/assets/${one.asset.id}?view=state`,
        description: one.description,
      });
    }
    return result.sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  }, [alerts.data, exceptions.data, defects.data, alertsText, maintenanceText, t]);

  if (problem) return <Failed failure={problem} />;
  if (!active) return <Loading />;
  const loading = (canReadAlerts && (alerts.data === null || exceptions.data === null))
    || (canReadDefects && defects.data === null);
  if (loading) return <Loading />;

  const filtered = rows.filter((one) => (kind === 'all' || one.kind === kind) && (domain === '' || one.domain === domain));
  const current = filtered.find((one) => one.key === selected) ?? filtered[0] ?? null;
  const partial = Boolean(alerts.data?.truncated || exceptions.data?.truncated || defects.data?.truncated);
  const silent = exceptions.data?.checks.filter(({ succeededAt, failed, awaiting }) => succeededAt === null || failed || awaiting).length ?? 0;

  return (
    <div className="stack">
      <PageHead title={t('title')} lead={t('lead')} />
      {silent > 0 && <p className="warning" role="status">{t('silent', { count: silent })}</p>}
      <section {...card('evidence')} aria-label={t('title')}>
        <h2>{t('title')}</h2>
        <div className="filters">
          {(['all', 'alert', 'exception', 'defect'] as const).map((value) => (
            <button key={value} type="button" className="secondary" aria-pressed={kind === value} onClick={() => { setKind(value); setSelected(null); }}>
              {t(value === 'all' ? 'all' : value === 'alert' ? 'alerts' : value === 'exception' ? 'exceptions' : 'defects')}
            </button>
          ))}
        </div>
        <div className="field">
          <label htmlFor="signals-domain">{t('domain')}</label>
          <select id="signals-domain" value={domain} onChange={(event) => { setDomain(event.target.value as AlertDomain | ''); setSelected(null); }}>
            <option value="">{t('allDomains')}</option>
            {alertDomains.map((value) => <option key={value} value={value}>{alertsText(`domain.${value}`)}</option>)}
          </select>
        </div>
        {partial && <p className="hint" role="status">{t('partial')}</p>}
        {filtered.length === 0 ? (
          <p className="muted">{t('noItems')}</p>
        ) : (
          <div className="grid-2 align-start">
            <ul className="defect-list" aria-label={t('title')}>
              {filtered.map((one) => (
                <li key={one.key} className={current?.key === one.key ? 'is-selected' : undefined}>
                  <button type="button" className="secondary" aria-pressed={current?.key === one.key} onClick={() => { setSelected(one.key); }}>
                    <span className="badge">{t(one.kind === 'alert' ? 'alert' : one.kind === 'exception' ? 'exception' : 'defect')}</span>
                    <strong>{one.title}</strong>
                    <span>{one.subtitle}</span>
                    <span className="muted">{new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: active.timeZone }).format(new Date(one.date))}</span>
                  </button>
                </li>
              ))}
            </ul>
            {current && (
              <section {...card('decision')} aria-live="polite">
                <h2>{current.title}</h2>
                <p className="badge">{t(current.kind === 'alert' ? 'alert' : current.kind === 'exception' ? 'exception' : 'defect')}</p>
                <dl className="facts">
                  <dt>{t('domain')}</dt><dd>{alertsText(`domain.${current.domain}`)}</dd>
                  <dt>{t('occurred')}</dt><dd><Instant value={current.date} timeZone={active.timeZone} /></dd>
                  <dt>{t('severity')}</dt><dd>{current.severity}</dd>
                  <dt>{t('status')}</dt><dd>{current.status}</dd>
                  <dt>{t('owner')}</dt><dd>{current.owner ?? alertsText('unowned')}</dd>
                </dl>
                <p>{current.description}</p>
                <Link className="button" href={current.href}>{t(current.kind === 'alert' ? 'viewAlert' : current.kind === 'exception' ? 'viewExceptions' : 'viewAsset')}</Link>
              </section>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

