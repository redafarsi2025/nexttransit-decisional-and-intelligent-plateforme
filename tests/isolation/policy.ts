// La politique d'alerte des essais : des valeurs propres aux essais, jamais celles que la plateforme propose.
import { alertRulesResponse, type AlertPolicy } from '@nexttransit/contracts';

export const testPolicy: AlertPolicy = { criticalHours: 4, highDays: 2, mediumDays: 5, restDays: [5, 6], criticalBudget: 5 };
/** Ce que rend le module : la proposition de la plateforme est ajoutée par l'API. */
export const rulesOnly = alertRulesResponse.omit({ suggestedPolicy: true });
