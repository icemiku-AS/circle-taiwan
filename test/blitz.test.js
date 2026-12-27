import test from 'node:test';
import assert from 'node:assert/strict';
import { loadCatalog } from '../server/catalog.js';
import { BLITZ, BLITZ_PENALTY, COUNTS, countAllowed, validateSettings } from '../shared/rules.js';
import { prepareTapScorer, tapRulesForSettings } from '../shared/scoring.js';
import { challengeable } from '../public/challenge.js';
import { compareOutcomes, keepBest, outcome } from '../public/outcome.js';
import { blitzImage, headline, outcomeLine, outcomeText, tripLines } from '../public/share.js';
import { SoloGame, createSoloRecord, selectQuestions } from '../public/solo-game.js';
import { TAP_PRESETS, defaultSettings } from '../public/trips.js';
import { pageCode } from './source.js';

const catalog = loadCatalog(), data = catalog.publicData();
const trip = { ...defaultSettings, ...TAP_PRESETS.find(p => p.id === 'tap-blitz').settings };

function game() {
  const { settings, questions } = selectQuestions(data, trip, () => .5);
  const rules = tapRulesForSettings(settings, data.regions, data.bounds);
  const seen = [];
  let time = 1000, closed = 0;
  const engine = {
    prepare: async () => {},
    async score(id, points) {
      const { point } = catalog.byId.get(id);
      return { result: prepareTapScorer({ point }, rules)(points), target: null, targetPoint: point, neutral: [] };
    },
    close() { closed++; }
  };
  const solo = new SoloGame(createSoloRecord(settings, questions, '小圈', time), {
    data, engine, now: () => time, onChange: view => seen.push(view)
  });
  const wait = ms => { time += ms; };
  // off: how far from the place, in metres; null skips.
  async function answer(ms, off) {
    const { id, regionId } = solo.current, [x, y] = catalog.byId.get(regionId).point;
    wait(ms);
    // Towards the middle of the island, so the point stays on the map.
    if (off !== null) solo.draft([[x, y > 2650000 ? y - off : y + off]]);
    await solo.submit(id, off === null);
    return id;
  }
  return { solo, seen, wait, answer, settings, closed: () => closed };
}

test('閃電戰：只給單人點全島景點；題庫夠出 90 題，不混進一般題數', () => {
  assert.equal(countAllowed(BLITZ, 'single', 'landmark', trip), true);
  for (const change of [{ play: 'circle' }, { challenge: 'town' }, { scope: 'county', county: '67000' }]) {
    assert.throws(() => validateSettings({ ...trip, ...change }, 'single', data.regions), /題數/);
  }
  assert.throws(() => validateSettings(trip, 'multi', data.regions), /題數/);
  assert.ok(!COUNTS.single.includes(BLITZ));
  const { questions } = selectQuestions(data, trip, Math.random);
  assert.equal(questions.length, BLITZ);
  assert.equal(new Set(questions).size, BLITZ);
  assert.equal(challengeable(trip), false, 'nobody gets to the same last question');
});

test('閃電戰：答題時才走秒；答錯扣秒，跳過不扣；答案停在畫面上時不扣', async () => {
  const { solo, wait, answer } = game();
  assert.deepEqual([solo.view().left, solo.view().right, solo.view().question.count, solo.view().lives], [90000, 0, null, null]);
  let id = await answer(2000, 0);
  assert.deepEqual([solo.view().phase, solo.view().left, solo.view().right], ['reveal-scores', 88000, 1]);
  wait(5000);
  solo.next(id);
  assert.equal(solo.view().left, 88000, 'looking at the answer is free');
  id = await answer(3000, 60000);
  assert.equal(solo.current.result.tap.hit, false);
  assert.equal(solo.view().left, 85000 - BLITZ_PENALTY * 1000);
  solo.next(id);
  id = await answer(1000, null);
  assert.equal(solo.current.result.status, 'skipped');
  assert.equal(solo.view().left, 84000 - BLITZ_PENALTY * 1000, 'a skip costs its time and nothing else');
  assert.equal(solo.view().right, 1);
});

test('閃電戰：時間到就結束，還沒答的那題不算；壓線之後才點也不算', async () => {
  const { solo, wait, answer, seen, closed } = game();
  solo.next(await answer(40000, 0));
  solo.next(await answer(40000, 0));
  wait(10000);
  await solo.expire();
  assert.equal(solo.view().phase, 'results');
  assert.equal(solo.view().history.length, 2);
  assert.equal(closed(), 1);
  const published = seen.length;
  await solo.expire();
  assert.equal(seen.length, published, 'only once');

  const late = game();
  late.solo.next(await late.answer(80000, 0));
  await late.answer(10001, 0);
  assert.deepEqual([late.solo.view().phase, late.solo.view().history.length], ['results', 1]);
});

test('閃電戰：扣完秒數歸零，看過答案就結算；一題都沒答也有結算頁', async () => {
  const { solo, answer } = game();
  solo.next(await answer(86000, 0));
  const id = await answer(2000, 60000);
  assert.deepEqual([solo.view().phase, solo.view().left], ['reveal-scores', 0], 'the miss is still shown');
  solo.next(id);
  assert.equal(solo.view().phase, 'results');

  const idle = game();
  idle.wait(90000);
  await idle.solo.expire();
  assert.equal(idle.solo.view().phase, 'reveal-scores');
  idle.solo.next(idle.solo.current.id);
  const { phase, history } = idle.solo.view();
  assert.deepEqual([phase, history.length, history[0].results.solo.status], ['results', 1, 'skipped']);
});

const hit = { status: 'valid', score: 80, elapsed: 2000, tap: { hit: true, distanceM: 4000 } };
const miss = { status: 'valid', score: 10, elapsed: 2000, tap: { hit: false, distanceM: 60000 } };
const skip = { status: 'skipped', score: 0, elapsed: 500 };

test('閃電戰：成績是答對幾題，不比平均；紀錄自己一份', () => {
  const done = outcome(trip, [hit, miss, hit, skip]);
  assert.deepEqual([done.measure, done.right, done.total], ['blitz', 2, 4]);
  assert.deepEqual([outcomeText(done), outcomeLine(done)], ['2 題', '答對 2 題']);
  assert.deepEqual(headline(done), { label: '答對', value: '2', unit: '題', detail: '出了 4 題' });
  assert.equal(compareOutcomes(done, { ...done, time: 99 }), 0, 'the time is the same for everyone');
  assert.deepEqual(tripLines(data, trip, 4), { title: '90 秒閃電戰', sub: '點景點 · 全島 · 熱門 100' });
  const values = new Map(), storage = { getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, v) };
  keepBest(trip, done, storage);
  keepBest({ ...trip, count: 5 }, outcome({ ...trip, count: 5 }, [hit]), storage);
  assert.equal(Object.keys(JSON.parse(values.get('circle-best'))).length, 2);
  assert.equal(keepBest(trip, outcome(trip, [hit, hit, hit]), storage).record, true);
});

test('閃電戰：成績圖一題一格，題數多也放得下', () => {
  const words = [], c = new Proxy({}, {
    get: (target, key) => key in target ? target[key] : (...args) => {
      if (key === 'fillText') words.push(String(args[0]));
      return key === 'measureText' ? { width: String(args[0]).length * 12 } : undefined;
    },
    set: (target, key, value) => Reflect.set(target, key, value)
  });
  const kept = globalThis.document, canvas = { getContext: () => c };
  globalThis.Path2D ??= class { moveTo() {} lineTo() {} closePath() {} };
  globalThis.document = { createElement: () => canvas };
  try {
    const results = Array.from({ length: 41 }, (_, i) => [hit, miss, skip][i % 3]);
    blitzImage(data, { settings: trip, sender: '小圈', record: true, results, names: results.map((_, i) => `景點${i + 1}號`) });
  } finally {
    if (kept === undefined) delete globalThis.document;
    else globalThis.document = kept;
  }
  for (const word of ['90 秒閃電戰', '14', '新紀錄！', '景點1號', '景點41號']) assert.ok(words.includes(word), word);
  assert.equal(canvas.width, 1200);
  assert.ok(canvas.height > 1200 && canvas.height < 1500, String(canvas.height));
});

test('閃電戰接上畫面：點下去就送出，不動表單裡的行程，計時歸零就結算', () => {
  const app = pageCode();
  assert.match(app, /if \(immediate && isBlitz\(\) && points\.length\) \{ flushDraft\(true\); \}/);
  assert.match(app, /if \(!state\.daily && !isBlitz\(\)\) settings = \{ \.\.\.state\.settings \};/);
  assert.match(app, /if \(phase === 'answering' && !left\) \{ solo\.expire\(\)/);
  assert.match(app, /\} else if \(isBlitz\(\)\) \{ await startBlitz\(state\.settings\); \}/, 'another go');
});
