import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { boxOf, closeUp, countiesIn, fetchOnce, gapLabel, islandCorner, islandWidth, leanFrom, leanFromLine, placeNames, showsIsland, townPacks, townsShow } from '../public/closeup.js';
import { GameMap } from '../public/map.js';

const ISLAND = [150000, 2420000, 350000, 2797000], phone = [268, 187], ring = (x, y, r) => Array.from({ length: 24 }, (_, i) => [x + r * Math.cos(i * Math.PI / 12), y + r * Math.sin(i * Math.PI / 12)]);
const place = ({ frame, scale }, [x, y]) => [(x - frame[0]) * scale, (frame[3] - y) * scale];
const pins = (at, km, turn = 0) => { const to = [at[0] + km * 1000 * Math.cos(turn), at[1] + km * 1000 * Math.sin(turn)]; return { points: [to], targetPoint: at, pins: [at, to] }; };
const SPOT = [245000, 2640000];

test('點得越近地圖拉得越近：兩支針分得開，但不會近到不知道在哪', () => {
  const apart = km => closeUp(pins(SPOT, km), phone, ISLAND).scale * km * 1000;
  for (const [km, least] of [[1.7, 18], [5.8, 60], [7.8, 80], [19, 110]]) assert.ok(apart(km) > least, `${km} km: ${apart(km)}`);
  const near = closeUp(pins(SPOT, .05), phone, ISLAND).frame, wide = closeUp(pins(SPOT, .05), [946, 700], ISLAND).frame;
  assert.ok(Math.abs(near[3] - near[1] - 14000) < 1, 'a perfect answer still shows 14 km'); assert.ok(wide[3] - wide[1] >= 27900, 'a large map is not zoomed to street level');
  const skipped = closeUp({ points: [], targetPoint: SPOT, pins: [SPOT] }, phone, ISLAND).frame; assert.ok(Math.abs(skipped[3] - skipped[1] - 30000) < 1, 'a skipped question looks wider');
  assert.ok(Math.abs(closeUp({ points: ring(...SPOT, 2400) }, phone, ISLAND).scale * 4800 - 64) < 1, 'a small circle keeps its surroundings');
  const town = [240000, 2635000, 252000, 2646000], village = closeUp({ target: [[ring(...SPOT, 400)]], points: [SPOT], pins: [SPOT] }, phone, town).frame;
  assert.ok(Math.abs(village[3] - village[1] - 2640) < 1, 'a village stays with its own town'); assert.deepEqual(closeUp({}, phone, ISLAND).frame, ISLAND);
});

test('每支針都看得到：上面留得下針頭，也不會躲在小台灣、郵戳或比例尺後面', () => {
  const covers = [[6, 6, 50, 87], [200, 0, 68, 68], [0, 150, 110, 37]];
  for (const size of [phone, [135, 135], [372, 244]]) for (const km of [.4, 3, 9, 30, 120]) for (let turn = 0; turn < 6.28; turn += .39) {
    const marks = pins(SPOT, km, turn), plain = closeUp(marks, size, ISLAND); for (const pin of marks.pins) { const [x, y] = place(plain, pin); assert.ok(x > 8 && x < size[0] - 8 && y > 39 && y < size[1] - 4, `${size} ${km} ${turn}: ${x},${y}`); }
    if (size !== phone) continue;
    const kept = closeUp(marks, size, ISLAND, { covers }), under = marks.pins.filter(pin => { const [x, y] = place(kept, pin); return covers.some(([a, b, w, h]) => x > a && x < a + w && y - 20 > b && y - 20 < b + h); });
    assert.ok(under.length < 2, 'never both'); assert.ok(kept.cost <= closeUp(marks, size, ISLAND, { covers: covers.slice(0, 1) }).cost + 4);
  }
});

test('針太近時各往外斜，針尖不動；放大後站直；線在針尖下方時不必讓', () => {
  assert.ok(leanFrom([0, 0], [1000, 0], .01) > .5, 'the left one leans left'); assert.ok(leanFrom([1000, 0], [0, 0], .01) < -.5); assert.equal(Math.abs(leanFrom([0, 0], [1000, 0], .05)), 0);
  assert.ok(leanFrom([5, 5], [5, 5], 1) > 0, 'the same spot opens like a V: the other takes the opposite lean');
  const beside = { hit: false, nearestPoint: [1500, 300] }, below = { hit: false, nearestPoint: [200, -1500] };
  assert.ok(leanFromLine(beside, [0, 0], .01) > .8); assert.equal(Math.abs(leanFromLine(below, [0, 0], .01)), 0); assert.equal(leanFromLine({ hit: true }, [0, 0], .01), 0);
});

test('地名：答案和你點的鄉鎮先寫，不壓到針、線、按鈕，也不互相重疊', () => {
  const box = (x, y, size = 10000) => [[x, y], [x + size, y], [x + size, y + size], [x, y + size]], towns = [];
  for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) towns.push({ id: `${i}${j}`, label: `鄉鎮${i}${j}`, geometry: [[box(i * 10000, j * 10000)]], bounds: [i * 10000, j * 10000, (i + 1) * 10000, (j + 1) * 10000] });
  const frame = [0, 0, 40000, 30000], scale = 360 / 40000, answer = [15000, 14000], own = [28000, 22000], covers = [[0, 0, 60, 100]];
  const names = placeNames(towns, frame, scale, { first: [{ town: towns[4], color: 'gold' }, { town: towns[8], color: 'red' }], most: 6, covers, pins: [answer, own], lines: [[answer, own]], near: answer });
  assert.equal(names.length, 6); assert.deepEqual(names.slice(0, 2).map(n => [n.text, n.color]), [['鄉鎮11', 'gold'], ['鄉鎮22', 'red']]);
  const boxes = names.map(n => ({ x: n.at[0] * scale, y: (frame[3] - n.at[1]) * scale, w: n.text.length * 6, h: 8 }));
  boxes.forEach((a, i) => { assert.ok(a.x + a.w < 360 && a.x - a.w > 0); assert.ok(!(a.x - a.w < 60 && a.y - a.h < 100), 'clear of the card'); for (const b of boxes.slice(i + 1)) assert.ok(Math.abs(a.x - b.x) > a.w + b.w || Math.abs(a.y - b.y) > a.h + b.h);
    for (const [px, py] of [answer, own]) assert.ok(!(Math.abs(px * scale - a.x) < a.w && (frame[3] - py) * scale - 42 < a.y + a.h && (frame[3] - py) * scale > a.y - a.h), 'clear of the pins'); });
  assert.deepEqual(placeNames(towns, frame, scale, { first: [{ town: null }], most: 0 }), []);
  assert.equal(gapLabel([answer, own], '15.3 km', scale / 4), null, 'a short line carries no words'); const label = gapLabel([answer, own], '15.3 km', scale); assert.ok(label.at[1] > (answer[1] + own[1]) / 2, 'above the line'); assert.equal(gapLabel(null, '1 km', 1), null);
});

test('小台灣只在看不出位置時出現；鄉鎮線只在夠近時畫；只拿看得到的縣市', () => {
  assert.equal(showsIsland([0, 0, 50000, 60000], ISLAND), true); assert.equal(showsIsland([0, 0, 200000, 200000], ISLAND), false); assert.equal(townsShow(1 / 60), 1); assert.equal(townsShow(1 / 400), 0);
  // An L around a square: the box of the L covers both.
  const counties = [{ id: 'L', geometry: [[[[0, 0], [30, 0], [30, 10], [10, 10], [10, 30], [0, 30]]]] }, { id: 'b', geometry: [[[[12, 12], [28, 12], [28, 28], [12, 28]]]] }];
  assert.deepEqual(countiesIn([20, 20, 32, 32], counties), ['b']); assert.deepEqual(countiesIn([2, 2, 6, 6], counties), ['L']); assert.deepEqual(countiesIn([8, 8, 14, 14], counties), ['L', 'b']); assert.deepEqual(countiesIn([40, 40, 50, 50], counties), []); assert.deepEqual(boxOf([[[[0, 0], [4, 8]]]], [[-1, 2]], [3, 20]), [-1, 0, 4, 20]);
});

test('鄉鎮線每個縣市只拿一次，失敗的下次再拿，只留最近幾個縣市', async () => {
  const asked = []; let broken = true;
  const towns = townPacks(async key => { asked.push(key); if (key === 'town-x' && broken) throw new Error('offline'); return [{ id: key }]; });
  await assert.rejects(towns(['1', 'x'])); broken = false; assert.deepEqual(await towns(['1', 'x']), [{ id: 'town-1' }, { id: 'town-x' }]); assert.deepEqual(asked, ['town-1', 'town-x', 'town-x']);
  for (let i = 2; i < 12; i++) await towns([String(i)]); assert.equal(towns.packs.size, 8);
});

test('考縣市和鄉鎮時，揭曉不寫出隔壁的名字：那可能是下一題', async () => {
  const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /function showTowns\(q, frame\) \{\r?\n  if \(state\.settings\.challenge !== 'landmark'/);
  assert.match(app, /if \(newQuestion\) \{\r?\n    map\.places = null;\r?\n    placesRun\+\+;/);
});

test('成績圖只查要寫名字的鄉鎮，寫出來的位置和全部都查時一樣', () => {
  const looked = new Map(), towns = [];
  for (let i = 0; i < 6; i++) {
    for (let j = 0; j < 5; j++) {
      const id = `${i}-${j}`, x = i * 8000, y = j * 8000;
      const geometry = [[[[x, y], [x + 8000, y], [x + 8000, y + 8000], [x, y + 8000]]]];
      towns.push({
        id,
        label: '鄉鎮名',
        bounds: [x, y, x + 8000, y + 8000],
        get geometry() {
          looked.set(id, (looked.get(id) || 0) + 1);
          return geometry;
        }
      });
    }
  }
  const frame = [0, 0, 48000, 40000], scale = 372 / 48000, answer = [20000, 20000], own = [30000, 26000];
  const options = { first: [{ town: towns[12], color: 'gold' }, { town: towns[18], color: 'red' }], pins: [answer, own], lines: [[answer, own]], near: answer };
  const few = placeNames(towns, frame, scale, { ...options, most: 0 });
  assert.equal(few.length, 2);
  assert.deepEqual([...looked.keys()].sort(), [towns[12].id, towns[18].id].sort(), 'the other 28 towns are left alone');
  const all = placeNames(towns, frame, scale, { ...options, most: 8 });
  assert.equal(looked.size, 30);
  assert.equal(all.length, 8);
  assert.deepEqual(few, all.slice(0, 2));
});

test('小台灣的位置：郵戳佔住角落時移到旁邊並縮小，之後用縮小後的大小判斷會不會碰到別的東西', () => {
  const corner = [10, 10], stamp = [10, 10, 84, 84];
  assert.deepEqual(islandCorner(ISLAND, { corner, height: 100, floor: 260 }), [10, 10, 100]);
  assert.deepEqual(islandCorner(ISLAND, { corner, height: 100, stamp, floor: 260 }), [102, 10, 78]);
  assert.deepEqual(islandCorner(ISLAND, { corner, height: 100, above: [[10, 10, 200, 30]], floor: 260 }), [10, 48, 100]);
  // Clear of the smaller island: 100 high it would reach down to the scale bar, 78 high it does not.
  const scaleBar = [12, 100, 134, 50];
  assert.deepEqual(islandCorner(ISLAND, { corner, height: 100, stamp, below: scaleBar, floor: 260 }), [102, 10, 78]);
  // Clear of it sideways as well: at full size it would reach the button.
  const full = 102 + islandWidth(ISLAND, 100), small = 102 + islandWidth(ISLAND, 78);
  const button = [(full + small) / 2 + 6, 10, 60, 40];
  assert.deepEqual(islandCorner(ISLAND, { corner, height: 100, stamp, above: [button], floor: 260 }), [102, 10, 78]);
  assert.equal(islandCorner(ISLAND, { corner, height: 100, below: [12, 80, 134, 50], floor: 260 }), null, 'no room above the scale bar');
  assert.equal(islandCorner(ISLAND, { corner, height: 50, floor: 125 }), null, 'too small to read');
});

test('結算地圖的資料：成功才記下，失敗的下次再抓；還在抓的不重複抓', async () => {
  const store = { done: new Set(), pending: new Map(), version: 0 }, got = [];
  let calls = 0, online = false;
  const ask = () => fetchOnce(store, 'town-1', async () => {
    calls++;
    if (!online) throw new Error('offline');
    return '鄉鎮';
  }, value => got.push(value));
  const settled = () => Promise.all(store.pending.values());
  ask();
  ask();
  await settled();
  assert.equal(calls, 1, 'one download at a time');
  assert.deepEqual([store.done.size, store.pending.size, store.version, got.length], [0, 0, 0, 0]);
  online = true;
  ask();
  await settled();
  assert.deepEqual([calls, store.done.has('town-1'), store.version, got], [2, true, 1, ['鄉鎮']]);
  ask();
  assert.equal(calls, 2, 'what is here is not fetched again');
});

test('頁面放在地圖上的東西不會蓋掉地圖自己的方法：設定遮擋框後，仍判斷得出底圖有沒有蓋滿畫面', async () => {
  const map = Object.assign(Object.create(GameMap.prototype), { width: 360, height: 540, view: { x: 0, y: 0, scale: .01 } });
  map.uiCovers = [[10, 10, 84, 84]];
  map.islandSpot = [102, 10, 78];
  assert.equal(map.covers({ x: 0, y: 0, scale: .01 }), true, 'the same view');
  assert.equal(map.covers({ x: 30000, y: 0, scale: .01 }), false, 'a base drawn for somewhere else');
  assert.equal(map.covers({ x: 0, y: 0, scale: .05 }), false, 'a base drawn for a closer look');

  const methods = new Set(Object.getOwnPropertyNames(GameMap.prototype));
  const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const source = await readFile(new URL('../public/map.js', import.meta.url), 'utf8');
  const assigned = [...app.matchAll(/\bmap\.(\w+)\s*=(?!=)/g), ...source.matchAll(/\bthis\.(\w+)\s*=(?!=)/g)].map(match => match[1]);
  assert.ok(assigned.includes('uiCovers'));
  assert.deepEqual(assigned.filter(name => methods.has(name)), []);
});

test('手機揭曉的簡單底圖只留到揭曉結束：換題、離開和重新載入細圖時都清掉', async () => {
  const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const source = app.slice(app.indexOf('function endPlainLook() {'));
  const body = source.slice(0, source.search(/\r?\n\}/) + 2).trimEnd().replace(/\}?$/, '}');
  const end = map => new Function('map', `${body}\nendPlainLook();`)(map);
  const map = { clues: { plain: true, generation: 3 } };
  end(map);
  assert.deepEqual(map.clues, { plain: false, generation: 4 });
  end(map);
  assert.equal(map.clues.generation, 4, 'nothing to redraw the second time');
  end(null);
  assert.match(app, /if \(!reveal\) endPlainLook\(\);/);
  assert.match(app, /map\?\.suspend\(\);\r?\n    endPlainLook\(\);/);
});
