// Où passent les véhicules fictifs. Les tracés suivent de grandes routes du fond de carte (© OpenStreetMap, ODbL),
// simplifiés à quelques dizaines de points ; aucun véhicule réel n'y a été suivi.
export type Place = readonly [latitude: number, longitude: number];

export interface DemoRoutes {
  /** L'équipement en route aujourd'hui, et son trajet. */
  travelling: { asset: string; road: readonly Place[] };
  /** L'équipement dont le boîtier s'est tu ce matin, loin de son site. */
  silent: { asset: string; place: Place };
  /** Un boîtier passé d'un équipement à l'autre, sur le même site. */
  moved: { from: string; to: string; place: Place };
}

export const routes: Record<string, DemoRoutes> = {
  transport: {
    travelling: {
      asset: 'DEMO-TR-01',
      // D'Alger à Bouira.
      road: [
        [36.722, 3.149], [36.729, 3.157], [36.727, 3.183], [36.732, 3.199], [36.723, 3.221], [36.717, 3.254], [36.709, 3.266], [36.691, 3.28],
        [36.668, 3.318], [36.663, 3.338], [36.647, 3.353], [36.641, 3.37], [36.581, 3.388], [36.574, 3.397], [36.58, 3.454], [36.588, 3.467],
        [36.592, 3.519], [36.578, 3.55], [36.576, 3.563], [36.555, 3.583], [36.553, 3.606], [36.557, 3.616], [36.542, 3.662], [36.531, 3.675],
        [36.527, 3.689], [36.5, 3.71], [36.496, 3.724], [36.477, 3.744], [36.47, 3.765], [36.441, 3.792], [36.438, 3.802], [36.395, 3.806],
        [36.373, 3.821], [36.368, 3.835], [36.369, 3.862], [36.366, 3.876], [36.365, 3.898], [36.37, 3.902],
      ],
    },
    silent: { asset: 'DEMO-PT-03', place: [35.561, -0.45] },
    moved: { from: 'DEMO-PT-01', to: 'DEMO-PT-02', place: [36.729, 3.157] },
  },
  logistique: {
    travelling: {
      asset: 'DEMO-PF-01',
      // De Blida à Alger.
      road: [
        [36.489, 2.827], [36.494, 2.825], [36.502, 2.833], [36.517, 2.832], [36.529, 2.845], [36.529, 2.862], [36.533, 2.87], [36.567, 2.9],
        [36.583, 2.9], [36.591, 2.918], [36.628, 2.946], [36.637, 2.968], [36.641, 2.988], [36.64, 2.997], [36.675, 3.056], [36.681, 3.06],
        [36.721, 3.136], [36.722, 3.149],
      ],
    },
    silent: { asset: 'DEMO-VU-03', place: [36.088, 5.105] },
    moved: { from: 'DEMO-VU-01', to: 'DEMO-VU-02', place: [36.502, 2.833] },
  },
  btph: {
    travelling: {
      asset: 'DEMO-CB-01',
      // De Médéa à Blida.
      road: [
        [36.27, 2.75], [36.277, 2.753], [36.274, 2.778], [36.291, 2.772], [36.304, 2.786], [36.313, 2.77], [36.332, 2.762], [36.352, 2.769],
        [36.366, 2.762], [36.386, 2.762], [36.421, 2.756], [36.427, 2.75], [36.457, 2.749], [36.466, 2.763], [36.464, 2.767], [36.466, 2.784],
        [36.489, 2.819], [36.489, 2.827],
      ],
    },
    silent: { asset: 'DEMO-CB-03', place: [36.646, 4.824] },
    moved: { from: 'DEMO-CG-01', to: 'DEMO-PE-02', place: [36.277, 2.753] },
  },
};

const distance = ([a, b]: Place, [c, d]: Place) => Math.hypot(c - a, (d - b) * Math.cos((a * Math.PI) / 180));

/** Le point atteint après cette part du trajet, entre 0 et 1. */
export function along(road: readonly Place[], part: number): Place {
  const lengths = road.slice(1).map((to, index) => distance(road[index] ?? to, to));
  let left = part * lengths.reduce((sum, one) => sum + one, 0);
  for (const [index, length] of lengths.entries()) {
    const [from, to] = [road[index], road[index + 1]];
    if (from && to && left <= length) {
      const share = length === 0 ? 0 : left / length;
      return [from[0] + (to[0] - from[0]) * share, from[1] + (to[1] - from[1]) * share];
    }
    left -= length;
  }
  return road.at(-1) ?? [0, 0];
}
