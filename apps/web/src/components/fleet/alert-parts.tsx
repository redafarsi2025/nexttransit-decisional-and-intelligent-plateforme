'use client';
// Ce que partagent les écrans des alertes, des exceptions et des dossiers : la couleur d'un domaine, une gravité, les
// faits lus par une règle, et la fiche qu'ils visent. Les textes viennent des catalogues, par code de règle et de fait.
import type { AlertDomain, AlertResponse, AlertSeverity, AlertStatus, AlertSummary, ExceptionsResponse, RuleFacts } from '@nexttransit/contracts';
import { useLocale, useTranslations } from 'next-intl';
import { Link } from '../../i18n/navigation';
import type { Tone } from '../card';
import { Hypothesis } from './availability';
import { CalendarDate, dateText, decimalText, Instant, instantText, percentText, type Active } from './common';
import { listHref } from './expense-criteria';
import { indicatorHref } from './indicator-criteria';
import { useServiceAmount } from './service-parts';
import { useMeasure, useMeasurementUnits } from './inspection-parts';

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
export function useFactsText(timeZone: string): (facts: RuleFacts, measure: ReturnType<typeof useMeasure>) => string {
  const locale = useLocale();
  const t = useTranslations('Alerts.facts');
  const names = useTranslations('Indicators.name');
  const units = useTranslations('Indicators');
  const number = (value: string | null) => (value === null ? '' : decimalText(locale, value));
  const metersOf = (km: string | null, hours: string | null) => (km === null ? (hours === null ? 'NONE' : 'HOURS') : hours === null ? 'KM' : 'BOTH');
  const service = useServiceAmount();
  const days = useTranslations('Services');
  const yes = (value: boolean) => (value ? 'yes' : 'no');
  // Isolé : un montant se lit de gauche à droite, même dans une phrase arabe.
  const money = (value: string, currency: string) => `\u2066${decimalText(locale, value, 2)}\u00a0${currency}\u2069`;
  /** Un nom écrit par le client, dans sa langue. */
  const given = (value: string) => `\u2068${value}\u2069`;
  const litres = (value: string) => `\u2068${units('litres', { value: decimalText(locale, value) })}\u2069`;
  return (facts, measure) => {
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
      case 'USED_WHILE_STOPPED':
        return t(facts.kind, {
          date: instantText(locale, facts.stoppedAt, timeZone),
          fuel: facts.fuelEntries,
          last: facts.lastFuelOn === null ? '' : dateText(locale, facts.lastFuelOn),
          meter: metersOf(facts.advancedKm, facts.advancedHours),
          km: number(facts.advancedKm),
          hours: number(facts.advancedHours),
          marginKm: number(facts.marginKm),
          marginHours: number(facts.marginHours),
        });
      case 'USED_WITHOUT_FUEL':
        return t(facts.kind, {
          date: dateText(locale, facts.lastFuelOn),
          seen: dateText(locale, facts.seenOn),
          meter: metersOf(facts.usedKm, facts.usedHours),
          km: number(facts.usedKm),
          hours: number(facts.usedHours),
          limitKm: number(facts.limitKm),
          limitHours: number(facts.limitHours),
        });
      case 'REPAIR_WITHOUT_ORDER':
        return t(facts.kind, {
          nature: facts.nature,
          amount: money(facts.amount, facts.currency),
          date: dateText(locale, facts.spentOn),
          days: facts.nearbyDays,
        });
      case 'MEASUREMENT_AT_LIMIT': {
        const { point, position, unitCode, lowLimit, highLimit, validUntil } = facts;
        const limit = (value: string | null) => (value === null ? '' : measure(unitCode, value));
        return t(facts.kind, {
          point: given(position === null ? point : `${point} (${position})`),
          value: measure(unitCode, facts.value),
          date: dateText(locale, facts.measuredOn),
          side: highLimit === null ? 'LOW' : lowLimit === null ? 'HIGH' : 'BOTH',
          low: limit(lowLimit),
          high: limit(highLimit),
          until: validUntil === null ? 'NONE' : dateText(locale, validUntil),
        });
      }
      case 'FUEL_TO_EXPLAIN':
        return t(facts.kind, {
          litres: litres(facts.litres),
          limit: litres(facts.limitLitres),
          date: dateText(locale, facts.since),
          reference: `\u2068${units(`litresPerUse.${facts.meter}`, { value: decimalText(locale, facts.reference) })}\u2069`,
          margin: percentText(locale, facts.marginPercent),
          compared: facts.compared,
          notCompared: facts.notCompared,
          otherSites: facts.otherSites,
        });
      case 'FILL_OVER_TANK':
        return t(facts.kind, {
          asset: given(facts.asset),
          litres: litres(facts.litres),
          date: dateText(locale, facts.spentOn),
          tank: litres(facts.tankLitres),
        });
      case 'SERVICE_DUE': {
        const { criterion, remaining, dueOn } = facts;
        return t(facts.kind, {
          plan: given(facts.plan),
          state: facts.state,
          side: remaining === null ? 'DAYS' : remaining === '0' ? 'NOW' : remaining.startsWith('-') ? 'PAST' : 'LEFT',
          due: dueOn === null ? '' : dateText(locale, dueOn),
          amount: remaining === null ? '' : service(criterion, remaining.replace('-', '')),
          notice: service(criterion, facts.notice),
          tolerance: service(criterion, facts.tolerance),
          last: dateText(locale, facts.lastDoneOn),
          order: facts.order === null ? 'NONE' : String(facts.order),
        });
      }
      case 'COST_ABOVE_GROUP':
        return t(facts.kind, {
          amount: money(facts.amount, facts.currency),
          median: money(facts.median, facts.currency),
          from: dateText(locale, facts.firstDay),
          to: dateText(locale, facts.lastDay),
          compared: facts.compared,
          without: facts.without,
          class: given(facts.className),
          multiple: number(facts.costMultiple),
        });
      case 'SAME_SYSTEM_REPAIRED':
        return t(facts.kind, {
          system: facts.system[locale],
          repairs: facts.repairs,
          from: dateText(locale, facts.firstOn),
          to: dateText(locale, facts.lastOn),
          limit: facts.repairCount,
          days: facts.windowDays,
        });
      case 'STOPPED_TOO_LONG':
        return t(facts.kind, {
          date: instantText(locale, facts.stoppedAt, timeZone),
          tooLong: yes(facts.tooLong),
          stopped: facts.stoppedDays ?? 0,
          withoutOrder: yes(facts.withoutOrder),
          orderDays: facts.withoutOrderDays ?? 0,
        });
      case 'DOCUMENT_ENDING':
        return t(facts.kind, {
          document: given(facts.document),
          expired: yes(facts.expired),
          until: dateText(locale, facts.until),
          notice: facts.noticeDays === null ? 'NONE' : days('days', { count: facts.noticeDays }),
        });
      case 'CASE_WITHOUT_DECIDER':
        return t(facts.kind, { number: String(facts.number), date: instantText(locale, facts.dueAt, timeZone) });
    }
  };
}

type Subject = AlertSummary['subject'];

/** Les dépenses que citent les faits, sur la fiche de l'équipement : la preuve s'ouvre en un geste. */
function citedExpenses(facts: RuleFacts, subject: Subject): { text: 'openFuel' | 'openExpense'; href: string } | null {
  if (subject.kind !== 'ASSET') return null;
  if (facts.kind === 'USED_WHILE_STOPPED' && facts.firstFuelOn !== null && facts.lastFuelOn !== null) {
    return { text: 'openFuel', href: listHref({ asset: subject.id, from: facts.firstFuelOn, to: facts.lastFuelOn }) };
  }
  if (facts.kind === 'REPAIR_WITHOUT_ORDER') {
    return { text: 'openExpense', href: listHref({ asset: subject.id, from: facts.spentOn, to: facts.spentOn }) };
  }
  return null;
}

/** La preuve d'une limite atteinte : les inspections de l'équipement, ou ses litres, que l'atelier lit sans les montants. */
function limitProof(facts: RuleFacts, subject: Subject): { text: 'openInspections' | 'openConsumption'; href: string } | null {
  if (facts.kind === 'FILL_OVER_TANK') return { text: 'openConsumption', href: `/fuel/${facts.assetId}` };
  if (subject.kind !== 'ASSET') return null;
  if (facts.kind === 'FUEL_TO_EXPLAIN') return { text: 'openConsumption', href: `/fuel/${subject.id}` };
  return facts.kind === 'MEASUREMENT_AT_LIMIT' ? { text: 'openInspections', href: `/assets/${subject.id}?view=care` } : null;
}

/** La preuve d'une règle CAE, sur la fiche de l'équipement ou dans ses dépenses. */
function assetProof(facts: RuleFacts, subject: Subject) {
  if (subject.kind !== 'ASSET') return null;
  const on = (view: string) => `/assets/${subject.id}?view=${view}`;
  switch (facts.kind) {
    case 'SERVICE_DUE':
      return { text: 'openServices', href: on('care') } as const;
    case 'COST_ABOVE_GROUP':
      return { text: 'openExpenses', href: listHref({ asset: subject.id, from: facts.firstDay, to: facts.lastDay }) } as const;
    case 'SAME_SYSTEM_REPAIRED':
      return { text: 'openOrders', href: on('orders') } as const;
    case 'STOPPED_TOO_LONG':
      return { text: 'openState', href: on('state') } as const;
    case 'DOCUMENT_ENDING':
      return { text: 'openDocuments', href: on('custody') } as const;
    case 'READINGS_QUARANTINED':
      return { text: 'openReadings', href: on('readings') } as const;
    default:
      return null;
  }
}

/** Les faits, leur marque d'hypothèse ou de doute, et le lien vers leur preuve : le calcul d'un indicateur, les dépenses citées, ou le dossier d'une action. */
export function Facts({ facts, subject, active }: { facts: RuleFacts; subject?: Subject; active: Active }) {
  const t = useTranslations('Alerts');
  const text = useFactsText(active.timeZone);
  const measure = useMeasure(useMeasurementUnits(facts.kind === 'MEASUREMENT_AT_LIMIT'));
  const cited = facts.kind === 'INDICATOR_BELOW_TARGET' ? facts : null;
  const proof = subject === undefined ? null : (citedExpenses(facts, subject) ?? limitProof(facts, subject) ?? assetProof(facts, subject));
  const doubt = 'doubt' in facts ? facts.doubt : null;
  return (
    <p className="description">
      {text(facts, measure)}
      {cited !== null && cited.assumption !== null && <> <Hypothesis /></>}
      {cited !== null && subject !== undefined && (
        <>
          {' '}
          <Link href={indicatorHref(cited.indicator, { from: cited.firstDay, to: cited.lastDay, node: subject.nodeId })}>{t('openIndicator')}</Link>
        </>
      )}
      {doubt !== null && (
        <span className="sub">
          <span className="badge">{t('reducedReliability')}</span> {t(`doubt.${doubt}`)}
        </span>
      )}
      {proof !== null && (
        <>
          {' '}
          <Link href={proof.href}>{t(proof.text)}</Link>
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
      <dl className="facts facts-wide">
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
