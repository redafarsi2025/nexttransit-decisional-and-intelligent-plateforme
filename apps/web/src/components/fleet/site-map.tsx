'use client';
// Où sont les sites, et ce qui s'y trouve (mission 3.40). Un équipement est montré sur le site où il est rattaché : sa
// position réelle, quand il porte un boîtier GPS, est un repère à part (mission 3.44). Un site jamais placé attend dans son onglet, il ne disparaît pas.
import { positionLimits, type MapResponse, type MapSite, type MapSiteResponse, type PositionsResponse } from '@nexttransit/contracts';
import { useLocale, useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Link } from '../../i18n/navigation';
import { coordinate } from '../../lib/map-groups';
import { card } from '../card';
import { AlertSeverityBadge } from './alert-parts';
import { Devices } from './devices';
import { Done, Submit, useSubmit } from './asset-maintenance';
import { CalendarDate, Failed, Instant, Labeled, Loading, PageHead, RefusalText, useActive, useLoad, type Active } from './common';
import type { Coordinates } from './map-canvas';
import { isLocated, PositionsNotice, usePins, usePositions, useTrack, VehicleList, VehiclePanel } from './vehicle-positions';
import { ShortList, useShowView, View, Views } from './views';

const MapCanvas = dynamic(() => import('./map-canvas'), { ssr: false, loading: Loading });

type Placed = MapSite & { position: NonNullable<MapSite['position']> };
const isPlaced = (site: MapSite): site is Placed => site.position !== null;
/** Ce que montre le panneau à côté de la carte. */
type Panel = { kind: 'list'; only: string[] | null } | { kind: 'site'; id: string } | { kind: 'place'; id: string } | { kind: 'vehicles'; only: string[] } | { kind: 'vehicle'; id: string; day: string | null };

/** Synthèse calculée uniquement à partir des données autorisées renvoyées par /map. */
function MapOverview({ sites }: { sites: MapSite[] }) {
  const t = useTranslations('Map');
  const placed = sites.filter(isPlaced).length;
  const equipment = sites.reduce((sum, site) => sum + site.equipment.onSite + site.equipment.inTransfer, 0);
  const transfers = sites.reduce((sum, site) => sum + site.equipment.inTransfer, 0);
  const stopped = sites.reduce((sum, site) => sum + site.equipment.stopped, 0);
  const visibleAlerts = sites.reduce((sum, site) => sum + (site.alerts?.open ?? 0), 0);
  const hiddenAlertSites = sites.filter((site) => site.alerts === null).length;
  return (
    <section {...card('asset')} className="panel card tone-asset map-overview" aria-labelledby="map-overview-title">
      <h2 id="map-overview-title">{t('overviewTitle')}</h2>
      <div className="map-overview__heading">
        <span className="hint">{t('overviewScope')}</span>
      </div>
      <div className="map-overview__grid">
        <article className="map-overview__metric">
          <span>{t('overviewSites')}</span>
          <strong>{sites.length}</strong>
          <small>{t('overviewPlaced', { placed, unplaced: sites.length - placed })}</small>
        </article>
        <article className="map-overview__metric">
          <span>{t('overviewEquipment')}</span>
          <strong>{equipment}</strong>
          <small>{t('overviewStopped', { count: stopped })}</small>
        </article>
        <article className="map-overview__metric">
          <span>{t('overviewTransfers')}</span>
          <strong>{transfers}</strong>
          <small>{t('overviewTransferHint')}</small>
        </article>
        <article className="map-overview__metric">
          <span>{t('overviewAlerts')}</span>
          <strong>{visibleAlerts}</strong>
          <small>{hiddenAlertSites > 0 ? t('overviewAlertsPartial', { count: hiddenAlertSites }) : t('overviewAlertsComplete')}</small>
        </article>
      </div>
    </section>
  );
}

/** Les nombres d'un site en une ligne : jamais « ici », toujours « sur le site ». */
function SiteFacts({ site }: { site: MapSite }) {
  const t = useTranslations('Map');
  const { onSite, inTransfer, stopped } = site.equipment;
  return (
    <>
      <span className="sub">
        {t('onSite', { count: onSite })}
        {inTransfer > 0 && <> · {t('leaving', { count: inTransfer })}</>}
        {stopped > 0 && <> · {t('stopped', { count: stopped })}</>}
      </span>
      {site.alerts !== null && site.alerts.open > 0 && (
        <span className="sub">
          {t('openAlerts', { count: site.alerts.open })}
          {site.alerts.critical > 0 && <> · {t('critical', { count: site.alerts.critical })}</>}
        </span>
      )}
    </>
  );
}

export function SiteMap() {
  const t = useTranslations('Map');
  const views = useTranslations('Views');
  const { active, failure } = useActive();
  const { data, failure: loadFailure, reload } = useLoad<MapResponse>(active ? '/map' : null);
  const gps = usePositions(active);
  const [panel, setPanel] = useState<Panel>({ kind: 'list', only: null });
  const [done, setDone] = useState<string | null>(null);
  const open = useCallback((next: Panel) => {
    setPanel(next);
    setDone(null);
  }, []);
  const problem = failure ?? loadFailure;
  if (problem) return <Failed failure={problem} />;
  if (!active || !data) return <Loading />;
  const toPlace = data.sites.filter((site) => !isPlaced(site));
  const manages = active.permissions.includes('device.manage');
  return (
    <div className="stack">
      <PageHead title={t('title')} lead={t('lead')} />
      <Views label={views('sections')} tabs={[{ id: 'map', label: views('tab.map') }, { id: 'unplaced', label: views('tab.unplaced') }, ...(manages ? [{ id: 'devices', label: views('tab.devices') }] : [])]}>
        <View id="map">
          <MapOverview sites={data.sites} />
          <section {...card('asset')} aria-labelledby="map-title">
            <h2 id="map-title">{t('mapTitle')}</h2>
            <PositionsNotice mayRead={gps.mayRead} positions={gps.positions} failure={gps.failure} active={active} />
            <MapAndPanel
              data={data}
              positions={gps.positions}
              active={active}
              panel={panel}
              done={done}
              onOpen={open}
              onSaved={async (id, text) => {
                await reload();
                setPanel({ kind: 'site', id });
                setDone(text);
              }}
            />
          </section>
        </View>
        <View id="unplaced" count={toPlace.filter(({ canPlace }) => canPlace).length}>
          <Unplaced sites={toPlace} total={data.sites.length} onPlace={(id) => { open({ kind: 'place', id }); }} />
        </View>
        {manages && (
          <View id="devices">
            <Devices active={active} onChange={gps.reload} />
          </View>
        )}
      </Views>
    </div>
  );
}

// ————— La carte et son panneau —————

function MapAndPanel({
  data,
  positions,
  active,
  panel,
  done,
  onOpen,
  onSaved,
}: {
  data: MapResponse;
  /** `null` : pas le droit de voir les positions, ou pas encore lues. */
  positions: PositionsResponse | null;
  active: Active;
  panel: Panel;
  done: string | null;
  onOpen: (panel: Panel) => void;
  onSaved: (id: string, text: string) => Promise<void>;
}) {
  const t = useTranslations('Map');
  const [draft, setDraft] = useState<{ id: string; at: Coordinates | null } | null>(null);
  const placed = useMemo(() => data.sites.filter(isPlaced), [data.sites]);
  const site = panel.kind === 'site' || panel.kind === 'place' ? data.sites.find(({ id }) => id === panel.id) : undefined;
  const vehicles = usePins(positions, active.timeZone);
  const vehicle = panel.kind === 'vehicle' ? positions?.vehicles.find(({ assetId }) => assetId === panel.id) : undefined;
  const trip = useTrack(active, positions, panel.kind === 'vehicle' ? panel : null);
  const { legs, day } = trip;
  const chosenId = vehicle?.assetId;
  const track = useMemo(() => (legs && chosenId ? { key: `${chosenId} ${day ?? ''}`, legs } : null), [legs, chosenId, day]);
  const placingId = panel.kind === 'place' ? panel.id : null;
  /** Le brouillon d'un autre site ne sert pas à celui-ci : il commence à la position connue. */
  const at = placingId === null ? null : draft?.id === placingId ? draft.at : (site?.position ?? null);
  const pins = useMemo(
    () =>
      placed
        .filter(({ id }) => id !== placingId)
        .map(({ id, name, position, equipment, alerts }) => {
          const open = alerts?.open ?? 0;
          return {
            id,
            name,
            latitude: position.latitude,
            longitude: position.longitude,
            count: equipment.onSite,
            flagged: open > 0,
            label: [name, t('onSite', { count: equipment.onSite }), open > 0 && t('openAlerts', { count: open })].filter(Boolean).join(', '),
          };
        }),
    [placed, placingId, t],
  );
  const placing = useMemo(() => (placingId === null ? null : { at }), [placingId, at]);
  const beside = useRef<HTMLDivElement>(null);
  /** Au téléphone, le panneau est sous la carte : sans cela, toucher une pastille ne montrerait rien. */
  const answer = useCallback(
    (next: Panel) => {
      onOpen(next);
      const top = beside.current?.getBoundingClientRect().top ?? 0;
      if (top > window.innerHeight / 2) window.scrollBy({ top: top - window.innerHeight / 2 });
    },
    [onOpen],
  );
  const onSelect = useCallback((id: string) => { answer({ kind: 'site', id }); }, [answer]);
  const onGroup = useCallback((only: string[]) => { answer({ kind: 'list', only }); }, [answer]);
  const onVehicle = useCallback((id: string) => { answer({ kind: 'vehicle', id, day: null }); }, [answer]);
  const onVehicles = useCallback((only: string[]) => { answer({ kind: 'vehicles', only }); }, [answer]);
  const onPlace = useCallback((position: Coordinates) => { if (placingId !== null) setDraft({ id: placingId, at: position }); }, [placingId]);
  return (
    <>
      {data.background === null && <p className="warning">{t('noBackground')}</p>}
      <div className={data.background === null ? 'map-bare' : 'map-layout'}>
        {data.background !== null && (
          <div>
            <MapCanvas
              key={data.background.version}
              background={data.background}
              sites={pins}
              vehicles={vehicles}
              selected={panel.kind === 'site' || panel.kind === 'vehicle' ? panel.id : null}
              track={track}
              placing={placing}
              onSelect={onSelect}
              onGroup={onGroup}
              onVehicle={onVehicle}
              onVehicles={onVehicles}
              onPlace={onPlace}
            />
            <MapCredit dataFrom={data.background.dataFrom} />
          </div>
        )}
        <div className="map-panel stack" ref={beside}>
          <Done text={done} />
          {panel.kind === 'place' && site ? (
            <PlaceForm
              key={site.id}
              site={site}
              at={at}
              withMap={data.background !== null}
              onMove={onPlace}
              onCancel={() => {
                setDraft(null);
                onOpen(site.position === null ? { kind: 'list', only: null } : { kind: 'site', id: site.id });
              }}
              onSaved={async () => {
                await onSaved(site.id, t('saved'));
                setDraft(null);
              }}
            />
          ) : panel.kind === 'site' && site ? (
            <SitePanel key={site.id} site={site} positions={positions} active={active} onOpen={onOpen} onSaved={onSaved} />
          ) : vehicle && positions ? (
            <>
              <BackToList onOpen={onOpen} />
              <VehiclePanel key={vehicle.assetId} vehicle={vehicle} positions={positions} trip={trip} active={active} onDay={(chosen) => { onOpen({ kind: 'vehicle', id: vehicle.assetId, day: chosen }); }} />
            </>
          ) : panel.kind === 'vehicles' && positions ? (
            <>
              <BackToList onOpen={onOpen} />
              <VehicleList positions={positions} only={panel.only} active={active} onOpen={(id) => { onOpen({ kind: 'vehicle', id, day: null }); }} />
            </>
          ) : (
            <>
              <PlacedList sites={placed} only={panel.kind === 'list' ? panel.only : null} onOpen={onOpen} />
              {positions && positions.mode !== 'DISABLED' && (panel.kind !== 'list' || panel.only === null) && (
                <VehicleList positions={positions} only={null} active={active} onOpen={(id) => { onOpen({ kind: 'vehicle', id, day: null }); }} />
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}

/** La mention exigée par la licence des données, avec leur date. */
function MapCredit({ dataFrom }: { dataFrom: string | null }) {
  const t = useTranslations('Map');
  return (
    <p className="hint map-credit">
      <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" dir="ltr">
        {t('credit')}
      </a>
      {dataFrom !== null && <> · {t.rich('dataFrom', { date: () => <CalendarDate value={dataFrom.slice(0, 10)} /> })}</>} · {t('legend')} · {t('borders')}
    </p>
  );
}

function PlacedList({ sites, only, onOpen }: { sites: Placed[]; only: string[] | null; onOpen: (panel: Panel) => void }) {
  const t = useTranslations('Map');
  const show = useShowView();
  const shown = only === null ? sites : sites.filter(({ id }) => only.includes(id));
  if (sites.length === 0) {
    return (
      <>
        <p>{t('nothingPlaced')}</p>
        <button type="button" onClick={() => { show('unplaced'); }}>
          {t('seeUnplaced')}
        </button>
      </>
    );
  }
  return (
    <>
      <h3>{only === null ? t('sites', { count: sites.length }) : t('groupTitle', { count: shown.length })}</h3>
      {only !== null && <BackToList onOpen={onOpen} />}
      {shown.some(({ alerts }) => alerts === null) && <p className="hint">{t('alertsHiddenSome')}</p>}
      <ShortList key={only?.join() ?? ''} items={shown} tall text={({ name, code }) => [name, code]}>
        {(rows) => (
          <ul className="class-list">
            {rows.map((site) => (
              <li key={site.id}>
                <button type="button" className="link" onClick={() => { onOpen({ kind: 'site', id: site.id }); }}>
                  <bdi>{site.name}</bdi>
                </button>
                {site.closed && <span className="badge retired">{t('closed')}</span>}
                <SiteFacts site={site} />
              </li>
            ))}
          </ul>
        )}
      </ShortList>
    </>
  );
}

function BackToList({ onOpen }: { onOpen: (panel: Panel) => void }) {
  const t = useTranslations('Map');
  return (
    <button type="button" className="link" onClick={() => { onOpen({ kind: 'list', only: null }); }}>
      {t('backToList')}
    </button>
  );
}

// ————— Un site —————

function SitePanel({ site, positions, active, onOpen, onSaved }: { site: MapSite; positions: PositionsResponse | null; active: Active; onOpen: (panel: Panel) => void; onSaved: (id: string, text: string) => Promise<void> }) {
  const t = useTranslations('Map');
  const { data, failure } = useLoad<MapSiteResponse>(`/map/sites/${site.id}`);
  const { busy, refusal, send } = useSubmit();
  return (
    <>
      <BackToList onOpen={onOpen} />
      <h3>
        <bdi>{site.name}</bdi> {site.closed && <span className="badge retired">{t('closed')}</span>}
      </h3>
      {failure && <Failed failure={failure} />}
      {!data && !failure && <Loading />}
      {data && <SiteContent data={data} positions={positions} active={active} onOpen={onOpen} />}
      {site.position !== null ? (
        <p className="hint">{t.rich('placedOn', { date: () => <Instant value={site.position?.placedAt ?? null} timeZone={active.timeZone} /> })}</p>
      ) : (
        <p className="hint">{t('notPlaced')}</p>
      )}
      {site.canPlace && (
        <>
          <button type="button" className="secondary" onClick={() => { onOpen({ kind: 'place', id: site.id }); }}>
            {t(site.position === null ? 'place' : 'correct')}
          </button>
          {site.position !== null && (
            <details>
              <summary>{t('remove')}</summary>
              <form
                className="inline-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  send(`/map/sites/${site.id}/position`, { position: null }, async () => {
                    await onSaved(site.id, t('removed'));
                    return '';
                  });
                }}
              >
                <p className="hint">{t('removeHint')}</p>
                <RefusalText answer={refusal} />
                <Submit busy={busy}>{t('removeSubmit')}</Submit>
              </form>
            </details>
          )}
        </>
      )}
    </>
  );
}

type AlertLine = MapSiteResponse['equipment'][number]['alerts'][number];
function AlertLinks({ alerts }: { alerts: AlertLine[] }) {
  const t = useTranslations('Map');
  if (alerts.length === 0) return null;
  return (
    <span className="sub map-alerts">
      {alerts.map(({ id, number, severity }) => (
        <span key={id}>
          <AlertSeverityBadge severity={severity} /> <Link href={`/alerts/${id}`}>{t('alertNumber', { number })}</Link>
        </span>
      ))}
    </span>
  );
}

function SiteContent({ data, positions, active, onOpen }: { data: MapSiteResponse; positions: PositionsResponse | null; active: Active; onOpen: (panel: Panel) => void }) {
  const t = useTranslations('Map');
  const gps = useTranslations('Positions');
  /** Il a une position GPS : l'écran ne dit plus qu'il est sur le site, seulement qu'il y est rattaché. */
  const located = new Set<string>(positions?.vehicles.filter(isLocated).map(({ assetId }) => assetId));
  const instant = (value: string) => () => <Instant value={value} timeZone={active.timeZone} />;
  /** Un même contrat peut avoir plusieurs alertes : il n'est nommé qu'une fois. */
  const others = [...new Set(data.otherAlerts.map(({ label }) => label))].map((label) => ({ label, alerts: data.otherAlerts.filter((one) => one.label === label) }));
  return (
    <>
      {data.equipment.length === 0 ? (
        <p className="muted">{t('noEquipment')}</p>
      ) : (
        <ShortList items={data.equipment} tall cut={data.truncated} text={({ code, className }) => [code, className]}>
          {(rows) => (
            <ul className="class-list" aria-label={t('equipmentHere')}>
              {rows.map((one) => (
                <li key={one.assetId}>
                  <Link href={`/assets/${one.assetId}`}>
                    <bdi>{one.code}</bdi>
                  </Link>{' '}
                  <span className="muted">
                    (<bdi>{one.className}</bdi>)
                  </span>
                  {one.transfer === null ? (
                    <span className="sub">{located.has(one.assetId) ? gps('attachedHere') : t('here')}</span>
                  ) : (
                    <span className="sub">
                      <span className="badge document-expiring">{t.rich('transferTo', { site: () => <bdi>{one.transfer?.to.name}</bdi> })}</span>{' '}
                      {t.rich('since', { date: instant(one.transfer.departedAt) })}
                    </span>
                  )}
                  {located.has(one.assetId) && (
                    <button type="button" className="link" onClick={() => { onOpen({ kind: 'vehicle', id: one.assetId, day: null }); }}>
                      {gps('seePosition')}
                    </button>
                  )}
                  {one.stoppedSince !== null && (
                    <span className="sub">
                      <span className="badge immobilized">{t('isStopped')}</span> {t.rich('since', { date: instant(one.stoppedSince) })}
                    </span>
                  )}
                  <AlertLinks alerts={one.alerts} />
                </li>
              ))}
            </ul>
          )}
        </ShortList>
      )}
      {data.expected.length > 0 && (
        <>
          <h3>{t('expected')}</h3>
          <ShortList items={data.expected} tall cut={data.expectedTruncated} text={({ code, className }) => [code, className]}>
            {(rows) => (
              <ul className="class-list">
                {rows.map((one) => (
                  <li key={one.assetId}>
                    <Link href={`/assets/${one.assetId}`}>
                      <bdi>{one.code}</bdi>
                    </Link>{' '}
                    <span className="muted">
                      (<bdi>{one.className}</bdi>)
                    </span>
                    <span className="sub">
                      {t.rich('comingFrom', { site: () => <bdi>{one.from.name}</bdi> })} · {t.rich('since', { date: instant(one.departedAt) })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </ShortList>
        </>
      )}
      {others.length > 0 && (
        <>
          <h3>{t('otherAlerts')}</h3>
          <ShortList items={others} tall>
            {(rows) => (
              <ul className="class-list">
                {rows.map((one) => (
                  <li key={one.label}>
                    <bdi>{one.label}</bdi>
                    <AlertLinks alerts={one.alerts} />
                  </li>
                ))}
              </ul>
            )}
          </ShortList>
        </>
      )}
      {!data.canReadAlerts && <p className="hint">{t('alertsHidden')}</p>}
    </>
  );
}

// ————— Placer un site —————

/** Un clic sur la carte, l'épingle qu'on glisse ou deux nombres écrits : trois façons de donner la même position. */
function PlaceForm({
  site,
  at,
  withMap,
  onMove,
  onCancel,
  onSaved,
}: {
  site: MapSite;
  at: Coordinates | null;
  withMap: boolean;
  onMove: (at: Coordinates) => void;
  onCancel: () => void;
  onSaved: () => Promise<void>;
}) {
  const t = useTranslations('Map');
  const locale = useLocale();
  const { busy, refusal, send } = useSubmit();
  const written = useCallback(
    (value: number) => new Intl.NumberFormat(locale, { numberingSystem: 'latn', useGrouping: false, maximumFractionDigits: positionLimits.decimals }).format(value).replace(/[\u200e\u200f\u061c]/g, ''),
    [locale],
  );
  /** Ce que la personne écrit, tant que la carte n'a pas donné une autre position. */
  const [typed, setTyped] = useState<{ latitude: string; longitude: string; from: Coordinates | null } | null>(null);
  const texts = typed && typed.from === at ? typed : { latitude: at ? written(at.latitude) : '', longitude: at ? written(at.longitude) : '' };
  const read = (one: { latitude: string; longitude: string }): Coordinates | null => {
    const latitude = coordinate(one.latitude, positionLimits.latitude);
    const longitude = coordinate(one.longitude, positionLimits.longitude);
    return latitude === null || longitude === null ? null : { latitude, longitude };
  };
  const chosen = read(texts);
  const wrong = !chosen && texts.latitude.trim() !== '' && texts.longitude.trim() !== '';
  const type = (change: Partial<Record<'latitude' | 'longitude', string>>) => {
    const next = { latitude: texts.latitude, longitude: texts.longitude, ...change };
    const position = read(next);
    // L'épingle suit les nombres ; le texte de la personne reste tel qu'elle l'écrit.
    setTyped({ ...next, from: position ?? at });
    if (position) onMove(position);
  };
  return (
    <form
      className="map-place"
      onSubmit={(event) => {
        event.preventDefault();
        if (!chosen) return;
        send(`/map/sites/${site.id}/position`, { position: chosen }, async () => {
          await onSaved();
          return '';
        });
      }}
    >
      <h3>{t.rich('placeTitle', { site: () => <bdi>{site.name}</bdi> })}</h3>
      <p className="hint">{t(withMap ? 'placeHint' : 'placeHintNoMap')}</p>
      <Labeled id="latitude" label={t('latitude')} hint={t('latitudeHint', { limit: positionLimits.latitude })}>
        <input id="latitude" dir="ltr" inputMode="text" autoComplete="off" required aria-describedby="latitude-hint" value={texts.latitude} onChange={(event) => { type({ latitude: event.target.value }); }} />
      </Labeled>
      <Labeled id="longitude" label={t('longitude')} hint={t('longitudeHint', { limit: positionLimits.longitude })}>
        <input id="longitude" dir="ltr" inputMode="text" autoComplete="off" required aria-describedby="longitude-hint" value={texts.longitude} onChange={(event) => { type({ longitude: event.target.value }); }} />
      </Labeled>
      {wrong && (
        <p className="problem" role="alert">
          {t('wrongPosition')}
        </p>
      )}
      <RefusalText answer={refusal} />
      <Submit busy={busy} disabled={!chosen}>
        {t('save')}
      </Submit>
      <button type="button" className="link" onClick={onCancel}>
        {t('cancel')}
      </button>
    </form>
  );
}

// ————— À placer —————

function Unplaced({ sites, total, onPlace }: { sites: MapSite[]; total: number; onPlace: (id: string) => void }) {
  const t = useTranslations('Map');
  const show = useShowView();
  return (
    <section {...card('organization')} aria-labelledby="map-unplaced">
      <h2 id="map-unplaced">{t('unplacedTitle')}</h2>
      <p className="hint">{t('unplacedLead')}</p>
      {sites.length === 0 ? (
        <p className="muted">{t(total === 0 ? 'noSite' : 'allPlaced')}</p>
      ) : (
        <ShortList items={sites} tall text={({ name, code }) => [name, code]}>
          {(rows) => (
            <ul className="class-list">
              {rows.map((site) => (
                <li key={site.id}>
                  <strong>
                    <bdi>{site.name}</bdi>
                  </strong>{' '}
                  <span className="muted">
                    (<bdi>{site.code}</bdi>)
                  </span>{' '}
                  {site.closed && <span className="badge retired">{t('closed')}</span>}
                  <SiteFacts site={site} />
                  {site.canPlace && (
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => {
                        onPlace(site.id);
                        show('map');
                      }}
                    >
                      {t('place')}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </ShortList>
      )}
      {sites.some(({ canPlace, closed }) => !canPlace && !closed) && <p className="hint">{t('cannotPlace')}</p>}
    </section>
  );
}
