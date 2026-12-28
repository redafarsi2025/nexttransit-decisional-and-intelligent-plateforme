// « pnpm verify » : tous les contrôles, dans l'ordre, puis un résumé. Un seul échec suffit à refuser.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { boundaryFaults } from './checks/boundaries.ts';
import { dependencyFaults, readDependencyInputs } from './checks/dependencies.ts';
import {
  disabledTestFaults,
  isTestFile,
  unreportedTestFaults,
  type TestReport,
} from './checks/disabled-tests.ts';
import { repositoryFiles } from './checks/files.ts';
import { repositoryHardcodedTextFaults } from './checks/hardcoded-text.ts';
import { hardcodedValueFaults } from './checks/hardcoded-values.ts';
import { ownershipFaults, readOwnershipInputs } from './checks/ownership.ts';
import {
  currentFingerprints,
  migrationFaults,
  publishedFingerprints,
  readFingerprints,
  strayMigrationFaults,
} from './checks/migrations.ts';
import { repositorySecretFaults } from './checks/secrets.ts';
import { messageFolders, readMessages, translationFaults } from './checks/translations.ts';
import { root } from './database.ts';

process.env['NEXT_TELEMETRY_DISABLED'] = '1';
process.env['TURBO_TELEMETRY_DISABLED'] = '1';

/** Lance une commande fixe du projet ; rend une faute si elle échoue. */
function run(command: string, env: Record<string, string> = {}): string[] {
  const { status } = spawnSync(command, { cwd: root, shell: true, stdio: 'inherit', env: { ...process.env, ...env } });
  return status === 0 ? [] : [`« ${command} » a échoué (code ${String(status)})`];
}

/** Les options Node déjà posées, plus un tas de 4 Go pour ESLint. */
function lintNodeOptions(): string {
  return [process.env['NODE_OPTIONS'] ?? '', '--max-old-space-size=4096'].join(' ').trim();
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

/** Fichiers de test cités par les rapports de cette exécution. */
const reportedTests: string[] = [];

function tests(project: string): string[] {
  mkdirSync(join(root, 'coverage'), { recursive: true });
  const report = `coverage/${project}.json`;
  rmSync(join(root, report), { force: true }); // jamais un rapport d'une exécution précédente
  const faults = run(
    `pnpm exec vitest run --project ${project} --reporter=default --reporter=json --outputFile.json=${report}`,
  );
  if (!existsSync(join(root, report))) return [...faults, `${report} : rapport absent`];
  const content = JSON.parse(readFileSync(join(root, report), 'utf8')) as TestReport;
  reportedTests.push(...content.testResults.map(({ name }) => name));
  return faults.length > 0 ? faults : disabledTestFaults(content);
}

function launchedTestFaults(): string[] {
  const testFiles = repositoryFiles(root).filter((file) =>
    isTestFile(file, readFileSync(join(root, file), 'utf8')),
  );
  return unreportedTestFaults(root, testFiles, reportedTests);
}

const checks: [name: string, check: () => string[] | Promise<string[]>][] = [
  ['Node', nodeFaults],
  ['Construction', () => run('pnpm exec turbo run build --concurrency=2')],
  ['Types', () => [...run('pnpm exec turbo run typecheck --concurrency=2'), ...run('pnpm exec tsc')]],
  // ESLint avec types charge un programme TypeScript par projet : au-delà de 2 Go dès la 2.3, la limite de tas
  // par défaut d'une machine de 7 Go (CI) le fait tomber. Depuis la 3.8, 4 Go ne suffisent plus pour tout le dépôt d'un
  // coup : trois passages, le dernier prend tout ce que les deux premiers n'ont pas lu. Le contrôle reste le même.
  [
    'Style de code',
    () =>
      ['apps', 'tests', `. --ignore-pattern "apps/**" --ignore-pattern "tests/**"`].flatMap((part) =>
        run(`pnpm exec eslint ${part} --max-warnings=0`, { NODE_OPTIONS: lintNodeOptions() }),
      ),
  ],
  ['Frontières', () => boundaryFaults(root)],
  ['Propriétaires', () => ownershipFaults(readOwnershipInputs(root))],
  [
    'Traductions',
    () => [
      ...messageFolders.flatMap((folder) => translationFaults(readMessages(root, folder))),
      ...repositoryHardcodedTextFaults(root, repositoryFiles(root)),
    ],
  ],
  ['Valeurs en dur', () => hardcodedValueFaults(root, repositoryFiles(root))],
  [
    'Migrations',
    () => [
      ...migrationFaults(currentFingerprints(root), readFingerprints(root), publishedFingerprints(root)),
      ...strayMigrationFaults(repositoryFiles(root)),
    ],
  ],
  ['Secrets', () => repositorySecretFaults(root)],
  [
    'Dépendances',
    () => [...dependencyFaults(readDependencyInputs(root)), ...run('pnpm audit --audit-level high')],
  ],
  ['Tests', () => tests('tests')],
  ['Isolation', () => tests('isolation')],
  ['Tests lancés', launchedTestFaults],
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
