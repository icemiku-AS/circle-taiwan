import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { SEAS, letters, shoreRings, waveSpots } from '../public/sea.js';
import { drawLandmarkTarget } from '../public/map.js';
import { DAY, NIGHT } from '../public/theme.js';

const data = JSON.parse(readFileSync(new URL('../data/taiwan.json', import.meta.url), 'utf8')), rings = shoreRings(data.land);
const inside = ([x, y], ring) => { let odd = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [ax, ay] = ring[i], [bx, by] = ring[j]; if (ay > y !== by > y && x < (bx - ax) * (y - ay) / (by - ay) + ax) odd = !odd; } return odd; };

test('海面：海名與波紋都離開陸地，每次都在同樣的位置，外框精簡到不拖慢畫面', () => {
  assert.equal(rings.length, data.land.length); assert.ok(rings.reduce((n, r) => n + r.length, 0) < 2600);
  const waves = waveSpots(rings), names = SEAS.flatMap(letters), gap = (p, ring) => Math.min(...ring.map(q => Math.hypot(p[0] - q[0], p[1] - q[1])));
  assert.deepEqual(waveSpots(rings), waves); assert.ok(waves.length > 40 && waves.length < 260, String(waves.length));
  for (const { at } of [...waves, ...names]) assert.ok(rings.every(ring => !inside(at, ring) && gap(at, ring) > 14000), `clear of land: ${at}`);
  for (const wave of waves) assert.ok(names.every(({ at }) => Math.hypot(at[0] - wave.at[0], at[1] - wave.at[1]) > 20000), 'waves leave the names readable');
  assert.equal(names.map(l => l.char).join(''), '臺灣海峽太平洋巴士海峽東海');
});

test('圖針：點選時自己是紅色、答案是金色帶星；圈選的景點圖針維持原樣', () => {
  const draw = (ink, tap) => { const fills = [], corners = []; const c = new Proxy({ fill() { fills.push(this.fillStyle); }, lineTo(...p) { corners.push(p); } }, { get: (t, k) => k in t ? t[k] : () => {}, set: (t, k, v) => { t[k] = v; return true; } }); drawLandmarkTarget(c, [0, 0], null, 1, 1, ink, tap); return { fills, star: corners.length === 10 }; };
  assert.deepEqual(draw(DAY, true), { fills: [DAY.answer, '#fffaf0'], star: true }); assert.equal(draw(NIGHT, true).fills[0], NIGHT.answer);
  assert.deepEqual(draw(DAY, false), { fills: [DAY.pin, DAY.pinRim], star: false });
  assert.notEqual(DAY.mine, DAY.answer); assert.notEqual(NIGHT.mine, NIGHT.answer);
});
