import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadCatalog } from '../server/catalog.js';
import { FOOTPRINT_KEY } from '../public/footprints.js';
import { pageCode } from './source.js';
import { mockPath2D } from './canvas.js';

const catalog = loadCatalog(), data = catalog.publicData();
const townsIn = county => data.regions.filter(r => r.level === 'town' && r.county === county);
const TAINAN = '67000', CHIAYI = '10020';

globalThis.devicePixelRatio = 2;
globalThis.requestAnimationFrame = run => {
  globalThis.drawing = run;
  return 1;
};
globalThis.cancelAnimationFrame = () => { globalThis.drawing = null; };
let watched = 0;
globalThis.ResizeObserver = class {
  observe() { watched++; }
  disconnect() { watched = 0; }
};
const { FootprintMap } = await import('../public/footprint-map.js');
const { FootprintPage, footprintRow } = await import('../public/footprint-page.js');

function canvas() {
  const words = [];
  const context = new Proxy({}, {
    get: (target, key) => key in target ? target[key] : (...args) => { if (key === 'fillText') words.push(args[0]); },
    set: (target, key, value) => Reflect.set(target, key, value)
  });
  const listeners = {};
  return {
    words, listeners, width: 0, height: 0,
    getContext: () => context,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 600 }),
    addEventListener: (type, run) => { listeners[type] = run; }
  };
}

const settle = async () => {
  await new Promise(done => setTimeout(done, 5));
  const run = globalThis.drawing;
  globalThis.drawing = null;
  run?.();
};

function setUp(prints, { fails = [] } = {}) {
  const asked = [], picked = [], paper = canvas();
  const outline = async key => {
    asked.push(key);
    if (fails.includes(key)) throw new Error('offline');
    const wanted = key === 'county' ? data.regions.filter(r => r.level === 'county') : townsIn(key.slice(5));
    return wanted.map(({ id }) => ({ id, geometry: catalog.byId.get(id).geometry }));
  };
  const map = new FootprintMap(paper, data, { outline, onPick: place => picked.push(place) });
  map.open(prints);
  return { map, asked, picked, paper };
}

test('足跡地圖：只下載去過的縣市，點開哪個縣市才拿哪個', async t => {
  mockPath2D(t);
  const none = setUp({});
  await settle();
  assert.deepEqual(none.asked, ['county']);
  const [first, second] = townsIn(TAINAN);
  const some = setUp({ [first.id]: { tap: 100 }, [second.id]: { circle: 60 }, [CHIAYI]: { tap: 100 } });
  await settle();
  assert.deepEqual(some.asked, ['county', `town-${TAINAN}`], 'a county that was right as a whole needs no towns');
  some.map.show(CHIAYI);
  some.map.show(null);
  some.map.show(CHIAYI);
  assert.deepEqual(some.asked, ['county', `town-${TAINAN}`, `town-${CHIAYI}`], 'and each only once');
});

test('足跡地圖：只寫去過的鄉鎮；沒去過的名字哪裡都不出現', async t => {
  mockPath2D(t);
  const towns = townsIn(TAINAN), been = towns.slice(3, 6);
  const { map, paper } = setUp(Object.fromEntries(been.map(t => [t.id, { tap: 100 }])));
  await settle();
  assert.deepEqual(paper.words, [], 'the whole island has no names');
  map.glide = null;
  map.show(TAINAN);
  map.glide = null;
  map.view = map.viewFor(TAINAN);
  map.draw();
  assert.ok(paper.words.length > 0);
  for (const word of paper.words) assert.ok(been.some(t => t.label === word), word);
});

test('足跡地圖：點縣市、點鄉鎮、點海面', async t => {
  mockPath2D(t);
  const { map, picked, paper } = setUp({ [townsIn(TAINAN)[0].id]: { tap: 100 } });
  await settle();
  const press = ([x, y]) => paper.listeners.click({
    clientX: 200 + (x - map.view.x) * map.view.scale, clientY: 300 - (y - map.view.y) * map.view.scale
  });
  const middle = id => {
    const [x0, y0, x1, y1] = data.regions.find(r => r.id === id).bounds;
    return [(x0 + x1) / 2, (y0 + y1) / 2];
  };
  press(middle(TAINAN));
  assert.deepEqual(picked.pop(), { county: TAINAN, town: null });
  map.show(TAINAN);
  map.glide = null;
  map.view = map.viewFor(TAINAN);
  press(middle(TAINAN));
  const { county, town } = picked.pop();
  assert.equal(county, TAINAN);
  assert.ok(townsIn(TAINAN).some(t => t.id === town));
  press([data.playBounds[0] + 10, data.playBounds[1] + 10]);
  assert.equal(picked.pop(), null);
});

test('足跡地圖：載入失敗照樣開得起來，再點一次會重試；關掉就放掉圖資與畫布', async t => {
  mockPath2D(t);
  const [town] = townsIn(TAINAN);
  const broken = setUp({ [town.id]: { tap: 100 } }, { fails: ['county', `town-${TAINAN}`] });
  await settle();
  assert.doesNotThrow(() => broken.map.draw());
  broken.map.show(TAINAN);
  assert.equal(broken.asked.filter(key => key === `town-${TAINAN}`).length, 2);

  const { map, paper } = setUp({ [town.id]: { tap: 100 } });
  await settle();
  assert.ok(map.counties.length && map.towns.size && paper.width);
  map.close();
  assert.deepEqual([map.counties.length, map.towns.size, paper.width, paper.height, watched], [0, 0, 0, 0, 0]);
  // What was still on its way when the page closed is not kept.
  const late = setUp({ [town.id]: { tap: 100 } });
  late.map.close();
  await settle();
  assert.equal(late.map.counties.length, 0);
});

test('足跡的兩個類別：沒有欄位和自己的方法同名', async () => {
  for (const [Class, name] of [[FootprintMap, 'footprint-map.js'], [FootprintPage, 'footprint-page.js']]) {
    const source = await readFile(new URL(`../public/${name}`, import.meta.url), 'utf8');
    const fields = [...source.matchAll(/\bthis\.(\w+)\s*(?:\|\||&&|\?\?)?=(?!=)/g)].map(match => match[1]);
    const methods = Object.getOwnPropertyNames(Class.prototype);
    assert.ok(fields.length > 3 && methods.length > 5, name);
    assert.deepEqual(fields.filter(field => methods.includes(field)), [], name);
  }
});

test('首頁足跡行：0 筆和很多筆長得一樣，只差數字；數字來自這台裝置', () => {
  const shape = html => html.replace(/\d+(\.\d+)?/g, '#');
  const stored = places => ({ getItem: key => key === FOOTPRINT_KEY ? JSON.stringify({ v: 1, places }) : null, setItem() {} });
  const kept = globalThis.localStorage;
  const row = storage => {
    Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
    return footprintRow(data.regions);
  };
  try {
    const none = row(stored({})), all = row(stored(Object.fromEntries(data.regions.filter(r => r.level === 'town').map(r => [r.id, { tap: 100 }]))));
    assert.equal(shape(none), shape(all));
    assert.match(none, /data-fill="0"/);
    assert.match(all, /data-fill="1"/);
    assert.match(all, /349<small>／349/);
    assert.equal(row(null), none, 'blocked storage looks like no footprints');
    // A tour of the 19 counties and nothing else: not a zero.
    const counties = data.regions.filter(r => r.level === 'county'), tour = row(stored(Object.fromEntries(counties.map(r => [r.id, { tap: 100 }]))));
    assert.match(tour, /19<small>／19 縣市<\/small>/);
    assert.match(tour, /data-fill="1"/);
    assert.match(tour, /aria-label="足跡，去過 19／19 個縣市"/);
    assert.match(row(stored({ [counties[0].id]: { circle: 60 } })), /<span>1<small>／19 縣市<\/small>/);
  } finally {
    Object.defineProperty(globalThis, 'localStorage', { value: kept, configurable: true, writable: true });
  }
});

test('足跡接上遊戲：每題揭曉記一次，單人與多人都記；作廢的不記；開頁先帶入舊紀錄', () => {
  const app = pageCode();
  assert.match(app, /if \(scored && mine\) leaveFootprint\(q, mine\);/);
  assert.match(app, /if \(printed === q\.id \|\| q\.voided\) return;/);
  assert.match(app, /state\.local \? solo\.current\.regionId : socket\.details\?\.questions\[q\.number - 1\]/);
  assert.match(app, /localAssets\.catalog\(\); startFootprints\(defaultData\.regions\);/);
  assert.ok(app.indexOf('let footprints = null;') < app.indexOf('setTheme(INK.theme, false);'), 'the first theme call reads it');
});
