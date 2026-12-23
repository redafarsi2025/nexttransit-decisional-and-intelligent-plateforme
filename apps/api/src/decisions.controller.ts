// Dossiers et décisions (§14.9, §14.10). Les règles sont dans modules/decision et dans la base.
import { readAsset } from '@nexttransit/assets';
import { readContract } from '@nexttransit/commercial';
import {
  contractCaseRequest,
  decisionCaseMoveRequest,
  decisionCaseRequest,
  decisionOptionRequest,
  decisionRequest,
  evidenceRequest,
} from '@nexttransit/contracts';
import {
  addEvidence,
  addOption,
  decideCase,
  evidenceTarget,
  listCases,
  moveCase,
  openCase,
  openContractCase,
  readCase,
} from '@nexttransit/decision';
import type { AssetId, ContractId, DecisionCaseId } from '@nexttransit/domain';
import type { Session } from '@nexttransit/identity';
import { freezeReading, readSummaries } from '@nexttransit/kpi';
import { Body, Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { CurrentSession } from './access.guard.js';
import { page, pageSize } from './assets.controller.js';
import { Backend } from './backend.js';
import { readers, writers } from './callers.js';
import { computeIndicator } from './indicator-sources.js';
import { instantOf } from './maintenance.controller.js';
import { Valid } from './valid.pipe.js';

const uuid = new Valid(z.uuid());

@Controller()
export class DecisionsController {
  constructor(@Inject(Backend) private readonly backend: Backend) {}

  @Get('decision-cases')
  async cases(@CurrentSession() session: Session) {
    return page(
      await this.backend.inActiveTenant(session, (transaction, actor) =>
        listCases(transaction, readers(transaction, actor).decisions, { limit: pageSize + 1 }),
      ),
    );
  }

  @Get('assets/:id/decision-cases')
  async assetCases(@CurrentSession() session: Session, @Param('id', uuid) id: string) {
    const rows = await this.backend.inActiveTenant(session, async (transaction, actor) => {
      const reader = readers(transaction, actor);
      // Un actif invisible répond comme un actif inexistant, même sans dossier.
      await readAsset(transaction, reader.assets, id as AssetId);
      return listCases(transaction, reader.decisions, { assetId: id as AssetId, limit: pageSize + 1 });
    });
    return page(rows);
  }

  @Post('assets/:id/decision-cases')
  open(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(decisionCaseRequest)) body: z.infer<typeof decisionCaseRequest>,
  ) {
    return this.backend.inActiveTenant(session, async (transaction, actor) =>
      openCase(transaction, writers(transaction, actor, session).decisions, {
        assetId: id as AssetId,
        defectId: body.defectId,
        question: body.question,
        dueAt: await instantOf(transaction, body.dueAt, 'dueAt'),
      }),
    );
  }

  @Get('contracts/:id/decision-cases')
  async contractCases(@CurrentSession() session: Session, @Param('id', uuid) id: string) {
    const rows = await this.backend.inActiveTenant(session, async (transaction, actor) => {
      const reader = readers(transaction, actor);
      // Un contrat invisible répond comme un contrat inexistant, même sans dossier.
      await readContract(transaction, reader.contracts, id as ContractId);
      return listCases(transaction, reader.decisions, { contractId: id as ContractId, limit: pageSize + 1 });
    });
    return page(rows);
  }

  @Post('contracts/:id/decision-cases')
  openOnContract(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(contractCaseRequest)) body: z.infer<typeof contractCaseRequest>,
  ) {
    return this.backend.inActiveTenant(session, async (transaction, actor) =>
      openContractCase(transaction, writers(transaction, actor, session).decisions, {
        contractId: id as ContractId,
        question: body.question,
        dueAt: await instantOf(transaction, body.dueAt, 'dueAt'),
      }),
    );
  }

  @Get('decision-cases/:id')
  case(@CurrentSession() session: Session, @Param('id', uuid) id: string) {
    return this.backend.inActiveTenant(session, async (transaction, actor) => {
      const reader = readers(transaction, actor);
      const found = await readCase(transaction, reader.decisions, id as DecisionCaseId);
      // Un chiffre se lit avec les droits de ses données, pas avec ceux du dossier : le registre en décide.
      const results = await readSummaries(
        transaction,
        reader.indicators,
        found.evidence.flatMap((item) => (item.kind === 'INDICATOR' ? [item.resultId] : [])),
      );
      return {
        ...found,
        evidence: found.evidence.map((item) =>
          item.kind === 'INDICATOR' ? { ...item, result: results.get(item.resultId) ?? null } : item,
        ),
      };
    });
  }

  @Post('decision-cases/:id/evidence')
  @HttpCode(204)
  async evidence(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(evidenceRequest)) body: z.infer<typeof evidenceRequest>,
  ): Promise<void> {
    const caseId = id as DecisionCaseId;
    await this.backend.inActiveTenant(session, async (transaction, actor) => {
      const { decisions, indicators } = writers(transaction, actor, session);
      if (body.kind !== 'INDICATOR') return addEvidence(transaction, decisions, caseId, body);
      // Calculé et figé dans la même transaction que la preuve, sur ce que vise le dossier.
      const target = await evidenceTarget(transaction, decisions, caseId);
      const { checked } = await computeIndicator(transaction, readers(transaction, actor), body.code, {
        days: { from: body.from, to: body.to },
        currency: body.currency,
        meter: body.meter,
        ...(target.assetId !== null
          ? { asset: target.assetId }
          : target.contractId !== null
            ? { contract: target.contractId }
            : { node: target.site }),
      });
      const resultId = await freezeReading(transaction, indicators, checked, { entityId: target.entityId, nodeId: target.site });
      return addEvidence(transaction, decisions, caseId, { kind: 'INDICATOR', resultId });
    });
  }

  @Post('decision-cases/:id/options')
  @HttpCode(204)
  async option(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(decisionOptionRequest)) body: z.infer<typeof decisionOptionRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      addOption(transaction, writers(transaction, actor, session).decisions, id as DecisionCaseId, body),
    );
  }

  @Post('decision-cases/:id/status')
  @HttpCode(204)
  async move(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(decisionCaseMoveRequest)) body: z.infer<typeof decisionCaseMoveRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      moveCase(transaction, writers(transaction, actor, session).decisions, id as DecisionCaseId, body),
    );
  }

  @Post('decision-cases/:id/decision')
  decide(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(decisionRequest)) body: z.infer<typeof decisionRequest>,
  ) {
    return this.backend.inActiveTenant(session, (transaction, actor) =>
      decideCase(transaction, writers(transaction, actor, session).decisions, id as DecisionCaseId, body),
    );
  }
}
