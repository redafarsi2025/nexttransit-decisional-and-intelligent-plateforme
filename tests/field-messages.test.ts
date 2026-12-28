// Chaque code de la saisie sans réseau a son texte dans les trois langues, et le service worker garde la bonne attente.
import { fieldWait } from '@nexttransit/contracts';
import { syncRefusals } from '@nexttransit/sync';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { heldKinds } from '../apps/web/src/lib/outbox.js';
import { readMessages } from '../tools/checks/translations.ts';
import { root } from '../tools/database.ts';

type Tree = { [key: string]: string | Tree };
const messages = readMessages(root, 'apps/web/messages');

describe.each(['fr', 'ar', 'en'] as const)('textes de la saisie terrain, %s', (locale) => {
  const { queue, refusal } = messages[locale]['Field'] as { queue: { kind: Tree; state: Tree }; refusal: Tree };
  it('nomme chaque genre de saisie et chaque état par un mot différent', () => {
    expect(Object.keys(queue.kind).sort()).toEqual([...heldKinds].sort());
    expect(new Set(Object.values(queue.kind)).size).toBe(heldKinds.length);
    expect(Object.keys(queue.state).sort()).toEqual(['RECEIVED', 'REFUSED', 'TO_SETTLE', 'WAITING']);
    expect(new Set(Object.values(queue.state)).size).toBe(4);
  });
  it('explique chaque refus', () => {
    expect(Object.keys(refusal).map((name) => `sync.${name}`).sort()).toEqual([...syncRefusals].sort());
  });
});

describe('le service worker', () => {
  const source = readFileSync(join(root, 'apps/web/public/sw.js'), 'utf8');
  it('attend le temps écrit dans les bornes communes', () => {
    expect(/const patience = (\d+);/.exec(source)?.[1]).toBe(String(fieldWait.pageSeconds * 1000));
  });
  it('ne répond jamais pour l’API', () => {
    // Il ne répond que pour la page de saisie et les fichiers du site : une donnée de client n'entre pas dans son cache.
    expect([...source.matchAll(/event\.respondWith/g)]).toHaveLength(2);
    const isFieldPage = new RegExp(/isFieldPage = \(path\) => \/(.*)\/\.test/.exec(source)?.[1] ?? 'absent');
    expect(['/field', '/fr/field', '/ar/field'].every((path) => isFieldPage.test(path))).toBe(true);
    expect(['/api/field', '/fr/assets', '/fr/field/autre', '/api/fr/field'].some((path) => isFieldPage.test(path))).toBe(false);
  });
});
