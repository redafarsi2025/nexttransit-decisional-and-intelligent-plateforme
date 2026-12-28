// Les pièces de la gestion : la facture d'une réparation et le contrat signé. Les photos de l'atelier, le devis du dossier
// à trancher et la pièce signée qui prouve une action sont dans les histoires qu'ils racontent.
import type { ContractsResponse, ExpensesResponse } from '@nexttransit/contracts';
import { demoDocument } from '../files.ts';
import type { Chapter, Stage, Story } from '../story.ts';

async function* papers({ sector, calendar, ids, get, attach }: Stage): Story {
  yield [1, '16:20'];
  const asset = ids.assets.get(sector.cast.repeat) ?? '';
  const { items: expenses } = await get<ExpensesResponse>('finances', `/expenses?asset=${asset}&from=${calendar.day(126)}&to=${calendar.day(123)}`);
  const repaired = expenses.find(({ invoiceNumber }) => invoiceNumber === 'FA-DEMO-0117');
  if (!repaired) throw new Error('Démonstration : facture FA-DEMO-0117 absente');
  await attach('finances', { target: 'EXPENSE', targetId: repaired.id }, demoDocument('INVOICE', 'Facture FA-DEMO-0117', [`Total : ${repaired.amount} ${repaired.currency}`]));
  const { items: contracts } = await get<ContractsResponse>('finances', '/contracts');
  const [signed] = contracts;
  if (!signed) throw new Error('Démonstration : aucun contrat');
  await attach('finances', { target: 'CONTRACT', targetId: signed.id }, demoDocument('SIGNED_DOCUMENT', `Contrat ${signed.code}`, [signed.title]));
}

export const attachments: Chapter = (stage) => [papers(stage)];
