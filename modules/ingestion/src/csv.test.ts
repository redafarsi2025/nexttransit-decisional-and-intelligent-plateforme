import { RuleViolation } from '@nexttransit/domain';
import { describe, expect, it } from 'vitest';
import { readCsv } from './csv.js';

const limits = { maxBytes: 10_000, maxRows: 100 };
const bytes = (text: string) => new TextEncoder().encode(text);
const read = (text: string) => readCsv(bytes(text), limits);
const refusal = (work: () => unknown) => {
  try {
    work();
  } catch (error) {
    if (error instanceof RuleViolation) return error.rule;
    throw error;
  }
  return 'accepté';
};

describe('lecture CSV', () => {
  it('lit un fichier simple à virgules, avec la fin de ligne CRLF', () => {
    expect(read('code,km\r\nA1,12\r\nB2,13\r\n')).toEqual({
      delimiter: ',',
      headers: ['code', 'km'],
      rows: [
        { rowNumber: 2, cells: ['A1', '12'] },
        { rowNumber: 3, cells: ['B2', '13'] },
      ],
    });
  });

  it("reconnaît le point-virgule des exports Excel en français, et la virgule décimale n'y coupe rien", () => {
    const file = read('code;km\nA1;12,5\n');
    expect(file.delimiter).toBe(';');
    expect(file.rows[0]?.cells).toEqual(['A1', '12,5']);
  });

  it('reconnaît la tabulation', () => {
    expect(read('code\tkm\nA1\t1\n').delimiter).toBe('\t');
  });

  it('garde les guillemets doublés, le séparateur et le saut de ligne dans une cellule', () => {
    const file = read('code,note\n"A,1","dit ""oui""\nsur deux lignes"\nB2,x\n');
    expect(file.rows).toEqual([
      { rowNumber: 2, cells: ['A,1', 'dit "oui"\nsur deux lignes'] },
      { rowNumber: 3, cells: ['B2', 'x'] },
    ]);
  });

  it("retire la marque d'ordre des octets d'UTF-8 et lit l'arabe tel quel", () => {
    const file = readCsv(new Uint8Array([0xef, 0xbb, 0xbf, ...bytes('رمز,km\nأ١,5\n')]), limits);
    expect(file.headers).toEqual(['رمز', 'km']);
    expect(file.rows[0]?.cells).toEqual(['أ١', '5']);
  });

  it('ignore une ligne vide sans décaler les numéros suivants, et garde une dernière ligne sans saut final', () => {
    expect(read('code\nA\n\n,\nB').rows).toEqual([
      { rowNumber: 2, cells: ['A'] },
      { rowNumber: 5, cells: ['B'] },
    ]);
  });

  it('garde une ligne au mauvais nombre de colonnes : le contrôle la signalera', () => {
    expect(read('a,b\n1\n1,2,3\n').rows.map(({ cells }) => cells.length)).toEqual([1, 3]);
  });

  it.each([
    ['un fichier trop lourd', 'x'.repeat(10_001), 'import.file_too_large'],
    ['un fichier sans en-tête', '\n\n', 'import.no_header'],
    ['un en-tête vide', 'a,,c\n1,2,3', 'import.empty_header'],
    ['un en-tête en double, casse ignorée', 'Km,km\n1,2', 'import.duplicate_header'],
    ['un fichier sans ligne', 'a,b\n', 'import.no_rows'],
    ['un guillemet jamais fermé', 'a\n"x', 'import.malformed_csv'],
    ['du texte après un guillemet fermant', 'a\n"x"y', 'import.malformed_csv'],
    ['un guillemet au milieu d’une cellule', 'a\nx"y', 'import.malformed_csv'],
    ['un caractère nul', 'a\nx\u0000y', 'import.malformed_csv'],
  ])('refuse %s', (_label, text, rule) => {
    expect(refusal(() => read(text))).toBe(rule);
  });

  it('refuse un fichier qui n’est pas en UTF-8 (export ANSI de Windows)', () => {
    expect(refusal(() => readCsv(new Uint8Array([0x61, 0x0a, 0xe9, 0x0a]), limits))).toBe('import.not_utf8');
  });

  it('refuse plus de lignes que la limite', () => {
    const text = `a\n${Array.from({ length: 101 }, (_, index) => String(index)).join('\n')}`;
    expect(refusal(() => read(text))).toBe('import.too_many_rows');
    expect(refusal(() => readCsv(bytes(text), { ...limits, maxRows: 101 }))).toBe('accepté');
  });
});
