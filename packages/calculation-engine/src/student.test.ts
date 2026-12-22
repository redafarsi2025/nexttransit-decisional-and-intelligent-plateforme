import { expect, test } from 'vitest';
import { studentQuantile } from './student.js';

test.each([
  // Table usuelle de la loi de Student, bilatérale.
  [0.9, 1, 6.3138],
  [0.9, 2, 2.92],
  [0.9, 3, 2.3534],
  [0.95, 1, 12.7062],
  [0.95, 2, 4.3027],
  [0.95, 3, 3.1824],
  [0.95, 4, 2.7764],
  [0.95, 5, 2.5706],
  [0.95, 10, 2.2281],
  [0.99, 7, 3.4995],
  [0.95, 30, 2.0423],
])('à %d de confiance et %d degrés de liberté, la table donne %d', (confidence, df, expected) => {
  expect(studentQuantile(confidence, df)).toBeCloseTo(expected, 3);
});
