// Les quatre règles croisées (mission 3.23, première partie), avec la vraie base et le vrai passage du worker. Chaque
// règle a ses cinq cas de référence (§33.2) : conforme, non conforme, en attente de réglage, donnée insuffisante et cas
// limite, plus un second client qui ne voit et ne provoque rien.
import {
  alertRulesResponse,
  exceptionsResponse,
  suggestedPolicy,
  type EngineRuleCode,
  type ExceptionsResponse,
  type RuleParameters,
} from '@nexttransit/contracts';
import { openDatabase, withTenant, type Database, type TenantTransaction } from '@nexttransit/database';
import { listAlerts, listExceptions, listRules, setAlertPolicy, setRule, type RuleChoice } from '@nexttransit/decision';
import { RuleViolation, type AssetId, type MembershipId, type OrgNodeId, type TenantId, type UserId } from '@nexttransit/domain';
import type { Session } from '@nexttransit/identity';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readers, writers } from '../../apps/api/dist/callers.js';
import { runAlertEngine } from '../../apps/workers/dist/alerts.js';
import { startProductDatabase, type ProductDatabase } from './database.ts';
import { fixture } from './fixture.ts';
import { inTenant } from './two-tenants.ts';

let database: ProductDatabase;
let api: Database;
let jobs: Database;
let make: ReturnType<typeof fixture>;
let app: pg.Client;
let admin: pg.Client;

beforeAll(async () => {
  database = await startProductDatabase();
  const open = (role: 'nt_app' | 'nt_worker') =>
    openDatabase(database.urlOf(role), {
      maxConnections: 2,
      onError: (error) => {
        throw error;
      },
    });
  [api, jobs] = [open('nt_app'), open('nt_worker')];
  make = fixture(await database.connect('nt_owner'));
  app = await database.connect('nt_app');
  admin = await database.connect();
});
afterAll(async () => {
  await (api as Database | undefined)?.close();
  await (jobs as Database | undefined)?.close();
  await (database as ProductDatabase | undefined)?.stop();
});

// ————— Un client fictif —————

interface Member {
  id: MembershipId;
  userId: UserId;
}
interface Company {
  tenant: TenantId;
  entity: OrgNodeId;
  site: OrgNodeId;
  admin: Member;
  categories: Record<'FUEL' | 'PARTS' | 'EXTERNAL_WORKSHOP' | 'INSURANCE', string>;
}

const hour = 3_600_000;
const local = (date: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Algiers' }).format(date);
const day = (ago: number) => local(new Date(Date.now() - ago * 24 * hour));
/** Une heure de ce jour-là, à Alger (UTC+1). */
const at = (ago: number, time = '09:00') => new Date(`${day(ago)}T${time}:00+01:00`);

/** Écrit l'histoire que la base refuse de recevoir après coup : superutilisateur, sans déclencheur. */
async function history(text: string, values: unknown[]): Promise<string> {
  await admin.query('BEGIN');
  try {
    await admin.query('SET LOCAL session_replication_role = replica');
    const { rows } = await admin.query<{ id: string }>(`${text} RETURNING id`, values);
    await admin.query('COMMIT');
    return rows[0]?.id ?? '';
  } catch (error) {
    await admin.query('ROLLBACK');
    throw error;
  }
}

async function company(): Promise<Company> {
  const tenant = await make.tenant();
  const { nodeId: entity } = await make.legalEntity(tenant);
  const site = await make.node(tenant, 'SITE', { id: entity, type: 'LEGAL_ENTITY' });
  const member = await make.member(tenant);
  await make.role(tenant, member.id, 'TENANT_ADMIN', null);
  const categories = {} as Company['categories'];
  for (const nature of ['FUEL', 'PARTS', 'EXTERNAL_WORKSHOP', 'INSURANCE'] as const) {
    categories[nature] = await history(
      'INSERT INTO assets.expense_category (tenant_id, nature, name, created_by) VALUES ($1, $2, $2, $3)',
      [tenant, nature, member.id],
    );
  }
  return { tenant, entity, site: site.id, admin: member, categories };
}
async function memberWith({ tenant }: Company, role: string, node: OrgNodeId | null = null): Promise<Member> {
  const member = await make.member(tenant);
  await make.role(tenant, member.id, role, node);
  return member;
}

/** Un équipement en service depuis trois cents jours sur ce site. */
async function truck(org: Company, code: string, { kinds = ['KM'], site = org.site, activated = 300 } = {}): Promise<AssetId> {
  const { id } = await make.asset(org.tenant);
  const classId = await make.assetClass(org.tenant, kinds);
  await history('UPDATE org.operational_entity SET org_node_id = $2 WHERE id = (SELECT entity_id FROM assets.asset WHERE id = $1)', [id, site]);
  await history(`UPDATE assets.asset SET lifecycle = 'ACTIVE', activated_at = $2, internal_code = $3, class_id = $4 WHERE id = $1`, [id, at(activated), code, classId]);
  for (const kind of kinds) {
    await history('INSERT INTO assets.asset_meter (tenant_id, asset_id, class_id, kind) VALUES ($1, $2, $3, $4)', [org.tenant, id, classId, kind]);
  }
  return id;
}
const reading = (asset: AssetId, readAt: Date, value: number, { kind = 'KM', quality = 'VALID' } = {}) =>
  history(
    `INSERT INTO assets.meter_reading (tenant_id, asset_meter_id, unit_code, value, read_at, source_level, quality, quality_reason)
     SELECT m.tenant_id, m.id, m.unit_code, $3, $4, 'N0', $5, CASE WHEN $5 = 'QUARANTINED' THEN 'JUMP' END
     FROM assets.asset_meter m WHERE m.asset_id = $1 AND m.kind = $2`,
    [asset, kind, value, readAt, quality],
  );
interface Spent {
  on: number;
  nature?: keyof Company['categories'];
  amount?: number;
  km?: number;
  currency?: string;
  cancelled?: boolean;
  site?: OrgNodeId;
}
const spend = (org: Company, asset: AssetId | null, { on, nature = 'FUEL', amount = 5000, km, currency = 'DZD', cancelled = false, site = org.site }: Spent) =>
  history(
    `INSERT INTO assets.expense (tenant_id, spent_on, category_id, org_node_id, asset_id, amount, currency, km_value, supplier, source_level,
       cancelled_at, cancelled_by, cancel_reason, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'Garage de M. Untel', 'N0', $9, $10, $11, $12)`,
    [
      org.tenant, day(on), org.categories[nature], site, asset, amount, currency, km ?? null,
      cancelled ? new Date() : null, cancelled ? org.admin.id : null, cancelled ? 'Saisie deux fois' : null, org.admin.id,
    ],
  );
const stop = (org: Company, asset: AssetId, from: Date, to: Date | null = null) =>
  history(
    `INSERT INTO maintenance.downtime_event (tenant_id, asset_id, cause, started_at, ended_at, note, declared_by, ended_by)
     VALUES ($1, $2, 'BREAKDOWN', $3, $4, 'Motif fictif', $5, $6)`,
    [org.tenant, asset, from, to, org.admin.id, to === null ? null : org.admin.id],
  );
let orders = 0;
const order = (org: Company, asset: AssetId, from: Date, to: Date | null = null, status = to === null ? 'IN_PROGRESS' : 'CLOSED') =>
  history(
    `INSERT INTO maintenance.work_order (tenant_id, number, asset_id, kind, description, status, proposed_by, proposed_at, status_by, closed_at)
     VALUES ($1, $2, $3, 'CORRECTIVE', 'Travail fictif', $4, $5, $6, $5, $7)`,
    [org.tenant, (orders += 1), asset, status, org.admin.id, from, to],
  );

type Readers = ReturnType<typeof readers>;
type Writers = ReturnType<typeof writers>;
/** Agit comme l'API : client et acteur de la session, droits relus en base. */
function as<T>({ tenant }: Company, member: Member, work: (t: TenantTransaction, read: Readers, write: Writers) => Promise<T>) {
  const actor = { kind: 'MEMBER', membershipId: member.id } as const;
  return withTenant(api, tenant, (t) => work(t, readers(t, actor), writers(t, actor, { userId: member.userId } as Session)), actor);
}
const sent = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

const observing: RuleChoice = { mode: 'OBSERVATION', severity: null, waitDays: 0, responsibleId: null, escalationId: null, parameters: {} };
const setting = (org: Company, code: EngineRuleCode, parameters: RuleParameters, more: Partial<RuleChoice> = {}) =>
  as(org, org.admin, (t, _, write) => setRule(t, write.decisions, code, { ...observing, parameters, ...more }));
const register = (org: Company, state: 'open' | 'ended' = 'open', member = org.admin) =>
  as(org, member, async (t, read) => exceptionsResponse.parse(sent(await listExceptions(t, read.decisions, { state, page: 1, size: 50 }))));
const alerts = (org: Company, member = org.admin) =>
  as(org, member, (t, read) => listAlerts(t, read.decisions, { scope: 'all', state: 'open', page: 1, size: 50 }));

/** Un passage complet, puis ce que le registre dit de cette règle. */
async function judged(org: Company, code: EngineRuleCode) {
  expect(await runAlertEngine(jobs, { tenantId: org.tenant })).toEqual([]);
  const { items, checks } = await register(org);
  const { awaiting, insufficient } = checks.find(({ ruleCode }) => ruleCode === code) as ExceptionsResponse['checks'][number];
  return { found: items.filter(({ ruleCode }) => ruleCode === code), awaiting, insufficient };
}
const labels = (found: ExceptionsResponse['items']) => found.map(({ record }) => record.label).sort();

async function refusal(work: () => Promise<unknown>): Promise<string> {
  try {
    await work();
    return 'accepté';
  } catch (error) {
    if (error instanceof RuleViolation) return error.rule;
    if (error instanceof pg.DatabaseError) return error.constraint ?? error.code ?? 'erreur';
    throw error;
  }
}

// ————— Règle 1 —————

describe('CX-STP-01, à l’arrêt mais utilisé', () => {
  const code = 'CX-STP-01';

  it('signale le plein d’un camion à l’arrêt, en un seul constat même si son compteur avance aussi', async () => {
    const org = await company();
    const stopped = await truck(org, 'TR-1');
    await reading(stopped, at(12), 1000);
    await stop(org, stopped, at(10));
    await reading(stopped, at(5), 1200);
    await reading(stopped, at(2), 1420);
    await spend(org, stopped, { on: 4, km: 1300 });
    await spend(org, stopped, { on: 3 });
    await setting(org, code, { marginKm: '50' });
    const { found, awaiting, insufficient } = await judged(org, code);
    expect({ awaiting, insufficient }).toEqual({ awaiting: false, insufficient: 0 });
    expect(found).toMatchObject([
      {
        domain: 'EQUIPMENT',
        subject: { kind: 'ASSET', id: stopped, label: 'TR-1' },
        record: { type: 'ASSET', id: stopped, label: 'TR-1' },
        facts: {
          kind: 'USED_WHILE_STOPPED',
          stoppedAt: at(10).toISOString(),
          fuelEntries: 2,
          firstFuelOn: day(4),
          lastFuelOn: day(3),
          advancedKm: '220',
          advancedHours: null,
          marginKm: '50',
          marginHours: null,
        },
        window: { from: day(10), to: null },
        alert: null,
      },
    ]);
    // Rien d'autre qu'un code et des nombres : ni fournisseur, ni personne.
    expect(JSON.stringify(found)).not.toContain('Untel');
  });

  it('une preuve suffit : le plein seul, le compteur seul, ou les heures d’un engin', async () => {
    const org = await company();
    const [fuel, km, hours] = [await truck(org, 'PLEIN'), await truck(org, 'KM'), await truck(org, 'HEURES', { kinds: ['HOURS'] })];
    for (const one of [fuel, km, hours]) await stop(org, one, at(10));
    await spend(org, fuel, { on: 1 });
    await reading(km, at(9), 100);
    await reading(km, at(1), 200);
    await reading(hours, at(9), 100, { kind: 'HOURS' });
    await reading(hours, at(1), 109.5, { kind: 'HOURS' });
    await setting(org, code, { marginKm: '50', marginHours: '3' });
    const { found } = await judged(org, code);
    expect(labels(found)).toEqual(['HEURES', 'KM', 'PLEIN']);
    expect(found.find(({ record }) => record.label === 'HEURES')?.facts).toMatchObject({ fuelEntries: 0, advancedKm: null, advancedHours: '9.5' });
  });

  it('se tait sous la marge, à la marge exacte, et pour ce qui n’est pas une preuve', async () => {
    const org = await company();
    const [exact, repaired, sameDay, over, quiet] = [
      await truck(org, 'MARGE'), await truck(org, 'REPARE'), await truck(org, 'MEME-JOUR'), await truck(org, 'FINI'), await truck(org, 'IMMOBILE'),
    ];
    for (const one of [exact, repaired, sameDay, quiet]) await stop(org, one, at(10));
    await stop(org, over, at(10), at(5));
    await reading(exact, at(9), 100);
    await reading(exact, at(1), 150);
    // Une facture de réparation est normale pendant un arrêt ; un plein annulé ne compte plus.
    await spend(org, repaired, { on: 3, nature: 'PARTS' });
    await spend(org, repaired, { on: 3, cancelled: true });
    // Le jour où l'arrêt commence, le plein a pu avoir lieu avant.
    await spend(org, sameDay, { on: 10 });
    // L'arrêt est fini : le camion a le droit de rouler.
    await spend(org, over, { on: 2 });
    // Un relevé mis en quarantaine ne prouve rien.
    await reading(quiet, at(9), 100);
    await reading(quiet, at(1), 9000, { quality: 'QUARANTINED' });
    await setting(org, code, { marginKm: '50' });
    // Deux d'entre eux n'ont aucun compteur vu pendant l'arrêt : rien ne dit qu'ils n'ont pas bougé.
    expect(await judged(org, code)).toMatchObject({ found: [], insufficient: 2 });
    await setting(org, code, { marginKm: '49.99' });
    expect(labels((await judged(org, code)).found)).toEqual(['MARGE']);
  });

  it('ne conclut pas quand l’avance a pu avoir lieu avant l’arrêt, et l’heure d’un relevé départage le premier jour', async () => {
    const org = await company();
    const [before, sameDay, unit] = [await truck(org, 'AVANT'), await truck(org, 'JOUR-J'), await truck(org, 'HEURES', { kinds: ['HOURS'] })];
    for (const one of [before, sameDay, unit]) await stop(org, one, at(10, '12:00'));
    await reading(before, at(15), 100);
    await reading(before, at(2), 900);
    // Deux relevés le jour même, après le début de l'arrêt.
    await reading(sameDay, at(10, '13:00'), 100);
    await reading(sameDay, at(10, '18:00'), 400);
    // Aucune marge n'est réglée en heures : son avance n'est pas jugée, et n'est pas dite conforme par zéro.
    await reading(unit, at(9), 100, { kind: 'HOURS' });
    await reading(unit, at(1), 200, { kind: 'HOURS' });
    await setting(org, code, { marginKm: '50' });
    const { found, insufficient } = await judged(org, code);
    expect(labels(found)).toEqual(['JOUR-J']);
    expect(insufficient).toBe(2);
  });

  it('juge chaque compteur seul : des kilomètres immobiles ne rendent pas conformes des heures qui avancent', async () => {
    const org = await company();
    const digger = await truck(org, 'PELLE', { kinds: ['KM', 'HOURS'] });
    await stop(org, digger, at(10));
    for (const [ago, hours] of [[9, 100], [1, 180]] as const) {
      await reading(digger, at(ago), 50);
      await reading(digger, at(ago), hours, { kind: 'HOURS' });
    }
    await setting(org, code, { marginKm: '20' });
    expect(await judged(org, code)).toMatchObject({ found: [], insufficient: 1 });
    await setting(org, code, { marginKm: '20', marginHours: '2' });
    expect(await judged(org, code)).toMatchObject({ found: [{ facts: { advancedKm: null, advancedHours: '80' } }], insufficient: 0 });
    // Retirer la marge en heures ne corrige rien.
    await setting(org, code, { marginKm: '20' });
    expect(await judged(org, code)).toMatchObject({ found: [], insufficient: 1 });
    expect((await register(org, 'ended')).items).toMatchObject([{ endReason: 'NO_LONGER_CHECKED' }]);
  });

  it('lit le jour de l’arrêt au calendrier du client, et le plein annulé fait cesser le constat', async () => {
    const org = await company();
    const [midnight, wrong] = [await truck(org, 'MINUIT'), await truck(org, 'ERREUR')];
    // 00:30 à Alger est encore la veille en temps universel : ce plein du même jour ne prouve rien.
    await stop(org, midnight, at(10, '00:30'));
    await spend(org, midnight, { on: 10 });
    await stop(org, wrong, at(10));
    const fuel = await spend(org, wrong, { on: 5 });
    await setting(org, code, { marginKm: '50' });
    expect(labels((await judged(org, code)).found)).toEqual(['ERREUR']);
    await history(`UPDATE assets.expense SET cancelled_at = now(), cancelled_by = created_by, cancel_reason = 'Erreur' WHERE id = $1`, [fuel]);
    expect(await judged(org, code)).toMatchObject({ found: [], insufficient: 2 });
    expect((await register(org, 'ended')).items).toMatchObject([{ record: { label: 'ERREUR' }, endReason: 'PASS' }]);
  });

  it('attend le réglage du client : rien n’est jugé, et retirer la marge ne dit pas que tout est rentré dans l’ordre', async () => {
    const org = await company();
    const stopped = await truck(org, 'TR-1');
    await stop(org, stopped, at(10));
    await spend(org, stopped, { on: 1 });
    expect(await judged(org, code)).toMatchObject({ found: [], awaiting: true, insufficient: 0 });
    await setting(org, code, { marginKm: '0' });
    expect(await judged(org, code)).toMatchObject({ found: [{ record: { label: 'TR-1' } }], awaiting: false });
    await setting(org, code, {});
    expect(await judged(org, code)).toMatchObject({ found: [], awaiting: true });
    expect((await register(org, 'ended')).items).toMatchObject([{ ruleCode: code, endReason: 'NO_LONGER_CHECKED' }]);
  });

  it('cesse quand l’arrêt est terminé, et alerte une seule fois une fois activée', async () => {
    const org = await company();
    const stopped = await truck(org, 'TR-1');
    const downtime = await stop(org, stopped, at(10));
    await spend(org, stopped, { on: 1 });
    await as(org, org.admin, (t, _, write) => setAlertPolicy(t, write.decisions, suggestedPolicy));
    await setting(org, code, { marginKm: '50' }, { mode: 'ACTIVE', severity: 'HIGH', responsibleId: org.admin.id });
    await judged(org, code);
    await judged(org, code);
    const { items } = await alerts(org);
    expect(items).toMatchObject([{ ruleCode: code, severity: 'HIGH', subject: { label: 'TR-1' }, owner: { membershipId: org.admin.id } }]);
    await history('UPDATE maintenance.downtime_event SET ended_at = $2, ended_by = declared_by WHERE id = $1', [downtime, at(2)]);
    expect((await judged(org, code)).found).toEqual([]);
    expect((await alerts(org)).items).toMatchObject([{ status: 'RAISED', clearedAt: expect.any(Date) as Date }]);
  });
});

// ————— Règle 3 —————

describe('CX-FUL-01, roule sans plein enregistré', () => {
  const code = 'CX-FUL-01';

  it('signale l’usage depuis le dernier plein, à la limite exacte et au-delà', async () => {
    const org = await company();
    const [far, limit, under, hours] = [
      await truck(org, 'LOIN'), await truck(org, 'LIMITE'), await truck(org, 'DESSOUS'), await truck(org, 'HEURES', { kinds: ['HOURS'] }),
    ];
    for (const [one, value] of [[far, 2600], [limit, 2000], [under, 1999]] as const) {
      await spend(org, one, { on: 30, km: 1000 });
      await reading(one, at(5), value);
    }
    // Sans compteur sur le plein, le premier relevé d'après sert de départ : l'usage compté est au plus l'usage réel.
    await spend(org, hours, { on: 30 });
    await reading(hours, at(25), 100, { kind: 'HOURS' });
    await reading(hours, at(5), 200, { kind: 'HOURS' });
    // Un autre camion a pris du carburant ensuite : les pleins de ces jours sont bien saisis.
    const other = await truck(org, 'TEMOIN');
    await spend(org, other, { on: 4 });
    await setting(org, code, { usedKm: '1000', usedHours: '100' });
    const { found, insufficient } = await judged(org, code);
    // Le témoin n'a qu'un plein et aucun compteur.
    expect(insufficient).toBe(1);
    expect(labels(found)).toEqual(['HEURES', 'LIMITE', 'LOIN']);
    expect(found.find(({ record }) => record.label === 'LOIN')).toMatchObject({
      domain: 'EQUIPMENT',
      facts: {
        kind: 'USED_WITHOUT_FUEL', lastFuelOn: day(30), seenOn: day(5), usedKm: '1600', usedHours: null, limitKm: '1000', limitHours: '100',
      },
      window: { from: day(30), to: null },
    });
    // Le plein manquant arrive : le constat cesse.
    await spend(org, far, { on: 6, km: 2590 });
    expect(labels((await judged(org, code)).found)).toEqual(['HEURES', 'LIMITE']);
  });

  it('ne juge pas un équipement dont les pleins ne sont pas suivis, ni un équipement sorti', async () => {
    const org = await company();
    const [never, retired, other] = [await truck(org, 'JAMAIS'), await truck(org, 'SORTI'), await truck(org, 'TEMOIN')];
    for (const one of [never, retired]) {
      await reading(one, at(30), 100);
      await reading(one, at(5), 9000);
    }
    await spend(org, never, { on: 30, cancelled: true });
    await spend(org, retired, { on: 40 });
    await history(`UPDATE assets.asset SET lifecycle = 'RETIRED', retired_at = now() WHERE id = $1`, [retired]);
    await spend(org, other, { on: 1 });
    await setting(org, code, { usedKm: '1000' });
    expect(await judged(org, code)).toMatchObject({ found: [], insufficient: 1 });
  });

  it('dit « non jugé » sans plein ni compteur depuis plus longtemps que d’habitude, ou si seule l’autre unité avance', async () => {
    const org = await company();
    const [quiet, usual, both, hoursOnly] = [
      await truck(org, 'SILENCE'), await truck(org, 'HABITUEL'), await truck(org, 'KM-OK', { kinds: ['KM', 'HOURS'] }), await truck(org, 'HEURES-SEULES', { kinds: ['KM', 'HOURS'] }),
    ];
    for (const on of [220, 210, 200]) await spend(org, quiet, { on, km: 1000 - on });
    for (const on of [22, 12, 2]) await spend(org, usual, { on, km: 1000 - on });
    for (const one of [both, hoursOnly]) {
      await spend(org, one, { on: 20, km: 1000 });
      await reading(one, at(19), 10, { kind: 'HOURS' });
      await reading(one, at(3), 500, { kind: 'HOURS' });
    }
    await reading(both, at(3), 1200);
    await reading(hoursOnly, at(3), 1000);
    await setting(org, code, { usedKm: '1000' });
    // SILENCE et HEURES-SEULES ; les kilomètres de KM-OK ont avancé, sous la limite.
    expect(await judged(org, code)).toMatchObject({ found: [], insufficient: 2 });
  });

  it('un équipement sorti du parc, ou une autre limite, ne rend pas conforme', async () => {
    const org = await company();
    const [sold, loose] = [await truck(org, 'VENDU'), await truck(org, 'LIMITE')];
    for (const one of [sold, loose]) {
      await spend(org, one, { on: 30, km: 1000 });
      await reading(one, at(5), 3000);
    }
    await spend(org, await truck(org, 'TEMOIN'), { on: 1 });
    await setting(org, code, { usedKm: '1500' });
    expect(labels((await judged(org, code)).found)).toEqual(['LIMITE', 'VENDU']);
    await history(`UPDATE assets.asset SET lifecycle = 'RETIRED', retired_at = now() WHERE id = $1`, [sold]);
    expect(labels((await judged(org, code)).found)).toEqual(['LIMITE']);
    await setting(org, code, { usedKm: '5000' });
    expect((await judged(org, code)).found).toEqual([]);
    expect((await register(org, 'ended')).items.map(({ endReason }) => endReason)).toEqual(['NO_LONGER_CHECKED', 'NO_LONGER_CHECKED']);
  });

  it('ne conclut pas tant que les pleins des derniers jours ne sont peut-être pas saisis', async () => {
    const org = await company();
    const { nodeId } = await make.legalEntity(org.tenant);
    const elsewhere = await make.node(org.tenant, 'SITE', { id: nodeId, type: 'LEGAL_ENTITY' });
    const [late, witness, far] = [await truck(org, 'TARDIF'), await truck(org, 'TEMOIN'), await truck(org, 'AILLEURS', { site: elsewhere.id })];
    await spend(org, late, { on: 40, km: 1000 });
    await reading(late, at(20), 1500);
    await reading(late, at(2), 4000);
    await spend(org, witness, { on: 15 });
    // Un autre site a déjà déposé ses pleins : cela ne dit rien de celui-ci.
    await spend(org, far, { on: 1 });
    await setting(org, code, { usedKm: '1000' });
    // Avec les deux témoins, qui n'ont aucun compteur.
    expect(await judged(org, code)).toMatchObject({ found: [], insufficient: 3 });
    await spend(org, witness, { on: 1 });
    expect(await judged(org, code)).toMatchObject({ found: [{ record: { label: 'TARDIF' }, facts: { usedKm: '3000' } }], insufficient: 1 });
  });

  it('attend le réglage du client', async () => {
    const org = await company();
    expect(await judged(org, code)).toMatchObject({ found: [], awaiting: true });
    await setting(org, code, { usedHours: '10' });
    expect(await judged(org, code)).toMatchObject({ found: [], awaiting: false });
  });
});

// ————— Règle 4 —————

describe('CX-WKO-01, réparation sans ordre de travail', () => {
  const code = 'CX-WKO-01';
  const settings = { minimumAmount: '20000', nearbyDays: '5' };
  /** Le client écrit des ordres depuis cent jours. */
  const withOrders = async () => {
    const org = await company();
    await order(org, await truck(org, 'PREMIER'), at(100), at(99));
    return org;
  };

  it('signale une dépense sans ordre proche, sans jamais nommer le fournisseur', async () => {
    const org = await withOrders();
    const repaired = await truck(org, 'TR-1');
    await order(org, repaired, at(60), at(50));
    const expense = await spend(org, repaired, { on: 20, nature: 'EXTERNAL_WORKSHOP', amount: 45000.5 });
    await setting(org, code, settings);
    const { found } = await judged(org, code);
    expect(found).toMatchObject([
      {
        domain: 'SPENDING',
        subject: { kind: 'ASSET', id: repaired },
        record: { type: 'EXPENSE', id: expense, label: 'TR-1' },
        facts: {
          kind: 'REPAIR_WITHOUT_ORDER', spentOn: day(20), nature: 'EXTERNAL_WORKSHOP', amount: '45000.5', currency: 'DZD', minimumAmount: '20000', nearbyDays: 5,
        },
        window: { from: day(20), to: day(20) },
      },
    ]);
    expect(JSON.stringify(found)).not.toContain('Untel');
    // Annulée, la dépense n'est plus à expliquer.
    await history(`UPDATE assets.expense SET cancelled_at = now(), cancelled_by = created_by, cancel_reason = 'Erreur' WHERE id = $1`, [expense]);
    expect((await judged(org, code)).found).toEqual([]);
  });

  it('se tait sous le montant, dans l’écart de dates, et pour les autres natures', async () => {
    const org = await withOrders();
    const cases: [string, Spent, ([Date, Date | null, string?])[]][] = [
      ['PETIT', { on: 20, nature: 'PARTS', amount: 19999.99 }, []],
      ['ASSURANCE', { on: 20, nature: 'INSURANCE', amount: 90000 }, []],
      ['EN-COURS', { on: 20, nature: 'PARTS', amount: 90000 }, [[at(80), null]]],
      ['CINQ-APRES', { on: 20, nature: 'PARTS', amount: 90000 }, [[at(15, '23:30'), null]]],
      ['CINQ-AVANT', { on: 20, nature: 'PARTS', amount: 90000 }, [[at(40), at(25, '00:30')]]],
      ['SIX-APRES', { on: 20, nature: 'PARTS', amount: 90000 }, [[at(14, '00:30'), null]]],
      ['SIX-AVANT', { on: 20, nature: 'PARTS', amount: 90000 }, [[at(40), at(26, '23:30')]]],
      ['ANNULE', { on: 20, nature: 'PARTS', amount: 90000 }, [[at(20), null, 'CANCELLED']]],
      ['EXACT', { on: 20, nature: 'PARTS', amount: 20000 }, []],
      // L'ordre peut encore s'écrire : trop tôt pour juger, puis le premier jour où l'écart est passé.
      ['RECENT', { on: 5, nature: 'PARTS', amount: 90000 }, []],
      ['JUGEABLE', { on: 6, nature: 'PARTS', amount: 90000 }, []],
      // Avant le premier ordre du client, il n'en écrivait pas.
      ['ANCIEN', { on: 101, nature: 'PARTS', amount: 90000 }, []],
    ];
    for (const [label, spent, works] of cases) {
      const asset = await truck(org, label);
      await spend(org, asset, spent);
      for (const [from, to, status] of works) await order(org, asset, from, to, status);
    }
    // L'équipement est entré dans l'application après cette réparation.
    await spend(org, await truck(org, 'NOUVEAU', { activated: 10 }), { on: 20, nature: 'PARTS', amount: 90000 });
    await setting(org, code, settings);
    const { found, insufficient } = await judged(org, code);
    expect(labels(found)).toEqual(['ANNULE', 'EXACT', 'JUGEABLE', 'SIX-APRES', 'SIX-AVANT']);
    // ANCIEN : rien ne se conclut avant le premier ordre.
    expect(insufficient).toBe(1);
  });

  it('ne conclut pas sans équipement ni dans une autre devise, et attend ses deux réglages', async () => {
    const org = await withOrders();
    await spend(org, null, { on: 20, nature: 'PARTS', amount: 90000 });
    await spend(org, await truck(org, 'EURO'), { on: 20, nature: 'PARTS', amount: 300, currency: 'EUR' });
    await setting(org, code, { minimumAmount: '20000' });
    expect(await judged(org, code)).toMatchObject({ found: [], awaiting: true, insufficient: 0 });
    await setting(org, code, settings);
    expect(await judged(org, code)).toMatchObject({ found: [], awaiting: false, insufficient: 2 });
  });

  it('un écart plus large ou un montant plus haut ne corrige pas une dépense déjà signalée', async () => {
    const org = await withOrders();
    await spend(org, await truck(org, 'TR-1'), { on: 20, nature: 'PARTS', amount: 50000 });
    await as(org, org.admin, (t, _, write) => setAlertPolicy(t, write.decisions, suggestedPolicy));
    const active = { mode: 'ACTIVE', severity: 'MEDIUM', responsibleId: org.admin.id } as const;
    await setting(org, code, settings, active);
    expect((await judged(org, code)).found).toHaveLength(1);
    await setting(org, code, { ...settings, nearbyDays: '30' }, active);
    expect((await judged(org, code)).found).toEqual([]);
    expect((await alerts(org)).items).toMatchObject([{ status: 'RAISED', clearedAt: null, uncheckedAt: expect.any(Date) as Date }]);
    await setting(org, code, settings, active);
    expect((await judged(org, code)).found).toHaveLength(1);
    await setting(org, code, { ...settings, minimumAmount: '60000' }, active);
    expect((await judged(org, code)).found).toEqual([]);
    expect((await register(org, 'ended')).items.map(({ endReason }) => endReason)).toEqual(['NO_LONGER_CHECKED', 'NO_LONGER_CHECKED']);
  });

  it('une dépense portée par un autre lieu que l’équipement ne se lit que là', async () => {
    const org = await withOrders();
    const other = await make.node(org.tenant, 'SITE', { id: org.entity, type: 'LEGAL_ENTITY' });
    await spend(org, await truck(org, 'TR-1'), { on: 20, nature: 'PARTS', amount: 77777, site: other.id });
    await setting(org, code, settings);
    expect((await judged(org, code)).found).toMatchObject([{ subject: { kind: 'NODE', id: other.id }, record: { label: 'TR-1' } }]);
    const seenBy = async (node: OrgNodeId) => (await register(org, 'open', await memberWith(org, 'FLEET_MANAGER', node))).items.length;
    expect([await seenBy(org.site), await seenBy(other.id)]).toEqual([0, 1]);
  });

  it('dit « non jugé » chez un client qui n’écrit pas encore d’ordres', async () => {
    const org = await company();
    await spend(org, await truck(org, 'TR-1'), { on: 20, nature: 'PARTS', amount: 90000 });
    await setting(org, code, settings);
    expect(await judged(org, code)).toMatchObject({ found: [], insufficient: 1 });
  });
});

// ————— Règle 5 —————

describe('CX-DEC-01, dossier sans décideur possible', () => {
  const code = 'CX-DEC-01';
  let numbers = 0;
  /** Un dossier prêt, ouvert et soumis par cette personne. */
  async function ready(org: Company, by: Member, { node = org.site, status = 'PREPARED' } = {}): Promise<string> {
    const id = await history(
      `INSERT INTO decision.control_case (tenant_id, number, org_node_id, question, due_at, status, reliability, opened_by, owner_id, status_by)
       VALUES ($1, $2, $3, 'Que faire ?', $4, $5, 'MEDIUM', $6, $6, $6)`,
      [org.tenant, (numbers += 1), node, at(-3), status, by.id],
    );
    await history(
      `INSERT INTO decision.case_transition (tenant_id, case_id, from_status, to_status, actor_id, at) VALUES ($1, $2, 'OPEN', 'PREPARED', $3, $4)`,
      [org.tenant, id, by.id, at(2)],
    );
    return id;
  }
  const helps = (org: Company, id: string, by: Member) =>
    history(
      `INSERT INTO decision.decision_option (tenant_id, case_id, kind, summary, consequences, added_by) VALUES ($1, $2, 'ACT', 'Agir', 'Un coût', $3)`,
      [org.tenant, id, by.id],
    );

  it('signale le dossier que seul son auteur peut décider, et cesse quand une autre personne en a le droit', async () => {
    const org = await company();
    const id = await ready(org, org.admin);
    const { found } = await judged(org, code);
    expect(found).toMatchObject([
      {
        domain: 'DECISION',
        subject: { kind: 'NODE', id: org.site },
        record: { type: 'DECISION_CASE', id },
        facts: { kind: 'CASE_WITHOUT_DECIDER', number: numbers, dueAt: at(-3).toISOString() },
        window: { from: day(2), to: null },
      },
    ]);
    const second = await memberWith(org, 'EXECUTIVE');
    expect((await judged(org, code)).found).toEqual([]);
    // Cette personne a aussi travaillé sur le dossier : elle ne le décide plus seule.
    await helps(org, id, second);
    expect((await judged(org, code)).found).toHaveLength(1);
  });

  it('compte toutes les personnes qui ont instruit : preuve, hypothèse et soumission', async () => {
    const org = await company();
    const second = await memberWith(org, 'EXECUTIVE');
    const evidence = await ready(org, org.admin);
    await history(
      `INSERT INTO decision.case_item (tenant_id, case_id, kind, statement, snapshot, corroborated, added_by)
       VALUES ($1, $2, 'STATEMENT', 'Vu sur place', '{}', false, $3)`,
      [org.tenant, evidence, second.id],
    );
    const hypothesis = await ready(org, org.admin);
    await history(
      `INSERT INTO decision.case_hypothesis (tenant_id, case_id, statement, added_by) VALUES ($1, $2, 'Une cause possible', $3)`,
      [org.tenant, hypothesis, second.id],
    );
    const submitted = await ready(org, org.admin);
    await history('UPDATE decision.case_transition SET actor_id = $2 WHERE case_id = $1', [submitted, second.id]);
    await ready(org, org.admin);
    expect((await judged(org, code)).found.map(({ record }) => record.id).sort()).toEqual([evidence, hypothesis, submitted].sort());
  });

  it('un dossier de contrat demande aussi le droit de lire les contrats, pour le décider et pour lire le constat', async () => {
    const org = await company();
    await admin.query(`INSERT INTO iam.role VALUES ('ESSAI_SANS_CONTRAT') ON CONFLICT DO NOTHING`);
    for (const one of ['alert.read', 'decision_case.read', 'decision_case.decide']) {
      await admin.query(`INSERT INTO iam.role_permission VALUES ('ESSAI_SANS_CONTRAT', $1) ON CONFLICT DO NOTHING`, [one]);
    }
    const reader = await memberWith(org, 'ESSAI_SANS_CONTRAT');
    const id = await ready(org, org.admin);
    expect((await judged(org, code)).found).toEqual([]);
    const entity = await history(
      `INSERT INTO org.operational_entity (tenant_id, entity_type, org_node_id, label) VALUES ($1, 'CONTRACT', $2, 'CT-1')`,
      [org.tenant, org.site],
    );
    const contract = await history(
      `INSERT INTO commercial.contract (tenant_id, entity_id, kind, code, title, created_by, updated_by, written_by)
       VALUES ($1, $2, 'CONTRACT', 'CT-1', 'Contrat fictif', $3, $3, ARRAY[$3::uuid])`,
      [org.tenant, entity, org.admin.id],
    );
    await history('UPDATE decision.control_case SET contract_id = $2, org_node_id = NULL WHERE id = $1', [id, contract]);
    expect((await judged(org, code)).found).toMatchObject([{ subject: { kind: 'CONTRACT' }, record: { id } }]);
    expect((await register(org, 'open', reader)).items).toEqual([]);
  });

  it('ne compte ni un compte parti, ni un droit sur un autre lieu, ni un rôle sans décision', async () => {
    const org = await company();
    const other = await make.node(org.tenant, 'SITE', { id: org.entity, type: 'LEGAL_ENTITY' });
    await ready(org, org.admin);
    await memberWith(org, 'EXECUTIVE', other.id);
    await memberWith(org, 'WORKSHOP_MANAGER');
    const left = await memberWith(org, 'EXECUTIVE');
    await history(`UPDATE iam.tenant_membership SET status = 'REVOKED', revoked_at = now() WHERE id = $1`, [left.id]);
    expect((await judged(org, code)).found).toHaveLength(1);
    // Sur l'autre lieu, une personne peut décider.
    await ready(org, org.admin, { node: other.id });
    expect((await judged(org, code)).found).toHaveLength(1);
  });

  it('ne regarde que les dossiers prêts, et ne demande aucun réglage', async () => {
    const org = await company();
    for (const status of ['OPEN', 'DECIDED', 'ABSTAINED', 'DROPPED']) await ready(org, org.admin, { status });
    expect(await judged(org, code)).toMatchObject({ found: [], awaiting: false, insufficient: 0 });
  });
});

// ————— Réglages —————

describe('les valeurs réglées par le client', () => {
  it('sont gardées en décimales exactes, avec leur unité, sans aucune valeur proposée', async () => {
    const org = await company();
    const rules = () => as(org, org.admin, async (t, read) => alertRulesResponse.parse(sent(await listRules(t, read.decisions))));
    const one = async (code: string) => (await rules()).rules.find((rule) => rule.code === code);
    expect((await rules()).currency).toBe('DZD');
    expect(await one('CX-STP-01')).toMatchObject({
      awaiting: true,
      parameters: [
        { code: 'marginKm', unit: 'KM', choice: 'margin', value: null },
        { code: 'marginHours', unit: 'HOURS', choice: 'margin', value: null },
      ],
    });
    await setting(org, 'CX-STP-01', { marginHours: '2.5' });
    expect(await one('CX-STP-01')).toMatchObject({ awaiting: false, parameters: [{ value: null }, { value: '2.5' }] });
    expect(await one('CX-DEC-01')).toMatchObject({ awaiting: false, parameters: [] });
    expect((await rules()).rules.at(-1)?.code).toBe('HU-OBS-01');
  });

  it('une règle sans réglage ne s’active pas, et une valeur inconnue ou hors bornes est refusée', async () => {
    const org = await company();
    await as(org, org.admin, (t, _, write) => setAlertPolicy(t, write.decisions, suggestedPolicy));
    const active = { mode: 'ACTIVE', severity: 'MEDIUM', responsibleId: org.admin.id } as const;
    const attempt = (code: EngineRuleCode, parameters: object, more: Partial<RuleChoice> = {}) =>
      refusal(() => setting(org, code, parameters, more));
    expect(await attempt('CX-STP-01', {}, active)).toBe('decision.rule_awaiting');
    expect(await attempt('CX-WKO-01', { minimumAmount: '1000' }, active)).toBe('decision.rule_awaiting');
    expect(await attempt('CX-WKO-01', { minimumAmount: '1000', nearbyDays: '0' }, active)).toBe('accepté');
    expect(await attempt('CX-DEC-01', {}, active)).toBe('accepté');
    for (const refused of [
      { marginKm: '-1' }, { marginKm: '100000.01' }, { marginKm: '1.234' }, { marginKm: 'NaN' }, { marginKm: '' }, { marginKm: 50 }, { marginKm: null }, { usedKm: '50' },
    ]) {
      expect(await attempt('CX-STP-01', refused)).toBe('decision.rule_parameter');
    }
    expect(await attempt('CX-FUL-01', { usedKm: '0' })).toBe('decision.rule_parameter');
    expect(await attempt('CX-WKO-01', { nearbyDays: '1.5' })).toBe('decision.rule_parameter');
    expect(await attempt('CN-END-01', { marginKm: '50' })).toBe('decision.rule_parameter');
  });

  it('en SQL direct, la base tient les mêmes règles', async () => {
    const org = await company();
    const write = (values: string) =>
      refusal(() =>
        inTenant(app, org.tenant, () =>
          app.query(`INSERT INTO decision.rule_setting (tenant_id, rule_code, mode, wait_days, parameters, created_by) VALUES ($1, 'CX-STP-01', 'OBSERVATION', 0, $2, $3)`, [
            org.tenant, values, org.admin.id,
          ]),
        ),
      );
    expect(await write('{"marginKm": "50"}')).toBe('accepté');
    expect(await write('{"marginKm": 50}')).toBe('rule_setting_parameter');
    expect(await write('{"autre": "50"}')).toBe('rule_setting_parameter');
    expect(await write('[]')).not.toBe('accepté');
    const denied = (query: string) => refusal(() => inTenant(app, org.tenant, () => app.query(query)));
    expect(await denied(`UPDATE decision.rule_setting SET parameters = '{}'`)).toBe('42501');
    expect(await denied(`UPDATE decision.rule_parameter SET minimum = -5`)).toBe('42501');
    expect(await denied(`INSERT INTO decision.rule_parameter VALUES ('CX-STP-01', 'autre', 'KM', 0, 1, 'x', 9)`)).toBe('42501');
  });
});

// ————— Droits, isolation et volume —————

/** Un client où trois des règles trouvent chacune un fait. */
async function contradictions(label: string): Promise<Company> {
  const org = await company();
  const [stopped, moving, witness] = [await truck(org, `${label}-1`), await truck(org, `${label}-2`), await truck(org, `${label}-3`)];
  await stop(org, stopped, at(10));
  await spend(org, stopped, { on: 1 });
  await spend(org, moving, { on: 40, km: 100 });
  await reading(moving, at(5), 5000);
  await order(org, witness, at(100), at(99));
  await spend(org, witness, { on: 20, nature: 'PARTS', amount: 50000 });
  await setting(org, 'CX-STP-01', { marginKm: '50' });
  await setting(org, 'CX-FUL-01', { usedKm: '1000' });
  await setting(org, 'CX-WKO-01', { minimumAmount: '1000', nearbyDays: '3' });
  return org;
}
const crossed = async (org: Company, member = org.admin) =>
  (await register(org, 'open', member)).items.filter(({ ruleCode }) => ruleCode.startsWith('CX-')).map(({ ruleCode, record }) => `${ruleCode} ${record.label}`).sort();

it('deux clients : chacun ne voit que ses faits, et le réglage de l’un ne change rien chez l’autre', async () => {
  const [a, b] = [await contradictions('A'), await contradictions('B')];
  const silent = await company();
  const stopped = await truck(silent, 'C-1');
  await stop(silent, stopped, at(10));
  await spend(silent, stopped, { on: 1 });
  for (const org of [a, b, silent]) expect(await runAlertEngine(jobs, { tenantId: org.tenant })).toEqual([]);
  expect(await crossed(a)).toEqual(['CX-FUL-01 A-2', 'CX-STP-01 A-1', 'CX-WKO-01 A-3']);
  expect(await crossed(b)).toEqual(['CX-FUL-01 B-2', 'CX-STP-01 B-1', 'CX-WKO-01 B-3']);
  expect(await crossed(silent)).toEqual([]);
});

it('sans le droit de lire les dépenses, une personne ne voit pas ces constats', async () => {
  const org = await contradictions('A');
  await runAlertEngine(jobs, { tenantId: org.tenant });
  await admin.query(`INSERT INTO iam.role VALUES ('ESSAI_SANS_DEPENSES') ON CONFLICT DO NOTHING`);
  for (const one of ['alert.read', 'asset.read']) {
    await admin.query(`INSERT INTO iam.role_permission VALUES ('ESSAI_SANS_DEPENSES', $1) ON CONFLICT DO NOTHING`, [one]);
  }
  expect(await crossed(org, await memberWith(org, 'ESSAI_SANS_DEPENSES'))).toEqual([]);
});

it('tient avec beaucoup de lignes, avant et après ANALYZE', async () => {
  const org = await contradictions('V');
  await admin.query('BEGIN');
  await admin.query('SET LOCAL session_replication_role = replica');
  // Cent véhicules : un relevé et un plein par semaine depuis deux ans, tous compatibles.
  await admin.query(
    `WITH t AS (SELECT a.* FROM assets.asset a WHERE a.tenant_id = $1 AND a.internal_code = 'V-3'),
     e AS (INSERT INTO org.operational_entity (tenant_id, entity_type, org_node_id, label)
       SELECT $1, 'ASSET', $2, 'LOT-' || g FROM generate_series(1, 100) g RETURNING id, label),
     a AS (INSERT INTO assets.asset (tenant_id, entity_id, class_id, internal_code, lifecycle, activated_at)
       SELECT $1, e.id, t.class_id, e.label, 'ACTIVE', t.activated_at FROM e, t RETURNING id, class_id),
     m AS (INSERT INTO assets.asset_meter (tenant_id, asset_id, class_id, kind) SELECT $1, a.id, a.class_id, 'KM' FROM a RETURNING id, asset_id),
     r AS (INSERT INTO assets.meter_reading (tenant_id, asset_meter_id, unit_code, value, read_at, source_level, quality)
       SELECT $1, m.id, 'KM', 100000 - w * 500, now() - make_interval(days => w * 7), 'N0', 'VALID' FROM m, generate_series(0, 104) w RETURNING id)
     INSERT INTO assets.expense (tenant_id, spent_on, category_id, org_node_id, asset_id, amount, currency, km_value, source_level, created_by)
       SELECT $1, current_date - w * 7 - 1, $3, $2, m.asset_id, 9000, 'DZD', 100000 - w * 500 - 80, 'N0', $4 FROM m, generate_series(0, 104) w`,
    [org.tenant, org.site, org.categories.FUEL, org.admin.id],
  );
  await admin.query('COMMIT');
  const expected = ['CX-FUL-01 V-2', 'CX-STP-01 V-1', 'CX-WKO-01 V-3'];
  for (const analyzed of [false, true]) {
    if (analyzed) await admin.query('ANALYZE');
    const start = Date.now();
    expect(await runAlertEngine(jobs, { tenantId: org.tenant })).toEqual([]);
    // Large : le moteur repasse toutes les cinq minutes, pour chaque client.
    expect(Date.now() - start).toBeLessThan(20_000);
    expect(await crossed(org)).toEqual(expected);
  }
});
