// Contrats et chantiers : la fiche que les dépenses citent par son code, et d'où s'ouvre un dossier de décision. Les
// règles sont tenues par la base ; le module contrôle les droits sur le lieu de la fiche et traduit les refus.
import { textLimits } from '@nexttransit/contracts';
import {
  activeTenant,
  createOperationalEntity,
  moveOperationalEntity,
  sql,
  tenantCurrency,
  type ContractKind,
  type LegalNature,
  type TenantTransaction,
} from '@nexttransit/database';
import {
  AccessDenied,
  type ContractId,
  type OperationalEntityId,
  type OrgNodeId,
  type SourceRecordId,
  type ThirdPartyId,
} from '@nexttransit/domain';
import { refuse, translated, type Caller, type CommercialPermission, type Reader } from './caller.js';
import { recordPeople } from './third-parties.js';
import { amount, calendarDay, currencyCode, optional, recordCode, textLine } from './values.js';

/** Un contrat lie à un client ou à un fournisseur, jamais aux deux. */
export type PartySide = 'CUSTOMER' | 'SUPPLIER';

export interface ContractDetails {
  kind: ContractKind;
  title: string;
  /** Le lieu qui répond du contrat : il dit qui peut le lire. */
  nodeId: OrgNodeId;
  /** Le tiers, par son code ; `null` : non renseigné. */
  party: { side: PartySide; code: string } | null;
  startsOn: string | null;
  endsOn: string | null;
  /** Décimale exacte en texte ; `null` : non renseigné, jamais zéro. */
  agreedAmount: string | null;
  /** `null` : la devise du client. Sans montant, elle ne dit rien et n'est pas gardée. */
  currency: string | null;
  signedOn: string | null;
  documentRef: string | null;
}
export interface NewContract extends ContractDetails {
  code: string;
}

/** Les colonnes d'une fiche, valeurs contrôlées et tiers trouvé. */
async function columns(transaction: TenantTransaction, details: ContractDetails) {
  let party: { id: ThirdPartyId } | undefined;
  if (details.party !== null) {
    party = await transaction
      .selectFrom('commercial.third_party')
      .select('id')
      .where('code', '=', recordCode(details.party.code))
      .executeTakeFirst();
    if (!party) refuse('commercial.party_unknown');
  }
  const agreed = optional(details.agreedAmount, amount);
  return {
    kind: details.kind,
    title: textLine(details.title, textLimits.title),
    customer_id: details.party?.side === 'CUSTOMER' ? (party?.id ?? null) : null,
    supplier_id: details.party?.side === 'SUPPLIER' ? (party?.id ?? null) : null,
    starts_on: optional(details.startsOn, calendarDay),
    ends_on: optional(details.endsOn, calendarDay),
    agreed_amount: agreed,
    currency: agreed === null ? null : (optional(details.currency, currencyCode) ?? (await tenantCurrency(transaction))),
    signed_on: optional(details.signedOn, calendarDay),
    document_ref: optional(details.documentRef, (text) => textLine(text, textLimits.name)),
  };
}

/** Crée une fiche, saisie ou venue d'une ligne publiée (`contract.manage` sur son lieu). */
export async function createContract(
  transaction: TenantTransaction,
  caller: Caller,
  { code, ...details }: NewContract,
  sourceRecordId: SourceRecordId | null = null,
): Promise<ContractId> {
  if (!(await caller.can('contract.manage', details.nodeId))) throw new AccessDenied();
  const known = recordCode(code);
  const values = await columns(transaction, details);
  // Le libellé de l'entité est le code : un intitulé peut nommer quelqu'un.
  const entityId = await createOperationalEntity(transaction, {
    entityType: 'CONTRACT',
    orgNodeId: details.nodeId,
    label: known,
    createdBy: caller.membershipId,
  });
  const { id } = await translated(() =>
    transaction
      .insertInto('commercial.contract')
      .values({
        tenant_id: activeTenant,
        entity_id: entityId,
        code: known,
        ...values,
        source_record_id: sourceRecordId,
        created_by: caller.membershipId,
      })
      .returning('id')
      .executeTakeFirstOrThrow(),
  );
  return id;
}

/** La fiche verrouillée, dans la version que la personne a lue ; refus d'accès sans la permission sur son lieu. */
async function forChange(
  transaction: TenantTransaction,
  caller: Caller,
  id: ContractId,
  permission: CommercialPermission,
  version: number,
): Promise<{ entityId: OperationalEntityId; node: OrgNodeId; confirmed: boolean; closed: boolean }> {
  const found = await transaction
    .selectFrom('commercial.contract as c')
    .innerJoin('org.operational_entity as e', (join) =>
      join.onRef('e.tenant_id', '=', 'c.tenant_id').onRef('e.id', '=', 'c.entity_id'),
    )
    .select(['c.entity_id', 'c.version', 'c.confirmed_at', 'c.closed_at', 'e.org_node_id'])
    .where('c.id', '=', id)
    .forNoKeyUpdate('c')
    .executeTakeFirst();
  if (!found || !(await caller.can(permission, found.org_node_id))) throw new AccessDenied();
  if (found.version !== version) refuse('commercial.record_changed');
  return {
    entityId: found.entity_id,
    node: found.org_node_id,
    confirmed: found.confirmed_at !== null,
    closed: found.closed_at !== null,
  };
}

/** Modifie une fiche ouverte. Tout changement de contenu efface la confirmation ; changer de lieu ne l'efface pas. */
export async function updateContract(
  transaction: TenantTransaction,
  caller: Caller,
  id: ContractId,
  { version, ...details }: ContractDetails & { version: number },
): Promise<void> {
  const { entityId, node, closed } = await forChange(transaction, caller, id, 'contract.manage', version);
  if (closed) refuse('commercial.record_closed');
  if (details.nodeId !== node) {
    if (!(await caller.can('contract.manage', details.nodeId))) throw new AccessDenied();
    await translated(() => moveOperationalEntity(transaction, entityId, details.nodeId));
  }
  const values = await columns(transaction, details);
  await translated(() =>
    transaction
      .updateTable('commercial.contract')
      .set({ ...values, updated_by: caller.membershipId })
      .where('id', '=', id)
      .execute(),
  );
}

/**
 * Confirme la fiche contre son document signé (`contract.confirm`), par une personne qui n'en a rien écrit. Un dossier
 * de décision ouvert depuis une fiche confirmée peut dépasser la fiabilité « basse ».
 */
export async function confirmContract(
  transaction: TenantTransaction,
  caller: Caller,
  id: ContractId,
  { version }: { version: number },
): Promise<void> {
  const { confirmed, closed } = await forChange(transaction, caller, id, 'contract.confirm', version);
  if (closed) refuse('commercial.record_closed');
  if (confirmed) refuse('commercial.already_confirmed');
  await translated(() =>
    transaction
      .updateTable('commercial.contract')
      .set({ confirmed_by: caller.membershipId })
      .where('id', '=', id)
      .execute(),
  );
}

/** Ferme une fiche : elle ne change plus et n'ouvre plus de dossier, mais reçoit encore une facture tardive. Ou la rouvre. */
export async function setContractClosed(
  transaction: TenantTransaction,
  caller: Caller,
  id: ContractId,
  { closed, version }: { closed: boolean; version: number },
): Promise<void> {
  const found = await forChange(transaction, caller, id, 'contract.manage', version);
  if (found.closed === closed) return;
  await translated(() =>
    transaction
      .updateTable('commercial.contract')
      .set({ closed_by: closed ? caller.membershipId : null })
      .where('id', '=', id)
      .execute(),
  );
}

export interface ContractSummary {
  id: ContractId;
  kind: ContractKind;
  code: string;
  title: string;
  nodeId: OrgNodeId;
  nodeName: string;
  party: { id: ThirdPartyId; code: string; name: string; side: PartySide; legalNature: LegalNature | null } | null;
  startsOn: string | null;
  endsOn: string | null;
  agreedAmount: string | null;
  currency: string | null;
  confirmed: boolean;
  closed: boolean;
  imported: boolean;
}
export interface ContractDetail extends ContractSummary {
  signedOn: string | null;
  documentRef: string | null;
  confirmedAt: Date | null;
  confirmedByMe: boolean;
  closedAt: Date | null;
  /** La personne qui lit a écrit cette fiche : elle ne la confirme pas. */
  writtenByMe: boolean;
  createdAt: Date;
  version: number;
}

const summaryColumns = sql.raw(`
  c.id, c.kind, c.code, c.title, e.org_node_id AS "nodeId", n.name AS "nodeName",
  CASE WHEN p.id IS NOT NULL THEN json_build_object('id', p.id, 'code', p.code, 'name', p.name,
    'side', CASE WHEN c.customer_id IS NULL THEN 'SUPPLIER' ELSE 'CUSTOMER' END, 'legalNature', p.legal_nature) END AS party,
  to_char(c.starts_on, 'YYYY-MM-DD') AS "startsOn", to_char(c.ends_on, 'YYYY-MM-DD') AS "endsOn",
  trim_scale(c.agreed_amount)::text AS "agreedAmount", c.currency, c.confirmed_at IS NOT NULL AS confirmed,
  c.closed_at IS NOT NULL AS closed, c.source_record_id IS NOT NULL AS imported`);

/** Les fiches lisibles depuis leur lieu. */
const readable = (reader: Reader) => sql`
  FROM commercial.contract c
  JOIN org.operational_entity e ON e.tenant_id = c.tenant_id AND e.id = c.entity_id
  JOIN org.org_node n ON n.tenant_id = e.tenant_id AND n.id = e.org_node_id
  LEFT JOIN commercial.third_party p ON p.tenant_id = c.tenant_id AND p.id = coalesce(c.customer_id, c.supplier_id)
  WHERE e.org_node_id IN ${reader.visibleNodes('contract.read')}`;

/** Les fiches, par code. */
export async function listContracts(
  transaction: TenantTransaction,
  reader: Reader,
  { partyId, after, limit }: { partyId?: ThirdPartyId | undefined; after?: ContractId | undefined; limit: number },
): Promise<ContractSummary[]> {
  const { rows } = await sql<ContractSummary>`
    SELECT ${summaryColumns} ${readable(reader)}
      ${partyId === undefined ? sql`` : sql`AND p.id = ${partyId}`}
      ${after === undefined ? sql`` : sql`AND c.code > (SELECT l.code FROM commercial.contract l WHERE l.id = ${after})`}
    ORDER BY c.code LIMIT ${limit}`.execute(transaction);
  await recordPeople(transaction, 'READ', rows.flatMap(({ party }) => (party ? [party] : [])));
  return rows;
}

export async function readContract(
  transaction: TenantTransaction,
  reader: Reader,
  id: ContractId,
): Promise<ContractDetail> {
  const { rows } = await sql<ContractDetail>`
    SELECT ${summaryColumns}, to_char(c.signed_on, 'YYYY-MM-DD') AS "signedOn", c.document_ref AS "documentRef",
      c.confirmed_at AS "confirmedAt", coalesce(c.confirmed_by = ${reader.self}::uuid, false) AS "confirmedByMe",
      c.closed_at AS "closedAt", coalesce(${reader.self}::uuid = ANY (c.written_by), false) AS "writtenByMe",
      c.created_at AS "createdAt", c.version
    ${readable(reader)} AND c.id = ${id}`.execute(transaction);
  const found = rows[0];
  if (!found) throw new AccessDenied();
  await recordPeople(transaction, 'READ', found.party ? [found.party] : []);
  return found;
}
