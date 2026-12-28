// Le nettoyage des photos, sur de petits fichiers fabriqués ici : aucune vraie photo n'entre dans le dépôt.
import { crc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { readContent } from './file-content.js';
import { storedName } from './file-name.js';

const segment = (code: number, body: Buffer | string) => {
  const bytes = Buffer.from(body);
  const head = Buffer.from([0xff, code, 0, 0]);
  head.writeUInt16BE(bytes.length + 2, 2);
  return Buffer.concat([head, bytes]);
};
/** Un Exif avec le modèle de l'appareil, le sens d'affichage et une position, comme l'écrit un téléphone. */
function exif(order: 'II' | 'MM', orientation: number): Buffer {
  const tiff = Buffer.alloc(80);
  const word = (value: number, at: number) => (order === 'II' ? tiff.writeUInt16LE(value, at) : tiff.writeUInt16BE(value, at));
  const long = (value: number, at: number) => (order === 'II' ? tiff.writeUInt32LE(value, at) : tiff.writeUInt32BE(value, at));
  tiff.write(order, 0, 'latin1');
  word(42, 2);
  long(8, 4);
  word(3, 8);
  for (const [index, [tag, type, count, value]] of [[0x0110, 2, 12, 60], [0x0112, 3, 1, 0], [0x8825, 4, 1, 50]].entries()) {
    const at = 10 + index * 12;
    word(tag ?? 0, at);
    word(type ?? 0, at + 2);
    long(count ?? 0, at + 4);
    if (tag === 0x0112) word(orientation, at + 8);
    else long(value ?? 0, at + 8);
  }
  tiff.write('PHONE-X 9000', 60, 'latin1');
  tiff.write('GPS36.75', 72, 'latin1');
  return Buffer.concat([Buffer.from('Exif\0\0'), tiff]);
}
const frame = segment(0xc0, Buffer.from([8, 0, 1, 0, 1, 1, 1, 0x11, 0]));
const scan = Buffer.concat([segment(0xda, Buffer.from([1, 1, 0, 0, 63, 0])), Buffer.from([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56])]);
const start = Buffer.from([0xff, 0xd8]);
const end = Buffer.from([0xff, 0xd9]);
const photo = (...before: Buffer[]) => Buffer.concat([start, ...before, segment(0xdb, Buffer.alloc(65)), frame, segment(0xc4, Buffer.alloc(20)), scan, end]);

const chunk = (name: string, body: Buffer | string = '') => {
  const content = Buffer.concat([Buffer.from(name, 'latin1'), Buffer.from(body)]);
  const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
  length.writeUInt32BE(content.length - 4);
  sum.writeUInt32BE(crc32(content));
  return Buffer.concat([length, content, sum]);
};
const pngStart = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const png = (...chunks: Buffer[]) => Buffer.concat([pngStart, ...chunks]);
const refusal = (bytes: Buffer) => {
  try {
    readContent(bytes);
    return 'accepté';
  } catch (error) {
    return (error as { rule?: string }).rule ?? String(error);
  }
};

describe('photo JPEG', () => {
  it.each(['II', 'MM'] as const)('perd la position, l’appareil et tout texte, garde ses pixels et son sens (%s)', (order) => {
    const received = Buffer.concat([
      photo(
        segment(0xe0, 'JFIF\0\x01\x01\0\0\x01\0\x01\x02\x02vignette'),
        segment(0xe1, exif(order, 6)),
        segment(0xe1, 'http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>GPS PHONE-X</x:xmpmeta>'),
        segment(0xe2, 'ICC_PROFILE\0\x01\x01PHONE-X'),
        segment(0xed, 'Photoshop 3.0\0ville'),
        segment(0xfe, 'commentaire de PHONE-X'),
      ),
      Buffer.from('vidéo cachée après la fin'),
    ]);
    const { type, bytes } = readContent(received);
    expect(type).toBe('image/jpeg');
    const text = bytes.toString('latin1');
    for (const word of ['PHONE', 'GPS', 'xmp', 'ICC', 'Photoshop', 'commentaire', 'vid', 'vignette']) expect(text).not.toContain(word);
    // L'image elle-même est là, octet pour octet, et la photo reste droite.
    expect(bytes.includes(Buffer.concat([segment(0xdb, Buffer.alloc(65)), frame, segment(0xc4, Buffer.alloc(20)), scan, end]))).toBe(true);
    expect(bytes.includes(Buffer.from([0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6]))).toBe(true);
    // Nettoyée une seconde fois, elle ne change plus : son empreinte est stable.
    expect(readContent(bytes).bytes.equals(bytes)).toBe(true);
  });

  it('n’écrit aucun Exif quand la photo est déjà droite, et survit à un Exif abîmé', () => {
    expect(readContent(photo(segment(0xe1, exif('MM', 1)))).bytes.includes('Exif')).toBe(false);
    expect(readContent(photo(segment(0xe1, 'Exif\0\0MM\0\x2a\xff\xff\xff\xff'))).bytes.includes('Exif')).toBe(false);
  });

  it('refuse une photo coupée, sans image, ou qui n’en est pas une', () => {
    const whole = photo();
    for (const at of [3, 10, 80, whole.length - 2]) expect(refusal(whole.subarray(0, at)), String(at)).toBe('evidence.file_unreadable');
    expect(refusal(Buffer.concat([start, segment(0xdb, Buffer.alloc(65)), end]))).toBe('evidence.file_unreadable');
    // Des millions de morceaux minuscules : refusés avant d'occuper le serveur.
    expect(refusal(photo(Buffer.concat(Array<Buffer>(30_000).fill(segment(0xfe, '')))))).toBe('evidence.file_unreadable');
    expect(refusal(Buffer.concat([start, Buffer.from([0xff, 0x01, 0, 4, 0, 0]), end]))).toBe('evidence.file_unreadable');
  });
});

describe('image PNG', () => {
  const [header, data, last] = [chunk('IHDR', Buffer.alloc(13)), chunk('IDAT', 'pixels'), chunk('IEND')];
  it('perd ses textes, sa date et son Exif, et ce qui suit sa fin', () => {
    const received = Buffer.concat([
      png(header, chunk('gAMA', 'gggg'), chunk('tEXt', 'Software\0PHONE-X'), chunk('eXIf', 'GPS'), chunk('tIME', '1234567'), data, last),
      Buffer.from('suite'),
    ]);
    expect(readContent(received)).toEqual({ type: 'image/png', bytes: png(header, chunk('gAMA', 'gggg'), data, last) });
  });

  it('refuse un bloc abîmé, coupé, ou que rien ne permet de lire', () => {
    const broken = Buffer.from(png(header, data, last));
    broken.writeUInt8(1, 20);
    expect(refusal(broken)).toBe('evidence.file_unreadable');
    expect(refusal(png(header, data))).toBe('evidence.file_unreadable');
    expect(refusal(png(header, Buffer.concat(Array<Buffer>(30_000).fill(chunk('tEXt'))), data, last))).toBe('evidence.file_unreadable');
    expect(refusal(png(header, last))).toBe('evidence.file_unreadable');
    expect(refusal(png(data, last))).toBe('evidence.file_unreadable');
    expect(refusal(png(header, chunk('ABCD'), data, last))).toBe('evidence.file_unreadable');
  });
});

describe('type réel', () => {
  it('vient des octets : un PDF passe tel quel, le reste est refusé', () => {
    const pdf = Buffer.from('%PDF-1.7\n%%EOF');
    expect(readContent(pdf)).toEqual({ type: 'application/pdf', bytes: pdf });
    expect(refusal(Buffer.alloc(0))).toBe('evidence.file_empty');
    for (const other of ['MZ\x90programme', '<svg xmlns="x"/>', '<html>', 'PK\x03\x04', 'GIF89a', ' %PDF-1.7']) {
      expect(refusal(Buffer.from(other, 'latin1')), other).toBe('evidence.file_type');
    }
  });
});

describe('nom gardé', () => {
  it('n’a ni dossier, ni caractère invisible, et dit le type réel', () => {
    expect(storedName('C:\\Users\\quelqu’un\\Facture  12.PDF', 'application/pdf')).toBe('Facture 12.pdf');
    expect(storedName('../../etc/passwd', 'image/png')).toBe('passwd.png');
    expect(storedName('photo.jpeg', 'image/jpeg')).toBe('photo.jpg');
    expect(storedName('facture.exe', 'application/pdf')).toBe('facture.exe.pdf');
    expect(storedName('a\u202Efdp.exe\n', 'application/pdf')).toBe('afdp.exe.pdf');
    expect(storedName('فاتورة.pdf', 'application/pdf')).toBe('فاتورة.pdf');
    expect(storedName('.pdf', 'application/pdf')).toBe('-.pdf');
    const long = storedName('🚚'.repeat(200), 'image/jpeg');
    expect(long.length).toBeLessThanOrEqual(255);
    expect(long.isWellFormed()).toBe(true);
  });
});
