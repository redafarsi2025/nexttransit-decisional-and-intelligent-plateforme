// L'identifiant d'une saisie (§9.6) : créé par l'écran ou par le téléphone, le même à chaque nouvel essai. Sans lui, la
// demande passe comme avant. Une saisie gardée sur un téléphone donne aussi son appareil, ses heures et son auteur.
import { alreadyReceivedHeader, entryHeaders, entryKey, heldEntry } from '@nexttransit/contracts';
import type { Entry } from '@nexttransit/sync';
import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { HttpReply, HttpRequest } from './access.guard.js';
import { Refusal } from './refusal.js';

export interface SentEntry extends Entry {
  /** Dit à l'appareil que cette saisie était déjà reçue. */
  tellAlreadyReceived: () => void;
}

/** La saisie que porte la demande ; `null` : la demande n'en dit rien. */
export const CurrentEntry = createParamDecorator((_data: unknown, context: ExecutionContext): SentEntry | null => {
  const http = context.switchToHttp();
  const { headers } = http.getRequest<HttpRequest>();
  const { key, ...held } = entryHeaders;
  const given = Object.fromEntries(
    Object.entries(held).flatMap(([name, header]) => (headers[header] === undefined ? [] : [[name, headers[header]]])),
  );
  if (headers[key] === undefined && Object.keys(given).length === 0) return null;
  const id = entryKey.safeParse(headers[key]);
  if (!id.success) throw new Refusal(400, 'invalid_request', [key]);
  const tellAlreadyReceived = () => {
    http.getResponse<HttpReply>().header(alreadyReceivedHeader, '1');
  };
  if (Object.keys(given).length === 0) return { id: id.data, held: null, tellAlreadyReceived };
  const read = heldEntry.safeParse(given);
  if (!read.success) throw new Refusal(400, 'invalid_request', [...new Set(read.error.issues.map(({ path }) => String(path[0])))]);
  const { device, author, capturedAt, sentAt, clockGap = null } = read.data;
  return {
    id: id.data,
    held: { device, author, capturedAt: new Date(capturedAt), sentAt: new Date(sentAt), clockGap },
    tellAlreadyReceived,
  };
});
