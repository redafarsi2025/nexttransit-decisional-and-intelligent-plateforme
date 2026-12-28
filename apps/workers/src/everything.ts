import { sql } from '@nexttransit/database';
import type { OrgNodeId } from '@nexttransit/domain';

/** Le moteur lit tout le client : les droits se vérifient à la lecture des alertes, pas à leur calcul. */
export const everything = {
  visibleNodes: () => sql<OrgNodeId>`(SELECT n.id FROM org.org_node n)`,
  can: () => Promise.resolve(true),
  self: null,
};
