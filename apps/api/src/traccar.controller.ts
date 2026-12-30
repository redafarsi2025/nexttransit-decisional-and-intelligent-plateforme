import { timingSafeEqual } from 'node:crypto';
import { traccarForwardRequest, type TraccarForwardRequest } from '@nexttransit/contracts';
import { Body, Controller, Headers, HttpCode, Inject, Post } from '@nestjs/common';
import { Machine, Public } from './access.guard.js';
import { Backend } from './backend.js';
import { Refusal } from './refusal.js';
import { Valid } from './valid.pipe.js';

/**
 * Point d'entrée machine dédié. Le webhook ne porte que l'id Traccar et les champs GPS utiles ;
 * le worker retrouve l'IMEI attribué et le tenant depuis son catalogue authentifié.
 */
@Controller('integrations/traccar')
export class TraccarController {
  constructor(@Inject(Backend) private readonly backend: Backend) {}

  @Post('positions')
  @HttpCode(202)
  @Public()
  @Machine()
  async forward(
    @Headers('x-nexttransit-traccar-token') supplied: string | undefined,
    @Body(new Valid(traccarForwardRequest)) payload: TraccarForwardRequest,
  ): Promise<{ accepted: true }> {
    const expected = this.backend.traccarForwardToken;
    if (!expected) throw new Refusal(503, 'unavailable');
    const givenBytes = Buffer.from(supplied ?? '', 'utf8');
    const expectedBytes = Buffer.from(expected, 'utf8');
    const valid =
      givenBytes.length === expectedBytes.length &&
      timingSafeEqual(givenBytes, expectedBytes);
    if (!valid) throw new Refusal(401, 'unauthenticated');

    await this.backend.enqueueTraccarForward(payload);
    return { accepted: true };
  }
}
