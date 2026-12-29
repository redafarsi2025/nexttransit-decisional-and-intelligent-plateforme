'use client';
// La carte dessinée dans le navigateur (MapLibre). Chaque site est un vrai bouton, lisible au clavier et par un lecteur
// d'écran. Rien n'est demandé à un autre serveur que le nôtre.
import type { MapBackground } from '@nexttransit/contracts';
import { type GeoJSONSource, Map as BaseMap, Marker, NavigationControl, setWorkerUrl } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { baseMapStyle } from '../../lib/base-map';
import { crowded, frameOf, groupSites, type Point } from '../../lib/map-groups';
import type { Leg } from '../../lib/tracks';

setWorkerUrl(new URL('maplibre-gl/dist/maplibre-gl-worker.mjs', import.meta.url).href);

export interface PlacedSite extends Point {
  name: string;
  /** Équipements sur le site. */
  count: number;
  /** Ce que dit le bouton à un lecteur d'écran. */
  label: string;
  flagged: boolean;
}
/** La dernière position connue d'un équipement. */
export interface PlacedVehicle extends Point {
  name: string;
  /** Mot écrit sous le code (« essai »). */
  mark: string | null;
  /** Le dernier signal est ancien. */
  old: boolean;
  label: string;
}
export interface Coordinates {
  latitude: number;
  longitude: number;
}

/** Deux pastilles plus proches que ceci se cachent l'une l'autre : la largeur d'une cible au doigt. */
const reach = 48;
/** Un équipement montre son code entier : son repère est plus large. */
const vehicleReach = 72;
/** Une pastille et son nom, comme les dessine la feuille de style. */
const nameBox = { width: 148, height: 56 };
/** Marge autour des sites, de quoi lire leurs noms, et zoom d'un site seul : le bourg et ses routes. */
const view = { padding: { top: 40, bottom: 56, left: 80, right: 80 }, maxZoom: 12 };
const farthest = 2;

type Frame = [number, number, number, number];
const fit = (map: BaseMap, frame: Frame, animate = true) => map.fitBounds(frame, { ...view, animate });

/** Le trajet du jour : une ligne par partie, et un point aux deux bouts de chacune. */
const trackSource = 'track';
const trackDrawing = (legs: readonly Leg[]) => ({
  type: 'FeatureCollection' as const,
  features: legs.flatMap(({ line }) => [
    ...(line.length > 1 ? [{ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: line } }] : []),
    { type: 'Feature' as const, properties: {}, geometry: { type: 'MultiPoint' as const, coordinates: [line[0], line.at(-1)].filter((one) => one !== undefined) } },
  ]),
});
function drawTrack(map: BaseMap): void {
  map.addSource(trackSource, { type: 'geojson', data: trackDrawing([]) });
  // Un bord blanc sous la ligne : elle reste lisible sur les routes du fond.
  for (const [id, color, width] of [['track-edge', '#ffffff', 7], ['track-line', '#b45309', 4]] as const) {
    map.addLayer({
      id,
      source: trackSource,
      type: 'line',
      filter: ['==', ['geometry-type'], 'LineString'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': color, 'line-width': width },
    });
  }
  map.addLayer({
    id: 'track-ends',
    source: trackSource,
    type: 'circle',
    filter: ['==', ['geometry-type'], 'Point'],
    paint: { 'circle-radius': 5, 'circle-color': '#b45309', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 },
  });
}

export default function MapCanvas({
  background: given,
  sites,
  vehicles,
  selected,
  track,
  placing,
  onSelect,
  onGroup,
  onVehicle,
  onVehicles,
  onPlace,
}: {
  /** Lu une fois : un autre fond demande une autre carte (`key`). */
  background: MapBackground;
  sites: PlacedSite[];
  vehicles: PlacedVehicle[];
  /** Le site ou l'équipement ouvert dans le panneau. */
  selected: string | null;
  /** Le trajet montré. `key` change avec l'équipement ou le jour : la carte se cadre alors dessus, pas à chaque relecture. */
  track: { key: string; legs: Leg[] } | null;
  /** On place un site : un clic donne la position, et l'épingle se glisse. `at` à `null` : pas encore choisie. */
  placing: { at: Coordinates | null } | null;
  onSelect: (id: string) => void;
  /** Plusieurs sites sous une même pastille. */
  onGroup: (ids: string[]) => void;
  onVehicle: (id: string) => void;
  onVehicles: (ids: string[]) => void;
  onPlace: (at: Coordinates) => void;
}) {
  const t = useTranslations('Map');
  const gps = useTranslations('Positions');
  const locale = useLocale();
  const [background] = useState(given);
  const holder = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<BaseMap | null>(null);
  const [zoom, setZoom] = useState(farthest);
  /** Le style est lu : une ligne peut s'y ajouter. */
  const [ready, setReady] = useState(false);
  const [trouble, setTrouble] = useState<'unsupported' | 'unreachable' | null>(null);
  const start = useRef<Frame>(frameOf(sites) ?? background.bounds);
  const zoomIn = t('zoomIn');
  const zoomOut = t('zoomOut');
  const label = t('canvas');
  const placingNow = placing !== null;
  const hold = useRef<{ held: string | null }>({ held: null });

  useEffect(() => {
    if (!holder.current) return;
    let drawn: BaseMap;
    try {
      drawn = new BaseMap({
        container: holder.current,
        style: baseMapStyle(background, locale, window.location.origin),
        bounds: start.current,
        fitBoundsOptions: view,
        minZoom: farthest,
        attributionControl: false,
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
        locale: { 'NavigationControl.ZoomIn': zoomIn, 'NavigationControl.ZoomOut': zoomOut, 'Map.Title': label },
      });
    } catch {
      // Un navigateur sans accélération graphique : la liste des sites reste à côté.
      setTrouble('unsupported');
      return;
    }
    drawn.touchZoomRotate.disableRotation();
    drawn.addControl(new NavigationControl({ showCompass: false }));
    drawn.on('style.load', () => {
      drawTrack(drawn);
      setReady(true);
    });
    drawn.on('zoomend', () => { setZoom(drawn.getZoom()); });
    drawn.on('error', () => { setTrouble('unreachable'); });
    // Un nouveau mouvement redemande les morceaux manquants : le message ne reste que s'ils manquent encore.
    drawn.on('movestart', () => { setTrouble(null); });
    // Ouverte dans un onglet caché, la carte n'avait pas de taille : elle se cadre quand elle en reçoit une.
    let sized = holder.current.clientWidth > 0;
    drawn.on('resize', () => {
      if (sized || drawn.getContainer().clientWidth === 0) return;
      sized = true;
      fit(drawn, start.current, false);
      setZoom(drawn.getZoom());
    });
    setZoom(drawn.getZoom());
    setMap(drawn);
    return () => {
      setMap(null);
      setReady(false);
      drawn.remove();
    };
  }, [background, locale, zoomIn, zoomOut, label]);

  // Les pastilles des sites.
  useEffect(() => {
    if (!map) return;
    const groups = groupSites(sites, zoom, reach);
    const tight = crowded(groups, zoom, nameBox);
    const markers = groups.map(({ sites: members, latitude, longitude }, index) => {
      const [only] = members.length === 1 ? members : [];
      const button = document.createElement('button');
      button.type = 'button';
      button.className = ['map-pin', !only && 'map-group', members.some(({ flagged }) => flagged) && 'flagged', tight[index] && 'tight'].filter(Boolean).join(' ');
      const number = document.createElement('span');
      number.className = 'map-count';
      number.textContent = String(only ? only.count : members.length);
      const name = document.createElement('bdi');
      name.className = 'map-name';
      name.textContent = only ? only.name : t('groupName', { count: members.length });
      button.append(number, name);
      button.setAttribute('aria-label', only ? only.label : t('groupLabel', { count: members.length, names: members.map((one) => one.name).join(', ') }));
      if (only) button.setAttribute('aria-pressed', String(only.id === selected));
      button.disabled = placingNow;
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        if (only) {
          onSelect(only.id);
          return;
        }
        const frame = frameOf(members);
        if (frame) fit(map, frame);
        onGroup(members.map(({ id }) => id));
      });
      return new Marker({ element: button, anchor: 'top', offset: [0, -18] }).setLngLat([longitude, latitude]).addTo(map);
    });
    return () => { for (const one of markers) one.remove(); };
  }, [map, sites, zoom, selected, placingNow, onSelect, onGroup, t]);

  // Les équipements, à leur dernière position connue. Ils bougent à chaque relecture : le bouton qui avait la main la garde.
  useEffect(() => {
    if (!map) return;
    const markers = groupSites(vehicles, zoom, vehicleReach).map(({ sites: members, latitude, longitude }) => {
      const [only] = members.length === 1 ? members : [];
      const old = members.every((one) => one.old);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = ['vehicle-pin', old && 'old'].filter(Boolean).join(' ');
      button.dataset['vehicle'] = members[0]?.id ?? '';
      const name = document.createElement('bdi');
      name.textContent = only ? only.name : gps('pinGroup', { count: members.length });
      button.append(name);
      const mark = members.find((one) => one.mark !== null)?.mark;
      if (mark) {
        const word = document.createElement('small');
        word.textContent = mark;
        button.append(word);
      }
      button.setAttribute('aria-label', only ? only.label : gps('pinGroupLabel', { count: members.length, names: members.map((one) => one.name).join(', ') }));
      if (only) button.setAttribute('aria-pressed', String(only.id === selected));
      button.disabled = placingNow;
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        if (only) {
          onVehicle(only.id);
          return;
        }
        const frame = frameOf(members);
        if (frame) fit(map, frame);
        onVehicles(members.map(({ id }) => id));
      });
      return new Marker({ element: button, anchor: 'bottom' }).setLngLat([longitude, latitude]).addTo(map);
    });
    const { held } = hold.current;
    if (held !== null) markers.map((one) => one.getElement()).find((one) => one.dataset['vehicle'] === held)?.focus({ preventScroll: true });
    hold.current.held = null;
    return () => {
      for (const one of markers) {
        const element = one.getElement();
        if (document.activeElement === element) hold.current.held = element.dataset['vehicle'] ?? null;
        one.remove();
      }
    };
  }, [map, vehicles, zoom, selected, placingNow, onVehicle, onVehicles, gps]);

  // L'équipement choisi vient sous les yeux une fois : ensuite, la personne déplace la carte comme elle veut.
  const places = useRef(vehicles);
  useEffect(() => { places.current = vehicles; }, [vehicles]);
  useEffect(() => {
    const one = places.current.find(({ id }) => id === selected);
    if (map && one) map.easeTo({ center: [one.longitude, one.latitude], zoom: Math.max(map.getZoom(), view.maxZoom - 2) });
  }, [map, selected]);

  // Le trajet du jour.
  const framed = useRef<string | null>(null);
  useEffect(() => {
    if (!map || !ready) return;
    const legs = track?.legs ?? [];
    void map.getSource<GeoJSONSource>(trackSource)?.setData(trackDrawing(legs));
    if (framed.current === (track?.key ?? null)) return;
    framed.current = track?.key ?? null;
    const frame = frameOf(legs.flatMap(({ line }) => line.map(([longitude, latitude]) => ({ id: '', longitude, latitude }))));
    if (frame) fit(map, frame);
  }, [map, ready, track]);

  // Le site choisi dans la liste vient sous les yeux.
  useEffect(() => {
    const site = sites.find(({ id }) => id === selected);
    if (map && site) map.easeTo({ center: [site.longitude, site.latitude], zoom: Math.max(map.getZoom(), view.maxZoom - 2) });
  }, [map, selected, sites]);

  // L'épingle du site qu'on place.
  const at = placing?.at ?? null;
  useEffect(() => {
    if (!map || !placingNow) return;
    const pick = ({ lngLat }: { lngLat: { wrap: () => { lat: number; lng: number } } }) => {
      const { lat, lng } = lngLat.wrap();
      onPlace({ latitude: lat, longitude: lng });
    };
    map.on('click', pick);
    map.getCanvas().style.cursor = 'crosshair';
    return () => {
      map.off('click', pick);
      map.getCanvas().style.cursor = '';
    };
  }, [map, placingNow, onPlace]);
  useEffect(() => {
    if (!map || !at) return;
    const element = document.createElement('div');
    element.className = 'map-new-pin';
    const pin = new Marker({ element, anchor: 'bottom', draggable: true }).setLngLat([at.longitude, at.latitude]).addTo(map);
    pin.on('dragend', () => {
      const { lat, lng } = pin.getLngLat().wrap();
      onPlace({ latitude: lat, longitude: lng });
    });
    if (!map.getBounds().contains([at.longitude, at.latitude])) map.easeTo({ center: [at.longitude, at.latitude] });
    return () => { pin.remove(); };
  }, [map, at, onPlace]);

  return (
    <div className="map-frame">
      {trouble && (
        <p className="problem" role="alert">
          {t(`trouble.${trouble}`)}
        </p>
      )}
      <div className="map-canvas" dir="ltr" ref={holder} hidden={trouble === 'unsupported'} />
      <div className="map-tools">
        <button type="button" className="secondary" disabled={!map} onClick={() => { if (map) fit(map, frameOf([...sites, ...vehicles]) ?? background.bounds); }}>
          {t('showAll')}
        </button>
        {placing && (
          <button
            type="button"
            className="secondary"
            disabled={!map}
            onClick={() => {
              if (!map) return;
              const { lat, lng } = map.getCenter().wrap();
              onPlace({ latitude: lat, longitude: lng });
            }}
          >
            {t('placeAtCentre')}
          </button>
        )}
      </div>
    </div>
  );
}
