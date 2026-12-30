// Traccar, comme Flespi, entre dans le même format minimal de réception.
// Seuls l'IMEI déjà rapproché par le worker, les heures, la validité et les coordonnées sont conservés.
import type { TraccarForwardRequest } from '@nexttransit/contracts';
import type { FlespiPayload, ReceivedMessage } from './flespi.js';

export function readTraccarMessage(
  { position }: TraccarForwardRequest,
  ident: string,
): ReceivedMessage {
  const measuredAt = new Date(position.fixTime);
  const receivedAt = position.serverTime ? new Date(position.serverTime) : null;
  const payload: FlespiPayload = {
    ident,
    timestamp: measuredAt.getTime() / 1000,
    'position.valid': position.valid,
    'position.latitude': position.latitude,
    'position.longitude': position.longitude,
  };
  if (receivedAt) {
    payload['server.timestamp'] = receivedAt.getTime() / 1000;
  }
  return { measuredAt, receivedAt, payload };
}
