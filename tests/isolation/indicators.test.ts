// Registre commun des indicateurs (mission 3.37) avec la vraie base : une définition par indicateur, chaque chiffre
// ouvert sur ses lignes, égalité avec les écrans existants, résultat figé cité par un dossier, sur un équipement et sur un
// contrat, règles tenues par la base en SQL direct, droits par lieu et isolation entre clients.
import {
  cancelExpense,
  createExpenseCategories,
  listExpenses,
  listTracking,
  readCosts,
  recordExpense,
  type NewExpense,
} from '@nexttransit/assets';
import { createContract, createThirdParty } from '@nexttransit/commercial';
import {
  indicatorCodes,
  indicatorPermissions,
  indicatorResponse,
  indicatorsResponse,
  type IndicatorCode,
  type IndicatorReading,
  type IndicatorResponse,
} from '@nexttransit/contracts';
import { openDatabase, withTenant, type Database, type TenantTransaction } from '@nexttransit/database';
import { addEvidence, evidenceTarget, openContractCase, readCase } from '@nexttransit/decision';
import {
  AccessDenied,
  RuleViolation,
  type AssetId,
  type ContractId,
  type DecisionCaseId,
  type ExpenseCategoryId,
  type KpiResultId,
  type MembershipId,
  type OrgNodeId,
  type TenantId,
  type UserId,
} from '@nexttransit/domain';
import { permissions, type Session } from '@nexttransit/identity';
import { checkReading, freezeReading, listIndicators, presentReading, readDefinition, readResult, readSummaries, setIndicator } from '@nexttransit/kpi';
import { availabilityOf, downtimeCostsOf, setDowntimeRate } from '@nexttransit/maintenance';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readMessages } from '../../tools/checks/translations.ts';
import { root } from '../../tools/database.ts';
import { readers, writers } from '../../apps/api/dist/callers.js';
import { computeIndicator, type IndicatorChoice } from '../../apps/api/dist/indicator-sources.js';
import {
  downtimeCost,
  fleetAvailability,
  maintenanceFormulas,
  fuelConsumption,
  recordedSpending,
  sumExact,
  unitCost,
  unplannedFormula,
} from '../../packages/calculation-engine/dist/index.js';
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

// ————— Un client fictif —————

interface Member {
  id: MembershipId;
  userId: UserId;
}
interface Company {
  tenant: TenantId;
  entity: OrgNodeId;
  site: OrgNodeId;
  otherSite: OrgNodeId;
  admin: Member;
  category: ExpenseCategoryId;
}
interface Truck {
  id: AssetId;
  code: string;
}
type Readers = ReturnType<typeof readers>;
type Writers = ReturnType<typeof writers>;

const hour = 3_600_000;
/** Octobre 2026 à l'heure d'Alger (UTC+1), entièrement passé. */
const at = (day: number, hours = 0) => new Date(Date.UTC(2026, 9, day, hours - 1));
const october = { from: '2026-10-01', to: '2026-10-31' };
const day = (number: number) => `2026-10-${String(number).padStart(2, '0')}`;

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

/** Agit comme l'API : client et acteur de la session, droits relus en base. */
function as<T>({ tenant }: Company, member: Member, work: (t: TenantTransaction, read: Readers, write: Writers) => Promise<T>) {
  const actor = { kind: 'MEMBER', membershipId: member.id } as const;
  return withTenant(
    api,
    tenant,
    (t) => work(t, readers(t, actor), writers(t, actor, { userId: member.userId } as Session)),
    actor,
  );
}

async function memberWith({ tenant }: Company, role: string, node: OrgNodeId | null = null): Promise<Member> {
  const member = await make.member(tenant);
  await make.role(tenant, member.id, role, node);
  return member;
}

async function company(): Promise<Company> {
  const tenant = await make.tenant();
  const { nodeId: entity } = await make.legalEntity(tenant);
  const parent = { id: entity, type: 'LEGAL_ENTITY' } as const;
  const [site, otherSite] = [await make.node(tenant, 'SITE', parent), await make.node(tenant, 'SITE', parent)];
  const member = await make.member(tenant);
  await make.role(tenant, member.id, 'TENANT_ADMIN', null);
  const org = { tenant, entity, site: site.id, otherSite: otherSite.id, admin: member, category: '' as ExpenseCategoryId };
  const [category] = await as(org, member, (t, _, write) =>
    createExpenseCategories(t, write.assets, [{ nature: 'FUEL', name: 'Gasoil' }]),
  );
  if (!category) throw new Error('poste absent');
  return { ...org, category };
}

/** Un équipement en service depuis août, sur ce site. */
async function truck({ tenant }: Company, node: OrgNodeId, activatedAt: Date | null = at(-60)): Promise<Truck> {
  const { id } = await make.asset(tenant);
  await history(
    `UPDATE org.operational_entity SET org_node_id = $2 WHERE id = (SELECT entity_id FROM assets.asset WHERE id = $1)`,
    [id, node],
  );
  await history(
    `UPDATE assets.asset SET lifecycle = $3, activated_at = $2, internal_code = upper(internal_code) WHERE id = $1`,
    [id, activatedAt, activatedAt ? 'ACTIVE' : 'DRAFT'],
  );
  const { rows } = await admin.query<{ code: string }>('SELECT internal_code AS code FROM assets.asset WHERE id = $1', [id]);
  return { id, code: rows[0]?.code ?? '' };
}

const stop = ({ tenant, admin: { id } }: Company, asset: Truck, start: Date, end: Date | null, plannedEnd: Date | null = null) =>
  history(
    `INSERT INTO maintenance.downtime_event (tenant_id, asset_id, cause, started_at, planned_end_at, ended_at, note, declared_by, ended_by)
     VALUES ($1, $2, $3, $4, $5, $6, 'Motif fictif', $7, $8)`,
    [tenant, asset.id, plannedEnd ? 'WORKSHOP_SLOT' : 'BREAKDOWN', start, plannedEnd, end, id, end && id],
  );

/** Un relevé de compteur : c'est aussi un fait, qui rend la disponibilité mesurable. */
async function meter({ tenant, admin: { id } }: Company, asset: Truck, value: string, when: Date, kind = 'KM'): Promise<void> {
  const { rows } = await admin.query<{ id: string }>('SELECT id FROM assets.asset_meter WHERE asset_id = $1 AND kind = $2', [asset.id, kind]);
  const meterId =
    rows[0]?.id ??
    (await history(
      `INSERT INTO assets.asset_meter (tenant_id, asset_id, class_id, kind, created_by)
       SELECT tenant_id, id, class_id, $2, $3 FROM assets.asset WHERE id = $1`,
      [asset.id, kind, id],
    ));
  await history(
    `INSERT INTO assets.meter_reading (tenant_id, asset_meter_id, unit_code, value, read_at, quality, source_level, created_by)
     VALUES ($1, $2, $3, $4, $5, 'VALID', 'N0', $6)`,
    [tenant, meterId, kind === 'KM' ? 'KM' : 'H', value, when, id],
  );
}

async function expense(org: Company, spentOn: string, amount: string, more: Partial<NewExpense> = {}, member = org.admin): Promise<string> {
  const written = await as(org, member, (t, _, write) =>
    recordExpense(t, write.assets, {
      spentOn,
      categoryId: org.category,
      amount,
      currency: null,
      assetCode: null,
      nodeId: more.assetCode ? null : org.site,
      contractCode: null,
      litres: null,
      fullTank: null,
      quantity: null,
      kmValue: null,
      hoursValue: null,
      supplier: null,
      invoiceNumber: null,
      periodic: null,
      acceptedIssues: [],
      ...more,
    }),
  );
  if (written.outcome !== 'RECORDED') throw new Error(`dépense refusée : ${JSON.stringify(written.issues)}`);
  return written.expenseId;
}

async function contractOf(org: Company, code = 'CT-1', nodeId = org.site): Promise<ContractId> {
  return as(org, org.admin, async (t, _, write) => {
    await createThirdParty(t, write.contracts, { code: `CL ${code}`, name: `Client ${code}`, customer: true, supplier: false, legalNature: 'COMPANY' });
    return createContract(t, write.contracts, {
      code,
      kind: 'CONTRACT',
      title: 'Transport de matériaux',
      nodeId,
      party: { side: 'CUSTOMER', code: `CL ${code}` },
      startsOn: '2026-01-01',
      endsOn: '2026-12-31',
      agreedAmount: '1200000',
      currency: null,
      signedOn: '2025-12-20',
      documentRef: 'Marché 12/2025',
    });
  });
}

const choice: IndicatorChoice = { days: october, currency: null, meter: null };
/** Le panneau tel que l'API le rend, vérifié par son contrat. */
const panel = (
  org: Company,
  code: IndicatorCode,
  more: Partial<IndicatorChoice> = {},
  { member = org.admin, part = 'counted', page = 1, size = 200 }: { member?: Member; part?: 'counted' | 'excluded'; page?: number; size?: number } = {},
): Promise<IndicatorResponse> =>
  as(org, member, async (t, read) => {
    const { checked, label } = await computeIndicator(t, read, code, { ...choice, ...more });
    return indicatorResponse.parse(presentReading(checked, { label, part, page, size }));
  });
const valueOf = ({ outcome }: IndicatorResponse) => (outcome.status === 'COMPUTED' ? outcome.value : outcome.missing);
const reasons = ({ lines }: IndicatorResponse) => lines.map(({ reason }) => reason).sort();

const openOn = async (org: Company, contractId: ContractId): Promise<DecisionCaseId> =>
  (
    await as(org, org.admin, (t, _, write) =>
      openContractCase(t, write.decisions, {
        contractId,
        question: 'Faut-il reconduire ce contrat ?',
        dueAt: new Date(Date.now() + 24 * hour),
      }),
    )
  ).caseId;

/** Cite un indicateur dans un dossier, comme le fait l'API : calcul, résultat figé et preuve dans une transaction. */
const cite = (org: Company, caseId: DecisionCaseId, code: IndicatorCode, member = org.admin): Promise<KpiResultId> =>
  as(org, member, async (t, read, write) => {
    const target = await evidenceTarget(t, write.decisions, caseId);
    const subject = target.assetId ? { asset: target.assetId } : target.contractId ? { contract: target.contractId } : { node: target.site };
    const { checked } = await computeIndicator(t, read, code, { ...choice, ...subject });
    const resultId = await freezeReading(t, write.indicators, checked, { entityId: target.entityId, nodeId: target.site });
    await addEvidence(t, write.decisions, caseId, { kind: 'INDICATOR', resultId });
    return resultId;
  });
const frozen = (org: Company, id: KpiResultId, member = org.admin, part: 'counted' | 'excluded' = 'counted') =>
  as(org, member, async (t, read) => indicatorResponse.parse(await readResult(t, read.indicators, id, { part, page: 1, size: 200 })));

async function refusal(work: () => Promise<unknown>): Promise<string> {
  try {
    await work();
    return 'accepté';
  } catch (error) {
    if (error instanceof AccessDenied) return 'refusé';
    if (error instanceof RuleViolation) return error.rule;
    if (error instanceof pg.DatabaseError) return error.constraint ?? error.code ?? 'erreur';
    return (error as Error).message;
  }
}
/** SQL direct de l'application, sans le module : la base seule tient la règle. */
const direct = (org: Company, member: Member | null, query: string, values: unknown[] = [], kind = 'MEMBER') =>
  inTenant(app, org.tenant, async () => {
    if (member) {
      await app.query("SELECT set_config('app.actor_kind', $1, true), set_config('app.actor_id', $2, true)", [kind, member.id]);
    }
    return app.query<Record<string, unknown>>(query, values);
  });

// ————— Définitions —————

describe('le registre', () => {
  it('porte exactement les indicateurs du code, avec la version de chaque formule', async () => {
    const { rows } = await admin.query<{ code: string; version: number; permissions: string[] }>(
      `SELECT d.code, max(v.version) AS version, d.permissions FROM kpi.kpi_definition d
       JOIN kpi.kpi_version v ON v.kpi_code = d.code GROUP BY d.code ORDER BY d.position`,
    );
    expect(rows.map(({ code }) => code)).toEqual([...indicatorCodes]);
    const period = { from: at(1).toISOString(), to: at(2).toISOString() };
    const formulas = [
      fleetAvailability({ period, assets: [] }).formula,
      unplannedFormula,
      downtimeCost({ period, stops: [] }).formula,
      recordedSpending('DP-01', []).formula,
      recordedSpending('FL-08', []).formula,
      unitCost({ spent: null, first: null, last: null }).formula,
      fuelConsumption(null, []).formula,
      ...Object.values(maintenanceFormulas),
    ];
    expect(rows.map(({ code, version }) => ({ id: code, version }))).toEqual(formulas);
    // Une permission inconnue rendrait l'indicateur illisible sans le dire.
    const { rows: known } = await admin.query<{ code: string }>('SELECT code FROM iam.permission');
    for (const { permissions: asked } of rows) {
      for (const permission of asked) {
        expect(known.map(({ code }) => code)).toContain(permission);
        expect(permissions as readonly string[]).toContain(permission);
        expect(indicatorPermissions as readonly string[]).toContain(permission);
      }
    }
  });

  it('explique chaque version enregistrée, dans les trois langues : un résultat figé garde la sienne', async () => {
    const { rows } = await admin.query<{ key: string }>("SELECT kpi_code || '-v' || version AS key FROM kpi.kpi_version ORDER BY 1");
    const messages = readMessages(root, 'apps/web/messages');
    for (const locale of ['fr', 'ar', 'en'] as const) {
      const { formula, assumption } = messages[locale]['Indicators'] as Record<string, Record<string, unknown>>;
      expect(Object.keys(formula ?? {}).sort(), locale).toEqual(rows.map(({ key }) => key).sort());
      for (const text of Object.values(formula ?? {})) {
        expect(Object.keys(text as object)).toEqual(expect.arrayContaining(['text', 'source', 'numerator', 'excluded', 'missing', 'rounding']));
      }
      const { rows: open } = await admin.query<{ assumption: string }>('SELECT DISTINCT assumption FROM kpi.kpi_version WHERE assumption IS NOT NULL');
      expect(Object.keys(assumption ?? {}).sort()).toEqual(open.map((one) => one.assumption).sort());
    }
  });

  it('met en avant cinq indicateurs au plus par domaine (§16.2)', async () => {
    const { rows } = await admin.query<{ domain: string; count: number }>(
      'SELECT domain, count(*)::integer AS count FROM kpi.kpi_definition WHERE highlighted GROUP BY domain',
    );
    for (const { count } of rows) expect(count).toBeLessThanOrEqual(5);
  });

  it('ses tables n’exigent ni équipement, ni anomalie, ni ordre de travail, et n’en portent pas le nom', async () => {
    const { rows } = await admin.query<{ name: string }>(
      `SELECT table_name || '.' || column_name AS name FROM information_schema.columns WHERE table_schema = 'kpi'`,
    );
    expect(rows.length).toBeGreaterThan(50);
    expect(rows.filter(({ name }) => /asset|vehicle|fleet|defect|downtime|work_order|truck|meter/.test(name))).toEqual([]);
    const { rows: targets } = await admin.query<{ target: string }>(
      `SELECT DISTINCT n.nspname AS target FROM pg_constraint c JOIN pg_class t ON t.oid = c.confrelid
       JOIN pg_namespace n ON n.oid = t.relnamespace WHERE c.contype = 'f' AND c.connamespace = 'kpi'::regnamespace`,
    );
    expect(targets.map(({ target }) => target).sort()).toEqual(['iam', 'kpi', 'org']);
  });

  it('les définitions ne se changent que par une migration', async () => {
    const org = await company();
    for (const query of [
      "UPDATE kpi.kpi_definition SET unit = 'MONEY'",
      "INSERT INTO kpi.kpi_version (kpi_code, version, since) VALUES ('FL-01', 9, now())",
      'DELETE FROM kpi.kpi_version',
    ]) {
      expect(await refusal(() => direct(org, null, query))).toBe('42501');
    }
  });

  it('se lit par chacun ; ce qu’il ne peut pas ouvrir est dit, et la liste des membres va à qui règle', async () => {
    const org = await company();
    const list = (member: Member) => as(org, member, async (t, read) => indicatorsResponse.parse(await listIndicators(t, read.indicators)));
    const all = await list(org.admin);
    expect(all.indicators.map(({ code, readable }) => [code, readable])).toEqual(indicatorCodes.map((code) => [code, true]));
    expect(all).toMatchObject({ canManage: true, members: [{ membershipId: org.admin.id }] });
    const technician = await list(await memberWith(org, 'TECHNICIAN', org.site));
    expect(technician).toMatchObject({ canManage: false, members: [] });
    expect(technician.indicators.filter(({ readable }) => readable).map(({ code }) => code)).toEqual(['FL-01', 'FL-02', 'FL-03', 'FL-04', 'FL-07', 'FL-14', 'FL-15']);
  });
});

describe('cible et responsable', () => {
  const set = (
    org: Company,
    target: string | null,
    responsibleId: MembershipId | null,
    { member = org.admin, code = 'FL-01' }: { member?: Member; code?: IndicatorCode } = {},
  ) =>
    as(org, member, (t, _, write) => setIndicator(t, write.indicators, code, { target, responsibleId }));
  const now = (org: Company, code: IndicatorCode = 'FL-01') => as(org, org.admin, (t) => readDefinition(t, code));

  it('le dernier réglage vaut, les anciens restent, et la valeur se compare dans le bon sens', async () => {
    const org = await company();
    expect(await now(org)).toMatchObject({ target: null, responsible: null, setBy: null });
    const chief = await memberWith(org, 'FLEET_MANAGER');
    await set(org, '95', chief.id);
    await set(org, '97.5', chief.id);
    expect(await now(org)).toMatchObject({ target: '97.5', responsible: { membershipId: chief.id, name: 'Personne fictive' }, setBy: { name: 'Personne fictive', at: expect.any(String) as string } });
    const { rows } = await direct(org, null, 'SELECT count(*)::integer AS count FROM kpi.kpi_setting');
    expect(rows[0]).toEqual({ count: 2 });
    const asset = await truck(org, org.site);
    await stop(org, asset, at(10), at(11));
    const missed = await panel(org, 'FL-01');
    expect(missed).toMatchObject({ target: '97.5', outcome: { value: '96.7', targetReached: false } });
    await set(org, '96.7', null);
    expect(await panel(org, 'FL-01')).toMatchObject({ responsible: null, outcome: { targetReached: true } });
    await set(org, null, null);
    expect(await panel(org, 'FL-01')).toMatchObject({ target: null, outcome: { targetReached: null } });
  });

  it('refuse une cible sans sens, un responsable parti, d’un autre client, et qui n’a pas le droit', async () => {
    const [org, other] = [await company(), await company()];
    expect(await refusal(() => set(org, '1000', null, { code: 'DP-01' }))).toBe('kpi.target_refused');
    // Le taux s'affiche au dixième, arrondi vers le bas : une cible plus fine se dirait manquée alors qu'elle est atteinte.
    for (const target of ['0', '100.1', '99.95']) expect(await refusal(() => set(org, target, null)), target).toBe('kpi.percent_invalid');
    await set(org, '99.90', null);
    const gone = await make.member(org.tenant, { status: 'REVOKED' });
    expect(await refusal(() => set(org, null, gone.id))).toBe('kpi.responsible_left');
    expect(await refusal(() => set(org, null, other.admin.id))).toBe('kpi.responsible_left');
    // Sur un seul site, le droit ne suffit pas : la cible engage tout le client.
    for (const member of [await memberWith(org, 'FLEET_MANAGER'), await memberWith(org, 'TENANT_ADMIN', org.site)]) {
      expect(await refusal(() => set(org, '95', null, { member }))).toBe('refusé');
    }
    await set(org, null, org.admin.id, { code: 'DP-01' }); // un responsable suffit
  });

  it('deux réglages écrits au même moment se suivent : le second attend, et vaut', async () => {
    const org = await company();
    const insert = "INSERT INTO kpi.kpi_setting (tenant_id, kpi_code, target, created_by) VALUES ($1, 'FL-01', $2, $3)";
    const second = await database.connect('nt_app');
    let done = false;
    let waiting: Promise<unknown> = Promise.resolve();
    await inTenant(app, org.tenant, async () => {
      await app.query(insert, [org.tenant, '90', org.admin.id]);
      waiting = inTenant(second, org.tenant, () => second.query(insert, [org.tenant, '95', org.admin.id])).then(() => {
        done = true;
      });
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(done).toBe(false);
    });
    await waiting;
    await second.end();
    expect(await now(org)).toMatchObject({ target: '95' });
  });

  it('un responsable devenu inactif reste nommé, sans son nom', async () => {
    const org = await company();
    const chief = await memberWith(org, 'FLEET_MANAGER');
    await set(org, '95', chief.id);
    await history("UPDATE iam.tenant_membership SET status = 'SUSPENDED' WHERE id = $1", [chief.id]);
    expect(await now(org)).toMatchObject({ responsible: { membershipId: chief.id, name: null } });
  });

  it('la base seule refuse l’accès support, un autre auteur et toute réécriture', async () => {
    const org = await company();
    const other = await memberWith(org, 'TENANT_ADMIN');
    const insert = "INSERT INTO kpi.kpi_setting (tenant_id, kpi_code, target, created_by) VALUES ($1, 'FL-01', 95, $2)";
    expect(await refusal(() => direct(org, org.admin, insert, [org.tenant, org.admin.id], 'SUPPORT'))).toBe('kpi_setting_support');
    expect(await refusal(() => direct(org, org.admin, insert, [org.tenant, other.id]))).toBe('kpi_setting_actor');
    await direct(org, org.admin, insert, [org.tenant, org.admin.id]);
    expect(await refusal(() => direct(org, org.admin, 'UPDATE kpi.kpi_setting SET target = 1'))).toBe('42501');
  });
});

// ————— Chaque chiffre s'ouvre sur ses lignes —————

describe('disponibilité et arrêts (FL-01, FL-02, FL-20)', () => {
  async function park() {
    const org = await company();
    const [broken, slotted, silent, draft, late, away] = [
      await truck(org, org.site),
      await truck(org, org.site),
      await truck(org, org.site),
      await truck(org, org.site, null),
      await truck(org, org.site, at(40)),
      await truck(org, org.otherSite),
    ];
    await stop(org, broken, at(10), at(12));
    await stop(org, slotted, at(20), at(23), at(21)); // un jour planifié, deux jours de débordement
    await stop(org, away, at(5), at(6));
    return { org, broken, slotted, silent, draft, late, away };
  }

  it('chaque valeur est la somme de ses lignes comptées, et égale celle des écrans', async () => {
    const { org, silent, draft, late, away } = await park();
    await as(org, org.admin, async (t, _, write) => {
      const { rows } = await admin.query<{ code: string }>('SELECT internal_code AS code FROM assets.asset WHERE tenant_id = $1', [org.tenant]);
      for (const { code } of rows) {
        await setDowntimeRate(t, write.maintenance, {
          classId: null,
          assetCode: code,
          cost: { amount: '10000.01', currency: 'DZD' },
          validFrom: '2026-01-01',
        });
      }
    });
    const screens = await as(org, org.admin, async (t, read) => {
      const tracked = await listTracking(t, read.assets, { from: at(1), until: at(32) });
      const period = { from: at(1), to: at(32), tracked };
      return { fleet: (await availabilityOf(t, read.maintenance, period)).fleet, costs: (await downtimeCostsOf(t, read.maintenance, period)).total };
    });

    const rate = await panel(org, 'FL-01');
    expect(rate.outcome).toMatchObject({
      status: 'COMPUTED',
      value: screens.fleet.rate,
      numerator: String(screens.fleet.available),
      denominator: String(screens.fleet.tracked),
    });
    const sum = (key: 'quantity' | 'base', { lines }: IndicatorResponse) => sumExact(lines.flatMap((line) => line[key] ?? []));
    expect(sum('quantity', rate)).toBe(String(screens.fleet.available));
    expect(sum('base', rate)).toBe(String(screens.fleet.tracked));
    expect(reasons(rate)).toEqual(['PLANNED', 'TRACKED_TIME', 'TRACKED_TIME', 'TRACKED_TIME', 'UNPLANNED', 'UNPLANNED', 'UNPLANNED']);
    expect(rate).toMatchObject({ gaps: [{ code: 'UNKNOWN_STATE', count: 1 }], counts: { counted: 7, excluded: 3 }, rounding: null });
    const out = await panel(org, 'FL-01', {}, { part: 'excluded' });
    expect(Object.fromEntries(out.lines.map(({ recordId, reason }) => [recordId, reason]))).toEqual({
      [silent.id]: 'UNKNOWN_STATE',
      [draft.id]: 'NOT_ACTIVATED',
      [late.id]: 'OUTSIDE_PERIOD',
    });

    const stopped = await panel(org, 'FL-02');
    expect([valueOf(stopped), sum('quantity', stopped)]).toEqual([String(5 * 24 * hour), String(screens.fleet.unplanned)]);
    expect(reasons(await panel(org, 'FL-02', {}, { part: 'excluded' }))).toContain('PLANNED');

    const cost = await panel(org, 'FL-20');
    expect(valueOf(cost)).toBe(screens.costs.costs[0]?.amount);
    expect(cost).toMatchObject({ currency: 'DZD', currencies: ['DZD'], nature: 'ESTIMATED' });
    expect([valueOf(cost), sum('quantity', cost), cost.rounding]).toEqual(['50000.05', '50000.05', null]);

    // Deux arrêts de huit heures, chacun arrondi au centième : l'écart avec le total se montre, il ne se cache pas.
    await stop(org, away, at(15), at(15, 8));
    await stop(org, away, at(16), at(16, 8));
    const rounded = await panel(org, 'FL-20');
    expect([valueOf(rounded), sum('quantity', rounded), rounded.rounding]).toEqual(['56666.72', '56666.73', '-0.01']);
  });

  it('se calcule pour un lieu avec tout ce qu’il contient, ou pour un équipement', async () => {
    const { org, broken } = await park();
    expect(valueOf(await panel(org, 'FL-02', { node: org.otherSite }))).toBe(String(24 * hour));
    expect(valueOf(await panel(org, 'FL-02', { node: org.entity }))).toBe(String(5 * 24 * hour));
    const one = await panel(org, 'FL-02', { asset: broken.id });
    expect(one).toMatchObject({ subject: { kind: 'ASSET', id: broken.id, label: broken.code }, counts: { counted: 1, excluded: 0 } });
    expect(valueOf(one)).toBe(String(2 * 24 * hour));
    expect(one.lines[0]).toMatchObject({ recordType: 'DOWNTIME', parentId: broken.id, startedAt: at(10).toISOString() });
  });

  it('un transfert ne déplace pas le passé : chaque site garde ses arrêts, l’équipement garde tout son historique', async () => {
    const { org, broken } = await park();
    const [first, last] = [org.site, org.otherSite];
    const before = await Promise.all([first, last].map(async (node) => Number(valueOf(await panel(org, 'FL-02', { node })))));
    const total = valueOf(await panel(org, 'FL-02'));
    // En panne du 10 au 12, reçu le 11 : un jour pour chacun.
    await pastTransfer(admin, { tenant: org.tenant, asset: broken.id, from: first, to: last, by: org.admin.id, arrivedAt: at(11) });
    const after = await Promise.all([first, last].map(async (node) => Number(valueOf(await panel(org, 'FL-02', { node })))));
    expect(after).toEqual([(before[0] ?? 0) - 24 * hour, (before[1] ?? 0) + 24 * hour]);
    expect(valueOf(await panel(org, 'FL-02'))).toBe(total);
    const one = await panel(org, 'FL-02', { asset: broken.id });
    expect(valueOf(one)).toBe(String(2 * 24 * hour));
    expect(one.lines.map(({ quantity }) => quantity)).toEqual([String(24 * hour), String(24 * hour)]); // une ligne par site
    // Qui ne lit que le nouveau site lit tout l'historique de l'équipement, mais ne compte que sa part dans son site.
    const local = await memberWith(org, 'WORKSHOP_MANAGER', last);
    expect(valueOf(await panel(org, 'FL-02', { asset: broken.id }, { member: local }))).toBe(String(2 * 24 * hour));
    expect(valueOf(await panel(org, 'FL-02', {}, { member: local }))).toBe(String(after[1]));
    // Qui ne lit que l'ancien garde sa part, et n'ouvre plus l'équipement.
    const former = await memberWith(org, 'WORKSHOP_MANAGER', first);
    expect(valueOf(await panel(org, 'FL-02', {}, { member: former }))).toBe(String(after[0]));
    await expect(panel(org, 'FL-02', { asset: broken.id }, { member: former })).rejects.toBeInstanceOf(AccessDenied);
  });

  it('une donnée absente n’est jamais zéro, et zéro n’est jamais une donnée absente', async () => {
    const org = await company();
    expect(valueOf(await panel(org, 'FL-01'))).toBe('TRACKED_ASSETS');
    expect(valueOf(await panel(org, 'FL-02'))).toBe('TRACKED_ASSETS');
    expect(valueOf(await panel(org, 'FL-20'))).toBe('TRACKED_ASSETS');
    const asset = await truck(org, org.site);
    expect(valueOf(await panel(org, 'FL-02'))).toBe('TRACKED_ASSETS'); // aucun fait : « inconnu »
    await meter(org, asset, '1000', at(15));
    expect(valueOf(await panel(org, 'FL-02'))).toBe('0');
    expect(valueOf(await panel(org, 'FL-20'))).toBe('0');
    await stop(org, asset, at(20), at(21));
    const uncosted = await panel(org, 'FL-20');
    expect(uncosted).toMatchObject({
      outcome: { status: 'INSUFFICIENT_DATA', missing: 'DAILY_COST' },
      gaps: [{ code: 'NO_DAILY_COST', duration: 24 * hour }],
      counts: { counted: 0, excluded: 1 },
    });
  });

  it('demande les droits de ses données, sur le lieu du sujet', async () => {
    const { org, broken, away } = await park();
    const chief = await memberWith(org, 'FLEET_MANAGER', org.site);
    const technician = await memberWith(org, 'TECHNICIAN', org.site);
    expect(valueOf(await panel(org, 'FL-02', {}, { member: chief }))).toBe(String(4 * 24 * hour));
    expect(await refusal(() => panel(org, 'FL-02', { asset: away.id }, { member: chief }))).toBe('refusé');
    expect(await refusal(() => panel(org, 'FL-02', { node: org.entity }, { member: chief }))).toBe('refusé');
    expect(await refusal(() => panel(org, 'FL-20', { asset: broken.id }, { member: technician }))).toBe('refusé');
    expect(await refusal(() => panel(org, 'FL-20', {}, { member: technician }))).toBe('refusé');
  });

  it('dit les arrêts dont le coût est dans une autre devise, dans chaque devise', async () => {
    const { org, broken, away } = await park();
    await as(org, org.admin, async (t, _, write) => {
      for (const [asset, currency] of [[broken, 'EUR'], [away, 'DZD']] as const) {
        await setDowntimeRate(t, write.maintenance, { classId: null, assetCode: asset.code, cost: { amount: '1000', currency }, validFrom: '2026-01-01' });
      }
    });
    const gap = { code: 'OTHER_COST_CURRENCY', count: 1 };
    const inDinars = await panel(org, 'FL-20');
    expect(inDinars).toMatchObject({ outcome: { value: '1000.00' }, currencies: expect.arrayContaining(['DZD', 'EUR']) as string[] });
    expect(inDinars.gaps).toContainEqual(gap);
    expect(await panel(org, 'FL-20', { currency: 'EUR' })).toMatchObject({ outcome: { value: '2000.00' } });
    // Aucun coût dans cette devise : ce qui est connu ailleurs se dit encore.
    const dollars = await panel(org, 'FL-20', { currency: 'USD' });
    expect(dollars).toMatchObject({ outcome: { missing: 'DAILY_COST' } });
    expect(dollars.gaps).toContainEqual({ ...gap, count: 2 });
  });

  it('un arrêt écrit pendant le calcul n’en contredit pas les lignes', async () => {
    const { org, broken } = await park();
    const writer = { on: true };
    const writes = (async () => {
      for (let number = 0; writer.on; number += 1) {
        await stop(org, broken, new Date(at(13).getTime() + number * 1000), new Date(at(13).getTime() + number * 1000 + 500));
      }
    })();
    try {
      for (let count = 0; count < 15; count += 1) for (const code of ['FL-01', 'FL-02'] as const) expect((await panel(org, code)).rounding).toBeNull();
    } finally {
      writer.on = false;
      await writes;
    }
  });

  it('dit le temps dont le coût ne se lit pas, sans l’appeler « sans coût »', async () => {
    const { org } = await park();
    // Il lit les équipements partout, et leur coût sur un seul site.
    const member = await memberWith(org, 'TECHNICIAN');
    await make.role(org.tenant, member.id, 'FLEET_MANAGER', org.otherSite);
    const read = await panel(org, 'FL-20', {}, { member });
    expect(read.gaps).toEqual(
      expect.arrayContaining([
        { code: 'COST_HIDDEN', duration: 4 * 24 * hour },
        { code: 'NO_DAILY_COST', duration: 24 * hour },
      ]),
    );
    expect(reasons(await panel(org, 'FL-20', {}, { member, part: 'excluded' })).filter((one) => one === 'COST_HIDDEN')).toHaveLength(2);
  });
});

describe('dépenses et coûts (DP-01, FL-08, FL-09)', () => {
  it('le total égale celui de l’écran des coûts et s’ouvre sur les mêmes dépenses que la liste', async () => {
    const org = await company();
    const asset = await truck(org, org.site);
    await expense(org, day(2), '100.10', { assetCode: asset.code });
    await expense(org, day(3), '0.20');
    const wrong = await expense(org, day(4), '999');
    await as(org, org.admin, (t, _, write) => cancelExpense(t, write.assets, wrong as never, 'Saisie deux fois'));
    await expense(org, day(5), '50', { currency: 'EUR' });
    const costs = await as(org, org.admin, (t, read) => readCosts(t, read.assets, { ...october, assetLimit: 10 }));
    const total = await panel(org, 'DP-01');
    expect(valueOf(total)).toBe('100.3');
    expect(valueOf(total)).toBe(costs.currencies.find(({ currency }) => currency === 'DZD')?.amount);
    expect(total).toMatchObject({ currencies: ['DZD', 'EUR'], counts: { counted: 2, excluded: 2 }, gaps: [{ code: 'OTHER_CURRENCY', count: 1 }] });
    const { expenses } = await as(org, org.admin, (t, read) => listExpenses(t, read.assets, { ...october, currency: 'DZD' }, { limit: 10 }));
    expect(total.lines.map(({ recordId }) => recordId)).toEqual(expenses.filter(({ cancelledAt }) => cancelledAt === null).map(({ id }) => id));
    expect(reasons(await panel(org, 'DP-01', {}, { part: 'excluded' }))).toEqual(['CANCELLED', 'OTHER_CURRENCY']);
    expect(valueOf(await panel(org, 'DP-01', { currency: 'EUR' }))).toBe('50');
    expect(valueOf(await panel(org, 'FL-08', { asset: asset.id }))).toBe(costs.currencies.find(({ currency }) => currency === 'DZD')?.assets[0]?.amount);
    expect(await refusal(() => panel(org, 'FL-08'))).toBe('invalid_request'); // un équipement seulement
  });

  it('aucune dépense n’est pas zéro ; les mois vides et les lieux non lus se disent', async () => {
    const org = await company();
    expect(await panel(org, 'DP-01')).toMatchObject({
      outcome: { status: 'INSUFFICIENT_DATA', missing: 'EXPENSES' },
      gaps: [{ code: 'MONTHS_WITHOUT_EXPENSE', count: 1 }],
    });
    await expense(org, day(2), '10');
    const chief = await memberWith(org, 'FLEET_MANAGER', org.otherSite);
    expect((await panel(org, 'DP-01', {}, { member: chief })).gaps).toContainEqual({ code: 'READABLE_PLACES_ONLY' });
    expect((await panel(org, 'DP-01', { days: { from: '2026-09-15', to: day(31) } })).gaps).toEqual([{ code: 'MONTHS_WITHOUT_EXPENSE', count: 1 }]);
  });

  it('le coût par km s’ouvre sur ses dépenses et sur ses deux compteurs, et égale l’écran', async () => {
    const org = await company();
    const asset = await truck(org, org.site);
    await meter(org, asset, '1000', at(5, 8));
    await meter(org, asset, '4000', at(25, 8));
    await expense(org, day(3), '500', { assetCode: asset.code });
    await expense(org, day(10), '90000', { assetCode: asset.code });
    await expense(org, day(28), '700', { assetCode: asset.code });
    const screen = await as(org, org.admin, (t, read) => readCosts(t, read.assets, { ...october, assetLimit: 10 }));
    const cost = await panel(org, 'FL-09', { asset: asset.id });
    expect(cost).toMatchObject({ unit: 'MONEY_PER_USE', currency: 'DZD', meter: 'KM', outcome: { value: '30', numerator: '90000', denominator: '3000' } });
    expect(screen.currencies[0]?.assets[0]?.perUse.find(({ kind }) => kind === 'KM')?.result).toEqual({ status: 'COMPUTED', usage: '3000', cost: '30' });
    expect(cost.lines.map(({ reason, day: on, quantity, base }) => [reason, on, quantity, base])).toEqual([
      ['LAST_METER', day(25), null, '4000'],
      ['FIRST_METER', day(5), null, '-1000'],
      ['SPENT', day(10), '90000', null],
    ]);
    expect(reasons(await panel(org, 'FL-09', { asset: asset.id }, { part: 'excluded' }))).toEqual(['AFTER_LAST_METER', 'BEFORE_FIRST_METER']);
    // Aucun compteur en heures : rien n'est compté, et ce qui manque est nommé.
    expect(await panel(org, 'FL-09', { asset: asset.id, meter: 'HOURS' })).toMatchObject({
      outcome: { missing: 'TWO_READINGS' },
      counts: { counted: 0, excluded: 3 },
    });
  });

  it('sans compteur choisi, le coût d’usage suit celui de l’équipement : les heures d’un engin, jamais des km supposés', async () => {
    const org = await company();
    const [engine, bare] = [await truck(org, org.site), await truck(org, org.site)];
    await meter(org, engine, '100', at(5, 8), 'HOURS');
    await meter(org, engine, '300', at(25, 8), 'HOURS');
    await expense(org, day(10), '90000', { assetCode: engine.code });
    expect(await panel(org, 'FL-09', { asset: engine.id })).toMatchObject({ meter: 'HOURS', outcome: { value: '450', denominator: '200' } });
    await meter(org, engine, '10', at(6, 8));
    expect(await panel(org, 'FL-09', { asset: engine.id })).toMatchObject({ meter: 'KM' });
    expect(await panel(org, 'FL-09', { asset: engine.id, meter: 'HOURS' })).toMatchObject({ meter: 'HOURS' });
    // Aucun compteur : l'unité n'est pas supposée.
    expect(await panel(org, 'FL-09', { asset: bare.id })).toMatchObject({ meter: null, outcome: { missing: 'TWO_READINGS' } });
  });

  it('deux compteurs qui se contredisent n’annoncent aucun coût ; un compteur écarté et une dépense absente se disent', async () => {
    const org = await company();
    const [torn, idle] = [await truck(org, org.site), await truck(org, org.site)];
    await meter(org, torn, '5000', at(5, 8));
    await meter(org, torn, '4000', at(25, 8)); // le compteur recule
    const odd = await expense(org, day(10), '90000', { assetCode: torn.code });
    await history("UPDATE assets.expense SET km_value = 1, km_issue = 'DECREASE' WHERE id = $1", [odd]);
    const contradicted = await panel(org, 'FL-09', { asset: torn.id }, { part: 'excluded' });
    expect(contradicted).toMatchObject({ outcome: { missing: 'CONSISTENT_READINGS' }, counts: { counted: 0, excluded: 3 } });
    expect(contradicted.gaps).toContainEqual({ code: 'SET_ASIDE_METERS', count: 1 });
    expect(reasons(contradicted)).toEqual(['NO_USAGE', 'NO_USAGE', 'NO_USAGE']);
    // Les deux compteurs sont bons : c'est la dépense qui manque, pas l'usage.
    await meter(org, idle, '1000', at(5, 8));
    await meter(org, idle, '2000', at(25, 8));
    const unspent = await panel(org, 'FL-09', { asset: idle.id }, { part: 'excluded' });
    expect(unspent).toMatchObject({ outcome: { missing: 'EXPENSES' } });
    expect(reasons(unspent)).toEqual(['NO_EXPENSE', 'NO_EXPENSE']);
  });

  it('un libellé de ligne ne nomme jamais un fournisseur', async () => {
    const org = await company();
    await expense(org, day(2), '10', { supplier: 'Personne Fournisseuse' });
    expect(JSON.stringify(await panel(org, 'DP-01'))).not.toContain('Fournisseuse');
  });
});

// ————— Sans équipement : un contrat, et un résultat figé dans un dossier —————

describe('résultat figé, cité par un dossier ouvert sur un contrat', () => {
  async function onContract() {
    const org = await company();
    const contractId = await contractOf(org);
    await expense(org, day(2), '100', { contractCode: 'CT-1' });
    const second = await expense(org, day(3), '50.5', { contractCode: 'CT-1' });
    await expense(org, day(4), '7'); // hors du contrat
    const caseId = await openOn(org, contractId);
    return { org, contractId, second, caseId };
  }

  it('garde sa valeur et ses lignes quand les données changent ensuite', async () => {
    const { org, contractId, second, caseId } = await onContract();
    const live = await panel(org, 'DP-01', { contract: contractId });
    expect(live).toMatchObject({ subject: { kind: 'CONTRACT', label: 'CT-1' }, outcome: { value: '150.5' }, counts: { counted: 2, excluded: 0 } });
    const id = await cite(org, caseId, 'DP-01');
    await as(org, org.admin, (t, _, write) => cancelExpense(t, write.assets, second as never, 'Erreur'));
    expect(valueOf(await panel(org, 'DP-01', { contract: contractId }))).toBe('100');
    const kept = await frozen(org, id);
    expect(kept).toMatchObject({
      code: 'DP-01',
      version: 1,
      subject: { kind: 'CONTRACT', label: 'CT-1' },
      period: { firstDay: october.from, lastDay: october.to },
      outcome: { status: 'COMPUTED', value: '150.5' },
      counts: { counted: 2, excluded: 0 },
      frozen: { id, computedBy: 'Personne fictive' },
      rounding: null,
    });
    expect(kept.lines).toEqual(live.lines);
  });

  it('garde sa cible du jour et ce qu’il ne voyait pas, sans nommer de responsable', async () => {
    const org = await company();
    const [asset, silent] = [await truck(org, org.site), await truck(org, org.site)];
    expect(silent.id).not.toBe(asset.id);
    await stop(org, asset, at(10), at(11));
    const set = (target: string) =>
      as(org, org.admin, (t, _, write) => setIndicator(t, write.indicators, 'FL-01', { target, responsibleId: org.admin.id }));
    await set('90');
    const live = await panel(org, 'FL-01', { node: org.site });
    expect(live.gaps).toEqual([{ code: 'UNKNOWN_STATE', count: 1, duration: 31 * 24 * hour }]);
    const id = await as(org, org.admin, async (t, read, write) => {
      const { checked } = await computeIndicator(t, read, 'FL-01', { ...choice, node: org.site });
      return freezeReading(t, write.indicators, checked, { entityId: null, nodeId: org.site });
    });
    await set('99');
    expect(await panel(org, 'FL-01', { node: org.site })).toMatchObject({ target: '99', outcome: { targetReached: false } });
    expect(await frozen(org, id)).toMatchObject({ target: '90', outcome: { targetReached: true }, gaps: live.gaps, responsible: null });
  });

  it('suit le lieu du sujet : déplacé, le contrat se ferme à l’ancien site et s’ouvre au nouveau', async () => {
    const org = await company();
    const contractId = await contractOf(org);
    const id = await cite(org, await openOn(org, contractId), 'DP-01'); // aucune ligne : seul le lieu du contrat compte
    const [before, after] = [await memberWith(org, 'FLEET_MANAGER', org.site), await memberWith(org, 'FLEET_MANAGER', org.otherSite)];
    const asked = async () => [await refusal(() => frozen(org, id, before)), await refusal(() => frozen(org, id, after))];
    expect(await asked()).toEqual(['accepté', 'refusé']);
    await history('UPDATE org.operational_entity SET org_node_id = $2 WHERE id = (SELECT entity_id FROM commercial.contract WHERE id = $1)', [contractId, org.otherSite]);
    expect(await asked()).toEqual(['refusé', 'accepté']);
  });

  it('ne se fige que par qui lit ses données à ce lieu', async () => {
    const { org, contractId } = await onContract();
    const { rows } = await admin.query<{ entity_id: string }>('SELECT entity_id FROM commercial.contract WHERE id = $1', [contractId]);
    const checked = await as(org, org.admin, async (t, read) => (await computeIndicator(t, read, 'DP-01', { ...choice, contract: contractId })).checked);
    const workshop = await memberWith(org, 'WORKSHOP_MANAGER');
    const freeze = (member: Member) =>
      refusal(() => as(org, member, (t, _, write) => freezeReading(t, write.indicators, checked, { entityId: rows[0]?.entity_id as never, nodeId: org.site })));
    expect(await freeze(workshop)).toBe('refusé');
    expect(await freeze(org.admin)).toBe('accepté');
  });

  it('l’empreinte change dès qu’un seul champ d’une ligne change', async () => {
    const { org, caseId } = await onContract();
    const id = await cite(org, caseId, 'DP-01');
    const hash = async () =>
      (await admin.query<{ hash: string }>("SELECT kpi.result_facts(r) ->> 'linesHash' AS hash FROM kpi.kpi_result r WHERE r.id = $1", [id])).rows[0]?.hash;
    const { rows: columns } = await admin.query<{ name: string; type: string }>(
      `SELECT column_name AS name, data_type AS type FROM information_schema.columns
       WHERE table_schema = 'kpi' AND table_name = 'kpi_input_link' AND column_name NOT IN ('id', 'tenant_id', 'result_id')`,
    );
    const other: Record<string, string> = {
      boolean: 'false', text: "'AUTRE'", uuid: 'uuidv7()', integer: '9', numeric: '12345', date: "'2026-01-01'", 'timestamp with time zone': "'2026-01-01'",
    };
    // Une valeur qu'une contrainte de la table accepte.
    const accepted: Record<string, string> = { unit: "'DURATION', currency = NULL", currency: "'EUR'", origin: "'IMPORT'" };
    expect(columns).toHaveLength(17);
    const kept = await hash();
    for (const { name, type } of columns) {
      await admin.query('BEGIN');
      await admin.query('SET LOCAL session_replication_role = replica');
      await admin.query(`UPDATE kpi.kpi_input_link SET ${name} = ${accepted[name] ?? other[type] ?? 'NULL'} WHERE result_id = $1 AND position = 1`, [id]);
      const changed = await hash();
      await admin.query('ROLLBACK');
      expect(changed, name).not.toBe(kept);
    }
    expect(await hash()).toBe(kept);
  });

  it('entre dans le dossier avec l’empreinte de ses lignes, et dans les données de la décision', async () => {
    const { org, caseId } = await onContract();
    const id = await cite(org, caseId, 'DP-01');
    const found = await as(org, org.admin, (t, read) => readCase(t, read.decisions, caseId));
    expect(found.evidence.at(-1)).toMatchObject({ kind: 'INDICATOR', resultId: id, corroborated: false });
    const { rows } = await direct(
      org,
      null,
      `SELECT i.snapshot, decision.case_inputs(i.tenant_id, i.case_id) AS inputs, kpi.result_facts(r) = i.snapshot AS same
       FROM decision.case_item i JOIN kpi.kpi_result r ON r.id = i.kpi_result_id WHERE i.case_id = $1`,
      [caseId],
    );
    expect(rows[0]).toMatchObject({
      same: true,
      snapshot: { code: 'DP-01', version: 1, until: '2026-10-31T23:00:00.000Z', orgNodeId: null, entityId: expect.any(String) as string, value: '150.5', unit: 'MONEY', currency: 'DZD', lineCount: 2, linesHash: expect.stringMatching(/^[0-9a-f]{64}$/) as string },
      inputs: { format: 'case_inputs/7', versions: { rules: [], models: [], calculations: [{ id: 'DP-01', version: 1 }] } },
    });
  });

  it('se masque à qui instruit le dossier sans lire les données du chiffre', async () => {
    const { org, contractId, caseId } = await onContract();
    const id = await cite(org, caseId, 'DP-01');
    const summaries = (member: Member) => as(org, member, (t, read) => readSummaries(t, read.indicators, [id]));
    expect((await summaries(org.admin)).get(id)).toMatchObject({ outcome: { value: '150.5' } });
    const workshop = await memberWith(org, 'WORKSHOP_MANAGER');
    expect((await summaries(workshop)).size).toBe(0);
    expect(await refusal(() => frozen(org, id, workshop))).toBe('refusé');
    // Une seule ligne d'un lieu fermé suffit : la valeur en dirait le contenu.
    await expense(org, day(6), '1000', { contractCode: 'CT-1', nodeId: org.otherSite });
    const wide = await cite(org, caseId, 'DP-01');
    const chief = await memberWith(org, 'FLEET_MANAGER', org.site);
    expect(await refusal(() => frozen(org, id, chief))).toBe('accepté');
    expect(await refusal(() => frozen(org, wide, chief))).toBe('refusé');
    expect(valueOf(await panel(org, 'DP-01', { contract: contractId }, { member: chief }))).toBe('150.5');
  });

  it('fige aussi un calcul impossible : ce qui manque est une preuve', async () => {
    const org = await company();
    const caseId = await openOn(org, await contractOf(org));
    const id = await cite(org, caseId, 'DP-01');
    expect(await frozen(org, id)).toMatchObject({ outcome: { status: 'INSUFFICIENT_DATA', missing: 'EXPENSES' }, counts: { counted: 0, excluded: 0 } });
  });

  it('un autre client ne le voit pas', async () => {
    const { org, caseId } = await onContract();
    const id = await cite(org, caseId, 'DP-01');
    const other = await company();
    expect(await refusal(() => frozen(other, id))).toBe('refusé');
  });
});

describe('ce que la base refuse seule', () => {
  const columns = `tenant_id, kpi_code, kpi_version, entity_id, org_node_id, first_day, last_day, period_from, period_to, currency,
    status, missing, value, numerator, denominator, gaps, line_count, computed_by`;
  const values = (org: Company, more: Record<string, unknown> = {}) => {
    const row: Record<string, unknown> = {
      tenant_id: org.tenant,
      kpi_code: 'DP-01',
      kpi_version: 1,
      entity_id: null,
      org_node_id: org.site,
      first_day: october.from,
      last_day: october.to,
      period_from: at(1),
      period_to: at(32),
      currency: 'DZD',
      status: 'COMPUTED',
      missing: null,
      value: '10',
      numerator: '10',
      denominator: null,
      gaps: '[]',
      line_count: 0,
      computed_by: org.admin.id,
      ...more,
    };
    return columns.split(',').map((name) => row[name.trim()]);
  };
  const places = Array.from({ length: 18 }, (_, index) => `$${String(index + 1)}`).join(', ');
  const insert = `INSERT INTO kpi.kpi_result (${columns}) VALUES (${places})`;
  const result = (org: Company, more: Record<string, unknown> = {}, member: Member | null = org.admin, kind = 'MEMBER') =>
    refusal(() => direct(org, member, insert, values(org, more), kind));

  it('un résultat sans sujet, sans raison, futur, d’une version dépassée ou d’un autre auteur', async () => {
    const org = await company();
    const other = await memberWith(org, 'TENANT_ADMIN');
    expect(await result(org)).toBe('accepté');
    expect(await result(org, { org_node_id: null })).toBe('kpi_result_subject');
    expect(await result(org, { value: null })).toBe('kpi_result_outcome');
    expect(await result(org, { missing: 'EXPENSES' })).toBe('kpi_result_outcome');
    expect(await result(org, { status: 'INSUFFICIENT_DATA', value: null, numerator: null })).toBe('kpi_result_outcome');
    expect(await result(org, { status: 'INSUFFICIENT_DATA', value: null, numerator: null, denominator: '0', missing: 'EXPENSES' })).toBe('kpi_result_outcome');
    expect(await result(org, { period_to: new Date(Date.now() + hour) })).toBe('kpi_result_future');
    expect(await result(org, { first_day: '2026-11-01' })).toBe('kpi_result_period');
    expect(await result(org, { kpi_code: 'FL-01', kpi_version: 1 })).toBe('kpi_result_current_version');
    expect(await result(org, { computed_by: other.id })).toBe('kpi_result_actor');
    expect(await result(org, {}, org.admin, 'SUPPORT')).toBe('kpi_result_support');
  });

  it('un résultat dont une ligne manque, s’ajoute ou se réécrit', async () => {
    const org = await company();
    expect(await result(org, { line_count: 1 })).toBe('kpi_result_lines');
    const line = `INSERT INTO kpi.kpi_input_link (tenant_id, result_id, position, counted, reason, record_type, label, org_node_id, place, quantity, unit, currency)
      VALUES ($1, $2, $3, true, 'SPENT', 'EXPENSE', 'Gasoil', $4, 'Site', 10, 'MONEY', 'DZD')`;
    const id = await inTenant(app, org.tenant, async () => {
      const { rows } = await app.query<{ id: string }>(`${insert} RETURNING id`, values(org, { line_count: 1 }));
      await app.query(line, [org.tenant, rows[0]?.id, 1, org.site]);
      return rows[0]?.id;
    });
    expect(await refusal(() => direct(org, org.admin, line, [org.tenant, id, 2, org.site]))).toBe('kpi_input_link_extra');
    expect(await refusal(() => direct(org, org.admin, line, [org.tenant, id, 1, org.site]))).toBe('kpi_input_link_position_key');
    // Une quantité dit son unité, et un montant sa devise.
    for (const [quantity, unit, currency] of [['10', null, null], [null, 'DURATION', null], ['10', 'MONEY', null], ['10', 'DURATION', 'DZD']]) {
      const odd = `INSERT INTO kpi.kpi_input_link (tenant_id, result_id, position, counted, reason, record_type, label, org_node_id, place, quantity, unit, currency)
        VALUES ($1, $2, 1, true, 'SPENT', 'EXPENSE', 'Gasoil', $3, 'Site', $4, $5, $6)`;
      expect(await refusal(() => direct(org, org.admin, odd, [org.tenant, id, org.site, quantity, unit, currency]))).toBe('kpi_input_link_quantity');
    }
    const owner = await database.connect('nt_owner');
    for (const table of ['kpi_setting', 'kpi_result', 'kpi_input_link']) {
      if (table === 'kpi_setting') {
        await direct(org, null, "INSERT INTO kpi.kpi_setting (tenant_id, kpi_code, created_by) VALUES ($1, 'FL-01', $2)", [org.tenant, org.admin.id]);
      }
      for (const query of [`UPDATE kpi.${table} SET tenant_id = tenant_id`, `DELETE FROM kpi.${table}`]) {
        expect(await refusal(() => inTenant(owner, org.tenant, () => owner.query(query)))).toBe('append_only');
      }
      expect(await refusal(() => admin.query(`TRUNCATE kpi.${table} CASCADE`))).toBe('append_only');
    }
  });

  it('une preuve sur un autre sujet, d’un autre auteur, incomplète, ou citée deux fois', async () => {
    const org = await company();
    const caseId = await openOn(org, await contractOf(org));
    const second = await contractOf(org, 'CT-2');
    const other = await memberWith(org, 'TENANT_ADMIN');
    const { rows: entities } = await admin.query<{ id: string; entity_id: string }>(
      'SELECT id, entity_id FROM commercial.contract WHERE tenant_id = $1 ORDER BY code',
      [org.tenant],
    );
    const [mine, theirs] = [entities[0]?.entity_id, entities.find(({ id }) => id === second)?.entity_id];
    const item = `INSERT INTO decision.case_item (tenant_id, case_id, kind, kpi_result_id, added_by) VALUES ($1, $2, 'INDICATOR', $3, $4)`;
    const attempt = (more: Record<string, unknown>, member = org.admin) =>
      refusal(() =>
        inTenant(app, org.tenant, async () => {
          const { rows } = await app.query<{ id: string }>(`${insert} RETURNING id`, values(org, { org_node_id: null, ...more }));
          await app.query(item, [org.tenant, caseId, rows[0]?.id, member.id]);
        }),
      );
    expect(await attempt({ entity_id: mine })).toBe('accepté');
    expect(await attempt({ entity_id: theirs })).toBe('case_item_indicator_subject');
    expect(await attempt({ org_node_id: org.site })).toBe('case_item_indicator_subject');
    expect(await attempt({ entity_id: mine }, other)).toBe('case_item_indicator_author');
    expect(await attempt({ entity_id: mine, line_count: 1 })).toBe('case_item_indicator_lines');
    const { rows } = await direct(org, null, 'SELECT kpi_result_id AS id FROM decision.case_item WHERE kpi_result_id IS NOT NULL');
    expect(await refusal(() => direct(org, org.admin, item, [org.tenant, caseId, rows[0]?.['id'], org.admin.id]))).toBe('case_item_kpi_result_key');
    expect(
      await refusal(() => direct(org, org.admin, "INSERT INTO decision.case_item (tenant_id, case_id, kind, added_by) VALUES ($1, $2, 'INDICATOR', $3)", [org.tenant, caseId, org.admin.id])),
    ).toBe('case_item_one_source');
  });
});

describe('ce que le registre refuse d’un module', () => {
  it('une autre version, une somme fausse, deux devises ou des lignes comptées sans valeur', async () => {
    const org = await company();
    await expense(org, day(2), '10');
    await as(org, org.admin, async (t, read) => {
      const { checked } = await computeIndicator(t, read, 'DP-01', choice);
      const { definition, question, reading } = checked;
      const withReading = (more: Partial<IndicatorReading>) => refusal(() => Promise.resolve().then(() => checkReading(definition, question, { ...reading, ...more })));
      const [line] = reading.lines;
      if (!line) throw new Error('ligne absente');
      expect(await withReading({})).toBe('accepté');
      expect(await withReading({ formula: { id: 'DP-01', version: 2 } })).toContain('registre en version 1');
      expect(await withReading({ outcome: { status: 'INSUFFICIENT_DATA', missing: 'EXPENSES' } })).toContain('sans valeur');
      expect(await withReading({ outcome: { status: 'COMPUTED', value: '1', numerator: '10', denominator: '3' } })).toContain('dénominateur');
      expect(await withReading({ lines: [{ ...line, quantity: { value: '10', unit: 'MONEY', currency: 'EUR' } }] })).toContain('deux devises');
      expect(await withReading({ lines: [{ ...line, quantity: { value: '10', unit: 'DURATION' } }] })).toContain('deux unités');
      // Une dépense manquante ne passe pas pour un arrondi ; un montant estimé n'en a qu'un demi-centime par ligne.
      const short = (value: string) => ({ ...reading, lines: [{ ...line, quantity: { value, unit: 'MONEY' as const, currency: 'DZD' } }] });
      const check = (nature: 'CALCULATED' | 'ESTIMATED', value: string) =>
        refusal(() => Promise.resolve().then(() => checkReading({ ...definition, nature }, question, short(value))));
      expect(await check('CALCULATED', '9.99')).toContain('numérateur');
      expect(await check('ESTIMATED', '9.99')).toBe('accepté');
      expect(await check('ESTIMATED', '9.98')).toContain('numérateur');
      const availability = { ...definition, code: 'DP-01' as const, unit: 'DURATION' as const };
      const wrongSum = { ...reading, lines: [{ ...line, quantity: { value: '9', unit: 'DURATION' as const } }] };
      expect(await refusal(() => Promise.resolve().then(() => checkReading(availability, question, wrongSum)))).toContain('numérateur');
      const many = { ...reading, lines: Array.from({ length: 50_001 }, () => line) };
      expect(await refusal(() => Promise.resolve().then(() => checkReading(definition, question, many)))).toBe('kpi.too_many_lines');
    });
  });
});
