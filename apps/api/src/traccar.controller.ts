import { traccarForwardRequest, type TraccarForwardRequest } from '@nexttransit/contracts';
import { Body, Controller, HttpCode, Inject, Post } from '@nestjs/common';
import { Machine, Public } from './access.guard.js';
import { Backend } from './backend.js';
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
  async forward(@Body(new Valid(traccarForwardRequest)) payload: TraccarForwardRequest): Promise<{ accepted: true }> {
    await this.backend.enqueueTraccarForward(payload);
    return { accepted: true };
  }
}
