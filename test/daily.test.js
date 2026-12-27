import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { DAILY_KEY, DAILY_START, dailyDays, dailyKind, dailyNumber, dailyPlan, dailyRecord, dailySettings, dailyShareText, dailyStatus, dailyStreak, dailyTheme, saveDaily, seededRandom, shiftDate, taipeiDate, weekdayName } from '../public/daily.js';
import { SoloGame, createSoloRecord } from '../public/solo-game.js';
import { pageCode } from './source.js';

const memory = () => { const values = new Map(); return { getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, String(v)) }; };
const PACKS = ['popular', 'night', 'oldstreet', 'rail', 'spring', 'trip'];
const data = { bounds: [0, 0, 100, 100], regions: [
  ...Array.from({ length: 19 }, (_, i) => ({ id: `c${i}`, level: 'county', name: `縣${i}`, bounds: [0, 0, 1, 1] })),
  ...Array.from({ length: 12 }, (_, i) => ({ id: `t${i}`, level: 'town', county: 'c0', name: `鄉${i}`, bounds: [0, 0, 1, 1], areaM2: (i + 1) * 1e6 })),
  ...PACKS.flatMap(pack => Array.from({ length: 8 }, (_, i) => ({ id: `${pack}${i}`, level: 'landmark', county: `c${i}`, name: `${pack}景點${i}`, packs: [pack], bounds: [0, 0, 1, 1] })))
] };

test('今日五題用台灣日期：UTC 16:00 換日，依星期輪流出題', () => {
  assert.equal(taipeiDate(Date.parse('2026-12-12T15:59:59Z')), '2026-12-12');
  assert.equal(taipeiDate(Date.parse('2026-12-12T16:00:00Z')), '2026-12-13');
  assert.equal(dailyNumber(DAILY_START), 1);
  assert.equal(dailyNumber(shiftDate(DAILY_START, 30)), 31);
  // 2026-12-14 is a Monday.
  const week = Array.from({ length: 7 }, (_, i) => shiftDate('2026-12-14', i));
  assert.deepEqual(week.map(weekdayName), ['一', '二', '三', '四', '五', '六', '日']);
  assert.deepEqual(week.map(date => dailyTheme(dailySettings(date))), ['縣市', '鄉鎮市區', '熱門景點', '鄉鎮市區', '夜市', dailyTheme(dailySettings(week[5])), dailyTheme(dailySettings(week[6]))]);
  // Two weekends cover the four themed packs once each.
  const weekends = [5, 6, 12, 13].map(i => dailySettings(shiftDate('2026-12-14', i)).pool);
  assert.deepEqual([...weekends].sort(), ['oldstreet', 'rail', 'spring', 'trip']);
  for (const date of week) {
    const s = dailySettings(date);
    assert.equal(s.count, 5); assert.equal(s.difficulty, 'easy'); assert.equal(s.scope, 'mainland'); assert.equal(s.seconds, null);
  }
});

test('同一天同一組題目，換一天就換題；不看這台裝置的出題紀錄', () => {
  const a = seededRandom('x'), b = seededRandom('x'), c = seededRandom('y');
  const first = [a(), a(), a()];
  assert.deepEqual([b(), b(), b()], first);
  assert.notDeepEqual([c(), c(), c()], first);
  assert.ok(first.every(n => n >= 0 && n < 1));
  for (let i = 0; i < 7; i++) {
    const date = shiftDate('2026-12-14', i), plan = dailyPlan(data, date);
    assert.deepEqual(dailyPlan(data, date), plan);
    assert.equal(plan.questions.length, 5); assert.equal(new Set(plan.questions).size, 5);
    assert.equal(plan.number, dailyNumber(date));
    const kind = { county: 'c', town: 't' }[plan.settings.challenge] || plan.settings.pool;
    assert.ok(plan.questions.every(id => id.startsWith(kind)), `${date} draws ${kind}`);
  }
  const mondays = ['2026-12-14', '2026-12-21', '2026-12-28'].map(date => dailyPlan(data, date).questions.join());
  assert.equal(new Set(mondays).size, 3);
});

test('每天只記第一次完成的成績；壞資料或無法儲存都不擋遊戲', () => {
  const storage = memory(), plan = dailyPlan(data, '2026-12-14');
  const results = [{ score: 91.234, elapsed: 12345, status: 'ok' }, { score: 0, elapsed: 3000, status: 'skipped' }, null, { score: 55, elapsed: 8000, status: 'ok' }, { score: 76, elapsed: 9000, status: 'ok' }];
  const record = dailyRecord(plan, results, { score: 44.45, time: 32.3 }, 'data-v1', 1000);
  assert.deepEqual(Object.keys(record), ['date', 'number', 'play', 'rules', 'data', 'challenge', 'pool', 'questions', 'results', 'score', 'time', 'finishedAt']);
  assert.deepEqual(record.results[0], { score: 91.23, time: 12.3, status: 'ok' });
  assert.deepEqual(record.results[2], { score: 0, time: 0, status: 'unanswered' });
  assert.equal(record.pool, null);
  assert.equal(saveDaily(record, storage), 'saved');
  assert.equal(saveDaily({ ...record, score: 99 }, storage), 'kept');
  assert.equal(dailyDays(storage)['2026-12-14'].score, 44.45);
  assert.equal(saveDaily(record, null), 'failed');
  assert.equal(saveDaily(record, { getItem: () => null, setItem() { throw new Error('quota'); } }), 'failed');
  storage.setItem(DAILY_KEY, '{broken');
  assert.deepEqual(dailyDays(storage), {});
  storage.setItem(DAILY_KEY, JSON.stringify({ days: { 'not-a-date': { results: [] }, '2026-12-15': { results: 'x' }, '2026-12-16': { results: [] } } }));
  assert.deepEqual(Object.keys(dailyDays(storage)), ['2026-12-16']);
  const landmark = dailyRecord(dailyPlan(data, '2026-12-16'), [{ score: 80, elapsed: 1, status: 'ok', landmark: { hit: true, distanceM: 0 } }], { score: 80, time: 0 }, null);
  assert.deepEqual(landmark.results[0], { score: 80, time: 0, status: 'ok', landmark: { hit: true } });
  assert.equal(landmark.pool, 'popular');
});

test('連續天數：今天還沒玩時保留昨天以前的連續，漏一天就歸零', () => {
  const day = date => ({ date, results: [] });
  const days = Object.fromEntries(['2026-12-10', '2026-12-12', '2026-12-13', '2026-12-14'].map(d => [d, day(d)]));
  assert.deepEqual(dailyStatus(days, '2026-12-14'), { today: days['2026-12-14'], streak: 3, best: 3, total: 4 });
  assert.equal(dailyStatus(days, '2026-12-15').streak, 3);
  assert.equal(dailyStatus(days, '2026-12-15').today, null);
  assert.equal(dailyStatus(days, '2026-12-16').streak, 0);
  assert.equal(dailyStatus({}, '2026-12-16').best, 0);
});

test('今日五題的分享文字有期數、題型、日期、郵戳格與連續天數', () => {
  const plan = dailyPlan(data, '2026-12-14');
  const record = dailyRecord(plan, [95, 80, 60, 30, 0].map(score => ({ score, elapsed: 1000, status: score ? 'ok' : 'skipped' })), { score: 53, time: 5 }, null);
  assert.equal(dailyShareText(record, 4, 'https://example.test/?openExternalBrowser=1'),
    `圈出台灣｜今日五題 No.${plan.number} · 縣市 · 2026.12.14\n🟩🟨🟧🟥⬜\n平均吻合度 53.0% · 連續 4 天\nhttps://example.test/?openExternalBrowser=1`);
  assert.doesNotMatch(dailyShareText(record, 1, ''), /連續/);
  const landmark = dailyRecord(dailyPlan(data, '2026-12-16'), [{ score: 100, status: 'ok', landmark: { hit: true } }, { score: 0, status: 'ok', landmark: { hit: false } }], { score: 50, time: 1 }, null);
  assert.match(dailyShareText(landmark, 0, ''), /熱門景點[\s\S]*🟩⬜\n平均得分 50\.0 分 · 命中 1 \/ 2 題$/);
});

test('單人狀態帶出今日五題的日期與期數，首頁、結算與說明都接上', async () => {
  const plan = dailyPlan(data, '2026-12-14'), record = createSoloRecord(plan.settings, plan.questions, '玩家');
  record.daily = { date: plan.date, number: plan.number };
  const game = new SoloGame(record, { data, engine: { prepare: async () => {}, close() {} } });
  assert.deepEqual(game.view().daily, { date: '2026-12-14', number: plan.number });
  assert.equal(new SoloGame(createSoloRecord(plan.settings, plan.questions, '玩家'), { data, engine: { prepare: async () => {}, close() {} } }).view().daily, null);

  const app = pageCode();
  const [html, css, share] = await Promise.all(['../public/index.html', '../public/style.css', '../public/share.js'].map(f => readFile(new URL(f, import.meta.url), 'utf8')));
  assert.match(app, /data-action="daily-start">開始 →<\/button>/);
  assert.match(app, /data-action="daily-copy">複製成績<\/button>/);
  assert.match(app, /\$\{single \? dailyCard\(settings\.play\) : ''\}\$\{presets\}/, 'the card sits above the one-tap trips, for circling and tapping alike');
  assert.match(app, /await runLocal\(dailyPlan\(defaultData, undefined, settings\.play\)\)/);
  assert.match(app, /if \(plan\?\.date\) record\.daily = \{ date: plan\.date, number: plan\.number \};/);
  assert.match(app, /if \(state\) \{ if \(!state\.daily && !isBlitz\(\)\) settings = \{ \.\.\.state\.settings \};/, 'a daily game leaves the itinerary in the form alone');
  assert.match(app, /bootstrapRetry = \(\) => runLocal\(plan\);/, 'retrying a failed load keeps it a daily game');
  assert.match(app, /const daily = state\.daily \? dailyResult\(mine\) : null;/);
  assert.match(app, /saveDaily\(dailyRun\)/);
  assert.match(css, /\.daily-card \{[^}]*border-left: 4px solid var\(--red\)/);
  assert.match(share, /state\.daily \? `今日五題 No\.\$\{state\.daily\.number\}` : '旅行明信片'/);
});

test('點一下也有今日五題：主題相同、題目不重複，圈的那一組不受影響', async () => {
  for (let i = 0; i < 14; i++) {
    const date = shiftDate('2026-12-14', i), circle = dailyPlan(data, date), tap = dailyPlan(data, date, 'tap');
    assert.equal(tap.settings.play, 'tap'); assert.equal(circle.settings.play, 'circle');
    assert.equal(dailyTheme(tap.settings), dailyTheme(circle.settings)); assert.equal(tap.number, circle.number);
    assert.deepEqual(dailyPlan(data, date, 'tap'), tap);
    const count = data.regions.filter(r => r.id.startsWith(circle.settings.challenge === 'landmark' ? circle.settings.pool : circle.settings.challenge[0] === 'c' ? 'c' : 't')).length;
    if (count >= 10) assert.ok(tap.questions.every(id => !circle.questions.includes(id)), `${date} keeps the two sets apart`);
  }
});

test('點一下的今日五題：成績分開記、連續天數合計、分享文字說得出玩法', () => {
  const storage = memory(), counties = dailyPlan(data, '2026-12-14', 'tap'), spots = dailyPlan(data, '2026-12-16', 'tap');
  const tapped = dailyRecord(counties, [100, 100, 0, 100, 0].map(score => ({ score, elapsed: 900, status: 'valid', tap: { hit: score === 100, distanceM: score === 100 ? 0 : 16700.4 } })), { score: 60, time: 4.5 }, null);
  assert.equal(tapped.play, 'tap'); assert.equal(dailyKind(tapped), 'tap'); assert.deepEqual(tapped.results[2].tap, { hit: false, distanceM: 16700 });
  assert.equal(saveDaily(tapped, storage), 'saved');
  assert.deepEqual(dailyDays(storage), {}, 'the circle game of that day is still open');
  assert.equal(dailyDays(storage, 'tap')['2026-12-14'].score, 60);
  saveDaily(dailyRecord(dailyPlan(data, '2026-12-15'), [], { score: 40, time: 9 }, null), storage);
  assert.equal(dailyStreak(storage, '2026-12-15').streak, 2, 'a tapped day and a circled day follow each other');
  assert.equal(dailyStreak(storage, '2026-12-16').streak, 2);
  assert.match(dailyShareText(tapped, 2, ''), /^圈出台灣｜今日五題 No\.\d+（點一下） · 縣市 · 2026\.12\.14\n🟩🟩⬜🟩⬜\n平均得分 60 分 · 答對 3 \/ 5 題 · 連續 2 天$/);
  const near = dailyRecord(spots, [{ score: 58.2, elapsed: 1000, status: 'valid', tap: { hit: false, distanceM: 24000 } }, { score: 90, elapsed: 1000, status: 'valid', tap: { hit: true, distanceM: 4000 } }, { score: 0, status: 'skipped' }], { score: 49.4, time: 2 }, null);
  assert.equal(dailyKind(near), 'pin'); assert.match(dailyShareText(near, 0, ''), /熱門景點[\s\S]*平均得分 49\.4 分 · 平均差 14\.0 km$/);
  assert.equal(dailyKind({ challenge: 'landmark' }), 'landmark', 'runs kept before tapping had a daily five still read as circles');
});
