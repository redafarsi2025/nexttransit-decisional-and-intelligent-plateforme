// Langue de la personne et langue par défaut du client actif (document maître, §31.3). Les règles sont dans modules/identity.
import { defaultLocaleChoice, personalLocaleChoice } from '@nexttransit/contracts';
import { changeDefaultLocale, choosePersonalLocale, type Session } from '@nexttransit/identity';
import { Body, Controller, HttpCode, Inject, Post } from '@nestjs/common';
import type { z } from 'zod';
import { CurrentSession } from './access.guard.js';
import { Backend } from './backend.js';
import { Valid } from './valid.pipe.js';

@Controller()
export class LanguagesController {
  constructor(@Inject(Backend) private readonly backend: Backend) {}

  @Post('me/locale')
  @HttpCode(204)
  async choose(
    @CurrentSession() session: Session,
    @Body(new Valid(personalLocaleChoice)) { locale }: z.infer<typeof personalLocaleChoice>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) => choosePersonalLocale(transaction, actor, locale));
  }

  @Post('tenant/default-locale')
  @HttpCode(204)
  async changeDefault(
    @CurrentSession() session: Session,
    @Body(new Valid(defaultLocaleChoice)) { locale }: z.infer<typeof defaultLocaleChoice>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) => changeDefaultLocale(transaction, actor, locale));
  }
}
