import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import clipping from 'polygon-clipping';
import { area, createScoring } from '../shared/scoring.js';
import { latestOnly, leavePrompt, matchControl, playerLabel, removePrompt } from '../public/controls.js';
import { StrokeAreas, shownArea } from '../public/estimate.js';
import { GameMap } from '../public/map.js';
import { helpNotes } from '../public/tutorial.js';
import { areaText, landmarkDetails, landmarkFeedback } from '../public/share.js';
import { tilePlan, TILE_CACHE_BYTES } from '../public/clue-tiles.js';
import { SoloAssets } from '../public/solo-assets.js';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const MiB = 1024 * 1024;

test('多人大廳：重畫後焦點留在同一位玩家的移除鈕，玩家離開就不落到別人身上；確認視窗寫出對象', () => {
  const kick = player => ({ dataset: { action: 'kick', player } }), ready = { dataset: { action: 'start' } };
  const focused = kick('b');
  // 甲 (a) toggles Ready; the poll rebuilds the lobby with fresh buttons in the same order.
  assert.equal(matchControl([ready, kick('a'), kick('b')], focused).dataset.player, 'b');
  assert.equal(matchControl([ready, kick('a')], focused), null, 'player b has left: no neighbour is chosen');
  assert.equal(matchControl([ready, kick('a')], { dataset: { action: 'start' } }), ready, 'controls without a player still match');
  const players = [{ id: 'aaaa1111', name: '小明' }, { id: 'bbbb2222', name: '小明' }, { id: 'cccc3333', name: '阿華' }];
  assert.equal(removePrompt(players[1], players), '確定要移除「小明 bbbb」嗎？', 'same nicknames carry the short id');
  assert.equal(playerLabel(players[2], players), '阿華');
  assert.equal(playerLabel(players[0], [players[0], { ...players[1], left: true }]), '小明', 'players who left do not count');
});

test('房主連點設定：每個選擇馬上算數，一次只送一個，中間點的合成最後一個；被拒絕就回到房間的設定，離開房間不留下東西', async () => {
  const sent = [], answers = []; let shown = 0; const changes = latestOnly(value => { sent.push(value); return new Promise(resolve => answers.push(resolve)); }, () => { shown++; }), answer = async ok => { answers.shift()(ok); await flush(); };
  // As the lobby does it: every pick starts from what is wanted by now.
  const pick = more => changes.push({ ...(changes.wanted || { count: 5, play: 'circle', seconds: 20 }), ...more });
  pick({ count: 1 }); assert.deepEqual(changes.wanted, { count: 1, play: 'circle', seconds: 20 }, 'counts before the room has answered');
  pick({ play: 'tap' }); pick({ seconds: 45 }); assert.equal(sent.length, 1); await answer(true); assert.deepEqual(sent[1], { count: 1, play: 'tap', seconds: 45 }, 'nothing picked meanwhile is lost'); assert.ok(changes.wanted);
  const before = shown; await answer(true); assert.equal(sent.length, 2); assert.equal(changes.wanted, null); assert.equal(shown, before + 1, 'then the lobby shows the room itself again');
  pick({ count: 3 }); await answer(false); assert.equal(changes.wanted, null, 'a refused change is not kept');
  pick({ count: 10 }); changes.reset(); assert.equal(changes.wanted, null); pick({ count: 1 }); assert.equal(sent.length, 5, 'the next room does not wait for the last one'); await answer(true); assert.deepEqual(changes.wanted?.count, 1, 'an answer from the last room settles nothing here'); await answer(true); assert.equal(changes.wanted, null);
});

test('房主離開會關閉整個房間，所以先問一聲；其他人、只剩自己與單人都不問', () => {
  const players = [{ id: 'a' }, { id: 'b' }, { id: 'c', left: true }], room = { mode: 'multi', hostId: 'a', you: 'a', players };
  assert.equal(leavePrompt(room), '你是房主，離開後房間會關閉，另外 1 人也會退出。確定要離開嗎？');
  assert.equal(leavePrompt({ ...room, you: 'b' }), ''); assert.equal(leavePrompt({ ...room, players: [players[0], players[2]] }), ''); assert.equal(leavePrompt({ ...room, mode: 'single' }), ''); assert.equal(leavePrompt(null), '');
  assert.match(read('public/app.js'), /const ask = leavePrompt\(state\);\s+if \(ask && !confirm\(ask\)\) return;/);
});

function drawingMap() {
  const changes = [];
  const map = Object.assign(Object.create(GameMap.prototype), {
    canvas: { focus() {}, setPointerCapture() {}, getBoundingClientRect: () => ({ left: 0, top: 0 }) },
    view: { x: 0, y: 0, scale: 1 }, width: 200, height: 200, data: { playBounds: [-1000, -1000, 1000, 1000], maxPoints: 500 },
    pointers: new Map(), mode: 'draw', editable: true, points: [], beforeStroke: null, keyboardDrawing: false,
    onChange: points => changes.push(points.length), render() {}
  });
  const stroke = (corners, type = 'pointerup') => {
    map.down({ pointerId: 1, button: 0, clientX: corners[0][0], clientY: corners[0][1], preventDefault() {} });
    for (const [x, y] of corners.slice(1)) map.move({ pointerId: 1, clientX: x, clientY: y });
    map.up({ pointerId: 1, type });
  };
  return { map, stroke, changes };
}

test('多人復原：交卷前畫兩次，復原鈕可用並回到第一筆；取消筆畫、鎖定都會更新', () => {
  const { map, stroke } = drawingMap();
  stroke([[50, 50], [150, 50], [150, 150], [50, 150]]);
  const first = map.points.slice();
  assert.ok(map.canSubmit());
  stroke([[20, 20], [80, 20], [80, 80], [20, 80]]);
  assert.ok(map.canSubmit() && map.canUndo(), 'Undo is offered after redrawing over a valid answer');
  map.undo();
  assert.deepEqual(map.points, first, 'Undo brings back the first circle');
  stroke([[20, 20], [80, 20], [80, 80], [20, 80]], 'pointercancel');
  assert.deepEqual(map.points, first, 'A cancelled stroke leaves the previous answer');
  map.editable = false;
  assert.ok(!map.canUndo() && !map.canSubmit(), 'A locked map offers neither');
  // Both buttons follow every change, in every mode, before the draft is kept.
  const app = read('public/app.js'), handler = app.slice(app.indexOf('onChange(points, immediate) {'));
  const synced = handler.indexOf('syncStrokeButtons()'), kept = handler.indexOf('flushDraft()');
  assert.ok(synced > 0 && kept > synced, 'buttons sync first');
});

test('景點估分：交叉圈用正式聯集面積；量測失敗顯示暫時無法估分、恢復後免重整再估；舊結果不覆蓋新筆畫', async () => {
  const bowTie = [[0, 0], [1000, 1000], [1000, 0], [0, 1000]];
  assert.equal(area([[bowTie]]), 0, 'the raw ring of a figure eight cancels itself out');
  const official = area(createScoring(clipping).normalizeStroke(bowTie));
  assert.equal(Math.round(official), 500000, 'the union counts both loops');

  let offline = true, clock = 0; const calls = [], settled = [];
  const areas = new StrokeAreas(async points => { calls.push(points); if (offline) throw new Error('offline'); return official; }, { retryMs: 2000, now: () => clock });
  let entry = areas.get(bowTie, points => settled.push(points));
  assert.deepEqual(shownArea(entry, 0), { pending: true }, 'measuring, not "還沒圈"');
  await flush();
  entry = areas.get(bowTie);
  assert.deepEqual(shownArea(entry, 0), { unavailable: true });
  assert.equal(calls.length, 1, 'no retry inside the pause'); assert.deepEqual(settled, [bowTie]);
  offline = false; clock = 2000;
  areas.get(bowTie); await flush();
  assert.deepEqual(shownArea(areas.get(bowTie), 0), { areaM2: official }, 'recovers without a reload');
  assert.equal(calls.length, 2);

  // Two quick strokes; the first answer arrives last and must stay with the first stroke.
  const answers = new Map(), late = [];
  const racing = new StrokeAreas(points => new Promise(resolve => late.push(() => resolve(answers.get(points.length)))));
  const a = [[0, 0], [10, 0], [10, 10]], b = [[0, 0], [20, 0], [20, 20], [0, 20]];
  answers.set(3, 50); answers.set(4, 400);
  racing.get(a); racing.get(b); await flush(); late[1](); await flush(); late[0](); await flush();
  assert.equal(racing.get(b).areaM2, 400); assert.equal(racing.get(a).areaM2, 50);
  b.push([0, 10]);
  assert.ok(racing.get(b).pending, 'a stroke that grew is measured again');
  assert.deepEqual(shownArea(null, 300), { areaM2: 300 }, 'while drawing the raw ring is shown');
  assert.equal(shownArea(null, 0), null);
});

test('面積單位：小於 10,000 m² 用 m²，其餘 km²；估分、揭曉、詳情、分享圖共用同一格式', () => {
  assert.equal(areaText(1000), '1,000 m²');
  assert.equal(areaText(9999), '9,999 m²');
  assert.equal(areaText(10000), '0.01 km²');
  assert.equal(areaText(2.5e7), '25.0 km²');
  assert.equal(areaText(116019.9e6), '116,020 km²');
  const hit = { hit: true, areaM2: 1000, outsideDistanceM: 0 };
  assert.equal(landmarkFeedback({ status: 'valid', landmark: hit }), '🟢 命中 · 面積 1,000 m²', 'a valid small hit no longer reads 0.00 km²');
  assert.equal(landmarkDetails(hit), '命中 · 面積 1,000 m²');
});

test('快手加成說明：一句話講完門檻與加點', () => {
  assert.ok(['county', 'landmark'].every((kind, i) => helpNotes({ kind, multi: true, speedBonus: true }).includes(['快手加成：50% 以上、最早送出的人再加 1 點', '快手加成：50分 以上、最早送出的人再加 1 點'][i])), 'the exact rule is in the help');
});

test('夜間快取：轉色副本算進 96 MiB 預算，換夜間時淘汰視野外的舊圖塊，視野內的不動', () => {
  const tiles = (n, level, columns = n) => Array.from({ length: n }, (_, i) => ({ x: i % columns, y: Math.floor(i / columns), url: `/${level}/${i}.webp` }));
  const pyramid = { minMpp: 1, maxMpp: 1000, size: 512, gutter: 0, levels: [{ id: 'detail', mpp: 10, dpr: 1, tiles: tiles(60, 'd') }],
    terrain: { minMpp: 50, maxMpp: 200, size: 512, gutter: 0, levels: [{ id: 'terrain', mpp: 100, dpr: 1, tiles: tiles(30, 't', 6) }] } };
  const bounds = [0, 0, 6 * 51200, 5 * 51200];
  assert.ok(tilePlan(pyramid, bounds, 10, 1), '60 + 30 MiB fits by day');
  assert.equal(tilePlan(pyramid, bounds, 10, 1, true), null, 'at night the 30 terrain copies push it to 120 MiB, so vectors are kept');

  let night = false; const evicted = [];
  const assets = new SoloAssets({}, { night: () => night, onTileEvicted: bitmap => evicted.push(bitmap.id) });
  const add = (id, mib, terrain) => { assets.tileCache.set(id, { bitmap: { id, close() { this.closed = true; } }, bytes: mib * MiB, terrain }); assets.tileBytes += mib * MiB; };
  add('t-old', 20, true); add('d-old', 40, false); add('t-view', 20, true); add('d-view', 10, false);
  assets.pinnedTiles = new Set(['t-view', 'd-view']);
  assets.trimTiles();
  assert.deepEqual(evicted, [], '90 MiB by day stays');
  night = true;
  assert.equal(assets.tileUsage(), 130 * MiB, 'each cached terrain tile counts twice at night');
  assets.trimTiles();
  assert.deepEqual(evicted, ['t-old'], 'the least recently used tile outside the view goes, with its night copy');
  assert.ok(assets.tileUsage() <= TILE_CACHE_BYTES);
  assets.trimTiles(1000 * MiB);
  assert.deepEqual([...assets.tileCache.keys()], ['t-view', 'd-view'], 'tiles of the current view are never cut');
  assets.clearTiles();
  assert.deepEqual(evicted, ['t-old', 'd-old', 't-view', 'd-view'], 'clearing also drops every night copy');
});

test('窄螢幕：多人揭曉郵戳讓出縮放欄、「離開」單行；短橫向首頁先顯示行程、邀請的房號與加入同列', () => {
  const css = read('public/style.css');
  const blocks = query => [...css.matchAll(/@media ([^{]+)\{([\s\S]*?)\n\}/g)].filter(m => m[1].trim() === query).map(m => m[2]).join('\n');
  const phone = blocks('(max-width: 760px)');
  assert.match(phone, /\.has-panel \.zoom \{ right: 10px;/, 'zoom keeps the right edge');
  assert.match(phone, /\.has-panel:not\(\.is-single\) \.stamp \{ left: 10px; right: auto;/, 'the multiplayer stamp moves to the other side; single keeps its own place');
  assert.match(phone, /\.game-header-left button \{[^}]*white-space: nowrap/);
  const short = blocks('(max-width: 760px) and (max-height: 500px) and (orientation: landscape)');
  assert.match(short, /\.home-side \{ order: -1; \}/);
  assert.match(short, /\.join-inline \.row \{ flex-wrap: nowrap; \}/);
});

test('等待揭曉：還在的人都送出就即將揭曉，已離開的人不算；自己的還沒送到先說送出中', () => {
  const app = read('public/app.js'), start = app.indexOf('function waitingStatus() {');
  const source = app.slice(start, app.indexOf('\n}', start) + 2);
  const player = (id, submitted, left = false) => ({ id, submitted, left });
  const status = (players, { at = 5000, checking = false } = {}) => {
    const state = { you: 'me', players, question: { deadline: 20000, checking } };
    return new Function('state', 'now', 'ANSWER_GRACE', `${source}\nreturn waitingStatus();`)(state, () => at, 10000);
  };
  const me = player('me', true);
  assert.equal(status([me, player('a', false)]), '等其他人作答');
  assert.equal(status([me, player('a', false)], { at: 21000 }), '還有人沒送出');
  assert.equal(status([me, player('a', false)], { at: 30000 }), '即將揭曉…');
  assert.equal(status([me, player('a', true), player('b', false, true)]), '即將揭曉…', 'nobody waits for a player who left');
  assert.equal(status([me, player('a', false), player('b', true, true)]), '等其他人作答', 'and an answer left behind does not stand in for a missing one');
  assert.equal(status([player('me', false), player('a', true)]), '送出中…');
  assert.equal(status([me, player('a', false)], { checking: true }), '計分中…');
});
