import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { compressedBytes, SoloAssets } from '../public/solo-assets.js';
import { GameMap, lineFade } from '../public/map.js';

test('換題時地圖換大小：重畫的那一刻才改畫布，中間不會出現空白；同一格就畫完', () => {
  const painted = [], canvas = { width: 720, height: 420, getBoundingClientRect: () => ({ width: 360, height: 540 }) };
  const map = Object.assign(Object.create(GameMap.prototype), { canvas, width: 360, height: 210, dpr: 2, extent: [0, 0, 100, 100], view: { x: 50, y: 50, scale: 2 }, stepGlide() {}, paintBase() { painted.push([canvas.width, canvas.height]); throw new Error('stop'); } });
  const saved = [globalThis.requestAnimationFrame, globalThis.cancelAnimationFrame, globalThis.devicePixelRatio]; let cancelled = 0;
  globalThis.requestAnimationFrame = () => 7; globalThis.cancelAnimationFrame = id => { assert.equal(id, 7); cancelled++; }; globalThis.devicePixelRatio = 2;
  try {
    const corner = map.world([0, 0]); map.resize(true);
    assert.deepEqual([canvas.width, canvas.height], [720, 420], 'the old picture stays until the new one is drawn');
    assert.equal(map.view.scale, 2); assert.deepEqual(map.world([0, 0]), corner, 'a still map keeps its place');
    assert.throws(() => map.flush(), /stop/); assert.deepEqual(painted, [[720, 1080]]); assert.equal(cancelled, 1);
    map.flush(); assert.equal(painted.length, 1, 'nothing waiting, nothing drawn');
  } finally { [globalThis.requestAnimationFrame, globalThis.cancelAnimationFrame, globalThis.devicePixelRatio] = saved; }
});
import { drawClueTiles } from '../public/clue-tiles.js';
import { INK } from '../public/theme.js';

const rectangle = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
const countyA = [[rectangle(0, 0, 10, 10), rectangle(3, 3, 4, 4)]], countyB = [[rectangle(10, 0, 20, 10)]];
const townA = [[rectangle(0, 0, 5, 10)]], townB = [[rectangle(5, 0, 10, 10)]];

function fixture(t, failedKey = '', beforeResponse = async () => {}) {
  const answerPacks = {}, bytesByUrl = new Map(), requests = [];
  for (const [key, records] of Object.entries({ county: [{ id: 'a', geometry: countyA }, { id: 'b', geometry: countyB }], 'town-a': [{ geometry: townA }, { geometry: townB }], 'town-b': [{ geometry: countyB }] })) {
    const decoded = Buffer.from(JSON.stringify(records)), bytes = gzipSync(decoded), url = `/assets/${key}.bin`;
    answerPacks[key] = { url, sha256: createHash('sha256').update(bytes).digest('hex'), decodedBytes: decoded.length };
    bytesByUrl.set(url, bytes);
  }
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(url);
    await beforeResponse(url);
    if (url === `/assets/${failedKey}.bin`) { failedKey = ''; return new Response('', { status: 503 }); }
    assert.ok(bytesByUrl.has(url), 'Only existing county/town static packs are requested');
    return new Response(bytesByUrl.get(url));
  });
  return { assets: new SoloAssets({ answerPacks }), requests };
}

test('景點邊界：兩種難度共用相同邊界，只載入所需縣市與鄉鎮包', async t => {
  const { assets, requests } = fixture(t);
  const mainland = await assets.landmarkBoundaries({ scope: 'mainland', difficulty: 'hard' });
  assert.deepEqual(mainland, { scopeOutline: [], internalBoundaries: [...countyA, ...countyB] });
  assert.equal(mainland, await assets.landmarkBoundaries({ scope: 'mainland', difficulty: 'easy' }));
  assert.equal(mainland.internalBoundaries, await assets.countyBoundaries());
  assert.deepEqual(requests, ['/assets/county.bin']);
  const hard = await assets.landmarkBoundaries({ scope: 'county', county: 'a', difficulty: 'hard' });
  assert.deepEqual(hard, { scopeOutline: countyA, internalBoundaries: [...townA, ...townB] });
  const [easy, again] = await Promise.all(Array.from({ length: 2 }, () => assets.landmarkBoundaries({ scope: 'county', county: 'a', difficulty: 'easy' })));
  assert.equal(easy, again);
  assert.equal(easy, hard);
  assert.deepEqual(requests, ['/assets/county.bin', '/assets/town-a.bin']);
  assert.deepEqual((await assets.landmarkBoundaries({ scope: 'county', county: 'b', difficulty: 'hard' })).scopeOutline, countyB);
});

test('景點邊界：失敗後可重試，縣市與難度快取互不污染', async t => {
  const { assets, requests } = fixture(t, 'town-a');
  const settings = { scope: 'county', county: 'a', difficulty: 'easy' };
  await assert.rejects(assets.landmarkBoundaries(settings), /載入失敗/);
  const hard = await assets.landmarkBoundaries({ ...settings, difficulty: 'hard' });
  assert.deepEqual(hard.internalBoundaries, [...townA, ...townB]);
  assert.equal(await assets.landmarkBoundaries(settings), hard);
  assert.deepEqual(requests, ['/assets/county.bin', '/assets/town-a.bin', '/assets/town-a.bin']);
  await assert.rejects(assets.landmarkBoundaries({ ...settings, county: 'unknown' }), error => /邊界載入失敗/.test(error.message) && /所選縣市邊界/.test(error.cause.message));
  delete assets.manifest.answerPacks['town-b'];
  await assert.rejects(assets.landmarkBoundaries({ ...settings, county: 'b' }), error => /邊界載入失敗/.test(error.message) && /範圍邊界資料不完整/.test(error.cause.message));
});

test('景點邊界：切換縣市只保留最近一份鄉鎮細節，仍共用縣市外框', async t => {
  const { assets, requests } = fixture(t), settings = { scope: 'county', county: 'a', difficulty: 'easy' };
  const [original, next] = await Promise.all([assets.landmarkBoundaries(settings), assets.landmarkBoundaries({ ...settings, county: 'b', difficulty: 'hard' })]);
  assert.deepEqual(next.internalBoundaries, countyB);
  const reloaded = await assets.landmarkBoundaries(settings);
  assert.equal(reloaded.scopeOutline, original.scopeOutline);
  assert.deepEqual(reloaded.internalBoundaries, original.internalBoundaries);
  assert.deepEqual(requests, ['/assets/county.bin', '/assets/town-a.bin', '/assets/town-b.bin', '/assets/town-a.bin']);
});

test('景點邊界：過期縣市請求失敗不會清除後來載入的同縣快取', async t => {
  let rejectOld, markStarted, first = true;
  const started = new Promise(resolve => { markStarted = resolve; });
  const oldRequest = new Promise((resolve, reject) => { rejectOld = reject; });
  const { assets, requests } = fixture(t, '', async url => {
    if (url === '/assets/town-a.bin' && first) { first = false; markStarted(); await oldRequest; }
  });
  const settings = { scope: 'county', county: 'a', difficulty: 'easy' };
  const old = assert.rejects(assets.landmarkBoundaries(settings), /下載中斷/);
  await started;
  await assets.landmarkBoundaries({ ...settings, county: 'b', difficulty: 'hard' });
  const latest = await assets.landmarkBoundaries({ ...settings, difficulty: 'hard' });
  rejectOld(new Error('old request failed')); await old;
  assert.equal(await assets.landmarkBoundaries(settings), latest);
  assert.deepEqual(latest.internalBoundaries, [...townA, ...townB]);
  assert.deepEqual(requests, ['/assets/county.bin', '/assets/town-a.bin', '/assets/town-b.bin', '/assets/town-a.bin']);
  assert.equal(assets.boundaryPacks.has('town-b'), false);
  assert.equal(assets.landmarkViews.has('b'), false);
});

test('地圖載入錯誤：保留雜湊與大小校驗，簡短訊息附原始原因', async t => {
  const decoded = Buffer.from('map'), bytes = gzipSync(decoded);
  const asset = { url: '/assets/map.bin', sha256: createHash('sha256').update(bytes).digest('hex'), decodedBytes: decoded.length };
  t.mock.method(globalThis, 'fetch', async () => new Response(bytes));
  await assert.rejects(compressedBytes({ ...asset, sha256: 'invalid' }), error => error.message === '地圖資料有誤，請重新載入' && /雜湊/.test(error.cause.message));
  await assert.rejects(compressedBytes({ ...asset, decodedBytes: 0 }), error => error.message === '地圖資料有誤，請重新載入' && /大小/.test(error.cause.message));
  assert.deepEqual(new Uint8Array(await compressedBytes(asset)), new Uint8Array(decoded));
});

test('範圍背景：保留洞邊界、重用背景，切換難度樣式／縣市／資料會重繪', () => {
  const context = {
    fills: 0, strokes: [], styles: [], path: [],
    // Each repaint of the cached base starts by clearing it (the sea and grid are drawn live).
    setTransform() {}, clearRect() { this.fills++; }, fillRect() {}, fill() {}, save() {}, restore() {}, translate() {},
    beginPath() { this.path = []; }, moveTo(x, y) { this.path.push(['M', x, y]); }, lineTo() {}, closePath() {},
    stroke() { this.strokes.push(this.path.slice()); this.styles.push([this.strokeStyle, this.lineWidth]); }
  };
  const map = Object.assign(Object.create(GameMap.prototype), {
    view: { x: 10, y: 5, scale: 1 }, dpr: 1, width: 100, height: 100, canvas: { width: 100, height: 100 },
    background: { width: 0, height: 0, getContext: () => context },
    data: { bounds: [0, 0, 20, 10], land: [...countyA, ...countyB] }, scopeOutline: countyA, internalBoundaries: [...townA, ...townB]
  });
  map.paintBase();
  assert.deepEqual(context.strokes.at(-1), [['M', 0, 0], ['M', 3, 3]], 'Scope outline includes the county hole');
  const subtle = [[INK.internalHard, 1.1], [INK.coast, 1], [INK.scopeHard, 1.6]];
  assert.deepEqual(context.styles.slice(-3), subtle, 'Hard keeps the original boundary styles');
  const beforeDifficulty = context.fills;
  map.cluesVisible = true; map.paintBase();
  assert.equal(context.fills, beforeDifficulty + 1, 'Easy invalidates the cached background');
  assert.deepEqual(context.styles.slice(-3), [[INK.internalEasy, 1.4], [INK.coast, 1], [INK.scopeEasy, 1.8]], 'Easy emphasizes internal boundaries and the thicker scope outline');
  map.cluesVisible = false; map.paintBase();
  assert.equal(context.fills, beforeDifficulty + 2, 'Hard invalidates the cached Easy background');
  assert.deepEqual(context.styles.slice(-3), subtle, 'Switching back to Hard restores the original styles');
  const count = context.fills;
  map.points = rectangle(1, 1, 2, 2); map.paintBase();
  assert.equal(context.fills, count, 'Drawing reuses the background');
  map.internalBoundaries = []; map.paintBase();
  assert.equal(context.fills, count + 1, 'A boundary change invalidates the background at the same camera position');
  map.scopeOutline = countyB; map.paintBase();
  assert.deepEqual(context.strokes.at(-1), [['M', 10, 0]]);
  map.data = { ...map.data, land: countyB }; map.paintBase();
  assert.equal(context.fills, count + 3, 'A new dataset invalidates the background');
});

test('底圖分遠近：全島只留長河與大水域，拉近才有公路與小溪，線條逐步變清楚', t => {
  const drawn = []; globalThis.Path2D = class { moveTo(x) { drawn.push(x); } lineTo() {} closePath() {} }; t.after(() => { delete globalThis.Path2D; });
  const feature = (id, kind, tier, length) => ({ kind, tier, bounds: [id, 0, id + length, 0], paths: [[[id, 0], [id + length, 0]]] });
  const features = [feature(1, 'river', 0, 40000), feature(2, 'river', 0, 8000), feature(3, 'road', 0, 60000), feature(4, 'water', 2, 5000), feature(5, 'water', 2, 600), feature(6, 'road', 1, 9000), feature(7, 'river', 2, 900)];
  const map = Object.assign(Object.create(GameMap.prototype), { clues: { generation: 1, features } });
  const at = detail => { drawn.length = 0; map.vectorPaths = null; map.cluePaths(detail); return drawn.slice().sort(); };
  assert.deepEqual(at(0), [1, 4], 'far: no roads, no short rivers, no ponds');
  assert.deepEqual(at(1), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(at(2), [1, 2, 3, 4, 5, 6, 7], 'close up nothing is left out');
  const steps = [200, 160, 110, 60, 35, 10].map(lineFade);
  assert.ok(steps.every((v, i) => v > 0 && v <= .85 && (!i || v >= steps[i - 1])), 'lines get clearer with every step of zoom');
});

test('底圖分遠近：淡化層蓋在地形上、線條下，而且只蓋一次', () => {
  const order = [], bitmap = name => ({ bitmap: { name } }), layer = (url, level) => ({ span: 10, level: { dpr: 1, ...level }, size: 10, gutter: 0, tiles: [{ x: 0, y: 0, url }] });
  const context = { save() {}, restore() {}, translate() {}, scale() {}, drawImage(image) { order.push(`${image.name}@${this.globalAlpha}`); } };
  drawClueTiles(context, { ...layer('lines'), terrain: layer('relief'), images: new Map([['lines', bitmap('lines')], ['relief', bitmap('relief')]]) }, [0, 0, 10, 10], { alpha: .5, overTerrain: () => order.push('wash') });
  assert.deepEqual(order, ['relief@1', 'wash', 'lines@0.5']);
});
