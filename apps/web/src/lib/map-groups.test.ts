import { describe, expect, it } from 'vitest';
import { coordinate, crowded, frameOf, groupSites } from './map-groups';

const algiers = { id: 'a', latitude: 36.75, longitude: 3.06 };
const blida = { id: 'b', latitude: 36.47, longitude: 2.83 };
const oran = { id: 'c', latitude: 35.7, longitude: -0.63 };
const ids = (zoom: number) => groupSites([algiers, blida, oran], zoom, 48).map(({ sites }) => sites.map(({ id }) => id).join(''));

describe('pastilles des sites', () => {
  it('se regroupent de loin et se séparent de près', () => {
    expect(ids(2)).toEqual(['abc']);
    expect(ids(6)).toEqual(['ab', 'c']);
    expect(ids(9)).toEqual(['a', 'b', 'c']);
  });

  it('au même endroit, restent ensemble à tout niveau : le groupe garde chaque site', () => {
    const [group] = groupSites([algiers, { ...algiers, id: 'd' }], 22, 48);
    expect(group?.sites.map(({ id }) => id)).toEqual(['a', 'd']);
    expect(group).toMatchObject({ latitude: algiers.latitude, longitude: algiers.longitude });
  });

  it('trop proches pour deux noms, les pastilles restent et les noms se taisent', () => {
    const box = { width: 148, height: 56 };
    expect(crowded([algiers, blida, oran], 6, box)).toEqual([true, true, false]);
    expect(crowded([algiers, blida, oran], 11, box)).toEqual([false, false, false]);
  });

  it('le cadre contient chaque site ; sans site, aucun cadre', () => {
    expect(frameOf([algiers, blida, oran])).toEqual([-0.63, 35.7, 3.06, 36.75]);
    expect(frameOf([])).toBeNull();
  });
});

describe('une coordonnée écrite à la main', () => {
  it.each([['36,7538', 36.7538], [' 36.7538 ', 36.7538], ['-0,63', -0.63], ['\u22120.63', -0.63], ['0', 0], ['90', 90]])('lit « %s »', (text, value) => {
    expect(coordinate(text, 90)).toBe(value);
  });
  it.each(['', 'abc', '36.75.1', '36°45', '90.1', '-91', '1e3', '36 7538'])('refuse « %s »', (text) => {
    expect(coordinate(text, 90)).toBeNull();
  });
});
