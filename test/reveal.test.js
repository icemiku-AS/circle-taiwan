import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { GameMap } from '../public/map.js';
import { pageCode } from './source.js';

const island = [0, 0, 1000, 1000];
// A GameMap without a canvas, on a clock of our own.
async function withClock(run, reduced = false) {
  const clock = { at: 0 }, time = globalThis.performance.now, media = globalThis.matchMedia;
  globalThis.performance.now = () => clock.at; globalThis.matchMedia = () => ({ matches: reduced });
  const make = (more = {}) => Object.assign(Object.create(GameMap.prototype), { width: 360, height: 540, dpr: 1, data: { bounds: island, playBounds: [-5000, -5000, 6000, 6000] }, extent: island, pointers: new Map(), points: [], input: 'pin', editable: true, mode: 'draw',
    canvas: { getBoundingClientRect: () => ({ left: 0, top: 0 }), focus() {}, setPointerCapture() {} }, render() {}, onChange() {} }, more);
  const step = (map, until = 5000) => { const seen = []; while (map.glideTo && clock.at < until) { clock.at += 16; map.stepGlide(); seen.push({ at: clock.at, view: { ...map.view } }); } return seen; };
  try { await run({ clock, make, step }); } finally { globalThis.performance.now = time; if (media) globalThis.matchMedia = media; else delete globalThis.matchMedia; }
}

test('揭曉的移動：馬上起步、輕輕停下；自己的圖針沿直線滑過畫面，不會跑出去；停在剛好的位置', () => withClock(({ make, step }) => {
  for (const zoomed of [1, 6, 30]) {
    const map = make(), pin = [620, 480]; map.view = map.viewFor(island); map.view = { x: pin[0] - 30 / map.view.scale / zoomed, y: pin[1] + 60 / map.view.scale / zoomed, scale: map.view.scale * zoomed };
    const from = map.screen(pin), start = map.view.scale, ms = map.glide([300, 350, 640, 520], pin), goal = map.viewFor([300, 350, 640, 520]), to = map.screen(pin, goal), seen = step(map);
    assert.ok(ms >= 540 && ms <= 860, `unhurried but short: ${ms}`); assert.deepEqual(map.view, goal, 'lands exactly'); assert.equal(map.glideTo, null);
    assert.ok(Math.abs(Math.log(seen[2].view.scale / start)) > Math.abs(Math.log(goal.scale / start)) * .02, 'moves within three frames');
    let last = from; for (const { view } of seen) {
      const at = map.screen(pin, view), share = (at[1] - from[1]) / (to[1] - from[1]); assert.ok(Math.abs(at[0] - (from[0] + (to[0] - from[0]) * share)) < .01, 'a straight line');
      assert.ok(Math.hypot(at[0] - last[0], at[1] - last[1]) < 30, 'no jump'); last = at;
    }
  }
}));

test('滑動途中的底圖永遠不是放大的舊圖，最後一張就是停下來的那張', () => withClock(({ clock, make }) => {
  for (const [from, to] of [[island, [400, 400, 520, 520]], [[400, 400, 520, 520], island]]) {
    const map = make(), drawn = []; map.view = map.viewFor(from); map.baseView = { ...map.view }; map.glide(to);
    while (map.glideTo) { clock.at += 16; map.stepGlide(); const ahead = map.baseAhead(); if (ahead !== map.view && (map.view.scale > map.baseView.scale * 1.001 || ahead.scale === map.glideTo?.to.scale)) { if (map.baseView.scale !== ahead.scale) drawn.push(map.baseView = { ...ahead }); } else if (map.view.scale < map.baseView.scale / 1.4) map.baseView = { ...map.view };
      assert.ok(map.view.scale / map.baseView.scale < 1.13, 'sharp all the way'); }
    assert.equal(map.baseView.scale, map.viewFor(to).scale); assert.ok(drawn.length < 14, `${drawn.length} drawings`);
  }
}));

test('揭曉的順序：地圖快到了才出現答案，接著從自己的點畫線，全部畫完郵戳才蓋；沒有差距就更快', () => withClock(({ clock, make }) => {
  const map = make({ reveal: { untold: true, players: [] } }); map.view = map.viewFor(island);
  assert.equal(map.told('answer', 280), 0, 'nothing is given away before the map sets off'); map.reveal.untold = false;
  const ms = map.glide([400, 400, 520, 520]), end = map.tell(ms, true), at = t => { clock.at = t; return [map.told('answer', 230), map.told('line', 330)]; };
  assert.deepEqual(at(ms * .5), [0, 0]); assert.deepEqual(at(ms * .58 + 230), [1, 0]); assert.deepEqual(at(end), [1, 1]); assert.ok(end < 1100, `over in about a second: ${end}`);
  assert.ok(map.tell(ms, false) < end - 250); map.story = null; assert.equal(map.told('answer', 280), 1, 'no story, everything shows');
}));

test('減少動態效果：地圖一次到位，答案和郵戳都不用等', () => withClock(({ make }) => {
  const map = make({ reveal: { players: [] } }); map.view = map.viewFor(island); assert.equal(map.glide([400, 400, 520, 520]), 0); assert.deepEqual(map.view, map.viewFor([400, 400, 520, 520])); assert.equal(map.tell(0, true), 0); assert.equal(map.told('line', 330), 1);
}, true));

test('面板蓋上來時：地圖只移到看得見為止，不縮放；本來就看得見就不動；換題還在滑動時以終點為準', () => withClock(({ clock, make, step }) => {
  const map = make({ insets: () => [30, 56, 260, 0] }); map.view = map.viewFor(island); const { scale } = map.view, home = { ...map.view };
  assert.equal(map.bring([[500, 500]]), true); assert.equal(map.glideTo, null); assert.deepEqual(map.view, home, 'already clear of everything');
  const low = [500, map.world([0, 400])[1]]; assert.equal(map.bring([low]), true); step(map); assert.equal(map.view.scale, scale); assert.equal(Math.round(map.screen(low)[1]), 540 - 260 - 26);
  assert.equal(map.bring([[0, 0], [1000, 1000]].map(([x, y]) => [x * 3, y * 3])), false, 'too big to fit without zooming');
  // The next question draws the map back; an answer sent on the way still counts from where that ends, whatever covers it by then.
  map.insets = () => [0, 0, 0, 0]; map.view = { x: 500, y: 500, scale: scale * 4 }; map.fit(island, true); const goal = { ...map.glideTo.to }; clock.at += 200; map.stepGlide(); map.insets = () => [30, 56, 260, 0];
  assert.equal(map.bring([[500, 700]]), true); step(map, clock.at + 3000); assert.equal(map.view.scale, goal.scale, 'the zoom of the question, not of the moment');
}));

test('換題的地圖還在滑回去時：點一下照樣作答，點在當時看到的地方，地圖繼續到位；拖曳就停在手上', () => withClock(({ clock, make, step }) => {
  const at = (x, y) => ({ clientX: x, clientY: y, pointerId: 1, pointerType: 'touch', button: 0, preventDefault() {} });
  const map = make(); map.view = { x: 500, y: 500, scale: 2 }; map.fit(island, true); clock.at = 100; map.stepGlide();
  const seen = map.world([200, 300]); map.down(at(200, 300)); clock.at = 180; map.stepGlide(); map.up({ ...at(200, 300), type: 'pointerup' });
  assert.deepEqual(map.points, [seen]); step(map); assert.deepEqual(map.view, map.viewFor(island));
  const held = make(); held.view = { x: 500, y: 500, scale: 2 }; clock.at = 9000; held.fit(island, true); clock.at = 9100; held.stepGlide(); held.down(at(200, 300)); held.move(at(200, 280)); clearTimeout(held.settleTimer);
  assert.equal(held.glideTo, null); assert.deepEqual(held.points, []); assert.notDeepEqual(held.view, held.viewFor(island));
}));

test('放大鈕：短短滑過去，連按會累加；手勢和飛進縣市不受影響', () => withClock(({ clock, make, step }) => {
  const map = make(); map.view = map.viewFor(island); const { scale } = map.view, spot = map.world([100, 200]);
  map.zoomBy(1.4, [100, 200]); assert.equal(map.glideTo.ms, 260); clock.at += 60; map.stepGlide(); map.zoomBy(1.4, [100, 200]); step(map);
  assert.ok(Math.abs(map.view.scale / scale - 1.96) < 1e-9, 'two presses count twice'); const at = map.screen(spot); assert.ok(Math.hypot(at[0] - 100, at[1] - 200) < 1e-6, 'around the same place');
  let landed = 0; map.fly(island, [100, 100, 200, 200], () => landed++); clock.at += 100; map.stepGlide(); map.zoomBy(1.4); return Promise.resolve().then(() => assert.equal(landed, 1, 'the question is ready'));
}));

test('揭曉時面板蓋在地圖上面，地圖不再縮小；行進中不去抓路過的圖塊', async () => {
  const css = await readFile(new URL('../public/style.css', import.meta.url), 'utf8'), app = pageCode();
  assert.doesNotMatch(css, /\.(has-panel|has-sheet|result-collapsed)[^{,]*\.map-wrap/); assert.match(css, /\.has-sheet \.result-panel \{ --from: 0, 110%; animation: sheet-in/);
  assert.match(app, /if \(!atOnce && map\.glideTo && !map\.glideTo\.legs\) return;/); assert.match(app, /const movesOn = q =>/);
  assert.match(app, /if \(newQuestion && playing && sheetFrom !== null\) sheetLeaves\(\);/, 'a new game does not bring back the last sheet of the one before'); assert.match(css, /main \{ overflow-x: clip; \}/, 'a stamp coming down does not widen the page');
});
