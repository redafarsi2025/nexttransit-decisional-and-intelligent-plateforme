// Lecture d'un fichier CSV (RFC 4180), sans bibliothèque : guillemets, guillemets doublés, retours à la ligne
// dans une cellule, fins de ligne CRLF ou LF. Le séparateur est celui de l'en-tête : virgule, point-virgule
// (exports Excel en français) ou tabulation.
import { RuleViolation } from '@nexttransit/domain';

/** Limites techniques de l'envoi, données par l'application (sa configuration). Aucune valeur par défaut ici. */
export interface FileLimits {
  maxBytes: number;
  maxRows: number;
}

/** Refus d'un fichier entier, par un code stable traduit à l'écran. */
export const fileRefusals = [
  'import.file_too_large',
  'import.not_utf8',
  'import.malformed_csv',
  'import.no_header',
  'import.empty_header',
  'import.duplicate_header',
  'import.no_rows',
  'import.too_many_rows',
] as const;
export type FileRefusal = (typeof fileRefusals)[number];

const refuse = (code: FileRefusal): never => {
  throw new RuleViolation(code);
};

export type Delimiter = ',' | ';' | '\t';
const delimiters: Delimiter[] = [';', ',', '\t'];

export interface CsvRow {
  /** Numéro de la ligne dans le tableur : l'en-tête est la ligne 1. */
  rowNumber: number;
  cells: string[];
}
export interface CsvFile {
  delimiter: Delimiter;
  headers: string[];
  rows: CsvRow[];
}

/** Le séparateur le plus présent hors guillemets dans la première ligne. Aucun : une seule colonne. */
function detectDelimiter(text: string): Delimiter {
  const counts = new Map<Delimiter, number>(delimiters.map((one) => [one, 0]));
  let quoted = false;
  for (const character of text) {
    if (character === '"') quoted = !quoted;
    else if (!quoted && (character === '\n' || character === '\r')) break;
    else if (!quoted && counts.has(character as Delimiter)) {
      counts.set(character as Delimiter, (counts.get(character as Delimiter) ?? 0) + 1);
    }
  }
  const [best] = [...counts].sort(([, a], [, b]) => b - a);
  return best && best[1] > 0 ? best[0] : ',';
}

/** Découpe le texte en enregistrements. Une cellule entre guillemets peut contenir séparateur et saut de ligne. */
function records(text: string, delimiter: Delimiter): string[][] {
  const found: string[][] = [];
  let record: string[] = [];
  let cell = '';
  let position = 0;
  let atCellStart = true;
  while (position < text.length) {
    const character = text[position] ?? '';
    if (atCellStart && character === '"') {
      // Cellule entre guillemets : jusqu'au guillemet seul qui la ferme.
      position++;
      for (;;) {
        if (position >= text.length) refuse('import.malformed_csv');
        const inner = text[position] ?? '';
        if (inner === '"') {
          if (text[position + 1] === '"') {
            cell += '"';
            position += 2;
            continue;
          }
          position++;
          break;
        }
        cell += inner;
        position++;
      }
      const next = text[position];
      if (next !== undefined && next !== delimiter && next !== '\n' && next !== '\r') refuse('import.malformed_csv');
      atCellStart = false;
      continue;
    }
    if (character === delimiter) {
      record.push(cell);
      cell = '';
      atCellStart = true;
      position++;
    } else if (character === '\n' || character === '\r') {
      record.push(cell);
      found.push(record);
      record = [];
      cell = '';
      atCellStart = true;
      position += character === '\r' && text[position + 1] === '\n' ? 2 : 1;
    } else {
      // Un guillemet au milieu d'une cellule sans guillemets n'est pas permis par la RFC 4180.
      if (character === '"') refuse('import.malformed_csv');
      cell += character;
      atCellStart = false;
      position++;
    }
  }
  if (!atCellStart || cell !== '' || record.length > 0) {
    record.push(cell);
    found.push(record);
  }
  return found;
}

const isBlank = (cells: string[]) => cells.every((cell) => cell.trim() === '');

/**
 * Lit un fichier CSV encodé en UTF-8. Refuse le fichier entier s'il est illisible ; une ligne au mauvais nombre
 * de colonnes est gardée, et le contrôle la signale. Les lignes entièrement vides sont ignorées, sans décaler
 * les numéros des suivantes.
 */
export function readCsv(bytes: Uint8Array, limits: FileLimits): CsvFile {
  if (bytes.byteLength > limits.maxBytes) refuse('import.file_too_large');
  let text = '';
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    refuse('import.not_utf8');
  }
  // PostgreSQL ne garde pas le caractère nul dans un texte : un fichier qui en contient n'est pas un CSV.
  if (text.includes('\0')) refuse('import.malformed_csv');
  const delimiter = detectDelimiter(text);
  const [header, ...body] = records(text, delimiter);
  if (!header || isBlank(header)) refuse('import.no_header');
  const headers = (header ?? []).map((name) => name.trim());
  if (headers.some((name) => name === '')) refuse('import.empty_header');
  if (new Set(headers.map((name) => name.toLocaleLowerCase('und'))).size !== headers.length) {
    refuse('import.duplicate_header');
  }
  const rows = body
    .map((cells, index) => ({ rowNumber: index + 2, cells }))
    .filter(({ cells }) => !isBlank(cells));
  if (rows.length === 0) refuse('import.no_rows');
  if (rows.length > limits.maxRows) refuse('import.too_many_rows');
  return { delimiter, headers, rows };
}
