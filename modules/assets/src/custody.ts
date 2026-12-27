// Où est chaque équipement, qui l'a, et qui l'avait à une date. Le nom d'une personne ne se montre qu'à qui a le droit
// de le lire (`assignment.read` sur le site), et chaque lecture s'inscrit au carnet. Aucun classement de personnes.
import type { AssetCustodyResponse, CustodyResponse, HolderKind } from '@nexttransit/contracts';
import { recordProcessing, sql, tenantTimeZone, type TenantTransaction } from '@nexttransit/database';
import { AccessDenied, type AssetId, type OrgNodeId, type PersonId } from '@nexttransit/domain';
import { assignmentPurpose } from './assignments.js';
import type { Reader } from './caller.js';

interface HeldBy {
  holderKind: HolderKind | null;
  personId: PersonId | null;
  holderName: string | null;
}
const holderOf = ({ holderKind, holderName }: HeldBy) => (holderKind === null ? null : { kind: holderKind, name: holderName });

/** Inscrit au carnet les personnes dont le nom part vers l'écran. */
const recordNames = (transaction: TenantTransaction, rows: readonly HeldBy[]) =>
  recordProcessing(transaction, {
    operation: 'READ',
    purpose: assignmentPurpose,
    subjectType: 'person',
    subjectIds: [...new Set(rows.flatMap(({ personId, holderName }) => (personId !== null && holderName !== null ? [personId] : [])))],
  });

/** Le détenteur de l'affectation `s` ; le nom d'une personne seulement si `named` est vrai. */
const holderColumns = (named: ReturnType<typeof sql<boolean>>) => sql`
  CASE WHEN s.person_id IS NOT NULL THEN 'PERSON' WHEN s.team_node_id IS NOT NULL THEN 'TEAM' END AS "holderKind",
  s.person_id AS "personId",
  CASE WHEN s.person_id IS NULL THEN team.name WHEN ${named} THEN p.display_name END AS "holderName"`;
const holderJoins = sql`
  LEFT JOIN org.person p ON p.tenant_id = s.tenant_id AND p.id = s.person_id
  LEFT JOIN org.org_node team ON team.tenant_id = s.tenant_id AND team.id = s.team_node_id`;

type Movement = AssetCustodyResponse['movements'][number];
type OpenMovement = NonNullable<AssetCustodyResponse['movement']>;

const movementColumns = sql`
  m.id, json_build_object('id', f.id, 'name', f.name) AS "from", json_build_object('id', t.id, 'name', t.name) AS "to",
  to_json(m.departed_at) #>> '{}' AS "departedAt", m.reason`;
const movementPlaces = sql`
  JOIN org.org_node f ON f.tenant_id = m.tenant_id AND f.id = m.from_node_id
  JOIN org.org_node t ON t.tenant_id = m.tenant_id AND t.id = m.to_node_id`;

/** Les transferts à confirmer, puis le parc avec ceux qui l'ont. */
export async function listCustody(transaction: TenantTransaction, reader: Reader, { limit }: { limit: number }): Promise<CustodyResponse> {
  const readable = reader.visibleNodes('asset.read');
  const managed = reader.visibleNodes('asset.manage');
  // Le site qui reçoit voit ce qui vient vers lui, sans ouvrir la fiche d'un équipement qui n'est pas encore à lui.
  const { rows: enRoute } = await sql<CustodyResponse['enRoute'][number]>`
    SELECT ${movementColumns}, a.id AS "assetId", a.internal_code AS code, c.name AS "className",
      m.to_node_id IN ${managed} AS "canReceive", m.from_node_id IN ${managed} AS "canCancel",
      m.from_node_id IN ${readable} AS "canOpen"
    FROM assets.asset_movement m ${movementPlaces}
    JOIN assets.asset a ON a.tenant_id = m.tenant_id AND a.id = m.asset_id
    JOIN assets.asset_class c ON c.tenant_id = a.tenant_id AND c.id = a.class_id
    WHERE m.arrived_at IS NULL AND m.cancelled_at IS NULL AND (m.from_node_id IN ${readable} OR m.to_node_id IN ${readable})
    ORDER BY m.departed_at, m.id`.execute(transaction);
  const { rows } = await sql<Omit<CustodyResponse['assets'][number], 'holder'> & HeldBy & { held: number; free: number }>`
    SELECT a.id AS "assetId", a.internal_code AS code, c.name AS "className", json_build_object('id', n.id, 'name', n.name) AS site,
      to_json(s.starts_at) #>> '{}' AS since,
      EXISTS (SELECT FROM assets.asset_movement m WHERE m.tenant_id = a.tenant_id AND m.asset_id = a.id
        AND m.arrived_at IS NULL AND m.cancelled_at IS NULL) AS "enRoute",
      (count(s.id) OVER ())::int AS held, (count(*) OVER () - count(s.id) OVER ())::int AS free,
      ${holderColumns(sql<boolean>`e.org_node_id IN ${reader.visibleNodes('assignment.read')}`)}
    FROM assets.asset a
    JOIN assets.asset_class c ON c.tenant_id = a.tenant_id AND c.id = a.class_id
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    JOIN org.org_node n ON n.tenant_id = e.tenant_id AND n.id = e.org_node_id
    LEFT JOIN assets.asset_assignment s ON s.tenant_id = a.tenant_id AND s.asset_id = a.id AND s.ends_at IS NULL AND s.voided_at IS NULL
    ${holderJoins}
    WHERE a.lifecycle <> 'RETIRED' AND e.org_node_id IN ${readable}
    ORDER BY a.internal_code, a.id LIMIT ${limit + 1}`.execute(transaction);
  const shown = rows.slice(0, limit);
  await recordNames(transaction, shown);
  const { rows: rights } = await sql<{ named: boolean }>`
    SELECT EXISTS ${reader.visibleNodes('assignment.read')} AS named`.execute(transaction);
  return {
    enRoute,
    assets: shown.map(({ holderKind, personId, holderName, assetId, code, className, site, since, enRoute: moving }) => ({
      assetId,
      code,
      className,
      site,
      since,
      enRoute: moving,
      holder: holderOf({ holderKind, personId, holderName }),
    })),
    truncated: rows.length > limit,
    held: rows[0]?.held ?? 0,
    free: rows[0]?.free ?? 0,
    canReadNames: rights[0]?.named ?? false,
  };
}

/** Où est un équipement, qui l'a, son historique, et la réponse pour l'instant demandé. */
export async function readAssetCustody(
  transaction: TenantTransaction,
  reader: Reader,
  assetId: AssetId,
  { at, limit }: { at: Date; limit: number },
): Promise<AssetCustodyResponse> {
  const timeZone = await tenantTimeZone(transaction);
  const { rows: found } = await sql<{ code: string; site: { id: OrgNodeId; name: string }; retired: boolean; createdAt: Date; exitedAt: Date | null }>`
    SELECT a.internal_code AS code, json_build_object('id', n.id, 'name', n.name) AS site, a.lifecycle = 'RETIRED' AS retired,
      a.created_at AS "createdAt",
      -- La fin du jour de sortie dit par le client, ou l'heure où la sortie a été écrite si elle vient avant.
      least((a.exited_on + 1)::timestamp AT TIME ZONE ${timeZone}, a.retired_at) AS "exitedAt"
    FROM assets.asset a
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    JOIN org.org_node n ON n.tenant_id = e.tenant_id AND n.id = e.org_node_id
    WHERE a.id = ${assetId} AND e.org_node_id IN ${reader.visibleNodes('asset.read')}`.execute(transaction);
  const asset = found[0];
  if (!asset) throw new AccessDenied();
  const canReadNames = await reader.can('assignment.read', asset.site.id);
  const named = sql<boolean>`${canReadNames}::boolean`;

  // Tout l'historique répond à la question ; l'écran n'en montre que le plus récent.
  const { rows: movements } = await sql<Movement>`
    SELECT ${movementColumns}, to_json(m.arrived_at) #>> '{}' AS "arrivedAt", receiver.display_name AS "receivedBy",
      CASE WHEN m.cancelled_at IS NOT NULL THEN json_build_object('at', to_json(m.cancelled_at) #>> '{}',
        'by', canceller.display_name, 'reason', m.cancel_reason) END AS cancelled
    FROM assets.asset_movement m ${movementPlaces}
    LEFT JOIN iam.tenant_member_view receiver ON receiver.tenant_id = m.tenant_id AND receiver.membership_id = m.received_by
    LEFT JOIN iam.tenant_member_view canceller ON canceller.tenant_id = m.tenant_id AND canceller.membership_id = m.cancelled_by
    WHERE m.asset_id = ${assetId} ORDER BY m.departed_at DESC, m.id DESC`.execute(transaction);
  const { rows: holders } = await sql<Omit<AssetCustodyResponse['assignments'][number], 'holder'> & HeldBy>`
    SELECT s.id, ${holderColumns(named)}, to_json(s.starts_at) #>> '{}' AS "startsAt", to_json(s.ends_at) #>> '{}' AS "endsAt",
      CASE WHEN s.voided_at IS NOT NULL THEN json_build_object('at', to_json(s.voided_at) #>> '{}',
        'by', canceller.display_name, 'reason', CASE WHEN ${named} THEN s.void_reason END) END AS voided
    FROM assets.asset_assignment s ${holderJoins}
    LEFT JOIN iam.tenant_member_view canceller ON canceller.tenant_id = s.tenant_id AND canceller.membership_id = s.voided_by
    WHERE s.asset_id = ${assetId} ORDER BY s.starts_at DESC, s.id DESC`.execute(transaction);

  const instant = at.getTime();
  const holder = holders.find(
    ({ startsAt, endsAt, voided }) => voided === null && Date.parse(startsAt) <= instant && (endsAt === null || instant < Date.parse(endsAt)),
  );
  const shown = holders.slice(0, limit);
  await recordNames(transaction, holder ? [...shown, holder] : shown);
  const current = movements.find(({ arrivedAt, cancelled }) => arrivedAt === null && cancelled === null);
  const movement: OpenMovement | null = current
    ? {
        id: current.id,
        from: current.from,
        to: current.to,
        departedAt: current.departedAt,
        reason: current.reason,
        canReceive: await reader.can('asset.manage', current.to.id),
        canCancel: await reader.can('asset.manage', current.from.id),
      }
    : null;
  return {
    assetId,
    code: asset.code,
    site: asset.site,
    movement,
    answer: { at: at.toISOString(), ...placeAt(movements, asset, instant), holder: holder ? holderOf(holder) : null },
    movements: movements.slice(0, limit),
    assignments: shown.map(({ id, startsAt, endsAt, voided, holderKind, holderName }) => ({
      id,
      startsAt,
      endsAt,
      voided,
      holder: { kind: holderKind ?? 'TEAM', name: holderName },
    })),
    truncated: movements.length > limit || holders.length > limit,
    canTransfer: !asset.retired && (await reader.can('asset.manage', asset.site.id)),
    canAssign: !asset.retired && (await reader.can('assignment.manage', asset.site.id)),
    canReadNames,
  };
}

/** Le site à un instant, d'après les transferts non annulés, du plus récent au plus ancien ; aucun avant tout fait, ni après la sortie. */
function placeAt(
  movements: readonly Movement[],
  asset: { site: { id: OrgNodeId; name: string }; createdAt: Date; exitedAt: Date | null },
  instant: number,
): Pick<AssetCustodyResponse['answer'], 'site' | 'transit' | 'exited'> {
  if (asset.exitedAt !== null && instant >= asset.exitedAt.getTime()) return { site: null, transit: null, exited: true };
  const real = movements.filter(({ cancelled }) => cancelled === null);
  const last = real.find(({ departedAt }) => Date.parse(departedAt) <= instant);
  if (last) {
    const there = last.arrivedAt !== null && Date.parse(last.arrivedAt) <= instant;
    return there ? { site: last.to, transit: null, exited: false } : { site: null, transit: { from: last.from, to: last.to }, exited: false };
  }
  if (instant < asset.createdAt.getTime()) return { site: null, transit: null, exited: false };
  return { site: real.at(-1)?.from ?? asset.site, transit: null, exited: false };
}
