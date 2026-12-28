// La carte des sites et des équipements (mission 3.40), par l'API réelle : ce que chacun y voit, qui place un site, ce
// que la base garde, et le fond de carte servi depuis chez nous.
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { errorResponse, mapResponse, mapSiteResponse, type MapSite } from '@nexttransit/contracts';
import { settings } from '@nexttransit/settings';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { pageSize } from '../../apps/api/dist/assets.controller.js';
import { Basemap } from '../../apps/api/dist/basemap.js';
import { dataFrom, onlyTile, tinyBasemap } from './basemap.ts';
import { fixture } from './fixture.ts';
import { call, fleetOf, type Fleet } from './fleet.ts';
import { startProduct, type Product } from './product.ts';
import { inTenant } from './two-tenants.ts';

let product: Product;
let owner: pg.Client;
let make: ReturnType<typeof fixture>;
const mapFile = tinyBasemap();

beforeAll(async () => {
  product = await startProduct(undefined, undefined, mapFile);
  owner = await product.database.connect('nt_owner');
  make = fixture(owner);
});
afterAll(async () => {
  await (product as Product | undefined)?.stop();
});

const mapOf = async (cookie: string) => mapResponse.parse(await call(product, cookie, 'GET', '/map'));
const siteOf = async (cookie: string, id: string) => mapSiteResponse.parse(await call(product, cookie, 'GET', `/map/sites/${id}`));
const find = async (cookie: string, id: string): Promise<MapSite | undefined> => (await mapOf(cookie)).sites.find((one) => one.id === id);
const refusalOf = ({ status, json }: Awaited<ReturnType<Product['send']>>) => {
  const { error, rule } = errorResponse.parse(json());
  return `${String(status)} ${rule ?? error}`;
};
const place = (cookie: string, id: string, position: unknown) => product.send('POST', `/map/sites/${id}/position`, { cookie, body: { position } });
const oran = { latitude: 35.6987, longitude: -0.6349 };
const setif = { latitude: 36.1898, longitude: 5.4108 };
const newSite = async (cookie: string, fleet: Fleet, name: string) =>
  (await call<{ nodeId: string }>(product, cookie, 'POST', '/organization/sites', { parentId: fleet.entity.nodeId, code: randomUUID().slice(0, 8), name })).nodeId;

/** « accepté », ou le nom de la règle de la base qui refuse. */
async function verdict(work: () => Promise<unknown>): Promise<string> {
  try {
    await work();
    return 'accepté';
  } catch (error) {
    return (error as { constraint?: string }).constraint ?? String(error);
  }
}

describe('la carte', () => {
  it('un site naît « à placer », se place, se corrige et se retire ; la date est celle de la base', async () => {
    const { cookie } = await product.signUp();
    const fleet = await fleetOf(product, cookie);
    expect(await find(cookie, fleet.site)).toMatchObject({ position: null, canPlace: true, closed: false, equipment: { onSite: 1, inTransfer: 0, stopped: 0 } });
    const before = Date.now();
    expect((await place(cookie, fleet.site, oran)).status).toBe(204);
    const placed = (await find(cookie, fleet.site))?.position;
    expect(placed).toMatchObject(oran);
    expect(Math.abs(Date.parse(placed?.placedAt ?? '') - before)).toBeLessThan(60_000);
    expect((await place(cookie, fleet.site, { latitude: 36.18980049, longitude: 5.4108 })).status).toBe(204);
    expect((await find(cookie, fleet.site))?.position).toMatchObject(setif);
    expect((await place(cookie, fleet.site, null)).status).toBe(204);
    expect((await find(cookie, fleet.site))?.position).toBeNull();
    // Le journal d'audit garde les anciennes positions.
    const admin = await product.database.connect();
    const { rows } = await admin.query<{ action: string }>(
      "SELECT action FROM ops.audit_log WHERE object_id = $1 AND actor_kind = 'MEMBER' AND (before ->> 'latitude')::numeric = 35.6987",
      [fleet.site],
    );
    expect(rows).toEqual([{ action: 'UPDATE' }]);
  });

  it('refuse une position hors du monde, à moitié donnée ou en texte, et un lieu qui n’est pas un site', async () => {
    const { cookie } = await product.signUp();
    const fleet = await fleetOf(product, cookie);
    for (const wrong of [{ latitude: 90.1, longitude: 0 }, { latitude: 0, longitude: 180.1 }, { latitude: 36 }, { latitude: '36', longitude: 3 }, undefined]) {
      expect(refusalOf(await place(cookie, fleet.site, wrong)), JSON.stringify(wrong)).toBe('400 invalid_request');
    }
    expect(refusalOf(await place(cookie, fleet.entity.nodeId, oran))).toBe('422 organization.not_a_site');
  });

  it('un équipement parti est « en transfert vers », jamais « sur le site », et l’arrivée le range au nouveau site', async () => {
    const { cookie } = await product.signUp();
    const fleet = await fleetOf(product, cookie);
    const other = await newSite(cookie, fleet, 'Chantier fictif');
    await call(product, cookie, 'POST', `/assets/${fleet.assetId}/activate`);
    const { movementId } = await call<{ movementId: string }>(product, cookie, 'POST', `/assets/${fleet.assetId}/movements`, {
      toSiteId: other,
      departedAt: '2026-12-03T08:00',
      reason: null,
    });
    expect((await find(cookie, fleet.site))?.equipment).toEqual({ onSite: 0, inTransfer: 1, stopped: 0 });
    expect((await find(cookie, other))?.equipment).toEqual({ onSite: 0, inTransfer: 0, stopped: 0 });
    const departedAt = expect.stringContaining('2026-12-03T07:00') as string;
    expect((await siteOf(cookie, fleet.site)).equipment).toMatchObject([{ code: fleet.internalCode.toUpperCase(), transfer: { to: { name: 'Chantier fictif' }, departedAt } }]);
    const target = await siteOf(cookie, other);
    expect(target.equipment).toEqual([]);
    expect(target.expected).toMatchObject([{ code: fleet.internalCode.toUpperCase(), from: { id: fleet.site }, departedAt }]);
    // Annulé, un transfert ne compte plus ; un autre peut partir.
    await call(product, cookie, 'POST', `/movements/${movementId}/cancellation`, { reason: 'Pas parti' });
    expect((await find(cookie, fleet.site))?.equipment).toEqual({ onSite: 1, inTransfer: 0, stopped: 0 });
    expect((await siteOf(cookie, fleet.site)).equipment).toMatchObject([{ transfer: null }]);
    expect((await siteOf(cookie, other)).expected).toEqual([]);
    const again = await call<{ movementId: string }>(product, cookie, 'POST', `/assets/${fleet.assetId}/movements`, { toSiteId: other, departedAt: '2026-12-03T08:00', reason: null });
    await call(product, cookie, 'POST', `/movements/${again.movementId}/arrival`, { arrivedAt: '2026-12-03T12:00' });
    expect((await siteOf(cookie, fleet.site)).equipment).toEqual([]);
    expect(await siteOf(cookie, other)).toMatchObject({ equipment: [{ code: fleet.internalCode.toUpperCase(), transfer: null }], expected: [] });
  });

  it('dit l’arrêt et les alertes ouvertes d’un site ; un équipement sorti du parc n’y est plus', async () => {
    const { cookie } = await product.signUp();
    const fleet = await fleetOf(product, cookie);
    await call(product, cookie, 'POST', `/assets/${fleet.assetId}/activate`);
    await call(product, cookie, 'POST', `/assets/${fleet.assetId}/defects`, {
      severity: 'CRITICAL',
      description: 'Panne fictive',
      observedAt: '2026-12-02T08:00',
      immobilize: true,
    });
    await call(product, cookie, 'POST', '/alert-policy', { criticalHours: 4, highDays: 2, mediumDays: 5, restDays: [5, 6], criticalBudget: 5 });
    const observe = (kind: string, id: string, severity: string) =>
      call<{ alertId: string }>(product, cookie, 'POST', '/alerts', { subject: { kind, id }, domain: 'EQUIPMENT', severity, statement: 'Constat fictif', observedOn: '2026-12-02' });
    const { alertId } = await observe('ASSET', fleet.assetId, 'CRITICAL');
    const { alertId: onSite } = await observe('NODE', fleet.site, 'MEDIUM');
    expect(await find(cookie, fleet.site)).toMatchObject({ equipment: { onSite: 1, stopped: 1 }, alerts: { open: 2, critical: 1 } });
    expect(await siteOf(cookie, fleet.site)).toMatchObject({
      equipment: [{ stoppedSince: expect.any(String) as string, alerts: [{ id: alertId, severity: 'CRITICAL' }] }],
      otherAlerts: [{ id: onSite, severity: 'MEDIUM', label: 'Dépôt fictif' }],
      canReadAlerts: true,
    });
    // Remis en service, puis son alerte fermée : ni l'un ni l'autre ne se compte encore.
    // L'arrêt vient de commencer et l'écran compte en minutes : il est reculé d'une heure pour pouvoir finir.
    const superuser = await product.database.connect();
    await superuser.query('BEGIN');
    await superuser.query("SET LOCAL session_replication_role = 'replica'");
    const { rows } = await superuser.query<{ id: string; now: string }>(
      `UPDATE maintenance.downtime_event SET started_at = started_at - interval '1 hour' WHERE asset_id = $1
       RETURNING id, to_char(now() AT TIME ZONE 'Africa/Algiers', 'YYYY-MM-DD"T"HH24:MI') AS now`,
      [fleet.assetId],
    );
    await superuser.query('COMMIT');
    await call(product, cookie, 'POST', `/downtimes/${rows[0]?.id ?? ''}/end`, { endedAt: rows[0]?.now, note: null });
    await call(product, cookie, 'POST', `/alerts/${alertId}/actions`, { action: 'CLOSE', outcome: 'ACTION_DONE', verdict: 'CONFIRMED', note: null });
    expect(await find(cookie, fleet.site)).toMatchObject({ equipment: { onSite: 1, stopped: 0 }, alerts: { open: 1, critical: 0 } });
    expect((await siteOf(cookie, fleet.site)).equipment).toMatchObject([{ stoppedSince: null, alerts: [] }]);
    const { assetId } = await call<{ assetId: string }>(product, cookie, 'POST', '/assets', {
      siteNodeId: fleet.site,
      classId: fleet.classId,
      internalCode: 'SORTANT',
      identifiers: { REGISTRATION: 'FICTIF-1', CHASSIS: null, SERIAL_NUMBER: null },
      make: null,
      model: null,
      modelYear: null,
      commissionedOn: null,
      readings: [],
    });
    await call(product, cookie, 'POST', `/assets/${assetId}/activate`);
    expect((await find(cookie, fleet.site))?.equipment.onSite).toBe(2);
    await call(product, cookie, 'POST', `/assets/${assetId}/retire`, { exitedOn: null });
    expect((await find(cookie, fleet.site))?.equipment.onSite).toBe(1);
    expect((await siteOf(cookie, fleet.site)).equipment.map((one) => one.assetId)).toEqual([fleet.assetId]);
  });

  it('une alerte née de dépenses ne se compte ni ne se liste pour qui ne lit pas les dépenses', async () => {
    const admin = await product.signUp();
    const fleet = await fleetOf(product, admin.cookie);
    await call(product, admin.cookie, 'POST', '/alert-policy', { criticalHours: 4, highDays: 2, mediumDays: 5, restDays: [5, 6], criticalBudget: 5 });
    const { alertId } = await call<{ alertId: string }>(product, admin.cookie, 'POST', '/alerts', {
      subject: { kind: 'NODE', id: fleet.site },
      domain: 'EQUIPMENT',
      severity: 'CRITICAL',
      statement: 'Constat fictif',
      observedOn: '2026-12-02',
    });
    const workshop = await product.colleague(admin, 'WORKSHOP_MANAGER');
    const seen = async (cookie: string) => [(await find(cookie, fleet.site))?.alerts, (await siteOf(cookie, fleet.site)).otherAlerts.map(({ id }) => id)];
    expect(await seen(workshop.cookie)).toEqual([{ open: 1, critical: 1 }, [alertId]]);
    // Une règle qui lit les dépenses pose ce droit sur son alerte.
    const superuser = await product.database.connect();
    await superuser.query('BEGIN');
    await superuser.query("SET LOCAL session_replication_role = 'replica'");
    await superuser.query("UPDATE decision.alert SET permissions = '{expense.read}' WHERE id = $1", [alertId]);
    await superuser.query('COMMIT');
    expect(await seen(workshop.cookie)).toEqual([{ open: 0, critical: 0 }, []]);
    expect(await seen(admin.cookie)).toEqual([{ open: 1, critical: 1 }, [alertId]]);
  });

  it('une liste coupée le dit, au départ comme à l’arrivée', async () => {
    const { cookie } = await product.signUp();
    const fleet = await fleetOf(product, cookie);
    const other = await newSite(cookie, fleet, 'Grand chantier');
    for (let index = 0; index < pageSize; index += 1) {
      const { assetId } = await call<{ assetId: string }>(product, cookie, 'POST', '/assets', {
        siteNodeId: fleet.site,
        classId: fleet.classId,
        internalCode: `SERIE-${String(index)}`,
        identifiers: { REGISTRATION: `FICTIF-${String(index)}`, CHASSIS: null, SERIAL_NUMBER: null },
        make: null,
        model: null,
        modelYear: null,
        commissionedOn: null,
        readings: [],
      });
      await call(product, cookie, 'POST', `/assets/${assetId}/activate`);
      await call(product, cookie, 'POST', `/assets/${assetId}/movements`, { toSiteId: other, departedAt: '2026-12-03T08:00', reason: null });
    }
    const [from, partial] = [await siteOf(cookie, fleet.site), await siteOf(cookie, other)];
    expect([from.equipment.length, from.truncated, partial.expected.length, partial.expectedTruncated]).toEqual([pageSize, true, pageSize, false]);
    await call(product, cookie, 'POST', `/assets/${fleet.assetId}/activate`);
    await call(product, cookie, 'POST', `/assets/${fleet.assetId}/movements`, { toSiteId: other, departedAt: '2026-12-03T08:00', reason: null });
    const full = await siteOf(cookie, other);
    expect([full.expected.length, full.expectedTruncated]).toEqual([pageSize, true]);
  }, 120_000);

  it('chacun ne voit que ses sites ; sans droit sur les alertes, leur nombre est absent, jamais zéro', async () => {
    const admin = await product.signUp();
    const fleet = await fleetOf(product, admin.cookie);
    const other = await newSite(admin.cookie, fleet, 'Site hors périmètre');
    await call(product, admin.cookie, 'POST', `/assets/${fleet.assetId}/activate`);
    await call(product, admin.cookie, 'POST', `/assets/${fleet.assetId}/movements`, { toSiteId: other, departedAt: '2026-12-03T08:00', reason: null });
    expect((await place(admin.cookie, fleet.site, oran)).status).toBe(204);

    const technician = await product.colleague(admin, 'TECHNICIAN', other);
    const theirs = await mapOf(technician.cookie);
    expect(theirs.sites.map(({ id, canPlace }) => [id, canPlace])).toEqual([[other, false]]);
    expect(refusalOf(await place(technician.cookie, other, setif))).toBe('403 access_denied');
    expect(refusalOf(await product.send('GET', `/map/sites/${fleet.site}`, { cookie: technician.cookie }))).toBe('403 access_denied');
    // L'équipement attendu est encore rattaché à un site que la personne ne lit pas : rien ne le nomme.
    expect((await siteOf(technician.cookie, other)).expected).toEqual([]);

    const manager = await product.colleague(admin, 'FLEET_MANAGER', other);
    expect((await place(manager.cookie, other, setif)).status).toBe(204);
    expect(refusalOf(await place(manager.cookie, fleet.site, setif))).toBe('403 access_denied');

    // Un rôle qui lit le parc sans lire les alertes.
    const { rows } = await owner.query<{ role: string }>(
      `SELECT r.role_code AS role FROM iam.role_permission r GROUP BY 1
       HAVING bool_or(r.permission_code = 'asset.read') AND NOT bool_or(r.permission_code = 'alert.read') ORDER BY 1`,
    );
    for (const { role } of rows.filter((one) => !one.role.startsWith('SUPPORT'))) {
      const { cookie } = await product.colleague(admin, role);
      expect((await mapOf(cookie)).sites.map(({ alerts }) => alerts), role).toEqual([null, null]);
      expect((await siteOf(cookie, fleet.site)).canReadAlerts, role).toBe(false);
    }
  });

  it('un site fermé se lit et ne se place plus', async () => {
    const { cookie } = await product.signUp();
    const fleet = await fleetOf(product, cookie);
    const closed = await newSite(cookie, fleet, 'Chantier terminé');
    expect((await place(cookie, closed, oran)).status).toBe(204);
    await (await product.database.connect()).query('UPDATE org.org_node SET valid_to = clock_timestamp() WHERE id = $1', [closed]);
    expect(await find(cookie, closed)).toMatchObject({ closed: true, canPlace: false, position: oran });
    expect(refusalOf(await place(cookie, closed, setif))).toBe('403 access_denied');
  });
});

describe('la base tient la position', () => {
  const row = async () => {
    const tenant = await make.tenant();
    const site = await make.node(tenant, 'SITE', await make.node(tenant, 'LEGAL_ENTITY'));
    const member = (await make.member(tenant)).id;
    return { tenant, site, member };
  };
  const set = (tenant: string, id: string, latitude: unknown, longitude: unknown, author: string | null) =>
    verdict(() =>
      inTenant(owner, tenant, () =>
        owner.query('UPDATE org.org_node SET latitude = $2, longitude = $3, positioned_by = $4 WHERE id = $1', [id, latitude, longitude, author]),
      ),
    );

  it('entière ou absente, dans le monde, sur un site, avec un auteur du même client', async () => {
    const { tenant, site, member } = await row();
    const foreigner = (await row()).member;
    expect(await set(tenant, site.id, 36, null, member)).toContain('org_node_position_whole');
    expect(await set(tenant, site.id, 36, 3, null)).toContain('org_node_position_whole');
    expect(await set(tenant, site.id, 91, 3, member)).toContain('org_node_position_range');
    expect(await set(tenant, site.id, 36, -181, member)).toContain('org_node_position_range');
    expect(await set(tenant, site.id, 36, 3, foreigner)).toContain('org_node_positioned_by_fkey');
    const entity = await make.node(tenant, 'LEGAL_ENTITY');
    expect(await set(tenant, entity.id, 36, 3, member)).toContain('org_node_position_site');
    expect(await set(tenant, site.id, 36, 3, member)).toBe('accepté');
  });

  it('un changement de nom ne touche ni à l’auteur ni à la date ; retirer la position les efface', async () => {
    const { tenant, site, member } = await row();
    const read = async () =>
      (await inTenant(owner, tenant, () => owner.query<{ by: string | null; at: Date | null }>('SELECT positioned_by AS by, positioned_at AS at FROM org.org_node WHERE id = $1', [site.id]))).rows[0];
    await set(tenant, site.id, 36, 3, member);
    const placed = await read();
    expect(placed).toEqual({ by: member, at: expect.any(Date) as Date });
    const other = (await make.member(tenant)).id;
    await inTenant(owner, tenant, () => owner.query("UPDATE org.org_node SET name = 'Autre nom', positioned_by = $2, positioned_at = '2020-01-01' WHERE id = $1", [site.id, other]));
    expect(await read()).toEqual(placed);
    await set(tenant, site.id, null, null, other);
    expect(await read()).toEqual({ by: null, at: null });
  });

  it('l’auteur est la personne qui agit, et un accès support ne place rien', async () => {
    const { tenant, site, member } = await row();
    const other = (await make.member(tenant)).id;
    const acting = (kind: string, actor: string, author: string | null, [latitude, longitude]: (number | null)[] = [36, 3]) =>
      verdict(() =>
        inTenant(owner, tenant, async () => {
          await owner.query("SELECT set_config('app.actor_kind', $1, true), set_config('app.actor_id', $2, true)", [kind, actor]);
          await owner.query('UPDATE org.org_node SET latitude = $3, longitude = $4, positioned_by = $2 WHERE id = $1', [site.id, author, latitude, longitude]);
        }),
      );
    expect(await acting('MEMBER', member, other)).toContain('org_node_position_actor');
    expect(await acting('SUPPORT', member, member)).toContain('org_node_position_support');
    expect(await acting('MEMBER', member, member)).toBe('accepté');
    expect(await acting('SUPPORT', member, null, [null, null])).toContain('org_node_position_support');
    expect(await acting('MEMBER', member, null, [null, null])).toBe('accepté');
  });

  it('un site créé avec une position suit les mêmes règles : l’auteur qui agit, l’heure de la base', async () => {
    const { tenant, site, member } = await row();
    const other = (await make.member(tenant)).id;
    const create = (author: string) =>
      inTenant(owner, tenant, async () => {
        await owner.query("SELECT set_config('app.actor_kind', 'MEMBER', true), set_config('app.actor_id', $1, true)", [member]);
        const { rows } = await owner.query<{ recent: boolean }>(
          `INSERT INTO org.org_node (tenant_id, parent_id, parent_type, type, code, name, latitude, longitude, positioned_by, positioned_at)
           SELECT tenant_id, parent_id, parent_type, type, $2, name, 36, 3, $3, '2020-01-01' FROM org.org_node WHERE id = $1
           RETURNING positioned_at > now() - interval '1 minute' AS recent`,
          [site.id, randomUUID().slice(0, 8), author],
        );
        return rows;
      });
    expect(await verdict(() => create(other))).toContain('org_node_position_actor');
    expect(await create(member)).toEqual([{ recent: true }]);
  });

  it('un site terminé, ou sous un lieu terminé, garde sa position', async () => {
    const { tenant, site, member } = await row();
    expect(await set(tenant, site.id, 36, 3, member)).toBe('accepté');
    await (await product.database.connect()).query('UPDATE org.org_node SET valid_to = clock_timestamp() WHERE id = (SELECT parent_id FROM org.org_node WHERE id = $1)', [site.id]);
    expect(await set(tenant, site.id, 35, 3, member)).toContain('org_node_position_closed');
    expect(await set(tenant, site.id, null, null, null)).toContain('org_node_position_closed');
  });
});

describe('le fond de carte', () => {
  it('est servi par notre serveur, compressé et gardé par le navigateur, à une session seulement', async () => {
    const { cookie } = await product.signUp();
    const { background } = await mapOf(cookie);
    expect(background).toEqual({ version: expect.stringMatching(/^[0-9a-f]{16}$/) as string, dataFrom, minZoom: 0, maxZoom: 1, bounds: [-9, 18, 12, 38] });
    const url = (rest: string, version = background?.version ?? '') => `/map/tiles/${version}/${rest}`;
    const tile = await product.open(cookie, url('0/0/0'));
    expect([tile.status, tile.headers['content-encoding'], tile.headers['content-type']]).toEqual([200, 'gzip', 'application/vnd.mapbox-vector-tile']);
    expect(tile.headers['cache-control']).toBe(`private, max-age=${String(settings.map.tileDays * 86_400)}, immutable`);
    expect(gunzipSync(tile.bytes).equals(onlyTile)).toBe(true);
    expect((await product.open(cookie, url('1/0/0'))).status).toBe(204);
    for (const absent of [url('2/0/0'), url('0/1/0'), url('0/0/1'), url('0/0/0', 'autre')]) {
      const answer = await product.open(cookie, absent);
      expect([answer.status, answer.headers['cache-control']], absent).toEqual([404, 'no-store']);
    }
    expect((await product.open(cookie, url('0/0/-1'))).status).toBe(400);
    expect((await product.send('GET', url('0/0/0'))).status).toBe(401);
  });

  it('absent, abîmé ou d’une autre sorte, il n’empêche pas la carte de s’ouvrir', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const broken = tinyBasemap();
    writeFileSync(broken, 'pas une carte');
    for (const path of [null, '/absent/fond.pmtiles', broken, tinyBasemap({ tileType: 2 })]) {
      const basemap = await Basemap.open(path);
      expect([basemap.background, await basemap.tile(0, 0, 0)], String(path)).toEqual([null, null]);
    }
    expect(errors).toHaveBeenCalledTimes(3);
    errors.mockRestore();
  });
});
