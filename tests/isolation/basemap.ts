// Un fond de carte minuscule, fabriqué ici selon le format PMTiles 3 : une seule tuile, celle du monde au zoom 0.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

/** Le contenu de la seule tuile : une couche vectorielle vide, nommée « earth ». */
export const onlyTile = Buffer.from([0x1a, 0x0a, 0x0a, 0x05, ...Buffer.from('earth'), 0x78, 0x02]);
export const dataFrom = '2026-12-28T04:00:00.000Z';
const headerBytes = 127;
const degrees = 10_000_000;

export function tinyBasemap({ tileType = 1 } = {}): string {
  const tile = gzipSync(onlyTile);
  // Un sommaire d'une entrée : nombre, écart d'identifiant, répétition, longueur, position plus un.
  const directory = gzipSync(Buffer.from([1, 0, 1, tile.length, 1]));
  const metadata = gzipSync(JSON.stringify({ 'planetiler:osm:osmosisreplicationtime': dataFrom }));
  const header = Buffer.alloc(headerBytes);
  header.write('PMTiles', 0, 'latin1');
  header.writeUInt8(3, 7);
  const at = [headerBytes, headerBytes + directory.length, headerBytes + directory.length + metadata.length] as const;
  // Sommaire, métadonnées, sommaires de second rang (aucun), tuiles, puis les nombres de tuiles.
  const numbers = [at[0], directory.length, at[1], metadata.length, at[2], 0, at[2], tile.length, 1, 1, 1];
  numbers.forEach((value, index) => header.writeBigUInt64LE(BigInt(value), 8 + index * 8));
  // Rangé, sommaire en gzip, tuiles en gzip, tuiles vectorielles, zooms 0 à 1.
  [1, 2, 2, tileType, 0, 1].forEach((value, index) => header.writeUInt8(value, 96 + index));
  [-9, 18, 12, 38].forEach((value, index) => header.writeInt32LE(value * degrees, 102 + index * 4));
  const path = join(mkdtempSync(join(tmpdir(), 'fond-')), 'fond.pmtiles');
  writeFileSync(path, Buffer.concat([header, directory, metadata, tile]));
  return path;
}
