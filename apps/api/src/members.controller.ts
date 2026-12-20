// Membres, rôles et invitations du client actif. Chaque règle est dans modules/identity.
import {
  invitationAcceptance,
  invitationRequest,
  memberStatusChange,
  roleRequest,
} from '@nexttransit/contracts';
import type { MembershipId } from '@nexttransit/domain';
import {
  acceptInvitation,
  assignRole,
  cancelInvitation,
  changeMembershipStatus,
  endRole,
  inviteMember,
  listInvitations,
  listMembers,
  type Session,
} from '@nexttransit/identity';
import { Body, Controller, Get, HttpCode, Inject, Ip, Param, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { CurrentSession, Public, sessionOf, type HttpRequest } from './access.guard.js';
import { Backend } from './backend.js';
import { Limits } from './limits.js';
import { Refusal } from './refusal.js';
import { Valid } from './valid.pipe.js';

const uuid = new Valid(z.uuid());

const acceptanceRefusals = {
  INVALID: new Refusal(400, 'invalid_token'),
  ACCOUNT_REQUIRED: new Refusal(409, 'account_required'),
  LOGIN_REQUIRED: new Refusal(409, 'login_required'),
  WRONG_ACCOUNT: new Refusal(409, 'wrong_account'),
  ALREADY_MEMBER: new Refusal(409, 'already_member'),
} as const;

@Controller()
export class MembersController {
  constructor(
    @Inject(Backend) private readonly backend: Backend,
    @Inject(Limits) private readonly limits: Limits,
  ) {}

  @Get('members')
  members(@CurrentSession() session: Session) {
    return this.backend.inActiveTenant(session, listMembers);
  }

  @Post('members/:id/status')
  @HttpCode(204)
  async changeStatus(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(memberStatusChange)) { status }: z.infer<typeof memberStatusChange>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      changeMembershipStatus(transaction, actor, id as MembershipId, status),
    );
  }

  @Post('members/:id/roles')
  async giveRole(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(roleRequest)) { role, nodeId, validTo }: z.infer<typeof roleRequest>,
  ) {
    const assignmentId = await this.backend.inActiveTenant(session, (transaction, actor) =>
      assignRole(transaction, actor, {
        membershipId: id as MembershipId,
        role,
        node: nodeId,
        ...(validTo !== null && { validTo: new Date(validTo) }),
      }),
    );
    return { assignmentId };
  }

  @Post('role-assignments/:id/end')
  @HttpCode(204)
  async endRole(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) => endRole(transaction, actor, id));
  }

  @Get('invitations')
  invitations(@CurrentSession() session: Session) {
    return this.backend.inActiveTenant(session, listInvitations);
  }

  @Post('invitations')
  async invite(
    @CurrentSession() session: Session,
    @Body(new Valid(invitationRequest)) { email, role, nodeId }: z.infer<typeof invitationRequest>,
    @Ip() ip: string,
  ) {
    if (!session.access) throw new Refusal(403, 'no_active_tenant');
    const { tenantId } = session.access;
    // Par personne : un membre sans droit qui insiste ne bloque que lui-même.
    await this.limits.spend('invitation', ip, session.userId);
    const invitationId = await this.backend.inActiveTenant(session, (transaction, actor) =>
      inviteMember(transaction, actor, { email, role, node: nodeId }),
    );
    await this.backend.sendMail({ kind: 'invitation', tenantId, invitationId });
    return { invitationId };
  }

  @Post('invitations/:id/cancel')
  @HttpCode(204)
  async cancel(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) => cancelInvitation(transaction, actor, id));
  }

  /** Publique : la personne invitée n'a pas toujours de compte. Le jeton dit le client, la session dit qui accepte. */
  @Public()
  @Post('invitations/accept')
  @HttpCode(204)
  async accept(
    @Req() request: HttpRequest,
    @Body(new Valid(invitationAcceptance)) { token, account }: z.infer<typeof invitationAcceptance>,
    @Ip() ip: string,
  ): Promise<void> {
    const refund = await this.limits.spend('token', ip);
    const session = await sessionOf(this.backend, request);
    const outcome = await acceptInvitation(this.backend, token, session?.userId ?? null, account);
    if (outcome !== 'ACCEPTED') throw acceptanceRefusals[outcome];
    await refund();
  }
}
