import createMiddleware from 'next-intl/middleware';
import { routing } from './i18n/routing';

export default createMiddleware(routing);

export const config = {
  // /api va tel quel à l'API, sans préfixe de langue.
  matcher: '/((?!api/|_next|.*\\..*).*)',
};
