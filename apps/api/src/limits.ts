// Limites de tentatives, comptées dans Valkey. Valkey en panne : la route refuse, elle ne s'ouvre pas.
import { createHash } from 'node:crypto';
import { isIPv4 } from 'node:net';
import { quotas as accountQuotas, type Quota } from '@nexttransit/identity';
import { settings } from '@nexttransit/settings';
import type { Redis } from 'ioredis';
import { Refusal } from './refusal.js';

/** Les limites elles-mêmes sont des hypothèses, avec les durées des comptes. */
export const quotas = { ...accountQuotas, upload: settings.files.upload, uploadPart: settings.field.parts } satisfies Record<string, Quota>;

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
   * `subject` : l'adresse ou la personne visée.
   */
  async spend(name: keyof typeof quotas, ip: string, subject = ''): Promise<() => Promise<void>> {
    const quota: Quota = quotas[name];
    const network = networkOf(ip);
    const who = this.#fingerprint(subject);
    // Du plus étroit au plus large : une tentative refusée pour ce réseau ne compte pas contre l'adresse.
    const counters: [key: string, limit: number | undefined][] = [
      [`limit:${name}:pair:${who}:${network}`, quota.pair],
      [`limit:${name}:network:${network}`, quota.network],
      [`limit:${name}:subject:${who}`, quota.subject],
    ];
    const spent: string[] = [];
    for (const [key, limit] of counters) {
      if (limit === undefined) continue;
      if ((await this.#add(key, quota.minutes * 60, 1)) > limit) throw new Refusal(429, 'too_many_requests');
      spent.push(key);
    }
    return async () => {
      for (const key of spent) await this.#add(key, quota.minutes * 60, -1);
    };
  }

  /**
   * Compte un e-mail vers cette adresse et dit s'il peut partir. Au-delà de la limite, la demande répond
   * pareil : personne ne peut fermer la route à une autre personne, ni inonder sa boîte.
   */
  async allowMail(name: 'signup' | 'recovery', email: string): Promise<boolean> {
    const quota: Quota = quotas[name];
    if (quota.mailbox === undefined) return true;
    const key = `limit:${name}:mailbox:${this.#fingerprint(email)}`;
    return (await this.#add(key, quota.minutes * 60, 1)) <= quota.mailbox;
  }

  /** Une adresse e-mail n'est pas écrite dans Valkey, seulement son empreinte. */
  #fingerprint(subject: string): string {
    return createHash('sha256').update(subject.toLowerCase()).digest('base64url');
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
