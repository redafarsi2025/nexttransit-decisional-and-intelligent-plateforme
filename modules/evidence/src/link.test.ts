// Le lien signé et la version de l'antivirus, sans réseau : chaque partie changée rend le lien faux.
import type { AttachmentId, TenantId, UserId } from '@nexttransit/domain';
import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { readVersion } from './antivirus.js';
import { isLinkValid, linkKey, signLink } from './link.js';

describe('lien signé', () => {
  const key = linkKey(randomBytes(32).toString('base64url'));
  const holder = { tenantId: randomUUID() as TenantId, userId: randomUUID() as UserId };
  const id = randomUUID() as AttachmentId;
  const link = { expires: 1000, signature: signLink(key, holder, id, 1000) };

  it('vaut jusqu’à sa fin, pour ce fichier, ce client et cette personne', () => {
    expect(isLinkValid(key, holder, id, link, 999)).toBe(true);
    expect(isLinkValid(key, holder, id, link, 1000)).toBe(false);
    expect(isLinkValid(key, holder, randomUUID() as AttachmentId, link, 1)).toBe(false);
    expect(isLinkValid(key, { ...holder, tenantId: randomUUID() as TenantId }, id, link, 1)).toBe(false);
    expect(isLinkValid(key, { ...holder, userId: randomUUID() as UserId }, id, link, 1)).toBe(false);
    expect(isLinkValid(key, holder, id, { ...link, expires: 2000 }, 1)).toBe(false);
    expect(isLinkValid(key, holder, id, { ...link, signature: link.signature.slice(1) }, 1)).toBe(false);
    expect(isLinkValid(linkKey(randomBytes(32).toString('base64url')), holder, id, link, 1)).toBe(false);
  });

  it('refuse une clé trop courte', () => {
    expect(() => linkKey(randomBytes(16).toString('base64url'))).toThrow('FILE_LINK_KEY');
  });
});

describe('version de l’antivirus', () => {
  it('lit le moteur, les signatures et leur date en UTC', () => {
    expect(readVersion('ClamAV 1.5.5/28210/Sun Dec 13 06:26:32 2026')).toEqual({
      scannedWith: 'ClamAV 1.5.5/28210',
      signedAt: new Date('2026-12-13T06:26:32Z'),
    });
  });
  it('ne devine rien : sans signatures ou sans date, aucune version', () => {
    for (const answer of ['', 'ClamAV 1.5.5', 'ClamAV 1.5.5/28210', 'ClamAV 1.5.5/28210/hier', 'Autre 1/2/Sun Dec 13 06:26:32 2026']) {
      expect(readVersion(answer), answer).toBeNull();
    }
  });
});
