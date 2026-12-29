import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';
import local from '../../infra/local-addresses.json' with { type: 'json' };
import bounds from '../../packages/settings/bounds.json' with { type: 'json' };
import { responseHeaders } from './src/lib/security-headers';

// L'API reçoit les requêtes du site par /api, sur la même origine : le cookie de session « __Host- » et le
// contrôle d'origine de l'API restent valables. En production, le relais placé devant décide de l'adresse.
// Next recopie « X-Forwarded-For » sans y ajouter l'adresse de la personne : voir TRUST_PROXY dans apps/api/src/config.ts.
// Lues à la construction : une autre adresse que celle du poste se donne à « pnpm build » par API_ORIGIN et WEB_ORIGIN.
const apiOrigin = process.env['API_ORIGIN'] || local.api;
// Au-delà de cette taille, Next coupe l'envoi et l'API attend une suite qui ne vient pas. Il laisse donc passer le plus
// grand fichier que l'exploitant peut permettre, en base64 (un tiers de plus) avec ses autres champs : l'API, qui connaît
// la limite en vigueur, refuse elle-même.
const [, largestFile] = bounds.files.maxMebibytes;
const largestBody = Math.ceil((((largestFile ?? 0) * 4) / 3 + 1) * 1024 * 1024);
const site = new URL(process.env['WEB_ORIGIN'] || local.web);

const config: NextConfig = {
  poweredByHeader: false,
  // Les consignes du dépôt sont dans CLAUDE.md : « next dev » n'écrit pas d'AGENTS.md.
  agentRules: false,
  experimental: { agentUpgrade: false, proxyClientMaxBodySize: largestBody },
  // sharp est exclu du projet : les images sont servies telles quelles.
  images: { unoptimized: true },
  // src/proxy.ts remplace la politique de contenu des pages ; /api garde les en-têtes de l'API.
  headers: () =>
    Promise.resolve([{ source: '/:path*', headers: Object.entries(responseHeaders).map(([key, value]) => ({ key, value })) }]),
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
