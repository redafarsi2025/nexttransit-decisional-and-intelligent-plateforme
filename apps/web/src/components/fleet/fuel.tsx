'use client';
// Carburant sans boîtier : consommation entre deux pleins complets, pleins plus grands que le réservoir, litres à
// expliquer. Aucune cause nommée, aucun montant sans le droit de lire les dépenses. Sans réglage du client, l'écran dit « en attente ».
import { earliestDay, latestDay, type AssetFuelResponse, type FuelResponse, type IndicatorMeter } from '@nexttransit/contracts';
import { useLocale, useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { Link } from '../../i18n/navigation';
import { card } from '../card';
import { Done, Submit, useSubmit } from './asset-maintenance';
import { PeriodChoice, Tile, type Days } from './availability';
import { CalendarDate, Failed, Instant, Labeled, Loading, Money, PageHead, percentText, RefusalText, useActive, useLoad, type Active } from './common';
import { listHref } from './expense-criteria';
import { indicatorHref } from './indicator-criteria';
import { Litres, LitresPerUse, twelveMonths, Usage } from './indicators';
import { ShortList, View, Views } from './views';

type Facts = FuelResponse['assets'][number];
type Setting = AssetFuelResponse['settings'][number];

/** Les douze derniers mois au départ ; `null` : le mois en cours, choisi par l'API. */
function usePeriod(active: Active | null) {
  const [chosen, setChosen] = useState<Days | null | undefined>(undefined);
  const days = chosen === undefined ? (active ? twelveMonths(active.timeZone) : null) : chosen;
  return { days, setDays: setChosen, query: days ? `?from=${days.from}&to=${days.to}` : '' };
}

function Observation({ partial }: { partial: boolean }) {
  const t = useTranslations('Fuel');
  return (
    <>
      <p className="hint">{t('observation')}</p>
      {partial && <p className="hint">{t('partial')}</p>}
    </>
  );
}

function Consumption({ consumption, meter }: Pick<Facts, 'consumption' | 'meter'>) {
  const t = useTranslations('Fuel');
  const missing = useTranslations('Indicators.missing');
  return consumption.status === 'COMPUTED' ? (
    <LitresPerUse value={consumption.value} meter={meter} />
  ) : (
    <span className="no-figure">{t('none', { missing: missing(consumption.missing) })}</span>
  );
}

function Expected({ reference }: Pick<Facts, 'reference'>) {
  const t = useTranslations('Fuel');
  if (reference === null) return null;
  return t.rich('expected', { value: () => <LitresPerUse {...reference} /> });
}

/** La limite du client, et rien d'autre : jamais « normal » ni « anormal ». */
function LimitBadge({ drift }: Pick<Facts, 'drift'>) {
  const t = useTranslations('Fuel');
  if (drift?.total == null) return null;
  if (drift.over === null) return <span className="badge">{t('noLimit')}</span>;
  return <span className={`badge ${drift.over ? 'quarantined' : 'valid'}`}>{t(drift.over ? 'over' : 'under')}</span>;
}

// ————— Tous les équipements —————

export function FuelOverview() {
  const t = useTranslations('Fuel');
  const { active, failure } = useActive();
  const { days, setDays, query } = usePeriod(active);
  const { data, failure: loadFailure } = useLoad<FuelResponse>(active ? `/fuel${query}` : null);
  if (failure) return <Failed failure={failure} />;
  if (!active) return <Loading />;
  return (
    <div className="stack">
      <PageHead title={t('title')} lead={t('lead')}>
        {active.permissions.includes('expense.read') && (
          <Link className="button secondary" href="/expenses">
            {t('list.emptyLink')}
          </Link>
        )}
      </PageHead>
      <PeriodChoice active={active} days={days} onChange={setDays} />
      {loadFailure ? <Failed failure={loadFailure} /> : data ? <FuelList data={data} /> : <Loading />}
    </div>
  );
}

function FuelList({ data }: { data: FuelResponse }) {
  const t = useTranslations('Fuel');
  return (
    <section {...card('money')} aria-labelledby="fuel-assets">
      <h2 id="fuel-assets">{t('list.title')}</h2>
      <Observation partial={data.partial} />
      {data.assets.length === 0 ? (
        <>
          <p>{t('list.empty')}</p>
          <p className="hint">{t('list.emptyLead')}</p>
        </>
      ) : (
        <ShortList items={data.assets} cut={data.truncated} tall text={({ code, className, place }) => [code, className, place]}>
          {(shown) => (
            <div className="table-wrap">
              <table>
                <caption className="visually-hidden">{t('list.caption')}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t('list.equipment')}</th>
                    <th scope="col">{t('list.consumption')}</th>
                    <th scope="col">{t('list.toExplain')}</th>
                    <th scope="col">{t('list.tank')}</th>
                    <th scope="col">{t('list.fills')}</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((one) => (
                    <FuelRow key={one.assetId} one={one} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </ShortList>
      )}
      {data.truncated && <p className="hint">{t('list.truncated', { count: data.assets.length })}</p>}
      {data.withoutFuel > 0 && <p className="hint">{t('list.withoutFuel', { count: data.withoutFuel })}</p>}
    </section>
  );
}

function FuelRow({ one }: { one: Facts }) {
  const t = useTranslations('Fuel');
  const { drift, missingSettings } = one;
  const pending = <span className="muted">{t('pending')}</span>;
  return (
    <tr>
      <th scope="row">
        <Link href={`/fuel/${one.assetId}`}>
          <bdi>{one.code}</bdi>
        </Link>
        <span className="sub">
          <bdi>{one.className}</bdi> · <bdi>{one.place}</bdi>
        </span>
      </th>
      <td>
        <Consumption {...one} />
        {one.reference !== null && (
          <span className="sub">
            <Expected reference={one.reference} />
          </span>
        )}
      </td>
      <td>
        {missingSettings.includes('MARGIN') ? (
          pending
        ) : drift?.total == null ? (
          <span className="muted">{t('notCompared')}</span>
        ) : (
          <>
            <Litres value={drift.total} /> <LimitBadge drift={drift} />
            <span className="sub">{t('drift.compared', { count: drift.compared })}</span>
          </>
        )}
      </td>
      <td>
        {one.overTank > 0 && <span className="badge quarantined">{t('overTank', { count: one.overTank })}</span>}
        <TankCompared {...one} />
      </td>
      <td>
        {one.litres === null ? <span className="muted">{t('noLitres')}</span> : <Litres value={one.litres} />}
        <span className="sub">{t('litresFrom', { count: one.fills })}</span>
      </td>
    </tr>
  );
}

/** Ce qui a pu être comparé au réservoir : sans aucune comparaison, jamais « aucun ». */
function TankCompared({ fills, overTank, tankCompared, missingSettings }: Pick<AssetFuelResponse, 'fills' | 'overTank' | 'tankCompared' | 'missingSettings'>) {
  const t = useTranslations('Fuel');
  if (tankCompared === 0) return <span className="muted">{t(missingSettings.includes('TANK') ? 'pending' : 'tankNothing')}</span>;
  return (
    <>
      {overTank === 0 && t('tankFine')}
      {tankCompared < fills && <span className="sub">{t('tankNotCompared', { count: fills - tankCompared })}</span>}
    </>
  );
}

// ————— Un équipement —————

export function AssetFuel({ id }: { id: string }) {
  const t = useTranslations('Fuel');
  const { active, failure } = useActive();
  const { days, setDays, query } = usePeriod(active);
  const { data, failure: loadFailure, reload } = useLoad<AssetFuelResponse>(active ? `/fuel/${id}${query}` : null);
  if (failure) return <Failed failure={failure} />;
  if (!active) return <Loading />;
  return (
    <div className="stack">
      <p>
        <Link href="/fuel">{t('back')}</Link>
      </p>
      <PageHead
        title={data ? <>{t('title')} · <bdi>{data.code}</bdi></> : t('title')}
        lead={data && <><bdi>{data.className}</bdi> · <bdi>{data.place}</bdi></>}
      >
        <Link className="button secondary" href={`/assets/${id}`}>
          {t('asset')}
        </Link>
      </PageHead>
      <PeriodChoice active={active} days={days} onChange={setDays} />
      {loadFailure ? <Failed failure={loadFailure} /> : data ? <FuelDetail data={data} active={active} onChanged={reload} /> : <Loading />}
    </div>
  );
}

function FuelDetail({ data, active, onChanged }: { data: AssetFuelResponse; active: Active; onChanged: () => Promise<unknown> }) {
  const views = useTranslations('Views');
  /** Ouvrir une dépense demande de lire les dépenses : l'atelier voit les litres, sans ce lien. */
  const expenses = active.permissions.includes('expense.read');
  return (
    <Views label={views('sections')} tabs={[{ id: 'summary', label: views('tab.summary') }, { id: 'fills', label: views('tab.fills') }, { id: 'settings', label: views('tab.settings') }]}>
      <View id="summary">
        <Measure data={data} />
        <Drift data={data} />
        {data.largeFills.length > 0 && <LargeFills data={data} expenses={expenses} />}
      </View>
      <View id="fills">
        <Intervals data={data} />
        {data.unusedFullTanks.length > 0 && <UnusedFullTanks data={data} expenses={expenses} />}
      </View>
      <View id="settings">
        <Settings data={data} active={active} onChanged={onChanged} />
      </View>
    </Views>
  );
}

function Measure({ data }: { data: AssetFuelResponse }) {
  const t = useTranslations('Fuel');
  const { consumption, meter, period } = data;
  const blind = [
    ...(data.withoutLitres > 0 ? [t('measure.withoutLitres', { count: data.withoutLitres })] : []),
    ...(data.notSaid > 0 ? [t('measure.notSaid', { count: data.notSaid })] : []),
  ];
  return (
    <section {...card('money')} aria-labelledby="fuel-measure">
      <h2 id="fuel-measure">{t('measure.title')}</h2>
      <dl className="tiles">
        <Tile label={t('measure.value')} value={<Consumption {...data} />}>
          {consumption.status === 'COMPUTED' &&
            t.rich('measure.basis', { litres: () => <Litres value={consumption.litres} />, usage: () => <Usage value={consumption.usage} meter={meter} /> })}{' '}
          <Expected reference={data.reference} />
        </Tile>
        <Tile label={t('measure.written')} value={data.litres === null ? <span className="no-figure">{t('noLitres')}</span> : <Litres value={data.litres} />}>
          {t('litresFrom', { count: data.fills })}
        </Tile>
        <Tile label={t('measure.tank')} value={data.tankCompared > 0 ? data.overTank : <TankCompared {...data} />}>
          {data.overTank > 0 && t('overTank', { count: data.overTank })} {data.tankCompared > 0 && <TankCompared {...data} />}
        </Tile>
      </dl>
      {blind.length > 0 && (
        <div className="missing">
          <h3>{t('measure.gaps')}</h3>
          <ul>
            {blind.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        </div>
      )}
      <Observation partial={data.partial} />
      <p>
        <Link href={indicatorHref('FL-10', { asset: data.assetId, from: period.firstDay, to: period.lastDay, ...(meter !== null && { meter }) })}>{t('measure.proof')}</Link>
      </p>
    </section>
  );
}

function Drift({ data }: { data: AssetFuelResponse }) {
  const t = useTranslations('Fuel');
  const { drift } = data;
  const limit = data.settings.find(({ current }) => current)?.limitLitres ?? null;
  return (
    <section {...card('evidence')} aria-labelledby="fuel-drift">
      <h2 id="fuel-drift">{t('drift.title')}</h2>
      {drift === null ? (
        <>
          <p className="no-figure">{t('pending')}</p>
          <p className="hint">{t('drift.pendingLead')}</p>
        </>
      ) : (
        <>
          {drift.total !== null && (
            <dl className="tiles">
              <Tile label={t('drift.total')} value={<Litres value={drift.total} />}>
                <LimitBadge drift={drift} /> {t('drift.compared', { count: drift.compared })}
              </Tile>
              {limit !== null && (
                <Tile label={t('drift.limit')} value={<Litres value={limit} />}>
                  {null}
                </Tile>
              )}
              {drift.worth !== null && (
                <Tile label={<>{t('drift.worth')} <span className="badge hypothesis">{t('drift.estimate')}</span></>} value={<Money {...drift.worth} />}>
                  {t('drift.worthHint')}
                </Tile>
              )}
              {drift.worthHidden && (
                <Tile label={t('drift.worth')} value={<span className="no-figure">{t('drift.worthHidden')}</span>}>
                  {t('drift.worthHiddenHint')}
                </Tile>
              )}
            </dl>
          )}
          {drift.compared === 0 && drift.notCompared === 0 && <p>{t.rich('drift.nothing', { date: () => <CalendarDate value={drift.since} /> })}</p>}
          {data.missingSettings.includes('MARGIN') && <p>{t('drift.marginMissing')}</p>}
          {drift.notCompared > 0 && <p>{t('drift.notCompared', { count: drift.notCompared })}</p>}
          <p className="hint">{t.rich('drift.since', { date: () => <CalendarDate value={drift.since} /> })}</p>
          <p className="hint">{t('drift.how')}</p>
          {drift.total !== null && drift.total !== '0' && <p className="hint">{t('drift.causes')}</p>}
        </>
      )}
    </section>
  );
}

function LargeFills({ data, expenses }: { data: AssetFuelResponse; expenses: boolean }) {
  const t = useTranslations('Fuel.large');
  return (
    <section {...card('money')} aria-labelledby="fuel-large">
      <h2 id="fuel-large">{t('title')}</h2>
      <p className="hint">{t('lead')}</p>
      <ul>
        {data.largeFills.map(({ expenseId, day, litres, tankLitres }) => (
          <li key={expenseId}>
            <CalendarDate value={day} /> : {t.rich('item', { litres: () => <Litres value={litres} />, tank: () => <Litres value={tankLitres} /> })}{' '}
            {expenses && <ExpenseLink day={day} asset={data.assetId} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

function ExpenseLink({ day, asset }: { day: string; asset: string }) {
  const t = useTranslations('Fuel.large');
  return <Link href={listHref({ from: day, to: day, asset })}>{t('open')}</Link>;
}

function Intervals({ data }: { data: AssetFuelResponse }) {
  const t = useTranslations('Fuel.intervals');
  const { meter, drift } = data;
  const none = <span className="muted">—</span>;
  const compared = drift !== null;
  const cumulated = compared && !data.missingSettings.includes('MARGIN');
  return (
    <section {...card('time')} aria-labelledby="fuel-intervals">
      <h2 id="fuel-intervals">{t('title')}</h2>
      {data.intervals.length === 0 ? (
        <p>{t('empty')}</p>
      ) : (
        <ShortList items={data.intervals}>
          {(shown) => (
            <div className="table-wrap">
              <table>
                <caption className="visually-hidden">{t('caption')}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t('period')}</th>
                    <th scope="col">{t('usage')}</th>
                    <th scope="col">{t('litres')}</th>
                    <th scope="col">{t('value')}</th>
                    {compared && <th scope="col">{t('gap')}</th>}
                    {cumulated && <th scope="col">{t('total')}</th>}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((one) => (
                    <tr key={`${one.to.day}-${one.to.meter}`}>
                      <th scope="row">
                        {t.rich('range', { from: () => <CalendarDate value={one.from.day} />, to: () => <CalendarDate value={one.to.day} /> })}
                        {!one.inPeriod && <span className="sub">{t('outside')}</span>}
                      </th>
                      <td className="number-cell">
                        <Usage value={one.usage} meter={meter} />
                      </td>
                      {one.litres === null ? (
                        <td colSpan={2} className="muted">{t('notMeasured')}</td>
                      ) : (
                        <>
                          <td className="number-cell">
                            <Litres value={one.litres} />
                            <span className="sub">{t('fills', { count: one.fills })}</span>
                          </td>
                          <td className="number-cell">{one.value === null ? none : <LitresPerUse value={one.value} meter={meter} />}</td>
                        </>
                      )}
                      {compared && <td className="number-cell">{one.gap === null ? none : <Litres value={one.gap.litres} signed />}</td>}
                      {cumulated && (
                        <td className="number-cell">
                          {one.gap?.total == null ? none : <Litres value={one.gap.total} />}
                          {one.gap?.over === true && <OverLimit />}
                        </td>
                      )}
                    </tr>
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

function OverLimit() {
  const t = useTranslations('Fuel');
  return <> <span className="badge quarantined">{t('over')}</span></>;
}

function UnusedFullTanks({ data, expenses }: { data: AssetFuelResponse; expenses: boolean }) {
  const t = useTranslations('Fuel.unused');
  return (
    <section {...card('evidence')} aria-labelledby="fuel-unused">
      <h2 id="fuel-unused">{t('title')}</h2>
      <p className="hint">{t('lead')}</p>
      <ul>
        {data.unusedFullTanks.map(({ expenseId, day, reason }) => (
          <li key={expenseId}>
            <CalendarDate value={day} /> : {t(`reason.${reason}`)} {expenses && <ExpenseLink day={day} asset={data.assetId} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

// ————— Réglages —————

function Settings({ data, active, onChanged }: { data: AssetFuelResponse; active: Active; onChanged: () => Promise<unknown> }) {
  const t = useTranslations('Fuel.settings');
  const [saved, setSaved] = useState(false);
  return (
    <section {...card('organization')} aria-labelledby="fuel-settings">
      <h2 id="fuel-settings">{t('title')}</h2>
      <p className="hint">{t('lead')}</p>
      <h3>{t('history')}</h3>
      {data.settings.length === 0 ? (
        <p className="muted">{t('none')}</p>
      ) : (
        <ul className="issues">
          {data.settings.map((setting) => (
            <SettingLine key={setting.validFrom} setting={setting} today={data.today} timeZone={active.timeZone} />
          ))}
        </ul>
      )}
      {/* Un réglage enregistré relance le formulaire sur ses valeurs. */}
      {data.canManage && (
        <SettingForm
          key={data.settings.map(({ enteredAt }) => enteredAt).join()}
          data={data}
          onSaved={async () => {
            setSaved(true);
            await onChanged();
          }}
        />
      )}
      <Done text={saved ? t('saved') : null} />
    </section>
  );
}

function SettingLine({ setting, today, timeZone }: { setting: Setting; today: string; timeZone: string }) {
  const t = useTranslations('Fuel.settings');
  const list = useTranslations('Expenses.list');
  const locale = useLocale();
  const { validFrom, tankLitres, reference, marginPercent, limitLitres, current, enteredBy, enteredAt } = setting;
  const values: [string, ReactNode][] = [
    ...(tankLitres === null ? [] : [['tank', t.rich('tankValue', { value: () => <Litres value={tankLitres} /> })] as [string, ReactNode]]),
    ...(reference === null ? [] : [['reference', t.rich('referenceValue', { value: () => <LitresPerUse {...reference} /> })] as [string, ReactNode]]),
    ...(marginPercent === null ? [] : [['margin', t('marginValue', { value: percentText(locale, marginPercent) })] as [string, ReactNode]]),
    ...(limitLitres === null ? [] : [['limit', t.rich('limitValue', { value: () => <Litres value={limitLitres} /> })] as [string, ReactNode]]),
  ];
  return (
    <li>
      {t.rich('since', { date: () => <CalendarDate value={validFrom} /> })}{' '}
      {current && <span className="badge valid">{t('current')}</span>}
      {validFrom > today && <span className="badge">{t('coming')}</span>}
      <span className="sub">{values.length === 0 ? t('empty') : values.map(([name, text], index) => <span key={name}>{index > 0 && ' · '}{text}</span>)}</span>
      <span className="sub">
        {t.rich('entered', { name: () => <bdi>{enteredBy ?? list('formerMember')}</bdi>, date: () => <Instant value={enteredAt} timeZone={timeZone} /> })}
      </span>
    </li>
  );
}

const decimalPattern = String.raw`\d{1,12}(\.\d{1,6})?`;
const percentPattern = String.raw`100(\.0{1,6})?|\d{1,2}(\.\d{1,6})?`;

/** Repart des valeurs en vigueur, celles du client : un réglage vaut en entier. Aucune valeur mesurée n'y est versée. */
function SettingForm({ data, onSaved }: { data: AssetFuelResponse; onSaved: () => Promise<void> }) {
  const t = useTranslations('Fuel.settings');
  const current = data.settings.find((setting) => setting.current);
  const [tank, setTank] = useState(current?.tankLitres ?? '');
  const [meter, setMeter] = useState<IndicatorMeter | ''>(current?.reference?.meter ?? data.meters[0] ?? '');
  const [reference, setReference] = useState(current?.reference?.value ?? '');
  const [margin, setMargin] = useState(current?.marginPercent ?? '');
  const [limit, setLimit] = useState(current?.limitLitres ?? '');
  const [validFrom, setValidFrom] = useState('');
  const { busy, refusal, send } = useSubmit();
  const { consumption } = data;
  const field = (name: string, label: string, hint: string, value: string, onChange: (value: string) => void, pattern = decimalPattern) => (
    <Labeled id={`fuel-${name}`} label={label} hint={`${hint} ${t('decimalHint')}`}>
      <input id={`fuel-${name}`} dir="ltr" inputMode="decimal" autoComplete="off" pattern={pattern} aria-describedby={`fuel-${name}-hint`} value={value} onChange={(event) => { onChange(event.target.value.trim()); }} />
    </Labeled>
  );
  return (
    <form
      aria-label={t('title')}
      onSubmit={(event) => {
        event.preventDefault();
        const given = (value: string) => (value === '' ? null : value);
        send(
          `/fuel/${data.assetId}/settings`,
          {
            validFrom,
            tankLitres: given(tank),
            reference: reference === '' || meter === '' ? null : { meter, value: reference },
            marginPercent: given(margin),
            limitLitres: given(limit),
          },
          async () => {
            await onSaved();
            return '';
          },
        );
      }}
    >
      {consumption.status === 'COMPUTED' && <p>{t.rich('observed', { value: () => <LitresPerUse value={consumption.value} meter={data.meter} /> })}</p>}
      <div className="grid-2">
        {field('tank', t('tank'), t('tankHint'), tank, setTank)}
        {data.meters.length > 1 && (
          <Labeled id="fuel-meter" label={t('meter')}>
            <select id="fuel-meter" value={meter} onChange={(event) => { setMeter(event.target.value as IndicatorMeter); }}>
              {data.meters.map((one) => (
                <option key={one} value={one}>
                  {t(one === 'KM' ? 'km' : 'hours')}
                </option>
              ))}
            </select>
          </Labeled>
        )}
        {data.meters.length > 0 && (
          <>
            {field('reference', `${t('reference')} · ${t(meter === 'HOURS' ? 'hours' : 'km')}`, t('referenceHint'), reference, setReference)}
            {field('margin', t('margin'), t('marginHint'), margin, setMargin, percentPattern)}
            {field('limit', t('limit'), t('limitHint'), limit, setLimit)}
          </>
        )}
        <Labeled id="fuel-from" label={t('from')} hint={t('fromHint')}>
          <input id="fuel-from" type="date" required dir="ltr" min={earliestDay} max={latestDay} aria-describedby="fuel-from-hint" value={validFrom} onChange={(event) => { setValidFrom(event.target.value); }} />
        </Labeled>
      </div>
      <p className="hint">{t('restart')}</p>
      <RefusalText answer={refusal} />
      <Submit busy={busy}>{t('save')}</Submit>
    </form>
  );
}
