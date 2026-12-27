// Transferts, affectations et personnes nommées (mission 3.7). Les règles sont dans modules/assets et
// modules/organization ; une heure saisie se lit dans le fuseau du client.
import {
  assignAsset,
  cancelMovement,
  confirmArrival,
  endAssignment,
  listCustody,
  readAssetCustody,
  startMovement,
  voidAssignment,
} from '@nexttransit/assets';
import {
  arrivalRequest,
  assignmentEndRequest,
  assignmentRequest,
  assignmentVoidRequest,
  custodyQuery,
  movementCancelRequest,
  movementRequest,
  personPolicyRequest,
  personRequest,
} from '@nexttransit/contracts';
import type { AssetAssignmentId, AssetId, AssetMovementId, PersonId } from '@nexttransit/domain';
import type { Session } from '@nexttransit/identity';
import { closePerson, correctPerson, createPerson, readPeople, setPersonPolicy } from '@nexttransit/organization';
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentSession } from './access.guard.js';
import { instantOf, pageSize } from './assets.controller.js';
import { Backend } from './backend.js';
import { readers, writers } from './callers.js';
import { Refusal } from './refusal.js';
import { Valid } from './valid.pipe.js';

const uuid = new Valid(z.uuid());

@Controller()
export class CustodyController {
  constructor(@Inject(Backend) private readonly backend: Backend) {}

  @Get('custody')
  list(@CurrentSession() session: Session) {
    return this.backend.inActiveTenant(session, (transaction, actor) =>
      listCustody(transaction, readers(transaction, actor).assets, { limit: pageSize }),
    );
  }

  /** Avec `at` : qui avait l'équipement, et où il était, à cette heure du client. */
  @Get('assets/:id/custody')
  ofAsset(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Query(new Valid(custodyQuery)) { at }: z.infer<typeof custodyQuery>,
  ) {
    return this.backend.inActiveTenant(session, async (transaction, actor) => {
      const now = new Date();
      const asked = at === undefined ? now : await instantOf(transaction, at, 'at');
      if (asked > now) throw new Refusal(400, 'invalid_request', ['at']);
      return readAssetCustody(transaction, readers(transaction, actor).assets, id as AssetId, { at: asked, limit: pageSize });
    });
  }

  @Post('assets/:id/movements')
  async depart(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(movementRequest)) { toSiteId, departedAt, reason }: z.infer<typeof movementRequest>,
  ) {
    const movementId = await this.backend.inActiveTenant(session, async (transaction, actor) =>
      startMovement(transaction, writers(transaction, actor, session).assets, id as AssetId, {
        to: toSiteId,
        departedAt: await instantOf(transaction, departedAt, 'departedAt'),
        reason,
      }),
    );
    return { movementId };
  }

  @Post('movements/:id/arrival')
  @HttpCode(204)
  async arrive(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(arrivalRequest)) { arrivedAt }: z.infer<typeof arrivalRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, async (transaction, actor) =>
      confirmArrival(
        transaction,
        writers(transaction, actor, session).assets,
        id as AssetMovementId,
        await instantOf(transaction, arrivedAt, 'arrivedAt'),
      ),
    );
  }

  @Post('movements/:id/cancellation')
  @HttpCode(204)
  async cancel(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(movementCancelRequest)) { reason }: z.infer<typeof movementCancelRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      cancelMovement(transaction, writers(transaction, actor, session).assets, id as AssetMovementId, reason),
    );
  }

  @Post('assets/:id/assignments')
  async assign(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(assignmentRequest)) { holder, startsAt, endsAt }: z.infer<typeof assignmentRequest>,
  ) {
    const assignmentId = await this.backend.inActiveTenant(session, async (transaction, actor) =>
      assignAsset(transaction, writers(transaction, actor, session).assets, id as AssetId, {
        holder,
        startsAt: await instantOf(transaction, startsAt, 'startsAt'),
        endsAt: endsAt === null ? null : await instantOf(transaction, endsAt, 'endsAt'),
      }),
    );
    return { assignmentId };
  }

  @Post('assignments/:id/end')
  @HttpCode(204)
  async end(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(assignmentEndRequest)) { endsAt }: z.infer<typeof assignmentEndRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, async (transaction, actor) =>
      endAssignment(
        transaction,
        writers(transaction, actor, session).assets,
        id as AssetAssignmentId,
        await instantOf(transaction, endsAt, 'endsAt'),
      ),
    );
  }

  @Post('assignments/:id/void')
  @HttpCode(204)
  async void(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(assignmentVoidRequest)) { reason }: z.infer<typeof assignmentVoidRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      voidAssignment(transaction, writers(transaction, actor, session).assets, id as AssetAssignmentId, reason),
    );
  }

  @Get('people')
  people(@CurrentSession() session: Session) {
    return this.backend.inActiveTenant(session, (transaction, actor) => readPeople(transaction, writers(transaction, actor, session).people));
  }

  @Post('people')
  async addPerson(@CurrentSession() session: Session, @Body(new Valid(personRequest)) body: z.infer<typeof personRequest>) {
    const personId = await this.backend.inActiveTenant(session, (transaction, actor) =>
      createPerson(transaction, writers(transaction, actor, session).people, body),
    );
    return { personId };
  }

  @Post('people/:id')
  @HttpCode(204)
  async correct(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(personRequest)) body: z.infer<typeof personRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      correctPerson(transaction, writers(transaction, actor, session).people, id as PersonId, body),
    );
  }

  @Post('people/:id/departure')
  @HttpCode(204)
  async leave(@CurrentSession() session: Session, @Param('id', uuid) id: string): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      closePerson(transaction, writers(transaction, actor, session).people, id as PersonId),
    );
  }

  @Post('people-policy')
  @HttpCode(204)
  async policy(
    @CurrentSession() session: Session,
    @Body(new Valid(personPolicyRequest)) body: z.infer<typeof personPolicyRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      setPersonPolicy(transaction, writers(transaction, actor, session).people, body),
    );
  }
}
