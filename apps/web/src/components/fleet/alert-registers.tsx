'use client';
// Le registre des exceptions (§14.12) et les réglages des règles (§14.11). Une exception ne demande rien à personne ;
// une alerte, si. Aucun délai ni seuil n'est appliqué sans qu'une personne du client l'ait confirmé.
import {
  alertDomains,
  alertSeverities,
  alertPolicyMaximum,
  isWholeUnit,
  waitDaysMaximum,
  type AlertDomain,
  type AlertRulesResponse,
  type AlertSeverity,
  type ExceptionsResponse,
} from '@nexttransit/contracts';
import { useLocale, useTranslations } from 'next-intl';
import { Fragment, useState } from 'react';
import { Link } from '../../i18n/navigation';
import { card } from '../card';
import { AlertRecordLink, AlertSeverityBadge, AlertStatusBadge, AlertSubject, domainTone, Facts, Member, WindowText } from './alert-parts';
import { AlertLinks, queryOf } from './alerts';
import { Done, Submit, useSubmit } from './asset-maintenance';
import { Hypothesis } from './availability';
import { decimalText, Failed, Instant, Labeled, Loading, PageHead, RefusalText, useActive, useLoad, type Active } from './common';
import { ShortList, View, Views } from './views';

// ————— Registre des exceptions —————

interface Choice {
  state: 'open' | 'ended';
  domain: AlertDomain | '';
  node: string;
  responsible: string;
  page: number;
}

export function ExceptionRegister() {
  const views = useTranslations('Views');
  const t = useTranslations('Alerts.exceptions');
  const a = useTranslations('Alerts');
  const { active, failure } = useActive();
  const [choice, setChoice] = useState<Choice>({ state: 'open', domain: '', node: '', responsible: '', page: 1 });
  const { data, failure: loadFailure } = useLoad<ExceptionsResponse>(active ? `/exceptions?${queryOf({ ...choice })}` : null);
  const problem = failure ?? loadFailure;
  if (problem) return <Failed failure={problem} />;
  if (!active || !data) return <Loading />;
  const pick = (change: Partial<Choice>) => { setChoice({ ...choice, page: 1, ...change }); };
  // Une règle qui n'a rien pu dire : « aucune exception » serait trompeur sans cet avertissement.
  const silent = data.checks.filter(({ succeededAt, failed, awaiting }) => succeededAt === null || failed || awaiting).length;
  return (
    <div className="stack">
      <PageHead title={t('title')} lead={t('lead')}>
        <AlertLinks current="exceptions" />
      </PageHead>
      {silent > 0 && <p className="warning">{t('silentRules', { count: silent })}</p>}
      <Views label={views('sections')} tabs={[{ id: 'list', label: views('tab.list') }, { id: 'verified', label: views('tab.verified') }]}>
        <View id="list">
          <section {...card('organization')} aria-labelledby="exceptions-list">
            <h2 id="exceptions-list">{t(choice.state === 'open' ? 'open' : 'ended')}</h2>
            <div className="filters">
              {(['open', 'ended'] as const).map((state) => (
                <button key={state} type="button" className="secondary" aria-pressed={choice.state === state} onClick={() => { pick({ state }); }}>
                  {t(state)}
                </button>
              ))}
            </div>
            <div className="grid-3">
              <Labeled id="exceptions-domain" label={a('filter.domain')}>
                <select id="exceptions-domain" value={choice.domain} onChange={(event) => { pick({ domain: event.target.value as AlertDomain | '' }); }}>
                  <option value="">{a('filter.everyDomain')}</option>
                  {alertDomains.map((one) => (
                    <option key={one} value={one}>
                      {a(`domain.${one}`)}
                    </option>
                  ))}
                </select>
              </Labeled>
              <Labeled id="exceptions-place" label={t('place')}>
                <select id="exceptions-place" value={choice.node} onChange={(event) => { pick({ node: event.target.value }); }}>
                  <option value="">{t('everyPlace')}</option>
                  {data.places.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </Labeled>
              <Labeled id="exceptions-responsible" label={a('owner')}>
                <select id="exceptions-responsible" value={choice.responsible} onChange={(event) => { pick({ responsible: event.target.value }); }}>
                  <option value="">{t('everyone')}</option>
                  {data.responsibles.map(({ membershipId, name }) => (
                    <option key={membershipId} value={membershipId}>
                      {name}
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
                    {shown.map((one) => (
                      <ExceptionItem key={one.id} one={one} active={active} />
                    ))}
                  </ul>
                )}
              </ShortList>
            )}
            <p className="hint">{t('scopeHint')}</p>
          </section>
        </View>
        <View id="verified" count={silent}>
          <section {...card('evidence')} aria-labelledby="exceptions-checks">
            <h2 id="exceptions-checks">{t('checks')}</h2>
            <p className="hint">{t('checksHint')}</p>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">{t('rule')}</th>
                    <th scope="col">{t('checkedAt')}</th>
                    <th scope="col">{t('insufficient')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.checks.map(({ ruleCode, succeededAt, failed, awaiting, insufficient }) => (
                    <tr key={ruleCode}>
                      <th scope="row">
                        {a(`rule.${ruleCode}.name`)}
                        <span className="sub">{ruleCode}</span>
                      </th>
                      <td>
                        {succeededAt === null ? <span className="muted">{t('never')}</span> : <Instant value={succeededAt} timeZone={active.timeZone} />}
                        {failed && <span className="reason">{t('failed')}</span>}
                        {awaiting && <span className="reason">{t('awaiting')}</span>}
                      </td>
                      <td className="number-cell">{awaiting ? '–' : insufficient ?? <span className="muted">{a('masked')}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </View>
      </Views>
    </div>
  );
}

function ExceptionItem({ one, active }: { one: ExceptionsResponse['items'][number]; active: Active }) {
  const t = useTranslations('Alerts.exceptions');
  const a = useTranslations('Alerts');
  return (
    <li className={`tone-${domainTone[one.domain]}`}>
      <div className="defect-head">
        <span className="badge">{a(`domain.${one.domain}`)}</span>
        {one.endReason !== null && <span className="badge">{t(`end.${one.endReason}`)}</span>}
      </div>
      <h3>{a(`rule.${one.ruleCode}.name`)}</h3>
      <Facts facts={one.facts} subject={one.subject} active={active} />
      <dl className="facts facts-wide">
        <dt>{a('about')}</dt>
        <dd>
          <AlertSubject subject={one.subject} />
          <span className="block">
            <AlertRecordLink record={one.record} />
          </span>
        </dd>
        <dt>{a('detail.window')}</dt>
        <dd>
          <WindowText window={one.window} />
        </dd>
        <dt>{a('owner')}</dt>
        <dd>
          <Member one={one.responsible} none={a('unowned')} />
        </dd>
        <dt>{t('openedAt')}</dt>
        <dd>
          <Instant value={one.openedAt} timeZone={active.timeZone} />
        </dd>
        {one.endedAt !== null && (
          <>
            <dt>{t('endedAt')}</dt>
            <dd>
              <Instant value={one.endedAt} timeZone={active.timeZone} />
            </dd>
          </>
        )}
        <dt>{t('alert')}</dt>
        <dd>
          {one.alert === null ? (
            <span className="muted">{t('noAlert')}</span>
          ) : (
            <>
              <Link href={`/alerts/${one.alert.id}`}>{a('number', { number: String(one.alert.number) })}</Link>{' '}
              <AlertStatusBadge status={one.alert.status} />
            </>
          )}
        </dd>
      </dl>
    </li>
  );
}

// ————— Règles et délais —————

export function AlertRules() {
  const t = useTranslations('Alerts.rules');
  const name = useTranslations('Alerts');
  const views = useTranslations('Views');
  const { active, failure } = useActive();
  const { data, failure: loadFailure, reload } = useLoad<AlertRulesResponse>(active ? '/alert-rules' : null);
  const problem = failure ?? loadFailure;
  if (problem) return <Failed failure={problem} />;
  if (!active || !data) return <Loading />;
  const refresh = async () => {
    await reload();
  };
  return (
    <div className="stack">
      <PageHead title={t('title')} lead={t('lead')}>
        <AlertLinks current="rules" />
      </PageHead>
      {data.policy === null && (
        <p className="warning">
          <Hypothesis /> {t('unconfirmed')}
        </p>
      )}
      <Views label={views('sections')} tabs={[{ id: 'rules', label: views('tab.rules') }, { id: 'delays', label: views('tab.delays') }]}>
        <View id="rules">
          <section {...card('evidence')} aria-labelledby="rules-list">
            <h2 id="rules-list">{t('list')}</h2>
            <p className="hint">{t('listHint')}</p>
            <ShortList items={data.rules} text={({ code, domain }) => [code, name(`rule.${code}.name`), name(`domain.${domain}`)]}>
              {(shown) => (
                <ul className="defect-list">
                  {shown.map((one) => (
                    <RuleItem key={one.code} one={one} data={data} active={active} onChanged={refresh} />
                  ))}
                </ul>
              )}
            </ShortList>
          </section>
        </View>
        <View id="delays" count={data.policy === null ? 1 : 0}>
          <Policy data={data} active={active} onChanged={refresh} />
        </View>
      </Views>
    </div>
  );
}

const week = [1, 2, 3, 4, 5, 6, 7] as const;

function useDayName(): (day: number) => string {
  const locale = useLocale();
  // Le 5 janvier 2026 est un lundi.
  return (day) => new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 0, 4 + day)));
}

function Policy({ data, active, onChanged }: { data: AlertRulesResponse; active: Active; onChanged: () => Promise<void> }) {
  const t = useTranslations('Alerts.rules');
  const dayName = useDayName();
  const { policy, suggestedPolicy, canManage } = data;
  const shown = policy ?? suggestedPolicy;
  const [numbers, setNumbers] = useState({
    criticalHours: String(shown.criticalHours),
    highDays: String(shown.highDays),
    mediumDays: String(shown.mediumDays),
    criticalBudget: String(shown.criticalBudget),
  });
  const [restDays, setRestDays] = useState<number[]>(shown.restDays ?? []);
  const { busy, refusal, done, send } = useSubmit();
  return (
    <section {...card('organization')} aria-labelledby="alert-policy">
      <h2 id="alert-policy">{t('policy')}</h2>
      {policy !== null && (
        <p className="hint">
          {t.rich('confirmedBy', {
            date: () => <Instant value={policy.setAt} timeZone={active.timeZone} />,
            name: () => (policy.setBy === null ? t('someone') : <bdi>{policy.setBy}</bdi>),
          })}
        </p>
      )}
      {canManage ? (
        <form
          aria-labelledby="alert-policy"
          onSubmit={(event) => {
            event.preventDefault();
            send(
              '/alert-policy',
              {
                criticalHours: Number(numbers.criticalHours),
                highDays: Number(numbers.highDays),
                mediumDays: Number(numbers.mediumDays),
                criticalBudget: Number(numbers.criticalBudget),
                restDays,
              },
              async () => {
                await onChanged();
                return t('policySaved');
              },
            );
          }}
        >
          <div className="grid-2">
            {(['criticalHours', 'highDays', 'mediumDays', 'criticalBudget'] as const).map((name) => (
              <Labeled key={name} id={`policy-${name}`} label={t(name)} hint={t(`${name}Hint`)}>
                <input
                  id={`policy-${name}`}
                  type="number"
                  required
                  dir="ltr"
                  min={1}
                  max={alertPolicyMaximum[name]}
                  aria-describedby={`policy-${name}-hint`}
                  value={numbers[name]}
                  onChange={(event) => { setNumbers({ ...numbers, [name]: event.target.value }); }}
                />
              </Labeled>
            ))}
          </div>
          <fieldset className="field">
            <legend>{t('restDays')}</legend>
            {shown.restDays === null && <p className="hint">{t('restDaysUnknown')}</p>}
            <div className="checks">
              {week.map((day) => (
                <label key={day} className="check">
                  <input
                    type="checkbox"
                    checked={restDays.includes(day)}
                    onChange={(event) => { setRestDays(event.target.checked ? [...restDays, day].sort() : restDays.filter((one) => one !== day)); }}
                  />
                  <span>{dayName(day)}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <RefusalText answer={refusal} />
          <Done text={done} />
          <Submit busy={busy}>{t(policy === null ? 'policyConfirm' : 'policySave')}</Submit>
        </form>
      ) : (
        <dl className="facts">
          {(['criticalHours', 'highDays', 'mediumDays', 'criticalBudget'] as const).map((name) => (
            <div key={name} className="facts-row">
              <dt>{t(name)}</dt>
              <dd className="number">{shown[name]}</dd>
            </div>
          ))}
          <div className="facts-row">
            <dt>{t('restDays')}</dt>
            <dd>{shown.restDays === null ? <span className="muted">{t('notSet')}</span> : shown.restDays.length === 0 ? t('noRest') : shown.restDays.map(dayName).join(' · ')}</dd>
          </div>
        </dl>
      )}
    </section>
  );
}

type Rule = AlertRulesResponse['rules'][number];

function RuleItem({ one, data, active, onChanged }: { one: Rule; data: AlertRulesResponse; active: Active; onChanged: () => Promise<void> }) {
  const locale = useLocale();
  const t = useTranslations('Alerts.rules');
  const a = useTranslations('Alerts');
  return (
    <li className={`tone-${domainTone[one.domain]}`}>
      <details className="fold">
        <summary>
          <h3>{a(`rule.${one.code}.name`)}</h3>
          <span className="badge">{a(`domain.${one.domain}`)}</span>
          <span className={one.source === 'PERSON' || one.mode === 'ACTIVE' ? 'badge valid' : 'badge draft'}>
            {t(one.source === 'PERSON' ? 'person' : !one.raises ? 'registerOnly' : one.mode === 'ACTIVE' ? 'active' : 'observation')}
          </span>
          {one.severity !== null && <AlertSeverityBadge severity={one.severity} />}
          {one.awaiting && <span className="badge draft">{t('awaiting')}</span>}
        </summary>
        <p className="description">{a(`rule.${one.code}.meaning`)}</p>
        {one.awaiting && <p className="warning">{t('awaitingHint')}</p>}
        <dl className="facts">
          <dt>{a('detail.rule')}</dt>
          <dd>{a('ruleVersion', { code: one.code, version: String(one.version) })}</dd>
          {one.parameters.map(({ code, value }) => (
            <Fragment key={code}>
              <dt>{t(`parameter.${code}.label`, { currency: data.currency })}</dt>
              <dd className="number">{value === null ? <span className="muted">{t('notSet')}</span> : <bdi dir="ltr">{decimalText(locale, value)}</bdi>}</dd>
            </Fragment>
          ))}
          {one.source === 'ENGINE' && (
            <>
              <dt>{t('openExceptions')}</dt>
              <dd className="number">{one.openExceptions ?? <span className="muted">{a('masked')}</span>}</dd>
            </>
          )}
          {one.source === 'ENGINE' && one.raises && (
            <>
              <dt>{a('owner')}</dt>
              <dd>
                <Member one={one.responsible} none={t('nobody')} />
              </dd>
              <dt>{a('detail.escalation')}</dt>
              <dd>{one.escalation === null ? <span className="muted">{t('nobody')}</span> : <Member one={one.escalation} none="" />}</dd>
            </>
          )}
          {one.raises && (
            <>
              <dt>{t('verdicts')}</dt>
              <dd>
                {one.verdicts === null ? <span className="muted">{a('masked')}</span> : t('verdictCounts', one.verdicts)}
                <span className="sub">{t('verdictHint')}</span>
              </dd>
            </>
          )}
        </dl>
        {one.setBy !== null && (
          <p className="hint">
            {t.rich('setBy', {
              date: () => <Instant value={one.setBy?.at ?? null} timeZone={active.timeZone} />,
              name: () => (one.setBy?.name == null ? t('someone') : <bdi>{one.setBy.name}</bdi>),
            })}
          </p>
        )}
        {data.canManage && one.source === 'ENGINE' && one.raises && <RuleForm one={one} data={data} onChanged={onChanged} />}
      </details>
    </li>
  );
}

function RuleForm({ one, data, onChanged }: { one: Rule; data: AlertRulesResponse; onChanged: () => Promise<void> }) {
  const t = useTranslations('Alerts.rules');
  const a = useTranslations('Alerts');
  // Une personne partie ne se propose plus : la liste repart de « personne ».
  const still = (member: Rule['responsible']) => (member !== null && member.name !== null ? member.membershipId : '');
  const [mode, setMode] = useState(one.mode);
  const [severity, setSeverity] = useState<AlertSeverity>(one.severity ?? one.suggestedSeverity);
  const [waitDays, setWaitDays] = useState(String(one.waitDays));
  const [responsible, setResponsible] = useState<string>(still(one.responsible));
  const [escalation, setEscalation] = useState<string>(still(one.escalation));
  const [values, setValues] = useState<Partial<Record<string, string>>>(Object.fromEntries(one.parameters.map(({ code, value }) => [code, value ?? ''])));
  const { busy, refusal, done, send } = useSubmit();
  const id = (name: string) => `${name}-${one.code}`;
  const turningOn = mode === 'ACTIVE' && one.mode !== 'ACTIVE' ? (one.openExceptions ?? 0) : 0;
  return (
    <details>
      <summary>{t('set')}</summary>
      <form
        aria-label={t('set')}
        onSubmit={(event) => {
          event.preventDefault();
          send(
            `/alert-rules/${one.code}/settings`,
            {
              mode,
              severity,
              waitDays: Number(waitDays),
              responsibleId: responsible === '' ? null : responsible,
              escalationId: escalation === '' ? null : escalation,
              // Vide : retirée, jamais zéro.
              parameters: Object.fromEntries(Object.entries(values).filter(([, value]) => value !== '')),
            },
            async () => {
              await onChanged();
              return t('saved');
            },
          );
        }}
      >
        <Labeled id={id('mode')} label={t('mode')} hint={t(data.policy === null ? 'modePolicy' : 'modeHint')}>
          <select id={id('mode')} aria-describedby={`${id('mode')}-hint`} value={mode} onChange={(event) => { setMode(event.target.value as Rule['mode']); }}>
            <option value="OBSERVATION">{t('observation')}</option>
            <option value="ACTIVE" disabled={data.policy === null}>
              {t('active')}
            </option>
          </select>
        </Labeled>
        {one.parameters.length > 0 && (
          <fieldset className="field">
            <legend>{t('limits')}</legend>
            <p className="hint">
              {t('limitsHint')}
              {one.parameters.some(({ choice, code }) => one.parameters.some((other) => other.choice === choice && other.code !== code)) && (
                <> {t('oneIsEnough')}</>
              )}
            </p>
            <div className="grid-2">
              {one.parameters.map(({ code, unit, minimum, maximum, choice }) => (
                <Labeled key={code} id={id(code)} label={t(`parameter.${code}.label`, { currency: data.currency })} hint={t(`parameter.${code}.hint`)}>
                  <input
                    id={id(code)}
                    type="number"
                    dir="ltr"
                    min={minimum}
                    max={maximum}
                    step={isWholeUnit(unit) ? 1 : 0.01}
                    required={mode === 'ACTIVE' && one.parameters.every((other) => other.choice !== choice || (values[other.code] ?? '') === '')}
                    aria-describedby={`${id(code)}-hint`}
                    value={values[code] ?? ''}
                    onChange={(event) => { setValues({ ...values, [code]: event.target.value }); }}
                  />
                </Labeled>
              ))}
            </div>
          </fieldset>
        )}
        {turningOn > 0 && <p className="warning">{t('willRaise', { count: turningOn })}</p>}
        <div className="grid-2">
          <Labeled id={id('severity')} label={a('filter.severity')}>
            <select id={id('severity')} value={severity} onChange={(event) => { setSeverity(event.target.value as AlertSeverity); }}>
              {alertSeverities.map((level) => (
                <option key={level} value={level}>
                  {a(`severity.${level}`)}
                </option>
              ))}
            </select>
          </Labeled>
          <Labeled id={id('wait')} label={t('waitDays')} hint={t('waitDaysHint')}>
            <input
              id={id('wait')}
              type="number"
              required
              dir="ltr"
              min={0}
              max={waitDaysMaximum}
              aria-describedby={`${id('wait')}-hint`}
              value={waitDays}
              onChange={(event) => { setWaitDays(event.target.value); }}
            />
          </Labeled>
          <Labeled id={id('responsible')} label={a('owner')} hint={t('responsibleHint')}>
            <select
              id={id('responsible')}
              required={mode === 'ACTIVE'}
              aria-describedby={`${id('responsible')}-hint`}
              value={responsible}
              onChange={(event) => { setResponsible(event.target.value); }}
            >
              <option value="">{t('nobody')}</option>
              {data.members.map(({ membershipId, name }) => (
                <option key={membershipId} value={membershipId}>
                  {name}
                </option>
              ))}
            </select>
          </Labeled>
          <Labeled id={id('escalation')} label={a('detail.escalation')} hint={t('escalationHint')}>
            <select id={id('escalation')} aria-describedby={`${id('escalation')}-hint`} value={escalation} onChange={(event) => { setEscalation(event.target.value); }}>
              <option value="">{t('nobody')}</option>
              {data.members.map(({ membershipId, name }) => (
                <option key={membershipId} value={membershipId}>
                  {name}
                </option>
              ))}
            </select>
          </Labeled>
        </div>
        <RefusalText answer={refusal} />
        <Done text={done} />
        <Submit busy={busy}>{t('save')}</Submit>
      </form>
    </details>
  );
}
