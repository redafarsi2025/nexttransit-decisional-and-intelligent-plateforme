'use client';
// Les plans d'entretien de l'entreprise, par classe et par actif, et le réglage du calcul. Rien n'est proposé d'office.
import { usageDaysMaximum, type AssetClassesResponse, type AssetSystemsResponse, type ServicePlansResponse } from '@nexttransit/contracts';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Link } from '../../i18n/navigation';
import { post } from '../../lib/api';
import { card } from '../card';
import { SystemBadge } from './asset-systems';
import { Failed, Instant, Labeled, Loading, PageHead, RefusalText, useActive, useLoad, type Active } from './common';
import { SubmitButton, useSend } from './fleet-settings';
import { IntervalText, type Systems } from './service-parts';
import { ServicePlanForm, type Plan } from './service-plan-form';
import { ShortList, View, Views } from './views';

interface Common {
  active: Active;
  classes: AssetClassesResponse;
  systems: Systems;
  onSaved: (message: string) => Promise<void>;
}

export function ServicePlans() {
  const t = useTranslations('Services');
  const views = useTranslations('Views');
  const { active, failure } = useActive();
  const plans = useLoad<ServicePlansResponse>(active ? '/service-plans' : null);
  const classes = useLoad<AssetClassesResponse>(active ? '/asset-classes' : null);
  const systems = useLoad<AssetSystemsResponse>(active ? '/asset-systems' : null);
  const [done, setDone] = useState<string | null>(null);
  const problem = failure ?? plans.failure ?? classes.failure ?? systems.failure;
  if (problem) return <Failed failure={problem} />;
  if (!active || !plans.data || !classes.data || !systems.data) return <Loading />;
  const { items, canManageClasses, setting } = plans.data;
  const common: Common = {
    active,
    classes: classes.data,
    systems: systems.data.items,
    onSaved: async (message) => {
      await plans.reload();
      setDone(message);
    },
  };
  const shared = items.filter(({ classId }) => classId !== null);
  const own = items.filter(({ classId }) => classId === null);
  return (
    <div className="stack">
      <PageHead title={t('plans.title')} lead={t('plans.lead')}>
        <Link className="button secondary" href="/preventive">
          {t('back')}
        </Link>
      </PageHead>
      {done && (
        <p className="success" role="status">
          {done}
        </p>
      )}
      <Views label={views('sections')} tabs={[{ id: 'classes', label: views('tab.classes') }, { id: 'own', label: views('tab.own') }, { id: 'settings', label: views('tab.settings') }]}>
        <View id="classes">
          <section {...card('workshop')} aria-labelledby="plans-classes">
            <h2 id="plans-classes">{t('plans.classes')}</h2>
            <p className="hint">{t('plans.classesLead')}</p>
            {shared.length === 0 ? <p className="muted">{t('plans.noClasses')}</p> : <PlanTable {...common} plans={shared} />}
            {canManageClasses && <NewClassPlan {...common} />}
          </section>
        </View>
        <View id="own">
          <section {...card('asset')} aria-labelledby="plans-assets">
            <h2 id="plans-assets">{t('plans.assets')}</h2>
            <p className="hint">{t('plans.assetsLead')}</p>
            {own.length === 0 ? <p className="muted">{t('plans.noAssets')}</p> : <PlanTable {...common} plans={own} />}
          </section>
        </View>
        <View id="settings">
          <Setting active={active} setting={setting} canManage={canManageClasses} onSaved={common.onSaved} />
        </View>
      </Views>
    </div>
  );
}

function PlanTable({ plans, ...common }: Common & { plans: Plan[] }) {
  const t = useTranslations('Services.plans');
  return (
    <ShortList items={plans} text={({ name, className }) => [name, className]}>
      {(shown) => (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">{t('plan')}</th>
                <th scope="col">{t('target')}</th>
                <th scope="col">{t('interval')}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((plan) => (
                <PlanRow key={plan.id} plan={plan} {...common} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </ShortList>
  );
}

function PlanRow({ plan, active, classes, systems, onSaved }: Common & { plan: Plan }) {
  const t = useTranslations('Services.plans');
  const [editing, setEditing] = useState<'revise' | 'retire' | null>(null);
  const close = () => { setEditing(null); };
  if (editing === 'revise') {
    // Un plan propre à un actif donne le nom de sa classe : deux classes du même nom offrent les compteurs des deux.
    const meters = classes.filter(({ id, name }) => (plan.classId === null ? name === plan.className : id === plan.classId)).flatMap((one) => one.meters);
    return (
      <tr>
        <td colSpan={3}>
          <ServicePlanForm
            id={`plan-${plan.id}`}
            target={null}
            plan={plan}
            kinds={[...meters.map(({ kind }) => kind), 'DAYS']}
            systems={systems}
            onSaved={() => onSaved(t('saved'))}
            onClose={close}
          />
        </td>
      </tr>
    );
  }
  return (
    <tr>
      <th scope="row">
        <bdi>{plan.name}</bdi>
        <span className="sub">
          <bdi className="description">{plan.work}</bdi>
        </span>
        <SystemBadge systems={systems} code={plan.systemCode} />
        <span className="sub">
          {t.rich('version', {
            version: String(plan.version),
            name: () => <bdi>{plan.changedBy ?? t('former')}</bdi>,
            date: () => <Instant value={plan.changedAt} timeZone={active.timeZone} />,
          })}
        </span>
        {plan.canManage && editing === null && (
          <span className="actions">
            <button type="button" className="link" onClick={() => { setEditing('revise'); }}>
              {t('revise')}
            </button>
            <button type="button" className="link" onClick={() => { setEditing('retire'); }}>
              {t('retire')}
            </button>
          </span>
        )}
        {editing === 'retire' && <RetireForm plan={plan} onSaved={() => onSaved(t('retired'))} onClose={close} />}
      </th>
      <td>
        {plan.asset ? (
          <>
            <Link href={`/assets/${plan.asset.id}`}>
              <bdi>{plan.asset.internalCode}</bdi>
            </Link>
            <span className="sub">
              <bdi>{plan.className}</bdi>
            </span>
            {plan.replaces && <span className="sub">{t('replaces', { name: plan.replaces.name })}</span>}
          </>
        ) : (
          <>
            <bdi>{plan.className}</bdi>
            <span className="sub">{t('assetCount', { count: plan.assets })}</span>
          </>
        )}
      </td>
      <td>
        <ul className="cells">
          {plan.criteria.map((criterion) => (
            <li key={criterion.kind}>
              <IntervalText criterion={criterion} />
            </li>
          ))}
        </ul>
      </td>
    </tr>
  );
}

function RetireForm({ plan, onSaved, onClose }: { plan: Plan; onSaved: () => Promise<void>; onClose: () => void }) {
  const t = useTranslations('Services.plans');
  const fleet = useTranslations('Fleet');
  const { busy, refusal, send } = useSend();
  return (
    <form className="inline-form" onSubmit={send(() => post(`/service-plans/${plan.id}/retire`), onSaved)}>
      <p className="hint">{t('retireHint')}</p>
      <RefusalText answer={refusal} />
      <div className="actions">
        <button type="submit" className="danger" disabled={busy} aria-busy={busy}>
          {t('confirmRetire')}
        </button>
        <button type="button" className="secondary" onClick={onClose}>
          {fleet('cancel')}
        </button>
      </div>
    </form>
  );
}

function NewClassPlan({ classes, systems, onSaved }: Common) {
  const t = useTranslations('Services');
  const fleet = useTranslations('Fleet');
  const [open, setOpen] = useState(false);
  const [classId, setClassId] = useState('');
  if (!open) {
    return (
      <div className="actions">
        <button type="button" onClick={() => { setOpen(true); }}>
          {t('plans.add')}
        </button>
      </div>
    );
  }
  const chosen = classes.find(({ id }) => id === classId);
  return (
    <ServicePlanForm
      id="plan-new"
      target={{ classId, assetId: null, replacesId: null }}
      kinds={chosen ? [...chosen.meters.map(({ kind }) => kind), 'DAYS'] : []}
      systems={systems}
      onSaved={() => onSaved(t('plans.saved'))}
      onClose={() => { setOpen(false); }}
    >
      <Labeled id="plan-new-class" label={t('form.class')}>
        <select id="plan-new-class" required value={classId} onChange={(event) => { setClassId(event.target.value); }}>
          <option value="">{fleet('choose')}</option>
          {classes.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </Labeled>
    </ServicePlanForm>
  );
}

function Setting({
  active,
  setting,
  canManage,
  onSaved,
}: {
  active: Active;
  setting: ServicePlansResponse['setting'];
  canManage: boolean;
  onSaved: Common['onSaved'];
}) {
  const t = useTranslations('Services.setting');
  const plans = useTranslations('Services.plans');
  const [days, setDays] = useState('');
  const { busy, refusal, send } = useSend();
  return (
    <section {...card('organization')} aria-labelledby="service-setting">
      <h2 id="service-setting">{t('title')}</h2>
      <p className="hint">{t('lead')}</p>
      {setting ? (
        <p>
          {t.rich('current', {
            days: setting.usageDays,
            name: () => <bdi>{setting.changedBy ?? plans('former')}</bdi>,
            date: () => <Instant value={setting.changedAt} timeZone={active.timeZone} />,
          })}
        </p>
      ) : (
        <p>
          <span className="badge quarantined">{t('pending')}</span>
        </p>
      )}
      {canManage && (
        <form
          onSubmit={send(
            () => post('/service-settings', { usageDays: Number(days) }),
            async () => {
              setDays('');
              await onSaved(t('saved'));
            },
          )}
        >
          <Labeled id="service-usage-days" label={t('days')} hint={t('daysHint')}>
            <input id="service-usage-days" type="number" required min={1} max={usageDaysMaximum} dir="ltr" aria-describedby="service-usage-days-hint" value={days} onChange={(event) => { setDays(event.target.value); }} />
          </Labeled>
          <RefusalText answer={refusal} />
          <div className="actions">
            <SubmitButton busy={busy} label={t('save')} />
          </div>
        </form>
      )}
    </section>
  );
}
