import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const config: NextConfig = {
  poweredByHeader: false,
  // Les consignes du dépôt sont dans CLAUDE.md : Next.js n'en ajoute pas d'autres.
  agentRules: false,
  // sharp est exclu du projet : les images sont servies telles quelles.
  images: { unoptimized: true },
};

export default createNextIntlPlugin()(config);
