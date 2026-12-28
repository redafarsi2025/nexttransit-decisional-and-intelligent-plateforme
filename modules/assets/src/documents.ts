// Documents d'un équipement et leurs échéances (§20, M-04, S-FL-09). Le client dit quelles sortes il suit, avec quel
// préavis, et ce que chaque classe exige : sans cela, rien n'est dit « bientôt » ni « absent ». Un renouvellement est un
// nouveau document ; une erreur s'écarte avec son motif. L'alerte est la règle CAE-05 (findings.ts).
import { documentCover, type Cover, type CoverDocument } from '@nexttransit/calculation-engine';
import {
  documentStates,
  type AssetDocumentRequest,
  type AssetDocumentsResponse,
  type DocumentNature,
  type DocumentsQuery,
  type DocumentsResponse,
  type DocumentTypesResponse,
} from '@nexttransit/contracts';
import { activeTenant, sql, tenantToday, type TenantTransaction } from '@nexttransit/database';
import {
  AccessDenied,
  type AssetClassId,
  type AssetDocumentId,
  type AssetId,
  type DocumentTypeId,
  type OperationalEntityId,
  type OrgNodeId,
} from '@nexttransit/domain';
import { randomUUID } from 'node:crypto';
import { translated, type AssetRefusal, type Caller, type Reader } from './caller.js';
import { recordAssetEvent } from './outbox.js';
import { assetPlace, placeOf } from './places.js';
import { calendarDate, optionalName, requiredName } from './values.js';

const refusals: Record<string, AssetRefusal> = {
  document_type_open_name_key: 'assets.document_type_exists',
  document_type_closed: 'assets.document_type_closed',
  document_ended: 'assets.document_withdrawn',
  document_asset_retired: 'assets.asset_retired',
};

// ————— Ce que suit le client —————

/** Sortes de documents et classes qui les exigent : un réglage de tout le client, sans donnée personnelle. */
export async function listDocumentTypes(transaction: TenantTransaction, reader: Reader): Promise<DocumentTypesResponse> {
  if (!(await reader.can('asset.read', null))) {
    const { rows } = await sql<{ allowed: boolean }>`
      SELECT EXISTS ${reader.visibleNodes('asset.read')} AS allowed`.execute(transaction);
    if (rows[0]?.allowed !== true) throw new AccessDenied();
  }
  const { rows: items } = await sql<DocumentTypesResponse['items'][number]>`
    SELECT t.id, t.nature, t.name, t.notice_days AS "noticeDays", t.closed_at IS NOT NULL AS closed,
      coalesce((SELECT json_agg(r.class_id) FROM assets.document_requirement r
        WHERE r.tenant_id = t.tenant_id AND r.type_id = t.id AND r.ended_at IS NULL), '[]') AS "requiredFor"
    FROM assets.document_type t ORDER BY t.closed_at IS NOT NULL, t.name_key, t.id`.execute(transaction);
  const classes = await transaction.selectFrom('assets.asset_class').select(['id', 'code', 'name']).orderBy('name').orderBy('id').execute();
  return { items, classes, canManage: await reader.can('asset.manage', null) };
}

async function demandSettings(caller: Caller): Promise<void> {
  if (!(await caller.can('asset.manage', null))) throw new AccessDenied();
}

export async function addDocumentType(
  transaction: TenantTransaction,
  caller: Caller,
  { nature, name, noticeDays }: { nature: DocumentNature; name: string; noticeDays: number | null },
): Promise<DocumentTypeId> {
  await demandSettings(caller);
  const values = { nature, name: requiredName(name), notice_days: noticeDays };
  const { id } = await translated(
    () =>
      transaction
        .insertInto('assets.document_type')
        .values({ tenant_id: activeTenant, ...values, created_by: caller.membershipId })
        .returning('id')
        .executeTakeFirstOrThrow(),
    refusals,
  );
  return id;
}

/** `null` : plus de préavis, « bientôt » ne se juge plus. L'ancienne valeur reste au journal d'audit. */
export async function setDocumentNotice(
  transaction: TenantTransaction,
  caller: Caller,
  id: DocumentTypeId,
  noticeDays: number | null,
): Promise<void> {
  await demandSettings(caller);
  await changeType(transaction, id, { notice_days: noticeDays });
}

/** Le client ne suit plus ce document. Ceux déjà écrits restent dans l'historique, et plus aucune classe ne l'exige. */
export async function closeDocumentType(transaction: TenantTransaction, caller: Caller, id: DocumentTypeId): Promise<void> {
  await demandSettings(caller);
  await changeType(transaction, id, { closed_by: caller.membershipId });
  await transaction
    .updateTable('assets.document_requirement')
    .set({ ended_by: caller.membershipId })
    .where('type_id', '=', id)
    .where('ended_at', 'is', null)
    .execute();
}

async function changeType(
  transaction: TenantTransaction,
  id: DocumentTypeId,
  values: { notice_days: number | null } | { closed_by: Caller['membershipId'] },
): Promise<void> {
  const changed = await translated(
    () => transaction.updateTable('assets.document_type').set(values).where('id', '=', id).executeTakeFirst(),
    { document_ended: 'assets.document_type_closed' },
  );
  if (changed.numUpdatedRows === 0n) throw new AccessDenied();
}

/** Dit si chaque équipement d'une classe doit avoir ce document. Redire la même chose ne change rien. */
export async function requireDocument(
  transaction: TenantTransaction,
  caller: Caller,
  { classId, typeId, required }: { classId: AssetClassId; typeId: DocumentTypeId; required: boolean },
): Promise<void> {
  await demandSettings(caller);
  const known = await transaction.selectFrom('assets.asset_class').select('id').where('id', '=', classId).executeTakeFirst();
  // Le verrou fait passer deux demandes de la même sorte l'une après l'autre.
  const type = await transaction.selectFrom('assets.document_type').select('id').where('id', '=', typeId).forNoKeyUpdate().executeTakeFirst();
  if (!known || !type) throw new AccessDenied();
  const open = await transaction
    .selectFrom('assets.document_requirement')
    .select('id')
    .where('class_id', '=', classId)
    .where('type_id', '=', typeId)
    .where('ended_at', 'is', null)
    .executeTakeFirst();
  if (required && !open) {
    await translated(
      () =>
        transaction
          .insertInto('assets.document_requirement')
          .values({ tenant_id: activeTenant, class_id: classId, type_id: typeId, created_by: caller.membershipId })
          .execute(),
      refusals,
    );
  }
  if (!required && open) {
    await transaction.updateTable('assets.document_requirement').set({ ended_by: caller.membershipId }).where('id', '=', open.id).execute();
  }
}

// ————— Documents d'un équipement —————

export async function addDocument(
  transaction: TenantTransaction,
  caller: Caller,
  assetId: AssetId,
  { typeId, reference, issuer, validFrom, expiresOn, withoutExpiry }: AssetDocumentRequest,
): Promise<AssetDocumentId> {
  const asset = await assetPlace(transaction, assetId);
  if (!(await caller.can('asset.manage', asset.site))) throw new AccessDenied();
  const type = await transaction.selectFrom('assets.document_type').select('nature').where('id', '=', typeId).executeTakeFirst();
  if (!type) throw new AccessDenied();
  const created = await translated(
    () =>
      transaction
        .insertInto('assets.asset_document')
        .values({
          tenant_id: activeTenant,
          asset_id: assetId,
          type_id: typeId,
          reference: optionalName(reference),
          issuer: optionalName(issuer),
          valid_from: calendarDate(validFrom),
          expires_on: calendarDate(expiresOn),
          without_expiry: withoutExpiry,
          created_by: caller.membershipId,
        })
        .returning(['id', 'created_at'])
        .executeTakeFirstOrThrow(),
    refusals,
  );
  const place = await placeOf(transaction, asset.site);
  await recordAssetEvent(transaction, {
    type: 'AssetDocumentAdded',
    aggregateType: 'asset_document',
    aggregateId: created.id,
    aggregateVersion: 1,
    payload: { documentId: created.id, typeId, nature: type.nature, validFrom, expiresOn },
    occurredAt: created.created_at,
    actor: caller.userId,
    legalEntityId: place?.legalEntityId ?? null,
    site: asset.site,
    provenance: { channel: caller.channel, correlationId: randomUUID() },
  });
  return created.id;
}

/** Écarte un document écrit par erreur. Il reste dans l'historique, avec le motif, et ne compte plus. */
export async function withdrawDocument(
  transaction: TenantTransaction,
  caller: Caller,
  id: AssetDocumentId,
  reason: string,
): Promise<void> {
  const document = await transaction.selectFrom('assets.asset_document').select('asset_id').where('id', '=', id).executeTakeFirst();
  if (!document) throw new AccessDenied();
  const asset = await assetPlace(transaction, document.asset_id);
  if (!(await caller.can('asset.manage', asset.site))) throw new AccessDenied();
  await translated(
    () =>
      transaction
        .updateTable('assets.asset_document')
        .set({ withdrawn_by: caller.membershipId, withdrawn_reason: reason })
        .where('id', '=', id)
        .execute(),
    refusals,
  );
}

interface Tracked {
  assetId: AssetId;
  entityId: OperationalEntityId;
  code: string;
  className: string;
  place: string;
  type: { id: DocumentTypeId; nature: DocumentNature; name: string; noticeDays: number | null };
  required: boolean;
  documents: CoverDocument[];
}

/**
 * Chaque couple équipement et sorte de document à suivre : ce que sa classe exige, et ce que quelqu'un a écrit. Une
 * sorte que le client ne suit plus n'y est pas, un document écarté non plus.
 */
export async function trackedOf(
  transaction: TenantTransaction,
  reader: Reader,
  { assetId = null, typeId = null }: { assetId?: AssetId | null; typeId?: string | null },
): Promise<Tracked[]> {
  const { rows } = await sql<Tracked>`
    SELECT a.id AS "assetId", a.entity_id AS "entityId", a.internal_code AS code, c.name AS "className", n.name AS place,
      json_build_object('id', t.id, 'nature', t.nature, 'name', t.name, 'noticeDays', t.notice_days) AS type,
      need.required, coalesce(d.documents, '[]') AS documents
    FROM assets.asset a
    JOIN assets.asset_class c ON c.tenant_id = a.tenant_id AND c.id = a.class_id
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    JOIN org.org_node n ON n.tenant_id = e.tenant_id AND n.id = e.org_node_id
    JOIN assets.document_type t ON t.tenant_id = a.tenant_id AND t.closed_at IS NULL
    CROSS JOIN LATERAL (
      SELECT EXISTS (SELECT FROM assets.document_requirement r
        WHERE r.tenant_id = a.tenant_id AND r.class_id = a.class_id AND r.type_id = t.id AND r.ended_at IS NULL) AS required
    ) need
    LEFT JOIN LATERAL (
      SELECT json_agg(json_build_object('id', x.id, 'from', to_char(x.valid_from, 'YYYY-MM-DD'),
        'to', to_char(x.expires_on, 'YYYY-MM-DD'), 'withoutExpiry', x.without_expiry) ORDER BY x.created_at, x.id) AS documents
      FROM assets.asset_document x
      WHERE x.tenant_id = a.tenant_id AND x.asset_id = a.id AND x.type_id = t.id AND x.withdrawn_at IS NULL
    ) d ON true
    WHERE e.org_node_id IN ${reader.visibleNodes('asset.read')}
      AND (${assetId}::uuid IS NULL AND a.lifecycle <> 'RETIRED' OR a.id = ${assetId}::uuid)
      AND (${typeId}::uuid IS NULL OR t.id = ${typeId}::uuid)
      AND (need.required OR d.documents IS NOT NULL)
    ORDER BY a.internal_code, a.id, t.name_key, t.id`.execute(transaction);
  return rows;
}

const stateOf = (cover: Cover) => ({ state: cover.state, until: cover.until, days: cover.days, next: cover.next });

/** Tous les documents suivis des équipements lisibles, ceux qui demandent un regard d'abord. */
export async function listDocuments(
  transaction: TenantTransaction,
  reader: Reader,
  { state, typeId, page }: DocumentsQuery,
  pageSize: number,
): Promise<DocumentsResponse> {
  const { items: types } = await listDocumentTypes(transaction, reader);
  const today = await tenantToday(transaction);
  const tracked = (await trackedOf(transaction, reader, { typeId: typeId ?? null })).map(({ assetId, code, className, place, type, required, documents }) => ({
    ...{ assetId, code, className, place, type, required },
    ...stateOf(documentCover({ today, noticeDays: type.noticeDays, documents })),
  }));
  const counts: DocumentsResponse['counts'] = { EXPIRED: 0, ABSENT: 0, UNDATED: 0, UPCOMING: 0, EXPIRING: 0, VALID: 0 };
  for (const one of tracked) counts[one.state] += 1;
  const rank = (one: (typeof tracked)[number]) => documentStates.indexOf(one.state);
  const shown = tracked
    .filter((one) => state === undefined || one.state === state)
    // Tri stable : à rang et échéance égaux, l'ordre des codes reste.
    .sort((a, b) => rank(a) - rank(b) || (a.days ?? Infinity) - (b.days ?? Infinity));
  const { rows } = await sql<{ assets: number }>`
    SELECT count(*)::int AS assets FROM assets.asset a
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    WHERE a.lifecycle <> 'RETIRED' AND e.org_node_id IN ${reader.visibleNodes('asset.read')}`.execute(transaction);
  return {
    counts,
    items: shown.slice((page - 1) * pageSize, page * pageSize),
    total: shown.length,
    page,
    pageSize,
    types: types.filter(({ closed }) => !closed).map(({ id, nature, name, noticeDays }) => ({ id, nature, name, noticeDays })),
    nothingRequired: types.every(({ requiredFor }) => requiredFor.length === 0),
    assets: rows[0]?.assets ?? 0,
  };
}

/** Les documents d'un équipement : l'état de chaque sorte, puis tout ce qui a été écrit. */
export async function readAssetDocuments(transaction: TenantTransaction, reader: Reader, assetId: AssetId): Promise<AssetDocumentsResponse> {
  const { rows: found } = await sql<{ code: string; site: OrgNodeId; retired: boolean }>`
    SELECT a.internal_code AS code, e.org_node_id AS site, a.lifecycle = 'RETIRED' AS retired FROM assets.asset a
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    WHERE a.id = ${assetId} AND e.org_node_id IN ${reader.visibleNodes('asset.read')}`.execute(transaction);
  const asset = found[0];
  if (!asset) throw new AccessDenied();
  const today = await tenantToday(transaction);
  const tracked = await trackedOf(transaction, reader, { assetId });
  const { rows: documents } = await sql<AssetDocumentsResponse['documents'][number]>`
    SELECT d.id, t.name AS "typeName", t.nature, d.reference, d.issuer, to_char(d.valid_from, 'YYYY-MM-DD') AS "validFrom",
      to_char(d.expires_on, 'YYYY-MM-DD') AS "expiresOn", d.without_expiry AS "withoutExpiry",
      author.display_name AS "enteredBy", to_json(d.created_at) #>> '{}' AS "enteredAt",
      CASE WHEN d.withdrawn_at IS NOT NULL THEN json_build_object('by', remover.display_name,
        'at', to_json(d.withdrawn_at) #>> '{}', 'reason', d.withdrawn_reason) END AS withdrawn
    FROM assets.asset_document d
    JOIN assets.document_type t ON t.tenant_id = d.tenant_id AND t.id = d.type_id
    LEFT JOIN iam.tenant_member_view author ON author.tenant_id = d.tenant_id AND author.membership_id = d.created_by
    LEFT JOIN iam.tenant_member_view remover ON remover.tenant_id = d.tenant_id AND remover.membership_id = d.withdrawn_by
    WHERE d.asset_id = ${assetId} ORDER BY d.created_at DESC, d.id DESC`.execute(transaction);
  const types = await transaction
    .selectFrom('assets.document_type')
    .select(['id', 'nature', 'name', 'notice_days as noticeDays'])
    .where('closed_at', 'is', null)
    .orderBy('name')
    .orderBy('id')
    .execute();
  return {
    assetId,
    code: asset.code,
    today,
    states: tracked.map(({ type, required, documents: written }) => ({
      type,
      required,
      ...stateOf(documentCover({ today, noticeDays: type.noticeDays, documents: written })),
    })),
    documents,
    types,
    canManage: !asset.retired && (await reader.can('asset.manage', asset.site)),
  };
}
