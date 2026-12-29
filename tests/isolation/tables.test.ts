// Chaque table d'un client, à deux clients ; puis les règles que la base tient seule.
import { randomBytes, randomUUID } from 'node:crypto';
import type { OrgNodeType } from '@nexttransit/database';
import type { MembershipId, OrgNodeId, TenantId } from '@nexttransit/domain';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startProductDatabase, type ProductDatabase } from './database.ts';
import { fixture, insert, insertTenant } from './fixture.ts';
import { race } from './race.ts';
import { inTenant, tenantLeaks, type Operation, type TenantTableCase } from './two-tenants.ts';

let database: ProductDatabase;
let owner: pg.Client;
let app: pg.Client;
let make: ReturnType<typeof fixture>;
/** Prépare des entités pendant qu'une transaction de `owner` est ouverte. */
let maker: pg.Client;
/** Superutilisateur : pour dater une ligne que la base refuse de réécrire. */
let admin: pg.Client;

beforeAll(async () => {
  database = await startProductDatabase();
  owner = await database.connect('nt_owner');
  app = await database.connect('nt_app');
  // Sa propre connexion : un essai prépare des lignes pendant qu'une transaction de `owner` est ouverte.
  make = fixture(await database.connect('nt_owner'));
  maker = await database.connect('nt_owner');
  admin = await database.connect();
});
afterAll(async () => {
  await (database as ProductDatabase | undefined)?.stop();
});

type Row = Record<string, unknown>;
const inOneHour = () => new Date(Date.now() + 3_600_000);

/** Code d'erreur et règle de PostgreSQL, ou « accepté ». */
async function verdict(work: () => Promise<unknown>): Promise<string> {
  try {
    await work();
    return 'accepté';
  } catch (error) {
    if (!(error instanceof pg.DatabaseError)) throw error;
    return [error.code, error.constraint].filter(Boolean).join(' ');
  }
}
const asApp = (tenant: TenantId, sql: string, values: unknown[]) =>
  verdict(() => inTenant(app, tenant, () => app.query(sql, values)));

describe('aucune fuite entre deux clients', () => {
  const newNode = (tenant: string) => make.node(tenant as TenantId, 'LEGAL_ENTITY').then(({ id }) => id);
  const newMember = (tenant: string) => make.member(tenant as TenantId).then(({ id }) => id);
  const newCategory = (tenant: string) =>
    inTenant(maker, tenant, () =>
      insert(maker, 'assets.expense_category', { tenant_id: tenant, nature: 'FUEL', name: `Poste ${randomUUID()}` }),
    );
  /** Le client permet de nommer des personnes, sous une formalité fictive. */
  const allowPeople = async (tenant: string) => {
    const author = await newMember(tenant);
    await inTenant(maker, tenant, () =>
      insert(maker, 'org.person_policy', { tenant_id: tenant, people_allowed: true, legal_reference: 'Formalité fictive', created_by: author }),
    );
  };
  const newPerson = async (tenant: string) => {
    await allowPeople(tenant);
    return inTenant(maker, tenant, () => insert(maker, 'org.person', { tenant_id: tenant, display_name: 'Personne fictive', kind: 'DRIVER' }));
  };
  const newDocumentType = async (tenant: string) => {
    const author = await newMember(tenant);
    return inTenant(maker, tenant, () =>
      insert(maker, 'assets.document_type', { tenant_id: tenant, nature: 'OTHER', name: `Document ${randomUUID()}`, created_by: author }),
    );
  };
  const newAsset = (tenant: string) => make.asset(tenant as TenantId).then(({ id }) => id);
  /** Un boîtier du client, déclaré fictif, dont la réception d'essai est ouverte. */
  const newDevice = async (tenant: string) => {
    const signed = { changed_by: 'Exploitant fictif', reason: 'Essai' };
    await insert(maker, 'telemetry.platform_setting', { flespi_mode: 'TEST_ONLY', ...signed });
    return inTenant(maker, tenant, async () => {
      await insert(maker, 'telemetry.tenant_setting', { tenant_id: tenant, fictitious: true, flespi_mode: 'TEST_ONLY', ...signed });
      return insert(maker, 'telemetry.device', { tenant_id: tenant, ident: randomUUID(), assigned_by: 'Exploitant fictif', proof: 'Essai' });
    });
  };
  /** Une seconde entière, juste après l'attribution. */
  const measuredNow = () => new Date(Math.ceil(Date.now() / 1000) * 1000);
  const siteOf = async (tenant: string, asset: string) => {
    const { rows } = await inTenant(maker, tenant, () =>
      maker.query<{ site: string }>(
        `SELECT e.org_node_id AS site FROM assets.asset a JOIN org.operational_entity e ON e.id = a.entity_id WHERE a.id = $1`,
        [asset],
      ),
    );
    return rows[0]?.site;
  };
  const reportedDefectIn = async (tenant: string, given?: string) => {
    const asset = given ?? (await newAsset(tenant));
    const author = await newMember(tenant);
    const seen = { reported_severity: 'HIGH', severity: 'HIGH', description: 'Anomalie fictive', observed_at: new Date(Date.now() - 3_600_000) };
    const id = await inTenant(maker, tenant, () =>
      insert(maker, 'maintenance.defect', { tenant_id: tenant, asset_id: asset, ...seen, reported_by: author }),
    );
    return { id, asset, author };
  };
  const newContractEntity = async (tenant: string) => {
    const node = await newNode(tenant);
    return inTenant(maker, tenant, () =>
      insert(maker, 'org.operational_entity', { tenant_id: tenant, entity_type: 'CONTRACT', org_node_id: node, label: 'Contrat' }),
    );
  };
  /** Un résultat figé sans ligne, faute de données. */
  const indicatorResult = (author: string, more: Row): Row => ({
    kpi_code: 'DP-01',
    kpi_version: 1,
    first_day: '2026-10-01',
    last_day: '2026-10-31',
    period_from: new Date('2026-09-30T23:00:00Z'),
    period_to: new Date('2026-10-31T23:00:00Z'),
    status: 'INSUFFICIENT_DATA',
    missing: 'EXPENSES',
    gaps: '[]',
    line_count: 0,
    computed_by: author,
    ...more,
  });
  const newEntity = async (tenant: string) => {
    const node = await newNode(tenant);
    return inTenant(maker, tenant, () =>
      insert(maker, 'org.operational_entity', {
        tenant_id: tenant,
        entity_type: 'VEHICLE',
        org_node_id: node,
        label: 'Entité fictive',
      }),
    );
  };

  /** Un ordre de travail du client, amené sans acteur jusqu'à l'état demandé, par sa propre connexion. */
  const stages = ['PROPOSED', 'APPROVED', 'IN_PROGRESS', 'TO_VERIFY'] as const;
  const workOrderIn = async (tenant: string, stage: (typeof stages)[number]) => {
    const asset = (await make.asset(tenant as TenantId)).id;
    const author = await newMember(tenant);
    return inTenant(maker, tenant, async () => {
      const id = await insert(maker, 'maintenance.work_order', {
        tenant_id: tenant,
        asset_id: asset,
        kind: 'CORRECTIVE',
        description: 'Ordre fictif',
        proposed_by: author,
      });
      const to = (status: string) =>
        maker.query('UPDATE maintenance.work_order SET status = $2, status_by = $3 WHERE id = $1', [id, status, author]);
      if (stages.indexOf(stage) >= 1) await to('APPROVED');
      if (stages.indexOf(stage) >= 2) await to('IN_PROGRESS');
      if (stage === 'TO_VERIFY') {
        const entry = { tenant_id: tenant, work_order_id: id, recorded_by: author };
        await insert(maker, 'maintenance.labour_entry', {
          ...entry,
          started_at: new Date(Date.now() - 7_200_000),
          ended_at: new Date(Date.now() - 3_600_000),
        });
        await insert(maker, 'maintenance.repair_finding', { ...entry, cause: 'Cause fictive', causal_confidence: 'POSSIBLE' });
        await maker.query("UPDATE maintenance.work_order SET no_parts_reason = 'Aucune', no_parts_by = $2 WHERE id = $1", [
          id,
          author,
        ]);
        await to('TO_VERIFY');
      }
      return id;
    });
  };

  /** Un plan d'entretien pour un actif neuf ; `on` : pour cet actif. */
  const servicePlanIn = async (tenant: string, on?: string) => {
    const asset = on ?? (await make.asset(tenant as TenantId)).id;
    const author = await newMember(tenant);
    const id = await inTenant(maker, tenant, () =>
      insert(maker, 'maintenance.service_plan', {
        tenant_id: tenant,
        asset_id: asset,
        name: `Plan ${randomUUID()}`,
        work: 'Vidange fictive',
        created_by: author,
        changed_by: author,
      }),
    );
    return { id, asset, author };
  };
  /** Un point de mesure pour la classe d'un actif neuf ; `on` : pour la classe de cet actif. */
  const measurementPointIn = async (tenant: string) => {
    const asset = await make.asset(tenant as TenantId);
    const author = await newMember(tenant);
    const id = await inTenant(maker, tenant, () =>
      insert(maker, 'maintenance.measurement_point', {
        tenant_id: tenant,
        class_id: asset.classId,
        name: `Point ${randomUUID()}`,
        method: 'Cale fictive',
        unit_code: 'MILLIMETRE',
        created_by: author,
      }),
    );
    return { id, asset: asset.id, author };
  };
  const inspectionIn = (client: pg.Client, tenant: string, asset: string, author: string) =>
    insert(client, 'maintenance.inspection', { tenant_id: tenant, asset_id: asset, inspected_at: new Date(Date.now() - 3_600_000), recorded_by: author });

  /** Un ordre préventif proposé, pour cet actif. */
  const preventiveOrder = async (tenant: string, asset: string) => {
    const author = await newMember(tenant);
    return inTenant(maker, tenant, () =>
      insert(maker, 'maintenance.work_order', {
        tenant_id: tenant,
        asset_id: asset,
        kind: 'PREVENTIVE',
        description: 'Entretien fictif',
        proposed_by: author,
      }),
    );
  };

  /** Une anomalie triée du client, sur un actif neuf ; elle peut porter un dossier. */
  const triagedDefectIn = async (tenant: string) => {
    const asset = (await make.asset(tenant as TenantId)).id;
    const author = await newMember(tenant);
    return inTenant(maker, tenant, async () => {
      const id = await insert(maker, 'maintenance.defect', {
        tenant_id: tenant,
        asset_id: asset,
        reported_severity: 'HIGH',
        severity: 'HIGH',
        description: 'Anomalie fictive',
        observed_at: new Date(Date.now() - 3_600_000),
        reported_by: author,
      });
      await maker.query("UPDATE maintenance.defect SET status = 'TRIAGED', triaged_by = $2 WHERE id = $1", [id, author]);
      return { id, asset, author };
    });
  };

  /** Un dossier du client, ouvert ou soumis, avec ses deux options. */
  const caseIn = async (tenant: string, prepared: boolean) => {
    const { id: defect, asset, author } = await triagedDefectIn(tenant);
    return inTenant(maker, tenant, async () => {
      const id = await insert(maker, 'decision.control_case', {
        tenant_id: tenant,
        asset_id: asset,
        origin_defect_id: defect,
        question: 'Question fictive',
        due_at: inOneHour(),
        opened_by: author,
      });
      const option = (kind: string) =>
        insert(maker, 'decision.decision_option', {
          tenant_id: tenant,
          case_id: id,
          kind,
          summary: 'Option fictive',
          consequences: 'Conséquence fictive',
          added_by: author,
        });
      const inspect = await option('INSPECT');
      await option('DO_NOTHING');
      if (prepared) {
        await maker.query(
          "UPDATE decision.control_case SET status = 'PREPARED', reliability = 'LOW', strength = 'WEAK', strength_reason = 'x', status_by = $2 WHERE id = $1",
          [id, author],
        );
      }
      const { rows } = await maker.query<{ version: number }>('SELECT version FROM decision.control_case WHERE id = $1', [id]);
      return { id, asset, inspect, version: rows[0]?.version ?? 0 };
    });
  };
  /** Un dossier décidé : inspecter. `due` : sa revue est arrivée, et rien ne reste à faire. */
  const decidedIn = async (tenant: string, due = false) => {
    const found = await caseIn(tenant, true);
    const author = await newMember(tenant);
    const decision = await inTenant(maker, tenant, () =>
      insert(maker, 'decision.decision', {
        tenant_id: tenant,
        case_id: found.id,
        kind: 'CHOICE',
        option_id: found.inspect,
        reason: 'Motif fictif',
        expected_effect: 'Effet fictif',
        baseline_statement: 'Départ fictif',
        review_on: inAMonth(),
        decided_by: author,
        case_version: found.version,
      }),
    );
    if (due) {
      // Sans les déclencheurs : une décision ne se réécrit pas, et sa revue est toujours à venir.
      await admin.query('BEGIN');
      await admin.query('SET LOCAL session_replication_role = replica');
      await admin.query('UPDATE decision.decision SET review_on = current_date - 1 WHERE id = $1', [decision]);
      await admin.query('COMMIT');
    }
    return { ...found, decision, author };
  };
  const inAMonth = () => new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);

  const actionRow = async (tenant: string): Promise<Row> => {
    const { id, decision, author } = await decidedIn(tenant);
    return { case_id: id, decision_id: decision, summary: 'Action fictive', owner_id: author, due_on: inAMonth(), planned_by: author };
  };
  const outcomeRow = async (tenant: string): Promise<Row> => {
    const { id, decision, author } = await decidedIn(tenant, true);
    return { case_id: id, decision_id: decision, result: 'NOT_MEASURABLE', observation: 'Constat fictif', reviewed_by: author };
  };
  const limits = JSON.stringify({ TENANT_ADMIN: null, EXECUTIVE: null, FLEET_MANAGER: '1000' });
  const exceptionRow = (node: string): Row => ({
    rule_code: 'CN-END-01',
    rule_version: 1,
    record_type: 'CONTRACT',
    record_id: randomUUID(),
    period_key: 'ONGOING',
    org_node_id: node,
    label: 'CONTRAT-FICTIF',
    permissions: [],
    facts: '{"kind":"CONTRACT_PAST_END","endsOn":"2026-12-01"}',
    window_from: '2026-12-01',
  });
  const observationRow = (node: string, author: string): Row => ({
    rule_code: 'HU-OBS-01',
    domain: 'STOCK',
    org_node_id: node,
    severity: 'MEDIUM',
    statement: 'Constat fictif',
    window_from: '2026-12-01',
    owner_id: author,
    raised_by: author,
  });

  /** La fiche d'un fichier contrôlé, sans l'enregistrement qu'il prouve. */
  const fileRow = (tenant: string, author: string): Row => ({
    nature: 'OTHER',
    file_name: 'preuve.pdf',
    mime_type: 'application/pdf',
    size_bytes: 1000,
    sha256: randomBytes(32).toString('hex'),
    storage_key: `${tenant}/${randomBytes(32).toString('hex')}`,
    scanned_with: 'Antivirus fictif',
    created_by: author,
  });

  interface TableCase {
    table: string;
    /** Ce que nt_app peut faire ; nt_worker lit seulement, sauf mention contraire. */
    operations: Operation[];
    workerOperations?: Operation[];
    /** Une ligne valable pour ce client, sans `tenant_id`. */
    row: (tenant: string) => Promise<Row>;
    /** Insère une ligne qui vise `parent`, quand la ligne de `row` ne suffit pas. */
    child?: (client: pg.Client, tenant: string, parent: string) => Promise<unknown>;
    /** Une colonne à essayer de modifier ; `version` par défaut. */
    updatable?: string;
    /** La colonne qui vise une autre table d'un client, et comment créer sa cible. */
    foreign: { column: string; target: (tenant: string) => Promise<string>; more?: Row };
  }
  const cases: TableCase[] = [
    {
      table: 'iam.tenant_membership',
      operations: ['SELECT', 'UPDATE'],
      row: async () => ({ user_id: await make.user() }),
      foreign: { column: 'created_by', target: newMember },
    },
    {
      table: 'org.org_node',
      operations: ['SELECT', 'INSERT', 'UPDATE'],
      row: () => Promise.resolve({ type: 'LEGAL_ENTITY', code: randomUUID(), name: 'Nœud' }),
      foreign: { column: 'parent_id', target: newNode, more: { type: 'SITE', parent_type: 'LEGAL_ENTITY' } },
    },
    {
      table: 'org.legal_entity',
      operations: ['SELECT', 'INSERT', 'UPDATE'],
      row: async (tenant) => ({ org_node_id: await newNode(tenant) }),
      foreign: { column: 'org_node_id', target: newNode },
    },
    {
      table: 'org.person',
      operations: ['SELECT', 'INSERT', 'UPDATE'],
      row: async (tenant) => {
        await allowPeople(tenant);
        return { display_name: 'Personne', kind: 'DRIVER' };
      },
      foreign: { column: 'membership_id', target: newMember },
    },
    {
      table: 'org.person_policy',
      operations: ['SELECT', 'INSERT'],
      updatable: 'people_allowed',
      row: async (tenant) => ({ people_allowed: false, created_by: await newMember(tenant) }),
      foreign: { column: 'created_by', target: newMember },
    },
    {
      table: 'assets.document_type',
      operations: ['SELECT', 'INSERT', 'UPDATE'],
      updatable: 'notice_days',
      row: async (tenant) => ({ nature: 'INSURANCE', name: `Assurance ${randomUUID()}`, created_by: await newMember(tenant) }),
      foreign: { column: 'created_by', target: newMember },
    },
    {
      table: 'assets.document_requirement',
      operations: ['SELECT', 'INSERT', 'UPDATE'],
      updatable: 'ended_by',
      row: async (tenant) => ({
        class_id: await make.assetClass(tenant as TenantId),
        type_id: await newDocumentType(tenant),
        created_by: await newMember(tenant),
      }),
      foreign: { column: 'type_id', target: newDocumentType },
    },
    {
      table: 'assets.asset_document',
      operations: ['SELECT', 'INSERT', 'UPDATE'],
      updatable: 'withdrawn_reason',
      row: async (tenant) => ({
        asset_id: await newAsset(tenant),
        type_id: await newDocumentType(tenant),
        expires_on: '2027-01-01',
        created_by: await newMember(tenant),
      }),
      foreign: { column: 'asset_id', target: newAsset },
    },
    {
      // Le worker n'ouvre aucun fichier.
      table: 'evidence.attachment',
      operations: ['SELECT', 'INSERT', 'UPDATE'],
      workerOperations: [],
      updatable: 'withdrawn_reason',
      row: async (tenant) => ({ ...fileRow(tenant, await newMember(tenant)), defect_id: (await triagedDefectIn(tenant)).id }),
      foreign: { column: 'defect_id', target: (tenant) => triagedDefectIn(tenant).then(({ id }) => id) },
    },
    {
      table: 'assets.asset_movement',
      operations: ['SELECT', 'INSERT', 'UPDATE'],
      updatable: 'cancel_reason',
      row: async (tenant) => {
        const asset = await newAsset(tenant);
        return {
          asset_id: asset,
          from_node_id: await siteOf(tenant, asset),
          to_node_id: await make.site(tenant as TenantId),
          departed_at: new Date(Date.now() - 60_000),
          created_by: await newMember(tenant),
        };
      },
      foreign: { column: 'to_node_id', target: (tenant) => make.site(tenant as TenantId) },
    },
    {
      // Le worker ne lit pas qui a l'équipement.
      table: 'assets.asset_assignment',
      operations: ['SELECT', 'INSERT', 'UPDATE'],
      workerOperations: [],
      updatable: 'void_reason',
      row: async (tenant) => ({
        asset_id: await newAsset(tenant),
        person_id: await newPerson(tenant),
        starts_at: new Date(Date.now() - 60_000),
        created_by: await newMember(tenant),
      }),
      foreign: { column: 'person_id', target: newPerson },
    },
    {
      table: 'telemetry.device_mapping',
      operations: ['SELECT', 'INSERT', 'UPDATE'],
      updatable: 'valid_to',
      row: async (tenant) => ({
        device_id: await newDevice(tenant),
        asset_id: await newAsset(tenant),
        valid_from: new Date(),
        created_by: await newMember(tenant),
      }),
      foreign: { column: 'device_id', target: newDevice },
    },
    {
      table: 'telemetry.telemetry_inbox',
      operations: [],
      workerOperations: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
      updatable: 'state',
      row: async (tenant) => ({ device_id: await newDevice(tenant), source: 'FLESPI', measured_at: measuredNow(), payload: '{}' }),
      foreign: { column: 'device_id', target: newDevice },
    },
    {
      table: 'telemetry.gps_position',
      operations: ['SELECT'],
      workerOperations: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
      updatable: 'latitude',
      row: async (tenant) => ({ device_id: await newDevice(tenant), source: 'FLESPI', measured_at: measuredNow(), latitude: 36, longitude: 3 }),
      foreign: { column: 'device_id', target: newDevice },
    },
    {
      table: 'iam.role_assignment',
      operations: ['SELECT', 'INSERT', 'UPDATE'],
      row: async (tenant) => ({
        membership_id: await newMember(tenant),
        role_code: 'AUDITOR',
        scope: 'TENANT',
      }),
      foreign: { column: 'org_node_id', target: newNode, more: { scope: 'NODE' } },
    },
    {
      table: 'iam.support_access_grant',
      operations: ['SELECT', 'INSERT', 'UPDATE'],
      row: async (tenant) => ({
        user_id: await make.user(),
        reason: 'Essai',
        scope: 'TENANT',
        granted_by: await newMember(tenant),
        expires_at: inOneHour(),
      }),
      foreign: { column: 'org_node_id', target: newNode, more: { scope: 'NODE' } },
    },
    {
      table: 'org.operational_entity',
      operations: ['SELECT', 'INSERT', 'UPDATE'],
      row: async (tenant) => ({ entity_type: 'VEHICLE', org_node_id: await newNode(tenant), label: 'Entité' }),
      foreign: { column: 'org_node_id', target: newNode },
    },
    {
      table: 'org.entity_relation',
      operations: ['SELECT', 'INSERT', 'UPDATE'],
      row: async (tenant) => ({
        from_id: await newEntity(tenant),
        to_id: await newEntity(tenant),
        relation_type: 'CARRIES',
      }),
      foreign: { column: 'to_id', target: newEntity },
    },
    {
      table: 'iam.invitation',
      operations: ['SELECT', 'INSERT', 'UPDATE'],
      workerOperations: ['SELECT', 'UPDATE'],
      row: async (tenant) => ({
        email: 'invite@essai.invalid',
        role_code: 'AUDITOR',
        scope: 'TENANT',
        created_by: await newMember(tenant),
        expires_at: inOneHour(),
      }),
      foreign: { column: 'org_node_id', target: newNode, more: { scope: 'NODE' } },
    },
    {
      table: 'ingest.source_system',
      operations: ['SELECT', 'INSERT', 'UPDATE'],
      row: async (tenant) => ({
        name: randomUUID(),
        kind: 'FILE',
        source_level: 'N1',
        owner_id: await newMember(tenant),
      }),
      foreign: { column: 'owner_id', target: newMember },
    },
    {
      table: 'ingest.column_mapping',
      operations: ['SELECT', 'INSERT'],
      row: async (tenant) => ({
        source_id: await make.source(tenant as TenantId),
        kind: 'METER_READING',
        version: 1,
        mapping: '{}',
        created_by: await newMember(tenant),
      }),
      foreign: { column: 'source_id', target: (tenant) => make.source(tenant as TenantId) },
    },
    {
      table: 'ingest.ingestion_batch',
      operations: ['SELECT', 'INSERT', 'UPDATE'],
      row: async (tenant) => {
        const author = await newMember(tenant);
        return {
          source_id: await make.source(tenant as TenantId, author),
          kind: 'ASSET_REGISTER',
          legal_entity_id: (await make.legalEntity(tenant as TenantId)).id,
          file_name: 'parc.csv',
          file_hash: randomBytes(32),
          original: Buffer.from('code\nA\n'),
          delimiter: ';',
          headers: '["code"]',
          row_count: 1,
          created_by: author,
        };
      },
      foreign: {
        column: 'legal_entity_id',
        target: (tenant) => make.legalEntity(tenant as TenantId).then(({ id }) => id),
      },
    },
    {
      table: 'ingest.source_record',
      operations: ['SELECT', 'INSERT', 'UPDATE'],
      row: async (tenant) => ({ batch_id: (await make.batch(tenant as TenantId)).id, row_number: 2, raw: '["A"]' }),
      foreign: { column: 'batch_id', target: (tenant) => make.batch(tenant as TenantId).then(({ id }) => id) },
    },
    {
      table: 'ingest.idempotency_ledger',
      operations: ['SELECT', 'INSERT'],
      updatable: 'key',
      row: async (tenant) => {
        const { id, sourceId, key } = await make.checkedRecord(tenant as TenantId);
        return { source_id: sourceId, key, result_ref: id };
      },
      foreign: { column: 'result_ref', target: (tenant) => make.checkedRecord(tenant as TenantId).then(({ id }) => id) },
      // La cible vient avec sa source et sa clé ; celle d'un autre client est invisible : la clé étrangère refuse.
      child: async (client, tenant, parent) => {
        const { rows } = await client.query<{ source_id: string; idempotency_key: Buffer }>(
          `SELECT b.source_id, r.idempotency_key FROM ingest.source_record r
           JOIN ingest.ingestion_batch b ON b.tenant_id = r.tenant_id AND b.id = r.batch_id WHERE r.id = $1`,
          [parent],
        );
        return insert(client, 'ingest.idempotency_ledger', {
          tenant_id: tenant,
          source_id: rows[0]?.source_id ?? (await make.source(tenant as TenantId)),
          key: rows[0]?.idempotency_key ?? randomBytes(32),
          result_ref: parent,
        });
      },
    },
    {
      table: 'assets.asset_class',
      operations: ['SELECT', 'INSERT'],
      row: () => Promise.resolve({ code: `C${randomUUID().replaceAll('-', '').toUpperCase()}`, name: 'Classe' }),
      foreign: { column: 'created_by', target: newMember },
    },
    {
      table: 'assets.asset_class_meter',
      operations: ['SELECT', 'INSERT', 'UPDATE'],
      updatable: 'max_daily_usage',
      row: async (tenant) => ({ class_id: await make.assetClass(tenant as TenantId, []), kind: 'HOURS' }),
      foreign: { column: 'class_id', target: (tenant) => make.assetClass(tenant as TenantId, []) },
    },
    {
      table: 'assets.asset',
      operations: ['SELECT', 'INSERT', 'UPDATE'],
      row: async (tenant) => ({
        entity_id: await make.assetEntity(tenant as TenantId),
        class_id: await make.assetClass(tenant as TenantId),
        internal_code: randomUUID(),
      }),
      foreign: { column: 'entity_id', target: (tenant) => make.assetEntity(tenant as TenantId) },
    },
    {
      table: 'assets.asset_identifier',
      operations: ['SELECT', 'INSERT'],
      updatable: 'kind',
      row: async (tenant) => ({
        asset_id: (await make.asset(tenant as TenantId)).id,
        kind: 'CHASSIS',
        value_normalized: randomUUID(),
      }),
      foreign: { column: 'asset_id', target: (tenant) => make.asset(tenant as TenantId).then(({ id }) => id) },
    },
    {
      table: 'assets.asset_meter',
      operations: ['SELECT', 'INSERT'],
      updatable: 'kind',
      row: async (tenant) => {
        const { id, classId } = await make.asset(tenant as TenantId);
        return { asset_id: id, class_id: classId, kind: 'KM' };
      },
      foreign: { column: 'asset_id', target: (tenant) => make.asset(tenant as TenantId).then(({ id }) => id) },
      // La cible vient avec sa classe ; celle d'un autre client est invisible : la clé étrangère refuse.
      child: async (client, tenant, parent) => {
        const { rows } = await client.query<{ class_id: string }>('SELECT class_id FROM assets.asset WHERE id = $1', [parent]);
        return insert(client, 'assets.asset_meter', {
          tenant_id: tenant,
          asset_id: parent,
          class_id: rows[0]?.class_id ?? (await make.assetClass(tenant as TenantId)),
          kind: 'KM',
        });
      },
    },
    {
      table: 'assets.meter_reading',
      operations: ['SELECT', 'INSERT'],
      updatable: 'value',
      row: async (tenant) => ({
        asset_meter_id: (await make.assetMeter(tenant as TenantId)).id,
        unit_code: 'KM',
        value: '1250.5',
        read_at: new Date(Date.now() - 3_600_000),
        source_level: 'N0',
      }),
      foreign: { column: 'asset_meter_id', target: (tenant) => make.assetMeter(tenant as TenantId).then(({ id }) => id) },
    },
    {
      table: 'assets.expense_category',
      operations: ['SELECT', 'INSERT', 'UPDATE'],
      updatable: 'closed_by',
      row: () => Promise.resolve({ nature: 'FUEL', name: `Poste ${randomUUID()}` }),
      foreign: { column: 'created_by', target: newMember },
    },
    {
      table: 'assets.expense_reference_price',
      operations: ['SELECT', 'INSERT', 'UPDATE'],
      updatable: 'unit_price',
      row: async (tenant) => ({
        category_id: await newCategory(tenant),
        currency: 'DZD',
        valid_from: '2026-01-01',
        unit_price: '29.01',
        tolerance_percent: '5',
      }),
      foreign: { column: 'category_id', target: newCategory },
    },
    {
      table: 'assets.fuel_setting',
      operations: ['SELECT', 'INSERT'],
      updatable: 'tank_litres',
      row: async (tenant) => ({
        asset_id: (await make.asset(tenant as TenantId)).id,
        valid_from: '2026-01-01',
        tank_litres: '300',
        created_by: await newMember(tenant),
      }),
      foreign: { column: 'asset_id', target: async (tenant) => (await make.asset(tenant as TenantId)).id },
    },
    {
      table: 'assets.expense_setting',
      operations: ['SELECT', 'INSERT'],
      updatable: 'duplicate_window_days',
      row: () => Promise.resolve({ duplicate_window_days: 3 }),
      foreign: { column: 'created_by', target: newMember },
    },
    {
      table: 'assets.expense',
      operations: ['SELECT', 'INSERT', 'UPDATE'],
      updatable: 'cancel_reason',
      row: async (tenant) => ({
        spent_on: '2026-01-15',
        category_id: await newCategory(tenant),
        org_node_id: await newNode(tenant),
        amount: '1500.50',
        currency: 'DZD',
        source_level: 'N0',
        created_by: await newMember(tenant),
      }),
      foreign: { column: 'category_id', target: newCategory },
    },
    {
      table: 'commercial.third_party',
      operations: ['SELECT', 'INSERT', 'UPDATE'],
      updatable: 'name',
      row: async (tenant) => ({
        code: `T-${randomUUID()}`,
        name: 'Tiers fictif',
        is_customer: true,
        is_supplier: false,
        created_by: await newMember(tenant),
      }),
      foreign: { column: 'created_by', target: newMember },
    },
    {
      table: 'commercial.contract',
      operations: ['SELECT', 'INSERT', 'UPDATE'],
      updatable: 'title',
      row: async (tenant) => ({
        entity_id: await newContractEntity(tenant),
        kind: 'CONTRACT',
        code: `C-${randomUUID()}`,
        title: 'Contrat fictif',
        created_by: await newMember(tenant),
      }),
      foreign: { column: 'entity_id', target: newContractEntity },
    },
    {
      table: 'maintenance.defect',
      operations: ['SELECT', 'INSERT', 'UPDATE'],
      updatable: 'severity',
      row: async (tenant) => ({
        asset_id: (await make.asset(tenant as TenantId)).id,
        reported_severity: 'HIGH',
        severity: 'HIGH',
        description: 'Anomalie fictive',
        observed_at: new Date(Date.now() - 3_600_000),
        reported_by: await newMember(tenant),
      }),
      foreign: { column: 'asset_id', target: (tenant) => make.asset(tenant as TenantId).then(({ id }) => id) },
    },
    {
      table: 'maintenance.downtime_rate',
      operations: ['SELECT', 'INSERT'],
      updatable: 'daily_cost',
      row: async (tenant) => ({
        class_id: await make.assetClass(tenant as TenantId),
        valid_from: '2026-01-01',
        daily_cost: '15000.5',
        currency: 'DZD',
        created_by: await newMember(tenant),
      }),
      foreign: { column: 'class_id', target: (tenant) => make.assetClass(tenant as TenantId) },
    },
    {
      table: 'maintenance.service_plan',
      operations: ['SELECT', 'INSERT', 'UPDATE'],
      updatable: 'name',
      row: async (tenant) => {
        const author = await newMember(tenant);
        return {
          class_id: await make.assetClass(tenant as TenantId),
          name: `Plan ${randomUUID()}`,
          work: 'Vidange fictive',
          created_by: author,
          changed_by: author,
        };
      },
      foreign: { column: 'class_id', target: (tenant) => make.assetClass(tenant as TenantId) },
    },
    {
      table: 'maintenance.service_plan_criterion',
      operations: ['SELECT', 'INSERT'],
      updatable: 'notice',
      row: async (tenant) => ({
        plan_id: (await servicePlanIn(tenant)).id,
        kind: 'KM',
        interval_value: '10000',
        notice: '1000',
        tolerance: '500',
      }),
      foreign: { column: 'plan_id', target: (tenant) => servicePlanIn(tenant).then(({ id }) => id) },
    },
    {
      table: 'maintenance.service_baseline',
      operations: ['SELECT', 'INSERT'],
      updatable: 'done_on',
      row: async (tenant) => {
        const { id, asset, author } = await servicePlanIn(tenant);
        return { plan_id: id, asset_id: asset, done_on: '2026-01-05', created_by: author };
      },
      foreign: { column: 'plan_id', target: (tenant) => servicePlanIn(tenant).then(({ id }) => id) },
      // Le plan d'un actif ne vaut que pour lui ; celui d'un autre client est invisible : la clé étrangère refuse.
      child: async (client, tenant, parent) => {
        const { rows } = await client.query<{ asset_id: string }>('SELECT asset_id FROM maintenance.service_plan WHERE id = $1', [parent]);
        return insert(client, 'maintenance.service_baseline', {
          tenant_id: tenant,
          plan_id: parent,
          asset_id: rows[0]?.asset_id ?? (await make.asset(tenant as TenantId)).id,
          done_on: '2026-01-05',
          created_by: await newMember(tenant),
        });
      },
    },
    {
      table: 'maintenance.service_setting',
      operations: ['SELECT', 'INSERT'],
      updatable: 'usage_days',
      row: async (tenant) => ({ usage_days: 60, created_by: await newMember(tenant) }),
      foreign: { column: 'created_by', target: (tenant) => newMember(tenant) },
    },
    {
      table: 'maintenance.measurement_point',
      operations: ['SELECT', 'INSERT', 'UPDATE'],
      updatable: 'retired_at',
      row: async (tenant) => ({
        class_id: await make.assetClass(tenant as TenantId),
        name: `Point ${randomUUID()}`,
        method: 'Cale fictive',
        unit_code: 'MILLIMETRE',
        created_by: await newMember(tenant),
      }),
      foreign: { column: 'class_id', target: (tenant) => make.assetClass(tenant as TenantId) },
    },
    {
      table: 'maintenance.inspection_limit',
      operations: ['SELECT', 'INSERT'],
      updatable: 'low_limit',
      row: async (tenant) => {
        const { id, author } = await measurementPointIn(tenant);
        return { point_id: id, low_limit: '3', created_by: author };
      },
      foreign: { column: 'point_id', target: (tenant) => measurementPointIn(tenant).then(({ id }) => id) },
    },
    {
      table: 'maintenance.inspection',
      operations: ['SELECT', 'INSERT'],
      updatable: 'note',
      row: async (tenant) => ({
        asset_id: (await make.asset(tenant as TenantId)).id,
        inspected_at: new Date(Date.now() - 3_600_000),
        recorded_by: await newMember(tenant),
      }),
      foreign: { column: 'asset_id', target: (tenant) => make.asset(tenant as TenantId).then(({ id }) => id) },
    },
    {
      table: 'maintenance.work_order_service',
      operations: ['SELECT', 'INSERT'],
      updatable: 'plan_id',
      row: async (tenant) => {
        const { id, asset } = await servicePlanIn(tenant);
        return { plan_id: id, asset_id: asset, work_order_id: await preventiveOrder(tenant, asset) };
      },
      foreign: { column: 'plan_id', target: (tenant) => servicePlanIn(tenant).then(({ id }) => id) },
      child: async (client, tenant, parent) => {
        const { rows } = await client.query<{ asset_id: string }>('SELECT asset_id FROM maintenance.service_plan WHERE id = $1', [parent]);
        const asset = rows[0]?.asset_id ?? (await make.asset(tenant as TenantId)).id;
        return insert(client, 'maintenance.work_order_service', {
          tenant_id: tenant,
          plan_id: parent,
          asset_id: asset,
          work_order_id: await preventiveOrder(tenant, asset),
        });
      },
    },
    {
      table: 'maintenance.downtime_event',
      operations: ['SELECT', 'INSERT', 'UPDATE'],
      updatable: 'end_note',
      row: async (tenant) => ({
        asset_id: (await make.asset(tenant as TenantId)).id,
        cause: 'BREAKDOWN',
        started_at: new Date(Date.now() - 3_600_000),
        note: 'Panne',
        declared_by: await newMember(tenant),
      }),
      foreign: { column: 'asset_id', target: (tenant) => make.asset(tenant as TenantId).then(({ id }) => id) },
    },
    {
      table: 'maintenance.field_conflict',
      operations: ['SELECT', 'INSERT', 'UPDATE'],
      workerOperations: [],
      updatable: 'outcome',
      row: async (tenant) => {
        const { id, asset, author } = await reportedDefectIn(tenant);
        return { kind: 'STOP', asset_id: asset, defect_id: id, happened_at: new Date(Date.now() - 60_000), time_doubtful: false, reported_by: author };
      },
      foreign: { column: 'reported_by', target: newMember },
    },
    {
      table: 'maintenance.defect_double',
      operations: ['SELECT', 'INSERT', 'UPDATE'],
      workerOperations: [],
      updatable: 'verdict',
      row: async (tenant) => {
        const first = await reportedDefectIn(tenant);
        const second = await reportedDefectIn(tenant, first.asset);
        return { asset_id: first.asset, defect_id: second.id, other_id: first.id };
      },
      foreign: { column: 'other_id', target: (tenant) => reportedDefectIn(tenant).then(({ id }) => id) },
      child: async (client, tenant, parent) => {
        const { rows } = await client.query<{ asset_id: string }>('SELECT asset_id FROM maintenance.defect WHERE id = $1', [parent]);
        const { id, asset } = await reportedDefectIn(tenant, rows[0]?.asset_id);
        return insert(client, 'maintenance.defect_double', { tenant_id: tenant, asset_id: asset, defect_id: id, other_id: parent });
      },
    },
    {
      table: 'ops.sync_operation',
      operations: ['SELECT', 'INSERT'],
      workerOperations: [],
      updatable: 'kind',
      row: async (tenant) => ({
        id: randomUUID(),
        kind: 'DEFECT',
        request_sha256: '0'.repeat(64),
        created_by: await newMember(tenant),
      }),
      foreign: { column: 'created_by', target: newMember },
    },
    {
      table: 'ops.sync_upload_part',
      operations: ['SELECT', 'INSERT', 'DELETE'],
      workerOperations: ['SELECT', 'DELETE'],
      updatable: 'starts_at',
      row: async (tenant) => ({
        upload_id: randomUUID(),
        created_by: await newMember(tenant),
        starts_at: 0,
        bytes: Buffer.from('photo'),
      }),
      foreign: { column: 'created_by', target: newMember },
    },
    {
      table: 'maintenance.work_order',
      operations: ['SELECT', 'INSERT', 'UPDATE'],
      updatable: 'status',
      row: async (tenant) => ({
        asset_id: (await make.asset(tenant as TenantId)).id,
        kind: 'CORRECTIVE',
        description: 'Ordre fictif',
        proposed_by: await newMember(tenant),
      }),
      foreign: { column: 'asset_id', target: (tenant) => make.asset(tenant as TenantId).then(({ id }) => id) },
    },
    {
      table: 'maintenance.labour_entry',
      operations: ['SELECT', 'INSERT'],
      updatable: 'started_at',
      row: async (tenant) => ({
        work_order_id: await workOrderIn(tenant, 'IN_PROGRESS'),
        started_at: new Date(Date.now() - 7_200_000),
        ended_at: new Date(Date.now() - 3_600_000),
        recorded_by: await newMember(tenant),
      }),
      foreign: { column: 'work_order_id', target: (tenant) => workOrderIn(tenant, 'IN_PROGRESS') },
    },
    {
      table: 'maintenance.part_requirement',
      operations: ['SELECT', 'INSERT'],
      updatable: 'designation',
      row: async (tenant) => ({
        work_order_id: await workOrderIn(tenant, 'APPROVED'),
        designation: 'Pièce fictive',
        quantity: '1',
        recorded_by: await newMember(tenant),
      }),
      foreign: { column: 'work_order_id', target: (tenant) => workOrderIn(tenant, 'APPROVED') },
    },
    {
      table: 'maintenance.repair_finding',
      operations: ['SELECT', 'INSERT'],
      updatable: 'cause',
      row: async (tenant) => ({
        work_order_id: await workOrderIn(tenant, 'IN_PROGRESS'),
        cause: 'Cause fictive',
        causal_confidence: 'UNKNOWN',
        recorded_by: await newMember(tenant),
      }),
      foreign: { column: 'work_order_id', target: (tenant) => workOrderIn(tenant, 'IN_PROGRESS') },
    },
    {
      table: 'maintenance.technical_release',
      operations: ['SELECT', 'INSERT'],
      updatable: 'note',
      row: async (tenant) => ({
        work_order_id: await workOrderIn(tenant, 'TO_VERIFY'),
        signed_by: await newMember(tenant),
      }),
      foreign: { column: 'work_order_id', target: (tenant) => workOrderIn(tenant, 'TO_VERIFY') },
    },
    {
      table: 'decision.control_case',
      operations: ['SELECT', 'INSERT', 'UPDATE'],
      updatable: 'status',
      row: async (tenant) => {
        const { id, asset, author } = await triagedDefectIn(tenant);
        return { asset_id: asset, origin_defect_id: id, question: 'Question fictive', due_at: inOneHour(), opened_by: author };
      },
      foreign: { column: 'origin_defect_id', target: (tenant) => triagedDefectIn(tenant).then(({ id }) => id) },
      // L'actif suit son anomalie ; celle d'un autre client est invisible : la clé étrangère refuse.
      child: async (client, tenant, parent) => {
        const { rows } = await client.query<{ asset_id: string }>('SELECT asset_id FROM maintenance.defect WHERE id = $1', [parent]);
        return insert(client, 'decision.control_case', {
          tenant_id: tenant,
          asset_id: rows[0]?.asset_id ?? (await make.asset(tenant as TenantId)).id,
          origin_defect_id: parent,
          question: 'Question fictive',
          due_at: inOneHour(),
          opened_by: await newMember(tenant),
        });
      },
    },
    {
      table: 'decision.case_item',
      operations: ['SELECT', 'INSERT'],
      updatable: 'statement',
      row: async (tenant) => {
        const { id, asset } = await caseIn(tenant, false);
        return { case_id: id, asset_id: asset, kind: 'STATEMENT', statement: 'Fait fictif', added_by: await newMember(tenant) };
      },
      foreign: { column: 'case_id', target: (tenant) => caseIn(tenant, false).then(({ id }) => id) },
      child: async (client, tenant, parent) => {
        const { rows } = await client.query<{ asset_id: string }>('SELECT asset_id FROM decision.control_case WHERE id = $1', [parent]);
        return insert(client, 'decision.case_item', {
          tenant_id: tenant,
          case_id: parent,
          asset_id: rows[0]?.asset_id ?? (await make.asset(tenant as TenantId)).id,
          kind: 'STATEMENT',
          statement: 'Fait fictif',
          added_by: await newMember(tenant),
        });
      },
    },
    {
      table: 'decision.decision_option',
      operations: ['SELECT', 'INSERT'],
      updatable: 'summary',
      row: async (tenant) => ({
        case_id: (await caseIn(tenant, false)).id,
        kind: 'ACT',
        summary: 'Option fictive',
        consequences: 'Conséquence fictive',
        added_by: await newMember(tenant),
      }),
      foreign: { column: 'case_id', target: (tenant) => caseIn(tenant, false).then(({ id }) => id) },
    },
    {
      table: 'decision.decision',
      operations: ['SELECT', 'INSERT'],
      updatable: 'reason',
      row: async (tenant) => {
        const { id, version } = await caseIn(tenant, true);
        return {
          case_id: id,
          kind: 'ABSTENTION',
          reason: 'Motif fictif',
          review_on: inAMonth(),
          decided_by: await newMember(tenant),
          case_version: version,
        };
      },
      foreign: { column: 'case_id', target: (tenant) => caseIn(tenant, true).then(({ id }) => id) },
    },
    {
      table: 'kpi.kpi_setting',
      operations: ['SELECT', 'INSERT'],
      updatable: 'target',
      row: async (tenant) => ({ kpi_code: 'FL-01', target: '95', created_by: await newMember(tenant) }),
      foreign: { column: 'responsible_id', target: newMember },
    },
    {
      table: 'kpi.kpi_result',
      operations: ['SELECT', 'INSERT'],
      updatable: 'value',
      row: async (tenant) => indicatorResult(await newMember(tenant), { org_node_id: await newNode(tenant) }),
      foreign: { column: 'entity_id', target: newContractEntity, more: { org_node_id: null } },
    },
    {
      table: 'decision.approval_policy',
      operations: ['SELECT', 'INSERT'],
      updatable: 'limits',
      row: async (tenant) => ({ limits, created_by: await newMember(tenant) }),
      foreign: { column: 'created_by', target: newMember },
    },
    {
      table: 'decision.action',
      operations: ['SELECT', 'INSERT', 'UPDATE'],
      updatable: 'status',
      row: actionRow,
      foreign: { column: 'owner_id', target: newMember },
    },
    {
      table: 'decision.outcome',
      operations: ['SELECT', 'INSERT'],
      updatable: 'observation',
      row: outcomeRow,
      foreign: { column: 'reviewed_by', target: newMember },
    },
    {
      table: 'decision.alert_policy',
      operations: ['SELECT', 'INSERT'],
      updatable: 'critical_hours',
      row: async (tenant) => ({
        critical_hours: 4,
        high_days: 2,
        medium_days: 5,
        rest_days: [5, 6],
        critical_budget: 5,
        created_by: await newMember(tenant),
      }),
      foreign: { column: 'created_by', target: newMember },
    },
    {
      table: 'decision.rule_setting',
      operations: ['SELECT', 'INSERT'],
      updatable: 'mode',
      row: async (tenant) => ({ rule_code: 'CN-END-01', mode: 'OBSERVATION', wait_days: 0, created_by: await newMember(tenant) }),
      foreign: { column: 'responsible_id', target: newMember },
    },
    {
      table: 'decision.rule_exception',
      operations: ['SELECT'],
      workerOperations: ['SELECT', 'INSERT', 'UPDATE'],
      updatable: 'label',
      row: async (tenant) => exceptionRow(await newNode(tenant)),
      foreign: { column: 'org_node_id', target: newNode },
    },
    {
      table: 'decision.case_hypothesis',
      operations: ['SELECT', 'INSERT'],
      updatable: 'statement',
      row: async (tenant) => ({
        case_id: (await caseIn(tenant, false)).id,
        statement: 'Cause fictive',
        added_by: await newMember(tenant),
      }),
      foreign: { column: 'case_id', target: (tenant) => caseIn(tenant, false).then(({ id }) => id) },
    },
  ];

  describe.each(['nt_app', 'nt_worker'] as const)('%s', (role) => {
    const leaks = async (
      tenants: readonly [string, string],
      subject: TenantTableCase,
      workerOperations: Operation[] = ['SELECT'],
    ) => {
      const operations = role === 'nt_app' ? subject.operations : workerOperations;
      const client = await database.connect(role);
      try {
        return await tenantLeaks(owner, client, tenants, { ...subject, operations, updatable: subject.updatable ?? 'version' });
      } finally {
        await client.end(); // une connexion neuve par essai : la base n'en accepte que cent
      }
    };

    it.each(cases)('$table', async ({ table, operations, workerOperations, updatable, row, foreign, child }) => {
      const tenants = [await make.tenant(), await make.tenant()] as const;
      const found = await leaks(tenants, {
        table,
        operations,
        ...(updatable && { updatable }),
        insert: async (client, tenant) => insert(client, table, { tenant_id: tenant, ...(await row(tenant)) }),
        insertParent: (_client, tenant) => foreign.target(tenant),
        insertChild: child ?? (async (client, tenant, parent) =>
          insert(client, table, {
            tenant_id: tenant,
            ...(await row(tenant)),
            ...foreign.more,
            [foreign.column]: parent,
          })),
      }, workerOperations);
      expect(found).toEqual([]);
    });

    // Une ligne naît dans la transaction de son résultat, jamais après.
    it('kpi.kpi_input_link', async () => {
      const lineOf = async (client: pg.Client, tenant: string, node: string) => {
        const result = await insert(client, 'kpi.kpi_result', {
          tenant_id: tenant,
          ...indicatorResult(await newMember(tenant), { org_node_id: await newNode(tenant), line_count: 1 }),
        });
        return insert(client, 'kpi.kpi_input_link', {
          tenant_id: tenant,
          result_id: result,
          position: 1,
          counted: false,
          reason: 'CANCELLED',
          record_type: 'EXPENSE',
          label: 'Poste fictif',
          org_node_id: node,
          place: 'Lieu fictif',
        });
      };
      const found = await leaks([await make.tenant(), await make.tenant()], {
        table: 'kpi.kpi_input_link',
        operations: ['SELECT', 'INSERT'],
        updatable: 'label',
        insert: async (client, tenant) => lineOf(client, tenant, await newNode(tenant)),
        insertParent: (_client, tenant) => newNode(tenant),
        insertChild: lineOf,
      });
      expect(found).toEqual([]);
    });

    // Un seul passage par client et par règle : chaque ligne essayée prend la règle suivante.
    it('decision.rule_run', async () => {
      const rules = ['KP-TGT-01', 'CN-END-01', 'DC-OPN-01', 'DQ-IMP-01', 'CAE-06'];
      let next = 0;
      const now = new Date();
      const found = await leaks([await make.tenant(), await make.tenant()], {
        table: 'decision.rule_run',
        operations: ['SELECT'],
        updatable: 'failing',
        insert: (client, tenant) =>
          insert(client, 'decision.rule_run', {
            tenant_id: tenant,
            rule_code: rules[next++ % rules.length],
            ran_at: now,
            succeeded_at: now,
            status: 'OK',
            failing: 0,
            insufficient: 0,
          }),
      }, ['SELECT', 'INSERT', 'UPDATE']);
      expect(found).toEqual([]);
    });

    // Une personne écrit son constat ; le moteur, l'alerte d'une exception d'une règle activée.
    it('decision.alert', async () => {
      const insertAlert = async (client: pg.Client, tenant: string, node: string) => {
        const author = await newMember(tenant);
        if (role === 'nt_app') return insert(client, 'decision.alert', { tenant_id: tenant, ...observationRow(node, author) });
        const exception = await inTenant(maker, tenant, async () => {
          const policy = { critical_hours: 4, high_days: 2, medium_days: 5, rest_days: [], critical_budget: 5 };
          await insert(maker, 'decision.alert_policy', { tenant_id: tenant, ...policy, created_by: author });
          const setting = { rule_code: 'CN-END-01', mode: 'ACTIVE', severity: 'MEDIUM', responsible_id: author, wait_days: 0 };
          await insert(maker, 'decision.rule_setting', { tenant_id: tenant, ...setting, created_by: author });
          return insert(maker, 'decision.rule_exception', { tenant_id: tenant, ...exceptionRow(node) });
        });
        return insert(client, 'decision.alert', { tenant_id: tenant, rule_code: 'CN-END-01', exception_id: exception, owner_id: author });
      };
      const found = await leaks([await make.tenant(), await make.tenant()], {
        table: 'decision.alert',
        operations: ['SELECT', 'INSERT', 'UPDATE'],
        updatable: 'owner_id',
        insert: async (client, tenant) => insertAlert(client, tenant, await newNode(tenant)),
        insertParent: (_client, tenant) => newNode(tenant),
        insertChild: async (client, tenant, node) =>
          insert(client, 'decision.alert', { tenant_id: tenant, ...observationRow(node, await newMember(tenant)) }),
      }, ['SELECT', 'INSERT', 'UPDATE']);
      // Chez l'autre client, le déclencheur ne voit ni la règle ni l'exception : il refuse avant la politique de la table.
      const sooner = ["écriture sans contexte", "INSERT pour l'autre client"];
      expect(found).toEqual(
        role === 'nt_app' ? [] : sooner.map((what) => `decision.alert : ${what} : 42501 attendu, 23514 obtenu`),
      );
    });

    // Écrits par la base seulement, à la naissance d'une alerte ou d'une exception.
    it.each([
      ['decision.alert_event', 'note', 'alert_id'],
      ['decision.alert_link', 'reason', 'alert_id'],
      ['decision.rule_evaluation', 'result', 'exception_id'],
    ] as const)('%s', async (table, updatable, source) => {
      const byEngine = table === 'decision.rule_evaluation';
      const found = await leaks([await make.tenant(), await make.tenant()], {
        table,
        operations: byEngine ? ['SELECT'] : ['SELECT', 'INSERT'],
        updatable,
        insert: async (client, tenant) => {
          const node = await newNode(tenant);
          const author = await newMember(tenant);
          // Le moteur n'écrit pas de constat : pour lui, l'histoire naît chez nt_owner, puis se lit.
          const born = (writer: pg.Client) =>
            byEngine
              ? insert(writer, 'decision.rule_exception', { tenant_id: tenant, ...exceptionRow(node) })
              : insert(writer, 'decision.alert', { tenant_id: tenant, ...observationRow(node, author) });
          if (table === 'decision.alert_link') await born(client);
          const id = await born(client);
          const { rows } = await client.query<{ id: string }>(`SELECT id FROM ${table} WHERE ${source} = $1`, [id]);
          return rows[0]?.id ?? '';
        },
      }, byEngine ? ['SELECT', 'INSERT'] : ['SELECT']);
      expect(found).toEqual([]);
    });

    // Écrites par l'exploitant seulement : ni l'application ni le worker n'attribuent un boîtier ou n'ouvrent la réception.
    it.each([
      ['telemetry.tenant_setting', 'flespi_mode', () => ({ fictitious: true, flespi_mode: 'DISABLED', reason: 'Essai', changed_by: 'Exploitant fictif' })],
      ['telemetry.device', 'released_by', () => ({ ident: randomUUID(), assigned_by: 'Exploitant fictif', proof: 'Essai' })],
    ] as const)('%s', async (table, updatable, row) => {
      const found = await leaks(
        [await make.tenant(), await make.tenant()],
        { table, operations: ['SELECT'], updatable, insert: (client, tenant) => insert(client, table, { tenant_id: tenant, ...row() }) },
        ['SELECT'],
      );
      expect(found).toEqual([]);
    });

    it('iam.tenant', async () => {
      const subject: TenantTableCase = {
        table: 'iam.tenant',
        operations: ['SELECT', 'UPDATE'],
        insert: insertTenant,
      };
      expect(await leaks([randomUUID(), randomUUID()], subject)).toEqual([]);
    });
  });

  // tenantLeaks essaie une clé par table : voici les autres.
  it.each([
    ['telemetry.device_mapping', 'created_by'],
    ['org.org_node', 'created_by'],
    ['org.person', 'created_by'],
    ['org.person_policy', 'created_by'],
    ['assets.document_type', 'created_by'],
    ['assets.document_requirement', 'created_by'],
    ['assets.asset_document', 'created_by'],
    ['evidence.attachment', 'created_by'],
    ['assets.asset_movement', 'created_by'],
    ['assets.asset_assignment', 'created_by'],
    ['org.legal_entity', 'created_by'],
    ['iam.role_assignment', 'created_by'],
    ['iam.role_assignment', 'membership_id'],
    ['iam.support_access_grant', 'granted_by'],
    ['iam.invitation', 'created_by'],
    ['org.operational_entity', 'created_by'],
    ['org.entity_relation', 'created_by'],
    ['assets.asset', 'created_by'],
    ['assets.meter_reading', 'created_by'],
    ['assets.expense_category', 'created_by'],
    ['assets.expense_reference_price', 'created_by'],
    ['assets.expense_setting', 'created_by'],
    ['assets.fuel_setting', 'created_by'],
    ['assets.expense', 'created_by'],
    ['commercial.contract', 'created_by'],
    ['maintenance.defect', 'reported_by'],
    ['maintenance.downtime_event', 'declared_by'],
    ['maintenance.downtime_rate', 'created_by'],
    ['maintenance.service_plan', 'created_by'],
    ['maintenance.service_plan', 'changed_by'],
    ['maintenance.service_baseline', 'created_by'],
    ['maintenance.service_setting', 'created_by'],
    ['maintenance.measurement_point', 'created_by'],
    ['maintenance.inspection_limit', 'created_by'],
    ['maintenance.inspection', 'recorded_by'],
    ['maintenance.work_order', 'proposed_by'],
    ['maintenance.labour_entry', 'recorded_by'],
    ['maintenance.part_requirement', 'recorded_by'],
    ['maintenance.repair_finding', 'recorded_by'],
    ['maintenance.technical_release', 'signed_by'],
    ['decision.control_case', 'opened_by'],
    ['decision.case_item', 'added_by'],
    ['decision.decision_option', 'added_by'],
    ['decision.decision', 'decided_by'],
    ['kpi.kpi_setting', 'created_by'],
    ['kpi.kpi_result', 'computed_by'],
    ['decision.rule_setting', 'escalation_id'],
    ['decision.rule_setting', 'created_by'],
    ['decision.rule_exception', 'responsible_id'],
    ['decision.case_hypothesis', 'added_by'],
    ['decision.approval_policy', 'created_by'],
    ['decision.action', 'owner_id'],
    ['decision.action', 'planned_by'],
    ['decision.outcome', 'reviewed_by'],
  ])("la clé %s.%s ne vise pas l'autre client", async (table, column) => {
    const [a, b] = [await make.tenant(), await make.tenant()];
    const rowOfA = async () => ({ tenant_id: a, ...(await cases.find((one) => one.table === table)?.row(a)) });
    const attempt = async (target: MembershipId) => {
      const row = { ...(await rowOfA()), [column]: target };
      return verdict(() => inTenant(owner, a, () => insert(owner, table, row)));
    };
    expect(await attempt((await make.member(a)).id)).toBe('accepté');
    expect(await attempt((await make.member(b)).id)).toContain('23503');
  });

  // Un fichier vise un seul enregistrement parmi sept : chaque clé refuse celui d'un autre client.
  it.each([
    ['expense_id', 'assets.expense'],
    ['contract_id', 'commercial.contract'],
    ['asset_document_id', 'assets.asset_document'],
    ['defect_id', 'maintenance.defect'],
    ['work_order_id', 'maintenance.work_order'],
    ['inspection_id', 'maintenance.inspection'],
    ['case_id', 'decision.control_case'],
  ])("la clé evidence.attachment.%s ne vise pas l'autre client", async (column, table) => {
    const [a, b] = [await make.tenant(), await make.tenant()];
    const targetIn = async (tenant: string) => {
      const row = await cases.find((one) => one.table === table)?.row(tenant);
      return inTenant(owner, tenant, () => insert(owner, table, { tenant_id: tenant, ...row }));
    };
    const attempt = async (target: string) => {
      const row = { tenant_id: a, ...fileRow(a, await newMember(a)), [column]: target };
      return verdict(() => inTenant(owner, a, () => insert(owner, 'evidence.attachment', row)));
    };
    expect(await attempt(await targetIn(a))).toBe('accepté');
    expect(await attempt(await targetIn(b))).toContain(`23503 attachment_${column.replace(/_id$/, '')}_fkey`);
  });

  // L'historique du tri s'écrit seulement par le déclencheur de maintenance.defect : une ligne naît d'un tri.
  describe.each(['nt_app', 'nt_worker'] as const)('maintenance.defect_transition, %s', (role) => {
    const triaged = async (client: pg.Client, tenant: string) => {
      const asset = (await make.asset(tenant as TenantId)).id;
      const defect = await insert(client, 'maintenance.defect', {
        tenant_id: tenant,
        asset_id: asset,
        reported_severity: 'LOW',
        severity: 'LOW',
        description: 'Anomalie fictive',
        observed_at: new Date(Date.now() - 3_600_000),
        reported_by: await newMember(tenant),
      });
      const { rows } = await client.query<{ id: string }>(
        `WITH changed AS (
           UPDATE maintenance.defect SET severity = 'HIGH', status = 'TRIAGED', triaged_by = $2 WHERE id = $1 RETURNING id)
         SELECT 1 FROM changed`,
        [defect, await newMember(tenant)],
      );
      if (rows.length !== 1) throw new Error('Tri refusé');
      const found = await client.query<{ id: string }>('SELECT id FROM maintenance.defect_transition WHERE defect_id = $1', [
        defect,
      ]);
      return found.rows[0]?.id ?? '';
    };
    it('aucune fuite', async () => {
      const tenants = [await make.tenant(), await make.tenant()] as const;
      const client = await database.connect(role);
      const found = await tenantLeaks(owner, client, tenants, {
        table: 'maintenance.defect_transition',
        operations: role === 'nt_app' ? ['SELECT', 'INSERT'] : ['SELECT'],
        updatable: 'reason',
        insert: triaged,
      });
      expect(found).toEqual([]);
    });
  });

  // L'historique d'un ordre s'écrit seulement par ses déclencheurs : une ligne naît de sa création.
  describe.each(['nt_app', 'nt_worker'] as const)('maintenance.work_order_transition, %s', (role) => {
    it('aucune fuite', async () => {
      const tenants = [await make.tenant(), await make.tenant()] as const;
      const client = await database.connect(role);
      const found = await tenantLeaks(owner, client, tenants, {
        table: 'maintenance.work_order_transition',
        operations: role === 'nt_app' ? ['SELECT', 'INSERT'] : ['SELECT'],
        updatable: 'reason',
        insert: async (writer, tenant) => {
          const id = await insert(writer, 'maintenance.work_order', {
            tenant_id: tenant,
            asset_id: (await make.asset(tenant as TenantId)).id,
            kind: 'PREVENTIVE',
            description: 'Ordre fictif',
            proposed_by: await newMember(tenant),
          });
          const found = await writer.query<{ id: string }>(
            'SELECT id FROM maintenance.work_order_transition WHERE work_order_id = $1',
            [id],
          );
          return found.rows[0]?.id ?? '';
        },
      });
      expect(found).toEqual([]);
    });
  });

  // Une échéance traitée naît de la clôture d'un ordre préventif, jamais d'une écriture directe.
  describe.each(['nt_app', 'nt_worker'] as const)('maintenance.due_item, %s', (role) => {
    it('aucune fuite', async () => {
      const tenants = [await make.tenant(), await make.tenant()] as const;
      const client = await database.connect(role);
      const found = await tenantLeaks(owner, client, tenants, {
        table: 'maintenance.due_item',
        operations: role === 'nt_app' ? ['SELECT', 'INSERT'] : ['SELECT'],
        updatable: 'tolerance',
        insert: async (writer, tenant) => {
          const { id: plan, asset, author } = await servicePlanIn(tenant);
          await insert(writer, 'maintenance.service_plan_criterion', {
            tenant_id: tenant,
            plan_id: plan,
            kind: 'DAYS',
            interval_value: '365',
            notice: '7',
            tolerance: '7',
          });
          await insert(writer, 'maintenance.service_baseline', {
            tenant_id: tenant,
            plan_id: plan,
            asset_id: asset,
            done_on: '2026-01-05',
            created_by: author,
          });
          const order = await preventiveOrder(tenant, asset);
          await insert(writer, 'maintenance.work_order_service', { tenant_id: tenant, plan_id: plan, asset_id: asset, work_order_id: order });
          const to = (status: string) =>
            writer.query('UPDATE maintenance.work_order SET status = $2, status_by = $3 WHERE id = $1', [order, status, author]);
          await to('APPROVED');
          await to('IN_PROGRESS');
          const entry = { tenant_id: tenant, work_order_id: order, recorded_by: author };
          await insert(writer, 'maintenance.labour_entry', {
            ...entry,
            started_at: new Date(Date.now() - 7_200_000),
            ended_at: new Date(Date.now() - 3_600_000),
          });
          await insert(writer, 'maintenance.repair_finding', { ...entry, cause: 'Entretien fictif', causal_confidence: 'CONFIRMED' });
          await writer.query("UPDATE maintenance.work_order SET no_parts_reason = 'Aucune', no_parts_by = $2 WHERE id = $1", [order, author]);
          await to('TO_VERIFY');
          await insert(writer, 'maintenance.technical_release', { tenant_id: tenant, work_order_id: order, signed_by: await newMember(tenant) });
          const done = await writer.query<{ id: string }>('SELECT id FROM maintenance.due_item WHERE work_order_id = $1', [order]);
          return done.rows[0]?.id ?? '';
        },
      });
      expect(found).toEqual([]);
    });
  });

  // Une mesure s'écrit avec son inspection, dans la même transaction.
  describe.each(['nt_app', 'nt_worker'] as const)('maintenance.inspection_measurement, %s', (role) => {
    it('aucune fuite', async () => {
      const tenants = [await make.tenant(), await make.tenant()] as const;
      const client = await database.connect(role);
      const found = await tenantLeaks(owner, client, tenants, {
        table: 'maintenance.inspection_measurement',
        operations: role === 'nt_app' ? ['SELECT', 'INSERT', 'UPDATE'] : ['SELECT'],
        updatable: 'discard_reason',
        insert: async (writer, tenant) => {
          const { id: point, asset, author } = await measurementPointIn(tenant);
          const inspection = await inspectionIn(writer, tenant, asset, author);
          const row = { tenant_id: tenant, inspection_id: inspection, asset_id: asset, point_id: point, value: '3', recorded_by: author };
          return insert(writer, 'maintenance.inspection_measurement', row);
        },
      });
      expect(found).toEqual([]);
    });
  });

  it("une mesure vient du même client que son inspection, son point et son actif", async () => {
    const [a, b] = [await make.tenant(), await make.tenant()];
    const [mine, theirs] = [await measurementPointIn(a), await measurementPointIn(b)];
    const foreign = await inTenant(maker, b, () => inspectionIn(maker, b, theirs.asset, theirs.author));
    const add = (more: Row) =>
      verdict(() =>
        inTenant(owner, a, async () =>
          insert(owner, 'maintenance.inspection_measurement', {
            tenant_id: a,
            inspection_id: await inspectionIn(owner, a, mine.asset, mine.author),
            asset_id: mine.asset,
            point_id: mine.id,
            value: '3',
            recorded_by: mine.author,
            ...more,
          }),
        ),
      );
    for (const more of [{ inspection_id: foreign }, { point_id: theirs.id }, { asset_id: theirs.asset }, { recorded_by: theirs.author }]) {
      expect(await add(more), Object.keys(more)[0]).toMatch(/^23(503|514)/);
    }
    expect(await add({})).toBe('accepté');
  });

  // De même pour l'historique d'un dossier.
  describe.each(['nt_app', 'nt_worker'] as const)('decision.case_transition, %s', (role) => {
    it('aucune fuite', async () => {
      const tenants = [await make.tenant(), await make.tenant()] as const;
      const client = await database.connect(role);
      const found = await tenantLeaks(owner, client, tenants, {
        table: 'decision.case_transition',
        operations: role === 'nt_app' ? ['SELECT', 'INSERT'] : ['SELECT'],
        updatable: 'reason',
        insert: async (writer, tenant) => {
          const { id: defect, asset, author } = await triagedDefectIn(tenant);
          const id = await insert(writer, 'decision.control_case', {
            tenant_id: tenant,
            asset_id: asset,
            origin_defect_id: defect,
            question: 'Question fictive',
            due_at: inOneHour(),
            opened_by: author,
          });
          const found = await writer.query<{ id: string }>('SELECT id FROM decision.case_transition WHERE case_id = $1', [id]);
          return found.rows[0]?.id ?? '';
        },
      });
      expect(found).toEqual([]);
    });
  });

  // Et pour ce qui arrive à une action : son déclencheur seul l'écrit.
  describe.each(['nt_app', 'nt_worker'] as const)('decision.action_event, %s', (role) => {
    it('aucune fuite', async () => {
      const tenants = [await make.tenant(), await make.tenant()] as const;
      const client = await database.connect(role);
      const found = await tenantLeaks(owner, client, tenants, {
        table: 'decision.action_event',
        operations: role === 'nt_app' ? ['SELECT', 'INSERT'] : ['SELECT'],
        updatable: 'note',
        insert: async (writer, tenant) => {
          const id = await insert(writer, 'decision.action', { tenant_id: tenant, ...(await actionRow(tenant)) });
          const events = await writer.query<{ id: string }>('SELECT id FROM decision.action_event WHERE action_id = $1', [id]);
          return events.rows[0]?.id ?? '';
        },
      });
      expect(found).toEqual([]);
    });
  });

  it("une action, sa preuve, une revue et une référence viennent du même dossier et du même client", async () => {
    const [a, b] = [await make.tenant(), await make.tenant()];
    const [mine, neighbour, theirs] = [await actionRow(a), await actionRow(a), await actionRow(b)];
    const plan = (decision: unknown) =>
      verdict(() => inTenant(owner, a, () => insert(owner, 'decision.action', { tenant_id: a, ...mine, decision_id: decision })));
    expect(await plan(theirs['decision_id'])).toContain('23503 action_decision_fkey');
    expect(await plan(neighbour['decision_id'])).toContain('23503 action_decision_fkey');
    expect(await plan(mine['decision_id'])).toBe('accepté');
    const review = async (decision: unknown) => {
      const row = await outcomeRow(a);
      return verdict(() => inTenant(owner, a, () => insert(owner, 'decision.outcome', { tenant_id: a, ...row, decision_id: decision ?? row['decision_id'] })));
    };
    expect(await review(theirs['decision_id'])).toContain('23503 outcome_decision_fkey');
    expect(await review(neighbour['decision_id'])).toContain('23503 outcome_decision_fkey');
    expect(await review(null)).toBe('accepté');
    // Les enregistrements d'un autre client ne prouvent rien ici.
    const action = await inTenant(owner, a, () => insert(owner, 'decision.action', { tenant_id: a, ...neighbour }));
    const proves = (column: string, kind: string, id: string) =>
      verdict(() =>
        inTenant(owner, a, () =>
          owner.query(`UPDATE decision.action SET status = 'DONE', proof_kind = $2, ${column} = $3, done_on = current_date WHERE id = $1`, [action, kind, id]),
        ),
      );
    expect(await proves('work_order_id', 'WORK_ORDER', await workOrderIn(b, 'PROPOSED'))).toContain('23503 action_work_order_fkey');
    const expense = cases.find(({ table }) => table === 'assets.expense');
    const theirExpense = await inTenant(owner, b, async () => insert(owner, 'assets.expense', { tenant_id: b, ...(await expense?.row(b)) }));
    expect(await proves('expense_id', 'EXPENSE', theirExpense)).toContain('23503 action_expense_fkey');
    const contract = cases.find(({ table }) => table === 'commercial.contract');
    const theirContract = await inTenant(owner, b, async () => insert(owner, 'commercial.contract', { tenant_id: b, ...(await contract?.row(b)) }));
    expect(await proves('contract_id', 'CONTRACT', theirContract)).toContain('23503 action_contract_fkey');
    const fileOn = async (tenant: string, caseId: string) => {
      const row = { tenant_id: tenant, ...fileRow(tenant, await newMember(tenant)), case_id: caseId };
      return inTenant(owner, tenant, () => insert(owner, 'evidence.attachment', row));
    };
    expect(await proves('attachment_id', 'FILE', await fileOn(b, (await decidedIn(b)).id))).toContain('23503 action_attachment_fkey');
    // Le fichier d'un autre dossier du même client non plus.
    expect(await proves('attachment_id', 'FILE', await fileOn(a, (await decidedIn(a)).id))).toContain('23514 action_proof');
    // La référence vient du dossier lui-même.
    const [one, two] = [await caseIn(a, true), await caseIn(a, true)];
    const item = async (id: string) =>
      (await maker.query<{ id: string }>('SELECT i.id FROM decision.case_item i WHERE i.case_id = $1', [id])).rows[0]?.id ?? '';
    const foreignItem = await inTenant(maker, a, () => item(two.id));
    expect(
      await verdict(async () =>
        inTenant(owner, a, async () =>
          insert(owner, 'decision.decision', {
            tenant_id: a,
            case_id: one.id,
            kind: 'CHOICE',
            option_id: one.inspect,
            reason: 'x',
            expected_effect: 'x',
            baseline_item_id: foreignItem,
            review_on: inAMonth(),
            decided_by: await newMember(a),
            case_version: one.version,
          }),
        ),
      ),
    ).toMatch(/decision_baseline/);
  });

  it("une option choisie et une preuve viennent du même client, et du même dossier ou du même actif", async () => {
    const [a, b] = [await make.tenant(), await make.tenant()];
    const [mine, neighbour, theirs] = [await caseIn(a, true), await caseIn(a, true), await caseIn(b, true)];
    const author = (await make.member(a)).id;
    const choose = (option: string) =>
      verdict(() =>
        inTenant(owner, a, () =>
          insert(owner, 'decision.decision', {
            tenant_id: a,
            case_id: mine.id,
            kind: 'CHOICE',
            option_id: option,
            reason: 'Motif fictif',
            expected_effect: 'Effet fictif',
            review_on: inAMonth(),
            decided_by: author,
            case_version: mine.version,
            baseline_statement: 'Départ fictif',
          }),
        ),
      );
    expect(await choose(theirs.inspect)).toContain('23503');
    expect(await choose(neighbour.inspect)).toContain('23503');
    expect(await choose(mine.inspect)).toBe('accepté');

    const opened = await caseIn(a, false);
    const [foreignDefect, otherAsset] = [await triagedDefectIn(b), await triagedDefectIn(a)];
    const downtimeOn = async (tenant: TenantId, asset: string) =>
      inTenant(owner, tenant, async () =>
        insert(owner, 'maintenance.downtime_event', {
          tenant_id: tenant,
          asset_id: asset,
          cause: 'BREAKDOWN',
          started_at: new Date(Date.now() - 60_000),
          note: 'Panne',
          declared_by: (await make.member(tenant)).id,
        }),
      );
    const add = (evidence: Row) =>
      verdict(() =>
        inTenant(owner, a, () =>
          insert(owner, 'decision.case_item', {
            tenant_id: a,
            case_id: opened.id,
            asset_id: opened.asset,
            added_by: author,
            ...evidence,
          }),
        ),
      );
    expect(await add({ kind: 'DEFECT', defect_id: foreignDefect.id })).toContain('23503');
    expect(await add({ kind: 'DEFECT', defect_id: otherAsset.id })).toContain('23503');
    expect(await add({ kind: 'DOWNTIME', downtime_id: await downtimeOn(b, foreignDefect.asset) })).toContain('23503');
    expect(await add({ kind: 'DOWNTIME', downtime_id: await downtimeOn(a, otherAsset.asset) })).toContain('23503');
    expect(await add({ kind: 'DOWNTIME', downtime_id: await downtimeOn(a, opened.asset) })).toBe('accepté');
  });

  it("une anomalie se rattache à un ordre de son client et du même actif", async () => {
    const [a, b] = [await make.tenant(), await make.tenant()];
    const defectOf = async (tenant: TenantId, asset?: string) => {
      const row: Row = { tenant_id: tenant, ...(await cases.find((one) => one.table === 'maintenance.defect')?.row(tenant)) };
      if (asset) row['asset_id'] = asset;
      const id = await inTenant(owner, tenant, () => insert(owner, 'maintenance.defect', row));
      await inTenant(owner, tenant, () =>
        owner.query("UPDATE maintenance.defect SET status = 'TRIAGED', triaged_by = $2 WHERE id = $1", [id, row['reported_by']]),
      );
      return { id, asset: row['asset_id'] as string };
    };
    const orderOn = async (tenant: TenantId, asset: string) =>
      inTenant(owner, tenant, async () =>
        insert(owner, 'maintenance.work_order', {
          tenant_id: tenant,
          asset_id: asset,
          kind: 'CORRECTIVE',
          description: 'Ordre fictif',
          proposed_by: (await make.member(tenant)).id,
        }),
      );
    const mine = await defectOf(a);
    const theirs = await orderOn(b, (await make.asset(b)).id);
    const otherAsset = await orderOn(a, (await make.asset(a)).id);
    const sameAsset = await orderOn(a, mine.asset);
    const link = (order: string) =>
      verdict(() =>
        inTenant(owner, a, () =>
          owner.query("UPDATE maintenance.defect SET status = 'LINKED', work_order_id = $2 WHERE id = $1", [mine.id, order]),
        ),
      );
    expect(await link(theirs)).toContain('23503');
    expect(await link(otherAsset)).toContain('23503');
    expect(await link(sameAsset)).toBe('accepté');
  });

  it.each([
    ['maintenance.defect', 'triaged_by', "UPDATE maintenance.defect SET status = 'TRIAGED', triaged_by = $2 WHERE id = $1"],
    ['maintenance.field_conflict', 'settled_by', "UPDATE maintenance.field_conflict SET outcome = 'KEPT', settled_by = $2 WHERE id = $1"],
    ['maintenance.defect_double', 'settled_by', "UPDATE maintenance.defect_double SET verdict = 'DIFFERENT', settled_by = $2 WHERE id = $1"],
    ['telemetry.device_mapping', 'ended_by', 'UPDATE telemetry.device_mapping SET valid_to = now(), ended_by = $2 WHERE id = $1'],
    ['maintenance.downtime_event', 'ended_by', 'UPDATE maintenance.downtime_event SET ended_at = now(), ended_by = $2 WHERE id = $1'],
  ])("la clé %s.%s ne vise pas l'autre client", async (table, _column, update) => {
    const [a, b] = [await make.tenant(), await make.tenant()];
    const row = async () => ({ tenant_id: a, ...(await cases.find((one) => one.table === table)?.row(a)) });
    const attempt = async (target: MembershipId) => {
      const id = await inTenant(owner, a, async () => insert(owner, table, await row()));
      return verdict(() => inTenant(owner, a, () => owner.query(update, [id, target])));
    };
    expect(await attempt((await make.member(a)).id)).toBe('accepté');
    expect(await attempt((await make.member(b)).id)).toContain('23503');
  });

  it("un boîtier ne se pose pas sur l'actif d'un autre client", async () => {
    const [a, b] = [await make.tenant(), await make.tenant()];
    const put = async (asset: string) => {
      const row = { tenant_id: a, ...(await cases.find((one) => one.table === 'telemetry.device_mapping')?.row(a)), asset_id: asset };
      return verdict(() => inTenant(owner, a, () => insert(owner, 'telemetry.device_mapping', row)));
    };
    expect(await put(await newAsset(a))).toBe('accepté');
    expect(await put(await newAsset(b))).toBe('23503 device_mapping_asset_fkey');
  });

  it("une immobilisation vise une anomalie de son client et du même actif", async () => {
    const [a, b] = [await make.tenant(), await make.tenant()];
    const defectOf = async (tenant: TenantId) => {
      const row: Row = { tenant_id: tenant, ...(await cases.find((one) => one.table === 'maintenance.defect')?.row(tenant)) };
      const id = await inTenant(owner, tenant, () => insert(owner, 'maintenance.defect', row));
      return { id, asset: row['asset_id'] as string };
    };
    const [mine, theirs, sameTenantOtherAsset] = [await defectOf(a), await defectOf(b), await defectOf(a)];
    const declare = (asset: string, defect: string) =>
      verdict(() =>
        inTenant(owner, a, async () =>
          insert(owner, 'maintenance.downtime_event', {
            tenant_id: a,
            asset_id: asset,
            cause: 'BREAKDOWN',
            started_at: new Date(Date.now() - 60_000),
            defect_id: defect,
            declared_by: (await make.member(a)).id,
          }),
        ),
      );
    expect(await declare(mine.asset, theirs.id)).toContain('23503');
    expect(await declare(mine.asset, sameTenantOtherAsset.id)).toContain('23503');
    expect(await declare(mine.asset, mine.id)).toBe('accepté');
  });
});

describe("arbre d'organisation", () => {
  it('accepte un parent de niveau supérieur, et lui seul', async () => {
    const tenant = await make.tenant();
    const entity = await make.node(tenant, 'LEGAL_ENTITY');
    const unit = await make.node(tenant, 'BUSINESS_UNIT', entity);
    const site = await make.node(tenant, 'SITE', unit);
    const team = await make.node(tenant, 'TEAM', site);
    const under = async (type: OrgNodeType) => {
      const accepted: string[] = [];
      for (const parent of [undefined, entity, unit, site, team]) {
        const result = await verdict(() => make.node(tenant, type, parent));
        if (result === 'accepté') accepted.push(parent?.type ?? 'racine');
        else expect(result).toBe('23514 org_node_order_check');
      }
      return accepted;
    };
    expect(await under('LEGAL_ENTITY')).toEqual(['racine']);
    expect(await under('BUSINESS_UNIT')).toEqual(['LEGAL_ENTITY']);
    expect(await under('SITE')).toEqual(['LEGAL_ENTITY', 'BUSINESS_UNIT']);
    expect(await under('TEAM')).toEqual(['LEGAL_ENTITY', 'BUSINESS_UNIT', 'SITE']);
  });

  it('refuse un type de parent faux ou oublié, qui permettrait une boucle', async () => {
    const tenant = await make.tenant();
    const site = await make.node(tenant, 'SITE', await make.node(tenant, 'LEGAL_ENTITY'));
    const underItself = (parentType: string | null) =>
      asApp(tenant, 'UPDATE org.org_node SET parent_id = $1, parent_type = $2 WHERE id = $1', [
        site.id,
        parentType,
      ]);
    expect(await underItself('BUSINESS_UNIT')).toBe('23503 org_node_parent_fkey');
    expect(await underItself('SITE')).toBe('23514 org_node_order_check');
    expect(await underItself(null)).toBe('23514 org_node_order_check');
  });

  it('deux changements simultanés ne créent pas de boucle', async () => {
    const tenant = await make.tenant();
    const entity = await make.node(tenant, 'LEGAL_ENTITY');
    const unit = await make.node(tenant, 'BUSINESS_UNIT', entity);
    const site = await make.node(tenant, 'SITE', entity);
    const other = await database.connect('nt_owner');
    // Le premier met l'unité sous le site, en changeant son type ; le second met le site sous l'unité.
    const second = await race(
      owner,
      (hold) =>
        inTenant(other, tenant, async () => {
          await other.query(
            "UPDATE org.org_node SET type = 'TEAM', parent_id = $2, parent_type = 'SITE' WHERE id = $1",
            [unit.id, site.id],
          );
          await hold();
        }),
      () =>
        asApp(
          tenant,
          "UPDATE org.org_node SET parent_id = $2, parent_type = 'BUSINESS_UNIT' WHERE id = $1",
          [site.id, unit.id],
        ),
    );
    expect(second).toBe('23503 org_node_parent_fkey');
  });

  it("le type et le client d'un nœud qui a des enfants ne changent pas, même pour un superutilisateur", async () => {
    const [tenant, other] = [await make.tenant(), await make.tenant()];
    const unit = await make.node(tenant, 'BUSINESS_UNIT', await make.node(tenant, 'LEGAL_ENTITY'));
    await make.node(tenant, 'TEAM', unit);
    const admin = await database.connect();
    const change = (column: string, value: string) =>
      verdict(() => admin.query(`UPDATE org.org_node SET ${column} = $2 WHERE id = $1`, [unit.id, value]));
    expect(await change('type', 'SITE')).toBe('23503 org_node_parent_fkey');
    expect(await change('tenant_id', other)).toContain('23503');
  });

  it('une entité juridique se rattache à un nœud de ce type seulement', async () => {
    const tenant = await make.tenant();
    const entity = await make.node(tenant, 'LEGAL_ENTITY');
    const site = await make.node(tenant, 'SITE', entity);
    const attach = (node: OrgNodeId) =>
      asApp(tenant, 'INSERT INTO org.legal_entity (tenant_id, org_node_id) VALUES ($1, $2)', [tenant, node]);
    expect(await attach(site.id)).toContain('23503');
    expect(await attach(entity.id)).toBe('accepté');
  });
});

describe('personnes et clients', () => {
  it('une adresse est unique sans tenir compte de la casse', async () => {
    const email = `${randomUUID()}@essai.invalid`;
    const add = (value: string) =>
      verdict(() => insert(owner, 'iam.user_identity', { email: value, display_name: 'Personne' }));
    expect(await add(email)).toBe('accepté');
    expect(await add(email.toUpperCase())).toBe('23505 user_identity_email_key');
  });

  it('un client a tenant_id égal à id, un fuseau connu, et une langue de la liste, le français par défaut', async () => {
    const id = randomUUID();
    const add = (more: Row) =>
      verdict(() => inTenant(owner, id, () => insertTenant(owner, id, more)));
    expect(await add({ id: randomUUID() })).toContain('23514');
    expect(await add({ default_locale: 'es' })).toContain('23514');
    // Chaque fuseau a une forme valable ; PostgreSQL connaît les trois derniers sans que ce soit un lieu.
    for (const timezone of ['Africa/Alger', 'africa/algiers', 'EST5EDT', 'Etc/GMT+1', 'posixrules']) {
      expect(await add({ timezone }), timezone).toBe('23514 tenant_timezone_known');
    }
    expect(await add({})).toBe('accepté');
    expect(await asApp(id as TenantId, "UPDATE iam.tenant SET timezone = 'Mars/Base'", [])).toBe(
      '23514 tenant_timezone_known',
    );
    const { rows } = await inTenant(owner, id, () => owner.query('SELECT default_locale FROM iam.tenant'));
    expect(rows).toEqual([{ default_locale: 'fr' }]);
  });
});

describe('attributions et accès support', () => {
  it.each<[string, (node: OrgNodeId) => Row, string]>([
    ['portée client avec un nœud', (node) => ({ org_node_id: node }), '23514 role_assignment_target_check'],
    ['portée nœud sans nœud', () => ({ scope: 'NODE' }), '23514 role_assignment_target_check'],
    ['rôle SUPPORT', () => ({ role_code: 'SUPPORT' }), '23514 role_assignment_support_check'],
    ['rôle inconnu', () => ({ role_code: 'ROOT' }), '23503 role_assignment_role_code_fkey'],
    ['début antidaté', () => ({ valid_from: new Date(Date.now() - 60_000) }), '23514'],
    ['fin avant le début', () => ({ valid_to: new Date(Date.now() - 60_000) }), '23514'],
  ])('une attribution refuse : %s', async (_case, change, rule) => {
    const tenant = await make.tenant();
    const { id } = await make.member(tenant);
    const node = await make.node(tenant, 'LEGAL_ENTITY');
    const valid = { tenant_id: tenant, membership_id: id, role_code: 'AUDITOR', scope: 'TENANT' };
    const add = (more: Row) =>
      verdict(() => inTenant(app, tenant, () => insert(app, 'iam.role_assignment', { ...valid, ...more })));
    expect(await add(change(node.id))).toContain(rule);
    expect(await add({})).toBe('accepté');
  });

  it('refuse le même rôle ouvert deux fois : en retirer un laisserait l’accès', async () => {
    const tenant = await make.tenant();
    const { id } = await make.member(tenant);
    await make.role(tenant, id, 'AUDITOR', null);
    const again = await verdict(() => make.role(tenant, id, 'AUDITOR', null));
    expect(again).toBe('23505 role_assignment_open_key');
  });

  it('une attribution terminée ne se rouvre pas, et une fin ne recule pas', async () => {
    const tenant = await make.tenant();
    const { id } = await make.member(tenant);
    const ended = await make.role(tenant, id, 'AUDITOR', null, { from: -2, to: -1 });
    const dated = await make.role(tenant, id, 'AUDITOR', null, { to: 2 });
    const setEnd = (assignment: string, end: string) =>
      asApp(tenant, `UPDATE iam.role_assignment SET valid_to = ${end} WHERE id = $1`, [assignment]);
    const refused = '23514 role_assignment_only_ends';
    expect(await setEnd(ended, 'NULL')).toBe(refused);
    expect(await setEnd(ended, "now() + interval '1 hour'")).toBe(refused);
    expect(await setEnd(ended, 'now()')).toBe(refused);
    expect(await setEnd(dated, 'NULL')).toBe(refused);
    expect(await setEnd(dated, "now() + interval '3 hours'")).toBe(refused);
    expect(await setEnd(dated, "now() - interval '1 minute'")).toBe(refused);
    expect(await setEnd(dated, "now() + interval '1 hour'")).toBe('accepté');
  });

  it('un accès support dure 72 heures au plus, a un motif, et sa révocation est définitive', async () => {
    const tenant = await make.tenant();
    const author = await make.member(tenant);
    const user = await make.user();
    const add = (seconds: number, reason = 'Essai') =>
      asApp(
        tenant,
        `INSERT INTO iam.support_access_grant (tenant_id, user_id, reason, scope, granted_by, expires_at)
         VALUES ($1, $2, $3, 'TENANT', $4, now() + make_interval(secs => $5))`,
        [tenant, user, reason, author.id, seconds],
      );
    const limit = 72 * 3600;
    expect(await add(limit)).toBe('accepté');
    expect(await add(limit + 1)).toBe('23514 support_access_grant_duration_check');
    expect(await add(0)).toBe('23514 support_access_grant_duration_check');
    expect(await add(limit, ' ')).toContain('23514');
    const { id } = await make.support(tenant, author.id, null, { revoked: true });
    const reopen = 'UPDATE iam.support_access_grant SET revoked_at = NULL WHERE id = $1';
    expect(await asApp(tenant, reopen, [id])).toBe('23514 support_access_stays_revoked');
  });
});

describe('dernier administrateur', () => {
  const end = 'UPDATE iam.role_assignment SET valid_to = now() WHERE id = $1';
  const refused = '23514 last_tenant_admin';

  it('ne compte ni un administrateur limité à un nœud, ni daté, ni à venir, ni suspendu', async () => {
    const tenant = await make.tenant();
    const node = await make.node(tenant, 'LEGAL_ENTITY');
    const admin = await make.member(tenant);
    const only = await make.role(tenant, admin.id, 'TENANT_ADMIN', null);
    const another = async () => (await make.member(tenant)).id;
    await make.role(tenant, await another(), 'TENANT_ADMIN', node.id);
    await make.role(tenant, await another(), 'TENANT_ADMIN', null, { to: 5 });
    await make.role(tenant, await another(), 'TENANT_ADMIN', null, { from: 5 });
    await make.role(tenant, await another(), 'AUDITOR', null);
    const suspended = await make.member(tenant, { status: 'SUSPENDED' });
    await make.role(tenant, suspended.id, 'TENANT_ADMIN', null);

    expect(await asApp(tenant, end, [only])).toBe(refused);
    const later = "UPDATE iam.role_assignment SET valid_to = now() + interval '1 day' WHERE id = $1";
    expect(await asApp(tenant, later, [only])).toBe(refused);
    const suspend = "UPDATE iam.tenant_membership SET status = 'SUSPENDED' WHERE id = $1";
    expect(await asApp(tenant, suspend, [admin.id])).toBe(refused);

    await make.role(tenant, await another(), 'TENANT_ADMIN', null);
    expect(await asApp(tenant, end, [only])).toBe('accepté');
  });

  it('résiste à deux retraits simultanés', async () => {
    const tenant = await make.tenant();
    const first = await make.role(tenant, (await make.member(tenant)).id, 'TENANT_ADMIN', null);
    const second = await make.role(tenant, (await make.member(tenant)).id, 'TENANT_ADMIN', null);
    const other = await database.connect('nt_app');
    const result = await race(
      owner,
      (hold) =>
        inTenant(other, tenant, async () => {
          await other.query(end, [first]);
          await hold();
        }),
      () => asApp(tenant, end, [second]),
    );
    expect(result).toBe(refused);
  });

  it("refuse un niveau d'isolation où le verrou ne suffirait pas", async () => {
    const tenant = await make.tenant();
    const first = await make.role(tenant, (await make.member(tenant)).id, 'TENANT_ADMIN', null);
    await make.role(tenant, (await make.member(tenant)).id, 'TENANT_ADMIN', null);
    const strict = await database.connect('nt_app');
    await strict.query("SET default_transaction_isolation = 'repeatable read'");
    await expect(inTenant(strict, tenant, () => strict.query(end, [first]))).rejects.toThrow('read committed');
  });
});

describe('entités opérationnelles', () => {
  const entity = async (tenant: TenantId) => {
    const node = await make.node(tenant, 'LEGAL_ENTITY');
    const add = `INSERT INTO org.operational_entity (tenant_id, entity_type, org_node_id, label)
      VALUES ($1, 'VEHICLE', $2, 'Entité') RETURNING id`;
    const { rows } = await inTenant(app, tenant, () => app.query<{ id: string }>(add, [tenant, node.id]));
    return rows[0]?.id ?? '';
  };
  const relate = (tenant: TenantId, from: string, to: string) =>
    asApp(
      tenant,
      `INSERT INTO org.entity_relation (tenant_id, from_id, to_id, relation_type) VALUES ($1, $2, $3, 'CARRIES')`,
      [tenant, from, to],
    );

  it('une entité a un type codé et un seul rattachement, un nœud de son client', async () => {
    const [tenant, other] = [await make.tenant(), await make.tenant()];
    const add = (type: string, node: string | null) =>
      asApp(
        tenant,
        `INSERT INTO org.operational_entity (tenant_id, entity_type, org_node_id, label) VALUES ($1, $2, $3, 'E')`,
        [tenant, type, node],
      );
    const node = (await make.node(tenant, 'LEGAL_ENTITY')).id;
    expect(await add('vehicule', node)).toContain('23514');
    expect(await add('VEHICLE', null)).toContain('23502');
    expect(await add('VEHICLE', (await make.node(other, 'LEGAL_ENTITY')).id)).toContain('23503');
    expect(await add('VEHICLE', node)).toBe('accepté');
  });

  it('une relation relie deux entités distinctes, une fois tant qu’elle est ouverte', async () => {
    const tenant = await make.tenant();
    const [a, b] = [await entity(tenant), await entity(tenant)];
    expect(await relate(tenant, a, a)).toBe('23514 entity_relation_distinct_check');
    expect(await relate(tenant, a, b)).toBe('accepté');
    expect(await relate(tenant, a, b)).toBe('23505 entity_relation_open_key');
  });

  it("une relation refuse une entité d'un autre client, à l'une ou l'autre extrémité", async () => {
    const [tenant, other] = [await make.tenant(), await make.tenant()];
    const [mine, theirs] = [await entity(tenant), await entity(other)];
    expect(await relate(tenant, theirs, mine)).toBe('23503 entity_relation_from_fkey');
    expect(await relate(tenant, mine, theirs)).toBe('23503 entity_relation_to_fkey');
  });

  it('une relation terminée ne se rouvre pas et sa fin ne change plus ; une fin saisie en retard est permise', async () => {
    const tenant = await make.tenant();
    const [a, b] = [await entity(tenant), await entity(tenant)];
    await relate(tenant, a, b);
    const end = (value: string) =>
      asApp(tenant, `UPDATE org.entity_relation SET valid_to = ${value} WHERE from_id = $1`, [a]);
    expect(await end("valid_from - interval '1 second'")).toBe('23514 entity_relation_check');
    expect(await end('valid_from')).toBe('accepté');
    expect(await end('NULL')).toBe('23514 entity_relation_only_ends');
    expect(await end("now() + interval '1 day'")).toBe('23514 entity_relation_only_ends');
  });
});
