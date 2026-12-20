import { Controller, Get } from '@nestjs/common';

@Controller('health')
export class HealthController {
  // Réponse publique : ni version, ni état de la base.
  @Get()
  check(): { status: 'ok' } {
    return { status: 'ok' };
  }
}
