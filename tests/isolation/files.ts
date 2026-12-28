// Le stockage et l'antivirus des essais, avec les images et les réglages de compose.yaml, et de petits fichiers fabriqués ici.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer, type AddressInfo } from 'node:net';
import { settings } from '@nexttransit/settings';
import { GenericContainer, Wait } from 'testcontainers';
import type { ApiConfig } from '../../apps/api/dist/config.js';
import { imageOf } from '../../tools/database.ts';

type FileServices = ApiConfig['files'];
export const maxFileBytes = 256 * 1024;

interface ComposeService {
  command?: string[];
  environment?: Record<string, string>;
  healthcheck?: { test: string[] };
}
/** Ce que compose.yaml donne à un service : un essai avec d'autres réglages ne prouverait rien. */
function composeService(name: 'files' | 'antivirus'): ComposeService {
  const text = execFileSync('docker', ['compose', '-f', 'infra/compose/compose.yaml', 'config', '--no-interpolate', '--format', 'json'], { encoding: 'utf8' });
  return (JSON.parse(text) as { services: Record<string, ComposeService> }).services[name] ?? {};
}

const settingsWith = (storage: { endpoint: string; accessKey: string; secretKey: string }, antivirus: { host: string; port: number }): FileServices => ({
  storage: { ...storage, timeoutSeconds: settings.files.storageTimeoutSeconds },
  antivirus: {
    ...antivirus,
    timeoutSeconds: settings.files.antivirusTimeoutSeconds,
    // Les signatures des essais sont celles de l'image figée : leur âge ne dit rien ici. La règle a son propre essai.
    signatureMaxDays: 10_000,
  },
  maxBytes: maxFileBytes,
  linkKey: randomBytes(32).toString('base64url'),
  linkSeconds: settings.files.linkSeconds,
});

const nowhere = { host: '127.0.0.1', port: 1 };
/** Pour les essais qui ne joignent aucun fichier : rien n'écoute à ces adresses. */
export const noFileServices = (): FileServices =>
  settingsWith({ endpoint: 'http://127.0.0.1:1', accessKey: 'essai', secretKey: randomBytes(12).toString('hex') }, nowhere);

export async function startStorage() {
  const { command = [], environment } = composeService('files');
  const [accessKey, secretKey] = [randomBytes(10).toString('hex'), randomBytes(24).toString('hex')];
  // compose.yaml lit les deux clés dans `.env` ; un essai en tire de neuves, aux mêmes places.
  const keys = { FILES_ACCESS_KEY: accessKey, FILES_SECRET_KEY: secretKey };
  const fill = (value: string) => Object.entries(keys).find(([name]) => value.startsWith(`\${${name}:`))?.[1] ?? value;
  const container = await new GenericContainer(imageOf('chrislusf/seaweedfs'))
    .withCommand(command)
    .withEnvironment(Object.fromEntries(Object.entries(environment ?? {}).map(([name, value]) => [name, fill(value)])))
    .withExposedPorts(8333)
    .withWaitStrategy(Wait.forHttp('/healthz', 8333))
    .start();
  /** Les fichiers gardés pour un client, lus dans le stockage lui-même, sans passer par le produit. */
  const stored = async (tenantId: string): Promise<string[]> => {
    const url = `http://127.0.0.1:8888/buckets/nexttransit-files/${tenantId}/?limit=1000`;
    const { exitCode, output } = await container.exec(['wget', '-q', '-O', '-', '--header', 'Accept: application/json', url]);
    if (exitCode !== 0 && output.includes('404')) return [];
    const { Entries: entries } = JSON.parse(output) as { Entries: { FullPath: string }[] | null };
    return (entries ?? []).map(({ FullPath: path }) => path.replace('/buckets/nexttransit-files/', '')).sort();
  };
  return { container, endpoint: `http://127.0.0.1:${String(container.getMappedPort(8333))}`, accessKey, secretKey, stored };
}

async function startAntivirus() {
  const container = await new GenericContainer(imageOf('clamav/clamav'))
    .withEnvironment(composeService('antivirus').environment ?? {})
    .withExposedPorts(3310)
    .withWaitStrategy(Wait.forSuccessfulCommand('clamdcheck.sh'))
    .withStartupTimeout(180_000)
    .start();
  return { container, host: '127.0.0.1', port: container.getMappedPort(3310) };
}

/** L'antivirus au tout début de son démarrage, et la commande de compose.yaml qui le déclare prêt. */
export async function startingAntivirus() {
  const { environment = {}, healthcheck } = composeService('antivirus');
  const container = await new GenericContainer(imageOf('clamav/clamav'))
    .withEnvironment({ ...environment, CLAMAV_NO_FRESHCLAMD: 'true' })
    .withWaitStrategy(Wait.forLogMessage('Starting ClamAV'))
    .start();
  return { container, ready: healthcheck?.test[1] ?? '' };
}

/** Le vrai stockage et le vrai antivirus. */
export async function startFileServices() {
  const [storage, antivirus] = await Promise.all([startStorage(), startAntivirus()]);
  const { endpoint, accessKey, secretKey } = storage;
  return {
    files: settingsWith({ endpoint, accessKey, secretKey }, { host: antivirus.host, port: antivirus.port }),
    stored: storage.stored,
    stop: () => Promise.all([storage.container.stop(), antivirus.container.stop()]),
  };
}

/** Répond comme clamd à la version, puis `verdict` à chaque fichier : pour une réponse que le vrai ne donne pas à la demande. */
export async function fakeAntivirus(verdict = 'stream: OK', signedAt = new Date()) {
  // « Sun Dec 13 06:26:32 2026 », en UTC.
  const [weekday = '', date = '', month = '', year = '', time = ''] = signedAt.toUTCString().replace(',', '').split(' ');
  const server = createServer((socket) => {
    let command = '';
    let received = Buffer.alloc(0);
    socket.on('error', () => undefined);
    socket.on('data', (chunk: Buffer) => {
      received = Buffer.concat([received, chunk]);
      command ||= received.includes(0) ? received.subarray(0, received.indexOf(0)).toString('latin1') : '';
      if (command === 'zVERSION') socket.end(`ClamAV 1.5.5/28210/${weekday} ${month} ${date} ${time} ${year}\0`);
      // Le dernier morceau, vide, termine le fichier.
      else if (command === 'zINSTREAM' && received.subarray(-4).equals(Buffer.alloc(4))) socket.end(`${verdict}\0`);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    host: '127.0.0.1',
    port: (server.address() as AddressInfo).port,
    stop: () => new Promise((resolve) => server.close(resolve)),
  };
}

/** Le vrai stockage, avec un antivirus qui laisse tout passer : pour un essai qui ne porte pas sur les fichiers. */
export async function startStorageOnly() {
  const [storage, antivirus] = await Promise.all([startStorage(), fakeAntivirus()]);
  const { endpoint, accessKey, secretKey } = storage;
  return {
    files: { ...settingsWith({ endpoint, accessKey, secretKey }, { host: antivirus.host, port: antivirus.port }), maxBytes: settings.files.maxMebibytes * 1024 * 1024 },
    stored: storage.stored,
    stop: () => Promise.all([storage.container.stop(), antivirus.stop()]),
  };
}

// ————— Fichiers fabriqués —————

const segment = (code: number, body: Buffer) => {
  const head = Buffer.from([0xff, code, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([head, body]);
};
/** Une vraie photo JPEG d'un point, avec le modèle d'un téléphone et une position dans son Exif. `mark` la rend unique ; `padding` l'alourdit, 65 000 octets au plus. */
export function photoOf(mark: string = randomBytes(8).toString('hex'), padding = 0): Buffer {
  const tiff = Buffer.alloc(74);
  tiff.write('II', 0, 'latin1');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(2, 8);
  tiff.writeUInt16LE(0x0110, 10);
  tiff.writeUInt16LE(2, 12);
  tiff.writeUInt32LE(12, 14);
  tiff.writeUInt32LE(40, 18);
  tiff.writeUInt16LE(0x8825, 22);
  tiff.writeUInt16LE(4, 24);
  tiff.writeUInt32LE(1, 26);
  tiff.writeUInt32LE(52, 30);
  tiff.write('PHONE-X 9000', 40, 'latin1');
  tiff.write('GPS-36.7538-3.0588', 54, 'latin1');
  const pixels = Buffer.from(
    '/9sAQwADAgIDAgIDAwMDBAMDBAUIBQUEBAUKBwcGCAwKDAwLCgsLDQ4SEA0OEQ4LCxAWEBETFBUVFQwPFxgWFBgSFBUU/8AACwgAAQABAQERAP/EABQAAQAAAAAAAAAAAAAAAAAAAAn/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAA/ACof/9k=',
    'base64',
  );
  // Une table inutilisée, propre à chaque photo : deux photos n'ont pas la même empreinte.
  const table = segment(0xdb, Buffer.concat([Buffer.from([3]), Buffer.alloc(64, 1).fill(Buffer.from(mark).map((one) => one || 1), 0, 16)]));
  return Buffer.concat([Buffer.from([0xff, 0xd8]), segment(0xe1, Buffer.concat([Buffer.from('Exif\0\0'), tiff])), segment(0xec, Buffer.alloc(padding)), table, pixels]);
}

function pdfOf(objects: string[], trailer = ''): Buffer {
  let text = '%PDF-1.4\n';
  const places = objects.map((object, index) => {
    const at = text.length;
    text += `${String(index + 1)} 0 obj\n${object}\nendobj\n`;
    return `${String(at).padStart(10, '0')} 00000 n \n`;
  });
  const table = text.length;
  const size = String(objects.length + 1);
  text += `xref\n0 ${size}\n0000000000 65535 f \n${places.join('')}trailer\n<< /Size ${size} /Root 1 0 R ${trailer}>>\nstartxref\n${String(table)}\n%%EOF\n`;
  return Buffer.from(text, 'latin1');
}
const page = (title: string) => [
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>',
  `<< /Title (${title}) >>`,
];
export const pdfWith = (title: string = randomBytes(8).toString('hex')) => pdfOf(page(title));
/** Un PDF piégé : il cache le fichier d'essai des antivirus, sans danger, écrit ici en deux morceaux. */
export function trappedPdf(): Buffer {
  const eicar = ['X5O!P%@AP[4\\PZX54(P^)7CC)7}$', 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'].join('');
  return pdfOf([...page('Facture'), `<< /Type /EmbeddedFile /Length ${String(eicar.length)} >>\nstream\n${eicar}\nendstream`]);
}
/** Un PDF chiffré : l'antivirus ne peut pas lire ce qu'il contient. */
export const protectedPdf = () => {
  const zeros = `<${'00'.repeat(32)}>`;
  return pdfOf([...page('Facture'), `<< /Filter /Standard /V 1 /R 2 /O ${zeros} /U ${zeros} /P -4 >>`], '/Encrypt 5 0 R /ID [<00> <00>] ');
};
