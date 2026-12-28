'use client';
// De la décision au résultat (§13.5, §14.10, §14.13) : les actions et la revue d'un dossier décidé, le suivi de toutes les
// décisions, et les plafonds de montant. « Action faite » et « résultat confirmé » restent deux faits à part. Les droits
// affichés ne sont qu'une aide : l'API et la base décident.
import {
  textLimits,
  followUpShows,
  outcomeResults,
  type ActionProofsResponse,
  type ApprovalLimitsResponse,
  type DecisionCaseResponse,
  type FollowUp,
  type FollowUpResponse,
  type FollowUpStage,
  type IndicatorSummary,
  type OutcomeResultCode,
} from '@nexttransit/contracts';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Link } from '../../i18n/navigation';
import { card } from '../card';
import { Done, Submit, useSubmit } from './asset-maintenance';
import { OpenFile } from './attachments';
import {
  askedOf,
  CalendarDate,
  dateText,
  decimalText,
  Failed,
  Instant,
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
import { Tile } from './availability';
import { ActualCostFacts, ActualCostFields, actualCostOf, actualDraftOf, ComparedCosts } from './option-costs';
import { IndicatorGaps, IndicatorMarks, IndicatorOutcome, IndicatorPeriod } from './indicators';
import { dayLength } from '../../lib/days';
import { ShortList, View, Views } from './views';

type Case = DecisionCaseResponse;
type Action = FollowUp['actions'][number];
type Outcome = FollowUp['outcomes'][number];
type Member = Action['owner'];
type Baseline = NonNullable<Case['decisions'][number]['baseline']>;

/** Un autre jour, « 2026-12-31 » : un calendrier, sans heure ni fuseau. */
function shift(day: string, days: number): string {
  const moved = new Date(`${day}T00:00:00Z`);
  moved.setUTCDate(moved.getUTCDate() + days);
  return moved.toISOString().slice(0, 10);
}
const daysOf = ({ firstDay, lastDay }: IndicatorSummary['period']) =>
  Math.round((Date.parse(`${lastDay}T00:00:00Z`) - Date.parse(`${firstDay}T00:00:00Z`)) / dayLength) + 1;
/** Aujourd'hui et demain au calendrier du client. */
export const todayIn = (timeZone: string) => nowIn(timeZone).slice(0, 10);
export const tomorrowIn = (timeZone: string) => shift(todayIn(timeZone), 1);

function Person({ one, mine = false }: { one: Member; mine?: boolean }) {
  const t = useTranslations('Decision.follow');
  return (
    <>
      {one.name === null ? <span className="muted">{t('formerMember')}</span> : <bdi>{one.name}</bdi>}
      {mine && <> ({t('you')})</>}
    </>
  );
}

export function StageBadge({ stage }: { stage: FollowUpStage }) {
  const t = useTranslations('Decision.stage');
  return <span className={`badge stage-${stage.toLowerCase().replace('_', '-')}`}>{t(stage)}</span>;
}

function ResultBadge({ result }: { result: OutcomeResultCode }) {
  const t = useTranslations('Decision.result');
  return <span className={`badge result-${result.toLowerCase().replace('_', '-')}`}>{t(result)}</span>;
}

export function DecisionLinks({ current }: { current: 'cases' | 'followUp' | 'limits' }) {
  const t = useTranslations('Decision.nav');
  const links = [
    ['cases', '/decision-cases'],
    ['followUp', '/decision-cases/follow-up'],
    ['limits', '/decision-cases/limits'],
  ] as const;
  return links
    .filter(([name]) => name !== current)
    .map(([name, href]) => (
      <Link key={name} className="button secondary" href={href}>
        {t(name)}
      </Link>
    ));
}

// ————— Plafonds de la personne —————

/** Un montant exact en centimes : un nombre à virgule arrondirait les plus grands. */
function cents(amount: string): bigint {
  const [whole = '0', part = ''] = amount.split('.');
  return BigInt(whole) * 100n + BigInt(part.padEnd(2, '0').slice(0, 2));
}
/** Ce qui empêche cette personne de prendre cette option : le plafond du dossier, ou un coût que personne n'a estimé. */
export function limitOn({ approval }: Case, option: Case['options'][number]): 'overLimit' | 'costUnknown' | null {
  if (approval === null || approval.unlimited || option.kind === 'DO_NOTHING') return null;
  if (approval.limit === null) return 'overLimit';
  if (option.estimatedCost === null || option.currency !== approval.currency) return 'costUnknown';
  return cents(option.estimatedCost) > cents(approval.limit) ? 'overLimit' : null;
}

// ————— Valeur de référence —————

/** Le point de départ : un chiffre versé au dossier, ou la situation en mots. */
export function BaselineText({ baseline, evidence, active }: { baseline: Baseline; evidence: Case['evidence']; active: Active }) {
  const t = useTranslations('Decision.case');
  if (baseline.kind === 'STATEMENT') return <bdi>{baseline.statement}</bdi>;
  const cited = evidence.find(({ id }) => id === baseline.itemId);
  if (cited?.kind !== 'INDICATOR' || cited.result === null) return <span className="muted">{t('indicatorHidden')}</span>;
  return <Measure result={cited.result} resultId={cited.resultId} active={active} />;
}

function Measure({ result, resultId, active }: { result: IndicatorSummary; resultId: string; active: Active }) {
  const i = useTranslations('Indicators');
  return (
    <>
      <span className="figure">
        <strong>
          <IndicatorOutcome data={result} />
        </strong>
        <span>
          {i(`name.${result.code}`)}
          <IndicatorMarks {...result} />
        </span>
      </span>
      <p className="hint">
        <IndicatorPeriod period={result.period} active={active} />
      </p>
      <IndicatorGaps gaps={result.gaps} frozen />
      <Link href={`/indicators/results/${resultId}`}>{i('open')}</Link>
    </>
  );
}

// ————— Prévoir une action —————

export interface ActionDraft {
  summary: string;
  ownerId: string;
  dueOn: string;
}
export const emptyAction: ActionDraft = { summary: '', ownerId: '', dueOn: '' };

function OwnerSelect({ id, label, owners, value, onChange }: { id: string; label: string; owners: Case['owners']; value: string; onChange: (value: string) => void }) {
  const t = useTranslations('Decision.follow');
  const fleet = useTranslations('Fleet');
  return (
    <Labeled id={id} label={label} hint={t('ownerHint')}>
      <select id={id} required aria-describedby={`${id}-hint`} value={value} onChange={(event) => { onChange(event.target.value); }}>
        <option value="">{fleet('choose')}</option>
        {owners.map(({ membershipId, name }) => (
          <option key={membershipId} value={membershipId}>
            {name}
          </option>
        ))}
      </select>
    </Labeled>
  );
}

/** Quoi, qui, pour quand : la même saisie avec la décision et plus tard. */
export function ActionFields({
  owners,
  active,
  value,
  onChange,
}: {
  owners: Case['owners'];
  active: Active;
  value: ActionDraft;
  onChange: (value: ActionDraft) => void;
}) {
  const t = useTranslations('Decision.follow');
  return (
    <>
      <Labeled id="action-summary" label={t('summary')} hint={t('summaryHint')}>
        <input
          id="action-summary"
          required
          maxLength={textLimits.title}
          aria-describedby="action-summary-hint"
          value={value.summary}
          onChange={(event) => { onChange({ ...value, summary: event.target.value }); }}
        />
      </Labeled>
      <div className="grid-2">
        <OwnerSelect id="action-owner" label={t('owner')} owners={owners} value={value.ownerId} onChange={(ownerId) => { onChange({ ...value, ownerId }); }} />
        <Labeled id="action-due" label={t('dueOn')} hint={t('dueHint')}>
          <input
            id="action-due"
            type="date"
            required
            dir="ltr"
            min={todayIn(active.timeZone)}
            aria-describedby="action-due-hint"
            value={value.dueOn}
            onChange={(event) => { onChange({ ...value, dueOn: event.target.value }); }}
          />
        </Labeled>
      </div>
    </>
  );
}

function PlanForm({ data, active, onChanged }: { data: Case; active: Active; onChanged: () => Promise<void> }) {
  const t = useTranslations('Decision.follow');
  const [draft, setDraft] = useState(emptyAction);
  const { busy, refusal, done, send } = useSubmit();
  return (
    <details>
      <summary>{t('plan')}</summary>
      <form
        aria-label={t('plan')}
        onSubmit={(event) => {
          event.preventDefault();
          send(`/decision-cases/${data.id}/actions`, draft, async () => {
            setDraft(emptyAction);
            await onChanged();
            return t('planned');
          });
        }}
      >
        <ActionFields owners={data.owners} active={active} value={draft} onChange={setDraft} />
        <RefusalText answer={refusal} />
        <Done text={done} />
        <Submit busy={busy}>{t('planSubmit')}</Submit>
      </form>
    </details>
  );
}

// ————— Une action —————

function Proof({ proof }: { proof: NonNullable<Action['proof']> }) {
  const t = useTranslations('Decision.follow');
  const p = useTranslations('Decision.proof');
  const files = useTranslations('Attachments');
  switch (proof.kind) {
    case 'WORK_ORDER':
      return (
        <>
          {p('WORK_ORDER')}{' '}
          <Link href={`/work-orders/${proof.workOrderId}`}>
            <bdi>{t('number', { number: String(proof.number) })}</bdi>
          </Link>
        </>
      );
    case 'EXPENSE':
      return (
        <>
          {p('EXPENSE')} ·{' '}
          {proof.expense === null ? (
            <span className="muted">{t('expenseHidden')}</span>
          ) : (
            <>
              <CalendarDate value={proof.expense.spentOn} /> · <Money amount={proof.expense.amount} currency={proof.expense.currency} />
              {proof.expense.cancelled && <span className="reason">{t('expenseCancelled')}</span>}
            </>
          )}
        </>
      );
    case 'CONTRACT':
      return (
        <>
          {p('CONTRACT')}{' '}
          <Link href={`/contracts/${proof.contractId}`}>
            <bdi>{proof.code}</bdi>
          </Link>
          <span className="reason">{t('declaredDay')}</span>
        </>
      );
    case 'FILE':
      return (
        <>
          {files(`nature.${proof.nature}`)} · <bdi>{proof.fileName}</bdi> <span className="reason">{t('declaredDay')}</span>{' '}
          {proof.withdrawn ? <span className="badge defect-rejected">{files('withdrawn')}</span> : <OpenFile id={proof.attachmentId} name={proof.fileName} />}
        </>
      );
    case 'STATEMENT':
      return (
        <>
          <span className="reason">{t('declared')}</span>
          <span className="description">
            <bdi>{proof.statement}</bdi>
          </span>
        </>
      );
  }
}

function ActionItem({ one, data, active, canDecide, onChanged }: { one: Action; data: Case; active: Active; canDecide: boolean; onChanged: () => Promise<void> }) {
  const t = useTranslations('Decision.follow');
  const s = useTranslations('Decision.actionStatus');
  const e = useTranslations('Decision.actionEvent');
  const answers = one.mine && active.permissions.includes('decision_action.execute');
  return (
    <li>
      <div className="defect-head">
        <span className={`badge action-${one.status.toLowerCase()}`}>{s(one.status)}</span>
        {one.overdue && <span className="badge severity-high">{t('overdue')}</span>}
      </div>
      <p className="description">
        <strong>
          <bdi>{one.summary}</bdi>
        </strong>
      </p>
      <dl className="facts">
        <dt>{t('owner')}</dt>
        <dd>
          <Person one={one.owner} mine={one.mine} />
        </dd>
        <dt>{t('dueOn')}</dt>
        <dd>
          <CalendarDate value={one.dueOn} />
        </dd>
        {one.doneOn !== null && (
          <>
            <dt>{t('doneOn')}</dt>
            <dd>
              <CalendarDate value={one.doneOn} />
            </dd>
          </>
        )}
        {one.proof !== null && (
          <>
            <dt>{t('proof')}</dt>
            <dd>
              <Proof proof={one.proof} />
            </dd>
          </>
        )}
      </dl>
      <details>
        <summary>{t('history')}</summary>
        <ul className="history">
          {one.history.map((event) => (
            <li key={event.at + event.kind}>
              <Instant value={event.at} timeZone={active.timeZone} /> · {e(event.kind)} · <Person one={event.actor} />
              {event.kind === 'REASSIGNED' && (
                <>
                  {' · '}
                  {t('owner')} : <Person one={event.owner} />
                </>
              )}
              {event.kind === 'RESCHEDULED' && (
                <>
                  {' · '}
                  <CalendarDate value={event.dueOn} />
                </>
              )}
              {event.note !== null && (
                <>
                  {' · '}
                  <bdi>{event.note}</bdi>
                </>
              )}
            </li>
          ))}
        </ul>
      </details>
      {one.status === 'OPEN' && (canDecide || answers) && (
        <details>
          <summary>{t('done')}</summary>
          <DoneForm key={one.version} one={one} onChanged={onChanged} />
        </details>
      )}
      {one.status === 'OPEN' && canDecide && (
        <details>
          <summary>{t('change')}</summary>
          <ChangeForm key={one.version} one={one} owners={data.owners} active={active} onChanged={onChanged} />
        </details>
      )}
    </li>
  );
}

/** Dire l'action faite : un enregistrement d'abord ; à défaut une déclaration, montrée comme telle. */
function DoneForm({ one, onChanged }: { one: Action; onChanged: () => Promise<void> }) {
  const t = useTranslations('Decision.follow');
  const p = useTranslations('Decision.proof');
  const files = useTranslations('Attachments');
  const fleet = useTranslations('Fleet');
  const locale = useLocale();
  const { data: proofs, failure } = useLoad<ActionProofsResponse>(`/decision-actions/${one.id}/proofs`);
  // « STATEMENT », « CONTRACT », ou le genre et l'identifiant de l'enregistrement.
  const [source, setSource] = useState('');
  const [statement, setStatement] = useState('');
  const [doneOn, setDoneOn] = useState('');
  const { busy, refusal, send } = useSubmit();
  if (failure) return <Failed failure={failure} />;
  if (!proofs) return <Loading />;
  const [kind, recordId] = source.split(':');
  const dated = kind === 'STATEMENT' || kind === 'CONTRACT' || kind === 'FILE';
  const proof =
    kind === 'WORK_ORDER'
      ? { kind, workOrderId: recordId }
      : kind === 'EXPENSE'
        ? { kind, expenseId: recordId }
        : kind === 'CONTRACT'
          ? { kind, doneOn }
          : kind === 'FILE'
            ? { kind, attachmentId: recordId, doneOn }
            : { kind, statement, doneOn };
  const field = (name: string) => `${name}-${one.id}`;
  return (
    <form
      aria-label={t('done')}
      onSubmit={(event) => {
        event.preventDefault();
        send(`/decision-actions/${one.id}/changes`, { to: 'DONE', version: one.version, proof, note: null }, async () => {
          await onChanged();
          return '';
        });
      }}
    >
      <Labeled id={field('proof')} label={t('proof')} hint={t('proofHint')}>
        <select id={field('proof')} required aria-describedby={`${field('proof')}-hint`} value={source} onChange={(event) => { setSource(event.target.value); }}>
          <option value="">{fleet('choose')}</option>
          {proofs.workOrders.map(({ id, number, assetCode, closedOn }) => (
            <option key={id} value={`WORK_ORDER:${id}`}>
              {p('WORK_ORDER')} {t('number', { number: String(number) })} · {assetCode} · {dateText(locale, closedOn)}
            </option>
          ))}
          {proofs.expenses.map(({ id, spentOn, category, amount, currency }) => (
            <option key={id} value={`EXPENSE:${id}`}>
              {p('EXPENSE')} · {dateText(locale, spentOn)} · {category} · {decimalText(locale, amount, 2)} {currency}
            </option>
          ))}
          {proofs.files.map(({ id, fileName, nature, addedOn }) => (
            <option key={id} value={`FILE:${id}`}>
              {p('FILE')} · {files(`nature.${nature}`)} · {fileName} · {dateText(locale, addedOn)}
            </option>
          ))}
          {proofs.contractChanged && <option value="CONTRACT">{p('CONTRACT')}</option>}
          <option value="STATEMENT">{p('STATEMENT')}</option>
        </select>
      </Labeled>
      {kind === 'STATEMENT' && (
        <Labeled id={field('statement')} label={t('statement')} hint={t('statementHint')}>
          <textarea
            id={field('statement')}
            required
            maxLength={textLimits.text}
            aria-describedby={`${field('statement')}-hint`}
            value={statement}
            onChange={(event) => { setStatement(event.target.value); }}
          />
        </Labeled>
      )}
      {dated && (
        <Labeled id={field('done-on')} label={t('doneOn')}>
          <input
            id={field('done-on')}
            type="date"
            required
            dir="ltr"
            min={proofs.decidedOn}
            max={proofs.today}
            value={doneOn}
            onChange={(event) => { setDoneOn(event.target.value); }}
          />
        </Labeled>
      )}
      <p className="hint">{t('doneHint')}</p>
      <RefusalText answer={refusal} />
      <Submit busy={busy}>{t('doneSubmit')}</Submit>
    </form>
  );
}

const changes = ['RESCHEDULED', 'REASSIGNED', 'CANCELLED'] as const;

function ChangeForm({ one, owners, active, onChanged }: { one: Action; owners: Case['owners']; active: Active; onChanged: () => Promise<void> }) {
  const t = useTranslations('Decision.follow');
  const g = useTranslations('Decision.follow.gesture');
  const [to, setTo] = useState<(typeof changes)[number]>('RESCHEDULED');
  const [dueOn, setDueOn] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const [note, setNote] = useState('');
  const { busy, refusal, send } = useSubmit();
  const field = (name: string) => `${name}-${one.id}`;
  const body = {
    to,
    version: one.version,
    note,
    ...(to === 'RESCHEDULED' && { dueOn }),
    ...(to === 'REASSIGNED' && { ownerId }),
  };
  return (
    <form
      aria-label={t('change')}
      onSubmit={(event) => {
        event.preventDefault();
        send(`/decision-actions/${one.id}/changes`, body, async () => {
          await onChanged();
          return '';
        });
      }}
    >
      <Labeled id={field('gesture')} label={t('changeKind')}>
        <select id={field('gesture')} value={to} onChange={(event) => { setTo(event.target.value as (typeof changes)[number]); }}>
          {changes.map((kind) => (
            <option key={kind} value={kind}>
              {g(kind)}
            </option>
          ))}
        </select>
      </Labeled>
      {to === 'RESCHEDULED' && (
        <Labeled id={field('new-due')} label={t('newDueOn')}>
          <input id={field('new-due')} type="date" required dir="ltr" min={todayIn(active.timeZone)} value={dueOn} onChange={(event) => { setDueOn(event.target.value); }} />
        </Labeled>
      )}
      {to === 'REASSIGNED' && (
        <OwnerSelect
          id={field('new-owner')}
          label={t('newOwner')}
          owners={owners.filter(({ membershipId }) => membershipId !== one.owner.membershipId)}
          value={ownerId}
          onChange={setOwnerId}
        />
      )}
      <Labeled id={field('note')} label={t('note')} hint={t(to === 'REASSIGNED' ? 'noteOptional' : 'noteRequired')}>
        <input
          id={field('note')}
          required={to !== 'REASSIGNED'}
          maxLength={textLimits.note}
          aria-describedby={`${field('note')}-hint`}
          value={note}
          onChange={(event) => { setNote(event.target.value); }}
        />
      </Labeled>
      <RefusalText answer={refusal} />
      <Submit busy={busy}>{t('changeSubmit')}</Submit>
    </form>
  );
}

// ————— Sur la fiche d'un dossier décidé —————

export function CaseFollowUp({
  data,
  active,
  canDecide,
  canPrepare,
  onChanged,
}: {
  data: Case;
  active: Active;
  canDecide: boolean;
  canPrepare: boolean;
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations('Decision.follow');
  const suite = data.followUp;
  const choice = data.decisions.find(({ kind }) => kind === 'CHOICE');
  if (suite === null || !choice) return null;
  const chosen = data.options.find(({ id }) => id === choice.optionId);
  const nothingToDo = chosen?.kind === 'DO_NOTHING';
  const closed = suite.stage === 'CLOSED';
  // Changer ou clore une décision demande le plafond qu'il fallait pour la prendre.
  const capped = canDecide && chosen !== undefined && limitOn(data, chosen) !== null;
  const decides = canDecide && !capped;
  return (
    <div className="grid-2 align-start">
      <section {...card('time')} aria-labelledby="actions-title">
        <h2 id="actions-title">{t('actions')}</h2>
        <p className="hint">{t(nothingToDo ? 'nothingToDo' : 'actionsHint')}</p>
        {capped && !closed && <p className="reason">{t('capped')}</p>}
        {!nothingToDo && suite.actions.length === 0 && <p className="muted">{t('noAction')}</p>}
        {suite.actions.length > 0 && (
          <ul className="defect-list">
            {suite.actions.map((one) => (
              <ActionItem key={one.id} one={one} data={data} active={active} canDecide={decides} onChanged={onChanged} />
            ))}
          </ul>
        )}
        {!nothingToDo && !closed && (canDecide || canPrepare) && <PlanForm data={data} active={active} onChanged={onChanged} />}
      </section>
      <section {...card('evidence')} aria-labelledby="results-title">
        <h2 id="results-title">{t('results')}</h2>
        <p>
          <StageBadge stage={suite.stage} />{' '}
          {suite.reviewOn !== null &&
            t.rich(suite.reviewDue ? 'reviewDue' : 'reviewComing', { date: () => <CalendarDate value={suite.reviewOn ?? ''} /> })}
        </p>
        <dl className="facts">
          <dt>{t('expected')}</dt>
          <dd className="description">
            <bdi>{choice.expectedEffect}</bdi>
          </dd>
          <dt>{t('baseline')}</dt>
          <dd>
            {choice.baseline === null ? (
              <span className="muted">{t('noBaseline')}</span>
            ) : (
              <BaselineText baseline={choice.baseline} evidence={data.evidence} active={active} />
            )}
          </dd>
        </dl>
        {suite.outcomes.map((one) => (
          <OutcomeItem key={one.position} one={one} before={baselineFigure(data, choice.baseline)} active={active} />
        ))}
        {!closed && decides && <Review data={data} suite={suite} choice={choice} nothingToDo={nothingToDo} active={active} onChanged={onChanged} />}
        {!closed && !decides && suite.reviewDue && <p className="hint">{t('waitingReview')}</p>}
      </section>
    </div>
  );
}

/** Le chiffre de départ, si la personne peut le lire. */
function baselineFigure(data: Case, baseline: Baseline | null): IndicatorSummary | null {
  if (baseline?.kind !== 'INDICATOR') return null;
  const cited = data.evidence.find(({ id }) => id === baseline.itemId);
  return cited?.kind === 'INDICATOR' ? cited.result : null;
}

/** Ce qui rend deux chiffres moins comparables : dit à côté, jamais corrigé en silence. */
function Comparability({ before, after }: { before: IndicatorSummary; after: IndicatorSummary }) {
  const t = useTranslations('Decision.follow');
  const [first, second] = [daysOf(before.period), daysOf(after.period)];
  return (
    <>
      {before.version !== after.version && <p className="warning">{t('otherFormula', { before: String(before.version), after: String(after.version) })}</p>}
      {first !== second && <p className="warning">{t('otherLength', { before: first, after: second })}</p>}
    </>
  );
}

function OutcomeItem({ one, before, active }: { one: Outcome; before: IndicatorSummary | null; active: Active }) {
  const t = useTranslations('Decision.follow');
  const d = useTranslations('Decision.case');
  return (
    <article aria-label={t('review', { position: String(one.position) })} className="outcome">
      <h3>
        {t('review', { position: String(one.position) })} <ResultBadge result={one.result} />
      </h3>
      <p className="description">
        <bdi>{one.observation}</bdi>
      </p>
      {one.measure.state === 'HIDDEN' && <p className="muted">{d('indicatorHidden')}</p>}
      {one.measure.state === 'READ' && (
        <>
          <Measure result={one.measure.result} resultId={one.measure.resultId} active={active} />
          {before !== null && <Comparability before={before} after={one.measure.result} />}
        </>
      )}
      <ActualCostFacts cost={one.cost} active={active} />
      <dl className="facts">
        {one.distortions !== null && (
          <>
            <dt>{t('distortions')}</dt>
            <dd className="description">
              <bdi>{one.distortions}</bdi>
            </dd>
          </>
        )}
        {one.lesson !== null && (
          <>
            <dt>{t('lesson')}</dt>
            <dd className="description">
              <bdi>{one.lesson}</bdi>
            </dd>
          </>
        )}
        <dt>{t('reviewedBy')}</dt>
        <dd>
          <Person one={one.reviewer} /> · <Instant value={one.reviewedAt} timeZone={active.timeZone} />
          {one.byDecider && <span className="reason">{t('byDecider')}</span>}
        </dd>
        {one.nextReviewOn !== null && (
          <>
            <dt>{t('nextReview')}</dt>
            <dd>
              <CalendarDate value={one.nextReviewOn} />
            </dd>
          </>
        )}
      </dl>
    </article>
  );
}

/** La revue, ou ce qui empêche encore de la faire. */
function Review({
  data,
  suite,
  choice,
  nothingToDo,
  active,
  onChanged,
}: {
  data: Case;
  suite: FollowUp;
  choice: Case['decisions'][number];
  nothingToDo: boolean;
  active: Active;
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations('Decision.follow');
  if (!suite.reviewDue) return <p className="hint">{t('reviewLater')}</p>;
  if (suite.actions.some(({ status }) => status === 'OPEN')) return <p className="reason">{t('finishFirst')}</p>;
  // Rien de fait, ou aucun point de départ : l'effet de la décision ne se juge pas.
  const reason = !nothingToDo && !suite.actions.some(({ status }) => status === 'DONE') ? 'onlyNotDone' : choice.baseline === null ? 'onlyNoBaseline' : null;
  return <ReviewForm data={data} suite={suite} reason={reason} measured={choice.baseline?.kind === 'INDICATOR'} active={active} onChanged={onChanged} />;
}

function ReviewForm({
  data,
  suite,
  reason,
  measured,
  active,
  onChanged,
}: {
  data: Case;
  suite: FollowUp;
  reason: 'onlyNotDone' | 'onlyNoBaseline' | null;
  /** La référence est un chiffre : il se recalcule pour comparer. */
  measured: boolean;
  active: Active;
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations('Decision.follow');
  const cost = useTranslations('Decision.costs');
  const r = useTranslations('Decision.result');
  const c = useTranslations('Decision.case');
  const [result, setResult] = useState<OutcomeResultCode | ''>(reason === null ? '' : 'NOT_MEASURABLE');
  const [observation, setObservation] = useState('');
  const [from, setFrom] = useState(suite.measureFrom);
  const [to, setTo] = useState(suite.today);
  const [distortions, setDistortions] = useState('');
  const [lesson, setLesson] = useState('');
  const [nextReviewOn, setNextReviewOn] = useState('');
  const [counting, setCounting] = useState(false);
  const [costs, setCosts] = useState(() => actualDraftOf(suite.outcomes));
  const { busy, refusal, send } = useSubmit();
  const judged = result === 'CONFIRMED' || result === 'NOT_CONFIRMED';
  const body = {
    result,
    observation,
    period: measured && judged ? { from, to } : null,
    distortions,
    lesson,
    nextReviewOn: nextReviewOn === '' ? null : nextReviewOn,
    costs: counting ? actualCostOf(costs) : null,
  };
  return (
    <form
      aria-labelledby="review-title"
      onSubmit={(event) => {
        event.preventDefault();
        send(`/decision-cases/${data.id}/outcomes`, body, async () => {
          await onChanged();
          return '';
        });
      }}
    >
      <h3 id="review-title">{t('reviewTitle')}</h3>
      <p className="hint">{t('reviewLead')}</p>
      {reason !== null && <p className="reason">{t(reason)}</p>}
      <fieldset className="field">
        <legend>{t('verdict')}</legend>
        {outcomeResults.map((one) => (
          <label key={one} className="check">
            <input
              type="radio"
              name="result"
              required
              disabled={reason !== null && one !== 'NOT_MEASURABLE'}
              checked={result === one}
              onChange={() => { setResult(one); }}
            />
            <span>
              {r(one)} · <span className="muted">{t(`meaning.${one}`)}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {measured && judged && (
        <>
          <p className="hint">{t('measureHint')}</p>
          <div className="grid-2">
            <Labeled id="review-from" label={c('indicatorFrom')}>
              <input id="review-from" type="date" required dir="ltr" min={suite.measureFrom} max={suite.today} value={from} onChange={(event) => { setFrom(event.target.value); }} />
            </Labeled>
            <Labeled id="review-to" label={c('indicatorTo')}>
              <input id="review-to" type="date" required dir="ltr" min={from} max={suite.today} value={to} onChange={(event) => { setTo(event.target.value); }} />
            </Labeled>
          </div>
        </>
      )}
      <Labeled id="review-observation" label={t('observation')} hint={t('observationHint')}>
        <textarea
          id="review-observation"
          required
          maxLength={textLimits.text}
          aria-describedby="review-observation-hint"
          value={observation}
          onChange={(event) => { setObservation(event.target.value); }}
        />
      </Labeled>
      <fieldset className="field">
        <legend>{cost('actualTitle')}</legend>
        <label className="check">
          <input type="checkbox" checked={counting} onChange={(event) => { setCounting(event.target.checked); }} />
          <span>{cost('count')}</span>
        </label>
        <p className="hint">{cost('countHint')}</p>
        {counting && <ActualCostFields caseId={data.id} active={active} value={costs} onChange={setCosts} />}
      </fieldset>
      <Labeled id="review-distortions" label={t('distortions')} hint={t('distortionsHint')}>
        <textarea
          id="review-distortions"
          maxLength={textLimits.text}
          aria-describedby="review-distortions-hint"
          value={distortions}
          onChange={(event) => { setDistortions(event.target.value); }}
        />
      </Labeled>
      <Labeled id="review-lesson" label={t('lesson')} hint={t(result === 'NOT_CONFIRMED' ? 'lessonRequired' : 'lessonHint')}>
        <textarea
          id="review-lesson"
          required={result === 'NOT_CONFIRMED'}
          maxLength={textLimits.observation}
          aria-describedby="review-lesson-hint"
          value={lesson}
          onChange={(event) => { setLesson(event.target.value); }}
        />
      </Labeled>
      <Labeled id="review-next" label={t('nextReview')} hint={t('nextHint')}>
        <input
          id="review-next"
          type="date"
          dir="ltr"
          min={tomorrowIn(active.timeZone)}
          aria-describedby="review-next-hint"
          value={nextReviewOn}
          onChange={(event) => { setNextReviewOn(event.target.value); }}
        />
      </Labeled>
      <p className="hint">{t('finalHint')}</p>
      <RefusalText answer={refusal} />
      <Submit busy={busy}>{t('reviewSubmit')}</Submit>
    </form>
  );
}

// ————— Le suivi de toutes les décisions —————

function CaseLink({ one }: { one: FollowUpResponse['reviews'][number]['case'] }) {
  const t = useTranslations('Decision.cases');
  return (
    <>
      <Link href={`/decision-cases/${one.id}`}>{t('number', { number: one.number })}</Link> · <bdi>{one.subject}</bdi>
      <p className="hint">
        <bdi>{one.question}</bdi>
      </p>
    </>
  );
}

export function FollowUpRegister({ asked }: { asked: Asked }) {
  const t = useTranslations('Decision.follow');
  const views = useTranslations('Views');
  const cost = useTranslations('Decision.costs');
  const c = useTranslations('Decision.cases');
  const r = useTranslations('Decision.result');
  const { active, failure } = useActive();
  const [show, setShow] = useState(askedOf(followUpShows, asked) ?? 'all');
  const { data, failure: loadFailure } = useLoad<FollowUpResponse>(active ? `/decision-follow-up?show=${show}` : null);
  const problem = failure ?? loadFailure;
  if (problem) return <Failed failure={problem} />;
  if (!active || !data) return <Loading />;
  const { confirmed, notConfirmed, notMeasurable } = data.results;
  const filter = ['decision_case.decide', 'decision_action.execute'].some((one) => active.permissions.includes(one)) && (
    <div className="filters" role="group" aria-label={t('filters')}>
      {followUpShows.map((one) => (
        <button key={one} type="button" className="secondary" aria-pressed={show === one} onClick={() => { setShow(one); }}>
          {t(`show.${one}`)}
        </button>
      ))}
    </div>
  );
  return (
    <div className="stack">
      <PageHead title={t('title')} lead={t('lead')}>
        <DecisionLinks current="followUp" />
      </PageHead>
      <Views label={views('sections')} tabs={[{ id: 'actions', label: views('tab.actions') }, { id: 'reviews', label: views('tab.reviews') }, { id: 'results', label: views('tab.results') }, { id: 'costs', label: views('tab.costs') }, { id: 'lessons', label: views('tab.lessons') }]}>
        <View id="results">
          <section {...card('evidence')} aria-labelledby="follow-results">
            <h2 id="follow-results">{t('allResults')}</h2>
            <p className="hint">{t('allResultsHint')}</p>
            {confirmed + notConfirmed + notMeasurable === 0 ? (
              <p className="muted">{t('noResult')}</p>
            ) : (
              <dl className="tiles">
                <Tile label={r('CONFIRMED')} value={confirmed}>
                  {t('meaning.CONFIRMED')}
                </Tile>
                <Tile label={r('NOT_CONFIRMED')} value={notConfirmed}>
                  {t('meaning.NOT_CONFIRMED')}
                </Tile>
                <Tile label={r('NOT_MEASURABLE')} value={notMeasurable}>
                  {t('meaning.NOT_MEASURABLE')}
                </Tile>
              </dl>
            )}
          </section>
        </View>
        <View id="actions" count={data.actions.filter(({ overdue }) => overdue).length}>
          <section {...card('time')} aria-labelledby="follow-actions">
            <h2 id="follow-actions">{t('openActions')}</h2>
            {filter}
            {data.actions.length === 0 ? (
              <p className="muted">{t(show === 'waiting' ? 'noneWaiting' : 'noOpenAction')}</p>
            ) : (
              <ShortList key={show} items={data.actions} cut={data.truncated.actions} text={({ summary, owner }) => [summary, owner.name]}>
                {(shown) => (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th scope="col">{t('summary')}</th>
                          <th scope="col">{t('dueOn')}</th>
                          <th scope="col">{t('owner')}</th>
                          <th scope="col">{c('case')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {shown.map((one) => (
                          <tr key={one.id}>
                            <td>
                              <bdi>{one.summary}</bdi>
                            </td>
                            <td>
                              <CalendarDate value={one.dueOn} />
                              {one.overdue && <span className="reason">{t('overdue')}</span>}
                            </td>
                            <td>
                              <Person one={one.owner} mine={one.mine} />
                            </td>
                            <td>
                              <CaseLink one={one.case} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </ShortList>
            )}
            {data.truncated.actions && <p className="hint">{t('truncated', { count: data.actions.length })}</p>}
          </section>
        </View>
        <View id="reviews" count={data.reviews.filter(({ overdue }) => overdue).length}>
          <section {...card('decision')} aria-labelledby="follow-reviews">
            <h2 id="follow-reviews">{t('reviews')}</h2>
            {filter}
            {data.reviews.length === 0 ? (
              <p className="muted">{t(show === 'waiting' ? 'noneWaiting' : 'noReview')}</p>
            ) : (
              <ShortList key={show} items={data.reviews} cut={data.truncated.reviews}>
                {(shown) => (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th scope="col">{c('case')}</th>
                          <th scope="col">{c('status')}</th>
                          <th scope="col">{t('reviewOn')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {shown.map((one) => (
                          <tr key={one.case.id}>
                            <td>
                              <CaseLink one={one.case} />
                            </td>
                            <td>
                              <StageBadge stage={one.stage} />
                            </td>
                            <td>
                              <CalendarDate value={one.reviewOn} />
                              {one.overdue && <span className="reason">{t('overdue')}</span>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </ShortList>
            )}
            {data.truncated.reviews && <p className="hint">{t('truncated', { count: data.reviews.length })}</p>}
          </section>
        </View>
        <View id="costs">
          <section {...card('money')} aria-labelledby="follow-costs">
            <h2 id="follow-costs">{cost('comparedTitle')}</h2>
            <p className="hint">{cost('comparedHint')}</p>
            <ComparedCosts costs={data.costs} truncated={data.truncated.costs} subject={(one) => <CaseLink one={one} />} />
          </section>
        </View>
        <View id="lessons">
          <section {...card('organization')} aria-labelledby="follow-lessons">
            <h2 id="follow-lessons">{t('lessons')}</h2>
            {data.lessons.length === 0 ? (
              <p className="muted">{t('noLesson')}</p>
            ) : (
              <ShortList items={data.lessons} tall text={({ lesson }) => [lesson]}>
                {(shown) => (
                  <ul className="defect-list">
                    {shown.map((one) => (
                      <li key={one.case.id + one.reviewedAt}>
                        <div className="defect-head">
                          <ResultBadge result={one.result} />
                        </div>
                        <p className="description">
                          <strong>
                            <bdi>{one.lesson}</bdi>
                          </strong>
                        </p>
                        <div>
                          <CaseLink one={one.case} />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </ShortList>
            )}
          </section>
        </View>
      </Views>
    </div>
  );
}

// ————— Plafonds de montant (S-17) —————

export function ApprovalLimits() {
  const t = useTranslations('Decision.limits');
  const role = useTranslations('Decision.role');
  const { active, failure } = useActive();
  const { data, failure: loadFailure, reload } = useLoad<ApprovalLimitsResponse>(active ? '/approval-limits' : null);
  const problem = failure ?? loadFailure;
  if (problem) return <Failed failure={problem} />;
  if (!active || !data) return <Loading />;
  const { policy } = data;
  return (
    <div className="stack">
      <PageHead title={t('title')} lead={t('lead')}>
        <DecisionLinks current="limits" />
      </PageHead>
      <section {...card('money')} aria-labelledby="limits-now">
        <h2 id="limits-now">{t('now')}</h2>
        {policy === null ? (
          <p className="warning">{t('none')}</p>
        ) : (
          <>
            <dl className="facts">
              {policy.limits.map(({ role: one, amount }) => (
                <div key={one} className="facts-row">
                  <dt>{role(one)}</dt>
                  <dd>{amount === null ? t('unlimited') : <Money amount={amount} currency={policy.currency} />}</dd>
                </div>
              ))}
            </dl>
            <p className="hint">
              {t.rich('setBy', {
                date: () => <Instant value={policy.setAt} timeZone={active.timeZone} />,
                name: () => (policy.setBy === null ? t('someone') : <bdi>{policy.setBy}</bdi>),
              })}
            </p>
          </>
        )}
        <p className="hint">{t('rules')}</p>
      </section>
      {data.canManage && <LimitsForm key={policy?.setAt ?? ''} data={data} onChanged={async () => { await reload(); }} />}
    </div>
  );
}

function LimitsForm({ data, onChanged }: { data: ApprovalLimitsResponse; onChanged: () => Promise<void> }) {
  const t = useTranslations('Decision.limits');
  const role = useTranslations('Decision.role');
  // Rien n'est rempli d'office : seuls les plafonds déjà fixés reviennent.
  const [rows, setRows] = useState(
    data.roles.map((one) => {
      const amount = data.policy?.limits.find((limit) => limit.role === one)?.amount;
      return { role: one, unlimited: amount === null, amount: amount ?? '' };
    }),
  );
  const { busy, refusal, send } = useSubmit();
  const change = (index: number, value: Partial<(typeof rows)[number]>) => {
    setRows(rows.map((one, at) => (at === index ? { ...one, ...value } : one)));
  };
  return (
    <section {...card('organization')} aria-labelledby="limits-form">
      <h2 id="limits-form">{t('set')}</h2>
      <form
        aria-labelledby="limits-form"
        onSubmit={(event) => {
          event.preventDefault();
          send('/approval-limits', { limits: rows.map((one) => ({ role: one.role, amount: one.unlimited ? null : one.amount })) }, async () => {
            await onChanged();
            return '';
          });
        }}
      >
        {rows.map((one, index) => (
          <fieldset key={one.role} className="field">
            <legend>{role(one.role)}</legend>
            <label className="check">
              <input type="checkbox" checked={one.unlimited} onChange={(event) => { change(index, { unlimited: event.target.checked }); }} />
              <span>{t('unlimited')}</span>
            </label>
            {!one.unlimited && (
              <Labeled id={`limit-${one.role}`} label={t('amount', { currency: data.currency })} hint={t('amountHint')}>
                <input
                  id={`limit-${one.role}`}
                  required
                  dir="ltr"
                  inputMode="decimal"
                  pattern="\d{1,16}(\.\d{1,2})?"
                  aria-describedby={`limit-${one.role}-hint`}
                  value={one.amount}
                  onChange={(event) => { change(index, { amount: event.target.value }); }}
                />
              </Labeled>
            )}
          </fieldset>
        ))}
        <p className="hint">{t('formHint')}</p>
        <RefusalText answer={refusal} />
        <Submit busy={busy}>{t('save')}</Submit>
      </form>
    </section>
  );
}
