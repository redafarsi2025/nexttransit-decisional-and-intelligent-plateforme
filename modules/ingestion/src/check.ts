// Contrôle des lignes (§9.8 et §9.9) : chaque erreur est rattachée à sa ligne et à son champ, par un code stable.
// Rouge bloque la publication ; ambre demande une décision et laisse publier.
import { createHash } from 'node:crypto';
import type { ImportKind } from '@nexttransit/database';
import { RuleViolation } from '@nexttransit/domain';
import type { CsvRow } from './csv.js';
import { kinds, type FieldDefinition } from './kinds.js';
import {
  isNegative,
  readCode,
  readDate,
  readDecimal,
  readInstant,
  type DateOrder,
  type DecimalSeparator,
} from './values.js';

/** Correspondance des colonnes : champ attendu → en-tête du fichier, et la façon de lire nombres et dates. */
export interface Mapping {
  fields: Record<string, string>;
  dateOrder: DateOrder;
  decimalSeparator: DecimalSeparator;
}

export const mappingRefusals = [
  'import.unknown_field',
  'import.unknown_header',
  'import.header_mapped_twice',
  'import.required_field_unmapped',
] as const;

export const issueCodes = [
  'COLUMN_COUNT',
  'REQUIRED',
  'NOT_A_NUMBER',
  'NEGATIVE',
  'NOT_A_DATE',
  'NOT_A_YEAR',
  'FUTURE_DATE',
  'NO_READING',
  'DUPLICATE_IN_FILE',
  'CONFLICT_IN_FILE',
  'ALREADY_IMPORTED',
  'CONFLICT_WITH_IMPORTED',
] as const;
export type IssueCode = (typeof issueCodes)[number];
export type Severity = 'RED' | 'AMBER';
export interface Issue {
  code: IssueCode;
  severity: Severity;
  /** Champ attendu concerné, s'il y en a un. */
  field?: string;
}

export type CheckedStatus = 'VALID' | 'WARNING' | 'INVALID';
export interface CheckedRow {
  rowNumber: number;
  status: CheckedStatus;
  /** Valeurs lues, sous forme canonique ; `null` si la ligne est rouge. */
  normalized: Record<string, string> | null;
  issues: Issue[];
  /** Empreinte de l'identité de la ligne, clé d'idempotence ; `null` si la ligne est rouge. */
  key: Buffer | null;
}

/** Refuse une correspondance incomplète ou incohérente avant tout contrôle de ligne. */
export function validateMapping(kind: ImportKind, headers: string[], mapping: Mapping): void {
  const { fields } = kinds[kind];
  const used = new Set<string>();
  for (const [field, header] of Object.entries(mapping.fields)) {
    if (!Object.hasOwn(fields, field)) throw new RuleViolation('import.unknown_field');
    if (!headers.includes(header)) throw new RuleViolation('import.unknown_header');
    if (used.has(header)) throw new RuleViolation('import.header_mapped_twice');
    used.add(header);
  }
  for (const [field, definition] of Object.entries(fields)) {
    if (definition.required && !Object.hasOwn(mapping.fields, field)) {
      throw new RuleViolation('import.required_field_unmapped');
    }
  }
}

export interface CheckContext {
  /** Heure de la base, pour refuser une date future. */
  now: Date;
  /** Fuseau du client : une heure écrite sans décalage est une heure locale. */
  timeZone: string;
}

/** Une date future ambre garde sa valeur : la personne décide, la ligne peut être publiée. */
const futureIssue = (value: string, severity: Severity) =>
  severity === 'AMBER' ? { value, issue: 'FUTURE_DATE' as const, severity } : { issue: 'FUTURE_DATE' as const, severity };

function readField(
  definition: FieldDefinition,
  text: string,
  mapping: Mapping,
  context: CheckContext,
): { value?: string; issue?: IssueCode; severity?: Severity } {
  switch (definition.type) {
    case 'code':
      return { value: readCode(text) };
    case 'text':
      return { value: text.trim().replace(/\s+/g, ' ') };
    case 'year':
      return /^\d{4}$/.test(text.trim()) ? { value: text.trim() } : { issue: 'NOT_A_YEAR' };
    case 'decimal': {
      const value = readDecimal(text, mapping.decimalSeparator);
      if (value === null) return { issue: 'NOT_A_NUMBER' };
      if (definition.nonNegative && isNegative(value)) return { issue: 'NEGATIVE' };
      return { value };
    }
    case 'date': {
      const value = readDate(text, mapping.dateOrder);
      if (value === null) return { issue: 'NOT_A_DATE' };
      const today = context.now.toISOString().slice(0, 10);
      return definition.future && value > today
        ? futureIssue(value, definition.future)
        : { value };
    }
    case 'instant': {
      const value = readInstant(text, mapping.dateOrder, context.timeZone);
      if (value === null) return { issue: 'NOT_A_DATE' };
      return definition.future && value > context.now
        ? futureIssue(value.toISOString(), definition.future)
        : { value: value.toISOString() };
    }
  }
}

const statusOf = (issues: Issue[]): CheckedStatus =>
  issues.some(({ severity }) => severity === 'RED')
    ? 'INVALID'
    : issues.length > 0
      ? 'WARNING'
      : 'VALID';

/** L'identité de la ligne, empreinte comprise : la même chez tous les clients, mais la clé est rangée par source. */
const keyOf = (kind: ImportKind, normalized: Record<string, string>) =>
  createHash('sha256')
    .update(JSON.stringify([kind, ...kinds[kind].identity.map((field) => normalized[field] ?? null)]))
    .digest();

/** Deux lignes disent la même chose si leurs valeurs canoniques sont égales, dans n'importe quel ordre. */
export const sameValues = (a: Record<string, string>, b: Record<string, string>) =>
  JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

/** Contrôle chaque ligne pour elle-même. Les doublons sont vus ensuite, par `compareRows`. */
export function checkRows(
  kind: ImportKind,
  headers: string[],
  mapping: Mapping,
  rows: CsvRow[],
  context: CheckContext,
): CheckedRow[] {
  const definition = kinds[kind];
  const columns = Object.entries(mapping.fields).map(([field, header]) => [field, headers.indexOf(header)] as const);
  return rows.map(({ rowNumber, cells }) => {
    const issues: Issue[] = [];
    if (cells.length !== headers.length) issues.push({ code: 'COLUMN_COUNT', severity: 'RED' });
    const normalized: Record<string, string> = {};
    for (const [field, column] of columns) {
      const fieldDefinition = definition.fields[field];
      const text = cells[column] ?? '';
      if (!fieldDefinition || text.trim() === '') continue; // vide : absent, jamais zéro
      const read = readField(fieldDefinition, text, mapping, context);
      if (read.value !== undefined) normalized[field] = read.value;
      if (read.issue) issues.push({ code: read.issue, severity: read.severity ?? 'RED', field });
    }
    const invalidFields = new Set(issues.map(({ field }) => field));
    const present = (field: string) => field in normalized || invalidFields.has(field);
    for (const [field, fieldDefinition] of Object.entries(definition.fields)) {
      if (fieldDefinition.required && !present(field)) issues.push({ code: 'REQUIRED', severity: 'RED', field });
    }
    for (const { when, then } of definition.requiredWith ?? []) {
      if (when.some(present) && !present(then)) issues.push({ code: 'REQUIRED', severity: 'RED', field: then });
    }
    for (const { fields, issue } of definition.atLeastOne ?? []) {
      if (!fields.some(present)) issues.push({ code: issue, severity: 'RED' });
    }
    const status = statusOf(issues);
    return status === 'INVALID'
      ? { rowNumber, status, normalized: null, issues, key: null }
      : { rowNumber, status, normalized, issues, key: keyOf(kind, normalized) };
  });
}

/**
 * Compare les lignes entre elles et à ce qui est déjà publié pour la même source (`imported`, par clé en
 * hexadécimal). Même identité, mêmes valeurs : doublon, publié une seule fois. Valeurs différentes : contradiction,
 * qui bloque ; une correction passe par un flux explicite, jamais par un réimport (§9.5).
 */
export function compareRows(rows: CheckedRow[], imported: Map<string, Record<string, string>>): CheckedRow[] {
  const groups = new Map<string, CheckedRow[]>();
  for (const row of rows) {
    if (!row.key) continue;
    const hex = row.key.toString('hex');
    groups.set(hex, [...(groups.get(hex) ?? []), row]);
  }
  const extra = new Map<CheckedRow, Issue[]>();
  const add = (row: CheckedRow, issue: Issue) => extra.set(row, [...(extra.get(row) ?? []), issue]);
  for (const [hex, group] of groups) {
    const [first] = group;
    if (!first?.normalized) continue;
    const reference = first.normalized;
    const conflict = group.some((row) => row.normalized && !sameValues(row.normalized, reference));
    if (conflict) for (const row of group) add(row, { code: 'CONFLICT_IN_FILE', severity: 'RED' });
    else for (const row of group.slice(1)) add(row, { code: 'DUPLICATE_IN_FILE', severity: 'AMBER' });
    const before = imported.get(hex);
    if (before) {
      for (const row of group) {
        const same = row.normalized !== null && sameValues(row.normalized, before);
        add(row, same ? { code: 'ALREADY_IMPORTED', severity: 'AMBER' } : { code: 'CONFLICT_WITH_IMPORTED', severity: 'RED' });
      }
    }
  }
  return rows.map((row) => {
    const more = extra.get(row);
    if (!more) return row;
    const issues = [...row.issues, ...more];
    const status = statusOf(issues);
    return status === 'INVALID' ? { ...row, status, issues, normalized: null, key: null } : { ...row, status, issues };
  });
}
