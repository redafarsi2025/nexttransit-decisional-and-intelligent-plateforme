// Les tiers et les contrats vus par le centre d'import (packages/contracts, ImportRegistry) : contrôlés avant la
// publication, puis écrits dans sa transaction. Un import ne confirme jamais une fiche.
import {
  textLimits,
  type ImportRegistry,
  type RegistryBatch,
  type RegistryIssue,
  type RegistryRow,
} from '@nexttransit/contracts';
import { sql, tenantToday, type TenantTransaction } from '@nexttransit/database';
import { AccessDenied, normalizeCode, RuleViolation, type OrgNodeId, type SourceRecordId } from '@nexttransit/domain';
import type { Caller } from './caller.js';
import { createContract } from './contracts.js';
import { insertThirdParty } from './third-parties.js';
import { amount, calendarDay, currencyCode, recordCode, textLine } from './values.js';

type Values = RegistryRow['values'];
type Checks = readonly (readonly [string, (value: string) => unknown])[];

const refused = (check: () => unknown) => {
  try {
    check();
    return false;
  } catch (error) {
    if (error instanceof RuleViolation) return true;
    throw error;
  }
};

/** Les règles de la saisie, appliquées champ par champ : la ligne le montre au lieu d'échouer à la publication. */
const formFaults = (values: Values, checks: Checks): RegistryIssue[] =>
  checks.flatMap(([field, check]) => {
    const value = values[field];
    return value !== undefined && refused(() => check(value)) ? [{ code: 'VALUE_REFUSED', severity: 'RED', field }] : [];
  });

/** Le nœud où commence le lot : son site, ou l'entité juridique. Il faut le droit d'y écrire des fiches. */
async function rootOf(transaction: TenantTransaction, caller: Caller, batch: RegistryBatch): Promise<OrgNodeId> {
  const root =
    batch.siteNodeId ??
    (
      await transaction
        .selectFrom('org.legal_entity')
        .select('org_node_id')
        .where('id', '=', batch.legalEntityId)
        .executeTakeFirstOrThrow()
    ).org_node_id;
  if (!(await caller.can('contract.manage', root))) throw new AccessDenied();
  return root;
}

// ————— Clients et fournisseurs —————

const partyChecks: Checks = [
  ['party_code', recordCode],
  ['name', (value) => textLine(value, textLimits.name)],
];

async function reviewParties(transaction: TenantTransaction, caller: Caller, batch: RegistryBatch, rows: readonly RegistryRow[]) {
  await rootOf(transaction, caller, batch);
  const { rows: verdicts } = await sql<{ index: number; exists: boolean; no_letter: boolean | null; same_name: boolean; same_row: number | null }>`
    WITH line AS MATERIALIZED (
      SELECT v.*, assets.match_key(v.name) AS name_key
      FROM jsonb_to_recordset(${JSON.stringify(
        rows.map(({ values, rowNumber }, index) => ({ index, row_number: rowNumber, code: values['party_code'], name: values['name'] })),
      )}::jsonb) AS v(index integer, row_number integer, code text, name text)
    )
    SELECT l.index, EXISTS (SELECT FROM commercial.third_party p WHERE p.code = l.code) AS exists,
      l.name_key = '' AS no_letter,
      EXISTS (SELECT FROM commercial.third_party p WHERE p.name_key = l.name_key) AS same_name,
      (SELECT min(b.row_number) FROM line b WHERE b.name_key = l.name_key AND b.index < l.index) AS same_row
    FROM line l ORDER BY l.index`.execute(transaction);
  return new Map(
    rows.map(({ recordId, values }, index): [SourceRecordId, RegistryIssue[]] => {
      const issues = formFaults(values, partyChecks);
      const verdict = verdicts[index];
      // Un nom fait seulement de signes ne se compare à rien : la base le refuse, la ligne le dit avant.
      if (verdict?.no_letter && issues.every(({ field }) => field !== 'name')) {
        issues.push({ code: 'VALUE_REFUSED', severity: 'RED', field: 'name' });
      }
      if (verdict?.exists) issues.push({ code: 'PARTY_EXISTS', severity: 'RED', field: 'party_code' });
      if (values['is_customer'] !== 'true' && values['is_supplier'] !== 'true') {
        issues.push({ code: 'PARTY_ROLE_REQUIRED', severity: 'RED', field: 'is_customer' });
      }
      // Deux fiches au même nom peuvent être deux entreprises : une personne tranche, rien n'est fusionné.
      if (verdict && !verdict.exists && !verdict.no_letter && (verdict.same_name || verdict.same_row !== null)) {
        issues.push({ code: 'PARTY_SAME_NAME', severity: 'AMBER', field: 'name' });
      }
      return [recordId, issues];
    }),
  );
}

async function applyParties(transaction: TenantTransaction, caller: Caller, batch: RegistryBatch, rows: readonly RegistryRow[]) {
  await rootOf(transaction, caller, batch);
  for (const { recordId, values } of rows) {
    const individual = values['is_individual'];
    await insertThirdParty(
      transaction,
      caller,
      {
        code: values['party_code'] ?? '',
        name: values['name'] ?? '',
        customer: values['is_customer'] === 'true',
        supplier: values['is_supplier'] === 'true',
        legalNature: individual === undefined ? null : individual === 'true' ? 'INDIVIDUAL' : 'COMPANY',
      },
      recordId,
    );
  }
}

// ————— Contrats et chantiers —————

const contractChecks: Checks = [
  ['contract_code', recordCode],
  ['title', (value) => textLine(value, textLimits.title)],
  ['starts_on', calendarDay],
  ['ends_on', calendarDay],
  ['amount', amount],
  ['currency', currencyCode],
  ['signed_on', calendarDay],
  ['document_ref', (value) => textLine(value, textLimits.name)],
];
const partyFields = [
  ['customer_code', 'CUSTOMER'],
  ['supplier_code', 'SUPPLIER'],
] as const;

/** Lieux du lot où la personne peut écrire une fiche, par leur code. Deux lieux de même code : aucun n'est choisi. */
async function placesNamed(
  transaction: TenantTransaction,
  caller: Caller,
  root: OrgNodeId,
  rows: readonly RegistryRow[],
): Promise<Map<string, OrgNodeId>> {
  const found = new Map<string, OrgNodeId>();
  if (!rows.some(({ values }) => values['site_code'] !== undefined)) return found;
  const { rows: places } = await sql<{ id: OrgNodeId; code: string }>`
    WITH RECURSIVE scope AS (
      SELECT n.tenant_id, n.id, n.type, n.code FROM org.org_node n WHERE n.id = ${root}
      UNION ALL
      SELECT n.tenant_id, n.id, n.type, n.code FROM scope JOIN org.org_node n ON n.tenant_id = scope.tenant_id AND n.parent_id = scope.id
    )
    SELECT s.id, s.code FROM scope s WHERE s.type <> 'TEAM' AND s.id IN ${caller.visibleNodes('contract.manage')}`.execute(
    transaction,
  );
  const twice = new Set<string>();
  for (const { id, code } of places) {
    const key = normalizeCode(code);
    if (found.has(key)) twice.add(key);
    found.set(key, id);
  }
  for (const key of twice) found.delete(key);
  return found;
}

async function reviewContracts(transaction: TenantTransaction, caller: Caller, batch: RegistryBatch, rows: readonly RegistryRow[]) {
  const root = await rootOf(transaction, caller, batch);
  const places = await placesNamed(transaction, caller, root, rows);
  const asked = (fields: readonly string[]) => [
    ...new Set(rows.flatMap(({ values }) => fields.flatMap((field) => values[field] ?? []))),
  ];
  const { rows: held } = await sql<{ code: string }>`
    SELECT c.code FROM commercial.contract c WHERE c.code = ANY(${asked(['contract_code'])}::text[])`.execute(transaction);
  const taken = new Set(held.map(({ code }) => code));
  const { rows: parties } = await sql<{ code: string; CUSTOMER: boolean; SUPPLIER: boolean; closed: boolean }>`
    SELECT p.code, p.is_customer AS "CUSTOMER", p.is_supplier AS "SUPPLIER", p.closed_at IS NOT NULL AS closed
    FROM commercial.third_party p WHERE p.code = ANY(${asked(['customer_code', 'supplier_code'])}::text[])`.execute(transaction);
  const partyOf = new Map(parties.map((party) => [party.code, party]));
  const today = await tenantToday(transaction);
  return new Map(
    rows.map(({ recordId, values }): [SourceRecordId, RegistryIssue[]] => {
      const issues = formFaults(values, contractChecks);
      const red = (code: RegistryIssue['code'], field: string) => issues.push({ code, severity: 'RED', field });
      if (taken.has(values['contract_code'] ?? '')) red('CONTRACT_EXISTS', 'contract_code');
      if (values['customer_code'] !== undefined && values['supplier_code'] !== undefined) red('TWO_PARTIES', 'supplier_code');
      for (const [field, side] of partyFields) {
        const code = values[field];
        if (code === undefined) continue;
        const party = partyOf.get(code);
        if (!party) red('UNKNOWN_PARTY', field);
        else if (!party[side]) red('PARTY_ROLE', field);
        else if (party.closed) red('PARTY_CLOSED', field);
      }
      const site = values['site_code'];
      if (site !== undefined && !places.has(site)) red('UNKNOWN_CONTRACT_SITE', 'site_code');
      const { starts_on: start, ends_on: end, signed_on: signed } = values;
      if (start !== undefined && end !== undefined && end < start) red('PERIOD_REVERSED', 'ends_on');
      if (signed !== undefined && signed > today) red('VALUE_REFUSED', 'signed_on');
      return [recordId, issues];
    }),
  );
}

async function applyContracts(transaction: TenantTransaction, caller: Caller, batch: RegistryBatch, rows: readonly RegistryRow[]) {
  const root = await rootOf(transaction, caller, batch);
  const places = await placesNamed(transaction, caller, root, rows);
  for (const { recordId, values } of rows) {
    const site = values['site_code'];
    const node = site === undefined ? root : places.get(site);
    if (node === undefined) throw new AccessDenied(); // contrôlé juste avant, sous le verrou de la source
    const party = partyFields.find(([field]) => values[field] !== undefined);
    await createContract(
      transaction,
      caller,
      {
        code: values['contract_code'] ?? '',
        // Sans réponse, un contrat : la nature la plus générale, qui se corrige sur la fiche.
        kind: values['is_worksite'] === 'true' ? 'WORKSITE' : 'CONTRACT',
        title: values['title'] ?? '',
        nodeId: node,
        party: party ? { side: party[1], code: values[party[0]] ?? '' } : null,
        startsOn: values['starts_on'] ?? null,
        endsOn: values['ends_on'] ?? null,
        agreedAmount: values['amount'] ?? null,
        currency: values['currency'] ?? null,
        signedOn: values['signed_on'] ?? null,
        documentRef: values['document_ref'] ?? null,
      },
      recordId,
    );
  }
}

/** Le registre des fiches, pour la personne qui publie : ses droits sur les contrats s'ajoutent à ceux de l'import. */
export function commercialImportRegistry(caller: Caller): ImportRegistry<TenantTransaction> {
  const step = (kind: RegistryBatch['kind']) => {
    if (kind === 'THIRD_PARTY') return { review: reviewParties, apply: applyParties };
    if (kind === 'CONTRACT') return { review: reviewContracts, apply: applyContracts };
    throw new Error(`Nature d'un autre registre : ${kind}`);
  };
  return {
    review: (transaction, batch, rows) => step(batch.kind).review(transaction, caller, batch, rows),
    // L'identité d'une fiche ne se répète pas : une ligne publiée compte toujours.
    standing: (_transaction, _kind, records) => Promise.resolve(new Set(records)),
    apply: (transaction, batch, rows) => step(batch.kind).apply(transaction, caller, batch, rows),
  };
}
