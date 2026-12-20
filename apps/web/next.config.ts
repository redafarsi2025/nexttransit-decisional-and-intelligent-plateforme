import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const config: NextConfig = {
  poweredByHeader: false,
  // Les consignes du dépôt sont dans CLAUDE.md : « next dev » n'écrit pas d'AGENTS.md.
  agentRules: false,
  experimental: { agentUpgrade: false },
  // sharp est exclu du projet : les images sont servies telles quelles.
  images: { unoptimized: true },
};

export default createNextIntlPlugin()(config);
