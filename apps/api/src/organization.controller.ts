// Lieux du client : les entités juridiques, les sites où vivent les actifs et les équipes. Les règles sont dans modules/organization.
import { legalEntityRequest, placesQuery, siteRequest, teamRequest } from '@nexttransit/contracts';
import type { Session } from '@nexttransit/identity';
import { createLegalEntity, createSite, createTeam, listPlaces } from '@nexttransit/organization';
import { Body, Controller, Get, Inject, Post, Query } from '@nestjs/common';
import type { z } from 'zod';
import { CurrentSession } from './access.guard.js';
import { Backend } from './backend.js';
import { readers, writers } from './callers.js';
import { Valid } from './valid.pipe.js';

@Controller()
export class OrganizationController {
  constructor(@Inject(Backend) private readonly backend: Backend) {}

  /** Les lieux où la personne a la permission demandée : de quoi remplir un choix, jamais une autorisation. */
  @Get('places')
  places(@CurrentSession() session: Session, @Query(new Valid(placesQuery)) query: z.infer<typeof placesQuery>) {
    return this.backend.inActiveTenant(session, (transaction, actor) =>
      listPlaces(transaction, readers(transaction, actor).authorization.visibleNodes(query.for)),
    );
  }

  @Post('organization/legal-entities')
  legalEntity(
    @CurrentSession() session: Session,
    @Body(new Valid(legalEntityRequest)) body: z.infer<typeof legalEntityRequest>,
  ) {
    return this.backend.inActiveTenant(session, (transaction, actor) =>
      createLegalEntity(transaction, writers(transaction, actor, session).organization, body),
    );
  }

  @Post('organization/sites')
  async site(@CurrentSession() session: Session, @Body(new Valid(siteRequest)) body: z.infer<typeof siteRequest>) {
    const nodeId = await this.backend.inActiveTenant(session, (transaction, actor) =>
      createSite(transaction, writers(transaction, actor, session).organization, {
        parent: body.parentId,
        code: body.code,
        name: body.name,
      }),
    );
    return { nodeId };
  }

  @Post('organization/teams')
  async team(@CurrentSession() session: Session, @Body(new Valid(teamRequest)) body: z.infer<typeof teamRequest>) {
    const nodeId = await this.backend.inActiveTenant(session, (transaction, actor) =>
      createTeam(transaction, writers(transaction, actor, session).organization, {
        parent: body.parentId,
        code: body.code,
        name: body.name,
      }),
    );
    return { nodeId };
  }
}
