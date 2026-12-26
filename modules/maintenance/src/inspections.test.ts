import { describe, expect, it } from 'vitest';
import { evaluateInspectionVerdict, parseScaledDecimal } from './inspections.js';

describe('inspections mesurées — calcul exact du verdict (3.6)', () => {
  it('convertit des décimales exactes sans erreur flottante', () => {
    expect(parseScaledDecimal('0')).toBe(0n);
    expect(parseScaledDecimal('3.25')).toBe(32_500n);
    expect(parseScaledDecimal('12.3456')).toBe(123_456n);
    expect(parseScaledDecimal('-1.5')).toBe(-15_000n);
  });

  it('rend NO_LIMIT quand aucun seuil n’est réglé (limite retirée ou absente)', () => {
    expect(evaluateInspectionVerdict('MIN_OK', null, null, '2.0')).toBe('NO_LIMIT');
    expect(evaluateInspectionVerdict('MAX_OK', null, null, '95.0')).toBe('NO_LIMIT');
  });

  it('évalue correctement MIN_OK (ex. profondeur de pneu en mm)', () => {
    expect(evaluateInspectionVerdict('MIN_OK', '4.0', '2.0', '4.0')).toBe('OK');
    expect(evaluateInspectionVerdict('MIN_OK', '4.0', '2.0', '3.9999')).toBe('WARNING');
    expect(evaluateInspectionVerdict('MIN_OK', '4.0', '2.0', '2.0')).toBe('WARNING');
    expect(evaluateInspectionVerdict('MIN_OK', '4.0', '2.0', '1.9999')).toBe('CRITICAL');
  });

  it('évalue correctement MAX_OK (ex. usure, jeu, température)', () => {
    expect(evaluateInspectionVerdict('MAX_OK', '80', '95', '80')).toBe('OK');
    expect(evaluateInspectionVerdict('MAX_OK', '80', '95', '80.0001')).toBe('WARNING');
    expect(evaluateInspectionVerdict('MAX_OK', '80', '95', '95')).toBe('WARNING');
    expect(evaluateInspectionVerdict('MAX_OK', '80', '95', '95.0001')).toBe('CRITICAL');
  });

  it('gère un seul seuil réglé (alerte seule ou critique seul)', () => {
    expect(evaluateInspectionVerdict('MIN_OK', null, '1.6', '1.5')).toBe('CRITICAL');
    expect(evaluateInspectionVerdict('MIN_OK', null, '1.6', '1.6')).toBe('OK');
    expect(evaluateInspectionVerdict('MAX_OK', '10', null, '10.1')).toBe('WARNING');
    expect(evaluateInspectionVerdict('MAX_OK', '10', null, '9.9')).toBe('OK');
  });
});
