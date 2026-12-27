import { describe, expect, it } from 'vitest';
import { documentCover, type CoverDocument } from './document-cover.js';

const today = '2026-12-27';
const doc = (id: string, from: string | null, to: string | null, withoutExpiry = false): CoverDocument => ({ id, from, to, withoutExpiry });
const cover = (documents: CoverDocument[], noticeDays: number | null = 30) => documentCover({ today, noticeDays, documents });

describe('documentCover', () => {
  it('distingue expiré, bientôt et absent', () => {
    expect(cover([doc('a', '2025-12-27', '2026-12-26')])).toMatchObject({ state: 'EXPIRED', until: '2026-12-26', days: -1 });
    expect(cover([doc('a', '2026-01-10', '2027-01-09')])).toMatchObject({ state: 'EXPIRING', days: 13 });
    expect(cover([])).toEqual({ state: 'ABSENT', documentId: null, until: null, days: null, next: null });
  });

  it('vaut encore son dernier jour', () => {
    expect(cover([doc('a', null, today)])).toMatchObject({ state: 'EXPIRING', days: 0 });
  });

  it('compte le jour exact du préavis, et pas la veille', () => {
    expect(cover([doc('a', null, '2027-01-26')]).state).toBe('EXPIRING');
    expect(cover([doc('a', null, '2027-01-27')]).state).toBe('VALID');
  });

  it('ne juge pas « bientôt » sans préavis du client', () => {
    expect(cover([doc('a', null, '2026-12-28')], null)).toMatchObject({ state: 'VALID', days: 1 });
  });

  it('suit un renouvellement déjà écrit, sans trou', () => {
    const current = doc('a', '2026-01-10', '2027-01-09');
    expect(cover([current, doc('b', '2027-01-10', '2028-01-09')])).toMatchObject({ state: 'VALID', documentId: 'b', until: '2028-01-09' });
    // Un jour de trou : la couverture s'arrête bien au premier.
    expect(cover([current, doc('b', '2027-01-11', '2028-01-10')])).toMatchObject({ state: 'EXPIRING', documentId: 'a', until: '2027-01-09' });
  });

  it('un document sans échéance ne manque jamais', () => {
    expect(cover([doc('a', null, '2026-01-01'), doc('b', '2026-02-01', null, true)])).toMatchObject({ state: 'VALID', documentId: 'b', until: null });
  });

  it('une date à retrouver n’est ni valide ni expirée', () => {
    expect(cover([doc('a', null, null)])).toMatchObject({ state: 'UNDATED', documentId: 'a', until: null });
    // Le dernier écrit dit l'état : renouvelé, mais personne n'a noté l'échéance.
    expect(cover([doc('a', null, '2026-01-01'), doc('b', null, null)]).state).toBe('UNDATED');
    expect(cover([doc('b', null, null), doc('a', null, '2026-01-01')]).state).toBe('EXPIRED');
  });

  it('un document à venir ne couvre pas aujourd’hui', () => {
    const later = doc('b', '2027-01-05', '2028-01-04');
    expect(cover([later])).toMatchObject({ state: 'UPCOMING', documentId: 'b', next: '2027-01-05' });
    expect(cover([doc('a', null, '2026-12-01'), later])).toMatchObject({ state: 'EXPIRED', documentId: 'a', next: '2027-01-05' });
  });

  it('ne perd pas la couverture pour un ancien document écrit après coup', () => {
    expect(cover([doc('a', '2026-03-01', '2027-03-01'), doc('old', '2025-03-01', '2026-02-28')])).toMatchObject({ state: 'VALID', documentId: 'a' });
    // Expiré : depuis la fin la plus tardive, pas depuis le dernier document écrit.
    const [recent, old] = [doc('a', null, '2026-12-19'), doc('old', null, '2025-12-19')];
    for (const written of [[recent, old], [old, recent]]) expect(cover(written)).toMatchObject({ state: 'EXPIRED', documentId: 'a', until: '2026-12-19', days: -8 });
  });
});
