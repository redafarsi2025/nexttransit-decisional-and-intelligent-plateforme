'use client';
// Le coût d'une journée d'arrêt, donné par le client pour une classe ou pour un actif. Rien n'est proposé d'office :
// sans coût, un arrêt se compte en jours et reste « en attente de réglage ».
import { earliestDay, textLimits, type DowntimeRatesResponse } from '@nexttransit/contracts';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Link } from '../../i18n/navigation';
import { post } from '../../lib/api';
import { card } from '../card';
import { CalendarDate, Failed, Instant, Labeled, Loading, Money, PageHead, RefusalText, useActive, useLoad } from './common';
import { SubmitButton, useSend } from './fleet-settings';

type History = DowntimeRatesResponse['classes'][number]['history'];
/** `assetCode` vide : la personne le saisit. */
type Target = { classId: string } | { assetCode: string };

export function DowntimeRates() {
  const t = useTranslations('Downtime');
  const { active, failure } = useActive();
  const rates = useLoad<DowntimeRatesResponse>(active ? '/downtime-rates' : null);
  const problem = failure ?? rates.failure;
  if (problem) return <Failed failure={problem} />;
  if (!active || !rates.data) return <Loading />;
  const { classes, assets, currency, today } = rates.data;
  const canManage = active.permissions.includes('downtime_cost.manage');
  const common = { currency, today, timeZone: active.timeZone, onChange: rates.reload };
  return (
    <div className="stack">
      <PageHead title={t('rate.title')} lead={t('rate.lead')}>
        <Link className="button secondary" href="/downtime">
          {t('back')}
        </Link>
      </PageHead>
      <section {...card('money')} aria-labelledby="rate-classes">
        <h2 id="rate-classes">{t('rate.classes')}</h2>
        <p className="hint">{t('rate.classesLead')}</p>
        {classes.length === 0 ? (
          <p className="muted">{t('rate.noClasses')}</p>
        ) : (
          <RateTable
            {...common}
            canManage={rates.data.canManageClasses}
            head={t('rate.class')}
            rows={classes.map(({ classId, name, history }) => ({ id: classId, name, sub: null, history, target: { classId } }))}
          />
        )}
      </section>
      <section {...card('asset')} aria-labelledby="rate-assets">
        <h2 id="rate-assets">{t('rate.assets')}</h2>
        <p className="hint">{t('rate.assetsLead')}</p>
        {assets.length === 0 ? (
          <p className="muted">{t('rate.noAssets')}</p>
        ) : (
          <RateTable
            {...common}
            canManage={canManage}
            head={t('rate.asset')}
            rows={assets.map(({ assetId, internalCode, className, history }) => ({
              id: assetId,
              name: internalCode,
              sub: className,
              history,
              target: { assetCode: internalCode },
            }))}
          />
        )}
        {canManage && <NewAssetRate currency={currency} onChange={rates.reload} />}
      </section>
    </div>
  );
}

interface Common {
  currency: string;
  today: string;
  timeZone: string;
  canManage: boolean;
  onChange: () => Promise<unknown>;
}
interface Row {
  id: string;
  name: string;
  sub: string | null;
  history: History;
  target: Target;
}

function RateTable({ head, rows, ...common }: Common & { head: string; rows: Row[] }) {
  const t = useTranslations('Downtime.rate');
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th scope="col">{head}</th>
            <th scope="col">{t('cost')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <th scope="row">
                <bdi>{row.name}</bdi>
                {row.sub !== null && (
                  <span className="sub">
                    <bdi>{row.sub}</bdi>
                  </span>
                )}
              </th>
              <td>
                <RateCell {...common} row={row} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RateCell({ row, currency, today, timeZone, canManage, onChange }: Common & { row: Row }) {
  const t = useTranslations('Downtime.rate');
  const list = useTranslations('Expenses.list');
  const [saved, setSaved] = useState(false);
  const [editing, setEditing] = useState<'set' | 'remove' | null>(null);
  // Du plus récent au plus ancien : le premier déjà commencé est celui qui vaut.
  const current = row.history.find(({ validFrom }) => validFrom <= today);
  return (
    <>
      {!current?.cost && 'classId' in row.target && <span className="badge quarantined">{t('pending')}</span>}
      {row.history.length > 0 && (
        <ul className="issues">
          {row.history.map((change) => {
            const { validFrom, cost, enteredBy, enteredAt } = change;
            const date = () => <CalendarDate value={validFrom} />;
            return (
              <li key={validFrom}>
                {cost ? t.rich('value', { money: () => <Money {...cost} />, date }) : t.rich('removed', { date })}{' '}
                {change === current && cost && <span className="badge valid">{t('current')}</span>}
                {validFrom > today && <span className="badge">{t('coming')}</span>}
                <span className="sub">
                  {t.rich('entered', {
                    name: () => <bdi>{enteredBy ?? list('formerMember')}</bdi>,
                    date: () => <Instant value={enteredAt} timeZone={timeZone} />,
                  })}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {saved && editing === null && <Saved />}
      {canManage && editing === null && (
        <span className="actions">
          <button type="button" className="link" onClick={() => { setEditing('set'); }}>
            {t('set')}
          </button>
          {row.history[0]?.cost && (
            <button type="button" className="link" onClick={() => { setEditing('remove'); }}>
              {t('remove')}
            </button>
          )}
        </span>
      )}
      {editing && (
        <RateForm
          id={row.id}
          target={row.target}
          remove={editing === 'remove'}
          currency={row.history.find(({ cost }) => cost)?.cost?.currency ?? currency}
          onClose={() => { setEditing(null); }}
          onChange={async () => {
            await onChange();
            setSaved(true);
          }}
        />
      )}
    </>
  );
}

/** L'enregistrement se confirme, même quand la ligne affichée ne change pas. */
function Saved() {
  const t = useTranslations('Downtime.rate');
  return (
    <p className="success" role="status">
      {t('saved')}
    </p>
  );
}

function NewAssetRate({ currency, onChange }: Pick<Common, 'currency' | 'onChange'>) {
  const t = useTranslations('Downtime.rate');
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  if (!open) {
    return (
      <>
        {saved && <Saved />}
        <div className="actions">
          <button type="button" className="secondary" onClick={() => { setOpen(true); }}>
            {t('addAsset')}
          </button>
        </div>
      </>
    );
  }
  return (
    <RateForm
      id="new"
      target={{ assetCode: '' }}
      remove={false}
      currency={currency}
      onClose={() => { setOpen(false); }}
      onChange={async () => {
        await onChange();
        setSaved(true);
      }}
    />
  );
}

function RateForm({
  id: row,
  target,
  remove,
  currency: proposed,
  onClose,
  onChange,
}: {
  id: string;
  target: Target;
  remove: boolean;
  currency: string;
  onClose: () => void;
  onChange: () => Promise<unknown>;
}) {
  const t = useTranslations('Downtime.rate');
  const fleet = useTranslations('Fleet');
  const [code, setCode] = useState('');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState(proposed);
  const [validFrom, setValidFrom] = useState('');
  const { busy, refusal, send } = useSend();
  const id = (name: string) => `rate-${name}-${row}`;
  const asked = 'assetCode' in target && target.assetCode === '';
  const body = {
    classId: 'classId' in target ? target.classId : null,
    assetCode: 'classId' in target ? null : target.assetCode || code,
    cost: remove ? null : { amount, currency },
    validFrom,
  };
  return (
    <form
      className="inline-form"
      onSubmit={send(
        () => post('/downtime-rates', body),
        async () => {
          await onChange();
          onClose();
        },
      )}
    >
      {remove && <p className="hint">{t('classId' in target ? 'removeHint' : 'removeAssetHint')}</p>}
      <div className="grid-2">
        {asked && (
          <Labeled id={id('asset')} label={t('assetCode')}>
            <input id={id('asset')} required maxLength={textLimits.code} dir="ltr" autoComplete="off" value={code} onChange={(event) => { setCode(event.target.value); }} />
          </Labeled>
        )}
        {!remove && (
          <>
            <Labeled id={id('amount')} label={t('amount')} hint={t('amountHint')}>
              <input id={id('amount')} required inputMode="decimal" pattern="\d{1,12}(\.\d{1,6})?" dir="ltr" autoComplete="off" aria-describedby={`${id('amount')}-hint`} value={amount} onChange={(event) => { setAmount(event.target.value); }} />
            </Labeled>
            <Labeled id={id('currency')} label={t('currency')}>
              <input id={id('currency')} required pattern="[A-Z]{3}" maxLength={textLimits.currency} dir="ltr" autoComplete="off" value={currency} onChange={(event) => { setCurrency(event.target.value.toUpperCase()); }} />
            </Labeled>
          </>
        )}
        <Labeled id={id('from')} label={t('from')} hint={t('fromHint')}>
          <input id={id('from')} type="date" required dir="ltr" min={earliestDay} aria-describedby={`${id('from')}-hint`} value={validFrom} onChange={(event) => { setValidFrom(event.target.value); }} />
        </Labeled>
      </div>
      <RefusalText answer={refusal} />
      <div className="actions">
        <SubmitButton busy={busy} label={t(remove ? 'confirmRemove' : 'save')} />
        <button type="button" className="secondary" onClick={onClose}>
          {fleet('cancel')}
        </button>
      </div>
    </form>
  );
}
