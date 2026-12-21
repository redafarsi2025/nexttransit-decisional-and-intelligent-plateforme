// S-01 : chaque table d'un client a un seul module propriétaire, et un module ne nomme que ses propres tables.
// Les autres modules passent par ses contrats (packages/contracts), le socle par packages/database.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repositoryFiles } from './files.ts';

export interface Owners {
  schemas: Record<string, string>;
  tables: Record<string, string>;
  /** Lectures permises hors du module propriétaire : objet → module lecteur → raison écrite. */
  reads: Record<string, Record<string, string>>;
}
export interface OwnershipInputs {
  owners: Owners;
  /** Tables, vues et fonctions déclarées dans database/isolation.json. */
  objects: string[];
  /** Fichiers de code des modules, hors essais. */
  sources: { file: string; text: string }[];
}

const ownerOf = ({ schemas, tables }: Owners, object: string) =>
  tables[object.replace(/\(.*$/, '')] ?? schemas[object.split('.')[0] ?? ''];

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Le fichier écrit-il dans cet objet, par Kysely ou en SQL ? */
const writes = (text: string, name: string) =>
  new RegExp(
    `(?:\\b(?:insertInto|updateTable|deleteFrom|mergeInto)\\(\\s*['"\`]${escape(name)}\\b)|` +
      `(?:\\b(?:INSERT\\s+INTO|UPDATE|DELETE\\s+FROM|MERGE\\s+INTO|TRUNCATE)\\s+${escape(name)}\\b)`,
    'i',
  ).test(text);

export function ownershipFaults({ owners, objects, sources }: OwnershipInputs): string[] {
  const faults: string[] = [];
  const schemas = [...new Set(objects.map((object) => object.split('.')[0] ?? ''))].filter(
    (schema) => schema !== 'public',
  );
  for (const object of objects) {
    if (!object.startsWith('public.') && !ownerOf(owners, object)) faults.push(`${object} : aucun propriétaire`);
  }
  for (const { file, text } of sources) {
    if (/\bset_config\b|\bapp\.(?:tenant_id|actor_kind|actor_id)\b/.test(text)) {
      faults.push(`${file} : le contexte de transaction se pose seulement par withTenant`);
    }
  }
  if (schemas.length === 0) return faults;
  const named = new RegExp(`\\b(?:${schemas.join('|')})\\.[a-z_]+\\b`, 'g');
  for (const { file, text } of sources) {
    const module = /^modules\/([^/]+)\//.exec(file)?.[1];
    if (!module) continue;
    for (const [name] of text.matchAll(named)) {
      const owner = ownerOf(owners, name);
      const reason = owners.reads[name]?.[module];
      if (reason !== undefined && reason.trim() === '') faults.push(`${name} : lecture par ${module} sans raison`);
      if (owner !== module && reason?.trim() && writes(text, name)) {
        faults.push(`${file} : ${name} est permise en lecture seulement à ${module}`);
      }
      if (owner !== module && !reason?.trim())
        faults.push(`${file} : ${name} appartient à ${owner ?? 'personne'}, pas à ${module}`);
    }
  }
  return [...new Set(faults)];
}

export function readOwnershipInputs(root: string): OwnershipInputs {
  const read = (file: string) => JSON.parse(readFileSync(join(root, file), 'utf8')) as Record<string, unknown>;
  const { schemas, tables, reads } = read('database/owners.json') as unknown as Owners;
  const isolation = read('database/isolation.json') as Record<string, Record<string, unknown>>;
  const objects = ['tables', 'views', 'definerFunctions'].flatMap((key) => Object.keys(isolation[key] ?? {}));
  const sources = repositoryFiles(root)
    .filter((file) => /^(?:modules|apps)\/[^/]+\/src\/.+\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
    .map((file) => ({ file, text: readFileSync(join(root, file), 'utf8') }));
  return { owners: { schemas, tables, reads }, objects, sources };
}
