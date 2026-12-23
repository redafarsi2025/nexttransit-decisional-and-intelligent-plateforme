import { RuleViolation } from '@nexttransit/domain';
import { describe, expect, it } from 'vitest';
import { checkRows, compareRows, rankedKey, rankRepeats, validateMapping, type Mapping, type PublishedRank } from './check.js';
import { readDate, readDecimal, readInstant } from './values.js';

describe('nombres exacts', () => {
  it.each([
    ['12345', ',', '12345'],
    ['12 345,50', ',', '12345.5'],
    ['12\u00a0345,5', ',', '12345.5'],
    ['12\u202f345', ',', '12345'],
    ['1.234.567,8', ',', '1234567.8'],
    ['1,234,567.8', '.', '1234567.8'],
    ['0,250', ',', '0.25'],
    ['007', '.', '7'],
    ['-3', '.', '-3'],
    ['-0,0', ',', '0'],
  ] as const)('lit « %s » avec le séparateur « %s »', (text, separator, expected) => {
    expect(readDecimal(text, separator)).toBe(expected);
  });

  it.each([
    ['1.5', ','], // avec la virgule décimale, le point sépare seulement des milliers
    ['1,5', '.'],
    ['12,34,5', '.'],
    ['1.234,5', '.'],
    ['abc', '.'],
    ['', '.'],
    ['1e3', '.'],
    ['12 km', ','],
  ] as const)('refuse « %s » avec le séparateur « %s »', (text, separator) => {
    expect(readDecimal(text, separator)).toBeNull();
  });
});

describe('dates et instants', () => {
  it("lit l'ordre de date choisi, jamais deviné", () => {
    expect(readDate('03/04/2026', 'DMY')).toBe('2026-04-03');
    expect(readDate('03/04/2026', 'MDY')).toBe('2026-03-04');
    expect(readDate('2026/04/03', 'YMD')).toBe('2026-04-03');
    expect(readDate('2026-04-03', 'DMY')).toBe('2026-04-03'); // ISO, sans ambiguïté
  });

  it('refuse une date qui n’existe pas ou mal formée', () => {
    expect(readDate('31/02/2026', 'DMY')).toBeNull();
    expect(readDate('03/04/26', 'DMY')).toBeNull();
    expect(readDate('2026-04-03 10:00', 'DMY')).toBeNull();
    expect(readInstant('2026-04-03 25:00', 'DMY', 'Africa/Algiers')).toBeNull();
  });

  it("met une heure sans décalage dans le fuseau du client, et garde un décalage écrit", () => {
    expect(readInstant('03/04/2026 08:30', 'DMY', 'Africa/Algiers')?.toISOString()).toBe('2026-04-03T07:30:00.000Z');
    expect(readInstant('2026-04-03', 'DMY', 'Africa/Algiers')?.toISOString()).toBe('2026-04-02T23:00:00.000Z');
    expect(readInstant('2026-04-03T08:30:00Z', 'DMY', 'Africa/Algiers')?.toISOString()).toBe('2026-04-03T08:30:00.000Z');
    expect(readInstant('2026-04-03T08:30+02:00', 'DMY', 'UTC')?.toISOString()).toBe('2026-04-03T06:30:00.000Z');
  });

  it("suit l'heure d'été d'un fuseau qui en a une", () => {
    expect(readInstant('2026-07-01 12:00', 'YMD', 'Europe/Paris')?.toISOString()).toBe('2026-07-01T10:00:00.000Z');
    expect(readInstant('2026-01-01 12:00', 'YMD', 'Europe/Paris')?.toISOString()).toBe('2026-01-01T11:00:00.000Z');
  });
});

const headers = ['Code', 'Date', 'Km', 'Heures'];
const meters: Mapping = {
  fields: { asset_code: 'Code', read_at: 'Date', km_value: 'Km', hours_value: 'Heures' },
  dateOrder: 'DMY',
  decimalSeparator: ',',
};
const context = { now: new Date('2026-12-20T12:00:00Z'), timeZone: 'Africa/Algiers', place: 'lieu-1' };
const check = (...rows: string[][]) =>
  checkRows('METER_READING', headers, meters, rows.map((cells, index) => ({ rowNumber: index + 2, cells })), context);
const codes = (row: { issues: { code: string; field?: string }[] } | undefined) =>
  row?.issues.map(({ code, field }) => (field ? `${code}:${field}` : code));

describe('correspondance des colonnes', () => {
  const refusal = (mapping: Mapping) => {
    try {
      validateMapping('METER_READING', headers, mapping);
      return 'acceptée';
    } catch (error) {
      if (error instanceof RuleViolation) return error.rule;
      throw error;
    }
  };
  it('accepte une correspondance complète', () => {
    expect(refusal(meters)).toBe('acceptée');
  });
  it.each([
    ['un champ inconnu', { ...meters.fields, fuel: 'Km' }, 'import.unknown_field'],
    ['un en-tête absent du fichier', { ...meters.fields, km_value: 'Kilomètres' }, 'import.unknown_header'],
    ['un en-tête pris deux fois', { ...meters.fields, hours_value: 'Km' }, 'import.header_mapped_twice'],
    ['un champ obligatoire oublié', { asset_code: 'Code', km_value: 'Km' }, 'import.required_field_unmapped'],
  ])('refuse %s', (_label, fields, rule) => {
    expect(refusal({ ...meters, fields })).toBe(rule);
  });
});

describe('contrôle des relevés de compteur', () => {
  it('rend les valeurs canoniques et une clé pour une ligne juste', () => {
    const [row] = check([' ab-12 ', '19/12/2026 08:00', '125 400,5', '']);
    expect(row).toMatchObject({
      status: 'VALID',
      issues: [],
      normalized: { asset_code: 'AB-12', read_at: '2026-12-19T07:00:00.000Z', km_value: '125400.5' },
    });
    expect(row?.key).toHaveLength(32);
    expect(row?.normalized).not.toHaveProperty('hours_value'); // vide : absent, jamais zéro
  });

  it('accepte les heures moteur seules, comme pour un engin de chantier', () => {
    expect(check(['PEL-3', '19/12/2026', '', '8 512,25'])[0]?.normalized).toMatchObject({ hours_value: '8512.25' });
  });

  it.each([
    [['A', '19/12/2026', '-5', ''], ['NEGATIVE:km_value']],
    [['A', '19/12/2026', 'beaucoup', ''], ['NOT_A_NUMBER:km_value']],
    [['A', '32/12/2026', '5', ''], ['NOT_A_DATE:read_at']],
    [['A', '21/12/2026 12:00', '5', ''], ['FUTURE_DATE:read_at']],
    [['', '19/12/2026', '5', ''], ['REQUIRED:asset_code']],
    [['A', '', '5', ''], ['REQUIRED:read_at']],
    [['A', '19/12/2026', '', ''], ['NO_READING']],
    [['A', '19/12/2026', '5'], ['COLUMN_COUNT']],
  ])('bloque %j', (cells, expected) => {
    const [row] = check(cells);
    expect(row?.status).toBe('INVALID');
    expect(codes(row)).toEqual(expected);
    expect(row?.key).toBeNull();
  });

  it("une valeur illisible n'est pas en plus déclarée absente", () => {
    expect(codes(check(['A', 'hier', '5', ''])[0])).toEqual(['NOT_A_DATE:read_at']);
  });
});

describe('contrôle du registre des actifs', () => {
  const assetHeaders = ['Code', 'Classe', 'Mise en service', 'Km', 'Relevé le'];
  const assets: Mapping = {
    fields: {
      internal_code: 'Code',
      class_code: 'Classe',
      commissioned_on: 'Mise en service',
      km_value: 'Km',
      reading_at: 'Relevé le',
    },
    dateOrder: 'DMY',
    decimalSeparator: ',',
  };
  const checkAsset = (cells: string[]) =>
    checkRows('ASSET_REGISTER', assetHeaders, assets, [{ rowNumber: 2, cells }], context)[0];

  it('demande une décision pour une mise en service future, sans bloquer', () => {
    const row = checkAsset(['C-1', 'truck', '01/01/2027', '', '']);
    expect(row?.status).toBe('WARNING');
    expect(codes(row)).toEqual(['FUTURE_DATE:commissioned_on']);
    expect(row?.normalized).toMatchObject({ internal_code: 'C-1', class_code: 'TRUCK', commissioned_on: '2027-01-01' });
  });

  it('exige la date du relevé quand un premier relevé est donné', () => {
    expect(codes(checkAsset(['C-1', 'TRUCK', '', '1000', '']))).toEqual(['REQUIRED:reading_at']);
    expect(checkAsset(['C-1', 'TRUCK', '', '', ''])?.status).toBe('VALID');
  });
});

const nothing = () => ({ byKey: new Map<string, Record<string, string>>(), identifiers: new Map() });

describe('doublons et contradictions', () => {
  it('publie une seule fois deux lignes identiques du même fichier', () => {
    const rows = compareRows('METER_READING', check(['A', '19/12/2026', '5', ''], ['a', '19/12/2026', '5,0', '']), nothing());
    expect(rows.map(({ status }) => status)).toEqual(['VALID', 'WARNING']);
    expect(codes(rows[1])).toEqual(['DUPLICATE_IN_FILE']);
  });

  it('bloque deux lignes de même identité et de valeurs différentes', () => {
    const rows = compareRows('METER_READING', check(['A', '19/12/2026', '5', ''], ['A', '19/12/2026', '6', '']), nothing());
    expect(rows.map(({ status }) => status)).toEqual(['INVALID', 'INVALID']);
    expect(rows.map(codes)).toEqual([['CONFLICT_IN_FILE'], ['CONFLICT_IN_FILE']]);
  });

  it('signale ce qui est déjà publié, et bloque ce qui le contredit', () => {
    const [same, other] = check(['A', '19/12/2026', '5', ''], ['B', '19/12/2026', '7', '']);
    if (!same?.key || !other?.key || !same.normalized || !other.normalized) throw new Error('lignes attendues');
    const byKey = new Map([
      [same.key.toString('hex'), same.normalized],
      [other.key.toString('hex'), { ...other.normalized, km_value: '8' }],
    ]);
    const rows = compareRows('METER_READING', [same, other], { byKey, identifiers: new Map() });
    expect(rows.map(codes)).toEqual([['ALREADY_IMPORTED'], ['CONFLICT_WITH_IMPORTED']]);
    expect(rows.map(({ status }) => status)).toEqual(['WARNING', 'INVALID']);
  });

  it("un champ vide d'un côté seulement n'est pas une contradiction : une donnée absente n'est pas une valeur", () => {
    const [full, partial] = check(['A', '19/12/2026', '5', '7'], ['A', '19/12/2026', '5', '']);
    if (!full?.key || !full.normalized || !partial) throw new Error('lignes attendues');
    const byKey = new Map([[full.key.toString('hex'), full.normalized]]);
    const [row] = compareRows('METER_READING', [partial], { byKey, identifiers: new Map() });
    expect(codes(row)).toEqual(['ALREADY_IMPORTED_PARTLY']);
    expect(row?.status).toBe('WARNING');
    const inFile = compareRows('METER_READING', check(['A', '19/12/2026', '5', '7'], ['A', '19/12/2026', '5', '']), nothing());
    expect(inFile.map(codes)).toEqual([[], ['DUPLICATE_IN_FILE']]);
  });
});

describe("identifiants uniques d'un actif", () => {
  const assetHeaders = ['Code', 'Classe', 'Châssis', 'Immatriculation'];
  const assets: Mapping = {
    fields: { internal_code: 'Code', class_code: 'Classe', chassis: 'Châssis', registration: 'Immatriculation' },
    dateOrder: 'DMY',
    decimalSeparator: ',',
  };
  const rowsOf = (...rows: string[][]) =>
    checkRows('ASSET_REGISTER', assetHeaders, assets, rows.map((cells, index) => ({ rowNumber: index + 2, cells })), context);

  it('montre un châssis ou une immatriculation porté par deux actifs du fichier, sans bloquer', () => {
    const rows = compareRows('ASSET_REGISTER', rowsOf(['A1', 'CAM', 'VF1234', '123-45'], ['A2', 'CAM', 'vf1234', '999']), nothing());
    expect(rows.map(codes)).toEqual([['DUPLICATE_IDENTIFIER:chassis'], ['DUPLICATE_IDENTIFIER:chassis']]);
    expect(rows.map(({ status }) => status)).toEqual(['WARNING', 'WARNING']);
  });

  it('montre un identifiant déjà publié pour un autre actif, mais pas pour le même', () => {
    const [same, other] = rowsOf(['A1', 'CAM', 'VF1', ''], ['A2', 'CAM', 'VF2', '']);
    if (!same?.key) throw new Error('ligne attendue');
    const identifiers = new Map([['chassis', new Map([['VF1', new Set([same.key.toString('hex')])], ['VF2', new Set(['autre'])]])]]);
    const rows = compareRows('ASSET_REGISTER', [same, other].filter((row) => row !== undefined), { byKey: new Map(), identifiers });
    expect(rows.map(codes)).toEqual([[], ['DUPLICATE_IDENTIFIER:chassis']]);
  });
});

describe('dates à la limite', () => {
  it('refuse un décalage horaire impossible et des séparateurs mélangés', () => {
    expect(readInstant('2026-01-01T10:00+99:99', 'DMY', 'UTC')).toBeNull();
    expect(readInstant('2026-01-01T10:00+14:30', 'DMY', 'UTC')).toBeNull();
    expect(readInstant('2026-01-01T10:00+14:00', 'DMY', 'UTC')?.toISOString()).toBe('2025-12-31T20:00:00.000Z');
    expect(readDate('01-01/2026', 'DMY')).toBeNull();
  });

  it("juge une mise en service future sur la date du client, pas sur la date UTC", () => {
    // 20/12/2026 à 23:30 UTC : il est déjà 00:30 le 21 à Alger.
    const late = { ...context, now: new Date('2026-12-20T23:30:00Z') };
    const headersOf = ['Code', 'Classe', 'Mise en service'];
    const mapping: Mapping = {
      fields: { internal_code: 'Code', class_code: 'Classe', commissioned_on: 'Mise en service' },
      dateOrder: 'DMY',
      decimalSeparator: ',',
    };
    const [row] = checkRows('ASSET_REGISTER', headersOf, mapping, [{ rowNumber: 2, cells: ['A', 'CAM', '21/12/2026'] }], late);
    expect(row?.issues).toEqual([]);
  });
});

describe('dépenses : une identité peut se répéter', () => {
  const headers = ['Date', 'Poste', 'Montant', 'Engin', 'Km', 'Litres'];
  const mapping: Mapping = {
    fields: { spent_on: 'Date', category: 'Poste', amount: 'Montant', asset_code: 'Engin', km_value: 'Km', litres: 'Litres' },
    dateOrder: 'DMY',
    decimalSeparator: ',',
  };
  const read = (rows: string[][], place = 'lieu-1') =>
    checkRows('EXPENSE', headers, mapping, rows.map((cells, index) => ({ rowNumber: index + 2, cells })), { ...context, place });
  const fill = (km: string, litres = '') => ['05/01/2026', 'Gasoil', '5000', 'CAM-1', km, litres];
  const identity = (rows: ReturnType<typeof read>) => rows[0]?.key?.toString('hex') ?? '';
  const ranked = (cells: string[][], ranks: PublishedRank[]) => {
    const rows = read(cells);
    const result = rankRepeats(rows, new Map([[identity(rows), ranks]]));
    const ofRank = new Map([1, 2, 3, 4].map((rank) => [rankedKey(Buffer.from(identity(rows), 'hex'), rank).toString('hex'), rank]));
    return {
      ranks: result.rows.map(({ key }) => ofRank.get(key?.toString('hex') ?? '')),
      codes: compareRows('EXPENSE', result.rows, { byKey: result.published, identifiers: new Map() }).map(({ issues }) =>
        issues.map(({ code }) => code),
      ),
    };
  };
  const values = (km?: string): Record<string, string> => ({
    spent_on: '2026-01-05',
    category: 'Gasoil',
    amount: '5000',
    asset_code: 'CAM-1',
    ...(km !== undefined && { km_value: km }),
  });

  it('garde deux pleins du même jour, et même deux lignes identiques : chacune a son rang', () => {
    expect(ranked([fill('100'), fill('400'), fill('400')], [])).toEqual({ ranks: [1, 2, 3], codes: [[], [], []] });
  });

  it('reconnaît chaque ligne déjà publiée une seule fois, dans n’importe quel ordre', () => {
    expect(ranked([fill('400'), fill('100'), fill('900')], [values('100'), values('400')])).toEqual({
      ranks: [2, 1, 3],
      codes: [['ALREADY_IMPORTED'], ['ALREADY_IMPORTED'], []],
    });
    expect(ranked([fill('100'), fill('100')], [values('100')])).toEqual({ ranks: [1, 2], codes: [['ALREADY_IMPORTED'], []] });
  });

  it('une ligne moins complète ne prend pas la place d’une ligne identique', () => {
    expect(ranked([fill(''), fill('100')], [values('100'), values()])).toEqual({
      ranks: [2, 1],
      codes: [['ALREADY_IMPORTED'], ['ALREADY_IMPORTED']],
    });
    expect(ranked([fill('100', '50')], [values('100')]).codes).toEqual([['ALREADY_IMPORTED_PARTLY']]);
  });

  it('une ligne annulée ou illisible ne s’oppose à rien, mais garde son rang', () => {
    expect(ranked([fill('100')], [null])).toEqual({ ranks: [2], codes: [[]] });
  });

  it('sans actif ni site écrit, le lieu du lot distingue deux dépenses ; avec un actif, non', () => {
    const rent = ['05/01/2026', 'Loyer', '50000', '', '', ''];
    expect(identity(read([rent], 'lieu-1'))).not.toBe(identity(read([rent], 'lieu-2')));
    expect(identity(read([fill('1')], 'lieu-1'))).toBe(identity(read([fill('1')], 'lieu-2')));
  });
});
