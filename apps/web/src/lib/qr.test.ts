import { describe, expect, it } from 'vitest';
import { drawQr } from './qr';

// Marge exigée par la norme ISO/IEC 18004, écrite ici et non reprise du code essayé.
const quietZone = 4;

// Un lien de la forme que rend l'API à l'activation ; le secret est fictif.
const uri =
  'otpauth://totp/NextTransit%3Aprenom.nom%40exemple.dz?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=NextTransit&algorithm=SHA1&digits=6&period=30';

/** Relit le tracé en grille de modules : vrai = sombre. */
function readBack({ size, path }: { size: number; path: string }): boolean[][] {
  const grid = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  for (const [, x, y, width] of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\3z/g)) {
    for (let i = 0; i < Number(width); i += 1) {
      const row = grid[Number(y)];
      if (!row || row[Number(x) + i]) throw new Error('module tracé deux fois ou hors du carré');
      row[Number(x) + i] = true;
    }
  }
  return grid;
}

/** Motif de repérage 7 × 7 : bord sombre, anneau clair, centre sombre 3 × 3. */
function hasFinder(grid: boolean[][], left: number, top: number): boolean {
  for (let y = 0; y < 7; y += 1) {
    for (let x = 0; x < 7; x += 1) {
      const ring = Math.max(Math.abs(x - 3), Math.abs(y - 3));
      if (grid[top + y]?.[left + x] !== (ring !== 2)) return false;
    }
  }
  return true;
}

/**
 * Lecteur indépendant de l'encodeur, réduit aux versions 1 à 3 (un seul bloc, une seule mire d'alignement) :
 * lit le format (niveau de correction et masque), démasque, suit le zigzag de la norme et rend le texte en mode octet.
 * Il ne corrige aucune erreur : un seul module faux dans les données ou le format le fait échouer.
 */
function decode(grid: boolean[][]): { level: string; text: string } {
  const symbol = grid.slice(quietZone, grid.length - quietZone).map((row) => row.slice(quietZone, row.length - quietZone));
  const size = symbol.length;
  const version = (size - 17) / 4;
  if (version < 1 || version > 3) throw new Error(`version ${String(version)} hors du lecteur d'essai`);
  const at = (x: number, y: number) => symbol[y]?.[x] === true;

  // Format, lu dans ses deux copies, contrôlé par son code BCH.
  const first = [0, 1, 2, 3, 4, 5, 7, 8].map((y) => at(8, y)).concat([7, 5, 4, 3, 2, 1, 0].map((x) => at(x, 8)));
  const second = Array.from({ length: 8 }, (_, i) => at(size - 1 - i, 8)).concat(
    Array.from({ length: 7 }, (_, i) => at(8, size - 7 + i)),
  );
  const word = (bits: boolean[]) => bits.reduce((sum, bit, i) => sum | (Number(bit) << i), 0);
  if (word(first) !== word(second)) throw new Error('les deux copies du format diffèrent');
  const format = word(first) ^ 0x5412;
  const data = format >> 10;
  let remainder = data;
  for (let i = 0; i < 10; i += 1) remainder = (remainder << 1) ^ ((remainder >> 9) * 0x537);
  if (((data << 10) | (remainder & 0x3ff)) !== format) throw new Error('format illisible');
  const level = ['M', 'L', 'H', 'Q'][data >> 3] ?? '?';
  const mask = data & 7;
  const masks = [
    (x: number, y: number) => (x + y) % 2 === 0,
    (_: number, y: number) => y % 2 === 0,
    (x: number) => x % 3 === 0,
    (x: number, y: number) => (x + y) % 3 === 0,
    (x: number, y: number) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
    (x: number, y: number) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x: number, y: number) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
    (x: number, y: number) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
  ];
  const flip = masks[mask];
  if (!flip) throw new Error('masque inconnu');

  // Modules de fonction : repérage, séparateurs et format, rythme, alignement (versions 2 et 3).
  const align = size - 7;
  const isFunction = (x: number, y: number) =>
    (x <= 8 && y <= 8) ||
    (x >= size - 8 && y <= 8) ||
    (x <= 8 && y >= size - 8) ||
    x === 6 ||
    y === 6 ||
    (version >= 2 && Math.abs(x - align) <= 2 && Math.abs(y - align) <= 2);

  const bits: number[] = [];
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let vert = 0; vert < size; vert += 1) {
      const y = upward ? size - 1 - vert : vert;
      for (const x of [right, right - 1]) {
        if (!isFunction(x, y)) bits.push(Number(at(x, y) !== flip(x, y)));
      }
    }
  }
  const read = (from: number, length: number) =>
    bits.slice(from, from + length).reduce((sum, bit) => (sum << 1) | bit, 0);
  if (read(0, 4) !== 0b0100) throw new Error('mode octet attendu');
  const length = read(4, 8);
  const bytes = Array.from({ length }, (_, i) => read(12 + 8 * i, 8));
  return { level, text: new TextDecoder().decode(new Uint8Array(bytes)) };
}

describe('contenu du QR code, relu sans l’encodeur', () => {
  it('rend exactement le texte encodé, au niveau de correction M', () => {
    for (const text of ['otpauth://totp/NT:a%40b.dz?secret=JBSWY3DP', 'otpauth://totp/x?secret=KRSXG5CT', 'é']) {
      expect(decode(readBack(drawQr(text)))).toEqual({ level: 'M', text });
    }
  });

  it('ne rend plus le texte quand un seul module de données est inversé', () => {
    const text = 'otpauth://totp/NT:a%40b.dz?secret=JBSWY3DP';
    const grid = readBack(drawQr(text));
    const row = grid[quietZone + 12];
    if (!row) throw new Error('ligne absente');
    row[quietZone + 28] = !row[quietZone + 28];
    let reread: string | null;
    try {
      reread = decode(grid).text;
    } catch {
      reread = null;
    }
    expect(reread).not.toBe(text);
  });
});

describe('QR code du second facteur', () => {
  it('ne contient que des rectangles d’une ligne, sans autre instruction SVG', () => {
    const { path } = drawQr(uri);
    expect(path).toMatch(/^(M\d+ \d+h\d+v1h-\d+z)+$/);
  });

  it('a la taille d’une version de la norme, marge de quatre modules comprise', () => {
    const { size } = drawQr(uri);
    const version = (size - 2 * quietZone - 17) / 4;
    expect(Number.isInteger(version)).toBe(true);
    expect(version).toBeGreaterThanOrEqual(1);
    expect(version).toBeLessThanOrEqual(40);
  });

  it('laisse la marge blanche et pose les trois motifs de repérage aux coins', () => {
    const drawing = drawQr(uri);
    const grid = readBack(drawing);
    const inner = drawing.size - 2 * quietZone;
    grid.forEach((row, y) => {
      row.forEach((dark, x) => {
        const inMargin = x < quietZone || y < quietZone || x >= quietZone + inner || y >= quietZone + inner;
        if (inMargin) expect(dark).toBe(false);
      });
    });
    expect(hasFinder(grid, quietZone, quietZone)).toBe(true);
    expect(hasFinder(grid, quietZone + inner - 7, quietZone)).toBe(true);
    expect(hasFinder(grid, quietZone, quietZone + inner - 7)).toBe(true);
    expect(hasFinder(grid, quietZone + inner - 7, quietZone + inner - 7)).toBe(false);
  });

  it('donne le même dessin pour le même lien, et un autre pour un autre secret', () => {
    expect(drawQr(uri)).toEqual(drawQr(uri));
    expect(drawQr(uri.replace('JBSWY3DP', 'KRSXG5CT')).path).not.toBe(drawQr(uri).path);
  });
});
