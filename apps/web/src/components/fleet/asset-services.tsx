'use client';
// Les entretiens d'un actif, sur sa fiche : échéances, dernier entretien déclaré, ordre préventif qui en groupe plusieurs,
// plan propre à l'actif et entretiens déjà faits. L'API et la base décident des droits.
import {
  earliestDay,
  textLimits,
  type AssetServiceDuesResponse,
  type MeterKindCode,
  type ServiceDueItem,
  type WorkOrderCreatedResponse,
} from '@nexttransit/contracts';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Link } from '../../i18n/navigation';
import { card } from '../card';
import { Done, Submit, useSubmit } from './asset-maintenance';
import { CalendarDate, Labeled, RefusalText, type Active } from './common';
import { DueDetail, DueText, Method, StateBadge, useServiceAmount, useServiceUnit, type Systems } from './service-parts';
import { ServicePlanForm } from './service-plan-form';
import { ShortList } from './views';

interface Props {
  assetId: string;
  active: Active;
  data: AssetServiceDuesResponse;
  systems: Systems;
  onChanged: () => Promise<void>;
}

export function AssetServices({ assetId, active, data, systems, onChanged }: Props) {
  const t = useTranslations('Services');
  // Les entretiens déjà commandés par un ordre ouvert ne se commandent pas deux fois.
  const free = data.items.filter(({ workOrder }) => workOrder === null);
  return (
    <section {...card('workshop')} aria-labelledby="asset-services">
      <h2 id="asset-services">{t('asset.title')}</h2>
      {!data.inService ? (
        <p className="muted">{t('asset.notInService')}</p>
      ) : data.items.length === 0 ? (
        <p className="muted">{t('asset.none')}</p>
      ) : (
        <ShortList items={data.items} perPage={5} text={({ plan }) => [plan.name]}>
          {(shown) => (
            <ul className="defect-list">
              {shown.map((due) => (
                <DueCard key={due.plan.id} assetId={assetId} due={due} data={data} onChanged={onChanged} />
              ))}
            </ul>
          )}
        </ShortList>
      )}
      {data.items.length > 0 && active.permissions.includes('work_order.propose') && <ProposeServices assetId={assetId} free={free} onChanged={onChanged} />}
      {data.canManage && <OwnPlan assetId={assetId} data={data} systems={systems} onChanged={onChanged} />}
      {(data.inService || data.history.length > 0) && <History data={data} />}
      {data.items.length > 0 && <Method formula={data.formula} usageDays={data.usageDays} />}
    </section>
  );
}

function DueCard({ assetId, due, data, onChanged }: { assetId: string; due: ServiceDueItem; data: AssetServiceDuesResponse; onChanged: () => Promise<void> }) {
  const t = useTranslations('Services');
  const maintenance = useTranslations('Maintenance');
  const last = due.lastService;
  return (
    <li>
      <div className="defect-head">
        <StateBadge state={due.state} />
        <strong>
          <bdi>{due.plan.name}</bdi>
        </strong>
        {due.plan.own && <span className="badge">{t('asset.own')}</span>}
      </div>
      <p className="description">
        <bdi>{due.plan.work}</bdi>
      </p>
      <div>
        <DueText due={due} />
        {last && (
          <span className="sub">
            {t.rich('asset.last', { date: () => <CalendarDate value={last.doneOn} /> })}{' '}
            {last.workOrder ? (
              <Link href={`/work-orders/${last.workOrder.id}`}>{maintenance('workOrders.number', { number: String(last.workOrder.number) })}</Link>
            ) : (
              t('asset.declared')
            )}
          </span>
        )}
        {due.workOrder && (
          <span className="sub">
            {t('asset.ordered')}{' '}
            <Link href={`/work-orders/${due.workOrder.id}`}>{maintenance('workOrders.number', { number: String(due.workOrder.number) })}</Link>
            {' · '}
            {maintenance(`woStatus.${due.workOrder.status}`)}
          </span>
        )}
      </div>
      <DueDetail due={due} />
      {data.canManage && <Declare assetId={assetId} due={due} onChanged={onChanged} />}
    </li>
  );
}

function Declare({ assetId, due, onChanged }: { assetId: string; due: ServiceDueItem; onChanged: () => Promise<void> }) {
  const t = useTranslations('Services');
  const unit = useServiceUnit();
  const [doneOn, setDoneOn] = useState('');
  const [forget, setForget] = useState(false);
  const [values, setValues] = useState<Partial<Record<MeterKindCode, string>>>({});
  const { busy, refusal, done, send } = useSubmit();
  const id = (name: string) => `service-${name}-${due.plan.id}`;
  const kinds = due.criteria.flatMap(({ kind }) => (kind === 'DAYS' ? [] : [kind]));
  // Seule une déclaration se retire : un ordre signé est une preuve, même quand une déclaration a complété ses compteurs.
  const declared = due.lastService?.declared ?? false;
  const withdrawn = forget && declared;
  return (
    <details className="gesture">
      <summary>{t('asset.declare')}</summary>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const meters = kinds.flatMap((kind) => (values[kind] ? [{ kind, value: values[kind] }] : []));
          const body = { planId: due.plan.id, doneOn: withdrawn ? null : doneOn, meters: withdrawn ? [] : meters };
          send(`/assets/${assetId}/service-baselines`, body, async () => {
            setDoneOn('');
            setForget(false);
            setValues({});
            await onChanged();
            return t('asset.saved');
          });
        }}
      >
        <p className="hint">{t('asset.declareHint')}</p>
        {declared && (
          <label className="check">
            <input type="checkbox" checked={forget} onChange={(event) => { setForget(event.target.checked); }} />
            {t('asset.forget')}
          </label>
        )}
        {!withdrawn && (
          <div className="grid-2">
            <Labeled id={id('day')} label={t('asset.doneOn')}>
              <input id={id('day')} type="date" required dir="ltr" min={earliestDay} value={doneOn} onChange={(event) => { setDoneOn(event.target.value); }} />
            </Labeled>
            {kinds.map((kind) => (
              <Labeled key={kind} id={id(kind)} label={t('asset.meterThen', { kind: t(`kind.${kind}`), unit: unit(kind) })}>
                <input
                  id={id(kind)}
                  inputMode="decimal"
                  pattern="\d{1,9}(\.\d{1,3})?"
                  dir="ltr"
                  autoComplete="off"
                  value={values[kind] ?? ''}
                  onChange={(event) => { setValues({ ...values, [kind]: event.target.value }); }}
                />
              </Labeled>
            ))}
          </div>
        )}
        <RefusalText answer={refusal} />
        <Done text={done} />
        <Submit busy={busy}>{t('asset.save')}</Submit>
      </form>
    </details>
  );
}

function ProposeServices({ assetId, free, onChanged }: { assetId: string; free: ServiceDueItem[]; onChanged: () => Promise<void> }) {
  const t = useTranslations('Services.asset');
  const [chosen, setChosen] = useState<string[]>([]);
  /** `null` : le texte suit les plans cochés, tant que la personne ne l'a pas repris. */
  const [written, setWritten] = useState<string | null>(null);
  const { busy, refusal, done, send } = useSubmit();
  const picked = free.filter(({ plan }) => chosen.includes(plan.id));
  const workOf = ({ plan }: ServiceDueItem) => `${plan.name}\n${plan.work}`;
  const description = written ?? picked.map(workOf).join('\n\n');
  const tooLong = description.trim().length > textLimits.text;
  // Tout est commandé : il reste la confirmation du dernier envoi.
  if (free.length === 0) return <Done text={done} />;
  return (
    <details className="gesture">
      <summary>{t('propose')}</summary>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const body = { kind: 'PREVENTIVE', description, defectIds: [], servicePlanIds: picked.map(({ plan }) => plan.id) };
          send(`/assets/${assetId}/work-orders`, body, async (data) => {
            const { number } = data as WorkOrderCreatedResponse;
            setChosen([]);
            setWritten(null);
            await onChanged();
            return t('proposed', { number });
          });
        }}
      >
        <p className="hint">{t('proposeHint')}</p>
        <fieldset className="field">
          <legend>{t('chosen')}</legend>
          {free.map((due) => {
            const { plan, state } = due;
            return (
            <label key={plan.id} className="check">
              <input
                type="checkbox"
                // Au moins un : sinon l'ordre ne traiterait aucun entretien.
                required={picked.length === 0}
                checked={chosen.includes(plan.id)}
                onChange={(event) => {
                  setChosen(event.target.checked ? [...chosen, plan.id] : chosen.filter((one) => one !== plan.id));
                  // Un texte déjà repris garde les mots de la personne : le travail coché s'y ajoute.
                  if (event.target.checked && written !== null) setWritten([written.trim(), workOf(due)].filter(Boolean).join('\n\n'));
                }}
              />
              <StateBadge state={state} /> <bdi>{plan.name}</bdi>
            </label>
            );
          })}
        </fieldset>
        <Labeled id="service-description" label={t('description')} hint={t('descriptionHint')}>
          <textarea id="service-description" required aria-invalid={tooLong} aria-describedby="service-description-hint" value={description} onChange={(event) => { setWritten(event.target.value); }} />
        </Labeled>
        {tooLong && <p className="reason" role="alert">{t('tooLong', { max: textLimits.text })}</p>}
        <RefusalText answer={refusal} />
        <Done text={done} />
        <Submit busy={busy} disabled={tooLong}>{t('submit')}</Submit>
      </form>
    </details>
  );
}

function OwnPlan({ assetId, data, systems, onChanged }: Omit<Props, 'active'>) {
  const t = useTranslations('Services');
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const [replacesId, setReplacesId] = useState('');
  const shared = data.items.filter(({ plan }) => !plan.own);
  if (!open) {
    return (
      <>
        <Done text={saved ? t('plans.saved') : null} />
        <div className="actions">
          <button type="button" className="secondary" onClick={() => { setSaved(false); setOpen(true); }}>
            {t('asset.add')}
          </button>
          <Link href="/preventive/plans">{t('plansLink')}</Link>
        </div>
      </>
    );
  }
  return (
    <ServicePlanForm
      id="plan-own"
      target={{ classId: null, assetId, replacesId: replacesId || null }}
      kinds={[...data.meters.map(({ kind }) => kind), 'DAYS']}
      systems={systems}
      onSaved={async () => {
        await onChanged();
        setReplacesId('');
        setSaved(true);
      }}
      onClose={() => { setOpen(false); }}
    >
      {shared.length > 0 && (
        <Labeled id="plan-own-replaces" label={t('form.replaces')}>
          <select id="plan-own-replaces" value={replacesId} onChange={(event) => { setReplacesId(event.target.value); }}>
            <option value="">{t('form.replacesNone')}</option>
            {shared.map(({ plan }) => (
              <option key={plan.id} value={plan.id}>
                {plan.name}
              </option>
            ))}
          </select>
        </Labeled>
      )}
    </ServicePlanForm>
  );
}

function History({ data }: { data: AssetServiceDuesResponse }) {
  const t = useTranslations('Services');
  const fleet = useTranslations('Fleet');
  const maintenance = useTranslations('Maintenance');
  const amount = useServiceAmount();
  return (
    <>
      <h3>{t('asset.history')}</h3>
      {data.history.length === 0 ? (
        <p className="muted">{t('asset.noHistory')}</p>
      ) : (
        <ShortList items={data.history} perPage={5}>
          {(shown) => (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">{t('list.service')}</th>
                    <th scope="col">{t('asset.done')}</th>
                    <th scope="col">{t('asset.meters')}</th>
                    <th scope="col">{t('asset.onTime')}</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((one) => (
                    <tr key={`${one.workOrder.id} ${one.planId}`}>
                      <th scope="row">
                        <bdi>{one.planName}</bdi>
                        <span className="sub">
                          <Link href={`/work-orders/${one.workOrder.id}`}>{maintenance('workOrders.number', { number: String(one.workOrder.number) })}</Link>
                        </span>
                      </th>
                      <td>
                        <CalendarDate value={one.doneOn} />
                      </td>
                      <td>
                        {one.meters.length === 0 && <span className="muted">{t('asset.noMeter')}</span>}
                        {one.meters.map(({ kind, on, value }) => (
                          <span className="block" key={kind}>
                            {t.rich('asset.meterOn', { value: () => <bdi>{amount(kind, value)}</bdi>, date: () => <CalendarDate value={on} /> })}
                          </span>
                        ))}
                      </td>
                      <td>
                        {one.withinTolerance === null ? (
                          <span className="muted">{t('asset.notKnown')}</span>
                        ) : (
                          <span className={`badge ${one.withinTolerance ? 'valid' : 'quarantined'}`}>{t(one.withinTolerance ? 'asset.within' : 'asset.beyond')}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </ShortList>
      )}
      {data.truncated && <p className="hint">{fleet('truncated', { count: data.history.length })}</p>}
    </>
  );
}
