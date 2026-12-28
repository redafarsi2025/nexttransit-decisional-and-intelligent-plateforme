// Ce qu'une personne peut faire des fichiers joints à un dossier de décision (mission 3.36). Qui lit le dossier les lit ;
// qui l'instruit, le décide ou fait ses actions en joint ; qui décide peut en retirer un autre que le sien.
import type { AttachmentRights } from '@nexttransit/contracts';
import type { TenantTransaction } from '@nexttransit/database';
import { AccessDenied, type DecisionCaseId } from '@nexttransit/domain';
import type { Reader } from './caller.js';
import { allowed, targetFrom } from './case-access.js';

export async function caseFileRights(transaction: TenantTransaction, reader: Pick<Reader, 'can'>, id: DecisionCaseId): Promise<AttachmentRights> {
  const found = await transaction
    .selectFrom('decision.control_case')
    .select(['asset_id as assetId', 'contract_id as contractId', 'org_node_id as nodeId'])
    .where('id', '=', id)
    .executeTakeFirst();
  if (!found) throw new AccessDenied();
  const target = await targetFrom(transaction, found);
  const decides = await allowed(reader, 'decision_case.decide', target);
  return {
    read: await allowed(reader, 'decision_case.read', target),
    add: decides || (await allowed(reader, 'decision_case.prepare', target)) || (await allowed(reader, 'decision_action.execute', target)),
    manage: decides,
    // Le chef d'atelier instruit un dossier sans lire les dépenses : ni facture ni devis pour lui.
    prices: await reader.can('expense.read', target.site),
  };
}
