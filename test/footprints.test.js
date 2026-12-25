import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FOOTPRINT_KEY, bestOf, footprintCount, footprintProgress, isRight, keepFootprint, placeOf, readFootprints, startFootprints, stepOf
} from '../public/footprints.js';
import { isMiss, scoreKind } from '../shared/rules.js';

const REGIONS = [
  { id: '10002', level: 'county', name: '宜蘭縣', county: '10002', town: '' },
  { id: '10017', level: 'county', name: '基隆市', county: '10017', town: '' },
  { id: '10002010', level: 'town', name: '宜蘭縣宜蘭市', county: '10002', town: '10002010' },
  { id: '10002020', level: 'town', name: '宜蘭縣羅東鎮', county: '10002', town: '10002020' },
  { id: '10017010', level: 'town', name: '基隆市中正區', county: '10017', town: '10017010' },
  { id: '10002010001', level: 'village', name: '宜蘭縣宜蘭市民權里', county: '10002', town: '10002010' },
  { id: 'lm-1', level: 'landmark', name: '羅東夜市', county: '10002', town: '10002020' }
];
const [YILAN, , YILAN_CITY, LUODONG, ZHONGZHENG, VILLAGE, NIGHT_MARKET] = REGIONS;
const circle = challenge => ({ play: 'circle', challenge, scope: 'mainland', difficulty: 'easy' });
const tap = challenge => ({ play: 'tap', challenge, scope: 'mainland', difficulty: 'easy' });

function memory(start = {}) {
  const values = new Map(Object.entries(start));
  return {
    values,
    writes: 0,
    getItem: key => values.has(key) ? values.get(key) : null,
    setItem(key, value) {
      this.writes++;
      values.set(key, String(value));
    }
  };
}

test('足跡：縣市題算縣市，鄉鎮、村里和景點題都算在那個鄉鎮', () => {
  assert.equal(placeOf(YILAN), '10002');
  assert.equal(placeOf(LUODONG), '10002020');
  assert.equal(placeOf(VILLAGE), '10002010');
  assert.equal(placeOf(NIGHT_MARKET), '10002020');
  assert.equal(placeOf(undefined), null);
  assert.equal(placeOf({ level: 'landmark', town: '' }), null);
});

test('足跡：答對才算，界線和遊戲的對錯一致', () => {
  assert.equal(isRight('county', 50), false, 'half is not enough for a circled region');
  assert.equal(isRight('county', 50.1), true);
  assert.equal(isRight('tap', 99.9), false);
  assert.equal(isRight('tap', 100), true);
  assert.equal(isRight('pin', 49.9), false);
  assert.equal(isRight('pin', 50), true);
  assert.equal(isRight('landmark', 0), false);
  assert.equal(isRight('landmark', 12), true, 'a circle with the landmark in it, however large');
  for (const odd of [NaN, Infinity, undefined, null, '90', 101, -1]) assert.equal(isRight('county', odd), false, String(odd));
  // The same answer as the rule that takes a life in survival games.
  for (const score of [0, 49, 50, 51, 100]) {
    assert.equal(isRight(scoreKind(circle('town')), score), !isMiss({ status: 'ok', score }, 'town'));
  }
});

test('足跡：只留最好的一次，圈和點分開，分數取到一位小數', () => {
  const storage = memory();
  assert.equal(keepFootprint(LUODONG, circle('town'), 71.26, storage), true);
  assert.equal(keepFootprint(LUODONG, circle('town'), 60, storage), false, 'a worse one changes nothing');
  assert.equal(storage.writes, 1, 'and is not written');
  assert.equal(keepFootprint(NIGHT_MARKET, tap('landmark'), 88.8, storage), true);
  assert.equal(keepFootprint(LUODONG, circle('town'), 93, storage), true);
  assert.deepEqual(readFootprints(storage), { 10002020: { circle: 93, tap: 88.8 } });
  assert.equal(keepFootprint(YILAN, circle('county'), 40, storage), false, 'a miss leaves none');
  assert.equal(keepFootprint(undefined, circle('county'), 90, storage), false);
  assert.deepEqual(Object.keys(readFootprints(storage)), ['10002020']);
});

test('足跡：兩個分頁輪流記，誰也不會蓋掉誰', () => {
  const storage = memory();
  keepFootprint(YILAN_CITY, circle('town'), 80, storage);
  // Another tab writes in between.
  const other = JSON.parse(storage.values.get(FOOTPRINT_KEY));
  other.places['10017010'] = { tap: 100 };
  storage.values.set(FOOTPRINT_KEY, JSON.stringify(other));
  keepFootprint(LUODONG, circle('town'), 70, storage);
  assert.deepEqual(Object.keys(readFootprints(storage)).sort(), ['10002010', '10002020', '10017010']);
});

test('足跡：壞掉的紀錄當作沒有，之後照樣能記', () => {
  const broken = ['{', '[]', '3', '"x"', 'null', '{"places":[]}', '{"places":7}', '{"v":1}'];
  for (const text of broken) assert.deepEqual(readFootprints(memory({ [FOOTPRINT_KEY]: text })), {}, text);
  const mixed = JSON.stringify({ v: 1, places: {
    10002: { circle: 88, tap: 'x' }, 10017: null, 10002010: { circle: -3 }, 10002020: { tap: 1e9 }, 10017010: { tap: 100, more: 1 }, __proto__x: { tap: 100 }, 1: { tap: 100 }
  } });
  assert.deepEqual(readFootprints(memory({ [FOOTPRINT_KEY]: mixed })), { 10002: { circle: 88 }, 10017010: { tap: 100 } });
  const storage = memory({ [FOOTPRINT_KEY]: '{' });
  assert.equal(keepFootprint(LUODONG, tap('town'), 100, storage), true);
  assert.deepEqual(readFootprints(storage), { 10002020: { tap: 100 } });
});

test('足跡：無痕、封鎖或空間滿了，安靜地不記，不丟錯誤', () => {
  assert.deepEqual(readFootprints(null), {});
  assert.equal(keepFootprint(LUODONG, tap('town'), 100, null), false);
  assert.doesNotThrow(() => startFootprints(REGIONS, null));
  const blocked = { getItem() { throw new Error('SecurityError'); }, setItem() { throw new Error('SecurityError'); } };
  assert.deepEqual(readFootprints(blocked), {});
  assert.equal(keepFootprint(LUODONG, tap('town'), 100, blocked), false);
  assert.doesNotThrow(() => startFootprints(REGIONS, blocked));
  const full = { getItem: () => null, setItem() { throw new Error('QuotaExceededError'); } };
  assert.equal(keepFootprint(LUODONG, tap('town'), 100, full), false);
});

const run = (date, challenge, questions, scores, more = {}) => ({
  date, number: 1, play: 'circle', challenge, pool: null, questions, results: scores.map(score => ({ score, time: 1, status: 'ok' })), score: 0, time: 0, ...more
});

test('足跡：第一次由以前的今日五題帶出來，只做一次', () => {
  const days = {
    '2026-12-20': run('2026-12-20', 'landmark', ['lm-1', 'lm-gone'], [66, 90]),
    '2026-12-21': run('2026-12-21', 'county', ['10002', '10017'], [92.4, 31]),
    '2026-12-22': { results: [{ score: 80 }] }
  };
  const tapDays = { '2026-12-22': run('2026-12-22', 'town', ['10017010', '10002010'], [100, 0], { play: 'tap' }) };
  const storage = memory({
    'circle-daily': JSON.stringify({ v: 1, days }), 'circle-daily-tap': JSON.stringify({ v: 1, days: tapDays })
  });
  startFootprints(REGIONS, storage);
  assert.deepEqual(readFootprints(storage), { 10002: { circle: 92.4 }, 10002020: { circle: 66 }, 10017010: { tap: 100 } });
  storage.values.set(FOOTPRINT_KEY, JSON.stringify({ v: 1, places: {} }));
  startFootprints(REGIONS, storage);
  assert.deepEqual(readFootprints(storage), {}, 'a record that is there is left alone, even an empty one');
});

test('足跡：統計每個縣市與全島，不認得的地方不算；階段和郵戳一致', () => {
  const none = footprintProgress(REGIONS, {});
  assert.deepEqual([none.done, none.total, none.touched], [0, 3, false]);
  assert.deepEqual(none.counties.map(c => c.name), ['基隆市', '宜蘭縣'], 'north first, the east coast last');
  const some = footprintProgress(REGIONS, { 10002: { circle: 77 }, 10002020: { circle: 60, tap: 100 }, 99999999: { tap: 100 } });
  assert.deepEqual([some.done, some.total, some.touched], [1, 3, true]);
  assert.deepEqual(some.counties[1], { id: '10002', name: '宜蘭縣', done: 1, total: 2, best: 77 });
  const all = footprintProgress(REGIONS, { 10002010: { tap: 100 }, 10002020: { tap: 100 }, 10017010: { circle: 51 } });
  assert.equal(all.done, all.total);
  assert.equal(footprintProgress(REGIONS, { 10017: { tap: 100 } }).touched, true, 'a county alone is a footprint too');
  assert.deepEqual([undefined, { circle: 51 }, { circle: 74.9 }, { tap: 75 }, { circle: 60, tap: 90 }].map(stepOf), [0, 1, 1, 2, 3]);
  assert.equal(bestOf({ circle: 60, tap: 90 }), 90);
  assert.equal(ZHONGZHENG.id, '10017010');
});

test('足跡：只答對過縣市題時數縣市；有了第一個鄉鎮就數鄉鎮；都沒有還是 0 個鄉鎮', () => {
  const count = prints => footprintCount(footprintProgress(REGIONS, prints));
  assert.deepEqual(count({}), { done: 0, total: 3, unit: '' });
  assert.deepEqual(count({ 10002: { circle: 77 } }), { done: 1, total: 2, unit: '縣市' });
  assert.deepEqual(count({ 10002: { tap: 100 }, 10017: { tap: 100 } }), { done: 2, total: 2, unit: '縣市' });
  assert.deepEqual(count({ 10002: { tap: 100 }, 10017: { tap: 100 }, 10002020: { tap: 100 } }), { done: 1, total: 3, unit: '' });
});
