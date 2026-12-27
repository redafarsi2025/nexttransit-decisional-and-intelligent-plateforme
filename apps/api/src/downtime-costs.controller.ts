// Où partent les jours d'arrêt et ce qu'ils coûtent, et le coût d'une journée d'arrêt donné par le client. Lire les
// jours demande `asset.read` ; lire l'argent, `downtime_cost.read` ; le fixer, `downtime_cost.manage`.
import { listClasses, listTracking } from '@nexttransit/assets';
import {
  downtimeCostsQuery,
  downtimeRateRequest,
  type DowntimeCostsResponse,
  type DowntimeRatesResponse,
} from '@nexttransit/contracts';
import { tenantCurrency, tenantPeriod, tenantToday } from '@nexttransit/database';
import type { Session } from '@nexttransit/identity';
import { downtimeCostsOf, listDowntimeRates, setDowntimeRate, type RateChange, type StopStep, type StopTime } from '@nexttransit/maintenance';
import { Body, Controller, Get, HttpCode, Inject, Post, Query } from '@nestjs/common';
import type { z } from 'zod';
import { CurrentSession } from './access.guard.js';
import { pageSize } from './assets.controller.js';
import { Backend } from './backend.js';
import { readers, writers } from './callers.js';
import { Refusal } from './refusal.js';
import { Valid } from './valid.pipe.js';

/** Le temps caché n'est pas « sans coût » : la personne ne peut pas savoir s'il en a un. */
const timeOf = ({ planned, unplanned, uncosted, costs }: StopTime, hidden: number) => ({
  planned,
  unplanned,
  uncosted: uncosted - hidden,
  hidden,
  costs: [...costs],
});

@Controller()
export class DowntimeCostsController {
  constructor(@Inject(Backend) private readonly backend: Backend) {}

  @Get('downtime-costs')
  costs(
    @CurrentSession() session: Session,
    @Query(new Valid(downtimeCostsQuery)) { from, to, step, page }: z.infer<typeof downtimeCostsQuery>,
  ): Promise<DowntimeCostsResponse> {
    return this.backend.inActiveTenant(session, async (transaction, actor) => {
      const reader = readers(transaction, actor);
      const period = await tenantPeriod(transaction, from === undefined || to === undefined ? null : { from, to });
      if (!period) throw new Refusal(400, 'invalid_request', ['from']);
      const report = await downtimeCostsOf(transaction, reader.maintenance, {
        from: period.from,
        to: period.to,
        tracked: await listTracking(transaction, reader.assets, { from: period.from, until: period.to }),
      });
      const within = (stop: (typeof report.stops)[number], wanted: StopStep) => {
        const found = stop.steps.find((one) => one.step === wanted);
        return found ? found.unplanned + found.planned : 0;
      };
      const chosen = step
        ? report.stops.filter((stop) => within(stop, step) > 0).sort((a, b) => within(b, step) - within(a, step))
        : report.stops;
      // Un arrêt partagé entre deux sites a une ligne pour chacun, mais ne compte qu'une fois.
      const distinct = (stops: typeof report.stops) => new Set(stops.map(({ id }) => id)).size;
      return {
        formula: report.formula,
        period: { ...period, from: period.from.toISOString(), to: period.to.toISOString() },
        total: { ...timeOf(report.total, report.hidden), stops: distinct(report.stops), unplannedStops: distinct(report.stops.filter(({ total }) => total.unplanned > 0)) },
        step: step ?? null,
        steps: report.steps.map((one) => ({
          step: one.step,
          stops: one.stops,
          ...timeOf(one, report.hiddenSteps.get(one.step) ?? 0),
        })),
        withoutCost: report.withoutCost,
        items: chosen.slice((page - 1) * pageSize, page * pageSize).map((stop) => {
          const time = (of: StopTime) => timeOf(of, stop.costReadable ? 0 : of.unplanned);
          return {
            downtimeId: stop.id,
            assetId: stop.asset.id,
            internalCode: stop.asset.internalCode,
            className: stop.asset.className,
            siteName: stop.asset.siteName,
            canOpen: stop.asset.canOpen,
            shared: stop.shared,
            cause: stop.cause,
            startedAt: stop.startedAt.toISOString(),
            plannedEndAt: stop.plannedEndAt?.toISOString() ?? null,
            endedAt: stop.endedAt?.toISOString() ?? null,
            reportDelay: stop.defect && Math.max(0, stop.defect.reportedAt.getTime() - stop.defect.observedAt.getTime()),
            workOrders: stop.workOrders,
            ...time(stop.total),
            steps: stop.steps.map((one) => ({ step: one.step, ...time(one) })),
          };
        }),
        page,
        pages: Math.max(1, Math.ceil(chosen.length / pageSize)),
      };
    });
  }

  @Get('downtime-rates')
  rates(@CurrentSession() session: Session): Promise<DowntimeRatesResponse> {
    return this.backend.inActiveTenant(session, async (transaction, actor) => {
      const reader = readers(transaction, actor);
      const rates = await listDowntimeRates(transaction, reader.maintenance);
      const classes = await listClasses(transaction, reader.assets);
      const histories = new Map(rates.classes.map(({ classId, history }) => [classId, history]));
      const dated = (history: RateChange[]) => history.map((one) => ({ ...one, enteredAt: one.enteredAt.toISOString() }));
      const names = new Map(classes.map(({ id, name }) => [id, name]));
      return {
        currency: await tenantCurrency(transaction),
        today: await tenantToday(transaction),
        canManageClasses: await reader.maintenance.can('downtime_cost.manage', null),
        classes: classes.map(({ id, name }) => ({ classId: id, name, history: dated(histories.get(id) ?? []) })),
        assets: rates.assets.map(({ assetId, internalCode, classId, history }) => ({
          assetId,
          internalCode,
          className: names.get(classId) ?? '',
          history: dated(history),
        })),
      };
    });
  }

  @Post('downtime-rates')
  @HttpCode(204)
  async setRate(
    @CurrentSession() session: Session,
    @Body(new Valid(downtimeRateRequest)) body: z.infer<typeof downtimeRateRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      setDowntimeRate(transaction, writers(transaction, actor, session).maintenance, body),
    );
  }
}
