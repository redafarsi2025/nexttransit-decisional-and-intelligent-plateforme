// Les réglages de la télématique que seul l'exploitant écrit (§10.9) : le mode de Flespi, les clients fictifs, et le
// boîtier de chaque client. Une connexion de superutilisateur trouve le client ; l'écriture se fait avec nt_owner, sous
// la RLS du client, et la base la date et l'inscrit au journal.
import type { ReceptionMode } from '@nexttransit/contracts';
import type pg from 'pg';

export interface Signed {
  /** Qui fait le changement, et pourquoi. */
  by: string;
  reason: string;
}

async function asOwner<T>(admin: pg.Client, tenantId: string | null, work: () => Promise<T>): Promise<T> {
  await admin.query('BEGIN');
  try {
    await admin.query('SET LOCAL ROLE nt_owner');
    if (tenantId !== null) await admin.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
    const result = await work();
    await admin.query('COMMIT');
    return result;
  } catch (error) {
    await admin.query('ROLLBACK');
    throw error;
  }
}

export interface TenantName {
  id: string;
  name: string;
}
/** Les clients qui portent cet identifiant ou ce nom exact. */
export async function findTenants(admin: pg.Client, given: string): Promise<TenantName[]> {
  return (await admin.query<TenantName>('SELECT tenant_id AS id, name FROM iam.tenant WHERE tenant_id::text = $1 OR name = $1 ORDER BY 1', [given])).rows;
}

export const setPlatformMode = (admin: pg.Client, mode: ReceptionMode, { by, reason }: Signed) =>
  asOwner(admin, null, () =>
    admin.query('INSERT INTO telemetry.platform_setting (flespi_mode, reason, changed_by) VALUES ($1, $2, $3)', [mode, reason, by]),
  );

/** `fictitious` : ce client n'a ni personne ni véhicule réels. Un vrai client ne reçoit aucune position d'essai. */
export const setTenantMode = (admin: pg.Client, tenantId: string, { fictitious, mode, by, reason }: Signed & { fictitious: boolean; mode: ReceptionMode }) =>
  asOwner(admin, tenantId, () =>
    admin.query('INSERT INTO telemetry.tenant_setting (tenant_id, fictitious, flespi_mode, reason, changed_by) VALUES ($1, $2, $3, $4, $5)', [
      tenantId,
      fictitious,
      mode,
      reason,
      by,
    ]),
  );

/** Attribue un boîtier à un client, à partir de maintenant. `reason` dit ce qui prouve qu'il est à lui. */
export const assignDevice = (admin: pg.Client, tenantId: string, ident: string, { by, reason }: Signed): Promise<string> =>
  asOwner(admin, tenantId, async () => {
    const { rows } = await admin.query<{ id: string }>(
      'INSERT INTO telemetry.device (tenant_id, ident, assigned_by, proof) VALUES ($1, $2, $3, $4) RETURNING id',
      [tenantId, ident, by, reason],
    );
    return rows[0]?.id ?? '';
  });

/** Retire un boîtier à son client, et ferme la période en cours sur son véhicule ; `false` : ce client ne l'a pas. */
export const releaseDevice = (admin: pg.Client, tenantId: string, ident: string, { by, reason }: Signed): Promise<boolean> =>
  asOwner(admin, tenantId, async () => {
    const { rowCount } = await admin.query('UPDATE telemetry.device SET released_by = $2, release_reason = $3 WHERE ident = $1 AND released_at IS NULL', [
      ident,
      by,
      reason,
    ]);
    return rowCount === 1;
  });

export interface TelemetryState {
  platform: ReceptionMode;
  tenants: { name: string; id: string; fictitious: boolean; mode: ReceptionMode; devices: { ident: string; lastSignalAt: Date | null }[] }[];
  unknown: { ident: string; lastSeenAt: Date }[];
}
/** Ce qui est réglé, sans aucune position. */
export async function telemetryState(admin: pg.Client): Promise<TelemetryState> {
  const { rows: [platform] } = await admin.query<{ mode: ReceptionMode }>('SELECT mode FROM telemetry.platform_mode()');
  const { rows: tenants } = await admin.query<TelemetryState['tenants'][number]>(`
    SELECT t.tenant_id AS id, t.name, coalesce(own.fictitious, false) AS fictitious, coalesce(own.flespi_mode, 'DISABLED') AS mode
    FROM iam.tenant t
    LEFT JOIN LATERAL (SELECT s.fictitious, s.flespi_mode FROM telemetry.tenant_setting s WHERE s.tenant_id = t.tenant_id ORDER BY s.at DESC LIMIT 1) own ON true
    WHERE own IS NOT NULL OR EXISTS (SELECT FROM telemetry.device d WHERE d.tenant_id = t.tenant_id) ORDER BY t.name, 1`);
  const { rows: devices } = await admin.query<{ tenant: string; ident: string; lastSignalAt: Date | null }>(`
    SELECT d.tenant_id AS tenant, d.ident,
      (SELECT max(p.measured_at) FROM telemetry.gps_position p WHERE p.tenant_id = d.tenant_id AND p.device_id = d.id) AS "lastSignalAt"
    FROM telemetry.device d WHERE d.released_at IS NULL ORDER BY d.ident`);
  const { rows: unknown } = await admin.query<{ ident: string; lastSeenAt: Date }>(
    'SELECT ident, last_seen_at AS "lastSeenAt" FROM telemetry.unknown_device ORDER BY last_seen_at DESC, ident LIMIT 50',
  );
  return {
    platform: platform?.mode ?? 'DISABLED',
    tenants: tenants.map((tenant) => ({
      ...tenant,
      devices: devices.filter((device) => device.tenant === tenant.id).map(({ ident, lastSignalAt }) => ({ ident, lastSignalAt })),
    })),
    unknown,
  };
}
