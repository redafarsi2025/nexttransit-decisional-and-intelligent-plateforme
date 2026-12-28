// Carte des sites et des équipements (mission 3.40). Chaque module lit ses données ; cette page les rassemble par site.
import { fleetBySite, siteFleet } from '@nexttransit/assets';
import { sitePositionRequest, type MapResponse, type MapSiteResponse } from '@nexttransit/contracts';
import type { TenantTransaction } from '@nexttransit/database';
import { openAlertCounts, openAlertsAt } from '@nexttransit/decision';
import { AccessDenied, type AssetId, type OrgNodeId } from '@nexttransit/domain';
import type { Actor, Session } from '@nexttransit/identity';
import { stoppedAmong } from '@nexttransit/maintenance';
import { listSites, placeSite } from '@nexttransit/organization';
import { settings } from '@nexttransit/settings';
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Res, StreamableFile } from '@nestjs/common';
import { z } from 'zod';
import { CurrentSession, type HttpReply } from './access.guard.js';
import { pageSize } from './assets.controller.js';
import { accessOf, Backend } from './backend.js';
import { Basemap } from './basemap.js';
import { readers, writers } from './callers.js';
import { Refusal } from './refusal.js';
import { Valid } from './valid.pipe.js';

const uuid = new Valid(z.uuid());
const tileParams = z.strictObject({
  version: z.string(),
  zoom: z.coerce.number().int().nonnegative(),
  column: z.coerce.number().int().nonnegative(),
  row: z.coerce.number().int().nonnegative(),
});
const tileSeconds = settings.map.tileDays * 24 * 60 * 60;

/** Les sites que la personne lit ; `only` : ce site seulement. */
async function sitesOf(transaction: TenantTransaction, actor: Actor, only?: OrgNodeId) {
  const reader = readers(transaction, actor);
  const nodes = reader.authorization.visibleNodes;
  const sites = await listSites(transaction, {
    readable: nodes('asset.read'),
    manageable: nodes('asset.manage'),
    alerts: nodes('alert.read'),
    only,
  });
  return { reader, sites };
}

@Controller('map')
export class MapController {
  constructor(
    @Inject(Backend) private readonly backend: Backend,
    @Inject(Basemap) private readonly basemap: Basemap,
  ) {}

  @Get()
  overview(@CurrentSession() session: Session): Promise<MapResponse> {
    return this.backend.inActiveTenant(session, async (transaction, actor) => {
      const { reader, sites } = await sitesOf(transaction, actor);
      const fleet = await fleetBySite(transaction, reader.assets);
      const stopped = await stoppedAmong(transaction, fleet.map(({ id }) => id));
      const alerts = await openAlertCounts(transaction, reader.decisions);
      const bySite = Map.groupBy(fleet, ({ site }) => site);
      return {
        background: this.basemap.background,
        sites: sites.map(({ canReadAlerts, ...site }) => {
          const here = bySite.get(site.id) ?? [];
          const away = here.filter(({ inTransfer }) => inTransfer).length;
          return {
            ...site,
            equipment: { onSite: here.length - away, inTransfer: away, stopped: here.filter(({ id }) => stopped.has(id)).length },
            alerts: canReadAlerts ? (alerts.get(site.id) ?? { open: 0, critical: 0 }) : null,
          };
        }),
      };
    });
  }

  @Get('sites/:id')
  site(@CurrentSession() session: Session, @Param('id', uuid) id: string): Promise<MapSiteResponse> {
    return this.backend.inActiveTenant(session, async (transaction, actor) => {
      const { reader, sites } = await sitesOf(transaction, actor, id as OrgNodeId);
      const [site] = sites;
      if (!site) throw new AccessDenied();
      const { equipment, truncated, expected, expectedTruncated } = await siteFleet(transaction, reader.assets, site.id, { limit: pageSize });
      const stopped = await stoppedAmong(transaction, equipment.map(({ assetId }) => assetId));
      const alerts = await openAlertsAt(transaction, reader.decisions, site.id, { limit: pageSize });
      const listed = new Set<AssetId>(equipment.map(({ assetId }) => assetId));
      const isListed = (assetId: AssetId | null) => assetId !== null && listed.has(assetId);
      return {
        id: site.id,
        name: site.name,
        equipment: equipment.map((one) => ({
          ...one,
          stoppedSince: stopped.get(one.assetId)?.toISOString() ?? null,
          alerts: alerts.items.filter(({ assetId }) => assetId === one.assetId).map(({ id: alertId, number, severity }) => ({ id: alertId, number, severity })),
        })),
        truncated: truncated || alerts.truncated,
        expected,
        expectedTruncated,
        canReadAlerts: site.canReadAlerts,
        otherAlerts: alerts.items
          .filter(({ assetId }) => !isListed(assetId))
          .map(({ id: alertId, number, severity, label }) => ({ id: alertId, number, severity, label })),
      };
    });
  }

  @Post('sites/:id/position')
  @HttpCode(204)
  async place(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(sitePositionRequest)) { position }: z.infer<typeof sitePositionRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      placeSite(transaction, writers(transaction, actor, session).positions, id as OrgNodeId, position),
    );
  }

  /** Un morceau du fond, le même pour tous les clients. L'adresse porte la version : le navigateur peut le garder. */
  @Get('tiles/:version/:zoom/:column/:row')
  async tile(
    @CurrentSession() session: Session,
    @Param(new Valid(tileParams)) { version, zoom, column, row }: z.infer<typeof tileParams>,
    @Res({ passthrough: true }) reply: HttpReply,
  ): Promise<StreamableFile | undefined> {
    accessOf(session);
    const { background } = this.basemap;
    const side = 2 ** zoom;
    if (background?.version !== version || zoom < background.minZoom || zoom > background.maxZoom || column >= side || row >= side) {
      throw new Refusal(404, 'not_found');
    }
    const bytes = await this.basemap.tile(zoom, column, row);
    reply.header('cache-control', `private, max-age=${String(tileSeconds)}, immutable`);
    if (!bytes) {
      reply.status(204);
      return undefined;
    }
    reply.header('content-encoding', 'gzip');
    reply.header('x-content-type-options', 'nosniff');
    return new StreamableFile(bytes, { type: 'application/vnd.mapbox-vector-tile', length: bytes.length });
  }
}
