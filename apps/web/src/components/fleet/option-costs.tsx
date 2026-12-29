'use client';
// Le prix de l'attente (§13.7, §14.13) : ce que coûte chaque choix d'un dossier, côte à côte, puis ce que la décision a
// vraiment coûté. « Non estimé », « masqué » et « pas réglé » restent trois mots à part, et jamais un zéro ; le risque de
// panne se dit sans chiffre. L'écran ne calcule aucun total : la base l'a fait.
import {
  amountPattern,
  listLimits,
  stopDaysPattern,
  textLimits,
  type ActualCostChoicesResponse,
  type ActualCostRequest,
  type DecisionCaseResponse,
  type DecisionOptionKindCode,
  type FollowUp,
  type FollowUpResponse,
  type OptionCostRequest,
  type OptionCourseCode,
} from '@nexttransit/contracts';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Link } from '../../i18n/navigation';
import { CalendarDate, dateText, decimalText, Failed, Instant, Labeled, Loading, Money, percentText, useLoad, type Active } from './common';

type Case = DecisionCaseResponse;
type Option = Case['options'][number];
type Costs = NonNullable<Option['costs']>;
type Cost = FollowUp['outcomes'][number]['cost'];

// ————— Les choix côte à côte —————

/** Les quatre choix à comparer pour un équipement, dans cet ordre. */
const compared: (OptionCourseCode | 'DO_NOTHING')[] = ['REPAIR', 'POSTPONE', 'REPLACE', 'DO_NOTHING'];
const comparedAs = ({ kind, course }: Option) => (kind === 'DO_NOTHING' ? 'DO_NOTHING' : course);

export function useOptionName() {
  const t = useTranslations('Decision');
  return ({ kind, course }: { kind: DecisionOptionKindCode; course: OptionCourseCode | null }) =>
    course === null ? t(`optionKind.${kind}`) : t(`course.${course}`);
}

/** Une déduction s'écrit avec son signe ; un montant déjà négatif garde le sien. */
const minus = (amount: string) => (/^0+(\.0+)?$/.test(amount) ? amount : `-${amount}`);

function CostLine({ line }: { line: Costs['lines'][number] }) {
  const t = useTranslations('Decision.costs');
  const locale = useLocale();
  const unknown = <span className="muted">{t('notEstimated')}</span>;
  if (line.kind !== 'STOP') {
    return (
      <li>
        <span>
          <bdi>{line.label}</bdi>
          {line.kind === 'RECOVERY' && <span className="hint">{t('deducted')}</span>}
        </span>
        <span>{line.amount === null ? unknown : <Money amount={line.kind === 'RECOVERY' ? minus(line.amount) : line.amount} currency={line.currency} />}</span>
      </li>
    );
  }
  const { daily } = line;
  const rate = daily.state === 'KNOWN' ? daily : null;
  let amount: ReactNode = unknown;
  if (line.amount !== null && rate !== null) amount = <Money amount={line.amount} currency={rate.currency} />;
  else if (line.days !== null && Number(line.days) === 0) amount = t('nothing');
  else if (line.days !== null && daily.state === 'HIDDEN') amount = <span className="muted">{t('masked')}</span>;
  return (
    <li>
      <span>
        {t('stop')}
        <span className="hint">
          {line.days === null ? t('daysUnsaid') : t('days', { days: Number(line.days), text: decimalText(locale, line.days) })}
          {line.days !== null && Number(line.days) > 0 && rate !== null && <> × <Money amount={rate.amount} currency={rate.currency} /></>}
        </span>
        {line.days !== null && Number(line.days) > 0 && daily.state === 'UNSET' && <span className="reason">{t('unset')}</span>}
        {line.amount === null && line.days !== null && rate !== null && <span className="reason">{t('otherCurrency')}</span>}
      </span>
      <span>{amount}</span>
    </li>
  );
}

function OptionCard({ option, chosen, onCorrect }: { option: Option; chosen: boolean; onCorrect: ((option: Option) => void) | null }) {
  const t = useTranslations('Decision.costs');
  const c = useTranslations('Decision.case');
  const name = useOptionName();
  const { costs, currency } = option;
  const total = costs === null ? option.estimatedCost : costs.net;
  // Aucune dépense dite n'est pas une dépense nulle ; « ne rien faire » n'en engage aucune.
  const unsaid = costs !== null && option.kind !== 'DO_NOTHING' && !costs.lines.some(({ kind }) => kind === 'EXPENSE');
  return (
    <article className={chosen ? 'choice chosen' : 'choice'} aria-label={option.summary}>
      <div className="defect-head">
        <span className="badge">{name(option)}</span>
        {chosen && <span className="badge case-decided">{c('chosen')}</span>}
      </div>
      <p className="description">
        <strong>
          <bdi>{option.summary}</bdi>
        </strong>
      </p>
      <p className="description">
        <bdi>{option.consequences}</bdi>
      </p>
      <ul className="cost-lines">
        {costs?.lines.map((line, index) => <CostLine key={index} line={line} />)}
        {unsaid && (
          <li>
            <span>
              {t('expense')}
              <span className="hint">{t('spendingUnsaid')}</span>
            </span>
            <span className="muted">{t('notEstimated')}</span>
          </li>
        )}
        {option.breakdownRisk && (
          <li>
            <span>
              {t('risk')}
              <span className="hint">{t('riskHint')}</span>
            </span>
            <strong>{t('notPriced')}</strong>
          </li>
        )}
      </ul>
      <p className="cost-total">
        <span>{t('total')}</span>
        <span>
          {total !== null && currency !== null ? (
            <Money amount={total} currency={currency} />
          ) : (
            <span className="muted">{t(costs?.hidden ? 'masked' : 'notEstimated')}</span>
          )}
        </span>
      </p>
      {costs !== null && option.kind !== 'DO_NOTHING' && option.estimatedCost !== null && option.estimatedCost !== total && currency !== null && (
        <p className="hint">{t.rich('toSpend', { amount: () => <Money amount={option.estimatedCost ?? ''} currency={currency} /> })}</p>
      )}
      <p className="hint">
        {t('delay', { delay: option.estimatedDelayHours === null ? c('notEstimated') : c('hours', { hours: option.estimatedDelayHours }) })}
      </p>
      <p className="hint"><strong>{c('reversibility')}:</strong> {c('reversibilityUnknown')}</p>
      {onCorrect && (
        <button type="button" className="secondary" onClick={() => { onCorrect(option); }}>
          {t('correct')}
        </button>
      )}
    </article>
  );
}

/** L'équipement maintenant : à l'arrêt, chaque jour d'attente coûte ; en marche, la panne reste possible et sans chiffre. */
function SubjectNow({ now, active }: { now: NonNullable<Case['subjectNow']>; active: Active }) {
  const t = useTranslations('Decision.costs');
  const { stoppedSince, daily } = now;
  return (
    <>
      <p className={stoppedSince === null ? 'description' : 'warning'}>
        {stoppedSince === null ? t('running') : t.rich('stopped', { since: () => <Instant value={stoppedSince} timeZone={active.timeZone} /> })}
      </p>
      <p className="hint">
        {daily.state === 'KNOWN' &&
          t.rich(daily.scope === 'ASSET' ? 'dailyAsset' : 'dailyClass', {
            amount: () => <Money amount={daily.amount} currency={daily.currency} />,
            from: () => <CalendarDate value={daily.validFrom} />,
          })}
        {daily.state === 'UNSET' && t.rich('dailyUnset', { link: (text) => <Link href="/downtime/rates">{text}</Link> })}
        {daily.state === 'HIDDEN' && t('dailyHidden')}
      </p>
    </>
  );
}

export function OptionsCompared({
  data,
  active,
  chosen,
  onCorrect,
}: {
  data: Case;
  active: Active;
  chosen: string | null | undefined;
  onCorrect: ((option: Option) => void) | null;
}) {
  const t = useTranslations('Decision.costs');
  const d = useTranslations('Decision');
  const c = useTranslations('Decision.case');
  const current = data.options.filter(({ replacedBy }) => replacedBy === null);
  const replaced = data.options.filter(({ replacedBy }) => replacedBy !== null);
  // Un dossier fini ne réclame plus les choix que personne n'a étudiés.
  const slots = data.subjectNow !== null && data.status !== 'DECIDED' && data.status !== 'DROPPED' ? compared : [];
  const shown = (one: Option) => <OptionCard key={one.id} option={one} chosen={one.id === chosen} onCorrect={onCorrect} />;
  const others = current.filter((one) => !compared.includes(comparedAs(one) as never));
  return (
    <>
      {data.subjectNow !== null && data.status !== 'DECIDED' && <SubjectNow now={data.subjectNow} active={active} />}
      {current.length === 0 && slots.length === 0 && <p className="muted">{c('noOptions')}</p>}
      <div className="choices">
        {compared.map((name) => {
          const mine = current.filter((one) => comparedAs(one) === name);
          if (mine.length > 0) return mine.map(shown);
          if (!slots.includes(name)) return null;
          return (
            <div key={name} className="choice missing-choice">
              <span className="badge">{name === 'DO_NOTHING' ? d('optionKind.DO_NOTHING') : d(`course.${name}`)}</span>
              <p className="muted">{t('notStudied')}</p>
            </div>
          );
        })}
        {others.map(shown)}
      </div>
      {current.some(({ costs }) => costs !== null) && <p className="hint">{t('frozen')}</p>}
      {replaced.length > 0 && (
        <details>
          <summary>{t('replaced', { count: replaced.length })}</summary>
          <div className="choices">
            {replaced.map((one) => (
              <OptionCard key={one.id} option={one} chosen={one.id === chosen} onCorrect={null} />
            ))}
          </div>
        </details>
      )}
    </>
  );
}

// ————— Saisir les lignes d'une option —————

export interface CostDraft {
  lines: { kind: 'EXPENSE' | 'RECOVERY'; label: string; amount: string }[];
  /** Vide : non estimé. */
  days: string;
}
const emptyLine = { kind: 'EXPENSE', label: '', amount: '' } as const;
export const emptyCosts: CostDraft = { lines: [emptyLine], days: '' };
/** Ce qu'on corrige revient dans le formulaire : tout, sauf les montants que la base calcule. */
export function draftOf({ costs, estimatedCost }: Option): CostDraft {
  if (costs === null) return { ...emptyCosts, lines: [{ ...emptyLine, amount: estimatedCost ?? '' }] };
  const lines = costs.lines.flatMap((line) => (line.kind === 'STOP' ? [] : [{ kind: line.kind, label: line.label, amount: line.amount ?? '' }]));
  const stop = costs.lines.find((line) => line.kind === 'STOP');
  return { lines: lines.length > 0 ? lines : [emptyLine], days: stop?.days ?? '' };
}
/** Une ligne laissée vide ne compte pas ; un montant vide reste « non estimé », jamais zéro. */
export function costsOf({ lines, days }: CostDraft, onAsset: boolean): OptionCostRequest | null {
  const written = lines.filter(({ label, amount }) => label.trim() !== '' || amount !== '');
  if (written.length === 0 && (!onAsset || days === '')) return null;
  return [
    ...written.map(({ kind, label, amount }) => ({ kind, label, amount: amount === '' ? null : amount })),
    ...(onAsset ? [{ kind: 'STOP' as const, days: days === '' ? null : days }] : []),
  ];
}

export function CostFields({ value, onAsset, onChange }: { value: CostDraft; onAsset: boolean; onChange: (value: CostDraft) => void }) {
  const t = useTranslations('Decision.costs');
  const change = (index: number, part: Partial<CostDraft['lines'][number]>) => {
    onChange({ ...value, lines: value.lines.map((line, at) => (at === index ? { ...line, ...part } : line)) });
  };
  return (
    <fieldset className="field">
      <legend>{t('lines')}</legend>
      <p className="hint">{t('linesHint')}</p>
      {value.lines.map((line, index) => (
        <div key={index} className="cost-row">
          <Labeled id={`cost-kind-${String(index)}`} label={t('lineKind')}>
            <select id={`cost-kind-${String(index)}`} value={line.kind} onChange={(event) => { change(index, { kind: event.target.value as 'EXPENSE' | 'RECOVERY' }); }}>
              <option value="EXPENSE">{t('expense')}</option>
              <option value="RECOVERY">{t('recovery')}</option>
            </select>
          </Labeled>
          <Labeled id={`cost-label-${String(index)}`} label={t('lineLabel')}>
            <input
              id={`cost-label-${String(index)}`}
              required={line.amount !== ''}
              maxLength={textLimits.title}
              value={line.label}
              onChange={(event) => { change(index, { label: event.target.value }); }}
            />
          </Labeled>
          <Labeled id={`cost-amount-${String(index)}`} label={t('lineAmount')}>
            <input
              id={`cost-amount-${String(index)}`}
              dir="ltr"
              inputMode="decimal"
              pattern={amountPattern}
              value={line.amount}
              onChange={(event) => { change(index, { amount: event.target.value }); }}
            />
          </Labeled>
          {value.lines.length > 1 && (
            <button type="button" className="link" onClick={() => { onChange({ ...value, lines: value.lines.filter((_, at) => at !== index) }); }}>
              {t('removeLine')}
            </button>
          )}
        </div>
      ))}
      <div className="actions">
        <button type="button" className="secondary" disabled={value.lines.length + Number(onAsset) >= listLimits.optionCosts} onClick={() => { onChange({ ...value, lines: [...value.lines, emptyLine] }); }}>
          {t('addLine')}
        </button>
      </div>
      {onAsset && (
        <Labeled id="cost-days" label={t('stopDays')} hint={t('stopDaysHint')}>
          <input
            id="cost-days"
            dir="ltr"
            inputMode="decimal"
            pattern={stopDaysPattern}
            aria-describedby="cost-days-hint"
            value={value.days}
            onChange={(event) => { onChange({ ...value, days: event.target.value }); }}
          />
        </Labeled>
      )}
    </fieldset>
  );
}

// ————— Coût réel, à la revue —————

function Gap({ gap, percent, currency }: { gap: string; percent: string | null; currency: string }) {
  const t = useTranslations('Decision.costs');
  const locale = useLocale();
  const side = gap.startsWith('-') ? 'less' : /^0+(\.0+)?$/.test(gap) ? 'same' : 'more';
  if (side === 'same') return <>{t('same')}</>;
  return (
    <>
      <Money amount={gap.replace('-', '')} currency={currency} /> {t(side)}
      {percent !== null && <> (<bdi dir="ltr">{percentText(locale, percent.replace('-', ''))}</bdi>)</>}
    </>
  );
}

export function ActualCostFacts({ cost, active }: { cost: Cost; active: Active }) {
  const t = useTranslations('Decision.costs');
  const locale = useLocale();
  if (cost.state === 'UNSAID') return <p className="muted">{t('actualUnsaid')}</p>;
  if (cost.state === 'HIDDEN') return <p className="muted">{t('actualHidden')}</p>;
  const { currency } = cost;
  const amount = (value: string | null) =>
    value !== null && currency !== null ? <Money amount={value} currency={currency} /> : <span className="muted">{t('notEstimated')}</span>;
  return (
    <>
      <h4>{t('actualTitle')}</h4>
      <ul className="cost-lines">
        {cost.lines.map((line, index) => {
          const missing = <span className="muted">{t('notEstimated')}</span>;
          if (line.kind === 'STOP') {
            return (
              <li key={index}>
                <span>
                  {t('stop')}
                  <span className="hint">
                    {t.rich('stopSince', { since: () => <Instant value={line.since} timeZone={active.timeZone} />, days: decimalText(locale, line.days) })}
                    {line.ongoing && <> · {t('stillStopped')}</>}
                    {line.planned && <> · {t('plannedStop')}</>}
                  </span>
                </span>
                <span>{line.amount !== null && line.currency !== null ? <Money amount={line.amount} currency={line.currency} /> : missing}</span>
              </li>
            );
          }
          return (
            <li key={index}>
              <span>
                <bdi>{line.kind === 'EXPENSE' ? line.category : line.label}</bdi>
                <span className="hint">
                  {line.kind === 'EXPENSE' ? <>{t('recorded')} · <CalendarDate value={line.spentOn} /></> : t(line.recovered ? 'declaredRecovery' : 'declared')}
                </span>
                {line.kind === 'EXPENSE' && line.cancelled && <span className="reason">{t('cancelledSince')}</span>}
              </span>
              <span>
                <Money amount={line.kind === 'DECLARED' && line.recovered ? minus(line.amount) : line.amount} currency={line.currency} />
              </span>
            </li>
          );
        })}
        {cost.lines.length === 0 && <li className="muted">{t('noCost')}</li>}
      </ul>
      <dl className="facts">
        <dt>{t('actual')}</dt>
        <dd>
          <strong>{amount(cost.total)}</strong>
          {!cost.complete && <span className="reason">{t('partial')}</span>}
        </dd>
        <dt>{t('expected')}</dt>
        <dd>{amount(cost.expected)}</dd>
        <dt>{t('gap')}</dt>
        <dd>
          {cost.gap !== null && currency !== null ? (
            <Gap gap={cost.gap} percent={cost.gapPercent} currency={currency} />
          ) : (
            <span className="muted">{t(`noGap.${cost.gapBlocked ?? 'UNKNOWN'}`)}</span>
          )}
        </dd>
      </dl>
    </>
  );
}

type ActualLine = Extract<Cost, { state: 'READ' }>['lines'][number];
export interface ActualDraft {
  expenses: string[];
  stops: string[];
  declared: { recovered: boolean; label: string; amount: string }[];
  complete: boolean | null;
  /** Le relevé d'avant, tel que figé : une ligne que la liste ne montre plus doit pouvoir se décocher. */
  before: ActualLine[];
}
/** Chaque revue redit tout le coût depuis la décision : le relevé d'avant revient, à compléter, sauf ce qui a été annulé. */
export function actualDraftOf(outcomes: FollowUp['outcomes']): ActualDraft {
  const last = outcomes.findLast(({ cost }) => cost.state === 'READ')?.cost;
  const lines = last?.state === 'READ' ? last.lines : [];
  return {
    expenses: lines.flatMap((line) => (line.kind === 'EXPENSE' && !line.cancelled ? [line.expenseId] : [])),
    stops: lines.flatMap((line) => (line.kind === 'STOP' ? [line.downtimeId] : [])),
    declared: lines.flatMap((line) => (line.kind === 'DECLARED' ? [{ recovered: line.recovered, label: line.label, amount: line.amount }] : [])),
    complete: null,
    before: lines,
  };
}
export const actualCostOf = ({ expenses, stops, declared, complete }: ActualDraft): ActualCostRequest => ({
  complete: complete === true,
  lines: [
    ...expenses.map((expenseId) => ({ kind: 'EXPENSE' as const, expenseId: expenseId as never })),
    ...stops.map((downtimeId) => ({ kind: 'STOP' as const, downtimeId: downtimeId as never })),
    ...declared.map((line) => ({ kind: 'DECLARED' as const, ...line })),
  ],
});

const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((one) => one !== id) : [...list, id]);

export function ActualCostFields({ caseId, active, value, onChange }: { caseId: string; active: Active; value: ActualDraft; onChange: (value: ActualDraft) => void }) {
  const t = useTranslations('Decision.costs');
  const locale = useLocale();
  const { data, failure } = useLoad<ActualCostChoicesResponse>(`/decision-cases/${caseId}/costs`);
  if (failure) return <Failed failure={failure} />;
  if (!data) return <Loading />;
  const change = (index: number, part: Partial<ActualDraft['declared'][number]>) => {
    onChange({ ...value, declared: value.declared.map((line, at) => (at === index ? { ...line, ...part } : line)) });
  };
  const readable = data.readable.expenses && data.readable.stops;
  const dropped = value.before.filter((line) => line.kind === 'EXPENSE' && line.cancelled).length;
  const listed = new Set<string>([...data.expenses.map(({ id }) => id), ...data.stops.map(({ downtimeId }) => downtimeId)]);
  const keptExpenses = value.before.flatMap((line) => (line.kind === 'EXPENSE' && !line.cancelled && !listed.has(line.expenseId) ? [{ ...line, id: line.expenseId, proof: false }] : []));
  const keptStops = value.before.flatMap((line) => (line.kind === 'STOP' && !listed.has(line.downtimeId) ? [line] : []));
  const full = value.expenses.length + value.stops.length + value.declared.length >= listLimits.reviewCosts;
  return (
    <>
      <fieldset className="field">
        <legend>{t('recordedExpenses')}</legend>
        {!data.readable.expenses && <p className="muted">{t('expensesHidden')}</p>}
        {data.readable.expenses && data.expenses.length === 0 && <p className="muted">{t('noExpense')}</p>}
        {dropped > 0 && <p className="warning">{t('cancelledDropped', { count: dropped })}</p>}
        {[...data.expenses, ...keptExpenses].map((one) => (
          <label key={one.id} className="check">
            <input type="checkbox" disabled={full && !value.expenses.includes(one.id)} checked={value.expenses.includes(one.id)} onChange={() => { onChange({ ...value, expenses: toggle(value.expenses, one.id) }); }} />
            <span>
              {dateText(locale, one.spentOn)} · <bdi>{one.category}</bdi> · <Money amount={one.amount} currency={one.currency} />
              {one.proof && <span className="hint">{t('proof')}</span>}
            </span>
          </label>
        ))}
      </fieldset>
      <fieldset className="field">
        <legend>{t('stopsSince')}</legend>
        {!data.readable.stops && <p className="muted">{t('stopsHidden')}</p>}
        {data.readable.stops && data.stops.length === 0 && <p className="muted">{t('noStop')}</p>}
        {[...data.stops, ...keptStops].map((one) => (
          <label key={one.downtimeId} className="check">
            <input type="checkbox" disabled={full && !value.stops.includes(one.downtimeId)} checked={value.stops.includes(one.downtimeId)} onChange={() => { onChange({ ...value, stops: toggle(value.stops, one.downtimeId) }); }} />
            <span>
              {t.rich('stopSince', { since: () => <Instant value={one.since} timeZone={active.timeZone} />, days: decimalText(locale, one.days) })}
              {one.ongoing && <> · {t('stillStopped')}</>}
              {one.planned && <> · {t('plannedStop')}</>} ·{' '}
              {one.amount !== null && one.currency !== null ? <Money amount={one.amount} currency={one.currency} /> : <span className="muted">{t('notEstimated')}</span>}
            </span>
          </label>
        ))}
      </fieldset>
      {data.truncated && <p className="warning">{t('truncated')}</p>}
      <fieldset className="field">
        <legend>{t('declaredLines')}</legend>
        <p className="hint">{t('declaredHint')}</p>
        {value.declared.map((line, index) => (
          <div key={index} className="cost-row">
            <Labeled id={`declared-kind-${String(index)}`} label={t('lineKind')}>
              <select id={`declared-kind-${String(index)}`} value={line.recovered ? 'RECOVERY' : 'EXPENSE'} onChange={(event) => { change(index, { recovered: event.target.value === 'RECOVERY' }); }}>
                <option value="EXPENSE">{t('spent')}</option>
                <option value="RECOVERY">{t('recovered')}</option>
              </select>
            </Labeled>
            <Labeled id={`declared-label-${String(index)}`} label={t('lineLabel')}>
              <input id={`declared-label-${String(index)}`} required maxLength={textLimits.title} value={line.label} onChange={(event) => { change(index, { label: event.target.value }); }} />
            </Labeled>
            <Labeled id={`declared-amount-${String(index)}`} label={t('lineAmount')}>
              <input
                id={`declared-amount-${String(index)}`}
                required
                dir="ltr"
                inputMode="decimal"
                pattern={amountPattern}
                value={line.amount}
                onChange={(event) => { change(index, { amount: event.target.value }); }}
              />
            </Labeled>
            <button type="button" className="link" onClick={() => { onChange({ ...value, declared: value.declared.filter((_, at) => at !== index) }); }}>
              {t('removeLine')}
            </button>
          </div>
        ))}
        <div className="actions">
          <button type="button" className="secondary" disabled={full} onClick={() => { onChange({ ...value, declared: [...value.declared, { recovered: false, label: '', amount: '' }] }); }}>
            {t('addLine')}
          </button>
        </div>
      </fieldset>
      <fieldset className="field">
        <legend>{t('completeAsk')}</legend>
        {([true, false] as const).map((one) => (
          <label key={String(one)} className="check">
            <input type="radio" name="complete" required disabled={one && !readable} checked={value.complete === one} onChange={() => { onChange({ ...value, complete: one }); }} />
            <span>{t(one ? 'completeYes' : 'completeNo')}</span>
          </label>
        ))}
        {!readable && <p className="hint">{t('completeBlocked')}</p>}
      </fieldset>
    </>
  );
}

// ————— Prévu et réel, pour toutes les décisions —————

export function ComparedCosts({ costs, truncated, subject }: { costs: FollowUpResponse['costs']; truncated: boolean; subject: (one: FollowUpResponse['costs'][number]['case']) => ReactNode }) {
  const t = useTranslations('Decision.costs');
  const c = useTranslations('Decision.cases');
  if (costs.length === 0) return <p className="muted">{t('noCompared')}</p>;
  return (
    <>
    <div className="table-wrap">
      <table className="stacked">
        <thead>
          <tr>
            <th scope="col">{c('case')}</th>
            <th scope="col">{t('expected')}</th>
            <th scope="col">{t('actual')}</th>
            <th scope="col">{t('gap')}</th>
          </tr>
        </thead>
        <tbody>
          {costs.map((one) => (
            <tr key={one.case.id}>
              <td>{subject(one.case)}</td>
              <td data-label={t('expected')}>
                <Money amount={one.expected} currency={one.currency} />
              </td>
              <td data-label={t('actual')}>
                <Money amount={one.actual} currency={one.currency} />
              </td>
              <td data-label={t('gap')}>
                <Gap gap={one.gap} percent={one.gapPercent} currency={one.currency} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    {truncated && <p className="hint">{t('comparedTruncated', { count: costs.length })}</p>}
    </>
  );
}
