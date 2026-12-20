// Limites de tentatives, comptées dans Valkey. Valkey en panne : la route refuse, elle ne s'ouvre pas.
import { createHash } from 'node:crypto';
import { isIPv4 } from 'node:net';
import type { Redis } from 'ioredis';
import { Refusal } from './refusal.js';

interface Quota {
  seconds: number;
  /** Par réseau, toutes adresses confondues. */
  network?: number;
  /** Par adresse depuis un même réseau. */
  pair?: number;
  /** Par adresse depuis tous les réseaux. Bien au-dessus de `pair` : un seul réseau ne peut pas l'épuiser. */
  subject?: number;
}

/** HYPOTHÈSES, à confirmer par Redha. Beaucoup de personnes partagent parfois une seule adresse IP. */
export const quotas = {
  login: { seconds: 900, pair: 10, network: 300, subject: 100 },
  signup: { seconds: 3600, pair: 3, network: 100, subject: 10 },
  recovery: { seconds: 3600, pair: 3, network: 100, subject: 10 },
  token: { seconds: 900, network: 60 },
  password: { seconds: 900, subject: 10 },
  invitation: { seconds: 3600, subject: 100 },
} satisfies Record<string, Quota>;

/** Une personne reçoit souvent un bloc IPv6 entier : il compte pour un seul réseau. */
export function networkOf(ip: string): string {
  const address = ip.replace(/^::ffff:(?=\d+\.)/i, '');
  if (isIPv4(address)) return address;
  const [start = '', end] = address.split('::');
  const [left, right] = [start, end ?? ''].map((part) => (part === '' ? [] : part.split(':'))) as [
    string[],
    string[],
  ];
  const zeros = Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0');
  return [...left, ...zeros, ...right].slice(0, 3).join(':');
}

export class Limits {
  constructor(private readonly valkey: Redis) {}

  /**
   * Compte une tentative et refuse au-delà de la limite. Rend de quoi l'effacer si elle réussit.
   * `subject` : l'adresse, la personne ou le client visé.
   */
  async spend(name: keyof typeof quotas, ip: string, subject = ''): Promise<() => Promise<void>> {
    const quota: Quota = quotas[name];
    const network = networkOf(ip);
    // Une adresse e-mail n'est pas écrite dans Valkey, seulement son empreinte.
    const who = createHash('sha256').update(subject.toLowerCase()).digest('base64url');
    // Du plus étroit au plus large : une tentative refusée pour ce réseau ne compte pas contre l'adresse.
    const counters: [key: string, limit: number | undefined][] = [
      [`limit:${name}:pair:${who}:${network}`, quota.pair],
      [`limit:${name}:network:${network}`, quota.network],
      [`limit:${name}:subject:${who}`, quota.subject],
    ];
    const spent: string[] = [];
    for (const [key, limit] of counters) {
      if (limit === undefined) continue;
      if ((await this.#add(key, quota.seconds, 1)) > limit) throw new Refusal(429, 'too_many_requests');
      spent.push(key);
    }
    return async () => {
      for (const key of spent) await this.#add(key, quota.seconds, -1);
    };
  }

  /** L'échéance est posée avec la première tentative, dans la même transaction, et n'est pas repoussée. */
  async #add(key: string, seconds: number, count: 1 | -1): Promise<number> {
    try {
      const replies = await this.valkey.multi().set(key, 0, 'EX', seconds, 'NX').incrby(key, count).exec();
      const [error, total] = replies?.[1] ?? [];
      if (error || typeof total !== 'number') throw new Error('Réponse inattendue');
      return total;
    } catch {
      throw new Refusal(503, 'unavailable');
    }
  }
}
