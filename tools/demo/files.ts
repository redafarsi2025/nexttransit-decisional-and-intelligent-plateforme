// Des fichiers fictifs pour la démonstration, dessinés ici : aucune vraie photo, aucun vrai papier. Chacun porte le mot
// « DÉMONSTRATION », pour que personne ne le prenne pour une pièce réelle.
import type { AttachmentNature } from '@nexttransit/contracts';
import { crc32, deflateSync } from 'node:zlib';

export interface DemoFile {
  nature: AttachmentNature;
  fileName: string;
  bytes: Buffer;
}

/** Un texte d'une ligne dans un PDF, en Windows-1252 : les parenthèses et la barre oblique inverse s'échappent. */
const pdfText = (text: string) => text.replaceAll('’', "'").replace(/[\\()]/g, (one) => `\\${one}`);

/** Une page A5 avec un titre et quelques lignes. */
export function demoDocument(nature: AttachmentNature, title: string, lines: readonly string[]): DemoFile {
  const said = ['DÉMONSTRATION - DOCUMENT FICTIF', title, ...lines];
  const content = said.map((line, index) => `BT /F1 ${index === 1 ? '18' : '11'} Tf 36 ${String(540 - index * 30)} Td (${pdfText(line)}) Tj ET`).join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 420 595] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${String(content.length)} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  ];
  let text = '%PDF-1.4\n';
  const places = objects.map((object, index) => {
    const at = text.length;
    text += `${String(index + 1)} 0 obj\n${object}\nendobj\n`;
    return `${String(at).padStart(10, '0')} 00000 n \n`;
  });
  const table = text.length;
  text += `xref\n0 6\n0000000000 65535 f \n${places.join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${String(table)}\n%%EOF\n`;
  return { nature, fileName: `${title} (fictif).pdf`, bytes: Buffer.from(text, 'latin1') };
}

/** Cinq colonnes de sept points par lettre. */
const letters: Record<string, readonly number[]> = {
  D: [127, 65, 65, 34, 28],
  E: [127, 73, 73, 73, 65],
  M: [127, 2, 12, 2, 127],
  O: [62, 65, 65, 65, 62],
};
type Color = readonly [red: number, green: number, blue: number];
const [width, height] = [480, 320];

/** Un disque de frein dessiné, usé ou neuf : assez pour montrer où se lit une photo. */
function drawing(after: boolean): (x: number, y: number) => Color {
  const face: Color = after ? [196, 202, 208] : [150, 108, 84];
  return (x, y) => {
    const letter = 'DEMO'[Math.floor((x - 16) / 36)];
    const [column, row] = [Math.floor(((x - 16) % 36) / 6), Math.floor((y - 16) / 6)];
    if (letter !== undefined && x >= 16 && row >= 0 && row < 7 && ((letters[letter]?.[column] ?? 0) >> row) & 1) return [185, 28, 28];
    const [across, down] = [x - 260, y - 170];
    const distance = Math.hypot(across, down);
    if (distance < 26 || distance > 130) return [71, 78, 88];
    if (distance < 60) return [110, 118, 128];
    // Des rainures sur le disque usé.
    return !after && Math.floor(distance / 6) % 3 === 0 ? [104, 72, 56] : face;
  };
}

const chunk = (name: string, body: Buffer) => {
  const content = Buffer.concat([Buffer.from(name, 'latin1'), body]);
  const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
  length.writeUInt32BE(body.length);
  sum.writeUInt32BE(crc32(content));
  return Buffer.concat([length, content, sum]);
};

function png(colorAt: (x: number, y: number) => Color): Buffer {
  const pixels = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) pixels.set(colorAt(x, y), y * (width * 3 + 1) + 1 + x * 3);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
const photos = { PHOTO: png(drawing(false)), PHOTO_AFTER: png(drawing(true)) };

export const demoPhoto = (nature: keyof typeof photos, asset: string): DemoFile => ({
  nature,
  fileName: `${asset} ${nature === 'PHOTO' ? 'avant' : 'après'} (fictif).png`,
  bytes: photos[nature],
});
