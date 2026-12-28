// Dépose le fond de carte de l'Algérie à côté du .env : un seul fichier, découpé dans la carte du jour de Protomaps.
// Usage : pnpm map:fetch [AAAAMMJJ]. Mode d'emploi : infra/map/README.md
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { root } from './database.ts';

const folder = join(root, 'infra/map');
const { builds, daysKept, image, region, maxZoom } = JSON.parse(readFileSync(join(folder, 'source.json'), 'utf8')) as {
  builds: string;
  daysKept: number;
  image: string;
  region: string;
  maxZoom: number;
};

function stop(reason: string): never {
  console.error(`${reason}\nRien n’a été changé.`);
  process.exit(1);
}

const envFile = join(root, '.env');
if (!existsSync(envFile)) stop('.env est absent : lancer d’abord « pnpm db:init ».');
// Sur le serveur d'essai, .env est un lien vers un dossier que les mises à jour ne remplacent pas : la carte y va aussi.
const target = join(dirname(realpathSync(envFile)), 'maps');

const asked = process.argv[2];
if (asked !== undefined && !/^\d{8}$/.test(asked)) stop('La date s’écrit AAAAMMJJ, par exemple 20261228.');
const dayBefore = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10).replaceAll('-', '');
const candidates = asked === undefined ? Array.from({ length: daysKept + 1 }, (_, days) => dayBefore(days)) : [asked];

async function published(day: string): Promise<boolean> {
  const { ok } = await fetch(`${builds}/${day}.pmtiles`, { method: 'HEAD' });
  return ok;
}
let day: string | undefined;
for (const one of candidates) {
  if (await published(one)) {
    day = one;
    break;
  }
}
if (day === undefined) stop(`Aucune carte trouvée sur ${builds} pour ${candidates.join(', ')}.`);

const name = basename(region, '.geojson');
const file = `${name}-${day}.pmtiles`;
const part = `${file}.part`;
mkdirSync(target, { recursive: true });
const pmtiles = (...args: string[]) =>
  execFileSync(
    'docker',
    // Sur Linux, le fichier appartient à qui lance l'outil, pas à root.
    ['run', '--rm', ...(process.getuid ? ['--user', `${String(process.getuid())}:${String(process.getgid?.() ?? 0)}`] : []), '-v', `${target}:/maps`, '-v', `${folder}:/region:ro`, image, ...args],
    { stdio: 'inherit' },
  );
console.log(`Carte du ${day} : découpage de la région « ${name} », quelques minutes…`);
try {
  pmtiles('extract', `${builds}/${day}.pmtiles`, `/maps/${part}`, `--region=/region/${region}`, `--maxzoom=${String(maxZoom)}`);
  // Un fichier coupé en route se voit ici, pas à l'écran.
  pmtiles('verify', `/maps/${part}`);
} catch {
  rmSync(join(target, part), { force: true });
  stop('Le découpage a échoué.');
}
renameSync(join(target, part), join(target, file));
chmodSync(join(target, file), 0o644);

const kept = readFileSync(envFile, 'utf8').replace(/^MAP_FILE=.*\r?\n?/gm, '');
// Écrit à côté puis renommé : un arrêt au mauvais moment ne coupe pas le fichier des secrets.
const settingsFile = realpathSync(envFile);
writeFileSync(`${settingsFile}.part`, `${kept}${kept.endsWith('\n') ? '' : '\n'}MAP_FILE='${join(target, file)}'\n`, { mode: 0o600 });
chmodSync(`${settingsFile}.part`, statSync(settingsFile).mode);
renameSync(`${settingsFile}.part`, settingsFile);

// Les cartes précédentes de cet outil, et seulement elles. L'API qui tourne peut encore tenir la sienne.
for (const old of readdirSync(target)) {
  if (!new RegExp(`^${name}-\\d{8}\\.pmtiles$`).test(old) || old === file) continue;
  try {
    rmSync(join(target, old));
  } catch {
    console.log(`${old} sert encore : l’effacer après avoir relancé l’API.`);
  }
}
const mebibytes = Math.round(statSync(join(target, file)).size / 1024 / 1024);
console.log(`Fond de carte prêt : ${join(target, file)} (${String(mebibytes)} Mio). Relancer l’API pour le servir.`);
