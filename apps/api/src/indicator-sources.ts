// Où chaque indicateur du registre se calcule. L'application réunit : le sujet demandé et le droit de le lire, le module
// qui calcule, et le registre qui vérifie. Aucun module n'en connaît un autre.
import {
  classUsage,
  fuelMeterOf,
  listMeteredAssets,
  listTracking,
  litresPerUse,
  readAsset,
  spendingIndicators,
  usageMeterOf,
} from '@nexttransit/assets';
import { readContract } from '@nexttransit/commercial';
import {
  isPerUse,
  type IndicatorCode,
  type IndicatorMeter,
  type IndicatorQuestion,
  type IndicatorReading,
  type IndicatorSubject,
} from '@nexttransit/contracts';
import { tenantCurrency, tenantPeriod, type TenantTransaction } from '@nexttransit/database';
import { readRuleParameters } from '@nexttransit/decision';
import { AccessDenied, type AssetId, type ContractId, type OrgNodeId } from '@nexttransit/domain';
import { checkReading, demandReadable, readDefinition, type CheckedReading } from '@nexttransit/kpi';
import {
  downtimeIndicators,
  repairHistory,
  repairsRepeated,
  repairTime,
  serviceIndicators,
  serviceUsageDays,
  usageBetweenFailures,
} from '@nexttransit/maintenance';
import { nodesUnder } from '@nexttransit/organization';
import { settings } from '@nexttransit/settings';
import type { readers } from './callers.js';
import { Refusal } from './refusal.js';

type Readers = ReturnType<typeof readers>;
type Source = (transaction: TenantTransaction, reader: Readers, question: IndicatorQuestion) => Promise<IndicatorReading>;

const onEquipment =
  (code: keyof typeof downtimeIndicators): Source =>
  async (transaction, reader, question) =>
    downtimeIndicators[code](
      transaction,
      reader.maintenance,
      question,
      await listTracking(transaction, reader.assets, {
        from: question.period.from,
        until: question.period.to,
        ...(question.subject.kind === 'ASSET' && { asset: question.subject.id as AssetId }),
      }),
    );
const onExpenses =
  (code: keyof typeof spendingIndicators): Source =>
  (transaction, reader, question) =>
    spendingIndicators[code](transaction, reader.assets, question);
const onServices =
  (code: keyof typeof serviceIndicators): Source =>
  async (transaction, reader, question) =>
    serviceIndicators[code](
      transaction,
      reader.maintenance,
      question,
      await listMeteredAssets(transaction, reader.assets, {
        usageDays: await serviceUsageDays(transaction),
        ...(question.subject.kind === 'ASSET' && { assetId: question.subject.id as AssetId }),
      }),
    );

/** FL-07 : la fenêtre est celle que le client a donnée à la règle CAE-03, pour que l'alerte et le taux disent la même chose. */
const repeated: Source = async (transaction, reader, question) => {
  const rule = await readRuleParameters(transaction, 'CAE-03');
  const windowDays = rule?.windowDays === undefined ? null : Number(rule.windowDays);
  return repairsRepeated(await repairHistory(transaction, reader.maintenance, question.period, windowDays), question);
};

/** FL-15 : demandé pour un équipement, calculé sur sa classe ; un seul équipement a trop peu de pannes pour une moyenne. */
const betweenFailures: Source = async (transaction, reader, question) => {
  const { subject, meter, period } = question;
  const uses =
    subject.kind === 'ASSET' && meter !== null
      ? await classUsage(transaction, reader.assets, { assetId: subject.id as AssetId, meter, from: period.firstDay, to: period.lastDay })
      : [];
  return usageBetweenFailures(transaction, reader.maintenance, question, uses, settings.indicators.minimumFailures);
};

const sources: Record<IndicatorCode, Source> = {
  'FL-01': onEquipment('FL-01'),
  'FL-02': onEquipment('FL-02'),
  'FL-20': onEquipment('FL-20'),
  'DP-01': onExpenses('DP-01'),
  'FL-08': onExpenses('FL-08'),
  'FL-09': onExpenses('FL-09'),
  'FL-10': (transaction, reader, question) => litresPerUse(transaction, reader.assets, question),
  'FL-03': onServices('FL-03'),
  'FL-04': onServices('FL-04'),
  'FL-07': repeated,
  'FL-14': (transaction, reader, question) => repairTime(transaction, reader.maintenance, question),
  'FL-15': betweenFailures,
};

/** Un sujet au plus ; aucun : tout ce que la personne lit. */
export interface IndicatorChoice {
  asset?: string | undefined;
  contract?: string | undefined;
  node?: string | undefined;
  /** `null` : le mois en cours. */
  days: { from: string; to: string } | null;
  /** `null` : la devise du client. */
  currency: string | null;
  /** `null` : le compteur que porte l'équipement. */
  meter: IndicatorMeter | null;
}

/** Le sujet, son nom et son lieu. Un sujet invisible répond comme un sujet inexistant. */
async function subjectOf(
  transaction: TenantTransaction,
  reader: Readers,
  { asset, contract, node }: IndicatorChoice,
): Promise<{ subject: IndicatorSubject; label: string | null; nodeId: OrgNodeId | null }> {
  if (asset !== undefined) {
    const { internalCode, siteNodeId } = await readAsset(transaction, reader.assets, asset as AssetId);
    return { subject: { kind: 'ASSET', id: asset }, label: internalCode, nodeId: siteNodeId };
  }
  if (contract !== undefined) {
    const { code, nodeId } = await readContract(transaction, reader.contracts, contract as ContractId);
    return { subject: { kind: 'CONTRACT', id: contract, code }, label: code, nodeId };
  }
  if (node !== undefined) {
    const nodes = await nodesUnder(transaction, node as OrgNodeId);
    const [self] = nodes;
    if (!self) throw new AccessDenied();
    return { subject: { kind: 'NODE', id: self.id, nodes: nodes.map(({ id }) => id) }, label: self.name, nodeId: self.id };
  }
  return { subject: { kind: 'ALL' }, label: null, nodeId: null };
}

/** Calcule un indicateur du registre sur un sujet que la personne a le droit de lire. */
export async function computeIndicator(
  transaction: TenantTransaction,
  reader: Readers,
  code: IndicatorCode,
  choice: IndicatorChoice,
): Promise<{ checked: CheckedReading; label: string | null }> {
  const definition = await readDefinition(transaction, code);
  const { subject, label, nodeId } = await subjectOf(transaction, reader, choice);
  await demandReadable(reader.indicators, definition, nodeId);
  if (!definition.subjects.includes(subject.kind)) throw new Refusal(400, 'invalid_request', ['subject']);
  const period = await tenantPeriod(transaction, choice.days);
  if (!period) throw new Refusal(400, 'invalid_request', ['from']);
  const question: IndicatorQuestion = {
    subject,
    period,
    currency: choice.currency ?? (await tenantCurrency(transaction)),
    meter:
      isPerUse(definition.unit) && subject.kind === 'ASSET'
        ? (choice.meter ?? (await (code === 'FL-10' ? fuelMeterOf : usageMeterOf)(transaction, subject.id as AssetId)))
        : null,
  };
  return { checked: checkReading(definition, question, await sources[code](transaction, reader, question)), label };
}
