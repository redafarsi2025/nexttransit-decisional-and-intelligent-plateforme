'use client';
// Registre commun des indicateurs (§16.1) et panneau de preuves (§16.2) : un seul écran ouvre n'importe quel chiffre sur sa
// définition, ce qu'il ne voit pas, et les lignes qu'il compte ou écarte. Le même panneau sert au chiffre du moment et au
// chiffre figé dans un dossier.
import {
  baseUnitOf,
  lineUnitOf,
  type IndicatorCode,
  type IndicatorGap,
  type IndicatorLineUnit,
  type IndicatorMeter,
  type IndicatorResponse,
  type IndicatorsResponse,
  type IndicatorSummary,
  type PlacesResponse,
} from '@nexttransit/contracts';
import { useLocale, useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { Link, useRouter } from '../../i18n/navigation';
import { card, type Tone } from '../card';
import { Done, Submit, useSubmit } from './asset-maintenance';
import { Hypothesis, PeriodChoice, Tile, useDays } from './availability';
import { CalendarDate, decimalText, Failed, Instant, Labeled, Loading, Money, nowIn, PageHead, RefusalText, useActive, useDynamic, useLoad, type Active } from './common';
import { listHref } from './expense-criteria';
import { indicatorHref, type IndicatorCriteria } from './indicator-criteria';
import { keepView, ShortList, View, Views } from './views';

type Definition = IndicatorsResponse['indicators'][number];
type Marks = Pick<Definition, 'assumption' | 'nature'>;
type Line = IndicatorResponse['lines'][number];
type Subject = { asset: string } | { contract: string };

// ————— Valeurs —————

/** Une durée signée : une part peut se retrancher. */
function Duration({ value }: { value: string }) {
  const inDays = useDays();
  const duration = Number(value);
  return (
    <bdi className="number">
      {duration < 0 && '\u2212\u00a0'}
      {inDays(Math.abs(duration))}
    </bdi>
  );
}

export function Usage({ value, meter }: { value: string; meter: IndicatorMeter | null }) {
  const locale = useLocale();
  const t = useTranslations('Indicators.use');
  return (
    <bdi dir="ltr" className="number">
      {meter === null ? decimalText(locale, value) : t(meter, { value: decimalText(locale, value) })}
    </bdi>
  );
}

/** Des litres, exacts ; `signed` : un écart, avec son signe. */
export function Litres({ value, signed = false }: { value: string; signed?: boolean }) {
  const locale = useLocale();
  const t = useTranslations('Indicators');
  const text = decimalText(locale, value.replace('-', ''));
  const sign = value.startsWith('-') ? '\u2212' : signed && value !== '0' ? '+' : '';
  return <bdi className="number">{t('litres', { value: `${sign}${text}` })}</bdi>;
}

/** Litres aux cent kilomètres, ou par heure. */
export function LitresPerUse({ value, meter }: { value: string; meter: IndicatorMeter | null }) {
  const locale = useLocale();
  const t = useTranslations('Indicators.litresPerUse');
  return <bdi className="number">{meter === null ? decimalText(locale, value) : t(meter, { value: decimalText(locale, value) })}</bdi>;
}

/** Un nombre d'enregistrements, sans unité : la colonne ou le titre dit lesquels. */
function Count({ value }: { value: string }) {
  return <bdi className="number">{decimalText(useLocale(), value)}</bdi>;
}

interface QuantityProps {
  value: string;
  unit: IndicatorLineUnit;
  currency: string | null;
  meter: IndicatorMeter | null;
}

/** La part d'une ligne, ou leur somme, dans l'unité qu'elles portent. */
function Quantity({ value, unit, currency, meter }: QuantityProps) {
  if (unit === 'LITRES') return <Litres value={value} />;
  if (unit === 'COUNT') return <Count value={value} />;
  if (unit === 'USE') return <Usage value={value} meter={meter} />;
  return unit === 'MONEY' ? <Money amount={value} currency={currency ?? ''} /> : <Duration value={value} />;
}

/** Une valeur du registre avec son unité. Un coût arrondi à zéro n'est pas nul. */
function IndicatorValue({ unit, value, currency, meter }: Pick<IndicatorSummary, 'unit' | 'currency' | 'meter'> & { value: string }) {
  const locale = useLocale();
  const t = useTranslations('Indicators');
  if (unit === 'DURATION') return <Duration value={value} />;
  if (unit === 'LITRES_PER_USE') return <LitresPerUse value={value} meter={meter} />;
  if (unit === 'COUNT') return <Count value={value} />;
  if (unit === 'USE_PER_FAILURE') return <Usage value={value} meter={meter} />;
  if (unit === 'PERCENT' || unit === 'SHARE') {
    const format = new Intl.NumberFormat(locale, { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 });
    return <bdi className="number">{format.format(Number(value) / 100)}</bdi>;
  }
  const amount = <Money amount={value} currency={currency ?? ''} />;
  if (unit === 'MONEY') return amount;
  return (
    <>
      {Number(value) > 0 ? amount : t('less', { value: `${decimalText(locale, '0.0001')}\u00a0${currency ?? ''}` })}
      {meter !== null && <> {t(`perUse.${meter}`)}</>}
    </>
  );
}

export function IndicatorMarks({ assumption, nature }: Marks) {
  const t = useTranslations('Indicators');
  return (
    <>
      {nature === 'ESTIMATED' && <> <span className="badge hypothesis">{t('nature.ESTIMATED')}</span></>}
      {assumption !== null && <> <Hypothesis /></>}
    </>
  );
}

/** La valeur, ou ce qui manque pour la calculer : jamais un zéro à sa place. */
export function IndicatorOutcome({ data }: { data: IndicatorSummary }) {
  const t = useTranslations('Indicators');
  return data.outcome.status === 'COMPUTED' ? (
    <IndicatorValue {...data} value={data.outcome.value} />
  ) : (
    <span className="no-figure">{t('panel.none', { missing: t(`missing.${data.outcome.missing}`) })}</span>
  );
}

// ————— Registre —————

/** Un indicateur prend la couleur du sujet qu'il mesure. */
const domainTone = { EQUIPMENT: 'asset', SPENDING: 'money' } as const satisfies Record<Definition['domain'], Tone>;

export function IndicatorRegistry() {
  const views = useTranslations('Views');
  const t = useTranslations('Indicators');
  const { active, failure } = useActive();
  const { data, failure: loadFailure, reload } = useLoad<IndicatorsResponse>(active ? '/indicators' : null);
  const refused = failure ?? loadFailure;
  if (refused) return <Failed failure={refused} />;
  if (!active || !data) return <Loading />;
  const domains = [...new Set(data.indicators.map(({ domain }) => domain))];
  return (
    <div className="stack">
      <PageHead title={t('title')} lead={t('lead')} />
      <p className="hint">{t('thisMonth')}</p>
      <Views label={views('sections')} tabs={domains.map((domain) => ({ id: domain.toLowerCase(), label: t(`domain.${domain}`) }))}>
        {domains.map((domain) => (
          <View id={domain.toLowerCase()} key={domain}>
            <section {...card(domainTone[domain])} aria-labelledby={`domain-${domain}`}>
              <h2 id={`domain-${domain}`}>{t(`domain.${domain}`)}</h2>
              <ShortList items={data.indicators.filter((one) => one.domain === domain)} tall>
                {(shown) => (
                  <ul className="defect-list">
                    {shown.map((one) => (
                      <RegistryItem key={one.code} one={one} registry={data} active={active} onChanged={reload} />
                    ))}
                  </ul>
                )}
              </ShortList>
            </section>
          </View>
        ))}
      </Views>
    </div>
  );
}

/** Une valeur choisie par le client dit qui l'a écrite, et quand (§16.1). */
function SetBy({ at, name, active }: NonNullable<Definition['setBy']> & { active: Active }) {
  const t = useTranslations('Indicators');
  return (
    <p className="hint">
      {t.rich('setting.setBy', {
        date: () => <Instant value={at} timeZone={active.timeZone} />,
        name: () => (name === null ? t('panel.someone') : <bdi>{name}</bdi>),
      })}
    </p>
  );
}

interface RegistryItemProps {
  one: Definition;
  registry: IndicatorsResponse;
  active: Active;
  onChanged: () => Promise<unknown>;
}

function RegistryItem({ one, registry, active, onChanged }: RegistryItemProps) {
  const t = useTranslations('Indicators');
  return (
    <li>
      <h3>
        {t(`name.${one.code}`)}
        <IndicatorMarks {...one} />
      </h3>
      <p className="description">{t(`meaning.${one.code}`)}</p>
      {!one.readable ? (
        <p className="hint">{t('notReadable')}</p>
      ) : one.subjects.includes('ALL') ? (
        <CurrentValue code={one.code} criteria={{}} />
      ) : (
        <p>
          {t('oneByOne')} <Link href="/assets">{t('oneByOneLink')}</Link>
        </p>
      )}
      <details className="gesture">
        <summary>{t('panel.method')}</summary>
        <dl className="facts">
          <dt>{t('panel.formula')}</dt>
          <dd>
            {t(`formula.${versionKey(one)}.text`)}
            <span className="sub">{t('definition', { code: one.code, version: String(one.version) })}</span>
          </dd>
          {one.acceptsTarget && (
            <>
              <dt>{t('panel.target')}</dt>
              <dd>{one.target === null ? <span className="muted">{t('panel.noTarget')}</span> : <Target {...one} />}</dd>
            </>
          )}
          <dt>{t('panel.source')}</dt>
          <dd>{t(`formula.${versionKey(one)}.source`)}</dd>
          <dt>{t('panel.responsible')}</dt>
          <dd>
            <Responsible {...one} />
          </dd>
        </dl>
        {one.setBy !== null && <SetBy {...one.setBy} active={active} />}
      </details>
      {registry.canManage && <SettingForm one={one} members={registry.members} onChanged={onChanged} />}
    </li>
  );
}

/** Une formule garde le texte de sa version : un chiffre figé s'explique avec celle qui l'a calculé. */
function versionKey({ code, version }: Pick<Definition, 'code' | 'version'>) {
  return `${code}-v${String(version)}` as `FL-01-v2`;
}

function Target({ unit, target }: Pick<Definition, 'unit' | 'target'>) {
  return target === null ? null : <IndicatorValue unit={unit} value={target} currency={null} meter={null} />;
}

/** La personne nommée par le client ; à défaut, le domaine qui répond de l'indicateur. */
function Responsible({ responsible, steward }: Pick<Definition, 'responsible' | 'steward'>) {
  const t = useTranslations('Indicators');
  return (
    <>
      {responsible === null ? (
        <span className="muted">{t('panel.nobody')}</span>
      ) : responsible.name === null ? (
        t('panel.leftMember')
      ) : (
        <bdi>{responsible.name}</bdi>
      )}
      <span className="sub">
        {t('panel.steward')} : {t(`steward.${steward}`)}
      </span>
    </>
  );
}

function CurrentValue({ code, criteria }: { code: IndicatorCode; criteria: IndicatorCriteria }) {
  const t = useTranslations('Indicators');
  const { data, failure } = useLoad<IndicatorResponse>(indicatorHref(code, criteria));
  if (failure) return <Failed failure={failure} />;
  if (!data) return <Loading />;
  return (
    <p className="figure">
      <span className="tile-value">
        <IndicatorOutcome data={data} />
      </span>
      <Link href={indicatorHref(code, criteria)}>{t('open')}</Link>
    </p>
  );
}

/** Un indicateur mis en avant, sur sa période habituelle : son nom, ses marques, ses jours, et ses preuves d'un clic. */
export function HighlightedFigure({ code, active }: { code: IndicatorCode; active: Active }) {
  const t = useTranslations('Indicators');
  const { data, failure } = useLoad<IndicatorResponse>(indicatorHref(code, {}));
  return (
    <Tile
      label={
        <>
          {t(`name.${code}`)}
          {data && <IndicatorMarks {...data} />}
        </>
      }
      value={failure ? <Failed failure={failure} /> : data ? <IndicatorOutcome data={data} /> : <Loading />}
    >
      {data && <IndicatorPeriod period={data.period} active={active} />} <Link href={indicatorHref(code, {})}>{t('open')}</Link>
    </Tile>
  );
}

function SettingForm({ one, members, onChanged }: { one: Definition; members: IndicatorsResponse['members']; onChanged: () => Promise<unknown> }) {
  const t = useTranslations('Indicators.setting');
  const [target, setTarget] = useState(one.target ?? '');
  const named = one.responsible;
  // Une personne partie ne se propose plus : la liste repart de « personne ».
  const [responsible, setResponsible] = useState(named !== null && named.name !== null ? named.membershipId : '');
  const { busy, refusal, done, send } = useSubmit();
  const id = (name: string) => `${name}-${one.code}`;
  return (
    <details>
      <summary>{t('title')}</summary>
      <form
        aria-label={t('title')}
        onSubmit={(event) => {
          event.preventDefault();
          send(`/indicators/${one.code}/settings`, { target: target === '' ? null : target, responsibleId: responsible === '' ? null : responsible }, async () => {
            await onChanged();
            return t('saved');
          });
        }}
      >
        {one.acceptsTarget ? (
          <Labeled id={id('target')} label={t('target')} hint={t('targetHint')}>
            <input
              id={id('target')}
              dir="ltr"
              inputMode="decimal"
              pattern="\d{1,3}(\.\d)?"
              aria-describedby={`${id('target')}-hint`}
              value={target}
              onChange={(event) => { setTarget(event.target.value.trim()); }}
            />
          </Labeled>
        ) : (
          <p className="hint">{t('noTarget')}</p>
        )}
        <Labeled id={id('responsible')} label={t('responsible')}>
          <select id={id('responsible')} value={responsible} onChange={(event) => { setResponsible(event.target.value); }}>
            <option value="">{t('nobody')}</option>
            {members.map(({ membershipId, name }) => (
              <option key={membershipId} value={membershipId}>
                {name}
              </option>
            ))}
          </select>
        </Labeled>
        <RefusalText answer={refusal} />
        <Done text={done} />
        <Submit busy={busy}>{t('save')}</Submit>
      </form>
    </details>
  );
}

// ————— Sur la fiche d'un équipement ou d'un contrat —————

/** Douze mois civils, le mois en cours compris, au calendrier du client. */
export function twelveMonths(timeZone: string): { from: string; to: string } {
  const today = nowIn(timeZone).slice(0, 10);
  const [year, month] = today.split('-').map(Number) as [number, number];
  return { from: new Date(Date.UTC(year, month - 12, 1)).toISOString().slice(0, 10), to: today };
}

export function SubjectIndicators({ subject, active }: { subject: Subject; active: Active }) {
  const t = useTranslations('Indicators');
  const { data, failure } = useLoad<IndicatorsResponse>('/indicators');
  const kind = 'asset' in subject ? 'ASSET' : 'CONTRACT';
  if (failure) return <Failed failure={failure} />;
  const shown = (data?.indicators ?? []).filter(({ subjects, readable, highlighted }) => readable && highlighted && subjects.includes(kind));
  if (shown.length === 0) return null;
  const criteria = { ...twelveMonths(active.timeZone), ...subject };
  return (
    <section {...card('evidence')} aria-labelledby="subject-indicators">
      <h2 id="subject-indicators">{t(kind === 'ASSET' ? 'subject.asset' : 'subject.contract')}</h2>
      <dl className="tiles">
        {shown.map((one) => (
          <SubjectTile key={one.code} one={one} criteria={criteria} />
        ))}
      </dl>
      <p className="hint">{t('twelveMonths')}</p>
    </section>
  );
}

function SubjectTile({ one, criteria }: { one: Definition; criteria: IndicatorCriteria }) {
  const t = useTranslations('Indicators');
  const { data, failure } = useLoad<IndicatorResponse>(indicatorHref(one.code, criteria));
  return (
    <Tile
      label={
        <>
          {t(`name.${one.code}`)}
          <IndicatorMarks {...one} />
        </>
      }
      value={failure ? <Failed failure={failure} /> : data ? <IndicatorOutcome data={data} /> : <Loading />}
    >
      <Link href={indicatorHref(one.code, criteria)}>{t('open')}</Link>
    </Tile>
  );
}

// ————— Panneau de preuves —————

export function IndicatorEvidence({ code, criteria }: { code: IndicatorCode; criteria: IndicatorCriteria }) {
  const t = useTranslations('Indicators');
  const router = useRouter();
  const { active, failure } = useActive();
  const path = indicatorHref(code, criteria);
  const { data, failure: loadFailure } = useLoad<IndicatorResponse>(active ? path : null);
  if (failure) return <Failed failure={failure} />;
  if (!active) return <Loading />;
  const { from, to } = criteria;
  const days = from !== undefined && to !== undefined ? { from, to } : null;
  /** Un autre choix repart de la première page des lignes comptées. */
  const choose = (changed: { [K in keyof IndicatorCriteria]: string | undefined }) => {
    const next = Object.entries({ ...criteria, page: undefined, part: undefined, ...changed }).filter((entry): entry is [string, string] => entry[1] !== undefined);
    router.push(keepView(indicatorHref(code, Object.fromEntries(next))));
  };
  return (
    <div className="stack">
      <p>
        <Link href="/indicators">{t('back')}</Link>
      </p>
      <PageHead title={t(`name.${code}`)} lead={t(`meaning.${code}`)} />
      <PeriodChoice active={active} days={days} onChange={(chosen) => { choose({ from: chosen?.from, to: chosen?.to }); }} />
      {data && <Choices data={data} criteria={criteria} onChoose={choose} />}
      {loadFailure ? <Failed failure={loadFailure} /> : data ? <Panel data={data} active={active} hrefOf={(more) => indicatorHref(code, { ...criteria, ...more })} /> : <Loading />}
    </div>
  );
}

export function FrozenIndicator({ id, part, page }: { id: string; part: string | null; page: string | null }) {
  const t = useTranslations('Indicators');
  const { active, failure } = useActive();
  const query = new URLSearchParams({ ...(part !== null && { part }), ...(page !== null && { page }) }).toString();
  const { data, failure: loadFailure } = useLoad<IndicatorResponse>(active ? `/indicator-results/${id}${query === '' ? '' : `?${query}`}` : null);
  const refused = failure ?? loadFailure;
  if (refused) return <Failed failure={refused} />;
  if (!active || !data) return <Loading />;
  return (
    <div className="stack">
      <p>
        <Link href="/indicators">{t('back')}</Link>
      </p>
      <PageHead title={t(`name.${data.code}`)} lead={t(`meaning.${data.code}`)} />
      <Panel data={data} active={active} hrefOf={(more) => `/indicators/results/${id}?${new URLSearchParams(more).toString()}`} />
    </div>
  );
}

/** Le lieu, la devise et le compteur, quand l'indicateur s'en sert. */
function Choices({
  data,
  criteria,
  onChoose,
}: {
  data: IndicatorResponse;
  criteria: IndicatorCriteria;
  onChoose: (changed: { [K in keyof IndicatorCriteria]: string | undefined }) => void;
}) {
  const t = useTranslations('Indicators.panel');
  const placed = data.subjects.includes('NODE') && criteria.asset === undefined && criteria.contract === undefined;
  const places = useLoad<PlacesResponse>(placed ? `/places?for=${data.code === 'FL-20' ? 'downtime_cost.read' : data.domain === 'EQUIPMENT' ? 'asset.read' : 'expense.read'}` : null);
  const currencies = data.currency === null ? [] : [...new Set([data.currency, ...data.currencies])].sort();
  if (!placed && currencies.length < 2 && data.meter === null) return null;
  return (
    <section {...card('organization')} aria-labelledby="indicator-choices">
      <h2 id="indicator-choices">{t('choices')}</h2>
      <div className="grid-3">
        {placed && (
          <Labeled id="indicator-place" label={t('place')}>
            <select id="indicator-place" value={criteria.node ?? ''} onChange={(event) => { onChoose({ node: event.target.value || undefined }); }}>
              <option value="">{t('all')}</option>
              {(places.data ?? []).map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </Labeled>
        )}
        {currencies.length > 1 && data.currency !== null && (
          <Labeled id="indicator-currency" label={t('currency')}>
            <select id="indicator-currency" value={data.currency} onChange={(event) => { onChoose({ currency: event.target.value }); }}>
              {currencies.map((one) => (
                <option key={one} value={one}>
                  {one}
                </option>
              ))}
            </select>
          </Labeled>
        )}
        {data.meter !== null && (
          <Labeled id="indicator-meter" label={t('meter')}>
            <select id="indicator-meter" value={data.meter} onChange={(event) => { onChoose({ meter: event.target.value }); }}>
              <option value="KM">{t('km')}</option>
              <option value="HOURS">{t('hours')}</option>
            </select>
          </Labeled>
        )}
      </div>
    </section>
  );
}

type HrefOf = (more: IndicatorCriteria & { view?: string }) => string;

function Panel({ data, active, hrefOf }: { data: IndicatorResponse; active: Active; hrefOf: HrefOf }) {
  const views = useTranslations('Views');
  const t = useTranslations('Indicators');
  const { period, frozen, outcome } = data;
  return (
    <>
      <Views label={views('sections')} tabs={[{ id: 'value', label: views('tab.value') }, { id: 'method', label: views('tab.method') }, { id: 'lines', label: views('tab.lines') }]}>
        <View id="value">
          <section {...card(domainTone[data.domain])} aria-labelledby="indicator-value">
            <h2 id="indicator-value">
              {t('panel.value')}
              <IndicatorMarks {...data} />
            </h2>
            <p className="total">
              <IndicatorOutcome data={data} />
            </p>
            <dl className="facts">
              <dt>{t('panel.subject')}</dt>
              <dd>{data.subject.kind === 'ALL' ? t('panel.all') : <bdi>{data.subject.label}</bdi>}</dd>
              <dt>{t('panel.period')}</dt>
              <dd>
                <IndicatorPeriod period={period} active={active} />
              </dd>
              {data.acceptsTarget && (
                <>
                  <dt>{t('panel.target')}</dt>
                  <dd>
                    {data.target === null ? <span className="muted">{t('panel.noTarget')}</span> : <Target {...data} />}
                    {outcome.status === 'COMPUTED' && outcome.targetReached !== null && (
                      <span className="sub">{t(outcome.targetReached ? 'panel.reached' : 'panel.notReached')}</span>
                    )}
                  </dd>
                </>
              )}
              {/* Qui répond du chiffre aujourd'hui ne dit rien d'un chiffre figé. */}
              {frozen === null && (
                <>
                  <dt>{t('panel.responsible')}</dt>
                  <dd>
                    <Responsible {...data} />
                  </dd>
                </>
              )}
            </dl>
            <p className="hint">
              {frozen === null
                ? t('panel.live')
                : t.rich('panel.frozen', {
                    date: () => <Instant value={frozen.computedAt} timeZone={active.timeZone} />,
                    name: () => (frozen.computedBy === null ? t('panel.someone') : <bdi>{frozen.computedBy}</bdi>),
                  })}
            </p>
            <IndicatorGaps gaps={data.gaps} frozen={frozen !== null} />
          </section>
        </View>
        <View id="method">
          <Method data={data} />
        </View>
        <View id="lines">
          <Lines data={data} active={active} hrefOf={hrefOf} />
        </View>
      </Views>
    </>
  );
}

export function IndicatorPeriod({ period, active }: { period: IndicatorSummary['period']; active: Active }) {
  const t = useTranslations('Availability');
  return t.rich('covered', {
    first: () => <CalendarDate value={period.firstDay} />,
    last: () => <CalendarDate value={period.lastDay} />,
    until: () => <Instant value={period.to} timeZone={active.timeZone} />,
  });
}

/** Deux lacunes tiennent aux droits de qui calcule : dans un chiffre figé, ce n'est pas la personne qui lit. */
const isAuthorGap = (code: IndicatorGap['code']): code is 'COST_HIDDEN' | 'READABLE_PLACES_ONLY' => code === 'COST_HIDDEN' || code === 'READABLE_PLACES_ONLY';

/** Ce que le chiffre n'a pas pu voir : à côté de lui, jamais caché. */
export function IndicatorGaps({ gaps, frozen }: { gaps: IndicatorSummary['gaps']; frozen: boolean }) {
  const t = useTranslations('Indicators');
  const inDays = useDays();
  if (gaps.length === 0) return null;
  return (
    <div className="missing">
      <h3>{t('panel.gaps')}</h3>
      <ul>
        {gaps.map(({ code, count, duration }) => (
          <li key={code}>{t(frozen && isAuthorGap(code) ? `gapFrozen.${code}` : `gap.${code}`, { count: count ?? 0, duration: inDays(duration ?? 0) })}</li>
        ))}
      </ul>
    </div>
  );
}

function Method({ data }: { data: IndicatorResponse }) {
  const t = useTranslations('Indicators');
  // Le dénominateur n'existe que pour un rapport : son texte manque aux autres formules.
  const dynamic = useDynamic('Indicators.formula');
  const key = versionKey(data);
  const { outcome, unit, currency, meter } = data;
  const term = (name: string, value: ReactNode) => (value === null ? name : t.rich('panel.term', { name, value: () => value }));
  const computed = outcome.status === 'COMPUTED' ? outcome : null;
  const denominator = dynamic(`${key}.denominator`);
  const rows: [label: string, text: ReactNode][] = [
    [t('panel.formula'), t(`formula.${key}.text`)],
    [
      t(denominator === null ? 'panel.sum' : 'panel.numerator'),
      term(t(`formula.${key}.numerator`), computed && <Quantity unit={lineUnitOf[unit]} value={computed.numerator} currency={currency} meter={meter} />),
    ],
    ...(denominator === null
      ? []
      : ([
          [
            t('panel.denominator'),
            term(
              denominator,
              computed && computed.denominator !== null && <Quantity unit={baseUnitOf[unit]} value={computed.denominator} currency={currency} meter={meter} />,
            ),
          ],
        ] satisfies [string, ReactNode][])),
    [t('panel.source'), t(`formula.${key}.source`)],
    [t('panel.excludedRule'), t(`formula.${key}.excluded`)],
    [t('panel.missingRule'), t(`formula.${key}.missing`)],
    [t('panel.rounding'), t(`formula.${key}.rounding`)],
    [t('panel.combine'), t(`aggregation.${data.aggregation}`)],
    [t('panel.reading'), t(`direction.${data.direction}`)],
    [
      t('panel.version'),
      t.rich('panel.versionValue', { code: data.code, version: String(data.version), date: () => <CalendarDate value={data.since} /> }),
    ],
  ];
  return (
    <section {...card('evidence')} aria-labelledby="indicator-method">
      <h2 id="indicator-method">{t('panel.method')}</h2>
      <dl className="facts">
        {rows.map(([label, text]) => (
          <Row key={label} label={label}>
            {text}
          </Row>
        ))}
      </dl>
      {data.nature === 'ESTIMATED' && <p className="hint">{t('natureHint')}</p>}
      {data.assumption !== null && <p className="hint">{t(`assumption.${data.assumption as 'O-03' | 'SD-18'}`)}</p>}
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </>
  );
}

function Lines({ data, active, hrefOf }: { data: IndicatorResponse; active: Active; hrefOf: HrefOf }) {
  const t = useTranslations('Indicators.panel');
  const router = useRouter();
  const { counts, part, rounding, page, pages } = data;
  const based = data.aggregation === 'RATIO' && part === 'counted';
  return (
    <section {...card(domainTone[data.domain])} aria-labelledby="indicator-lines">
      <h2 id="indicator-lines">{t('lines')}</h2>
      <nav className="filters" aria-label={t('lines')}>
        {(['counted', 'excluded'] as const).map((one) => (
          <Link key={one} className="button secondary" href={hrefOf({ part: one, page: '1', view: 'lines' })} scroll={false} aria-current={part === one ? 'true' : undefined}>
            {t(one === 'counted' ? 'countedLines' : 'excludedLines', { count: String(counts[one]) })}
          </Link>
        ))}
      </nav>
      {rounding !== null && part === 'counted' && (
        <p className="hint">
          {t.rich('roundingGap', { value: () => <Money amount={rounding.replace('-', '')} currency={data.currency ?? ''} /> })}
        </p>
      )}
      {data.lines.length === 0 ? (
        <p className="muted">{t(part === 'counted' ? 'noCounted' : 'noExcluded')}</p>
      ) : (
        <ShortList
          items={data.lines}
          key={part}
          rest={{ part: page, parts: pages, more: page < pages, onPart: (to) => { router.push(hrefOf({ part, page: String(to), view: 'lines' }), { scroll: false }); } }}
        >
          {(shown) => (
            <div className="table-wrap">
              <table>
                <caption className="visually-hidden">{t('lines')}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t('line')}</th>
                    <th scope="col">{t('date')}</th>
                    <th scope="col">{t('why')}</th>
                    <th scope="col">{t('part')}</th>
                    {based && <th scope="col">{t('base')}</th>}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((line, index) => (
                    // Un arrêt peut donner deux lignes : son rang dans la page le distingue.
                    <LineRow key={`${String(page)}-${String(index)}`} line={line} data={data} active={active} based={based} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </ShortList>
      )}
    </section>
  );
}

/** La page qui montre l'enregistrement. L'écran visé vérifie les droits. */
function recordHref({ recordType, recordId, parentId, day }: Line): string | null {
  if (recordType === 'EXPENSE' || recordType === 'EXPENSE_METER') {
    return day === null ? null : listHref({ from: day, to: day, ...(parentId !== null && { asset: parentId }) });
  }
  if (recordType === 'WORK_ORDER') return recordId === null ? null : `/work-orders/${recordId}`;
  const asset = recordType === 'ASSET' ? recordId : parentId;
  if (recordType === 'SERVICE' && asset !== null) return `/assets/${asset}?view=care`;
  return asset === null ? null : `/assets/${asset}`;
}

function LineRow({ line, data, active, based }: { line: Line; data: IndicatorResponse; active: Active; based: boolean }) {
  const t = useTranslations('Indicators');
  const href = recordHref(line);
  const label = <bdi>{line.label}</bdi>;
  const none = <span className="muted">{t('panel.noPart')}</span>;
  return (
    <tr>
      <th scope="row">
        {href === null ? label : <Link href={href}>{label}</Link>}
        <span className="sub">
          {t(`record.${line.recordType}`)}
          {line.origin !== null && <> · {t(`origin.${line.origin}`)}</>}
        </span>
        <span className="sub">
          <bdi>{line.place}</bdi>
        </span>
      </th>
      <td>
        <When line={line} active={active} />
      </td>
      <td>{t(`reason.${line.reason}`)}</td>
      <td className="number-cell">
        {line.quantity === null || line.unit === null ? none : <Quantity value={line.quantity} unit={line.unit} currency={line.currency} meter={data.meter} />}
      </td>
      {based && (
        <td className="number-cell">
          {line.base === null ? none : <Quantity value={line.base} unit={baseUnitOf[data.unit]} currency={data.currency} meter={data.meter} />}
        </td>
      )}
    </tr>
  );
}

function When({ line: { day, startedAt, endedAt, recordType }, active }: { line: Line; active: Active }) {
  const t = useTranslations('Indicators.panel');
  if (day !== null) return <CalendarDate value={day} />;
  if (startedAt === null) return <span className="muted">{t('noPart')}</span>;
  return (
    <>
      {t.rich('since', { date: () => <Instant value={startedAt} timeZone={active.timeZone} /> })}
      {(endedAt !== null || recordType === 'DOWNTIME') && (
        <span className="sub">
          {endedAt === null ? t('ongoing') : t.rich('until', { date: () => <Instant value={endedAt} timeZone={active.timeZone} /> })}
        </span>
      )}
    </>
  );
}
