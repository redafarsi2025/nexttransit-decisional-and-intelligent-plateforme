// Calculs du second facteur, sans base : codes, base32, chiffrement et codes de secours.
import { randomBytes } from 'node:crypto';
import type { UserId } from '@nexttransit/domain';
import { describe, expect, it } from 'vitest';
import { secondFactor } from './assumptions.js';
import { fromBase32, hotp, matchCode, newRecoveryCodes, secondFactorKey, stepAt, toBase32 } from './second-factor.js';

// Annexe B de la RFC 6238 : secret ASCII « 12345678901234567890 », HMAC-SHA1, codes à 8 chiffres.
const rfcSecret = Buffer.from('12345678901234567890');
const rfcVectors: [seconds: number, code: string][] = [
  [59, '94287082'],
  [1_111_111_109, '07081804'],
  [1_111_111_111, '14050471'],
  [1_234_567_890, '89005924'],
  [2_000_000_000, '69279037'],
  [20_000_000_000, '65353130'],
];
const someone = '0190c0de-0000-7000-8000-000000000001' as UserId;
const other = '0190c0de-0000-7000-8000-000000000002' as UserId;
const newKey = () => secondFactorKey(randomBytes(32).toString('base64url'));

describe('codes TOTP', () => {
  it.each(rfcVectors)('à %i s, le code de la RFC 6238 est %s', (seconds, code) => {
    expect(hotp(rfcSecret, stepAt(seconds * 1000), 8)).toBe(code);
  });

  it('accepte la période courante et ses voisines, pas au-delà, et rend la période du code', () => {
    const now = 1_700_000_000_000;
    const step = stepAt(now);
    const codeAt = (offset: number) => hotp(rfcSecret, step + offset);
    expect(secondFactor.window).toBe(1); // une période de chaque côté, pas plus
    for (let offset = -secondFactor.window; offset <= secondFactor.window; offset++) {
      expect(matchCode(rfcSecret, codeAt(offset), now)).toBe(step + offset);
    }
    expect(matchCode(rfcSecret, codeAt(secondFactor.window + 1), now)).toBeNull();
    expect(matchCode(rfcSecret, codeAt(-secondFactor.window - 1), now)).toBeNull();
  });

  it("refuse un code d'un autre secret, mal formé ou trop long", () => {
    const now = Date.now();
    const code = hotp(rfcSecret, stepAt(now));
    expect(matchCode(randomBytes(20), code, now)).toBeNull();
    for (const typed of ['', '12345', '1234567', `${code} `, 'abcdef', `${code}0`]) {
      expect(matchCode(rfcSecret, typed, now), typed).toBeNull();
    }
  });
});

describe('base32', () => {
  it('suit la RFC 4648 et revient au même', () => {
    expect(toBase32(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
    const bytes = randomBytes(20);
    expect(toBase32(bytes)).toMatch(/^[A-Z2-7]{32}$/);
    expect(fromBase32(toBase32(bytes))).toEqual(bytes);
    expect(fromBase32('abc')).toBeNull();
  });
});

describe('chiffrement du secret', () => {
  it("s'ouvre avec la même clé pour la même personne, et seulement ainsi", () => {
    const [key, secret] = [newKey(), randomBytes(20)];
    const sealed = key.seal(someone, secret);
    expect(sealed.includes(secret)).toBe(false);
    expect(key.open(someone, sealed)).toEqual(secret);
    expect(key.open(other, sealed)).toBeNull();
    expect(newKey().open(someone, sealed)).toBeNull();
    const altered = Buffer.from(sealed);
    altered[altered.length - 1] = (altered[altered.length - 1] ?? 0) ^ 1;
    expect(key.open(someone, altered)).toBeNull();
    expect(key.open(someone, Buffer.from([2, ...sealed.subarray(1)]))).toBeNull();
  });

  it('chaque chiffrement est différent, et tient dans la taille admise par la base', () => {
    const [key, secret] = [newKey(), randomBytes(secondFactor.secretBytes)];
    const [first, second] = [key.seal(someone, secret), key.seal(someone, secret)];
    expect(first.equals(second)).toBe(false);
    expect(first.length).toBeGreaterThanOrEqual(49);
    expect(first.length).toBeLessThanOrEqual(128);
  });

  it.each(['', 'trop-court', randomBytes(31).toString('base64url'), randomBytes(32).toString('base64')])(
    'refuse une clé qui ne fait pas 32 octets en base64url : %j',
    (encoded) => {
      expect(() => secondFactorKey(encoded)).toThrow('SECOND_FACTOR_KEY');
    },
  );
});

describe('codes de secours', () => {
  it('dix codes de 80 bits, tous différents, lisibles par groupes de quatre', () => {
    const codes = newRecoveryCodes();
    expect(codes).toHaveLength(secondFactor.recoveryCodes);
    expect(new Set(codes).size).toBe(codes.length);
    for (const code of codes) expect(code).toMatch(/^[A-Z2-7]{4}(-[A-Z2-7]{4}){3}$/);
  });
});
