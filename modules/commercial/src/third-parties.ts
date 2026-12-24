// Clients et fournisseurs : une fiche commune à tout le client du SaaS. Un tiers peut être une personne physique
// (loi 18-07) : sa fiche ne garde que son code et son nom, et chaque lecture s'inscrit au carnet, sauf pour une société.
import { textLimits } from '@nexttransit/contracts';
import { activeTenant, recordProcessing, sql, type LegalNature, type TenantTransaction } from '@nexttransit/database';
import { AccessDenied, type SourceRecordId, type ThirdPartyId } from '@nexttransit/domain';
import { demandSomewhere, refuse, translated, type Caller, type Reader } from './caller.js';
import { recordCode, textLine } from './values.js';

export interface ThirdPartyDetails {
  name: string;
  customer: boolean;
  supplier: boolean;
  /** `null` : non dit ; il est protégé comme une personne physique. */
  legalNature: LegalNature | null;
}
export interface NewThirdParty extends ThirdPartyDetails {
  code: string;
}
export interface ThirdPartySummary extends NewThirdParty {
  id: ThirdPartyId;
  /** Nombre d'autres fiches qui portent le même nom : ses dépenses ne se distinguent alors pas des leurs. */
  sameName: number;
  imported: boolean;
  closed: boolean;
  /** À rendre avec une modification : elle porte sur cette version, et sur aucune autre. */
  version: number;
}

/** Inscrit au carnet la lecture ou la collecte de noms qui peuvent être ceux de personnes. */
export async function recordPeople(
  transaction: TenantTransaction,
  operation: 'READ' | 'COLLECT',
  parties: readonly { id: ThirdPartyId; legalNature: LegalNature | null }[],
): Promise<void> {
  const people = parties.filter(({ legalNature }) => legalNature !== 'COMPANY').map(({ id }) => id);
  await recordProcessing(transaction, {
    operation,
    purpose: 'contract_follow_up',
    subjectType: 'third_party',
    subjectIds: [...new Set(people)],
  });
}

const checked = ({ name, customer, supplier, legalNature }: ThirdPartyDetails) => {
  if (!customer && !supplier) refuse('commercial.role_required');
  return { name: textLine(name, textLimits.name), is_customer: customer, is_supplier: supplier, legal_nature: legalNature };
};

/** Écrit une fiche. Le droit est vérifié par l'appelant : une saisie, ou la publication d'un fichier. */
export async function insertThirdParty(
  transaction: TenantTransaction,
  caller: Caller,
  { code, ...details }: NewThirdParty,
  sourceRecordId: SourceRecordId | null,
): Promise<ThirdPartyId> {
  const { id } = await translated(() =>
    transaction
      .insertInto('commercial.third_party')
      .values({
        tenant_id: activeTenant,
        code: recordCode(code),
        ...checked(details),
        source_record_id: sourceRecordId,
        created_by: caller.membershipId,
      })
      .returning('id')
      .executeTakeFirstOrThrow(),
  );
  await recordPeople(transaction, 'COLLECT', [{ id, legalNature: details.legalNature }]);
  return id;
}

/** Crée une fiche (`contract.manage` quelque part : celui qui saisit un contrat saisit aussi son client). */
export async function createThirdParty(
  transaction: TenantTransaction,
  caller: Caller,
  party: NewThirdParty,
): Promise<ThirdPartyId> {
  await demandSomewhere(transaction, caller, 'contract.manage');
  return insertThirdParty(transaction, caller, party, null);
}

/** La fiche, verrouillée. La changer touche tous les lieux : il faut le droit sur tout le client. */
async function forChange(transaction: TenantTransaction, caller: Caller, id: ThirdPartyId, version: number) {
  if (!(await caller.can('contract.manage', null))) throw new AccessDenied();
  const found = await transaction
    .selectFrom('commercial.third_party')
    .select(['version'])
    .where('id', '=', id)
    .forNoKeyUpdate()
    .executeTakeFirst();
  if (!found) throw new AccessDenied();
  if (found.version !== version) refuse('commercial.record_changed');
}

export async function updateThirdParty(
  transaction: TenantTransaction,
  caller: Caller,
  id: ThirdPartyId,
  { version, ...details }: ThirdPartyDetails & { version: number },
): Promise<void> {
  await forChange(transaction, caller, id, version);
  await translated(() =>
    transaction.updateTable('commercial.third_party').set(checked(details)).where('id', '=', id).execute(),
  );
  await recordPeople(transaction, 'COLLECT', [{ id, legalNature: details.legalNature }]);
}

/** Ferme une fiche, qui garde ses contrats et n'en reçoit plus ; ou la rouvre. */
export async function setThirdPartyClosed(
  transaction: TenantTransaction,
  caller: Caller,
  id: ThirdPartyId,
  { closed, version }: { closed: boolean; version: number },
): Promise<void> {
  await forChange(transaction, caller, id, version);
  await translated(() =>
    transaction
      .updateTable('commercial.third_party')
      .set({ closed_by: closed ? caller.membershipId : null })
      .where('id', '=', id)
      .where('closed_by', closed ? 'is' : 'is not', null)
      .execute(),
  );
}

async function select(
  transaction: TenantTransaction,
  { id, role, after, limit }: { id?: ThirdPartyId; role?: 'CUSTOMER' | 'SUPPLIER' | undefined; after?: ThirdPartyId | undefined; limit: number },
): Promise<ThirdPartySummary[]> {
  const { rows } = await sql<ThirdPartySummary>`
    SELECT p.id, p.code, p.name, p.is_customer AS customer, p.is_supplier AS supplier, p.legal_nature AS "legalNature",
      (SELECT count(*)::integer FROM commercial.third_party o
       WHERE o.tenant_id = p.tenant_id AND o.name_key = p.name_key AND o.id <> p.id) AS "sameName",
      p.source_record_id IS NOT NULL AS imported, p.closed_at IS NOT NULL AS closed, p.version
    FROM commercial.third_party p
    WHERE ${sql.join(
      [
        id === undefined ? sql`true` : sql`p.id = ${id}`,
        ...(role === undefined ? [] : [role === 'CUSTOMER' ? sql`p.is_customer` : sql`p.is_supplier`]),
        ...(after === undefined
          ? []
          : [sql`p.code > (SELECT l.code FROM commercial.third_party l WHERE l.id = ${after})`]),
      ],
      sql` AND `,
    )}
    ORDER BY p.code LIMIT ${limit}`.execute(transaction);
  await recordPeople(transaction, 'READ', rows);
  return rows;
}

/** Les fiches, par code. */
export async function listThirdParties(
  transaction: TenantTransaction,
  reader: Reader,
  page: { role?: 'CUSTOMER' | 'SUPPLIER' | undefined; after?: ThirdPartyId | undefined; limit: number },
): Promise<ThirdPartySummary[]> {
  await demandSomewhere(transaction, reader, 'contract.read');
  return select(transaction, page);
}

export async function readThirdParty(
  transaction: TenantTransaction,
  reader: Reader,
  id: ThirdPartyId,
): Promise<ThirdPartySummary> {
  await demandSomewhere(transaction, reader, 'contract.read');
  const [found] = await select(transaction, { id, limit: 1 });
  if (!found) throw new AccessDenied();
  return found;
}
