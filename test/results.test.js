import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { BEST_KEY, clockText, compareOutcomes, durationText, keepBest, outcome, shownScore } from '../public/outcome.js';
import { challengeHash, challengeable, cleanName, parseChallenge, readChallenge } from '../public/challenge.js';
import { cardRows, headline, outcomeBeside, outcomeLine, outcomeText, roundNote, tripLines } from '../public/share.js';
import { playCards } from '../public/play-cards.js';
import { SoloGame, createSoloRecord, selectQuestions } from '../public/solo-game.js';
import { COUNTY_TOUR, RULES_VERSION, SURVIVAL, SWEEP, isTimed, validateSettings } from '../shared/rules.js';
import { loadCatalog } from '../server/catalog.js';
import { flat, pageCode } from './source.js';

const data = loadCatalog().publicData(), regions = data.regions, HSINCHU = '10004';
const settings = s => validateSettings({ count: 5, ...s }, 'single', regions);
const memory = () => { const values = new Map(); return { values, getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, v) }; };
const tapped = (right, wrong, each = 1000) => [...Array(right).fill(100), ...Array(wrong).fill(0)].map(score => ({ status: 'valid', score, elapsed: each, tap: { hit: score === 100, distanceM: 0 } }));

test('結算的大字看玩法：生存看題數、環島與制霸看總時間、其他看平均', () => {
  const survived = outcome(settings({ play: 'tap', challenge: 'county', count: SURVIVAL }), tapped(12, 3, 7466.7));
  assert.deepEqual([survived.measure, survived.right, survived.time], ['survival', 12, 112]); assert.equal(outcomeText(survived), '12 題');
  assert.deepEqual(headline(survived), { label: '這次活了', value: '12', unit: '題', detail: '平均得分 80 分 · 作答 1 分 52.0 秒' });
  const tour = outcome(settings({ play: 'tap', challenge: 'county', count: COUNTY_TOUR }), tapped(17, 2, 3000));
  assert.equal(outcomeText(tour), '17／19 題 · 0:57.0'); assert.deepEqual([headline(tour).label, headline(tour).value, headline(tour).detail], ['總時間', '0:57.0', '答對 17／19 題']);
  const circled = outcome(settings({ challenge: 'county', count: COUNTY_TOUR }), [80, 50, 50.01].map(score => ({ status: 'valid', score, elapsed: 1000 })));
  assert.equal(circled.right, 2, 'a circled region needs more than half, as in survival'); assert.match(headline(circled).detail, /吻合過半 2／3 題 · 平均吻合度 60\.0%/);
  assert.deepEqual([survived, tour, circled].map(outcomeLine), ['生存 12 題', '答對 17／19 題 · 0:57.0', '吻合過半 2／3 題 · 0:03.0']);
  const plain = outcome(settings({ challenge: 'town', scope: 'mainland' }), [{ status: 'valid', score: 61.35, elapsed: 4000 }, { status: 'skipped', score: 0, elapsed: 1000 }]);
  assert.deepEqual(headline(plain), { label: '本局平均吻合度', value: '30.7', unit: '%', detail: '作答 5.0 秒' });
  assert.deepEqual([settings({ play: 'tap', challenge: 'town', scope: 'county', county: HSINCHU, count: SWEEP }), settings({ challenge: 'county' })].map(isTimed), [true, false]);
  assert.deepEqual([0, 59.96, 60, 599.94, 3600].map(s => clockText(s)), ['0:00.0', '1:00.0', '1:00.0', '9:59.9', '60:00.0']); assert.deepEqual([0, 59.9, 61.2].map(s => clockText(s, false)), ['0:00', '0:59', '1:01']);
  assert.deepEqual([4.25, 59.99, 60, 119.96].map(durationText), ['4.3 秒', '60.0 秒', '1 分 0.0 秒', '2 分 0.0 秒']);
});

test('最佳紀錄：第一次只留下成績，更好才算新紀錄；比時間的先比答對題數；沒有答對不留；存不了也不出錯', () => {
  const store = memory(), tour = settings({ play: 'tap', challenge: 'county', count: COUNTY_TOUR }), run = (right, each) => outcome(tour, tapped(right, 19 - right, each));
  assert.deepEqual(keepBest(tour, run(0, 100), store), { best: null, record: false }); assert.equal(store.values.size, 0);
  assert.deepEqual(keepBest(tour, run(15, 3000), store), { best: null, record: false });
  let kept = keepBest(tour, run(10, 500), store); assert.deepEqual([kept.record, kept.best.right], [false, 15], 'quick guesses do not beat a careful run');
  kept = keepBest(tour, run(15, 2000), store); assert.deepEqual([kept.record, kept.best.time], [true, 57]);
  assert.equal(keepBest(tour, run(15, 2000), store).record, false, 'the same again is no record');
  assert.equal(keepBest({ ...tour, difficulty: 'hard' }, run(3, 2000), store).best, null, 'every kind of game keeps its own');
  const all = JSON.parse(store.getItem(BEST_KEY)); for (const mark of Object.values(all)) mark.rules = 'circle-taiwan-1.2'; store.setItem(BEST_KEY, JSON.stringify(all));
  assert.equal(keepBest(tour, run(2, 2000), store).best, null, 'marks from other scoring rules no longer count');
  for (const broken of [null, { getItem: () => '{', setItem() { throw new Error('full'); } }, { getItem: () => '[]', setItem() {} }]) assert.deepEqual(keepBest(tour, run(5, 2000), broken), { best: null, record: false });
  const a = { measure: 'score', score: 70, time: 20 }; assert.ok(compareOutcomes(a, { ...a, score: 69.9, time: 1 }) > 0); assert.ok(compareOutcomes(a, { ...a, time: 19 }) < 0); assert.equal(compareOutcomes(a, { ...a }), 0);
});

test('顯示一樣就算同分：比的是看得到的那一位小數，同分再比時間', () => {
  const score = (value, time) => ({ measure: 'score', kind: 'county', score: value, time });
  assert.ok(compareOutcomes(score(80.01, 20), score(80.04, 40)) > 0, 'both read 80.0, so the quicker one wins');
  assert.ok(compareOutcomes(score(80.06, 40), score(80.04, 20)) > 0, '80.1 beats 80.0');
  assert.equal(compareOutcomes(score(80.04, 20), score(80.01, 20)), 0);
  assert.ok(compareOutcomes(score(100, 40), score(99.99, 20)) > 0, 'only a perfect score reads 100');
  assert.deepEqual([outcomeBeside(score(80.04, 40), score(80.01, 20)), outcomeBeside(score(80.04, 40), score(70, 20))], ['80.0% · 40.0 秒', '80.0%'], 'the time shows when it decides'); assert.deepEqual([99.99, 100, 80.04, 0].map(shownScore), [99.9, 100, 80, 0]);
});

test('挑戰連結：朋友拿到同一組題目、名字與成績；名字只放在 # 後面', () => {
  const chosen = settings({ challenge: 'landmark', scope: 'mainland', pool: 'popular' }), { questions } = selectQuestions(data, chosen), results = [100, 62.5, 0, 88.8, 10].map(score => ({ status: 'valid', score, elapsed: 3000, landmark: { hit: score > 0 } })), result = outcome(chosen, results);
  const hash = challengeHash({ settings: chosen, questions, name: ' 小明\n🦉 ', result, tiers: ['perfect', 'hit', 'miss', 'great', 'skip'], date: '2026-12-24' });
  assert.match(hash, /^#c=[\w-]+$/); assert.ok(hash.length < 520, `short enough to paste: ${hash.length}`);
  const opened = readChallenge(parseChallenge(hash), regions);
  assert.deepEqual(opened.settings, chosen); assert.deepEqual(opened.questions, questions); assert.equal(opened.date, '2026-12-24'); assert.equal(opened.rival.name, '小明🦉');
  assert.deepEqual(opened.rival.result, result); assert.deepEqual(opened.rival.tiers, ['perfect', 'hit', 'miss', 'great', 'skip'], 'the friend sees the very stamps the sender got, skips included'); assert.equal(compareOutcomes(result, opened.rival.result), 0);
  // One question cannot pass for a game of five, but a small pool really asks fewer.
  assert.throws(() => readChallenge(parseChallenge(challengeHash({ settings: chosen, questions: questions.slice(0, 1), name: '', result: { ...result, right: 1 }, tiers: ['perfect'] })), regions), { code: 'broken' });
  const few = settings({ challenge: 'town', scope: 'county', county: '10018', count: 5 }), asked = selectQuestions(data, few).questions; assert.equal(asked.length, 3);
  assert.deepEqual(readChallenge(parseChallenge(challengeHash({ settings: few, questions: asked, name: '', result: outcome(few, tapped(1, 2)), tiers: ['hit', 'miss', 'none'] })), regions).questions, asked);
  // A run over a whole set needs no list: everyone gets every place in it.
  const sweep = settings({ play: 'tap', challenge: 'town', scope: 'county', county: HSINCHU, count: SWEEP }), raced = outcome(sweep, tapped(12, 1));
  const race = challengeHash({ settings: sweep, questions: selectQuestions(data, sweep).questions, name: '', result: raced, tiers: [] }); assert.ok(race.length < 220);
  const taken = readChallenge(parseChallenge(race), regions); assert.equal(taken.questions, null); assert.deepEqual([taken.rival.name, taken.rival.tiers, taken.rival.result.total], ['朋友', null, 13]);
  assert.equal(cleanName('\u202E小明\u200B\u2066'), '小明', 'a name cannot turn the words around it'); assert.equal(cleanName('👨‍👩‍👧一家'), '👨‍👩‍👧一家');
  assert.equal(challengeable(settings({ challenge: 'county', count: SURVIVAL })), false); assert.equal(cleanName('一二三四五六七八九十一二三四五六七八'), '一二三四五六七八九十一二三四五六');
});

test('挑戰連結：壞掉、被改過或題目換版時說得清楚，不會開始一局怪題目', () => {
  const chosen = settings({ challenge: 'county' }), { questions } = selectQuestions(data, chosen), result = outcome(chosen, questions.map(() => ({ status: 'valid', score: 50, elapsed: 1000 })));
  const make = change => { const raw = parseChallenge(challengeHash({ settings: chosen, questions, name: '甲', result, tiers: questions.map(() => 'hit') })); change(raw); return () => readChallenge(raw, regions); };
  assert.equal(parseChallenge(''), null); assert.equal(parseChallenge('#results'), null); assert.throws(() => parseChallenge('#c=bm90LWpzb24'), { code: 'broken' }); for (const cut of ['#c=', '#c=abc', `#c=${'a'.repeat(4001)}`]) assert.throws(() => parseChallenge(cut), { code: 'broken' }, 'a cut-off link says so'); assert.throws(() => parseChallenge(`#c=${btoa('[1,2,3]').replace(/=+$/, '')}`), { code: 'broken' });
  assert.doesNotThrow(make(() => {}));
  for (const change of [r => { r.rules = 'circle-taiwan-1.2'; }, r => { r.questions[0] = 'gone'; }, r => { r.questions[0] = 'lm-taipei-101'; }]) assert.throws(make(change), { code: 'expired' });
  for (const change of [r => { r.settings.count = SURVIVAL; }, r => { r.settings.challenge = 'moon'; }, r => { r.questions = []; }, r => { r.questions = [questions[0], questions[0]]; }, r => { r.questions = 'abc'; }, r => { r.result[1] = 101; }, r => { r.result[0] = 9; }, r => { r.result = ['<b>', null, 1]; }]) assert.throws(make(change), { code: 'broken' });
  for (const odd of [[1, 2], [0, 1, 2, 3, 8], [0, 1, 2, 3, '<b>'], 'abcde']) assert.equal(make(r => { r.tiers = odd; })().rival.tiers, null, 'odd marks are dropped, the total stays');
});

test('挑戰連結的名字與成績在頁面最前面就離開網址，統計程式看不到；重新整理還在', async () => {
  const [boot, page] = await Promise.all(['../public/theme-boot.js', '../public/index.html'].map(f => readFile(new URL(f, import.meta.url), 'utf8'))), seen = new Map(), replaced = [];
  const context = { location: { hash: '#c=abc', pathname: '/', search: '?x=1', origin: 'https://example.test' }, history: { replaceState: (...a) => replaced.push(a[2]) }, localStorage: { getItem: () => null }, sessionStorage: { setItem: (k, v) => seen.set(k, v), getItem: k => seen.get(k) }, document: { documentElement: { dataset: {} } }, addEventListener() {} };
  context.globalThis = context; vm.runInNewContext(boot, context); assert.deepEqual([replaced, seen.get('circle-challenge'), context.circleChallenge], [['/?x=1'], '#c=abc', '#c=abc']);
  replaced.length = 0; context.location.hash = '#other'; vm.runInNewContext(boot, context); assert.deepEqual(replaced, []);
  assert.match(page.match(/<script[^>]*>/)[0], /theme-boot\.js/, 'nothing runs before it');
});

test('今日五題與朋友的挑戰載入失敗時，不提供換成高手模式：計分不同就不能比', async () => {
  const app = pageCode();
  assert.match(app, /clueFailure && !plan\?\.date && !plan\?\.rival \? '<button data-action="use-hard">/);
});

test('單人狀態：累計作答時間給計時用，揭曉時停住；挑戰的對手一路帶到結算', async () => {
  let clock = 1000; const chosen = settings({ play: 'tap', challenge: 'county', count: COUNTY_TOUR }), ids = selectQuestions(data, chosen).questions, rival = { name: '甲' };
  const game = new SoloGame({ ...createSoloRecord(chosen, ids, '玩家', clock), rival }, { data, now: () => clock, engine: { prepare: async () => {}, close() {}, score: async () => ({ result: { score: 100, status: 'valid', tap: { hit: true, distanceM: 0 } }, target: [], neutral: [] }) } });
  assert.equal(game.view().spent, 0); game.draft([[250000, 2650000]]); clock += 2500; const sent = game.submit(game.current.id); assert.deepEqual([game.view().phase, game.view().spent], ['scoring', 2500], 'the clock does not jump back while the answer is scored'); await sent; clock += 60000;
  assert.equal(game.view().phase, 'reveal-scores'); assert.equal(game.view().spent, 2500); game.next(game.current.id); assert.equal(game.view().spent, 2500); assert.deepEqual(game.view().rival, rival);
});

test('景點知道自己在哪個鄉鎮，揭曉可以寫到鄉鎮', () => {
  const spots = regions.filter(r => r.level === 'landmark'), towns = new Map(regions.filter(r => r.level === 'town').map(r => [r.id, r]));
  assert.ok(spots.filter(r => r.town).length >= spots.length - 5); for (const r of spots) if (r.town) assert.equal(towns.get(r.town).county, r.county, r.name);
  const place = name => towns.get(spots.find(r => r.name === name).town).name; assert.equal(place('故宮北院'), '臺北市士林區'); assert.equal(place('西子灣'), '高雄市鼓山區');
});

test('多人：大廳用玩法圖卡，離開房間在開始鈕旁邊；排名每人一列，每題都看得到，加入的人也看得到這局要玩什麼', async () => {
  const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8'), part = (from, to) => flat(app.slice(app.indexOf(from), app.indexOf(to, app.indexOf(from))));
  assert.match(part('function settingsFields(', '\n}'), /step\('玩法', playCards\(s\.play\)/); assert.doesNotMatch(app, /play-switch/);
  const lobby = part('function renderLobby()', '\nfunction renderState()'); assert.match(lobby, /class="lobby-actions"><button data-action="leave">離開房間<\/button>\$\{host \? /); assert.match(lobby, /\$\{tripTicket\(chosen\)\}/);
  const standings = part('function standingsHTML(', '\n}'); assert.match(standings, /medal-\$\{p\.rank\}/); assert.match(standings, /p\.perQuestion\.map/); assert.match(standings, /playerIdentity\(p\)/, 'names are escaped there');
});

test('結算紀錄帶著不計分的鄰居，沿途卡片和成績圖寫得一樣', async () => {
  const chosen = settings({ challenge: 'county' }), newTaipei = regions.find(r => r.level === 'county' && r.name === '新北市'), engine = { prepare: async () => {}, close() {}, score: async () => ({ result: { score: 60, status: 'valid' }, target: [], neutral: [] }) };
  const game = new SoloGame(createSoloRecord(chosen, [newTaipei.id], '玩家', 1000), { data: { ...data, regions: regions.map(r => r === newTaipei ? { ...r, neutralNames: ['臺北市'] } : r) }, now: () => 3000, engine });
  const [x0, y0, x1, y1] = newTaipei.bounds; game.draft([[x0, y0], [x1, y0], [x1, y1]]); const id = game.current.id; await game.submit(id); game.next(id);
  const [round] = game.view().history, review = await game.review(id); assert.equal(roundNote(round, round.results.solo, chosen), '臺北市不計分'); assert.equal(roundNote(review, review.results.solo, chosen), '臺北市不計分');
});

test('成績圖與沿途卡片：每排都排滿、五題剛好兩排；郵戳說過的不再說一次', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 7, 10, 13, 19].map(cardRows), [[1], [2], [3], [2, 2], [2, 3], [2, 2, 3], [2, 2, 3, 3], [3, 3, 3, 4], [3, 4, 4, 4, 4]]);
  for (let n = 0; n <= 50; n++) assert.equal(cardRows(n).reduce((a, b) => a + b, 0), n);
  const note = (s, result, round = {}) => roundNote(round, { status: 'valid', ...result }, settings(s)), pin = { play: 'tap', challenge: 'landmark' }, town = { play: 'tap', challenge: 'county' }, spot = { challenge: 'landmark' };
  assert.deepEqual([note(pin, { tap: { hit: false, distanceM: 52200 } }), note(pin, { tap: { hit: true, distanceM: 0 } }), note(town, { tap: { hit: true, distanceM: 0 } }), note(town, { tap: { hit: false, distanceM: 1200 } })], ['差 52.2 km', '點中了', '', '差 1.2 km']);
  assert.deepEqual([note(spot, { landmark: { hit: true, areaM2: 253e6 } }), note(spot, { landmark: { hit: false, areaM2: 253e6, outsideDistanceM: 5100 } }), note(spot, { status: 'skipped' })], ['面積 253 km²', '差 5.1 km', '']);
  assert.deepEqual([note({ challenge: 'county' }, {}), note({ challenge: 'county' }, {}, { neutralNames: ['臺北市'] })], ['', '臺北市不計分']);
  assert.deepEqual(tripLines(data, settings({ ...pin, difficulty: 'hard' }), 5), { title: '點景點 · 全島', sub: '熱門 100 · 高手模式 · 5 題' }); assert.deepEqual(tripLines(data, settings({ challenge: 'county', count: SURVIVAL }), 7), { title: '縣市挑戰 · 臺灣本島', sub: '生存模式 · 7 題' });
});

test('首頁與結算：玩法是兩張圖卡；手機先看到玩法，地圖在後；名字寫在明信片上', async () => {
  const cards = playCards('tap'); assert.equal((cards.match(/<button/g) || []).length, 2); assert.match(cards, /data-value="tap" aria-pressed="true"/); assert.match(cards, /畫出它的範圍[\s\S]*找到它的位置/); assert.doesNotMatch(cards, / id=/, 'the pictures can appear more than once');
  const [app, css, report] = await Promise.all(['../public/app.js', '../public/style.css', '../public/report.js'].map(f => readFile(new URL(f, import.meta.url), 'utf8')));
  assert.match(css, /@media \(max-width: 760px\) \{[\s\S]*?\.home-side \{ position: static; order: -1; \}/); assert.doesNotMatch(app, /不限時/);
  assert.match(app, /const NO_NAME = '玩家';/); assert.match(app, /寫上你的名字/); assert.match(app, /sender: senderName\(\)/);
  // People post screenshots of the postcard, so the buttons stay off it.
  const postcard = app.slice(app.indexOf('function postcardHTML('), app.indexOf('function stampRow(')) + report.slice(report.indexOf('export function reportHTML('), report.indexOf('export const actionsHTML')); assert.ok(postcard.length > 500); assert.doesNotMatch(postcard, /summary-actions|data-action/); assert.match(postcard, /circle\.hiyaowl\.com/);
  assert.match(app, /'分享成績'/); assert.match(app, /'複製成績'/); assert.doesNotMatch(app, /下載(明信片|成績)/);
});
