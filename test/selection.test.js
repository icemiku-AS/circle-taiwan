import assert from 'node:assert/strict';
import test from 'node:test';
import { selectQuestions } from '../public/solo-game.js';
import { recentQuestions, rememberQuestions } from '../public/recent.js';

const county = { id: '10004', level: 'county', bounds: [0, 0, 10, 10] };
const towns = Array.from({ length: 9 }, (_, i) => ({ id: `t${i}`, level: 'town', county: '10004', bounds: [0, 0, 1, 1], areaM2: (i + 1) * 1e6 }));
const data = { regions: [county, ...towns] };
const counties = Array.from({ length: 8 }, (_, i) => ({ id: `c${i}`, level: 'county', bounds: [0, 0, 1, 1] }));
const memory = () => { const values = new Map(); return { getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, String(v)) }; };

test('最近出過的題目排到最後，題庫用完才重複', () => {
  const { questions } = selectQuestions({ regions: counties }, { challenge: 'county', count: 5 }, Math.random, 'single', ['c0', 'c1', 'c2']);
  assert.deepEqual(new Set(questions), new Set(['c3', 'c4', 'c5', 'c6', 'c7']));
  const repeat = selectQuestions({ regions: counties }, { challenge: 'county', count: 5 }, Math.random, 'single', ['c0', 'c1', 'c2', 'c3', 'c4']).questions;
  // Only two old questions are needed, and the oldest ones come back first.
  assert.deepEqual(repeat.slice(3).sort(), ['c0', 'c1']);
});

test('鄉鎮題輪流抽小、中、大面積，一局不會全是小行政區', () => {
  for (const seed of [0, 0.4, 0.8]) {
    const { questions } = selectQuestions(data, { challenge: 'town', scope: 'mainland', count: 5 }, () => seed);
    const tiers = questions.slice(0, 3).map(id => Math.floor(Number(id.slice(1)) / 3)).sort();
    assert.deepEqual(tiers, [0, 1, 2]);
  }
});

test('出題紀錄依挑戰分開保存，新的在後、上限 400 筆，壞資料不影響遊戲', () => {
  const storage = memory();
  rememberQuestions('town', ['a', 'b'], storage);
  rememberQuestions('town', ['b', 'c'], storage);
  rememberQuestions('county', ['x'], storage);
  assert.deepEqual(recentQuestions('town', storage), ['a', 'b', 'c']);
  assert.deepEqual(recentQuestions('county', storage), ['x']);
  rememberQuestions('town', Array.from({ length: 450 }, (_, i) => `n${i}`), storage);
  assert.equal(recentQuestions('town', storage).length, 400);
  assert.equal(recentQuestions('town', storage).at(-1), 'n449');
  storage.setItem('circle-recent', '{broken');
  assert.deepEqual(recentQuestions('town', storage), []);
  assert.doesNotThrow(() => rememberQuestions('town', ['z'], null));
});
