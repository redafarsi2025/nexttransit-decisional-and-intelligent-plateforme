// « pnpm events:lock » : ajoute au verrou les versions de contenu nouvelles du catalogue des événements.
// Une version déjà verrouillée ne change jamais : un changement cassant est une nouvelle version (§33.7).
// Les contrats sont lus dans leur version construite : lancer « pnpm build » avant.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { payloadJsonSchemas } from '@nexttransit/contracts';
import { root } from './database.ts';

const file = join(root, 'packages/contracts/events.lock.json');
const lock = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
const added: string[] = [];
for (const [key, schema] of Object.entries(payloadJsonSchemas())) {
  if (!(key in lock)) {
    lock[key] = schema;
    added.push(key);
  } else if (JSON.stringify(lock[key]) !== JSON.stringify(schema)) {
    console.error(`${key} a changé : créer une nouvelle version au lieu de la modifier`);
    process.exitCode = 1;
  }
}
const sorted = Object.fromEntries(Object.entries(lock).sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(file, `${JSON.stringify(sorted, null, 2)}\n`);
console.log(added.length > 0 ? `Ajouté : ${added.join(', ')}` : 'Rien de nouveau');
