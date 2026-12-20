import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const patterns: [name: string, pattern: RegExp][] = [
  ['clé privée', /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/g],
  ['clé AWS', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g],
  ['jeton GitHub', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})\b/g],
  ['jeton npm', /\bnpm_[A-Za-z0-9]{36}\b/g],
  ['jeton Slack', /\bxox[abprs]-[A-Za-z0-9-]{10,}/g],
  ['clé Google', /\bAIza[0-9A-Za-z_-]{35}/g],
  ['clé de service', /\bsk[-_][A-Za-z0-9_-]{20,}/g],
  ['jeton JWT', /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/g],
  // Une valeur `${…}` est une variable, pas un secret.
  ['mot de passe dans une adresse', /\b[a-z][a-z0-9+]*:\/\/[^\s:/@'"`]*:(?!\$\{)[^\s/@'"`]+@/gi],
  ['mot de passe SQL', /\bPASSWORD\s+'(?!\$\{)[^']+'/gi],
  [
    'valeur secrète écrite en clair',
    /(?:password|passwd|pwd|secret|token|api_?key|mot_?de_?passe)["']?\s*[:=]\s*["'](?!\$\{)[^"'\s]{4,}["']/gi,
  ],
  [
    'valeur secrète dans un fichier de variables',
    /^[A-Z0-9_]*(?:PASSWORD|SECRET|TOKEN|API_?KEY)[A-Z0-9_]*=(?!\$)[^\s#]{4,}/gm,
  ],
];

/** Exception unique : un dossier et une valeur exacte, avec la raison. Rien d'autre n'est ignoré. */
const exception = {
  // Essais du cadrage : conteneurs jetables, données fictives.
  folder: 'docs/gate-0/essai-pile/',
  value: /^password[ :]'essai'$/i,
};

export function secretFaults(file: string, content: string): string[] {
  return patterns.flatMap(([name, pattern]) =>
    [...content.matchAll(pattern)]
      .filter(([value]) => !(file.startsWith(exception.folder) && exception.value.test(value)))
      .map((match) => {
        const line = content.slice(0, match.index).split('\n').length;
        return `${file}:${String(line)} : ${name}`; // jamais la valeur : le journal de CI se lit
      }),
  );
}

/** Fichiers suivis par Git, et nouveaux fichiers non ignorés : la faute est vue avant le commit. */
export function repositorySecretFaults(root: string): string[] {
  const list = execFileSync('git', ['ls-files', '-z', '-co', '--exclude-standard'], {
    cwd: root,
    encoding: 'utf8',
  });
  return list
    .split('\0')
    .filter((file) => file !== '' && statSync(join(root, file), { throwIfNoEntry: false })?.isFile())
    .flatMap((file) => secretFaults(file, readFileSync(join(root, file), 'utf8')));
}
