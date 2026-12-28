// Les textes de la carte (mission 3.40) : tous servis, tous écrits, et jamais un mot qui laisse croire à un suivi GPS.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { organizationRefusals } from '@nexttransit/organization';
import { describe, expect, it } from 'vitest';
import { readMessages } from '../tools/checks/translations.ts';
import { root } from '../tools/database.ts';

type Tree = { [key: string]: string | Tree };
const messages = readMessages(root, 'apps/web/messages');
const code = ['site-map.tsx', 'map-canvas.tsx', 'vehicle-positions.tsx'].map((file) => readFileSync(join(root, 'apps/web/src/components/fleet', file), 'utf8')).join('\n');

describe.each(['fr', 'ar', 'en'] as const)('textes de la carte, %s', (locale) => {
  const map = messages[locale]['Map'] as Tree;
  it('chaque texte sert à l’écran', () => {
    for (const key of Object.keys(map)) expect(code, key).toContain(key === 'trouble' ? '`trouble.${trouble}`' : `'${key}'`);
    expect(Object.keys(map['trouble'] as Tree).sort()).toEqual(['unreachable', 'unsupported']);
  });
  it('chaque refus d’un lieu a son texte', () => {
    const refusals = (messages[locale]['Fleet'] as Tree)['refusal'] as Tree;
    for (const refusal of organizationRefusals) expect(refusals, refusal).toHaveProperty(refusal.split('.')[1] ?? '');
  });
  it('dit « sur le site » ou « en transfert vers », et que la position réelle n’est pas suivie', () => {
    const said = { fr: ['Sur le site', 'En transfert vers', 'pas suivie'], en: ['On site', 'In transfer to', 'not tracked'], ar: ['في الموقع', 'قيد النقل إلى', 'غير متابَع'] }[locale];
    expect([map['here'], map['transferTo'], map['noTracking']]).toEqual(said.map((words) => expect.stringContaining(words) as string));
  });
});
