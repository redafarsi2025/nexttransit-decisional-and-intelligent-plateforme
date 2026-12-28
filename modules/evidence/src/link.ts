// Le lien signé de courte durée vers un fichier (§30.8). La signature lie le fichier, le client, la personne et la fin de
// validité : copié ailleurs, il ne sert à rien. Il ne remplace pas les droits : ils sont relus à l'ouverture.
import type { AttachmentId, TenantId, UserId } from '@nexttransit/domain';
import { createHmac, timingSafeEqual } from 'node:crypto';

export interface LinkHolder {
  tenantId: TenantId;
  userId: UserId;
}
/** 32 octets en base64url. */
export type LinkKey = Buffer & { readonly linkKey: unique symbol };
const keyBytes = 32;

export function linkKey(text: string): LinkKey {
  const key = Buffer.from(text, 'base64url');
  if (key.length !== keyBytes) throw new Error('FILE_LINK_KEY : 32 octets en base64url attendus');
  return key as LinkKey;
}

export function signLink(key: LinkKey, { tenantId, userId }: LinkHolder, id: AttachmentId, expires: number): string {
  return createHmac('sha256', key).update([tenantId, userId, id, String(expires)].join('\n')).digest('base64url');
}

/** `now` en secondes depuis 1970. */
export function isLinkValid(key: LinkKey, holder: LinkHolder, id: AttachmentId, link: { expires: number; signature: string }, now: number): boolean {
  const expected = Buffer.from(signLink(key, holder, id, link.expires));
  const received = Buffer.from(link.signature);
  return received.length === expected.length && timingSafeEqual(received, expected) && link.expires > now;
}
