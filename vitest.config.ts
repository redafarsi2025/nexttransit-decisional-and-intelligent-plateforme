import { defineConfig } from 'vitest/config';

// Testcontainers sans son conteneur de nettoyage : chaque essai arrête les siens.
const env = { TESTCONTAINERS_RYUK_DISABLED: 'true' };

export default defineConfig({
  test: {
    maxWorkers: 2,
    allowOnly: false,
    projects: [
      {
        test: {
          name: 'tests',
          env,
          include: ['{apps,packages,modules}/**/*.test.ts', 'tests/*.test.ts'],
          exclude: ['**/node_modules/**', '**/dist/**', '**/.next/**'],
          testTimeout: 60_000,
          hookTimeout: 120_000,
        },
      },
      {
        test: {
          name: 'isolation',
          env,
          include: ['tests/isolation/*.test.ts'],
          testTimeout: 60_000,
          hookTimeout: 180_000,
        },
      },
    ],
  },
});
