// Un jeton Flespi, essayé avant d'être gardé : il doit lire les boîtiers et leurs messages, et rien du compte.
import { openFlespi } from '../apps/workers/dist/flespi.js';

/** Un jeton refusé, avec la raison à montrer. */
export class TokenRefused extends Error {}

/** Rend le nombre de boîtiers que ce jeton lit. Le jeton n'est jamais dans un message d'erreur. */
export async function checkFlespiToken(url: string | undefined, token: string): Promise<number> {
  if (!/^[0-9A-Za-z]{20,200}$/.test(token)) throw new TokenRefused('Ce n’est pas un jeton Flespi. Rien n’a changé.');
  const flespi = openFlespi({ url, token });
  if (!flespi) throw new TokenRefused('Jeton absent.');
  // Un jeton qui lit le compte peut tout faire : le nôtre ne doit lire que les boîtiers et leurs messages.
  const account = await fetch(new URL('/platform/customer', url), { headers: { authorization: `FlespiToken ${token}` }, redirect: 'error', signal: AbortSignal.timeout(20_000) });
  await account.body?.cancel();
  if (account.ok) {
    throw new TokenRefused('Ce jeton a trop de droits : il lit aussi le compte Flespi. Créer un jeton de type ACL, en lecture des boîtiers et de leurs messages. Rien n’a changé.');
  }
  const devices = await flespi.devices();
  const [first] = devices;
  if (first) await flespi.messages(first, new Date());
  return devices.length;
}
