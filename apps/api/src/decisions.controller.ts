// Dossiers et décisions (§14.9, §14.10). Les règles sont dans modules/decision et dans la base.
import { readAsset } from '@nexttransit/assets';
import { readContract } from '@nexttransit/commercial';
import {
  actionChangeRequest,
  actionRequest,
  approvalLimitsRequest,
  contractCaseRequest,
  decisionCaseMoveRequest,
  decisionCaseRequest,
  decisionCasesQuery,
  decisionOptionRequest,
  decisionRequest,
  evidenceRequest,
  followUpQuery,
  reviewRequest,
} from '@nexttransit/contracts';
import {
  addEvidence,
  addOption,
  changeAction,
  decideCase,
  evidenceTarget,
  listCases,
  listCostChoices,
  listFollowUp,
  listProofs,
  moveCase,
  openCase,
  openContractCase,
  planAction,
  readApprovalLimits,
  readCase,
  recordOutcome,
  reviewTarget,
  setApprovalLimits,
  type Target,
} from '@nexttransit/decision';
import type { AssetId, ContractId, DecisionActionId, DecisionCaseId } from '@nexttransit/domain';
import type { Session } from '@nexttransit/identity';
import { freezeReading, readSummaries } from '@nexttransit/kpi';
import { settings } from '@nexttransit/settings';
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentSession } from './access.guard.js';
import { page, pageSize } from './assets.controller.js';
import { Backend } from './backend.js';
import { readers, writers } from './callers.js';
import { computeIndicator } from './indicator-sources.js';
import { instantOf } from './maintenance.controller.js';
import { Valid } from './valid.pipe.js';

const uuid = new Valid(z.uuid());

/** Un indicateur se calcule sur ce que vise le dossier, et sur rien d'autre. */
const subjectOf = (target: Target) =>
  target.assetId !== null ? { asset: target.assetId } : target.contractId !== null ? { contract: target.contractId } : { node: target.site };

@Controller()
export class DecisionsController {
  constructor(@Inject(Backend) private readonly backend: Backend) {}

  @Get('decision-cases')
  async cases(@CurrentSession() session: Session, @Query(new Valid(decisionCasesQuery)) { show }: z.infer<typeof decisionCasesQuery>) {
    return page(
      await this.backend.inActiveTenant(session, (transaction, actor) =>
        listCases(transaction, readers(transaction, actor).decisions, { show, limit: pageSize + 1 }),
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
        [...found.evidence.map((item) => (item.kind === 'INDICATOR' ? item.resultId : null)), ...(found.followUp?.outcomes ?? []).map(({ resultId }) => resultId)].filter(
          (one) => one !== null,
        ),
      );
      return {
        ...found,
        suggestedReviewDays: settings.proposals.decisionReviewDays,
        evidence: found.evidence.map((item) =>
          item.kind === 'INDICATOR' ? { ...item, result: results.get(item.resultId) ?? null } : item,
        ),
        followUp: found.followUp && {
          ...found.followUp,
          outcomes: found.followUp.outcomes.map(({ resultId, ...outcome }) => {
            if (resultId === null) return { ...outcome, measure: { state: 'NONE' } };
            const result = results.get(resultId);
            return { ...outcome, measure: result ? { state: 'READ', resultId, result } : { state: 'HIDDEN' } };
          }),
        },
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
        ...subjectOf(target),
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

  @Get('decision-follow-up')
  followUp(@CurrentSession() session: Session, @Query(new Valid(followUpQuery)) { show }: z.infer<typeof followUpQuery>) {
    return this.backend.inActiveTenant(session, (transaction, actor) =>
      listFollowUp(transaction, readers(transaction, actor).decisions, { show, limit: pageSize }),
    );
  }

  @Post('decision-cases/:id/actions')
  @HttpCode(204)
  async plan(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(actionRequest)) body: z.infer<typeof actionRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      planAction(transaction, writers(transaction, actor, session).decisions, id as DecisionCaseId, body),
    );
  }

  @Get('decision-actions/:id/proofs')
  proofs(@CurrentSession() session: Session, @Param('id', uuid) id: string) {
    return this.backend.inActiveTenant(session, (transaction, actor) =>
      listProofs(transaction, writers(transaction, actor, session).decisions, id as DecisionActionId, { limit: pageSize }),
    );
  }

  @Post('decision-actions/:id/changes')
  @HttpCode(204)
  async changeAction(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(actionChangeRequest)) body: z.infer<typeof actionChangeRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      changeAction(transaction, writers(transaction, actor, session).decisions, id as DecisionActionId, body),
    );
  }

  @Get('decision-cases/:id/costs')
  costs(@CurrentSession() session: Session, @Param('id', uuid) id: string) {
    return this.backend.inActiveTenant(session, (transaction, actor) =>
      listCostChoices(transaction, writers(transaction, actor, session).decisions, id as DecisionCaseId, { limit: pageSize }),
    );
  }

  @Post('decision-cases/:id/outcomes')
  @HttpCode(204)
  async review(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(reviewRequest)) body: z.infer<typeof reviewRequest>,
  ): Promise<void> {
    const caseId = id as DecisionCaseId;
    await this.backend.inActiveTenant(session, async (transaction, actor) => {
      const { decisions, indicators } = writers(transaction, actor, session);
      const { target, indicator } = await reviewTarget(transaction, decisions, caseId);
      const { period, ...outcome } = body;
      if (period === null || indicator === null) return recordOutcome(transaction, decisions, caseId, { ...outcome, resultId: null });
      // Le même indicateur que la référence, recalculé et figé dans la même transaction que le résultat.
      const { checked } = await computeIndicator(transaction, readers(transaction, actor), indicator.code, {
        days: period,
        currency: indicator.currency,
        meter: indicator.meter,
        ...subjectOf(target),
      });
      const resultId = await freezeReading(transaction, indicators, checked, { entityId: target.entityId, nodeId: target.site });
      return recordOutcome(transaction, decisions, caseId, { ...outcome, resultId });
    });
  }

  @Get('approval-limits')
  limits(@CurrentSession() session: Session) {
    return this.backend.inActiveTenant(session, (transaction, actor) =>
      readApprovalLimits(transaction, readers(transaction, actor).decisions),
    );
  }

  @Post('approval-limits')
  @HttpCode(204)
  async setLimits(
    @CurrentSession() session: Session,
    @Body(new Valid(approvalLimitsRequest)) body: z.infer<typeof approvalLimitsRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      setApprovalLimits(transaction, writers(transaction, actor, session).decisions, body),
    );
  }
}
