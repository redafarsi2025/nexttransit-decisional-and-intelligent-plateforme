// Clients, fournisseurs, contrats et chantiers. Les règles sont dans modules/commercial et dans la base ; un fichier
// passe par le centre d'import, un dossier de décision par decisions.controller.ts.
import {
  confirmContract,
  createContract,
  createThirdParty,
  listContracts,
  listThirdParties,
  readContract,
  readThirdParty,
  setContractClosed,
  setThirdPartyClosed,
  updateContract,
  updateThirdParty,
} from '@nexttransit/commercial';
import {
  closedRequest,
  contractConfirmationRequest,
  contractDetailsRequest,
  contractRequest,
  contractsQuery,
  thirdPartiesQuery,
  thirdPartyDetailsRequest,
  thirdPartyRequest,
} from '@nexttransit/contracts';
import type { ContractId, ThirdPartyId } from '@nexttransit/domain';
import type { Session } from '@nexttransit/identity';
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentSession } from './access.guard.js';
import { page, pageSize } from './assets.controller.js';
import { Backend } from './backend.js';
import { readers, writers } from './callers.js';
import { Valid } from './valid.pipe.js';

const uuid = new Valid(z.uuid());

@Controller()
export class ContractsController {
  constructor(@Inject(Backend) private readonly backend: Backend) {}

  @Get('third-parties')
  async thirdParties(
    @CurrentSession() session: Session,
    @Query(new Valid(thirdPartiesQuery)) { role, after }: z.infer<typeof thirdPartiesQuery>,
  ) {
    return page(
      await this.backend.inActiveTenant(session, (transaction, actor) =>
        listThirdParties(transaction, readers(transaction, actor).contracts, { role, after, limit: pageSize + 1 }),
      ),
    );
  }

  @Post('third-parties')
  async createThirdParty(
    @CurrentSession() session: Session,
    @Body(new Valid(thirdPartyRequest)) body: z.infer<typeof thirdPartyRequest>,
  ) {
    const thirdPartyId = await this.backend.inActiveTenant(session, (transaction, actor) =>
      createThirdParty(transaction, writers(transaction, actor, session).contracts, body),
    );
    return { thirdPartyId };
  }

  @Get('third-parties/:id')
  thirdParty(@CurrentSession() session: Session, @Param('id', uuid) id: string) {
    return this.backend.inActiveTenant(session, (transaction, actor) =>
      readThirdParty(transaction, readers(transaction, actor).contracts, id as ThirdPartyId),
    );
  }

  @Post('third-parties/:id/details')
  @HttpCode(204)
  async changeThirdParty(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(thirdPartyDetailsRequest)) body: z.infer<typeof thirdPartyDetailsRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      updateThirdParty(transaction, writers(transaction, actor, session).contracts, id as ThirdPartyId, body),
    );
  }

  @Post('third-parties/:id/status')
  @HttpCode(204)
  async closeThirdParty(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(closedRequest)) body: z.infer<typeof closedRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      setThirdPartyClosed(transaction, writers(transaction, actor, session).contracts, id as ThirdPartyId, body),
    );
  }

  @Get('contracts')
  async contracts(
    @CurrentSession() session: Session,
    @Query(new Valid(contractsQuery)) { party, after }: z.infer<typeof contractsQuery>,
  ) {
    return page(
      await this.backend.inActiveTenant(session, (transaction, actor) =>
        listContracts(transaction, readers(transaction, actor).contracts, { partyId: party, after, limit: pageSize + 1 }),
      ),
    );
  }

  @Post('contracts')
  async createContract(
    @CurrentSession() session: Session,
    @Body(new Valid(contractRequest)) body: z.infer<typeof contractRequest>,
  ) {
    const contractId = await this.backend.inActiveTenant(session, (transaction, actor) =>
      createContract(transaction, writers(transaction, actor, session).contracts, body),
    );
    return { contractId };
  }

  @Get('contracts/:id')
  contract(@CurrentSession() session: Session, @Param('id', uuid) id: string) {
    return this.backend.inActiveTenant(session, (transaction, actor) =>
      readContract(transaction, readers(transaction, actor).contracts, id as ContractId),
    );
  }

  @Post('contracts/:id/details')
  @HttpCode(204)
  async changeContract(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(contractDetailsRequest)) body: z.infer<typeof contractDetailsRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      updateContract(transaction, writers(transaction, actor, session).contracts, id as ContractId, body),
    );
  }

  @Post('contracts/:id/confirmation')
  @HttpCode(204)
  async confirm(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(contractConfirmationRequest)) body: z.infer<typeof contractConfirmationRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      confirmContract(transaction, writers(transaction, actor, session).contracts, id as ContractId, body),
    );
  }

  @Post('contracts/:id/status')
  @HttpCode(204)
  async closeContract(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(closedRequest)) body: z.infer<typeof closedRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      setContractClosed(transaction, writers(transaction, actor, session).contracts, id as ContractId, body),
    );
  }
}
