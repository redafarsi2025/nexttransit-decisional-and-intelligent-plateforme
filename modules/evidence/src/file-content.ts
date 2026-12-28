// Le contenu d'un fichier reçu (§30.8) : son type réel, lu dans ses octets et jamais dans son nom, puis, pour une image,
// une copie sans position, sans appareil, sans date de prise de vue, sans commentaire et sans rien après la fin de
// l'image. Les pixels ne sont ni décodés ni recompressés : la preuve garde sa qualité. Un PDF reste tel quel, car le
// changer casserait une signature électronique.
import type { AttachmentType } from '@nexttransit/contracts';
import { crc32 } from 'node:zlib';
import { refuse } from './caller.js';

const pngStart = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const jpegStart = Buffer.from([0xff, 0xd8, 0xff]);

function typeOf(bytes: Buffer): AttachmentType | null {
  const starts = (start: Buffer) => bytes.subarray(0, start.length).equals(start);
  if (starts(jpegStart)) return 'image/jpeg';
  if (starts(pngStart)) return 'image/png';
  if (starts(Buffer.from('%PDF-'))) return 'application/pdf';
  return null;
}

/** Le type réel et les octets à garder. Un fichier d'un autre type, ou qui se lit mal, est refusé. */
export function readContent(received: Buffer): { type: AttachmentType; bytes: Buffer } {
  if (received.length === 0) refuse('evidence.file_empty');
  const type = typeOf(received);
  if (type === null) refuse('evidence.file_type');
  if (type === 'application/pdf') return { type, bytes: received };
  try {
    return { type, bytes: type === 'image/jpeg' ? cleanJpeg(received) : cleanPng(received) };
  } catch (error) {
    // Une lecture au-delà de la fin : le fichier est coupé.
    if (error instanceof RangeError) refuse('evidence.file_unreadable');
    throw error;
  }
}

/**
 * Une image n'a jamais autant de morceaux ; un fichier fait exprès en aurait des millions, et occuperait le serveur.
 * Garde-fou technique, pas un réglage.
 */
const mostPieces = 20_000;

// ————— JPEG (ITU T.81, JFIF, Exif) —————

const marker = {
  start: 0xd8,
  end: 0xd9,
  scan: 0xda,
  /** JFIF, Exif et Adobe rangent leurs réglages dans des segments d'application. */
  jfif: 0xe0,
  exif: 0xe1,
  adobe: 0xee,
} as const;
/** Tables et images : tout ce qu'il faut pour dessiner, et rien d'autre. */
const isFrame = (code: number) => code >= 0xc0 && code <= 0xcf && code !== 0xc4 && code !== 0xc8 && code !== 0xcc;
const isTable = (code: number) => code === 0xc4 || code === 0xcc || (code >= 0xdb && code <= 0xdd);
const isRestart = (code: number) => code >= 0xd0 && code <= 0xd7;
/** Segments d'application, réservés et commentaires : ils disent d'où vient la photo, jamais ce qu'elle montre. */
const isDescription = (code: number) => (code >= 0xe0 && code <= 0xef) || (code >= 0xf0 && code <= 0xfe);

function segment(code: number, body: Buffer): Buffer {
  const head = Buffer.from([0xff, code, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([head, body]);
}

const exifStart = Buffer.from('Exif\0\0');
const orientationTag = 0x0112;

/** Le sens d'affichage noté par l'appareil (1 à 8) ; 1 s'il ne dit rien. */
function orientationOf(body: Buffer): number {
  const tiff = body.subarray(exifStart.length);
  const order = tiff.toString('latin1', 0, 2);
  if (order !== 'II' && order !== 'MM') return 1;
  const word = (at: number) => (order === 'II' ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const first = order === 'II' ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
  for (let entry = 0; entry < word(first); entry += 1) {
    const at = first + 2 + entry * 12;
    if (word(at) === orientationTag) return word(at + 8);
  }
  return 1;
}

/** Un Exif neuf qui ne dit que le sens d'affichage : sans lui, une photo de téléphone s'affiche couchée. */
function orientationOnly(orientation: number): Buffer {
  const body = Buffer.alloc(exifStart.length + 26);
  exifStart.copy(body);
  body.write('MM', 6, 'latin1');
  body.writeUInt16BE(42, 8);
  body.writeUInt32BE(8, 10); // la seule table commence juste après l'en-tête
  body.writeUInt16BE(1, 14); // une entrée
  body.writeUInt16BE(orientationTag, 16);
  body.writeUInt16BE(3, 18); // un entier court
  body.writeUInt32BE(1, 20);
  body.writeUInt16BE(orientation, 24);
  return segment(marker.exif, body);
}

/** L'en-tête JFIF ou Adobe, sans sa vignette : il dit la densité et le codage des couleurs. */
function drawingHeader(code: number, body: Buffer): Buffer | null {
  if (code === marker.jfif && body.toString('latin1', 0, 5) === 'JFIF\0' && body.length >= 14) {
    const header = Buffer.from(body.subarray(0, 14));
    header.writeUInt16BE(0, 12);
    return segment(code, header);
  }
  if (code === marker.adobe && body.toString('latin1', 0, 5) === 'Adobe' && body.length >= 12) {
    return segment(code, body.subarray(0, 12));
  }
  return null;
}

/** Où finissent les données compressées qui commencent ici : au premier marqueur qui n'est pas une reprise. */
function endOfScan(bytes: Buffer, from: number): number {
  let at = bytes.indexOf(0xff, from);
  while (at !== -1 && at + 1 < bytes.length) {
    const next = bytes.readUInt8(at + 1);
    if (next !== 0 && next !== 0xff && !isRestart(next)) return at;
    at = bytes.indexOf(0xff, at + (next === 0xff ? 1 : 2));
  }
  return refuse('evidence.file_unreadable');
}

function cleanJpeg(bytes: Buffer): Buffer {
  const headers: Buffer[] = [];
  const kept: Buffer[] = [];
  let orientation = 1;
  let [framed, scanned] = [false, false];
  let at = 2;
  for (let pieces = 0; ; pieces += 1) {
    if (pieces > mostPieces) refuse('evidence.file_unreadable');
    if (bytes.readUInt8(at) !== 0xff) refuse('evidence.file_unreadable');
    while (bytes.readUInt8(at + 1) === 0xff) at += 1; // octets de remplissage
    const code = bytes.readUInt8(at + 1);
    if (code === marker.end) break;
    const length = bytes.readUInt16BE(at + 2);
    const end = at + 2 + length;
    if (length < 2 || end > bytes.length) refuse('evidence.file_unreadable');
    const body = bytes.subarray(at + 4, end);
    if (code === marker.exif && body.subarray(0, exifStart.length).equals(exifStart)) {
      orientation = orientationSafely(body);
    }
    if (isDescription(code)) {
      const header = drawingHeader(code, body);
      if (header !== null && headers.length < 2) headers.push(header);
      at = end;
    } else if (code === marker.scan) {
      if (!framed) refuse('evidence.file_unreadable');
      scanned = true;
      const stop = endOfScan(bytes, end);
      kept.push(bytes.subarray(at, stop));
      at = stop;
    } else if (isFrame(code) || isTable(code)) {
      framed ||= isFrame(code);
      kept.push(bytes.subarray(at, end));
      at = end;
    } else {
      refuse('evidence.file_unreadable');
    }
  }
  if (!scanned) refuse('evidence.file_unreadable');
  return Buffer.concat([
    Buffer.from([0xff, marker.start]),
    ...headers,
    ...(orientation > 1 && orientation <= 8 ? [orientationOnly(orientation)] : []),
    ...kept,
    Buffer.from([0xff, marker.end]),
  ]);
}

/** Un Exif abîmé n'empêche pas de garder la photo : il disparaît de toute façon. */
function orientationSafely(body: Buffer): number {
  try {
    return orientationOf(body);
  } catch {
    return 1;
  }
}

// ————— PNG (ISO/IEC 15948) —————

/** Ce qui se dessine : l'image, sa palette, sa transparence, ses couleurs. Textes, dates et Exif sont laissés. */
const drawnChunks = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'sBIT', 'bKGD', 'pHYs']);
/** Une majuscule en tête : sans ce bloc, l'image ne se lit pas. */
const isCritical = (name: string) => /^[A-Z]/.test(name);

function cleanPng(bytes: Buffer): Buffer {
  const kept: Buffer[] = [pngStart];
  let drawn = false;
  let at = pngStart.length;
  for (let pieces = 0; ; pieces += 1) {
    if (pieces > mostPieces) refuse('evidence.file_unreadable');
    const end = at + 12 + bytes.readUInt32BE(at);
    const name = bytes.toString('latin1', at + 4, at + 8);
    if (end > bytes.length || crc32(bytes.subarray(at + 4, end - 4)) !== bytes.readUInt32BE(end - 4)) {
      refuse('evidence.file_unreadable');
    }
    if ((kept.length === 1) !== (name === 'IHDR')) refuse('evidence.file_unreadable');
    if (drawnChunks.has(name)) kept.push(bytes.subarray(at, end));
    else if (isCritical(name)) refuse('evidence.file_unreadable');
    drawn ||= name === 'IDAT';
    if (name === 'IEND') break;
    at = end;
  }
  if (!drawn) refuse('evidence.file_unreadable');
  return Buffer.concat(kept);
}
