// Ce que la règle DQ-RDG-01 lit : les compteurs dont le dernier relevé est mis de côté. Un relevé valide plus récent a
// déjà répondu à la question.
import { ongoing, type RuleFinding } from '@nexttransit/contracts';
import { sql, type TenantTransaction } from '@nexttransit/database';
import type { AssetId, OperationalEntityId } from '@nexttransit/domain';

export async function findQuarantinedReadings(transaction: TenantTransaction): Promise<RuleFinding[]> {
  const { rows } = await sql<{ id: AssetId; entityId: OperationalEntityId; code: string; readings: number; lastAt: Date; firstDay: string }>`
    SELECT a.id, a.entity_id AS "entityId", a.internal_code AS code, count(*)::integer AS readings, max(r.read_at) AS "lastAt",
      to_char(min(r.read_at) AT TIME ZONE min(t.timezone), 'YYYY-MM-DD') AS "firstDay"
    FROM assets.asset a
    JOIN iam.tenant t ON t.tenant_id = a.tenant_id
    JOIN assets.asset_meter m ON m.tenant_id = a.tenant_id AND m.asset_id = a.id
    JOIN assets.meter_reading r ON r.tenant_id = m.tenant_id AND r.asset_meter_id = m.id AND r.quality = 'QUARANTINED'
    WHERE a.lifecycle <> 'RETIRED' AND NOT EXISTS (
      SELECT FROM assets.meter_reading v WHERE v.tenant_id = r.tenant_id AND v.asset_meter_id = r.asset_meter_id
        AND v.quality = 'VALID' AND v.read_at > r.read_at
    )
    GROUP BY a.id, a.entity_id, a.internal_code ORDER BY a.id`.execute(transaction);
  return rows.map(({ id, entityId, code, readings, lastAt, firstDay }) => ({
    recordType: 'ASSET',
    recordId: id,
    periodKey: ongoing,
    subject: { entityId },
    label: code,
    responsibleId: null,
    facts: { kind: 'READINGS_QUARANTINED', readings, lastAt: lastAt.toISOString() },
    window: { from: firstDay, to: null },
  }));
}
