// Les alertes de toute l'entreprise : des délais confirmés, un contrat ouvert après sa fin, le constat d'une personne sur
// ce même contrat, et un doute vérifié puis clos. Selon le jour du chargement, un site peut aussi être sous la cible de
// disponibilité : la règle juge le dernier mois complet. Aucun dossier ne part d'une alerte : « Décider » se montre en
// direct au prospect.
import type { AlertRulesResponse } from '@nexttransit/contracts';
import { historyDays } from '../calendar.ts';
import { idOf, type Chapter, type Stage, type Story } from '../story.ts';

const observe = async ({ post }: Stage, body: Record<string, unknown>) =>
  `/alerts/${(await post<{ alertId: string }>('finances', '/alerts', body)).alertId}`;

/** La direction confirme les délais, puis active trois règles : les autres restent en observation. */
async function* rules({ post, get }: Stage): Story {
  yield [historyDays - 20, '10:20'];
  await post('direction', '/alert-policy', { criticalHours: 4, highDays: 2, mediumDays: 5, restDays: [5, 6], criticalBudget: 5 });
  const { members } = await get<AlertRulesResponse>('direction', '/alert-rules');
  const memberId = (start: string) => members.find(({ name }) => name.startsWith(start))?.membershipId ?? null;
  for (const [code, severity, responsible] of [
    ['KP-TGT-01', 'HIGH', 'Responsable de parc'],
    ['CN-END-01', 'MEDIUM', 'Directeur financier'],
    ['DC-ACT-01', 'MEDIUM', 'Directeur financier'],
  ] as const) {
    await post('direction', `/alert-rules/${code}/settings`, {
      mode: 'ACTIVE',
      severity,
      waitDays: 0,
      responsibleId: memberId(responsible),
      escalationId: memberId('Directeur général'),
      parameters: {},
    });
  }
}

/** Une dépense qui paraît écrite deux fois : vérifiée, ce n'était pas le cas. Le verdict servira à mesurer les règles. */
async function* doubt(stage: Stage): Story {
  const { sector, calendar, post, ids } = stage;
  yield [40, '11:30'];
  const url = await observe(stage, {
    subject: { kind: 'NODE', id: idOf(ids.sites, sector.contracts[0]?.site ?? '') },
    domain: 'PURCHASE',
    severity: 'MEDIUM',
    statement: 'Deux factures du même montant pour des pièces, à deux jours d’écart.',
    observedOn: calendar.day(41),
  });
  yield [39, '09:15'];
  await post('finances', `${url}/actions`, { action: 'ACKNOWLEDGE' });
  yield [38, '15:40'];
  await post('finances', `${url}/actions`, {
    action: 'CLOSE',
    outcome: 'FALSE_ALARM',
    verdict: 'NOT_CONFIRMED',
    note: 'Deux livraisons distinctes, deux bons de réception.',
  });
}

/** Un contrat dont la date de fin est passée, et le client qui conteste : les deux alertes se rapprochent. */
async function* ended(stage: Stage): Story {
  const { sector, calendar, post, get } = stage;
  const day = calendar.isRest(2) ? 3 : 2;
  yield [day, '16:10'];
  const { items } = await get<{ items: { id: string; code: string }[] }>('finances', '/contracts');
  const contract = items.find(({ code }) => code === sector.contracts[1]?.code);
  const url = await observe(stage, {
    subject: { kind: 'CONTRACT', id: contract?.id },
    domain: 'CONTRACT',
    severity: 'MEDIUM',
    statement: 'Le client dit que le contrat est terminé et conteste la dernière facture.',
    observedOn: calendar.day(day),
  });
  // Après le dépôt du dernier fichier de dépenses, qui reste bloqué : le registre des exceptions le montre.
  yield [1, '17:30'];
  await stage.watch();
  yield [1, '17:50'];
  await post('direction', `${url}/actions`, { action: 'VERIFY', verdict: 'CONFIRMED', note: 'Appel passé au client : il conteste bien.' });
}

export const alerts: Chapter = (stage) => [rules(stage), doubt(stage), ended(stage)];
