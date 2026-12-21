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
  rewrites: () => Promise.resolve([{ source: '/api/:path*', destination: `${apiOrigin}/:path*` }]),
};

export default createNextIntlPlugin()(config);
