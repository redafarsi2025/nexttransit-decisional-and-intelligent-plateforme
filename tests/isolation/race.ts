// Deux transactions au même moment : la seconde part quand la première a écrit sans avoir validé.
import type pg from 'pg';

/**
 * Garde `first` ouverte pendant que `second` s'exécute. `first` valide dès que `second` attend un verrou.
 * Si `second` n'attend rien, elle se termine avant `first` : le résultat de l'essai le montre.
 */
export async function race<T>(
  observer: pg.Client,
  first: (hold: () => Promise<void>) => Promise<unknown>,
  second: () => Promise<T>,
): Promise<T> {
  const written = Promise.withResolvers<undefined>();
  const released = Promise.withResolvers<undefined>();
  const firstDone = first(async () => {
    written.resolve(undefined);
    await released.promise;
  });
  await Promise.race([written.promise, firstDone]); // une erreur de `first` arrête l'essai
  const state = { settled: false };
  const secondDone = second().finally(() => {
    state.settled = true;
  });
  const isWaiting = async () =>
    (await observer.query('SELECT FROM pg_locks WHERE NOT granted')).rowCount !== 0;
  while (!state.settled && !(await isWaiting())) await new Promise((resolve) => setTimeout(resolve, 20));
  released.resolve(undefined);
  await firstDone;
  return secondDone;
}
