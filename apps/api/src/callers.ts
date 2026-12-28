// Qui agit, pour les modules : la session dit le client et l'acteur, le module identity dit les droits, relus en
// base dans la transaction. Rien de ce qui arrive dans la requête ne désigne le client ni la personne.
import type { Caller as AssetsCaller, Reader as AssetsReader } from '@nexttransit/assets';
import type { Caller as CommercialCaller, Reader as CommercialReader } from '@nexttransit/commercial';
import type { TenantTransaction } from '@nexttransit/database';
import type { Caller as DecisionCaller, Reader as DecisionReader } from '@nexttransit/decision';
import type { MembershipId } from '@nexttransit/domain';
import { authorize, membersWith, type Actor, type Session } from '@nexttransit/identity';
import type { Caller as ImportCaller, Reader as ImportReader } from '@nexttransit/ingestion';
import type { Caller as IndicatorCaller, Reader as IndicatorReader } from '@nexttransit/kpi';
import type { Caller as MaintenanceCaller, Reader as MaintenanceReader } from '@nexttransit/maintenance';
import type { Caller as OrganizationCaller, PeopleCaller, PositionCaller } from '@nexttransit/organization';
import type { Caller as TelemetryCaller, Reader as TelemetryReader } from '@nexttransit/telemetry';
import { Refusal } from './refusal.js';

/** Une écriture est signée par une appartenance : un accès support lit, il n'écrit pas chez le client. */
function membershipOf(actor: Actor): MembershipId {
  if (actor.kind !== 'MEMBER') throw new Refusal(403, 'access_denied');
  return actor.membershipId;
}

export function readers(transaction: TenantTransaction, actor: Actor) {
  const authorization = authorize(transaction, actor);
  const assets: AssetsReader = {
    visibleNodes: (permission) => authorization.visibleNodes(permission),
    can: (permission, node) => authorization.can(permission, node),
  };
  const imports: ImportReader = { can: (permission, node) => authorization.can(permission, node) };
  const maintenance: MaintenanceReader = {
    visibleNodes: (permission) => authorization.visibleNodes(permission),
    can: (permission, node) => authorization.can(permission, node),
    self: actor.kind === 'MEMBER' ? actor.membershipId : null,
  };
  const decisions: DecisionReader = {
    membersWith: (permissions, node) => membersWith(transaction, permissions, node),
    visibleNodes: (permission) => authorization.visibleNodes(permission),
    can: (permission, node) => authorization.can(permission, node),
    self: actor.kind === 'MEMBER' ? actor.membershipId : null,
  };
  const contracts: CommercialReader = {
    visibleNodes: (permission) => authorization.visibleNodes(permission),
    can: (permission, node) => authorization.can(permission, node),
    self: actor.kind === 'MEMBER' ? actor.membershipId : null,
  };
  const indicators: IndicatorReader = {
    can: (permission, node) => authorization.can(permission, node),
    somewhere: async () => new Set(await authorization.somewhere()),
  };
  const telemetry: TelemetryReader = {
    visibleNodes: (permission) => authorization.visibleNodes(permission),
    can: (permission, node) => authorization.can(permission, node),
  };
  return { authorization, assets, imports, maintenance, decisions, contracts, indicators, telemetry };
}

export function writers(transaction: TenantTransaction, actor: Actor, session: Session) {
  const membershipId = membershipOf(actor);
  const authorization = authorize(transaction, actor);
  const assets: AssetsCaller = {
    membershipId,
    userId: session.userId,
    channel: 'web',
    can: (permission, node) => authorization.can(permission, node),
    visibleNodes: (permission) => authorization.visibleNodes(permission),
  };
  const imports: ImportCaller = { membershipId, can: (permission, node) => authorization.can(permission, node) };
  const organization: OrganizationCaller = { membershipId, can: (permission, node) => authorization.can(permission, node) };
  const people: PeopleCaller = {
    membershipId,
    can: (permission, node) => authorization.can(permission, node),
    visibleNodes: (permission) => authorization.visibleNodes(permission),
  };
  const positions: PositionCaller = { membershipId, can: (permission, node) => authorization.can(permission, node) };
  const maintenance: MaintenanceCaller = {
    membershipId,
    userId: session.userId,
    channel: 'web',
    self: membershipId,
    can: (permission, node) => authorization.can(permission, node),
    visibleNodes: (permission) => authorization.visibleNodes(permission),
  };
  const decisions: DecisionCaller = {
    membersWith: (permissions, node) => membersWith(transaction, permissions, node),
    membershipId,
    userId: session.userId,
    channel: 'web',
    self: membershipId,
    can: (permission, node) => authorization.can(permission, node),
    visibleNodes: (permission) => authorization.visibleNodes(permission),
  };
  const contracts: CommercialCaller = {
    membershipId,
    self: membershipId,
    can: (permission, node) => authorization.can(permission, node),
    visibleNodes: (permission) => authorization.visibleNodes(permission),
  };
  const indicators: IndicatorCaller = {
    membershipId,
    can: (permission, node) => authorization.can(permission, node),
    somewhere: async () => new Set(await authorization.somewhere()),
  };
  const telemetry: TelemetryCaller = {
    membershipId,
    can: (permission, node) => authorization.can(permission, node),
    visibleNodes: (permission) => authorization.visibleNodes(permission),
  };
  return { assets, imports, organization, people, positions, maintenance, decisions, contracts, indicators, telemetry, uploads: { membershipId } };
}
