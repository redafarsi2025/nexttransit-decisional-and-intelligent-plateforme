// Clients, fournisseurs, contrats et chantiers (mission 3.24) avec la vraie base : fiches saisies et importées, dépenses
// reliées par le code, confirmation par une autre personne, dossier de décision ouvert depuis un contrat, noms de
// personnes protégés (loi 18-07), règles tenues par la base en SQL direct, droits par lieu, isolation entre clients.
import {
  createExpenseCategories,
  listExpenses,
  listUnregisteredContracts,
  readCosts,
  recordExpense,
  type Caller as AssetsCaller,
  type NewExpense,
} from '@nexttransit/assets';
import {
  commercialImportRegistry,
  confirmContract,
  createContract,
  createThirdParty,
  listContracts,
  listThirdParties,
  readContract,
  readThirdParty,
  setContractClosed,
  setThirdPartyClosed,
  updateContract,
  updateThirdParty,
  type Caller,
  type NewContract,
  type NewThirdParty,
} from '@nexttransit/commercial';
import { openDatabase, withTenant, type Database, type TenantTransaction } from '@nexttransit/database';
import {
  addEvidence,
  addOption,
  decideCase,
  listCases,
  moveCase,
  openContractCase,
  readCase,
  type Caller as DecisionCaller,
} from '@nexttransit/decision';
import {
  AccessDenied,
  RuleViolation,
  type ContractId,
  type DecisionCaseId,
  type ExpenseCategoryId,
  type LegalEntityId,
  type MembershipId,
  type OrgNodeId,
  type SourceSystemId,
  type TenantId,
  type ThirdPartyId,
  type UserId,
} from '@nexttransit/domain';
import { authorize, membersWith } from '@nexttransit/identity';
import {
  checkBatch,
  createSource,
  depositFile,
  listBatches,
  listRecords,
  mapColumns,
  publishBatch,
  type Caller as ImportCaller,
} from '@nexttransit/ingestion';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startProductDatabase, type ProductDatabase } from './database.ts';
import { baseline, firstAction, strength } from './decision-inputs.ts';
import { fixture, insert } from './fixture.ts';
import { race } from './race.ts';
import { inTenant } from './two-tenants.ts';

let database: ProductDatabase;
let api: Database;
let make: ReturnType<typeof fixture>;
let owner: pg.Client;
let app: pg.Client;
let other: pg.Client;

beforeAll(async () => {
  database = await startProductDatabase();
  api = openDatabase(database.urlOf('nt_app'), {
    maxConnections: 4,
    onError: (error) => {
      throw error;
    },
  });
  make = fixture(await database.connect('nt_owner'));
  owner = await database.connect('nt_owner');
  app = await database.connect('nt_app');
  other = await database.connect('nt_app');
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
  entity: { id: LegalEntityId; nodeId: OrgNodeId };
  site: OrgNodeId;
  siteCode: string;
  otherSite: OrgNodeId;
  admin: Member;
}
interface Callers {
  contracts: Caller;
  decisions: DecisionCaller;
  assets: AssetsCaller;
  import: ImportCaller;
}

async function company(): Promise<Company> {
  const tenant = await make.tenant();
  const entity = await make.legalEntity(tenant);
  const parent = { id: entity.nodeId, type: 'LEGAL_ENTITY' } as const;
  const site = (await make.node(tenant, 'SITE', parent)).id;
  const otherSite = (await make.node(tenant, 'SITE', parent)).id;
  const { rows } = await inTenant(owner, tenant, () =>
    owner.query<{ code: string }>('SELECT code FROM org.org_node WHERE id = $1', [site]),
  );
  const admin = await make.member(tenant);
  await make.role(tenant, admin.id, 'TENANT_ADMIN', null);
  return { tenant, entity, site, siteCode: rows[0]?.code ?? '', otherSite, admin };
}

async function memberWith({ tenant }: Company, role: string, node: OrgNodeId | null = null): Promise<Member> {
  const member = await make.member(tenant);
  await make.role(tenant, member.id, role, node);
  return member;
}

/** Agit comme le fait l'API : client et acteur de la session, droits relus en base. */
function as<T>({ tenant }: Company, member: Member, work: (transaction: TenantTransaction, callers: Callers) => Promise<T>) {
  return withTenant(
    api,
    tenant,
    (transaction) => {
      const authorization = authorize(transaction, { kind: 'MEMBER', membershipId: member.id });
      const caller: Caller & DecisionCaller & AssetsCaller & ImportCaller = {
        membershipId: member.id,
        userId: member.userId,
        channel: 'web',
        self: member.id,
        can: (permission, node) => authorization.can(permission, node),
        visibleNodes: (permission) => authorization.visibleNodes(permission),
        membersWith: (permissions, node) => membersWith(transaction, permissions, node),
      };
      return work(transaction, { contracts: caller, decisions: caller, assets: caller, import: caller });
    },
    { kind: 'MEMBER', membershipId: member.id },
  );
}

async function refusal(work: () => Promise<unknown>): Promise<string> {
  try {
    await work();
    return 'accepté';
  } catch (error) {
    if (error instanceof AccessDenied) return 'refusé';
    if (error instanceof RuleViolation) return error.rule;
    if (error instanceof pg.DatabaseError) return error.constraint ?? error.code ?? 'erreur';
    throw error;
  }
}

const customer: NewThirdParty = { code: 'cl-1', name: 'Société Fictive', customer: true, supplier: false, legalNature: 'COMPANY' };
const contractAt = (nodeId: OrgNodeId, more: Partial<NewContract> = {}): NewContract => ({
  code: 'CT-1',
  kind: 'CONTRACT',
  title: 'Transport de matériaux',
  nodeId,
  party: null,
  startsOn: '2026-01-01',
  endsOn: '2026-12-31',
  agreedAmount: '1200000.50',
  currency: null,
  signedOn: '2025-12-20',
  documentRef: 'Marché 12/2025',
  ...more,
});

const party = (org: Company, more: Partial<NewThirdParty> = {}, member = org.admin) =>
  as(org, member, (t, { contracts }) => createThirdParty(t, contracts, { ...customer, ...more }));
const contract = (org: Company, more: Partial<NewContract> = {}, member = org.admin) =>
  as(org, member, (t, { contracts }) => createContract(t, contracts, contractAt(org.site, more)));
const contractNow = (org: Company, id: ContractId, member = org.admin) =>
  as(org, member, (t, { contracts }) => readContract(t, contracts, id));
const partyNow = (org: Company, id: ThirdPartyId, member = org.admin) =>
  as(org, member, (t, { contracts }) => readThirdParty(t, contracts, id));
/** Modifie la fiche telle qu'elle est, avec ces changements. */
const edit = async (org: Company, id: ContractId, more: Partial<NewContract>, member = org.admin) => {
  const now = await contractNow(org, id);
  await as(org, member, (t, { contracts }) =>
    updateContract(t, contracts, id, {
      kind: now.kind,
      title: now.title,
      nodeId: now.nodeId,
      party: now.party && { side: now.party.side, code: now.party.code },
      startsOn: now.startsOn,
      endsOn: now.endsOn,
      agreedAmount: now.agreedAmount,
      currency: now.currency,
      signedOn: now.signedOn,
      documentRef: now.documentRef,
      ...more,
      version: now.version,
    }),
  );
};
const confirm = async (org: Company, id: ContractId, member: Member) => {
  const { version } = await contractNow(org, id);
  await as(org, member, (t, { contracts }) => confirmContract(t, contracts, id, { version }));
};
const setClosed = async (org: Company, id: ContractId, closed: boolean, member = org.admin) => {
  const { version } = await contractNow(org, id);
  await as(org, member, (t, { contracts }) => setContractClosed(t, contracts, id, { closed, version }));
};
const tomorrow = () => new Date(Date.now() + 86_400_000);
const openOn = (org: Company, contractId: ContractId, member = org.admin) =>
  as(org, member, (t, { decisions }) =>
    openContractCase(t, decisions, { contractId, question: 'Faut-il reconduire ce contrat ?', dueAt: tomorrow() }),
  );
/** Un contrat complet, avec son client, confirmé par une autre personne si demandé. */
async function signed(org: Company, { confirmed }: { confirmed: boolean }) {
  await party(org);
  const id = await contract(org, { party: { side: 'CUSTOMER', code: 'CL-1' } });
  const reviewer = await memberWith(org, 'EXECUTIVE');
  if (confirmed) await confirm(org, id, reviewer);
  return { id, reviewer };
}
const options = (org: Company, caseId: DecisionCaseId) =>
  as(org, org.admin, async (t, { decisions }) => {
    const common = { consequences: 'Conséquence fictive', estimatedCost: null, estimatedDelayHours: null };
    await addOption(t, decisions, caseId, { ...common, kind: 'ACT', summary: 'Renégocier le prix' });
    await addOption(t, decisions, caseId, { ...common, kind: 'DO_NOTHING', summary: 'Laisser courir' });
  });
const submit = (org: Company, caseId: DecisionCaseId, reliability: 'LOW' | 'MEDIUM') =>
  as(org, org.admin, (t, { decisions }) => moveCase(t, decisions, caseId, { to: 'PREPARED', reliability, ...strength }));
const caseNow = (org: Company, caseId: DecisionCaseId, member = org.admin) =>
  as(org, member, (t, { decisions }) => readCase(t, decisions, caseId));
const choose = async (org: Company, caseId: DecisionCaseId, kind: 'ACT' | 'DO_NOTHING', member: Member) => {
  const { version, options: all } = await caseNow(org, caseId);
  const option = all.find((one) => one.kind === kind);
  if (!option) throw new Error('Option absente');
  return as(org, member, (t, { decisions }) =>
    decideCase(t, decisions, caseId, {
      kind: 'CHOICE',
      optionId: option.id,
      caseVersion: version,
      reason: 'Motif fictif',
      expectedEffect: 'Effet fictif',
      reviewOn: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10),
      baseline,
      action: kind === 'DO_NOTHING' ? null : firstAction(org.admin.id),
    }),
  );
};

/** SQL direct de l'application, sans le module : la base seule tient la règle. */
const direct = (client: pg.Client, org: Company, member: Member | null, query: string, values: unknown[] = []) =>
  inTenant(client, org.tenant, async () => {
    if (member) {
      await client.query("SELECT set_config('app.actor_kind', 'MEMBER', true), set_config('app.actor_id', $1, true)", [member.id]);
    }
    return client.query(query, values);
  });

describe('fiches de clients et de fournisseurs', () => {
  it('une fiche se crée, se corrige et se lit ; son code est canonique, unique et ne change pas', async () => {
    const org = await company();
    const id = await party(org, { code: ' cl  1 ', name: '  Société   Fictive ' });
    expect(await partyNow(org, id)).toEqual({
      id,
      code: 'CL 1',
      name: 'Société Fictive',
      customer: true,
      supplier: false,
      legalNature: 'COMPANY',
      sameName: 0,
      imported: false,
      closed: false,
      version: 1,
    });
    expect(await refusal(() => party(org, { code: 'CL 1', name: 'Autre' }))).toBe('commercial.party_exists');
    expect(await refusal(() => party(org, { code: 'CL-2', customer: false }))).toBe('commercial.role_required');
    expect(await refusal(() => party(org, { code: 'CL-2', name: ' ' }))).toBe('commercial.name_invalid');
    const change = (version: number) =>
      as(org, org.admin, (t, { contracts }) =>
        updateThirdParty(t, contracts, id, { name: 'Nouveau nom', customer: true, supplier: true, legalNature: null, version }),
      );
    await change(1);
    expect(await partyNow(org, id)).toMatchObject({ name: 'Nouveau nom', supplier: true, legalNature: null, version: 2 });
    // Deux personnes sur la même fiche : la seconde relit d'abord.
    expect(await refusal(() => change(1))).toBe('commercial.record_changed');
  });

  it('un rôle utilisé par un contrat ne se retire pas ; un tiers fermé garde ses contrats et n’en reçoit plus', async () => {
    const org = await company();
    const id = await party(org);
    const contractId = await contract(org, { party: { side: 'CUSTOMER', code: 'CL-1' } });
    const update = (customerRole: boolean, supplier: boolean) => async () => {
      const { version } = await partyNow(org, id);
      await as(org, org.admin, (t, { contracts }) =>
        updateThirdParty(t, contracts, id, { ...customer, customer: customerRole, supplier, version }),
      );
    };
    expect(await refusal(update(false, true))).toBe('commercial.party_role_used');
    const close = async (closed: boolean) => {
      const { version } = await partyNow(org, id);
      await as(org, org.admin, (t, { contracts }) => setThirdPartyClosed(t, contracts, id, { closed, version }));
    };
    await close(true);
    expect((await partyNow(org, id)).closed).toBe(true);
    expect(await refusal(update(true, true))).toBe('commercial.record_closed');
    const second = { code: 'CT-2', party: { side: 'CUSTOMER', code: 'CL-1' } } as const;
    expect(await refusal(() => contract(org, second))).toBe('commercial.party_closed');
    await edit(org, contractId, { title: 'Intitulé corrigé' }); // son contrat se corrige encore
    await close(false);
    await contract(org, second);
  });

  it('le nom d’une personne n’entre ni au journal d’audit ni dans un dossier, et sa lecture s’inscrit au carnet', async () => {
    const org = await company();
    const person = await party(org, { code: 'P-1', name: 'Personne Fictive', legalNature: 'INDIVIDUAL' });
    const unsaid = await party(org, { code: 'P-2', name: 'Nature Non Dite', legalNature: null });
    const firm = await party(org, { code: 'P-3' });
    const id = await contract(org, { party: { side: 'CUSTOMER', code: 'P-1' } });
    const reader = await memberWith(org, 'AUDITOR');
    await as(org, reader, (t, { contracts }) => listThirdParties(t, contracts, { limit: 10 }));
    await as(org, reader, (t, { contracts }) => listContracts(t, contracts, { limit: 10 }));
    const { rows: read } = await inTenant(owner, org.tenant, () =>
      owner.query<{ subject_id: string; count: number }>(
        `SELECT subject_id, count(*)::integer AS count FROM privacy.processing_activity_log
         WHERE operation = 'READ' AND subject_type = 'third_party' AND actor_id = $1 GROUP BY subject_id`,
        [reader.id],
      ),
    );
    // La personne deux fois : la liste des tiers, puis son contrat. La nature non dite est protégée ; la société, non.
    expect(new Map(read.map((row) => [row.subject_id, row.count]))).toEqual(new Map([[person, 2], [unsaid, 1]]));
    expect(read.some(({ subject_id }) => subject_id === firm)).toBe(false);
    const { rows: collected } = await inTenant(owner, org.tenant, () =>
      owner.query<{ subject_id: string }>(
        `SELECT subject_id FROM privacy.processing_activity_log WHERE operation = 'COLLECT' AND subject_type = 'third_party'`,
      ),
    );
    expect(collected.map(({ subject_id }) => subject_id).sort()).toEqual([person, unsaid].sort());
    // Lire la fiche du contrat montre aussi le nom ; corriger un tiers, c'est le collecter de nouveau.
    const entries = async (operation: 'READ' | 'COLLECT') => {
      const { rows } = await inTenant(owner, org.tenant, () =>
        owner.query<{ count: number }>(
          `SELECT count(*)::integer AS count FROM privacy.processing_activity_log
           WHERE operation = $1 AND subject_id = $2 AND subject_type = 'third_party'`,
          [operation, person],
        ),
      );
      return rows[0]?.count ?? 0;
    };
    const [reads, collects] = [await entries('READ'), await entries('COLLECT')];
    await contractNow(org, id, reader);
    expect(await entries('READ')).toBe(reads + 1);
    await as(org, org.admin, (t, { contracts }) =>
      updateThirdParty(t, contracts, person, { ...customer, name: 'Personne Fictive Bis', legalNature: 'INDIVIDUAL', version: 1 }),
    );
    expect(await entries('COLLECT')).toBe(collects + 1);
    await openOn(org, id);
    const { rows } = await inTenant(owner, org.tenant, () =>
      owner.query<{ audit: string; snapshot: string }>(
        `SELECT (SELECT string_agg(to_jsonb(a)::text, ' ') FROM ops.audit_log a) AS audit,
          (SELECT string_agg(i.snapshot::text, ' ') FROM decision.case_item i) AS snapshot`,
      ),
    );
    expect(rows[0]?.audit).toContain('P-1');
    expect(rows[0]?.audit).not.toMatch(/Personne Fictive|PERSONNE FICTIVE|Nature Non Dite/);
    expect(rows[0]?.snapshot).toContain('P-1');
    expect(rows[0]?.snapshot).not.toContain('Fictive');
  });
});

describe('fiches de contrats et de chantiers', () => {
  it('une fiche garde ce qui est dit, et « non renseigné » pour le reste', async () => {
    const org = await company();
    await party(org);
    const full = await contract(org, { party: { side: 'CUSTOMER', code: 'cl-1' } });
    expect(await contractNow(org, full)).toMatchObject({
      kind: 'CONTRACT',
      code: 'CT-1',
      nodeId: org.site,
      party: { code: 'CL-1', name: 'Société Fictive', side: 'CUSTOMER' },
      startsOn: '2026-01-01',
      endsOn: '2026-12-31',
      agreedAmount: '1200000.5',
      currency: 'DZD',
      signedOn: '2025-12-20',
      confirmed: false,
      closed: false,
      imported: false,
      writtenByMe: true,
      version: 1,
    });
    const bare = await contract(org, {
      code: 'CH-1',
      kind: 'WORKSITE',
      startsOn: null,
      endsOn: null,
      agreedAmount: null,
      currency: 'EUR',
      signedOn: null,
      documentRef: ' ',
    });
    expect(await contractNow(org, bare)).toMatchObject({
      kind: 'WORKSITE',
      party: null,
      startsOn: null,
      endsOn: null,
      agreedAmount: null,
      currency: null,
      signedOn: null,
      documentRef: null,
    });
    const codes = (await as(org, org.admin, (t, { contracts }) => listContracts(t, contracts, { limit: 10 }))).map((one) => one.code);
    expect(codes).toEqual(['CH-1', 'CT-1']);
    const after = await as(org, org.admin, (t, { contracts }) => listContracts(t, contracts, { after: bare, limit: 10 }));
    expect(after.map((one) => one.code)).toEqual(['CT-1']);
    const { id: partyId } = (await contractNow(org, full)).party ?? {};
    const his = await as(org, org.admin, (t, { contracts }) => listContracts(t, contracts, { partyId, limit: 10 }));
    expect(his.map((one) => one.id)).toEqual([full]);
  });

  it('une valeur fausse se refuse avec son motif', async () => {
    const org = await company();
    await party(org);
    await contract(org, { code: 'PRIS' });
    const attempts: [Partial<NewContract>, string][] = [
      [{ code: 'pris' }, 'commercial.contract_exists'],
      [{ code: ' ' }, 'commercial.code_invalid'],
      [{ title: '' }, 'commercial.name_invalid'],
      [{ startsOn: '2026-02-30' }, 'commercial.date_invalid'],
      [{ startsOn: '0226-02-03' }, 'commercial.date_invalid'],
      [{ startsOn: '2026-06-01', endsOn: '2026-05-31' }, 'commercial.period_reversed'],
      [{ agreedAmount: '0' }, 'commercial.amount_invalid'],
      [{ currency: 'dinar' }, 'commercial.currency_invalid'],
      [{ signedOn: '2999-01-01' }, 'commercial.signed_future'],
      [{ party: { side: 'CUSTOMER', code: 'INCONNU' } }, 'commercial.party_unknown'],
      [{ party: { side: 'SUPPLIER', code: 'CL-1' } }, 'commercial.party_role'],
    ];
    for (const [more, expected] of attempts) {
      expect(await refusal(() => contract(org, { code: 'NOUVEAU', ...more })), expected).toBe(expected);
    }
    const team = await make.node(org.tenant, 'TEAM', { id: org.site, type: 'SITE' });
    expect(await refusal(() => contract(org, { code: 'NOUVEAU', nodeId: team.id }))).toBe('commercial.place_refused');
    const id = await contract(org, { code: 'NOUVEAU' });
    expect(await refusal(() => edit(org, id, { nodeId: team.id }))).toBe('commercial.place_refused');
  });

  it('« signature future » se juge dans le fuseau du client', async () => {
    // Le jour des îles de la Ligne est toujours en avance d'au moins un jour sur celui des Samoa américaines (25 heures d'écart).
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Kiritimati' }).format(new Date());
    const signedThere = async (timezone: string) => {
      const org = await company();
      await inTenant(owner, org.tenant, () =>
        owner.query('UPDATE iam.tenant SET timezone = $2 WHERE tenant_id = $1', [org.tenant, timezone]),
      );
      return refusal(() => contract(org, { startsOn: null, endsOn: null, signedOn: day }));
    };
    expect(await signedThere('Pacific/Kiritimati')).toBe('accepté');
    expect(await signedThere('Pacific/Pago_Pago')).toBe('commercial.signed_future');
  });

  it('une personne qui n’a rien écrit confirme ; un changement de contenu efface la confirmation', async () => {
    const org = await company();
    await party(org);
    const id = await contract(org, { party: { side: 'CUSTOMER', code: 'CL-1' } });
    const [finance, executive] = [await memberWith(org, 'FINANCE_EXECUTIVE'), await memberWith(org, 'EXECUTIVE')];
    expect(await refusal(() => confirm(org, id, org.admin))).toBe('commercial.confirm_own');
    await edit(org, id, { title: 'Corrigé par la finance' }, finance);
    // La seconde personne a écrit aussi : ni elle ni la première ne confirme.
    expect(await refusal(() => confirm(org, id, finance))).toBe('commercial.confirm_own');
    expect(await refusal(() => confirm(org, id, org.admin))).toBe('commercial.confirm_own');
    await confirm(org, id, executive);
    expect(await contractNow(org, id, executive)).toMatchObject({ confirmed: true, confirmedByMe: true, writtenByMe: false });
    expect(await refusal(() => confirm(org, id, executive))).toBe('commercial.already_confirmed');
    // Changer de lieu ne change pas ce que dit le document.
    await edit(org, id, { nodeId: org.otherSite });
    expect(await contractNow(org, id)).toMatchObject({ confirmed: true, nodeId: org.otherSite });
    // Réenregistrer la même fiche ne change rien, ni sa version.
    const { version } = await contractNow(org, id);
    await edit(org, id, {});
    expect(await contractNow(org, id)).toMatchObject({ confirmed: true, version });
    await edit(org, id, { agreedAmount: '999' });
    expect(await contractNow(org, id)).toMatchObject({ confirmed: false, confirmedAt: null });
  });

  it('sans document signé, ou sans tiers pour un contrat, il n’y a rien à confirmer', async () => {
    const org = await company();
    const executive = await memberWith(org, 'EXECUTIVE');
    await party(org);
    const withParty = { party: { side: 'CUSTOMER', code: 'CL-1' } } as const;
    const attempts: [Partial<NewContract>, string][] = [
      [{ ...withParty, signedOn: null }, 'commercial.confirm_incomplete'],
      [{ ...withParty, documentRef: null }, 'commercial.confirm_incomplete'],
      [{}, 'commercial.confirm_incomplete'],
      [withParty, 'accepté'],
      // Un chantier peut être pour l'entreprise elle-même.
      [{ kind: 'WORKSITE' }, 'accepté'],
    ];
    for (const [index, [more, expected]] of attempts.entries()) {
      const id = await contract(org, { code: `CT-${String(index)}`, ...more });
      expect(await refusal(() => confirm(org, id, executive)), String(index)).toBe(expected);
    }
  });

  it('on confirme et on modifie ce qu’on a lu', async () => {
    const org = await company();
    const { id, reviewer } = await signed(org, { confirmed: false });
    const { version } = await contractNow(org, id);
    await edit(org, id, { agreedAmount: '5' });
    const stale = as(org, reviewer, (t, { contracts }) => confirmContract(t, contracts, id, { version }));
    expect(await refusal(() => stale)).toBe('commercial.record_changed');
  });

  it('fermée, une fiche ne change plus et n’ouvre plus de dossier ; elle se rouvre', async () => {
    const org = await company();
    const { id, reviewer } = await signed(org, { confirmed: true });
    await setClosed(org, id, true);
    expect(await contractNow(org, id)).toMatchObject({ closed: true, confirmed: true });
    expect(await refusal(() => edit(org, id, { title: 'Autre' }))).toBe('commercial.record_closed');
    expect(await refusal(() => confirm(org, id, reviewer))).toBe('commercial.record_closed');
    expect(await refusal(() => openOn(org, id))).toBe('decision.contract_closed');
    await setClosed(org, id, false);
    expect(await contractNow(org, id)).toMatchObject({ closed: false, closedAt: null });
    await openOn(org, id);
  });
});

describe('dépenses et contrats', () => {
  const wagesAndFuel = (org: Company) =>
    as(org, org.admin, (t, { assets }) =>
      createExpenseCategories(t, assets, [
        { nature: 'FUEL', name: 'Gasoil' },
        { nature: 'PAYROLL', name: 'Salaires' },
      ]),
    );
  const spend = (org: Company, categoryId: ExpenseCategoryId | undefined, more: Partial<NewExpense> = {}, member = org.admin) =>
    as(org, member, (t, { assets }) =>
      recordExpense(t, assets, {
        spentOn: '2026-03-10',
        categoryId: categoryId as ExpenseCategoryId,
        amount: '100',
        currency: null,
        assetCode: null,
        nodeId: org.site,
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
  const issue = (severity: 'AMBER' | 'RED') => ({ code: 'UNKNOWN_CONTRACT', severity, field: 'contract_code' });

  it('un code sans fiche se signale ; la dépense rejoint la fiche dès qu’elle existe', async () => {
    const org = await company();
    const [fuel, wages] = await wagesAndFuel(org);
    expect(await spend(org, fuel, { contractCode: 'ct-1' })).toEqual({ outcome: 'NEEDS_ACCEPTANCE', issues: [issue('AMBER')] });
    const accepted = await spend(org, fuel, { contractCode: 'ct-1', acceptedIssues: ['UNKNOWN_CONTRACT'] });
    expect(accepted.outcome).toBe('RECORDED');
    // Des salaires sous un code libre pourraient nommer quelqu'un : la fiche d'abord.
    expect(await spend(org, wages, { contractCode: 'CT-1' })).toEqual({ outcome: 'REFUSED', issues: [issue('RED')] });
    const missing = () => as(org, org.admin, (t, { assets }) => listUnregisteredContracts(t, assets, { limit: 10 }));
    // Une dépense sans contrat n'est pas « un code sans fiche », même quand aucune fiche n'existe.
    expect((await spend(org, fuel, { amount: '55' })).outcome).toBe('RECORDED');
    expect(await missing()).toEqual([
      { code: 'CT-1', count: 1, firstOn: '2026-03-10', lastOn: '2026-03-10', totals: [{ currency: 'DZD', amount: '100' }] },
    ]);
    const id = await contract(org);
    expect(await missing()).toEqual([]);
    expect((await spend(org, wages, { contractCode: 'CT-1', amount: '40' })).outcome).toBe('RECORDED');
    const page = await as(org, org.admin, (t, { assets }) => listExpenses(t, assets, { contractCode: 'CT-1' }, { limit: 10 }));
    expect(page.expenses.map(({ contractId }) => contractId)).toEqual([id, id]);
    expect(page.totals).toEqual([{ currency: 'DZD', amount: '140', count: 2 }]);
    const costs = await as(org, org.admin, (t, { assets }) =>
      readCosts(t, assets, { from: '2026-01-01', to: '2026-12-31', assetLimit: 10 }),
    );
    expect(costs.currencies[0]?.contracts).toEqual([
      { contractCode: 'CT-1', contractId: id, title: 'Transport de matériaux', amount: '140', count: 2, monthsFilled: 1 },
      { contractCode: null, contractId: null, title: null, amount: '55', count: 1, monthsFilled: 1 },
    ]);
    // Une facture tardive se rattache encore à une fiche fermée, sans avertissement.
    await setClosed(org, id, true);
    expect((await spend(org, fuel, { contractCode: 'CT-1', amount: '7' })).outcome).toBe('RECORDED');
  });

  it('la fiche d’un lieu qu’une personne ne lit pas reste invisible : ni identifiant, ni intitulé', async () => {
    const org = await company();
    const [fuel] = await wagesAndFuel(org);
    await contract(org, { nodeId: org.otherSite });
    await spend(org, fuel, { contractCode: 'CT-1' });
    const local = await memberWith(org, 'FLEET_MANAGER', org.site);
    const page = await as(org, local, (t, { assets }) => listExpenses(t, assets, {}, { limit: 10 }));
    expect(page.expenses).toMatchObject([{ contractCode: 'CT-1', contractId: null }]);
    const costs = await as(org, local, (t, { assets }) =>
      readCosts(t, assets, { from: '2026-01-01', to: '2026-12-31', assetLimit: 10 }),
    );
    expect(costs.currencies[0]?.contracts).toMatchObject([{ contractCode: 'CT-1', contractId: null, title: null }]);
    expect(await spend(org, fuel, { contractCode: 'CT-1', amount: '8' }, local)).toEqual({
      outcome: 'NEEDS_ACCEPTANCE',
      issues: [issue('AMBER')],
    });
  });

  it('les dépenses d’un fournisseur se retrouvent par sa fiche, sans son nom dans la demande', async () => {
    const org = await company();
    const [fuel] = await wagesAndFuel(org);
    const id = await party(org, { code: 'F-1', name: 'Pièces Fictives', customer: false, supplier: true });
    await spend(org, fuel, { supplier: 'PIECES  fictives' });
    await spend(org, fuel, { supplier: 'Autre', amount: '9' });
    const page = await as(org, org.admin, (t, { assets }) => listExpenses(t, assets, { supplierId: id }, { limit: 10 }));
    expect(page.totals).toEqual([{ currency: 'DZD', amount: '100', count: 1 }]);
    await party(org, { code: 'F-2', name: 'Pieces fictives', customer: false, supplier: true });
    expect((await partyNow(org, id)).sameName).toBe(1);
  });
});

describe('import de tiers et de contrats', () => {
  /** Deux personnes pour un même fichier : l'une le dépose, l'autre en associe les colonnes. */
  interface Hands {
    depositor: Member;
    mapper: Member;
  }
  const deposit = async (org: Company, kind: 'THIRD_PARTY' | 'CONTRACT', lines: string[], by: Member | Hands = org.admin) => {
    const sourceId = await as(org, org.admin, (t, callers) =>
      createSource(t, callers.import, { name: `Fichier ${crypto.randomUUID()}`, sourceLevel: 'N0', ownerId: org.admin.id, expectedEvery: null }),
    );
    return depositIn(org, sourceId, kind, lines, by);
  };
  const depositIn = async (org: Company, sourceId: SourceSystemId, kind: 'THIRD_PARTY' | 'CONTRACT', lines: string[], by: Member | Hands = org.admin) => {
    const { depositor: member, mapper } = 'depositor' in by ? by : { depositor: by, mapper: by };
    const { batchId } = await as(org, member, (t, callers) =>
      depositFile(
        t,
        callers.import,
        { sourceId, kind, legalEntityId: org.entity.id, siteNodeId: null, fileName: 'fiches.csv', bytes: Buffer.from(lines.join('\n')) },
        { maxBytes: 1_000_000, maxRows: 1000 },
      ),
    );
    const names = (lines[0] ?? '').split(';');
    await as(org, mapper, (t, callers) =>
      mapColumns(t, callers.import, batchId, {
        fields: Object.fromEntries(names.map((name) => [name, name])),
        dateOrder: 'DMY',
        decimalSeparator: ',',
      }),
    );
    const registry = (callers: Callers) => commercialImportRegistry(callers.contracts);
    await as(org, member, (t, callers) => checkBatch(t, callers.import, batchId, registry(callers)));
    return {
      issues: async (reader = member) =>
        (await as(org, reader, (t, callers) => listRecords(t, callers.import, batchId, { limit: 100 }))).map(({ issues }) =>
          issues.map(({ code, severity }) => `${severity} ${code}`),
        ),
      publish: (acceptedWarnings = 0, publisher = member) =>
        as(org, publisher, (t, callers) => publishBatch(t, callers.import, batchId, { acceptedWarnings }, registry(callers))),
    };
  };

  it('deux fichiers créent les tiers puis les contrats, avec leur origine ; redéposés, ils ne créent rien', async () => {
    const org = await company();
    const partyLines = [
      'party_code;name;is_customer;is_supplier;is_individual',
      'C1;Client Un;oui;non;non',
      'F1;Fournisseur Un;;oui;oui',
      'X1;Nature Tue;oui;;',
    ];
    const sourceId = await as(org, org.admin, (t, callers) =>
      createSource(t, callers.import, { name: 'Tiers', sourceLevel: 'N1', ownerId: org.admin.id, expectedEvery: null }),
    );
    const parties = await depositIn(org, sourceId, 'THIRD_PARTY', partyLines);
    expect(await parties.issues()).toEqual([[], [], []]);
    expect((await parties.publish()).outcome).toBe('PUBLISHED');
    const listed = await as(org, org.admin, (t, { contracts }) => listThirdParties(t, contracts, { limit: 10 }));
    expect(listed).toMatchObject([
      { code: 'C1', customer: true, supplier: false, legalNature: 'COMPANY', imported: true },
      { code: 'F1', customer: false, supplier: true, legalNature: 'INDIVIDUAL' },
      { code: 'X1', customer: true, supplier: false, legalNature: null },
    ]);
    const again = await depositIn(org, sourceId, 'THIRD_PARTY', partyLines);
    // Déjà publiées : chaque ligne le signale, et une personne l'accepte.
    expect((await again.publish(3)).counts.DUPLICATE).toBe(3);
    const contracts = await deposit(org, 'CONTRACT', [
      'contract_code;title;is_worksite;customer_code;supplier_code;site_code;starts_on;ends_on;amount;currency;signed_on;document_ref',
      `ct-9;Transport;;C1;;${org.siteCode};01/02/2026;31/12/2026;1500,75;;15/01/2026;M 1`,
      'CH-9;Chantier fictif;oui;;;;;;;DZD;;',
    ]);
    expect(await contracts.issues()).toEqual([[], []]);
    expect((await contracts.publish()).outcome).toBe('PUBLISHED');
    const now = await as(org, org.admin, (t, caller) => listContracts(t, caller.contracts, { limit: 10 }));
    // Un import ne confirme rien ; sans site, la fiche se rattache à l'entité juridique du lot.
    expect(now).toMatchObject([
      { code: 'CH-9', kind: 'WORKSITE', nodeId: org.entity.nodeId, agreedAmount: null, currency: null, party: null, confirmed: false },
      { code: 'CT-9', kind: 'CONTRACT', nodeId: org.site, agreedAmount: '1500.75', currency: 'DZD', startsOn: '2026-02-01', imported: true, confirmed: false },
    ]);
  });

  it('qui a déposé le fichier ou associé ses colonnes ne confirme pas la fiche, même publiée par une autre personne', async () => {
    const org = await company();
    const [depositor, mapper, publisher] = [org.admin, await memberWith(org, 'TENANT_ADMIN'), await memberWith(org, 'TENANT_ADMIN')];
    const batch = await deposit(org, 'CONTRACT', ['contract_code;title;is_worksite;signed_on;document_ref', 'CH-1;Chantier;oui;01/02/2026;M 1'], {
      depositor,
      mapper,
    });
    expect((await batch.publish(0, publisher)).outcome).toBe('PUBLISHED');
    const [found] = await as(org, publisher, (t, { contracts }) => listContracts(t, contracts, { limit: 1 }));
    if (!found) throw new Error('Fiche absente');
    for (const member of [depositor, mapper, publisher]) {
      expect((await contractNow(org, found.id, member)).writtenByMe).toBe(true);
      expect(await refusal(() => confirm(org, found.id, member))).toBe('commercial.confirm_own');
    }
    await confirm(org, found.id, await memberWith(org, 'EXECUTIVE'));
    expect((await contractNow(org, found.id)).confirmed).toBe(true);
  });

  it('un fichier de tiers s’inscrit au carnet à son dépôt et à chaque lecture de ses lignes, même jamais publié', async () => {
    const org = await company();
    const entries = async () => {
      const { rows } = await inTenant(owner, org.tenant, () =>
        owner.query<{ entry: string }>(
          `SELECT operation || ' ' || actor_id AS entry FROM privacy.processing_activity_log
           WHERE subject_type = 'ingestion_batch' ORDER BY at, id`,
        ),
      );
      return rows.map(({ entry }) => entry);
    };
    const parties = await deposit(org, 'THIRD_PARTY', ['party_code;name;is_customer', 'P1;Personne Fictive;oui']);
    expect(await entries()).toEqual([`COLLECT ${org.admin.id}`]);
    const reader = await memberWith(org, 'TENANT_ADMIN');
    await parties.issues(reader);
    expect(await entries()).toEqual([`COLLECT ${org.admin.id}`, `READ ${reader.id}`]);
    // Un fichier de contrats ne cite les tiers que par leur code.
    const contracts = await deposit(org, 'CONTRACT', ['contract_code;title', 'A1;T']);
    await contracts.issues(reader);
    expect(await entries()).toHaveLength(2);
  });

  it('chaque ligne fausse dit pourquoi', async () => {
    const org = await company();
    await party(org, { code: 'C1' });
    await contract(org, { code: 'PRIS' });
    const parties = await deposit(org, 'THIRD_PARTY', [
      'party_code;name;is_customer;is_supplier',
      'c1;Autre;oui;',
      'C2;Sans rôle;;non',
      'C3;SOCIETE fictive;oui;',
      'C4;Nouveau;oui;',
      'C5;nouveau;oui;',
      // Un nom fait seulement de signes : la ligne le dit, la publication n'échoue pas sans explication.
      'C6;\u0301\u0302;oui;',
    ]);
    expect(await parties.issues()).toEqual([
      ['RED PARTY_EXISTS'],
      ['RED PARTY_ROLE_REQUIRED'],
      ['AMBER PARTY_SAME_NAME'],
      [],
      ['AMBER PARTY_SAME_NAME'],
      ['RED VALUE_REFUSED'],
    ]);
    expect((await parties.publish(2)).outcome).toBe('BLOCKED');
    const closed = await party(org, { code: 'FERME', name: 'Fermé' });
    await as(org, org.admin, (t, { contracts }) => setThirdPartyClosed(t, contracts, closed, { closed: true, version: 1 }));
    const contracts = await deposit(org, 'CONTRACT', [
      'contract_code;title;customer_code;supplier_code;site_code;starts_on;ends_on;amount;currency;signed_on',
      'pris;T;;;;;;;;',
      'A1;T;C1;C1;;;;;;',
      'A2;T;INCONNU;;;;;;;',
      'A3;T;;C1;;;;;;',
      'A4;T;FERME;;;;;;;',
      'A5;T;;;AILLEURS;;;;;',
      'A6;T;;;;02/01/2026;01/01/2026;;;',
      'A7;T;;;;;;0;;',
      'A8;T;;;;;;5;EURO;',
      'A9;T;;;;;;;;01/01/2999',
      'B1;T;;;;;;;;',
    ]);
    expect(await contracts.issues()).toEqual([
      ['RED CONTRACT_EXISTS'],
      ['RED TWO_PARTIES', 'RED PARTY_ROLE'],
      ['RED UNKNOWN_PARTY'],
      ['RED PARTY_ROLE'],
      ['RED PARTY_CLOSED'],
      ['RED UNKNOWN_CONTRACT_SITE'],
      ['RED PERIOD_REVERSED'],
      ['RED VALUE_REFUSED'],
      ['RED VALUE_REFUSED'],
      ['RED FUTURE_DATE'],
      [],
    ]);
  });

  it('importer des fiches demande le droit de les gérer ; un lot de contrats reste invisible à qui ne lit pas les contrats', async () => {
    const org = await company();
    await deposit(org, 'CONTRACT', ['contract_code;title', 'A1;T']);
    // Le chef de parc importe des actifs et lit les contrats, sans les gérer.
    const manager = await memberWith(org, 'FLEET_MANAGER');
    expect(await refusal(() => deposit(org, 'CONTRACT', ['contract_code;title', 'A2;T'], manager))).toBe('refusé');
    expect(await refusal(() => deposit(org, 'THIRD_PARTY', ['party_code;name', 'A2;T'], manager))).toBe('refusé');
    const seen = (member: Member) =>
      as(org, member, (t) => listBatches(t, authorize(t, { kind: 'MEMBER', membershipId: member.id }).visibleNodes));
    expect(await seen(org.admin)).toHaveLength(1);
    await owner.query(`INSERT INTO iam.role VALUES ('ESSAI_IMPORT') ON CONFLICT DO NOTHING`);
    await owner.query(`INSERT INTO iam.role_permission VALUES ('ESSAI_IMPORT', 'import.read') ON CONFLICT DO NOTHING`);
    expect(await seen(await memberWith(org, 'ESSAI_IMPORT'))).toEqual([]);
  });
});

describe('dossier de décision ouvert depuis un contrat', () => {
  it('la fiche devient la première preuve ; confirmée, elle permet d’agir', async () => {
    const org = await company();
    const { id, reviewer } = await signed(org, { confirmed: true });
    const { caseId, number } = await openOn(org, id);
    expect(number).toBe(1);
    const opened = await caseNow(org, caseId);
    expect(opened).toMatchObject({
      assetId: null,
      origin: null,
      contract: { id, code: 'CT-1', kind: 'CONTRACT' },
      contractNow: { confirmed: true, closed: false, changed: false },
    });
    expect(opened.evidence).toMatchObject([
      {
        kind: 'CONTRACT',
        contractId: id,
        contractKind: 'CONTRACT',
        code: 'CT-1',
        title: 'Transport de matériaux',
        side: 'CUSTOMER',
        partyCode: 'CL-1',
        startsOn: '2026-01-01',
        endsOn: '2026-12-31',
        agreedAmount: '1200000.50',
        currency: 'DZD',
        signedOn: '2025-12-20',
        documentRef: 'Marché 12/2025',
        closed: false,
        corroborated: true,
      },
    ]);
    await options(org, caseId);
    await submit(org, caseId, 'MEDIUM');
    await choose(org, caseId, 'ACT', reviewer);
    const decided = await caseNow(org, caseId);
    expect(decided.status).toBe('DECIDED');
    const { rows } = await inTenant(owner, org.tenant, () =>
      owner.query<{ inputs: Record<string, unknown> }>('SELECT inputs FROM decision.decision WHERE case_id = $1', [caseId]),
    );
    expect(rows[0]?.inputs).toMatchObject({
      format: 'case_inputs/5',
      contractId: id,
      originDefectId: null,
      contractNow: { code: 'CT-1', partyCode: 'CL-1', confirmed: true, version: 2 },
      evidence: [{ kind: 'CONTRACT', contractId: id, sourceVersion: 2 }],
    });
    expect(JSON.stringify(rows[0]?.inputs)).not.toContain('Fictive');
    // L'événement d'ouverture porte le lieu du contrat.
    const { rows: events } = await inTenant(owner, org.tenant, () =>
      owner.query<{ event_type: string; org_scope: string; legal_entity_id: string }>(
        `SELECT event_type, org_scope, legal_entity_id FROM events.outbox_event WHERE source_module = 'decision' ORDER BY occurred_at`,
      ),
    );
    expect(events).toEqual(
      ['DecisionCaseOpened', 'DecisionApproved'].map((event_type) => ({ event_type, org_scope: org.site, legal_entity_id: org.entity.id })),
    );
  });

  it('non confirmée, la fiabilité reste basse : inspecter ou s’abstenir', async () => {
    const org = await company();
    const { id, reviewer } = await signed(org, { confirmed: false });
    const { caseId } = await openOn(org, id);
    await options(org, caseId);
    expect(await refusal(() => submit(org, caseId, 'MEDIUM'))).toBe('decision.contract_unconfirmed');
    // Un autre fait ne rend pas la fiche plus sûre.
    await as(org, org.admin, (t, { decisions }) => addEvidence(t, decisions, caseId, { kind: 'STATEMENT', statement: 'Un fait' }));
    expect(await refusal(() => submit(org, caseId, 'MEDIUM'))).toBe('decision.contract_unconfirmed');
    // Confirmée après l'ouverture : on la relève de nouveau, telle qu'elle est.
    await confirm(org, id, reviewer);
    expect(await refusal(() => submit(org, caseId, 'MEDIUM'))).toBe('decision.contract_changed');
    expect((await caseNow(org, caseId)).contractNow).toEqual({ confirmed: true, closed: false, changed: true });
    const refresh = () => as(org, org.admin, (t, { decisions }) => addEvidence(t, decisions, caseId, { kind: 'CONTRACT' }));
    await refresh();
    expect(await refusal(refresh)).toBe('decision.evidence_exists');
    await submit(org, caseId, 'MEDIUM');
  });

  it('avec une fiabilité basse, on ne choisit pas d’agir', async () => {
    const org = await company();
    const { id, reviewer } = await signed(org, { confirmed: false });
    const { caseId } = await openOn(org, id);
    await options(org, caseId);
    await submit(org, caseId, 'LOW');
    expect(await refusal(() => choose(org, caseId, 'ACT', reviewer))).toBe('decision.low_reliability');
  });

  it('une fiche changée après la soumission arrête le choix, pas l’abstention', async () => {
    const org = await company();
    const { id, reviewer } = await signed(org, { confirmed: true });
    const { caseId } = await openOn(org, id);
    await options(org, caseId);
    await submit(org, caseId, 'MEDIUM');
    await edit(org, id, { agreedAmount: '1' });
    expect(await refusal(() => choose(org, caseId, 'ACT', reviewer))).toBe('decision.contract_changed');
    const { version } = await caseNow(org, caseId);
    await as(org, reviewer, (t, { decisions }) =>
      decideCase(t, decisions, caseId, {
        kind: 'ABSTENTION',
        caseVersion: version,
        reason: 'La fiche a changé',
        reviewOn: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10),
      }),
    );
    expect((await caseNow(org, caseId)).status).toBe('ABSTAINED');
  });

  it('un seul dossier en cours par contrat ; le dossier suit le lieu de sa fiche', async () => {
    const org = await company();
    const { id } = await signed(org, { confirmed: false });
    const { caseId } = await openOn(org, id);
    expect(await refusal(() => openOn(org, id))).toBe('decision.case_already_open');
    const elsewhere = await memberWith(org, 'FLEET_MANAGER', org.otherSite);
    const seen = async () =>
      (await as(org, elsewhere, (t, { decisions }) => listCases(t, decisions, { contractId: id, limit: 10 }))).map((one) => one.id);
    expect(await seen()).toEqual([]);
    await edit(org, id, { nodeId: org.otherSite });
    expect(await seen()).toEqual([caseId]);
    await as(org, org.admin, (t, { decisions }) => moveCase(t, decisions, caseId, { to: 'DROPPED', reason: 'Sans objet' }));
    await openOn(org, id);
  });

  it('un dossier de contrat demande aussi de lire les contrats', async () => {
    const org = await company();
    const { id } = await signed(org, { confirmed: false });
    const { caseId } = await openOn(org, id);
    // Le chef d'atelier lit et instruit des dossiers, sans lire les contrats.
    const workshop = await memberWith(org, 'WORKSHOP_MANAGER');
    expect(await as(org, workshop, (t, { decisions }) => listCases(t, decisions, { limit: 10 }))).toEqual([]);
    expect(await refusal(() => caseNow(org, caseId, workshop))).toBe('refusé');
    const attempt = as(org, workshop, (t, { decisions }) => addEvidence(t, decisions, caseId, { kind: 'STATEMENT', statement: 'Un fait' }));
    expect(await refusal(() => attempt)).toBe('refusé');
    await as(org, org.admin, (t, { decisions }) => moveCase(t, decisions, caseId, { to: 'DROPPED', reason: 'Sans objet' }));
    expect(await refusal(() => openOn(org, id, workshop))).toBe('refusé');
    // La direction financière ouvre et instruit.
    await openOn(org, id, await memberWith(org, 'FINANCE_EXECUTIVE'));
  });

  it('la fiche ne sert de preuve qu’à son propre dossier', async () => {
    const org = await company();
    const { id } = await signed(org, { confirmed: false });
    const neighbour = await contract(org, { code: 'CT-2' });
    const { caseId } = await openOn(org, id);
    const attempt = direct(
      app,
      org,
      org.admin,
      `INSERT INTO decision.case_item (tenant_id, case_id, kind, contract_id, added_by) VALUES ($1, $2, 'CONTRACT', $3, $4)`,
      [org.tenant, caseId, neighbour, org.admin.id],
    );
    expect(await refusal(() => attempt)).toBe('case_item_contract_fkey');
  });
});

describe('droits et isolation', () => {
  it('chaque geste demande sa permission, sur le lieu de la fiche', async () => {
    const org = await company();
    const partyId = await party(org);
    const id = await contract(org);
    const local = await memberWith(org, 'FINANCE_EXECUTIVE', org.otherSite);
    expect(await refusal(() => contractNow(org, id, local))).toBe('refusé');
    expect(await refusal(() => edit(org, id, { title: 'Intrus' }, local))).toBe('refusé');
    expect(await refusal(() => confirm(org, id, local))).toBe('refusé');
    expect(await refusal(() => setClosed(org, id, true, local))).toBe('refusé');
    expect(await refusal(() => contract(org, { code: 'X' }, local))).toBe('refusé');
    // Chez lui, il crée, mais ne déplace pas la fiche vers un lieu qui n'est pas le sien.
    const his = await contract(org, { code: 'X', nodeId: org.otherSite }, local);
    expect(await refusal(() => edit(org, his, { nodeId: org.site }, local))).toBe('refusé');
    // Les tiers sont communs : il les lit et en crée ; les changer demande le droit sur tout le client.
    await party(org, { code: 'LOCAL' }, local);
    expect((await partyNow(org, partyId, local)).code).toBe('CL-1');
    const change = as(org, local, (t, { contracts }) => updateThirdParty(t, contracts, partyId, { ...customer, version: 1 }));
    expect(await refusal(() => change)).toBe('refusé');
    const close = as(org, local, (t, { contracts }) => setThirdPartyClosed(t, contracts, partyId, { closed: true, version: 1 }));
    expect(await refusal(() => close)).toBe('refusé');
    for (const role of ['TECHNICIAN', 'OPERATOR', 'WORKSHOP_MANAGER']) {
      const member = await memberWith(org, role);
      expect(await refusal(() => partyNow(org, partyId, member)), role).toBe('refusé');
      const list = as(org, member, (t, { contracts }) => listThirdParties(t, contracts, { limit: 10 }));
      expect(await refusal(() => list), role).toBe('refusé');
      expect(await refusal(() => contractNow(org, id, member)), role).toBe('refusé');
    }
    const auditor = await memberWith(org, 'AUDITOR');
    expect((await contractNow(org, id, auditor)).code).toBe('CT-1');
    expect(await refusal(() => party(org, { code: 'Y' }, auditor))).toBe('refusé');
    expect(await refusal(() => confirm(org, id, auditor))).toBe('refusé');
  });

  it('un autre client n’atteint rien, même avec les identifiants', async () => {
    const [mine, theirs] = [await company(), await company()];
    const partyId = await party(mine);
    const { id } = { id: await contract(mine, { party: { side: 'CUSTOMER', code: 'CL-1' } }) };
    const { caseId } = await openOn(mine, id);
    const intruder = theirs.admin;
    const gestures: (() => Promise<unknown>)[] = [
      () => partyNow(theirs, partyId, intruder),
      () => contractNow(theirs, id, intruder),
      () => caseNow(theirs, caseId, intruder),
      () => openOn(theirs, id, intruder),
      () => as(theirs, intruder, (t, { contracts }) => updateThirdParty(t, contracts, partyId, { ...customer, version: 1 })),
      () => as(theirs, intruder, (t, { contracts }) => setThirdPartyClosed(t, contracts, partyId, { closed: true, version: 1 })),
      () => as(theirs, intruder, (t, { contracts }) => updateContract(t, contracts, id, { ...contractAt(theirs.site), version: 1 })),
      () => as(theirs, intruder, (t, { contracts }) => confirmContract(t, contracts, id, { version: 1 })),
      () => as(theirs, intruder, (t, { contracts }) => setContractClosed(t, contracts, id, { closed: true, version: 1 })),
      () => contract(theirs, { nodeId: mine.site }),
    ];
    for (const [index, gesture] of gestures.entries()) expect(await refusal(gesture), String(index)).toBe('refusé');
    // Le même code chez deux clients : deux fiches sans rapport.
    expect(await refusal(() => contract(theirs, { party: { side: 'CUSTOMER', code: 'CL-1' } }))).toBe('commercial.party_unknown');
    await contract(theirs);
    expect(await as(theirs, intruder, (t, { contracts }) => listThirdParties(t, contracts, { limit: 10 }))).toEqual([]);
    expect(await as(theirs, intruder, (t, { contracts }) => listContracts(t, contracts, { limit: 10 }))).toHaveLength(1);
  });
});

describe('les règles tiennent en SQL direct', () => {
  const partyRow = (org: Company, more: Record<string, unknown> = {}) => ({
    tenant_id: org.tenant,
    code: crypto.randomUUID(),
    name: 'Tiers fictif',
    is_customer: true,
    is_supplier: false,
    created_by: org.admin.id,
    ...more,
  });
  const entity = (org: Company, type = 'CONTRACT', node: OrgNodeId = org.site) =>
    inTenant(owner, org.tenant, () =>
      insert(owner, 'org.operational_entity', { tenant_id: org.tenant, entity_type: type, org_node_id: node, label: 'Fiche' }),
    );
  const contractRow = async (org: Company, more: Record<string, unknown> = {}) => ({
    tenant_id: org.tenant,
    entity_id: await entity(org),
    kind: 'CONTRACT',
    code: crypto.randomUUID(),
    title: 'Contrat fictif',
    created_by: org.admin.id,
    ...more,
  });
  const write = (org: Company, table: string, row: Record<string, unknown>) =>
    refusal(() => inTenant(owner, org.tenant, () => insert(owner, table, row)));
  const supported = (org: Company, query: string, values: unknown[]) =>
    refusal(() =>
      inTenant(app, org.tenant, async () => {
        await app.query("SELECT set_config('app.actor_kind', 'SUPPORT', true), set_config('app.actor_id', $1, true)", [crypto.randomUUID()]);
        await app.query(query, values);
      }),
    );

  it('un tiers : rôle, forme, auteur, code figé, fermeture et ouverture par la base', async () => {
    const org = await company();
    const stranger = await make.member(org.tenant);
    const table = 'commercial.third_party';
    expect(await write(org, table, partyRow(org, { is_customer: false }))).toBe('third_party_role');
    expect(await write(org, table, partyRow(org, { name: ' x' }))).toBe('third_party_name_check');
    expect(await write(org, table, partyRow(org, { code: 'a  b' }))).toBe('third_party_code_check');
    expect(await write(org, table, partyRow(org, { legal_nature: 'AUTRE' }))).toBe('third_party_legal_nature_check');
    expect(await write(org, table, partyRow(org, { closed_by: org.admin.id }))).toBe('third_party_new');
    const id = await inTenant(owner, org.tenant, () => insert(owner, table, partyRow(org)));
    const forged = `INSERT INTO commercial.third_party (tenant_id, code, name, is_customer, is_supplier, created_by)
      VALUES ($1, 'FAUX', 'Faux', true, false, $2)`;
    expect(await refusal(() => direct(app, org, stranger, forged, [org.tenant, org.admin.id]))).toBe('third_party_actor');
    expect(await supported(org, forged, [org.tenant, org.admin.id])).toBe('third_party_support');
    const set = (assignment: string, values: unknown[] = []) =>
      refusal(() => direct(owner, org, null, `UPDATE commercial.third_party SET ${assignment} WHERE id = '${id}'`, values));
    expect(await set("code = 'AUTRE'")).toBe('third_party_fixed');
    const closeAs = (member: Member, by: Member) => () =>
      direct(app, org, member, `UPDATE commercial.third_party SET closed_by = $1 WHERE id = $2`, [by.id, id]);
    expect(await refusal(closeAs(org.admin, stranger))).toBe('third_party_actor');
    expect(await refusal(closeAs(org.admin, org.admin))).toBe('accepté');
    expect(await set("name = 'Autre'")).toBe('third_party_closed');
    // Le droit d'écrire l'heure, la version ou le code n'existe pas pour l'application.
    for (const column of ['closed_at = now()', 'version = 9', "code = 'Z'", 'created_by = NULL']) {
      const attempt = () => direct(app, org, org.admin, `UPDATE commercial.third_party SET ${column} WHERE id = $1`, [id]);
      expect(await refusal(attempt), column).toBe('42501');
    }
    expect(await refusal(() => direct(app, org, org.admin, 'DELETE FROM commercial.third_party'))).toBe('42501');
  });

  it('un contrat : forme, entité, tiers, auteurs et confirmation tenus par la base', async () => {
    const org = await company();
    const [writer, reviewer] = [await make.member(org.tenant), await make.member(org.tenant)];
    const table = 'commercial.contract';
    const supplier = await inTenant(owner, org.tenant, () =>
      insert(owner, 'commercial.third_party', partyRow(org, { is_customer: false, is_supplier: true })),
    );
    const client = await inTenant(owner, org.tenant, () => insert(owner, 'commercial.third_party', partyRow(org)));
    const attempts: [Record<string, unknown>, string][] = [
      [{ customer_id: client, supplier_id: supplier }, 'contract_one_party'],
      [{ customer_id: supplier }, 'contract_party_role'],
      [{ supplier_id: client }, 'contract_party_role'],
      [{ starts_on: '2026-02-01', ends_on: '2026-01-31' }, 'contract_period'],
      [{ agreed_amount: '5' }, 'contract_amount_currency'],
      [{ currency: 'DZD' }, 'contract_amount_currency'],
      [{ agreed_amount: '0', currency: 'DZD' }, 'contract_agreed_amount_check'],
      [{ kind: 'AUTRE' }, 'contract_kind_check'],
      [{ signed_on: '2999-01-01' }, 'contract_signed_future'],
      [{ confirmed_by: reviewer.id }, 'contract_new'],
      [{ closed_by: reviewer.id }, 'contract_new'],
      [{ entity_id: await entity(org, 'ASSET') }, 'contract_place'],
      [
        { entity_id: await entity(org, 'CONTRACT', (await make.node(org.tenant, 'TEAM', { id: org.site, type: 'SITE' })).id) },
        'contract_place',
      ],
    ];
    for (const [more, expected] of attempts) {
      expect(await write(org, table, await contractRow(org, more)), JSON.stringify(more)).toBe(expected);
    }
    const row = await contractRow(org, { customer_id: client, signed_on: '2026-01-01', document_ref: 'M 1' });
    const id = await inTenant(owner, org.tenant, () => insert(owner, table, row));
    expect(await write(org, table, await contractRow(org, { entity_id: row.entity_id }))).toBe('contract_tenant_id_entity_id_key');
    const forged = `INSERT INTO commercial.contract (tenant_id, entity_id, kind, code, title, created_by)
      VALUES ($1, $2, 'CONTRACT', 'FAUX', 'Faux', $3)`;
    const spare = await entity(org);
    expect(await refusal(() => direct(app, org, writer, forged, [org.tenant, spare, org.admin.id]))).toBe('contract_actor');
    expect(await supported(org, forged, [org.tenant, spare, org.admin.id])).toBe('contract_support');
    const update = (member: Member, assignment: string) => () =>
      direct(app, org, member, `UPDATE commercial.contract SET ${assignment} WHERE id = '${id}'`);
    // L'auteur d'un changement est la personne connectée, qu'elle se nomme ou non.
    expect(await refusal(update(writer, "title = 'Autre'"))).toBe('contract_actor');
    expect(await refusal(update(writer, `title = 'Autre', updated_by = '${org.admin.id}'`))).toBe('contract_actor');
    expect(await refusal(update(reviewer, `confirmed_by = '${writer.id}'`))).toBe('contract_actor');
    expect(await refusal(update(reviewer, `closed_by = '${writer.id}'`))).toBe('contract_actor');
    // Sans personne connue, nul n'a comparé la fiche.
    const nobody = `UPDATE commercial.contract SET confirmed_by = '${reviewer.id}' WHERE id = '${id}'`;
    expect(await refusal(() => direct(app, org, null, nobody))).toBe('contract_actor');
    // Modifier et confirmer d'un même geste : la confirmation tombe.
    await update(writer, `title = 'Autre', updated_by = '${writer.id}', confirmed_by = '${writer.id}'`)();
    const now = async () =>
      (
        await direct(owner, org, null, `SELECT confirmed_by, confirmed_at, written_by, version FROM commercial.contract WHERE id = '${id}'`)
      ).rows[0] as { confirmed_by: string | null; confirmed_at: Date | null; written_by: string[]; version: number };
    expect(await now()).toEqual({ confirmed_by: null, confirmed_at: null, written_by: [org.admin.id, writer.id], version: 2 });
    expect(await refusal(update(writer, `confirmed_by = '${writer.id}'`))).toBe('contract_confirm_own');
    expect(await refusal(update(org.admin, `confirmed_by = '${org.admin.id}'`))).toBe('contract_confirm_own');
    expect(await refusal(update(reviewer, `confirmed_by = '${reviewer.id}'`))).toBe('accepté');
    // Se dire auteur sans rien changer ne change rien.
    expect(await refusal(update(reviewer, `updated_by = '${reviewer.id}'`))).toBe('accepté');
    expect(await now()).toMatchObject({ confirmed_by: reviewer.id, version: 3 });
    for (const column of ['confirmed_at = now()', "written_by = '{}'", "code = 'Z'", 'version = 9', 'entity_id = NULL', 'closed_at = now()']) {
      expect(await refusal(update(org.admin, column)), column).toBe('42501');
    }
    const asOwner = (assignment: string) =>
      refusal(() => direct(owner, org, null, `UPDATE commercial.contract SET ${assignment} WHERE id = '${id}'`));
    expect(await asOwner("code = 'AUTRE'")).toBe('contract_fixed');
    expect(await refusal(update(org.admin, `closed_by = '${org.admin.id}'`))).toBe('accepté');
    expect(await refusal(update(org.admin, `title = 'X', updated_by = '${org.admin.id}'`))).toBe('contract_closed');
    const another = await make.member(org.tenant);
    expect(await refusal(update(another, `confirmed_by = '${another.id}'`))).toBe('contract_closed');
  });

  it('une fiche ne se dit importée que d’une ligne publiée de sa nature', async () => {
    const org = await company();
    const record = await make.checkedRecord(org.tenant);
    expect(await write(org, 'commercial.third_party', partyRow(org, { source_record_id: record.id }))).toBe('third_party_source_record');
    expect(await write(org, 'commercial.contract', await contractRow(org, { source_record_id: record.id }))).toBe('contract_source_record');
  });

  it('un dossier vise un seul objet, son contrat ne change pas, et une preuve de contrat porte sa fiche', async () => {
    const org = await company();
    const id = await contract(org);
    const second = await contract(org, { code: 'CT-2' });
    const { caseId } = await openOn(org, id);
    const row = { tenant_id: org.tenant, question: 'Question', due_at: tomorrow(), opened_by: org.admin.id };
    expect(await write(org, 'decision.control_case', { ...row, contract_id: second, org_node_id: org.site })).toBe('control_case_scope');
    expect(await write(org, 'decision.control_case', row)).toBe('control_case_scope');
    expect(await write(org, 'decision.control_case', { ...row, contract_id: id })).toBe('control_case_contract_open_key');
    const change = `UPDATE decision.control_case SET contract_id = $1 WHERE id = $2`;
    expect(await refusal(() => direct(owner, org, null, change, [second, caseId]))).toBe('control_case_fixed');
    const item = { tenant_id: org.tenant, case_id: caseId, added_by: org.admin.id };
    expect(await write(org, 'decision.case_item', { ...item, kind: 'CONTRACT' })).toBe('case_item_one_source');
    expect(await write(org, 'decision.case_item', { ...item, kind: 'STATEMENT', statement: 'x', contract_id: id })).toBe('case_item_one_source');
    await direct(app, org, org.admin, `UPDATE commercial.contract SET closed_by = $1 WHERE id = $2`, [org.admin.id, second]);
    expect(await write(org, 'decision.control_case', { ...row, contract_id: second })).toBe('control_case_contract_closed');
  });

  it('courses : un rôle retiré, un tiers fermé ou une fiche fermée pendant l’écriture se voient', async () => {
    const org = await company();
    const observer = await database.connect();
    const partyId = await inTenant(owner, org.tenant, () =>
      insert(owner, 'commercial.third_party', partyRow(org, { is_supplier: true })),
    );
    const held = (query: string, values: unknown[]) => (hold: () => Promise<void>) =>
      inTenant(app, org.tenant, async () => {
        await app.query(query, values);
        await hold();
      });
    const contractOn = async (org_: Company) => {
      const row = await contractRow(org_, { customer_id: partyId });
      return () => refusal(() => inTenant(other, org_.tenant, () => insert(other, 'commercial.contract', row)));
    };
    const drop = held('UPDATE commercial.third_party SET is_customer = false WHERE id = $1', [partyId]);
    expect(await race(observer, drop, await contractOn(org))).toBe('contract_party_role');
    await direct(app, org, org.admin, 'UPDATE commercial.third_party SET is_customer = true WHERE id = $1', [partyId]);
    const close = held('UPDATE commercial.third_party SET closed_by = $1 WHERE id = $2', [org.admin.id, partyId]);
    expect(await race(observer, close, await contractOn(org))).toBe('contract_party_closed');
    await direct(app, org, org.admin, 'UPDATE commercial.third_party SET closed_by = NULL WHERE id = $1', [partyId]);
    // Dans l'autre sens : le contrat s'écrit, le retrait du rôle attend puis se refuse.
    const row = await contractRow(org, { customer_id: partyId });
    const contractFirst = (hold: () => Promise<void>) =>
      inTenant(other, org.tenant, async () => {
        await insert(other, 'commercial.contract', row);
        await hold();
      });
    const dropLater = () =>
      refusal(() => direct(app, org, org.admin, 'UPDATE commercial.third_party SET is_customer = false WHERE id = $1', [partyId]));
    expect(await race(observer, contractFirst, dropLater)).toBe('third_party_role_used');
    const id = await contract(org);
    const closing = held('UPDATE commercial.contract SET closed_by = $1 WHERE id = $2', [org.admin.id, id]);
    const opening = () =>
      refusal(() =>
        inTenant(other, org.tenant, () =>
          insert(other, 'decision.control_case', {
            tenant_id: org.tenant,
            contract_id: id,
            question: 'Question',
            due_at: tomorrow(),
            opened_by: org.admin.id,
          }),
        ),
      );
    expect(await race(observer, closing, opening)).toBe('control_case_contract_closed');
  });

  it('courses : une fiche changée pendant la soumission ou la décision se voit', async () => {
    const org = await company();
    const observer = await database.connect();
    const { id, reviewer } = await signed(org, { confirmed: true });
    const { caseId } = await openOn(org, id);
    await options(org, caseId);
    const changing = (amount: number) => (hold: () => Promise<void>) =>
      inTenant(app, org.tenant, async () => {
        await app.query(`UPDATE commercial.contract SET agreed_amount = $1, updated_by = $2 WHERE id = $3`, [amount, org.admin.id, id]);
        await hold();
      });
    const submitting = () =>
      refusal(() =>
        inTenant(other, org.tenant, () =>
          other.query(`UPDATE decision.control_case SET status = 'PREPARED', status_by = $1, reliability = 'MEDIUM' WHERE id = $2`, [
            org.admin.id,
            caseId,
          ]),
        ),
      );
    expect(await race(observer, changing(10), submitting)).toBe('control_case_contract_changed');
    await confirm(org, id, reviewer);
    await as(org, org.admin, (t, { decisions }) => addEvidence(t, decisions, caseId, { kind: 'CONTRACT' }));
    await submit(org, caseId, 'MEDIUM');
    const { version, options: all } = await caseNow(org, caseId);
    const deciding = () =>
      refusal(() =>
        inTenant(other, org.tenant, () =>
          other.query(
            `INSERT INTO decision.decision (tenant_id, case_id, kind, option_id, reason, expected_effect, review_on, decided_by, case_version)
             VALUES ($1, $2, 'CHOICE', $3, 'Motif', 'Effet', current_date + 30, $4, $5)`,
            [org.tenant, caseId, all[0]?.id, reviewer.id, version],
          ),
        ),
      );
    expect(await race(observer, changing(11), deciding)).toBe('decision_contract_changed');
  });
});
