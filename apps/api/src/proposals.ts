// Valeurs de départ proposées à un client, lues dans les réglages de la plateforme. Une proposition ne s'applique jamais
// d'elle-même (annexe P, ARB-57) : l'écran la montre comme une hypothèse, et une personne la confirme ou la change.
import type { AlertRulesResponse } from '@nexttransit/contracts';
import { settings } from '@nexttransit/settings';

export function suggestedPolicyFor(country: string): AlertRulesResponse['suggestedPolicy'] {
  const { alertPolicy, restDaysByCountry } = settings.proposals;
  return { ...alertPolicy, restDays: restDaysByCountry[country] ?? null };
}
