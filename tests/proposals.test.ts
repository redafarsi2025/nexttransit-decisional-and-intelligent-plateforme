// Les valeurs de départ proposées viennent des réglages de la plateforme et du pays du client, jamais du code.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { alertPolicyMaximum, alertPolicyRequest } from '@nexttransit/contracts';
import { settings } from '@nexttransit/settings';
import { describe, expect, it } from 'vitest';
import { suggestedPolicyFor } from '../apps/api/dist/proposals.js';

describe('délais d’alerte proposés', () => {
  it('l’Algérie reçoit les jours de repos de son calendrier (SD-11)', () => {
    expect(suggestedPolicyFor('DZ')).toEqual({ ...settings.proposals.alertPolicy, restDays: settings.proposals.restDaysByCountry['DZ'] });
  });

  it('un pays sans calendrier connu ne reçoit pas celui d’un autre', () => {
    expect(suggestedPolicyFor('FR')).toEqual({ ...settings.proposals.alertPolicy, restDays: null });
  });

  it.each(Object.keys(settings.proposals.restDaysByCountry))('la proposition de %s peut être confirmée telle quelle', (country) => {
    expect(alertPolicyRequest.safeParse(suggestedPolicyFor(country)).success).toBe(true);
  });
});

describe('valeurs écrites à deux endroits', () => {
  const read = (file: string) => readFileSync(join(import.meta.dirname, '..', file), 'utf8');

  it('une valeur proposée reste dans ce que le client peut confirmer', () => {
    const { proposals } = JSON.parse(read('packages/settings/bounds.json')) as { proposals: { alertPolicy: Record<string, [number, number]> } };
    expect(proposals.alertPolicy).toEqual(Object.fromEntries(Object.entries(alertPolicyMaximum).map(([name, most]) => [name, [1, most]])));
  });

  it('les adresses du poste sont celles de Docker et des commandes du site', () => {
    const local = JSON.parse(read('infra/local-addresses.json')) as Record<string, string>;
    const compose = read('infra/compose/compose.yaml');
    for (const name of ['smtp', 'mailbox', 'postgres', 'valkey']) {
      expect(compose, name).toContain(`'${(local[name] ?? 'absente').replace(/^\w+:\/\//, '')}:`);
    }
    const { hostname, port } = new URL(local['web'] ?? '');
    const { scripts } = JSON.parse(read('apps/web/package.json')) as { scripts: Record<string, string> };
    for (const name of ['dev', 'start']) expect(scripts[name]).toContain(`--hostname ${hostname} --port ${port}`);
  });
});
