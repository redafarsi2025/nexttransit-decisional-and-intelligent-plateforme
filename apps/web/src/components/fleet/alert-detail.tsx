'use client';
// La fiche d'une alerte : le fait et ce que sa règle en sait, les gestes qui la font avancer, les alertes rapprochées,
// l'historique, et « Décider », qui ouvre un dossier prérempli. Ouvrir un dossier n'autorise et ne lance rien.
import {
  textLimits,
  alertOutcomes,
  alertVerdicts,
  outcomeVerdicts,
  listLimits,
  type AlertAction,
  type AlertCaseResponse,
  type AlertOutcome,
  type AlertResponse,
  type AlertVerdict,
  type DecisionOptionKindCode,
  type RuleCode,
} from '@nexttransit/contracts';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { Link } from '../../i18n/navigation';
import { card } from '../card';
import { AlertDue, AlertItem, AlertRecordLink, AlertSeverityBadge, AlertStatusBadge, AlertSubject, domainTone, Facts, Member, WindowText } from './alert-parts';
import { Done, Submit, useSubmit } from './asset-maintenance';
import { Hypothesis } from './availability';
import { Failed, Instant, Labeled, Loading, nowIn, PageHead, RefusalText, useActive, useLoad, type Active } from './common';
import { View, Views } from './views';

export function AlertDetail({ id }: { id: string }) {
  const t = useTranslations('Alerts');
  const views = useTranslations('Views');
  const { active, failure } = useActive();
  const { data, failure: loadFailure, reload } = useLoad<AlertResponse>(active ? `/alerts/${id}` : null);
  const [opened, setOpened] = useState<AlertCaseResponse | null>(null);
  const problem = failure ?? loadFailure;
  if (problem) {
    return (
      <div className="stack">
        <Failed failure={problem} />
        <p>
          <Link href="/alerts">{t('detail.back')}</Link>
        </p>
      </div>
    );
  }
  if (!active || !data) return <Loading />;
  const refresh = async () => {
    await reload();
  };
  return (
    <div className="stack">
      <p>
        <Link href="/alerts">{t('detail.back')}</Link>
      </p>
      <PageHead
        title={t('numbered', { number: String(data.number), name: t(`rule.${data.ruleCode}.name`) })}
        lead={
          <>
            <AlertSeverityBadge severity={data.severity} /> <AlertStatusBadge status={data.status} />
          </>
        }
      />
      <Views label={views('sections')} tabs={[{ id: 'fact', label: views('tab.fact') }, (data.canDecide || opened !== null) && { id: 'prepare', label: views('tab.prepare') }, { id: 'related', label: views('tab.related') }, { id: 'history', label: views('tab.history') }]}>
        <View id="fact">
          <div className="grid-2 align-start">
            <Finding data={data} active={active} />
            <Gestures key={data.version} data={data} active={active} onChanged={refresh} />
          </div>
        </View>
        {(data.canDecide || opened !== null) && (
          <View id="prepare">
            {opened !== null && <OpenedCase opened={opened} />}
            {data.canDecide && (
              <DecideForm
                key={`case-${String(data.version)}`}
                data={data}
                active={active}
                onOpened={async (answer) => {
                  setOpened(answer);
                  await reload();
                }}
              />
            )}
          </View>
        )}
        <View id="related" count={data.related.filter(({ alert }) => alert.status !== 'CLOSED').length}>
          <section {...card('evidence')} aria-labelledby="alert-related">
            <h2 id="alert-related">{t('detail.related')}</h2>
            <p className="hint">{t('detail.relatedHint')}</p>
            {data.related.length === 0 ? (
              <p className="muted">{t('detail.noRelated')}</p>
            ) : (
              <ul className="defect-list">
                {data.related.map(({ reason, alert }) => (
                  <AlertItem key={alert.id} alert={alert} active={active} note={t(`link.${reason}`)} />
                ))}
              </ul>
            )}
          </section>
        </View>
        <View id="history">
          <History data={data} active={active} />
        </View>
      </Views>
    </div>
  );
}

// ————— Le fait —————

function Finding({ data, active }: { data: AlertResponse; active: Active }) {
  const t = useTranslations('Alerts');
  return (
    <section {...card(domainTone[data.domain])} aria-labelledby="alert-finding">
      <h2 id="alert-finding">{t('detail.finding')}</h2>
      {data.facts !== null && <Facts facts={data.facts} subject={data.subject} active={active} />}
      {data.statement !== null && (
        <p className="description">
          <bdi>{data.statement}</bdi>
        </p>
      )}
      <p className="hint">{t(`rule.${data.ruleCode}.meaning`)}</p>
      {data.factsNow !== null && (
        <div className="notice">
          <p>{t('detail.factsNow')}</p>
          <Facts facts={data.factsNow} subject={data.subject} active={active} />
        </div>
      )}
      <dl className="facts">
        <dt>{t('about')}</dt>
        <dd>
          <AlertSubject subject={data.subject} />
          {data.record !== null && (
            <span className="block">
              <AlertRecordLink record={data.record} />
            </span>
          )}
        </dd>
        <dt>{t('detail.window')}</dt>
        <dd>
          <WindowText window={data.window} />
        </dd>
        <dt>{t('owner')}</dt>
        <dd>
          <Member one={data.owner} none={t('unowned')} />
        </dd>
        {data.status !== 'CLOSED' && (
          <>
            <dt>{t('dueAt')}</dt>
            <dd>
              <AlertDue alert={data} active={active} />
            </dd>
          </>
        )}
        {(data.escalation !== null || data.escalated) && (
          <>
            <dt>{t(data.escalated ? 'detail.escalatedTo' : 'detail.escalation')}</dt>
            <dd>
              <Member one={data.escalation} none={t('detail.nobody')} />
            </dd>
          </>
        )}
        <dt>{t('detail.verdict')}</dt>
        <dd>
          {data.verdict === null ? <span className="muted">{t('detail.notJudged')}</span> : t(`verdict.${data.verdict}`)}
          {data.verdict === 'CONFIRMED' && <span className="sub">{t(data.corroborated ? 'detail.corroborated' : 'detail.notCorroborated')}</span>}
        </dd>
        {data.outcome !== null && (
          <>
            <dt>{t('ended')}</dt>
            <dd>{t(`outcome.${data.outcome}`)}</dd>
          </>
        )}
        {data.raisedBy !== null && (
          <>
            <dt>{t('detail.raisedBy')}</dt>
            <dd>
              <Member one={data.raisedBy} none={t('detail.nobody')} />
            </dd>
          </>
        )}
        {data.recurrences > 0 && (
          <>
            <dt>{t('detail.recurrences')}</dt>
            <dd className="number">{data.recurrences}</dd>
          </>
        )}
        <dt>{t('detail.rule')}</dt>
        <dd>
          {t('ruleVersion', { code: data.ruleCode, version: String(data.ruleVersion) })}
          {data.checkedAt !== null && (
            <span className="sub">
              {t('detail.checkedAt')} <Instant value={data.checkedAt} timeZone={active.timeZone} />
            </span>
          )}
        </dd>
      </dl>
      {data.clearedAt !== null && data.status !== 'CLOSED' && (
        <p className="warning">
          {t.rich('detail.clearedText', { date: () => <Instant value={data.clearedAt} timeZone={active.timeZone} /> })}
        </p>
      )}
      {data.uncheckedAt !== null && data.status !== 'CLOSED' && (
        <p className="warning">
          {t.rich('detail.uncheckedText', { date: () => <Instant value={data.uncheckedAt} timeZone={active.timeZone} /> })}
        </p>
      )}
    </section>
  );
}

// ————— Les gestes —————

function Gestures({ data, active, onChanged }: { data: AlertResponse; active: Active; onChanged: () => Promise<void> }) {
  const t = useTranslations('Alerts.act');
  const a = useTranslations('Alerts');
  const { busy, refusal, send } = useSubmit();
  const act = (body: AlertAction | Record<string, unknown>) => {
    send(`/alerts/${data.id}/actions`, body, async () => {
      await onChanged();
      return '';
    });
  };
  const [ownerId, setOwnerId] = useState('');
  const [until, setUntil] = useState('');
  const [snoozeNote, setSnoozeNote] = useState('');
  const [verdict, setVerdict] = useState<AlertVerdict | ''>('');
  const [verifyNote, setVerifyNote] = useState('');
  const [outcome, setOutcome] = useState<AlertOutcome | ''>('');
  const [final, setFinal] = useState<AlertVerdict | ''>('');
  const [closeNote, setCloseNote] = useState('');
  const verdicts = outcome === '' ? alertVerdicts : outcomeVerdicts[outcome];
  const closed = data.status === 'CLOSED';
  return (
    <section {...card('decision')} aria-labelledby="alert-gestures">
      <h2 id="alert-gestures">{t('title')}</h2>
      {data.openCase !== null && (
        <p>
          {t('caseOpen')}{' '}
          <Link href={`/decision-cases/${data.openCase.id}`}>{a('caseNumber', { number: String(data.openCase.number) })}</Link>
        </p>
      )}
      {closed && <p className="hint">{t('closed')}</p>}
      {!closed && data.openCase === null && !active.permissions.includes('decision_case.prepare') && <p className="hint">{t('cannotPrepare')}</p>}
      {!closed && !data.canTreat && <p className="hint">{t('notAllowed')}</p>}
      {data.canTreat && (
        <>
          <RefusalText answer={refusal} />
          {data.status !== 'ACKNOWLEDGED' && (
            <div className="actions">
              <button type="button" disabled={busy} onClick={() => { act({ action: data.status === 'SNOOZED' ? 'RESUME' : 'ACKNOWLEDGE' }); }}>
                {t(data.status === 'SNOOZED' ? 'resume' : 'acknowledge')}
              </button>
            </div>
          )}
          <Gesture title={t('assign')} open={data.owner === null}>
            <form
              aria-label={t('assign')}
              onSubmit={(event) => {
                event.preventDefault();
                act({ action: 'ASSIGN', ownerId });
              }}
            >
              <Labeled id="alert-owner" label={a('owner')} hint={t('assignHint')}>
                <select id="alert-owner" required aria-describedby="alert-owner-hint" value={ownerId} onChange={(event) => { setOwnerId(event.target.value); }}>
                  <option value="">{t('choose')}</option>
                  {data.owners
                    .filter(({ membershipId }) => membershipId !== data.owner?.membershipId)
                    .map(({ membershipId, name }) => (
                      <option key={membershipId} value={membershipId}>
                        {name}
                      </option>
                    ))}
                </select>
              </Labeled>
              <Submit busy={busy}>{t('assignSubmit')}</Submit>
            </form>
          </Gesture>
          {data.status !== 'SNOOZED' && (
            <Gesture title={t('snooze')}>
              <form
                aria-label={t('snooze')}
                onSubmit={(event) => {
                  event.preventDefault();
                  act({ action: 'SNOOZE', until, note: snoozeNote });
                }}
              >
                <Labeled id="alert-until" label={t('until')} hint={t(data.severity === 'CRITICAL' ? 'untilCritical' : 'untilHint', { timeZone: active.timeZone })}>
                  <input
                    id="alert-until"
                    type="datetime-local"
                    required
                    dir="ltr"
                    min={nowIn(active.timeZone)}
                    aria-describedby="alert-until-hint"
                    value={until}
                    onChange={(event) => { setUntil(event.target.value); }}
                  />
                </Labeled>
                <Labeled id="alert-snooze-note" label={t('reason')}>
                  <input id="alert-snooze-note" required maxLength={textLimits.note} value={snoozeNote} onChange={(event) => { setSnoozeNote(event.target.value); }} />
                </Labeled>
                <Submit busy={busy}>{t('snoozeSubmit')}</Submit>
              </form>
            </Gesture>
          )}
          <Gesture title={t('verify')}>
            <form
              aria-label={t('verify')}
              onSubmit={(event) => {
                event.preventDefault();
                act({ action: 'VERIFY', verdict, note: verifyNote === '' ? null : verifyNote });
              }}
            >
              <VerdictSelect id="alert-verdict" hint={t('verifyHint')} offered={alertVerdicts} value={verdict} onChange={setVerdict} />
              <Labeled id="alert-verify-note" label={t('noteOptional')}>
                <input id="alert-verify-note" maxLength={textLimits.note} value={verifyNote} onChange={(event) => { setVerifyNote(event.target.value); }} />
              </Labeled>
              <Submit busy={busy}>{t('verifySubmit')}</Submit>
            </form>
          </Gesture>
          <Gesture title={t('close')}>
            <form
              aria-label={t('close')}
              onSubmit={(event) => {
                event.preventDefault();
                act({ action: 'CLOSE', outcome, verdict: final, note: closeNote === '' ? null : closeNote });
              }}
            >
              <Labeled id="alert-outcome" label={t('outcome')}>
                <select
                  id="alert-outcome"
                  required
                  value={outcome}
                  onChange={(event) => {
                    const next = event.target.value as AlertOutcome | '';
                    setOutcome(next);
                    // Une fausse alerte n'est jamais « confirmée » : le verdict impossible s'efface.
                    const allowed = next === '' ? alertVerdicts : outcomeVerdicts[next];
                    const [only] = allowed;
                    if (allowed.length === 1 && only !== undefined) setFinal(only);
                    else if (final !== '' && !allowed.includes(final)) setFinal('');
                  }}
                >
                  <option value="">{t('choose')}</option>
                  {alertOutcomes.map((one) => (
                    <option key={one} value={one}>
                      {a(`outcome.${one}`)}
                    </option>
                  ))}
                </select>
              </Labeled>
              <VerdictSelect id="alert-final" hint={t('finalHint')} offered={verdicts} value={final} onChange={setFinal} />
              <Labeled id="alert-close-note" label={outcome === 'ACTION_DONE' || outcome === '' ? t('noteOptional') : t('reason')}>
                <input
                  id="alert-close-note"
                  required={outcome !== 'ACTION_DONE' && outcome !== ''}
                  maxLength={textLimits.note}
                  value={closeNote}
                  onChange={(event) => { setCloseNote(event.target.value); }}
                />
              </Labeled>
              <p className="hint">{t('closeHint')}</p>
              <Submit busy={busy}>{t('closeSubmit')}</Submit>
            </form>
          </Gesture>
        </>
      )}
    </section>
  );
}

function Gesture({ title, open = false, children }: { title: string; open?: boolean; children: ReactNode }) {
  return (
    <details className="gesture" open={open}>
      <summary>{title}</summary>
      {children}
    </details>
  );
}

function VerdictSelect({
  id,
  hint,
  offered,
  value,
  onChange,
}: {
  id: string;
  hint: string;
  offered: readonly AlertVerdict[];
  value: AlertVerdict | '';
  onChange: (value: AlertVerdict | '') => void;
}) {
  const t = useTranslations('Alerts');
  return (
    <Labeled id={id} label={t('act.isTrue')} hint={hint}>
      <select id={id} required aria-describedby={`${id}-hint`} value={value} onChange={(event) => { onChange(event.target.value as AlertVerdict | ''); }}>
        <option value="">{t('act.choose')}</option>
        {offered.map((one) => (
          <option key={one} value={one}>
            {t(`verdict.${one}`)}
          </option>
        ))}
      </select>
    </Labeled>
  );
}

function History({ data, active }: { data: AlertResponse; active: Active }) {
  const t = useTranslations('Alerts');
  return (
    <section {...card('time')} aria-labelledby="alert-history">
      <h2 id="alert-history">{t('detail.history')}</h2>
      <ul className="history">
        {data.history.map((one, index) => (
          <li key={`${one.at}-${one.kind}-${String(index)}`}>
            <Instant value={one.at} timeZone={active.timeZone} /> {t(`event.${one.kind}`)}
            {one.owner !== null && (
              <>
                {' '}
                → <Member one={one.owner} none="" />
              </>
            )}
            {one.until !== null && (
              <>
                {' '}
                → <Instant value={one.until} timeZone={active.timeZone} />
              </>
            )}
            {one.outcome !== null && <> · {t(`outcome.${one.outcome}`)}</>}
            {one.verdict !== null && <> · {t(`verdict.${one.verdict}`)}</>}
            {' · '}
            {one.by === null ? <span className="muted">{t('detail.engine')}</span> : <Member one={one.by} none="" />}
            {one.note !== null && (
              <>
                {' · '}
                <bdi>{one.note}</bdi>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

// ————— « Décider » —————

/** Ce que l'écran sait proposer pour une règle ; pour les autres, seulement vérifier ou ne rien faire. */
const known = {
  'KP-TGT-01': { causes: ['a', 'b', 'c', 'd'], options: ['INSPECT', 'ACT', 'DO_NOTHING'] },
  'CN-END-01': { causes: ['a', 'b', 'c'], options: ['INSPECT', 'ACT', 'DO_NOTHING'] },
  'CX-STP-01': { causes: ['a', 'b', 'c', 'd'], options: ['INSPECT', 'ACT', 'DO_NOTHING'] },
  'CX-FUL-01': { causes: ['a', 'b', 'c', 'd'], options: ['INSPECT', 'ACT', 'DO_NOTHING'] },
  'CX-WKO-01': { causes: ['a', 'b', 'c'], options: ['INSPECT', 'ACT', 'DO_NOTHING'] },
  'CX-DEC-01': { causes: ['a', 'b', 'c'], options: ['INSPECT', 'ACT', 'DO_NOTHING'] },
  'P0-INS-02': { causes: ['a', 'b', 'c'], options: ['INSPECT', 'ACT', 'DO_NOTHING'] },
  'P0-INS-03': { causes: ['a', 'b', 'c'], options: ['INSPECT', 'ACT', 'DO_NOTHING'] },
  'P0-INS-04': { causes: ['a', 'b', 'c'], options: ['INSPECT', 'ACT', 'DO_NOTHING'] },
  'P0-FUL-01': { causes: ['a', 'b', 'c', 'd'], options: ['INSPECT', 'ACT', 'DO_NOTHING'] },
  'P0-FUL-02': { causes: ['a', 'b', 'c'], options: ['INSPECT', 'ACT', 'DO_NOTHING'] },
  'CAE-01': { causes: ['a', 'b', 'c', 'd'], options: ['INSPECT', 'ACT', 'DO_NOTHING'] },
  'CAE-02': { causes: ['a', 'b', 'c', 'd'], options: ['INSPECT', 'ACT', 'DO_NOTHING'] },
  'CAE-03': { causes: ['a', 'b', 'c', 'd'], options: ['INSPECT', 'ACT', 'DO_NOTHING'] },
  'CAE-04': { causes: ['a', 'b', 'c', 'd'], options: ['INSPECT', 'ACT', 'DO_NOTHING'] },
  'CAE-05': { causes: ['a', 'b', 'c', 'd'], options: ['INSPECT', 'ACT', 'DO_NOTHING'] },
  'CAE-06': { causes: ['a', 'b', 'c'], options: ['INSPECT', 'ACT', 'DO_NOTHING'] },
} as const;
type Known = keyof typeof known;
const isKnown = (code: RuleCode): code is Known => code in known;

interface Offered {
  kind: DecisionOptionKindCode;
  summary: string;
  consequences: string;
  kept: boolean;
}

/** Tout est proposé dans la langue de la personne, et relu par elle : rien ne part au dossier sans son accord. */
function usePrefill(data: AlertResponse) {
  const t = useTranslations('Alerts.prefill');
  const code = data.ruleCode;
  const subject = data.subject.label;
  // Les causes connues d'une cible manquée sont celles de la disponibilité ; un autre indicateur a les siennes, à écrire.
  const elsewhere = data.facts?.kind === 'INDICATOR_BELOW_TARGET' && data.facts.indicator !== 'FL-01';
  if (!isKnown(code) || elsewhere) {
    return {
      question: t('other.question', { subject }),
      causes: [] as string[],
      options: (['INSPECT', 'DO_NOTHING'] as const).map((kind) => ({
        kind,
        summary: t(`other.${kind}.summary`),
        consequences: t(`other.${kind}.consequences`),
        kept: true,
      })),
    };
  }
  const { causes, options } = known[code];
  // Les clés sont tenues par tests/alerts-messages.test.ts, dans les trois langues.
  const read = t as unknown as (key: string, values?: Record<string, string>) => string;
  return {
    question: read(`${code}.question`, { subject }),
    causes: causes.map((one) => read(`${code}.cause.${one}`)),
    options: options.map((kind) => ({
      kind,
      summary: read(`${code}.${kind}.summary`),
      consequences: read(`${code}.${kind}.consequences`),
      kept: true,
    })),
  };
}

function DecideForm({ data, active, onOpened }: { data: AlertResponse; active: Active; onOpened: (answer: AlertCaseResponse) => Promise<void> }) {
  const t = useTranslations('Alerts.decide');
  const a = useTranslations('Alerts');
  const d = useTranslations('Decision');
  const prefill = usePrefill(data);
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState(prefill.question);
  // Le délai de l'alerte, s'il court encore ; sinon la personne choisit.
  const [dueAt, setDueAt] = useState(
    data.dueAt !== null && Date.parse(data.dueAt) > Date.now() ? nowIn(active.timeZone, new Date(data.dueAt)) : '',
  );
  const [causes, setCauses] = useState(prefill.causes.map((text) => ({ text, kept: true })));
  const [ownCause, setOwnCause] = useState('');
  const [options, setOptions] = useState<Offered[]>(prefill.options);
  const [related, setRelated] = useState(
    data.related
      .filter(({ alert }) => alert.status !== 'CLOSED')
      .slice(0, listLimits.relatedAlerts)
      .map(({ alert }) => alert.id),
  );
  const { busy, refusal, send } = useSubmit();
  const change = (index: number, value: Partial<Offered>) => {
    setOptions(options.map((one, at) => (at === index ? { ...one, ...value } : one)));
  };
  return (
    <section {...card('decision')} aria-labelledby="decide-alert">
      <h2 id="decide-alert">{t('title')}</h2>
      <p>{t('lead')}</p>
      {!open && (
        <div className="actions">
          <button type="button" onClick={() => { setOpen(true); }}>
            {t('start')}
          </button>
        </div>
      )}
      {open && (
        <form
          aria-labelledby="decide-alert"
          onSubmit={(event) => {
            event.preventDefault();
            const body = {
              question,
              dueAt,
              related,
              causes: [...causes.filter(({ kept }) => kept).map(({ text }) => text), ...(ownCause.trim() === '' ? [] : [ownCause])],
              options: options
                .filter(({ kept }) => kept)
                .map(({ kind, summary, consequences }) => ({ kind, summary, consequences, estimatedCost: null, estimatedDelayHours: null })),
            };
            send(`/alerts/${data.id}/case`, body, async (answer) => {
              await onOpened(answer as AlertCaseResponse);
              return '';
            });
          }}
        >
          <Labeled id="decide-question" label={d('cases.question')} hint={d('cases.questionHint')}>
            <input id="decide-question" required maxLength={textLimits.note} aria-describedby="decide-question-hint" value={question} onChange={(event) => { setQuestion(event.target.value); }} />
          </Labeled>
          <Labeled id="decide-due" label={d('cases.dueBefore')} hint={d('cases.dueHint', { timeZone: active.timeZone })}>
            <input
              id="decide-due"
              type="datetime-local"
              required
              dir="ltr"
              min={nowIn(active.timeZone)}
              aria-describedby="decide-due-hint"
              value={dueAt}
              onChange={(event) => { setDueAt(event.target.value); }}
            />
          </Labeled>

          <h3>{t('gap')}</h3>
          {data.facts === null ? <p className="description"><bdi>{data.statement}</bdi></p> : <Facts facts={data.facts} active={active} />}
          <p className="hint">{t('gapHint')}</p>

          <h3>{t('impacts')}</h3>
          <p className="hint">{t(`impact.${data.subject.kind === 'ASSET' ? 'ASSET' : data.subject.kind === 'CONTRACT' ? 'CONTRACT' : 'NODE'}`)}</p>

          <fieldset className="field">
            <legend>{t('related')}</legend>
            {data.related.length === 0 && <p className="muted">{a('detail.noRelated')}</p>}
            {data.related.length > listLimits.relatedAlerts && <p className="hint">{t('relatedLimit', { max: listLimits.relatedAlerts })}</p>}
            {data.related.map(({ alert, reason }) => (
              <label key={alert.id} className="check">
                <input
                  type="checkbox"
                  checked={related.includes(alert.id)}
                  disabled={related.length >= listLimits.relatedAlerts && !related.includes(alert.id)}
                  onChange={(event) => {
                    setRelated(event.target.checked ? [...related, alert.id] : related.filter((one) => one !== alert.id));
                  }}
                />
                <span>
                  {a('numbered', { number: String(alert.number), name: a(`rule.${alert.ruleCode}.name`) })} · {a(`link.${reason}`)}
                </span>
              </label>
            ))}
          </fieldset>

          <fieldset className="field">
            <legend>
              {t('causes')} <Hypothesis />
            </legend>
            <p className="hint">{t(causes.length === 0 ? 'noCause' : 'causesHint')}</p>
            {causes.map(({ text, kept }, index) => (
              <label key={text} className="check">
                <input
                  type="checkbox"
                  checked={kept}
                  onChange={(event) => {
                    setCauses(causes.map((one, at) => (at === index ? { ...one, kept: event.target.checked } : one)));
                  }}
                />
                <span>{text}</span>
              </label>
            ))}
            <Labeled id="decide-cause" label={t('ownCause')}>
              <input id="decide-cause" maxLength={textLimits.note} value={ownCause} onChange={(event) => { setOwnCause(event.target.value); }} />
            </Labeled>
          </fieldset>

          <h3>{t('options')}</h3>
          <p className="hint">{t('optionsHint')}</p>
          <div className="grid-3">
            {options.map((one, index) => (
              <fieldset key={one.kind} className="field">
                <legend>{d(`optionKind.${one.kind}`)}</legend>
                <label className="check">
                  <input type="checkbox" checked={one.kept} onChange={(event) => { change(index, { kept: event.target.checked }); }} />
                  <span>{t('keep')}</span>
                </label>
                <Labeled id={`decide-summary-${one.kind}`} label={d('case.summary')}>
                  <input
                    id={`decide-summary-${one.kind}`}
                    required={one.kept}
                    disabled={!one.kept}
                    maxLength={textLimits.title}
                    value={one.summary}
                    onChange={(event) => { change(index, { summary: event.target.value }); }}
                  />
                </Labeled>
                <Labeled id={`decide-consequences-${one.kind}`} label={d('case.consequences')}>
                  <textarea
                    id={`decide-consequences-${one.kind}`}
                    required={one.kept}
                    disabled={!one.kept}
                    maxLength={textLimits.text}
                    rows={4}
                    value={one.consequences}
                    onChange={(event) => { change(index, { consequences: event.target.value }); }}
                  />
                </Labeled>
              </fieldset>
            ))}
          </div>

          <h3>{t('approvals')}</h3>
          <p className="hint">{t('approvalsText')}</p>
          <p className="warning">{t('nothingStarts')}</p>
          <RefusalText answer={refusal} />
          <Submit busy={busy}>{t('submit')}</Submit>
        </form>
      )}
    </section>
  );
}

/** Le dossier ouvert, et pour chaque indicateur cherché s'il a pu être versé, ou pourquoi non. */
function OpenedCase({ opened }: { opened: AlertCaseResponse }) {
  const t = useTranslations('Alerts.decide');
  const i = useTranslations('Indicators.name');
  return (
    <section {...card('decision')} aria-labelledby="case-opened">
      <h2 id="case-opened">{t('openedTitle')}</h2>
      <Done text={t('opened', { number: String(opened.number) })} />
      {opened.indicators.length > 0 && (
        <ul>
          {opened.indicators.map(({ code, state }) => (
            <li key={code}>
              {i(code)} · {t(`indicator.${state}`)}
            </li>
          ))}
        </ul>
      )}
      <div className="actions">
        <Link className="button" href={`/decision-cases/${opened.caseId}`}>
          {t('openCase')}
        </Link>
      </div>
    </section>
  );
}
