import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GameMap } from '../public/map.js';
import { HAPTIC_MS, externalUrl, initialTouchInput, isLineApp } from '../public/touch.js';
import { pageCode } from './source.js';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const LINE_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/15.9.1';
const LINE_ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0 Mobile Safari/537.36 Line/15.9.0/IAB';
const SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';

// A real GameMap without a canvas: the clock is ours, so taps and double taps are decided by the test.
function touchMap({ input = 'tap', insets } = {}) {
  const changes = [], feedback = [];
  let clock = 1000;
  const map = Object.assign(Object.create(GameMap.prototype), {
    canvas: { focus() {}, setPointerCapture() {}, getBoundingClientRect: () => ({ left: 0, top: 0 }) },
    view: { x: 0, y: 0, scale: 1 }, width: 400, height: 400, extent: [-200, -200, 200, 200],
    data: { bounds: [-200, -200, 200, 200], playBounds: [-1000, -1000, 1000, 1000], maxPoints: 500 },
    pointers: new Map(), mode: 'draw', editable: true, points: [], beforeStroke: null, keyboardDrawing: false,
    input, insets, press: null, lastTap: null,
    onChange: points => changes.push(points.length), onFeedback: kind => feedback.push(kind), onMessage() {}, render() {}
  });
  const event = (id, [x, y], extra = {}) => ({ pointerId: id, button: 0, pointerType: 'touch', clientX: x, clientY: y, preventDefault() {}, ...extra });
  const tap = (point, extra) => { map.down(event(1, point, extra)); clock += 60; map.up({ ...event(1, point, extra), type: 'pointerup' }); clock += 400; };
  const drag = (path, extra) => {
    map.down(event(1, path[0], extra));
    for (const point of path.slice(1)) { clock += 16; map.move(event(1, point, extra)); }
    map.up({ ...event(1, path.at(-1), extra), type: 'pointerup' }); clock += 400;
  };
  const tick = ms => { clock += ms; };
  const realNow = performance.now;
  performance.now = () => clock;
  return { map, tap, drag, tick, changes, feedback, restore: () => { performance.now = realNow; } };
}

test('手機連結：LINE 內建瀏覽器認得出來；邀請與分享網址加上 openExternalBrowser=1，房號不變；在 LINE 裡預設用描點', () => {
  assert.ok(isLineApp(LINE_IOS) && isLineApp(LINE_ANDROID));
  assert.ok(!isLineApp(SAFARI) && !isLineApp(''));
  const invite = new URL(externalUrl('https://circle.hiyaowl.com/?room=ABC123'));
  assert.equal(invite.searchParams.get('room'), 'ABC123');
  assert.equal(invite.searchParams.get('openExternalBrowser'), '1');
  assert.equal(externalUrl('https://circle.hiyaowl.com/'), 'https://circle.hiyaowl.com/?openExternalBrowser=1');
  assert.equal(initialTouchInput(null, LINE_IOS), 'tap', 'inside LINE, tapping points comes first');
  assert.equal(initialTouchInput(null, SAFARI), 'free');
  assert.equal(initialTouchInput('free', LINE_IOS), 'free', 'the player\'s own choice wins');
  assert.equal(initialTouchInput('bogus', SAFARI), 'free');
  assert.ok(HAPTIC_MS.vertex < HAPTIC_MS.close && HAPTIC_MS.close < HAPTIC_MS.submit, 'vibrations stay short and grow with the step');

  const app = pageCode();
  assert.match(app, /function inviteUrl\(code\) \{[^}]*return externalUrl\(url\.href\)/, 'invite links and their QR code ask LINE for the browser');
  assert.match(app, /url: externalUrl\(`\$\{location\.origin\}\/`\)/, 'copied results carry the same link');
  const html = read('public/index.html');
  assert.match(html, /<p id="line-hint" class="line-hint page-shell" hidden>/);
  assert.match(html, /<a id="line-open" href="\/\?openExternalBrowser=1">用瀏覽器開啟<\/a>/);
});

test('描點連線：一下一個點，點回第一點封閉；寄出要等封閉；復原收回最後一點，退到底回到上一個答案', () => {
  const { map, tap, feedback, restore } = touchMap();
  try {
    for (const point of [[100, 100], [300, 100], [300, 300], [100, 300]]) tap(point);
    assert.equal(map.points.length, 4); assert.ok(map.keyboardDrawing, 'the stroke stays open while corners are added');
    assert.ok(!map.canSubmit(), 'Send waits for the stroke to close');
    assert.deepEqual(feedback, ['vertex', 'vertex', 'vertex', 'vertex']);
    map.undo();
    assert.equal(map.points.length, 3, 'Undo takes back the last corner only');
    tap([110, 108]);
    assert.ok(!map.keyboardDrawing && map.canSubmit(), 'tapping the first corner closes the stroke');
    assert.equal(map.points.length, 3, 'the closing tap adds no corner');
    assert.equal(feedback.at(-1), 'close');
    const closed = map.points.slice();
    tap([200, 200]); tap([250, 200]);
    assert.ok(map.keyboardDrawing && map.points.length === 2, 'a new tap starts a new stroke');
    map.undo(); map.undo();
    assert.deepEqual(map.points, closed);
    assert.ok(!map.keyboardDrawing && map.canSubmit(), 'undoing every corner of a new stroke brings back the closed answer');
  } finally { restore(); }
});

test('描點連線：單指拖曳是移動地圖、不加點；雙指縮放不算點；切回徒手時，夠三點就封閉，不夠就收回', () => {
  const { map, tap, drag, restore } = touchMap();
  try {
    drag([[200, 200], [205, 202], [240, 260]]);
    assert.deepEqual(map.points, [], 'a finger that travels pans instead of placing a point');
    assert.notDeepEqual([map.view.x, map.view.y], [0, 0], 'the map moved with the finger');
    map.down({ pointerId: 1, button: 0, pointerType: 'touch', clientX: 100, clientY: 100, preventDefault() {} });
    map.down({ pointerId: 2, button: 0, pointerType: 'touch', clientX: 200, clientY: 200, preventDefault() {} });
    map.up({ pointerId: 2, type: 'pointerup' }); map.up({ pointerId: 1, type: 'pointerup' });
    assert.deepEqual(map.points, [], 'a pinch never places a point');
    tap([100, 100]); tap([300, 100]);
    map.endPointStroke();
    assert.ok(!map.keyboardDrawing); assert.deepEqual(map.points, [], 'two corners cannot close, so they are taken back');
    tap([100, 100]); tap([300, 100]); tap([300, 300]);
    map.endPointStroke();
    assert.ok(!map.keyboardDrawing && map.canSubmit(), 'three corners close');
  } finally { restore(); }
});

test('點兩下放大：手指點兩下同一處放大兩倍，描點模式收回第一下的點；滑鼠雙擊不縮放；隔太久或太遠不算', () => {
  const { map, tap, tick, restore } = touchMap();
  try {
    const event = (point, type = 'touch') => ({ pointerId: 1, button: 0, pointerType: type, clientX: point[0], clientY: point[1], preventDefault() {} });
    const quickTap = (point, type) => { map.down(event(point, type)); tick(40); map.up({ ...event(point, type), type: 'pointerup' }); tick(120); };
    quickTap([200, 200]); quickTap([204, 203]);
    assert.equal(map.view.scale, 2, 'two taps in one spot zoom in');
    assert.deepEqual(map.points, [], 'the point the first tap placed is taken back');
    assert.ok(!map.keyboardDrawing);
    quickTap([100, 100]); quickTap([180, 100]);
    assert.equal(map.points.length, 2, 'two quick taps far apart are two corners');
    assert.equal(map.view.scale, 2);
    tap([300, 300]); tap([302, 300]);
    assert.equal(map.view.scale, 2, 'taps half a second apart are not a double tap');
    map.input = 'free'; map.points = []; map.keyboardDrawing = false;
    quickTap([200, 200], 'mouse'); quickTap([200, 200], 'mouse');
    assert.equal(map.view.scale, 2, 'mice zoom with the wheel, not a double click');
  } finally { restore(); }
});

test('徒手模式：輕點不會把答案換成一個小點；點兩下放大，原本的答案還在', () => {
  const { map, drag, tick, restore } = touchMap({ input: 'free' });
  try {
    drag([[100, 100], [300, 100], [300, 300], [100, 300]]);
    const answer = map.points.slice();
    assert.ok(map.canSubmit());
    const event = point => ({ pointerId: 1, button: 0, pointerType: 'touch', clientX: point[0], clientY: point[1], preventDefault() {} });
    const quickTap = path => { map.down(event(path[0])); for (const p of path.slice(1)) map.move(event(p)); tick(40); map.up({ ...event(path.at(-1)), type: 'pointerup' }); tick(120); };
    quickTap([[200, 200], [204, 200], [204, 204], [208, 204]]);
    assert.deepEqual(map.points, answer, 'a jittery tap with three points is still a tap');
    quickTap([[200, 200]]);
    assert.equal(map.view.scale, 2);
    assert.deepEqual(map.points, answer, 'zooming keeps the answer');
  } finally { restore(); }
});

test('起始畫面：扣掉底部按鈕列，題目範圍置中在看得到的地方；再大的遮擋也留四分之一給地圖', () => {
  let edges = [0, 0, 100, 0];
  const { map, restore } = touchMap({ insets: () => edges });
  try {
    map.width = 200; map.height = 400;
    map.fit([0, 0, 100, 100]);
    assert.equal(Math.round(map.view.scale * 100) / 100, 1.76, 'the 300 px left above the buttons sets the scale');
    const [x, y] = map.screen([50, 50]);
    assert.equal(Math.round(x), 100); assert.equal(Math.round(y), 150, 'the extent sits in the middle of the uncovered part');
    edges = [0, 0, 1000, 0]; map.fit([0, 0, 100, 100]);
    assert.equal(Math.round(map.screen([50, 50])[1]), 52, 'however large the cover, a quarter of the canvas stays for the map');
    edges = null; map.fit([0, 0, 100, 100]);
    assert.equal(Math.round(map.screen([50, 50])[1]), 200, 'nothing covering: centred as before');
  } finally { restore(); }
});

test('手機作答畫面：作答時鎖住整頁；描點時「封閉筆畫」在單人與多人都出現，手機上暫代寄出；按鈕列不被切換鈕撐開', () => {
  const css = read('public/style.css');
  assert.match(css, /html:has\(> body\[data-screen="play"\]\) \{ overflow: hidden; overscroll-behavior: none; \}/);
  assert.match(css, /body\[data-screen="play"\] \{ overflow: hidden; overscroll-behavior: none; \}/);
  assert.match(css, /body\[data-screen="play"\] #line-hint \{ display: none; \}/);
  assert.match(css, /:not\(:has\(\.dock-actions > button:not\(\[hidden\]\)\)\)/, 'the switch\'s own buttons do not keep an empty dock on screen');
  const phone = [...css.matchAll(/@media \(max-width: 760px\) \{([\s\S]*?)\n\}/g)].map(m => m[1]).join('\n');
  assert.match(phone, /\.dock-actions:has\(#finish-stroke:not\(\[hidden\]\)\) #submit \{ display: none; \}/);
  const app = pageCode();
  assert.match(app, /\$\('#finish-stroke'\)\.hidden = !map\.editable \|\| !map\.keyboardDrawing \|\| !\(state\?\.local \|\| map\.input === 'tap'\);/);
  assert.match(app, /map = new GameMap\(\$\('#map'\), data, \{ onMessage: message, onFeedback: haptic, insets: mapInsets/);
  assert.match(app, /else if \(action === 'submit'\) \{ haptic\('submit'\); flushDraft\(true\); \}/);
  assert.match(app, /el\.dataset\.action === `input-\$\{touchInput\}`/, 'the switch marks the chosen style');
  assert.match(app, /syncTouchInput\(\); \$\('#input-switch'\)\.hidden = !answering \|\| tap \|\| !coarsePointer\(\);/, 'the switch shows only while answering on a touch screen');
  const html = read('public/index.html');
  assert.match(html, /<div class="input-switch" id="input-switch" role="group" aria-label="觸控圈選方式" hidden><button type="button" data-action="input-free" aria-pressed="true"[^>]*>徒手<\/button><button type="button" data-action="input-tap" aria-pressed="false"[^>]*>描點<\/button><\/div>/);
});
