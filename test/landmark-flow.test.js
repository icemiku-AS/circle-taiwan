import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import clipping from 'polygon-clipping';
import { area, createScoring, locatePointInGeometry, landmarkRulesForSettings, tapRulesForSettings } from '../shared/scoring.js';
import { questionPool, LANDMARK_PACKS, POOLS, POOL_NAMES, COUNTY_POOLS, SURVIVAL } from '../shared/rules.js';
import { createCatalog, loadCatalog } from '../server/catalog.js';
import { CONTENT_SECURITY_POLICY } from '../server/static.js';
import { buildFreeLocal, buildFreeRelease } from '../scripts/build-cloudflare.js';
import { createSoloRecord, selectQuestions, SoloGame } from '../public/solo-game.js';
import { SoloAssets, download } from '../public/solo-assets.js';
import { SoloEngine } from '../public/solo-engine.js';
import { packKey, unpackGeometry } from '../public/outlines.js';
import { dailyPlan, shiftDate } from '../public/daily.js';
import { landmarkDetails, landmarkFeedback, landmarkSummary, questionName, challengeScope, roundCell, scoreText } from '../public/share.js';

const read = path => readFile(new URL('../' + path, import.meta.url));
const json = async path => JSON.parse(await read(path));
const sha = value => createHash('sha256').update(value).digest('hex');
const catalog = loadCatalog(), data = catalog.publicData();
const { prepareLandmarkScorer } = createScoring(clipping);
const PACK_SIZES = { popular: 100, trip: 91, night: 44, oldstreet: 60, rail: 48, spring: 24, temple: 62, museum: 58 };
const square = ([x, y], radius = 100) => [[x - radius, y - radius], [x + radius, y - radius], [x + radius, y + radius], [x - radius, y + radius]];

test('景點成品只接受版本 3，應有的題包、縣市精選和正式名稱不能漏填', () => {
  const place = { id: 'landmark', county: 'county', point: [1, 1], packs: [], countyPick: false, officialName: '測試地標' };
  const map = { regions: [{ id: 'county', level: 'county', geometry: [] }], bounds: [0, 0, 2, 2], manifest: { version: 'map' } };
  const build = (schemaVersion, fields) =>
    createCatalog(map, { schemaVersion, version: 'test', landmarks: [{ ...place, ...fields }] });
  assert.throws(() => build(1), /格式版本/);
  for (const key of ['packs', 'countyPick', 'officialName']) {
    assert.throws(() => build(3, { [key]: undefined }), /精選或名稱/);
  }
  assert.equal(build(3).byId.get(place.id).countyPick, false);
});

test('正式題庫：審過的 1662 題、熱門 100 與題包、縣市各 20 題，來源版本一致', async () => {
  const landmarks = await json('data/landmarks.json'), manifest = await json('data/landmarks-manifest.json');
  const bytes = await read('data/landmarks-source.zip'), info = await json('data/landmarks-source-info.json');
  const selection = await json('data/landmarks-selection.json');
  assert.equal(sha(bytes), info.sourceSha256);
  assert.equal(sha(await read('data/landmarks-selection.json')), manifest.selectionSha256);
  assert.equal(sha(await read('data/landmarks-pool.json')), manifest.poolSha256);
  assert.equal(sha(await read('data/landmarks-supplement.json')), manifest.supplementSha256);
  assert.equal(sha(await read('scripts/prepare-landmarks.js')), manifest.scriptSha256);
  assert.equal(sha(await read('data/landmarks.json')), manifest.outputSha256);
  assert.equal(landmarks.landmarks.length, 1662);
  assert.equal(new Set(landmarks.landmarks.map(r => r.id)).size, 1662);
  assert.equal(new Set(landmarks.landmarks.map(r => r.county)).size, 19);
  for (const pack of LANDMARK_PACKS) assert.deepEqual(landmarks.landmarks.filter(r => r.packs.includes(pack)).map(r => r.id).sort(), selection.packs[pack].toSorted(), pack);
  assert.equal(selection.packs.popular.length, 100);
  const supplement = landmarks.landmarks.filter(r => r.id.startsWith('lm-x-'));
  assert.equal(supplement.length, 51);
  assert.ok(supplement.every(r => /^(wikidata:Q\d+|osm:(node|way|relation)\/\d+)$/.test(r.source.recordId)));
  for (const county of data.regions.filter(r => r.level === 'county')) {
    const picks = landmarks.landmarks.filter(r => r.county === county.id && r.countyPick);
    assert.equal(picks.length, 20); assert.equal(new Set(picks.map(r => r.name)).size, 20);
    assert.equal(county.areaM2, area(catalog.byId.get(county.id).geometry));
  }
  // Every question sits on land the map draws (main island or a nearshore piece such as 旗津), inside the county it is filed under.
  for (const item of landmarks.landmarks) {
    assert.ok(!['09007', '09020', '10016'].includes(item.county), item.id);
    assert.ok(data.land.some(polygon => locatePointInGeometry(item.point, [polygon]).relation !== 'outside'), item.id);
    assert.notEqual(locatePointInGeometry(item.point, catalog.byId.get(item.county).geometry).relation, 'outside', item.id);
    assert.ok(item.anchorLabel && item.reviewedAt);
  }
});

test('廟宇與博物館：19 縣市都有、每縣市最多 8 題，不收停業的；選單上每個題包都有名字', () => {
  const counties = data.regions.filter(r => r.level === 'county').map(r => r.id);
  for (const pack of ['temple', 'museum']) {
    const places = data.regions.filter(r => r.packs?.includes(pack));
    assert.equal(places.length, PACK_SIZES[pack]);
    for (const county of counties) {
      const here = places.filter(r => r.county === county).length;
      assert.ok(here >= 1 && here <= 8, `${pack} ${county}: ${here}`);
    }
    // The official name stands under the question; one that says the place is shut has no business there.
    for (const r of places) assert.doesNotMatch(r.name + r.officialName, /暫停|閉館|休館|停業|歇業/);
  }
  assert.ok(POOLS.every(pool => POOL_NAMES[pool]));
  assert.equal(POOLS.at(-1), 'all', 'the whole pool stands last in the menu');
});

test('今日五題不受新題包影響：拿掉新題包的標記，一整年抽到的題目都一樣', () => {
  const before = { ...data, regions: data.regions.map(r => r.packs ? { ...r, packs: r.packs.filter(p => !['temple', 'museum'].includes(p)) } : r) };
  for (let day = 0; day < 365; day++) {
    const date = shiftDate('2026-12-26', day);
    for (const play of ['circle', 'tap']) {
      const plan = dailyPlan(data, date, play);
      assert.ok(!['temple', 'museum'].includes(plan.settings.pool), date);
      assert.deepEqual(plan.questions, dailyPlan(before, date, play).questions, date);
    }
  }
});

test('題名分得出是哪一個地方，同一個地方也不出兩題', async () => {
  const { landmarks } = await json('data/landmarks.json'), plain = name => name.replaceAll('臺', '台'), names = landmarks.map(r => plain(r.name));
  assert.equal(new Set(names).size, names.length, 'no two questions share a name');
  // 「城隍廟」 next to 「台中城隍廟」 leaves the player guessing which city is meant, so the short one needs its place too.
  for (const a of landmarks) for (const b of landmarks) assert.ok(a.county === b.county || !plain(b.name).endsWith(plain(a.name)), `${a.name} / ${b.name}`);
  // Places known to have a namesake elsewhere in Taiwan, or a second branch.
  const alone = ['故宮', '故宮博物院', '鯉魚潭', '北回歸線標誌', '北回歸線標誌公園', '中正公園', '中山公園', '中央公園', '青年公園', '永康公園', '海濱公園', '城隍廟', '孔廟', '天后宮', '龍山寺', '東隆宮', '慈鳳宮', '受天宮', '天元宮', '靜思堂', '二二八紀念碑', '太平老街', '永安老街', '永安漁港', '南寮漁港', '永樂市場', '文化路夜市', '中華路夜市', '東門夜市', '綠色隧道', '市民廣場', '成功車站'];
  assert.deepEqual(landmarks.filter(r => alone.map(plain).includes(plain(r.name))).map(r => r.name), []);
  assert.deepEqual(landmarks.filter(r => /故宮/.test(r.name)).map(r => r.name).sort(), ['故宮北院', '故宮南院']);
  const officials = new Map(); for (const r of landmarks) { const key = `${r.county}:${plain(r.officialName)}`; assert.ok(!officials.has(key), key); officials.set(key, r); }
});

test('設定與題庫：Scope／Pool／Difficulty 獨立，單人多人與行政區相容', () => {
  for (const difficulty of ['easy', 'hard']) for (const mode of ['single', 'multi']) for (const scope of ['mainland', 'county']) for (const pool of scope === 'county' ? COUNTY_POOLS : POOLS) {
    const { settings, questions } = selectQuestions(data, { challenge: 'landmark', difficulty, pool, count: 5, scope, county: '65000', town: 'old' }, () => .5, mode);
    assert.equal(settings.difficulty, difficulty);
    assert.deepEqual([settings.scope, settings.county, settings.town], [scope, scope === 'county' ? '65000' : '', '']);
    assert.equal(questionPool(settings, data.regions).length, scope === 'county' ? pool === 'all' ? 201 : 20 : pool === 'all' ? 1662 : PACK_SIZES[pool]);
    assert.equal(questions.length, 5);
    assert.equal(new Set(questions).size, 5);
    assert.ok(questions.every(id => catalog.byId.get(id).kind === 'landmark'));
    if (scope === 'county') assert.ok(questions.every(id => catalog.byId.get(id).county === '65000'));
  }
  for (const r of questionPool({ challenge: 'landmark' }, data.regions)) {
    assert.equal(r.point, undefined); assert.equal(r.geometry, undefined);
  }
  assert.equal(questionPool({ challenge: 'county' }, data.regions).length, 19);
  const town = data.regions.find(r => r.level === 'town');
  for (const settings of [{ challenge: 'town', scope: 'county', county: town.county }, { challenge: 'village', county: town.county, town: town.id }]) {
    const selected = selectQuestions(data, settings);
    assert.ok(selected.questions.every(id => catalog.byId.get(id).level === settings.challenge));
  }
});

test('Worker 初始化：縣市規則固定，重啟後不退回全島尺度', async t => {
  const previous = globalThis.Worker, sent = [];
  t.after(() => { if (previous === undefined) delete globalThis.Worker; else globalThis.Worker = previous; });
  globalThis.Worker = class {
    postMessage(message) { sent.push(structuredClone(message)); queueMicrotask(() => this.onmessage({ data: { id: message.id, value: true } })); }
    terminate() {}
  };
  const settings = { challenge: 'landmark', scope: 'county', county: '10020' }, areaM2 = data.regions.find(r => r.id === settings.county).areaM2;
  const rules = landmarkRulesForSettings(settings, areaM2), engine = new SoloEngine({ runtimeVersion: 'test' }, data, ['lm-test'], rules);
  t.after(() => engine.close());
  await engine.ready(); engine.close(); rules.maxAreaM2 = 1;
  await engine.ready();
  assert.equal(sent.length, 2);
  assert.equal(sent[0].landmarkRules.maxAreaM2, areaM2);
  assert.deepEqual(sent[1].landmarkRules, sent[0].landmarkRules);
});

test('換版瞬間拿到的 404 不會被快取卡住：檔案與計分程式都會繞過快取再抓一次', async t => {
  const previous = { Worker: globalThis.Worker, fetch: globalThis.fetch }, asked = []; let missing = true, dead = true;
  t.after(() => { Object.assign(globalThis, previous); if (!previous.Worker) delete globalThis.Worker; });
  globalThis.fetch = async (url, options = {}) => { asked.push([url, options.cache]); if (options.cache === 'reload') missing = dead = false; return new Response(missing ? null : 'ok', { status: missing ? 404 : 200 }); };
  assert.equal(await (await download('/assets/blobs/a.bin')).text(), 'ok'); assert.deepEqual(asked, [['/assets/blobs/a.bin', undefined], ['/assets/blobs/a.bin', 'reload']]);
  globalThis.Worker = class {
    constructor() { if (dead) queueMicrotask(() => this.onerror({ preventDefault() {}, message: 'not found' })); }
    postMessage(message) { if (!dead) queueMicrotask(() => this.onmessage({ data: { id: message.id, value: true } })); }
    terminate() {}
  };
  dead = true; asked.length = 0; const start = () => new SoloEngine({ runtimeVersion: 'v', runtimeFiles: ['solo-worker.js', 'shared/rules.js'] }, data, ['lm-test'], landmarkRulesForSettings({}));
  await assert.rejects(start().ready(), /計分失敗/); assert.equal(asked.length, 0);
  const again = start(); t.after(() => again.close()); assert.equal(await again.ready(), true);
  assert.deepEqual(asked, [['/runtime/v/solo-worker.js', 'reload'], ['/runtime/v/shared/rules.js', 'reload']]);
  const third = start(); t.after(() => third.close()); await third.ready(); assert.equal(asked.length, 2, 'only after a failure');
});

test('全量抽題：保留來源紀錄但同局不重複同縣同名景點', () => {
  const region = data.regions.find(r => r.level === 'landmark');
  const sample = { ...data, regions: [...data.regions.filter(r => r.level === 'county'),
    ...Array.from({ length: 12 }, (_, i) => ({ ...region, id: `lm-sample-${i}`, officialName: `景點${Math.floor(i / 2)}` }))] };
  const { questions } = selectQuestions(sample, { challenge: 'landmark', pool: 'all', count: 5 }, () => .9);
  assert.equal(questions.length, 5);
  assert.equal(new Set(questions.map(id => sample.regions.find(r => r.id === id).officialName)).size, 5);
});

test('景點結算：低分命中也計入，跳過列分母，作廢排除；文案與設定一致', () => {
  const round = (score, hit, status = 'valid') => ({ results: { solo: { score, status, landmark: { hit } } } });
  const history = [round(10, true), round(0, false), round(0, null, 'skipped'), { ...round(100, true), voided: true }, round(null, null, 'calculation_failed')];
  assert.equal(landmarkSummary(history, 'solo'), '🎯 命中率：1 / 3 題（33%）');
  assert.equal(landmarkSummary([], 'solo'), '🎯 命中率：0 / 0 題（—）');
  assert.equal(questionName({ name: '紅毛城', officialName: '紅毛城園區(新北市立淡水古蹟博物館)', anchorLabel: '官方代表點' }), '紅毛城');
  assert.equal(questionName({ name: '', officialName: '迎曦門(東門城)', anchorLabel: '東門' }), '迎曦門(東門城)');
  assert.equal(questionName({ name: '臺北市' }), '臺北市');
  assert.equal(landmarkFeedback({ status: 'valid', score: 10, landmark: { hit: true, areaM2: 59721560 } }), '🟢 命中 · 面積 59.7 km²');
  assert.equal(landmarkFeedback({ status: 'valid', score: 0, landmark: { hit: false, outsideDistanceM: 900 } }), '🔴 未中 · 差 0.9 km');
  assert.equal(landmarkFeedback({ status: 'valid', score: 0, landmark: { hit: false, outsideDistanceM: 3 } }), '🔴 未中 · 差不到 0.1 km');
  assert.equal(landmarkFeedback({ status: 'skipped' }), '已跳過');
  assert.equal(landmarkFeedback({ status: 'forced_missing' }), '未作答');
  assert.equal(landmarkFeedback({ status: 'invalid' }), '圈選無效');
  assert.equal(landmarkFeedback({ status: 'unanswered', voided: true }), '本題作廢');
  assert.equal(challengeScope(data, { challenge: 'landmark', scope: 'county', county: '65000', pool: 'all' }), '景點挑戰 · 新北市 · 全部題庫');
});

function solo(input = { challenge: 'landmark' }) {
  const { settings, questions } = selectQuestions(data, input, () => .5);
  let time = 1000, failure = false;
  const engine = { close() {}, prepare: async () => {}, score: async (id, points) => {
    if (failure) throw new Error('simulated worker failure');
    const targetPoint = catalog.byId.get(id).point, { answer, ...result } = prepareLandmarkScorer(targetPoint)(points);
    return { result, answer, target: [], targetPoint, neutral: [] };
  } };
  const game = new SoloGame(createSoloRecord(settings, questions, '測試', time), { data, engine, now: () => time });
  return { game, fail: value => { failure = value; }, tick: () => { time += 1000; } };
}

test('單人：命中／未命中／跳過、揭曉與結算皆保留景點資料', async () => {
  const { game, tick } = solo();
  for (let i = 0; i < 5; i++) {
    const q = game.current, point = catalog.byId.get(q.regionId).point;
    if (i < 2) game.draft(square(i ? [point[0] + 1000, point[1]] : point));
    tick(); await game.submit(q.id, i >= 2);
    assert.equal(game.record.phase, 'reveal-scores');
    const review = await game.review(q.id);
    assert.deepEqual(review.targetPoint, point);
    assert.ok(Array.isArray(review.answer));
    assert.ok(!Object.hasOwn(q.result, 'answer'));
    assert.equal(q.result.score, i ? 0 : 100);
    assert.equal(q.result.status, i >= 2 ? 'skipped' : 'valid');
    if (i < 2) {
      assert.equal(q.result.landmark.hit, !i);
      assert.equal(q.result.landmark.areaM2, 40000);
      assert.equal(q.result.landmark.outsideDistanceM, i ? 900 : 0);
    }
    game.next(q.id);
  }
  assert.equal(game.view().phase, 'results');
  assert.equal(game.view().standings[0].score, 20);
  assert.equal(game.view().history.length, 5);
  game.stop();
});

test('單人：無效筆畫可重畫，Worker 失敗不記零分且重試保留提交時間', async () => {
  const { game, tick, fail } = solo(), q = game.current, point = catalog.byId.get(q.regionId).point;
  game.draft([point, [point[0] + 1, point[1]], [point[0] + 2, point[1]]]);
  tick(); await game.submit(q.id);
  assert.equal(game.record.phase, 'answering'); assert.equal(q.result, null);
  game.draft(square(point)); const original = structuredClone(q.points);
  fail(true); tick(); await game.submit(q.id);
  assert.equal(game.record.phase, 'error'); assert.equal(q.result, null);
  const submittedAt = q.submittedAt;
  fail(false); tick(); await game.retry();
  assert.equal(game.record.phase, 'reveal-scores'); assert.equal(q.result.score, 100);
  assert.equal(q.submittedAt, submittedAt); assert.deepEqual(q.points, original);
  game.stop();
});

test('揭曉與分享：景點顯示分數、完整面積與最近距離，行政區仍顯示百分比', () => {
  assert.equal(scoreText(75, 'landmark'), '75.0 分'); assert.equal(scoreText(75), '75.0%');
  assert.equal(scoreText(99.97), '99.9%', 'only a perfect score reads 100'); assert.equal(scoreText(100), '100.0%'); assert.equal(scoreText(88.888, 'county', true), '88.89%', 'rooms rank on two decimals and show them');
  assert.deepEqual(roundCell({ points: 1, score: 10, status: 'ok' }, 'landmark'), { points: '+1', note: '10.00 分' });
  assert.equal(landmarkDetails({ hit: false, areaM2: 40000, outsideDistanceM: 900 }), '未中 · 差 0.9 km · 面積 0.04 km²');
  assert.equal(landmarkDetails({ hit: null }), '圈選無效');
});

test('縣市線索：只讀靜態縣市包、共用快取，下載失敗仍可重試', async t => {
  const geometry = [[square([250000, 2700000])]], decoded = Buffer.from(JSON.stringify([{ geometry }])), bytes = gzipSync(decoded);
  const assets = new SoloAssets({ answerPacks: { county: { url: '/assets/blobs/counties.bin', sha256: sha(bytes), decodedBytes: decoded.length } } });
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url, '/assets/blobs/counties.bin');
    return new Response(++requests === 1 ? '' : bytes, { status: requests === 1 ? 503 : 200 });
  });
  await assert.rejects(assets.countyBoundaries(), /載入失敗/);
  const [a, b] = await Promise.all([assets.countyBoundaries(), assets.countyBoundaries()]);
  assert.deepEqual(a, geometry); assert.equal(a, b); assert.equal(requests, 2);
});

// The page downloads thinned lines and a shorter catalogue. Nothing a player is scored on, or asked, may change with that.
async function checkLighterDownloads(client, manifest, unpack) {
  assert.deepEqual(await unpack(manifest.land), data.land, 'the scoring coastline is the exact one');
  const { packedLand, ...menu } = await unpack(manifest.catalog), full = [...menu.regions, ...await unpack(manifest.villages)];
  assert.ok(!menu.land && !menu.regions.some(r => r.level === 'village'));
  assert.deepEqual(full.map(r => r.id).sort(), data.regions.map(r => r.id).sort());
  for (let day = 0; day < 40; day++) { const date = shiftDate('2026-12-24', day); for (const play of ['circle', 'tap']) assert.deepEqual(dailyPlan(menu, date, play).questions, dailyPlan(data, date, play).questions, date); }
  const exact = catalog.byId, far = (shape, thin, metres) => shape.flat().filter(ring => ring.length > 400).every(ring => ring.filter((_, i) => i % 97 === 0).every(p => { const near = locatePointInGeometry(p, thin); return near.relation !== 'outside' || near.outsideDistanceM <= metres + 1; }));
  assert.ok(far(data.land, unpackGeometry(packedLand), 5));
  const counties = await unpack(manifest.outlines.county); assert.equal(counties.length, 19);
  for (const r of counties) assert.ok(far(exact.get(r.id).geometry, unpackGeometry(r.packed), 10), r.id);
  const towns = await unpack(manifest.outlines['town-10004']); assert.equal(towns.length, 13);
  assert.ok(manifest.catalog.bytes + manifest.outlines.county.bytes + manifest.clues.island.bytes < 400 * 1024, 'the first question stays light');

  // The built scoring worker, run here against the built files, agrees with the exact shapes; long games fetch ahead only so far.
  const fetched = [], previous = { fetch: globalThis.fetch, self: globalThis.self };
  globalThis.fetch = async url => { fetched.push(url); return new Response(await readFile(join(client, url))); };
  const waiting = new Map();
  globalThis.self = globalThis;
  globalThis.polygonClipping = clipping;
  // A UMD bundle loaded as a module writes its exports onto this object.
  globalThis.polyclip = { ...await import('polyclip-ts') };
  globalThis.postMessage = message => waiting.get(message.id)(message);
  try {
    await import(pathToFileURL(join(client, 'runtime', manifest.runtimeVersion, 'solo-worker.js')).href);
    let id = 0; const ask = message => new Promise(resolve => { waiting.set(++id, resolve); globalThis.onmessage({ data: { id, ...message } }); });
    const ids = data.regions.filter(r => r.level === 'town').slice(0, 12).map(r => r.id), start = (list, options, tap) => { const engine = new SoloEngine(manifest, data, list, undefined, tap, options); return engine.init; };
    assert.equal((await ask({ action: 'init', ...start(ids, { ahead: 5 }) })).value, true);
    await new Promise(resolve => setTimeout(resolve, 50));
    for (const file of manifest.runtimeFiles) await readFile(join(client, 'runtime', manifest.runtimeVersion, file));
    const loaded = new Set(); const imports = async file => { if (loaded.has(file)) return; loaded.add(file); for (const [, next] of (await readFile(join(client, 'runtime', manifest.runtimeVersion, file), 'utf8')).matchAll(/^import [^'\n]*'(\.[^']+)';/gm)) await imports(join(file, '..', next).replaceAll('\\', '/')); };
    await imports('solo-worker.js'); assert.deepEqual([...loaded].sort(), [...manifest.runtimeFiles].sort(), 'every file the worker needs can be refreshed');
    assert.equal(new Set(fetched).size, 7, 'the coastline, this question and five ahead');
    const { prepareScorer } = createScoring(clipping);
    for (const region of [ids[0], ids[11]]) {
      const [x0, y0, x1, y1] = exact.get(region).bounds, points = [[x0, y0], [x1, y0], [x1, (y0 + y1) / 2], [x0, y1]];
      const { value } = await ask({ action: 'score', regionId: region, points, bounds: data.playBounds }), expected = prepareScorer(exact.get(region).geometry, data.land, exact.get(region).neutral)(points);
      assert.equal(value.result.score, expected.score); assert.deepEqual(value.target, exact.get(region).geometry);
    }
    const county = data.regions.find(r => r.name === '嘉義縣'), rules = tapRulesForSettings({ play: 'tap', challenge: 'county' }, data.regions, data.bounds), before = fetched.length;
    await ask({ action: 'init', ...start([county.id], {}, rules) });
    assert.deepEqual(fetched.slice(before), [manifest.answerPacks[packKey(county)].url], 'a tap game downloads the one county it asks about');
    assert.match((await ask({ action: 'score', regionId: 'nowhere', points: [[0, 0]], bounds: null })).error, /尚未就緒/);
  } finally { Object.assign(globalThis, previous); for (const name of ['onmessage', 'postMessage', 'polygonClipping', 'polyclip']) delete globalThis[name]; }
  const page = await readFile(join(client, 'index.html'), 'utf8'), app = await readFile(join(client, 'app.js'), 'utf8');
  for (const [, file] of app.matchAll(/^import [^']*'\.\/([^']+)';/gm)) assert.ok(page.includes(`<link rel="modulepreload" href="/${file}">`), file);
  for (const url of ['/assets/current.json', manifest.catalog.url]) assert.ok(page.includes(`<link rel="preload" href="${url}" as="fetch" crossorigin>`));
}

test('打包：景點獨立答案包；Cloudflare 僅入口、收件 API、規則', { timeout: 60000 }, async t => {
  const out = await mkdtemp(join(tmpdir(), 'circle-landmark-build-'));
  t.after(() => rm(out, { recursive: true, force: true }));
  // buildFreeLocal asserts the exact API dependency allowlist.
  const built = await buildFreeLocal(out), manifest = JSON.parse(await readFile(join(built.client, 'assets/current.json')));
  const unpack = async asset => JSON.parse(gunzipSync(await readFile(join(built.client, asset.url))));
  const points = await unpack(manifest.answerPacks.landmark), counties = (await Promise.all(data.regions.filter(r => r.level === 'county').map(r => unpack(manifest.answerPacks[packKey(r)])))).flat();
  assert.equal(points.length, 1662);
  for (const r of points) {
    assert.deepEqual(Object.keys(r).sort(), ['id', 'kind', 'point']);
    assert.equal(r.kind, 'landmark'); assert.equal(packKey(catalog.byId.get(r.id)), 'landmark');
    assert.deepEqual(r.point, catalog.byId.get(r.id).point);
  }
  assert.equal(counties.length, 19); assert.ok(counties.every(r => r.geometry && !r.point));
  // Home postcards reuse the reviewed name, county and point; only the short intro and town are their own.
  const spots = await unpack(manifest.spotlight), source = JSON.parse(await readFile('data/spotlight.json', 'utf8'));
  assert.equal(spots.length, source.items.length); assert.ok(spots.length >= 60);
  for (const [i, spot] of spots.entries()) {
    const r = catalog.byId.get(source.items[i].id);
    assert.deepEqual(Object.keys(spot).sort(), ['county', 'countyEn', 'name', 'point', 'text', 'town']);
    assert.equal(spot.name, r.name); assert.deepEqual(spot.point, r.point); assert.ok(spot.town && spot.text.length <= 40);
  }
  assert.ok(manifest.dataVersion.endsWith(catalog.manifest.landmarkVersion));
  await checkLighterDownloads(built.client, manifest, unpack);
  const worker = await readFile(join(out, 'server.js'), 'utf8');
  assert.doesNotMatch(worker, /prepareLandmarkScorer|polygon-clipping|polyclip-ts|landmarkScoreForArea|AttractionID|lm-taipei-101/);
  const index = await readFile(join(built.client, 'index.html'), 'utf8');
  const footer = index.match(/<footer\b[^>]*>([\s\S]*?)<\/footer>/)[1];
  assert.equal((footer.match(/<p\b[^>]*>/g) || []).length, 3);
  // The visitor badge is only requested by app.js on the public host, so local loads do not count.
  assert.match(footer, /<p hidden><img class="visitor-count" data-src="https:\/\/hits\.sh\//);
  assert.doesNotMatch(footer, /\ssrc="https:\/\/hits\.sh/);
  assert.match(footer, /KSKだぜGAMES《県境王》/);
  assert.match(footer, /GitHub 原始碼 \(AGPL 3\.0\)/);
  const notes = await readFile(join(built.client, 'data-notes.html'), 'utf8');
  assert.equal((notes.match(/<li>/g) || []).length, 5);
  assert.match(notes, /AGPL 3\.0/);
  assert.doesNotMatch(notes, /<(?:pre|details)\b|source-code\.tar\.gz|source-build\.txt|AGPL-3\.0-only/);
  assert.match(notes, /Cloudflare Web Analytics/);
  const release = await buildFreeRelease(join(out, 'release'));
  const releaseClient = join(release.directory, 'client');
  // Cloudflare injects its analytics script; only that one file may run besides our own.
  // Cloudflare silently ignores a rule with two wildcards, which left every map file uncached until v2.3.2.
  const rules = (await readFile(join(releaseClient, '_headers'), 'utf8')).split('\n').filter(line => line.startsWith('/'));
  assert.ok(rules.every(rule => rule.split('*').length <= 2), 'one wildcard per rule'); assert.ok(rules.length <= 100);
  for (const path of ['/assets/blobs/*', '/runtime/*']) assert.ok(rules.includes(path));
  const policy = (await readFile(join(releaseClient, '_headers'), 'utf8')).match(/\/\*\n(?:  .+\n)*?  Content-Security-Policy: (.+)\n/)[1];
  assert.equal(policy, CONTENT_SECURITY_POLICY);
  const directives = Object.fromEntries(policy.split('; ').map(d => { const [name, ...sources] = d.split(' '); return [name, sources]; }));
  assert.deepEqual(directives, { 'default-src': ["'self'"], 'connect-src': ["'self'"], 'object-src': ["'none'"], 'base-uri': ["'none'"], 'frame-ancestors': ["'none'"],
    'script-src': ["'self'", 'https://static.cloudflareinsights.com/beacon.min.js', 'https://static.cloudflareinsights.com/beacon.min.js/'],
    'img-src': ["'self'", 'data:', 'blob:', 'https://hits.sh'] });
  assert.deepEqual(await readFile(join(releaseClient, 'license.txt')), await read('LICENSE'));
  assert.deepEqual(await readdir(join(releaseClient, 'runtime')), [release.runtimeVersion]);
  assert.deepEqual((await readdir(join(releaseClient, 'assets'))).sort(), [release.fingerprint, 'blobs', 'current.json'].sort());
  assert.equal(release.runtimeVersion, manifest.runtimeVersion);
  assert.equal(release.fingerprint, manifest.fingerprint);
  assert.notEqual(release.releaseId, built.releaseId);
  for (const [root, file, releaseId] of [[out, 'server.js', built.releaseId], [release.directory, 'worker.js', release.releaseId]]) {
    const env = JSON.parse(await readFile(join(root, 'client/environment.json')));
    assert.deepEqual(env, { multiplayer: 'local', url: null, protocol: 4, releaseId });
    const html = await readFile(join(root, 'client/index.html'), 'utf8');
    assert.equal(html.match(/<html data-release-id="([^"]+)"/)?.[1], releaseId);
    const { default: api } = await import(pathToFileURL(join(root, file)));
    const health = await (await api.fetch(new Request('https://example.test/api/health'))).json();
    assert.equal(health.protocol, env.protocol);
    assert.equal(health.releaseId, releaseId);
    const other = releaseId === built.releaseId ? release.releaseId : built.releaseId;
    const stale = await api.fetch(new Request('https://example.test/api/room', { headers: { 'X-Circle-Release': other } }));
    assert.equal(stale.status, 409);
  }
  assert.equal(JSON.parse(await readFile(join(releaseClient, 'release.json'))).releaseId, release.releaseId);
  await assert.rejects(buildFreeRelease(release.directory), /全新空目錄/);
  const retired = spawnSync(process.execPath, ['scripts/build-cloudflare.js', '--output', join(out, 'retired'), '--previous', built.client], { encoding: 'utf8' });
  assert.notEqual(retired.status, 0);
  assert.match(retired.stderr, /Unknown option.*previous/);
  const releaseIndex = await readFile(join(releaseClient, 'index.html'), 'utf8');
  assert.doesNotMatch(releaseIndex, /<meta\b[^>]*\bnoindex\b/i);
  assert.match(releaseIndex, /<link rel="canonical" href="https:\/\/circle\.hiyaowl\.com\/">/);
  const releaseNotes = await readFile(join(releaseClient, 'data-notes.html'), 'utf8');
  assert.match(releaseNotes, /<meta name="robots" content="noindex,nofollow">/);
  const published = await readdir(releaseClient);
  for (const removed of ['source-code.tar.gz', 'source-data', 'source-build.txt']) assert.ok(!published.includes(removed), removed);
  assert.equal(release.sourceArchiveSha256, undefined);
});

test('單人生存：第三次失誤就結算，題數不顯示上限；分數不打折、也沒有提示', async () => {
  const { game, tick } = solo({ challenge: 'landmark', pool: 'popular', count: SURVIVAL });
  assert.equal(game.record.questions.length, 50); assert.equal(game.view().question.count, null); assert.equal(game.view().lives, 3);
  // Questions 1 and 2: hits at full score; questions 3 to 5: misses (one skipped).
  let q = game.current, point = catalog.byId.get(q.regionId).point;
  assert.equal(game.hint, undefined); assert.equal('hintable' in game.view().question, false);
  game.draft(square(point)); tick(); await game.submit(q.id);
  assert.equal(game.current.result.score, prepareLandmarkScorer(point)(square(point)).score);
  game.next(q.id);
  q = game.current; point = catalog.byId.get(q.regionId).point; game.draft(square(point)); await game.submit(q.id);
  assert.equal(game.current.result.hint, undefined); game.next(q.id);
  for (let i = 0; i < 3; i++) {
    q = game.current; point = catalog.byId.get(q.regionId).point;
    if (i === 1) await game.submit(q.id, true);
    else { game.draft(square([point[0] + 30000, point[1]])); await game.submit(q.id); }
    assert.equal(game.view().lives, 2 - i);
    game.next(q.id);
  }
  assert.equal(game.record.phase, 'results'); assert.equal(game.view().history.length, 5);
  assert.deepEqual(game.view().history.map(h => h.regionId), game.record.questions.slice(0, 5));
});
