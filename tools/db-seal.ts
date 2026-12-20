// Enregistre l'empreinte des nouvelles migrations. Ne remplace jamais une empreinte existante.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { currentFingerprints, fingerprintFile, readFingerprints } from './checks/migrations.ts';
import { root } from './database.ts';

const sealed = { ...currentFingerprints(root), ...readFingerprints(root) };
const sorted = Object.fromEntries(Object.entries(sealed).sort());
writeFileSync(join(root, fingerprintFile), `${JSON.stringify(sorted, null, 2)}\n`);
console.log(`${String(Object.keys(sorted).length)} migration(s) enregistrée(s) dans ${fingerprintFile}`);
