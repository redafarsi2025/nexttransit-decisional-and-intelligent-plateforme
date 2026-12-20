import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, globSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

/** Chemin de la migration → empreinte SHA-256. */
export type Fingerprints = Record<string, string>;
export const fingerprintFile = 'database/migrations.sha256.json';

export function readFingerprints(root: string): Fingerprints {
  const path = join(root, fingerprintFile);
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as Fingerprints) : {};
}

export function currentFingerprints(root: string): Fingerprints {
  const files = globSync('database/migrations/**/*.sql', { cwd: root });
  return Object.fromEntries(
    files
      .map((file) => [
        file.replaceAll('\\', '/'),
        createHash('sha256').update(readFileSync(join(root, file))).digest('hex'),
      ])
      .sort(),
  ) as Fingerprints;
}

/** Les empreintes de `main` : une migration y est publiée, et le fichier local ne peut pas le cacher. */
export function publishedFingerprints(root: string): Fingerprints {
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const branch = ['origin/main', 'main'].find((name) => {
    try {
      git('rev-parse', '--verify', `${name}^{commit}`);
      return true;
    } catch {
      return false;
    }
  });
  if (!branch) throw new Error('Branche main introuvable : impossible de savoir ce qui est publié');
  if (git('ls-tree', '--name-only', branch, fingerprintFile).trim() === '') return {};
  return JSON.parse(git('show', `${branch}:${fingerprintFile}`)) as Fingerprints;
}

export function migrationFaults(
  current: Fingerprints,
  recorded: Fingerprints,
  published: Fingerprints,
): string[] {
  const faults: string[] = [];
  const compare = (reference: Fingerprints, origin: string) => {
    for (const [file, hash] of Object.entries(reference)) {
      if (!current[file]) faults.push(`${file} : migration supprimée (${origin})`);
      else if (current[file] !== hash) faults.push(`${file} : migration modifiée (${origin})`);
    }
  };
  compare(recorded, 'empreinte enregistrée');
  compare(published, 'publiée sur main');

  const versions = new Map<string, string>();
  for (const file of Object.keys(current)) {
    if (!recorded[file]) faults.push(`${file} : sans empreinte ; lancer « pnpm db:seal »`);
    // dbmate ne retient que le numéro : deux fichiers de même numéro, et le second est ignoré en silence.
    const version = /^\d{14}(?=_)/.exec(basename(file))?.[0];
    if (!version) faults.push(`${file} : le nom doit commencer par 14 chiffres et « _ »`);
    else if (versions.has(version)) faults.push(`${file} : même numéro que ${versions.get(version) ?? ''}`);
    else versions.set(version, file);
  }
  return faults;
}
