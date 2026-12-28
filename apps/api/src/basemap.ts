// Le fond de carte, gardé chez nous dans un seul fichier PMTiles (données OpenStreetMap, carte Protomaps) et servi
// morceau par morceau : aucune demande ne part vers un serveur de cartes. `pnpm map:fetch` dépose le fichier. Sans lui,
// l'écran montre les sites en liste et le dit.
import { createHash } from 'node:crypto';
import { open, type FileHandle } from 'node:fs/promises';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import type { MapBackground } from '@nexttransit/contracts';
import type { OnApplicationShutdown } from '@nestjs/common';
import { Compression, PMTiles, TileType, type RangeResponse } from 'pmtiles';

const unzip = promisify(gunzip);
/** Début du fichier : l'en-tête et le premier sommaire, qui changent avec le contenu. */
const headBytes = 16 * 1024;

/** Des octets du fichier, sans jamais lire le fichier entier. */
async function bytesAt(file: FileHandle, offset: number, length: number): Promise<ArrayBuffer> {
  const bytes = new Uint8Array(length);
  const { bytesRead } = await file.read(bytes, 0, length, offset);
  return bytes.buffer.slice(0, bytesRead);
}

/** Date des données OpenStreetMap, écrite par l'outil qui a fabriqué la carte. */
function dataDate(metadata: unknown): string | null {
  const written = (metadata as Record<string, unknown>)['planetiler:osm:osmosisreplicationtime'];
  const date = typeof written === 'string' ? new Date(written) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toISOString() : null;
}

export class Basemap implements OnApplicationShutdown {
  readonly #file: FileHandle | null;
  readonly #tiles: PMTiles | null;
  /** Les octets compressés d'où vient chaque morceau : ils partent tels quels, sans être compressés une seconde fois. */
  readonly #zipped: WeakMap<ArrayBuffer, ArrayBuffer>;
  readonly background: MapBackground | null;

  private constructor(file: FileHandle | null, tiles: PMTiles | null, zipped: WeakMap<ArrayBuffer, ArrayBuffer>, background: MapBackground | null) {
    this.#file = file;
    this.#tiles = tiles;
    this.#zipped = zipped;
    this.background = background;
  }

  /** Un fichier absent ou abîmé n'arrête pas l'application : la carte est une aide, pas une condition. */
  static async open(path: string | null): Promise<Basemap> {
    if (path === null) return new Basemap(null, null, new WeakMap(), null);
    let file: FileHandle | null = null;
    try {
      file = await open(path, 'r');
      const opened = file;
      const zipped = new WeakMap<ArrayBuffer, ArrayBuffer>();
      const tiles = new PMTiles(
        { getKey: () => path, getBytes: async (offset, length): Promise<RangeResponse> => ({ data: await bytesAt(opened, offset, length) }) },
        undefined,
        async (bytes, compression) => {
          if (compression !== Compression.Gzip) throw new Error('fond de carte : compression non prise en charge');
          const plain = new Uint8Array(await unzip(bytes)).buffer;
          zipped.set(plain, bytes);
          return plain;
        },
      );
      const header = await tiles.getHeader();
      if (header.tileType !== TileType.Mvt) throw new Error('fond de carte : ce ne sont pas des tuiles vectorielles');
      const { size } = await file.stat();
      const version = createHash('sha256').update(Buffer.from(await bytesAt(file, 0, headBytes))).update(String(size)).digest('hex').slice(0, 16);
      return new Basemap(file, tiles, zipped, {
        version,
        dataFrom: dataDate(await tiles.getMetadata()),
        minZoom: header.minZoom,
        maxZoom: header.maxZoom,
        bounds: [header.minLon, header.minLat, header.maxLon, header.maxLat],
      });
    } catch (error) {
      await file?.close();
      console.error(`Fond de carte illisible (${error instanceof Error ? error.message : 'erreur inconnue'}) : la carte s'affiche sans fond. Lancer « pnpm map:fetch ».`);
      return new Basemap(null, null, new WeakMap(), null);
    }
  }

  /** Un morceau de carte, compressé en gzip ; `null` : rien à dessiner à cet endroit. */
  async tile(zoom: number, column: number, row: number): Promise<Buffer | null> {
    const found = await this.#tiles?.getZxy(zoom, column, row);
    const zipped = found && this.#zipped.get(found.data);
    return zipped ? Buffer.from(zipped) : null;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.#file?.close();
  }
}
