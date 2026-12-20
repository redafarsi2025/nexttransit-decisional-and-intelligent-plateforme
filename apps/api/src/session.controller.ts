import { loginRequest, tenantChoice } from '@nexttransit/contracts';
import { authorize, endSession, listMemberships, login, switchTenant, type Session } from '@nexttransit/identity';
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

  @Public()
  @Post('session/open')
  @HttpCode(204)
  async open(
    @Body(new Valid(loginRequest)) { email, password }: z.infer<typeof loginRequest>,
    @Ip() ip: string,
    @Res({ passthrough: true }) reply: HttpReply,
  ): Promise<void> {
    const refund = await this.limits.spend('login', ip, email);
    const token = await login(this.backend.auth, email, password);
    if (!token) throw new Refusal(401, 'invalid_credentials');
    await refund();
    setSessionCookie(reply, token);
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
    const { displayName, email, userId, access } = session;
    return {
      displayName,
      email,
      tenants: await listMemberships(this.backend.auth, userId),
      active: access && {
        tenantId: access.tenantId,
        locale: access.locale,
        permissions: await this.backend.inActiveTenant(session, (transaction, actor) =>
          authorize(transaction, actor).somewhere(),
        ),
      },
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
