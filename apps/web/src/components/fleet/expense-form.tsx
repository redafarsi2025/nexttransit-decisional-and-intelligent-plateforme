'use client';
// Saisie d'une dépense, avec les mêmes contrôles qu'un fichier importé. Un avertissement n'empêche rien : la personne
// le voit, vérifie, puis l'accepte ; il reste écrit avec la dépense.
import {
  textLimits,
  type AssetsResponse,
  type ExpenseCategoriesResponse,
  type ExpenseOutcomeResponse,
  type ExpenseSettingsResponse,
  type PlacesResponse,
} from '@nexttransit/contracts';
import { useTranslations } from 'next-intl';
import { useState, type HTMLAttributes, type ReactNode, type SyntheticEvent } from 'react';
import { Link } from '../../i18n/navigation';
import { post, type Answer } from '../../lib/api';
import { card } from '../card';
import { Failed, Labeled, Loading, PageHead, RefusalText, useActive, useIssueText, useLoad } from './common';
import { ExpenseLinks } from './expense-costs';
import { SubmitButton } from './fleet-settings';

const empty = {
  spentOn: '',
  categoryId: '',
  amount: '',
  assetCode: '',
  nodeId: '',
  contractCode: '',
  litres: '',
  fullTank: '',
  quantity: '',
  kmValue: '',
  hoursValue: '',
  supplier: '',
  invoiceNumber: '',
  periodic: '',
};
type Values = typeof empty;
const answerOf = (value: string) => (value === '' ? null : value === 'yes');

export function ExpenseForm() {
  const t = useTranslations('Expenses.form');
  const { active, failure } = useActive();
  const categories = useLoad<ExpenseCategoriesResponse>(active ? '/expense-categories' : null);
  const settings = useLoad<ExpenseSettingsResponse>(active ? '/expense-settings' : null);
  const places = useLoad<PlacesResponse>(active ? '/places?for=expense.manage' : null);
  // Une aide à la saisie : sans elle, l'identifiant s'écrit à la main.
  const assets = useLoad<AssetsResponse>(active?.permissions.includes('asset.read') ? '/assets' : null);
  const problem = failure ?? categories.failure ?? settings.failure ?? places.failure;
  if (problem) return <Failed failure={problem} />;
  if (!active || !categories.data || !settings.data || !places.data) return <Loading />;
  const open = categories.data.filter(({ closed }) => !closed);
  const nodes = places.data.filter(({ type, closed }) => type !== 'TEAM' && !closed);
  return (
    <div className="stack">
      <PageHead title={t('title')} lead={t('lead')}>
        <ExpenseLinks active={active} current="new" />
      </PageHead>
      {open.length === 0 ? (
        <div className="empty">
          <p>{t('needCategory')}</p>
          <p className="actions">
            <Link href="/expenses/settings">{t('openSettings')}</Link>
          </p>
        </div>
      ) : nodes.length === 0 ? (
        <p className="empty">{t('needPlace')}</p>
      ) : (
        <Entry
          categories={open}
          nodes={nodes}
          assetCodes={(assets.data?.items ?? []).map(({ internalCode }) => internalCode)}
          settings={settings.data}
        />
      )}
    </div>
  );
}

function Entry({
  categories,
  nodes,
  assetCodes,
  settings,
}: {
  categories: ExpenseCategoriesResponse;
  nodes: PlacesResponse;
  assetCodes: string[];
  settings: ExpenseSettingsResponse;
}) {
  const t = useTranslations('Expenses.form');
  const fleet = useTranslations('Fleet');
  const fields = useTranslations('Import.field');
  const issueText = useIssueText();
  const [values, setValues] = useState<Values>(empty);
  const [currency, setCurrency] = useState(settings.currency);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Answer<unknown> | null>(null);
  const [outcome, setOutcome] = useState<ExpenseOutcomeResponse | null>(null);
  const [accepted, setAccepted] = useState(false);
  const payroll = categories.find(({ id }) => id === values.categoryId)?.nature === 'PAYROLL';

  /** Une valeur changée : les avertissements vus ne valent plus, le contrôle est refait. */
  const change = (work: () => void) => {
    work();
    setOutcome(null);
    setAccepted(false);
    setRefusal(null);
  };
  const set = (name: keyof Values) => (event: { target: { value: string } }) => {
    const { value } = event.target;
    change(() => { setValues((current) => ({ ...current, [name]: value })); });
  };
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    const { fullTank, periodic, nodeId, assetCode, supplier, ...rest } = values;
    const issues = outcome?.outcome === 'NEEDS_ACCEPTANCE' && accepted ? outcome.issues.map(({ code }) => code) : [];
    void post<ExpenseOutcomeResponse>('/expenses', {
      ...rest,
      currency: currency === '' ? null : currency,
      nodeId: nodeId === '' ? null : nodeId,
      // Salaires : un montant global, sans actif ni fournisseur. Leurs champs sont retirés de l'écran.
      assetCode: payroll ? '' : assetCode,
      supplier: payroll ? '' : supplier,
      fullTank: answerOf(fullTank),
      periodic: answerOf(periodic),
      acceptedIssues: [...new Set(issues)],
    }).then((answer) => {
      setBusy(false);
      setAccepted(false);
      if (!answer.ok) {
        setRefusal(answer);
        return;
      }
      setOutcome(answer.data);
      // La suivante est souvent du même jour, du même poste et du même lieu.
      if (answer.data.outcome === 'RECORDED') {
        setValues(({ spentOn, categoryId, nodeId: node }) => ({ ...empty, spentOn, categoryId, nodeId: node }));
      }
    });
  };

  const field = (name: keyof Values, label: ReactNode, props: HTMLAttributes<HTMLInputElement> & { [key: string]: unknown } = {}, hint?: string) => (
    <Labeled id={`expense-${name}`} label={label} hint={hint}>
      <input
        id={`expense-${name}`}
        dir="auto"
        autoComplete="off"
        aria-describedby={hint && `expense-${name}-hint`}
        value={values[name]}
        onChange={set(name)}
        {...props}
      />
    </Labeled>
  );
  const number = { inputMode: 'decimal', pattern: String.raw`\d{1,12}(\.\d{1,6})?`, dir: 'ltr' } as const;
  const yesNo = (name: 'fullTank' | 'periodic', hint?: string) => (
    <Labeled id={`expense-${name}`} label={t(name)} hint={hint}>
      <select id={`expense-${name}`} aria-describedby={hint && `expense-${name}-hint`} value={values[name]} onChange={set(name)}>
        <option value="">{t('unknown')}</option>
        <option value="yes">{t('yes')}</option>
        <option value="no">{t('no')}</option>
      </select>
    </Labeled>
  );

  return (
    <form onSubmit={submit}>
      <fieldset {...card('money')}>
        <legend>{t('what')}</legend>
        <div className="grid-2">
          <Labeled id="expense-spentOn" label={fields('spent_on')}>
            <input
              id="expense-spentOn"
              type="date"
              required
              dir="ltr"
              max={settings.today}
              value={values.spentOn}
              onChange={set('spentOn')}
            />
            <button
              type="button"
              className="link today"
              onClick={() => { change(() => { setValues((current) => ({ ...current, spentOn: settings.today })); }); }}
            >
              {t('today')}
            </button>
          </Labeled>
          <Labeled id="expense-category" label={fields('category')}>
            <select id="expense-category" required value={values.categoryId} onChange={set('categoryId')}>
              <option value="">{fleet('choose')}</option>
              {categories.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </Labeled>
          {field('amount', fields('amount'), { ...number, required: true }, t('amountHint'))}
          <Labeled id="expense-currency" label={fields('currency')} hint={t('currencyHint')}>
            <input
              id="expense-currency"
              required
              dir="ltr"
              pattern="[A-Z]{3}"
              maxLength={textLimits.currency}
              autoComplete="off"
              aria-describedby="expense-currency-hint"
              value={currency}
              onChange={(event) => {
                const { value } = event.target;
                change(() => { setCurrency(value.toUpperCase()); });
              }}
            />
          </Labeled>
        </div>
        {payroll && <p className="warning">{t('payrollHint')}</p>}
      </fieldset>
      <fieldset {...card('asset')}>
        <legend>{t('where')}</legend>
        <div className="grid-3">
          {!payroll && field('assetCode', t('asset'), { list: 'expense-assets', maxLength: textLimits.code, dir: 'ltr' }, t('assetHint'))}
          <Labeled id="expense-node" label={t('place')} hint={t('placeHint')}>
            <select
              id="expense-node"
              required={payroll || values.assetCode === ''}
              aria-describedby="expense-node-hint"
              value={values.nodeId}
              onChange={set('nodeId')}
            >
              <option value="">{fleet('choose')}</option>
              {nodes.map(({ id, name, code }) => (
                <option key={id} value={id}>
                  {name} ({code})
                </option>
              ))}
            </select>
          </Labeled>
          {field('contractCode', t('contract'), { maxLength: textLimits.code, dir: 'ltr' }, t('contractHint'))}
        </div>
        <datalist id="expense-assets">
          {assetCodes.map((code) => (
            <option key={code} value={code} />
          ))}
        </datalist>
      </fieldset>
      <fieldset {...card('evidence')}>
        <legend>{t('more')}</legend>
        <p className="hint">{t('moreHint')}</p>
        <div className="grid-3">
          {!payroll && field('supplier', fields('supplier'), { maxLength: textLimits.name }, t('supplierHint'))}
          {field('invoiceNumber', fields('invoice_number'), { maxLength: textLimits.code, dir: 'ltr' })}
          {field('quantity', fields('quantity'), number)}
          {field('litres', fields('litres'), number)}
          {yesNo('fullTank')}
          {!payroll && field('kmValue', fields('km_value'), number)}
          {!payroll && field('hoursValue', fields('hours_value'), number)}
          {yesNo('periodic', t('periodicHint'))}
        </div>
      </fieldset>
      <RefusalText answer={refusal} />
      {outcome?.outcome === 'RECORDED' && (
        <p className="success" role="status">
          {t('recorded')} <Link href="/expenses/list">{t('seeList')}</Link>
        </p>
      )}
      {outcome && outcome.outcome !== 'RECORDED' && (
        <div className={outcome.outcome === 'REFUSED' ? 'problem' : 'warning'} role="alert">
          <p>{t(outcome.outcome === 'REFUSED' ? 'refused' : 'needsAcceptance')}</p>
          <ul>
            {outcome.issues
              // Un avertissement ne s'accepte pas tant qu'une valeur reste à corriger.
              .filter(({ severity }) => outcome.outcome === 'NEEDS_ACCEPTANCE' || severity === 'RED')
              .map((issue, index) => (
                <li key={`${issue.code}-${String(index)}`}>{issueText(issue)}</li>
              ))}
          </ul>
          {outcome.outcome === 'NEEDS_ACCEPTANCE' && (
            <label className="check">
              <input type="checkbox" required checked={accepted} onChange={(event) => { setAccepted(event.target.checked); }} />
              {t('accept')}
            </label>
          )}
        </div>
      )}
      <div className="actions">
        <SubmitButton busy={busy} label={t(outcome?.outcome === 'NEEDS_ACCEPTANCE' ? 'submitAccepted' : 'submit')} />
      </div>
    </form>
  );
}
