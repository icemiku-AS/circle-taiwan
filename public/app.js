import { GameMap, drawPath } from './map.js';
import { revealBounds, scoreNumber, tapFeedback, tapSummary, areaText, speedBonusRule, scoreImage, multiplayerScoreImage, challengeScope, roundScoreText, multiplayerRulesText, comparison, comparisonBounds, scoreText, landmarkDetails, landmarkFeedback, landmarkSummary, questionName, missGapM } from './share.js';
import { questionPool, extentForSettings, CHALLENGE_SECONDS, COUNTY_TOUR, SWEEP, sweepAllowed, TAP_SECONDS, isTap, scoreKind, inPoints, countAllowed, POOLS, COUNTY_POOLS, POOL_NAMES, SURVIVAL, SURVIVAL_LIVES, isMiss } from '../shared/rules.js';
import { area, landmarkRulesForSettings, landmarkScoreForArea, regionAt, tapRulesForSettings } from '../shared/scoring.js';
import { DraftSync } from './draft.js';
import { MultiplayerHTTP } from './multi-client.js';
import { SoloAssets } from './solo-assets.js';
import { SoloEngine } from './solo-engine.js';
import { SoloGame, createSoloRecord, selectQuestions } from './solo-game.js';
import { recentQuestions, rememberQuestions } from './recent.js';
import { stampVerdict, stampGrid, shareText, stampDate, stampTilt, islandPath } from './passport.js';
import { qrMatrix, qrPath } from './qr.js';
import { INK, applyInk, tone, THEME_KEY, THEME_BAR, releaseNightTile } from './theme.js';
import { Atlas } from './atlas.js';
import { matchControl, playerLabel, removePrompt } from './controls.js';
import { StrokeAreas, shownArea } from './estimate.js';
import { HAPTIC_MS, externalUrl, initialTouchInput, isLineApp } from './touch.js';
import { Sound, stampSound } from './sound.js';
import { TAP_TUTORIAL_KEY, TUTORIAL_KEY, markTutorialSeen, shouldShowTutorial, tutorialSteps } from './tutorial.js';
import { localStore } from './storage.js';
import { dailyDateLabel, dailyDays, dailyNumber, dailyPlan, dailyRecord, dailySettings, dailyShareText, dailyStatus, dailyTheme, saveDaily, taipeiDate } from './daily.js';

const $ = selector => document.querySelector(selector);
// The visitor badge counts every load, so only the public site asks hits.sh for it; local and preview builds leave it out.
const visitorBadge = $('.visitor-count');
if (visitorBadge && location.hostname === 'circle.hiyaowl.com') { visitorBadge.src = visitorBadge.dataset.src; visitorBadge.parentElement.hidden = false; }
// Phones: LINE's in-app browser can be swiped away mid-stroke, so it gets a hint, and the player picks dragging or tapping points.
const coarsePointer = () => Boolean(globalThis.matchMedia?.('(pointer: coarse)').matches);
const inLine = isLineApp(navigator.userAgent);
const TOUCH_INPUT_KEY = 'circle-touch-input', LINE_HINT_KEY = 'circle-line-hint';
let touchInput = initialTouchInput((() => { try { return localStorage.getItem(TOUCH_INPUT_KEY); } catch { return null; } })(), navigator.userAgent);
// One switch covers sound and vibration (only Android browsers vibrate). Audio starts on the first tap or key press.
const sound = new Sound();
const haptic = kind => { if (sound.on && coarsePointer()) try { navigator.vibrate?.(HAPTIC_MS[kind]); } catch {} };
for (const type of ['pointerdown', 'touchend', 'keydown']) document.addEventListener(type, () => sound.unlock(), { capture: true, passive: true });
function syncSound() {
  for (const button of document.querySelectorAll('[data-action="toggle-sound"]')) button.setAttribute('aria-pressed', String(sound.on));
  const label = $('#sound-state'); if (label) label.textContent = sound.on ? '開' : '關';
}
syncSound();
const lineHint = $('#line-hint');
if (lineHint && inLine && !(() => { try { return sessionStorage.getItem(LINE_HINT_KEY); } catch { return null; } })()) {
  $('#line-open').href = externalUrl(location.href); lineHint.hidden = false;
}
const esc = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const score = value => scoreText(value, scoreKind(state?.settings || settings));
const totalTime = value => Number.isFinite(value) ? `${value.toFixed(1)} 秒` : '—';
const seconds = ms => `${(Math.round(ms / 100) / 10).toFixed(1)} 秒`;
const defaultSettings = { play: 'circle', challenge: 'county', scope: 'mainland', county: '', town: '', pool: 'popular', count: 5, seconds: null, capacity: 5, difficulty: 'easy', speedBonus: false };
const countLabel = n => n === SURVIVAL ? '生存' : `${n} 題`;
// Clues are on by default; the hard setting is an opt-in "expert mode" that strips the map down.
const difficultyName = s => isTap(s) && s.challenge !== 'landmark' ? '高手模式・不畫界線' : s.challenge === 'landmark' ? '高手模式・只留邊界' : '高手模式・只留海岸';
const expertNote = s => s.difficulty === 'hard' ? ` · ${difficultyName(s)}` : '';
let data, map, socket, state, session, mode = 'single', settings = { ...defaultSettings }, nickname = '玩家', lobbyRender = {};
// Day / 夜光島 switch in the page corner. CSS follows data-theme on <html>; canvases read INK when they paint, so a repaint is enough.
// Share images stay on the day palette (they are postcards). theme-boot.js has already applied a saved choice before first paint.
function setTheme(name, save = true) {
  const theme = applyInk(name), root = document.documentElement;
  if (theme === 'night') root.dataset.theme = 'night'; else delete root.dataset.theme;
  if (save) try { localStorage.setItem(THEME_KEY, theme); } catch { /* Not remembered when storage is blocked. */ }
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_BAR[theme]);
  for (const button of document.querySelectorAll('[data-action="toggle-theme"]')) button.setAttribute('aria-pressed', String(theme === 'night'));
  for (const el of document.querySelectorAll('[data-color]')) el.style.backgroundColor = tone(el.dataset.color);
  for (const el of document.querySelectorAll('[data-text-color]')) el.style.color = tone(el.dataset.textColor);
  map?.render();
  if (data && state?.history && !$('#results').hidden) drawResultThumbs();
}
setTheme(INK.theme, false);
let homeEntry = 'create', joinCode = '', playersExpanded = false, rankingView = 'round';
try { nickname = (localStorage.getItem('circle-nickname') || nickname).slice(0, 16); } catch {}
// The last itinerary is restored into the form and offered as a one-tap ticket.
let lastTrip = null, setupOpen = false, atlas = null;
try { lastTrip = JSON.parse(localStorage.getItem('circle-settings') || 'null'); if (lastTrip && typeof lastTrip === 'object') settings = { ...defaultSettings, ...lastTrip }; else lastTrip = null; } catch { lastTrip = null; }
function rememberSettings(value) { lastTrip = { ...value }; try { localStorage.setItem('circle-settings', JSON.stringify(lastTrip)); } catch {} }
const PRESETS = [
  { id: 'nostalgia', title: '畢旅回憶殺', note: '畢旅景點・5 題', settings: { challenge: 'landmark', scope: 'mainland', pool: 'trip', difficulty: 'easy', count: 5 } },
  { id: 'tour', title: '環島 19 縣市', note: '每縣市一題・比總時間', settings: { challenge: 'county', difficulty: 'easy', count: COUNTY_TOUR } },
  { id: 'survival', title: '熱門景點生存戰', note: `熱門 100・失誤 ${SURVIVAL_LIVES} 次出局`, settings: { challenge: 'landmark', scope: 'mainland', pool: 'popular', difficulty: 'easy', count: SURVIVAL } },
  { id: 'blind', title: '地獄盲猜', note: '全島鄉鎮・高手模式', settings: { challenge: 'town', scope: 'mainland', difficulty: 'hard', count: 5 } }
];
// Tap games have their own one-tap trips; 'random' draws a county with enough towns to be worth sweeping.
const TAP_PRESETS = [
  { id: 'tap-tour', title: '點名 19 縣市', note: '每縣市一題・比總時間', settings: { play: 'tap', challenge: 'county', difficulty: 'easy', count: COUNTY_TOUR } },
  { id: 'tap-sweep', title: '一縣制霸', note: '隨機一縣・點完所有鄉鎮', settings: { play: 'tap', challenge: 'town', scope: 'county', county: 'random', difficulty: 'easy', count: SWEEP } },
  { id: 'tap-spots', title: '景點在哪裡', note: '熱門 100・越近越高分', settings: { play: 'tap', challenge: 'landmark', scope: 'mainland', pool: 'popular', difficulty: 'easy', count: 5 } },
  { id: 'tap-survival', title: '鄉鎮生存戰', note: `全島鄉鎮・失誤 ${SURVIVAL_LIVES} 次出局`, settings: { play: 'tap', challenge: 'town', scope: 'mainland', difficulty: 'easy', count: SURVIVAL } }
];
function randomCounty(avoid) {
  const counties = defaultData.regions.filter(r => r.level === 'county' && r.id !== avoid && defaultData.regions.filter(t => t.level === 'town' && t.county === r.id).length >= 10);
  return counties[Math.floor(Math.random() * counties.length)].id;
}
const reducedMotion = () => Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
let countUp = { key: null, start: 0 }, qrCache = { code: null, html: '' };
// The reveal score counts up once per question; renders in between read the same clock.
function countedScore(key, value) {
  if (countUp.key !== key) { countUp = { key, start: performance.now() }; if (!reducedMotion()) requestAnimationFrame(tickCount); }
  const t = reducedMotion() ? 1 : Math.min(1, (performance.now() - countUp.start) / 650);
  return value * (1 - (1 - t) ** 3);
}
function tickCount() {
  const el = $('#single-result .count'); if (!el) return;
  const t = Math.min(1, (performance.now() - countUp.start) / 650);
  el.textContent = scoreNumber(Number(el.dataset.value) * (1 - (1 - t) ** 3), el.dataset.kind);
  if (t < 1) requestAnimationFrame(tickCount);
}
// Invites open in the phone's browser when tapped in LINE.
function inviteUrl(code) { const url = new URL(location.href); url.search = ''; url.hash = ''; url.searchParams.set('room', code); return externalUrl(url.href); }
function inviteQr(code) {
  if (qrCache.code !== code) {
    let html = '';
    try { const m = qrMatrix(inviteUrl(code)); html = `<figure class="invite-qr"><svg viewBox="0 0 ${m.length + 8} ${m.length + 8}" role="img" aria-label="邀請連結 QR code"><path d="${qrPath(m)}"/></svg><figcaption>同一個空間的朋友可直接掃描</figcaption></figure>`; } catch {}
    qrCache = { code, html };
  }
  return qrCache.html;
}
function miniStamp(result, id, challenge) {
  const v = stampVerdict(result, challenge);
  return `<span class="mini-stamp tier-${v.tier}${v.label.length > 2 ? ' is-long' : ''}" data-tilt="${stampTilt(id)}" aria-hidden="true">${v.label}</span>`;
}
const releaseId = document.documentElement.dataset.releaseId;
let solo, staticManifest, localAssets, defaultData, environment = { multiplayer: 'coming', url: null };
let bootstrappingLocal = false, bootstrapGeneration = 0, bootstrapEngine, bootstrapRetry, localPlan = null, dailyRun = null;
let autoStart = false, clockOffset = 0, lastQuestion = null, lastPhase = null, revision = 0, focus = null, draftTimer, reconnectTimer, finalFlush = false;
// The first game on this device opens the tutorial over its first question; finishCue plays the results sound once per game.
let tutorialPending = shouldShowTutorial(), tapTutorialPending = tutorialPending && shouldShowTutorial(localStore(), TAP_TUTORIAL_KEY), coachStep = 0, coachAuto = false, cueKey = null, finishCue = null;
// Reveals move the map once per question; right answers in sweeps and tours go on by themselves once.
let glided = null, autoNextFor = null;
const PLAY_TIP = $('.play-tip').textContent;
let vectorTimer, vectorController, vectorView, vectorViewport, vectorRequest = 0;
// Postmarks earned this game, by question number, for the row in the side rail.
let trail = { code: null, marks: new Map(), html: '' };
let roomLoadKey = null, roomLoadReady = false, roomLoadError = '', assets = { id: null, values: new Map(), pending: new Set(), failed: new Set() };
const draftSync = new DraftSync();
const railSizes = new ResizeObserver(() => {
  $('#play').style.setProperty('--head-h', `${$('.game-header').offsetHeight}px`);
  $('#play').style.setProperty('--dock-h', `${$('.game-dock').offsetHeight}px`);
});
railSizes.observe($('.game-header')); railSizes.observe($('.game-dock'));
let reviews = new Map(), reviewPending = new Map(), reviewFailed = new Set(), reviewController = new AbortController(), resultKey = null, messageTimer;
const now = () => Date.now() + clockOffset;

function message(text, kind = 'error', duration = 3200) {
  clearTimeout(messageTimer);
  const el = $('#error'); el.textContent = text; el.classList.toggle('is-info', kind === 'info'); el.hidden = false;
  el.setAttribute('role', kind === 'info' ? 'status' : 'alert');
  if (document.body.dataset.screen === 'home') el.scrollIntoView({ block: 'nearest' });
  if (kind === 'info') messageTimer = setTimeout(() => { el.hidden = true; el.classList.remove('is-info'); }, duration);
}
function clearMessage() { clearTimeout(messageTimer); const el = $('#error'); el.hidden = true; el.classList.remove('is-info'); }
function focusHeading(selector) {
  const heading = $(selector);
  if (heading && !document.querySelector('dialog[open]')) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
}
function show(id) {
  if (document.body.dataset.screen !== id) {
    if (id !== 'play') window.scrollTo(0, 0);
    requestAnimationFrame(() => { if (document.body.dataset.screen === id) focusHeading(`#${id} h1`); });
  }
  if (id !== 'play') map?.suspend();
  if (id === 'home' || id === 'results') {
    vectorController?.abort(); vectorRequest++; vectorView = vectorViewport = null; clearTimeout(vectorTimer);
    localAssets?.clearTiles();
    if (map?.clues?.raster) { map.clues.raster = null; map.clues.bounds = null; map.clues.viewKey = null; }
  }
  if (document.body.dataset.screen === 'results' && id !== 'results') {
    for (const canvas of $('#results').querySelectorAll('canvas')) canvas.width = canvas.height = 0;
    $('#results').innerHTML = '';
  }
  document.body.dataset.screen = id;
  $('#mode-tabs').hidden = id !== 'home';
  for (const section of document.querySelectorAll('main > section')) section.hidden = section.id !== id;
}
function options(values, selected, label = v => v) { return values.map(v => `<option value="${esc(v)}" ${String(v) === String(selected) ? 'selected' : ''}>${esc(label(v))}</option>`).join(''); }
function available(s) { return questionPool(s, data.regions); }
function fixSelection(s, whichMode = mode) {
  s = { ...s };
  s.play = isTap(s) ? 'tap' : 'circle';
  if (!['easy', 'hard'].includes(s.difficulty)) s.difficulty = 'easy';
  if (whichMode === 'single') s.seconds = null;
  else if (!data.times.includes(s.seconds)) s.seconds = 20;
  s.speedBonus = whichMode === 'multi' && !isTap(s) && (s.speedBonus === true || s.speedBonus === 'true');
  if (s.challenge !== 'landmark' || !POOLS.includes(s.pool)) s.pool = 'popular';
  if (s.challenge === 'county') { s.scope = 'mainland'; s.county = ''; s.town = ''; }
  if (s.challenge === 'landmark') {
    if (!['mainland', 'county'].includes(s.scope)) s.scope = 'mainland';
    if (s.scope === 'county' && !data.regions.some(r => r.level === 'county' && r.id === s.county)) s.county = '10004';
    if (s.scope === 'mainland') s.county = '';
    else if (!COUNTY_POOLS.includes(s.pool)) s.pool = 'popular';
    s.town = '';
  }
  if (s.challenge === 'town') {
    if (!['county', 'mainland'].includes(s.scope)) s.scope = 'county';
    if (s.scope === 'county' && !s.county) s.county = '10004';
    if (s.scope === 'mainland') s.county = '';
    s.town = '';
  }
  if (s.challenge === 'village') {
    s.scope = 'town';
    const villages = data.regions.filter(r => r.level === 'village');
    if (!villages.some(v => v.county === s.county)) s.county = villages.some(v => v.county === '63000') ? '63000' : villages[0]?.county || '';
    if (!villages.some(v => v.town === s.town && v.county === s.county)) s.town = s.county === '63000' && villages.some(v => v.town === '63000030') ? '63000030' : villages.find(v => v.county === s.county)?.town || '';
  }
  if (!countAllowed(s.count, whichMode, s.challenge, s)) s.count = 5;
  return s;
}
const challengeHelp = s => isTap(s) ? ({
  county: '地圖畫出 19 縣市的輪廓，看到名字就點那一塊。',
  town: s.scope === 'county' ? '畫出這個縣市的每個鄉鎮市區，看到名字就點那一塊。' : '全島鄉鎮太多，不畫輪廓；點你覺得的位置，越近越高分。',
  village: '畫出這個鄉鎮的每個村里，看到名字就點那一塊。',
  landmark: '點出景點的位置，離得越近分數越高。'
})[s.challenge] : ({
  county: '圈出縣市的範圍；和正確邊界越吻合，分數越高。',
  town: s.scope === 'county' ? '只考這個縣市裡的鄉鎮市區。' : '全島的鄉鎮市區隨機出題，比縣市更考記憶。',
  village: '挑一個你熟悉的鄉鎮，考裡面的村里。',
  landmark: '圈出景點的位置：要把景點圈進去，圈得越小分越高。'
})[s.challenge];
// Describes what expert mode takes away, so the switch says what turning it on means.
function expertHelp(s) {
  if (isTap(s) && s.challenge !== 'landmark') return '界線、地形與道路都拿掉，只剩海岸輪廓。';
  return s.challenge !== 'landmark' ? '拿掉地形、河川與道路，只剩海岸輪廓。' : s.scope === 'county' ? '拿掉地形、河川與道路，只剩縣市外框與鄉鎮界。' : '拿掉地形、河川與道路，只剩縣市邊界。';
}
function countHelp(s, pool) {
  if (s.count === SWEEP) return `${data.regions.find(r => r.id === s.county)?.name || '這個縣市'}的 ${pool} 個鄉鎮市區各點一次，比總共花多少時間。`;
  if (s.count === SURVIVAL && isTap(s)) return `一直出題，${scoreKind(s) === 'pin' ? '差太遠（不到 50 分）' : '點錯'}就算失誤一次；失誤 ${SURVIVAL_LIVES} 次結束，最多 ${SURVIVAL} 題。`;
  if (s.count === SURVIVAL) return `一直出題，${s.challenge === 'landmark' ? '景點沒圈進去' : '分數 50 分以下'}就算失誤一次；失誤 ${SURVIVAL_LIVES} 次結束，最多 ${SURVIVAL} 題。`;
  if (s.challenge === 'county' && s.count === COUNTY_TOUR) return `${COUNTY_TOUR} 縣市各出一次，比總共花多少時間。`;
  return pool < s.count ? `此範圍只有 ${pool} 題，這局就出 ${pool} 題。` : '';
}
function settingsFields(s, whichMode, disabled = false) {
  const counties = data.regions.filter(r => r.level === 'county' && (s.challenge !== 'village' || data.regions.some(v => v.level === 'village' && v.county === r.id)));
  const towns = data.regions.filter(r => r.level === 'town' && r.county === s.county && data.regions.some(v => v.level === 'village' && v.town === r.id));
  const field = (name, label, html) => `<label>${label}<select name="${name}" data-setting ${disabled ? 'disabled' : ''}>${html}</select></label>`;
  const chips = (key, label, values) => `<input type="hidden" name="${key}" data-setting value="${s[key]}"><div class="chips cols-${Math.min(values.length, 4)}" role="group" aria-label="${label}">${values.map(([value, title]) => `<button type="button" class="chip" data-action="choose-setting" data-setting-key="${key}" data-value="${value}" aria-pressed="${String(s[key]) === String(value)}" ${disabled ? 'disabled' : ''}>${title}</button>`).join('')}</div>`;
  const step = (title, body, help = '') => `<div class="step"><p class="step-title">${title}</p>${body}${help ? `<p class="step-help">${help}</p>` : ''}</div>`;
  const pool = available(s).length;
  const countyField = label => field('county', '縣市', options(counties.map(r => r.id), s.county, id => counties.find(r => r.id === id)[label]));
  const scope = s.challenge === 'county' ? '' : s.challenge === 'village'
    ? step('範圍', `<div class="fields">${countyField('label')}${field('town', '鄉鎮市區', options(towns.map(r => r.id), s.town, id => towns.find(r => r.id === id).label))}</div>`)
    : step('範圍', chips('scope', '出題範圍', [['mainland', '全島'], ['county', '指定縣市']]) + (s.scope === 'county' ? `<div class="fields single">${countyField(s.challenge === 'landmark' ? 'name' : 'label')}</div>` : ''));
  // Packs and themes cover the whole island; a single county offers its top 20 or everything.
  const pools = s.challenge !== 'landmark' ? '' : step('題庫', s.scope === 'county'
    ? chips('pool', '題庫', [['popular', '縣市精選 20'], ['all', `全部 ${questionPool({ ...s, pool: 'all' }, data.regions).length} 題`]])
    : chips('pool', '題庫', ['popular', 'trip', 'night', 'oldstreet', 'rail', 'spring', 'all'].map(value => [value, POOL_NAMES[value]])), `這個題庫共 ${pool} 個景點，每局隨機抽題。`);
  const counts = [...data.counts[whichMode], ...(whichMode === 'single' && s.challenge === 'county' ? [COUNTY_TOUR] : []), ...(whichMode === 'single' && sweepAllowed(s) ? [SWEEP] : []), ...(whichMode === 'single' ? [SURVIVAL] : [])];
  const countTitle = n => n === SWEEP ? `全部 ${pool} 題` : n === SURVIVAL ? `生存<span class="hearts" aria-hidden="true">${'♥'.repeat(SURVIVAL_LIVES)}</span>` : s.challenge === 'county' && n === COUNTY_TOUR ? `環島 ${n}` : countLabel(n);
  const tap = isTap(s);
  return (state ? step('玩法', playChips(s, disabled), playHelp(s)) : '')
    + step(tap ? '點什麼' : '圈什麼', chips('challenge', '挑戰類型', [['county', '縣市'], ['town', '鄉鎮市區'], ['village', '家鄉村里'], ['landmark', '知名景點']]), challengeHelp(s))
    + scope + pools
    + (whichMode === 'multi' ? step('房間', `<div class="fields">${field('seconds', '每題時間', options(data.times, s.seconds, n => `${n} 秒`))}${field('capacity', '人數上限', options([2, 3, 4, 5, 6, 7, 8], s.capacity, n => `${n} 人`))}</div>`)
      + (tap ? '' : step('快手加成', chips('speedBonus', '快手加成', [['false', '關閉'], ['true', '開啟']]), speedBonusRule(s.challenge))) : '')
    + step('題數', chips('count', '題數', counts.map(n => [n, countTitle(n)])), countHelp(s, pool))
    + `<div class="expert"><input type="hidden" name="difficulty" data-setting value="${s.difficulty}"><button type="button" class="expert-switch" data-action="choose-setting" data-setting-key="difficulty" data-value="${s.difficulty === 'hard' ? 'easy' : 'hard'}" aria-pressed="${s.difficulty === 'hard'}" ${disabled ? 'disabled' : ''}><span class="expert-track" aria-hidden="true"></span><span class="expert-copy"><strong>高手模式</strong><small>${expertHelp(s)}</small></span></button></div>`;
}
// Circle or tap: two games on one map. At home the switch sits above everything it changes; in a room it is the first step.
function playChips(s, disabled = false) {
  return `<input type="hidden" name="play" data-setting value="${s.play}"><div class="segmented play-switch" role="group" aria-label="玩法">${[['circle', '圈出來'], ['tap', '點一下']].map(([value, title]) => `<button type="button" data-action="choose-setting" data-setting-key="play" data-value="${value}" aria-pressed="${s.play === value}" ${disabled ? 'disabled' : ''}>${title}</button>`).join('')}</div>`;
}
const playHelp = s => isTap(s) ? '看到名字，在地圖上點一下就作答，比誰點得準又快。' : '看到名字，憑印象把範圍圈出來。';
function formSettings(form, base) {
  const result = { ...base };
  for (const el of form.querySelectorAll('[data-setting]')) result[el.name] = ['count', 'seconds', 'capacity'].includes(el.name) ? Number(el.value) : el.name === 'speedBonus' ? el.value === 'true' : el.value;
  return fixSelection(result, state?.mode || mode);
}
function tripNote(s) { return `${challengeScope(data, s)}${s.difficulty === 'hard' ? ' · 高手模式' : ''} · ${s.count === SURVIVAL ? `生存 ${SURVIVAL_LIVES} 命` : `${s.count === SWEEP ? available(s).length : s.count} 題`}`; }
// After a form is rebuilt, put the keyboard back on the same control (see matchControl). When it is gone, for example
// the Remove button of a player who just left, focus goes to the fallback heading instead of a neighbour's control.
function restoreFocus(container, active, fallback) {
  if (!active || container.contains(active)) return;
  const target = matchControl([...container.querySelectorAll('button, input:not([type="hidden"]), select, textarea')], active);
  if (target) target.focus({ preventScroll: true }); else if (fallback) focusHeading(fallback);
}
function renderHome() {
  const active = $('#home-form').contains(document.activeElement) ? document.activeElement : null, tripScroll = $('#home-form .trip-scroll')?.scrollTop || 0;
  show('home');
  if (!atlas && defaultData) {
    atlas = new Atlas($('#home-map'), defaultData, { reducedMotion });
    localAssets.spotlight().then(spots => atlas.show(spots)).catch(error => console.warn('Postcards unavailable', error));
  }
  settings = fixSelection(settings);
  const actualCount = Math.min(settings.count, available(settings).length);
  for (const button of $('#mode-tabs').querySelectorAll('button')) button.setAttribute('aria-pressed', button.dataset.action === `${mode}-mode`);
  const joining = mode === 'multi' && homeEntry === 'join';
  $('#home .home-atlas')?.classList.toggle('is-joining', joining);
  // One-tap trips sit above the form; the form itself already restores the last trip.
  const tap = isTap(settings), title = mode === 'single' ? tap ? '今天點哪裡？' : '今天圈哪裡？' : joining ? '加入朋友的房間' : '建立房間';
  // Alone, the switch sits beside the title and help moves down a row, so the panel is no taller than before.
  const helpLink = '<button type="button" data-action="help" class="text-link">玩法說明</button>', single = mode === 'single';
  const presets = mode !== 'single' ? '' : `<section class="presets" aria-labelledby="presets-title"><div class="presets-head"><h2 id="presets-title">一鍵出發</h2>${helpLink}</div><div class="preset-list">${(tap ? TAP_PRESETS : PRESETS).map(t => `<button type="button" class="preset" data-action="quick-start" data-preset="${t.id}"><strong>${esc(t.title)}</strong><small>${esc(t.note)}</small><span class="preset-go" aria-hidden="true">→</span></button>`).join('')}</div></section>`;
  const go = mode === 'single' ? settings.count === SURVIVAL ? '出發・生存模式' : `出發・${actualCount} 題` : '開房';
  const room = mode !== 'multi' ? `<input type="hidden" name="nickname" value="${esc(nickname)}">` : `<div class="room-fields"><div class="segmented room-entry" role="group" aria-label="多人入口"><button type="button" data-action="entry-join" aria-pressed="${joining}">加入房間</button><button type="button" data-action="entry-create" aria-pressed="${!joining}">建立房間</button></div><label>暱稱<input name="nickname" maxlength="16" required value="${esc(nickname)}" autocomplete="nickname" placeholder="輸入顯示暱稱"></label>${joining ? `<div class="join-inline"><label for="room-code">房號</label><div class="row"><input id="room-code" name="code" form="join" maxlength="6" required autocomplete="off" value="${esc(joinCode)}" placeholder="6 碼房號"><button type="button" class="go-button" data-action="join-room">加入房間 →</button></div></div>` : ''}</div>`;
  $('#home-form').innerHTML = `<form id="setup" class="trip-panel${setupOpen ? ' is-open' : ''}"><div class="trip-head"><h1>${title}</h1>${single ? playChips(settings) : helpLink}</div>${single || joining ? '' : playChips(settings)}${room}
    ${mode === 'single' && !tap ? dailyCard() : ''}${presets}<div class="trip-scroll">${joining ? '' : `${presets ? '<p class="trip-divider"><span>或自己排行程</span></p>' : ''}<div class="settings-fields" id="trip-settings">${settingsFields(settings, mode)}</div>`}</div>${joining ? '' : `<div class="trip-foot"><p class="trip-summary"><span>這趟行程</span><strong>${esc(tripNote(settings))}</strong></p><div class="trip-actions"><button type="button" class="trip-edit" data-action="toggle-setup" aria-controls="trip-settings" aria-expanded="${setupOpen}">${setupOpen ? '收起設定' : '改行程'}</button><button class="go-button" type="submit">${go} →</button></div></div>`}</form>
    ${mode === 'multi' ? '<form id="join" hidden><button type="submit" hidden tabindex="-1"></button></form>' : ''}`;
  $('[data-action="multi-mode"]').textContent = ['coming', 'unavailable'].includes(environment.multiplayer) ? '多人（準備中）' : '多人';
  if (mode === 'multi' && environment.multiplayer !== 'local') {
    const available = environment.multiplayer === 'available' && environment.url;
    const url = available ? new URL(environment.url, location.href) : null;
    const invite = new URLSearchParams(location.search).get('room'); if (url && invite) url.searchParams.set('room', invite);
    $('#setup').outerHTML = `<div class="trip-panel multi-entry"><div class="trip-head"><h1>${available ? '前往多人遊戲' : environment.multiplayer === 'unavailable' ? '多人服務暫時無法使用' : '多人遊戲準備中'}</h1></div><p>多人使用獨立遊戲服務；單人練習可在這裡繼續。</p>${available ? `<a class="entry-link" href="${esc(url.href)}">開啟多人入口 →</a>` : '<button disabled>多人入口尚未開放</button>'}</div>`;
    $('#join')?.remove();
  }
  const scroller = $('#home-form .trip-scroll'); if (scroller) scroller.scrollTop = tripScroll;
  restoreFocus($('#home-form'), active);
}
function paddedBounds(bounds, padding = .25) {
  const dx = (bounds[2] - bounds[0]) * padding, dy = (bounds[3] - bounds[1]) * padding;
  return [bounds[0] - dx, bounds[1] - dy, bounds[2] + dx, bounds[3] + dy].map((n, i) => Math.max(data.playBounds[i % 2], Math.min(data.playBounds[i % 2 + 2], n)));
}
async function fetchView(bounds, detail, progress = () => {}, mpp = 1 / map.view?.scale) {
  vectorController?.abort(); vectorController = new AbortController(); const request = ++vectorRequest;
  const clues = map.clues, signal = vectorController.signal;
  clues.bounds = null; clues.detail = -1;
  const density = Math.min(globalThis.devicePixelRatio || map.dpr || 1, 2);
  const viewKey = localAssets.tileKey?.(bounds, mpp, density) || null;
  vectorView = { bounds, detail, clues, viewKey };
  const current = () => request === vectorRequest && !signal.aborted && map.clues === clues;
  const update = features => {
    if (!current()) return;
    features.sort((a, b) => ({ water: 0, river: 1, road: 2 })[a.kind] - ({ water: 0, river: 1, road: 2 })[b.kind]);
    if (!clues.raster && clues.features?.length === features.length && features.every((f, i) => f === clues.features[i])) return;
    clues.raster = null;
    clues.features = features; clues.generation++; map.render();
  };
  try {
    const ready = (name, promise) => Promise.resolve(promise).then(value => { if (current()) progress(name, true); return value; }, error => { error.clueStage = name; throw error; });
    if (viewKey) {
      const raster = await ready('地形', localAssets.tileView(bounds, mpp, density, signal));
      if (!current()) return;
      if (clues.raster?.key !== raster.key) { clues.raster = raster; clues.features = []; clues.generation++; map.render(); }
      clues.bounds = bounds; clues.detail = detail; clues.viewKey = viewKey; progress('道路與河川', true); $('#clue-status').textContent = ''; return;
    }
    const [features] = await Promise.all([
      ready('道路與河川', localAssets.features(bounds, detail, signal, update)),
      ready('地形', localAssets.clues(detail))
    ]);
    if (!current()) return;
    update(features); clues.bounds = bounds; clues.detail = detail; clues.viewKey = null; $('#clue-status').textContent = '';
  } catch (error) { if (current()) throw error; }
  finally { if (request === vectorRequest) vectorView = null; }
}
async function prepareClues(s, current, progress = () => {}) {
  if (isTap(s)) {
    progress('行政邊界');
    try {
      const { scopeOutline, internalBoundaries, tapRegions } = await localAssets.tapBoundaries(s, new Map(data.regions.map(r => [r.id, r.bounds])));
      if (!current()) return;
      // Expert region games hide every line, so the map does not outline the region under the pin either.
      const lines = s.difficulty === 'easy' || s.challenge === 'landmark';
      Object.assign(map, { scopeOutline: lines ? scopeOutline : null, internalBoundaries: lines ? internalBoundaries : null, tapRegions, tapOutlined: lines });
      progress('行政邊界', true); map.render();
    } catch (error) { error.clueStage = '行政邊界'; throw error; }
  } else if (s.challenge === 'landmark') {
    progress('行政邊界');
    try {
      const boundaries = await localAssets.landmarkBoundaries(s);
      if (!current()) return;
      Object.assign(map, boundaries); progress('行政邊界', true); map.render();
    } catch (error) { error.clueStage = '行政邊界'; throw error; }
  } else map.scopeOutline = map.internalBoundaries = null;
  if (s.difficulty !== 'easy') return;
  progress('地形');
  let clues;
  try { clues = await localAssets.clues(); }
  catch (error) { error.clueStage = '地形'; throw error; }
  if (!current()) return;
  progress('道路與河川');
  if (map.clues !== clues) { map.baseKey = null; map.baseContentKey = null; map.vectorPaths = null; }
  map.clues = clues;
  const extent = extentForSettings(s, data.regions, data.bounds);
  const mpp = Math.max((extent[2] - extent[0]) / 600, (extent[3] - extent[1]) / 400);
  const detail = mpp > 200 ? 0 : mpp > 35 ? 1 : 2, loaded = clues.bounds;
  const viewKey = localAssets.tileKey?.(paddedBounds(extent), mpp, Math.min(globalThis.devicePixelRatio || map.dpr || 1, 2)) || null;
  if (loaded && (clues.viewKey || null) === viewKey && clues.detail >= detail && extent[0] >= loaded[0] && extent[1] >= loaded[1] && extent[2] <= loaded[2] && extent[3] <= loaded[3]) { progress('地形', true); progress('道路與河川', true); return; }
  await fetchView(paddedBounds(extent), detail, progress, mpp);
}
function queueViewportClues() {
  if (!state?.question || state.phase === 'results' || !map.cluesVisible || !map.clues || !map.view || (state.mode === 'multi' && !state.players.find(p => p.id === state.you)?.loaded)) return;
  const bounds = map.visibleBounds().map((n, i) => Math.max(data.bounds[i % 2], Math.min(data.bounds[i % 2 + 2], n)));
  if (bounds[0] >= bounds[2] || bounds[1] >= bounds[3]) { vectorController?.abort(); vectorView = null; vectorViewport = null; clearTimeout(vectorTimer); $('#clue-status').textContent = ''; return; }
  const mpp = 1 / map.view.scale, detail = mpp > 200 ? 0 : mpp > 35 ? 1 : 2, loaded = map.clues.bounds;
  const expanded = paddedBounds(bounds, .2), viewKey = localAssets.tileKey(expanded, mpp, map.dpr);
  const key = `${bounds}:${detail}:${viewKey}`;
  if (vectorViewport?.clues === map.clues && vectorViewport.key === key) return;
  vectorViewport = { clues: map.clues, key }; clearTimeout(vectorTimer);
  if (loaded && (map.clues.viewKey || null) === viewKey && map.clues.detail >= detail && bounds[0] >= loaded[0] && bounds[1] >= loaded[1] && bounds[2] <= loaded[2] && bounds[3] <= loaded[3]) return;
  const pending = vectorView?.bounds;
  if (pending && vectorView.clues === map.clues && (vectorView.viewKey || null) === viewKey && vectorView.detail >= detail && bounds[0] >= pending[0] && bounds[1] >= pending[1] && bounds[2] <= pending[2] && bounds[3] <= pending[3]) return;
  vectorController?.abort(); vectorView = null; vectorRequest++;
  vectorTimer = setTimeout(async () => {
    if (!state?.question || state.phase === 'results') return;
    if (document.activeElement?.dataset.action === 'retry-clues') map.canvas.focus({ preventScroll: true });
    $('#clue-status').textContent = '';
    try { await fetchView(viewKey ? expanded : paddedBounds(bounds, .3), detail, () => {}, mpp); }
    catch (error) { if (error.name !== 'AbortError') $('#clue-status').innerHTML = '地圖載入失敗。 <button type="button" data-action="retry-clues">重試</button>'; }
  }, 180);
}
async function ensureRoomLoaded() {
  if (state.phase === 'results' || (state.mode === 'multi' && state.players.find(p => p.id === state.you)?.loaded && (!state.free || roomLoadReady))) return;
  if (state.local) return;
  const key = `${state.code}:${state.settingsRevision}`;
  if (roomLoadKey === key) return;
  roomLoadKey = key; roomLoadReady = false; roomLoadError = '';
  const current = state;
  const isCurrent = () => state && roomLoadKey === key && state.code === current.code && state.settingsRevision === current.settingsRevision && state.phase !== 'results';
  try {
    await Promise.all([prepareClues(current.settings, isCurrent), socket instanceof MultiplayerHTTP ? socket.loadEngine() : null]);
    if (!isCurrent()) return;
    roomLoadReady = true;
    if (state.free && state.phase !== 'lobby') { renderState(); return; }
    send({ type: 'loaded', revision: current.settingsRevision, versions: socket instanceof MultiplayerHTTP ? socket.versions : undefined, dataVersion: data.manifest.version, rulesVersion: data.rulesVersion,
      terrainSha256: current.settings.difficulty === 'easy' ? map.clues.terrainSha256 : null,
      vectorsSha256: current.settings.difficulty === 'easy' ? map.clues.vectorsSha256 : null });
  } catch (error) {
    if (!isCurrent()) return;
    roomLoadError = error.message; renderState();
  }
}
function roundAsset(asset, player = '') {
  const cache = assets, q = state.question, key = `${asset}:${player}`;
  if (cache.values.has(key)) return cache.values.get(key);
  if (!cache.pending.has(key) && !cache.failed.has(key)) {
    cache.pending.add(key);
    const query = new URLSearchParams({ code: state.code, question: q.id, asset, player });
    (socket instanceof MultiplayerHTTP ? socket.roundAsset(asset, player).then(value => ({ ok: true, json: async () => value })) : fetch(`/api/round?${query}`, { signal: cache.controller?.signal, headers: { 'X-Circle-Release': releaseId, Authorization: `Bearer ${session.token}` } })).then(async response => {
      if (!response.ok) throw new Error('揭曉資料載入失敗');
      const value = await response.json(); cache.values.set(key, value);
      if (asset === 'comparison') cache.values.set('neutral:', value.neutral);
    }).catch(error => { if (error.name !== 'AbortError') cache.failed.add(key); }).finally(() => {
      cache.pending.delete(key); if (assets === cache && state?.question?.id === cache.id && state.phase.startsWith('reveal')) renderState();
    });
  }
  return null;
}
function resetAssets(id = null) {
  assets.controller?.abort(); assets = { id, values: new Map(), pending: new Set(), failed: new Set(), controller: new AbortController() };
}
function resetReviews() {
  reviewController.abort(); reviewController = new AbortController(); reviews = new Map(); reviewPending = new Map(); reviewFailed = new Set(); resultKey = null;
}
function reviewAsset(id) {
  if (reviews.has(id)) return reviews.get(id);
  // At most ten rounds per game; two in flight also bounds a results-page refresh.
  if (reviewPending.size < 2 && !reviewPending.has(id) && !reviewFailed.has(id)) {
    const cache = reviews, pending = reviewPending, failed = reviewFailed;
    const query = new URLSearchParams({ code: state.code, question: id, asset: 'review' });
    const request = (state.local ? solo.review(id).then(value => ({ ok: true, json: async () => value })) : fetch(`/api/round?${query}`, { signal: reviewController.signal, headers: { 'X-Circle-Release': releaseId, Authorization: `Bearer ${session.token}` } })).then(async response => {
      if (!response.ok) throw new Error('揭曉資料載入失敗');
      cache.set(id, await response.json());
    }).catch(error => { if (error.name !== 'AbortError') failed.add(id); }).finally(() => {
      pending.delete(id); if (reviews === cache && state && ['results', 'reveal-scores'].includes(state.phase)) renderState();
    });
    pending.set(id, request);
  }
  return null;
}
function notices() { return `<div class="room-notices" role="status">${state.notices.slice(state.phase === 'lobby' ? -3 : -2).map(n => `<p>${esc(n.text)}</p>`).join('')}</div>`; }
function playerIdentity(player) {
  const duplicate = state.players.some(p => p.id !== player.id && !p.left && p.name === player.name);
  return `${esc(player.name)}${player.id === state.you ? '（你）' : ''}${duplicate ? ` <small>${esc(player.id.slice(0, 4))}</small>` : ''}`;
}
function settingsSummary(s, count = Math.min(s.count, available(s).length)) {
  return `${challengeScope(data, s)}${expertNote(s)} · ${s.count === SURVIVAL ? `生存模式・作答 ${count} 題` : `${count} 題`} · ${s.seconds == null ? '不限時' : `每題 ${s.seconds} 秒`}${s.speedBonus ? ' · 快手加成' : ''}`;
}
function waitingStatus() {
  const q = state.question, me = state.players.find(p => p.id === state.you);
  if (state.phase === 'error') return state.error;
  if (q.checking) return '計分中…';
  if (state.free && !me.submitted) return '送出中…';
  const players = state.players.filter(p => !p.spectator && (state.free || !p.left));
  const received = players.filter(p => p.submitted || (!state.free && p.id === state.you && q.locked)).length;
  return received < players.length ? '等待其他玩家…' : '即將揭曉…';
}
function ranking(rows, title, cumulative = false) {
  return `<div class="table-wrap"><table class="${cumulative ? 'cumulative-ranking' : ''}" aria-label="${esc(title)}"><thead><tr><th>名次／玩家</th><th>${cumulative ? '總積分' : '積分'}</th>${cumulative ? '' : `<th>${inPoints(scoreKind(state.settings)) ? '得分' : '吻合度 %'}</th>${isTap(state.settings) ? '<th>用時</th>' : ''}`}</tr></thead><tbody>${rows.map(p => {
    const live = state.players?.find(x => x.id === p.id);
    const seenBadge = !cumulative && live && !live.spectator && !live.left && live.seen ? '<span class="seen-badge" title="已按我看完了">✓</span>' : '';
    return `<tr class="${p.id === state.you ? 'is-you' : ''} ${focus === p.id ? 'is-focused' : ''}" data-action="compare" data-player="${p.id}"><td><div class="rank-identity"><span class="rank-num">${p.rank == null ? '—' : p.rank + '.'}</span><button type="button" class="rank-player player-name" data-action="compare" data-player="${p.id}" aria-pressed="${focus === p.id}" title="${esc(p.name)}${p.id === state.you ? '（你）' : ''}${p.left ? '（已離開）' : ''}" data-text-color="${p.color}"><i class="dot" data-color="${p.color}"></i><span class="rank-label">${playerIdentity(p)}${p.left ? '（已離開）' : ''}</span></button>${seenBadge}</div></td><td>${p.points}</td>${cumulative ? '' : `<td>${Number.isFinite(p.score) ? scoreNumber(p.score, scoreKind(state.settings)) : '—'}</td>${isTap(state.settings) ? `<td>${Number.isFinite(p.time) ? p.time.toFixed(1) : '—'}</td>` : ''}`}</tr>`;
  }).join('')}</tbody></table></div>`;
}
function send(value) {
  if (state?.local) {
    if (value.type === 'next') solo.next(value.questionId);
    else if (value.type === 'skip-question') solo.submit(value.questionId, true).catch(error => message(error.message));
    else if (value.type === 'retry') solo.retry().catch(error => message(error.message));
    return true;
  }
  if (socket?.readyState !== 1) { message('連線中斷，圈選尚未送出；請等待重連。'); return false; }
  return socket.send(JSON.stringify(value)) ?? true;
}
function savedSession(stored, invite) {
  let saved; try { saved = stored ? JSON.parse(stored) : null; } catch { return null; }
  return saved && (!invite || (saved.mode === 'multi' && saved.code === invite)) ? saved : null;
}
function persistSession(value) {
  try { if (value) sessionStorage.setItem('circle-session', JSON.stringify(value)); else sessionStorage.removeItem('circle-session'); } catch {}
}
function connect(hello) {
  clearTimeout(reconnectTimer); if (socket) { socket.intentional = true; socket.close(); }
  $('#connection').textContent = '連線中…';
  const ws = socket = new MultiplayerHTTP({ releaseId, manifest: staticManifest, data: defaultData, capture: () => map.points });
  ws.onopen = () => { roomLoadKey = null; roomLoadReady = false; ws.send(JSON.stringify({ ...hello, transportVersion: 1 })); };
  ws.onmessage = event => {
    if (ws !== socket || ws.intentional) return;
    const value = JSON.parse(event.data);
    if (value.type === 'session') { session = value; persistSession(value); }
    else if (value.type === 'sync') { clockOffset = value.serverNow - Date.now(); }
    else if (value.type === 'state') {
      const reconnecting = $('#connection').textContent !== '已連線';
      if (reconnecting) clearMessage();
      state = value;
      if (reconnecting && value.question) draftSync.reset(value.question.id, value.question.revision, value.question.points || []);
      clockOffset = value.serverNow - Date.now(); $('#connection').textContent = '已連線'; renderState();
      if (session) { session.mode = value.mode; session.settings = value.settings; persistSession(session); }
      if (reconnecting && state.phase === 'answering' && !state.free) flushDraft(false, true);
    } else if (value.type === 'ack' && ['draft', 'submit'].includes(value.action)) {
      if (value.questionId && value.questionId !== state?.question?.id) return;
      draftSync.ack(value); revision = Math.max(revision, value.revision || 0);
      if (value.resync && !value.locked && !value.checking) { flushDraft(false, true); return; }
      if (state?.question && (value.locked || value.checking !== undefined)) { state.question.locked = Boolean(value.locked || value.checking); state.question.checking = Boolean(value.checking && !value.locked); }
      if (value.locked && state?.mode === 'multi') $('#submit').textContent = '✓ 已寄出・等待其他人…';
    } else if (value.type === 'left' || value.type === 'removed') {
      leaveHome();
      if (value.message) message(value.message);
      if (value.code === 'version_mismatch') {
        const reload = document.createElement('button');
        reload.type = 'button'; reload.dataset.action = 'reload-page'; reload.textContent = '重新整理';
        $('#error').append(reload);
      }
    }
    else if (value.type === 'info') message(value.message, 'info');
    else if (value.type === 'error') {
      if (hello.type === 'resume' && $('#connection').textContent !== '已連線') leaveHome();
      if (state?.phase === 'answering' && !state.free) $('#submit').disabled = !map.editable || map.points.length < 3;
      message(value.message);
      if (!state) { ws.intentional = true; ws.close(); persistSession(null); session = null; $('#connection').textContent = '已就緒'; }
    }
  };
  ws.onclose = event => {
    if (ws !== socket || ws.intentional) return;
    if (event.code === 4001) { leaveHome(); message('此遊戲已在另一個分頁開啟，本分頁已停止重連。'); return; }
    $('#connection').textContent = '離線，等待重連';
    map.editable = false;
    syncStrokeButtons(); $('#clear').disabled = true; $('#skip-question').disabled = true;
    message('連線中斷，正在重連；圈選已保留，倒數繼續。');
    if (session) reconnectTimer = setTimeout(() => connect({ type: 'resume', code: session.code, token: session.token }), 1500);
  };
  ws.onerror = () => { $('#connection').textContent = '連線失敗'; };
}
function leaveHome() {
  solo?.stop(); solo = null;
  bootstrapGeneration++; bootstrapEngine?.close(); bootstrapEngine = null; bootstrappingLocal = false;
  autoStart = false; roomLoadKey = null; roomLoadReady = false; roomLoadError = ''; resetAssets(); resetReviews(); vectorController?.abort(); vectorView = null; vectorViewport = null; clearTimeout(vectorTimer);
  if (socket) { socket.intentional = true; socket.close(); }
  clearTimeout(reconnectTimer); clearTimeout(draftTimer); persistSession(null); session = null;
  if (state) { if (!state.daily) settings = { ...state.settings }; mode = state.mode; } state = null; lastQuestion = null; lastPhase = null; $('#connection').textContent = ''; renderHome();
}
function renderLobby() {
  show('lobby'); const me = state.players.find(p => p.id === state.you), host = state.hostId === state.you;
  $('#lobby').setAttribute('aria-label', state.mode === 'single' ? '單人地圖準備' : '多人房間');
  const loaded = me.loaded && ((state.mode === 'multi' && !state.free) || roomLoadReady);
  const participants = state.players.filter(p => !p.spectator && !p.left), ready = participants.filter(p => p.online && p.loaded && p.ready).length;
  const othersReady = participants.every(p => p.online && p.loaded && (p.ready || (host && p.id === state.you && loaded)));
  const canStart = loaded && participants.length >= (state.mode === 'single' ? 1 : 2) && (ready === participants.length || (host && !me.spectator && othersReady));
  const pending = participants.filter(p => p.id !== state.hostId && (!p.online || !p.loaded || !p.ready)).length;
  const status = roomLoadError || (!loaded ? '載入地圖中…' : host ? participants.length < 2 ? '至少需要 2 人' : !canStart ? `還差 ${pending} 人準備` : '' : me.ready ? '已準備，等待房主開始。' : '');
  const lobbyMarkup = state.mode === 'single' ? `<div class="card"><h1>準備單人挑戰</h1><p role="status">${roomLoadError ? esc(roomLoadError) : loaded ? '地圖已就緒，即將開始。' : '載入地圖中…'}</p>${roomLoadError ? `<button data-action="retry-load">重試載入</button><form id="room-settings"><div class="settings-fields">${settingsFields(state.settings, 'single')}</div></form>` : ''}<button data-action="leave">返回設定</button></div>` : `<div class="row lobby-head"><h1>多人房間</h1><div class="spacer"></div><button data-action="leave">離開房間</button></div><div class="lobby-grid"><div class="card lobby-room"><div class="row invite-row"><div><p>房號 <code class="room-code">${esc(state.code)}</code></p><button data-action="copy-invite">複製邀請連結</button></div>${inviteQr(state.code)}</div><span id="invite-status" class="sr-only" role="status"></span><p id="manual-invite" hidden><label>邀請連結（請選取複製）<input id="invite-url" type="url" readonly></label></p>
    <p class="room-summary">參賽 ${participants.length}／${state.settings.capacity} 人</p>
    ${state.players.filter(p => !p.left).map(p => `<div class="player"><span class="player-name" data-text-color="${p.color}"><i class="dot" data-color="${p.color}"></i>${playerIdentity(p)}${p.id === state.hostId ? '（房主）' : ''}</span><span>${!p.online ? '離線' : !p.loaded || (p.id === state.you && !loaded) ? '載入地圖中' : p.spectator ? '觀戰' : p.ready ? '已準備' : p.id === state.hostId ? '已載入' : '未準備'}</span>${host && p.id !== state.you ? `<button data-action="kick" data-player="${p.id}" aria-label="移除 ${esc(playerLabel(p, state.players))}">移除</button>` : ''}</div>`).join('')}
    <p class="load-status" role="status">${esc(status)}</p>${roomLoadError ? '<button data-action="retry-load">重試載入</button>' : ''}
    <div class="row lobby-actions">${host ? `<button class="primary" data-action="start" ${canStart ? '' : 'disabled'}>開始遊戲</button>` : `<button class="primary" data-action="ready" ${me.spectator || !loaded ? 'disabled' : ''}>${me.ready ? '取消準備' : '我準備好了'}</button>`}</div>${notices()}</div>${host ? `<form id="room-settings" class="card lobby-settings"><h2>本局設定</h2><div class="settings-fields">${settingsFields(state.settings, state.mode)}</div></form>` : `<section class="room-settings-summary" aria-label="本局設定"><h2>本局設定</h2><p>${esc(settingsSummary(state.settings))}</p></section>`}</div>`;
  // Polling re-renders the lobby every few seconds; rebuilding unchanged markup would steal focus from the settings form.
  const lobby = $('#lobby');
  if (lobbyMarkup !== lobbyRender.markup || lobby.firstElementChild !== lobbyRender.node) {
    const active = lobby.contains(document.activeElement) ? document.activeElement : null, settingsScroll = lobby.querySelector('.lobby-settings')?.scrollTop || 0;
    lobby.innerHTML = lobbyMarkup; lobbyRender = { markup: lobbyMarkup, node: lobby.firstElementChild };
    const settingsPanel = lobby.querySelector('.lobby-settings'); if (settingsPanel) settingsPanel.scrollTop = settingsScroll;
    restoreFocus(lobby, active, '#lobby h1');
  }
  for (const el of $('#lobby').querySelectorAll?.('[data-color]') || []) el.style.backgroundColor = tone(el.dataset.color);
  for (const el of $('#lobby').querySelectorAll?.('[data-text-color]') || []) el.style.color = tone(el.dataset.textColor);
  if (autoStart && state.mode === 'single' && loaded) {
    if (!me.ready) send({ type: 'ready', ready: true }); else { autoStart = false; send({ type: 'start' }); }
  }
}
function renderState() {
  if (state.phase === 'results') {
    clearTimeout(vectorTimer); vectorController?.abort(); roomLoadKey = null; roomLoadReady = false;
    renderResults(); return;
  }
  ensureRoomLoaded();
  if (state.phase === 'lobby') { if (reviews.size || reviewPending.size || reviewFailed.size) resetReviews(); renderLobby(); return; }
  show('play'); const q = state.question, me = state.players.find(p => p.id === state.you);
  const comparisonButtons = '#compare button, #ranking-tabs button, #round-rankings button';
  const activeComparison = [...document.querySelectorAll(comparisonButtons)].indexOf(document.activeElement);
  const single = state.mode === 'single', tap = isTap(state.settings), kind = scoreKind(state.settings), landmark = state.settings.challenge === 'landmark', scored = state.phase === 'reveal-scores', newQuestion = lastQuestion !== q.id;
  if (newQuestion) { playersExpanded = false; rankingView = 'round'; }
  const answering = ['countdown', 'answering'].includes(state.phase);
  const panelVisible = single ? scored : !answering || playersExpanded;
  $('#result-panel').hidden = !panelVisible;
  $('#multiplayer-panel').hidden = single;
  $('#single-result').hidden = !single || !scored;
  $('#play').classList.toggle('has-panel', panelVisible);
  $('#play').classList.toggle('is-answering', answering);
  $('#play').classList.toggle('is-reveal', scored);
  $('#play').classList.toggle('is-landmark', landmark || tap);
  $('#play').classList.toggle('is-tap', tap);
  $('#play').classList.toggle('is-single', single);
  $('#players-toggle').hidden = single || !answering;
  $('#players-toggle').setAttribute('aria-expanded', String(playersExpanded));
  $('#players-toggle').textContent = `玩家 (${state.players.filter(p => !p.spectator && !p.left).length})`;
  // Before the map fits a new question: the switch is part of the bottom controls the fit leaves room for.
  syncTouchInput(); $('#input-switch').hidden = !answering || tap || !coarsePointer();
  map.resize();
  map.cluesVisible = state.settings.difficulty === 'easy';
  map.countiesVisible = false;
  if (!landmark && !tap) map.scopeOutline = map.internalBoundaries = null;
  if (!tap) map.tapRegions = null;
  map.tapDone = tap && q.done ? new Map(q.done) : null;
  map.strokeColor = single ? null : me?.color || null;
  if (newQuestion) {
    clearTimeout(draftTimer); lastQuestion = q.id; revision = q.revision; finalFlush = false; focus = null;
    resetAssets(q.id); draftSync.reset(q.id, q.revision, q.points || []);
    $('#play').classList.remove('result-collapsed');
    map.points = q.points || []; map.beforeStroke = null; map.reveal = null; map.mode = 'draw'; map.keyboardDrawing = state.local && !q.closed; map.resetGestures(); map.fit(q.extent);
    for (const el of document.querySelectorAll('.tools button')) el.setAttribute('aria-pressed', el.dataset.action === 'draw');
  }
  if (!['answering', 'countdown'].includes(state.phase) && q.points) map.points = q.points;
  const lives = state.lives ?? null, questionNumber = q.count == null ? `第 ${q.number} 題 · ${'♥'.repeat(lives ?? 0)}${'♡'.repeat(SURVIVAL_LIVES - (lives ?? 0))}` : `第 ${q.number}／${q.count} 題${me.spectator ? '・觀戰' : ''}`;
  if ($('#q-number').textContent !== questionNumber) $('#q-number').textContent = questionNumber;
  if ($('#q-name').textContent !== questionName(q)) $('#q-name').textContent = questionName(q);
  if (newQuestion) focusHeading('#q-name');
  const reveal = state.phase.startsWith('reveal');
  if (reveal) map.mode = 'move';
  $('.target-kicker').hidden = !answering;
  $('.target-kicker').textContent = tap ? tapKicker() : landmark ? landmarkKicker() : '圈出行政區範圍';
  $('.tools').hidden = !answering || tap;
  $('.play-tip').textContent = tap ? '點一下地圖放圖針，再點一次就會移過去。拖曳移動地圖、滾輪縮放。選好了按「就是這裡」，就會蓋上郵戳、揭曉答案。' : PLAY_TIP;
  if (newQuestion && answering) { if ((tap ? tapTutorialPending : tutorialPending) && single && q.number === 1) openTutorial(true); else touchHint(); }
  $('#timer-pill').hidden = !answering && (single || (state.free && !(scored && q.nextAt)));
  for (const el of document.querySelectorAll('.tools button')) el.setAttribute('aria-pressed', el.dataset.action === map.mode);
  if (scored && (newQuestion || lastPhase !== state.phase)) focus = single ? state.you : null;
  const review = single && scored ? reviewAsset(q.id) : null;
  const drawings = single ? review ? [{ ...me, points: review.points }] : [] : reveal ? roundAsset('drawings') || [] : [];
  const target = landmark ? null : single ? review?.target : scored || state.phase === 'reveal-answer' ? roundAsset('target') : null;
  const targetPoint = !landmark ? null : single ? review?.targetPoint : scored || state.phase === 'reveal-answer' ? roundAsset('targetPoint') : null;
  const preloadPlayer = !single && scored ? focus || state.you : null;
  const hasComparison = preloadPlayer && (!state.free || q.results?.[preloadPlayer]?.status === 'ok');
  if (state.free && scored) roundAsset('neutral');
  const preloadedDetail = hasComparison ? roundAsset('comparison', preloadPlayer) : null;
  const detail = focus ? preloadedDetail : null;
  const comparisonReady = single ? Boolean(review) : (assets.values.has('drawings:') && (state.phase === 'reveal-drawings' || assets.values.has(landmark ? 'targetPoint:' : 'target:')) &&
    (!scored || (assets.values.has('neutral:') && (!focus || !hasComparison || Boolean(detail)))));
  // Tap games: the gap line belongs to the player in focus, or to you when everyone is shown.
  const tapDetail = !tap ? null : single ? review?.results[state.you]?.tap : (detail || preloadedDetail)?.tap, tapPoint = tap ? drawings.find(p => p.id === (single ? state.you : preloadPlayer))?.points?.[0] : null;
  map.reveal = reveal && tap ? { tap: true, players: single ? drawings.map(p => ({ ...p, color: null })) : drawings, target, targetPoint, landmark: null, focus,
    lines: tapPoint && tapDetail?.nearestPoint && tapDetail.distanceM > 0 ? [[tapPoint, tapDetail.nearestPoint]] : [] }
    : reveal ? { players: single ? drawings.map(p => ({ ...p, color: null })) : drawings, target, targetPoint,
    landmark: single ? review?.results[state.you]?.landmark : detail?.landmark || (preloadPlayer === state.you ? preloadedDetail?.landmark : null),
    results: single ? landmark && review ? { [state.you]: { ...review.results[state.you], answer: review.answer } } : review?.results : detail ? { [focus]: detail } : null,
    neutral: single ? review?.neutral || [] : detail?.neutral || assets.values.get('neutral:') || [], focus } : null;
  // Once per question, when everything to compare has arrived: bring the answer and the marks into view together.
  if (scored && comparisonReady && glided !== q.id) { glided = q.id; revealView(true); }
  const fitLabel = (landmark || tap) && scored ? tap ? '查看答案與圖針' : '查看目標與圈選' : '回到完整地圖';
  $('[data-action="home-map"]').setAttribute('aria-label', fitLabel); $('[data-action="home-map"]').title = fitLabel;
  map.editable = state.phase === 'answering' && me.loaded && (!(single || state.free) || roomLoadReady) && !q.locked && !me.spectator && !me.left && !state.readonly && (state.local || socket?.readyState === 1) && (q.deadline === null || now() < q.deadline);
  if (!map.cluesVisible) $('#clue-status').textContent = '';
  else if (single && !roomLoadReady) $('#clue-status').innerHTML = roomLoadError ? `${esc(roomLoadError)} <button data-action="retry-load">重試</button>` : '';
  // Circle games name the enclosed city that does not count; in a tap game that would give the answer away.
  $('#map-context').textContent = !tap && q.neutralNames?.length ? `${q.neutralNames.join('、')}不計分` : '';
  const collapsed = $('#play').classList.contains('result-collapsed');
  if ($('#multi-toggle-result')) {
    $('#multi-toggle-result').hidden = single || !reveal;
    $('#multi-toggle-result').setAttribute('aria-expanded', String(!collapsed));
    $('#multi-toggle-result').textContent = collapsed ? '展開' : '收合';
  }
  $('#players').innerHTML = state.players.map(p => {
    const isDone = p.submitted || (!state.free && p.id === state.you && q.locked);
    const statusText = q.voided ? '本題作廢' : q.results?.[p.id]?.status === 'forced_missing' ? '未交卷 · 0 分' : q.results?.[p.id] ? score(q.results[p.id].score) : p.left ? '已離開' : p.submitted ? '✓ 已寄出' : p.id === state.you && q.checking ? '計分中…' : '等待結果';
    return `<div class="player"><span class="player-name" data-text-color="${p.color}"><i class="dot" data-color="${p.color}"></i>${playerIdentity(p)}</span><span class="score ${!q.results?.[p.id] && isDone ? 'status-done' : ''}">${answering && !q.locked ? '' : statusText}</span></div>`;
  }).join('');
  $('#players').hidden = scored;
  const cumulative = rankingView === 'total';
  $('#ranking-tabs').hidden = single || !scored;
  $('#ranking-tabs').innerHTML = scored && !single ? [['round', '本題'], ['total', '累積']].map(([view, label]) => `<button type="button" id="rank-tab-${view}" role="tab" data-action="ranking-view" data-view="${view}" aria-controls="ranking-view" aria-selected="${rankingView === view}" tabindex="${rankingView === view ? 0 : -1}">${label}</button>`).join('') : '';
  $('#round-rankings').innerHTML = scored && !single ? `${q.voided ? '<p role="status">計分失敗，本題不計分。</p>' : ''}<div id="ranking-view" role="tabpanel" aria-labelledby="rank-tab-${cumulative ? 'total' : 'round'}">${ranking(cumulative ? state.cumulativeStandings : state.roundStandings, cumulative ? '累積排名' : '本題名次', cumulative)}</div>` : '';
  $('#room-feedback').innerHTML = !single ? `${notices()}<p id="seen-status" role="status"></p>${!me.loaded || (state.free && !roomLoadReady) ? `<p>${roomLoadError ? esc(roomLoadError) : '載入地圖中…'}</p>${roomLoadError ? '<button data-action="retry-load">重試載入</button>' : ''}` : ''}` : '';
  $('#compare').innerHTML = reveal ? `<button type="button" data-action="compare" data-player="" aria-pressed="${!focus}">比較全部</button>` : '';
  for (const el of document.querySelectorAll('[data-color]')) el.style.backgroundColor = tone(el.dataset.color);
  for (const el of document.querySelectorAll('[data-text-color]')) el.style.color = tone(el.dataset.textColor);
  const focusedLandmark = detail?.landmark || preloadedDetail?.landmark;
  const focusedResult = q.results?.[preloadPlayer];
  const focusedTap = detail?.tap || preloadedDetail?.tap;
  $('#landmark-detail').hidden = single || !scored || !(landmark || tap) || !focusedResult || (hasComparison && !(tap ? focusedTap : focusedLandmark) && !q.voided);
  $('#landmark-detail').textContent = focusedResult ? `${focus && focus !== state.you ? `${state.players.find(p => p.id === focus)?.name || ''}：` : ''}${tap ? tapFeedback({ ...focusedResult, voided: q.voided, tap: focusedTap }, kind, tappedName(tapPoint), !focus || focus === state.you ? '你' : '') : landmarkFeedback({ ...focusedResult, voided: q.voided, landmark: focusedLandmark })}` : '';
  $('#submit').hidden = !['countdown', 'answering'].includes(state.phase); syncStrokeButtons();
  $('#submit').textContent = !single && state.phase === 'answering' && q.checking ? '計分中…' : !single && state.phase === 'answering' && q.locked ? '✓ 已寄出' : tap ? '就是這裡 →' : '寄出 →';
  $('#clear').disabled = !map.editable && !(state.local && state.phase === 'error');
  $('#clear').hidden = !(state.local && state.phase === 'error');
  $('#undo').hidden = tap || state.phase !== 'answering';
  $('#reveal-status').innerHTML = reveal ? (single ? reviewFailed.has(q.id) : assets.failed.size) ? '<span>答案載入失敗，成績已保留。</span> <button data-action="retry-reveal">重試</button>' : !comparisonReady ? '載入答案中…' : '' : '';
  $('#reveal-status').dataset.ready = String(reveal && comparisonReady);
  $('#seen').hidden = state.free || state.mode === 'single' || state.phase !== 'reveal-scores' || me.spectator; $('#seen').disabled = me.seen || !comparisonReady;
  $('#seen').textContent = me.seen ? '已看完，等待其他人' : '我看完了';
  $('#next').hidden = state.mode !== 'single' || state.phase !== 'reveal-scores'; $('#next').disabled = false;
  $('#next').textContent = (q.count == null ? state.lives === 0 || q.left === 0 : q.number === q.count) ? '看整局成績' : '下一題';
  $('#skip-question').hidden = state.mode !== 'single' || state.phase !== 'answering'; $('#skip-question').disabled = !map.editable;
  $('#force').hidden = state.mode === 'single' || state.hostId !== state.you || (!['scoring', 'error', 'reveal-scores'].includes(state.phase));
  $('#force').dataset.action = state.free && state.phase !== 'reveal-scores' ? 'force-settle' : 'force-next';
  if (state.free) { $('#force').disabled = state.phase !== 'reveal-scores' && now() < q.deadline + 10000; $('#force').textContent = state.phase === 'reveal-scores' ? (q.number === q.count ? '看整局成績' : '下一題') : '強制結算'; }
  $('#retry').hidden = state.phase !== 'error' || (!state.free && state.hostId !== state.you);
  $('#retry').textContent = state.localFailure === 'upload' ? '重新送出' : '重新計分';
  $('#report-failure').hidden = !state.free || !state.canReportFailure;
  $('#failure-note').hidden = $('#report-failure').hidden;
  $('#force').classList.toggle('primary', scored && state.free);
  if (single && scored) {
    const result = q.results[state.you];
    if (tap) {
      $('#single-result').innerHTML = `<div class="score-big"><span class="count" data-kind="${kind}" data-value="${result.score}">${scoreNumber(countedScore(q.id, result.score), kind)}</span><small>分</small></div><p class="landmark-verdict">${esc(tapFeedback(result, kind, tappedName(review?.points?.[0])))}</p><p class="score-message">${seconds(result.elapsed)}</p>${survivalNote(result)}${state.settings.challenge !== 'county' ? revealPlace(q) : ''}`;
    } else if (landmark) {
      $('#single-result').innerHTML = `<div class="score-big"><span class="count" data-value="${result.score}">${countedScore(q.id, result.score).toFixed(2)}</span><small>分</small></div><p class="landmark-verdict">${esc(landmarkFeedback(result))}</p><p class="score-message">${seconds(result.elapsed)}</p>${survivalNote(result)}${revealPlace(q)}`;
    } else $('#single-result').innerHTML = `<div class="result-head single-result-head"><button type="button" class="quiet" data-action="toggle-result" aria-controls="single-result-details" aria-expanded="${!collapsed}">${collapsed ? '展開' : '收合'}</button></div><div class="score-big"><span class="count" data-value="${result.score}">${countedScore(q.id, result.score).toFixed(2)}</span><small>% 吻合度</small></div><p class="score-message">${result.status === 'skipped' ? '已跳過 · ' : missText(q.id, result, review)}${seconds(result.elapsed)}</p>${survivalNote(result)}<div id="single-result-details" class="result-details"><div class="breakdown" aria-label="占聯集面積的比例">${[['hit', '圈對'], ['extra', '多圈'], ['miss', '漏圈']].map(([key, label]) => `<div class="breakdown-row"><span>${label}</span><meter min="0" max="100" value="${result.breakdown[key]}" aria-label="${label}占聯集面積"></meter><strong>${result.breakdown[key].toFixed(2)}%</strong></div>`).join('')}</div></div>`;
  }
  // One stamp per round for the player: verdict, score, and for multiplayer the points earned.
  const mine = q.results?.[state.you], stampEl = $('#stamp'), showStamp = Boolean(scored && mine && !me.spectator);
  if (showStamp) {
    const verdict = stampVerdict({ ...mine, voided: q.voided, landmark: mine.landmark || (preloadPlayer === state.you ? preloadedDetail?.landmark : undefined) }, kind);
    if (single) { if (trail.code !== state.code) trail = { code: state.code, marks: new Map(), html: '' }; trail.marks.set(q.number, { tier: verdict.tier, score: mine.score }); }
    const earned = single ? null : state.roundStandings?.find(p => p.id === state.you)?.points;
    const line = Number.isFinite(earned) ? `+${earned} 點` : questionName(q);
    const key = `${q.id}:${verdict.tier}:${mine.score}:${line}`;
    if (stampEl.dataset.key !== key) {
      const pressed = !stampEl.dataset.key?.startsWith(`${q.id}:`);
      stampEl.dataset.key = key; stampEl.className = `stamp tier-${verdict.tier}${verdict.label.length > 2 ? ' is-long' : ''}`; stampEl.style.setProperty('--tilt', `${stampTilt(q.id)}deg`);
      stampEl.querySelector('.stamp-verdict').textContent = verdict.label;
      stampEl.querySelector('.stamp-score').textContent = score(mine.score);
      stampEl.querySelector('.stamp-place').textContent = line;
      stampEl.querySelector('.stamp-date').textContent = stampDate();
      if (pressed) { void stampEl.offsetWidth; stampEl.classList.add('is-pressed'); sound.play(stampSound(verdict.tier)); haptic('stamp'); }
    }
  } else stampEl.dataset.key = '';
  stampEl.hidden = !showStamp;
  renderTrail(q); renderEstimate();
  $('#map-overlay').hidden = !['countdown', 'scoring', 'error'].includes(state.phase);
  $('#map-overlay').classList.toggle('is-countdown', state.phase === 'countdown');
  $('#map-overlay').textContent = state.phase === 'countdown' ? String(Math.max(0, Math.ceil((q.start - now()) / 1000))) : state.phase === 'error' ? state.error : state.phase === 'scoring' ? (state.free ? waitingStatus() : '計分中…') : '';
  if (activeComparison >= 0) document.querySelectorAll(comparisonButtons)[activeComparison]?.focus({ preventScroll: true });
  lastPhase = state.phase; map.render(); updateClock();
  if (tap && single && scored) autoNext(q);
}
// Sweeps and tours move on by themselves after a right answer, so a run keeps its rhythm; a wrong one waits to be studied.
function autoNext(q) {
  if (![SWEEP, COUNTY_TOUR].includes(state.settings.count) || !q.results?.[state.you]?.tap?.hit || autoNextFor === q.id) return;
  autoNextFor = q.id;
  setTimeout(() => { if (state?.local && state.phase === 'reveal-scores' && state.question?.id === q.id && !document.querySelector('dialog[open]')) send({ type: 'next', questionId: q.id }); }, 1100);
}
// The map view of a reveal: the answer with every mark shown (or the one in focus).
function revealView(smooth = false) {
  const r = map.reveal, points = (r?.players || []).filter(p => !r.focus || r.focus === p.id).flatMap(p => p.points || []);
  if (!r || (!points.length && !r.target?.length && !r.targetPoint)) return;
  const bounds = revealBounds(r.target, points, r.targetPoint, state.question.extent);
  if (smooth) map.glide(bounds); else map.fit(bounds);
}
function updateClock() {
  if (socket instanceof MultiplayerHTTP) socket.tick();
  if (!state?.question || ['lobby', 'results'].includes(state.phase)) return;
  const q = state.question, time = now();
  const remain = ['countdown', 'answering'].includes(state.phase) ? Math.max(0, Math.ceil(((state.phase === 'countdown' ? q.start : q.deadline) - time) / 1000)) : null;
  if (state.phase === 'countdown' && $('#map-overlay').textContent !== String(remain)) $('#map-overlay').textContent = String(remain);
  timerCue(q, remain, time);
  const nextRemain = state.phase === 'reveal-scores' && q.nextAt ? Math.max(0, Math.ceil((q.nextAt - time) / 1000)) : null;
  if ($('#timer-prefix')) $('#timer-prefix').textContent = state.mode === 'single' ? (state.phase === 'reveal-scores' ? '本題用時' : '') : ({ countdown: '準備', answering: q.locked ? '已寄出・倒數' : '倒數', scoring: '', 'reveal-scores': '' })[state.phase] || '';
  $('#clock').textContent = state.mode === 'single' && state.phase === 'answering' ? '不限時' : state.mode === 'single' && state.phase === 'reveal-scores' ? seconds(q.results[state.you].elapsed) : remain !== null ? String(remain) : state.phase === 'scoring' ? (state.free && !q.checking ? '等待結果' : '計分中…') : state.phase === 'reveal-scores' ? (nextRemain !== null ? `${nextRemain} 秒後${q.number === q.count ? '結算' : '換題'}` : '本題揭曉') : '—';
  $('#phase-label').textContent = state.mode === 'single' ? '' : ({ countdown: '秒後開始', answering: '秒', scoring: '', buffer: '揭曉緩衝', 'reveal-drawings': '大家圈在哪', 'reveal-answer': '正確範圍', 'reveal-scores': '', error: '計分失敗' })[state.phase] || '';
  $('#timer-pill')?.classList.toggle('is-urgent', state.mode === 'multi' && state.phase === 'answering' && !q.locked && remain !== null && remain <= 5);
  $('#timer-pill')?.classList.toggle('is-submitted', state.mode === 'multi' && state.phase === 'answering' && Boolean(q.locked));
  if (state.phase === 'answering' && q.deadline !== null && time >= q.deadline) { map.editable = false; syncStrokeButtons(); }
  if (!state.free && state.phase === 'answering' && q.deadline !== null && !finalFlush && time >= q.deadline - 250 && time < q.deadline) { finalFlush = true; flushDraft(false, true); }
  if (state.free && ['scoring', 'error'].includes(state.phase)) $('#force').disabled = time < q.deadline + 10000;
  if (!state.free && state.phase === 'reveal-scores') {
    $('#force').disabled = time - q.scoredAt < 10000;
    $('#force').textContent = time - q.scoredAt < 10000 ? `房主換題（${Math.ceil((10000 - time + q.scoredAt) / 1000)}）` : '房主換題';
    if (state.mode === 'multi') {
      const active = state.players.filter(p => !p.spectator && p.online && !p.left);
      $('#seen-status').textContent = !active.length ? '目前沒有在線參賽者，已暫停自動換題。' : q.nextAt ? `全員看完，${Math.max(0, Math.ceil((q.nextAt - time) / 1000))} 秒後${q.number === q.count ? '結算' : '換題'}。` : `在線參賽者看完 ${active.filter(p => p.seen).length}／${active.length} 人；觀戰與離線者不阻擋換題。`;
    }
  }
}
// Multiplayer: ticks for the last three seconds before a question, a higher note as it starts, and quiet ticks in the last
// five seconds while this player still has to send. Each cue plays once, keyed by question and second.
function timerCue(q, remain, time) {
  if (state.mode !== 'multi') return;
  const me = state.players.find(p => p.id === state.you), answering = state.phase === 'answering';
  const [cue, key] = state.phase === 'countdown' && remain >= 1 && remain <= 3 ? ['tick', remain] : (state.phase === 'countdown' && remain === 0) || (answering && time - q.start < 1000) ? ['go', 'go']
    : answering && !q.locked && !me?.spectator && remain >= 1 && remain <= 5 ? ['hurry', `h${remain}`] : [];
  if (cue && cueKey !== `${q.id}:${key}`) { cueKey = `${q.id}:${key}`; sound.play(cue); }
}
// A region round scored 0% gets a distance hint instead of a bare zero; computed once per round.
const missGaps = new Map();
function missText(id, result, review) {
  if (result.score > 0 || !review?.points?.length || !review.target) return '';
  if (!missGaps.has(id)) missGaps.set(id, missGapM(review.points, review.target));
  const gap = missGaps.get(id);
  return gap >= 50 ? `差 ${(gap / 1000).toFixed(gap < 10000 ? 1 : 0)} km · ` : '';
}
// While drawing a landmark answer, show the circled area and what it would score if the landmark is inside.
// Survival: say whether this round cost a life. Scores show two decimals, so the region threshold is spelled out.
function survivalNote(result) {
  if (state.settings.count !== SURVIVAL) return '';
  const lost = isMiss(result, state.settings.challenge), rule = isTap(state.settings) ? scoreKind(state.settings) === 'pin' ? '50 分以上才保命' : '點對才保命' : state.settings.challenge === 'landmark' ? '圈中景點才保命' : '吻合度要超過 50% 才保命';
  return `<p class="survival-note${lost ? ' is-lost' : ''}">${lost ? `♡ 扣 1 命・剩 ${state.lives} 命（${rule}）` : '♥ 保住生命'}</p>`;
}
// Where the landmark is, so a miss still teaches something; the official name only when it differs from the short one.
function revealPlace(q) {
  const county = data.regions.find(r => r.id === q.county)?.name;
  if (!county) return '';
  const official = q.officialName && q.officialName !== q.name ? `<small>${esc(q.officialName)}</small>` : '';
  return `<div class="reveal-place"><span>這裡是</span><strong>${esc(county)}</strong>${official}</div>`;
}
// Finished strokes are measured by the game's own scoring worker (see estimate.js), so the estimate matches the score.
const strokeAreas = new StrokeAreas(async points => {
  const engine = state?.free ? await socket.loadEngine() : solo?.engine;
  if (!engine) throw new Error('計分引擎尚未就緒');
  return engine.area(points, data.playBounds);
});
function refreshEstimate(points) {
  if (map?.points === points && state?.settings?.challenge === 'landmark' && !isTap(state.settings) && state.phase === 'answering') { $('.target-kicker').textContent = landmarkKicker(points); renderEstimate(points); }
}
// What the current circle would score if it contains the landmark.
function landmarkEstimate(points = map?.points || []) {
  const s = state?.settings;
  if (s?.challenge !== 'landmark' || isTap(s) || points.length < 3) return null;
  const drawing = map?.gesture?.drawing || map?.keyboardDrawing;
  const shown = shownArea(drawing ? null : strokeAreas.get(points, refreshEstimate), area([[points]]));
  if (!shown?.areaM2) return shown;
  try {
    const rules = landmarkRulesForSettings(s, data.regions.find(r => r.id === s.county)?.areaM2);
    return { size: areaText(shown.areaM2), score: Math.round(landmarkScoreForArea(shown.areaM2, rules)) };
  } catch { return null; }
}
// The parts of the map canvas the bottom controls cover (phones put them over the map; the desktop rail sits beside it).
function mapInsets() {
  const canvas = $('#map').getBoundingClientRect(), dock = $('.game-dock').getBoundingClientRect();
  if (!canvas.height || !dock.height || dock.right <= canvas.left || dock.left >= canvas.right || dock.bottom <= canvas.top || dock.top >= canvas.bottom) return null;
  return dock.top > canvas.top + canvas.height / 2 ? [0, 0, canvas.bottom - dock.top, 0] : null;
}
// Submit and Undo follow the map in every mode; multiplayer drafts return early, so this runs first.
// Close appears while a stroke is placed point by point: keyboard strokes in single player, tapped ones in every mode.
function syncStrokeButtons() {
  $('#submit').disabled = !map.canSubmit(); $('#undo').disabled = !map.canUndo();
  $('#finish-stroke').hidden = !map.editable || !map.keyboardDrawing || !(state?.local || map.input === 'tap');
  $('#finish-stroke').disabled = map.points.length < 3;
}
// Phones keep the player's choice; mice and trackpads always drag.
function syncTouchInput() {
  map.input = isTap(state?.settings) ? 'pin' : coarsePointer() ? touchInput : 'free';
  for (const el of document.querySelectorAll('#input-switch button')) el.setAttribute('aria-pressed', String(el.dataset.action === `input-${touchInput}`));
}
// Three cards: draw, zoom, send. Opened by itself before a first game's first question, whose clock restarts when it closes
// (the map is covered until then); the help dialog can open it again at any time.
function openTutorial(auto = false) {
  const tap = isTap(state?.settings || settings);
  coachStep = 0; coachAuto = auto; markTutorialSeen(localStore(), tap ? TAP_TUTORIAL_KEY : TUTORIAL_KEY); if (tap) tapTutorialPending = false; else tutorialPending = false;
  renderCoach(); $('#coach-dialog').showModal(); $('#coach-dialog [data-action="coach-next"]').focus();
}
function renderCoach() {
  const s = state?.settings || settings, steps = tutorialSteps({ touch: coarsePointer(), landmark: s.challenge === 'landmark', single: (state?.mode || mode) === 'single', clues: s.difficulty !== 'hard', tap: isTap(s), near: scoreKind(s) === 'pin', ink: INK, motion: !reducedMotion() });
  const step = steps[coachStep], last = coachStep === steps.length - 1;
  $('#coach-dialog').innerHTML = `<div class="coach-art">${step.art}</div><p class="coach-count" aria-label="第 ${coachStep + 1} 步，共 ${steps.length} 步">${steps.map((_, i) => `<i class="${i === coachStep ? 'is-now' : ''}"></i>`).join('')}</p><h2 id="coach-title">${step.title}</h2>${step.body.map(text => `<p>${text}</p>`).join('')}<div class="coach-actions">${last ? '' : '<button type="button" class="quiet" data-action="coach-close">略過教學</button>'}<button type="button" class="primary" data-action="coach-next">${!last ? '下一步 →' : document.body.dataset.screen === 'play' ? isTap(s) ? '開始點 →' : '開始圈 →' : '知道了'}</button></div>`;
}
// Shown once on a touch screen; the second version also names double tap and point strokes.
function touchHint() {
  if (isTap(state.settings)) {
    try { if (localStorage.getItem('circle-tap-hint')) return; localStorage.setItem('circle-tap-hint', '1'); } catch { return; }
    message(`點一下地圖放圖針，再點一次就會移過去，選好了按「就是這裡」。${coarsePointer() ? '單指拖曳移動，雙指或點兩下放大。' : ''}`, 'info', 6000); return;
  }
  if (!coarsePointer()) return;
  try { if (localStorage.getItem('circle-touch-hint') === '2') return; localStorage.setItem('circle-touch-hint', '2'); } catch { return; }
  message('單指圈選，雙指移動縮放，點兩下放大。圈不準時可以切到「點點」，一下一下點出邊界。', 'info', 7000);
}
// Tap games say what a tap does until there is a pin, then what to do with it.
function tapKicker(points = map?.points || []) {
  const what = { county: '點出這個縣市', town: '點出這個鄉鎮市區', village: '點出這個村里', landmark: '點出景點位置' }[state.settings.challenge];
  return points.length === 1 ? '選好了就按「就是這裡」' : what;
}
// The region a pin landed in, when the map knows the shapes in play.
function tappedName(point) {
  const region = point && regionAt(point, map.tapRegions);
  return region ? data.regions.find(r => r.id === region.id)?.label || data.regions.find(r => r.id === region.id)?.name || '' : '';
}
function landmarkKicker(points) {
  const e = landmarkEstimate(points);
  return e?.size ? `圈內 ${e.size} · 命中約 ${e.score} 分` : '圈出景點位置';
}
function renderEstimate(points) {
  const el = $('#estimate'), shown = state?.settings?.challenge === 'landmark' && !isTap(state.settings) && state.phase === 'answering';
  el.hidden = !shown; if (!shown) return;
  const e = landmarkEstimate(points);
  $('#estimate-score').textContent = e?.size ? e.score : '—';
  $('#estimate-fill').style.setProperty('--fill', `${e?.size ? e.score : 0}%`);
  $('#estimate-note').textContent = e?.size ? `圈內 ${e.size}` : e?.unavailable ? '暫時無法估分' : e?.pending ? '估算中…' : '還沒圈';
}
// One postmark per question: earned ones show the score, the current one waits, later ones are empty slots.
function renderTrail(q) {
  const el = $('#trail');
  if (trail.code !== state.code) trail = { code: state.code, marks: new Map(), html: '' };
  const shown = q.count == null ? Math.min(q.number, 10) : q.count;
  const numbers = Array.from({ length: shown }, (_, i) => (q.count == null ? q.number - shown : 0) + i + 1);
  const html = numbers.map(n => {
    const m = trail.marks.get(n);
    if (m) return `<li class="trail-got tier-${m.tier}" data-tilt="${stampTilt(`${state.code}:${n}`)}"><span>${['skip', 'none', 'void'].includes(m.tier) ? '—' : Math.round(m.score)}</span></li>`;
    return n === q.number ? '<li class="trail-now"><span>本題</span></li>' : '<li class="trail-slot"></li>';
  }).join('');
  if (trail.html === html) return;
  trail.html = html; el.innerHTML = html; el.classList.toggle('is-dense', shown > 10);
  for (const li of el.querySelectorAll('[data-tilt]')) li.style.setProperty('--tilt', `${li.dataset.tilt}deg`);
}
// The scale bar picks a round distance that spans roughly 70 to 175 pixels at the current zoom.
function updateScaleBar() {
  const el = $('#map-scale'); if (!map?.view) return;
  const metres = [100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000].find(n => n * map.view.scale >= 70) || 100000;
  const width = metres * map.view.scale, label = metres < 1000 ? `${metres} m` : `${metres / 1000} km`;
  if (el.dataset.label === label && Math.abs(Number(el.dataset.width) - width) < .5) return;
  el.dataset.label = label; el.dataset.width = String(width); el.style.setProperty('--w', `${width.toFixed(1)}px`);
  el.querySelector('.map-scale-label').textContent = label;
}
function flushDraft(submit = false, full = false) {
  if (state?.free) {
    if (submit && (map.gesture?.drawing || map.keyboardDrawing)) { message('請先放開筆畫，或按 Enter 封閉後再送出。'); return; }
    socket.draft(map.points); if (submit) socket.freeze(map.points); return;
  }
  clearTimeout(draftTimer); draftTimer = null;
  if (!state?.question || state.phase !== 'answering' || state.question.locked || state.players.find(p => p.id === state.you)?.spectator) return;
  if (state.local) {
    const closed = !Boolean(map.gesture?.drawing || map.keyboardDrawing);
    solo.draft(map.points, closed);
    if (submit) solo.submit(state.question.id).catch(error => message(error.message));
    return;
  }
  if (!submit && socket?.readyState !== 1) return;
  if (submit && (map.gesture?.drawing || map.keyboardDrawing)) { message('請先放開筆畫，或按 Enter 封閉後再送出。'); return; }
  const next = Math.max(revision, state.question.revision) + 1;
  const value = state.draftProtocol === 1 ? draftSync.message(map.points, next, submit || full) : { points: map.points };
  if (!value) return;
  revision = next;
  send({ type: submit ? 'submit' : 'draft', questionId: state.question.id, revision, ...value });

}
// Saves today's run (the first finished run of a date counts) and says whether this one counted.
function dailyResult(mine) {
  const plan = { ...state.daily, settings: state.settings, questions: state.history.map(q => q.regionId) };
  dailyRun = dailyRecord(plan, state.history.map(q => q.results[state.you]), mine, staticManifest?.dataVersion);
  const saved = saveDaily(dailyRun), streak = dailyStatus(dailyDays(), plan.date).streak;
  const note = saved === 'failed' ? '這台裝置無法保存紀錄，連續天數不會累積。' : saved === 'kept' ? `${streak ? `連續 ${streak} 天 · ` : ''}今天已經有成績，這次不另計。` : `連續 ${streak} 天，明天再來就 ${streak + 1} 天`;
  return { title: `今日五題 No.${plan.number}`, note };
}
// Top of the single-player panel: today's kind, the streak and, once played, the stamps and a copy button.
// Once played, the streak follows the score on the same line, so the card stays short in the desktop panel.
function dailyCard() {
  const today = taipeiDate(), days = dailyDays(), status = dailyStatus(days, today), done = status.today;
  const streak = done ? (status.streak > 1 ? `連續 ${status.streak} 天` : '') : status.streak ? `已連續 ${status.streak} 天，今天圈完就 ${status.streak + 1} 天` : '';
  const result = done ? `<p class="daily-result"><span class="daily-stamps" aria-hidden="true">${stampGrid(done.results, done.challenge)}</span> ${done.challenge === 'landmark' ? '平均得分' : '平均吻合度'} ${esc(scoreText(done.score, done.challenge))}${streak ? ` <span class="daily-streak">· ${esc(streak)}</span>` : ''}</p>` : '';
  return `<section class="daily-card${done ? ' is-done' : ''}" aria-labelledby="daily-title"><h2 id="daily-title">今日五題 <small>No.${dailyNumber(today)}</small></h2><p class="daily-meta">${esc(dailyDateLabel(today))} · ${esc(dailyTheme(dailySettings(today)))} · 全台同題</p>${result}${streak && !done ? `<p class="daily-streak">${esc(streak)}</p>` : ''}${done ? '<button type="button" class="daily-go" data-action="daily-copy">複製成績</button>' : '<button type="button" class="daily-go" data-action="daily-start">開始 →</button>'}<div id="daily-fallback" class="daily-fallback"></div></section>`;
}
function comparisonScope() {
  if (isTap(state.settings)) return { tap: true, scopeOutline: state.settings.scope === 'county' ? map.scopeOutline : null, extent: extentForSettings(state.settings, data.regions, data.bounds) };
  return state.settings.challenge === 'landmark' ? { scopeOutline: map.scopeOutline, extent: extentForSettings(state.settings, data.regions, data.bounds) } : {};
}
function renderResults() {
  if (state.mode === 'multi') resetAssets();
  const finished = `${state.code}:${state.history.map(q => q.id).join(',')}`;
  if (finishCue !== finished) { finishCue = finished; sound.play('finish'); }
  show('results'); const mine = state.standings.find(p => p.id === state.you), landmark = state.settings.challenge === 'landmark', tap = isTap(state.settings), kind = scoreKind(state.settings), points = inPoints(kind);
  if (state.mode === 'single') {
    const key = state.history.map(q => q.id).join(',');
    if (resultKey !== key) {
      resultKey = key;
      const skips = state.history.filter(q => q.results[state.you].status === 'skipped').length, survival = state.settings.count === SURVIVAL;
      const survived = survival ? state.history.filter(q => !isMiss(q.results[state.you], state.settings.challenge)).length : 0;
      if (survival) rememberQuestions(state.settings.challenge, state.history.map(q => q.regionId));
      const daily = state.daily ? dailyResult(mine) : null;
    $('#results').innerHTML = `<div class="report-hero"><div class="score-card">${survival ? `<h2 class="hit-rate">♥ 生存 ${survived} 題</h2>` : landmark || tap ? `<h2 class="hit-rate">${esc(tap ? tapSummary(state.history, state.you, kind) : landmarkSummary(state.history, state.you))}</h2>` : ''}<div class="score-card-label">本局平均${points ? '得分' : '吻合度'}</div><div class="score-card-value">${scoreNumber(mine.score, kind)}<small>${points ? '分' : '%'}</small></div><p>總作答 ${totalTime(mine.time)}${skips ? ` · ${skips} 題跳過` : ''}</p></div><div class="report-copy"><h1>${daily ? esc(daily.title) : '旅程結算'}</h1><p class="settings-summary">${esc(settingsSummary(state.settings, state.history.length))}</p>${daily?.note ? `<p class="daily-note">${esc(daily.note)}</p>` : ''}<p class="stamp-row" aria-hidden="true">${stampGrid(state.history.map(q => q.results[state.you]), kind)}</p><div class="summary-actions">${daily ? '<button type="button" class="primary" data-action="copy-result">複製成績</button>' : '<button type="button" class="primary" data-action="replay">再玩一局</button><button type="button" data-action="copy-result">複製成績</button>'}<button type="button" data-action="share">下載明信片</button><button type="button" data-action="leave">回首頁</button></div><div id="share-fallback"></div></div>${postcardSide()}</div><div class="summary-content"><div class="section-heading"><h2>沿途郵戳</h2><p>點地圖可以放大對照</p></div><div class="summary-list">${state.history.map((q, i) => { const r = q.results[state.you]; return `<article class="summary-item">${miniStamp(r, q.id, kind)}<canvas width="440" height="320" data-comparison="${i}" data-action="zoom-review" data-index="${i}" aria-label="${esc(questionName(q))}的圈選與答案（點選放大）"></canvas><div class="summary-item-copy"><small>Q${String(i + 1).padStart(2, '0')}</small><h3>${esc(questionName(q))}</h3><strong>${score(r.score)}</strong><p>${!landmark && !tap && r.status === 'skipped' ? '已跳過 · ' : ''}用時 ${seconds(r.elapsed)}</p>${tap ? `<p>${esc(tapFeedback(r, kind))}</p>` : landmark ? `<p>${esc(r.status === 'skipped' ? '已跳過' : landmarkDetails(r.landmark))}</p>` : ''}<button type="button" class="text-link zoom-review-btn" data-action="zoom-review" data-index="${i}">放大</button></div></article>`; }).join('')}</div></div>`;
      $('#results').insertAdjacentHTML('beforeend', '<p id="history-status" role="status"></p>');
      for (const el of $('#results').querySelectorAll('[data-tilt]')) el.style.setProperty('--tilt', `${el.dataset.tilt}deg`);
    }
    drawResultThumbs();
    const complete = state.history.every(q => reviews.has(q.id));
    $('#results [data-action="share"]').disabled = !complete;
    $('#history-status').innerHTML = reviewFailed.size ? '部分圖片載入失敗。 <button data-action="retry-reveal">重試</button>' : complete ? '' : '載入逐題對照圖…';
    return;
  }
  $('#results').innerHTML = `<div class="report-hero"><div class="score-card"><div class="score-card-label">${mine?.rank == null ? '本局無有效成績' : `本局第 ${mine.rank} 名 · 你的積分`}</div><div class="score-card-value">${mine?.rank == null ? '—' : `${mine.points}<small> 點</small>`}</div><p>${mine ? `平均${points ? '得分' : '吻合度'} ${score(mine.score)} · 總作答 ${totalTime(mine.time)}` : `共 ${state.standings.length} 位參賽者完成本局`}</p></div><div class="report-copy"><h1>多人結算</h1><p class="settings-summary">${esc(settingsSummary(state.settings, state.history.length))}</p><div class="summary-actions"><button type="button" class="primary" data-action="replay">返回大廳</button><button type="button" data-action="copy-result">複製成績</button><button type="button" data-action="share">下載成績圖</button><button type="button" data-action="leave">離開房間</button></div><div id="share-fallback"></div></div>${postcardSide()}</div>
    <div class="summary-content"><div class="section-heading"><h2>整局排名</h2></div><div class="table-wrap results-ranking"><table><thead><tr><th>名次／玩家</th><th>積分</th><th>平均</th><th>總時間</th>${state.history.map((q, i) => `<th class="desktop-rounds">${i + 1}. ${esc(questionName(q))}</th>`).join('')}</tr></thead><tbody>${state.standings.map(p => `<tr class="${p.id === state.you ? 'is-you' : ''}"><td><strong class="rank-num">${p.rank == null ? '—' : '#' + p.rank}</strong><span class="player-name" data-text-color="${p.color}"><i class="dot" data-color="${p.color}"></i>${playerIdentity(p)}</span>${p.left ? '（已離開）' : ''}</td><td><strong>${p.points} 點</strong></td><td>${score(p.score)}</td><td>${totalTime(p.time)}</td>${p.perQuestion.map(q => `<td class="desktop-rounds">${esc(roundScoreText(q, kind))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    <details class="mobile-rounds"><summary>逐題成績（${state.history.length} 題）</summary>${state.history.map((q, i) => `<section><h3>${i + 1}. ${esc(questionName(q))}</h3><table aria-label="${esc(questionName(q))}逐題成績"><thead><tr><th>玩家</th><th>成績</th></tr></thead><tbody>${state.standings.map(p => `<tr class="${p.id === state.you ? 'is-you' : ''}"><td>${playerIdentity(p)}</td><td>${esc(roundScoreText(p.perQuestion[i], kind))}</td></tr>`).join('')}</tbody></table></section>`).join('')}</details></div>`;
  for (const el of $('#results').querySelectorAll('[data-color]')) el.style.backgroundColor = tone(el.dataset.color);
  for (const el of $('#results').querySelectorAll('[data-text-color]')) el.style.color = tone(el.dataset.textColor);
}
// The right half of the results postcard: a postmark over the score stamp, and the sender and recipient lines.
// Round thumbnails follow the page theme; drawn once per canvas, and again when the theme changes.
function drawResultThumbs() {
  for (const canvas of $('#results').querySelectorAll('[data-comparison]')) {
    const review = reviewAsset(state.history[Number(canvas.dataset.comparison)].id);
    if (review && canvas.dataset.ready !== INK.theme) { comparison(canvas.getContext('2d'), data, review, state.you, 0, 0, canvas.width, canvas.height, comparisonScope(), INK); canvas.dataset.ready = INK.theme; }
  }
}
function postcardSide() {
  const me = state.players.find(p => p.id === state.you);
  const waves = [30, 50, 70].map(y => `M0 ${y}q11-8 22 0t22 0t22 0t22 0t22 0`).join('');
  return `<div class="result-postmark" aria-hidden="true"><svg viewBox="0 0 230 112"><path class="waves" d="${waves}"/><circle cx="172" cy="56" r="50"/><circle cx="172" cy="56" r="43"/><text x="172" y="52" text-anchor="middle">圈出台灣</text><text class="postmark-date" x="172" y="74" text-anchor="middle">${esc(stampDate())}</text></svg></div>`
    + `<dl class="postcard-address"><div><dt>寄件人</dt><dd>${esc(me?.name || nickname)}</dd></div><div><dt>收件人</dt><dd>${state.mode === 'single' ? state.daily ? '明天再來的你' : '下一次出發的你' : '同房的旅伴們'}</dd></div></dl>`;
}
function openReviewModal(index) {
  const q = state?.history?.[index]; if (!q) return;
  const review = reviews.get(q.id);
  if (!review) { message('圖片載入中…', 'info'); return; }
  const r = q.results[state.you];
  $('#review-dialog-title').textContent = `Q${String(index + 1).padStart(2, '0')} · ${questionName(q)}`;
  $('#review-dialog-meta').textContent = `${inPoints(scoreKind(state.settings)) ? '得分' : '吻合度'} ${score(r.score)}${r.status === 'skipped' ? '（已跳過）' : ''} · 用時 ${seconds(r.elapsed)}`;
  const canvas = $('#review-dialog-canvas');
  comparison(canvas.getContext('2d'), data, review, state.you, 0, 0, canvas.width, canvas.height, comparisonScope(), INK);
  const tap = isTap(state.settings), noted = (tap || review.targetPoint) && r.status !== 'skipped';
  $('#review-dialog .pool-note').textContent = !noted ? '' : tap ? tapFeedback(r, scoreKind(state.settings)) : landmarkDetails(r.landmark); $('#review-dialog .pool-note').hidden = !noted;
  $('#review-dialog').showModal();
}
function downloadScore() {
  let cv;
  try {
  if (state.mode === 'single') {
    if (!state.history.every(q => reviews.has(q.id))) { message('圖片載入中，請稍後下載。'); return; }
    cv = scoreImage(data, { ...state, history: state.history.map(q => reviews.get(q.id)) }, comparisonScope());
    const link = document.createElement('a'); link.download = 'circle-taiwan-comparison.png'; link.href = cv.toDataURL('image/png'); link.click(); return;
  }
  cv = multiplayerScoreImage(data, state);
  const link = document.createElement('a'); link.download = 'circle-taiwan-score.png'; link.href = cv.toDataURL('image/png'); link.click();
  } catch (error) { console.error('Score image failed', error); message('成績圖產生失敗，成績已保留；請重試下載。'); }
  finally { if (cv) cv.width = cv.height = 0; }
}

document.addEventListener('submit', async e => {
  if (e.target.closest('dialog')) return;
  e.preventDefault(); clearMessage();
  if (e.target.id === 'setup') {
    if (mode === 'multi' && homeEntry === 'join') { joinRoom(joinCode, false); return; }
    const form = e.target, chosenMode = mode;
    nickname = form.elements.nickname.value.trim(); settings = formSettings(form, settings); rememberSettings(settings); try { localStorage.setItem('circle-nickname', nickname); } catch {}
    const chosen = { ...settings };
    for (const control of form.querySelectorAll('input,select,button')) control.disabled = true;
    form.setAttribute('aria-busy', 'true');
    try {
      if (chosenMode === 'single') {
        await runLocal();
      } else { autoStart = false; connect({ type: 'create', mode: chosenMode, nickname, settings: chosen }); }
    } catch (error) { message(error.message); }
    finally { for (const control of form.querySelectorAll('input,select,button')) control.disabled = false; form.removeAttribute('aria-busy'); }
  } else if (e.target.id === 'join') joinRoom(e.target.elements.code.value, false);
});
function joinRoom(code, spectator) {
  const name = $('#setup')?.elements.nickname;
  if (name && !name.reportValidity()) return;
  code = (code || '').trim().toUpperCase();
  if (!code) { $('#join')?.elements.code?.focus(); message('請先輸入 6 碼房號。'); return; }
  nickname = $('#setup')?.elements.nickname.value.trim() || nickname; try { localStorage.setItem('circle-nickname', nickname); } catch {}
  autoStart = false; connect({ type: 'join', code, nickname, spectator });
}

document.addEventListener('input', e => {
  if (e.target.name === 'nickname' && e.target.closest('#setup')) nickname = e.target.value;
  if (e.target.id === 'room-code') joinCode = e.target.value;
});
document.addEventListener('keydown', e => {
  if (!e.target.matches('[data-action="ranking-view"]')) return;
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
  e.preventDefault();
  rankingView = e.key === 'Home' ? 'round' : e.key === 'End' ? 'total' : rankingView === 'round' ? 'total' : 'round';
  renderState(); $(`[data-action="ranking-view"][data-view="${rankingView}"]`).focus();
});
document.addEventListener('change', e => {
  if (!e.target.matches('[data-setting]')) return;
  clearMessage(); const form = e.target.closest('form');
  if (form.id === 'setup') { nickname = form.elements.nickname.value; settings = formSettings(form, settings); renderHome(); }
  else if (form.id === 'room-settings') send({ type: 'settings', settings: formSettings(form, state.settings) });
});
document.addEventListener('click', async e => {
  const button = e.target.closest('[data-action]'); if (!button) return;
  const action = button.dataset.action; clearMessage();
  if (action === 'home') e.preventDefault();
  if (action === 'toggle-theme') {
    setTheme(INK.theme === 'night' ? 'day' : 'night');
    // Night copies share the tile budget, so make room for them and let the clue view re-plan.
    localAssets?.trimTiles(); queueViewportClues(); return;
  }
  if (action === 'toggle-sound') { sound.set(!sound.on).then(running => { if (running) sound.play('go'); }); syncSound(); if (sound.on) haptic('close'); return; }
  if (action === 'coach-next') { if (coachStep < 2) { coachStep++; renderCoach(); $('#coach-dialog [data-action="coach-next"]').focus(); } else closeTutorial(); return; }
  if (action === 'coach-close') { closeTutorial(); return; }
  if (action === 'tutorial') { $('#help-dialog').close(); openTutorial(); return; }
  if (!map && !['help', 'reload-page'].includes(action)) return;
  try {
    if (action === 'help') {
      const multi = (state?.mode || mode) === 'multi';
      $('#help-single').hidden = multi; $('#help-multi').hidden = !multi;
      const chosen = state?.settings || settings, tap = isTap(chosen), landmark = chosen.challenge === 'landmark', unit = inPoints(scoreKind(chosen)) ? '分' : '%';
      $('#help-circle').hidden = tap; $('#help-tap').hidden = !tap;
      $('#help-administrative').hidden = landmark || tap; $('#help-landmark').hidden = !landmark || tap;
      $('#help-clues').textContent = tap ? '地圖有地形、河川與道路可以對照，並畫出可以選的界線（全島鄉鎮題只畫縣市界）；都不顯示地名。高手模式拿掉地形，行政區題連界線也不畫。' : landmark ? '景點題有地形、河川與道路可以對照，全島顯示縣市界，指定縣市顯示外框與鄉鎮界；高手模式只留這些邊界。都不顯示地名。' : '行政區題有地形、河川與道路可以對照，不顯示地名與行政界線；高手模式只留海岸，計分相同。';
      const night = INK.theme === 'night';
      $('#help-legend').textContent = tap ? `圖針是玩家點的位置，${landmark ? `${night ? '金色' : '紅色'}圖針是景點` : '金色區塊是正解'}，虛線是差多遠。` : landmark ? `實線是玩家圈選，${night ? '金色' : '紅色'}圖針是景點，虛線表示最近距離。` : night ? '實線是玩家圈選，金色虛線是正確邊界；金色圈對、青色多圈、珊瑚色漏圈、深色區塊不計分。' : '實線是玩家圈選，朱色虛線是正確邊界；金色圈對、綠色多圈、朱色漏圈、灰色不計分。';
      $('#multi-scoring-rule').textContent = multiplayerRulesText(state?.rulesVersion, tap ? scoreKind(chosen) : landmark ? 'landmark' : 'county', chosen.speedBonus === true);
      $('#multi-scoring-details').textContent = tap ? '名次分依開局人數由 8 至 1 點分配，不超過得分每滿 10 分的點數，但得分每滿 25 分至少有 1 點；再加神準獎勵：75 分起加 1 點，90 分起改加 2 點。所以點對的人就算最慢也有 6 點。未作答為 0 點，離場不改變本局人數。' : `每題以兩位小數的成績排名，並列採 1、1、3。名次分依開局人數由 8 至 1 點分配，且不超過成績每滿 10${unit} 的點數；再加神準獎勵：75${unit} 起加 1 點，90${unit} 起改加 2 點。未作答或無效筆畫為 0 點，離場不改變本局人數；${(state?.settings || settings).speedBonus === true ? '送出時間只用來決定快手加成。' : '時間只供檢視。'}`;
      $('#multi-scoring-details').hidden = state?.rulesVersion === 'circle-taiwan-0.5';
      $('#help-dialog').showModal();
    }
    else if (action === 'retry-local-load') await bootstrapRetry?.();
    else if (action === 'quick-start') {
      const picked = [...PRESETS, ...TAP_PRESETS].find(p => p.id === button.dataset.preset)?.settings;
      if (!picked) return;
      const preset = picked.county === 'random' ? { ...picked, county: randomCounty(settings.county) } : picked;
      nickname = $('#setup')?.elements.nickname?.value.trim() || nickname;
      settings = fixSelection({ ...defaultSettings, ...preset }, 'single'); rememberSettings(settings);
      for (const preset of document.querySelectorAll('.preset')) preset.disabled = true;
      await runLocal();
    }
    else if (action === 'copy-result') await copyResult(button);
    else if (action === 'daily-start') {
      nickname = $('#setup')?.elements.nickname?.value.trim() || nickname;
      button.disabled = true; await runLocal(dailyPlan(defaultData));
    }
    else if (action === 'daily-copy') {
      const days = dailyDays(), today = taipeiDate();
      if (days[today]) await copyText(dailyShareText(days[today], dailyStatus(days, today).streak, externalUrl(`${location.origin}/`)), button, $('#daily-fallback'));
    }
    else if (action === 'retry-clues') { vectorViewport = null; queueViewportClues(); }
    else if (action === 'use-hard') { if (localPlan) await runLocal({ ...localPlan, settings: { ...localPlan.settings, difficulty: 'hard' } }); else { settings.difficulty = 'hard'; await runLocal(); } }
    else if (action === 'back-home') leaveHome();
    else if (action === 'finish-stroke') { if (map.closeStroke()) renderState(); }
    else if (action === 'input-free' || action === 'input-tap') {
      touchInput = action.slice(6); try { localStorage.setItem(TOUCH_INPUT_KEY, touchInput); } catch {}
      if (touchInput === 'free' && map.input === 'tap') map.endPointStroke();
      syncTouchInput(); renderState();
    }
    else if (action === 'dismiss-line-hint') { $('#line-hint').hidden = true; try { sessionStorage.setItem(LINE_HINT_KEY, '1'); } catch {} }
    else if (action === 'toggle-result') {
      $('#play').classList.toggle('result-collapsed'); renderState(); map.resize();
    } else if (action === 'toggle-players') {
      playersExpanded = !playersExpanded; renderState(); map.resize();
    } else if (action === 'ranking-view') {
      rankingView = button.dataset.view; renderState(); $(`[data-action="ranking-view"][data-view="${rankingView}"]`).focus();
    } else if (action === 'toggle-setup') {
      setupOpen = !setupOpen; renderHome();
    } else if (action === 'entry-join' || action === 'entry-create') {
      homeEntry = action === 'entry-join' ? 'join' : 'create'; renderHome();
      $(`[data-action="${action}"]`).focus();
    } else if (action === 'choose-setting') {
      const form = button.closest('form'), key = button.dataset.settingKey, whichMode = state?.mode || mode;
      const next = { ...formSettings(form, form.id === 'setup' ? settings : state.settings), [key]: key === 'count' ? Number(button.dataset.value) : button.dataset.value };
      // A new challenge type starts from its own suggested time; the host can still change it afterwards.
      if (['challenge', 'play'].includes(key) && whichMode === 'multi') next.seconds = (isTap(next) ? TAP_SECONDS : CHALLENGE_SECONDS)[next.challenge] || next.seconds;
      const s = fixSelection(next, whichMode);
      if (form.id === 'setup') { nickname = form.elements.nickname.value; settings = s; renderHome(); }
      else send({ type: 'settings', settings: s });
    } else if (action.endsWith('-mode')) { nickname = $('#setup')?.elements.nickname.value || nickname; mode = action === 'single-mode' ? 'single' : 'multi'; if (mode === 'multi') { data = defaultData; map.data = data; } renderHome(); }
    else if (action === 'reload-page') location.reload();
    else if (action === 'join-room') joinRoom($('#join').elements.code.value, false);
    else if (action === 'zoom-review') openReviewModal(Number(button.dataset.index));
    else if (action === 'ready') send({ type: 'ready', ready: !state.players.find(p => p.id === state.you).ready });
    else if (action === 'calculation-failed') send({ type: 'calculation-failed' });
    else if (action === 'retry-load') { roomLoadKey = null; roomLoadError = ''; renderState(); }
    else if (action === 'retry-reveal') { assets.failed.clear(); reviewFailed.clear(); renderState(); }
    else if (action === 'start') {
      const me = state.players.find(p => p.id === state.you);
      if (state.mode === 'multi' && me && !me.spectator && !me.ready) send({ type: 'ready', ready: true });
      send({ type: 'start', questionId: state.question?.id });
    }
    else if (action === 'seen' || action === 'force-next' || action === 'force-settle' || action === 'retry') send({ type: action, questionId: state.question?.id });
    else if (action === 'next' || action === 'skip-question') { if (send({ type: action, questionId: state.question.id }) && !state.local) button.disabled = true; }
    else if (action === 'replay') { if (state.local) await runLocal(); else { autoStart = state.mode === 'single'; send({ type: 'replay' }); } }
    else if (action === 'submit') { haptic('submit'); flushDraft(true); }
    else if (action === 'clear') { if (state?.local && state.phase === 'error') solo.redraw(); map.clear(); }
    else if (action === 'undo') map.undo();
    else if (['draw', 'move'].includes(action)) { map.mode = action; renderState(); }
    else if (action === 'zoom-in') map.zoom(1.4);
    else if (action === 'zoom-out') map.zoom(1 / 1.4);
    else if (action === 'home-map') {
      if (map.reveal?.targetPoint || map.reveal?.tap) revealView(); else map.fit(state.question.extent);
    }
    else if (action === 'compare') { const target = button.dataset.player || null; focus = target && focus === target ? null : target; renderState(); }
    else if (action === 'kick') {
      const target = state.players.find(p => p.id === button.dataset.player);
      if (target && confirm(removePrompt(target, state.players))) send({ type: 'kick', playerId: target.id });
    }
    else if (action === 'leave' || action === 'home') { if (state?.free) { socket.removePending(); socket.command({ type: 'leave' }).catch(() => {}); } else if (state) await send({ type: 'leave' }); leaveHome(); }
    else if (action === 'copy-invite') {
      const url = new URL(inviteUrl(state.code));
      try {
        await navigator.clipboard.writeText(url.href);
        button.textContent = '已複製';
        setTimeout(() => { if (button.isConnected) button.textContent = '複製邀請連結'; }, 2000);
        $('#invite-status').textContent = '邀請連結已複製';
      }
      catch { $('#manual-invite').hidden = false; const field = $('#invite-url'); field.value = url.href; field.focus(); field.select(); }
    }
    else if (action === 'share') downloadScore();
  } catch (error) { message(error.message); }
});

// A daily plan brings its own settings and questions and leaves the itinerary in the form alone.
async function runLocal(plan = null) {
  const generation = ++bootstrapGeneration; bootstrappingLocal = true; mode = 'single'; localPlan = plan;
  bootstrapEngine?.close(); solo?.stop(); solo = null;
  if (socket) { socket.intentional = true; socket.close(); socket = null; }
  persistSession(null); session = null;
  clearTimeout(reconnectTimer); clearTimeout(draftTimer); clearTimeout(vectorTimer); vectorController?.abort(); vectorView = null; vectorViewport = null;
  resetReviews(); resetAssets(); state = null;
  $('#clue-status').textContent = '';
  bootstrapRetry = () => runLocal(plan);
  show('lobby'); $('#lobby').setAttribute('aria-label', '準備單人挑戰');
  const outline = islandPath(defaultData.land, defaultData.bounds, 70, 126, 400);
  $('#lobby').innerHTML = `<div class="card island-loader"><svg viewBox="0 0 70 126" aria-hidden="true"><path class="trace-base" d="${outline}"/><path class="trace" pathLength="1" d="${outline}"/></svg><div><h1>準備出發</h1><p id="startup-status" role="status"></p><button data-action="back-home">返回設定</button></div></div>`;
  let clueFailure = false;
  const current = () => generation === bootstrapGeneration && bootstrappingLocal;
  // The outline traces itself as the scoring engine and each map layer finish loading.
  const planned = plan?.settings || settings;
  const finished = new Set(), stages = 1 + (planned.challenge === 'landmark' || isTap(planned) ? 1 : 0) + (planned.difficulty === 'easy' ? 2 : 0);
  const progress = (name, done) => {
    if (!current()) return;
    if (done) finished.add(name);
    $('#lobby .trace')?.style.setProperty('--remaining', String(Math.max(0, .92 * (1 - finished.size / stages))));
    $('#startup-status').textContent = '載入地圖中…';
  };
  progress();
  try {
    data = defaultData;
    if (map.data !== data) { map.baseKey = null; map.baseContentKey = null; map.vectorPaths = null; } map.data = data;
    const selected = plan ? { settings: plan.settings, questions: plan.questions } : selectQuestions(data, settings, Math.random, 'single', recentQuestions(settings.challenge));
    const s = selected.settings; if (!plan) settings = { ...s };
    // Survival games remember only the questions actually played, when the game ends.
    if (s.count !== SURVIVAL) rememberQuestions(s.challenge, selected.questions);
    const engine = bootstrapEngine = new SoloEngine(staticManifest, data, selected.questions,
      s.challenge === 'landmark' ? landmarkRulesForSettings(s, data.regions.find(r => r.id === s.county)?.areaM2) : undefined, tapRulesForSettings(s, data.regions, data.bounds));
    await Promise.all([
      engine.ready().then(() => progress('計分引擎', true)),
      prepareClues(s, current, progress).catch(error => { clueFailure = ['地形', '道路與河川'].includes(error.clueStage); throw error; })
    ]);
    if (generation !== bootstrapGeneration) { engine.close(); return; }
    const record = createSoloRecord(s, selected.questions, nickname);
    if (plan) record.daily = { date: plan.date, number: plan.number };
    bootstrapEngine = null; bootstrappingLocal = false; roomLoadReady = true; roomLoadError = ''; roomLoadKey = null; clockOffset = 0; lastQuestion = null; lastPhase = null;
    solo = new SoloGame(record, { data, engine, onChange(value) { if (!solo?.active) return; state = value; $('#connection').textContent = ''; renderState(); }, onMessage: message });
    solo.publish();
  } catch (error) {
    if (generation !== bootstrapGeneration) return;
    bootstrappingLocal = false; bootstrapEngine?.close(); bootstrapEngine = null; vectorController?.abort(); vectorView = null;
    $('#lobby').innerHTML = `<div class="card"><h1>載入失敗</h1><p role="alert">${esc(error.message)}</p><div class="row"><button class="primary" data-action="retry-local-load">重試</button>${clueFailure ? '<button data-action="use-hard">改用高手模式</button>' : ''}<button data-action="back-home">返回首頁</button></div></div>`;
    focusHeading('#lobby h1');
  }
}
// Closing the tutorial (finished, skipped, Esc or the back gesture) also covers the touch hint, and restarts the clock it held
// up. It runs before the dialog closes: the dialog's own close event arrives a task later, after a quick next key press.
function closeTutorial() {
  const dialog = $('#coach-dialog'); if (!dialog.open) return;
  try { if (isTap(state?.settings || settings)) localStorage.setItem('circle-tap-hint', '1'); else localStorage.setItem('circle-touch-hint', '2'); } catch {}
  if (coachAuto && state?.local) solo?.restartClock();
  coachAuto = false; dialog.close();
}
$('#coach-dialog').addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); closeTutorial(); } });
$('#coach-dialog').addEventListener('cancel', e => { e.preventDefault(); closeTutorial(); });
document.addEventListener('visibilitychange', () => { if (document.hidden && state?.local) flushDraft(false, true); });
// Shortcuts press the visible button, so every rule about when an action is allowed stays in one place.
document.addEventListener('keydown', e => {
  if (e.defaultPrevented || e.altKey || document.querySelector('dialog[open]') || e.target.closest?.('input, select, textarea, [contenteditable="true"]')) return;
  // The same action can exist on several screens (home and play both have a help button): use the one on screen.
  const press = selector => { const el = [...document.querySelectorAll(selector)].find(b => !b.disabled && !b.closest('[hidden]') && b.getClientRects().length); if (!el) return false; e.preventDefault(); el.click(); return true; };
  const hostNext = () => state?.phase === 'reveal-scores' && press('#force');
  if (e.key === '?') { press('[data-action="help"]'); return; }
  if (document.body.dataset.screen !== 'play' || !map) return;
  if (e.ctrlKey || e.metaKey) { if (e.key.toLowerCase() === 'z') press('#undo'); return; }
  if (e.key === 'Enter') { if (!e.target.closest?.('button, a, summary')) press('#submit') || press('#next') || press('#seen') || hostNext(); }
  else if (e.key === 's' || e.key === 'S') press('#skip-question');
  else if (e.key === 'r' || e.key === 'R') press('#clear');
  else if (e.key === 'n' || e.key === 'N') press('#next') || hostNext();
  else if (e.key === '+' || e.key === '=') { e.preventDefault(); map.zoom(1.4); }
  else if (e.key === '-' || e.key === '_') { e.preventDefault(); map.zoom(1 / 1.4); }
  else if (e.key === '0') press('[data-action="home-map"]');
});
// Copies the text, or offers it in a box to select when the clipboard is refused.
async function copyText(text, button, fallback) {
  const label = button.dataset.label ||= button.textContent;
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = '已複製'; setTimeout(() => { if (button.isConnected) button.textContent = label; }, 2000);
    message('成績已複製，可以貼到聊天室。', 'info');
  } catch {
    fallback.innerHTML = `<label class="share-fallback">請選取後複製<textarea readonly rows="5">${esc(text)}</textarea></label>`;
    const field = fallback.querySelector('textarea'); field.focus(); field.select();
  }
}
async function copyResult(button) {
  if (state.daily && dailyRun) { await copyText(dailyShareText(dailyRun, dailyStatus(dailyDays(), dailyRun.date).streak, externalUrl(`${location.origin}/`)), button, $('#share-fallback')); return; }
  const single = state.mode === 'single', landmark = state.settings.challenge === 'landmark', tap = isTap(state.settings), challenge = scoreKind(state.settings);
  const me = state.standings.find(p => p.id === state.you);
  const results = single ? state.history.map(q => q.results[state.you]) : me?.perQuestion || [];
  const average = me ? `${inPoints(challenge) ? '平均得分' : '平均吻合度'} ${scoreText(me.score, challenge)}` : '';
  const survived = single && state.settings.count === SURVIVAL ? `生存 ${state.history.filter(q => !isMiss(q.results[state.you], state.settings.challenge)).length} 題 · ` : '';
  const summary = single ? `${survived}${average}${landmark || tap ? ` · ${(tap ? tapSummary(state.history, state.you, challenge) : landmarkSummary(state.history, state.you)).replace(/^🎯\s*/, '')}` : ''}`
    : `${me?.rank == null ? '本局無有效名次' : `第 ${me.rank} 名／${state.standings.length} 人 · ${me.points} 點`}${average ? ` · ${average}` : ''}`;
  const text = shareText({ heading: `圈出台灣｜${challengeScope(data, state.settings)}${state.settings.difficulty === 'hard' ? '・高手模式' : ''}`, results, challenge, summary, url: externalUrl(`${location.origin}/`) });
  await copyText(text, button, $('#share-fallback'));
}

try {
  const response = await fetch('/assets/current.json'); if (!response.ok) throw new Error('地圖載入失敗，請重試。');
  staticManifest = await response.json(); localAssets = new SoloAssets(staticManifest, { night: () => INK.theme === 'night', onTileEvicted: releaseNightTile }); data = defaultData = await localAssets.catalog();
  try {
    const response = await fetch('/environment.json'); if (!response.ok) throw new Error();
    environment = await response.json();
    if (!['local', 'coming', 'available', 'unavailable'].includes(environment.multiplayer) || (environment.multiplayer === 'available' && !/^https?:$/.test(new URL(environment.url).protocol))) throw new Error();
  } catch { environment = { multiplayer: 'unavailable', url: null }; }
  map = new GameMap($('#map'), data, { onMessage: message, onFeedback: haptic, insets: mapInsets, onViewChange() { queueViewportClues(); updateScaleBar(); }, onChange(points, immediate) {
    syncStrokeButtons();
    if (isTap(state?.settings)) { if (state.phase === 'answering') { $('.target-kicker').textContent = tapKicker(points); if (points.length && $('#error').classList.contains('is-info')) clearMessage(); } }
    else if (state?.settings?.challenge === 'landmark' && state.phase === 'answering') { $('.target-kicker').textContent = landmarkKicker(points); renderEstimate(points); }

    if (state?.free) { socket.draft(points); return; }
    if (immediate) flushDraft(false, true); else if (!draftTimer) draftTimer = setTimeout(() => flushDraft(), 160);
  } });
  for (const button of $('#mode-tabs').querySelectorAll('button')) button.disabled = false;
  $('#connection').textContent = ''; renderHome(); setInterval(updateClock, 100);
  let stored; try { stored = sessionStorage.getItem('circle-session'); } catch {}
  const invite = new URLSearchParams(location.search).get('room');
  const saved = savedSession(stored, invite);
  if (stored && !saved) persistSession(null);
  if (saved && environment.multiplayer === 'local') { session = saved; autoStart = session.mode === 'single'; connect({ type: 'resume', code: session.code, token: session.token }); }
  else if (invite) { if (stored) persistSession(null); session = null; mode = 'multi'; homeEntry = 'join'; joinCode = invite; renderHome(); focusHeading('#home-form h1'); }
} catch (error) { console.error('Game loading failed', error); show('home'); const detail = error instanceof TypeError || error instanceof SyntaxError ? '請檢查網路並重試。' : error.message; $('#home-form').innerHTML = `<div class="card"><h1>地圖載入失敗</h1><p role="alert">${esc(detail)}</p><button data-action="reload-page">重試</button></div>`; }
