// Second facteur : le code après le mot de passe, puis activer et retirer le facteur. Les règles sont dans
// modules/identity et dans la base.
import { secondFactorCode, secondFactorProof } from '@nexttransit/contracts';
import {
  completeLogin,
  confirmSecondFactor,
  findPendingLogin,
  removeSecondFactor,
  startSecondFactor,
  type Session,
} from '@nexttransit/identity';
import { Body, Controller, HttpCode, Inject, Ip, Post, Req, Res } from '@nestjs/common';
import type { z } from 'zod';
import { CurrentSession, Public, setSessionCookie, tokenOf, type HttpReply, type HttpRequest } from './access.guard.js';
import { Backend } from './backend.js';
import { Limits } from './limits.js';
import { Refusal } from './refusal.js';
import { Valid } from './valid.pipe.js';

@Controller()
export class SecondFactorController {
  constructor(
    @Inject(Backend) private readonly backend: Backend,
    @Inject(Limits) private readonly limits: Limits,
  ) {}

  /** Publique : la session attend ce code et n'ouvre rien d'autre. Le jeton change quand le code est juste. */
  @Public()
  @Post('session/second-factor')
  @HttpCode(204)
  async verify(
    @Req() request: HttpRequest,
    @Body(new Valid(secondFactorCode)) { code }: z.infer<typeof secondFactorCode>,
    @Ip() ip: string,
    @Res({ passthrough: true }) reply: HttpReply,
  ): Promise<void> {
    const token = tokenOf(request);
    const userId = token && (await findPendingLogin(this.backend.auth, token));
    if (!token || !userId) throw new Refusal(401, 'unauthenticated');
    const refund = await this.limits.spend('secondFactor', ip, userId);
    const next = await completeLogin(this.backend.auth, this.backend.secondFactorKey, token, code);
    if (!next) throw new Refusal(400, 'invalid_code');
    await refund();
    setSessionCookie(reply, next);
  }

  /** Pose un secret à confirmer. Possible sans client actif : c'est la seule porte d'une personne bloquée. */
  @Post('me/second-factor/setup')
  async setup(@CurrentSession() session: Session) {
    const setup = await startSecondFactor(this.backend.auth, this.backend.secondFactorKey, session);
    if (!setup) throw new Refusal(409, 'second_factor_enabled');
    return setup;
  }

  /** Rend les codes de secours, une seule fois. Les autres sessions se ferment ; celle-ci change de jeton. */
  @Post('me/second-factor/confirm')
  async confirm(
    @CurrentSession() session: Session,
    @Body(new Valid(secondFactorProof)) { password, code }: z.infer<typeof secondFactorProof>,
    @Ip() ip: string,
    @Res({ passthrough: true }) reply: HttpReply,
  ) {
    const refund = await this.limits.spend('password', ip, session.userId);
    const done = await confirmSecondFactor(this.backend.auth, this.backend.secondFactorKey, session, password, code);
    // Mot de passe ou code : une seule réponse, pour ne pas dire lequel était faux.
    if (!done) throw new Refusal(403, 'invalid_credentials');
    await refund();
    setSessionCookie(reply, done.token);
    await this.backend.sendMail({ kind: 'second_factor_enabled', email: done.email, locale: session.locale });
    return { recoveryCodes: done.recoveryCodes };
  }

  @Post('me/second-factor/remove')
  @HttpCode(204)
  async remove(
    @CurrentSession() session: Session,
    @Body(new Valid(secondFactorProof)) { password, code }: z.infer<typeof secondFactorProof>,
    @Ip() ip: string,
  ): Promise<void> {
    const refund = await this.limits.spend('password', ip, session.userId);
    const email = await removeSecondFactor(this.backend.auth, this.backend.secondFactorKey, session, password, code);
    if (!email) throw new Refusal(403, 'invalid_credentials');
    await refund();
    await this.backend.sendMail({ kind: 'second_factor_removed', email, locale: session.locale });
  }
}
