'use client';
// Saisie d'un plan d'entretien : le travail, et tous les combien. Aucun intervalle, préavis ni tolérance n'est proposé :
// l'entreprise donne les siens.
import { textLimits, type ServiceCriterionKindCode, type ServicePlansResponse } from '@nexttransit/contracts';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { post } from '../../lib/api';
import { systemAnswer, systemCodeOf, SystemField } from './asset-systems';
import { Labeled, RefusalText } from './common';
import { SubmitButton, useSend } from './fleet-settings';
import { useServiceUnit, type Systems } from './service-parts';

export type Plan = ServicePlansResponse['items'][number];
type Margins = Record<'interval' | 'notice' | 'tolerance', string>;

const empty: Margins = { interval: '', notice: '', tolerance: '' };
const parts = ['interval', 'notice', 'tolerance'] as const;

export function ServicePlanForm({
  id,
  target,
  plan,
  kinds,
  systems,
  children,
  onSaved,
  onClose,
}: {
  /** Préfixe des champs : plusieurs formulaires peuvent être ouverts sur la même page. */
  id: string;
  /** Un nouveau plan : sa cible ; `null` tant qu'elle n'est pas choisie. */
  target: { classId: string | null; assetId: string | null; replacesId: string | null } | null;
  /** Le plan à modifier : sa cible ne change pas. */
  plan?: Plan;
  /** Les compteurs de la classe ou de l'actif, puis les jours. */
  kinds: readonly ServiceCriterionKindCode[];
  systems: Systems;
  /** Le choix de la cible, au-dessus des autres champs. */
  children?: ReactNode;
  onSaved: () => Promise<void>;
  onClose: () => void;
}) {
  const t = useTranslations('Services');
  const fleet = useTranslations('Fleet');
  const unit = useServiceUnit();
  const [name, setName] = useState(plan?.name ?? '');
  const [work, setWork] = useState(plan?.work ?? '');
  const [systemCode, setSystemCode] = useState(plan ? systemAnswer(plan.systemCode) : '');
  const [given, setGiven] = useState<Partial<Record<ServiceCriterionKindCode, Margins | undefined>>>(() =>
    Object.fromEntries((plan?.criteria ?? []).map(({ kind, interval, notice, tolerance }) => [kind, { interval, notice, tolerance }])),
  );
  const { busy, refusal, send } = useSend();
  const offered = [...new Set([...kinds, ...(plan?.criteria ?? []).map(({ kind }) => kind)])];
  // Un compteur coché pour une classe ne vaut plus si la classe choisie ensuite ne le porte pas.
  const criteria = offered.flatMap((kind) => {
    const margins = given[kind];
    return margins ? [{ kind, ...margins }] : [];
  });
  const content = { name, work, systemCode: systemCodeOf(systemCode), criteria };
  return (
    <form
      className="inline-form"
      onSubmit={send(
        () => (plan ? post(`/service-plans/${plan.id}/revise`, { version: plan.version, ...content }) : post('/service-plans', { ...target, ...content })),
        async () => {
          await onSaved();
          onClose();
        },
      )}
    >
      {plan && <p className="hint">{t('form.reviseHint')}</p>}
      {children}
      <Labeled id={`${id}-name`} label={t('form.name')} hint={t('form.nameHint')}>
        <input id={`${id}-name`} required maxLength={textLimits.name} autoComplete="off" aria-describedby={`${id}-name-hint`} value={name} onChange={(event) => { setName(event.target.value); }} />
      </Labeled>
      <Labeled id={`${id}-work`} label={t('form.work')} hint={t('form.workHint')}>
        <textarea id={`${id}-work`} required maxLength={textLimits.text} aria-describedby={`${id}-work-hint`} value={work} onChange={(event) => { setWork(event.target.value); }} />
      </Labeled>
      <SystemField id={`${id}-system`} label={t('form.system')} hint={t('form.systemHint')} systems={systems} value={systemCode} onChange={setSystemCode} />
      <fieldset className="field">
        <legend>{t('form.criteria')}</legend>
        <p className="hint">{t('form.criteriaHint')}</p>
        {offered.map((kind) => {
          const margins = given[kind];
          return (
            <div key={kind}>
              <label className="check">
                <input
                  type="checkbox"
                  // Au moins un : sans intervalle, le plan n'annoncerait rien.
                  required={criteria.length === 0}
                  checked={margins !== undefined}
                  onChange={(event) => {
                    setGiven({ ...given, [kind]: event.target.checked ? empty : undefined });
                  }}
                />
                {t(`kind.${kind}`)}
              </label>
              {margins && (
                <div className="grid-3">
                  {parts.map((part) => (
                    <Labeled key={part} id={`${id}-${kind}-${part}`} label={t('form.inUnit', { label: t(`form.${part}`), unit: unit(kind) })}>
                      <input
                        id={`${id}-${kind}-${part}`}
                        required
                        inputMode="decimal"
                        pattern={kind === 'DAYS' ? String.raw`\d{1,5}` : String.raw`\d{1,9}(\.\d{1,3})?`}
                        dir="ltr"
                        autoComplete="off"
                        aria-describedby={`${id}-margins-hint`}
                        value={margins[part]}
                        onChange={(event) => { setGiven({ ...given, [kind]: { ...margins, [part]: event.target.value } }); }}
                      />
                    </Labeled>
                  ))}
                </div>
              )}
            </div>
          );
        })}
        <p className="hint" id={`${id}-margins-hint`}>{t('form.marginsHint')}</p>
      </fieldset>
      <RefusalText answer={refusal} />
      <div className="actions">
        <SubmitButton busy={busy} label={t('form.save')} />
        <button type="button" className="secondary" onClick={onClose}>
          {fleet('cancel')}
        </button>
      </div>
    </form>
  );
}
