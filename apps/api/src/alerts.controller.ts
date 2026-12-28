// Alertes, registre des exceptions et réglages des règles (§13.1, §14.8, §14.12). Les règles sont dans modules/decision
// et dans la base ; ici, un dossier ouvert depuis une alerte reçoit aussi les indicateurs du registre.
import {
  alertActionRequest,
  alertCaseRequest,
  alertPolicyRequest,
  alertsQuery,
  exceptionsQuery,
  hypothesisRequest,
  observationRequest,
  observationRule,
  ruleCodes,
  ruleSettingRequest,
  type AlertCaseResponse,
  type AlertResponse,
  type AlertRulesResponse,
  type EngineRuleCode,
  type IndicatorCode,
} from '@nexttransit/contracts';
import { tenantCountry, tenantToday, type TenantTransaction } from '@nexttransit/database';
import {
  addEvidence,
  addHypothesis,
  listAlerts,
  listExceptions,
  listRules,
  observe,
  openAlertCase,
  readAlert,
  setAlertPolicy,
  setRule,
  treatAlert,
  type Target,
} from '@nexttransit/decision';
import { AccessDenied, RuleViolation, type AlertId, type DecisionCaseId } from '@nexttransit/domain';
import type { Session } from '@nexttransit/identity';
import { freezeReading } from '@nexttransit/kpi';
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentSession } from './access.guard.js';
import { pageSize } from './assets.controller.js';
import { Backend } from './backend.js';
import { readers, writers } from './callers.js';
import { computeIndicator } from './indicator-sources.js';
import { instantOf } from './maintenance.controller.js';
import { suggestedPolicyFor } from './proposals.js';
import { Valid } from './valid.pipe.js';

const uuid = new Valid(z.uuid());

/** Les impacts connus que le registre sait calculer pour ce que vise le dossier. */
const impactsOf = ({ assetId, contractId }: Target): readonly IndicatorCode[] =>
  assetId !== null ? ['FL-02', 'FL-20', 'FL-08'] : contractId !== null ? ['DP-01'] : ['FL-01', 'FL-20'];

@Controller()
export class AlertsController {
  constructor(@Inject(Backend) private readonly backend: Backend) {}

  @Get('alerts')
  alerts(@CurrentSession() session: Session, @Query(new Valid(alertsQuery)) query: z.infer<typeof alertsQuery>) {
    return this.backend.inActiveTenant(session, (transaction, actor) =>
      listAlerts(transaction, readers(transaction, actor).decisions, { ...query, size: pageSize }),
    );
  }

  @Get('alerts/:id')
  alert(@CurrentSession() session: Session, @Param('id', uuid) id: string) {
    return this.backend.inActiveTenant(session, (transaction, actor) =>
      readAlert(transaction, readers(transaction, actor).decisions, id as AlertId),
    );
  }

  @Post('alerts')
  observe(
    @CurrentSession() session: Session,
    @Body(new Valid(observationRequest)) body: z.infer<typeof observationRequest>,
  ) {
    return this.backend.inActiveTenant(session, (transaction, actor) =>
      observe(transaction, writers(transaction, actor, session).decisions, body),
    );
  }

  @Post('alerts/:id/actions')
  @HttpCode(204)
  async act(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(alertActionRequest)) body: z.infer<typeof alertActionRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, async (transaction, actor) =>
      treatAlert(
        transaction,
        writers(transaction, actor, session).decisions,
        id as AlertId,
        body.action === 'SNOOZE' ? { ...body, until: await instantOf(transaction, body.until, 'until') } : body,
      ),
    );
  }

  /** « Décider » : le dossier s'ouvre avec l'alerte, ses faits et les indicateurs de la même période. Rien n'est lancé. */
  @Post('alerts/:id/case')
  decide(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(alertCaseRequest)) body: z.infer<typeof alertCaseRequest>,
  ): Promise<AlertCaseResponse> {
    return this.backend.inActiveTenant(session, async (transaction, actor) => {
      const { decisions, indicators } = writers(transaction, actor, session);
      const reader = readers(transaction, actor);
      const { caseId, number, target } = await openAlertCase(transaction, decisions, {
        ...body,
        alertId: id as AlertId,
        dueAt: await instantOf(transaction, body.dueAt, 'dueAt'),
      });
      const alert = await readAlert(transaction, reader.decisions, id as AlertId);
      const days = await daysOf(transaction, alert);
      const codes = new Set(impactsOf(target));
      if (alert.facts?.kind === 'INDICATOR_BELOW_TARGET') codes.add(alert.facts.indicator);
      // Les litres à expliquer se lisent avec la consommation de l'équipement, sans aucun montant.
      if (alert.facts?.kind === 'FUEL_TO_EXPLAIN') codes.add('FL-10');
      if (alert.facts?.kind === 'SERVICE_DUE') codes.add('FL-04');
      if (alert.facts?.kind === 'COST_ABOVE_GROUP') codes.add('FL-09');
      if (alert.facts?.kind === 'SAME_SYSTEM_REPAIRED') codes.add('FL-07');
      const cited: AlertCaseResponse['indicators'] = [];
      for (const code of codes) {
        try {
          const { checked } = await computeIndicator(transaction, reader, code, {
            days,
            currency: null,
            meter: null,
            ...(target.assetId !== null
              ? { asset: target.assetId }
              : target.contractId !== null
                ? { contract: target.contractId }
                : { node: target.site }),
          });
          const resultId = await freezeReading(transaction, indicators, checked, { entityId: target.entityId, nodeId: target.site });
          await addEvidence(transaction, decisions, caseId, { kind: 'INDICATOR', resultId });
          cited.push({ code, state: checked.reading.outcome.status === 'COMPUTED' ? 'CITED' : 'NO_DATA' });
        } catch (error) {
          // Refusés avant toute écriture : la transaction reste bonne, le dossier s'ouvre sans ce chiffre et le dit.
          if (error instanceof AccessDenied) cited.push({ code, state: 'NOT_READABLE' });
          else if (error instanceof RuleViolation && error.rule === 'kpi.too_many_lines') cited.push({ code, state: 'TOO_LONG' });
          else throw error;
        }
      }
      return { caseId, number, indicators: cited };
    });
  }

  @Post('decision-cases/:id/hypotheses')
  @HttpCode(204)
  async hypothesis(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(hypothesisRequest)) body: z.infer<typeof hypothesisRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      addHypothesis(transaction, writers(transaction, actor, session).decisions, id as DecisionCaseId, body.statement),
    );
  }

  @Get('exceptions')
  exceptions(@CurrentSession() session: Session, @Query(new Valid(exceptionsQuery)) query: z.infer<typeof exceptionsQuery>) {
    return this.backend.inActiveTenant(session, (transaction, actor) =>
      listExceptions(transaction, readers(transaction, actor).decisions, { ...query, size: pageSize }),
    );
  }

  @Get('alert-rules')
  rules(@CurrentSession() session: Session): Promise<AlertRulesResponse> {
    return this.backend.inActiveTenant(session, async (transaction, actor) => ({
      ...(await listRules(transaction, readers(transaction, actor).decisions)),
      suggestedPolicy: suggestedPolicyFor(await tenantCountry(transaction)),
    }));
  }

  @Post('alert-policy')
  @HttpCode(204)
  async policy(
    @CurrentSession() session: Session,
    @Body(new Valid(alertPolicyRequest)) body: z.infer<typeof alertPolicyRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      setAlertPolicy(transaction, writers(transaction, actor, session).decisions, body),
    );
  }

  @Post('alert-rules/:code/settings')
  @HttpCode(204)
  async rule(
    @CurrentSession() session: Session,
    @Param('code', new Valid(z.enum(ruleCodes).exclude([observationRule]))) code: EngineRuleCode,
    @Body(new Valid(ruleSettingRequest)) body: z.infer<typeof ruleSettingRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      setRule(transaction, writers(transaction, actor, session).decisions, code, body),
    );
  }
}

/** Les jours que couvre l'alerte, sans dépasser aujourd'hui. */
async function daysOf(transaction: TenantTransaction, { window }: AlertResponse): Promise<{ from: string; to: string }> {
  const today = await tenantToday(transaction);
  return { from: window.from, to: window.to !== null && window.to < today ? window.to : today };
}
