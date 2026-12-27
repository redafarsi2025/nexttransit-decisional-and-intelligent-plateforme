import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';
import local from '../../infra/local-addresses.json' with { type: 'json' };

// L'API reçoit les requêtes du site par /api, sur la même origine : le cookie de session « __Host- » et le
// contrôle d'origine de l'API restent valables. En production, le relais placé devant décide de l'adresse.
// Next recopie « X-Forwarded-For » sans y ajouter l'adresse de la personne : voir TRUST_PROXY dans apps/api/src/config.ts.
// Lues à la construction : une autre adresse que celle du poste se donne à « pnpm build » par API_ORIGIN et WEB_ORIGIN.
const apiOrigin = process.env['API_ORIGIN'] || local.api;
const site = new URL(process.env['WEB_ORIGIN'] || local.web);

const config: NextConfig = {
  poweredByHeader: false,
  // Les consignes du dépôt sont dans CLAUDE.md : « next dev » n'écrit pas d'AGENTS.md.
  agentRules: false,
  experimental: { agentUpgrade: false },
  // sharp est exclu du projet : les images sont servies telles quelles.
  images: { unoptimized: true },
  // Sur le poste, l'API n'accepte que l'adresse 127.0.0.1 (WEB_ORIGIN) : une page ouverte sur localhost verrait tous
  // ses envois refusés. En production, le relais doit transmettre l'en-tête Host d'origine.
  redirects: () =>
    Promise.resolve(
      site.hostname === '127.0.0.1'
        ? [
            {
              source: '/:path((?!api/|_next/).*)',
              has: [{ type: 'header', key: 'host', value: `localhost:${site.port}` }],
              destination: `${site.origin}/:path`,
              permanent: false,
            },
          ]
        : [],
    ),
  rewrites: () => Promise.resolve([{ source: '/api/:path*', destination: `${apiOrigin}/:path*` }]),
};

export default createNextIntlPlugin()(config);
