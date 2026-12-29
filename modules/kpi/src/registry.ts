// Le registre : une définition par indicateur, avec sa version, commune à tous les clients ; la cible et le responsable,
// choisis par chaque client. Il ne sait rien des métiers : les modules calculent, l'application les réunit.
import type { IndicatorCode, IndicatorPermission, IndicatorsResponse } from '@nexttransit/contracts';
import { activeTenant, recordProcessing, sql, type TenantTransaction } from '@nexttransit/database';
import { AccessDenied, type MembershipId, type OrgNodeId } from '@nexttransit/domain';
import { translated, type Caller, type Reader } from './caller.js';

type Listed = IndicatorsResponse['indicators'][number];
export type IndicatorDefinition = Omit<Listed, 'readable'> & { permissions: IndicatorPermission[] };

async function definitionsOf(transaction: TenantTransaction, code: IndicatorCode | null): Promise<IndicatorDefinition[]> {
  const { rows } = await sql<IndicatorDefinition>`
    SELECT d.code, v.version, to_char(v.since, 'YYYY-MM-DD') AS since, v.assumption, d.domain, d.steward, d.unit,
      d.direction, d.nature, d.aggregation, d.subjects, d.accepts_target AS "acceptsTarget", d.highlighted, d.permissions,
      trim_scale(s.target)::text AS target,
      CASE WHEN s.responsible_id IS NOT NULL THEN
        json_build_object('membershipId', s.responsible_id, 'name', m.display_name) END AS responsible,
      CASE WHEN s.id IS NOT NULL THEN json_build_object('at', s.created_at, 'name', w.display_name) END AS "setBy"
    FROM kpi.kpi_definition d
    CROSS JOIN LATERAL (
      SELECT * FROM kpi.kpi_version v WHERE v.kpi_code = d.code ORDER BY v.version DESC LIMIT 1
    ) v
    -- La dernière ligne écrite vaut ; RLS borne au client.
    LEFT JOIN LATERAL (
      SELECT * FROM kpi.kpi_setting s WHERE s.kpi_code = d.code ORDER BY s.created_at DESC, s.id DESC LIMIT 1
    ) s ON true
    LEFT JOIN iam.tenant_member_view m
      ON m.tenant_id = s.tenant_id AND m.membership_id = s.responsible_id AND m.status = 'ACTIVE'
    LEFT JOIN iam.tenant_member_view w
      ON w.tenant_id = s.tenant_id AND w.membership_id = s.created_by AND w.status = 'ACTIVE'
    WHERE ${code}::text IS NULL OR d.code = ${code}
    ORDER BY d.position`.execute(transaction);
  return rows;
}

export async function readDefinition(transaction: TenantTransaction, code: IndicatorCode): Promise<IndicatorDefinition> {
  const [found] = await definitionsOf(transaction, code);
  if (!found) throw new Error(`Indicateur ${code} absent du registre`);
  return found;
}

/** Un indicateur qui a une cible chez ce client, et qui en répond : ce qu'il faut pour vérifier la cible, sans aucun nom. */
export type IndicatorTarget = Pick<
  IndicatorDefinition,
  'code' | 'version' | 'assumption' | 'subjects' | 'unit' | 'nature' | 'direction' | 'permissions'
> & { target: string; responsibleId: MembershipId | null };

export async function listTargets(transaction: TenantTransaction): Promise<IndicatorTarget[]> {
  const { rows } = await sql<IndicatorTarget>`
    SELECT d.code, v.version, v.assumption, d.subjects, d.unit, d.nature, d.direction, d.permissions,
      trim_scale(s.target)::text AS target, s.responsible_id AS "responsibleId"
    FROM kpi.kpi_definition d
    CROSS JOIN LATERAL (
      SELECT * FROM kpi.kpi_version v WHERE v.kpi_code = d.code ORDER BY v.version DESC LIMIT 1
    ) v
    CROSS JOIN LATERAL (
      SELECT * FROM kpi.kpi_setting s WHERE s.kpi_code = d.code ORDER BY s.created_at DESC, s.id DESC LIMIT 1
    ) s
    WHERE d.accepts_target AND s.target IS NOT NULL ORDER BY d.position`.execute(transaction);
  return rows;
}

/** Les définitions se lisent par tout membre du client ; un chiffre demande les droits de ses données. */
export async function listIndicators(transaction: TenantTransaction, reader: Reader): Promise<IndicatorsResponse> {
  const definitions = await definitionsOf(transaction, null);
  const held = await reader.somewhere();
  const canManage = await reader.can('indicator.manage', null);
  const { rows: members } = canManage
    ? await sql<{ membershipId: MembershipId; name: string }>`
        SELECT m.membership_id AS "membershipId", m.display_name AS name FROM iam.tenant_member_view m
        WHERE m.status = 'ACTIVE' ORDER BY m.display_name, m.membership_id`.execute(transaction)
    : { rows: [] };
  await recordProcessing(transaction, {
    operation: 'READ',
    purpose: 'indicator_administration',
    subjectType: 'membership',
    subjectIds: members.map(({ membershipId }) => membershipId),
  });
  return {
    indicators: definitions.map(({ permissions, ...definition }) => ({
      ...definition,
      readable: permissions.every((permission) => held.has(permission)),
    })),
    canManage,
    members,
  };
}

/** Les indicateurs que le registre met en avant, lisibles par la personne et calculables pour tout son périmètre, dans leur ordre. */
export async function highlightedIndicators(transaction: TenantTransaction, reader: Reader, { limit }: { limit: number }): Promise<IndicatorCode[]> {
  const held = await reader.somewhere();
  return (await definitionsOf(transaction, null))
    .filter(({ highlighted, subjects, permissions }) => highlighted && subjects.includes('ALL') && permissions.every((one) => held.has(one)))
    .slice(0, limit)
    .map(({ code }) => code);
}

/** Fixe la cible et le responsable ; `null` les retire. Les anciens réglages restent. */
export async function setIndicator(
  transaction: TenantTransaction,
  caller: Caller,
  code: IndicatorCode,
  { target, responsibleId }: { target: string | null; responsibleId: MembershipId | null },
): Promise<void> {
  if (!(await caller.can('indicator.manage', null))) throw new AccessDenied();
  await translated(() =>
    transaction
      .insertInto('kpi.kpi_setting')
      .values({
        tenant_id: activeTenant,
        kpi_code: code,
        target,
        responsible_id: responsibleId,
        created_by: caller.membershipId,
      })
      .execute(),
  );
}

/** `node` à `null` : tout ce que la personne lit. Refus si une seule des permissions des données manque. */
export async function demandReadable(
  reader: Reader,
  { permissions }: IndicatorDefinition,
  node: OrgNodeId | null,
): Promise<void> {
  if (node === null) {
    const held = await reader.somewhere();
    if (!permissions.every((permission) => held.has(permission))) throw new AccessDenied();
    return;
  }
  for (const permission of permissions) if (!(await reader.can(permission, node))) throw new AccessDenied();
}
