// Documents d'un équipement (mission 3.7) avec la vraie base : « expiré », « bientôt » et « absent » sont trois états,
// une date à retrouver n'en est aucun, et rien ne se juge sans ce que le client a réglé. Règles tenues par la base en
// SQL direct, droits par lieu et isolation entre clients.
import {
  addDocument,
  addDocumentType,
  closeDocumentType,
  createClass,
  listDocuments,
  listDocumentTypes,
  readAssetDocuments,
  registerAsset,
  requireDocument,
  retireAsset,
  activateAsset,
  setDocumentNotice,
  withdrawDocument,
} from '@nexttransit/assets';
import {
  assetDocumentsResponse,
  documentsResponse,
  documentTypesResponse,
  type AssetDocumentRequest,
  type DocumentsQuery,
} from '@nexttransit/contracts';
import { openDatabase, tenantToday, withTenant, type Database, type TenantTransaction } from '@nexttransit/database';
import {
  AccessDenied,
  RuleViolation,
  type AssetClassId,
  type AssetId,
  type DocumentTypeId,
  type MembershipId,
  type OrgNodeId,
  type TenantId,
  type UserId,
} from '@nexttransit/domain';
import type { Session } from '@nexttransit/identity';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readers, writers } from '../../apps/api/dist/callers.js';
import { startProductDatabase, type ProductDatabase } from './database.ts';
import { fixture } from './fixture.ts';
import { race } from './race.ts';
import { inTenant } from './two-tenants.ts';

let database: ProductDatabase;
let api: Database;
let make: ReturnType<typeof fixture>;
let app: pg.Client;
let second: pg.Client;
let admin: pg.Client;

beforeAll(async () => {
  database = await startProductDatabase();
  api = openDatabase(database.urlOf('nt_app'), {
    maxConnections: 2,
    onError: (error) => {
      throw error;
    },
  });
  make = fixture(await database.connect('nt_owner'));
  app = await database.connect('nt_app');
  second = await database.connect('nt_app');
  admin = await database.connect();
});
afterAll(async () => {
  await (api as Database | undefined)?.close();
  await (database as ProductDatabase | undefined)?.stop();
});

interface Member {
  id: MembershipId;
  userId: UserId;
}
interface Company {
  tenant: TenantId;
  site: OrgNodeId;
  otherSite: OrgNodeId;
  admin: Member;
  classId: AssetClassId;
  insurance: DocumentTypeId;
}
type Work<T> = (t: TenantTransaction, read: ReturnType<typeof readers>['assets'], write: ReturnType<typeof writers>['assets']) => Promise<T>;

function as<T>({ tenant }: { tenant: TenantId }, member: Member, work: Work<T>) {
  const actor = { kind: 'MEMBER', membershipId: member.id } as const;
  return withTenant(
    api,
    tenant,
    (t) => work(t, readers(t, actor).assets, writers(t, actor, { userId: member.userId } as Session).assets),
    actor,
  );
}
async function memberWith({ tenant }: { tenant: TenantId }, role: string, node: OrgNodeId | null = null): Promise<Member> {
  const member = await make.member(tenant);
  await make.role(tenant, member.id, role, node);
  return member;
}
async function company(noticeDays: number | null = 30): Promise<Company> {
  const tenant = await make.tenant();
  const { nodeId } = await make.legalEntity(tenant);
  const parent = { id: nodeId, type: 'LEGAL_ENTITY' } as const;
  const [site, otherSite] = [await make.node(tenant, 'SITE', parent), await make.node(tenant, 'SITE', parent)];
  const member = await memberWith({ tenant }, 'TENANT_ADMIN');
  return as({ tenant }, member, async (t, _, write) => {
    const classId = await createClass(t, write, { code: 'PORTEUR', name: 'Porteur', meters: [], requiredIdentifiers: [] });
    const insurance = await addDocumentType(t, write, { nature: 'INSURANCE', name: 'Assurance', noticeDays });
    return { tenant, site: site.id, otherSite: otherSite.id, admin: member, classId, insurance };
  });
}
const truck = (org: Company, code: string, site = org.site): Promise<AssetId> =>
  as(org, org.admin, async (t, _, write) => {
    const { assetId } = await registerAsset(t, write, { siteNodeId: site, classId: org.classId, internalCode: code, identifiers: {}, readings: [] });
    return assetId;
  });
const require = (org: Company, required = true) =>
  as(org, org.admin, (t, _, write) => requireDocument(t, write, { classId: org.classId, typeId: org.insurance, required }));
/** Un jour à tant de jours d'aujourd'hui, au calendrier du client. */
const inDays = (org: Company, days: number) =>
  as(org, org.admin, async (t) => new Date(Date.parse(await tenantToday(t)) + days * 86_400_000).toISOString().slice(0, 10));
const write = (org: Company, asset: AssetId, more: Partial<AssetDocumentRequest> = {}, member = org.admin) =>
  as(org, member, (t, _, caller) =>
    addDocument(t, caller, asset, { typeId: org.insurance, reference: null, issuer: null, validFrom: null, expiresOn: null, withoutExpiry: false, ...more }),
  );
const list = async (org: Company, member = org.admin, query: Partial<DocumentsQuery> = {}, pageSize = 50) =>
  documentsResponse.parse(await as(org, member, (t, read) => listDocuments(t, read, { page: 1, ...query }, pageSize)));
const read = async (org: Company, asset: AssetId, member = org.admin) =>
  assetDocumentsResponse.parse(await as(org, member, (t, reader) => readAssetDocuments(t, reader, asset)));
const refusal = async (work: Promise<unknown>): Promise<string> => {
  try {
    await work;
    return 'accepté';
  } catch (error) {
    if (error instanceof AccessDenied) return 'accès refusé';
    if (error instanceof RuleViolation) return error.rule;
    if (error instanceof pg.DatabaseError) return [error.code, error.constraint].filter(Boolean).join(' ');
    throw error;
  }
};

describe('trois états, et ce qui n’en est pas un', () => {
  it('dit expiré, bientôt, absent, valide et date à retrouver, le plus pressant d’abord', async () => {
    const org = await company();
    await require(org);
    const [valid, soon, expired, undated] = [await truck(org, 'A-VALIDE'), await truck(org, 'B-BIENTOT'), await truck(org, 'C-EXPIRE'), await truck(org, 'D-SANS-DATE')];
    await truck(org, 'E-ABSENT');
    await write(org, valid, { expiresOn: await inDays(org, 200) });
    await write(org, soon, { expiresOn: await inDays(org, 30) });
    await write(org, expired, { expiresOn: await inDays(org, -1) });
    await write(org, undated);
    const seen = await list(org);
    expect(seen.items.map(({ code, state, days }) => [code, state, days])).toEqual([
      ['C-EXPIRE', 'EXPIRED', -1],
      ['E-ABSENT', 'ABSENT', null],
      ['D-SANS-DATE', 'UNDATED', null],
      ['B-BIENTOT', 'EXPIRING', 30],
      ['A-VALIDE', 'VALID', 200],
    ]);
    expect(seen.counts).toEqual({ EXPIRED: 1, ABSENT: 1, UNDATED: 1, UPCOMING: 0, EXPIRING: 1, VALID: 1 });
    // Un filtre d'état garde les comptes de tous, et les pages se suivent.
    expect(await list(org, org.admin, { state: 'ABSENT' })).toMatchObject({ total: 1, items: [{ code: 'E-ABSENT' }], counts: { EXPIRED: 1 } });
    expect(await list(org, org.admin, { page: 2 }, 2)).toMatchObject({ total: 5, items: [{ code: 'D-SANS-DATE' }, { code: 'B-BIENTOT' }] });
  });

  it('sans exigence, un document jamais écrit n’est pas dit absent ; sans préavis, rien n’est « bientôt »', async () => {
    const org = await company(null);
    const asset = await truck(org, 'CAM-1');
    await truck(org, 'CAM-2');
    await write(org, asset, { expiresOn: await inDays(org, 1) });
    expect(await list(org)).toMatchObject({ nothingRequired: true, assets: 2, items: [{ code: 'CAM-1', state: 'VALID', required: false }] });
    await as(org, org.admin, (t, _, caller) => setDocumentNotice(t, caller, org.insurance, 1));
    await require(org);
    expect((await list(org)).items.map(({ code, state }) => [code, state])).toEqual([
      ['CAM-2', 'ABSENT'],
      ['CAM-1', 'EXPIRING'],
    ]);
    await require(org, false);
    await require(org, false);
    expect((await list(org)).items).toHaveLength(1);
  });

  it('un renouvellement est un nouveau document ; une erreur s’écarte et reste dans l’historique', async () => {
    const org = await company();
    await require(org);
    const asset = await truck(org, 'CAM-1');
    await write(org, asset, { expiresOn: await inDays(org, 10), reference: 'P-1' });
    const wrong = await write(org, asset, { validFrom: await inDays(org, 11), expiresOn: await inDays(org, 400), reference: 'P-2' });
    expect((await read(org, asset)).states).toMatchObject([{ state: 'VALID', days: 400 }]);
    await as(org, org.admin, (t, _, caller) => withdrawDocument(t, caller, wrong, 'Mauvais camion'));
    const seen = await read(org, asset);
    expect(seen.states).toMatchObject([{ state: 'EXPIRING', days: 10 }]);
    expect(seen.documents).toMatchObject([{ reference: 'P-2', withdrawn: { reason: 'Mauvais camion' } }, { reference: 'P-1', withdrawn: null }]);
    expect(await refusal(as(org, org.admin, (t, _, caller) => withdrawDocument(t, caller, wrong, 'Encore')))).toBe('assets.document_withdrawn');
  });

  it('un document que le client ne suit plus ne manque plus, et son nom peut resservir', async () => {
    const org = await company();
    await require(org);
    const asset = await truck(org, 'CAM-1');
    await write(org, asset, { withoutExpiry: true });
    expect(await refusal(as(org, org.admin, (t, _, caller) => addDocumentType(t, caller, { nature: 'OTHER', name: ' assurancé ', noticeDays: null })))).toBe('assets.document_type_exists');
    await as(org, org.admin, (t, _, caller) => closeDocumentType(t, caller, org.insurance));
    expect(await list(org)).toMatchObject({ items: [], types: [], nothingRequired: true });
    expect((await read(org, asset)).documents).toHaveLength(1);
    expect(await refusal(write(org, asset))).toBe('assets.document_type_closed');
    expect(await refusal(require(org))).toBe('assets.document_type_closed');
    expect(await refusal(as(org, org.admin, (t, _, caller) => setDocumentNotice(t, caller, org.insurance, 3)))).toBe('assets.document_type_closed');
    const again = await as(org, org.admin, (t, _, caller) => addDocumentType(t, caller, { nature: 'INSURANCE', name: 'Assurance', noticeDays: 5 }));
    const types = documentTypesResponse.parse(await as(org, org.admin, (t, reader) => listDocumentTypes(t, reader)));
    expect(types.items.map(({ id, closed }) => [id, closed])).toEqual([[again, false], [org.insurance, true]]);
  });

  it('un équipement sorti n’est plus suivi et ne reçoit plus de document', async () => {
    const org = await company();
    await require(org);
    const asset = await truck(org, 'CAM-1');
    await as(org, org.admin, async (t, _, caller) => {
      await activateAsset(t, caller, asset);
      await retireAsset(t, caller, asset, null);
    });
    expect(await list(org)).toMatchObject({ items: [], assets: 0 });
    expect(await refusal(write(org, asset))).toBe('assets.asset_retired');
    expect(await read(org, asset)).toMatchObject({ canManage: false });
  });
});

describe('droits et isolation', () => {
  it('chacun voit et écrit selon son lieu, et les réglages demandent tout le client', async () => {
    const org = await company();
    await require(org);
    const [here, there] = [await truck(org, 'ICI'), await truck(org, 'AILLEURS', org.otherSite)];
    const local = await memberWith(org, 'FLEET_MANAGER', org.site);
    const mechanic = await memberWith(org, 'WORKSHOP_MANAGER');
    expect((await list(org, local)).items.map(({ code }) => code)).toEqual(['ICI']);
    expect(await refusal(read(org, there, local))).toBe('accès refusé');
    expect(await refusal(write(org, there, {}, local))).toBe('accès refusé');
    const own = await write(org, here, {}, local);
    expect(await read(org, here, mechanic)).toMatchObject({ canManage: false });
    expect(await refusal(write(org, here, {}, mechanic))).toBe('accès refusé');
    expect(await refusal(as(org, mechanic, (t, _, caller) => withdrawDocument(t, caller, own, 'Non')))).toBe('accès refusé');
    expect(await refusal(as(org, local, (t, _, caller) => setDocumentNotice(t, caller, org.insurance, 1)))).toBe('accès refusé');
    const nobody = await make.member(org.tenant);
    expect(await refusal(list(org, nobody))).toBe('accès refusé');
  });

  it("n'atteint ni le document, ni la sorte, ni l'équipement d'un autre client", async () => {
    const [org, other] = [await company(), await company()];
    const [mine, theirs] = [await truck(org, 'MIEN'), await truck(other, 'LEUR')];
    const document = await write(other, theirs);
    expect(await refusal(read(org, theirs))).toBe('accès refusé');
    expect(await refusal(write(org, theirs))).toBe('accès refusé');
    expect(await refusal(write(org, mine, { typeId: other.insurance }))).toBe('accès refusé');
    expect(await refusal(as(org, org.admin, (t, _, caller) => withdrawDocument(t, caller, document, 'Non')))).toBe('accès refusé');
    expect(await refusal(as(org, org.admin, (t, _, caller) => requireDocument(t, caller, { classId: other.classId, typeId: org.insurance, required: true })))).toBe('accès refusé');
    expect((await list(org)).items).toEqual([]);
  });

  it('la base tient seule ses règles, et garde la trace sans le motif', async () => {
    const org = await company();
    const asset = await truck(org, 'CAM-1');
    const direct = (text: string, values: unknown[]) => refusal(inTenant(app, org.tenant, () => app.query(text, values)));
    const insertDocument = `INSERT INTO assets.asset_document (tenant_id, asset_id, type_id, valid_from, expires_on, without_expiry, created_by) VALUES ('${org.tenant}', $1, $2, $3, $4, $5, '${org.admin.id}')`;
    expect(await direct(insertDocument, [asset, org.insurance, '2026-02-01', '2026-01-01', false])).toBe('23514 asset_document_period');
    expect(await direct(insertDocument, [asset, org.insurance, null, '2026-01-01', true])).toBe('23514 asset_document_expiry');
    const id = await write(org, asset, { expiresOn: '2027-01-01' });
    expect(await direct(`UPDATE assets.asset_document SET expires_on = '2030-01-01' WHERE id = $1`, [id])).toBe('42501');
    expect(await direct(`DELETE FROM assets.asset_document WHERE id = $1`, [id])).toBe('42501');
    expect(await direct(`UPDATE assets.document_type SET name = 'Autre' WHERE id = $1`, [org.insurance])).toBe('42501');
    const support = inTenant(app, org.tenant, async () => {
      await app.query("SELECT set_config('app.actor_kind', 'SUPPORT', true)");
      await app.query(insertDocument, [asset, org.insurance, null, null, false]);
    });
    expect(await refusal(support)).toBe('23514 document_support');
    const impostor = await memberWith(org, 'FLEET_MANAGER');
    const signed = inTenant(app, org.tenant, async () => {
      await app.query("SELECT set_config('app.actor_id', $1, true)", [impostor.id]);
      await app.query(insertDocument, [asset, org.insurance, null, null, false]);
    });
    expect(await refusal(signed)).toBe('23514 document_actor');
    await as(org, org.admin, (t, _, caller) => withdrawDocument(t, caller, id, 'MOTIF-SECRET'));
    // Un document écrit pendant que sa sorte se ferme, ou que l'équipement sort, attend puis se juge.
    const during = (text: string, values: unknown[]) =>
      race(
        admin,
        (hold) =>
          inTenant(app, org.tenant, async () => {
            await app.query(text, values);
            await hold();
          }),
        () => refusal(inTenant(second, org.tenant, () => second.query(insertDocument, [asset, org.insurance, null, null, false]))),
      );
    await as(org, org.admin, (t, _, caller) => activateAsset(t, caller, asset));
    expect(await during(`UPDATE assets.asset SET lifecycle = 'RETIRED' WHERE id = $1`, [asset])).toBe('23514 document_asset_retired');
    expect(await during('UPDATE assets.document_type SET closed_by = $2 WHERE id = $1', [org.insurance, org.admin.id])).toBe('23514 document_type_closed');
    const { rows } = await admin.query<{ log: string }>(
      `SELECT string_agg(to_jsonb(l)::text, '') AS log FROM ops.audit_log l WHERE tenant_id = $1 AND object_type LIKE '%asset_document'`,
      [org.tenant],
    );
    expect(rows[0]?.log).toContain(id);
    expect(rows[0]?.log).not.toContain('MOTIF-SECRET');
  });
});
