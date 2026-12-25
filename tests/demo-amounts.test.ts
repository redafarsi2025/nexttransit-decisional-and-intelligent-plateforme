// Les montants de la démonstration restent dans les ordres de grandeur relevés en Algérie en décembre 2026. Les sources
// sont dans docs/missions/donnees-de-demonstration.md : un prix qui change là-bas change aussi ici.
import { describe, expect, it } from 'vitest';
import { calendarFrom, historyDays } from '../tools/demo/calendar.ts';
import { linesOf, type Line } from '../tools/demo/chapters/expenses.ts';
import { sectors } from '../tools/demo/sectors.ts';
import { usageOf } from '../tools/demo/usage.ts';

type Range = readonly [low: number, high: number];

/** Fourchettes en dinars, écrites à part des montants qu'elles contrôlent. */
const ranges: Record<string, Record<'premises' | 'tyre' | 'replacement' | 'wear' | 'inspection', Range> & { staff: number }> = {
  transport: {
    staff: 18,
    premises: [250_000, 450_000],
    tyre: [80_000, 105_000],
    replacement: [10_000_000, 16_000_000],
    wear: [330_000, 430_000],
    inspection: [3_000, 4_500],
  },
  logistique: {
    staff: 30,
    premises: [900_000, 1_300_000],
    tyre: [35_000, 50_000],
    replacement: [9_000_000, 15_000_000],
    wear: [45_000, 70_000],
    inspection: [3_000, 4_500],
  },
  btph: {
    staff: 34,
    premises: [150_000, 300_000],
    tyre: [120_000, 160_000],
    replacement: [17_000_000, 26_000_000],
    wear: [350_000, 600_000],
    inspection: [8_000, 16_000],
  },
};

// Dates fixes : l'âge des équipements ne doit pas faire échouer l'essai dans un an.
const loadedOn = (day: number) => calendarFrom(new Date(Date.UTC(2026, 11, day, 12)));
const calendar = loadedOn(23);
const daysPerYear = 365.25;
const workedDaysPerYear = (daysPerYear * 6) / 7;

const between = (what: string, value: number, [low, high]: Range) => {
  expect(value, what).toBeGreaterThanOrEqual(low);
  expect(value, what).toBeLessThanOrEqual(high);
};

describe.each(sectors.map((sector) => [sector.slug, sector] as const))('Montants de la démonstration : %s', (slug, sector) => {
  const range = ranges[slug];
  if (!range) throw new Error(`Aucune fourchette pour ${slug}`);
  const lines = linesOf({ sector, calendar, usage: usageOf(sector, calendar) });
  const sum = (nature?: Line['nature']) =>
    lines.filter((line) => nature === undefined || line.nature === nature).reduce((total, { amount }) => total + amount, 0);
  const total = sum();

  it('le compteur de départ va avec l’âge et l’usage de chaque équipement', () => {
    const start = Date.parse(calendar.day(historyDays));
    for (const { code, year, km, hours } of sector.vehicles) {
      const age = (start - Date.parse(`${String(year)}-03-15`)) / 86_400_000 / daysPerYear;
      for (const meter of [km, hours]) {
        // Un équipement a pu travailler moins, ou plus, qu'aujourd'hui : jamais moitié moins, ni moitié plus.
        if (meter) between(code, meter.start / age / (meter.perDay * workedDaysPerYear), [0.7, 1.5]);
      }
    }
  });

  it('chaque plein est au prix officiel du litre et tient dans le réservoir, quel que soit le jour du chargement', () => {
    // Seul le jour de la semaine change l'usage : sept dates suffisent.
    for (let day = 1; day <= 7; day += 1) {
      const facts = { sector, calendar: loadedOn(day) };
      const fuel = linesOf({ ...facts, usage: usageOf(sector, facts.calendar) }).filter(({ nature }) => nature === 'FUEL');
      expect(fuel.length).toBeGreaterThan(50);
      for (const { amount, litres = 0, vehicle } of fuel) {
        expect(amount).toBe(litres * 31);
        const tank = sector.classes.find(({ code }) => code === vehicle?.classCode)?.tank ?? 0;
        expect(litres, `${vehicle?.code ?? ''}, chargement du ${facts.calendar.day(0)}`).toBeLessThanOrEqual(tank);
      }
    }
  });

  it('les prix sont ceux du marché', () => {
    const { monthly, amounts, classes } = sector;
    between('un pneu', monthly.tyres.amount / monthly.tyres.quantity, range.tyre);
    between('changement de pneus ou de chenilles', amounts.wear, range.wear);
    between('contrôle technique', amounts.inspection, range.inspection);
    between('amende', sum('FINE'), [7_000, 9_000]);
    between('loyers du mois', monthly.premises, range.premises);
    between('coût d’un salarié par mois', monthly.payroll / range.staff, [60_000, 100_000]);
    between('équipement neuf', amounts.replacement, range.replacement);
    between('reprise rapportée au neuf', amounts.tradeIn / amounts.replacement, [0.1, 0.35]);
    between('réparation rapportée au neuf', (amounts.part + amounts.labour) / amounts.replacement, [0.01, 0.06]);
    for (const { name, insurance } of classes) between(`assurance : ${name}`, insurance, [12_000, 120_000]);
    for (const { name, dailyStop } of classes) if (dailyStop !== null) between(`journée d’arrêt : ${name}`, dailyStop, [5_000, 35_000]);
    const repeated = sector.vehicles.find(({ code }) => code === sector.cast.repeat);
    const usual = classes.find(({ code }) => code === repeated?.classCode)?.dailyStop ?? 0;
    between('journée d’arrêt de l’équipement souvent en panne', amounts.repeatStop / usual, [1.1, 1.6]);
    for (const { amount, litres = 0 } of lines.filter(({ nature }) => nature === 'LUBRICANTS')) {
      between('un litre d’huile', amount / litres, [550, 860]);
    }
  });

  it('chaque poste garde sa place dans le total, et le total va avec la taille du parc', () => {
    between('salaires', sum('PAYROLL') / total, [0.3, 0.5]);
    between('gasoil', sum('FUEL') / total, [0.04, 0.2]);
    between('pneus', sum('TYRES_TRACKS') / total, [0.02, 0.13]);
    between('assurance', sum('INSURANCE') / total, [0.01, 0.05]);
    between('total par équipement et par mois', total / 6 / sector.vehicles.length, [350_000, 650_000]);
  });

  it('les contrats paient l’activité : un peu plus que toutes les dépenses, et chacun plus que les siennes', () => {
    // Montant convenu ramené aux six mois de dépenses, au prorata des jours du contrat.
    const inHistory = sector.contracts.map(({ code, amount, startedAgo, endsIn }) => ({
      code,
      due: (amount * historyDays) / (startedAgo + endsIn),
      spent: lines.filter(({ contract }) => contract === code).reduce((sumOf, line) => sumOf + line.amount, 0),
    }));
    between('contrats rapportés aux dépenses', inHistory.reduce((all, { due }) => all + due, 0) / total, [1.05, 1.35]);
    for (const { code, due, spent } of inHistory) between(`dépenses rattachées à ${code}`, spent / due, [0.01, 0.6]);
  });

  it('un contrat de transport se vend entre 60 et 130 dinars par kilomètre', () => {
    const carried = sector.contracts.filter(({ code }) => sector.vehicles.some(({ contract, km }) => contract === code && km));
    for (const { code, amount, startedAgo, endsIn } of slug === 'btph' ? [] : carried) {
      const perDay = sector.vehicles.filter(({ contract }) => contract === code).reduce((all, { km }) => all + (km?.perDay ?? 0), 0);
      between(code, amount / (((startedAgo + endsIn) * 6) / 7) / perDay, [60, 130]);
    }
  });
});
