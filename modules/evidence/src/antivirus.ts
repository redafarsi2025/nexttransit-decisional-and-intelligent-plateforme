// L'antivirus ClamAV, joint par le réseau du serveur (protocole de clamd : INSTREAM et VERSION). Il répond « sain » avec
// des signatures assez récentes, ou le fichier n'est pas gardé : une panne ne laisse jamais passer un fichier.
import { connect } from 'node:net';
import { FilesUnavailable } from './caller.js';

export interface AntivirusSettings {
  host: string;
  port: number;
  timeoutSeconds: number;
  /** Âge au-delà duquel les signatures ne suffisent plus. */
  signatureMaxDays: number;
}
export interface Verdict {
  /** `PROTECTED` : un document chiffré ou trop imbriqué, que l'antivirus ne peut pas lire en entier. */
  found: 'NOTHING' | 'MALWARE' | 'PROTECTED';
  /** Le moteur et ses signatures, « ClamAV 1.5.5/28210 ». */
  scannedWith: string;
}

/** Envoie une commande et rend la réponse entière. Le caractère nul la termine, comme le demande « z ». */
function ask({ host, port, timeoutSeconds }: AntivirusSettings, command: string, body: Buffer[] = []): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host, port });
    const chunks: Buffer[] = [];
    const failed = (cause: Error) => {
      socket.destroy();
      reject(new FilesUnavailable('Antivirus injoignable', { cause }));
    };
    // Une durée totale : une réponse qui n'arrive qu'au compte-gouttes ne la repousse pas.
    const timer = setTimeout(() => {
      failed(new Error('délai dépassé'));
    }, timeoutSeconds * 1000);
    socket.on('error', failed);
    socket.on('data', (chunk: Buffer) => chunks.push(chunk));
    socket.on('close', () => {
      clearTimeout(timer);
      resolve(Buffer.concat(chunks).toString('utf8').replace(/\0.*$/s, '').trim());
    });
    socket.write(`z${command}\0`);
    for (const part of body) socket.write(part);
  });
}

const dayLength = 86_400_000;

/** « ClamAV 1.5.5/28210/Sun Dec 13 06:26:32 2026 » : le moteur, ses signatures, et leur date en UTC. */
export function readVersion(answer: string): { scannedWith: string; signedAt: Date } | null {
  const [engine, signatures, date] = answer.split('/');
  const signedAt = new Date(`${date ?? ''} UTC`);
  if (!engine?.startsWith('ClamAV ') || !signatures || Number.isNaN(signedAt.getTime())) return null;
  return { scannedWith: `${engine}/${signatures}`, signedAt };
}

/** Prêt : il répond, et ses signatures sont assez récentes. */
export async function checkAntivirus(settings: AntivirusSettings): Promise<{ scannedWith: string }> {
  const version = readVersion(await ask(settings, 'VERSION'));
  if (!version) throw new FilesUnavailable('Version de l’antivirus illisible');
  if (Date.now() - version.signedAt.getTime() > settings.signatureMaxDays * dayLength) {
    throw new FilesUnavailable('Signatures de l’antivirus trop anciennes');
  }
  return version;
}

export async function scan(settings: AntivirusSettings, bytes: Buffer): Promise<Verdict> {
  const { scannedWith } = await checkAntivirus(settings);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(bytes.length);
  const answer = await ask(settings, 'INSTREAM', [length, bytes, Buffer.alloc(4)]);
  if (answer === 'stream: OK') return { found: 'NOTHING', scannedWith };
  if (!/^stream: .+ FOUND$/.test(answer)) throw new FilesUnavailable('Réponse inattendue de l’antivirus');
  return { found: /^stream: Heuristics\.(?:Encrypted|Limits)\./.test(answer) ? 'PROTECTED' : 'MALWARE', scannedWith };
}
