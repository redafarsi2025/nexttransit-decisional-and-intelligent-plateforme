// Des sites voisins se cachent sur une petite carte : ils se regroupent sous une pastille qui dit combien ils sont. Le
// groupe ne dépend que du niveau de zoom : déplacer la carte ne le change pas.

export interface Point {
  id: string;
  latitude: number;
  longitude: number;
}
export interface Group<T extends Point> {
  sites: T[];
  /** Le milieu du groupe, en degrés. */
  latitude: number;
  longitude: number;
}

/** Côté du monde au zoom 0, en pixels : celui du moteur de carte. */
const worldSide = 512;

/** Position d'un point dans le monde dessiné à ce zoom, en pixels (projection de Mercator). */
function pixels({ latitude, longitude }: Omit<Point, 'id'>, zoom: number): { x: number; y: number } {
  const side = worldSide * 2 ** zoom;
  const sine = Math.sin((latitude * Math.PI) / 180);
  return { x: (longitude / 360 + 0.5) * side, y: (0.5 - Math.log((1 + sine) / (1 - sine)) / (4 * Math.PI)) * side };
}

/** Chaque site rejoint le premier groupe plus proche que `reach` pixels, sinon il en ouvre un. */
export function groupSites<T extends Point>(sites: readonly T[], zoom: number, reach: number): Group<T>[] {
  const groups: { first: { x: number; y: number }; sites: T[] }[] = [];
  for (const site of sites) {
    const at = pixels(site, zoom);
    const near = groups.find(({ first }) => Math.hypot(first.x - at.x, first.y - at.y) < reach);
    if (near) near.sites.push(site);
    else groups.push({ first: at, sites: [site] });
  }
  const middle = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  return groups.map(({ sites: members }) => ({
    sites: members,
    latitude: middle(members.map(({ latitude }) => latitude)),
    longitude: middle(members.map(({ longitude }) => longitude)),
  }));
}

/** Pour chaque groupe : son nom, écrit dans une boîte de cette taille, gênerait-il un voisin ? Sans nom, la pastille reste lisible. */
export function crowded(groups: readonly Omit<Point, 'id'>[], zoom: number, box: { width: number; height: number }): boolean[] {
  const places = groups.map((group) => pixels(group, zoom));
  return places.map((at) => places.some((other) => other !== at && Math.abs(other.x - at.x) < box.width && Math.abs(other.y - at.y) < box.height));
}

/** Le plus petit cadre qui contient ces points : ouest, sud, est, nord. */
export function frameOf(points: readonly Point[]): [number, number, number, number] | null {
  if (points.length === 0) return null;
  const longitudes = points.map(({ longitude }) => longitude);
  const latitudes = points.map(({ latitude }) => latitude);
  return [Math.min(...longitudes), Math.min(...latitudes), Math.max(...longitudes), Math.max(...latitudes)];
}

/** Une coordonnée écrite à la main, avec une virgule ou un point, un signe et des chiffres ; `null` : illisible ou hors du monde. */
export function coordinate(text: string, limit: number): number | null {
  const plain = text.trim().replace(',', '.').replace('\u2212', '-');
  if (!/^-?\d+(?:\.\d+)?$/.test(plain)) return null;
  const value = Number(plain);
  return Math.abs(value) <= limit ? value : null;
}
