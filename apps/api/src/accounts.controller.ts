// Inscription, récupération et mot de passe. Une demande répond pareil que l'adresse ait un compte ou non :
// le worker seul le découvre.
import { emailRequest, passwordChange, recoveryCompletion, signupCompletion } from '@nexttransit/contracts';
import { changePassword, completeRecovery, completeSignup, type Session } from '@nexttransit/identity';
import { Body, Controller, HttpCode, Inject, Ip, Post } from '@nestjs/common';
import type { z } from 'zod';
import { CurrentSession, Public } from './access.guard.js';
import { Backend } from './backend.js';
import { Limits } from './limits.js';
import { Refusal } from './refusal.js';
import { Valid } from './valid.pipe.js';

@Controller()
export class AccountsController {
  constructor(
    @Inject(Backend) private readonly backend: Backend,
    @Inject(Limits) private readonly limits: Limits,
  ) {}

  @Public()
  @Post('signup/request')
  @HttpCode(202)
  async requestSignup(
    @Body(new Valid(emailRequest)) { email, locale }: z.infer<typeof emailRequest>,
    @Ip() ip: string,
  ): Promise<void> {
    await this.limits.spend('signup', ip, email);
    if (await this.limits.allowMail('signup', email)) await this.backend.sendMail({ kind: 'signup', email, locale });
  }

  @Public()
  @Post('signup/complete')
  async completeSignup(
    @Body(new Valid(signupCompletion)) body: z.infer<typeof signupCompletion>,
    @Ip() ip: string,
  ): Promise<void> {
    const refund = await this.limits.spend('token', ip);
    const tenantId = await completeSignup(this.backend.auth, body.token, body.account, body.organization);
    if (!tenantId) throw new Refusal(400, 'invalid_token');
    await refund();
  }

  @Public()
  @Post('recovery/request')
  @HttpCode(202)
  async requestRecovery(
    @Body(new Valid(emailRequest)) { email, locale }: z.infer<typeof emailRequest>,
    @Ip() ip: string,
  ): Promise<void> {
    await this.limits.spend('recovery', ip, email);
    if (await this.limits.allowMail('recovery', email)) {
      await this.backend.sendMail({ kind: 'recovery', email, locale });
    }
  }

  @Public()
  @Post('recovery/complete')
  @HttpCode(204)
  async completeRecovery(
    @Body(new Valid(recoveryCompletion)) { token, password, locale }: z.infer<typeof recoveryCompletion>,
    @Ip() ip: string,
  ): Promise<void> {
    const refund = await this.limits.spend('token', ip);
    const email = await completeRecovery(this.backend.auth, token, password);
    if (!email) throw new Refusal(400, 'invalid_token');
    await refund();
    await this.backend.sendMail({ kind: 'password_changed', email, locale });
  }

  @Post('me/password')
  @HttpCode(204)
  async changePassword(
    @CurrentSession() session: Session,
    @Body(new Valid(passwordChange)) { current, next }: z.infer<typeof passwordChange>,
    @Ip() ip: string,
  ): Promise<void> {
    const refund = await this.limits.spend('password', ip, session.userId);
    if (!(await changePassword(this.backend.auth, session, current, next))) {
      throw new Refusal(403, 'invalid_credentials');
    }
    await refund();
    const locale = session.access?.locale ?? 'fr';
    await this.backend.sendMail({ kind: 'password_changed', email: session.email, locale });
  }
}
