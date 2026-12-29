// La version construite démarre vraiment : API, site dans les trois langues, worker.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { get } from 'node:http';
import { createServer, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { imageOf, root } from '../tools/database.ts';

async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}

const children: ChildProcess[] = [];

/** Les bases ne s'ouvrent qu'à la première requête : ces essais n'en font aucune. */
const settings = {
  DATABASE_URL_APP: 'postgresql://127.0.0.1:1/absente',
  DATABASE_URL_AUTH: 'postgresql://127.0.0.1:1/absente',
  DATABASE_URL_WORKER: 'postgresql://127.0.0.1:1/absente',
  VALKEY_URL: 'redis://127.0.0.1:1',
  API_HOST: '127.0.0.1',
  API_PORT: '1',
  WEB_ORIGIN: 'http://127.0.0.1:3100',
  SECOND_FACTOR_KEY: randomBytes(32).toString('base64url'),
  IMPORT_MAX_BYTES: '1048576',
  IMPORT_MAX_ROWS: '1000',
  FILES_URL: 'http://127.0.0.1:1',
  FILES_ACCESS_KEY: 'essai',
  FILES_SECRET_KEY: randomBytes(12).toString('hex'),
  ANTIVIRUS_ADDRESS: '127.0.0.1:1',
  FILE_LINK_KEY: randomBytes(32).toString('base64url'),
};

/** Lance un programme Node et attend le texte qui annonce qu'il est prêt. */
async function start(folder: string, args: string[], env: Record<string, string>, ready: string) {
  const child = spawn(process.execPath, args, {
    cwd: join(root, folder),
    env: { ...process.env, NODE_ENV: 'production', ...env },
  });
  children.push(child);
  let output = '';
  await new Promise<void>((resolve, reject) => {
    const read = (chunk: Buffer) => {
      output += chunk.toString();
      if (output.includes(ready)) resolve();
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.once('exit', (code) => {
      reject(new Error(`Arrêt avant d'être prêt (code ${String(code)}) :\n${output}`));
    });
  });
  return { child, output: () => output };
}

afterAll(() => {
  for (const child of children) {
    const { pid, exitCode } = child;
    if (exitCode !== null || pid === undefined) continue;
    // « next dev » lance un second processus, que Windows ne ferme pas avec le premier.
    if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(pid), '/t', '/f']);
    else child.kill();
  }
});

describe('API', () => {
  it('répond sur /health', async () => {
    const port = await freePort();
    await start('apps/api', ['dist/main.js'], { ...settings, API_PORT: String(port) }, 'API prête');
    const response = await fetch(`http://127.0.0.1:${String(port)}/health`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
  });
});

describe('réglages', () => {
  it.each([
    ['apps/api', 'DATABASE_URL_APP'],
    ['apps/api', 'DATABASE_URL_AUTH'],
    ['apps/api', 'VALKEY_URL'],
    ['apps/api', 'WEB_ORIGIN'],
    ['apps/api', 'API_HOST'],
    ['apps/api', 'API_PORT'],
    ['apps/api', 'SECOND_FACTOR_KEY'],
    ['apps/api', 'IMPORT_MAX_BYTES'],
    ['apps/api', 'IMPORT_MAX_ROWS'],
    ['apps/api', 'FILES_URL'],
    ['apps/api', 'FILES_ACCESS_KEY'],
    ['apps/api', 'FILES_SECRET_KEY'],
    ['apps/api', 'ANTIVIRUS_ADDRESS'],
    ['apps/api', 'FILE_LINK_KEY'],
    ['apps/workers', 'DATABASE_URL_WORKER'],
    ['apps/workers', 'DATABASE_URL_AUTH'],
    ['apps/workers', 'VALKEY_URL'],
    ['apps/workers', 'WEB_ORIGIN'],
  ])('%s refuse de démarrer sans %s', async (folder, name) => {
    const env = { ...settings, API_PORT: String(await freePort()), [name]: '' };
    await expect(start(folder, ['dist/main.js'], env, 'prêt')).rejects.toThrow(`${name} est absente`);
  });
});

it.each(['SECOND_FACTOR_KEY', 'FILE_LINK_KEY'])("l'API refuse de démarrer avec une clé mal formée : %s", async (name) => {
  const env = { ...settings, API_PORT: String(await freePort()), [name]: randomBytes(16).toString('base64url') };
  await expect(start('apps/api', ['dist/main.js'], env, 'prêt')).rejects.toThrow(name);
});

it.each(['0', '-5', '1.5', 'beaucoup'])("l'API refuse de démarrer avec une limite d'import « %s »", async (value) => {
  const env = { ...settings, API_PORT: String(await freePort()), IMPORT_MAX_ROWS: value };
  await expect(start('apps/api', ['dist/main.js'], env, 'prêt')).rejects.toThrow('IMPORT_MAX_ROWS doit être un entier positif');
});

it.each(['0', 'trois', '3101.5'])("l'API refuse de démarrer sur le port « %s »", async (value) => {
  await expect(start('apps/api', ['dist/main.js'], { ...settings, API_PORT: value }, 'prêt')).rejects.toThrow('API_PORT doit être un entier positif');
});

it.each(['apps/api', 'apps/workers'])('%s refuse de démarrer sans ses réglages de la plateforme', async (folder) => {
  const env = { ...settings, API_PORT: String(await freePort()), PLATFORM_SETTINGS_FILE: join(root, 'absent.json') };
  await expect(start(folder, ['dist/main.js'], env, 'prêt')).rejects.toThrow('Réglages de la plateforme illisibles');
});

describe('site', () => {
  let url = '';
  beforeAll(async () => {
    const port = await freePort();
    url = `http://127.0.0.1:${String(port)}`;
    const next = ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', String(port)];
    await start('apps/web', next, { NEXT_TELEMETRY_DISABLED: '1' }, 'Ready');
  });

  it.each([
    ['fr', 'ltr', 'Langues'],
    ['ar', 'rtl', 'اللغات'],
    ['en', 'ltr', 'Languages'],
  ])('/%s s’affiche dans sa langue et son sens de lecture', async (locale, direction, label) => {
    const response = await fetch(`${url}/${locale}`);
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(html).toContain(`<html lang="${locale}" dir="${direction}"`);
    expect(html).toContain('<h1>NextTransit Decision Intelligence</h1>');
    expect(html).toContain(`aria-label="${label}"`);
  });

  it('« / » mène au français, même pour un navigateur en anglais', async () => {
    const headers = { 'accept-language': 'en' };
    const response = await fetch(url, { redirect: 'manual', headers });
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toMatch(/\/fr$/);
  });

  /** Demande une page sous une autre adresse : node:http laisse choisir l'en-tête Host. */
  const visit = (path: string, host: string) =>
    new Promise<{ status: number | undefined; location: string | undefined }>((resolve, reject) => {
      get(`${url}${path}`, { headers: { host } }, (response) => {
        response.resume();
        resolve({ status: response.statusCode, location: response.headers.location });
      }).once('error', reject);
    });

  it.each(['/', '/fr', '/ar/signup?a=1&b=%C3%A9'])(
    'localhost%s mène à la même page sur 127.0.0.1, seule adresse que l’API accepte',
    async (path) => {
      const answer = await visit(path, 'localhost:3100');
      expect(answer).toEqual({ status: 307, location: `http://127.0.0.1:3100${path}` });
    },
  );

  it.each(['127.0.0.1:3100', 'localhost:3100.exemple.dz', 'app.exemple.dz'])(
    'l’adresse %s n’est pas redirigée',
    async (host) => {
      expect(await visit('/fr', host)).toEqual({ status: 200, location: undefined });
    },
  );

  describe('politique de contenu', () => {
    const policyOf = (response: Response) => response.headers.get('content-security-policy') ?? '';
    const nonceOf = (response: Response) => /script-src [^;]*'nonce-([\w+/=]+)'/.exec(policyOf(response))?.[1] ?? '';
    // Écrites en entier : une règle retirée ou élargie se voit ici.
    const files =
      "default-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-src 'none'; frame-ancestors 'none'";
    const page = `${files}; script-src 'self' 'nonce-CODE' 'strict-dynamic'; style-src 'self' 'nonce-CODE'; img-src 'self' blob: data:; worker-src 'self'`;

    it.each(['/fr', '/ar/login', '/en/map', '/fr/field', '/ar/inconnue'])('%s n’exécute que les scripts de sa réponse', async (path) => {
      const [first, second] = [await fetch(`${url}${path}`), await fetch(`${url}${path}`)];
      const nonce = nonceOf(first);
      expect(nonce.length).toBeGreaterThan(20);
      expect(nonceOf(second)).not.toBe(nonce);
      const scripts = (await first.text()).match(/<script[^>]*>/g) ?? [];
      expect(scripts.length).toBeGreaterThan(0);
      expect(scripts.filter((script) => !script.includes(`nonce="${nonce}"`))).toEqual([]);
      expect(policyOf(first).replaceAll(nonce, 'CODE')).toBe(page);
    });

    it('un code choisi par le visiteur n’entre pas dans la page', async () => {
      const headers = { 'content-security-policy': "script-src 'nonce-visiteur1234'", 'x-nonce': 'visiteur1234' };
      const response = await fetch(`${url}/fr/login`, { headers });
      expect(policyOf(response)).not.toContain('visiteur1234');
      expect(await response.text()).not.toContain('visiteur1234');
    });

    // Un point dans l'adresse saute src/proxy.ts : la page s'affiche sans aucun script, plutôt que sans politique.
    it.each(['/sw.js', '/icon.svg', '/manifest.webmanifest', '/absent.txt', '/fr/assets/a.b'])('%s a la politique des fichiers', async (path) => {
      expect(policyOf(await fetch(`${url}${path}`))).toBe(files);
    });

    it.each(['/fr/login', '/sw.js', '/absent.txt'])('%s ne se montre pas dans un autre site et ne lui dit pas son adresse', async (path) => {
      const { headers } = await fetch(`${url}${path}`);
      expect(headers.get('x-frame-options')).toBe('DENY');
      expect(headers.get('x-content-type-options')).toBe('nosniff');
      expect(headers.get('referrer-policy')).toBe('same-origin');
      expect(headers.get('cross-origin-opener-policy')).toBe('same-origin');
      expect(headers.get('permissions-policy')).toContain('geolocation=()');
    });
  });

  it('une adresse inconnue donne une page 404 traduite', async () => {
    const response = await fetch(`${url}/ar/inconnue`);
    expect(response.status).toBe(404);
    expect(await response.text()).toContain('الصفحة غير موجودة');
  });
});

describe('site en développement', () => {
  it('n’écrit aucun fichier de consignes pour agents', async () => {
    const files = ['AGENTS.md', 'CLAUDE.md'].map((name) => join(root, 'apps/web', name));
    expect(files.filter((file) => existsSync(file))).toEqual([]);
    const port = String(await freePort());
    const next = ['node_modules/next/dist/bin/next', 'dev', '-H', '127.0.0.1', '-p', port];
    const env = { NODE_ENV: 'development', NEXT_TELEMETRY_DISABLED: '1' };
    await start('apps/web', next, env, 'Ready');
    // Next.js écrit ces fichiers avant de répondre à la première demande.
    expect((await fetch(`http://127.0.0.1:${port}/fr`)).status).toBe(200);
    expect(files.filter((file) => existsSync(file))).toEqual([]);
  });
});

describe('worker', () => {
  const password = randomBytes(12).toString('hex');
  let valkey: StartedTestContainer;
  const address = (secret: string) =>
    `redis://:${secret}@127.0.0.1:${String(valkey.getMappedPort(6379))}`;
  const connections = async () =>
    (await valkey.exec(['valkey-cli', '--no-auth-warning', '-a', password, 'CLIENT', 'LIST'])).output;

  beforeAll(async () => {
    valkey = await new GenericContainer(imageOf('valkey/valkey'))
      .withCommand(['valkey-server', '--requirepass', password])
      .withExposedPorts(6379)
      .withWaitStrategy(Wait.forLogMessage('Ready to accept connections'))
      .start();
  });
  afterAll(async () => {
    await valkey.stop();
  });

  it("se connecte, puis s'arrête proprement au signal", async () => {
    // Windows ne sait pas envoyer SIGTERM à un autre processus : le signal est émis dans le worker lui-même.
    const signal =
      "data:text/javascript,process.stdin.once('data',()=>{process.stdin.destroy();process.emit('SIGTERM')})";
    const { child, output } = await start(
      'apps/workers',
      ['--import', signal, 'dist/main.js'],
      { ...settings, VALKEY_URL: address(password) },
      'Worker prêt',
    );
    expect(await connections()).toContain('name=nexttransit-workers');
    const exit = once(child, 'exit');
    child.stdin.write('stop');
    expect(await exit).toEqual([0, null]);
    expect(output()).toContain('Worker arrêté proprement');
    expect(await connections()).not.toContain('name=nexttransit-workers');
  });

  it('refuse de démarrer avec un mauvais mot de passe', async () => {
    await expect(
      start('apps/workers', ['dist/main.js'], { ...settings, VALKEY_URL: address('faux') }, 'Worker prêt'),
    ).rejects.toThrow('Connexion à Valkey impossible');
  });
});
