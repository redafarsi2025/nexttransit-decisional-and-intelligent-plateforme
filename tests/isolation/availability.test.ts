// Disponibilité du parc (mission 2.6) avec la vraie base : suivi posé par la base, arrêts et faits lus dans la
// période, au calendrier du client, droits par nœud et isolation entre clients.
import { listTracking } from '@nexttransit/assets';
import { openDatabase, sql, tenantPeriod, withTenant, type Database } from '@nexttransit/database';
import type { AssetId, MembershipId, OrgNodeId, TenantId } from '@nexttransit/domain';
import { authorize } from '@nexttransit/identity';
import { availabilityOf } from '@nexttransit/maintenance';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { root } from '../../tools/database.ts';
import { startProductDatabase, type ProductDatabase } from './database.ts';
import { fixture } from './fixture.ts';
import { pastTransfer } from './transfer.ts';
import { inTenant } from './two-tenants.ts';

let database: ProductDatabase;
let api: Database;
let make: ReturnType<typeof fixture>;
let app: pg.Client;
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
  admin = await database.connect();
});
afterAll(async () => {
  await (api as Database | undefined)?.close();
  await (database as ProductDatabase | undefined)?.stop();
});

const hour = 3_600_000;
const day = 24 * hour;
/** Octobre 2026 à l'heure d'Alger (UTC+1), entièrement passé. */
const at = (date: number, hours = 0) => new Date(Date.UTC(2026, 9, date, hours - 1));
const october = { from: at(1), to: at(32) };

/** Écrit l'histoire que la base refuse de recevoir après coup : superutilisateur, sans déclencheur. */
async function history(text: string, values: unknown[]): Promise<void> {
  await admin.query('BEGIN');
  try {
    await admin.query('SET LOCAL session_replication_role = replica');
    await admin.query(text, values);
    await admin.query('COMMIT');
  } catch (error) {
    await admin.query('ROLLBACK');
    throw error;
  }
}

/** Un actif activé à cette heure ; `null` : resté en brouillon. */
async function assetSince(tenant: TenantId, activatedAt: Date | null): Promise<{ id: AssetId; site: OrgNodeId }> {
  const { id } = await make.asset(tenant);
  if (activatedAt) {
    await history("UPDATE assets.asset SET lifecycle = 'ACTIVE', activated_at = $2 WHERE id = $1", [id, activatedAt]);
  }
  const { rows } = await admin.query<{ site: OrgNodeId }>(
    'SELECT e.org_node_id AS site FROM assets.asset a JOIN org.operational_entity e ON e.id = a.entity_id WHERE a.id = $1',
    [id],
  );
  const site = rows[0]?.site;
  if (!site) throw new Error('actif sans site');
  return { id, site };
}

const stop = (tenant: TenantId, member: MembershipId, asset: AssetId, start: Date, plannedEnd: Date | null, end: Date | null) =>
  history(
    `INSERT INTO maintenance.downtime_event
       (tenant_id, asset_id, cause, started_at, planned_end_at, ended_at, note, declared_by, ended_by)
     VALUES ($1, $2, $3, $4, $5, $6, 'Motif fictif', $7, $8)`,
    [tenant, asset, plannedEnd ? 'WORKSHOP_SLOT' : 'BREAKDOWN', start, plannedEnd, end, member, end && member],
  );

const defect = (tenant: TenantId, member: MembershipId, asset: AssetId, observed: Date, status: 'TRIAGED' | 'REJECTED') =>
  history(
    `INSERT INTO maintenance.defect (tenant_id, asset_id, reported_severity, severity, description, observed_at,
       reported_by, reported_at, status, triaged_by, triaged_at, rejection_reason)
     VALUES ($1, $2, 'LOW', 'LOW', 'Anomalie fictive', $3, $4, $3, $5, $4, $3, $6)`,
    [tenant, asset, observed, member, status, status === 'REJECTED' ? 'Motif fictif' : null],
  );

async function reading(tenant: TenantId, asset: AssetId, readAt: Date, quality: 'VALID' | 'QUARANTINED'): Promise<void> {
  const { rows } = await admin.query<{ class_id: string }>('SELECT class_id FROM assets.asset WHERE id = $1', [asset]);
  const meter = await make.add(tenant, 'assets.asset_meter', { asset_id: asset, class_id: rows[0]?.class_id, kind: 'KM' });
  await history(
    `INSERT INTO assets.meter_reading (tenant_id, asset_meter_id, unit_code, value, read_at, source_level, quality, quality_reason)
     VALUES ($1, $2, 'KM', 10, $3, 'N0', $4, $5)`,
    [tenant, meter, readAt, quality, quality === 'VALID' ? null : 'JUMP'],
  );
}

/** Comme l'API : les droits relus en base, le suivi du module Actifs, puis les arrêts du module Maintenance. */
function availability(tenant: TenantId, membershipId: MembershipId, { from, to } = october) {
  const actor = { kind: 'MEMBER', membershipId } as const;
  return withTenant(
    api,
    tenant,
    async (transaction) => {
      const authorization = authorize(transaction, actor);
      const reader = {
        can: authorization.can.bind(authorization),
        visibleNodes: authorization.visibleNodes.bind(authorization),
        self: membershipId,
      };
      const assets = await listTracking(transaction, reader, { from, until: to });
      return availabilityOf(transaction, reader, { from, to, tracked: assets });
    },
    actor,
  );
}

async function client(role = 'TENANT_ADMIN') {
  const tenant = await make.tenant();
  const { id: member } = await make.member(tenant);
  await make.role(tenant, member, role, null);
  return { tenant, member };
}

describe('calcul sur les enregistrements', () => {
  it('additionne le parc, applique O-03 et classe les actifs ; brouillon, inconnu et hors période à part', async () => {
    const { tenant, member } = await client();
    const broken = await assetSince(tenant, at(-60));
    await stop(tenant, member, broken.id, at(-2), null, at(5)); // 4 jours dans octobre
    await stop(tenant, member, broken.id, at(10), null, at(10, 12)); // une demi-journée
    const overrun = await assetSince(tenant, at(-60));
    await stop(tenant, member, overrun.id, at(20), at(22), at(23)); // 2 jours planifiés, 1 de débordement
    const running = await assetSince(tenant, at(22)); // activé le 22 : 10 jours suivis
    await reading(tenant, running.id, at(25), 'VALID');
    const silent = await assetSince(tenant, at(-60));
    await assetSince(tenant, null);
    await assetSince(tenant, at(40));

    const report = await availability(tenant, member);
    // 31 + 31 + 10 = 72 jours suivis ; 5,5 non planifiés, 2 planifiés ; 64,5 / 72 = 89,58… %.
    expect(report.fleet).toEqual({
      tracked: 72 * day,
      available: 64.5 * day,
      planned: 2 * day,
      unplanned: 5.5 * day,
      unplannedStops: 3,
      rate: '89.5',
    });
    expect(report.rows.map(({ asset, result }) => [asset.id, result.status])).toEqual([
      [broken.id, 'MEASURED'],
      [overrun.id, 'MEASURED'],
      [running.id, 'MEASURED'],
      [silent.id, 'UNKNOWN'],
    ]);
    expect(report.rows[0]?.lastInformationAt).toEqual(at(10, 12));
    expect(report.excluded.map(({ activatedAt }) => activatedAt === null).sort()).toEqual([false, true]);
    expect(report.unknown).toBe(31 * day);
  });

  it('un fait hors de la période, un relevé en quarantaine ou une anomalie rejetée ne disent rien de l’état', async () => {
    const { tenant, member } = await client();
    const cases: [write: (id: AssetId) => Promise<void>, status: string][] = [
      [(id) => reading(tenant, id, at(3), 'VALID'), 'MEASURED'],
      [(id) => reading(tenant, id, at(3), 'QUARANTINED'), 'UNKNOWN'],
      [(id) => reading(tenant, id, at(-3), 'VALID'), 'UNKNOWN'],
      [(id) => reading(tenant, id, at(33), 'VALID'), 'UNKNOWN'],
      // Le 1er novembre à minuit n'est plus octobre.
      [(id) => reading(tenant, id, at(32), 'VALID'), 'UNKNOWN'],
      [(id) => defect(tenant, member, id, at(32), 'TRIAGED'), 'UNKNOWN'],
      [(id) => stop(tenant, member, id, at(32), null, null), 'UNKNOWN'],
      [(id) => defect(tenant, member, id, at(3), 'TRIAGED'), 'MEASURED'],
      [(id) => defect(tenant, member, id, at(3), 'REJECTED'), 'UNKNOWN'],
      [(id) => stop(tenant, member, id, at(-3), null, at(-2)), 'UNKNOWN'],
      [(id) => stop(tenant, member, id, at(-3), null, null), 'MEASURED'],
    ];
    const expected = new Map<AssetId, string>();
    for (const [write, status] of cases) {
      const { id } = await assetSince(tenant, at(-60));
      await write(id);
      expected.set(id, status);
    }
    const { rows } = await availability(tenant, member);
    expect(new Map(rows.map(({ asset, result }) => [asset.id, result.status]))).toEqual(expected);
  });

  it("un relevé ou une panne d'avant l'activation ne rend pas l'actif disponible", async () => {
    const { tenant, member } = await client();
    const read = await assetSince(tenant, at(20));
    await reading(tenant, read.id, at(5), 'VALID');
    const repaired = await assetSince(tenant, at(20));
    await stop(tenant, member, repaired.id, at(5), null, at(6));
    const { rows, fleet } = await availability(tenant, member);
    expect(rows.map(({ result }) => result.status)).toEqual(['UNKNOWN', 'UNKNOWN']);
    expect(fleet.rate).toBeNull();
  });

  it('un ordre signé dit que l’actif a été vu, pas qu’il est disponible : l’arrêt ouvert continue', async () => {
    const { tenant, member } = await client();
    const signed = async (id: AssetId) => {
      const order = await make.add(tenant, 'maintenance.work_order', {
        asset_id: id,
        kind: 'CORRECTIVE',
        description: 'Travail fictif',
        proposed_by: member,
        status_by: member,
      });
      await history(
        'INSERT INTO maintenance.technical_release (tenant_id, work_order_id, signed_by, signed_at) VALUES ($1, $2, $3, $4)',
        [tenant, order, member, at(12)],
      );
    };
    const idle = await assetSince(tenant, at(-60));
    await signed(idle.id);
    const down = await assetSince(tenant, at(-60));
    await stop(tenant, member, down.id, at(11), null, null);
    await signed(down.id);
    const { rows } = await availability(tenant, member);
    expect(rows.map(({ asset, result, lastInformationAt }) => [asset.id, result.status === 'MEASURED' && result.totals.rate, lastInformationAt])).toEqual([
      [down.id, '32.2', at(12)], // 10 / 31
      [idle.id, '100.0', at(12)],
    ]);
  });
});

describe('actif sorti du parc', () => {
  /** Sorti ce jour-là selon le client (`null` : inconnu), enregistré à cette heure. */
  const exited = (id: AssetId, exitedOn: string | null, recordedAt: Date) =>
    history("UPDATE assets.asset SET lifecycle = 'RETIRED', exited_on = $2, retired_at = $3 WHERE id = $1", [id, exitedOn, recordedAt]);

  it('le suivi s’arrête à la fin du jour de sortie, pas à l’enregistrement', async () => {
    const { tenant, member } = await client();
    const late = await assetSince(tenant, at(-60));
    await reading(tenant, late.id, at(3), 'VALID');
    await stop(tenant, member, late.id, at(9), null, at(15)); // en panne à la sortie : 2 jours suivis
    await exited(late.id, '2026-10-10', at(25));
    const unknown = await assetSince(tenant, at(-60));
    await reading(tenant, unknown.id, at(3), 'VALID');
    await exited(unknown.id, null, at(25));
    const sameDay = await assetSince(tenant, at(-60));
    await reading(tenant, sameDay.id, at(3), 'VALID');
    await exited(sameDay.id, '2026-10-20', at(20, 8)); // enregistré à 8 h le jour même : rien n'est suivi après
    const { rows, fleet } = await availability(tenant, member);
    const measured = new Map(rows.map(({ asset, result }) => [asset.id, result.status === 'MEASURED' ? result : null]));
    expect(measured.get(late.id)).toMatchObject({ totals: { tracked: 10 * day, unplanned: 2 * day, rate: '80.0' }, stateAtEnd: null });
    expect(measured.get(unknown.id)?.totals.tracked).toBe(24 * day);
    expect(measured.get(sameDay.id)?.totals.tracked).toBe(19 * day + 8 * hour);
    expect(fleet.tracked).toBe(53 * day + 8 * hour);
  });

  it('le jour de sortie se lit au fuseau du client, avec la sortie que l’application enregistre', async () => {
    const { tenant, member } = await client();
    await history("UPDATE iam.tenant SET timezone = 'Europe/Paris' WHERE id = $1", [tenant]);
    const { id } = await assetSince(tenant, at(-60));
    await reading(tenant, id, at(3), 'VALID');
    await inTenant(app, tenant, () =>
      app.query("UPDATE assets.asset SET lifecycle = 'RETIRED', exited_on = '2026-10-10' WHERE id = $1", [id]),
    );
    // Minuit à Paris tombe une heure avant minuit à Alger, où commence la période de l'essai.
    expect((await availability(tenant, member)).fleet.tracked).toBe(10 * day - hour);
  });

  it('un fait d’après la sortie ne dit rien du temps suivi', async () => {
    const { tenant, member } = await client();
    const read = await assetSince(tenant, at(-60));
    await reading(tenant, read.id, at(11), 'VALID'); // minuit, le lendemain de la sortie
    const reported = await assetSince(tenant, at(-60));
    await defect(tenant, member, reported.id, at(11), 'TRIAGED');
    for (const { id } of [read, reported]) await exited(id, '2026-10-10', at(25));
    const { rows } = await availability(tenant, member);
    expect(rows.map(({ result, lastInformationAt }) => [result.status, lastInformationAt])).toEqual([['UNKNOWN', null], ['UNKNOWN', null]]);
  });

  it('sorti avant la période, ou avant d’avoir été activé : hors du calcul', async () => {
    const { tenant, member } = await client();
    const before = await assetSince(tenant, at(-60));
    await reading(tenant, before.id, at(-5), 'VALID');
    await exited(before.id, '2026-09-30', at(25));
    const never = await assetSince(tenant, at(12));
    await exited(never.id, '2026-10-05', at(25));
    const { rows, excluded, fleet } = await availability(tenant, member);
    expect(rows).toEqual([]);
    expect(excluded.map(({ activatedAt }) => activatedAt === null)).toEqual([false, false]);
    expect(fleet.rate).toBeNull();
  });
});

describe('droits et isolation', () => {
  it('chacun ne compte que les actifs de ses sites, et jamais ceux d’un autre client', async () => {
    const { tenant, member } = await client();
    const other = await client();
    const mine = await assetSince(tenant, at(-60));
    const elsewhere = await assetSince(tenant, at(-60));
    const foreign = await assetSince(other.tenant, at(-60));
    await stop(tenant, member, mine.id, at(1), null, at(2));
    await stop(tenant, member, elsewhere.id, at(1), null, at(11));
    await stop(other.tenant, other.member, foreign.id, at(1), null, at(21));

    const { id: local } = await make.member(tenant);
    await make.role(tenant, local, 'WORKSHOP_MANAGER', mine.site);
    const { id: nobody } = await make.member(tenant);
    const seen = async (of: TenantId, as: MembershipId) => {
      const { rows, fleet } = await availability(of, as);
      return { ids: rows.map(({ asset }) => asset.id), unplanned: fleet.unplanned / day, rate: fleet.rate };
    };
    expect(await seen(tenant, member)).toEqual({ ids: [elsewhere.id, mine.id], unplanned: 11, rate: '82.2' });
    expect(await seen(tenant, local)).toEqual({ ids: [mine.id], unplanned: 1, rate: '96.7' });
    expect(await seen(tenant, nobody)).toEqual({ ids: [], unplanned: 0, rate: null });
    expect(await seen(other.tenant, other.member)).toEqual({ ids: [foreign.id], unplanned: 20, rate: '35.4' });
  });
});

describe('actif transféré', () => {
  /** Parti le 14, arrivé le 15 ; en panne du 2 au 3, puis du 10 au 20. */
  async function transfer() {
    const { tenant, member } = await client();
    const moved = await assetSince(tenant, at(-60));
    const { site: destination } = await assetSince(tenant, null);
    await stop(tenant, member, moved.id, at(2), null, at(3));
    await stop(tenant, member, moved.id, at(10), null, at(20));
    await pastTransfer(admin, { tenant, asset: moved.id, from: moved.site, to: destination, by: member, arrivedAt: at(15) });
    const readerOf = async (site: OrgNodeId) => {
      const { id } = await make.member(tenant);
      await make.role(tenant, id, 'WORKSHOP_MANAGER', site);
      return id;
    };
    return { tenant, member, moved, destination, before: await readerOf(moved.site), after: await readerOf(destination) };
  }
  const days = ({ fleet }: Awaited<ReturnType<typeof availability>>) => [fleet.tracked / day, fleet.unplanned / day, fleet.unplannedStops, fleet.rate];

  it('chaque site garde le temps et les arrêts qu’il a eus, et leur somme est le total de l’entreprise', async () => {
    const { tenant, member, moved, destination, before, after } = await transfer();
    // Refait à la main : 14 jours et 1 + 5 jours d'arrêt d'un côté, 17 et 5 de l'autre. L'arrêt partagé n'en fait qu'un.
    expect(days(await availability(tenant, before))).toEqual([14, 6, 2, '57.1']);
    expect(days(await availability(tenant, after))).toEqual([17, 5, 1, '70.5']);
    const all = await availability(tenant, member);
    expect(days(all)).toEqual([31, 11, 2, '64.5']);
    expect(all.rows.map(({ asset, trackedSince }) => [asset.siteId, trackedSince])).toEqual([
      [moved.site, at(-60)],
      [destination, at(15)],
    ]);
    // Le brouillon du second site se dit une fois ; l'équipement transféré n'est jamais « hors du calcul ».
    expect(all.excluded).toHaveLength(1);
  });

  it('un site ne lit que son temps : ni ce qui a suivi, ni ce qui a précédé, ni les mois où l’équipement n’y était pas', async () => {
    const { tenant, moved, destination, before, after } = await transfer();
    await reading(tenant, moved.id, at(25), 'VALID');
    const [mine] = (await availability(tenant, before)).rows;
    expect(mine).toMatchObject({ asset: { siteId: moved.site, canOpen: false, leftAt: at(15), retiredAt: at(15) }, lastInformationAt: at(14) });
    const [theirs] = (await availability(tenant, after)).rows;
    expect(theirs).toMatchObject({ asset: { siteId: destination, canOpen: true, arrivedAt: at(15) }, lastInformationAt: at(25) });
    const november = { from: at(32), to: at(62) };
    expect((await availability(tenant, before, november)).rows).toEqual([]);
    const september = { from: at(-29), to: at(1) };
    const past = await availability(tenant, after, september);
    expect([past.rows, past.excluded.filter(({ activatedAt }) => activatedAt !== null)]).toEqual([[], []]);
  });

  it('une arrivée est un fait : l’équipement reçu n’est pas « inconnu »', async () => {
    const { tenant, member } = await client();
    const quiet = await assetSince(tenant, at(-60));
    const { site: destination } = await assetSince(tenant, null);
    await pastTransfer(admin, { tenant, asset: quiet.id, from: quiet.site, to: destination, by: member, arrivedAt: at(5) });
    expect((await availability(tenant, member)).rows.map(({ result }) => result.status)).toEqual(['MEASURED', 'MEASURED']);
    // Le mois suivant, plus personne n'en dit rien.
    expect((await availability(tenant, member, { from: at(32), to: at(62) })).rows.map(({ result }) => result.status)).toEqual(['UNKNOWN']);
  });

  it('un fait ne vaut que pendant son séjour et son suivi : ni avant l’arrivée, ni après la sortie, ni par un transfert annulé', async () => {
    const { tenant, member } = await client();
    const { site: destination } = await assetSince(tenant, null);
    const status = async (id: AssetId, period = october) =>
      (await availability(tenant, member, period)).rows.filter(({ asset }) => asset.id === id).map(({ result, lastInformationAt }) => [result.status, lastInformationAt]);
    const move = (asset: { id: AssetId; site: OrgNodeId }, arrivedAt: Date, departedAt?: Date) =>
      pastTransfer(admin, { tenant, asset: asset.id, from: asset.site, to: destination, by: member, arrivedAt, ...(departedAt && { departedAt }) });

    // Sorti le 10 selon le client, parti le 12 : ce départ ne dit rien du temps suivi.
    const gone = await assetSince(tenant, at(-60));
    await move(gone, at(15), at(12));
    await history("UPDATE assets.asset SET lifecycle = 'RETIRED', retired_at = $2, exited_on = '2026-10-10' WHERE id = $1", [gone.id, at(20)]);
    expect(await status(gone.id)).toEqual([['UNKNOWN', null]]);

    // Relevé et anomalie d'avant l'arrivée : le nouveau site ne connaît que l'arrivée, l'ancien que le dernier d'entre eux.
    const read = await assetSince(tenant, at(-60));
    await reading(tenant, read.id, at(-20), 'VALID');
    await defect(tenant, member, read.id, at(-18), 'TRIAGED');
    await move(read, at(-10), at(-19));
    expect(await status(read.id, { from: at(-30), to: at(-5) })).toEqual([['MEASURED', at(-18)], ['MEASURED', at(-10)]]);
    expect(await status(read.id)).toEqual([['UNKNOWN', at(-10)]]);

    // Un départ annulé n'a pas eu lieu ; un départ suivant n'informe pas le séjour d'avant.
    const kept = await assetSince(tenant, at(-60));
    await history(
      `INSERT INTO assets.asset_movement (tenant_id, asset_id, from_node_id, to_node_id, departed_at, created_by, cancelled_at, cancelled_by, cancel_reason)
       VALUES ($1, $2, $3, $4, $5, $6, $5, $6, 'Motif fictif')`,
      [tenant, kept.id, kept.site, destination, at(5), member],
    );
    expect(await status(kept.id)).toEqual([['UNKNOWN', null]]);
    const twice = await assetSince(tenant, at(-60));
    await move(twice, at(5), at(-10));
    await pastTransfer(admin, { tenant, asset: twice.id, from: destination, to: twice.site, by: member, arrivedAt: at(20) });
    expect(await status(twice.id)).toContainEqual(['UNKNOWN', at(-10)]);

    // Un brouillon transféré se dit une fois ; un séjour fini avant l'activation, jamais.
    const draft = await assetSince(tenant, null);
    await move(draft, at(5));
    const late = await assetSince(tenant, at(10));
    await move(late, at(5));
    const { rows, excluded } = await availability(tenant, member);
    expect(excluded.filter(({ id }) => id === draft.id).map(({ siteId }) => siteId)).toEqual([destination]);
    expect(rows.filter(({ asset }) => asset.id === late.id).map(({ asset }) => asset.siteId)).toEqual([destination]);
    expect(excluded.filter(({ id }) => id === late.id)).toEqual([]);
  });

  it('deux arrivées à la même heure se suivent dans l’ordre des départs, sans trou', async () => {
    const { tenant, member } = await client();
    const moved = await assetSince(tenant, at(-60));
    const [second, third] = [(await assetSince(tenant, null)).site, (await assetSince(tenant, null)).site];
    // Écrit à l'envers : l'ordre d'écriture ne décide de rien.
    await pastTransfer(admin, { tenant, asset: moved.id, from: second, to: third, by: member, arrivedAt: at(9), departedAt: at(9) });
    await pastTransfer(admin, { tenant, asset: moved.id, from: moved.site, to: second, by: member, arrivedAt: at(9), departedAt: at(8) });
    await history('UPDATE org.operational_entity SET org_node_id = $2 WHERE id = (SELECT entity_id FROM assets.asset WHERE id = $1)', [moved.id, third]);
    const { rows } = await availability(tenant, member);
    expect(rows.map(({ asset, result }) => [asset.siteId, result.status === 'MEASURED' && result.totals.tracked / day]).sort(([, a], [, b]) => Number(a) - Number(b)))
      .toEqual([[moved.site, 8], [third, 23]]);
  });

  it('un grand parc se calcule en un instant, transferts compris', async () => {
    const { tenant, member } = await client();
    const { id, site } = await assetSince(tenant, at(-60));
    const { site: destination } = await assetSince(tenant, null);
    await history(
      `WITH model AS (SELECT * FROM assets.asset WHERE id = $1), e AS (
         INSERT INTO org.operational_entity (tenant_id, entity_type, org_node_id, label, created_by)
         SELECT $2, 'ASSET', $3, 'V-' || n, $4 FROM generate_series(1, 2000) n RETURNING id, label)
       INSERT INTO assets.asset (tenant_id, entity_id, class_id, internal_code, lifecycle, activated_at, created_by)
       SELECT $2, e.id, model.class_id, e.label, 'ACTIVE', $5, $4 FROM e, model`,
      [id, tenant, destination, member, at(-60)],
    );
    await history(
      `INSERT INTO assets.asset_movement (tenant_id, asset_id, from_node_id, to_node_id, departed_at, created_by, arrived_at, received_at, received_by)
       SELECT $1, id, $2, $3, $4, $5, $4, $4, $5 FROM assets.asset WHERE tenant_id = $1 AND internal_code LIKE 'V-%'`,
      [tenant, site, destination, at(12), member],
    );
    await history(
      `INSERT INTO maintenance.downtime_event (tenant_id, asset_id, cause, started_at, ended_at, note, declared_by, ended_by)
       SELECT $1, a.id, 'BREAKDOWN', $2::timestamptz + n * interval '7 days', $2::timestamptz + n * interval '7 days' + interval '1 day', 'Motif fictif', $3, $3
       FROM assets.asset a, generate_series(0, 3) n WHERE a.tenant_id = $1 AND a.internal_code LIKE 'V-%'`,
      [tenant, at(1), member],
    );
    await admin.query('ANALYZE assets.asset, assets.asset_movement, org.operational_entity, maintenance.downtime_event');
    const started = performance.now();
    const { fleet } = await availability(tenant, member);
    // Large pour une machine chargée ; relire tous les faits pour chaque actif prenait plus de dix secondes.
    expect(performance.now() - started).toBeLessThan(5_000);
    expect(fleet).toMatchObject({ tracked: 2000 * 31 * day, unplanned: 2000 * 4 * day });
  });

  it('les séjours ne montrent que ceux du client actif', async () => {
    const [one, two] = [await transfer(), await transfer()];
    const stays = (tenant: TenantId) =>
      withTenant(api, tenant, async (transaction) => {
        const { rows } = await sql<{ asset: AssetId; site: OrgNodeId; from: Date | null; until: Date | null }>`
          SELECT asset_id AS asset, org_node_id AS site, starts_at AS "from", ends_at AS until FROM assets.asset_stay
          WHERE asset_id = ANY(${[one.moved.id, two.moved.id]}::uuid[]) ORDER BY starts_at NULLS FIRST`.execute(transaction);
        return rows;
      });
    for (const { tenant, moved, destination } of [one, two]) {
      expect(await stays(tenant)).toEqual([
        { asset: moved.id, site: moved.site, from: null, until: at(15) },
        { asset: moved.id, site: destination, from: at(15), until: null },
      ]);
    }
    const { rows: options } = await admin.query<{ reloptions: string[] }>("SELECT reloptions FROM pg_class WHERE oid = 'assets.asset_stay'::regclass");
    expect(options).toEqual([{ reloptions: ['security_invoker=true'] }]);
    // Un séjour d'un autre client, glissé dans la demande, ne rend aucun arrêt.
    const reader = { self: null, can: () => Promise.resolve(true), visibleNodes: () => sql<OrgNodeId>`(SELECT n.id FROM org.org_node n)` };
    const [foreign] = (await availability(one.tenant, one.member)).rows.map(({ asset }) => asset).filter(({ leftBy }) => leftBy === null);
    if (!foreign) throw new Error('séjour attendu');
    const stolen = await withTenant(api, two.tenant, (transaction) => availabilityOf(transaction, reader, { ...october, tracked: [foreign] }));
    expect(stolen.fleet).toMatchObject({ unplanned: 0, planned: 0 });
  });
});

describe('période au calendrier du client', () => {
  const periodOf = (tenant: TenantId, days: { from: string; to: string } | null) =>
    withTenant(api, tenant, (transaction) => tenantPeriod(transaction, days));

  it('va de minuit à minuit dans le fuseau du client, dernier jour inclus', async () => {
    const tenant = await make.tenant();
    const days = { from: '2026-10-01', to: '2026-10-31' };
    expect(await periodOf(tenant, days)).toEqual({ ...october, firstDay: days.from, lastDay: days.to });
    await history("UPDATE iam.tenant SET timezone = 'Europe/Paris' WHERE id = $1", [tenant]);
    // Passage à l'heure d'hiver le 25 octobre : 31 jours et une heure.
    const paris = await periodOf(tenant, days);
    expect(paris?.from.toISOString()).toBe('2026-09-30T22:00:00.000Z');
    expect((paris?.to.getTime() ?? 0) - (paris?.from.getTime() ?? 0)).toBe(31 * day + hour);
  });

  it('sans jours, prend le mois en cours ; ne dépasse jamais maintenant ; une période future est refusée', async () => {
    const tenant = await make.tenant();
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Algiers' }).format(new Date());
    const before = Date.now();
    const month = await periodOf(tenant, null);
    expect(month).toMatchObject({ firstDay: `${today.slice(0, 8)}01`, lastDay: today });
    expect(Math.abs((month?.to.getTime() ?? 0) - before)).toBeLessThan(5_000);
    const long = await periodOf(tenant, { from: '2026-10-01', to: '2099-12-31' });
    expect(long?.lastDay).toBe(today);
    expect(Math.abs((long?.to.getTime() ?? 0) - before)).toBeLessThan(5_000);
    expect(await periodOf(tenant, { from: '2099-01-01', to: '2099-12-31' })).toBeNull();
  });
});

describe('suivi posé par la base', () => {
  const lifecycle = (tenant: TenantId, id: AssetId, to: string) =>
    inTenant(app, tenant, async () => {
      const { rows } = await app.query<{ activated_at: Date | null; retired_at: Date | null }>(
        'UPDATE assets.asset SET lifecycle = $2 WHERE id = $1 RETURNING activated_at, retired_at',
        [id, to],
      );
      return rows[0];
    });

  it("l'activation et la sortie prennent l'heure de la base ; un transfert ne coupe pas le suivi", async () => {
    const tenant = await make.tenant();
    const { id } = await make.asset(tenant);
    const activated = await lifecycle(tenant, id, 'ACTIVE');
    expect(Math.abs((activated?.activated_at?.getTime() ?? 0) - Date.now())).toBeLessThan(5_000);
    expect(activated?.retired_at).toBeNull();
    for (const step of ['IN_TRANSFER', 'ACTIVE']) expect(await lifecycle(tenant, id, step)).toEqual(activated);
    const retired = await lifecycle(tenant, id, 'RETIRED');
    expect(retired?.activated_at).toEqual(activated?.activated_at);
    expect(retired?.retired_at?.getTime()).toBeGreaterThanOrEqual(activated?.activated_at?.getTime() ?? Infinity);
  });

  it("l'application n'écrit pas ces heures, et le propriétaire n'en choisit pas d'autres", async () => {
    const tenant = await make.tenant();
    const { id } = await make.asset(tenant);
    for (const column of ['activated_at', 'retired_at']) {
      await expect(
        inTenant(app, tenant, () => app.query(`UPDATE assets.asset SET ${column} = now() WHERE id = $1`, [id])),
      ).rejects.toMatchObject({ code: '42501' });
    }
    const owner = await database.connect('nt_owner');
    const forged = await inTenant(owner, tenant, async () => {
      await owner.query("UPDATE assets.asset SET lifecycle = 'ACTIVE' WHERE id = $1", [id]);
      const { rows } = await owner.query<{ activated_at: Date; retired_at: Date | null }>(
        "UPDATE assets.asset SET activated_at = '2020-01-01', retired_at = '2020-01-02' WHERE id = $1 RETURNING activated_at, retired_at",
        [id],
      );
      return rows[0];
    });
    expect(forged?.activated_at.getFullYear()).toBeGreaterThan(2020);
    expect(forged?.retired_at).toBeNull();
    const born = await make.add<AssetId>(tenant, 'assets.asset', {
      entity_id: await make.assetEntity(tenant),
      class_id: await make.assetClass(tenant),
      internal_code: 'NÉ-ACTIF',
      lifecycle: 'ACTIVE',
      activated_at: at(1),
    });
    const { rows } = await admin.query<{ activated_at: Date }>('SELECT activated_at FROM assets.asset WHERE id = $1', [born]);
    expect(rows[0]?.activated_at.getTime()).toBeGreaterThan(at(32).getTime());
  });

  it('un état et ses heures ne se contredisent jamais', async () => {
    const tenant = await make.tenant();
    const { id } = await make.asset(tenant);
    const broken = async (set: string) => {
      try {
        await history(`UPDATE assets.asset SET ${set} WHERE id = $1`, [id]);
        return 'accepté';
      } catch (error) {
        return (error as pg.DatabaseError).constraint;
      }
    };
    expect(await broken("lifecycle = 'ACTIVE'")).toBe('asset_activated_check');
    expect(await broken('activated_at = now()')).toBe('asset_activated_check');
    expect(await broken("lifecycle = 'RETIRED', activated_at = now()")).toBe('asset_retired_check');
    expect(await broken("lifecycle = 'ACTIVE', activated_at = now(), retired_at = now()")).toBe('asset_retired_check');
    expect(await broken("lifecycle = 'RETIRED', activated_at = now(), retired_at = '2020-01-01'")).toBe('asset_tracking_order_check');
  });

  it("le rattrapage de la migration retrouve ces heures dans le journal d'audit, client par client", async () => {
    // Le passage n° 1 du journal a lieu le 1er octobre, le n° 2 le 2, etc. : aucune heure ne se confond avec une autre.
    const cases: { steps: string[]; logged: boolean; activated: Date | 'now' | null; retired: Date | 'now' | null }[] = [
      { steps: ['ACTIVE', 'IN_TRANSFER', 'ACTIVE'], logged: true, activated: at(1), retired: null },
      { steps: ['ACTIVE', 'RETIRED'], logged: true, activated: at(1), retired: at(2) },
      { steps: ['ACTIVE', 'RETIRED'], logged: false, activated: 'now', retired: 'now' },
      { steps: [], logged: true, activated: null, retired: null },
    ];
    const expected = new Map<AssetId, (typeof cases)[number]>();
    for (const tenant of [await make.tenant(), await make.tenant()]) {
      for (const one of cases) {
        const { id } = await make.asset(tenant);
        for (const step of one.steps) await lifecycle(tenant, id, step);
        expected.set(id, one);
      }
    }
    const ids = [...expected.keys()];
    const unlogged = ids.filter((id) => expected.get(id)?.logged === false);
    const file = readFileSync(join(root, 'database/migrations/socle/20261223010000_suivi_des_actifs.sql'), 'utf8');
    const start = file.indexOf('ALTER TABLE iam.tenant NO FORCE');
    const last = 'ALTER TABLE iam.tenant FORCE ROW LEVEL SECURITY;';
    const catchUp = file.slice(start, file.indexOf(last) + last.length);
    expect(start).toBeGreaterThan(0);
    // L'état d'avant la migration : des actifs activés ou sortis, sans leurs heures.
    await admin.query('BEGIN');
    try {
      await admin.query(`ALTER TABLE assets.asset DROP CONSTRAINT asset_activated_check, DROP CONSTRAINT asset_retired_check`);
      await admin.query('SET LOCAL session_replication_role = replica');
      await admin.query('UPDATE assets.asset SET activated_at = NULL, retired_at = NULL');
      await admin.query('DELETE FROM ops.audit_log WHERE object_id = ANY($1)', [unlogged]);
      await admin.query(
        `UPDATE ops.audit_log l SET at = $2::timestamptz + (step.rank - 1) * interval '1 day'
         FROM (SELECT id, row_number() OVER (PARTITION BY object_id ORDER BY at, id) AS rank FROM ops.audit_log
               WHERE object_id = ANY($1) AND object_type = 'assets.asset' AND after ->> 'lifecycle' <> 'DRAFT') step
         WHERE step.id = l.id`,
        [ids, at(1)],
      );
      await admin.query('SET LOCAL session_replication_role = origin');
      await admin.query('SET LOCAL ROLE nt_owner');
      await admin.query(catchUp);
      await admin.query('RESET ROLE');
      const { rows } = await admin.query<{ id: AssetId; activated_at: Date | null; retired_at: Date | null }>(
        'SELECT id, activated_at, retired_at FROM assets.asset WHERE id = ANY($1)',
        [ids],
      );
      expect(rows).toHaveLength(expected.size);
      const readable = (found: Date | null) => (found && Math.abs(found.getTime() - Date.now()) < 60_000 ? 'now' : found);
      for (const { id, activated_at, retired_at } of rows) {
        const { steps, activated, retired } = expected.get(id) ?? {};
        expect({ activated: readable(activated_at), retired: readable(retired_at) }, steps?.join()).toEqual({ activated, retired });
      }
    } finally {
      await admin.query('ROLLBACK');
    }
  });
});
