import { FastifyAdapter } from '@nestjs/platform-fastify';
import { describe, expect, it } from 'vitest';
import { parseTrustProxy } from './config.js';

async function observedIp(trustProxy: string[] | false, remoteAddress: string, forwardedFor?: string): Promise<string> {
  const adapter = new FastifyAdapter({ trustProxy });
  const fastify = adapter.getInstance();
  fastify.get('/ip', (request) => ({ ip: request.ip }));
  const response = await fastify.inject({
    method: 'GET',
    url: '/ip',
    remoteAddress,
    headers: forwardedFor === undefined ? {} : { 'x-forwarded-for': forwardedFor },
  });
  await fastify.close();
  expect(response.statusCode).toBe(200);
  return (JSON.parse(response.body) as { ip: string }).ip;
}

describe('TRUST_PROXY (S-01)', () => {
  it('désactive trustProxy par défaut quand la variable est absente ou vide', () => {
    expect(parseTrustProxy(undefined)).toBe(false);
    expect(parseTrustProxy('')).toBe(false);
    expect(parseTrustProxy('   ')).toBe(false);
  });

  it('accepte une liste explicite d’adresses IP ou de blocs CIDR valides', () => {
    expect(parseTrustProxy('127.0.0.1')).toEqual(['127.0.0.1']);
    expect(parseTrustProxy('127.0.0.1, ::1, 10.0.0.0/8, fd00::/8')).toEqual([
      '127.0.0.1',
      '::1',
      '10.0.0.0/8',
      'fd00::/8',
    ]);
  });

  it.each(['true', 'false', '*', '0.0.0.0/0', '::/0', '127.0.0.1/33', '::1/129', '127.0.0.1,', 'proxy.local'])(
    'refuse la valeur dangereuse ou invalide « %s »',
    (value) => {
      expect(() => parseTrustProxy(value)).toThrow('TRUST_PROXY invalide');
    },
  );

  it('ignore X-Forwarded-For quand trustProxy est désactivé', async () => {
    expect(await observedIp(false, '203.0.113.5', '198.51.100.10')).toBe('203.0.113.5');
  });

  it('lit l’adresse réelle derrière un relais de confiance et ignore une adresse inventée devant la sienne', async () => {
    const trusted = parseTrustProxy('127.0.0.1');
    expect(await observedIp(trusted, '127.0.0.1', '198.51.100.10')).toBe('198.51.100.10');
    expect(await observedIp(trusted, '127.0.0.1', '203.0.113.9, 198.51.100.10')).toBe('198.51.100.10');
  });

  it('croit un relais qui recopie l’en-tête sans y ajouter l’adresse : il ne doit pas être nommé', async () => {
    // Le serveur Next (« /api ») fait cela : seul un relais placé devant, qui écrit lui-même l'adresse, protège.
    expect(await observedIp(parseTrustProxy('127.0.0.1'), '127.0.0.1', '203.0.113.9')).toBe('203.0.113.9');
  });

  it('ignore X-Forwarded-For quand la connexion directe ne vient pas d’un relais de confiance', async () => {
    const trusted = parseTrustProxy('127.0.0.1');
    expect(await observedIp(trusted, '203.0.113.5', '198.51.100.10')).toBe('203.0.113.5');
  });
});
