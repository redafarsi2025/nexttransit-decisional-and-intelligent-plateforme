// Les valeurs de départ proposées viennent des réglages de la plateforme et du pays du client, jamais du code.
import { alertPolicyRequest } from '@nexttransit/contracts';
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
