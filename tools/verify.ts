// « pnpm verify » : tous les contrôles, dans l'ordre, puis un résumé. Un seul échec suffit à refuser.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { boundaryFaults } from './checks/boundaries.ts';
import { dependencyFaults, readDependencyInputs } from './checks/dependencies.ts';
import { disabledTestFaults, type TestReport } from './checks/disabled-tests.ts';
import {
  currentFingerprints,
  migrationFaults,
  publishedFingerprints,
  readFingerprints,
} from './checks/migrations.ts';
import { repositorySecretFaults } from './checks/secrets.ts';
import { readMessages, translationFaults } from './checks/translations.ts';
import { root } from './database.ts';

process.env['NEXT_TELEMETRY_DISABLED'] = '1';
process.env['TURBO_TELEMETRY_DISABLED'] = '1';

/** Lance une commande fixe du projet ; rend une faute si elle échoue. */
function run(command: string): string[] {
  const { status } = spawnSync(command, { cwd: root, shell: true, stdio: 'inherit' });
  return status === 0 ? [] : [`« ${command} » a échoué (code ${String(status)})`];
}

function nodeFaults(): string[] {
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
    devEngines: { runtime: { version: string } };
  };
  const expected = `v${manifest.devEngines.runtime.version}`;
  return process.version === expected
    ? []
    : [`Node ${process.version} au lieu de ${expected} : lancer « pnpm verify », pas « node »`];
}

function tests(project: string): string[] {
  mkdirSync(join(root, 'coverage'), { recursive: true });
  const report = `coverage/${project}.json`;
  const faults = run(
    `pnpm exec vitest run --project ${project} --reporter=default --reporter=json --outputFile.json=${report}`,
  );
  if (faults.length > 0) return faults;
  return disabledTestFaults(JSON.parse(readFileSync(join(root, report), 'utf8')) as TestReport);
}

const checks: [name: string, check: () => string[] | Promise<string[]>][] = [
  ['Node', nodeFaults],
  ['Construction', () => run('pnpm exec turbo run build --concurrency=2')],
  ['Types', () => [...run('pnpm exec turbo run typecheck --concurrency=2'), ...run('pnpm exec tsc')]],
  ['Style de code', () => run('pnpm exec eslint . --max-warnings=0')],
  ['Frontières', () => boundaryFaults(root)],
  ['Traductions', () => translationFaults(readMessages(root))],
  [
    'Migrations',
    () =>
      migrationFaults(currentFingerprints(root), readFingerprints(root), publishedFingerprints(root)),
  ],
  ['Secrets', () => repositorySecretFaults(root)],
  [
    'Dépendances',
    () => [...dependencyFaults(readDependencyInputs(root)), ...run('pnpm audit --audit-level high')],
  ],
  ['Tests', () => tests('tests')],
  ['Isolation', () => tests('isolation')],
];

const results: { name: string; faults: string[]; seconds: number }[] = [];
for (const [name, check] of checks) {
  console.log(`\n=== ${name}`);
  const start = performance.now();
  let faults: string[];
  try {
    faults = await check();
  } catch (error) {
    faults = [error instanceof Error ? error.message : String(error)];
  }
  for (const fault of faults) console.error(`  ✗ ${fault}`);
  results.push({ name, faults, seconds: (performance.now() - start) / 1000 });
}

console.log('\n=== Résumé');
for (const { name, faults, seconds } of results) {
  const state = faults.length === 0 ? 'RÉUSSI' : `ÉCHEC (${String(faults.length)})`;
  console.log(`${name.padEnd(16)}${state.padEnd(14)}${seconds.toFixed(1)} s`);
}
process.exitCode = results.some(({ faults }) => faults.length > 0) ? 1 : 0;
