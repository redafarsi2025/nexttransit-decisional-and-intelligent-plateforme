import { NextRequest } from 'next/server';
import createMiddleware from 'next-intl/middleware';
import { routing } from './i18n/routing';
import { pagePolicy } from './lib/security-headers';

const localize = createMiddleware(routing);
const header = 'content-security-policy';

/** La langue de l'adresse, et la politique de contenu de la page. Aucun droit ne se vérifie ici : c'est le rôle de l'API. */
export default function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64');
  const policy = pagePolicy(nonce, process.env.NODE_ENV === 'development');
  // Next lit le code dans la demande et le pose sur ses propres scripts.
  const headers = new Headers(request.headers);
  headers.set(header, policy);
  const response = localize(new NextRequest(request, { headers }));
  response.headers.set(header, policy);
  return response;
}

export const config = {
  // /api va tel quel à l'API, sans préfixe de langue.
  matcher: '/((?!api/|_next|.*\\..*).*)',
};
