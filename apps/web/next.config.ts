import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

// L'API reçoit les requêtes du site par /api, sur la même origine : le cookie de session « __Host- » et le
// contrôle d'origine de l'API restent valables. En production, le relais placé devant décide de l'adresse.
const apiOrigin = process.env['API_ORIGIN'] ?? 'http://127.0.0.1:3101';

const config: NextConfig = {
  poweredByHeader: false,
  // Les consignes du dépôt sont dans CLAUDE.md : « next dev » n'écrit pas d'AGENTS.md.
  agentRules: false,
  experimental: { agentUpgrade: false },
  // sharp est exclu du projet : les images sont servies telles quelles.
  images: { unoptimized: true },
  // Sur le poste, l'API n'accepte que http://127.0.0.1:3100 (WEB_ORIGIN) : une page ouverte sur localhost verrait
  // tous ses envois refusés. En production, le relais doit transmettre l'en-tête Host d'origine.
  redirects: () =>
    Promise.resolve([
      {
        source: '/:path((?!api/|_next/).*)',
        has: [{ type: 'header', key: 'host', value: 'localhost:3100' }],
        destination: 'http://127.0.0.1:3100/:path',
        permanent: false,
      },
    ]),
  rewrites: () => Promise.resolve([{ source: '/api/:path*', destination: `${apiOrigin}/:path*` }]),
};

export default createNextIntlPlugin()(config);
