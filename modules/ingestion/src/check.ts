// Contrôle des lignes (§9.8 et §9.9) : chaque erreur est rattachée à sa ligne et à son champ, par un code stable.
// Rouge bloque la publication ; ambre demande une décision et laisse publier.
import { createHash } from 'node:crypto';
import { registryIssueCodes } from '@nexttransit/contracts';
import type { ImportKind } from '@nexttransit/database';
import { RuleViolation } from '@nexttransit/domain';
import type { CsvRow } from './csv.js';
import { kinds, type FieldDefinition } from './kinds.js';
import {
  isNegative,
  readBoolean,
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
  'NOT_A_BOOLEAN',
  'FUTURE_DATE',
  'NO_READING',
  'DUPLICATE_IN_FILE',
  'CONFLICT_IN_FILE',
  'ALREADY_IMPORTED',
  'ALREADY_IMPORTED_PARTLY',
  'CONFLICT_WITH_IMPORTED',
  'DUPLICATE_IDENTIFIER',
  // Trouvés par le registre qui reçoit les lignes (packages/contracts, ImportRegistry).
  ...registryIssueCodes,
] as const;
export type IssueCode = (typeof issueCodes)[number];
export type Severity = 'RED' | 'AMBER';
export interface Issue {
  code: IssueCode;
  severity: Severity;
  /** Champ attendu concerné, s'il y en a un. */
  field?: string;
  /** Faits montrés avec le texte du problème. */
  details?: Record<string, string>;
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
  /** Lieu du lot : son site, sinon son entité juridique. */
  place: string;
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
    case 'boolean': {
      const value = readBoolean(text);
      return value === null ? { issue: 'NOT_A_BOOLEAN' } : { value };
    }
    case 'decimal': {
      const value = readDecimal(text, mapping.decimalSeparator);
      if (value === null) return { issue: 'NOT_A_NUMBER' };
      if (definition.nonNegative && isNegative(value)) return { issue: 'NEGATIVE' };
      return { value };
    }
    case 'date': {
      const value = readDate(text, mapping.dateOrder);
      if (value === null) return { issue: 'NOT_A_DATE' };
      const today = new Intl.DateTimeFormat('en-CA', {
        timeZone: context.timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(context.now); // date du jour chez le client, « AAAA-MM-JJ »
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

export const statusOf = (issues: Issue[]): CheckedStatus =>
  issues.some(({ severity }) => severity === 'RED')
    ? 'INVALID'
    : issues.length > 0
      ? 'WARNING'
      : 'VALID';

/** L'identité de la ligne, empreinte comprise : la même chez tous les clients, mais la clé est rangée par source. */
function keyOf(kind: ImportKind, normalized: Record<string, string>, place: string): Buffer {
  const { identity, repeats } = kinds[kind];
  const parts = [kind, ...identity.map((field) => normalized[field] ?? null)];
  if (repeats && !repeats.placedBy.some((field) => field in normalized)) parts.push(place);
  return createHash('sha256').update(JSON.stringify(parts)).digest();
}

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
      : { rowNumber, status, normalized, issues, key: keyOf(kind, normalized, context.place) };
  });
}

/** Comparaison de deux lignes de même identité. */
export type Agreement = 'SAME' | 'PARTIAL' | 'CONFLICT';

/**
 * Une valeur différente sur un champ rempli des deux côtés est une contradiction. Un champ rempli d'un côté
 * seulement n'en est pas une : une donnée absente n'est pas une valeur (règle du dépôt).
 */
export function agreement(a: Record<string, string>, b: Record<string, string>): Agreement {
  const fields = new Set([...Object.keys(a), ...Object.keys(b)]);
  let partial = false;
  for (const field of fields) {
    const [left, right] = [a[field], b[field]];
    if (left === undefined || right === undefined) partial = true;
    else if (left !== right) return 'CONFLICT';
  }
  return partial ? 'PARTIAL' : 'SAME';
}

/** Clé de la énième ligne d'une identité, à partir de 1. */
export const rankedKey = (key: Buffer, rank: number): Buffer =>
  createHash('sha256').update(key).update(`:${String(rank)}`).digest();

/** Une ligne déjà publiée d'une identité ; `null` : elle ne s'oppose plus à rien (annulée, ou illisible ici). */
export type PublishedRank = Record<string, string> | null;

/**
 * Pour une nature dont l'identité se répète : rapproche chaque ligne d'une ligne déjà publiée qui dit la même chose,
 * une seule fois chacune, et donne aux autres le rang suivant. `ranks` : les lignes publiées de chaque identité, par
 * rang. Rend les lignes avec leur clé définitive, et les valeurs publiées des lignes rapprochées.
 */
export function rankRepeats(
  rows: CheckedRow[],
  ranks: ReadonlyMap<string, readonly PublishedRank[]>,
): { rows: CheckedRow[]; published: Published['byKey'] } {
  const published: Published['byKey'] = new Map();
  const chosen = new Map<CheckedRow, number>();
  const taken = new Map<string, Set<number>>();
  // Les lignes identiques d'abord : une ligne moins complète ne prend pas la place d'une autre.
  for (const wanted of ['SAME', 'PARTIAL'] as const) {
    for (const row of rows) {
      if (!row.key || !row.normalized || chosen.has(row)) continue;
      const { normalized, key } = row;
      const hex = key.toString('hex');
      const used = taken.get(hex) ?? new Set<number>();
      taken.set(hex, used);
      const index = (ranks.get(hex) ?? []).findIndex(
        (values, at) => values !== null && !used.has(at) && agreement(values, normalized) === wanted,
      );
      const values = ranks.get(hex)?.[index];
      if (!values) continue;
      used.add(index);
      chosen.set(row, index + 1);
      published.set(rankedKey(key, index + 1).toString('hex'), values);
    }
  }
  const next = new Map<string, number>();
  const ranked = rows.map((row) => {
    if (!row.key) return row;
    const hex = row.key.toString('hex');
    let rank = chosen.get(row);
    if (rank === undefined) {
      rank = next.get(hex) ?? (ranks.get(hex)?.length ?? 0) + 1;
      next.set(hex, rank + 1);
    }
    return { ...row, key: rankedKey(row.key, rank) };
  });
  return { rows: ranked, published };
}

/** Ce qui est déjà publié pour la même source et ce client, lu par l'appelant. */
export interface Published {
  /** Valeurs publiées, par clé d'identité en hexadécimal. */
  byKey: Map<string, Record<string, string>>;
  /** Pour chaque identifiant unique (châssis…), valeur → clés d'identité qui le portent déjà. */
  identifiers: Map<string, Map<string, Set<string>>>;
}

/**
 * Compare les lignes entre elles et à ce qui est déjà publié. Même identité et mêmes valeurs : doublon, publié une
 * seule fois. Valeurs différentes sur un champ rempli des deux côtés : contradiction, qui bloque ; une correction
 * passe par un flux explicite, jamais par un réimport (§9.5). Un châssis, une immatriculation ou un numéro de série
 * déjà porté par une autre identité est montré à une personne, jamais fusionné (§9.7).
 */
export function compareRows(kind: ImportKind, rows: CheckedRow[], published: Published): CheckedRow[] {
  const extra = new Map<CheckedRow, Issue[]>();
  const add = (row: CheckedRow, issue: Issue) => extra.set(row, [...(extra.get(row) ?? []), issue]);
  const groups = new Map<string, CheckedRow[]>();
  for (const row of rows) {
    if (!row.key) continue;
    const hex = row.key.toString('hex');
    groups.set(hex, [...(groups.get(hex) ?? []), row]);
  }
  for (const [hex, group] of groups) {
    const [first] = group;
    if (!first?.normalized) continue;
    const reference = first.normalized;
    const conflict = group.some((row) => row.normalized && agreement(row.normalized, reference) === 'CONFLICT');
    if (conflict) for (const row of group) add(row, { code: 'CONFLICT_IN_FILE', severity: 'RED' });
    else for (const row of group.slice(1)) add(row, { code: 'DUPLICATE_IN_FILE', severity: 'AMBER' });
    const before = published.byKey.get(hex);
    if (!before) continue;
    for (const row of group) {
      const found = row.normalized ? agreement(row.normalized, before) : 'CONFLICT';
      add(
        row,
        found === 'CONFLICT'
          ? { code: 'CONFLICT_WITH_IMPORTED', severity: 'RED' }
          : { code: found === 'SAME' ? 'ALREADY_IMPORTED' : 'ALREADY_IMPORTED_PARTLY', severity: 'AMBER' },
      );
    }
  }
  for (const field of kinds[kind].uniqueIdentifiers ?? []) {
    const holders = new Map<string, Set<string>>();
    for (const [value, keys] of published.identifiers.get(field) ?? []) holders.set(value, new Set(keys));
    for (const row of rows) {
      const value = row.normalized?.[field];
      if (value !== undefined && row.key) {
        holders.set(value, (holders.get(value) ?? new Set()).add(row.key.toString('hex')));
      }
    }
    for (const row of rows) {
      const value = row.normalized?.[field];
      if (value === undefined || !row.key) continue;
      if ((holders.get(value)?.size ?? 0) > 1) add(row, { code: 'DUPLICATE_IDENTIFIER', severity: 'AMBER', field });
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
