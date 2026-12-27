// Les limites déjà données par l'entreprise alertent d'elles-mêmes : une mesure de freins ou de pneu arrivée à sa limite,
// les litres à expliquer de l'équipement qui brûle trop, et le plein plus grand que son réservoir. L'atelier répond des
// mesures et de la consommation, qu'il lit en litres ; le responsable de parc répond du plein mal écrit.
import type { AlertRulesResponse } from '@nexttransit/contracts';
import { historyDays } from '../calendar.ts';
import type { DemoMeasurementPoint } from '../sectors.ts';
import type { Chapter, Stage, Story } from '../story.ts';

/** La gravité que l'entreprise a choisie, et qui répond. Aucune limite ici : elles sont dans les inspections et le carburant. */
const rules = {
  'P0-INS-02': { severity: 'CRITICAL', responsible: 'atelier' },
  'P0-INS-03': { severity: 'CRITICAL', responsible: 'atelier' },
  'P0-INS-04': { severity: 'HIGH', responsible: 'atelier' },
  'P0-FUL-01': { severity: 'HIGH', responsible: 'atelier' },
  'P0-FUL-02': { severity: 'MEDIUM', responsible: 'parc' },
} as const;

const ruleOf = ({ systemCode }: DemoMeasurementPoint) =>
  systemCode === 'BRAKES' ? 'P0-INS-02' : systemCode === 'WHEELS_TYRES' ? 'P0-INS-03' : 'P0-INS-04';

/** Une entreprise n'active pas la règle d'un système qu'elle ne mesure pas : le registre la dit « en attente de réglage ». */
async function* activated({ sector, post, get }: Stage): Story {
  yield [historyDays - 20, '11:40'];
  const { members } = await get<AlertRulesResponse>('direction', '/alert-rules');
  const memberId = (start: string) => members.find(({ name }) => name.startsWith(start))?.membershipId ?? null;
  const people = { atelier: memberId('Chef d’atelier'), parc: memberId('Responsable de parc') };
  const measured = new Set<string>(sector.inspections.filter(({ lowLimit, highLimit }) => lowLimit ?? highLimit).map(ruleOf));
  for (const [code, { severity, responsible }] of Object.entries(rules)) {
    if (code.startsWith('P0-INS-') && !measured.has(code)) continue;
    await post('direction', `/alert-rules/${code}/settings`, {
      mode: 'ACTIVE',
      severity,
      waitDays: 0,
      responsibleId: people[responsible],
      escalationId: memberId('Directeur général'),
      parameters: {},
    });
  }
}

export const limits: Chapter = (stage) => [activated(stage)];
