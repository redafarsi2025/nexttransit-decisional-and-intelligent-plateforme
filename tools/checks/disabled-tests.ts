import { relative } from 'node:path';

/** Ce que le rapport JSON de Vitest dit des essais (seuls champs lus). */
export interface TestReport {
  numTotalTests: number;
  testResults: {
    name: string;
    assertionResults: { fullName: string; status: string }[];
  }[];
}

/** Un essai mis de côté (`skip`, `only`, `todo`) compte comme un échec. */
export function disabledTestFaults(report: TestReport): string[] {
  const faults = report.testResults.flatMap((file) =>
    file.assertionResults
      .filter((test) => test.status !== 'passed' && test.status !== 'failed')
      .map((test) => `${file.name} : « ${test.fullName} » n'a pas été exécuté`),
  );
  return report.numTotalTests === 0 ? ['Aucun essai exécuté', ...faults] : faults;
}

/** Un fichier de test se reconnaît à son nom, ou à ce qu'il importe : un nom oublié ne le cache pas. */
export function isTestFile(file: string, content: string): boolean {
  if (file.startsWith('docs/') || !/\.[cm]?[jt]sx?$/.test(file)) return false;
  return (
    /(?:^|\/)__tests__\/|[._-](?:test|spec)\.\w+$/.test(file) ||
    /import\s*\{[^}]*\b(?:it|test)\b[^}]*\}\s*from\s*['"]vitest['"]/.test(content)
  );
}

/** Compare les fichiers de test du dépôt à ceux que les rapports de Vitest citent. */
export function unreportedTestFaults(root: string, testFiles: string[], reported: string[]): string[] {
  const launched = new Set(reported.map((name) => relative(root, name).replaceAll('\\', '/')));
  return testFiles
    .filter((file) => !launched.has(file))
    .map((file) => `${file} : fichier de test qu'aucun projet Vitest ne lance`);
}
