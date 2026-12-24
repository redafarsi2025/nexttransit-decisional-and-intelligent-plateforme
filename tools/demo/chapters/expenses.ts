// Les dépenses de toute l'entreprise : postes, prix du gasoil de référence, six fichiers publiés, deux saisies à la
// main, et un dernier fichier à contrôler devant le prospect.
import { historyDays } from '../calendar.ts';
import type { DemoVehicle } from '../sectors.ts';
import { frenchDate, idOf, importFile, type Chapter, type Stage, type Story } from '../story.ts';

/** Dinars par litre dans la démonstration. Se change ici, comme un client change le sien à l'écran. */
export const fuelPrice = 31;
/** Dinars par litre d'huile moteur, en bidon de 20 litres. */
const oilPrice = 830;

export const categories = {
  FUEL: 'Gasoil',
  TYRES_TRACKS: 'Pneus et trains de roulement',
  PARTS: 'Pièces détachées',
  EXTERNAL_WORKSHOP: 'Atelier extérieur',
  LUBRICANTS: 'Lubrifiants',
  INSURANCE: 'Assurance',
  TECHNICAL_INSPECTION: 'Contrôle technique',
  FINE: 'Amendes',
  PAYROLL: 'Salaires (montant global)',
  SUBCONTRACTING: 'Sous-traitance',
  PREMISES: 'Loyers et énergie',
  OVERHEAD: 'Frais généraux',
} as const;

/** Ce qu'il faut pour écrire les dépenses, sans base ni serveur. */
type Facts = Pick<Stage, 'sector' | 'calendar' | 'usage'>;

export interface Line {
  day: number;
  nature: keyof typeof categories;
  amount: number;
  vehicle?: DemoVehicle;
  site?: string;
  contract?: string | undefined;
  litres?: number;
  quantity?: number;
  supplier?: string;
  periodic?: true;
  /** Sans numéro, le contrôle signale une dépense qui en répète une autre. */
  invoice: string | null;
}

const columns = [
  ['Date', 'spent_on'],
  ['Poste', 'category'],
  ['Montant', 'amount'],
  ['Équipement', 'asset_code'],
  ['Site', 'site_code'],
  ['Contrat ou chantier', 'contract_code'],
  ['Litres', 'litres'],
  ['Plein complet', 'full_tank'],
  ['Quantité', 'quantity'],
  ['Km', 'km_value'],
  ['Heures', 'hours_value'],
  ['Fournisseur', 'supplier'],
  ['N° de facture', 'invoice_number'],
  ['Périodique', 'periodic'],
] as const;

const french = (value: number) => String(value).replace('.', ',');

function rowOf({ calendar, usage }: Facts, line: Line) {
  const { vehicle, day } = line;
  const isFuel = line.nature === 'FUEL' && vehicle !== undefined;
  return [
    frenchDate(calendar.day(day)),
    categories[line.nature],
    french(line.amount),
    vehicle?.code ?? null,
    line.site ?? null,
    line.contract ?? null,
    line.litres === undefined ? null : french(line.litres),
    isFuel ? 'oui' : null,
    line.quantity ?? null,
    isFuel && vehicle.km ? usage.meter(vehicle, 'KM', day) : null,
    isFuel && vehicle.hours ? usage.meter(vehicle, 'HOURS', day) : null,
    line.supplier ?? null,
    line.invoice,
    line.periodic ? 'oui' : null,
  ];
}

/** Les pleins : chaque équipement en fait un quand son réservoir est à moitié vide, d'après la même courbe d'usage. */
function refuels({ sector, usage }: Facts, vehicle: DemoVehicle, first: number, last: number): Line[] {
  const tank = sector.classes.find(({ code }) => code === vehicle.classCode)?.tank ?? 0;
  const kind = vehicle.km ? 'KM' : 'HOURS';
  const lines: Line[] = [];
  let before = usage.meter(vehicle, kind, first + 1);
  let burnt = 0;
  for (let day = first; day >= last; day -= 1) {
    if (!usage.worked(vehicle, day)) continue;
    const now = usage.meter(vehicle, kind, day);
    // Depuis onze semaines, l'un d'eux brûle un quart de plus : c'est ce que l'écran des coûts doit faire voir.
    const drift = vehicle.code === sector.cast.thirsty && day <= 77 ? 1.25 : 1;
    burnt += ((now - before) * vehicle.consumption * drift) / (kind === 'KM' ? 100 : 1);
    before = now;
    if (burnt < tank * 0.5) continue;
    const litres = Math.round(burnt);
    burnt = 0;
    lines.push({
      day,
      nature: 'FUEL',
      amount: litres * fuelPrice,
      litres,
      vehicle,
      contract: vehicle.contract,
      supplier: sector.suppliers.fuel,
      invoice: `BON-${vehicle.code}-${String(historyDays - day)}`,
    });
  }
  return lines;
}

/** Ce qui revient chaque mois, au même jour du mois. */
function monthly({ sector, calendar }: Facts): Line[] {
  const { monthly: amounts, suppliers, vehicles, headquarters } = sector;
  const lines: Line[] = [];
  for (let day = historyDays - 2; day >= 3; day -= 1) {
    const [, month = '', date] = calendar.day(day).split('-');
    // Un mois n'est jamais la copie du précédent.
    const vary = (amount: number) => Math.round((amount * (97 + ((Number(month) * 5) % 7))) / 100 / 100) * 100;
    const of = (nature: Line['nature'], amount: number, more: Partial<Line> = {}): Line => ({
      day,
      nature,
      amount: vary(amount),
      site: headquarters,
      invoice: `${nature.slice(0, 4)}-${calendar.day(day).slice(0, 7)}`,
      ...more,
    });
    if (date === '28') lines.push(of('PAYROLL', amounts.payroll, { periodic: true }));
    if (date === '05') lines.push(of('PREMISES', amounts.premises, { periodic: true, supplier: 'Bailleur démo (fictif)' }));
    if (date === '20') lines.push(of('OVERHEAD', amounts.overhead));
    if (date === '25') {
      lines.push(of('SUBCONTRACTING', amounts.subcontracting, { contract: vehicles[0]?.contract, supplier: suppliers.subcontractor }));
    }
    if (date === '12') {
      const { tyres, lubricants } = amounts;
      lines.push(of('PARTS', amounts.parts, { supplier: suppliers.parts }));
      lines.push(of('LUBRICANTS', lubricants.amount, { litres: lubricants.litres, supplier: suppliers.parts }));
      lines.push(of('TYRES_TRACKS', tyres.amount, { quantity: tyres.quantity, supplier: suppliers.tyres }));
    }
  }
  return lines;
}

/** Ce qui n'arrive qu'une fois, dont les réparations que raconte l'atelier. */
function singular({ sector }: Facts): Line[] {
  const { cast, amounts, suppliers, vehicles } = sector;
  const of = (code: string) => vehicles.find((vehicle) => vehicle.code === code);
  const on = (code: string, line: Omit<Line, 'vehicle' | 'contract'>): Line => {
    const vehicle = of(code);
    return { ...line, ...(vehicle && { vehicle, contract: vehicle.contract }) };
  };
  return [
    ...vehicles
      .filter(({ code }) => code !== cast.retired)
      .map(({ code, classCode }, index) =>
        on(code, {
          day: 150 - index,
          nature: 'INSURANCE',
          amount: sector.classes.find((one) => one.code === classCode)?.insurance ?? 0,
          supplier: suppliers.insurance,
          periodic: true,
          invoice: `ASS-DEMO-${String(index + 1)}`,
        }),
      ),
    on(cast.repeat, { day: 125, nature: 'PARTS', amount: amounts.part, quantity: 1, supplier: suppliers.parts, invoice: 'FA-DEMO-0117' }),
    on(cast.repeat, { day: 124, nature: 'EXTERNAL_WORKSHOP', amount: amounts.labour, supplier: suppliers.workshop, invoice: 'FA-DEMO-0121' }),
    on(cast.repeat, { day: 67, nature: 'PARTS', amount: amounts.part, quantity: 1, supplier: suppliers.parts, invoice: 'FA-DEMO-0208' }),
    on(cast.repeat, { day: 66, nature: 'EXTERNAL_WORKSHOP', amount: amounts.labour, supplier: suppliers.workshop, invoice: 'FA-DEMO-0211' }),
    on(cast.inspection, { day: 53, nature: 'TECHNICAL_INSPECTION', amount: amounts.inspection, supplier: suppliers.workshop, invoice: 'FA-DEMO-0236' }),
    on(cast.wear, { day: 24, nature: 'TYRES_TRACKS', amount: amounts.wear, supplier: suppliers.tyres, invoice: 'FA-DEMO-0279' }),
    on(cast.slot, { day: 39, nature: 'LUBRICANTS', amount: amounts.serviceOil * oilPrice, litres: amounts.serviceOil, supplier: suppliers.parts, invoice: 'FA-DEMO-0254' }),
    // Une réparation dont personne n'a écrit l'ordre de travail : la règle CX-WKO-01 la met au registre.
    on(cast.falseAlarm, { day: 31, nature: 'EXTERNAL_WORKSHOP', amount: amounts.labour, supplier: suppliers.workshop, invoice: 'FA-DEMO-0266' }),
    on(cast.fined, { day: 46, nature: 'FINE', amount: 8_000, invoice: 'PV-DEMO-01' }),
  ];
}

async function* settings({ calendar, post }: Stage): Story {
  yield [historyDays + 1, '09:30'];
  const { categoryIds } = await post<{ categoryIds: string[] }>('finances', '/expense-categories', {
    categories: Object.entries(categories).map(([nature, name]) => ({ nature, name })),
  });
  const fuel = categoryIds[Object.keys(categories).indexOf('FUEL')] ?? '';
  await post('finances', `/expense-categories/${fuel}/reference-price`, {
    currency: 'DZD',
    unitPrice: String(fuelPrice),
    tolerancePercent: '5',
    validFrom: calendar.day(historyDays + 1),
  });
  await post('finances', '/expense-settings', { duplicateWindowDays: 3 });
}

/** Les six mois de dépenses publiées, de la plus ancienne à la plus récente. */
export const linesOf = (facts: Facts): Line[] =>
  [
    ...facts.sector.vehicles.flatMap((vehicle) => refuels(facts, vehicle, historyDays - 2, 3)),
    ...monthly(facts),
    ...singular(facts),
  ].sort((one, other) => other.day - one.day);

async function* files(stage: Stage): Story {
  const { calendar } = stage;
  const all = linesOf(stage);
  for (let first = historyDays - 2; first > 2; first -= 30) {
    const last = Math.max(first - 29, 3);
    yield [last - 2, '10:30'];
    await importFile(stage, 'parc', {
      kind: 'EXPENSE',
      site: null,
      name: `depenses-${calendar.day(last).slice(0, 7)}-demo.csv`,
      columns,
      rows: all.filter(({ day }) => day <= first && day >= last).map((line) => rowOf(stage, line)),
    });
  }
}

/** Le fichier du jour, laissé au contrôle : une ligne juste, quatre à regarder et une à corriger. */
async function* toReview(stage: Stage): Story {
  const { sector, calendar } = stage;
  yield [1, '16:45'];
  const { cast, suppliers, vehicles } = sector;
  const vehicle = (code: string) => {
    const found = vehicles.find((one) => one.code === code);
    if (!found) throw new Error(`Démonstration : équipement ${code} absent`);
    return found;
  };
  const tank = sector.classes.find(({ code }) => code === vehicle(cast.wear).classCode)?.tank ?? 0;
  const litres = Math.round(tank * 0.6);
  const washing: Line = { day: 2, nature: 'EXTERNAL_WORKSHOP', amount: 12_500, vehicle: vehicle(cast.slot), supplier: suppliers.workshop, invoice: null };
  const rows = [
    { day: 2, nature: 'PARTS', amount: 18_900, vehicle: vehicle(cast.toSign), supplier: suppliers.parts, invoice: 'FA-DEMO-0312' },
    washing,
    washing,
    { day: 2, nature: 'FUEL', amount: Math.round(litres * fuelPrice * 1.6), litres, vehicle: vehicle(cast.wear), supplier: suppliers.fuel, invoice: 'BON-DEMO-DOUTE' },
    { day: 2, nature: 'PARTS', amount: 22_000, vehicle: vehicle(cast.retired), supplier: suppliers.parts, invoice: 'FA-DEMO-0315' },
  ] satisfies Line[];
  // Le plein douteux ne porte pas de compteur : seul le prix du litre pose question.
  const cells = rows.map((line) => rowOf(stage, line).map((cell, index) => (columns[index]?.[1] === 'full_tank' ? null : cell)));
  const unknown = [frenchDate(calendar.day(2)), categories.PARTS, '9500', 'INCONNU-99', ...Array<null>(10).fill(null)];
  await importFile(stage, 'parc', {
    kind: 'EXPENSE',
    site: null,
    name: 'depenses-a-controler-demo.csv',
    columns,
    rows: [...cells, unknown],
    publish: false,
  });
}

/** Deux dépenses saisies à l'écran par le directeur financier. */
async function* byHand({ sector, calendar, ids, post, get }: Stage): Story {
  yield [1, '11:00'];
  const known = await get<{ id: string; nature: string }[]>('finances', '/expense-categories');
  const entries = [
    // Un contrat dont personne n'a encore créé la fiche : l'écran « Contrats » propose de le faire.
    { nature: 'OVERHEAD', amount: '24500', contractCode: 'DEMO-CT-SANS-FICHE', acceptedIssues: ['UNKNOWN_CONTRACT'], supplier: 'Papeterie démo (fictif)', invoiceNumber: 'FA-DEMO-0320' },
    { nature: 'PREMISES', amount: '61800', supplier: 'Électricité démo (fictif)', invoiceNumber: 'FA-DEMO-0321' },
  ];
  for (const { nature, ...entry } of entries) {
    const answer = await post<{ outcome: string }>('finances', '/expenses', {
      spentOn: calendar.day(1),
      categoryId: known.find((category) => category.nature === nature)?.id,
      currency: null,
      assetCode: null,
      nodeId: idOf(ids.sites, sector.headquarters),
      contractCode: null,
      litres: null,
      fullTank: null,
      quantity: null,
      kmValue: null,
      hoursValue: null,
      periodic: null,
      acceptedIssues: [],
      ...entry,
    });
    if (answer.outcome !== 'RECORDED') throw new Error(`Démonstration : dépense ${nature} : ${JSON.stringify(answer)}`);
  }
}

export const expenses: Chapter = (stage) => [settings(stage), files(stage), toReview(stage), byHand(stage)];
