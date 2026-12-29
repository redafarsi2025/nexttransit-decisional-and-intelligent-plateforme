// Chaque question, carte, pas, genre de ligne et filtre de l'accueil a son texte dans les trois langues, et chaque nombre
// affiché mène à un filtre que l'API connaît (mission 3.29).
import {
  alertScopes,
  alertSeverities,
  decisionCaseShows,
  defectGestures,
  defectShows,
  fieldConflictKinds,
  followUpShows,
  homeCard,
  homeChangeEventTypes,
  homeChangeSources,
  homeQuestions,
  homeSteps,
  serviceDueShows,
  serviceStates,
  workOrderShows,
} from '@nexttransit/contracts';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readMessages } from '../tools/checks/translations.ts';
import { root } from '../tools/database.ts';

type Tree = { [key: string]: string | Tree };
const messages = readMessages(root, 'apps/web/messages');
const web = join(root, 'apps/web/src');
const source = readFileSync(join(web, 'components/fleet/home.tsx'), 'utf8');

describe("textes de l'accueil", () => {
  it.each(['fr', 'ar', 'en'] as const)('%s : ni code sans texte, ni texte sans code', (locale) => {
    const home = messages[locale]['Overview'] as Tree;
    const kinds = homeCard.options.map(({ shape }) => shape.kind.value);
    const groups = { question: homeQuestions, card: kinds };
    for (const [group, codes] of Object.entries(groups)) expect(Object.keys(home[group] as Tree).sort(), group).toEqual([...codes].sort());
    const pilotage = home['pilotage'] as Tree;
    expect(Object.keys(pilotage['chain'] as Tree).sort()).toEqual(['actions', 'data', 'decisions', 'evidence', 'results', 'signals']);
    expect(Object.keys(pilotage['source'] as Tree).sort()).toEqual(['assets', 'decisions', 'workOrders']);
    expect(Object.keys(pilotage['change'] as Tree).sort()).toEqual(['asset', 'decision', 'workOrder']);
    expect(Object.keys(pilotage['result'] as Tree).sort()).toEqual(['confirmed', 'notConfirmed', 'notMeasurable']);
    expect(homeChangeEventTypes).toHaveLength(15);
    expect(homeChangeSources).toEqual(['ASSETS', 'WORK_ORDERS', 'DECISIONS']);
    const start = home['start'] as Tree;
    for (const group of ['step', 'why']) expect(Object.keys(start[group] as Tree).sort(), group).toEqual([...homeSteps].sort());
    expect(Object.keys(home['line'] as Tree)).toEqual(expect.arrayContaining([...fieldConflictKinds, 'DOUBLE', 'ACTION', 'REVIEW', ...defectGestures]));
    expect(Object.keys((home['orders'] as Tree)['show'] as Tree).sort()).toEqual([...workOrderShows].sort());
    expect(Object.keys((home['orders'] as Tree)['defects'] as Tree).sort()).toEqual([...defectShows].sort());
    const decision = messages[locale]['Decision'] as { cases: Tree; follow: Tree };
    expect(Object.keys(decision.cases['show'] as Tree).sort()).toEqual([...decisionCaseShows].sort());
    expect(Object.keys(decision.follow['show'] as Tree).sort()).toEqual([...followUpShows].sort());
  });

  it('chaque lien mène à une page qui existe, avec un filtre et un onglet connus', () => {
    const filters: Record<string, Record<string, readonly string[]>> = {
      '/decision-cases': { show: decisionCaseShows },
      '/decision-cases/follow-up': { show: followUpShows },
      '/alerts': { scope: alertScopes, severity: alertSeverities },
      '/work-orders': { show: workOrderShows, defects: defectShows },
      '/preventive': { show: serviceDueShows, state: serviceStates },
    };
    const links = [...source.matchAll(/'(\/[a-z][^'`$]*)'/g)].map(([, href]) => href ?? '').filter((href) => href !== '/home');
    expect(links.length).toBeGreaterThan(20);
    const screens = readdirSync(join(web, 'components/fleet')).map((name) => readFileSync(join(web, 'components/fleet', name), 'utf8')).join('\n');
    for (const href of links) {
      const { pathname, searchParams } = new URL(href, 'http://localhost');
      expect(statSync(join(web, 'app/[locale]', pathname, 'page.tsx')).isFile(), href).toBe(true);
      for (const [name, value] of searchParams) {
        if (name === 'view') expect(screens, href).toContain(`<View id="${value}"`);
        else expect(filters[pathname]?.[name], href).toContain(value);
      }
    }
  });
});
