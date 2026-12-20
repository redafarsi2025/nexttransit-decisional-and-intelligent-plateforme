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
