import test from 'node:test';
import assert from 'node:assert/strict';
import { loadCatalog } from '../server/catalog.js';
import { dailyPlan } from '../public/daily.js';
import { dailyImage, scoreImage } from '../public/share.js';
import { pageCode } from './source.js';
import { mockPath2D } from './canvas.js';

const catalog = loadCatalog(), data = catalog.publicData();
const byId = catalog.byId;

// A canvas that keeps every word and every place it is asked to draw.
function paper() {
  const words = [], places = [], sizes = [];
  const context = new Proxy({}, {
    get(target, key) {
      if (key in target) return target[key];
      return (...args) => {
        if (key === 'fillText' || key === 'strokeText') words.push(String(args[0]));
        if (key === 'measureText') return { width: String(args[0]).length * 12 };
        if (['moveTo', 'lineTo', 'arc', 'translate', 'fillRect', 'strokeRect'].includes(key)) places.push(args.slice(0, 2));
        if (key.startsWith?.('create')) return { addColorStop() {} };
        return undefined;
      };
    },
    set(target, key, value) {
      target[key] = value;
      return true;
    }
  });
  const canvas = { width: 0, height: 0, getContext: () => context };
  sizes.push(canvas);
  return { words, places, canvas };
}

function draw(run) {
  const kept = globalThis.document, pages = [];
  globalThis.document = {
    createElement() {
      const page = paper();
      pages.push(page);
      return page.canvas;
    }
  };
  try {
    run();
  } finally {
    if (kept === undefined) delete globalThis.document;
    else globalThis.document = kept;
  }
  return { words: pages.flatMap(p => p.words), places: pages.flatMap(p => p.places), canvas: pages[0].canvas };
}

const results = [100, 81.3, 52, 12.4, 0].map((score, i) => ({ status: i === 4 ? 'skipped' : 'valid', score, elapsed: 2000 + i * 500 }));
// One date for every kind of day, both games.
const dates = ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-25', '2026-12-26', '2026-12-27'];

// The coast itself, and the shift that brings the island onto its stamp.
const [west, south, east, north] = data.bounds;
const coast = new Set([...data.land.flat(2), [-(west + east) / 2, -(south + north) / 2]].map(String));

test('無雷成績圖：每一種日子、圈與點、日與夜，都寫不出題目、地名和座標', t => {
  mockPath2D(t);
  const places = new Set(data.regions.filter(r => ['county', 'town'].includes(r.level)).flatMap(r => [r.name, r.label]));
  for (const date of dates) {
    for (const play of ['circle', 'tap']) {
      const plan = dailyPlan(data, date, play);
      const asked = plan.questions.map(id => byId.get(id));
      for (const look of ['day', 'night']) {
        const picture = draw(() => dailyImage(data, {
          settings: plan.settings, daily: { date, number: plan.number }, sender: '小圈', streak: 3, results
        }, new Date('2026-12-26T10:00:00+08:00'), look));
        const text = picture.words.join('\n');
        for (const region of asked) {
          for (const name of [region.name, region.label, region.officialName].filter(Boolean)) {
            assert.ok(!text.includes(name), `${date} ${play} ${look}: ${name}`);
          }
        }
        for (const word of picture.words) assert.ok(!places.has(word), `a place is named: ${word}`);
        // Coordinates of Taiwan are six and seven digits long, a picture is 1200 wide: the island on the postage stamp is the
        // only thing drawn from a map.
        const onMap = picture.places.filter(place => place.some(n => Math.abs(n) > 5000)).map(String);
        assert.ok(onMap.every(place => coast.has(place)), `${onMap.find(place => !coast.has(place))} is not on the coast`);
        assert.ok(text.includes(`今日五題 No.${plan.number}`));
        assert.ok(text.includes('連續 3 天'));
        assert.ok(text.includes('跳過'), 'the verdicts are there');
        assert.equal(picture.canvas.width, 1200);
        assert.equal(picture.canvas.height, 860);
      }
    }
  }
});

test('無雷成績圖：同樣的成績、不同的題目，畫出來完全一樣', t => {
  mockPath2D(t);
  // Two Wednesdays, two Mondays and two Tuesdays ask for the same kind of place.
  for (const [one, other] of [['2026-12-23', '2026-12-30'], ['2026-12-21', '2026-12-28'], ['2026-12-22', '2026-12-29']]) {
    for (const play of ['circle', 'tap']) {
      const [a, b] = [one, other].map(date => {
        const plan = dailyPlan(data, date, play);
        const picture = draw(() => dailyImage(data, { settings: plan.settings, daily: { date: one, number: 9 }, sender: '小圈', results }, new Date(0)));
        return { questions: plan.questions, picture };
      });
      assert.notDeepEqual(a.questions, b.questions);
      assert.deepEqual(a.picture.words, b.picture.words);
      assert.deepEqual(a.picture.places, b.picture.places);
    }
  }
});

test('無雷成績圖：對照組確實抓得到，一般成績圖會寫出題目', t => {
  mockPath2D(t);
  const plan = dailyPlan(data, '2026-12-25', 'tap'), asked = plan.questions.map(id => byId.get(id));
  const history = asked.map((region, i) => ({
    id: `q${i}`, name: region.name, officialName: region.officialName, points: [region.point], target: null, targetPoint: region.point, neutral: [],
    results: { solo: { ...results[i], tap: { hit: true, distanceM: 100, nearestPoint: region.point } } }
  }));
  const state = { mode: 'single', you: 'solo', settings: plan.settings, daily: { date: plan.date, number: plan.number }, history };
  const { words } = draw(() => scoreImage(data, state));
  assert.ok(asked.some(region => words.join('\n').includes(region.name)));
});

test('無雷成績圖：第一天不寫連續；只有今日五題可以切換，預設無雷，交出去的成績不含位置', t => {
  mockPath2D(t);
  const plan = dailyPlan(data, '2026-12-26', 'circle');
  const { words } = draw(() => dailyImage(data, { settings: plan.settings, daily: plan, sender: '', streak: 1, results }));
  assert.ok(!words.join('').includes('連續'));
  assert.ok(!words.includes('寄件人'), 'no name, no line for it');
  const app = pageCode();
  assert.match(app, /const quiet = Boolean\(state\?\.daily\) && kind === 'quiet';/);
  assert.match(app, /\{look = INK\.theme, kind = 'quiet' \} = \{\}|\{ look = INK\.theme, kind = 'quiet' \} = \{\}/);
  assert.match(app, /\$\('#picture-kinds'\)\.hidden = !state\?\.daily;/);
  assert.match(app, /state\.history\.map\(q => bareResult\(q\.results\[state\.you\]\)\)/);
  const bare = app.slice(app.indexOf('const bareResult ='), app.indexOf('function quietPicture('));
  assert.doesNotMatch(bare, /nearestPoint|distance|point/i);
});

test('無雷成績圖：沒有分數的作廢題寫一槓，其他題照常，不會畫不出來', t => {
  mockPath2D(t);
  for (const [date, play] of [['2026-12-21', 'circle'], ['2026-12-21', 'tap'], ['2026-12-25', 'tap']]) {
    const plan = dailyPlan(data, date, play);
    for (const score of [undefined, null, NaN]) {
      const broken = results.map((r, i) => i === 1 ? { status: 'calculation_failed', voided: true, score, elapsed: null } : r);
      const { words } = draw(() => dailyImage(data, { settings: plan.settings, daily: plan, sender: '小圈', results: broken }));
      assert.equal(words.filter(word => word === '—').length, 1, `${date} ${play} ${score}`);
      assert.ok(words.includes('作廢'));
      assert.doesNotMatch(words.join(' '), /NaN|undefined|null/);
    }
  }
});
