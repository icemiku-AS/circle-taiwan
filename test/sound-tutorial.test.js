import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { SOUNDS, SOUND_KEY, Sound, soundEnabled, stampSound } from '../public/sound.js';
import { TUTORIAL_KEY, markTutorialSeen, shouldShowTutorial, helpNotes, helpRows, tutorialSteps } from '../public/tutorial.js';
import { SoloGame, createSoloRecord } from '../public/solo-game.js';
import { DAY, NIGHT } from '../public/theme.js';
import { dailyDays, saveDaily } from '../public/daily.js';
import { recentQuestions, rememberQuestions } from '../public/recent.js';
import { localStore } from '../public/storage.js';
import { pageCode } from './source.js';

const memory = (seed = {}) => { const values = new Map(Object.entries(seed)); return { getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, String(v)) }; };
const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };

// A stand-in for Web Audio that records the nodes a sound asks for.
function fakeAudio() {
  const made = { contexts: 0, oscillators: [], sources: 0 };
  const param = () => ({ value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} });
  const node = extra => ({ connect() {}, ...extra });
  class Context {
    constructor() { made.contexts++; this.state = 'suspended'; this.currentTime = 0; this.sampleRate = 8000; this.destination = node(); }
    resume() { this.state = 'running'; return Promise.resolve(); }
    suspend() { this.state = 'suspended'; return Promise.resolve(); }
    createGain() { return node({ gain: param() }); }
    createOscillator() { const o = node({ frequency: { ...param(), setValueAtTime(v) { made.oscillators.push(v); } }, start() {}, stop() {} }); return o; }
    createBuffer(channels, length) { const data = new Float32Array(length); return { getChannelData: () => data }; }
    createBufferSource() { made.sources++; return node({ start() {} }); }
    createBiquadFilter() { return node({ frequency: param() }); }
  }
  return { Context, made };
}

test('音效：預設開啟，開關記在這台裝置；關著時不建立音訊，也不出聲', async () => {
  assert.equal(soundEnabled(memory()), true);
  assert.equal(soundEnabled(memory({ [SOUND_KEY]: 'off' })), false);
  assert.equal(soundEnabled(blocked), true);
  const storage = memory({ [SOUND_KEY]: 'off' }), { Context, made } = fakeAudio();
  const sound = new Sound({ storage, AudioContext: Context });
  assert.equal(await sound.unlock(), false);
  assert.equal(made.contexts, 0, 'a muted player never starts an audio context');
  assert.equal(sound.play('stamp'), false);
  assert.equal(await sound.set(true), true);
  assert.equal(storage.getItem(SOUND_KEY), 'on');
  assert.equal(made.contexts, 1);
  await sound.set(false);
  assert.equal(storage.getItem(SOUND_KEY), 'off');
  assert.equal(sound.play('stamp'), false);
  // No Web Audio at all, or blocked storage: the game carries on silently.
  const silent = new Sound({ storage: blocked, AudioContext: undefined });
  assert.equal(await silent.unlock(), false);
  assert.equal(silent.play('finish'), false);
  assert.doesNotThrow(() => silent.set(false));
});

test('音效：蓋章依郵戳等級換聲音，結算與倒數各有一組音符', async () => {
  const { Context, made } = fakeAudio(), sound = new Sound({ storage: memory(), AudioContext: Context });
  assert.equal(sound.play('stamp'), false, 'nothing plays before the first tap unlocks audio');
  await sound.unlock();
  assert.equal(sound.play('stamp'), true);
  assert.deepEqual(made.oscillators, [150]); assert.equal(made.sources, 1, 'the stamp thump has a noise burst');
  made.oscillators.length = 0;
  assert.equal(sound.play('finish'), true);
  assert.equal(made.oscillators.length, 4);
  assert.equal(sound.play('no-such-sound'), false);
  assert.deepEqual(['perfect', 'great', 'hit', 'miss', 'skip', 'none', 'void'].map(stampSound), ['stamp-perfect', 'stamp-great', 'stamp', 'stamp-miss', 'stamp-quiet', 'stamp-quiet', 'stamp-quiet']);
  for (const name of [...new Set(['perfect', 'great', 'hit', 'miss', 'skip'].map(stampSound)), 'tick', 'go', 'hurry']) assert.ok(SOUNDS.includes(name), name);
});

test('新手教學：只給這台裝置第一次玩的人，看過或玩過就不再自動出現', () => {
  assert.equal(shouldShowTutorial(memory()), true);
  assert.equal(shouldShowTutorial(memory({ [TUTORIAL_KEY]: '1' })), false);
  for (const key of ['circle-recent', 'circle-touch-hint', 'circle-daily']) assert.equal(shouldShowTutorial(memory({ [key]: 'x' })), false, key);
  assert.equal(shouldShowTutorial(blocked), true);
  const storage = memory(); markTutorialSeen(storage);
  assert.equal(storage.getItem(TUTORIAL_KEY), '1');
  assert.doesNotThrow(() => markTutorialSeen(blocked));
});

test('新手教學三步：圈、放大、寄出；手機、滑鼠、景點各有說法，插圖跟著主題色', () => {
  const touch = tutorialSteps({ touch: true, ink: DAY }), mouse = tutorialSteps({ touch: false, ink: DAY });
  assert.deepEqual(touch.map(s => s.title), ['把題目圈起來', '先放大，再圈', '寄出，蓋郵戳']);
  assert.deepEqual(mouse.map(s => s.title), ['把題目圈起來', '移動與縮放', '寄出，蓋郵戳']);
  assert.match(touch[0].body, /手指/); assert.match(mouse[0].body, /左鍵/); assert.match(touch[1].body, /「描點」/); assert.match(mouse[1].body, /滾輪/);
  const landmark = tutorialSteps({ landmark: true, ink: DAY });
  assert.equal(landmark[0].title, '把景點圈起來'); assert.match(landmark[2].body, /圈越小越高分/); assert.match(touch[2].body, /分數越高/);
  for (const tap of [true, false]) for (const touch of [true, false]) for (const place of [true, false]) for (const { body } of tutorialSteps({ tap, touch, landmark: place, ink: DAY })) assert.ok(body.length <= 18 && !body.endsWith('。'), `one short line a card: ${body}`);
  for (const step of [...touch, ...mouse, ...landmark]) {
    assert.match(step.art, /^<svg [^>]*aria-hidden="true"/);
    assert.doesNotMatch(step.art + step.body, /undefined|\$\{/);
  }
  assert.match(touch[2].art, new RegExp(DAY.hit)); assert.match(tutorialSteps({ ink: NIGHT })[2].art, new RegExp(NIGHT.hit));
  // Reduced motion: still pictures.
  assert.match(touch.map(s => s.art).join(''), /<animate/);
  assert.doesNotMatch(tutorialSteps({ touch: true, ink: DAY, motion: false }).map(s => s.art).join(''), /<animate/);
});

test('瀏覽器封鎖網站資料時，讀取儲存空間本身就會丟錯；各模組照常運作、只是不記錄', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('Access is denied for this document.'); } });
  try {
    assert.equal(localStore(), null);
    assert.equal(new Sound({ AudioContext: undefined }).on, true);
    assert.equal(shouldShowTutorial(), true); assert.doesNotThrow(() => markTutorialSeen());
    assert.deepEqual(dailyDays(), {}); assert.equal(saveDaily({ date: '2026-12-22', results: [] }), 'failed');
    assert.deepEqual(recentQuestions('county'), []); assert.doesNotThrow(() => rememberQuestions('county', ['a']));
  } finally { if (original) Object.defineProperty(globalThis, 'localStorage', original); else delete globalThis.localStorage; }
});

test('教學蓋住第一題時不計時：關掉後第一題重新起算，已經圈或寄出就不動', () => {
  let clock = 1000;
  const data = { bounds: [0, 0, 1, 1], playBounds: [0, 0, 1, 1], regions: [{ id: 'r1', level: 'county', name: '甲', bounds: [0, 0, 1, 1] }] };
  const engine = { prepare: async () => {}, close() {} };
  let shown; const game = new SoloGame(createSoloRecord({ challenge: 'county', count: 1 }, ['r1'], '玩家', clock), { data, engine, now: () => clock, onChange: view => { shown = view; } });
  clock = 13000; game.restartClock();
  assert.equal(game.current.start, 13000); assert.equal(shown.question.start, 13000, 'the clock on screen restarts too');
  game.draft([[0.1, 0.1], [0.5, 0.1], [0.5, 0.5]]); clock = 20000; game.restartClock();
  assert.equal(game.current.start, 13000, 'a drawn answer keeps its clock');
  game.current.points = []; game.current.submittedAt = 21000; clock = 22000; game.restartClock();
  assert.equal(game.current.start, 13000, 'a sent answer keeps its clock');
});

test('教學、音效與震動接上遊戲：第一局第一題、蓋章、倒數、結算，以及頁首與說明裡的開關', async () => {
  const app = pageCode();
  const [html, css, touch] = await Promise.all(['public/index.html', 'public/style.css', 'public/touch.js'].map(f => readFile(f, 'utf8')));
  assert.match(app, /if \(newQuestion && answering && \(tap \? tapTutorialPending : tutorialPending\) && single && q\.number === 1\) \{ openTutorial\(true\); \}/);
  assert.match(app, /function closeTutorial\(\) \{[\s\S]*?if \(coachAuto && state\?\.local\) solo\?\.restartClock\(\);[\s\S]*?dialog\.close\(\);/);
  assert.match(app, /addEventListener\('keydown', e => \{ if \(e\.key === 'Escape'\) \{ e\.preventDefault\(\); closeTutorial\(\); \} \}\)/);
  assert.match(app, /const haptic = kind => \{ if \(sound\.on && coarsePointer\(\)\)/);
  assert.match(app, /sound\.play\(stampSound\(verdict\.tier\)\); haptic\('stamp'\);/);
  assert.match(app, /if \(finishCue !== finished\) \{ finishCue = finished; sound\.play\('finish'\); \}/);
  assert.match(app, /timerCue\(q, remain, time\);/);
  assert.match(app, /for \(const type of \['pointerdown', 'touchend', 'keydown'\]\) \{ document\.addEventListener\(type, \(\) => sound\.unlock\(\)/);
  assert.doesNotMatch(app, /\$\{D\}/);
  assert.equal(html.match(/data-action="toggle-sound"/g)?.length, 2, 'home header and play header');
  assert.match(html, /<dialog id="coach-dialog" class="coach-dialog" aria-labelledby="coach-title"><\/dialog>/);
  assert.doesNotMatch(css, /\.sound-toggle \{ display: none/, 'the sound switch is never hidden, at home, alone or in a room');
  assert.match(touch, /stamp: \d+/);
});

test('玩法說明：只給幾行短句，依玩法、裝置與主題不同；數字收在計分細節', async () => {
  const text = o => helpRows({ kind: 'county', tap: false, multi: false, touch: true, night: false, ...o }).map(r => r.join('：')).join('\n');
  for (const kind of ['county', 'town', 'village', 'landmark']) assert.match(text({ kind }), kind === 'landmark' ? /把景點圈進去[\s\S]*圈越小越高分[\s\S]*紅色圖針/ : /圈出範圍[\s\S]*越吻合越高分[\s\S]*金色圈對、綠色多圈/);
  assert.match(text({ kind: 'tap', tap: true }), /就是這裡[\s\S]*點對 100 分，點錯 0 分[\s\S]*紅色是你，金色是答案/); assert.match(text({ kind: 'pin', tap: true }), /越近越高分/);
  assert.match(text({}), /描點/); assert.doesNotMatch(text({ touch: false }), /描點/); assert.match(text({ touch: false }), /右鍵拖曳移動，滾輪縮放/);
  assert.match(text({ kind: 'tap', tap: true, multi: true }), /同分比誰先送出/); assert.doesNotMatch(text({ kind: 'tap', tap: true, multi: true }), /紅色是你/, 'in a room your pin has your own colour'); assert.doesNotMatch(text({ multi: true }), /先送出/);
  for (const kind of ['county', 'landmark', 'tap', 'pin']) for (const multi of [true, false]) for (const speedBonus of [true, false]) {
    const o = { kind, tap: ['tap', 'pin'].includes(kind), multi, touch: true, night: false, speedBonus }, rows = helpRows(o).map(r => r[1]), notes = helpNotes(o);
    assert.ok(rows.length <= 6 && notes.length <= 5 && [...rows, ...notes].every(line => line.length <= 40 && !line.endsWith('。')), 'short enough to be read');
    assert.equal(notes.some(n => /快手加成/.test(n)), multi && speedBonus);
  }
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /<h2 id="help-title">玩法說明<\/h2><button type="button" class="help-coach" data-action="tutorial">新手教學<\/button>/);
  assert.doesNotMatch(html.slice(html.indexOf('id="help-dialog"')), /toggle-sound/, 'the sound switch lives in the headers only');
});
