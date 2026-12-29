'use client';
// Ce que partagent les écrans du parc : la session et ses droits, les refus traduits, les dates dans le fuseau du
// client, les valeurs de compteur telles qu'elles sont rangées (décimales exactes, jamais arrondies).
import { duplicateWindowMaximum, labourEntryMaximumHours, listLimits, textLimits, type MeResponse } from '@nexttransit/contracts';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { usePathname, useRouter } from '../../i18n/navigation';
import { get, type Answer, type Failure } from '../../lib/api';
import { canHold, forgetWhatWasRead, recognise } from '../../lib/field-store';

export type Active = NonNullable<MeResponse['active']>;

/**
 * La personne connectée et son client actif. Sans session : la connexion. Sans client actif (second facteur à
 * activer, aucun client choisi) : « Mon compte ». Une fois connecté, la page suit la langue du compte (§31.3).
 */
export function useActive(): { active: Active | null; failure: Failure | null } {
  const router = useRouter();
  const pathname = usePathname();
  const page = useLocale();
  const [active, setActive] = useState<Active | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  useEffect(() => {
    void get<MeResponse>('/me').then((answer) => {
      if (!answer.ok) {
        // Session fermée ailleurs, téléphone perdu par exemple : ce que cet appareil avait lu s'efface.
        if (answer.revoked && canHold()) void forgetWhatWasRead();
        if (answer.status === 401) router.replace('/login');
        else setFailure(answer.error);
        return;
      }
      const me = answer.data;
      // Un téléphone partagé ne montre pas, sans réseau, les données de la personne d'avant.
      if (canHold()) void recognise(me);
      if (!me.active) router.replace('/account');
      else if (me.active.locale !== page) router.replace(pathname, { locale: me.active.locale });
      else setActive(me.active);
    });
  }, [router, pathname, page]);
  return { active, failure };
}

/** Lit une adresse de l'API et la relit sur demande. `null` tant que rien n'est arrivé. */
export function useLoad<T>(path: string | null): {
  data: T | null;
  failure: Failure | null;
  /** Relit et rend la nouvelle valeur ; `null` si la lecture a échoué. */
  reload: () => Promise<T | null>;
} {
  const [data, setData] = useState<T | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const asked = useRef(path);
  const reload = useCallback(async () => {
    if (path === null) return null;
    const answer = await get<T>(path);
    // Une réponse plus lente que la suivante ne la remplace pas.
    if (asked.current !== path) return null;
    if (!answer.ok) {
      setFailure(answer.error);
      return null;
    }
    setData(answer.data);
    setFailure(null);
    return answer.data;
  }, [path]);
  useEffect(() => {
    asked.current = path;
    void reload();
  }, [reload, path]);
  return { data, failure, reload };
}

/** Un filtre demandé par l'adresse (« ?show=decide »), s'il fait partie de ceux de la page. */
export type Asked = string | string[] | undefined;
export function askedOf<T extends string>(offered: readonly T[], asked: Asked): T | undefined {
  return offered.find((one) => one === asked);
}

type Values = Record<string, string | number>;
type Dynamic = { (key: string, values?: Values): string; has: (key: string) => boolean };

/**
 * Le texte d'une clé calculée à partir d'un code de l'API (règle, champ, problème de ligne) ; `null` si le
 * catalogue ne la connaît pas : l'écran montre alors un texte générique, jamais le code.
 */
export function useDynamic(
  namespace:
    | 'Assets'
    | 'Import'
    | 'Expenses'
    | 'Indicators.formula'
    | `${'Assets' | 'Import' | 'Fleet' | 'Maintenance' | 'Decision' | 'Contracts' | 'Indicators' | 'Attachments' | 'Field' | 'Positions'}.refusal`,
) {
  const t = useTranslations(namespace) as unknown as Dynamic;
  return (key: string, values?: Values): string | null => (t.has(key) ? t(key, values) : null);
}

/** Les bornes citées par les textes : celles des contrats, jamais recopiées dans une traduction. */
const citedBounds = {
  codeMax: textLimits.code,
  titleMax: textLimits.title,
  noteMax: textLimits.note,
  textMax: textLimits.text,
  windowMax: duplicateWindowMaximum,
  labourMax: labourEntryMaximumHours,
  filesMax: listLimits.attachments,
};
/** Ces bornes, écrites comme la langue de la page écrit un nombre (« 2 000 »). */
export function useCitedBounds(): Record<keyof typeof citedBounds, string> {
  const format = new Intl.NumberFormat(useLocale(), { numberingSystem: 'latn' });
  return Object.fromEntries(Object.entries(citedBounds).map(([name, bound]) => [name, format.format(bound)])) as Record<keyof typeof citedBounds, string>;
}

/** Le texte d'un refus de l'API : la règle du module si elle a un texte, sinon le message du code d'erreur. */
export function RefusalText({ answer, tooLarge }: { answer: Answer<unknown> | null; tooLarge?: boolean }) {
  const errors = useTranslations('Auth.errors');
  const assets = useDynamic('Assets.refusal');
  const imports = useDynamic('Import.refusal');
  const fleet = useDynamic('Fleet.refusal');
  const maintenance = useDynamic('Maintenance.refusal');
  const decisions = useDynamic('Decision.refusal');
  const contracts = useDynamic('Contracts.refusal');
  const indicators = useDynamic('Indicators.refusal');
  const files = useDynamic('Attachments.refusal');
  const field = useDynamic('Field.refusal');
  const positions = useDynamic('Positions.refusal');
  const bounds = useCitedBounds();
  if (!answer || answer.ok) return null;
  let text = errors(answer.error);
  const [module, name] = (answer.rule ?? '').split('.', 2);
  if (answer.error === 'rule_violated' && name) {
    const catalog = { assets, import: imports, organization: fleet, maintenance, decision: decisions, commercial: contracts, kpi: indicators, evidence: files, sync: field, telemetry: positions }[module ?? ''];
    text = catalog?.(name, bounds) ?? text;
  }
  // Un corps trop long est coupé par l'API avant tout contrôle : pour un fichier, c'est sa taille.
  if (tooLarge && answer.status === 413) text = imports('file_too_large') ?? text;
  return (
    <p className="problem" role="alert">
      {text}
    </p>
  );
}

/** Un problème de ligne ou de saisie, tel que l'API le rend. */
export interface Issue {
  code: string;
  field?: string | undefined;
  details?: Record<string, string> | undefined;
}

/** Le texte d'un problème, avec ses faits (date, ligne, prix). Un code inconnu du catalogue : un texte générique. */
export function useIssueText(): (issue: Issue) => string {
  const locale = useLocale();
  const dynamic = useDynamic('Import');
  const errors = useTranslations('Auth.errors');
  const fleet = useTranslations('Fleet');
  return ({ code, field, details }) => {
    const label = field ? (dynamic(`field.${field}`) ?? '') : '';
    const values = { ...details, ...(details?.['date'] && { date: dateText(locale, details['date']) }), field: label };
    const text = dynamic(`issue.${code}`, values) ?? errors('rule_violated');
    // Ce texte vaut pour plusieurs champs : le champ se dit devant.
    return code === 'VALUE_REFUSED' && label !== '' ? fleet('fieldIssue', { field: label, text }) : text;
  };
}

export function Failed({ failure }: { failure: Failure }) {
  const t = useTranslations('Auth.errors');
  return (
    <p className="problem" role="alert">
      {t(failure)}
    </p>
  );
}

export function Loading() {
  const t = useTranslations('Fleet');
  return (
    <p role="status" className="muted">
      {t('loading')}
    </p>
  );
}

/** Une date et heure de l'API (UTC) en texte, dans le fuseau du client et la langue de la page. */
export function instantText(locale: string, value: string, timeZone: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(new Date(value));
}

/** Une date et heure de l'API (UTC), affichée dans le fuseau du client et la langue de la page. */
export function Instant({ value, timeZone }: { value: string | null; timeZone: string }) {
  const locale = useLocale();
  const t = useTranslations('Fleet');
  if (value === null) return <span className="muted">{t('none')}</span>;
  return <time dateTime={value}>{instantText(locale, value, timeZone)}</time>;
}

/** Une date calendaire « AAAA-MM-JJ » en texte, sans fuseau : elle ne se décale pas. */
export function dateText(locale: string, value: string): string {
  const [year, month, day] = value.split('-').map(Number) as [number, number, number];
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, day)));
}

export function CalendarDate({ value }: { value: string }) {
  const locale = useLocale();
  return <time dateTime={value}>{dateText(locale, value)}</time>;
}

/** Une décimale exacte dans la langue de la page. Elle reste un texte jusqu'ici : aucun arrondi, tous ses chiffres. */
export function decimalText(locale: string, value: string, minimumFractionDigits = 0): string {
  const format = new Intl.NumberFormat(locale, { numberingSystem: 'latn', minimumFractionDigits, maximumFractionDigits: 6 });
  return format.format(value as Intl.StringNumericLiteral);
}

/** Un pourcentage déjà calculé (66.8 pour 66,8 %), écrit comme la langue le veut. */
export function percentText(locale: string, value: string): string {
  const format = new Intl.NumberFormat(locale, { numberingSystem: 'latn', style: 'unit', unit: 'percent', maximumFractionDigits: 6 });
  return format.format(value as Intl.StringNumericLiteral);
}

/** Un montant exact avec sa devise. */
export function Money({ amount, currency }: { amount: string; currency: string }) {
  const locale = useLocale();
  return (
    <bdi dir="ltr" className="number">
      {decimalText(locale, amount, 2)}
      {'\u00a0'}
      {currency}
    </bdi>
  );
}

/** Valeur de compteur exacte, avec son unité traduite ; de gauche à droite même en arabe. */
export function MeterValue({ value, unitCode }: { value: string | null; unitCode: string }) {
  const assets = useDynamic('Assets');
  const fleet = useTranslations('Fleet');
  if (value === null) return <span className="muted">{fleet('noReading')}</span>;
  const unit = assets(`unit.${unitCode}`) ?? unitCode;
  return (
    <bdi dir="ltr" className="number">
      {value}
      {'\u00a0'}
      {unit}
    </bdi>
  );
}

/** L'heure locale du client, maintenant par défaut, au format d'un champ « date et heure » (« 2026-12-21T08:30 »). */
export function nowIn(timeZone: string, instant = new Date()): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(instant)
      .map(({ type, value }) => [type, value]),
  ) as Record<string, string>;
  return `${parts['year'] ?? ''}-${parts['month'] ?? ''}-${parts['day'] ?? ''}T${parts['hour'] ?? ''}:${parts['minute'] ?? ''}`;
}

/** En-tête d'une page : titre, phrase d'aide et actions. */
export function PageHead({ title, lead, children }: { title: ReactNode; lead?: ReactNode; children?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {lead && <p className="lead">{lead}</p>}
      </div>
      {children && <div className="actions">{children}</div>}
    </div>
  );
}

/** Un champ : libellé visible, aide facultative, et l'entrée elle-même. */
export function Labeled({
  id,
  label,
  hint,
  children,
}: {
  id: string;
  label: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children}
      {hint && (
        <p className="hint" id={`${id}-hint`}>
          {hint}
        </p>
      )}
    </div>
  );
}
