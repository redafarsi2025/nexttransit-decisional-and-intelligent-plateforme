// Accueil de chaque personne, première partie (§31.5, §31.7, §31.8 ; mission 3.29). Il réunit ce que chaque module dit
// attendre un geste d'elle, dans une seule transaction et avec ses droits du moment. Aucun rôle n'est nommé ici : la
// question, les cartes et leur ordre viennent des permissions. Rien n'est écrit.
import { listMeteredAssets } from '@nexttransit/assets';
import { listLimits, type HomeCard, type HomeQuestion, type HomeResponse, type HomeStep } from '@nexttransit/contracts';
import type { TenantTransaction } from '@nexttransit/database';
import { alertTriage, awaitedAlerts, awaitedCases, awaitedFollowUp } from '@nexttransit/decision';
import type { Permission, Session } from '@nexttransit/identity';
import { highlightedIndicators } from '@nexttransit/kpi';
import {
  awaitedServices,
  countServicePlans,
  countToSettle,
  hasDefect,
  listDefectsToTriage,
  listOpenOrders,
  listStoppedAssets,
  serviceDuesOf,
  serviceUsageDays,
} from '@nexttransit/maintenance';
import { listPlaces } from '@nexttransit/organization';
import { Controller, Get, Inject } from '@nestjs/common';
import { CurrentSession } from './access.guard.js';
import { Backend } from './backend.js';
import { readers } from './callers.js';
import { defectLine, orderLine, stoppedLine } from './maintenance.controller.js';
import { itemOf } from './service-plans.controller.js';

type Kind = HomeCard['kind'];
type Held = (...wanted: Permission[]) => boolean;
type Reader = ReturnType<typeof readers>;
const limit = listLimits.homeLines;

/** Ce que la personne vient chercher (§31.8) : le geste qui engage le plus parmi ceux qu'elle a le droit de faire. */
export function questionOf(held: Held): HomeQuestion {
  if (held('decision_case.decide')) return 'DECIDE';
  if (held('work_order.release', 'work_order.manage', 'defect.triage')) return 'WORKSHOP';
  if (held('work_order.execute')) return 'REPAIR';
  if (held('alert.treat', 'decision_case.prepare', 'decision_action.execute')) return 'TREAT';
  return held('defect.report') ? 'REPORT' : 'READ';
}

/** L'ordre des cartes : ce que la personne doit trancher d'abord, les chiffres à la fin. */
export const cardOrder: Record<HomeQuestion, readonly Kind[]> = {
  DECIDE: ['CASES', 'FOLLOW_UP', 'ALERTS', 'ORDERS', 'DEFECTS', 'SERVICES', 'SETTLE', 'STOPPED', 'FIGURES'],
  WORKSHOP: ['ORDERS', 'DEFECTS', 'SETTLE', 'SERVICES', 'ALERTS', 'FOLLOW_UP', 'CASES', 'STOPPED', 'FIGURES'],
  REPAIR: ['ORDERS', 'SETTLE', 'SERVICES', 'DEFECTS', 'ALERTS', 'FOLLOW_UP', 'CASES', 'STOPPED', 'FIGURES'],
  TREAT: ['FOLLOW_UP', 'CASES', 'ALERTS', 'ORDERS', 'DEFECTS', 'SERVICES', 'SETTLE', 'STOPPED', 'FIGURES'],
  REPORT: ['STOPPED', 'SETTLE', 'ORDERS', 'DEFECTS', 'SERVICES', 'ALERTS', 'FOLLOW_UP', 'CASES', 'FIGURES'],
  READ: ['STOPPED', 'ORDERS', 'DEFECTS', 'SERVICES', 'SETTLE', 'ALERTS', 'FOLLOW_UP', 'CASES', 'FIGURES'],
};

@Controller()
export class HomeController {
  constructor(@Inject(Backend) private readonly backend: Backend) {}

  @Get('home')
  home(@CurrentSession() session: Session): Promise<HomeResponse> {
    return this.backend.inActiveTenant(session, async (transaction, actor) => {
      const reader = readers(transaction, actor);
      const permissions = new Set(await reader.authorization.somewhere());
      const held: Held = (...wanted) => wanted.some((one) => permissions.has(one));
      const question = questionOf(held);
      const services = held('asset.read') ? await serviceState(transaction, reader) : null;
      const start = services === null ? null : await firstSteps(transaction, reader, services);
      const cards = await cardsOf(transaction, reader, held, services);
      return {
        readAt: new Date().toISOString(),
        question,
        scope: await scopeOf(transaction, reader, held),
        canRecord: held('meter.record', 'defect.report'),
        triage: held('alert.read') ? await alertTriage(transaction, reader.decisions) : [],
        start,
        cards: cardOrder[question].flatMap((kind) => {
          // Un client qui s'installe n'a encore aucun chiffre à lire : son parcours prend cette place.
          if (kind === 'FIGURES' && start !== null) return [];
          return cards.find((card) => card.kind === kind) ?? [];
        }),
      };
    });
  }
}

/** Au plus huit cartes : les équipements à l'arrêt ne se montrent qu'à qui n'a pas la carte des ordres, qui les met déjà en tête. */
async function cardsOf(transaction: TenantTransaction, reader: Reader, held: Held, services: Services | null): Promise<HomeCard[]> {
  const { decisions, maintenance, indicators } = reader;
  const cards: HomeCard[] = [];
  if (held('decision_case.decide', 'decision_case.prepare')) {
    const { lines, ...counts } = await awaitedCases(transaction, decisions, { limit });
    cards.push({ kind: 'CASES', ...counts, lines: lines.map((line) => ({ ...line, dueAt: line.dueAt.toISOString() })) });
  }
  if (held('decision_case.decide', 'decision_action.execute')) {
    cards.push({ kind: 'FOLLOW_UP', ...(await awaitedFollowUp(transaction, decisions, { limit })) });
  }
  if (held('alert.treat')) {
    const { lines, checkedAt, ...counts } = await awaitedAlerts(transaction, decisions, { limit });
    cards.push({
      kind: 'ALERTS',
      ...counts,
      checkedAt: checkedAt?.toISOString() ?? null,
      lines: lines.map((line) => ({ ...line, dueAt: line.dueAt?.toISOString() ?? null })),
    });
  }
  if (held('work_order.release', 'work_order.manage', 'work_order.execute')) {
    const { items, waiting } = await listOpenOrders(transaction, maintenance, { show: 'mine', limit });
    cards.push({ kind: 'ORDERS', ...waiting, lines: items.map(orderLine) });
  } else if (held('asset.read')) {
    const { total, items } = await listStoppedAssets(transaction, maintenance, { limit });
    cards.push({ kind: 'STOPPED', stopped: total, lines: items.map(stoppedLine) });
  }
  if (held('defect.triage')) {
    const { total, items } = await listDefectsToTriage(transaction, maintenance, { limit });
    cards.push({ kind: 'DEFECTS', toTriage: total, lines: items.map(defectLine) });
  }
  if (held('defect.triage', 'downtime.declare', 'work_order.execute', 'work_order.manage')) {
    const { toSettle, lines } = await countToSettle(transaction, maintenance, { limit });
    cards.push({ kind: 'SETTLE', toSettle, lines: lines.map((line) => ({ ...line, since: line.since.toISOString() })) });
  }
  if (held('work_order.propose') && services !== null) {
    const { waiting, dues, assetsWithoutPlan, plans } = services;
    cards.push({
      kind: 'SERVICES',
      waiting: waiting.length,
      overdue: waiting.filter(({ state }) => state === 'OVERDUE').length,
      unsure: dues.filter(({ state, likelyReached }) => state === 'UNKNOWN' || likelyReached).length,
      plans,
      assetsWithoutPlan,
      lines: waiting.slice(0, limit).map(itemOf),
    });
  }
  const codes = await highlightedIndicators(transaction, indicators, { limit });
  if (codes.length > 0) cards.push({ kind: 'FIGURES', codes });
  return cards;
}

type Services = Awaited<ReturnType<typeof serviceState>>;
async function serviceState(transaction: TenantTransaction, { assets, maintenance }: Reader) {
  const plans = await countServicePlans(transaction, maintenance);
  const equipment = await listMeteredAssets(transaction, assets, { usageDays: await serviceUsageDays(transaction) });
  const { dues, assetsWithoutPlan } = await serviceDuesOf(transaction, equipment);
  return { plans, equipment, dues, assetsWithoutPlan, waiting: await awaitedServices(transaction, maintenance, equipment, dues) };
}

/** Le parcours d'un nouveau client (§31.7), pour qui a le droit de l'installer ; `null` une fois les cinq pas faits. */
async function firstSteps(
  transaction: TenantTransaction,
  { authorization, maintenance }: Reader,
  { equipment, plans }: Services,
): Promise<HomeResponse['start']> {
  if (!(await authorization.can('organization.manage', null))) return null;
  const done: Record<HomeStep, boolean> = {
    ORGANIZATION: (await listPlaces(transaction, authorization.visibleNodes('organization.read'))).some(({ type, closed }) => type === 'SITE' && !closed),
    ASSETS: equipment.length > 0,
    READINGS: equipment.some(({ meters }) => meters.some(({ last }) => last !== null)),
    PLAN: plans > 0,
    DEFECT: await hasDefect(transaction, maintenance),
  };
  const steps = (['ORGANIZATION', 'ASSETS', 'READINGS', 'PLAN', 'DEFECT'] as const).map((step) => ({ step, done: done[step] }));
  return steps.every((step) => step.done) ? null : steps;
}

/** Les lieux les plus hauts du périmètre : ceux dont le lieu au-dessus n'en fait pas partie. */
async function scopeOf(transaction: TenantTransaction, { authorization }: Reader, held: Held): Promise<HomeResponse['scope']> {
  const places = await listPlaces(transaction, authorization.visibleNodes(held('asset.read') ? 'asset.read' : 'organization.read'));
  const known = new Set(places.map(({ id }) => id));
  const tops = places.filter(({ parentId, closed }) => !closed && (parentId === null || !known.has(parentId))).map(({ name }) => name);
  return { places: tops.slice(0, listLimits.homePlaces), more: Math.max(0, tops.length - listLimits.homePlaces) };
}
