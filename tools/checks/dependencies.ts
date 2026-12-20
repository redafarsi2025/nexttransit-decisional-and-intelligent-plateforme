import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

interface Manifest {
  name: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

export interface DependencyInputs {
  /** docs/gate-0/05-dependances.md */
  approvedList: string;
  /** docs/security/registre-dependances.md */
  register: string;
  lockfile: string;
  manifests: Manifest[];
}

export function readDependencyInputs(root: string): DependencyInputs {
  const read = (file: string) => readFileSync(join(root, file), 'utf8');
  const manifests = execFileSync(
    'git',
    ['ls-files', '-co', '--exclude-standard', 'package.json', '*/package.json'],
    { cwd: root, encoding: 'utf8' },
  )
    .split('\n')
    .filter((file) => file !== '' && !file.startsWith('docs/'));
  return {
    approvedList: read('docs/gate-0/05-dependances.md'),
    register: read('docs/security/registre-dependances.md'),
    lockfile: read('pnpm-lock.yaml'),
    manifests: manifests.map((file) => JSON.parse(read(file)) as Manifest),
  };
}

/** Paquet → versions écrites sur sa ligne, dans les tableaux de la partie 3 de la liste. */
function approvedPackages(list: string): Map<string, string[]> {
  const section = /^## 3\..*?(?=^## 4\.)/ms.exec(list)?.[0] ?? '';
  const approved = new Map<string, string[]>();
  for (const row of section.split('\n').filter((line) => line.startsWith('|'))) {
    const versions = row.match(/\d+\.\d+\.\d+/g) ?? [];
    for (const [, name] of row.matchAll(/`([^`]+)`/g)) if (name) approved.set(name, versions);
  }
  return approved;
}

export function dependencyFaults(inputs: DependencyInputs): string[] {
  const approved = approvedPackages(inputs.approvedList);
  if (approved.size === 0) return ['Liste des dépendances illisible'];
  const faults: string[] = [];

  // Compagnons autorisés : @eslint/js, et les types d'une dépendance de la liste (ou de Node.js).
  const isCompanion = (name: string) => {
    if (name === '@eslint/js' || name === '@types/node') return true;
    return name.startsWith('@types/') && approved.has(name.slice('@types/'.length));
  };

  for (const manifest of inputs.manifests) {
    const direct = {
      ...manifest.dependencies,
      ...manifest.devDependencies,
      ...manifest.optionalDependencies,
      ...manifest.peerDependencies,
    };
    for (const [name, version] of Object.entries(direct)) {
      if (name.startsWith('@nexttransit/') && version === 'workspace:*') continue;
      const where = `${manifest.name} → ${name}@${version}`;
      const versions = approved.get(name);
      if (!versions && !isCompanion(name)) faults.push(`${where} : absent de la liste`);
      else if (!/^\d+\.\d+\.\d+$/.test(version)) faults.push(`${where} : version non figée`);
      else if (versions && !versions.includes(version)) {
        faults.push(`${where} : la liste prévoit ${versions.join(' ou ')}`);
      }
      if (!inputs.register.includes(`\`${name}\``)) faults.push(`${where} : absent du registre`);
    }
  }
  // Exclus par la liste : licence LGPL.
  for (const [entry] of inputs.lockfile.matchAll(/^ {2}'?(?:sharp|@img\/[\w-]+)@[^:']*/gm)) {
    faults.push(`${entry.trim()} : paquet exclu, présent dans pnpm-lock.yaml`);
  }
  return faults;
}
