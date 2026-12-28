// Les règles CAE dont le client écrit les limites dans le réglage de la règle. Le module qui possède les faits les juge ;
// ici, ses réglages se lisent. Sans réglage, rien n'est jugé.
import { costsAboveGroup } from '@nexttransit/assets';
import type { EngineRuleCode, RuleParameters, RuleReport } from '@nexttransit/contracts';
import type { TenantTransaction } from '@nexttransit/database';
import { readRuleParameters } from '@nexttransit/decision';
import { stopsTooLong, systemsRepairedAgain } from '@nexttransit/maintenance';
import { awaiting } from './crossed-rules.js';
import { everything } from './everything.js';

const withSettings =
  (code: EngineRuleCode, judge: (transaction: TenantTransaction, settings: RuleParameters) => Promise<RuleReport>) =>
  async (transaction: TenantTransaction): Promise<RuleReport> => {
    const settings = await readRuleParameters(transaction, code);
    return settings === null ? awaiting : judge(transaction, settings);
  };
/** Un nombre entier de jours ou de fois ; `null` : le client ne l'a pas demandé. */
const whole = (value: string | undefined) => (value === undefined ? null : Number(value));

export const costAboveGroup = withSettings('CAE-02', (transaction, given) => {
  const { costMultiple, minimumGroup, periodDays } = given as Required<RuleParameters>;
  return costsAboveGroup(transaction, { costMultiple, minimumGroup: Number(minimumGroup), periodDays: Number(periodDays) });
});
export const sameSystemRepaired = withSettings('CAE-03', (transaction, given) => {
  const { repairCount, windowDays } = given as Required<RuleParameters>;
  return systemsRepairedAgain(transaction, everything, { repairCount: Number(repairCount), windowDays: Number(windowDays) });
});
export const stoppedTooLong = withSettings('CAE-04', (transaction, { stoppedDays, withoutOrderDays }) =>
  stopsTooLong(transaction, { stoppedDays: whole(stoppedDays), withoutOrderDays: whole(withoutOrderDays) }),
);
