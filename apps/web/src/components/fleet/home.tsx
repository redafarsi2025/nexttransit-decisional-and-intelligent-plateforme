'use client';
// Accueil de chaque personne, première partie (§31.5, §31.7, §31.8 ; mission 3.29) : d'abord ce qui attend un geste d'elle,
// dans son périmètre. Chaque nombre s'ouvre sur ses lignes. Une carte vide ne prend pas de place, mais elle se dit ; ce que
// l'accueil ne peut pas vérifier se dit aussi : l'absence d'alerte n'est jamais présentée comme une bonne nouvelle.
import { listLimits, type HomeCard, type HomeCardOf, type HomeChangeEventType, type HomeResponse, type HomeStep } from '@nexttransit/contracts';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Link } from '../../i18n/navigation';
import { card, type Tone } from '../card';
import { AlertSeverityBadge } from './alert-parts';
import { SeverityBadge } from './asset-maintenance';
import { CalendarDate, Failed, Instant, Loading, PageHead, useActive, useLoad, type Active } from './common';
import { HighlightedFigure } from './indicators';
import { DueText, StateBadge } from './service-parts';
import { WorkOrderStatusBadge } from './work-orders';

type Kind = HomeCard['kind'];

/** La couleur du sujet et la page où tout se lit. */
const places: Record<Kind, { tone: Tone; href: string }> = {
  CASES: { tone: 'decision', href: '/decision-cases' },
  FOLLOW_UP: { tone: 'time', href: '/decision-cases/follow-up?show=waiting' },
  ALERTS: { tone: 'evidence', href: '/alerts?scope=waiting' },
  ORDERS: { tone: 'workshop', href: '/work-orders' },
  DEFECTS: { tone: 'workshop', href: '/work-orders?view=triage' },
  SETTLE: { tone: 'decision', href: '/field?view=settle' },
  SERVICES: { tone: 'time', href: '/preventive?show=waiting' },
  STOPPED: { tone: 'time', href: '/work-orders?view=stopped' },
  FIGURES: { tone: 'evidence', href: '/indicators' },
};

const steps: Record<HomeStep, string> = {
  ORGANIZATION: '/assets/settings',
  ASSETS: '/imports',
  READINGS: '/field',
  PLAN: '/preventive/plans',
  DEFECT: '/field',
};

/** Les nombres d'une carte, chacun avec la liste filtrée qui le compte. `part` : ne s'ajoute pas au total des lignes. */
function countsOf(one: HomeCard) {
  switch (one.kind) {
    case 'CASES':
      return [
        { name: 'toDecide', count: one.toDecide, href: '/decision-cases?show=decide' },
        { name: 'toPrepare', count: one.toPrepare, href: '/decision-cases?show=prepare' },
      ] as const;
    case 'FOLLOW_UP':
      return [
        { name: 'actions', count: one.actions, href: '/decision-cases/follow-up?show=waiting&view=actions' },
        { name: 'reviews', count: one.reviews, href: '/decision-cases/follow-up?show=waiting&view=reviews' },
      ] as const;
    case 'ALERTS':
      return [
        { name: 'alerts', count: one.waiting, href: '/alerts?scope=waiting' },
        { name: 'critical', count: one.critical, href: '/alerts?scope=waiting&severity=CRITICAL', part: true },
      ] as const;
    case 'ORDERS':
      return [
        { name: 'release', count: one.release, href: '/work-orders?show=release' },
        { name: 'approve', count: one.approve, href: '/work-orders?show=approve' },
        { name: 'work', count: one.work, href: '/work-orders?show=work' },
        { name: 'stopped', count: one.stopped, href: '/work-orders?view=stopped', part: true },
      ] as const;
    case 'DEFECTS':
      return [
        { name: 'toTriage', count: one.toTriage, href: '/work-orders?view=triage&defects=triage' },
        { name: 'toOrder', count: one.toOrder, href: '/work-orders?view=triage&defects=order' },
      ] as const;
    case 'SETTLE':
      return [{ name: 'toSettle', count: one.toSettle, href: '/field?view=settle' }] as const;
    case 'SERVICES':
      return [
        { name: 'services', count: one.waiting, href: '/preventive?show=waiting' },
        { name: 'overdue', count: one.overdue, href: '/preventive?show=waiting&state=OVERDUE', part: true },
      ] as const;
    case 'STOPPED':
      return [{ name: 'stopped', count: one.stopped, href: '/work-orders?view=stopped' }] as const;
    case 'FIGURES':
      return [];
  }
}
/** Un équipement à l'arrêt garde la carte des ordres, même sans aucun ordre : rien ne dit alors que tout est vérifié. */
const waits = (one: HomeCard) => one.kind === 'FIGURES' || countsOf(one).some(({ count }) => count > 0);
const totalOf = (one: HomeCard) => countsOf(one).reduce((sum, counted) => sum + ('part' in counted ? 0 : counted.count), 0);

/** Ce qui empêche une carte de tout dire : sans ces phrases, « rien » se lirait « tout va bien ». */
function gapsOf(one: HomeCard) {
  if (one.kind === 'ALERTS') {
    if (one.activeRules === 0) return [{ name: 'noRule', count: 0, href: '/alerts/rules' }] as const;
    return [
      { name: 'unchecked', count: one.unchecked, href: '/alerts/rules' } as const,
      { name: one.unjudged === null ? 'unjudgedHidden' : 'unjudged', count: one.unjudged ?? 1, href: '/exceptions' } as const,
    ].filter(({ count }) => count > 0);
  }
  if (one.kind === 'SERVICES') {
    if (one.plans === 0) return [{ name: 'noPlan', count: 0, href: '/preventive/plans' }] as const;
    return [
      { name: 'unsure', count: one.unsure, href: '/preventive' } as const,
      { name: 'withoutPlan', count: one.assetsWithoutPlan, href: '/preventive/plans' } as const,
    ].filter(({ count }) => count > 0);
  }
  return [];
}


/** Le fil ne montre que les sources explicitement couvertes par l'API. */
function ProcessChain({ active }: { active: Active }) {
  const t = useTranslations('Overview.pilotage');
  const held = new Set(active.permissions);
  const steps = [
    { key: 'data', href: '/assets', allowed: held.has('asset.read') },
    { key: 'evidence', href: '/documents', allowed: held.has('asset.read') },
    {
      key: 'signals',
      href: '/signals',
      allowed: held.has('alert.read') || (held.has('asset.read') && (held.has('defect.triage') || held.has('work_order.propose'))),
    },
    { key: 'decisions', href: '/decision-cases', allowed: held.has('decision_case.read') },
    { key: 'actions', href: '/work-orders', allowed: held.has('asset.read') },
    { key: 'results', href: '/decision-cases/follow-up', allowed: held.has('decision_case.read') },
  ] as const;
  return (
    <nav aria-label={t('chainTitle')}>
      <ol className="pilotage-chain">
        {steps.map(({ key, href, allowed }, index) => (
          <li key={key}>
            {allowed ? (
              <Link href={href}>
                <span className="pilotage-chain__index">{String(index + 1).padStart(2, '0')}</span>
                <span>{t(`chain.${key}`)}</span>
              </Link>
            ) : (
              <span className="pilotage-chain__unavailable" aria-disabled="true">
                <span className="pilotage-chain__index">{String(index + 1).padStart(2, '0')}</span>
                <span>{t(`chain.${key}`)}</span>
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

function changeHref(eventType: HomeChangeEventType, id: string): string {
  switch (eventType) {
    case 'AssetCreated':
    case 'AssetImported':
    case 'AssetLifecycleChanged':
      return `/assets/${id}?view=state`;
    case 'WorkOrderProposed':
    case 'WorkOrderApproved':
    case 'WorkStarted':
    case 'WorkPaused':
    case 'WorkSubmittedForVerification':
    case 'WorkOrderCancelled':
    case 'WorkOrderClosed':
    case 'VehicleReleased':
      return `/work-orders/${id}`;
    case 'DecisionCaseOpened':
    case 'DecisionApproved':
    case 'ActionValidated':
    case 'OutcomeRecorded':
      return `/decision-cases/${id}?view=follow`;
  }
  const unreachable: never = eventType;
  return unreachable;
}

function changeLabel(eventType: HomeChangeEventType, t: ReturnType<typeof useTranslations<'Overview.pilotage'>>): string {
  switch (eventType) {
    case 'AssetCreated': return t('change.AssetCreated');
    case 'AssetImported': return t('change.AssetImported');
    case 'AssetLifecycleChanged': return t('change.AssetLifecycleChanged');
    case 'WorkOrderProposed': return t('change.WorkOrderProposed');
    case 'WorkOrderApproved': return t('change.WorkOrderApproved');
    case 'WorkStarted': return t('change.WorkStarted');
    case 'WorkPaused': return t('change.WorkPaused');
    case 'WorkSubmittedForVerification': return t('change.WorkSubmittedForVerification');
    case 'WorkOrderCancelled': return t('change.WorkOrderCancelled');
    case 'WorkOrderClosed': return t('change.WorkOrderClosed');
    case 'VehicleReleased': return t('change.VehicleReleased');
    case 'DecisionCaseOpened': return t('change.DecisionCaseOpened');
    case 'DecisionApproved': return t('change.DecisionApproved');
    case 'ActionValidated': return t('change.ActionValidated');
    case 'OutcomeRecorded': return t('change.OutcomeRecorded');
  }
  const unreachable: never = eventType;
  return unreachable;
}

function PilotageChanges({ data, active }: { data: HomeResponse['pilotage']; active: Active }) {
  const t = useTranslations('Overview.pilotage');
  const sourceNames = data.coveredSources.map((source) => {
    switch (source) {
      case 'ASSETS': return t('source.assets');
      case 'WORK_ORDERS': return t('source.workOrders');
      case 'DECISIONS': return t('source.decisions');
    }
  });
  return (
    <section {...card('evidence')} data-wide aria-labelledby="home-pilotage-changes">
      <h2 id="home-pilotage-changes">{t('changesTitle')}</h2>
      <p className="hint">{t('changesLead')} <Instant value={data.changesFrom} timeZone={active.timeZone} /></p>
      {sourceNames.length > 0 && <p className="hint">{t('coverage', { sources: sourceNames.join(' · ') })}</p>}
      {sourceNames.length === 0 ? (
        <p className="muted">{t('noReadableSource')}</p>
      ) : data.changes.length === 0 ? (
        <p className="muted">{t('noChanges')}</p>
      ) : (
        <ul className="home-lines">
          {data.changes.map((one, index) => (
            <li key={`${one.eventType} ${one.id} ${one.recordedAt} ${String(index)}`}>
              <Link href={changeHref(one.eventType, one.id)}>{changeLabel(one.eventType, t)} · <bdi>{one.subject}</bdi></Link>
              <span className="sub"><Instant value={one.recordedAt} timeZone={active.timeZone} /></span>
            </li>
          ))}
        </ul>
      )}
      {data.changesTruncated && <p className="hint">{t('truncated', { count: listLimits.homeLines })}</p>}
    </section>
  );
}

function PilotageOutcomes({ data, active }: { data: HomeResponse['pilotage']; active: Active }) {
  const t = useTranslations('Overview.pilotage');
  if (!data.outcomesVisible) return null;
  const resultText = (result: HomeResponse['pilotage']['outcomes'][number]['result']) => {
    switch (result) {
      case 'CONFIRMED': return t('result.confirmed');
      case 'NOT_CONFIRMED': return t('result.notConfirmed');
      case 'NOT_MEASURABLE': return t('result.notMeasurable');
    }
  };
  return (
    <section {...card('decision')} data-wide aria-labelledby="home-pilotage-outcomes">
      <h2 id="home-pilotage-outcomes">{t('outcomesTitle')}</h2>
      <p className="hint">{t('outcomesLead')}</p>
      {data.outcomes.length === 0 ? (
        <p className="muted">{t('noOutcomes')}</p>
      ) : (
        <ul className="home-lines">
          {data.outcomes.map((one) => (
            <li key={one.caseId}>
              <Link href={`/decision-cases/${one.caseId}?view=follow`}>{t('caseNumber', { number: one.number })}</Link>
              {' · '}
              <span className="badge">{resultText(one.result)}</span>
              <span className="sub"><Instant value={one.reviewedAt} timeZone={active.timeZone} /></span>
            </li>
          ))}
        </ul>
      )}
      {data.outcomesTruncated && <p className="hint">{t('truncated', { count: listLimits.homeLines })}</p>}
      <p><Link href="/decision-cases/follow-up">{t('allOutcomes')}</Link></p>
    </section>
  );
}

export function Home() {
  const t = useTranslations('Overview');
  const { active, failure } = useActive();
  const { data, failure: loadFailure, reload } = useLoad<HomeResponse>(active ? '/home' : null);
  const problem = failure ?? loadFailure;
  if (problem) return <Failed failure={problem} />;
  if (!active || !data) return <Loading />;
  const recordsFirst = data.question === 'REPORT' || data.question === 'REPAIR';
  return (
    <div className="stack">
      <PageHead title={t(`question.${data.question}`)} lead={<Scope data={data} active={active} />}>
        {data.canRecord && (
          <Link className={recordsFirst ? 'button' : 'button secondary'} href="/field">
            {t('record')}
          </Link>
        )}
        <button type="button" className="secondary" onClick={() => { void reload(); }}>
          {t('refresh')}
        </button>
      </PageHead>
      <ProcessChain active={active} />
      <Triage triage={data.triage} />
      {data.start && <Start steps={data.start} empty={data.cards.filter((one) => !waits(one))} />}
      <h2 className="home-section-title">{t('pilotage.pendingTitle')}</h2>
      <Cards data={data} active={active} />
      <PilotageChanges data={data.pilotage} active={active} />
      <PilotageOutcomes data={data.pilotage} active={active} />
    </div>
  );
}

/** Où, quand, et de quand datent ces lignes (§31.8). */
function Scope({ data: { scope, readAt }, active }: { data: HomeResponse; active: Active }) {
  const t = useTranslations('Overview');
  return (
    <>
      {scope.places.length === 0 ? (
        t('scope.none')
      ) : (
        <>
          {t('scope.label')}{' '}
          {scope.places.map((place, index) => (
            <span key={`${String(index)} ${place}`}>
              {index > 0 && ' · '}
              <bdi>{place}</bdi>
            </span>
          ))}
          {scope.more > 0 && <> {t('scope.more', { count: scope.more })}</>}
        </>
      )}
      {'. '}
      {t.rich('scope.readAt', { date: () => <Instant value={readAt} timeZone={active.timeZone} /> })}
    </>
  );
}

/** Trop d'alertes critiques pour le budget que le client a donné (S-19) : la même phrase qu'à la page des alertes. */
function Triage({ triage }: { triage: HomeResponse['triage'] }) {
  const t = useTranslations('Alerts');
  return triage.map(({ place, critical, budget }, index) => (
    <p key={`${String(index)} ${place}`} className="warning" role="status">
      <strong>{t('triage')}</strong> {t.rich('triageText', { place: () => <bdi>{place}</bdi>, critical, budget })}{' '}
      <Link href="/alerts?severity=CRITICAL">{t('title')}</Link>
    </p>
  ));
}

/** Le parcours d'un nouveau client (§31.7) : un pas mis en avant, les autres dans l'ordre. */
function Start({ steps: path, empty }: { steps: NonNullable<HomeResponse['start']>; empty: HomeCard[] }) {
  const t = useTranslations('Overview.start');
  /** Une fois l'installation commencée, ce qui manque encore se dit ici : ces cartes vides n'apparaissent pas. */
  const gaps = path.some(({ done }) => done) ? empty.filter((one) => gapsOf(one).length > 0) : [];
  const next = path.find(({ done }) => !done)?.step;
  return (
    <section {...card('organization')} aria-labelledby="home-start">
      <h2 id="home-start">{t('title')}</h2>
      <p className="hint">{t('lead')}</p>
      <ol className="home-lines">
        {path.map(({ step, done }) => (
          <li key={step} aria-current={step === next ? 'step' : undefined}>
            <span className="badges">
              <span className={done ? 'badge active' : 'badge'}>{t(done ? 'done' : step === next ? 'now' : 'later')}</span>
            </span>
            {done ? t(`step.${step}`) : <Link href={steps[step]}>{t(`step.${step}`)}</Link>}
            <span className="sub">{t(`why.${step}`)}</span>
          </li>
        ))}
      </ol>
      <p className="hint">{t('partial')}</p>
      {gaps.map((one) => (
        <Gaps key={one.kind} one={one} />
      ))}
    </section>
  );
}

function Cards({ data: { cards, start }, active }: { data: HomeResponse; active: Active }) {
  const t = useTranslations('Overview');
  // Huit cartes au plus, le parcours compris ; les chiffres, en dernier, cèdent leur place.
  const shown = cards.filter(waits).slice(0, listLimits.homeCards - (start === null ? 0 : 1));
  const empty = cards.filter((one) => !waits(one));
  const checked = empty.filter((one) => gapsOf(one).length === 0);
  const unsure = empty.filter((one) => gapsOf(one).length > 0);
  if (cards.length === 0) {
    return (
      <div className="empty">
        <p>{t('noCard')}</p>
      </div>
    );
  }
  return (
    <div className="home-cards">
      {shown.map((one) =>
        one.kind === 'FIGURES' ? (
          <Figures key={one.kind} codes={one.codes} active={active} />
        ) : (
          <section key={one.kind} {...card(places[one.kind].tone)} aria-labelledby={`home-${one.kind}`}>
            <h2 id={`home-${one.kind}`}>{t(`card.${one.kind}`)}</h2>
            <Counts one={one} />
            {one.lines.length > 0 && (
              <ul className="home-lines">
                <Lines one={one} active={active} />
              </ul>
            )}
            <Gaps one={one} />
            {totalOf(one) > one.lines.length && (
              <p>
                <Link href={places[one.kind].href}>{t('seeAll', { count: totalOf(one) })}</Link>
              </p>
            )}
          </section>
        ),
      )}
      {/* Pendant l'installation, « rien ne vous attend » ne voudrait encore rien dire : le parcours le dit à la place. */}
      {start === null && unsure.length > 0 && (
        <section {...card('evidence')} data-wide aria-labelledby="home-gaps">
          <h2 id="home-gaps">{t('gaps')}</h2>
          {unsure.map((one) => (
            <Gaps key={one.kind} one={one} />
          ))}
        </section>
      )}
      {start === null && checked.length > 0 && (
        <section {...card('evidence')} data-wide aria-labelledby="home-checked">
          <h2 id="home-checked">{t('checked')}</h2>
          <p className="hint">{t('checkedHint')}</p>
          <ul className="home-checked">
            {checked.map((one) => (
              <li key={one.kind}>
                <Link href={places[one.kind].href}>{t(`card.${one.kind}`)}</Link>
                {one.kind === 'ALERTS' && one.checkedAt !== null && (
                  <span className="sub">{t.rich('rulesChecked', { count: one.activeRules, date: () => <Instant value={one.checkedAt} timeZone={active.timeZone} /> })}</span>
                )}
                {one.kind === 'STOPPED' && <span className="sub">{t('stoppedHint')}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Counts({ one }: { one: HomeCard }) {
  const t = useTranslations('Overview.count');
  return (
    <p className="home-counts">
      {countsOf(one)
        .filter(({ count }) => count > 0)
        .map(({ name, count, href }) => (
          <Link key={name} href={href}>
            {t.rich(name, { count, n: (text) => <strong className="number">{text}</strong> })}
          </Link>
        ))}
    </p>
  );
}

function Gaps({ one }: { one: HomeCard }) {
  const t = useTranslations('Overview.gap');
  return gapsOf(one).map(({ name, count, href }) => (
    <p key={name} className="warning">
      {t(name, { count })} <Link href={href}>{t('open')}</Link>
    </p>
  ));
}

function Figures({ codes, active }: { codes: HomeCardOf<'FIGURES'>['codes']; active: Active }) {
  const t = useTranslations('Overview');
  return (
    <section {...card('evidence')} data-wide aria-labelledby="home-FIGURES">
      <h2 id="home-FIGURES">{t('card.FIGURES')}</h2>
      <dl className="tiles">
        {codes.map((code) => (
          <HighlightedFigure key={code} code={code} active={active} />
        ))}
      </dl>
    </section>
  );
}

// ————— Lignes —————

/** L'équipement d'une ligne, ouvert sur l'onglet qui parle du sujet. */
function Asset({ asset: { id, internalCode, siteName }, view }: { asset: { id: string; internalCode: string; siteName: string }; view: 'state' | 'care' }) {
  return (
    <>
      <Link href={`/assets/${id}?view=${view}`}>
        <bdi>{internalCode}</bdi>
      </Link>{' '}
      <span className="muted">
        · <bdi>{siteName}</bdi>
      </span>
    </>
  );
}

function Line({ badges, title, text, children }: { badges?: ReactNode; title: ReactNode; text?: string; children?: ReactNode }) {
  return (
    <li>
      {badges && <span className="badges">{badges}</span>}
      {title}
      {text !== undefined && (
        <span className="home-text">
          <bdi>{text}</bdi>
        </span>
      )}
      {children}
    </li>
  );
}

function Lines({ one, active: { timeZone } }: { one: Exclude<HomeCard, { kind: 'FIGURES' }>; active: Active }) {
  const t = useTranslations('Overview.line');
  const cases = useTranslations('Decision.cases');
  const orders = useTranslations('Maintenance.workOrders');
  const m = useTranslations('Maintenance');
  const rules = useTranslations('Alerts.rule');
  const at = (value: string) => () => <Instant value={value} timeZone={timeZone} />;
  const stopped = (since: string | null) => since !== null && <span className="reason">{t.rich('stoppedSince', { date: at(since) })}</span>;
  switch (one.kind) {
    case 'CASES':
      return one.lines.map(({ id, number, question, subject, dueAt, late, prepared }) => (
        <Line key={id} title={<><Link href={`/decision-cases/${id}`}>{cases('number', { number })}</Link> <span className="muted">· <bdi>{subject}</bdi></span></>} text={question}>
          <span className="sub">{t.rich('before', { date: at(dueAt) })}</span>
          {late && <span className="reason">{t('late')}</span>}
          {prepared && <span className="reason">{t('prepared')}</span>}
        </Line>
      ));
    case 'FOLLOW_UP':
      return one.lines.map(({ kind, caseId, number, text, subject, dueOn, overdue }, index) => (
        <Line key={`${kind} ${caseId} ${String(index)}`} badges={<span className="badge">{t(kind)}</span>} title={<><Link href={`/decision-cases/${caseId}?view=follow`}>{cases('number', { number })}</Link> <span className="muted">· <bdi>{subject}</bdi></span></>} text={text}>
          <span className="sub">{t.rich('on', { date: () => <CalendarDate value={dueOn} /> })}</span>
          {overdue && <span className="reason">{t('late')}</span>}
        </Line>
      ));
    case 'ALERTS':
      return one.lines.map(({ id, ruleCode, severity, subject, place, statement, dueAt, overdue, mine }) => (
        <Line key={id} badges={<><AlertSeverityBadge severity={severity} />{!mine && <span className="badge">{t('unowned')}</span>}</>} title={<Link href={`/alerts/${id}`}>{rules(`${ruleCode}.name`)}</Link>} {...(statement !== null && { text: statement })}>
          <span className="sub">
            <bdi>{subject}</bdi>
            {place !== subject && <> · <bdi>{place}</bdi></>}
            {dueAt !== null && <> · {t.rich('before', { date: at(dueAt) })}</>}
          </span>
          {overdue && <span className="reason">{t('late')}</span>}
        </Line>
      ));
    case 'ORDERS':
      return one.lines.map(({ id, number, asset, description, status, severity, stoppedSince, worked }) => (
        <Line key={id} badges={<>{severity !== null && <SeverityBadge severity={severity} />}<WorkOrderStatusBadge status={status} /></>} title={<><Link href={`/work-orders/${id}`}>{orders('number', { number })}</Link> <span className="muted">· <bdi>{asset.internalCode}</bdi> · <bdi>{asset.siteName}</bdi></span></>} text={description}>
          {stopped(stoppedSince)}
          {worked && status === 'TO_VERIFY' && <span className="reason">{t('worked')}</span>}
        </Line>
      ));
    case 'DEFECTS':
      return one.lines.map(({ id, waits: gesture, asset, severity, description, observedAt, stoppedSince }) => (
        <Line key={id} badges={<><SeverityBadge severity={severity} /><span className="badge">{t(gesture)}</span></>} title={<Asset asset={asset} view="state" />} text={description}>
          <span className="sub">{t.rich('observed', { date: at(observedAt) })}</span>
          {stopped(stoppedSince)}
        </Line>
      ));
    case 'SETTLE':
      return one.lines.map(({ kind, id, assetId, assetCode, since }) => (
        <Line key={id} title={<Link href={`/assets/${assetId}?view=state`}><bdi>{assetCode}</bdi></Link>}>
          <span className="home-text">{t(kind)}</span>
          <span className="sub">{t.rich('since', { date: at(since) })}</span>
        </Line>
      ));
    case 'SERVICES':
      return one.lines.map((due) => (
        <Line key={`${due.asset.id} ${due.plan.id}`} badges={<StateBadge state={due.state} />} title={<Asset asset={due.asset} view="care" />} text={due.plan.name}>
          <span className="sub">
            <DueText due={due} />
          </span>
        </Line>
      ));
    case 'STOPPED':
      return one.lines.map(({ id, asset, cause, planned, startedAt, plannedEndAt, late }) => (
        <Line key={id} badges={<span className="badge">{m(`cause.${cause}`)}</span>} title={<Asset asset={asset} view="state" />}>
          <span className="sub">
            {m(planned ? 'downtime.planned' : 'downtime.unplanned')} · {t.rich('since', { date: at(startedAt) })}
          </span>
          {late && plannedEndAt !== null && <span className="reason">{t.rich('endPassed', { date: at(plannedEndAt) })}</span>}
        </Line>
      ));
  }
}
