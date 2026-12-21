import { describe, expect, it } from 'vitest';
import { drawQr, quietZone } from './qr';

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
