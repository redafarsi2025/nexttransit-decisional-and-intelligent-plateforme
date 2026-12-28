// Les textes des positions GPS (mission 3.44) : chaque refus et chaque source a le sien, tous servent, et aucun ne parle
// de vitesse ni de conducteur, que la plateforme ne suit pas.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { positionSources } from '@nexttransit/contracts';
import { telemetryRefusals } from '@nexttransit/telemetry';
import { describe, expect, it } from 'vitest';
import { readMessages } from '../tools/checks/translations.ts';
import { root } from '../tools/database.ts';

type Tree = { [key: string]: string | Tree };
const messages = readMessages(root, 'apps/web/messages');
const code = ['vehicle-positions.tsx', 'devices.tsx', 'map-canvas.tsx', 'site-map.tsx'].map((file) => readFileSync(join(root, 'apps/web/src/components/fleet', file), 'utf8')).join('\n');

describe.each(['fr', 'ar', 'en'] as const)('textes des positions, %s', (locale) => {
  const section = messages[locale]['Positions'] as Tree;
  it('ni code sans texte, ni texte sans code', () => {
    expect(Object.keys(section['refusal'] as Tree).sort()).toEqual(telemetryRefusals.map((one) => one.replace(/^telemetry\./, '')).sort());
    expect(Object.keys(section['sources'] as Tree).sort()).toEqual([...positionSources].sort());
    for (const key of Object.keys(section)) if (!['refusal', 'sources'].includes(key)) expect(code, key).toContain(`'${key}'`);
  });
  it('ne parle ni de vitesse ni de conducteur', () => {
    const forbidden = { fr: /vitesse|conducteur|chauffeur|km\/h/i, en: /speed|driver|km\/h/i, ar: /سرعة|سائق/ }[locale];
    expect(JSON.stringify(section)).not.toMatch(forbidden);
  });
});
