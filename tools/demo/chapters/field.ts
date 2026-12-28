// La saisie sans réseau (mission 3.8) laisse deux choses à trancher en direct : la même panne signalée par deux personnes,
// et un ordre démarré depuis un téléphone resté sans réseau, alors que l'atelier attendait déjà la pièce.
import type { WorkOrdersResponse } from '@nexttransit/contracts';
import { idOf, type Chapter, type Stage, type Story } from '../story.ts';

async function* sameBreakdown({ sector, calendar, ids, post }: Stage): Story {
  yield [1, '18:10'];
  // Après le signalement du conducteur, en arabe et sans système : le technicien voit la même chose au retour au dépôt.
  await post('technicien', `/assets/${idOf(ids.assets, sector.cast.toTriage)}/defects`, {
    severity: 'MEDIUM',
    systemCode: null,
    description: sector.texts.sameDefect,
    observedAt: calendar.moment(calendar.isRest(1) ? 2 : 1, '17:50'),
    immobilize: false,
  });
}

async function* latePhone({ sector, ids, get, post }: Stage): Story {
  yield [1, '18:20'];
  const assetId = idOf(ids.assets, sector.cast.repeat);
  const { items } = await get<WorkOrdersResponse>('atelier', `/assets/${assetId}/work-orders`);
  const order = items.find(({ status }) => status === 'WAITING_PARTS');
  if (!order) throw new Error('Démonstration : aucun ordre en attente de pièce');
  // Ce que le téléphone avait lu le matin de la panne : l'ordre venait d'être approuvé.
  await post('atelier', `/work-orders/${order.id}/status`, { to: 'IN_PROGRESS', reason: null, seen: { status: 'APPROVED', step: 1 } });
}

export const field: Chapter = (stage) => [sameBreakdown(stage), latePhone(stage)];
