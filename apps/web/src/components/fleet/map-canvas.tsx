'use client';
// La carte dessinée dans le navigateur (MapLibre). Chaque site est un vrai bouton, lisible au clavier et par un lecteur
// d'écran. Rien n'est demandé à un autre serveur que le nôtre.
import type { MapBackground } from '@nexttransit/contracts';
import { Map as BaseMap, Marker, NavigationControl, setWorkerUrl } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { baseMapStyle } from '../../lib/base-map';
import { crowded, frameOf, groupSites, type Point } from '../../lib/map-groups';

setWorkerUrl(new URL('maplibre-gl/dist/maplibre-gl-worker.mjs', import.meta.url).href);

export interface PlacedSite extends Point {
  name: string;
  /** Équipements sur le site. */
  count: number;
  /** Ce que dit le bouton à un lecteur d'écran. */
  label: string;
  flagged: boolean;
}
export interface Coordinates {
  latitude: number;
  longitude: number;
}

/** Deux pastilles plus proches que ceci se cachent l'une l'autre : la largeur d'une cible au doigt. */
const reach = 48;
/** Une pastille et son nom, comme les dessine la feuille de style. */
const nameBox = { width: 148, height: 56 };
/** Marge autour des sites, de quoi lire leurs noms, et zoom d'un site seul : le bourg et ses routes. */
const view = { padding: { top: 40, bottom: 56, left: 80, right: 80 }, maxZoom: 12 };
const farthest = 2;

type Frame = [number, number, number, number];
const fit = (map: BaseMap, frame: Frame, animate = true) => map.fitBounds(frame, { ...view, animate });

export default function MapCanvas({
  background: given,
  sites,
  selected,
  placing,
  onSelect,
  onGroup,
  onPlace,
}: {
  /** Lu une fois : un autre fond demande une autre carte (`key`). */
  background: MapBackground;
  sites: PlacedSite[];
  selected: string | null;
  /** On place un site : un clic donne la position, et l'épingle se glisse. `at` à `null` : pas encore choisie. */
  placing: { at: Coordinates | null } | null;
  onSelect: (id: string) => void;
  /** Plusieurs sites sous une même pastille. */
  onGroup: (ids: string[]) => void;
  onPlace: (at: Coordinates) => void;
}) {
  const t = useTranslations('Map');
  const locale = useLocale();
  const [background] = useState(given);
  const holder = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<BaseMap | null>(null);
  const [zoom, setZoom] = useState(farthest);
  const [trouble, setTrouble] = useState<'unsupported' | 'unreachable' | null>(null);
  const start = useRef<Frame>(frameOf(sites) ?? background.bounds);
  const zoomIn = t('zoomIn');
  const zoomOut = t('zoomOut');
  const label = t('canvas');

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
      button.disabled = placing !== null;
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
  }, [map, sites, zoom, selected, placing, onSelect, onGroup, t]);

  // Le site choisi dans la liste vient sous les yeux.
  useEffect(() => {
    const site = sites.find(({ id }) => id === selected);
    if (map && site) map.easeTo({ center: [site.longitude, site.latitude], zoom: Math.max(map.getZoom(), view.maxZoom - 2) });
  }, [map, selected, sites]);

  // L'épingle du site qu'on place.
  const placingNow = placing !== null;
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
        <button type="button" className="secondary" disabled={!map} onClick={() => { if (map) fit(map, frameOf(sites) ?? background.bounds); }}>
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
