import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { build } from 'esbuild';
import { Log, LogLevel, Miniflare } from 'miniflare';
import { COUNTY_TOUR, RULES_VERSION, SURVIVAL, extentForQuestion, roams, SWEEP, TAP_SECONDS, TIMES, countAllowed, isMiss, questionPool, scoreKind, standings, validateSettings } from '../shared/rules.js';
import { prepareTapScorer, regionAt, tapRulesForSettings, tapScore } from '../shared/scoring.js';
import { loadCatalog } from '../server/catalog.js';
import { GameMap } from '../public/map.js';
import { SoloGame, createSoloRecord, selectQuestions } from '../public/solo-game.js';
import { TIER_EMOJI, stampVerdict } from '../public/passport.js';
import { challengeScope, revealBounds, scoreText, tapFeedback, tapSummary } from '../public/share.js';
import { TAP_TUTORIAL_KEY, TUTORIAL_KEY, markTutorialSeen, shouldShowTutorial, tutorialSteps } from '../public/tutorial.js';
import { DAY } from '../public/theme.js';

const catalog = loadCatalog(), data = catalog.publicData();
const town = (name, level = 'town') => data.regions.find(r => r.level === level && r.name === name);
const HSINCHU = town('新竹縣', 'county').id;
const square = (x, y, r = 10) => [[[[x - r, y - r], [x + r, y - r], [x + r, y + r], [x - r, y + r]]]];

test('點選是獨立玩法：預設仍是圈選；快手加成不適用；一縣制霸只給單人的指定縣市', () => {
  assert.equal(validateSettings({}, 'single', data.regions).play, 'circle');
  assert.throws(() => validateSettings({ play: 'draw' }, 'single', data.regions), /玩法/);
  assert.equal(validateSettings({ play: 'tap', seconds: 10, speedBonus: true }, 'multi', data.regions).speedBonus, false);
  const sweep = { play: 'tap', challenge: 'town', scope: 'county', county: HSINCHU, count: SWEEP };
  const { questions } = selectQuestions(data, sweep);
  assert.equal(questions.length, 13); assert.equal(new Set(questions).size, 13);
  for (const bad of [{ ...sweep, play: 'circle' }, { ...sweep, scope: 'mainland' }, { ...sweep, challenge: 'county' }]) assert.throws(() => validateSettings(bad, 'single', data.regions), /題數/);
  assert.throws(() => validateSettings({ ...sweep, seconds: 10 }, 'multi', data.regions), /題數/);
  assert.ok(countAllowed(COUNTY_TOUR, 'single', 'county', { play: 'tap' }));
  for (const c of data.regions.filter(r => r.level === 'county')) assert.ok(questionPool({ play: 'tap', challenge: 'town', scope: 'county', county: c.id }, data.regions).length <= SWEEP, c.name);
  for (const seconds of Object.values(TAP_SECONDS)) assert.ok(TIMES.includes(seconds));
  assert.deepEqual([{ challenge: 'county' }, { challenge: 'town', scope: 'county' }, { challenge: 'village' }, { challenge: 'town', scope: 'mainland' }, { challenge: 'landmark' }].map(s => scoreKind({ play: 'tap', ...s })), ['tap', 'tap', 'tap', 'tap', 'pin']);
  assert.equal(scoreKind({ challenge: 'landmark' }), 'landmark');
});

test('點選計分：有輪廓的點對 100、點錯 0；景點比距離；標準跟著地圖大小', () => {
  const rules = settings => tapRulesForSettings({ play: 'tap', ...settings }, data.regions, data.bounds);
  assert.equal(tapRulesForSettings({ challenge: 'county' }, data.regions, data.bounds), undefined, 'circle games keep their own rules');
  const county = rules({ challenge: 'county' }), score = prepareTapScorer({ geometry: square(0, 0, 1000) }, county);
  assert.deepEqual(score([[0, 0]]), { score: 100, status: 'valid', tap: { hit: true, distanceM: 0, nearestPoint: null } });
  assert.equal(score([[1000, 0]]).tap.hit, true, 'the border counts');
  const near = score([[1001, 0]]), far = score([[60000, 0]]);
  assert.deepEqual([near.score, near.tap.hit, near.tap.distanceM, far.score], [0, false, 1, 0], 'one metre outside is as wrong as sixty kilometres, and still says how far');
  assert.deepEqual(far.tap.nearestPoint, [1000, 0]);
  const spot = prepareTapScorer({ point: [0, 0] }, rules({ challenge: 'landmark', scope: 'mainland' }));
  assert.equal(spot([[900, 0]]).score, 100);
  const at = km => spot([[km * 1000, 0]]).score;
  assert.ok(at(5) > 85 && at(10) > 70 && at(20) > 50 && at(22) < 50 && at(50) < 20 && at(200) < 1); assert.equal(spot([[10000, 0]]).tap.hit, true); assert.equal(spot([[50000, 0]]).tap.hit, false);
  const local = rules({ challenge: 'landmark', scope: 'county', county: HSINCHU });
  assert.ok(tapScore(10000, local) < 35, 'ten kilometres is a long way inside one county');
  const roaming = prepareTapScorer({ geometry: square(0, 0, 1000) }, rules({ challenge: 'town', scope: 'mainland' })), next = roaming([[1500, 0]]), across = roaming([[30000, 0]]);
  assert.equal(roaming([[0, 0]]).score, 100); assert.equal(next.tap.hit, false, 'the town next door is a miss'); assert.deepEqual([next.score, across.score], [0, 0]);
  assert.equal(score([]).status, 'unanswered'); assert.equal(score([[0, 0], [1, 1]]).status, 'invalid');
  assert.throws(() => score([[NaN, 0]]));
});

test('真實圖資：每個縣市和新竹縣的每個鄉鎮都有點得到的位置，而且只會判給自己', () => {
  const counties = data.regions.filter(r => r.level === 'county'), towns = data.regions.filter(r => r.level === 'town' && r.county === HSINCHU);
  for (const group of [counties, towns]) {
    const shapes = group.map(r => ({ id: r.id, bounds: r.bounds, geometry: catalog.byId.get(r.id).geometry }));
    for (const shape of shapes) {
      const [x0, y0, x1, y1] = shape.bounds, inside = [];
      for (let i = 1; i < 20; i++) for (let j = 1; j < 20; j++) { const p = [x0 + (x1 - x0) * i / 20, y0 + (y1 - y0) * j / 20]; if (regionAt(p, [shape])) inside.push(p); }
      assert.ok(inside.length > 20, shape.id);
      for (const p of inside.filter((_, i) => i % 25 === 0)) assert.equal(regionAt(p, shapes).id, shape.id);
    }
  }
  assert.equal(regionAt([0, 0], [{ id: 'a', geometry: square(500, 500) }]), null);
  const chiayi = counties.find(r => r.name === '嘉義縣'), city = counties.find(r => r.name === '嘉義市'), b = city.bounds;
  assert.equal(regionAt([(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], [chiayi].map(r => ({ id: r.id, geometry: catalog.byId.get(r.id).geometry }))), null, 'the city is a hole in the county around it');
});

test('多人點選：先比得分，同分比誰先送出；點對最少 6 點，點錯贏不了點對', () => {
  const roster = n => Array.from({ length: n }, (_, i) => ({ id: String(i) })), round = list => ({ results: Object.fromEntries(list.map(([score, elapsed, status = 'ok'], i) => [i, { score, elapsed, status }])) });
  const tap = (players, rounds) => standings(roster(players), rounds, 10, 'multi', RULES_VERSION, { play: 'tap' }).map(p => [p.id, p.points, p.rank]);
  assert.deepEqual(tap(4, [round([[100, 3000], [100, 1200], [0, 500], [0, 10000, 'unanswered']])]), [['1', 10, 1], ['0', 8, 2], ['2', 0, 3], ['3', 0, 4]], 'a quick wrong answer earns nothing');
  assert.deepEqual(tap(3, [round([[0, 500], [0, 900], [0, 700]])]).map(r => r[1]), [0, 0, 0], 'nobody right, nobody scores');
  assert.deepEqual(tap(4, [round([[80, 3000], [60, 1200], [41, 500], [5, 900]])]).map(r => r[1]), [9, 6, 3, 0], 'places still go by distance');
  assert.deepEqual(tap(2, [round([[100, 2000], [100, 1999]])]), [['1', 10, 1], ['0', 6, 2]]);
  assert.deepEqual(tap(2, [round([[100, 2000], [100, 2000]])]), [['0', 10, 1], ['1', 10, 1]], 'an exact tie stays a tie');
  const circle = standings(roster(2), [round([[100, 2000], [100, 1999]])], 20, 'multi', RULES_VERSION);
  assert.deepEqual(circle.map(p => [p.points, p.rank]), [[10, 1], [10, 1]], 'circle games still ignore time');
  assert.equal(RULES_VERSION, 'circle-taiwan-1.3');
});

test('單人點選：一根圖針就能作答；失誤看對錯；作答過的區域回報給地圖', async () => {
  const settings = validateSettings({ play: 'tap', challenge: 'county', count: SURVIVAL }, 'single', data.regions), score = prepareTapScorer({ geometry: square(0, 0) }, { scaleM: 1000, freeM: 1000, byDistance: false });
  const engine = { prepare: async () => {}, close() {}, score: async (id, points) => ({ result: score(points), target: square(0, 0), neutral: [] }) }, seen = [];
  const area = { ...data, playBounds: [-1e6, -1e6, 1e6, 1e6] }, ids = data.regions.filter(r => r.level === 'county').map(r => r.id);
  const game = new SoloGame(createSoloRecord(settings, ids, '玩家'), { data: area, engine, onMessage: m => seen.push(m) });
  await assert.rejects(game.submit(game.current.id), /點一下/);
  game.draft([[0, 0], [1, 1], [2, 0]]); await assert.rejects(game.submit(game.current.id), /點一下/, 'a drawn shape is not an answer here');
  game.draft([[0, 0]]); await game.submit(game.current.id);
  let view = game.view(); assert.equal(view.phase, 'reveal-scores'); assert.equal(view.question.results.solo.tap.hit, true); assert.equal(view.lives, 3); assert.deepEqual(view.question.done, []);
  game.next(game.current.id); game.draft([[900, 0]]); await game.submit(game.current.id);
  view = game.view(); assert.equal(view.lives, 2, 'a near miss still costs a life'); assert.deepEqual(view.question.done, [[ids[0], true]]);
  game.next(game.current.id); await game.submit(game.current.id, true); assert.equal(game.view().lives, 1);
  assert.equal(isMiss({ status: 'valid', score: 60, tap: { hit: true } }, 'landmark'), false); assert.equal(isMiss({ status: 'valid', score: 49, tap: { hit: false } }, 'county'), true);
});

test('地圖點選：點一下放圖針、再點就移過去；拖曳只移動地圖；點兩下放大並收回圖針；鍵盤也能作答', () => {
  let clock = 1000; const realNow = performance.now; performance.now = () => clock;
  try {
    const map = Object.assign(Object.create(GameMap.prototype), { canvas: { focus() {}, setPointerCapture() {}, getBoundingClientRect: () => ({ left: 0, top: 0 }) }, view: { x: 0, y: 0, scale: 1 }, width: 400, height: 400, extent: [-200, -200, 200, 200],
      data: { bounds: [-200, -200, 200, 200], playBounds: [-1000, -1000, 1000, 1000], maxPoints: 500 }, pointers: new Map(), mode: 'draw', editable: true, points: [], input: 'pin', press: null, lastTap: null, onChange() {}, onFeedback() {}, render() {},
      tapRegions: [{ id: 'a', geometry: square(50, 50, 40), bounds: [10, 10, 90, 90] }, { id: 'b', geometry: square(-50, 50, 40), bounds: [-90, 10, -10, 90] }] });
    const event = ([x, y], type) => ({ pointerId: 1, button: 0, pointerType: type, clientX: x, clientY: y, preventDefault() {}, stopPropagation() {} });
    const tap = (p, type = 'touch', wait = 500) => { map.down(event(p, type)); clock += 60; map.up({ ...event(p, type), type: 'pointerup' }); clock += wait; };
    assert.equal(map.canSubmit(), false); assert.equal(map.regionUnderPin(), null, 'nothing is lit before the first tap'); tap([250, 150]); assert.deepEqual(map.points, [[50, 50]]); assert.ok(map.canSubmit() && !map.canUndo()); assert.equal(map.regionUnderPin().id, 'a');
    tap([150, 150], 'mouse'); assert.deepEqual(map.points, [[-50, 50]]); assert.equal(map.regionUnderPin().id, 'b');
    const x = map.view.x; map.down(event([200, 200], 'mouse')); map.move(event([260, 200], 'mouse')); map.up({ ...event([260, 200], 'mouse'), type: 'pointerup' }); assert.notEqual(map.view.x, x); assert.deepEqual(map.points, [[-50, 50]]); clock += 500;
    const scale = map.view.scale; tap([300, 300], 'touch', 80); tap([300, 300]); assert.equal(map.view.scale, scale * 2); assert.deepEqual(map.points, [[-50, 50]], 'zooming does not move the pin');
    map.cursor = [5, 5]; map.key({ code: 'Space', key: ' ', preventDefault() {} }); assert.deepEqual(map.points, [[5, 5]]); assert.equal(map.regionUnderPin(), null);
    map.editable = false; tap([100, 100]); assert.deepEqual(map.points, [[5, 5]], 'a revealed map keeps the pin');
  } finally { performance.now = realNow; }
});

test('點選的郵戳、分數與文字：分數就能分出對錯，點錯會說點到哪裡', () => {
  const v = (score, kind) => stampVerdict({ status: 'ok', score }, kind).label;
  assert.deepEqual([100, 0].map(s => v(s, 'tap')), ['答對', '答錯']);
  assert.deepEqual([100, 80, 55, 30, 5].map(s => v(s, 'pin')), ['神準', '精準', '接近', '偏了', '太遠']);
  for (const kind of ['tap', 'pin']) for (let s = 0; s <= 100; s += 5) assert.ok(TIER_EMOJI[stampVerdict({ status: 'valid', score: s }, kind).tier]);
  assert.equal(scoreText(100, 'tap'), '100 分'); assert.equal(scoreText(88.888, 'pin'), '88.9 分'); assert.equal(scoreText(88.888, 'county'), '88.9%');
  const wrong = { status: 'valid', score: 30, tap: { hit: false, distanceM: 4200 } };
  assert.equal(tapFeedback(wrong, 'tap', '橫山鄉'), '🔴 你點到橫山鄉，差 4.2 km'); assert.equal(tapFeedback(wrong, 'tap', '橫山鄉', ''), '🔴 點到橫山鄉，差 4.2 km'); assert.equal(tapFeedback(wrong, 'tap'), '🔴 差 4.2 km');
  assert.equal(tapFeedback({ status: 'valid', score: 100, tap: { hit: true, distanceM: 0 } }, 'tap'), '🟢 答對了'); assert.equal(tapFeedback({ status: 'skipped' }, 'tap'), '已跳過');
  const history = [100, 30].map((score, i) => ({ results: { me: { status: 'valid', score, tap: { hit: !i, distanceM: i * 3000 } } } })).concat({ results: { me: { status: 'skipped', score: 0, tap: { hit: null, distanceM: null } } } });
  assert.equal(tapSummary(history, 'me', 'tap'), '🎯 答對：1 / 3 題（33%）'); assert.equal(tapSummary(history, 'me', 'pin'), '🎯 平均差 1.5 km');
  assert.equal(challengeScope(data, { play: 'tap', challenge: 'town', scope: 'county', county: HSINCHU }), '點鄉鎮市區 · 新竹縣');
  const b = revealBounds([], [[0, 0]], [100, 0], [0, 0, 100000, 100000]); assert.ok(b[2] - b[0] >= 21999, 'a near-perfect pin is not zoomed to nothing');
});

test('圈與點分開教：先玩哪一種，另一種第一次還是會教', () => {
  const values = new Map(), store = { getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, v) };
  markTutorialSeen(store, TAP_TUTORIAL_KEY); assert.equal(shouldShowTutorial(store), true); assert.equal(shouldShowTutorial(store, TAP_TUTORIAL_KEY), false);
  markTutorialSeen(store); assert.equal(shouldShowTutorial(store), false); assert.equal(values.get(TUTORIAL_KEY), '1');
  const region = tutorialSteps({ tap: true, touch: true, ink: DAY }), place = tutorialSteps({ tap: true, landmark: true, ink: DAY });
  assert.deepEqual(region.map(s => s.title), ['點一下地圖', '看不清楚就放大', '按「就是這裡」']); assert.equal(region[2].body, '金色是答案'); assert.match(region[2].art, /點對 100 分/); assert.match(place[2].art, /越近分數越高/);
  for (const s of [...region, ...place]) assert.doesNotMatch(s.art + s.body, /undefined|NaN|\$\{|圈/);
});

test('多人房間：記住玩法，點選只收一個點、圈選至少三個點，名次用時間分先後', { timeout: 30000 }, async t => {
  const versions = { dataVersion: 'd', rulesVersion: RULES_VERSION, runtimeVersion: 'r' }, config = { ...versions, releaseId: 'tap-test' };
  const bundle = await build({ stdin: { contents: `import { createFreeWorker } from './server/free-rooms.js'; export default createFreeWorker(${JSON.stringify(config)});`, resolveDir: process.cwd() }, bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022' });
  const mf = new Miniflare({ script: bundle.outputFiles[0].text, modules: true, compatibilityDate: '2026-05-15', cf: false, port: 0, d1Databases: { DB: 'tap-rooms' }, log: new Log(LogLevel.ERROR) }); t.after(() => mf.dispose());
  const db = await mf.getD1Database('DB'), schema = await readFile(new URL('../server/free-schema.sql', import.meta.url), 'utf8'); await db.batch(schema.split(';').map(s => s.trim()).filter(Boolean).map(sql => db.prepare(sql)));
  const command = async (input, session, expected = 200) => { const r = await mf.dispatchFetch('http://localhost/api/room', { method: 'POST', headers: { 'X-Circle-Release': config.releaseId, 'Content-Type': 'application/json', ...(session ? { Authorization: `Bearer ${session.token}` } : {}) }, body: JSON.stringify({ requestId: crypto.randomUUID(), code: session?.code, ...input }) }), v = await r.json(); assert.equal(r.status, expected, JSON.stringify(v)); return v; };
  const settings = { play: 'tap', challenge: 'county', difficulty: 'easy', scope: 'mainland', count: 1, seconds: 10, capacity: 4, speedBonus: true }, create = play => ({ type: 'create', nickname: 'A', settings: { ...settings, play }, questions: ['county-a'], versions });
  await command(create('draw'), null, 400);
  for (const play of ['tap', 'circle']) {
    const made = await command(create(play)), players = [made.session, (await command({ type: 'join', code: made.details.code, nickname: 'B', versions })).session];
    assert.equal(made.details.settings.play, play); assert.equal(made.details.settings.speedBonus, play === 'circle');
    for (const s of players) { await command({ type: 'loaded', revision: 1, versions }, s); await command({ type: 'ready', revision: 1, ready: true }, s); }
    let state = await command({ type: 'start', revision: 1 }, players[0]); await db.prepare('UPDATE rooms SET start_at=? WHERE id=?').bind(Date.now() - 1000, state.summary.room).run();
    const submit = (i, elapsed, points, expected = 200) => command({ type: 'submit', gameId: state.summary.game, questionId: state.summary.round, answer: { submissionId: crypto.randomUUID(), status: 'ok', score: 100, elapsed, points } }, players[i], expected);
    const one = [[0, 0]], three = [[0, 0], [1, 0], [0, 1]], right = play === 'tap' ? one : three;
    await submit(0, 4000, play === 'tap' ? three : one, 400); await submit(0, 4000, right); state = await submit(1, 2500, right);
    assert.equal(state.summary.phase, 'reveal');
    const seats = state.details.roundStandings.map(p => [p.name, p.points, p.rank]);
    assert.deepEqual(seats, play === 'tap' ? [['B', 10, 1], ['A', 6, 2]] : [['A', 10, 1], ['B', 11, 1]].sort((a, b) => b[1] - a[1]).map(([n, p], i) => [n, p, i + 1]));
  }
});

test('點選接上畫面：不洩漏不計分的縣市、藏起圈選專用按鈕、答對自動換題只用在整輪點名', async () => {
  const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8'), html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(app, /\$\('#map-context'\)\.textContent = !tap && q\.neutralNames\?\.length/); assert.match(app, /\$\('#undo'\)\.hidden = tap \|\|/); assert.match(app, /\$\('\.tools'\)\.hidden = !answering \|\| tap;/);
  assert.match(app, /const movesOn = q => state\.mode === 'single' && \[SWEEP, COUNTY_TOUR\]\.includes\(state\.settings\.count\) && Boolean\(q\.results\?\.\[state\.you\]\?\.tap\?\.hit\);\nfunction autoNext\(q\) \{\n  if \(!movesOn\(q\)/);
  assert.match(app, /helpRows\(\{ kind, tap, multi,/); assert.match(app, /title: '一縣制霸'/);
  for (const [, settings] of app.matchAll(/settings: \{ (play: 'tap'[^}]*) \}/g)) assert.match(settings, /difficulty: 'easy'/);
});

test('全島鄉鎮：每題的地圖範圍是題目所在的縣市；其他玩法不變', () => {
  const roam = { play: 'tap', challenge: 'town', scope: 'mainland' }, town = data.regions.find(r => r.level === 'town' && r.county === HSINCHU), county = data.regions.find(r => r.id === HSINCHU);
  const expert = { ...roam, difficulty: 'hard' }; assert.equal(roams(expert), false, 'the expert question leaves the county out, and so must the map'); assert.equal(scoreKind(expert), 'pin'); assert.equal(scoreKind(roam), 'tap'); assert.deepEqual(extentForQuestion(expert, town, data.regions, data.bounds), data.bounds); assert.equal(tapRulesForSettings(expert, data.regions, data.bounds).byDistance, true);
  assert.equal(roams(roam), true); assert.equal(roams({ ...roam, play: 'circle' }), true, 'circled towns are played in their county too'); assert.equal(roams({ ...expert, play: 'circle' }), false); assert.equal(roams({ ...roam, challenge: 'landmark' }), false); assert.equal(roams({ ...roam, scope: 'county' }), false);
  assert.deepEqual(extentForQuestion(roam, town, data.regions, data.bounds), county.bounds); assert.deepEqual(extentForQuestion({ ...roam, play: 'circle' }, town, data.regions, data.bounds), county.bounds);
  const play = record => new SoloGame(record, { data, engine: { prepare: async () => {}, close() {} } }).view().question;
  assert.deepEqual(play(createSoloRecord({ ...roam, count: 5 }, [town.id], '玩家')).extent, county.bounds);
});

test('飛進縣市：先回全島再進去，落地才通知；中途按一下就直接到，不會變成作答', async () => {
  let clock = 0; const time = globalThis.performance.now; globalThis.performance.now = () => clock; globalThis.matchMedia = () => ({ matches: false });
  try {
    const { GameMap } = await import('../public/map.js'), island = [0, 0, 1000, 1000], home = [100, 100, 200, 200], other = [700, 700, 800, 800];
    const make = () => Object.assign(Object.create(GameMap.prototype), { width: 400, height: 400, data: { bounds: island, playBounds: island }, pointers: new Map(), points: [], input: 'pin', editable: true, mode: 'draw', canvas: { getBoundingClientRect: () => ({ left: 0, top: 0 }), focus() {}, setPointerCapture() {} }, render() {}, onChange() {} });
    const run = (map, until) => { while (map.glideTo && clock < until) { clock += 16; map.stepGlide(); } };
    let landed = 0; const map = make(); map.view = map.viewFor(other); map.fly(island, home, () => landed++);
    clock = 440; map.stepGlide(); clock = 480; map.stepGlide(); assert.ok(map.view.scale < map.viewFor(island).scale * 1.1, 'backs out to the island first');
    run(map, 4000); await Promise.resolve(); assert.equal(landed, 1); assert.deepEqual(map.view, map.viewFor(home)); assert.ok(clock < 1800, `lands within two seconds: ${clock}`);
    clock = 5000; const tapped = make(); tapped.view = tapped.viewFor(island); tapped.fly(island, home, () => landed++); clock += 300; tapped.stepGlide();
    tapped.down({ clientX: 50, clientY: 50, pointerId: 1, pointerType: 'touch', preventDefault() {} }); tapped.up({ pointerId: 1, type: 'pointerup' }); await Promise.resolve();
    assert.equal(landed, 2); assert.deepEqual(tapped.view, tapped.viewFor(home)); assert.deepEqual(tapped.points, [], 'the tap that hurries the flight is not an answer');
    globalThis.matchMedia = () => ({ matches: true }); const still = make(); still.view = still.viewFor(island); still.fly(island, home, () => landed++); await Promise.resolve(); assert.equal(landed, 3, 'reduced motion goes straight there'); assert.equal(still.glideTo, undefined);
  } finally { globalThis.performance.now = time; delete globalThis.matchMedia; }
});

test('多人揭曉：名牌不蓋住任何人的圖針，也不互相重疊；圖針疊在一起時照樣排得開', async () => {
  const { GameMap } = await import('../public/map.js');
  for (const spots of [[[0, 0], [0, -24]], [[0, 0], [3, -30], [-2, -55]], [[0, 0], [0, 0], [40, 6], [5, -40]]]) {
    const chips = [], ctx = new Proxy({ measureText: t => ({ width: t.length * 12 }), roundRect: (x, y, w, h) => chips.push([x, y, x + w, y + h]) }, { get: (o, k) => o[k] ?? (() => {}), set: () => true });
    const players = spots.map((at, i) => ({ id: `p${i}`, name: `玩家${i}`, points: [at], color: '#D55E00' }));
    GameMap.prototype.paintNames.call({ ctx, dpr: 1, width: 360, height: 420, view: { x: 0, y: 0, scale: 1 } }, { tap: true, players }, 44);
    assert.equal(chips.length, spots.length); const pins = spots.map(([x, y]) => [180 + x - 9, 210 - y - 26, 180 + x + 9, 210 - y]), hit = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
    chips.forEach((chip, i) => { for (const pin of pins) assert.ok(!hit(chip, pin), `${spots.length} players: name ${i} covers a pin`); for (const other of chips.slice(0, i)) assert.ok(!hit(chip, other), 'names overlap'); });
  }
});
