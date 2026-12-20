import { Controller, Get } from '@nestjs/common';
import { Public } from './access.guard.js';

@Controller('health')
export class HealthController {
  // Réponse publique : ni version, ni état de la base.
  @Public()
  @Get()
  check(): { status: 'ok' } {
    return { status: 'ok' };
  }
}
