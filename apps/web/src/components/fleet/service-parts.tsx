'use client';
// Ce que partagent les écrans des entretiens préventifs : l'état, l'échéance et le détail de son calcul. Une date tirée
// de l'usage moyen garde sa marque « estimation » ; une donnée absente se dit, elle ne vaut jamais zéro.
import type { AssetSystemsResponse, ServiceCriterionKindCode, ServiceDueItem, ServiceStateCode } from '@nexttransit/contracts';
import { useLocale, useTranslations } from 'next-intl';
import { CalendarDate, decimalText } from './common';

export type Criterion = ServiceDueItem['criteria'][number];
export type Systems = AssetSystemsResponse['items'];

const unitCodes = { KM: 'KM', HOURS: 'H', CYCLES: 'CYCLE' } as const;

/** L'unité d'un genre, dans la langue de la page. */
export function useServiceUnit(): (kind: ServiceCriterionKindCode) => string {
  const t = useTranslations('Services.form');
  const assets = useTranslations('Assets.unit');
  return (kind) => (kind === 'DAYS' ? t('unitDays') : assets(unitCodes[kind]));
}

/** Une valeur exacte avec son unité : « 10 000 km », « 12 jours ». */
export function useServiceAmount(): (kind: ServiceCriterionKindCode, value: string) => string {
  const t = useTranslations('Services');
  const unit = useServiceUnit();
  const locale = useLocale();
  // La valeur reste collée à son unité, dans le sens de lecture de l'unité : « 59 h » en français, l'unité à gauche en arabe.
  return (kind, value) =>
    kind === 'DAYS' ? t('days', { count: Number(value) }) : `\u2068${decimalText(locale, value)}\u00a0${unit(kind)}\u2069`;
}

export function StateBadge({ state }: { state: ServiceStateCode }) {
  const t = useTranslations('Services.state');
  return <span className={`badge service-${state.toLowerCase()}`}>{t(state)}</span>;
}

export function Estimate() {
  const t = useTranslations('Services');
  return <span className="badge hypothesis">{t('estimate')}</span>;
}

/** Ce qui reste ou ce qui est dépassé, puis le jour. */
export function DueText({ due }: { due: ServiceDueItem }) {
  const t = useTranslations('Services');
  const amount = useServiceAmount();
  const deciding = due.criteria.find(({ kind }) => kind === due.deciding);
  const missing = due.criteria.filter((one) => one.missing !== null);
  // Un autre critère peut être plus avancé que celui dont le seuil tombe le premier : dans son préavis, ou en retard.
  const ahead = due.criteria.filter((one) => one !== deciding && deciding?.state !== due.state && one.state === due.state && one.missing === null);
  return (
    <>
      {deciding?.remaining != null && <span className="block">{remainingText(t, amount, deciding)}</span>}
      {due.dueOn !== null && (
        <span className="sub">
          {t.rich(due.projected ? 'due.around' : 'due.on', { date: () => <CalendarDate value={due.dueOn ?? ''} /> })}{' '}
          {due.projected && <Estimate />}
        </span>
      )}
      {ahead.map((one) => (
        <span className="sub" key={one.kind}>
          {t('list.count', { state: t(`kind.${one.kind}`), count: remainingText(t, amount, one) })}
        </span>
      ))}
      {due.criteria.some(({ unread }) => unread) && <span className="sub">{t('due.unread')}</span>}
      {due.likelyReached && <span className="reason">{t('due.likely')}</span>}
      {/* Sans dernier entretien, tous les compteurs manquent pour la même raison : elle se dit une fois. */}
      {due.lastService === null && missing.length > 0 && <span className="reason">{t('gap.NO_BASELINE')}</span>}
      {due.lastService !== null && missing.map(({ kind, missing: gap }) => (
        <span className="reason" key={kind}>
          {t('list.count', { state: t(`kind.${kind}`), count: gap === null ? '' : t(`gap.${gap}`) })}
        </span>
      ))}
    </>
  );
}

function remainingText(
  t: ReturnType<typeof useTranslations<'Services'>>,
  amount: ReturnType<typeof useServiceAmount>,
  { kind, remaining, tolerance }: Criterion,
): string {
  const value = remaining ?? '0';
  if (value === '0') return t('due.now');
  if (!value.startsWith('-')) return t('due.left', { amount: amount(kind, value) });
  return t('due.reached', { amount: amount(kind, value.slice(1)), tolerance: amount(kind, tolerance) });
}

/** L'intervalle et ses marges, tels que l'entreprise les a donnés. */
export function IntervalText({ criterion: { kind, interval, notice, tolerance } }: { criterion: Pick<Criterion, 'kind' | 'interval' | 'notice' | 'tolerance'> }) {
  const t = useTranslations('Services.detail');
  const amount = useServiceAmount();
  return (
    <>
      {t('every', { interval: amount(kind, interval) })}
      <span className="sub">{t('margins', { notice: amount(kind, notice), tolerance: amount(kind, tolerance) })}</span>
    </>
  );
}

/** Chaque critère avec les deux compteurs lus, l'échéance et l'usage mesuré : de quoi refaire le calcul à la main. */
export function DueDetail({ due }: { due: ServiceDueItem }) {
  const t = useTranslations('Services');
  const amount = useServiceAmount();
  const point = (kind: Criterion['kind'], { on, value }: { on: string; value: string }) => ({
    value: () => <bdi>{amount(kind, value)}</bdi>,
    date: () => <CalendarDate value={on} />,
  });
  return (
    <details className="use-detail">
      <summary>{t('detail.title')}</summary>
      <ul className="issues">
        {due.criteria.map((one) => (
          <li key={one.kind}>
            <IntervalText criterion={one} />{' '}
            {one.kind === due.deciding && due.criteria.length > 1 && <span className="badge">{t('detail.decides')}</span>}
            {one.missing !== null && <span className="reason">{t(`gap.${one.missing}`)}</span>}
            {one.unread && <span className="sub">{t('due.unread')}</span>}
            {one.reference && <span className="sub">{t.rich('detail.reference', point(one.kind, one.reference))}</span>}
            {one.current && <span className="sub">{t.rich('detail.current', point(one.kind, one.current))}</span>}
            {one.dueValue !== null && (
              <span className="sub">{t.rich('detail.dueValue', { value: () => <bdi>{amount(one.kind, one.dueValue ?? '')}</bdi> })}</span>
            )}
            {one.remaining !== null && <span className="sub">{remainingText(t, amount, one)}</span>}
            {one.usage && (
              <span className="sub">
                {t.rich('detail.usage', {
                  // Sous le dixième, l'arrondi afficherait zéro : ce serait faux.
                  value: () => (
                    <bdi>
                      {one.usage?.perDay === '0' ? t('detail.little', { amount: amount(one.kind, '0.1') }) : amount(one.kind, one.usage?.perDay ?? '')}
                    </bdi>
                  ),
                  from: () => <CalendarDate value={one.usage?.from ?? ''} />,
                  to: () => <CalendarDate value={one.usage?.to ?? ''} />,
                })}
              </span>
            )}
            {one.dueOn !== null && (
              <span className="sub">
                {t.rich(one.projected ? 'due.around' : 'due.on', { date: () => <CalendarDate value={one.dueOn ?? ''} /> })}{' '}
                {one.projected && <Estimate />}
              </span>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** D'où vient le calcul, et ce que le client a réglé ou pas encore. */
export function Method({ formula, usageDays }: { formula: { id: string; version: number }; usageDays: number | null }) {
  const t = useTranslations('Services');
  return (
    <p className="hint">
      {t('method', { formula: formula.id, version: String(formula.version) })}{' '}
      {usageDays === null ? t('usageUnset') : t('usageSet', { days: String(usageDays) })}
    </p>
  );
}
