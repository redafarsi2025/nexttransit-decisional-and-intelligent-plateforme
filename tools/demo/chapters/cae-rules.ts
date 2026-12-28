// Les six règles CAE, réglées par l'entreprise : entretien dû, coût au-dessus de la classe, même système réparé plusieurs
// fois, arrêt trop long ou sans ordre, document qui expire, relevé incohérent. Les valeurs sont un exemple de ce qu'un
// client peut choisir : le produit n'en propose aucune.
import type { AlertRulesResponse, RuleParameters } from '@nexttransit/contracts';
import { historyDays } from '../calendar.ts';
import type { Chapter, Stage, Story } from '../story.ts';

const people = { atelier: 'Chef d’atelier', parc: 'Responsable de parc', finance: 'Directeur financier' } as const;
interface Chosen {
  severity: 'HIGH' | 'MEDIUM';
  responsible: keyof typeof people;
  parameters?: RuleParameters;
}
const rules: Record<string, Chosen> = {
  'CAE-01': { severity: 'MEDIUM', responsible: 'atelier' },
  'CAE-02': { severity: 'MEDIUM', responsible: 'finance', parameters: { costMultiple: '2', minimumGroup: '3', periodDays: '90' } },
  'CAE-03': { severity: 'MEDIUM', responsible: 'atelier', parameters: { repairCount: '2', windowDays: '180' } },
  'CAE-04': { severity: 'HIGH', responsible: 'parc', parameters: { stoppedDays: '2', withoutOrderDays: '1' } },
  'CAE-05': { severity: 'HIGH', responsible: 'parc' },
  'CAE-06': { severity: 'MEDIUM', responsible: 'parc' },
};

async function* activated({ post, get }: Stage): Story {
  yield [historyDays - 20, '11:50'];
  const { members } = await get<AlertRulesResponse>('direction', '/alert-rules');
  const memberId = (start: string) => members.find(({ name }) => name.startsWith(start))?.membershipId ?? null;
  for (const [code, { severity, responsible, parameters = {} }] of Object.entries(rules)) {
    await post('direction', `/alert-rules/${code}/settings`, {
      mode: 'ACTIVE',
      severity,
      waitDays: 0,
      responsibleId: memberId(people[responsible]),
      escalationId: memberId('Directeur général'),
      parameters,
    });
  }
}

export const caeRules: Chapter = (stage) => [activated(stage)];
