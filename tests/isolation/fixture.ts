// Données fictives écrites par nt_owner, pour les essais d'organisation et de droits.
import { randomBytes, randomUUID } from 'node:crypto';
import type { MembershipStatus, OrgNodeType, TenantStatus } from '@nexttransit/database';
import type {
  AssetClassId,
  AssetId,
  AssetMeterId,
  IngestionBatchId,
  LegalEntityId,
  MembershipId,
  OperationalEntityId,
  OrgNodeId,
  SourceRecordId,
  SourceSystemId,
  TenantId,
  UserId,
} from '@nexttransit/domain';
import type pg from 'pg';
import { inTenant } from './two-tenants.ts';

export async function insert<Id extends string>(
  client: pg.Client,
  table: string,
  row: Record<string, unknown>,
): Promise<Id> {
  const given = Object.entries(row).filter(([, value]) => value !== undefined);
  const columns = given.map(([name]) => name).join(', ');
  const places = given.map((_, index) => `$${String(index + 1)}`).join(', ');
  const { rows } = await client.query<{ id: Id }>(
    `INSERT INTO ${table} (${columns}) VALUES (${places}) RETURNING id`,
    given.map(([, value]) => value),
  );
  const id = rows[0]?.id;
  if (!id) throw new Error(`Rien d'inséré dans ${table}`);
  return id;
}

export const insertTenant = (client: pg.Client, id: string, more: Record<string, unknown> = {}) =>
  insert(client, 'iam.tenant', {
    id,
    tenant_id: id,
    name: 'Client fictif',
    country_code: 'DZ',
    timezone: 'Africa/Algiers',
    currency: 'DZD',
    ...more,
  });

/** Une ligne d'outbox valable pour la base. Le contenu n'est vérifié que par packages/contracts. */
export const outboxRow = (): Record<string, unknown> => ({
  event_type: 'MeterReadingRecorded',
  schema_version: 1,
  idempotency_key: randomUUID(),
  occurred_at: new Date(),
  source_module: 'assets',
  aggregate_type: 'meter_reading',
  aggregate_id: randomUUID(),
  aggregate_version: 1,
  system_actor: 'essai',
  source_channel: 'job',
  correlation_id: randomUUID(),
  payload: {},
});

/** Début et fin, en heures par rapport à maintenant ; négatif dans le passé. */
interface Period {
  from?: number;
  to?: number;
}

export function fixture(owner: pg.Client) {
  const at = (hours: number | undefined) =>
    hours === undefined ? undefined : new Date(Date.now() + hours * 3_600_000);
  const add = <Id extends string>(tenantId: TenantId, table: string, row: Record<string, unknown>) =>
    inTenant(owner, tenantId, () => insert<Id>(owner, table, { tenant_id: tenantId, ...row }));

  const user = (status: 'ACTIVE' | 'DISABLED' = 'ACTIVE') =>
    insert<UserId>(owner, 'iam.user_identity', {
      email: `${randomUUID()}@essai.invalid`,
      display_name: 'Personne fictive',
      status,
    });

  const tenant = async (status: TenantStatus = 'ACTIVE') => {
    const id = randomUUID() as TenantId;
    await inTenant(owner, id, () => insertTenant(owner, id, { status }));
    return id;
  };

  const member = async (
    tenantId: TenantId,
    { status = 'ACTIVE', userId }: { status?: MembershipStatus; userId?: UserId } = {},
  ) => {
    const person = userId ?? (await user());
    const id = await add<MembershipId>(tenantId, 'iam.tenant_membership', {
      user_id: person,
      status,
      joined_at: at(-1),
      revoked_at: status === 'REVOKED' ? at(0) : undefined,
    });
    return { id, userId: person, actor: { kind: 'MEMBER', membershipId: id } as const };
  };

  const node = async (
    tenantId: TenantId,
    type: OrgNodeType,
    parent?: { id: OrgNodeId; type: OrgNodeType },
    { from = -1, to }: Period = {},
  ) => {
    const id = await add<OrgNodeId>(tenantId, 'org.org_node', {
      type,
      parent_id: parent?.id,
      parent_type: parent?.type,
      code: randomUUID(),
      name: 'Nœud fictif',
      valid_from: at(from),
      valid_to: at(to),
    });
    return { id, type };
  };

  const role = (
    tenantId: TenantId,
    membershipId: MembershipId,
    roleCode: string,
    nodeId: OrgNodeId | null,
    { from = -1, to }: Period = {},
  ) =>
    add(tenantId, 'iam.role_assignment', {
      membership_id: membershipId,
      role_code: roleCode,
      scope: nodeId ? 'NODE' : 'TENANT',
      org_node_id: nodeId,
      created_at: at(Math.min(from, 0)),
      valid_from: at(from),
      valid_to: at(to),
    });

  const support = async (
    tenantId: TenantId,
    author: MembershipId,
    nodeId: OrgNodeId | null,
    { from = -1, to = 1, revoked = false, userId }: Period & { revoked?: boolean; userId?: UserId } = {},
  ) => {
    const person = userId ?? (await user());
    const id = await add(tenantId, 'iam.support_access_grant', {
      user_id: person,
      reason: 'Essai',
      scope: nodeId ? 'NODE' : 'TENANT',
      org_node_id: nodeId,
      granted_by: author,
      created_at: at(from),
      expires_at: at(to),
      revoked_at: revoked ? at(0) : undefined,
    });
    return { id, userId: person, actor: { kind: 'SUPPORT', userId: person } as const };
  };

  /** Entité juridique : son nœud et sa fiche. */
  const legalEntity = async (tenantId: TenantId) => {
    const { id: nodeId } = await node(tenantId, 'LEGAL_ENTITY');
    const id = await add<LegalEntityId>(tenantId, 'org.legal_entity', { org_node_id: nodeId });
    return { id, nodeId };
  };

  /** Source de fichiers, dont un membre répond. */
  const source = async (tenantId: TenantId, ownerId?: MembershipId) =>
    add<SourceSystemId>(tenantId, 'ingest.source_system', {
      name: randomUUID(),
      kind: 'FILE',
      source_level: 'N0',
      owner_id: ownerId ?? (await member(tenantId)).id,
    });

  /** Lot déposé, vide, d'une source neuve. */
  const batch = async (tenantId: TenantId) => {
    const author = (await member(tenantId)).id;
    const sourceId = await source(tenantId, author);
    const id = await add<IngestionBatchId>(tenantId, 'ingest.ingestion_batch', {
      source_id: sourceId,
      kind: 'METER_READING',
      legal_entity_id: (await legalEntity(tenantId)).id,
      file_name: 'releves.csv',
      file_hash: randomBytes(32),
      original: Buffer.from('a\n1\n'),
      delimiter: ',',
      headers: '["a"]',
      row_count: 1,
      created_by: author,
    });
    return { id, sourceId, author };
  };

  /** Ligne valide d'un lot contrôlé, prête à être publiée : sa source et sa clé d'idempotence. */
  const checkedRecord = async (tenantId: TenantId) => {
    const { id: batchId, sourceId, author } = await batch(tenantId);
    const key = randomBytes(32);
    const id = await add<SourceRecordId>(tenantId, 'ingest.source_record', {
      batch_id: batchId,
      row_number: 2,
      raw: '["1"]',
    });
    await inTenant(owner, tenantId, async () => {
      await owner.query(
        `INSERT INTO ingest.column_mapping (tenant_id, source_id, kind, version, mapping, created_by)
         VALUES ($1, $2, 'METER_READING', 1, '{}', $3)`,
        [tenantId, sourceId, author],
      );
      await owner.query(
        `UPDATE ingest.source_record SET status = 'VALID', normalized = '{}', idempotency_key = $2 WHERE id = $1`,
        [id, key],
      );
      await owner.query(`UPDATE ingest.ingestion_batch SET mapping_version = 1, status = 'MAPPED' WHERE id = $1`, [batchId]);
      await owner.query(`UPDATE ingest.ingestion_batch SET status = 'CHECKED' WHERE id = $1`, [batchId]);
    });
    return { id, sourceId, key };
  };

  /** Site d'une entité juridique neuve. */
  const site = async (tenantId: TenantId) => {
    const entity = await legalEntity(tenantId);
    return (await node(tenantId, 'SITE', { id: entity.nodeId, type: 'LEGAL_ENTITY' })).id;
  };

  /** Classe d'actif au code neuf, avec ces compteurs, sans limite quotidienne. */
  const assetClass = async (tenantId: TenantId, kinds: string[] = ['KM']) => {
    const id = await add<AssetClassId>(tenantId, 'assets.asset_class', {
      code: `C${randomUUID().replaceAll('-', '').toUpperCase()}`,
      name: 'Classe fictive',
    });
    for (const kind of kinds) await add(tenantId, 'assets.asset_class_meter', { class_id: id, kind });
    return id;
  };

  /** Entité opérationnelle d'un actif, dans un site neuf. */
  const assetEntity = async (tenantId: TenantId) =>
    add<OperationalEntityId>(tenantId, 'org.operational_entity', {
      entity_type: 'ASSET',
      org_node_id: await site(tenantId),
      label: 'Actif fictif',
    });

  /** Actif d'une classe neuve à compteur kilométrique. */
  const asset = async (tenantId: TenantId) => {
    const classId = await assetClass(tenantId);
    const id = await add<AssetId>(tenantId, 'assets.asset', {
      entity_id: await assetEntity(tenantId),
      class_id: classId,
      internal_code: randomUUID(),
    });
    return { id, classId };
  };

  /** Compteur kilométrique d'un actif neuf. */
  const assetMeter = async (tenantId: TenantId) => {
    const { id: assetId, classId } = await asset(tenantId);
    const id = await add<AssetMeterId>(tenantId, 'assets.asset_meter', { asset_id: assetId, class_id: classId, kind: 'KM' });
    return { id, assetId };
  };

  return {
    user,
    tenant,
    member,
    node,
    role,
    support,
    add,
    legalEntity,
    source,
    batch,
    checkedRecord,
    site,
    assetClass,
    assetEntity,
    asset,
    assetMeter,
  };
}
