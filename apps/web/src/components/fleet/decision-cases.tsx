'use client';
// Dossiers et décisions (§14.9, §14.10, §14.13) : l'ouverture sur la fiche d'un actif ou d'un contrat, la liste des dossiers, et la
// fiche d'un dossier avec ses preuves, ses options, sa soumission et sa décision. Les droits affichés ne sont qu'une
// aide : l'API et la base décident.
import {
  earliestDay,
  textLimits,
  decisionCaseShows,
  decisionStrengths,
  isPerUse,
  lineUnitOf,
  type AlertResponse,
  type ContractResponse,
  type DecisionCaseCreatedResponse,
  type DecisionCaseMoveCode,
  type DecisionCaseResponse,
  type DecisionCasesResponse,
  type DecisionCaseStatusCode,
  type DecisionOptionKindCode,
  type DecisionStrengthCode,
  type DefectsResponse,
  type DowntimesResponse,
  type EvidenceReliabilityCode,
  type IndicatorMeter,
  type IndicatorsResponse,
  type OptionCourseCode,
} from '@nexttransit/contracts';
import { useLocale, useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { Link } from '../../i18n/navigation';
import { card } from '../card';
import { AlertSeverityBadge, AlertStatusBadge, Facts, WindowText } from './alert-parts';
import { Done, SeverityBadge, Submit, useSubmit } from './asset-maintenance';
import {
  askedOf,
  CalendarDate,
  dateText,
  Failed,
  Instant,
  instantText,
  Labeled,
  Loading,
  Money,
  nowIn,
  PageHead,
  RefusalText,
  useActive,
  useLoad,
  type Active,
  type Asked,
} from './common';
import { AttachmentsCard } from './attachments';
import { Hypothesis } from './availability';
import { ActionFields, BaselineText, CaseFollowUp, DecisionLinks, emptyAction, limitOn, tomorrowIn } from './decision-follow-up';
import { CostFields, costsOf, draftOf, emptyCosts, OptionsCompared, useOptionName } from './option-costs';
import { IndicatorGaps, IndicatorMarks, IndicatorOutcome, IndicatorPeriod } from './indicators';
import { ShortList, View, Views } from './views';
import { DecisionJourney } from './decision-journey';

type Detail = DecisionCaseResponse;
type Evidence = Detail['evidence'][number];
type Option = Detail['options'][number];
type Defect = DefectsResponse['items'][number];

const pending: DecisionCaseStatusCode[] = ['OPEN', 'PREPARED', 'ABSTAINED'];

function StatusBadge({ status }: { status: DecisionCaseStatusCode }) {
  const d = useTranslations('Decision');
  return <span className={`badge case-${status.toLowerCase()}`}>{d(`status.${status}`)}</span>;
}

/** L'échéance ; dépassée sur un dossier en cours, elle se dit avec un mot, pas seulement une couleur. */
function Due({ dueAt, status, active }: { dueAt: string; status: DecisionCaseStatusCode; active: Active }) {
  const t = useTranslations('Decision.cases');
  const late = pending.includes(status) && Date.parse(dueAt) < Date.now();
  return (
    <>
      <Instant value={dueAt} timeZone={active.timeZone} />
      {late && <span className="reason">{t('late')}</span>}
    </>
  );
}

/** Ce que vise un dossier : un actif, un contrat ou un chantier, ou un autre sujet. */
function Subject({ one: { assetId, assetCode, contract } }: { one: Pick<Detail, 'assetId' | 'assetCode' | 'contract'> }) {
  const d = useTranslations('Decision');
  const c = useTranslations('Contracts.kind');
  if (assetId !== null) {
    return (
      <Link href={`/assets/${assetId}`}>
        <bdi>{assetCode}</bdi>
      </Link>
    );
  }
  if (contract === null) return <span className="muted">{d('noAsset')}</span>;
  return (
    <>
      {c(contract.kind)}{' '}
      <Link href={`/contracts/${contract.id}`}>
        <bdi>{contract.code}</bdi>
      </Link>
    </>
  );
}

function CasesTable({ list, active, withSubject }: { list: DecisionCasesResponse; active: Active; withSubject: boolean }) {
  const t = useTranslations('Decision.cases');
  return (
    <>
      <ShortList items={list.items} cut={list.truncated} text={({ number, question, assetCode }) => [String(number), question, assetCode]}>
        {(shown) => (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">{t('case')}</th>
                  {withSubject && <th scope="col">{t('subject')}</th>}
                  <th scope="col">{t('status')}</th>
                  <th scope="col">{t('dueAt')}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((one) => (
                  <tr key={one.id}>
                    <td>
                      <Link href={`/decision-cases/${one.id}`}>{t('number', { number: one.number })}</Link>
                      <p className="hint">
                        <bdi>{one.question}</bdi>
                      </p>
                    </td>
                    {withSubject && (
                      <td>
                        <Subject one={one} />
                      </td>
                    )}
                    <td>
                      <StatusBadge status={one.status} />
                    </td>
                    <td>
                      <Due dueAt={one.dueAt} status={one.status} active={active} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </ShortList>
      {list.truncated && <p className="hint">{t('truncated', { count: list.items.length })}</p>}
    </>
  );
}

// ————— Liste de tous les dossiers visibles —————

export function DecisionCaseRegister({ asked }: { asked: Asked }) {
  const t = useTranslations('Decision.cases');
  const { active, failure } = useActive();
  const [show, setShow] = useState(askedOf(decisionCaseShows, asked) ?? 'all');
  const cases = useLoad<DecisionCasesResponse>(active ? `/decision-cases?show=${show}` : null);
  const problem = failure ?? cases.failure;
  if (problem) return <Failed failure={problem} />;
  if (!active || !cases.data) return <Loading />;
  const offered = { all: true, decide: active.permissions.includes('decision_case.decide'), prepare: active.permissions.includes('decision_case.prepare') };
  return (
    <div className="stack">
      <PageHead title={t('title')} lead={t('lead')}>
        <DecisionLinks current="cases" />
      </PageHead>
      {show === 'all' && cases.data.items.length === 0 ? (
        <div className="empty">
          <p>{t('empty')}</p>
          <p className="hint">{t('emptyHint')}</p>
        </div>
      ) : (
        <section {...card('decision')} aria-labelledby="case-list-title">
          <h2 id="case-list-title">{t('list')}</h2>
          {(offered.decide || offered.prepare) && (
            <div className="filters" role="group" aria-label={t('filters')}>
              {decisionCaseShows
                .filter((one) => offered[one])
                .map((one) => (
                  <button key={one} type="button" className="secondary" aria-pressed={show === one} onClick={() => { setShow(one); }}>
                    {t(`show.${one}`)}
                  </button>
                ))}
            </div>
          )}
          {cases.data.items.length === 0 ? <p className="muted">{t('noneWaiting')}</p> : <CasesTable key={show} list={cases.data} active={active} withSubject />}
        </section>
      )}
    </div>
  );
}

// ————— Sur la fiche de l'actif —————

export function DecisionCasesPanel({
  assetId,
  active,
  retired,
  list,
  defects,
  onChanged,
}: {
  assetId: string;
  active: Active;
  retired: boolean;
  list: DecisionCasesResponse;
  defects: Defect[];
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations('Decision.cases');
  return (
    <section {...card('decision')} aria-labelledby="cases-title">
      <h2 id="cases-title">{t('title')}</h2>
      {list.items.length === 0 ? <p className="muted">{t('none')}</p> : <CasesTable list={list} active={active} withSubject={false} />}
      {!retired && active.permissions.includes('decision_case.prepare') && (
        <OpenForm
          path={`/assets/${assetId}/decision-cases`}
          active={active}
          defects={defects.filter(({ status }) => status === 'TRIAGED' || status === 'LINKED')}
          onChanged={onChanged}
        />
      )}
    </section>
  );
}

// ————— Sur la fiche d'un contrat ou d'un chantier —————

export function ContractCasesPanel({
  contract,
  active,
  list,
  onChanged,
}: {
  contract: ContractResponse;
  active: Active;
  list: DecisionCasesResponse;
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations('Decision.cases');
  const ongoing = list.items.some(({ status }) => pending.includes(status));
  return (
    <section {...card('decision')} aria-labelledby="cases-title">
      <h2 id="cases-title">{t('title')}</h2>
      {list.items.length === 0 ? (
        <p className="muted">{t('noneContract')}</p>
      ) : (
        <CasesTable list={list} active={active} withSubject={false} />
      )}
      {/* Un seul dossier en cours par fiche : tant qu'il l'est, on y retourne. */}
      {!contract.closed && !ongoing && active.permissions.includes('decision_case.prepare') && (
        <OpenForm
          path={`/contracts/${contract.id}/decision-cases`}
          active={active}
          defects={null}
          lead={
            <>
              <p className="hint">{t('contractHint')}</p>
              {!contract.confirmed && <p className="warning">{t('contractUnconfirmed')}</p>}
            </>
          }
          onChanged={onChanged}
        />
      )}
    </section>
  );
}

function OpenForm({
  path,
  active,
  defects,
  lead,
  onChanged,
}: {
  path: string;
  active: Active;
  /** Les anomalies dont le dossier peut partir ; `null` : la fiche elle-même en est l'origine. */
  defects: Defect[] | null;
  lead?: ReactNode;
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations('Decision.cases');
  const m = useTranslations('Maintenance');
  const fleet = useTranslations('Fleet');
  const [defectId, setDefectId] = useState('');
  const [question, setQuestion] = useState('');
  const [dueAt, setDueAt] = useState('');
  const { busy, refusal, done, send } = useSubmit();
  if (defects?.length === 0) return <p className="hint">{t('needDefect')}</p>;
  return (
    <form
      aria-labelledby="open-case-title"
      onSubmit={(event) => {
        event.preventDefault();
        send(path, { ...(defects && { defectId }), question, dueAt }, async (data) => {
          const { number } = data as DecisionCaseCreatedResponse;
          setDefectId('');
          setQuestion('');
          setDueAt('');
          await onChanged();
          return t('opened', { number });
        });
      }}
    >
      <h3 id="open-case-title">{t('open')}</h3>
      {lead}
      {defects && (
        <Labeled id="case-defect" label={t('defect')} hint={t('defectHint')}>
          <select
            id="case-defect"
            required
            aria-describedby="case-defect-hint"
            value={defectId}
            onChange={(event) => { setDefectId(event.target.value); }}
          >
            <option value="">{fleet('choose')}</option>
            {defects.map((defect) => (
              <option key={defect.id} value={defect.id}>
                {m(`severity.${defect.severity}`)} · {defect.description}
              </option>
            ))}
          </select>
        </Labeled>
      )}
      <Labeled id="case-question" label={t('question')} hint={t('questionHint')}>
        <input
          id="case-question"
          required
          maxLength={textLimits.note}
          aria-describedby="case-question-hint"
          value={question}
          onChange={(event) => { setQuestion(event.target.value); }}
        />
      </Labeled>
      <Labeled id="case-due" label={t('dueBefore')} hint={t('dueHint', { timeZone: active.timeZone })}>
        <input
          id="case-due"
          type="datetime-local"
          required
          dir="ltr"
          min={nowIn(active.timeZone)}
          aria-describedby="case-due-hint"
          value={dueAt}
          onChange={(event) => { setDueAt(event.target.value); }}
        />
      </Labeled>
      <RefusalText answer={refusal} />
      <Done text={done} />
      <Submit busy={busy}>{t('openSubmit')}</Submit>
    </form>
  );
}

// ————— Fiche d'un dossier —————

export function DecisionCaseDetail({ id }: { id: string }) {
  const { active, failure } = useActive();
  if (failure) return <Failed failure={failure} />;
  if (!active) return <Loading />;
  return <CasePage id={id} active={active} />;
}

function CasePage({ id, active }: { id: string; active: Active }) {
  const views = useTranslations('Views');
  const t = useTranslations('Decision.case');
  const d = useTranslations('Decision');
  const m = useTranslations('Maintenance');
  const c = useTranslations('Contracts');
  const alerts = useTranslations('Alerts');
  const loaded = useLoad<Detail>(`/decision-cases/${id}`);
  if (loaded.failure) return <Failed failure={loaded.failure} />;
  if (!loaded.data) return <Loading />;
  const data = loaded.data;
  const can = (permission: string) => active.permissions.includes(permission);
  const reload = async () => {
    await loaded.reload();
  };
  const canPrepare = data.status === 'OPEN' && can('decision_case.prepare');
  // Le premier onglet est celui du moment : instruire avec les preuves, comparer les choix, puis suivre la décision.
  const followed = data.followUp !== null;
  const order = [
    ...(followed ? (['follow'] as const) : []),
    ...(data.status === 'OPEN' ? (['evidence', 'options'] as const) : (['options', 'evidence'] as const)),
    'decision',
    'history',
  ] as const;
  return (
    <div className="stack">
      <p>
        <Link href="/decision-cases">{t('back')}</Link>
      </p>
      <PageHead title={t('title', { number: data.number })} lead={<StatusBadge status={data.status} />} />
      <DecisionJourney data={data} />
      <section {...card('decision')} aria-labelledby="case-question-title">
        <h2 id="case-question-title">
          <bdi>{data.question}</bdi>
        </h2>
        <dl className="facts">
          <dt>{t('subject')}</dt>
          <dd>
            <Subject one={data} />
          </dd>
          <dt>{t('dueAt')}</dt>
          <dd>
            <Due dueAt={data.dueAt} status={data.status} active={active} />
          </dd>
          <dt>{t('reliability')}</dt>
          <dd>{data.reliability === null ? <span className="muted">{t('notJudged')}</span> : d(`reliability.${data.reliability}`)}</dd>
          <dt>{t('strength')}</dt>
          <dd>
            {data.strength === null ? (
              <span className="muted">{t(data.reliability === null ? 'notJudged' : 'strengthUnsaid')}</span>
            ) : (
              <>
                {d(`strength.${data.strength}`)} · <bdi>{data.strengthReason}</bdi>
              </>
            )}
          </dd>
          {data.origin !== null && (
            <>
              <dt>{t('originNow')}</dt>
              <dd>
                <SeverityBadge severity={data.origin.severity} /> <span className="badge">{m(`status.${data.origin.status}`)}</span>
                {data.origin.workOrder !== null && (
                  <>
                    {' · '}
                    <Link href={`/work-orders/${data.origin.workOrder.id}`}>
                      {m('workOrders.number', { number: data.origin.workOrder.number })}
                    </Link>{' '}
                    ({m(`woStatus.${data.origin.workOrder.status}`)})
                  </>
                )}
              </dd>
            </>
          )}
          {data.originAlert !== null && (
            <>
              <dt>{t('originAlert')}</dt>
              <dd>
                <Link href={`/alerts/${data.originAlert.id}`}>{alerts('number', { number: String(data.originAlert.number) })}</Link>{' '}
                <AlertSeverityBadge severity={data.originAlert.severity} /> <AlertStatusBadge status={data.originAlert.status} />
              </dd>
            </>
          )}
          {data.contractNow !== null && (
            <>
              <dt>{t('contractNow')}</dt>
              <dd>
                {c(data.contractNow.confirmed ? 'confirmed' : 'unconfirmed')}
                {data.contractNow.closed && <> · {c('closed')}</>}
                {data.contractNow.changed && <span className="reason">{t('contractChanged')}</span>}
              </dd>
            </>
          )}
        </dl>
      </section>

      <Views label={views('sections')} tabs={order.map((id) => ({ id, label: views(`tab.${id}`) }))}>
        {followed && (
          <View id="follow" count={data.followUp?.actions.filter(({ overdue }) => overdue).length ?? 0}>
            <CaseFollowUp data={data} active={active} canDecide={can('decision_case.decide')} canPrepare={can('decision_case.prepare')} onChanged={reload} />
          </View>
        )}
        <View id="options">
          <OptionsPanel data={data} active={active} canAdd={canPrepare} onChanged={reload} />
        </View>
        <View id="evidence">
          <EvidencePanel data={data} active={active} canAdd={canPrepare} onChanged={reload} />
          <AttachmentsCard target="CASE" targetId={data.id} active={active} />
          <Hypotheses data={data} active={active} canAdd={canPrepare} onChanged={reload} />
        </View>
        <View id="decision">
          <DecisionPanel data={data} active={active} canDecide={can('decision_case.decide')} canPrepare={can('decision_case.prepare')} onChanged={reload} />
        </View>
        <View id="history">
          <section {...card('time')} aria-labelledby="case-history">
            <h2 id="case-history">{t('history')}</h2>
            <ul className="history">
              {data.history.map((change) => (
                <li key={change.at + change.toStatus}>
                  <Instant value={change.at} timeZone={active.timeZone} />{' '}
                  {change.fromStatus === null
                    ? t('created')
                    : t('change', { from: d(`status.${change.fromStatus}`), to: d(`status.${change.toStatus}`) })}
                  {change.byMe && <> · {t('byMe')}</>}
                  {change.reason !== null && (
                    <>
                      {' · '}
                      <bdi>{change.reason}</bdi>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </section>
        </View>
      </Views>
    </div>
  );
}

// ————— Preuves —————

/** La fiche telle qu'elle était à son relevé ; le tiers par son code, jamais par son nom. */
function ContractFacts({ one }: { one: Extract<Evidence, { kind: 'CONTRACT' }> }) {
  const t = useTranslations('Decision.case');
  const c = useTranslations('Contracts');
  const f = useTranslations('Contracts.form');
  const day = (value: string | null) => (value === null ? unsaid : <CalendarDate value={value} />);
  const unsaid = <span className="muted">{c('unsaid')}</span>;
  return (
    <>
      <p className="description">
        {c(`kind.${one.contractKind}`)} <bdi>{one.code}</bdi> · <bdi>{one.title}</bdi>
        {one.closed && <> · {c('closed')}</>}
      </p>
      <dl className="facts">
        <dt>{t('contractParty')}</dt>
        <dd>
          {one.side === null ? (
            unsaid
          ) : (
            <>
              {c(`side.${one.side}`)} <bdi>{one.partyCode}</bdi>
            </>
          )}
        </dd>
        <dt>{f('startsOn')}</dt>
        <dd>{day(one.startsOn)}</dd>
        <dt>{f('endsOn')}</dt>
        <dd>{day(one.endsOn)}</dd>
        <dt>{f('amount')}</dt>
        <dd>{one.agreedAmount === null || one.currency === null ? unsaid : <Money amount={one.agreedAmount} currency={one.currency} />}</dd>
        <dt>{t('contractSigned')}</dt>
        <dd>
          {day(one.signedOn)}
          {one.documentRef !== null && (
            <>
              {' · '}
              <bdi>{one.documentRef}</bdi>
            </>
          )}
        </dd>
      </dl>
    </>
  );
}

/** Un chiffre du registre, figé avec ses lignes ; masqué à qui ne lit pas ses données. */
function IndicatorFacts({ one: { resultId, result }, active }: { one: Extract<Evidence, { kind: 'INDICATOR' }>; active: Active }) {
  const t = useTranslations('Decision.case');
  const i = useTranslations('Indicators');
  if (result === null) return <p className="muted">{t('indicatorHidden')}</p>;
  return (
    <>
      <p className="description">
        <strong>{i(`name.${result.code}`)}</strong>
        <IndicatorMarks {...result} />
      </p>
      <p className="figure tile-value">
        <IndicatorOutcome data={result} />
      </p>
      <p className="hint">
        <IndicatorPeriod period={result.period} active={active} />
      </p>
      <IndicatorGaps gaps={result.gaps} frozen />
      <Link href={`/indicators/results/${resultId}`}>{i('open')}</Link>
    </>
  );
}

/** L'alerte telle qu'elle était à son ajout ; masquée à qui ne lit pas ses données. */
function AlertFacts({ one: { alertId, alert }, active }: { one: Extract<Evidence, { kind: 'ALERT' }>; active: Active }) {
  const t = useTranslations('Decision.case');
  const a = useTranslations('Alerts');
  if (alert === null) return <p className="muted">{t('alertHidden')}</p>;
  return (
    <>
      <div className="defect-head">
        <AlertSeverityBadge severity={alert.severity} />
        <AlertStatusBadge status={alert.status} />
      </div>
      <p className="description">
        <Link href={`/alerts/${alertId}`}>{a('numbered', { number: String(alert.number), name: a(`rule.${alert.ruleCode}.name`) })}</Link>
      </p>
      {alert.facts !== null && <Facts facts={alert.facts} active={active} />}
      {alert.statement !== null && (
        <p className="description">
          <bdi>{alert.statement}</bdi>
        </p>
      )}
      <p className="hint">
        <WindowText window={alert.window} />
        {alert.label !== null && (
          <>
            {' '}
            · <bdi>{alert.label}</bdi>
          </>
        )}
        {alert.outcome !== null && <> · {a(`outcome.${alert.outcome}`)}</>}
        {alert.verdict !== null && <> · {a(`verdict.${alert.verdict}`)}</>}
      </p>
    </>
  );
}

function EvidenceItem({ one, active }: { one: Evidence; active: Active }) {
  const t = useTranslations('Decision.case');
  const d = useTranslations('Decision');
  const m = useTranslations('Maintenance');
  let body: ReactNode;
  if (one.kind === 'DEFECT') {
    body = (
      <>
        <div className="defect-head">
          <SeverityBadge severity={one.severity} />
          <span className="badge">{m(`status.${one.status}`)}</span>
        </div>
        <p className="description">
          <bdi>{one.description}</bdi>
        </p>
        <p className="hint">
          {m('defects.observed')} <Instant value={one.observedAt} timeZone={active.timeZone} />
          {one.reportedSeverity !== one.severity && (
            <> · {m('defects.reportedSeverity', { severity: m(`severity.${one.reportedSeverity}`) })}</>
          )}
        </p>
      </>
    );
  } else if (one.kind === 'DOWNTIME') {
    body = (
      <>
      <p className="description">
        {m(`cause.${one.cause}`)} ({m(one.planned ? 'downtime.planned' : 'downtime.unplanned')})
        {' · '}
        {m.rich('workOrder.period', {
          from: () => <Instant value={one.startedAt} timeZone={active.timeZone} />,
          to: () => (one.endedAt === null ? m('downtime.ongoing') : <Instant value={one.endedAt} timeZone={active.timeZone} />),
        })}
      </p>
      {one.plannedEndAt !== null && (
        <p className="hint">
          {m('downtime.plannedEndAt')} <Instant value={one.plannedEndAt} timeZone={active.timeZone} />
        </p>
      )}
      {one.note !== null && (
        <p className="description">
          <bdi>{one.note}</bdi>
        </p>
      )}
      </>
    );
  } else if (one.kind === 'CONTRACT') {
    body = <ContractFacts one={one} />;
  } else if (one.kind === 'INDICATOR') {
    body = <IndicatorFacts one={one} active={active} />;
  } else if (one.kind === 'ALERT') {
    body = <AlertFacts one={one} active={active} />;
  } else {
    body = (
      <p className="description">
        <bdi>{one.statement}</bdi>
      </p>
    );
  }
  return (
    <li>
      <p className="hint">
        {d(`evidenceKind.${one.kind}`)} · {t('addedAt')} <Instant value={one.addedAt} timeZone={active.timeZone} />
        {one.byMe && <> · {t('byMe')}</>}
      </p>
      {body}
      <p className="hint">
        {t(
          one.kind === 'INDICATOR'
            ? 'indicatorFrozen'
            : one.kind === 'ALERT'
              ? one.corroborated
                ? 'alertCorroborated'
                : 'alertNotCorroborated'
              : one.corroborated
                ? 'corroborated'
                : 'notCorroborated',
        )}
      </p>
    </li>
  );
}

function EvidencePanel({ data, active, canAdd, onChanged }: { data: Detail; active: Active; canAdd: boolean; onChanged: () => Promise<void> }) {
  const t = useTranslations('Decision.case');
  return (
    <section {...card('evidence')} aria-labelledby="evidence-title">
      <h2 id="evidence-title">{t('evidence')}</h2>
      <p className="hint">{t('evidenceHint')}</p>
      <ShortList items={data.evidence} tall>
        {(shown) => (
          <ul className="defect-list">
            {shown.map((one) => (
              <EvidenceItem key={one.id} one={one} active={active} />
            ))}
          </ul>
        )}
      </ShortList>
      {canAdd && <EvidenceForm data={data} active={active} onChanged={onChanged} />}
    </section>
  );
}

/** Les causes possibles : écrites par une personne ou proposées par une règle, marquées « hypothèse ». */
function Hypotheses({ data, active, canAdd, onChanged }: { data: Detail; active: Active; canAdd: boolean; onChanged: () => Promise<void> }) {
  const t = useTranslations('Decision.case');
  const [statement, setStatement] = useState('');
  const { busy, refusal, done, send } = useSubmit();
  if (data.hypotheses.length === 0 && !canAdd) return null;
  return (
    <section {...card('organization')} aria-labelledby="hypotheses-title">
      <h2 id="hypotheses-title">{t('hypotheses')}</h2>
      <p className="hint">
        <Hypothesis /> {t('hypothesesHint')}
      </p>
      {data.hypotheses.length === 0 ? (
        <p className="muted">{t('noHypothesis')}</p>
      ) : (
        <ul>
          {data.hypotheses.map((one) => (
            <li key={one.id}>
              <bdi>{one.statement}</bdi>{' '}
              <span className="sub">
                {t('addedAt')} <Instant value={one.addedAt} timeZone={active.timeZone} />
                {one.byMe && <> · {t('byMe')}</>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {canAdd && (
        <form
          aria-label={t('hypothesisAdd')}
          onSubmit={(event) => {
            event.preventDefault();
            send(`/decision-cases/${data.id}/hypotheses`, { statement }, async () => {
              setStatement('');
              await onChanged();
              return t('hypothesisDone');
            });
          }}
        >
          <Labeled id="hypothesis" label={t('hypothesisAdd')}>
            <input id="hypothesis" required maxLength={textLimits.note} value={statement} onChange={(event) => { setStatement(event.target.value); }} />
          </Labeled>
          <RefusalText answer={refusal} />
          <Done text={done} />
          <Submit busy={busy}>{t('hypothesisSubmit')}</Submit>
        </form>
      )}
    </section>
  );
}

function EvidenceForm({ data, active, onChanged }: { data: Detail; active: Active; onChanged: () => Promise<void> }) {
  const t = useTranslations('Decision.case');
  const d = useTranslations('Decision');
  const m = useTranslations('Maintenance');
  const defects = useLoad<DefectsResponse>(data.assetId === null ? null : `/assets/${data.assetId}/defects`);
  const downtimes = useLoad<DowntimesResponse>(data.assetId === null ? null : `/assets/${data.assetId}/downtimes`);
  const registry = useLoad<IndicatorsResponse>('/indicators');
  const a = useTranslations('Alerts');
  const origin = useLoad<AlertResponse>(data.originAlert === null ? null : `/alerts/${data.originAlert.id}`);
  const i = useTranslations('Indicators');
  const locale = useLocale();
  // Le sujet du chiffre est celui du dossier.
  const subject = data.assetId !== null ? 'ASSET' : data.contractNow !== null ? 'CONTRACT' : 'NODE';
  const indicators = (registry.data?.indicators ?? []).filter(({ readable, subjects }) => readable && subjects.includes(subject));
  const today = nowIn(active.timeZone).slice(0, 10);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState(today);
  const [currency, setCurrency] = useState('');
  const [meter, setMeter] = useState<IndicatorMeter | ''>('');
  // « STATEMENT », ou le genre et l'identifiant de l'enregistrement à relever.
  const [source, setSource] = useState('STATEMENT');
  const [statement, setStatement] = useState('');
  const { busy, refusal, done, send } = useSubmit();
  const [kind, recordId] = source.split(':');
  const body =
    kind === 'DEFECT'
      ? { kind, defectId: recordId }
      : kind === 'DOWNTIME'
        ? { kind, downtimeId: recordId }
        : kind === 'CONTRACT'
          ? { kind }
          : kind === 'ALERT'
            ? { kind, alertId: recordId }
          : kind === 'INDICATOR'
            ? { kind, code: recordId, from, to, currency: currency === '' ? null : currency, meter: meter === '' ? null : meter }
            : { kind, statement };
  const chosen = kind === 'INDICATOR' ? indicators.find(({ code }) => code === recordId) : undefined;
  return (
    <form
      aria-labelledby="evidence-form-title"
      onSubmit={(event) => {
        event.preventDefault();
        send(`/decision-cases/${data.id}/evidence`, body, async () => {
          setStatement('');
          setSource('STATEMENT');
          await onChanged();
          return t('evidenceDone');
        });
      }}
    >
      <h3 id="evidence-form-title">{t('evidenceAdd')}</h3>
      <Labeled id="evidence-source" label={t('evidenceSource')} hint={t('filesBelow')}>
        <select id="evidence-source" aria-describedby="evidence-source-hint" value={source} onChange={(event) => { setSource(event.target.value); }}>
          <option value="STATEMENT">{d('evidenceKind.STATEMENT')}</option>
          {data.contractNow?.changed && <option value="CONTRACT">{t('contractAgain')}</option>}
          {data.originAlert !== null && <option value={`ALERT:${data.originAlert.id}`}>{t('alertAgain')}</option>}
          {(origin.data?.related ?? []).map(({ alert }) => (
            <option key={alert.id} value={`ALERT:${alert.id}`}>
              {d('evidenceKind.ALERT')} · {a('numbered', { number: String(alert.number), name: a(`rule.${alert.ruleCode}.name`) })}
            </option>
          ))}
          {(defects.data?.items ?? [])
            .filter(({ status }) => status !== 'REPORTED' && status !== 'REJECTED')
            .map((one) => (
              <option key={one.id} value={`DEFECT:${one.id}`}>
                {d('evidenceKind.DEFECT')} · {m(`status.${one.status}`)} · {one.description}
              </option>
            ))}
          {(downtimes.data?.items ?? []).map((one) => (
            <option key={one.id} value={`DOWNTIME:${one.id}`}>
              {d('evidenceKind.DOWNTIME')} · {m(`cause.${one.cause}`)} · {instantText(locale, one.startedAt, active.timeZone)}
            </option>
          ))}
          {indicators.map(({ code }) => (
            <option key={code} value={`INDICATOR:${code}`}>
              {d('evidenceKind.INDICATOR')} · {i(`name.${code}`)}
            </option>
          ))}
        </select>
      </Labeled>
      {kind === 'STATEMENT' && (
        <Labeled id="evidence-statement" label={t('statement')} hint={t('statementHint')}>
          <textarea
            id="evidence-statement"
            required
            maxLength={textLimits.text}
            aria-describedby="evidence-statement-hint"
            value={statement}
            onChange={(event) => { setStatement(event.target.value); }}
          />
        </Labeled>
      )}
      {chosen && (
        <>
          <p className="hint">{t('indicatorHint')}</p>
          <div className="grid-3">
            <Labeled id="evidence-from" label={t('indicatorFrom')}>
              <input id="evidence-from" type="date" required dir="ltr" min={earliestDay} max={today} value={from} onChange={(event) => { setFrom(event.target.value); }} />
            </Labeled>
            <Labeled id="evidence-to" label={t('indicatorTo')}>
              <input id="evidence-to" type="date" required dir="ltr" min={from || earliestDay} max={today} value={to} onChange={(event) => { setTo(event.target.value); }} />
            </Labeled>
            {lineUnitOf[chosen.unit] === 'MONEY' && (
              <Labeled id="evidence-currency" label={t('indicatorCurrency')} hint={t('indicatorCurrencyHint')}>
                <input
                  id="evidence-currency"
                  dir="ltr"
                  pattern="[A-Z]{3}"
                  maxLength={textLimits.currency}
                  aria-describedby="evidence-currency-hint"
                  value={currency}
                  onChange={(event) => { setCurrency(event.target.value.toUpperCase()); }}
                />
              </Labeled>
            )}
            {isPerUse(chosen.unit) && (
              <Labeled id="evidence-meter" label={i('panel.meter')}>
                <select id="evidence-meter" value={meter} onChange={(event) => { setMeter(event.target.value as IndicatorMeter | ''); }}>
                  <option value="">{i('panel.assetMeter')}</option>
                  <option value="KM">{i('panel.km')}</option>
                  <option value="HOURS">{i('panel.hours')}</option>
                </select>
              </Labeled>
            )}
          </div>
        </>
      )}
      <RefusalText answer={refusal} />
      <Done text={done} />
      <Submit busy={busy}>{t('evidenceSubmit')}</Submit>
    </form>
  );
}

// ————— Options —————

/** Ce qu'on peut ajouter : pour un équipement, les choix à comparer par leur nom ; ailleurs, agir en général. */
const natures = {
  INSPECT: { kind: 'INSPECT', course: null },
  REPAIR: { kind: 'ACT', course: 'REPAIR' },
  POSTPONE: { kind: 'ACT', course: 'POSTPONE' },
  REPLACE: { kind: 'ACT', course: 'REPLACE' },
  ACT: { kind: 'ACT', course: null },
  DO_NOTHING: { kind: 'DO_NOTHING', course: null },
} as const satisfies Record<string, { kind: DecisionOptionKindCode; course: OptionCourseCode | null }>;
type Nature = keyof typeof natures;
const emptyOption = { nature: '' as Nature | '', summary: '', consequences: '', costs: emptyCosts, delay: '', replaces: null as Option | null };

function OptionsPanel({ data, active, canAdd, onChanged }: { data: Detail; active: Active; canAdd: boolean; onChanged: () => Promise<void> }) {
  const t = useTranslations('Decision.case');
  const costs = useTranslations('Decision.costs');
  const fleet = useTranslations('Fleet');
  const name = useOptionName();
  const [draft, setDraft] = useState(emptyOption);
  const { busy, refusal, done, send } = useSubmit();
  const chosen = data.decisions.find((one) => one.kind === 'CHOICE')?.optionId;
  const onAsset = data.subjectNow !== null;
  const change = (part: Partial<typeof draft>) => { setDraft({ ...draft, ...part }); };
  const correct = (option: Option) => {
    setDraft({
      nature: option.course ?? option.kind,
      summary: option.summary,
      consequences: option.consequences,
      costs: draftOf(option),
      delay: option.estimatedDelayHours === null ? '' : String(option.estimatedDelayHours),
      replaces: option,
    });
    document.getElementById('option-form')?.scrollIntoView();
    document.getElementById('option-kind')?.focus();
  };
  return (
    <section {...card('money')} aria-labelledby="options-title">
      <h2 id="options-title">{costs('title')}</h2>
      <p className="hint">{t('optionsHint')}</p>
      <OptionsCompared data={data} active={active} chosen={chosen} onCorrect={canAdd ? correct : null} />
      {canAdd && (
        <form
          id="option-form"
          aria-labelledby="option-form-title"
          onSubmit={(event) => {
            event.preventDefault();
            if (draft.nature === '') return;
            const body = {
              ...natures[draft.nature],
              summary: draft.summary,
              consequences: draft.consequences,
              estimatedCost: null,
              costs: costsOf(draft.costs, onAsset),
              // Vide : non estimé. Jamais zéro à la place de la personne.
              estimatedDelayHours: draft.delay === '' ? null : Number(draft.delay),
              replacesId: draft.replaces?.id ?? null,
            };
            send(`/decision-cases/${data.id}/options`, body, async () => {
              setDraft(emptyOption);
              await onChanged();
              return t('optionDone');
            });
          }}
        >
          <h3 id="option-form-title">{draft.replaces === null ? t('optionAdd') : costs('correcting')}</h3>
          {draft.replaces !== null && (
            <p className="hint">
              <bdi>{draft.replaces.summary}</bdi> · {costs('correctingHint')}{' '}
              <button type="button" className="link" onClick={() => { setDraft(emptyOption); }}>
                {costs('correctCancel')}
              </button>
            </p>
          )}
          <Labeled id="option-kind" label={t('optionKind')}>
            <select id="option-kind" required value={draft.nature} onChange={(event) => { change({ nature: event.target.value as Nature }); }}>
              <option value="">{fleet('choose')}</option>
              {(Object.keys(natures) as Nature[])
                .filter((one) => onAsset || natures[one].course === null || one === draft.nature)
                .map((one) => (
                  <option key={one} value={one}>
                    {onAsset && one === 'ACT' ? costs('otherAct') : name(natures[one])}
                  </option>
                ))}
            </select>
          </Labeled>
          <Labeled id="option-summary" label={t('summary')}>
            <input id="option-summary" required maxLength={textLimits.title} value={draft.summary} onChange={(event) => { change({ summary: event.target.value }); }} />
          </Labeled>
          <Labeled id="option-consequences" label={t('consequences')} hint={t('consequencesHint')}>
            <textarea
              id="option-consequences"
              required
              maxLength={textLimits.text}
              aria-describedby="option-consequences-hint"
              value={draft.consequences}
              onChange={(event) => { change({ consequences: event.target.value }); }}
            />
          </Labeled>
          <CostFields value={draft.costs} onAsset={onAsset} onChange={(value) => { change({ costs: value }); }} />
          <Labeled id="option-delay" label={t('delay')} hint={t('delayHint')}>
            <input
              id="option-delay"
              dir="ltr"
              inputMode="numeric"
              pattern="\d{1,5}"
              aria-describedby="option-delay-hint"
              value={draft.delay}
              onChange={(event) => { change({ delay: event.target.value }); }}
            />
          </Labeled>
          <RefusalText answer={refusal} />
          <Done text={done} />
          <Submit busy={busy}>{draft.replaces === null ? t('optionSubmit') : costs('correctSubmit')}</Submit>
        </form>
      )}
    </section>
  );
}

// ————— Soumission et décision —————

function DecisionPanel({
  data,
  active,
  canDecide,
  canPrepare,
  onChanged,
}: {
  data: Detail;
  active: Active;
  canDecide: boolean;
  canPrepare: boolean;
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations('Decision.case');
  return (
    <section {...card('decision')} aria-labelledby="decision-title">
      <h2 id="decision-title">{t('decision')}</h2>
      {data.decisions.length === 0 && <p className="muted">{t('noDecision')}</p>}
      {data.decisions.map((one) => (
        <DecisionRecord key={one.inputsHash} one={one} data={data} active={active} />
      ))}
      {data.status === 'OPEN' && canPrepare && <SubmitForm data={data} onChanged={onChanged} />}
      {data.status === 'PREPARED' && !canDecide && <p className="hint">{t('waitingDecision')}</p>}
      {data.status === 'PREPARED' && canDecide && <DecideForm key={data.version} data={data} active={active} onChanged={onChanged} />}
      <MoveForm data={data} canDecide={canDecide} canPrepare={canPrepare} onChanged={onChanged} />
    </section>
  );
}

function DecisionRecord({ one, data, active }: { one: Detail['decisions'][number]; data: Detail; active: Active }) {
  const t = useTranslations('Decision.case');
  const d = useTranslations('Decision');
  const option = data.options.find(({ id }) => id === one.optionId);
  return (
    <dl className="facts">
      <dt>{d(`kind.${one.kind}`)}</dt>
      <dd>{option ? <bdi>{option.summary}</bdi> : t('abstained')}</dd>
      <dt>{t('reason')}</dt>
      <dd className="description">
        <bdi>{one.reason}</bdi>
      </dd>
      {one.expectedEffect !== null && (
        <>
          <dt>{t('expectedEffect')}</dt>
          <dd className="description">
            <bdi>{one.expectedEffect}</bdi>
          </dd>
        </>
      )}
      {one.baseline !== null && (
        <>
          <dt>{t('baseline')}</dt>
          <dd className="description">
            <BaselineText baseline={one.baseline} evidence={data.evidence} active={active} />
          </dd>
        </>
      )}
      {one.confounders !== null && (
        <>
          <dt>{t('confounders')}</dt>
          <dd className="description">
            <bdi>{one.confounders}</bdi>
          </dd>
        </>
      )}
      <dt>{t('reviewOn')}</dt>
      <dd>
        <CalendarDate value={one.reviewOn} />
      </dd>
      <dt>{t('decidedAt')}</dt>
      <dd>
        <Instant value={one.decidedAt} timeZone={active.timeZone} /> · {t(one.byMe ? 'decidedByMe' : 'decidedByOther')}
      </dd>
      {one.exceptionReason !== null && (
        <>
          <dt>{t('exceptionReason')}</dt>
          <dd className="reason">
            <bdi>{one.exceptionReason}</bdi>
          </dd>
        </>
      )}
      <dt>{t('inputsHash')}</dt>
      <dd>
        <code dir="ltr" className="hash">
          {one.inputsHash}
        </code>
        <p className="hint">{t('inputsHint')}</p>
      </dd>
    </dl>
  );
}

function SubmitForm({ data, onChanged }: { data: Detail; onChanged: () => Promise<void> }) {
  const t = useTranslations('Decision.case');
  const d = useTranslations('Decision');
  const fleet = useTranslations('Fleet');
  const [reliability, setReliability] = useState<EvidenceReliabilityCode | ''>('');
  const [strength, setStrength] = useState<DecisionStrengthCode | ''>('');
  const [strengthReason, setStrengthReason] = useState('');
  const { busy, refusal, done, send } = useSubmit();
  // Le refus « il manque une option » ne reste pas affiché une fois l'option ajoutée.
  const settled = data.missing.length === 0 && refusal?.ok === false && refusal.rule === 'decision.case_incomplete';
  // Le dernier relevé de l'anomalie d'origine : un autre fait confirmé ne la rend pas plus sûre.
  // De même pour une fiche de contrat, qui doit en plus être restée telle qu'elle a été relevée.
  const last = data.evidence
    .filter(
      (one) =>
        (one.kind === 'DEFECT' && one.defectId === data.origin?.defectId) ||
        one.kind === 'CONTRACT' ||
        // Sur un contrat, c'est sa fiche confirmée qui compte, pas l'alerte.
        (one.kind === 'ALERT' && data.contract === null && data.origin === null && one.alertId === data.originAlert?.id),
    )
    .at(-1);
  const corroborated = last?.corroborated === true && data.contractNow?.changed !== true;
  if (data.origin?.status === 'REJECTED') return <p className="reason">{t('originRejected')}</p>;
  const offered: EvidenceReliabilityCode[] = corroborated ? ['LOW', 'MEDIUM'] : ['LOW'];
  return (
    <form
      aria-labelledby="submit-case-title"
      onSubmit={(event) => {
        event.preventDefault();
        send(`/decision-cases/${data.id}/status`, { to: 'PREPARED', reason: null, reliability, strength, strengthReason }, async () => {
          await onChanged();
          return t('submitted');
        });
      }}
    >
      <h3 id="submit-case-title">{t('submitTitle')}</h3>
      <ul className="closure">
        {(['EVIDENCE', 'OPTION', 'DO_NOTHING'] as const).map((element) => {
          const missing = data.missing.includes(element);
          return (
            <li key={element} className={missing ? 'absent' : 'present'}>
              {missing ? '✗' : '✓'} {d(`element.${element}`)} <span className="muted">({t(missing ? 'absent' : 'present')})</span>
            </li>
          );
        })}
      </ul>
      <Labeled id="case-reliability" label={t('reliability')} hint={
          data.contract !== null
            ? t(corroborated ? 'reliabilityHintContract' : 'reliabilityLowContract')
            : data.originAlert !== null
              ? t(corroborated ? 'reliabilityHintAlert' : 'reliabilityLowAlert')
              : t(corroborated ? 'reliabilityHint' : 'reliabilityLowOnly')
        }>
        <select
          id="case-reliability"
          required
          aria-describedby="case-reliability-hint"
          value={reliability}
          onChange={(event) => {
            setReliability(event.target.value as EvidenceReliabilityCode);
            // Jamais au-dessus des preuves : le choix se refait.
            if (event.target.value === 'LOW' && strength !== 'WEAK') setStrength('');
          }}
        >
          <option value="">{fleet('choose')}</option>
          {offered.map((one) => (
            <option key={one} value={one}>
              {d(`reliability.${one}`)}
            </option>
          ))}
        </select>
      </Labeled>
      <Labeled id="case-strength" label={t('strength')} hint={t('strengthHint')}>
        <select
          id="case-strength"
          required
          aria-describedby="case-strength-hint"
          value={strength}
          onChange={(event) => { setStrength(event.target.value as DecisionStrengthCode); }}
        >
          <option value="">{fleet('choose')}</option>
          {decisionStrengths
            .filter((one) => one === 'WEAK' || (one === 'MEDIUM' && reliability === 'MEDIUM'))
            .map((one) => (
              <option key={one} value={one}>
                {d(`strength.${one}`)}
              </option>
            ))}
        </select>
      </Labeled>
      <Labeled id="case-strength-reason" label={t('strengthReason')} hint={t('strengthReasonHint')}>
        <input
          id="case-strength-reason"
          required
          maxLength={textLimits.note}
          aria-describedby="case-strength-reason-hint"
          value={strengthReason}
          onChange={(event) => { setStrengthReason(event.target.value); }}
        />
      </Labeled>
      <RefusalText answer={settled ? null : refusal} />
      <Done text={done} />
      <Submit busy={busy}>{t('submit')}</Submit>
    </form>
  );
}

const abstain = 'ABSTENTION';

const inWords = 'STATEMENT';

/** Monté de nouveau quand le dossier change de version : on décide sur ce qu'on vient de lire. */
function DecideForm({ data, active, onChanged }: { data: Detail; active: Active; onChanged: () => Promise<void> }) {
  const t = useTranslations('Decision.case');
  const name = useOptionName();
  const i = useTranslations('Indicators');
  const fleet = useTranslations('Fleet');
  const locale = useLocale();
  const [choice, setChoice] = useState('');
  const [reason, setReason] = useState('');
  const [expectedEffect, setExpectedEffect] = useState('');
  const [reviewOn, setReviewOn] = useState('');
  const [exceptionReason, setExceptionReason] = useState('');
  // « STATEMENT », ou la preuve chiffrée qui sert de référence.
  const [baseline, setBaseline] = useState('');
  const [baselineStatement, setBaselineStatement] = useState('');
  const [confounders, setConfounders] = useState('');
  const [action, setAction] = useState(emptyAction);
  const { busy, refusal, send } = useSubmit();
  const low = data.reliability === 'LOW';
  const rejected = data.origin?.status === 'REJECTED';
  // Une fiabilité moyenne tient à la fiche confirmée : changée depuis, elle se rejuge.
  const stale = !low && data.contractNow?.changed === true;
  const abstaining = choice === abstain;
  const chosen = data.options.find(({ id }) => id === choice);
  const figures = data.evidence.flatMap((one) => (one.kind === 'INDICATOR' && one.result?.outcome.status === 'COMPUTED' ? [{ id: one.id, result: one.result }] : []));
  return (
    <form
      aria-labelledby="decide-title"
      onSubmit={(event) => {
        event.preventDefault();
        const common = {
          caseVersion: data.version,
          reason,
          reviewOn,
          exceptionReason: data.preparedByMe ? exceptionReason : null,
        };
        const body = abstaining
          ? { kind: 'ABSTENTION', ...common }
          : {
              kind: 'CHOICE',
              ...common,
              optionId: choice,
              expectedEffect,
              baseline: baseline === inWords ? { kind: 'STATEMENT', statement: baselineStatement } : { kind: 'INDICATOR', itemId: baseline },
              confounders,
              action: chosen?.kind === 'DO_NOTHING' ? null : action,
            };
        send(`/decision-cases/${data.id}/decision`, body, async () => {
          await onChanged();
          return '';
        });
      }}
    >
      <h3 id="decide-title">{t('decide')}</h3>
      {rejected && <p className="reason">{t('originRejected')}</p>}
      {stale && <p className="reason">{t('contractStale')}</p>}
      {low && <p className="reason">{t('lowReliability')}</p>}
      {data.approval !== null && !data.approval.unlimited && (
        <p className="hint">
          {data.approval.limit === null
            ? t('noLimitForYou')
            : t.rich('yourLimit', { amount: () => <Money amount={data.approval?.limit ?? '0'} currency={data.approval?.currency ?? ''} /> })}
        </p>
      )}
      <fieldset className="field">
        <legend>{t('choice')}</legend>
        {data.options.filter(({ replacedBy }) => replacedBy === null).map((option) => {
          const cost = option.costs === null ? option.estimatedCost : option.costs.net;
          const limit = limitOn(data, option);
          const blocked = rejected || stale || (low && option.kind !== 'INSPECT') || limit !== null;
          return (
            <label key={option.id} className="check">
              <input
                type="radio"
                name="choice"
                required
                disabled={blocked}
                checked={choice === option.id}
                onChange={() => { setChoice(option.id); }}
              />
              <span>
                {name(option)} · <bdi>{option.summary}</bdi>
                {cost !== null && option.currency !== null && <> · <Money amount={cost} currency={option.currency} /></>}
                {limit !== null && <span className="reason">{t(limit)}</span>}
              </span>
            </label>
          );
        })}
        <label className="check">
          <input type="radio" name="choice" required checked={abstaining} onChange={() => { setChoice(abstain); }} />
          <span>{t('abstain')}</span>
        </label>
      </fieldset>
      <Labeled id="decision-reason" label={t('reason')} hint={t('reasonHint')}>
        <textarea
          id="decision-reason"
          required
          maxLength={textLimits.text}
          aria-describedby="decision-reason-hint"
          value={reason}
          onChange={(event) => { setReason(event.target.value); }}
        />
      </Labeled>
      {!abstaining && (
        <Labeled id="decision-effect" label={t('expectedEffect')} hint={t('expectedEffectHint')}>
          <textarea
            id="decision-effect"
            required
            maxLength={textLimits.text}
            aria-describedby="decision-effect-hint"
            value={expectedEffect}
            onChange={(event) => { setExpectedEffect(event.target.value); }}
          />
        </Labeled>
      )}
      {!abstaining && (
        <>
          <Labeled id="decision-baseline" label={t('baseline')} hint={t(figures.length === 0 ? 'baselineHintNone' : 'baselineHint')}>
            <select
              id="decision-baseline"
              required
              aria-describedby="decision-baseline-hint"
              value={baseline}
              onChange={(event) => { setBaseline(event.target.value); }}
            >
              <option value="">{fleet('choose')}</option>
              {figures.map(({ id, result }) => (
                <option key={id} value={id}>
                  {i(`name.${result.code}`)} · {dateText(locale, result.period.firstDay)} – {dateText(locale, result.period.lastDay)}
                </option>
              ))}
              <option value={inWords}>{t('baselineWords')}</option>
            </select>
          </Labeled>
          {baseline === inWords && (
            <Labeled id="decision-baseline-text" label={t('baselineStatement')} hint={t('baselineStatementHint')}>
              <textarea
                id="decision-baseline-text"
                required
                maxLength={textLimits.observation}
                aria-describedby="decision-baseline-text-hint"
                value={baselineStatement}
                onChange={(event) => { setBaselineStatement(event.target.value); }}
              />
            </Labeled>
          )}
          <Labeled id="decision-confounders" label={t('confounders')} hint={t('confoundersHint')}>
            <textarea
              id="decision-confounders"
              maxLength={textLimits.text}
              aria-describedby="decision-confounders-hint"
              value={confounders}
              onChange={(event) => { setConfounders(event.target.value); }}
            />
          </Labeled>
          {chosen?.kind !== 'DO_NOTHING' && (
            <fieldset className="field">
              <legend>{t('firstAction')}</legend>
              <ActionFields owners={data.owners} active={active} value={action} onChange={setAction} />
            </fieldset>
          )}
        </>
      )}
      <Labeled id="decision-review" label={t('reviewOn')} hint={t('reviewHint', { days: new Intl.ListFormat(locale).format(data.suggestedReviewDays.map(String)) })}>
        <input
          id="decision-review"
          type="date"
          required
          dir="ltr"
          min={tomorrowIn(active.timeZone)}
          aria-describedby="decision-review-hint"
          value={reviewOn}
          onChange={(event) => { setReviewOn(event.target.value); }}
        />
      </Labeled>
      {data.preparedByMe && (
        <>
          <p className="reason">{t('preparedByMe')}</p>
          <Labeled id="decision-exception" label={t('exceptionReason')}>
            <input
              id="decision-exception"
              required
              maxLength={textLimits.note}
              value={exceptionReason}
              onChange={(event) => { setExceptionReason(event.target.value); }}
            />
          </Labeled>
        </>
      )}
      <p className="hint">{t('finalHint')}</p>
      <RefusalText answer={refusal} />
      <Submit busy={busy}>{t('decideSubmit')}</Submit>
    </form>
  );
}

/** Renvoyer, reprendre ou classer sans suite : toujours avec un motif. */
function MoveForm({
  data,
  canDecide,
  canPrepare,
  onChanged,
}: {
  data: Detail;
  canDecide: boolean;
  canPrepare: boolean;
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations('Decision.case');
  const [reason, setReason] = useState('');
  const { busy, refusal, done, send } = useSubmit();
  const moves: [DecisionCaseMoveCode, string][] = [];
  if (data.status === 'PREPARED' && canDecide) moves.push(['OPEN', t('sendBack')]);
  if (data.status === 'ABSTAINED' && canPrepare) moves.push(['OPEN', t('resume')]);
  if (pending.includes(data.status) && canDecide) moves.push(['DROPPED', t('drop')]);
  if (moves.length === 0 && done === null) return null;
  return (
    <form
      aria-label={t('otherMoves')}
      onSubmit={(event) => {
        event.preventDefault();
      }}
    >
      {moves.length > 0 && (
        <>
          <h3>{t('otherMoves')}</h3>
          <Labeled id="case-move-reason" label={t('moveReason')} hint={t('moveReasonHint')}>
            <input
              id="case-move-reason"
              maxLength={textLimits.note}
              aria-describedby="case-move-reason-hint"
              value={reason}
              onChange={(event) => { setReason(event.target.value); }}
            />
          </Labeled>
        </>
      )}
      <RefusalText answer={refusal} />
      <Done text={done} />
      <div className="actions">
        {moves.map(([to, label]) => (
          <button
            key={to}
            type="button"
            className="secondary"
            disabled={busy}
            aria-busy={busy}
            onClick={() => {
              send(`/decision-cases/${data.id}/status`, { to, reason, reliability: null, strength: null, strengthReason: null }, async () => {
                setReason('');
                await onChanged();
                return t('moved');
              });
            }}
          >
            {label}
          </button>
        ))}
      </div>
    </form>
  );
}
