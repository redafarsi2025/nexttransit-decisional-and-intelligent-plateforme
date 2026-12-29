// Le relais du serveur d'essai (infra/trial/Caddyfile) : la connexion d'abord, l'inscription fermée. Derrière lui, un
// faux site dit ce qu'il a reçu.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { root } from '../tools/database.ts';

const read = (name: string) => readFileSync(join(root, 'infra/trial', name), 'utf8');
let relay: StartedTestContainer | undefined;
let url = '';

beforeAll(async () => {
  const image = /image: (caddy@sha256:[0-9a-f]{64})/.exec(read('compose.yaml'))?.[1];
  if (!image) throw new Error('Image du relais introuvable');
  const site = `\nhttp://:3100 {\n\trespond "site {method} {uri} | {header.X-Forwarded-For}"\n}\n`;
  relay = await new GenericContainer(image)
    .withEnvironment({ TRIAL_SITE_ORIGIN: 'http://:8080' })
    .withCopyContentToContainer([{ content: `${read('Caddyfile')}${site}`, target: '/etc/caddy/Caddyfile' }])
    .withExposedPorts(8080)
    .withWaitStrategy(Wait.forListeningPorts())
    .start();
  url = `http://${relay.getHost()}:${String(relay.getMappedPort(8080))}`;
});
afterAll(async () => {
  await relay?.stop();
});

const ask = (path: string, init: RequestInit = {}) => fetch(`${url}${path}`, { redirect: 'manual', ...init });

describe("relais du serveur d'essai", () => {
  it.each([
    ['/', '/fr/login'],
    ['/fr', '/fr/login'],
    ['/ar/', '/ar/login'],
    ['/en', '/en/login'],
  ])('%s mène à la connexion, sans demander de mot de passe', async (path, target) => {
    const response = await ask(path);
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(target);
    expect(response.headers.has('www-authenticate')).toBe(false);
  });

  it.each(['/fr/login', '/ar/invitation', '/fr/assets/new', '/api/session/open', '/api/invitations/accept', '/sw.js'])(
    '%s arrive au site tel quel, et ne se référence pas',
    async (path) => {
      const response = await ask(path);
      expect(response.status).toBe(200);
      expect(await response.text()).toContain(`site GET ${path} |`);
      expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      expect(response.headers.get('strict-transport-security')).toBe('max-age=86400');
      expect(response.headers.has('server')).toBe(false);
    },
  );

  it.each([
    '/api/signup/request',
    '/api/signup/complete',
    '/api/recovery/request',
    '/api/recovery/complete',
    // Les mêmes, écrites autrement.
    '/api//signup/request',
    '/API/Signup/request',
    '/api/%73ignup/request',
    '/api/signup/request/',
    '//api/recovery/request',
  ])("%s est refusée avant l'application", async (path) => {
    const response = await ask(path, { method: 'POST', body: '{"email":"personne@exemple.invalid"}' });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'access_denied' });
  });

  it.each(['/fr/signup', '/ar/signup', '/en/recovery', '/fr/recovery/'])('la page %s dit qu’elle est fermée', async (path) => {
    const response = await ask(path);
    expect(response.status).toBe(403);
    const page = await response.text();
    expect(page).toMatch(/fermés[\s\S]*مغلقان[\s\S]*closed/);
    for (const locale of ['fr', 'ar', 'en']) expect(page).toContain(`href="/${locale}/login"`);
  });

  it("l'adresse inventée par le visiteur n'atteint pas le site", async () => {
    const response = await ask('/fr/login', { headers: { 'x-forwarded-for': '203.0.113.9' } });
    const seen = await response.text();
    expect(seen).toMatch(/\| [\d.:a-f]+$/);
    expect(seen).not.toContain('203.0.113.9');
  });
});
