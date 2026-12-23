'use client';
// Ce que partagent les écrans des alertes, des exceptions et des dossiers : la couleur d'un domaine, une gravité, les
// faits lus par une règle, et la fiche qu'ils visent. Les textes viennent des catalogues, par code de règle et de fait.
import type { AlertDomain, AlertResponse, AlertSeverity, AlertStatus, AlertSummary, ExceptionsResponse, RuleFacts } from '@nexttransit/contracts';
import { useLocale, useTranslations } from 'next-intl';
import { Link } from '../../i18n/navigation';
import type { Tone } from '../card';
import { Hypothesis } from './availability';
import { CalendarDate, dateText, Instant, instantText, percentText, type Active } from './common';
import { indicatorHref } from './indicator-criteria';

/** Une alerte prend la couleur du sujet de sa règle ; sa gravité garde sa pastille et son mot. */
export const domainTone = {
  EQUIPMENT: 'asset',
  CONTRACT: 'contract',
  OPERATION: 'time',
  PURCHASE: 'money',
  STOCK: 'workshop',
  SPENDING: 'money',
  OBLIGATION: 'organization',
  DECISION: 'decision',
  DATA: 'evidence',
  OTHER: 'organization',
} as const satisfies Record<AlertDomain, Tone>;

export function AlertSeverityBadge({ severity }: { severity: AlertSeverity }) {
  const t = useTranslations('Alerts.severity');
  return <span className={`badge severity-${severity.toLowerCase()}`}>{t(severity)}</span>;
}

export function AlertStatusBadge({ status }: { status: AlertStatus }) {
  const t = useTranslations('Alerts.status');
  return <span className={`badge alert-${status.toLowerCase()}`}>{t(status)}</span>;
}

/** Les faits en une phrase, avec leurs nombres exacts et leurs dates dans le fuseau du client. */
export function useFactsText(timeZone: string): (facts: RuleFacts) => string {
  const locale = useLocale();
  const t = useTranslations('Alerts.facts');
  const names = useTranslations('Indicators.name');
  return (facts) => {
    switch (facts.kind) {
      case 'INDICATOR_BELOW_TARGET':
        return t(facts.kind, {
          indicator: names(facts.indicator),
          value: percentText(locale, facts.value),
          target: percentText(locale, facts.target),
          from: dateText(locale, facts.firstDay),
          to: dateText(locale, facts.lastDay),
        });
      case 'CONTRACT_PAST_END':
        return t(facts.kind, { date: dateText(locale, facts.endsOn) });
      case 'CASE_OVERDUE':
        return t(facts.kind, { number: String(facts.number), date: instantText(locale, facts.dueAt, timeZone) });
      case 'ACTION_OVERDUE':
        return t(facts.kind, { position: String(facts.position), number: String(facts.number), date: dateText(locale, facts.dueOn) });
      case 'REVIEW_OVERDUE':
        return t(facts.kind, { number: String(facts.number), date: dateText(locale, facts.reviewOn) });
      case 'IMPORT_BLOCKED':
        return t(facts.kind, { count: facts.invalid });
      case 'READINGS_QUARANTINED':
        return t(facts.kind, { count: facts.readings, date: instantText(locale, facts.lastAt, timeZone) });
    }
  };
}

/** Les faits, leur marque d'hypothèse ; pour un indicateur le lien vers son calcul, pour une action celui de son dossier. */
export function Facts({ facts, nodeId, active }: { facts: RuleFacts; nodeId?: string; active: Active }) {
  const t = useTranslations('Alerts');
  const text = useFactsText(active.timeZone);
  const cited = facts.kind === 'INDICATOR_BELOW_TARGET' ? facts : null;
  return (
    <p className="description">
      {text(facts)}
      {cited !== null && cited.assumption !== null && <> <Hypothesis /></>}
      {cited !== null && nodeId !== undefined && (
        <>
          {' '}
          <Link href={indicatorHref(cited.indicator, { from: cited.firstDay, to: cited.lastDay, node: nodeId })}>{t('openIndicator')}</Link>
        </>
      )}
      {facts.kind === 'ACTION_OVERDUE' && (
        <>
          {' '}
          <Link href={`/decision-cases/${facts.caseId}`}>{t('openCase')}</Link>
        </>
      )}
    </p>
  );
}

type Subject = AlertSummary['subject'];

/** L'équipement, le contrat ou le lieu en cause ; sa fiche s'ouvre quand elle existe. */
export function AlertSubject({ subject: { kind, id, label, place } }: { subject: Subject }) {
  const t = useTranslations('Alerts.subject');
  const name = <bdi>{label}</bdi>;
  return (
    <>
      {t(kind)}{' '}
      {kind === 'ASSET' ? <Link href={`/assets/${id}`}>{name}</Link> : kind === 'CONTRACT' ? <Link href={`/contracts/${id}`}>{name}</Link> : name}
      {kind !== 'NODE' && (
        <span className="muted">
          {' '}
          · <bdi>{place}</bdi>
        </span>
      )}
    </>
  );
}

const recordPages: Partial<Record<ExceptionsResponse['items'][number]['record']['type'], string>> = {
  DECISION_CASE: '/decision-cases',
  IMPORT_BATCH: '/imports',
};

/** L'enregistrement jugé, quand ce n'est pas déjà le sujet : un dossier, un lot importé. */
export function AlertRecordLink({ record }: { record: NonNullable<AlertSummary['record']> }) {
  const t = useTranslations('Alerts.record');
  const page = recordPages[record.type];
  if (page === undefined) return null;
  return (
    <>
      {t(record.type)}{' '}
      <Link href={`${page}/${record.id}`}>
        <bdi>{record.label}</bdi>
      </Link>
    </>
  );
}

export function WindowText({ window: { from, to } }: { window: AlertSummary['window'] }) {
  const t = useTranslations('Alerts');
  if (from === to) return <CalendarDate value={from} />;
  return to === null
    ? t.rich('since', { from: () => <CalendarDate value={from} /> })
    : t.rich('period', { from: () => <CalendarDate value={from} />, to: () => <CalendarDate value={to} /> });
}

/** Une personne ; celle qui a quitté l'organisation n'a plus de nom à montrer. */
export function Member({ one, none }: { one: AlertResponse['owner']; none: string }) {
  const t = useTranslations('Alerts');
  if (one === null) return <span className="reason">{none}</span>;
  return one.name === null ? <span className="muted">{t('formerMember')}</span> : <bdi>{one.name}</bdi>;
}

/** Le délai : aucun, reporté, à venir ou dépassé, toujours avec un mot. */
export function AlertDue({ alert, active }: { alert: AlertSummary; active: Active }) {
  const t = useTranslations('Alerts');
  if (alert.status === 'SNOOZED') {
    return t.rich('snoozedUntil', { date: () => <Instant value={alert.snoozedUntil} timeZone={active.timeZone} /> });
  }
  if (alert.dueAt === null) return <span className="muted">{t(alert.severity === 'INFO' ? 'noDue' : 'noPolicy')}</span>;
  return (
    <>
      <Instant value={alert.dueAt} timeZone={active.timeZone} />
      {alert.overdue && <span className="reason">{t('overdue')}</span>}
    </>
  );
}

/** Une alerte dans une liste : son fait, ce qu'elle vise, qui en répond et jusqu'à quand. */
export function AlertItem({ alert, active, note }: { alert: AlertSummary; active: Active; note?: string }) {
  const t = useTranslations('Alerts');
  const closed = alert.status === 'CLOSED';
  return (
    <li className={`tone-${domainTone[alert.domain]}`}>
      <div className="defect-head">
        <AlertSeverityBadge severity={alert.severity} />
        <AlertStatusBadge status={alert.status} />
        <span className="badge">{t(`domain.${alert.domain}`)}</span>
        {alert.clearedAt !== null && !closed && <span className="badge">{t('cleared')}</span>}
        {alert.uncheckedAt !== null && !closed && <span className="badge">{t('unchecked')}</span>}
        {alert.verdict !== null && !closed && <span className="badge">{t(`verdict.${alert.verdict}`)}</span>}
        {alert.mine && !closed && <span className="badge alert-mine">{t('mine')}</span>}
      </div>
      <h3>
        <Link href={`/alerts/${alert.id}`}>{t('numbered', { number: String(alert.number), name: t(`rule.${alert.ruleCode}.name`) })}</Link>
      </h3>
      {alert.facts !== null && <Facts facts={alert.facts} active={active} />}
      {alert.statement !== null && (
        <p className="description">
          <bdi>{alert.statement}</bdi>
        </p>
      )}
      <dl className="facts">
        <dt>{t('about')}</dt>
        <dd>
          <AlertSubject subject={alert.subject} />
        </dd>
        <dt>{t('owner')}</dt>
        <dd>
          <Member one={alert.owner} none={t('unowned')} />
        </dd>
        {closed ? (
          <>
            <dt>{t('ended')}</dt>
            <dd>
              {alert.outcome !== null && t(`outcome.${alert.outcome}`)}
              {alert.verdict !== null && <> · {t(`verdict.${alert.verdict}`)}</>}
            </dd>
          </>
        ) : (
          <>
            <dt>{t('dueAt')}</dt>
            <dd>
              <AlertDue alert={alert} active={active} />
            </dd>
          </>
        )}
        {alert.openCase !== null && (
          <>
            <dt>{t('case')}</dt>
            <dd>
              <Link href={`/decision-cases/${alert.openCase.id}`}>{t('caseNumber', { number: String(alert.openCase.number) })}</Link>
            </dd>
          </>
        )}
      </dl>
      {note !== undefined && <p className="hint">{note}</p>}
    </li>
  );
}

export function Pager({ page, truncated, onPage }: { page: number; truncated: boolean; onPage: (page: number) => void }) {
  const t = useTranslations('Alerts');
  if (page === 1 && !truncated) return null;
  return (
    <div className="filters">
      <button type="button" className="secondary" disabled={page <= 1} onClick={() => { onPage(page - 1); }}>
        {t('previousPage')}
      </button>
      <button type="button" className="secondary" disabled={!truncated} onClick={() => { onPage(page + 1); }}>
        {t('nextPage')}
      </button>
    </div>
  );
}
