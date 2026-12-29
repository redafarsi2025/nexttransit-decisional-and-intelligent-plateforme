'use client';

import type { DecisionCaseResponse } from '@nexttransit/contracts';
import { useTranslations } from 'next-intl';
import { card } from '../card';
import { CalendarDate } from './common';

/**
 * Synthèse du parcours d'un dossier, quel que soit son sujet.
 * Les libellés résument les enregistrements existants ; aucun état métier n'est recalculé ici.
 */
export function DecisionJourney({ data }: { data: DecisionCaseResponse }) {
  const t = useTranslations('Decision.journey');
  const status = useTranslations('Decision.actionStatus');
  const result = useTranslations('Decision.result');
  const currentOptions = data.options.filter(({ replacedBy }) => replacedBy === null);
  const decision = data.decisions.at(-1) ?? null;
  const chosen = decision?.optionId === null || decision === null
    ? null
    : data.options.find(({ id }) => id === decision.optionId) ?? null;
  const actions = data.followUp?.actions ?? [];
  const outcomes = data.followUp?.outcomes ?? [];
  const latestOutcome = outcomes.at(-1);
  const noExecution = decision?.kind === 'ABSTENTION' || chosen?.kind === 'DO_NOTHING';

  const source = data.originAlert !== null
    ? 'alert'
    : data.origin !== null
      ? 'defect'
      : data.contractNow !== null
        ? 'contract'
        : data.evidence.length > 0
          ? 'evidence'
          : 'unavailable';

  return (
    <section {...card('decision')} aria-labelledby="decision-journey-title">
      <h2 id="decision-journey-title">{t('title')}</h2>
      <dl className="facts">
        <dt>{t('origin')}</dt>
        <dd>{t(`source.${source}`)}</dd>
        <dt>{t('evidence')}</dt>
        <dd>{t('evidenceCount', { count: data.evidence.length })}</dd>
        <dt>{t('options')}</dt>
        <dd>{t('optionsCount', { count: currentOptions.length })}</dd>
        <dt>{t('decision')}</dt>
        <dd>
          {decision === null
            ? t('awaitingDecision')
            : decision.kind === 'ABSTENTION'
              ? t('abstention')
              : chosen === null
                ? t('choiceRecorded')
                : <><span>{t('choiceRecorded')}</span> · <bdi>{chosen.summary}</bdi></>}
        </dd>
        <dt>{t('outcome')}</dt>
        <dd>
          {latestOutcome === undefined
            ? t('outcomePending')
            : <>{t('outcomesCount', { count: outcomes.length })} · {result(latestOutcome.result)}</>}
        </dd>
      </dl>

      <div aria-labelledby="decision-requests-title">
        <h3 id="decision-requests-title">{t('execution')}</h3>
        {noExecution ? (
          <p className="muted">{t('noExecution')}</p>
        ) : actions.length === 0 ? (
          <p className="muted">{t('actionsNotPlanned')}</p>
        ) : (
          <ul className="defect-list">
            {actions.map((one) => (
              <li key={one.id}>
                <div className="defect-head">
                  <span className={`badge action-${one.status.toLowerCase()}`}>{status(one.status)}</span>
                </div>
                <p className="description"><strong><bdi>{one.summary}</bdi></strong></p>
                <dl className="facts">
                  <dt>{t('owner')}</dt>
                  <dd>{one.owner.name === null ? t('formerMember') : <bdi>{one.owner.name}</bdi>}</dd>
                  <dt>{t('dueOn')}</dt>
                  <dd><CalendarDate value={one.dueOn} /></dd>
                  <dt>{t('response')}</dt>
                  <dd>{one.proof === null ? t('responsePending') : t('responseRecorded')}</dd>
                </dl>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
