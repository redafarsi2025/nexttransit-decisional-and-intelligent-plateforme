// Change une valeur du .env sans risquer les autres : écrit à côté puis renommé, avec les mêmes droits.
import { chmodSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';

/** `value` à `null` : retire la ligne. Sur le serveur d'essai, le .env est un lien : c'est le vrai fichier qui change. */
export function writeEnvValue(envFile: string, name: string, value: string | null): void {
  const file = realpathSync(envFile);
  const kept = readFileSync(file, 'utf8').replace(new RegExp(`^${name}=.*\\r?\\n?`, 'gm'), '');
  const line = value === null ? '' : `${name}='${value}'\n`;
  writeFileSync(`${file}.part`, `${kept}${kept === '' || kept.endsWith('\n') ? '' : '\n'}${line}`, { mode: 0o600 });
  chmodSync(`${file}.part`, statSync(file).mode);
  renameSync(`${file}.part`, file);
}
