// Registre commun des indicateurs (§16.1) et panneau de preuves (§16.2). Le même panneau pour tous : la valeur, sa
// définition, et les lignes qu'elle compte ou écarte.
import {
  indicatorCodes,
  indicatorQuery,
  indicatorResultQuery,
  indicatorSettingRequest,
  type IndicatorCode,
  type IndicatorResponse,
  type IndicatorsResponse,
} from '@nexttransit/contracts';
import type { KpiResultId } from '@nexttransit/domain';
import type { Session } from '@nexttransit/identity';
import { listIndicators, presentReading, readResult, setIndicator } from '@nexttransit/kpi';
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentSession } from './access.guard.js';
import { pageSize } from './assets.controller.js';
import { Backend } from './backend.js';
import { readers, writers } from './callers.js';
import { computeIndicator } from './indicator-sources.js';
import { Valid } from './valid.pipe.js';

const known = new Valid(z.enum(indicatorCodes));

@Controller()
export class IndicatorsController {
  constructor(@Inject(Backend) private readonly backend: Backend) {}

  @Get('indicators')
  indicators(@CurrentSession() session: Session): Promise<IndicatorsResponse> {
    return this.backend.inActiveTenant(session, (transaction, actor) =>
      listIndicators(transaction, readers(transaction, actor).indicators),
    );
  }

  @Post('indicators/:code/settings')
  @HttpCode(204)
  async settings(
    @CurrentSession() session: Session,
    @Param('code', known) code: IndicatorCode,
    @Body(new Valid(indicatorSettingRequest)) body: z.infer<typeof indicatorSettingRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      setIndicator(transaction, writers(transaction, actor, session).indicators, code, body),
    );
  }

  /** Calculé à l'instant : rien n'est écrit. */
  @Get('indicators/:code')
  indicator(
    @CurrentSession() session: Session,
    @Param('code', known) code: IndicatorCode,
    @Query(new Valid(indicatorQuery)) query: z.infer<typeof indicatorQuery>,
  ): Promise<IndicatorResponse> {
    const { from, to, currency, meter, asset, contract, node, part, page } = query;
    return this.backend.inActiveTenant(session, async (transaction, actor) => {
      const { checked, label } = await computeIndicator(transaction, readers(transaction, actor), code, {
        asset,
        contract,
        node,
        days: from === undefined || to === undefined ? null : { from, to },
        currency: currency ?? null,
        meter: meter ?? null,
      });
      return presentReading(checked, { label, part, page, size: pageSize });
    });
  }

  /** Tel qu'un dossier l'a figé. */
  @Get('indicator-results/:id')
  result(
    @CurrentSession() session: Session,
    @Param('id', new Valid(z.uuid())) id: string,
    @Query(new Valid(indicatorResultQuery)) { part, page }: z.infer<typeof indicatorResultQuery>,
  ): Promise<IndicatorResponse> {
    return this.backend.inActiveTenant(session, (transaction, actor) =>
      readResult(transaction, readers(transaction, actor).indicators, id as KpiResultId, { part, page, size: pageSize }),
    );
  }
}
