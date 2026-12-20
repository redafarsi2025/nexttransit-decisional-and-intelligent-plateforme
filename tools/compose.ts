import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';

/** Nom fixé par infra/compose/compose.yaml. */
const projectName = 'nexttransit';
export const composeFile = (root: string) => join(root, 'infra/compose/compose.yaml');

/** Une ligne de « docker compose ls --format json » (seuls champs lus). */
export interface ComposeProject {
  Name: string;
  /** Chemins séparés par des virgules. */
  ConfigFiles: string;
}

export function composeProjects(): ComposeProject[] {
  const list = execFileSync('docker', ['compose', 'ls', '--all', '--format', 'json'], { encoding: 'utf8' });
  return JSON.parse(list) as ComposeProject[];
}

/**
 * Deux copies du dépôt partagent le nom du projet, donc ses conteneurs et sa base : la seconde
 * remplacerait les conteneurs de la première.
 */
export function foreignProjectFaults(projects: ComposeProject[], root: string): string[] {
  const normalize = (path: string) => {
    const full = resolve(path.trim());
    return process.platform === 'win32' ? full.toLowerCase() : full;
  };
  const own = normalize(composeFile(root));
  return projects
    .filter(({ Name }) => Name === projectName)
    .flatMap(({ ConfigFiles }) => ConfigFiles.split(','))
    .filter((file) => normalize(file) !== own)
    .map((file) => `Le projet Compose « ${projectName} » vient d'un autre dossier : ${file}`);
}
