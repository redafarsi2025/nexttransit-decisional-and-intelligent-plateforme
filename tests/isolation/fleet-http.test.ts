// Parc, relevés et import par l'API réelle (mission 2.2) : ce que fera l'écran, sans télématique, avec les droits
// de chaque rôle, l'heure du client et les limites d'un fichier.
import { randomUUID } from 'node:crypto';
import {
  assetClassesResponse,
  assetInspectionsResponse,
  assetsResponse,
  assetSystemsResponse,
  assetSummary,
  availabilityResponse,
  batchesResponse,
  batchResponse,
  decisionCaseCreatedResponse,
  decisionCaseResponse,
  decisionCasesResponse,
  defectsResponse,
  downtimeCostsResponse,
  downtimeRatesResponse,
  downtimeResponse,
  downtimesResponse,
  discardMeasurementResponse,
  errorResponse,
  inspectionRecordedResponse,
  measurementPointsResponse,
  measurementUnitsResponse,
  measurementWatchResponse,
  meResponse,
  placesResponse,
  publicationResponse,
  readingsResponse,
  recordedReadingResponse,
  recordsResponse,
  reportedDefectResponse,
  sourcesResponse,
  workOrderCreatedResponse,
  workOrderResponse,
  workOrdersResponse,
} from '@nexttransit/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MembershipId, TenantId, UserId } from '@nexttransit/domain';
import { call, csv, fleetOf } from './fleet.ts';
import { fixture } from './fixture.ts';
import { inTenant } from './two-tenants.ts';
import { importLimits, startProduct, type Product } from './product.ts';

let product: Product;

beforeAll(async () => {
  product = await startProduct();
});
afterAll(async () => {
  await (product as Product | undefined)?.stop();
});

const errorOf = ({ status, json }: Awaited<ReturnType<Product['send']>>) => {
  const { error, rule, fields } = errorResponse.parse(json());
  return [String(status), error, rule, fields?.join(',')].filter(Boolean).join(' ');
};
const send = (cookie: string, method: 'GET' | 'POST', url: string, body?: unknown) =>
  product.send(method, url, { cookie, ...(body !== undefined && { body }) });

const newAsset = (fleet: { site: string; classId: string }, more: Record<string, unknown> = {}) => ({
  siteNodeId: fleet.site,
  classId: fleet.classId,
  internalCode: `CAM-${randomUUID().slice(0, 8)}`,
  identifiers: { REGISTRATION: '', CHASSIS: null, SERIAL_NUMBER: null },
  make: 'Marque fictive',
  model: '',
  modelYear: null,
  commissionedOn: null,
  readings: [],
  ...more,
});

describe('registre et relevés saisis', () => {
  it("un client neuf, sans aucun lieu, se lit vide : ni classe ni source ni lieu, sans refus", async () => {
    const { cookie } = await product.signUp();
    expect(placesResponse.parse(await call(product, cookie, 'GET', '/places?for=asset.read'))).toEqual([]);
    expect(assetClassesResponse.parse(await call(product, cookie, 'GET', '/asset-classes'))).toEqual([]);
    expect(sourcesResponse.parse(await call(product, cookie, 'GET', '/import/sources'))).toEqual([]);
    expect(assetsResponse.parse(await call(product, cookie, 'GET', '/assets')).items).toEqual([]);
    expect(batchesResponse.parse(await call(product, cookie, 'GET', '/import/batches'))).toEqual([]);
  });

  it("l'administrateur crée lieux, classe et actif ; une heure saisie se lit dans le fuseau du client", async () => {
    const { cookie } = await product.signUp();
    const fleet = await fleetOf(product, cookie);
    const me = meResponse.parse((await send(cookie, 'GET', '/me')).json());
    expect(me.active?.timeZone).toBe('Africa/Algiers');

    const places = placesResponse.parse(await call(product, cookie, 'GET', '/places?for=asset.manage'));
    expect(places.find(({ id }) => id === fleet.site)).toMatchObject({
      type: 'SITE',
      parentId: fleet.entity.nodeId,
      legalEntityId: fleet.entity.legalEntityId,
      closed: false,
    });
    const classes = assetClassesResponse.parse(await call(product, cookie, 'GET', '/asset-classes'));
    expect(classes[0]?.meters).toEqual([
      { kind: 'HOURS', maxDailyUsage: null },
      { kind: 'KM', maxDailyUsage: '1000' },
    ]);

    const asset = assetSummary.parse(await call(product, cookie, 'GET', `/assets/${fleet.assetId}`));
    // « 2026-12-01T08:00 » à Alger (UTC+1) : 7 h UTC. Rien n'est rempli d'office : le manquant est nommé.
    expect(asset.meters.find(({ kind }) => kind === 'KM')).toEqual({
      kind: 'KM',
      unitCode: 'KM',
      lastValue: '1000',
      lastReadAt: '2026-12-01T07:00:00.000Z',
    });
    expect(asset.meters.find(({ kind }) => kind === 'HOURS')?.lastValue).toBeNull();
    expect(asset.missing).toEqual(expect.arrayContaining(['make', 'model', 'modelYear', 'commissionedOn', 'reading.HOURS']));
    expect(asset.lifecycle).toBe('DRAFT');

    const list = assetsResponse.parse(await call(product, cookie, 'GET', '/assets'));
    expect(list).toEqual({ items: [asset], truncated: false });
  });

  it('un relevé en baisse est gardé en quarantaine et montré comme tel ; une date impossible nomme son champ', async () => {
    const { cookie } = await product.signUp();
    const fleet = await fleetOf(product, cookie);
    const url = `/assets/${fleet.assetId}/readings`;
    const lower = recordedReadingResponse.parse(
      await call(product, cookie, 'POST', url, { kind: 'KM', value: '900', readAt: '2026-12-05T10:30' }),
    );
    expect(lower).toMatchObject({ quality: 'QUARANTINED', qualityReason: 'DECREASE' });
    const hours = recordedReadingResponse.parse(
      await call(product, cookie, 'POST', url, { kind: 'HOURS', value: '120.5', readAt: '2026-12-05T10:30:15' }),
    );
    expect(hours).toMatchObject({ quality: 'VALID', qualityReason: null });

    const readings = readingsResponse.parse(await call(product, cookie, 'GET', url));
    expect(readings.truncated).toBe(false);
    expect(readings.items.map(({ kind, value, readAt, quality, sourceLevel }) => [kind, value, readAt, quality, sourceLevel])).toEqual([
      ['HOURS', '120.5', '2026-12-05T09:30:15.000Z', 'VALID', 'N0'],
      ['KM', '900', '2026-12-05T09:30:00.000Z', 'QUARANTINED', 'N0'],
      ['KM', '1000', '2026-12-01T07:00:00.000Z', 'VALID', 'N0'],
    ]);
    // La quarantaine ne compte pas : le dernier relevé valide reste 1000.
    const asset = assetSummary.parse(await call(product, cookie, 'GET', `/assets/${fleet.assetId}`));
    expect(asset.meters.find(({ kind }) => kind === 'KM')?.lastValue).toBe('1000');

    const cases: [body: Record<string, unknown>, refusal: string][] = [
      [{ kind: 'KM', value: '1200', readAt: '2026-02-30T10:00' }, '400 invalid_request readAt'],
      [{ kind: 'KM', value: '1200', readAt: '2026-12-05T25:00' }, '400 invalid_request readAt'],
      [{ kind: 'KM', value: '1200', readAt: '2026-12-05T10:00Z' }, '400 invalid_request readAt'],
      [{ kind: 'KM', value: '1,5', readAt: '2026-12-05T10:00' }, '400 invalid_request value'],
      [{ kind: 'KM', value: '-3', readAt: '2026-12-05T10:00' }, '400 invalid_request value'],
      [{ kind: 'CYCLES', value: '3', readAt: '2026-12-05T10:00' }, '422 rule_violated assets.meter_not_in_class'],
      [{ kind: 'KM', value: '1200', readAt: '2099-01-01T00:00' }, '422 rule_violated assets.reading_future'],
      [{ kind: 'KM', value: '1200', readAt: '2026-12-01T08:00' }, '422 rule_violated assets.reading_exists'],
    ];
    for (const [body, refusal] of cases) {
      expect(errorOf(await send(cookie, 'POST', url, body)), JSON.stringify(body)).toBe(refusal);
    }
  });

  it("une saisie refusée l'est avec sa règle ; l'activation n'a lieu qu'une fois", async () => {
    const { cookie } = await product.signUp();
    const fleet = await fleetOf(product, cookie);
    const refusals: [body: Record<string, unknown>, refusal: string][] = [
      [newAsset(fleet, { internalCode: fleet.internalCode.toLowerCase() }), '422 rule_violated assets.asset_exists'],
      [newAsset(fleet, { siteNodeId: fleet.entity.nodeId }), '422 rule_violated assets.not_a_site'],
      [newAsset(fleet, { modelYear: 1800 }), '422 rule_violated assets.year_invalid'],
      [newAsset(fleet, { commissionedOn: '2026-02-30' }), '422 rule_violated assets.date_invalid'],
      [newAsset(fleet, { siteNodeId: randomUUID() }), '403 access_denied'],
      [newAsset(fleet, { classId: randomUUID() }), '403 access_denied'],
      [newAsset(fleet, { readings: [{ kind: 'KM', value: '1', readAt: '2026-13-01T00:00' }] }), '400 invalid_request readings.0.readAt'],
      [{ ...newAsset(fleet), tenantId: randomUUID() }, '400 invalid_request'],
    ];
    for (const [body, refusal] of refusals) {
      expect(errorOf(await send(cookie, 'POST', '/assets', body)), JSON.stringify(body)).toBe(refusal);
    }
    expect((await send(cookie, 'POST', `/assets/${fleet.assetId}/activate`)).status).toBe(204);
    expect(errorOf(await send(cookie, 'POST', `/assets/${fleet.assetId}/activate`))).toBe(
      '422 rule_violated assets.lifecycle_transition',
    );
    expect(assetSummary.parse(await call(product, cookie, 'GET', `/assets/${fleet.assetId}`)).lifecycle).toBe('ACTIVE');
    // Un code de lieu ne sert qu'une fois chez le client.
    const places = placesResponse.parse(await call(product, cookie, 'GET', '/places?for=asset.read'));
    const taken = places.find(({ id }) => id === fleet.site)?.code;
    const again = await send(cookie, 'POST', '/organization/sites', { parentId: fleet.entity.nodeId, code: taken, name: 'Autre' });
    expect(errorOf(again)).toBe('422 rule_violated organization.code_in_use');
    expect(errorOf(await send(cookie, 'GET', '/places?for=member.manage'))).toBe('400 invalid_request for');
  });

  it('un technicien lit et relève, sans créer ni régler ; un auditeur lit seulement', async () => {
    const admin = await product.signUp();
    const fleet = await fleetOf(product, admin.cookie);
    const technician = await product.colleague(admin, 'TECHNICIAN');
    const auditor = await product.colleague(admin, 'AUDITOR');
    const reading = { kind: 'KM', value: '1500', readAt: '2026-12-02T09:00' };

    expect(assetsResponse.parse(await call(product, technician.cookie, 'GET', '/assets')).items).toHaveLength(1);
    expect(placesResponse.parse(await call(product, technician.cookie, 'GET', '/places?for=asset.manage'))).toEqual([]);
    expect(placesResponse.parse(await call(product, technician.cookie, 'GET', '/places?for=meter.record'))).not.toEqual([]);
    expect((await send(technician.cookie, 'POST', `/assets/${fleet.assetId}/readings`, reading)).status).toBe(201);

    const forbidden: [cookie: string, url: string, body: unknown][] = [
      [technician.cookie, '/assets', newAsset(fleet)],
      [technician.cookie, `/assets/${fleet.assetId}/activate`, {}],
      [technician.cookie, '/asset-classes', { code: 'X', name: 'X', meters: [], requiredIdentifiers: [] }],
      [technician.cookie, `/asset-classes/${fleet.classId}/daily-maximum`, { kind: 'KM', maxDailyUsage: null }],
      [technician.cookie, '/organization/sites', { parentId: fleet.entity.nodeId, code: 'X', name: 'X' }],
      [technician.cookie, '/organization/legal-entities', { code: 'X', name: 'X' }],
      [technician.cookie, '/import/sources', { name: 'X', sourceLevel: 'N0' }],
      [auditor.cookie, `/assets/${fleet.assetId}/readings`, { ...reading, readAt: '2026-12-03T09:00' }],
      [auditor.cookie, `/import/batches/${fleet.batchId}/reject`, { reason: 'Non' }],
    ];
    for (const [cookie, url, body] of forbidden) {
      expect(errorOf(await send(cookie, 'POST', url, body)), url).toBe('403 access_denied');
    }
    // Une liste ne montre que ce qui se lit : sans droit sur l'import, elle est vide.
    expect(await call(product, technician.cookie, 'GET', '/import/batches')).toEqual([]);
    expect(errorOf(await send(technician.cookie, 'GET', `/import/batches/${fleet.batchId}`))).toBe('403 access_denied');
    expect(readingsResponse.parse(await call(product, auditor.cookie, 'GET', `/assets/${fleet.assetId}/readings`)).items).toHaveLength(2);
    expect(batchesResponse.parse(await call(product, auditor.cookie, 'GET', '/import/batches'))).toHaveLength(1);
  });

  it("au changement d'heure, une heure sautée ou vécue deux fois est refusée, jamais déplacée en silence", async () => {
    const { cookie } = await product.signUp({ timezone: 'Europe/Paris' });
    const fleet = await fleetOf(product, cookie);
    const url = `/assets/${fleet.assetId}/readings`;
    // 29/03/2026 : à Paris, 02:00 passe à 03:00. 25/10/2026 : 02:00 à 03:00 se vit deux fois.
    for (const readAt of ['2026-03-29T02:30', '2026-10-25T02:30']) {
      expect(errorOf(await send(cookie, 'POST', url, { kind: 'HOURS', value: '10', readAt })), readAt).toBe(
        '400 invalid_request readAt',
      );
    }
    await call(product, cookie, 'POST', url, { kind: 'HOURS', value: '10', readAt: '2026-03-29T03:30' });
    const readings = readingsResponse.parse(await call(product, cookie, 'GET', url));
    expect(readings.items.filter(({ kind }) => kind === 'HOURS').map(({ readAt }) => readAt)).toEqual([
      '2026-03-29T01:30:00.000Z',
    ]);
  });

  it("un membre borné à un site ne voit ni ne touche un autre site du même client", async () => {
    const admin = await product.signUp();
    const fleet = await fleetOf(product, admin.cookie);
    const { nodeId: other } = await call<{ nodeId: string }>(product, admin.cookie, 'POST', '/organization/sites', {
      parentId: fleet.entity.nodeId,
      code: `AUTRE-${randomUUID().slice(0, 8)}`,
      name: 'Autre dépôt fictif',
    });
    const mine = await call<{ assetId: string }>(product, admin.cookie, 'POST', '/assets', newAsset({ ...fleet, site: other }));
    const manager = await product.colleague(admin, 'FLEET_MANAGER', other);

    const register = assetsResponse.parse(await call(product, manager.cookie, 'GET', '/assets'));
    expect(register.items.map(({ id }) => id)).toEqual([mine.assetId]);
    const places = placesResponse.parse(await call(product, manager.cookie, 'GET', '/places?for=asset.manage'));
    expect(places.map(({ id }) => id)).toEqual([other]);
    expect(batchesResponse.parse(await call(product, manager.cookie, 'GET', '/import/batches'))).toEqual([]);

    const reading = { kind: 'KM', value: '5000', readAt: '2026-12-02T09:00' };
    const attempts: [method: 'GET' | 'POST', url: string, body?: unknown][] = [
      ['GET', `/assets/${fleet.assetId}`],
      ['GET', `/assets/${fleet.assetId}/readings`],
      ['POST', `/assets/${fleet.assetId}/readings`, reading],
      ['POST', `/assets/${fleet.assetId}/activate`, {}],
      ['POST', '/assets', newAsset(fleet)],
      ['POST', '/organization/sites', { parentId: fleet.entity.nodeId, code: 'X', name: 'X' }],
      ['GET', `/import/batches/${fleet.batchId}`],
      ['GET', `/import/batches/${fleet.batchId}/records`],
      ['POST', `/import/batches/${fleet.batchId}/reject`, { reason: 'Non' }],
      ['POST', `/import/records/${fleet.recordId}/exclude`, { reason: 'Non' }],
      [
        'POST',
        '/import/batches',
        {
          sourceId: fleet.sourceId,
          kind: 'METER_READING',
          legalEntityId: fleet.entity.legalEntityId,
          siteNodeId: fleet.site,
          fileName: 'releves.csv',
          content: csv(['actif;date;km', `${fleet.internalCode};03/12/2026 08:00;1200`]),
        },
      ],
    ];
    for (const [method, url, body] of attempts) {
      expect(errorOf(await send(manager.cookie, method, url, body)), `${method} ${url}`).toBe('403 access_denied');
    }
    // Rien n'a bougé dans le site d'à côté.
    const untouched = readingsResponse.parse(await call(product, admin.cookie, 'GET', `/assets/${fleet.assetId}/readings`));
    expect(untouched.items).toHaveLength(1);
    expect(assetSummary.parse(await call(product, admin.cookie, 'GET', `/assets/${fleet.assetId}`)).lifecycle).toBe('DRAFT');
  });

  it("un accès support n'ouvre ni le parc ni l'import, et n'y écrit nulle part", async () => {
    const admin = await product.signUp();
    const fleet = await fleetOf(product, admin.cookie);
    const helper = await product.signUp();
    const tenantId = meResponse.parse((await send(admin.cookie, 'GET', '/me')).json()).active?.tenantId ?? '';
    const owner = await product.database.connect('nt_owner');
    try {
      const { rows: [author] } = await inTenant(owner, tenantId, () =>
        owner.query<{ id: MembershipId }>(`SELECT id FROM iam.tenant_membership WHERE tenant_id = $1`, [tenantId]),
      );
      const { rows: [person] } = await owner.query<{ id: UserId }>(`SELECT id FROM iam.user_identity WHERE email = $1`, [
        helper.email,
      ]);
      if (!author || !person) throw new Error('Membre ou personne absente');
      await fixture(owner).support(tenantId as TenantId, author.id, null, { userId: person.id });
    } finally {
      await owner.end();
    }
    expect((await send(helper.cookie, 'POST', '/me/tenant', { tenantId })).status).toBe(204);
    expect(meResponse.parse((await send(helper.cookie, 'GET', '/me')).json()).active?.tenantId).toBe(tenantId);

    // Le rôle SUPPORT n'a que `organization.read` : le parc et l'import lui restent fermés, en lecture aussi.
    expect(assetsResponse.parse(await call(product, helper.cookie, 'GET', '/assets')).items).toEqual([]);
    expect(batchesResponse.parse(await call(product, helper.cookie, 'GET', '/import/batches'))).toEqual([]);
    for (const url of [`/assets/${fleet.assetId}`, `/assets/${fleet.assetId}/readings`, '/asset-classes', '/import/sources']) {
      expect(errorOf(await send(helper.cookie, 'GET', url)), url).toBe('403 access_denied');
    }

    const writes: [url: string, body: unknown][] = [
      ['/organization/legal-entities', { code: 'X', name: 'X' }],
      ['/organization/sites', { parentId: fleet.entity.nodeId, code: 'X', name: 'X' }],
      ['/asset-classes', { code: 'X', name: 'X', meters: [], requiredIdentifiers: [] }],
      [`/asset-classes/${fleet.classId}/daily-maximum`, { kind: 'KM', maxDailyUsage: null }],
      ['/assets', newAsset(fleet)],
      [`/assets/${fleet.assetId}/activate`, {}],
      [`/assets/${fleet.assetId}/readings`, { kind: 'KM', value: '5000', readAt: '2026-12-02T09:00' }],
      ['/import/sources', { name: 'X', sourceLevel: 'N0' }],
      [`/import/batches/${fleet.batchId}/reject`, { reason: 'Non' }],
      [`/import/records/${fleet.recordId}/exclude`, { reason: 'Non' }],
    ];
    for (const [url, body] of writes) {
      expect(errorOf(await send(helper.cookie, 'POST', url, body)), url).toBe('403 access_denied');
    }
    expect(readingsResponse.parse(await call(product, admin.cookie, 'GET', `/assets/${fleet.assetId}/readings`)).items).toHaveLength(1);
  });

  it('le maximum quotidien se règle et se retire ; il vaut pour les relevés suivants', async () => {
    const { cookie } = await product.signUp();
    const fleet = await fleetOf(product, cookie);
    const url = `/asset-classes/${fleet.classId}/daily-maximum`;
    expect((await send(cookie, 'POST', url, { kind: 'HOURS', maxDailyUsage: '24' })).status).toBe(204);
    expect(errorOf(await send(cookie, 'POST', url, { kind: 'CYCLES', maxDailyUsage: '1' }))).toBe(
      '422 rule_violated assets.meter_not_in_class',
    );
    const jump = recordedReadingResponse.parse(
      await call(product, cookie, 'POST', `/assets/${fleet.assetId}/readings`, {
        kind: 'KM',
        value: '50000',
        readAt: '2026-12-02T08:00',
      }),
    );
    expect(jump).toMatchObject({ quality: 'QUARANTINED', qualityReason: 'JUMP' });
    expect((await send(cookie, 'POST', url, { kind: 'KM', maxDailyUsage: null })).status).toBe(204);
    const classes = assetClassesResponse.parse(await call(product, cookie, 'GET', '/asset-classes'));
    expect(classes[0]?.meters).toEqual([
      { kind: 'HOURS', maxDailyUsage: '24' },
      { kind: 'KM', maxDailyUsage: null },
    ]);
  });
});

describe("centre d'import", () => {
  const register = (internalCode: string) => [
    'code;classe;immatriculation;km;date du relevé',
    `${internalCode};{class};IMM-${internalCode};"12500,5";01/12/2026 07:30`,
  ];

  it('un registre déposé, associé, contrôlé et publié entre au registre ; le même fichier ne crée aucun doublon', async () => {
    const { cookie } = await product.signUp();
    const fleet = await fleetOf(product, cookie);
    const classes = assetClassesResponse.parse(await call(product, cookie, 'GET', '/asset-classes'));
    const content = csv(register('IMP-1').map((line) => line.replace('{class}', classes[0]?.code ?? '')));
    const deposit = {
      sourceId: fleet.sourceId,
      kind: 'ASSET_REGISTER',
      legalEntityId: fleet.entity.legalEntityId,
      siteNodeId: fleet.site,
      fileName: 'parc.csv',
      content,
    };
    const mapping = {
      fields: { internal_code: 'code', class_code: 'classe', registration: 'immatriculation', km_value: 'km', reading_at: 'date du relevé' },
      dateOrder: 'DMY',
      decimalSeparator: ',',
    };
    const publishOnce = async () => {
      const { batchId } = await call<{ batchId: string }>(product, cookie, 'POST', '/import/batches', deposit);
      const before = batchResponse.parse(await call(product, cookie, 'GET', `/import/batches/${batchId}`));
      expect(before.headers).toEqual(['code', 'classe', 'immatriculation', 'km', 'date du relevé']);
      expect(before.fields.filter(({ required }) => required).map(({ name }) => name)).toEqual(['internal_code', 'class_code']);
      expect((await send(cookie, 'POST', `/import/batches/${batchId}/mapping`, mapping)).status).toBe(204);
      const counts = await call<Record<string, number>>(product, cookie, 'POST', `/import/batches/${batchId}/check`);
      const records = recordsResponse.parse(await call(product, cookie, 'GET', `/import/batches/${batchId}/records`)).items;
      const warnings = records.filter(({ status }) => status === 'WARNING').length;
      const published = publicationResponse.parse(
        await call(product, cookie, 'POST', `/import/batches/${batchId}/publish`, { acceptedWarnings: warnings }),
      );
      return { batchId, before, counts, records, published };
    };

    const first = await publishOnce();
    expect(first.before.mapping).toBeNull();
    expect(first.counts).toMatchObject({ VALID: 1 });
    expect(first.published).toMatchObject({ outcome: 'PUBLISHED', publishedCount: 1 });
    const imported = assetsResponse.parse(await call(product, cookie, 'GET', '/assets')).items.find(
      ({ internalCode }) => internalCode === 'IMP-1',
    );
    expect(imported).toMatchObject({ imported: true, identifiers: [{ kind: 'REGISTRATION', value: 'IMM-IMP-1' }] });
    expect(imported?.meters.find(({ kind }) => kind === 'KM')).toMatchObject({
      lastValue: '12500.5',
      lastReadAt: '2026-12-01T06:30:00.000Z',
    });

    const second = await publishOnce();
    // La correspondance de la source est proposée pour le fichier suivant.
    expect(second.before.mapping).toEqual({ ...mapping, fields: Object.fromEntries(Object.entries(mapping.fields).sort()) });
    expect(second.records.map(({ issues }) => issues.map(({ code }) => code))).toEqual([['ALREADY_IMPORTED']]);
    expect(second.published).toMatchObject({ outcome: 'PUBLISHED', publishedCount: 0, counts: { DUPLICATE: 1 } });
    const all = assetsResponse.parse(await call(product, cookie, 'GET', '/assets')).items;
    expect(all.filter(({ internalCode }) => internalCode === 'IMP-1')).toHaveLength(1);
    const batches = batchesResponse.parse(await call(product, cookie, 'GET', '/import/batches'));
    expect(batches.map(({ status }) => status)).toEqual(['PUBLISHED', 'PUBLISHED', 'RECEIVED']);
    expect(sourcesResponse.parse(await call(product, cookie, 'GET', '/import/sources'))).toHaveLength(1);
  });

  it('une ligne rouge bloque, une exclusion la retire ; une ligne ambre demande son acceptation ; un lot se rejette', async () => {
    const { cookie } = await product.signUp();
    const fleet = await fleetOf(product, cookie);
    const mapping = { fields: { asset_code: 'actif', read_at: 'date', km_value: 'km' }, dateOrder: 'DMY', decimalSeparator: ',' };
    const { batchId } = await call<{ batchId: string }>(product, cookie, 'POST', '/import/batches', {
      sourceId: fleet.sourceId,
      kind: 'METER_READING',
      legalEntityId: fleet.entity.legalEntityId,
      siteNodeId: fleet.site,
      fileName: 'releves.csv',
      content: csv([
        'actif;date;km',
        `${fleet.internalCode};03/12/2026 08:00;900`,
        `INCONNU;03/12/2026 08:00;10`,
        `${fleet.internalCode};04/12/2026 08:00;1200`,
      ]),
    });
    expect(errorOf(await send(cookie, 'POST', `/import/batches/${batchId}/check`))).toBe('422 rule_violated import.batch_received');
    expect((await send(cookie, 'POST', `/import/batches/${batchId}/mapping`, mapping)).status).toBe(204);
    const counts = await call<Record<string, number>>(product, cookie, 'POST', `/import/batches/${batchId}/check`);
    expect(counts).toMatchObject({ VALID: 1, WARNING: 1, INVALID: 1 });
    const blocked = publicationResponse.parse(await call(product, cookie, 'POST', `/import/batches/${batchId}/publish`, { acceptedWarnings: 1 }));
    expect(blocked.outcome).toBe('BLOCKED');

    const invalid = recordsResponse.parse(await call(product, cookie, 'GET', `/import/batches/${batchId}/records?status=INVALID`)).items;
    expect(invalid.map(({ rowNumber, issues }) => [rowNumber, issues])).toEqual([[3, [{ code: 'UNKNOWN_ASSET', severity: 'RED', field: 'asset_code' }]]]);
    const after = recordsResponse.parse(await call(product, cookie, 'GET', `/import/batches/${batchId}/records?after=3`)).items;
    expect(after.map(({ rowNumber }) => rowNumber)).toEqual([4]);
    expect(errorOf(await send(cookie, 'POST', `/import/records/${invalid[0]?.id ?? ''}/exclude`, { reason: ' ' }))).toBe(
      '400 invalid_request reason',
    );
    expect((await send(cookie, 'POST', `/import/records/${invalid[0]?.id ?? ''}/exclude`, { reason: 'Actif vendu' })).status).toBe(204);
    const unaccepted = publicationResponse.parse(
      await call(product, cookie, 'POST', `/import/batches/${batchId}/publish`, { acceptedWarnings: 0 }),
    );
    expect(unaccepted.outcome).toBe('NEEDS_ACCEPTANCE');
    const published = publicationResponse.parse(
      await call(product, cookie, 'POST', `/import/batches/${batchId}/publish`, { acceptedWarnings: 1 }),
    );
    expect(published).toMatchObject({ outcome: 'PUBLISHED', publishedCount: 2, counts: { EXCLUDED: 1, PUBLISHED: 2 } });
    // Le relevé en baisse est publié, et gardé en quarantaine par la base.
    const readings = readingsResponse.parse(await call(product, cookie, 'GET', `/assets/${fleet.assetId}/readings`));
    expect(readings.items.map(({ value, quality, imported }) => [value, quality, imported])).toEqual([
      ['1200', 'VALID', true],
      ['900', 'QUARANTINED', true],
      ['1000', 'VALID', false],
    ]);
    expect(errorOf(await send(cookie, 'POST', `/import/batches/${batchId}/reject`, { reason: 'Trop tard' }))).toBe(
      '422 rule_violated import.batch_published',
    );
    // Un lot seulement déposé n'a pas encore de correspondance : il se rejette une fois ses colonnes associées.
    const reject = () => send(cookie, 'POST', `/import/batches/${fleet.batchId}/reject`, { reason: 'Doublon du suivant' });
    expect(errorOf(await reject())).toBe('422 rule_violated import.batch_received');
    expect((await send(cookie, 'POST', `/import/batches/${fleet.batchId}/mapping`, mapping)).status).toBe(204);
    expect((await reject()).status).toBe(204);
    expect(batchResponse.parse(await call(product, cookie, 'GET', `/import/batches/${fleet.batchId}`))).toMatchObject({
      status: 'REJECTED',
      rejectionReason: 'Doublon du suivant',
    });
  });

  it("un fichier trop long est refusé par l'import, un corps démesuré par l'API ; les autres routes gardent leur limite", async () => {
    const { cookie } = await product.signUp();
    const fleet = await fleetOf(product, cookie);
    const deposit = (content: string) =>
      send(cookie, 'POST', '/import/batches', {
        sourceId: fleet.sourceId,
        kind: 'METER_READING',
        legalEntityId: fleet.entity.legalEntityId,
        siteNodeId: fleet.site,
        fileName: 'gros.csv',
        content,
      });
    const longer = Buffer.alloc(importLimits.maxBytes + 1, 'a').toString('base64');
    expect(errorOf(await deposit(longer))).toBe('422 rule_violated import.file_too_large');
    const huge = Buffer.alloc(importLimits.maxBytes * 2, 'a').toString('base64');
    expect((await deposit(huge)).status).toBe(413);
    expect(errorOf(await deposit('pas du base64 !'))).toBe('400 invalid_request content');
    const rows = ['actif;date;km', ...Array.from({ length: importLimits.maxRows + 1 }, (_, n) => `A${String(n)};01/12/2026;1`)];
    expect(errorOf(await deposit(csv(rows)))).toBe('422 rule_violated import.too_many_rows');
    const padded = { ...newAsset(fleet), make: 'x'.repeat(20 * 1024) };
    expect((await send(cookie, 'POST', '/assets', padded)).status).toBe(413);
    expect(errorOf(await deposit(csv(['actif;date;km'])))).toBe('422 rule_violated import.no_rows');
    // Le registre se dépose pour un site.
    const withoutSite = await send(cookie, 'POST', '/import/batches', {
      sourceId: fleet.sourceId,
      kind: 'ASSET_REGISTER',
      legalEntityId: fleet.entity.legalEntityId,
      siteNodeId: null,
      fileName: 'parc.csv',
      content: csv(['code;classe', 'A;B']),
    });
    expect(errorOf(withoutSite)).toBe('422 rule_violated import.site_required');
  });
});

describe('anomalies et immobilisations (mission 2.3)', () => {
  it("le chef d'atelier déclare, motive et remet en service ; un opérateur signale et immobilise ; le tri garde son motif", async () => {
    const admin = await product.signUp();
    const fleet = await fleetOf(product, admin.cookie);
    const operator = await product.colleague(admin, 'OPERATOR', fleet.site);
    const chief = await product.colleague(admin, 'WORKSHOP_MANAGER', fleet.site);
    const defects = `/assets/${fleet.assetId}/defects`;
    const downtimes = `/assets/${fleet.assetId}/downtimes`;
    // Une panne déclarée à la main porte son motif (§11.6).
    const breakdown = { cause: 'BREAKDOWN', startedAt: '2026-12-10T07:30', plannedEndAt: null };
    expect(errorOf(await send(chief.cookie, 'POST', downtimes, { ...breakdown, note: null }))).toBe('400 invalid_request note');
    expect(errorOf(await send(chief.cookie, 'POST', downtimes, { ...breakdown, note: '  ' }))).toBe('400 invalid_request note');
    const manual = downtimeResponse.parse(
      await call(product, chief.cookie, 'POST', downtimes, { ...breakdown, note: 'Moteur ne démarre pas' }),
    );
    // Une heure qui n'existe pas nomme son champ ; une fin avant le début est refusée avec sa règle.
    const end = `/downtimes/${manual.downtimeId}/end`;
    expect(errorOf(await send(chief.cookie, 'POST', end, { endedAt: '2026-02-30T08:00', note: null }))).toBe(
      '400 invalid_request endedAt',
    );
    expect(errorOf(await send(chief.cookie, 'POST', end, { endedAt: '2026-12-09T08:00', note: null }))).toBe(
      '422 rule_violated maintenance.end_before_start',
    );
    // L'opérateur ne remet pas en service, et ne planifie pas d'arrêt.
    expect(errorOf(await send(operator.cookie, 'POST', end, { endedAt: '2026-12-11T08:00', note: null }))).toBe(
      '403 access_denied',
    );
    const slot = { cause: 'WORKSHOP_SLOT', startedAt: '2026-12-12T08:00', plannedEndAt: '2026-12-12T18:00', note: 'Vidange' };
    expect(errorOf(await send(operator.cookie, 'POST', downtimes, slot))).toBe('403 access_denied');
    expect((await send(chief.cookie, 'POST', end, { endedAt: '2026-12-11T16:00', note: 'Démarreur changé' })).status).toBe(204);
    // Un arrêt planifié par le chef d'atelier, avec sa fin prévue, puis clos.
    const planned = downtimeResponse.parse(await call(product, chief.cookie, 'POST', downtimes, slot));
    expect(
      (await send(chief.cookie, 'POST', `/downtimes/${planned.downtimeId}/end`, { endedAt: '2026-12-12T17:00', note: null })).status,
    ).toBe(204);
    // Signaler et immobiliser : la panne commence à la déclaration (ARB-38), pas à l'heure constatée.
    const before = Date.now();
    const reported = reportedDefectResponse.parse(
      await call(product, operator.cookie, 'POST', defects, {
        severity: 'CRITICAL',
        description: '  Plaquettes de frein usées\nbruit métallique  ',
        observedAt: '2026-12-10T07:30',
        immobilize: true,
      }),
    );
    expect(reported.downtimeId).not.toBeNull();
    expect(errorOf(await send(operator.cookie, 'POST', `/defects/${reported.defectId}/triage`, { severity: 'LOW', reason: null }))).toBe(
      '403 access_denied',
    );
    // Baisser sans motif est refusé ; avec un motif, l'historique le garde.
    expect(errorOf(await send(chief.cookie, 'POST', `/defects/${reported.defectId}/triage`, { severity: 'HIGH', reason: '' }))).toBe(
      '422 rule_violated maintenance.reason_required',
    );
    const triaged = await send(chief.cookie, 'POST', `/defects/${reported.defectId}/triage`, {
      severity: 'HIGH',
      reason: 'Usure, freinage encore efficace',
    });
    expect(triaged.status).toBe(204);
    const [defect] = defectsResponse.parse(await call(product, operator.cookie, 'GET', defects)).items;
    expect(defect).toMatchObject({
      severity: 'HIGH',
      reportedSeverity: 'CRITICAL',
      status: 'TRIAGED',
      description: 'Plaquettes de frein usées\nbruit métallique',
      reportedByMe: true,
      observedAt: '2026-12-10T06:30:00.000Z',
      history: [{ fromSeverity: 'CRITICAL', toSeverity: 'HIGH', reason: 'Usure, freinage encore efficace' }],
    });
    // Une seule immobilisation ouverte par actif.
    expect(
      errorOf(await send(chief.cookie, 'POST', downtimes, { ...breakdown, startedAt: '2026-12-13T08:00', note: 'Autre' })),
    ).toBe('422 rule_violated maintenance.downtime_open');
    const list = downtimesResponse.parse(await call(product, admin.cookie, 'GET', downtimes)).items;
    expect(list.map(({ id, planned: isPlanned, endedAt }) => [id, isPlanned, endedAt])).toEqual([
      [reported.downtimeId, false, null],
      [planned.downtimeId, true, '2026-12-12T16:00:00.000Z'],
      [manual.downtimeId, false, '2026-12-11T15:00:00.000Z'],
    ]);
    expect(list[0]).toMatchObject({ defectId: reported.defectId, note: null });
    expect(Date.parse(list[0]?.startedAt ?? '')).toBeGreaterThanOrEqual(before - 1000);
    expect(list[2]).toMatchObject({ startedAt: '2026-12-10T06:30:00.000Z', note: 'Moteur ne démarre pas', endNote: 'Démarreur changé' });
  });

  it("de l'anomalie à la remise en service signée par l'API : le technicien travaille, le chef d'atelier signe", async () => {
    const admin = await product.signUp();
    const fleet = await fleetOf(product, admin.cookie);
    const operator = await product.colleague(admin, 'OPERATOR', fleet.site);
    const technician = await product.colleague(admin, 'TECHNICIAN', fleet.site);
    const chief = await product.colleague(admin, 'WORKSHOP_MANAGER', fleet.site);
    const reported = reportedDefectResponse.parse(
      await call(product, operator.cookie, 'POST', `/assets/${fleet.assetId}/defects`, {
        severity: 'HIGH',
        description: 'Frein arrière qui grince',
        observedAt: '2026-12-10T07:30',
        immobilize: true,
      }),
    );
    await call(product, chief.cookie, 'POST', `/defects/${reported.defectId}/triage`, { severity: 'HIGH', reason: null });
    const orders = `/assets/${fleet.assetId}/work-orders`;
    expect(errorOf(await send(operator.cookie, 'POST', orders, { kind: 'CORRECTIVE', description: 'x', defectIds: [] }))).toBe(
      '403 access_denied',
    );
    const created = workOrderCreatedResponse.parse(
      await call(product, technician.cookie, 'POST', orders, {
        kind: 'CORRECTIVE',
        description: 'Changer les plaquettes arrière',
        defectIds: [reported.defectId],
      }),
    );
    expect(created.number).toBe(1);
    const order = `/work-orders/${created.workOrderId}`;
    const to = (cookie: string, status: string, reason: string | null = null) =>
      send(cookie, 'POST', `${order}/status`, { to: status, reason });
    expect(errorOf(await to(technician.cookie, 'APPROVED'))).toBe('403 access_denied');
    expect((await to(chief.cookie, 'APPROVED')).status).toBe(204);
    expect((await to(technician.cookie, 'IN_PROGRESS')).status).toBe(204);
    expect(errorOf(await to(technician.cookie, 'TO_VERIFY'))).toBe('422 rule_violated maintenance.work_order_incomplete');
    // Pendant l'ordre ouvert, l'immobilisation ne se termine pas directement.
    expect(
      errorOf(await send(chief.cookie, 'POST', `/downtimes/${String(reported.downtimeId)}/end`, { endedAt: '2026-12-11T08:00', note: null })),
    ).toBe('422 rule_violated maintenance.downtime_work_order_open');
    const labour = { startedAt: '2026-12-11T08:00', endedAt: '2026-12-11T10:30' };
    expect(errorOf(await send(technician.cookie, 'POST', `${order}/labour`, { ...labour, endedAt: '2026-12-11T07:00' }))).toBe(
      '422 rule_violated maintenance.labour_end_before_start',
    );
    expect((await send(technician.cookie, 'POST', `${order}/labour`, labour)).status).toBe(204);
    expect(
      errorOf(await send(technician.cookie, 'POST', `${order}/parts`, { designation: 'Plaquettes', quantity: '1,5', supplier: null })),
    ).toBe('400 invalid_request quantity');
    expect(
      (await send(technician.cookie, 'POST', `${order}/parts`, { designation: 'Plaquettes', quantity: '4', supplier: '' })).status,
    ).toBe(204);
    expect(
      (await send(technician.cookie, 'POST', `${order}/findings`, { cause: 'Plaquettes usées', confidence: 'CONFIRMED' })).status,
    ).toBe(204);
    expect((await to(technician.cookie, 'TO_VERIFY')).status).toBe(204);
    expect(errorOf(await send(technician.cookie, 'POST', `${order}/release`, { exceptionReason: null, note: null }))).toBe(
      '403 access_denied',
    );
    expect((await send(chief.cookie, 'POST', `${order}/release`, { exceptionReason: null, note: 'Essai routier fait' })).status).toBe(
      204,
    );
    const detail = workOrderResponse.parse(await call(product, operator.cookie, 'GET', order));
    expect(detail).toMatchObject({
      number: 1,
      status: 'CLOSED',
      missing: [],
      workedByMe: false,
      // Le temps passé est réservé à l'atelier : l'opérateur sait qu'il ne le voit pas.
      labour: null,
      parts: [{ designation: 'Plaquettes', quantity: '4.000', supplier: null }],
      defects: [{ id: reported.defectId, status: 'RESOLVED' }],
      release: { byMe: false, exceptionReason: null, note: 'Essai routier fait' },
    });
    expect(workOrderResponse.parse(await call(product, chief.cookie, 'GET', order)).labour).toEqual([
      { startedAt: '2026-12-11T07:00:00.000Z', endedAt: '2026-12-11T09:30:00.000Z', byMe: false },
    ]);
    expect(workOrdersResponse.parse(await call(product, operator.cookie, 'GET', orders)).items).toHaveLength(1);
    const [downtime] = downtimesResponse.parse(await call(product, operator.cookie, 'GET', `/assets/${fleet.assetId}/downtimes`)).items;
    expect(downtime?.endedAt).toBe(detail.release?.signedAt);
  });

  it("le système touché passe par l'API, du signalement au constat ; un code mal écrit nomme son champ", async () => {
    const admin = await product.signUp();
    const fleet = await fleetOf(product, admin.cookie);
    const { cookie: operator } = await product.colleague(admin, 'OPERATOR', fleet.site);
    const { cookie: chief } = await product.colleague(admin, 'WORKSHOP_MANAGER', fleet.site);
    expect(errorOf(await product.send('GET', '/asset-systems', {}))).toMatch(/^401 /);
    const { items } = assetSystemsResponse.parse(await call(product, operator, 'GET', '/asset-systems'));
    expect(items).toHaveLength(15);
    expect(items[5]).toMatchObject({ code: 'BRAKES', label: { fr: 'Freins', ar: 'الفرامل', en: 'Brakes' }, retired: false });
    const defects = `/assets/${fleet.assetId}/defects`;
    const body = { severity: 'HIGH', description: 'La benne ne monte plus', observedAt: '2026-12-10T07:30', immobilize: false };
    for (const [systemCode, refusal] of [
      ['freins', '400 invalid_request systemCode'],
      [12, '400 invalid_request systemCode'],
      ['INCONNU', '422 rule_violated maintenance.system_unknown'],
    ] as const) {
      expect(errorOf(await send(operator, 'POST', defects, { ...body, systemCode })), String(systemCode)).toBe(refusal);
    }
    const { defectId } = reportedDefectResponse.parse(
      await call(product, operator, 'POST', defects, { ...body, systemCode: 'BODY' }),
    );
    const triage = `/defects/${defectId}/triage`;
    expect((await send(chief, 'POST', triage, { severity: 'HIGH', reason: null, systemCode: 'WORK_EQUIPMENT' })).status).toBe(204);
    expect(defectsResponse.parse(await call(product, operator, 'GET', defects)).items).toMatchObject([
      { systemCode: 'WORK_EQUIPMENT', history: [{ fromSystemCode: 'BODY', toSystemCode: 'WORK_EQUIPMENT' }] },
    ]);
    const { workOrderId } = workOrderCreatedResponse.parse(
      await call(product, chief, 'POST', `/assets/${fleet.assetId}/work-orders`, {
        kind: 'CORRECTIVE',
        description: 'Contrôler la benne',
        defectIds: [defectId],
      }),
    );
    const order = `/work-orders/${workOrderId}`;
    for (const to of ['APPROVED', 'IN_PROGRESS']) await call(product, chief, 'POST', `${order}/status`, { to, reason: null });
    const finding = { cause: 'Flexible fissuré', confidence: 'CONFIRMED' };
    expect(errorOf(await send(chief, 'POST', `${order}/findings`, { ...finding, systemCode: 'INCONNU' }))).toBe(
      '422 rule_violated maintenance.system_unknown',
    );
    expect((await send(chief, 'POST', `${order}/findings`, { ...finding, systemCode: 'HYDRAULICS' })).status).toBe(204);
    expect(workOrderResponse.parse(await call(product, operator, 'GET', order))).toMatchObject({
      defects: [{ systemCode: 'WORK_EQUIPMENT' }],
      findings: [{ systemCode: 'HYDRAULICS' }],
    });
  });

  it("du dossier à la décision par l'API : le chef d'atelier instruit, le responsable du parc décide", async () => {
    const admin = await product.signUp();
    const fleet = await fleetOf(product, admin.cookie);
    const chief = await product.colleague(admin, 'WORKSHOP_MANAGER', fleet.site);
    const manager = await product.colleague(admin, 'FLEET_MANAGER', fleet.site);
    const technician = await product.colleague(admin, 'TECHNICIAN', fleet.site);
    const { defectId } = reportedDefectResponse.parse(
      await call(product, technician.cookie, 'POST', `/assets/${fleet.assetId}/defects`, {
        severity: 'HIGH',
        description: 'Frein arrière qui grince',
        observedAt: '2026-12-10T07:30',
        immobilize: false,
      }),
    );
    await call(product, chief.cookie, 'POST', `/defects/${defectId}/triage`, { severity: 'HIGH', reason: null });
    const cases = `/assets/${fleet.assetId}/decision-cases`;
    const question = { defectId, question: 'Le camion peut-il repartir demain ?', dueAt: '2099-12-31T08:00' };
    expect(errorOf(await send(technician.cookie, 'POST', cases, question))).toBe('403 access_denied');
    expect(errorOf(await send(chief.cookie, 'POST', cases, { ...question, dueAt: '2026-12-10T08:00' }))).toBe(
      '422 rule_violated decision.due_past',
    );
    const created = decisionCaseCreatedResponse.parse(await call(product, chief.cookie, 'POST', cases, question));
    const one = `/decision-cases/${created.caseId}`;
    const option = { kind: 'INSPECT', summary: 'Mesurer', consequences: 'Une heure d’arrêt', estimatedCost: null, estimatedDelayHours: 1 };
    expect(errorOf(await send(chief.cookie, 'POST', `${one}/options`, { ...option, estimatedCost: '12,5' }))).toBe(
      '400 invalid_request estimatedCost',
    );
    expect((await send(chief.cookie, 'POST', `${one}/evidence`, { kind: 'STATEMENT', statement: 'Livraison jeudi' })).status).toBe(204);
    expect((await send(chief.cookie, 'POST', `${one}/options`, option)).status).toBe(204);
    const submit = { to: 'PREPARED', reason: null, reliability: 'MEDIUM', strength: 'MEDIUM', strengthReason: 'Anomalie confirmée au tri' };
    expect(errorOf(await send(chief.cookie, 'POST', `${one}/status`, submit))).toBe('422 rule_violated decision.case_incomplete');
    const nothing = { ...option, kind: 'DO_NOTHING', summary: 'Laisser rouler', estimatedCost: '0.00', estimatedDelayHours: null };
    expect((await send(chief.cookie, 'POST', `${one}/options`, nothing)).status).toBe(204);
    expect((await send(chief.cookie, 'POST', `${one}/status`, submit)).status).toBe(204);

    const seen = decisionCaseResponse.parse(await call(product, manager.cookie, 'GET', one));
    expect(seen).toMatchObject({
      status: 'PREPARED',
      dueAt: '2099-12-31T07:00:00.000Z',
      preparedByMe: false,
      evidence: [{ kind: 'DEFECT', corroborated: true, observedAt: '2026-12-10T06:30:00.000Z' }, { kind: 'STATEMENT' }],
      // Un coût saisi à zéro est un zéro ; un coût non saisi est absent.
      options: [{ estimatedCost: null, currency: null }, { estimatedCost: '0.00', currency: 'DZD' }],
    });
    const choice = {
      kind: 'CHOICE',
      caseVersion: seen.version,
      optionId: seen.options[0]?.id,
      reason: 'Mesurer avant de changer',
      expectedEffect: 'Une réponse nette',
      reviewOn: '2099-12-31',
      exceptionReason: null,
      baseline: { kind: 'STATEMENT', statement: 'Un arrêt par semaine' },
      confounders: ' ',
      action: { summary: 'Mesurer au banc', ownerId: seen.owners[0]?.membershipId, dueOn: '2099-12-30' },
    };
    expect(errorOf(await send(chief.cookie, 'POST', `${one}/decision`, choice))).toBe('403 access_denied');
    expect(errorOf(await send(manager.cookie, 'POST', `${one}/decision`, { ...choice, caseVersion: seen.version - 1 }))).toBe(
      '422 rule_violated decision.case_changed',
    );
    expect((await send(manager.cookie, 'POST', `${one}/decision`, choice)).status).toBe(201);
    const decided = decisionCaseResponse.parse(await call(product, chief.cookie, 'GET', one));
    expect(decided).toMatchObject({ status: 'DECIDED', decisions: [{ kind: 'CHOICE', reviewOn: '2099-12-31', byMe: false }] });
    expect(errorOf(await send(technician.cookie, 'GET', one))).toBe('403 access_denied');
    expect(decisionCasesResponse.parse(await call(product, manager.cookie, 'GET', '/decision-cases')).items).toHaveLength(1);
    expect(decisionCasesResponse.parse(await call(product, manager.cookie, 'GET', cases)).items).toHaveLength(1);
  });

  it("un membre d'un autre site du même client ne voit ni ne signale", async () => {
    const admin = await product.signUp();
    const fleet = await fleetOf(product, admin.cookie);
    const { nodeId: elsewhere } = await call<{ nodeId: string }>(product, admin.cookie, 'POST', '/organization/sites', {
      parentId: fleet.entity.nodeId,
      code: `AUTRE-${randomUUID().slice(0, 6)}`,
      name: 'Autre dépôt',
    });
    const outsider = await product.colleague(admin, 'OPERATOR', elsewhere);
    const defects = `/assets/${fleet.assetId}/defects`;
    const body = { severity: 'LOW', description: 'Rétroviseur fendu', observedAt: '2026-12-10T07:30', immobilize: false };
    expect(errorOf(await send(outsider.cookie, 'GET', defects))).toBe('403 access_denied');
    expect(errorOf(await send(outsider.cookie, 'POST', defects, body))).toBe('403 access_denied');
    expect((await send(admin.cookie, 'POST', defects, body)).status).toBe(201);
    expect(defectsResponse.parse(await call(product, admin.cookie, 'GET', defects)).items).toHaveLength(1);
  });
});

describe('disponibilité du parc (mission 2.6)', () => {
  it("un brouillon ne compte pas ; activé puis immobilisé, l'actif compte ; chacun lit ses sites", async () => {
    const admin = await product.signUp();
    const fleet = await fleetOf(product, admin.cookie);
    const { nodeId: elsewhere } = await call<{ nodeId: string }>(product, admin.cookie, 'POST', '/organization/sites', {
      parentId: fleet.entity.nodeId,
      code: `AUTRE-${randomUUID().slice(0, 6)}`,
      name: 'Autre dépôt',
    });
    const operator = await product.colleague(admin, 'OPERATOR', fleet.site);
    const outsider = await product.colleague(admin, 'FLEET_MANAGER', elsewhere);
    const read = async (cookie: string) => availabilityResponse.parse(await call(product, cookie, 'GET', '/availability'));

    expect(await read(admin.cookie)).toMatchObject({
      fleet: { tracked: 0, rate: null },
      counts: { measured: 0, unknown: 0, draft: 1, outside: 0 },
      items: [],
    });
    await call(product, admin.cookie, 'POST', `/assets/${fleet.assetId}/activate`);
    expect(await read(admin.cookie)).toMatchObject({
      fleet: { tracked: 0, rate: null },
      counts: { measured: 0, unknown: 1, draft: 0, outside: 0 },
      items: [{ assetId: fleet.assetId, status: 'UNKNOWN' }],
    });
    await call(product, operator.cookie, 'POST', `/assets/${fleet.assetId}/defects`, {
      severity: 'CRITICAL',
      description: 'Frein qui grince',
      observedAt: '2026-12-10T07:30',
      immobilize: true,
    });
    const report = await read(operator.cookie);
    expect(report.counts).toEqual({ measured: 1, unknown: 0, draft: 0, outside: 0 });
    expect(report.items).toMatchObject([
      { assetId: fleet.assetId, internalCode: fleet.internalCode.toUpperCase(), siteName: 'Dépôt fictif', status: 'MEASURED', stateAtEnd: 'UNPLANNED' },
    ]);
    expect(report.fleet.unplannedStops).toBe(1);
    expect(report.fleet.available + report.fleet.unplanned).toBe(report.fleet.tracked);
    expect(await read(outsider.cookie)).toMatchObject({
      counts: { measured: 0, unknown: 0, draft: 0, outside: 0 },
      items: [],
    });
  });

  it('au-delà de deux cents actifs, chacun se lit encore, page par page, les inconnus à la fin', async () => {
    const admin = await product.signUp();
    const fleet = await fleetOf(product, admin.cookie);
    await call(product, admin.cookie, 'POST', `/assets/${fleet.assetId}/activate`);
    await call(product, admin.cookie, 'POST', `/assets/${fleet.assetId}/defects`, {
      severity: 'CRITICAL',
      description: 'Frein qui grince',
      observedAt: '2026-12-10T07:30',
      immobilize: true,
    });
    const database = await product.database.connect();
    await database.query(
      `WITH model AS (SELECT * FROM assets.asset WHERE id = $1), copies AS (
         INSERT INTO org.operational_entity (tenant_id, entity_type, org_node_id, label)
         SELECT m.tenant_id, 'ASSET', e.org_node_id, 'Copie fictive'
         FROM model m JOIN org.operational_entity e ON e.id = m.entity_id, generate_series(1, 200)
         RETURNING id, tenant_id
       ) SELECT set_config('essai.copies', string_agg(id::text, ','), false) FROM copies`,
      [fleet.assetId],
    );
    await database.query(
      `INSERT INTO assets.asset (tenant_id, entity_id, class_id, internal_code, lifecycle)
       SELECT m.tenant_id, copy.id::uuid, m.class_id, 'COPIE-' || copy.rank, 'ACTIVE'
       FROM assets.asset m, unnest(string_to_array(current_setting('essai.copies'), ',')) WITH ORDINALITY AS copy (id, rank)
       WHERE m.id = $1`,
      [fleet.assetId],
    );
    const read = async (page: number) =>
      availabilityResponse.parse(await call(product, admin.cookie, 'GET', `/availability?page=${String(page)}`));
    const [first, second, beyond] = [await read(1), await read(2), await read(3)];
    expect(first).toMatchObject({ page: 1, pages: 2, counts: { measured: 1, unknown: 200 } });
    expect(first.items).toHaveLength(200);
    expect(first.items[0]?.status).toBe('MEASURED');
    expect(second).toMatchObject({ page: 2, pages: 2, items: [{ status: 'UNKNOWN' }] });
    expect(new Set([...first.items, ...second.items].map(({ assetId }) => assetId)).size).toBe(201);
    expect(beyond.items).toEqual([]);
  });

  it('une période incomplète, inversée, impossible ou future est refusée, comme un paramètre inconnu', async () => {
    const { cookie } = await product.signUp();
    const cases: [query: string, refusal: string][] = [
      ['from=2026-12-01', '400 invalid_request to'],
      ['to=2026-12-01', '400 invalid_request to'],
      ['from=2026-12-02&to=2026-12-01', '400 invalid_request to'],
      ['from=2026-02-30&to=2026-03-01', '400 invalid_request from'],
      ['from=0000-01-01&to=2026-03-01', '400 invalid_request from'],
      ['from=2099-01-01&to=2099-01-02', '400 invalid_request from'],
      ['page=0', '400 invalid_request page'],
      [`tenantId=${randomUUID()}`, '400 invalid_request'],
    ];
    for (const [query, refusal] of cases) {
      expect(errorOf(await send(cookie, 'GET', `/availability?${query}`)), query).toBe(refusal);
    }
    const past = availabilityResponse.parse(await call(product, cookie, 'GET', '/availability?from=2026-11-01&to=2026-11-30'));
    expect(past.period).toEqual({
      firstDay: '2026-11-01',
      lastDay: '2026-11-30',
      from: '2026-10-31T23:00:00.000Z',
      to: '2026-11-30T23:00:00.000Z',
    });
  });
});

describe("coût des jours d'arrêt", () => {
  it('le contrôleur donne un coût, l’écran le chiffre ; l’atelier voit les jours sans l’argent', async () => {
    const admin = await product.signUp();
    const fleet = await fleetOf(product, admin.cookie);
    const controller = await product.colleague(admin, 'CONTROLLER', null);
    const workshop = await product.colleague(admin, 'WORKSHOP_MANAGER', null);
    await call(product, admin.cookie, 'POST', `/assets/${fleet.assetId}/activate`);
    const { downtimeId } = await call<{ downtimeId: string }>(product, admin.cookie, 'POST', `/assets/${fleet.assetId}/defects`, {
      severity: 'CRITICAL',
      description: 'Frein qui grince',
      observedAt: '2026-12-10T07:30',
      immobilize: true,
    });
    // L'arrêt commence maintenant : il est reculé à l'activation, vingt jours plus tôt, pour avoir un temps à compter.
    const owner = await product.database.connect();
    await owner.query('BEGIN');
    await owner.query('SET LOCAL session_replication_role = replica');
    await owner.query("UPDATE assets.asset SET activated_at = now() - interval '20 days' WHERE id = $1", [fleet.assetId]);
    await owner.query("UPDATE maintenance.downtime_event SET started_at = now() - interval '20 days' WHERE id = $1", [downtimeId]);
    await owner.query('COMMIT');
    const wide = 'from=2026-01-01&to=2099-12-31';
    const read = async (cookie: string, more = '') =>
      downtimeCostsResponse.parse(await call(product, cookie, 'GET', `/downtime-costs?${wide}${more}`));

    const before = await read(controller.cookie);
    expect(before.formula).toEqual({ id: 'FL-20', version: 2 });
    expect(before.total).toMatchObject({ stops: 1, planned: 0, costs: [], uncosted: before.total.unplanned, hidden: 0 });
    expect(before.withoutCost).toMatchObject([{ classId: fleet.classId, className: 'Porteur fictif' }]);
    const settings = downtimeRatesResponse.parse(await call(product, controller.cookie, 'GET', '/downtime-rates'));
    expect(settings).toMatchObject({ currency: 'DZD', canManageClasses: true, classes: [{ classId: fleet.classId, history: [] }], assets: [] });

    const cost = { cost: { amount: '12000', currency: 'DZD' }, validFrom: '2026-01-01' };
    await call(product, controller.cookie, 'POST', '/downtime-rates', { ...cost, classId: fleet.classId, assetCode: null });
    const after = await read(controller.cookie);
    expect(after.total).toMatchObject({ uncosted: 0, costs: [{ currency: 'DZD' }] });
    expect(Number(after.total.costs[0]?.amount)).toBeGreaterThanOrEqual(240_000);
    expect(after.items).toMatchObject([{ downtimeId, assetId: fleet.assetId, className: 'Porteur fictif', siteName: 'Dépôt fictif', endedAt: null }]);
    // La liste d'une étape ouvre exactement les arrêts qu'elle compte.
    for (const { step, stops } of after.steps) expect((await read(controller.cookie, `&step=${step}`)).items).toHaveLength(stops);
    expect((await read(controller.cookie, '&step=PARTS')).items).toEqual([]);

    const blind = await read(workshop.cookie);
    expect(blind.total).toMatchObject({ costs: [], uncosted: 0, hidden: blind.total.unplanned });
    expect(blind.items[0]).toMatchObject({ costs: [], uncosted: 0, hidden: blind.items[0]?.unplanned });
    expect(blind.steps.every(({ costs, uncosted }) => costs.length === 0 && uncosted === 0)).toBe(true);
    expect(errorOf(await send(workshop.cookie, 'GET', '/downtime-rates'))).toBe('403 access_denied');
    expect(errorOf(await send(workshop.cookie, 'POST', '/downtime-rates', { ...cost, classId: fleet.classId, assetCode: null }))).toBe('403 access_denied');
  });

  it('étape triée par son temps, délai de signalement, nombre non planifié, pages et droit de régler une classe', async () => {
    const admin = await product.signUp();
    const fleet = await fleetOf(product, admin.cookie);
    await call(product, admin.cookie, 'POST', `/assets/${fleet.assetId}/activate`);
    const local = await product.colleague(admin, 'CONTROLLER', fleet.site);
    expect(downtimeRatesResponse.parse(await call(product, local.cookie, 'GET', '/downtime-rates')).canManageClasses).toBe(false);
    const owner = await product.database.connect();
    await owner.query('BEGIN');
    await owner.query('SET LOCAL session_replication_role = replica');
    await owner.query("UPDATE assets.asset SET activated_at = '2025-01-01' WHERE id = $1", [fleet.assetId]);
    // 200 arrêts d'une heure sans rien de signalé ; un long arrêt signalé une heure avant sa fin ; un arrêt planifié tenu.
    const stop = (start: string, more = '', values = '') =>
      `INSERT INTO maintenance.downtime_event (tenant_id, asset_id, cause, started_at, ended_at, note, declared_by, ended_by${more})
       SELECT a.tenant_id, a.id, ${start}, 'Motif fictif', m.id, m.id${values}
       FROM assets.asset a JOIN iam.tenant_membership m ON m.tenant_id = a.tenant_id AND m.id = a.created_by`;
    await owner.query(
      `${stop("'BREAKDOWN', timestamptz '2026-02-01Z' + n * interval '1 day', timestamptz '2026-02-01Z' + n * interval '1 day' + interval '1 hour'")}
       CROSS JOIN generate_series(1, 200) n WHERE a.id = $1`,
      [fleet.assetId],
    );
    await owner.query(
      `WITH cause AS (
         INSERT INTO maintenance.defect (tenant_id, asset_id, reported_severity, severity, description, observed_at, reported_by, reported_at)
         SELECT tenant_id, id, 'HIGH', 'HIGH', 'Anomalie fictive', '2026-01-10T19:00Z', created_by, '2026-01-10T23:00Z' FROM assets.asset WHERE id = $1
         RETURNING id, asset_id)
       ${stop("'BREAKDOWN', timestamptz '2026-01-10Z', timestamptz '2026-01-11Z'", ', defect_id', ', cause.id')} JOIN cause ON cause.asset_id = a.id`,
      [fleet.assetId],
    );
    await owner.query(
      `${stop("'WORKSHOP_SLOT', timestamptz '2026-01-20Z', timestamptz '2026-01-21Z'", ', planned_end_at', ", timestamptz '2026-01-21Z'")} WHERE a.id = $1`,
      [fleet.assetId],
    );
    await owner.query('COMMIT');
    const read = async (more: string) =>
      downtimeCostsResponse.parse(await call(product, admin.cookie, 'GET', `/downtime-costs?from=2026-01-01&to=2026-10-31${more}`));
    const [first, second, beyond] = [await read(''), await read('&page=2'), await read('&page=3')];
    expect(first.total).toMatchObject({ stops: 202, unplannedStops: 201, planned: 24 * 3_600_000, unplanned: 224 * 3_600_000 });
    expect([first.items.length, first.page, first.pages]).toEqual([200, 1, 2]);
    expect([second.items.length, second.page, second.pages, beyond.items.length]).toEqual([2, 2, 2, 0]);
    expect(new Set([...first.items, ...second.items].map(({ downtimeId }) => downtimeId)).size).toBe(202);
    // Tous : le plus long temps non planifié d'abord, l'arrêt planifié en dernier.
    expect(first.items[0]).toMatchObject({ unplanned: 24 * 3_600_000, reportDelay: 4 * 3_600_000 });
    expect(second.items.at(-1)).toMatchObject({ unplanned: 0, cause: 'WORKSHOP_SLOT', reportDelay: null });
    // Dans une étape : le plus long dans cette étape d'abord, même s'il est planifié.
    const report = await read('&step=REPORT');
    expect([report.step, report.items[0]?.planned, report.pages]).toEqual(['REPORT', 24 * 3_600_000, 2]);
    expect((await read('&step=TRIAGE')).items).toHaveLength(1);
  });

  it('une cible double ou absente, un montant ou un jour impossible, une période fausse sont refusés', async () => {
    const { cookie } = await product.signUp();
    const cost = { cost: { amount: '1', currency: 'DZD' }, validFrom: '2026-01-01', classId: randomUUID(), assetCode: null };
    const cases: [body: Record<string, unknown>, refusal: string][] = [
      [{ ...cost, assetCode: 'CAM' }, '400 invalid_request classId'],
      [{ ...cost, classId: null }, '400 invalid_request classId'],
      [{ ...cost, cost: { amount: '-1', currency: 'DZD' } }, '400 invalid_request cost.amount'],
      [{ ...cost, cost: { amount: '1', currency: 'dinar' } }, '400 invalid_request cost.currency'],
      [{ ...cost, validFrom: '2026-02-30' }, '400 invalid_request validFrom'],
      [cost, '403 access_denied'],
    ];
    for (const [body, refusal] of cases) expect(errorOf(await send(cookie, 'POST', '/downtime-rates', body))).toBe(refusal);
    for (const [query, refusal] of [
      ['from=2026-12-02&to=2026-12-01', '400 invalid_request to'],
      ['from=2099-01-01&to=2099-01-02', '400 invalid_request from'],
      ['step=OTHER', '400 invalid_request step'],
    ] as const) {
      expect(errorOf(await send(cookie, 'GET', `/downtime-costs?${query}`)), query).toBe(refusal);
    }
  });
});

describe('inspections mesurées', () => {
  const blank = { lowLimit: null, lowWarning: null, highWarning: null, highLimit: null, readingError: null, validityDays: null };
  const lining = { systemCode: 'BRAKES', name: 'Épaisseur de garniture', position: '', method: 'Jauge', conditions: null, unitCode: 'MILLIMETRE', ...blank };
  const pointOf = async (cookie: string, classId: string, more: Record<string, unknown> = {}) =>
    (await call<{ pointId: string }>(product, cookie, 'POST', '/measurement-points', { classId, ...lining, ...more })).pointId;
  const sheet = async (cookie: string, assetId: string) => assetInspectionsResponse.parse(await call(product, cookie, 'GET', `/assets/${assetId}/inspections`));

  it("du point à la mesure corrigée par l'API : le responsable règle, le technicien mesure et relève le compteur", async () => {
    const admin = await product.signUp();
    const fleet = await fleetOf(product, admin.cookie);
    const chief = await product.colleague(admin, 'FLEET_MANAGER');
    const technician = await product.colleague(admin, 'TECHNICIAN');
    const { items: units } = measurementUnitsResponse.parse(await call(product, technician.cookie, 'GET', '/measurement-units'));
    expect(units.find(({ code }) => code === 'MILLIMETRE')?.label).toEqual({ fr: 'mm', ar: 'مم', en: 'mm' });
    const pointId = await pointOf(chief.cookie, fleet.classId, { lowLimit: '3', lowWarning: '5', validityDays: 3650 });
    const { items, canManage } = measurementPointsResponse.parse(await call(product, technician.cookie, 'GET', '/measurement-points'));
    // Une ligne vide n'est pas un emplacement.
    expect([canManage, items]).toMatchObject([false, [{ id: pointId, position: null, limits: { own: false, lowLimit: '3' } }]]);
    expect(await sheet(technician.cookie, fleet.assetId)).toMatchObject({ canRecord: true, canManage: false, inspections: [], points: [{ redo: 'NEVER' }] });
    expect((await sheet(technician.cookie, fleet.assetId)).meters.sort()).toEqual(['HOURS', 'KM']);

    const url = `/assets/${fleet.assetId}/inspections`;
    const recorded = inspectionRecordedResponse.parse(
      await call(product, technician.cookie, 'POST', url, {
        inspectedAt: '2026-12-05T10:30',
        note: 'Roue déposée',
        measurements: [{ pointId, value: '0.4' }],
        readings: [{ kind: 'KM', value: '1500' }, { kind: 'HOURS', value: '120' }],
      }),
    );
    expect(recorded).toMatchObject({ measurements: [{ pointId, verdict: 'CRITICAL' }], readings: [{ quality: 'VALID' }, { quality: 'VALID' }] });
    const read = await sheet(technician.cookie, fleet.assetId);
    expect(read.inspections).toMatchObject([
      { inspectedAt: '2026-12-05T09:30:00.000Z', note: 'Roue déposée', measurements: [{ value: '0.4', verdict: 'CRITICAL', canDiscard: true, limits: { lowLimit: '3' } }] },
    ]);
    expect(read.inspections[0]?.readings.map(({ kind, value }) => `${kind} ${value}`).sort()).toEqual(['HOURS 120', 'KM 1500']);
    expect(measurementWatchResponse.parse(await call(product, chief.cookie, 'GET', '/measurements-to-watch?watch=CRITICAL')).counts).toEqual({ CRITICAL: 0, WARNING: 0, REDO: 0 });
    await call(product, admin.cookie, 'POST', `/assets/${fleet.assetId}/activate`);
    expect(measurementWatchResponse.parse(await call(product, chief.cookie, 'GET', '/measurements-to-watch?watch=CRITICAL')).items).toMatchObject([{ asset: { id: fleet.assetId } }]);

    const discard = `/inspection-measurements/${recorded.measurements[0]?.id ?? ''}/discard`;
    expect(errorOf(await send(technician.cookie, 'POST', discard, { reason: ' ', value: null }))).toBe('400 invalid_request reason');
    const { corrected } = discardMeasurementResponse.parse(await call(product, technician.cookie, 'POST', discard, { reason: 'Virgule mal lue', value: '4' }));
    expect(corrected?.verdict).toBe('WARNING');
    expect(errorOf(await send(technician.cookie, 'POST', discard, { reason: 'Encore', value: null }))).toBe('422 rule_violated maintenance.measurement_discarded');
    expect((await sheet(chief.cookie, fleet.assetId)).points).toMatchObject([{ latest: { value: '4', verdict: 'WARNING' }, redo: null }]);

    // Le réglage d'un seul actif, puis son retour à celui de la classe.
    const seen = (await sheet(chief.cookie, fleet.assetId)).points[0]?.limits?.id;
    await call(product, chief.cookie, 'POST', `/measurement-points/${pointId}/limits`, { assetId: fleet.assetId, seenId: seen, ...blank, lowLimit: '6' });
    const own = (await sheet(chief.cookie, fleet.assetId)).points[0]?.limits;
    expect(own).toMatchObject({ own: true, lowLimit: '6', lowWarning: null });
    await call(product, chief.cookie, 'POST', `/measurement-points/${pointId}/limits/return`, { assetId: fleet.assetId, seenId: own?.id });
    expect((await sheet(chief.cookie, fleet.assetId)).points[0]?.limits).toMatchObject({ own: false, lowLimit: '3' });
    expect(errorOf(await send(technician.cookie, 'POST', `/measurement-points/${pointId}/retire`))).toBe('403 access_denied');
    await call(product, chief.cookie, 'POST', `/measurement-points/${pointId}/retire`);
    expect(measurementPointsResponse.parse(await call(product, chief.cookie, 'GET', '/measurement-points')).items).toEqual([]);
  });

  it('un relevé douteux reste marqué et la mesure est gardée ; un relevé refusé annule toute l’inspection', async () => {
    const { cookie } = await product.signUp();
    const fleet = await fleetOf(product, cookie);
    const pointId = await pointOf(cookie, fleet.classId);
    const url = `/assets/${fleet.assetId}/inspections`;
    const inspection = { inspectedAt: '2026-12-05T10:30', note: null, measurements: [{ pointId, value: '-1.5' }], readings: [{ kind: 'KM', value: '900' }] };
    const recorded = inspectionRecordedResponse.parse(await call(product, cookie, 'POST', url, inspection));
    expect(recorded).toMatchObject({ measurements: [{ verdict: 'NO_LIMIT' }], readings: [{ kind: 'KM', quality: 'QUARANTINED' }] });
    const before = await sheet(cookie, fleet.assetId);
    expect(before.inspections).toMatchObject([{ measurements: [{ value: '-1.5', limits: null }], readings: [{ value: '900', quality: 'QUARANTINED' }] }]);
    // Un relevé de ce compteur existe déjà à cette heure.
    expect(errorOf(await send(cookie, 'POST', url, inspection))).toMatch(/ assets\.reading_exists$/);
    const refused: [Record<string, unknown>, string][] = [
      [{ measurements: [] }, '400 invalid_request measurements'],
      [{ measurements: [{ pointId, value: '1,5' }] }, '400 invalid_request measurements.0.value'],
      [{ measurements: [{ pointId, value: '1' }, { pointId, value: '2' }] }, '400 invalid_request measurements'],
      [{ verdict: 'OK' }, '400 invalid_request'],
      [{ inspectedAt: '2026-02-30T10:00' }, '400 invalid_request inspectedAt'],
      [{ inspectedAt: '2099-01-01T10:00' }, '422 rule_violated maintenance.date_future'],
    ];
    for (const [more, refusal] of refused) expect(errorOf(await send(cookie, 'POST', url, { ...inspection, readings: [], ...more })), JSON.stringify(more)).toBe(refusal);
    expect(await sheet(cookie, fleet.assetId)).toEqual(before);
  });
});
