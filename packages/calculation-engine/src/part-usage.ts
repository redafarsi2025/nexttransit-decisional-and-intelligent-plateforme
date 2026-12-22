// L'usage de la pièce, pas celui du véhicule : un pneu change de position ou de véhicule, et ne s'use pas en stock.
import { parseDecimal, parseInstant, type Micro } from './quantity.js';

export const usageUnits = ['KM', 'HOURS', 'CYCLES'] as const;
export type UsageUnit = (typeof usageUnits)[number];

/** Relevé d'un compteur ; `null` quand il n'a pas été noté. */
export interface MeterReading {
  readonly meterId: string;
  readonly value: string;
}

/** Une période de pose sur un équipement. Un changement de compteur ferme la période et en ouvre une autre. */
export interface Fitting {
  readonly meterId: string;
  readonly unit: UsageUnit;
  readonly mounted: { readonly at: string; readonly reading: string | null };
  /** `null` : encore posée. */
  readonly dismounted: { readonly at: string; readonly reading: string | null } | null;
}

export type UsageFault = 'USAGE_UNKNOWN' | 'USAGE_INCONSISTENT';
/** Où en était la pièce : dans quelle pose, et à quel relevé du compteur de cette pose. */
export interface Position {
  readonly fitting: number;
  readonly reading: Micro;
}

interface Period {
  readonly meterId: string;
  /** Pose comptée dans une autre unité : son usage reste inconnu dans la nôtre. */
  readonly otherUnit: boolean;
  readonly start: number;
  readonly startReading: Micro | null;
  readonly end: number;
  readonly endReading: Micro | null;
}

const optional = (text: string | null | undefined, field: string): Micro | null =>
  text === null || text === undefined ? null : parseDecimal(text, field);

export class PartUsage {
  readonly #periods: readonly Period[];
  readonly #since: number;

  /** `since` : début de la série. Les poses terminées avant n'ont plus d'effet, même incomplètes. */
  constructor(fittings: readonly Fitting[], unit: UsageUnit, since: number) {
    this.#since = since;
    this.#periods = fittings
      .map(({ meterId, unit: fittingUnit, mounted, dismounted }) => {
        const otherUnit = fittingUnit !== unit;
        const endReading = optional(dismounted?.reading, 'dismounted.reading');
        return {
          meterId,
          otherUnit,
          start: parseInstant(mounted.at, 'mounted.at'),
          startReading: optional(mounted.reading, 'mounted.reading'),
          end: dismounted ? parseInstant(dismounted.at, 'dismounted.at') : Infinity,
          endReading: otherUnit ? null : endReading,
        };
      })
      .filter(({ start, end }) => Math.max(start, end) > since)
      .sort((a, b) => a.start - b.start || a.end - b.end);
    let free = -Infinity;
    for (const { meterId, start, end } of this.#periods) {
      if (end < start) throw new RangeError(`fittings : dépose avant la pose (compteur ${meterId})`);
      if (start < free) throw new RangeError(`fittings : deux poses en même temps (compteur ${meterId})`);
      free = end;
    }
  }

  locate(at: number, reading: MeterReading | null): Position | UsageFault {
    const value = optional(reading?.value, 'reading.value');
    const onMeter = this.#periods.findIndex((p) => p.start <= at && at <= p.end && p.meterId === reading?.meterId);
    const period = this.#periods[onMeter];
    if (period && value !== null) {
      if (period.otherUnit) return 'USAGE_UNKNOWN';
      const before = period.startReading !== null && value < period.startReading;
      const after = period.endReading !== null && value > period.endReading;
      return before || after ? 'USAGE_INCONSISTENT' : { fitting: onMeter, reading: value };
    }
    if (this.#periods.some((p) => p.start < at && at < p.end)) {
      return reading ? 'USAGE_INCONSISTENT' : 'USAGE_UNKNOWN';
    }
    // Pièce déposée : elle en est restée au relevé de sa dernière dépose, ou de sa première pose.
    const last = this.#periods.findLastIndex((p) => p.end <= at);
    const next = this.#periods[last + 1];
    if (next && value !== null && next.meterId === reading?.meterId && next.startReading === value) {
      return { fitting: last + 1, reading: value };
    }
    const nearest = this.#periods[Math.max(last, 0)];
    const rest = last === -1 ? nearest?.startReading : nearest?.endReading;
    if (rest === null || rest === undefined) return 'USAGE_UNKNOWN';
    // Un autre relevé révèle une pose non enregistrée. À l'instant du remplacement, il peut venir de l'ancienne pose.
    const elsewhere = reading !== null && (reading.meterId !== nearest?.meterId || value !== rest);
    if (elsewhere && at > this.#since) return 'USAGE_INCONSISTENT';
    return { fitting: Math.max(last, 0), reading: rest };
  }

  /**
   * Usage de la pièce entre deux positions prises dans l'ordre du temps, poses intermédiaires comprises. Le jour d'une
   * permutation, `from` peut porter la pose suivante : la pièce n'a pas servi entre les deux, l'usage est nul.
   */
  between(from: Position, to: Position): Micro | UsageFault {
    if (from.fitting === to.fitting) return to.reading - from.reading;
    let total = 0n;
    for (let index = from.fitting; index <= to.fitting; index += 1) {
      const start = index === from.fitting ? from.reading : this.#periods[index]?.startReading;
      const end = index === to.fitting ? to.reading : this.#periods[index]?.endReading;
      if (start === null || start === undefined || end === null || end === undefined) return 'USAGE_UNKNOWN';
      if (end < start) return 'USAGE_INCONSISTENT';
      total += end - start;
    }
    return total;
  }
}
