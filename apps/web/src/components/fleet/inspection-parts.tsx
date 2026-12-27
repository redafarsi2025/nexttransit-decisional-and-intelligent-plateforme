'use client';
// Ce que partagent les écrans des inspections mesurées : la valeur avec son unité, le jugement, les limites du client et
// leur saisie. Une limite absente se dit, aucune n'est proposée.
import { signedMeasurementUnits, validityDaysMaximum, type AssetInspectionsResponse, type InspectionLimits, type InspectionVerdictCode, type MeasurementUnitsResponse } from '@nexttransit/contracts';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { get } from '../../lib/api';
import { CalendarDate, decimalText, Instant, Labeled, type Active } from './common';

export type Units = MeasurementUnitsResponse['items'];
export type FollowedPoint = AssetInspectionsResponse['points'][number];

/** Une mesure peut être négative ; au téléphone, le clavier français écrit une virgule. */
export const measurePattern = String.raw`-?\d{1,9}([.,]\d{1,3})?`;
const positivePattern = String.raw`\d{1,9}([.,]\d{1,3})?`;
/** Un clavier avec le signe moins dès que l'unité, une limite ou la dernière valeur peut être sous zéro. */
export const keyboardOf = (unitCode: string, ...known: (string | null | undefined)[]): 'text' | 'decimal' =>
  signedMeasurementUnits.includes(unitCode) || known.some((value) => value?.startsWith('-')) ? 'text' : 'decimal';
/** Ce que l'API reçoit : un point décimal. */
export const measureOf = (typed: string): string => typed.trim().replace(',', '.');

// La liste est commune à tous les clients : une page qui montre dix mesures ne la demande qu'une fois.
let known: Promise<Units> | null = null;
/** Les unités pour une phrase ; vides tant que la liste n'est pas lue, le code de l'unité s'affiche alors. */
export function useMeasurementUnits(needed: boolean): Units {
  const [units, setUnits] = useState<Units>([]);
  useEffect(() => {
    if (!needed) return;
    known ??= get<MeasurementUnitsResponse>('/measurement-units').then((answer) => {
      if (answer.ok) return answer.data.items;
      known = null;
      return [];
    });
    void known.then(setUnits);
  }, [needed]);
  return units;
}

/** Le symbole d'une unité dans la langue de la page. */
export function useUnitName(units: Units): (code: string) => string {
  const locale = useLocale();
  return (code) => units.find((one) => one.code === code)?.label[locale] ?? code;
}

/** Une valeur exacte, collée à son unité dans le sens de lecture de l'unité. */
export function useMeasure(units: Units): (unitCode: string, value: string) => string {
  const locale = useLocale();
  const name = useUnitName(units);
  return (unitCode, value) => `\u2068${decimalText(locale, value)}\u00a0${name(unitCode)}\u2069`;
}

export function VerdictBadge({ verdict }: { verdict: InspectionVerdictCode }) {
  const t = useTranslations('Inspections.verdict');
  return <span className={`badge verdict-${verdict.toLowerCase().replace('_', '-')}`}>{t(verdict)}</span>;
}

/** La dernière mesure a atteint une limite : elle attend un geste. */
export function limitReached({ latest }: FollowedPoint): boolean {
  return latest !== null && (latest.verdict === 'CRITICAL' || latest.verdict === 'WARNING');
}

export function PointName({ point: { name, position } }: { point: { name: string; position: string | null } }) {
  return (
    <>
      <bdi>{name}</bdi>
      {position !== null && (
        <span className="sub">
          <bdi>{position}</bdi>
        </span>
      )}
    </>
  );
}

/** Les limites telles que le client les a données, ou leur absence. */
export function LimitsText({ limits, unitCode, units }: { limits: InspectionLimits | null; unitCode: string; units: Units }) {
  const t = useTranslations('Inspections.limits');
  const measure = useMeasure(units);
  const side = (limit: string | null, warning: string | null, name: 'low' | 'high') =>
    limit !== null && (
      <span className="block">
        {t(name, { value: measure(unitCode, limit) })}
        {warning !== null && <span className="sub">{t(name === 'low' ? 'lowWarning' : 'highWarning', { value: measure(unitCode, warning) })}</span>}
      </span>
    );
  return (
    <>
      {limits === null || (limits.lowLimit === null && limits.highLimit === null) ? (
        <span className="muted">{t('none')}</span>
      ) : (
        <>
          {side(limits.lowLimit, limits.lowWarning, 'low')}
          {side(limits.highLimit, limits.highWarning, 'high')}
        </>
      )}
      {limits?.readingError != null && <span className="sub">{t('error', { value: measure(unitCode, limits.readingError) })}</span>}
      {limits?.validityDays != null && <span className="sub">{t('validity', { days: limits.validityDays })}</span>}
    </>
  );
}

/** La dernière mesure d'un point, son jugement, et si elle est à refaire. */
export function LatestText({
  point: { latest, redo, validUntil, unitCode },
  units,
  active,
}: {
  point: Pick<FollowedPoint, 'latest' | 'redo' | 'validUntil' | 'unitCode'>;
  units: Units;
  active: Active;
}) {
  const t = useTranslations('Inspections');
  const measure = useMeasure(units);
  return (
    <>
      <span className="badges">
        {latest && <VerdictBadge verdict={latest.verdict} />}
        {redo && <span className="badge verdict-redo">{t(`redo.${redo}`)}</span>}
      </span>
      {latest ? (
        <span className="block">
          <strong className="number">{measure(unitCode, latest.value)}</strong>{' '}
          <span className="sub">
            <Instant value={latest.measuredAt} timeZone={active.timeZone} />
          </span>
        </span>
      ) : (
        redo === null && <span className="muted">{t('never')}</span>
      )}
      {redo === null && validUntil !== null && <span className="sub">{t.rich('validUntil', { date: () => <CalendarDate value={validUntil} /> })}</span>}
      {redo === 'EXPIRED' && validUntil !== null && <span className="sub">{t.rich('expiredOn', { date: () => <CalendarDate value={validUntil} /> })}</span>}
      {latest && latest.recordedVerdict !== latest.verdict && (
        <span className="reason">{t('limitsChanged', { verdict: t(`verdict.${latest.recordedVerdict}`) })}</span>
      )}
    </>
  );
}

const bounds = ['lowLimit', 'lowWarning', 'highWarning', 'highLimit'] as const;
export type GivenLimits = Record<(typeof bounds)[number] | 'readingError' | 'validityDays', string>;
export const noLimits: GivenLimits = { lowLimit: '', lowWarning: '', highWarning: '', highLimit: '', readingError: '', validityDays: '' };

/** Le formulaire part du réglage en vigueur : l'enregistrer le remplace en entier. */
export const givenLimits = (limits: InspectionLimits | null): GivenLimits =>
  limits === null
    ? noLimits
    : {
        lowLimit: limits.lowLimit ?? '',
        lowWarning: limits.lowWarning ?? '',
        highWarning: limits.highWarning ?? '',
        highLimit: limits.highLimit ?? '',
        readingError: limits.readingError ?? '',
        validityDays: limits.validityDays === null ? '' : String(limits.validityDays),
      };
const orNull = (typed: string): string | null => (typed.trim() === '' ? null : measureOf(typed));
/** Un champ vide reste vide : il ne devient jamais zéro. */
export const limitsBody = (given: GivenLimits) => ({
  lowLimit: orNull(given.lowLimit),
  lowWarning: orNull(given.lowWarning),
  highWarning: orNull(given.highWarning),
  highLimit: orNull(given.highLimit),
  readingError: orNull(given.readingError),
  validityDays: given.validityDays === '' ? null : Number(given.validityDays),
});

export function LimitFields({ id, unit, given, onChange }: { id: string; unit: string | null; given: GivenLimits; onChange: (given: GivenLimits) => void }) {
  const t = useTranslations('Inspections.form');
  const labelled = (name: keyof GivenLimits) => (unit === null ? t(name) : t('inUnit', { label: t(name), unit }));
  const field = (name: (typeof bounds)[number] | 'readingError', pattern: string, keyboard: 'text' | 'decimal') => (
    <Labeled key={name} id={`${id}-${name}`} label={labelled(name)}>
      <input
        id={`${id}-${name}`}
        inputMode={keyboard}
        pattern={pattern}
        dir="ltr"
        autoComplete="off"
        aria-describedby={`${id}-limits-hint`}
        // Un seuil d'alerte prévient avant une limite : il ne va pas sans elle.
        required={(name === 'lowLimit' && given.lowWarning !== '') || (name === 'highLimit' && given.highWarning !== '')}
        value={given[name]}
        onChange={(event) => { onChange({ ...given, [name]: event.target.value }); }}
      />
    </Labeled>
  );
  return (
    <fieldset className="field">
      <legend>{t('limits')}</legend>
      <p className="hint" id={`${id}-limits-hint`}>{t('limitsHint')}</p>
      <div className="grid-2">{bounds.map((name) => field(name, measurePattern, 'text'))}</div>
      <div className="grid-2">
        {field('readingError', positivePattern, 'decimal')}
        <Labeled id={`${id}-validityDays`} label={t('validityDays')} hint={t('validityHint')}>
          <input
            id={`${id}-validityDays`}
            type="number"
            min={1}
            max={validityDaysMaximum}
            dir="ltr"
            aria-describedby={`${id}-validityDays-hint`}
            value={given.validityDays}
            onChange={(event) => { onChange({ ...given, validityDays: event.target.value }); }}
          />
        </Labeled>
      </div>
    </fieldset>
  );
}
