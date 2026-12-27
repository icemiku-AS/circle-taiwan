import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadCatalog } from '../server/catalog.js';
import { keepBest } from '../public/outcome.js';
import {
  ALIKE, ROUND, SHAPE_CHOICES, SHAPE_ROUNDS, SHAPE_SETTINGS, askable, choicesFor, pairOf, shapeOutcome, shapePlan, shapeResult
} from '../public/shapes.js';
import { pageCode } from './source.js';

const catalog = loadCatalog(), data = catalog.publicData(), regions = data.regions;
const byId = new Map(regions.map(r => [r.id, r]));
const counties = regions.filter(r => r.level === 'county'), towns = regions.filter(r => r.level === 'town');

function dice(seed) {
  let n = seed;
  return () => (n = n * 16807 % 2147483647) / 2147483647;
}

// Both shapes brought to the same area, centre on centre, on a grid: the share of their union they have in common.
const N = 64;
function mask(geometry) {
  let area = 0, cx = 0, cy = 0;
  for (const polygon of geometry) {
    polygon.forEach((ring, hole) => {
      const [ox, oy] = ring[0];
      let a = 0, x0 = 0, y0 = 0;
      ring.forEach(([x, y], i) => {
        const [u, v] = ring[(i + 1) % ring.length], cross = (x - ox) * (v - oy) - (u - ox) * (y - oy);
        a += cross / 2;
        x0 += (x + u - 2 * ox) * cross / 6;
        y0 += (y + v - 2 * oy) * cross / 6;
      });
      const sign = (a > 0 ? 1 : -1) * (hole ? -1 : 1);
      area += sign * a;
      cx += sign * (x0 + ox * a);
      cy += sign * (y0 + oy * a);
    });
  }
  cx /= area;
  cy /= area;
  const cell = Math.sqrt(area) * 2 / N, bits = new Uint8Array(N * N);
  for (let j = 0; j < N; j++) {
    const y = cy + (j + .5 - N / 2) * cell, cuts = [];
    for (const ring of geometry.flat()) {
      for (let i = 0; i < ring.length; i++) {
        const [x1, y1] = ring[i], [x2, y2] = ring[(i + 1) % ring.length];
        if ((y1 > y) !== (y2 > y)) cuts.push(x1 + (y - y1) / (y2 - y1) * (x2 - x1));
      }
    }
    cuts.sort((a, b) => a - b);
    for (let c = 0; c + 1 < cuts.length; c += 2) {
      for (let i = 0; i < N; i++) {
        const x = cx + (i + .5 - N / 2) * cell;
        if (x >= cuts[c] && x < cuts[c + 1]) bits[j * N + i] = 1;
      }
    }
  }
  return bits;
}

function likeness(a, b) {
  let both = 0, any = 0;
  for (let i = 0; i < a.length; i++) {
    both += a[i] & b[i];
    any += a[i] | b[i];
  }
  return both / any;
}

test('看形狀：不出的圓形鄉鎮和不同框的相似輪廓，兩份名單和圖資算出來的一樣', () => {
  const bits = new Map([...counties, ...towns].map(r => [r.id, mask(catalog.byId.get(r.id).geometry)]));
  const disc = new Uint8Array(N * N), radius = N / 2 / Math.sqrt(Math.PI);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) if (Math.hypot(i + .5 - N / 2, j + .5 - N / 2) <= radius) disc[j * N + i] = 1;
  }
  assert.deepEqual(towns.filter(t => likeness(bits.get(t.id), disc) >= .8).map(t => t.id).sort(), [...ROUND].sort());
  const alike = [];
  for (const group of [counties, ...counties.map(c => towns.filter(t => t.county === c.id))]) {
    group.forEach((a, i) => group.slice(i + 1).forEach(b => {
      if (likeness(bits.get(a.id), bits.get(b.id)) >= .75) alike.push(pairOf(a.id, b.id));
    }));
  }
  assert.deepEqual(alike.sort(), [...ALIKE].sort());
});

test('看形狀：每個縣市都有鄉鎮可以出，太小、太冷門、太圓的不出', () => {
  const pools = askable(regions);
  assert.equal(pools.county.length, 19);
  assert.ok(pools.town.length > 150, String(pools.town.length));
  for (const county of counties) assert.ok(pools.town.some(t => t.county === county.id), county.name);
  for (const town of pools.town) {
    assert.ok(town.areaM2 >= 5e6 && !ROUND.has(town.id), town.name);
    assert.ok(regions.filter(r => r.level === 'landmark' && r.town === town.id).length >= 3, town.name);
  }
});

test('看形狀：一局兩縣市三鄉鎮；四個名字不重複、含正解、不並排相似的輪廓，正解位置平均', () => {
  const places = [0, 0, 0, 0];
  for (let seed = 1; seed <= 400; seed++) {
    const plan = shapePlan(regions, { random: dice(seed) });
    assert.deepEqual(plan.map(q => q.level), SHAPE_ROUNDS);
    assert.equal(new Set(plan.map(q => q.id)).size, plan.length);
    for (const q of plan) {
      assert.equal(new Set(q.choices).size, SHAPE_CHOICES);
      assert.ok(q.choices.includes(q.id));
      places[q.choices.indexOf(q.id)]++;
      for (const id of q.choices) {
        assert.equal(byId.get(id).level, q.level);
        assert.ok(id === q.id || !ALIKE.has(pairOf(id, q.id)), `${byId.get(id).name} beside ${byId.get(q.id).name}`);
      }
      const near = towns.filter(t => t.county === q.county && t.id !== q.id && !ALIKE.has(pairOf(t.id, q.id))).length;
      if (q.level === 'town') {
        const same = q.choices.filter(id => id !== q.id && byId.get(id).county === q.county).length;
        assert.equal(same, Math.min(3, near), `${byId.get(q.id).name}: the others come from its own county`);
      }
    }
  }
  for (const n of places) assert.ok(n > 400 && n < 600, places.join());
});

test('看形狀：嘉義市只有兩個區，其餘名字從別處找差不多大的補滿', () => {
  const east = towns.find(t => t.name === '嘉義市東區'), choices = choicesFor(east, regions, dice(7)).map(id => byId.get(id));
  assert.equal(choices.length, 4);
  assert.equal(choices.filter(r => r.county === east.county).length, 2);
  for (const r of choices) assert.ok(r.areaM2 / east.areaM2 > .5 && r.areaM2 / east.areaM2 < 2, r.name);
});

test('看形狀：最近出過的排到最後，題庫輪完才會再見到', () => {
  const seen = [], random = dice(3);
  for (let game = 0; game < 9; game++) seen.push(...shapePlan(regions, { random, recent: seen }).map(q => q.id));
  const asked = seen.filter(id => byId.get(id).level === 'county');
  assert.equal(new Set(asked).size, 18, 'nine games, eighteen different counties');
  assert.equal(new Set(seen.filter(id => byId.get(id).level === 'town')).size, 27);
});

test('看形狀：成績數答對幾題，再比時間；最佳紀錄不和其他玩法混在一起', () => {
  const round = { id: 'a' };
  const results = ['a', 'b', 'a', 'a', 'a'].map((chosen, i) => shapeResult(round, chosen, 1000 + i * 100));
  assert.deepEqual(results.map(r => r.score), [100, 0, 100, 100, 100]);
  const done = shapeOutcome(results);
  assert.deepEqual([done.right, done.total, done.score, done.time], [4, 5, 80, 6]);
  const values = new Map(), storage = { getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, v) };
  assert.deepEqual(keepBest(SHAPE_SETTINGS, done, storage), { best: null, record: false });
  assert.equal(keepBest(SHAPE_SETTINGS, { ...done, time: 5 }, storage).record, true, 'as many right, but quicker');
  assert.equal(keepBest(SHAPE_SETTINGS, { ...done, right: 3, time: 1 }, storage).record, false);
  assert.equal(Object.keys(JSON.parse(values.get('circle-best'))).length, 1);
  assert.match(Object.keys(JSON.parse(values.get('circle-best')))[0], /^shape\|shape\|/);
});

// A canvas that keeps its words and how many shapes were drawn.
globalThis.Path2D ??= class { moveTo() {} lineTo() {} closePath() {} };
function paper() {
  const words = [], drawn = [];
  const c = new Proxy({}, {
    get: (target, key) => key in target ? target[key] : (...args) => {
      if (key === 'fillText') words.push(args[0]);
      if (key === 'fill' || key === 'stroke') drawn.push(key);
    },
    set: (target, key, value) => Reflect.set(target, key, value)
  });
  return { c, words, drawn };
}

const outline = id => ({ id, geometry: catalog.byId.get(id).geometry });

test('看形狀：作答前只有輪廓，沒有地名也沒有鄰居；答完才放回地圖並寫上名字', async () => {
  const { boundsOf, drawShape, fitTo, stampCorner } = await import('../public/shape-map.js');
  const around = towns.filter(t => t.county === '67000').map(t => outline(t.id));
  const place = { ...around[3], label: '安平區', around, taken: { ...around[9], label: '新營區' } };
  const size = { width: 360, height: 480 }, view = fitTo(boundsOf(place.geometry), 360, 480);
  const before = paper();
  drawShape(before.c, place, { ...size, view, shown: 0 });
  assert.deepEqual(before.words, []);
  assert.deepEqual(before.drawn, ['fill', 'stroke'], 'one shape and its line');
  const after = paper();
  drawShape(after.c, place, { ...size, view: fitTo(boundsOf(around.flatMap(r => r.geometry)), 360, 480), shown: 1 });
  assert.deepEqual(after.words.sort(), ['安平區', '新營區']);
  assert.ok(after.drawn.length > around.length);
  // The island leans to the upper right: a stamp there would cover the north.
  const island = counties.map(c => outline(c.id)), north = outline('10017');
  assert.equal(stampCorner({ ...north, around: island, taken: null }, 360, 480, 120), 'left');
});

test('看形狀：不經伺服器也不動計分引擎；類別的欄位沒有和方法同名', async () => {
  const read = file => readFile(new URL(`../public/${file}`, import.meta.url), 'utf8');
  const [page, map, rules] = await Promise.all(['shape-page.js', 'shape-map.js', 'shapes.js'].map(read));
  for (const code of [page, map, rules]) assert.doesNotMatch(code, /fetch\(|\/api\/|solo-engine|multi-client/);
  const { ShapeMap } = await import('../public/shape-map.js');
  const methods = Object.getOwnPropertyNames(ShapeMap.prototype);
  const fields = code => [...code.matchAll(/\bthis\.(\w+)\s*(?:\|\||&&|\?\?)?=(?!=)/g)].map(match => match[1]);
  assert.deepEqual(fields(map).filter(field => methods.includes(field)), []);
  const own = [...page.matchAll(/^ {2}(?:async |get )?(\w+)\(/gm)].map(match => match[1]);
  assert.ok(own.length > 8);
  assert.deepEqual(fields(page).filter(field => own.includes(field)), []);
  const app = pageCode();
  assert.match(app, /if \(!state\) \{ await startShapes\(\); \}/, 'another go of the same game');
  assert.match(app, /function leaveHome\(\) \{ shapes\?\.close\(\);/);
  assert.match(app, /shape \? !state && shapes\.finished : state\?\.phase === 'results'/, 'a room may sync while its picture is made');
});
