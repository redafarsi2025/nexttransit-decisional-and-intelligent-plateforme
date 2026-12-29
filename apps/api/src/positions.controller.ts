// Positions GPS et boîtiers (mission 3.44). Chaque lecture d'une position est inscrite au carnet de la loi 18-07 par
// modules/telemetry ; qui reçoit des positions se règle sur le serveur, jamais ici.
import { deviceAttachRequest, deviceDetachRequest, trackQuery, type DevicesResponse, type PositionsResponse, type TrackResponse } from '@nexttransit/contracts';
import { AccessDenied, type AssetId, type DeviceId, type DeviceMappingId } from '@nexttransit/domain';
import type { Session } from '@nexttransit/identity';
import { settings } from '@nexttransit/settings';
import { attachDevice, dayTrack, detachDevice, lastPositions, listDevices, receptionMode } from '@nexttransit/telemetry';
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentSession } from './access.guard.js';
import { instantOf } from './assets.controller.js';
import { Backend } from './backend.js';
import { readers, writers } from './callers.js';
import { Refusal } from './refusal.js';
import { Valid } from './valid.pipe.js';

const uuid = new Valid(z.uuid());
const { silenceMinutes, refreshSeconds, readLogMinutes, trackPoints: maxPoints } = settings.telemetry;

@Controller()
export class PositionsController {
  constructor(@Inject(Backend) private readonly backend: Backend) {}

  @Get('positions')
  positions(@CurrentSession() session: Session): Promise<PositionsResponse> {
    return this.backend.inActiveTenant(session, async (transaction, actor) => {
      const reader = readers(transaction, actor);
      if (!(await reader.authorization.somewhere()).includes('position.read')) throw new AccessDenied();
      const mode = await receptionMode(transaction);
      // Éteinte, la réception ne montre plus rien, pas même ce qui avait été reçu.
      const vehicles = mode === 'DISABLED' ? [] : await lastPositions(transaction, reader.telemetry, { readLogMinutes });
      return { mode, now: new Date().toISOString(), silenceMinutes, refreshSeconds, vehicles };
    });
  }

  @Get('positions/assets/:id/track')
  track(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Query(new Valid(trackQuery)) { day }: z.infer<typeof trackQuery>,
  ): Promise<TrackResponse> {
    return this.backend.inActiveTenant(session, async (transaction, actor) => {
      if ((await receptionMode(transaction)) === 'DISABLED') throw new AccessDenied();
      const track = await dayTrack(transaction, readers(transaction, actor).telemetry, id as AssetId, day, { silenceMinutes, maxPoints, readLogMinutes });
      if (!track) throw new Refusal(400, 'invalid_request', ['day']);
      return track;
    });
  }

  @Get('devices')
  devices(@CurrentSession() session: Session): Promise<DevicesResponse> {
    return this.backend.inActiveTenant(session, async (transaction, actor) => {
      const reader = readers(transaction, actor);
      if (!(await reader.authorization.somewhere()).includes('device.manage')) throw new AccessDenied();
      const mode = await receptionMode(transaction);
      const devices = await listDevices(transaction, reader.telemetry);
      // Éteinte, elle ne dit pas non plus quand un boîtier a parlé.
      return { mode, now: new Date().toISOString(), devices: mode === 'DISABLED' ? devices.map((device) => ({ ...device, lastSignalAt: null })) : devices };
    });
  }

  @Post('devices/:id/mappings')
  async attach(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(deviceAttachRequest)) { assetCode, from }: z.infer<typeof deviceAttachRequest>,
  ) {
    const mappingId = await this.backend.inActiveTenant(session, async (transaction, actor) =>
      attachDevice(transaction, writers(transaction, actor, session).telemetry, id as DeviceId, {
        assetCode,
        from: await instantOf(transaction, from, 'from'),
      }),
    );
    return { mappingId };
  }

  @Post('device-mappings/:id/end')
  @HttpCode(204)
  async detach(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(deviceDetachRequest)) { at }: z.infer<typeof deviceDetachRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, async (transaction, actor) =>
      detachDevice(transaction, writers(transaction, actor, session).telemetry, id as DeviceMappingId, at === null ? null : await instantOf(transaction, at, 'at')),
    );
  }
}
