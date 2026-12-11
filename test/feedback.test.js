import assert from 'node:assert/strict';
import test from 'node:test';
import { missGapM } from '../public/share.js';

const square = (x, y, size) => [[x, y], [x + size, y], [x + size, y + size], [x, y + size]];

test('行政區 0% 時算出圈選與正解的最短距離', () => {
  const target = [[square(0, 0, 1000)]];
  assert.equal(missGapM(square(3000, 0, 500), target), 2000);
  // Diagonal gap measures corner to corner.
  assert.ok(Math.abs(missGapM(square(4000, 4000, 100), target) - Math.hypot(3000, 3000)) < 1e-6);
  // Targets with several polygons use the nearest one.
  assert.equal(missGapM(square(3000, 0, 500), [[square(0, 0, 1000)], [[...square(5000, 0, 1000)]]]), 1500);
  assert.equal(missGapM([], target), null);
  assert.equal(missGapM(square(0, 0, 1), null), null);
});
