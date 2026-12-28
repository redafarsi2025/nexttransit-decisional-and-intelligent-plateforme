import { loginRequest, type loginResponse, tenantChoice } from '@nexttransit/contracts';
import { tenantTimeZone } from '@nexttransit/database';
import {
  authorize,
  endSession,
  listMemberships,
  login,
  readLanguageSettings,
  switchTenant,
  type Session,
} from '@nexttransit/identity';
import { Body, Controller, Get, HttpCode, Inject, Ip, Post, Res } from '@nestjs/common';
import type { z } from 'zod';
import {
  clearSessionCookie,
  CurrentSession,
  Public,
  setSessionCookie,
  type HttpReply,
} from './access.guard.js';
import { Backend } from './backend.js';
import { Limits } from './limits.js';
import { Refusal } from './refusal.js';
import { Valid } from './valid.pipe.js';

@Controller()
export class SessionController {
  constructor(
    @Inject(Backend) private readonly backend: Backend,
    @Inject(Limits) private readonly limits: Limits,
  ) {}

  /** 204 : connecté. 202 : le mot de passe est juste, le code du second facteur est attendu. */
  @Public()
  @Post('session/open')
  async open(
    @Body(new Valid(loginRequest)) { email, password }: z.infer<typeof loginRequest>,
    @Ip() ip: string,
    @Res({ passthrough: true }) reply: HttpReply,
  ): Promise<z.infer<typeof loginResponse> | undefined> {
    const refund = await this.limits.spend('login', ip, email);
    const opened = await login(this.backend.auth, email, password);
    if (!opened) throw new Refusal(401, 'invalid_credentials');
    await refund();
    setSessionCookie(reply, opened.token);
    reply.status(opened.pending ? 202 : 204);
    return opened.pending ? { next: 'second_factor' } : undefined;
  }

  @Post('session/close')
  @HttpCode(204)
  async close(
    @CurrentSession() session: Session,
    @Res({ passthrough: true }) reply: HttpReply,
  ): Promise<void> {
    await endSession(this.backend.auth, session, { everywhere: false });
    clearSessionCookie(reply);
  }

  @Post('session/close-all')
  @HttpCode(204)
  async closeAll(
    @CurrentSession() session: Session,
    @Res({ passthrough: true }) reply: HttpReply,
  ): Promise<void> {
    await endSession(this.backend.auth, session, { everywhere: true });
    clearSessionCookie(reply);
  }

  @Get('me')
  async me(@CurrentSession() session: Session) {
    const { displayName, email, userId, locale, secondFactor, access } = session;
    return {
      displayName,
      email,
      locale,
      secondFactor,
      tenants: await listMemberships(this.backend.auth, userId),
      active:
        access &&
        (await this.backend.inActiveTenant(session, async (transaction, actor) => ({
          tenantId: access.tenantId,
          membershipId: actor.kind === 'MEMBER' ? actor.membershipId : null,
          locale: access.locale,
          ...(await readLanguageSettings(transaction, actor)),
          timeZone: await tenantTimeZone(transaction),
          permissions: await authorize(transaction, actor).somewhere(),
        }))),
    };
  }

  @Post('me/tenant')
  @HttpCode(204)
  async chooseTenant(
    @CurrentSession() session: Session,
    @Body(new Valid(tenantChoice)) { tenantId }: z.infer<typeof tenantChoice>,
  ): Promise<void> {
    if (!(await switchTenant(this.backend.auth, session, tenantId))) throw new Refusal(403, 'access_denied');
  }
}
