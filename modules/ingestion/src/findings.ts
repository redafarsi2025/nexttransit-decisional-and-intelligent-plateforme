// Ce que la règle DQ-IMP-01 lit : les fichiers déposés que des lignes invalides empêchent de publier.
import { ongoing, type RuleFinding } from '@nexttransit/contracts';
import { sql, type ImportKind, type TenantTransaction } from '@nexttransit/database';
import type { IngestionBatchId, MembershipId, OrgNodeId } from '@nexttransit/domain';
import { alsoToRead } from './batches.js';

export async function findBlockedBatches(transaction: TenantTransaction): Promise<RuleFinding[]> {
  const { rows } = await sql<{
    id: IngestionBatchId;
    kind: ImportKind;
    node: OrgNodeId;
    source: string;
    day: string;
    createdBy: MembershipId;
    invalid: number;
  }>`
    SELECT b.id, b.kind, coalesce(b.site_node_id, le.org_node_id) AS node, s.name AS source, b.created_by AS "createdBy",
      to_char(b.created_at AT TIME ZONE t.timezone, 'YYYY-MM-DD') AS day, x.invalid
    FROM ingest.ingestion_batch b
    JOIN iam.tenant t ON t.tenant_id = b.tenant_id
    JOIN org.legal_entity le ON le.tenant_id = b.tenant_id AND le.id = b.legal_entity_id
    JOIN ingest.source_system s ON s.tenant_id = b.tenant_id AND s.id = b.source_id
    CROSS JOIN LATERAL (
      SELECT count(*)::integer AS invalid FROM ingest.source_record r
      WHERE r.tenant_id = b.tenant_id AND r.batch_id = b.id AND r.status = 'INVALID'
    ) x
    WHERE b.status NOT IN ('PUBLISHED', 'REJECTED') AND x.invalid > 0 ORDER BY b.id`.execute(transaction);
  return rows.map(({ id, kind, node, source, day, createdBy, invalid }) => {
    const also = alsoToRead(kind);
    return {
      recordType: 'IMPORT_BATCH',
      recordId: id,
      periodKey: ongoing,
      subject: { nodeId: node },
      // La source, pas le nom du fichier : il peut citer une personne ou un tiers.
      label: source,
      ...(also && { permissions: [also] }),
      responsibleId: createdBy,
      facts: { kind: 'IMPORT_BLOCKED', invalid },
      window: { from: day, to: null },
    };
  });
}
