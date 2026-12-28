// Le dessin du fond de carte : les couches Protomaps, nos couleurs et les polices de la marque. Tout vient de notre
// serveur : les tuiles par l'API, les lettres de nos fichiers de police, et aucune image.
import type { MapBackground } from '@nexttransit/contracts';
import { layers, namedFlavor } from '@protomaps/basemaps';
import type { StyleSpecification } from 'maplibre-gl';

const plain = 'Plex';
const bold = 'Plex Bold';
/** Les plages de caractères de chaque fichier, comme dans app/fonts/fonts.css. */
const latin = ['U+0000-00FF', 'U+0131', 'U+0152-0153', 'U+2000-206F', 'U+20AC', 'U+2122'];
const latinMore = ['U+0100-02BA', 'U+1E00-1E9F', 'U+2C60-2C7F', 'U+A720-A7FF'];
const arabic = ['U+0600-06FF', 'U+0750-077F', 'U+0870-08FF', 'U+FB50-FDFF', 'U+FE70-FEFC'];

const face = (address: URL, ranges: string[]) => ({ url: address.href, 'unicode-range': ranges });
const fonts = {
  [plain]: [
    face(new URL('../app/fonts/ibm-plex-sans-latin-400-normal.woff2', import.meta.url), latin),
    face(new URL('../app/fonts/ibm-plex-sans-latin-ext-400-normal.woff2', import.meta.url), latinMore),
    face(new URL('../app/fonts/ibm-plex-sans-arabic-arabic-400-normal.woff2', import.meta.url), arabic),
  ],
  [bold]: [
    face(new URL('../app/fonts/ibm-plex-sans-latin-600-normal.woff2', import.meta.url), latin),
    face(new URL('../app/fonts/ibm-plex-sans-latin-ext-600-normal.woff2', import.meta.url), latinMore),
    face(new URL('../app/fonts/ibm-plex-sans-arabic-arabic-600-normal.woff2', import.meta.url), arabic),
  ],
};

/** Teintes calmes : ce sont nos sites qui se voient, et les noms restent lisibles. */
const flavor = {
  ...namedFlavor('light'),
  regular: plain,
  bold,
  italic: plain,
  /** Là où notre fichier s'arrête. */
  background: '#e6eced',
  water: '#bcdfe4',
  ocean_label: '#3f6f78',
  boundaries: '#7d8f92',
  city_label: '#2f474c',
  subplace_label: '#4e6468',
  state_label: '#5f7478',
  country_label: '#4e6468',
  roads_label_minor: '#5f6f72',
  roads_label_major: '#5f6f72',
};
/** Couches sans intérêt ici, ou dessinées avec des images que nous ne servons pas. */
const without = new Set(['pois', 'roads_shields', 'roads_oneway', 'address_label']);

export function baseMapStyle(background: MapBackground, locale: string, origin: string): StyleSpecification {
  const drawn = layers('base', flavor, { lang: locale }).filter(({ id }) => !without.has(id));
  for (const layer of drawn) {
    if (layer.type !== 'symbol' || !layer.layout) continue;
    delete layer.layout['icon-image'];
  }
  return {
    version: 8,
    'font-faces': fonts,
    sources: {
      base: {
        type: 'vector',
        tiles: [`${origin}/api/map/tiles/${background.version}/{z}/{x}/{y}`],
        minzoom: background.minZoom,
        maxzoom: background.maxZoom,
        bounds: background.bounds,
      },
    },
    layers: drawn,
  };
}
