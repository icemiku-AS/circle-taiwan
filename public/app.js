import { GameMap } from './map.js';
import {
  boxOf, countiesIn, fetchOnce, islandCorner, islandWidth, showsIsland, townPacks, townsShow
} from './closeup.js';
import {
  kilometres, scoreNumber, tapFeedback, tapSummary, areaText, scoreImage, dailyImage, blitzImage, multiplayerScoreImage,
  challengeScope,
  roundCell, comparison, scoreText, landmarkDetails, landmarkFeedback, landmarkSummary, questionName, missGapM,
  BLITZ_TITLE, headline, outcomeBeside, outcomeLine, outcomeText, recipient, roundNote, tripLines
} from './share.js';
import {
  questionPool, extentForSettings, roams, CHALLENGE_SECONDS, COUNTY_TOUR, SWEEP, sweepAllowed, TAP_SECONDS, isTap,
  scoreKind, inPoints, countAllowed, POOLS, COUNTY_POOLS, POOL_NAMES, BLITZ, BLITZ_PENALTY, SURVIVAL, SURVIVAL_LIVES, isMiss, isTimed
} from '../shared/rules.js';
import {
  area, landmarkRulesForSettings, landmarkScoreForArea, regionAt, tapRulesForSettings
} from '../shared/scoring.js';
import { MultiplayerHTTP, ANSWER_GRACE } from './multi-client.js';
import { SoloAssets } from './solo-assets.js';
import { SoloEngine } from './solo-engine.js';
import { SoloGame, createSoloRecord, selectQuestions } from './solo-game.js';
import { recentQuestions, rememberQuestions } from './recent.js';
import { stampVerdict, stampGrid, shareText, stampDate, stampTilt, islandPath } from './passport.js';
import { playArt, playCards, playTitle } from './play-cards.js';
import { clockText, compareOutcomes, keepBest, outcome } from './outcome.js';
import { NAME_LIMIT, challengeHash, challengeable, cleanName, parseChallenge, readChallenge } from './challenge.js';
import { INK, applyInk, tone, THEME_KEY, THEME_BAR, releaseNightTile } from './theme.js';
import { Atlas } from './atlas.js';
import { latestOnly, leavePrompt, playerLabel, removePrompt } from './controls.js';
import { StrokeAreas, shownArea } from './estimate.js';
import { HAPTIC_MS, externalUrl, initialTouchInput, isLineApp } from './touch.js';
import { Sound, stampSound } from './sound.js';
import {
  TAP_TUTORIAL_KEY, TUTORIAL_KEY, helpNotes, helpRows, markTutorialSeen, shouldShowTutorial, tutorialSteps
} from './tutorial.js';
import { localStore } from './storage.js';
import {
  dailyDateLabel, dailyDays, dailyKind, dailyNumber, dailyPlan, dailyRecord, dailySettings, dailyShareText,
  dailyStreak, dailyTheme, saveDaily, taipeiDate
} from './daily.js';
import {
  $, coarsePointer, esc, totalTime, seconds, fade, reducedMotion, plain, verdictHTML, message, clearMessage,
  focusHeading, options, restoreFocus, setText, copyText
} from './page.js';
import { countLabel, defaultSettings, PRESETS, TAP_PRESETS } from './trips.js';
import { miniStamp, tiersOf, stampDots, LENS, placeHTML, PEN } from './postmarks.js';
import { inviteUrl, inviteQr } from './invite.js';
import { keepFootprint, startFootprints } from './footprints.js';
import { FootprintPage, fillBars, footprintRow } from './footprint-page.js';
import { ShapePage } from './shape-page.js';
import { actionsHTML, reportHTML } from './report.js';

// Every module arrived and fits together: tell theme-boot.js, which reloads the page when that fails.
globalThis.circleStarted = true;
try { sessionStorage.removeItem('circle-retry'); } catch {}

// The visitor badge counts every load, so only the public site asks hits.sh for it; local and preview builds leave it out.
const visitorBadge = $('.visitor-count');
if (visitorBadge && location.hostname === 'circle.hiyaowl.com') {
  visitorBadge.src = visitorBadge.dataset.src;
  visitorBadge.parentElement.hidden = false;
}
// Phones: LINE's in-app browser can be swiped away mid-stroke, so it gets a hint, and the player picks dragging or tapping points.
const inLine = isLineApp(navigator.userAgent);
const TOUCH_INPUT_KEY = 'circle-touch-input', LINE_HINT_KEY = 'circle-line-hint';
let touchInput = initialTouchInput((() => {
  try {
    return localStorage.getItem(TOUCH_INPUT_KEY);
  } catch {
    return null;
  }
})(), navigator.userAgent);
// One switch covers sound and vibration (only Android browsers vibrate). Audio starts on the first tap or key press.
const sound = new Sound();

const haptic = kind => {
  if (sound.on && coarsePointer()) {
    try { navigator.vibrate?.(HAPTIC_MS[kind]); } catch {}
  }
};

for (const type of ['pointerdown', 'touchend', 'keydown']) {
  document.addEventListener(type, () => sound.unlock(), { capture: true, passive: true });
}

function syncSound() {
  for (const button of document.querySelectorAll('[data-action="toggle-sound"]')) {
    button.setAttribute('aria-pressed', String(sound.on));
  }
}

syncSound();
const lineHint = $('#line-hint');
if (lineHint && inLine && !(() => {
  try { return sessionStorage.getItem(LINE_HINT_KEY); } catch { return null; }
})()) {
  $('#line-open').href = externalUrl(location.href);
  lineHint.hidden = false;
  // theme-boot.js took a friend's challenge out of the address, so put it back for the browser that opens next.
  $('#line-open').addEventListener('click', () => {
    $('#line-open').href = externalUrl(location.href) + (arrivedChallenge() || '');
  });
}

// The lightning round: every tap is an answer, nothing waits to be pressed and the panel with the result stays away.
const isBlitz = () => state?.settings?.count === BLITZ;

const score = value => scoreText(value, scoreKind(state?.settings || settings), state?.mode === 'multi');
// Clues are on by default; the hard setting is an opt-in "expert mode" that strips the map down.
// The name a room starts from until the player writes one.
const NO_NAME = '玩家';
let data;
let map;
// The footprints page, made when it is first opened.
let footprints = null;
// 看形狀猜地名, made when it is first played. It has no `state`: while it is on screen, that is null.
let shapes = null;
let socket;
let state;
let session;
let mode = 'single';
let settings = { ...defaultSettings };
let nickname = NO_NAME;
let lobbyRender = {};
// Day / 夜光島 switch in the page corner. CSS follows data-theme on <html>; canvases read INK when they paint, so a repaint is enough.
// theme-boot.js has already applied the saved choice, or else the phone's, before the first paint.
const boot = globalThis.circleTheme || { chosen: null, dark: false };

function setTheme(name, save = true) {
  const theme = applyInk(name), root = document.documentElement;
  if (theme === 'night') {
    root.dataset.theme = 'night';
  } else {
    delete root.dataset.theme;
  }
  if (save) {
    boot.chosen = theme;
    boot.picked = true;
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch { /* Not remembered when storage is blocked. */ }
  }
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_BAR[theme]);
  for (const button of document.querySelectorAll('[data-action="toggle-theme"]')) {
    button.setAttribute('aria-pressed', String(theme === 'night'));
  }
  for (const el of document.querySelectorAll('[data-color]')) {
    el.style.backgroundColor = tone(el.dataset.color);
  }
  for (const el of document.querySelectorAll('[data-text-color]')) {
    el.style.color = tone(el.dataset.textColor);
  }
  map?.render();
  footprints?.redraw();
  shapes?.redraw();
  if (data && state?.history && !$('#results').hidden) drawResultThumbs();
}

setTheme(INK.theme, false);
// The phone turned dark or light, or its browser turned out to recolour the page. The player's own choice stays.
boot.onchange = () => {
  const wanted = boot.chosen || (boot.dark ? 'night' : 'day');
  if (wanted !== INK.theme) switchTheme(wanted, false);
};

// Night copies share the tile budget, so make room for them and let the clue view re-plan.
// The page fades from one look to the other where the browser can.
function switchTheme(name, save) {
  fade(() => {
    setTheme(name, save);
    localAssets?.trimTiles();
    queueViewportClues();
  });
}

let homeEntry = 'create';
let joinCode = '';
let playersExpanded = false;
let rankingView = 'round';
try { nickname = (localStorage.getItem('circle-nickname') || nickname).slice(0, 16); } catch {}
// The last itinerary is restored into the form and offered as a one-tap ticket.
let lastTrip = null, setupOpen = false, atlas = null;
try {
  lastTrip = JSON.parse(localStorage.getItem('circle-settings') || 'null');
  if (lastTrip && typeof lastTrip === 'object') {
    settings = { ...defaultSettings, ...lastTrip };
  } else {
    lastTrip = null;
  }
} catch {
  lastTrip = null;
}

function rememberSettings(value) {
  lastTrip = { ...value };
  try {
    localStorage.setItem('circle-settings', JSON.stringify(lastTrip));
  } catch {}
}

function randomCounty(avoid) {
  const counties = defaultData.regions.filter(r =>
    r.level === 'county' &&
    r.id !== avoid &&
    defaultData.regions.filter(t => t.level === 'town' && t.county === r.id).length >= 10);
  return counties[Math.floor(Math.random() * counties.length)].id;
}

let countUp = { key: null, start: 0, ms: 650 };

// The reveal score counts up once per question; renders in between read the same clock.
function countedScore(key, value) {
  if (countUp.key !== key) {
    countUp = { key, start: performance.now(), ms: 650 };
    if (!reducedMotion()) requestAnimationFrame(tickCount);
  }
  const t = reducedMotion() ? 1 : Math.min(1, (performance.now() - countUp.start) / countUp.ms);
  return value * (1 - (1 - t) ** 3);
}

function tickCount() {
  const el = $('#single-result .count');
  if (!el) return;
  const t = Math.min(1, (performance.now() - countUp.start) / countUp.ms);
  el.textContent = scoreNumber(Number(el.dataset.value) * (1 - (1 - t) ** 3), el.dataset.kind);
  if (t < 1) requestAnimationFrame(tickCount);
}

const releaseId = document.documentElement.dataset.releaseId;
let solo;
let staticManifest;
let localAssets;
let defaultData;
let environment = { multiplayer: 'coming', url: null };
let bootstrappingLocal = false;
let bootstrapGeneration = 0;
let bootstrapEngine;
let bootstrapRetry;
let localPlan = null;
let dailyRun = null;
let clockOffset = 0;
let lastQuestion = null;
let lastPhase = null;
let focus = null;
let draftTimer;
// The first game on this device opens the tutorial over its first question; finishCue plays the results sound once per game.
let tutorialPending = shouldShowTutorial();
let tapTutorialPending = tutorialPending && shouldShowTutorial(localStore(), TAP_TUTORIAL_KEY);
let coachStep = 0;
let coachAuto = false;
let cueKey = null;
let finishCue = null;
// Reveals move the map once per question; right answers in sweeps and tours go on by themselves once.
let glided = null, autoNextFor = null;
let vectorTimer;
let vectorController;
let vectorView;
let vectorViewport;
let vectorRequest = 0;
// Postmarks earned this game, by question number, for the row in the side rail.
let trail = { code: null, marks: new Map() };
let roomLoadKey = null;
let roomLoadReady = false;
let roomLoadError = '';
let assets = { id: null, values: new Map(), pending: new Set(), failed: new Set() };
const wideRail = matchMedia('(min-width: 1024px) and (min-height: 600px)');
const railSizes = new ResizeObserver(() => {
  $('#play').style.setProperty('--head-h', `${$('.game-header').offsetHeight}px`);
  $('#play').style.setProperty('--dock-h', `${$('.game-dock').offsetHeight}px`);
  measureSheet();
  if (map?.reveal) layReveal();
});
railSizes.observe($('.game-header'));
railSizes.observe($('.game-dock'));
railSizes.observe($('#result-panel'));
// On phones a result sheet is only as tall as what it says, and the map takes the rest.
function measureSheet() { $('#play').style.setProperty('--sheet-h', `${$('#result-panel').offsetHeight}px`); }
let reviews = new Map();
let reviewPending = new Map();
let reviewFailed = new Set();
let resultKey = null;
const now = () => Date.now() + clockOffset;

function show(id) {
  if (document.body.dataset.screen !== id) {
    if (id !== 'play') window.scrollTo(0, 0);
    requestAnimationFrame(() => { if (document.body.dataset.screen === id) focusHeading(`#${id} h1`); });
  }
  if (id !== 'play') {
    map?.suspend();
    endPlainLook();
  }
  if (id !== 'lobby') $('#rename-dialog').close();
  if (id === 'home' || id === 'results') {
    vectorController?.abort();
    vectorRequest++;
    vectorView = vectorViewport = null;
    clearTimeout(vectorTimer);
    localAssets?.clearTiles();
    if (map?.clues?.raster || map?.clues?.relief) {
      map.clues.raster = map.clues.relief = null;
      map.clues.bounds = null;
      map.clues.viewKey = null;
    }
  }
  if (document.body.dataset.screen === 'results' && id !== 'results') {
    for (const canvas of $('#results').querySelectorAll('canvas')) canvas.width = canvas.height = 0;
    $('#results').innerHTML = '';
  }
  document.body.dataset.screen = id;
  $('#mode-tabs').hidden = id !== 'home';
  for (const section of document.querySelectorAll('main > section')) {
    section.hidden = section.id !== id;
  }
}

// The village list downloads only when a village game is chosen, restored or possible in a room.
let villages = null;

function needVillages() {
  return villages ||= localAssets.villages().then(list => {
    defaultData.regions.push(...list);
  }).catch(error => {
    villages = null;
    throw error;
  });
}

function available(s) { return questionPool(s, data.regions); }

function fixSelection(s, whichMode = mode) {
  s = { ...s };
  s.play = isTap(s) ? 'tap' : 'circle';
  if (!['easy', 'hard'].includes(s.difficulty)) s.difficulty = 'easy';
  if (whichMode === 'single') {
    s.seconds = null;
  } else if (!data.times.includes(s.seconds)) {
    s.seconds = 20;
  }
  s.speedBonus = whichMode === 'multi' && !isTap(s) && (s.speedBonus === true || s.speedBonus === 'true');
  if (s.challenge !== 'landmark' || !POOLS.includes(s.pool)) s.pool = 'popular';
  if (s.challenge === 'county') {
    s.scope = 'mainland';
    s.county = '';
    s.town = '';
  }
  if (s.challenge === 'landmark') {
    if (!['mainland', 'county'].includes(s.scope)) s.scope = 'mainland';
    if (s.scope === 'county' && !data.regions.some(r => r.level === 'county' && r.id === s.county)) {
      s.county = '10004';
    }
    if (s.scope === 'mainland') {
      s.county = '';
    } else if (!COUNTY_POOLS.includes(s.pool)) {
      s.pool = 'popular';
    }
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
    if (!villages.some(v => v.county === s.county)) {
      s.county = villages.some(v => v.county === '63000') ? '63000' : villages[0]?.county || '';
    }
    if (!villages.some(v => v.town === s.town && v.county === s.county)) {
      s.town = s.county === '63000' && villages.some(v => v.town === '63000030')
        ? '63000030'
        : villages.find(v => v.county === s.county)?.town || '';
    }
  }
  if (!countAllowed(s.count, whichMode, s.challenge, s)) s.count = 5;
  return s;
}

const challengeHelp = s =>
  isTap(s)
    ? (scoreKind(s) === 'pin' ? '越近越高分' : '看到名字，點那一塊')
    : s.challenge === 'landmark' ? '圈到才有分，圈越小越高分' : '和邊界越吻合越高分';

// Describes what expert mode leaves on the map.
const expertHelp = s => s.challenge === 'landmark' ? '只剩行政區界線' : '只剩海岸輪廓';

function countHelp(s, pool) {
  if (s.count === SWEEP) {
    return `${data.regions.find(r => r.id === s.county)?.name || '這個縣市'} ${pool} 個鄉鎮市區，比總時間`;
  }
  if (s.count === SURVIVAL) {
    return `${{ tap: '點錯', pin: '不到 50 分', landmark: '沒圈到' }[scoreKind(s)] || '50 分以下'}算失誤，${SURVIVAL_LIVES} 次就結束`;
  }
  if (s.challenge === 'county' && s.count === COUNTY_TOUR) return `${COUNTY_TOUR} 縣市各一題，比總時間`;
  return pool < s.count ? `這個範圍只有 ${pool} 題` : '';
}

function settingsFields(s, whichMode, disabled = false) {
  const counties = data.regions.filter(r =>
    r.level === 'county' &&
    (s.challenge !== 'village' || data.regions.some(v => v.level === 'village' && v.county === r.id)));
  const towns = data.regions.filter(r =>
    r.level === 'town' && r.county === s.county && data.regions.some(v => v.level === 'village' && v.town === r.id));
  const field = (name, label, html) =>
    `<label>${label}<select name="${name}" data-setting ${disabled ? 'disabled' : ''}>${html}</select></label>`;
  const chips = (key, label, values) =>
    `<input type="hidden" name="${key}" data-setting value="${s[key]}"><div class="chips cols-${Math.min(values.length, 4)}" role="group" aria-label="${label}">${values.map(
      ([value, title]) =>
        `<button type="button" class="chip" data-action="choose-setting" data-setting-key="${key}" data-value="${value}" aria-pressed="${String(s[key]) === String(value)}" ${disabled
          ? 'disabled'
          : ''}>${title}</button>`
    ).join('')}</div>`;
  // On a wide screen the room's steps stand two to a row, apart from the wide ones.
  const step = (title, body, help = '', look = '') =>
    `<div class="step${look}"><p class="step-title">${title}</p>${body}${help
      ? `<p class="step-help">${help}</p>`
      : ''}</div>`;
  const pool = available(s).length;
  const countyField = label =>
    field('county', '縣市', options(counties.map(r => r.id), s.county, id => counties.find(r => r.id === id)[label]));
  const scope = s.challenge === 'county' ? '' : s.challenge === 'village'
    ? step(
      '範圍',
      `<div class="fields">${countyField('label')}${field(
        'town',
        '鄉鎮市區',
        options(towns.map(r => r.id), s.town, id => towns.find(r => r.id === id).label)
      )}</div>`,
      '',
      ' is-wide'
    )
    : step(
      '範圍',
      chips('scope', '出題範圍', [['mainland', '全島'], ['county', '指定縣市']]) + (s.scope === 'county'
        ? `<div class="fields single">${countyField(s.challenge === 'landmark' ? 'name' : 'label')}</div>`
        : ''),
      '',
      ' is-wide'
    );
  // Packs and themes cover the whole island; a single county offers its top 20 or everything.
  const pools = s.challenge !== 'landmark' ? '' : step(
    '題庫',
    s.scope === 'county'
      ? chips('pool', '題庫', [
        ['popular', '縣市精選 20'],
        ['all', `全部 ${questionPool({ ...s, pool: 'all' }, data.regions).length} 題`]
      ])
      : chips(
        'pool',
        '題庫',
        POOLS.map(value => [value, POOL_NAMES[value]])
      ),
    `共 ${pool} 個景點`,
    ' is-wide'
  );
  const counts = [
    ...data.counts[whichMode],
    ...(whichMode === 'single' && s.challenge === 'county' ? [COUNTY_TOUR] : []),
    ...(whichMode === 'single' && sweepAllowed(s) ? [SWEEP] : []),
    ...(whichMode === 'single' ? [SURVIVAL] : [])
  ];
  const countTitle = n =>
    n === SWEEP
      ? `全部 ${pool} 題`
      : n === SURVIVAL
        ? `生存<span class="hearts" aria-hidden="true">${'♥'.repeat(SURVIVAL_LIVES)}</span>`
        : s.challenge === 'county' && n === COUNTY_TOUR ? `環島 ${n}` : countLabel(n);
  const tap = isTap(s);
  return (state ? step('玩法', playCards(s.play), '', ' is-wide') : '')
    + step(
      tap ? '點什麼' : '圈什麼',
      chips('challenge', '挑戰類型', [['county', '縣市'], ['town', '鄉鎮市區'], ['village', '家鄉村里'], ['landmark', '知名景點']]),
      challengeHelp(s),
      ' is-wide'
    )
    + scope + pools
    + (whichMode === 'multi'
      ? step(
        '房間',
        `<div class="fields">${field(
          'seconds',
          '每題時間',
          options(data.times, s.seconds, n => `${n} 秒`)
        )}${field('capacity', '人數上限', options([2, 3, 4, 5, 6, 7, 8], s.capacity, n => `${n} 人`))}</div>`,
        tap ? '同分時，先送出的人贏' : '',
        tap ? ' is-tall' : ''
      )
      + (tap ? '' : step('快手加成', chips('speedBonus', '快手加成', [['false', '關閉'], ['true', '開啟']]), '最快答好的人多 1 點'))
      : '')
    + step('題數', chips('count', '題數', counts.map(n => [n, countTitle(n)])), countHelp(s, pool))
    + `<div class="expert"><input type="hidden" name="difficulty" data-setting value="${s.difficulty}"><button type="button" class="expert-switch" data-action="choose-setting" data-setting-key="difficulty" data-value="${s.difficulty === 'hard'
      ? 'easy'
      : 'hard'}" aria-pressed="${s.difficulty === 'hard'}" ${disabled ? 'disabled' : ''}><span class="expert-track" aria-hidden="true"></span><span class="expert-copy"><strong>高手模式</strong><small>${expertHelp(s)}</small></span></button></div>`;
}

function formSettings(form, base) {
  const result = { ...base };
  for (const el of form.querySelectorAll('[data-setting]')) {
    result[el.name] = ['count', 'seconds', 'capacity'].includes(el.name)
      ? Number(el.value)
      : el.name === 'speedBonus' ? el.value === 'true' : el.value;
  }
  return fixSelection(result, state?.mode || mode);
}

const questionCount = s => Math.min(s.count, available(s).length);

function tripNote(s) {
  return `${challengeScope(data, s)}${s.difficulty === 'hard' ? ' · 高手模式' : ''} · ${s.count === SURVIVAL
    ? `生存 ${SURVIVAL_LIVES} 命`
    : `${questionCount(s)} 題`}`;
}

function renderHome() {
  const active = $('#home-form').contains(document.activeElement) ? document.activeElement : null;
  const tripScroll = $('#home-form .trip-scroll')?.scrollTop || 0;
  show('home');
  if (!atlas && defaultData) {
    atlas = new Atlas($('#home-map'), defaultData, { reducedMotion });
    localAssets.spotlight().then(spots => atlas.show(spots)).catch(error => {
      atlas.show([]);
      console.warn('Postcards unavailable', error);
    });
  }
  settings = fixSelection(settings);
  for (const button of $('#mode-tabs').querySelectorAll('button')) {
    button.setAttribute('aria-pressed', button.dataset.action === `${mode}-mode`);
  }
  const joining = mode === 'multi' && homeEntry === 'join';
  // On a wide screen the way to the footprints stands on the map; a phone has it under the departure button (style.css).
  const feet = footprintRow(defaultData.regions);
  const cartouche = $('#home-map .atlas-cartouche');
  cartouche.querySelector('.footprint-row')?.remove();
  cartouche.insertAdjacentHTML('beforeend', feet);
  fillBars(cartouche);
  // One-tap trips sit above the form; the form itself already restores the last trip.
  const tap = isTap(settings);
  const title = mode === 'single' ? tap ? '今天點哪裡？' : '今天圈哪裡？' : '今天跟誰玩？';
  // The two play cards say what the panel is for, so playing alone needs no visible title and help moves down to the one-tap
  // trips. Someone joining a room plays whatever the host picked, so they get no cards.
  const helpLink =
    '<button type="button" data-action="help" class="text-link" aria-label="玩法說明"><span class="help-long">玩法</span>說明</button>';
  const single = mode === 'single';
  const presets = mode !== 'single'
    ? ''
    : `<section class="presets" aria-labelledby="presets-title"><div class="presets-head"><h2 id="presets-title">一鍵出發</h2>${helpLink}</div><div class="preset-list">${(tap
      ? TAP_PRESETS
      : PRESETS).map(
        t =>
          `<button type="button" class="preset" data-action="quick-start" data-preset="${t.id}"><strong>${esc(t.title)}</strong><small>${esc(t.note)}</small><span class="preset-go" aria-hidden="true">→</span></button>`
      ).join('')}</div></section>`;
  const go = mode === 'single' ? settings.count === SURVIVAL ? '出發・生存模式' : `出發・${questionCount(settings)} 題` : '開房';
  const room = mode !== 'multi'
    ? `<input type="hidden" name="nickname" value="${esc(nickname)}">`
    : `<div class="room-fields"><div class="segmented room-entry" role="group" aria-label="多人入口"><button type="button" data-action="entry-join" aria-pressed="${joining}">加入房間</button><button type="button" data-action="entry-create" aria-pressed="${!joining}">建立房間</button></div><label>暱稱<input name="nickname" maxlength="16" required value="${esc(nickname)}" autocomplete="nickname" placeholder="輸入顯示暱稱"></label>${joining
      ? `<div class="join-inline"><label for="room-code">房號</label><div class="row"><input id="room-code" name="code" form="join" maxlength="6" required autocomplete="off" value="${esc(joinCode)}" placeholder="6 碼房號"><button type="button" class="go-button" data-action="join-room">加入房間 →</button></div></div>`
      : ''}</div>`;
  $('#home-form').innerHTML = `<form id="setup" class="trip-panel${setupOpen ? ' is-open' : ''}">${offerCard()}${single
    ? `<h1 class="sr-only">${title}</h1>`
    : `<div class="trip-head"><h1>${title}</h1>${helpLink}</div>`}${room}${joining ? '' : playCards(settings.play)}
    ${single ? dailyCard(settings.play) : ''}${presets}<div class="trip-scroll">${joining
      ? ''
      : `${presets ? '<p class="trip-divider"><span>或自己排行程</span></p>' : ''}<div class="settings-fields" id="trip-settings">${settingsFields(settings, mode)}</div>`}</div>${joining
        ? ''
        : `<div class="trip-foot"><p class="trip-summary"><span>這趟行程</span><strong>${esc(tripNote(settings))}</strong></p><div class="trip-actions"><button type="button" class="trip-edit" data-action="toggle-setup" aria-controls="trip-settings" aria-expanded="${setupOpen}">${setupOpen
          ? '收起設定'
          : '改行程'}</button><button class="go-button" type="submit">${go} →</button></div></div>`}${single
            ? feet
            : ''}</form>
    ${mode === 'multi' ? '<form id="join" hidden><button type="submit" hidden tabindex="-1"></button></form>' : ''}`;
  fillBars($('#home-form'));
  $('[data-action="multi-mode"]').textContent = ['coming', 'unavailable'].includes(environment.multiplayer)
    ? '多人（準備中）'
    : '多人';
  if (mode === 'multi' && environment.multiplayer !== 'local') {
    const available = environment.multiplayer === 'available' && environment.url;
    const url = available ? new URL(environment.url, location.href) : null;
    const invite = new URLSearchParams(location.search).get('room');
    if (url && invite) url.searchParams.set('room', invite);
    $('#setup').outerHTML = `<div class="trip-panel multi-entry"><div class="trip-head"><h1>${available
      ? '前往多人遊戲'
      : environment.multiplayer === 'unavailable' ? '多人服務暫時無法使用' : '多人遊戲準備中'}</h1></div><p>多人使用獨立遊戲服務；單人練習可在這裡繼續</p>${available
        ? `<a class="entry-link" href="${esc(url.href)}">開啟多人入口 →</a>`
        : '<button disabled>多人入口尚未開放</button>'}</div>`;
    $('#join')?.remove();
  }
  const scroller = $('#home-form .trip-scroll');
  if (scroller) scroller.scrollTop = tripScroll;
  restoreFocus($('#home-form'), active);
}

function paddedBounds(bounds, padding = .25) {
  const dx = (bounds[2] - bounds[0]) * padding, dy = (bounds[3] - bounds[1]) * padding;
  return [bounds[0] - dx, bounds[1] - dy, bounds[2] + dx, bounds[3] + dy].map((n, i) =>
    Math.max(data.playBounds[i % 2], Math.min(data.playBounds[i % 2 + 2], n)));
}

async function fetchView(bounds, detail, progress = () => {}, mpp = 1 / map.view?.scale) {
  vectorController?.abort();
  vectorController = new AbortController();
  const request = ++vectorRequest;
  const clues = map.clues, signal = vectorController.signal;
  clues.bounds = null;
  clues.detail = -1;
  endPlainLook();
  const density = Math.min(globalThis.devicePixelRatio || map.dpr || 1, 2);
  const viewKey = localAssets.tileKey?.(bounds, mpp, density) || null;
  vectorView = { bounds, detail, clues, viewKey };
  const current = () => request === vectorRequest && !signal.aborted && map.clues === clues;
  const update = features => {
    if (!current()) return;
    features.sort((a, b) => ({ water: 0, river: 1, road: 2 })[a.kind] - ({ water: 0, river: 1, road: 2 })[b.kind]);
    if (!clues.raster &&
      clues.features?.length === features.length &&
      features.every((f, i) => f === clues.features[i])) {
      return;
    }
    clues.raster = null;
    clues.features = features;
    clues.generation++;
    map.render();
  };
  try {
    const ready = (name, promise) => Promise.resolve(promise).then(value => {
      if (current()) progress(name, true);
      return value;
    }, error => {
      error.clueStage = name;
      throw error;
    });
    if (viewKey) {
      const raster = await ready('地形', localAssets.tileView(bounds, mpp, density, signal));
      if (!current()) return;
      if (clues.raster?.key !== raster.key) {
        clues.raster = raster;
        clues.relief = null;
        clues.features = [];
        clues.generation++;
        map.render();
      }
      clues.bounds = bounds;
      clues.detail = detail;
      clues.viewKey = viewKey;
      progress('道路與河川', true);
      $('#clue-status').textContent = '';
      return;
    }
    // Without image tiles (an old browser) the full relief is one large download instead.
    if (!detail && clues.relief) {
      clues.relief = null;
      clues.generation++;
    }
    const relief = detail ? localAssets.reliefView(bounds, signal).then(view => {
      if (!view) return localAssets.clues(detail);
      if (current() && clues.relief?.key !== view.key) {
        clues.relief = view;
        clues.generation++;
        map.render();
      }
    }) : null;
    const [features] = await Promise.all([
      ready('道路與河川', localAssets.features(bounds, detail, signal, update)),
      ready('地形', relief)
    ]);
    if (!current()) return;
    update(features);
    clues.bounds = bounds;
    clues.detail = detail;
    clues.viewKey = null;
    $('#clue-status').textContent = '';
  } catch (error) { if (current()) throw error; }
  finally { if (request === vectorRequest) vectorView = null; }
}

// Circling towns: the county is given in the question, so its outline is on the map; the towns inside are the player's to draw.
const outlinesCounty = s => !isTap(s) && s.challenge === 'town' && s.difficulty === 'easy';

async function prepareClues(s, current, progress = () => {}) {
  if (isTap(s)) {
    progress('行政邊界');
    try {
      const { scopeOutline, internalBoundaries, tapRegions } = await localAssets.tapBoundaries(
        s,
        new Map(data.regions.map(r => [r.id, r.bounds]))
      );
      if (!current()) return;
      // Expert region games hide every line, so the map does not outline the region under the pin either.
      const lines = s.difficulty === 'easy' || s.challenge === 'landmark';
      Object.assign(map, {
        scopeOutline: lines ? scopeOutline : null,
        internalBoundaries: lines ? internalBoundaries : null,
        spotlight: lines && scopeOutline?.length ? scopeOutline : null,
        tapRegions,
        tapOutlined: lines
      });
      if (roams(s)) {
        const counties = await localAssets.boundaryPack('county');
        if (!current()) return;
        island = { lines: internalBoundaries, shapes: new Map(counties.map(r => [r.id, r.geometry])) };
      }
      progress('行政邊界', true);
      map.render();
    } catch (error) {
      error.clueStage = '行政邊界';
      throw error;
    }
  } else if (s.challenge === 'landmark') {
    progress('行政邊界');
    try {
      const boundaries = await localAssets.landmarkBoundaries(s);
      if (!current()) return;
      Object.assign(map, boundaries, { spotlight: boundaries.scopeOutline?.length ? boundaries.scopeOutline : null });
      progress('行政邊界', true);
      map.render();
    } catch (error) {
      error.clueStage = '行政邊界';
      throw error;
    }
  } else if (outlinesCounty(s)) {
    progress('行政邊界');
    try {
      const counties = await localAssets.boundaryPack('county');
      if (!current()) return;
      const shapes = new Map(counties.map(r => [r.id, r.geometry]));
      // A whole-island game gets its outline from enterCounty, county by county.
      if (roams(s)) {
        island = { lines: counties.flatMap(r => r.geometry), shapes };
      } else {
        Object.assign(map, {
          scopeOutline: shapes.get(s.county) || null,
          internalBoundaries: null,
          spotlight: shapes.get(s.county) || null
        });
      }
      progress('行政邊界', true);
      map.render();
    } catch (error) {
      error.clueStage = '行政邊界';
      throw error;
    }
  } else {
    map.scopeOutline = map.internalBoundaries = map.spotlight = null;
  }
  if (s.difficulty !== 'easy') return;
  progress('地形');
  let clues;
  try { clues = await localAssets.clues(); }
  catch (error) {
    error.clueStage = '地形';
    throw error;
  }
  if (!current()) return;
  progress('道路與河川');
  if (map.clues !== clues) {
    map.baseKey = null;
    map.baseContentKey = null;
    map.vectorPaths = null;
  }
  map.clues = clues;
  const extent = extentForSettings(s, data.regions, data.bounds);
  const mpp = Math.max((extent[2] - extent[0]) / 600, (extent[3] - extent[1]) / 400);
  const detail = mpp > 200 ? 0 : mpp > 35 ? 1 : 2, loaded = clues.bounds;
  const viewKey = localAssets.tileKey?.(
    paddedBounds(extent),
    mpp,
    Math.min(globalThis.devicePixelRatio || map.dpr || 1, 2)
  ) ||
    null;
  if (loaded &&
    (clues.viewKey || null) === viewKey &&
    clues.detail >= detail &&
    extent[0] >= loaded[0] &&
    extent[1] >= loaded[1] &&
    extent[2] <= loaded[2] &&
    extent[3] <= loaded[3]) {
    progress('地形', true);
    progress('道路與河川', true);
    return;
  }
  await fetchView(paddedBounds(extent), detail, progress, mpp);
}

// Whole-island town games: every question flies from the island into the county it names. Tap games show that county's towns
// once the map has landed, circle games only its own outline. Both were unpacked at the start of the game or soon after, so
// this rarely waits.
let island = null, visit = null;

function townLines(county) {
  if (!isTap(state.settings)) {
    return localAssets.boundaryPack('county').then(list => ({
      scopeOutline: list.find(r => r.id === county)?.geometry || null,
      internalBoundaries: null,
      tapRegions: null
    }));
  }
  return localAssets.tapBoundaries(
    { ...state.settings, scope: 'county', county },
    new Map(data.regions.map(r => [r.id, r.bounds]))
  );
}

function enterCounty(q) {
  const trip = visit = { question: q.id, landed: false, lines: null, ready: false };
  const easy = state.settings.difficulty === 'easy';
  const tap = isTap(state.settings);
  Object.assign(map, {
    scopeOutline: null,
    internalBoundaries: easy ? island?.lines : null,
    spotlight: easy ? island?.shapes.get(q.county) || null : null,
    tapRegions: [],
    tapOutlined: false
  });
  const settle = () => {
    if (visit !== trip || !trip.landed || !trip.lines || state?.question?.id !== q.id) return;
    Object.assign(map, {
      scopeOutline: easy ? trip.lines.scopeOutline : null,
      internalBoundaries: easy ? trip.lines.internalBoundaries : null,
      tapRegions: trip.lines.tapRegions,
      tapOutlined: easy && tap,
      ...(easy && !map.spotlight ? { spotlight: trip.lines.scopeOutline } : {})
    });
    map.render();
    trip.ready = true;
    if (state.local) solo?.restartClock();
    renderState();
  };
  const load = tries => townLines(q.county).then(lines => {
    trip.lines = lines;
    settle();
  }, () => {
    if (visit !== trip) return;
    if (tries) {
      setTimeout(() => { if (visit === trip) load(tries - 1); }, 1500);
    } else {
      message('這個縣市的界線載入失敗，請重新整理');
    }
  });
  map.fly(data.bounds, q.extent, () => {
    trip.landed = true;
    settle();
  });
  load(2);
  // A background tab does not animate; land anyway so the question is ready when the player returns.
  setTimeout(() => { if (visit === trip && !trip.landed) map.land(); }, 4000);
}

// While an answer is on screen, unpack the next county, so the next flight stays smooth.
function preloadCounty() {
  if (!isTap(state.settings)) return;
  const next = state.local
    ? solo?.record.questions[solo.record.index + 1]
    : socket?.details?.questions[socket.summary.index + 1];
  const county = data.regions.find(r => r.id === next)?.county;
  if (county && visit && visit.preloaded !== county) {
    visit.preloaded = county;
    townLines(county).catch(() => {});
  }
}

// A new question asks at once: its roads and rivers are usually at hand and join the first picture. Panning and zooming wait
// for the view to settle, and a map on its way has asked for where it is going.
function queueViewportClues(view = null) {
  const atOnce = Boolean(view);
  if (!atOnce && map.glideTo && !map.glideTo.legs) return;
  view ||= map.view;
  if (!state?.question || state.phase === 'results' || !map.cluesVisible || !map.clues || !view) {
    return;
  }
  if (state.mode === 'multi' && !state.players.find(p => p.id === state.you)?.loaded) return;
  const reveal = state.phase.startsWith('reveal');
  if (reveal && keepsPlainLook()) return;

  const bounds = map.visibleBounds(view, reveal).map((n, i) =>
    Math.max(data.bounds[i % 2], Math.min(data.bounds[i % 2 + 2], n)));
  if (bounds[0] >= bounds[2] || bounds[1] >= bounds[3]) {
    vectorController?.abort();
    vectorView = null;
    vectorViewport = null;
    clearTimeout(vectorTimer);
    $('#clue-status').textContent = '';
    return;
  }
  const mpp = 1 / view.scale, detail = mpp > 200 ? 0 : mpp > 35 ? 1 : 2;
  const expanded = paddedBounds(bounds, .2);
  const viewKey = localAssets.tileKey(expanded, mpp, map.dpr);
  const key = `${bounds}:${detail}:${viewKey}`;
  if (vectorViewport?.clues === map.clues && vectorViewport.key === key) return;
  vectorViewport = { clues: map.clues, key };
  clearTimeout(vectorTimer);

  const inside = area =>
    area && bounds[0] >= area[0] && bounds[1] >= area[1] && bounds[2] <= area[2] && bounds[3] <= area[3];
  const enough = source => (source.viewKey || null) === viewKey && source.detail >= detail && inside(source.bounds);
  if (enough(map.clues)) return;
  if (vectorView?.clues === map.clues && enough(vectorView)) return;
  vectorController?.abort();
  vectorView = null;
  vectorRequest++;
  const load = async () => {
    if (!state?.question || state.phase === 'results') return;
    if (document.activeElement?.dataset.action === 'retry-clues') {
      map.canvas.focus({ preventScroll: true });
    }
    $('#clue-status').textContent = '';
    try {
      await fetchView(viewKey ? expanded : paddedBounds(bounds, .3), detail, () => {}, mpp);
    } catch (error) {
      if (error.name !== 'AbortError') {
        $('#clue-status').innerHTML = '地圖載入失敗 <button type="button" data-action="retry-clues">重試</button>';
      }
    }
  };
  if (atOnce) {
    load();
  } else {
    vectorTimer = setTimeout(load, 180);
  }
}

// On a phone an answer is shown in the look it was given in. From the wide view, the relief and the large waters at hand do,
// however close the map goes: the roads around it are about a megabyte a question. They come when the player zooms or drags.
function keepsPlainLook() {
  const { clues } = map;
  if (map.handled || map.width >= 700) return false;
  if (clues.plain) return true;
  const wide = !clues.raster && !clues.relief && !(clues.detail > 0);
  if (!wide) return false;
  if (clues.features.length) {
    clearTimeout(vectorTimer);
    clues.plain = true;
    clues.generation++;
  }
  return true;
}

// Ends with the reveal. The clues outlive a question, and even a game, so the mark must not stay on them.
function endPlainLook() {
  if (!map?.clues?.plain) return;
  map.clues.plain = false;
  map.clues.generation++;
}

async function ensureRoomLoaded() {
  if (state.local || state.phase === 'results') return;
  if (roomLoadReady && state.players.find(p => p.id === state.you)?.loaded) return;
  const key = `${state.code}:${state.settingsRevision}`;
  if (roomLoadKey === key) return;
  roomLoadKey = key;
  roomLoadReady = false;
  roomLoadError = '';
  const current = state;
  const isCurrent = () =>
    state &&
    roomLoadKey === key &&
    state.code === current.code &&
    state.settingsRevision === current.settingsRevision &&
    state.phase !== 'results';
  try {
    await Promise.all([prepareClues(current.settings, isCurrent), socket.loadEngine()]);
    if (!isCurrent()) return;
    roomLoadReady = true;
    if (state.phase === 'lobby') {
      send({ type: 'loaded', revision: current.settingsRevision });
    } else {
      renderState();
    }
  } catch (error) {
    if (!isCurrent()) return;
    roomLoadError = error.message;
    renderState();
  }
}

function roundAsset(asset, player = '') {
  const cache = assets, key = `${asset}:${player}`;
  if (cache.values.has(key)) return cache.values.get(key);
  if (cache.pending.has(key) || cache.failed.has(key)) return null;
  cache.pending.add(key);
  socket.roundAsset(asset, player).then(value => {
    cache.values.set(key, value);
    if (asset === 'comparison') cache.values.set('neutral:', value.neutral);
  }).catch(error => {
    if (error.name !== 'AbortError') cache.failed.add(key);
  }).finally(() => {
    cache.pending.delete(key);
    if (assets === cache && state?.question?.id === cache.id && state.phase.startsWith('reveal')) {
      renderState();
    }
  });
  return null;
}

function resetAssets(id = null) {
  assets = { id, values: new Map(), pending: new Set(), failed: new Set() };
}

function resetReviews() {
  reviews = new Map();
  reviewPending = new Map();
  reviewFailed = new Set();
  resultKey = null;
}

function reviewAsset(id) {
  if (reviews.has(id)) return reviews.get(id);
  // At most ten rounds per game; two in flight also bounds a results-page refresh.
  if (reviewPending.size >= 2 || reviewPending.has(id) || reviewFailed.has(id)) return null;
  const cache = reviews, pending = reviewPending, failed = reviewFailed;
  const request = solo.review(id).then(value => {
    cache.set(id, value);
  }).catch(error => {
    if (error.name !== 'AbortError') failed.add(id);
  }).finally(() => {
    pending.delete(id);
    if (reviews === cache && state && ['results', 'reveal-scores'].includes(state.phase)) renderState();
  });
  pending.set(id, request);
  return null;
}

function playerIdentity(player, you = '（你）') {
  const duplicate = state.players.some(p => p.id !== player.id && !p.left && p.name === player.name);
  return `${esc(player.name)}${player.id === state.you ? you : ''}${duplicate
    ? ` <small>${esc(player.id.slice(0, 4))}</small>`
    : ''}`;
}

// What the room is about to play, for everyone in it.
function tripTicket(s) {
  const trip = tripLines(data, s, questionCount(s));
  return `<div class="trip-ticket">${playArt(s.play)}<p><strong>${esc(trip.title)}</strong><span>${esc(trip.sub)}</span></p></div>`;
}

function waitingStatus() {
  const q = state.question, me = state.players.find(p => p.id === state.you);
  if (q.checking) return '計分中…';
  if (!me.submitted) return '送出中…';
  // Nobody waits for a player who has left.
  const missing = state.players.some(p => !p.left && !p.submitted);
  if (!missing || now() >= q.deadline + ANSWER_GRACE) return '即將揭曉…';
  return now() < q.deadline ? '等其他人作答' : '還有人沒送出';
}

// style.css writes the seconds after the words, so a screen reader hears the words once and not every second. Past the end they
// count down to the reveal, which no longer waits for whoever is missing.
function showWaiting() {
  const text = waitingStatus();
  const overlay = $('#map-overlay');
  const { deadline } = state.question;
  const end = now() < deadline ? deadline : deadline + ANSWER_GRACE;
  setText('#map-overlay', text);
  if (['等其他人作答', '還有人沒送出'].includes(text)) {
    overlay.dataset.left = Math.max(1, Math.ceil((end - now()) / 1000));
  } else {
    delete overlay.dataset.left;
  }
}

function ranking(rows, title, cumulative = false) {
  const kind = scoreKind(state.settings), timed = isTap(state.settings);
  const heads = cumulative ? ['總積分'] : ['積分', inPoints(kind) ? '得分' : '吻合度 %', ...(timed ? ['用時'] : [])];
  const row = p => {
    const you = p.id === state.you, gone = p.left ? '（已離開）' : '';
    const cells = [p.points];
    if (!cumulative) cells.push(Number.isFinite(p.score) ? scoreNumber(p.score, kind, true) : '—');
    if (!cumulative && timed) cells.push(Number.isFinite(p.time) ? p.time.toFixed(1) : '—');
    const button =
      `<button type="button" class="rank-player player-name" data-action="compare" data-player="${p.id}" aria-pressed="${focus === p.id}"
      title="${esc(p.name)}${you ? '（你）' : ''}${gone}" data-text-color="${p.color}"><i class="dot" data-color="${p.color}"></i><span class="rank-label">${playerIdentity(p)}${gone}</span></button>`;
    return `<tr class="${you ? 'is-you' : ''} ${focus === p.id ? 'is-focused' : ''}" data-action="compare" data-player="${p.id}">
      <td><div class="rank-identity"><span class="rank-num">${p.rank == null ? '—' : p.rank + '.'}</span>${button}</div></td>${cells.map(
      cell =>
        `<td>${cell}</td>`
    ).join('')}</tr>`;
  };
  return `<div class="table-wrap"><table class="${cumulative ? 'cumulative-ranking' : ''}" aria-label="${esc(title)}">
    <thead><tr><th>名次／玩家</th>${heads.map(head => `<th>${head}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(row).join('')}</tbody></table></div>`;
}

function send(value) {
  if (state?.local) {
    if (value.type === 'next') {
      solo.next(value.questionId);
    } else if (value.type === 'skip-question') {
      solo.submit(value.questionId, true).catch(error => message(error.message));
    } else if (value.type === 'retry') {
      solo.retry().catch(error => message(error.message));
    }
    return true;
  }
  if (socket?.readyState !== 1) {
    message('還沒連上房間，請稍候再試');
    return false;
  }
  return socket.send(JSON.stringify(value)) ?? true;
}

function savedSession(stored, invite) {
  let saved;
  try { saved = stored ? JSON.parse(stored) : null; } catch { return null; }
  return saved && (!invite || (saved.mode === 'multi' && saved.code === invite)) ? saved : null;
}

function persistSession(value) {
  try {
    if (value) {
      sessionStorage.setItem('circle-session', JSON.stringify(value));
    } else {
      sessionStorage.removeItem('circle-session');
    }
  } catch {}
}

function connect(hello) {
  if (socket) {
    socket.intentional = true;
    socket.close();
  }
  $('#connection').textContent = '連線中…';
  const ws = socket = new MultiplayerHTTP({
    releaseId,
    manifest: staticManifest,
    data: defaultData,
    capture: () => map.points
  });
  const replaced = () => ws !== socket || ws.intentional;
  ws.onopen = async () => {
    roomLoadKey = null;
    roomLoadReady = false;
    // A room can be set to villages at any time, so its players have the list from the start.
    try {
      await needVillages();
    } catch (error) {
      if (replaced()) return;
      leaveHome();
      message(error.message);
      return;
    }
    if (!replaced()) ws.send(JSON.stringify(hello));
  };
  ws.onmessage = event => {
    if (replaced()) return;
    const value = JSON.parse(event.data);
    if (value.type === 'session') {
      session = value;
      persistSession(value);
    } else if (value.type === 'state') {
      if ($('#connection').textContent !== '已連線') clearMessage();
      state = value;
      clockOffset = value.serverNow - Date.now();
      $('#connection').textContent = '已連線';
      renderState();
      if (session) {
        session.mode = value.mode;
        session.settings = value.settings;
        persistSession(session);
      }
    } else if (value.type === 'left' || value.type === 'removed') {
      leaveHome();
      if (value.message) message(value.message);
      if (value.code === 'version_mismatch') {
        const reload = document.createElement('button');
        reload.type = 'button';
        reload.dataset.action = 'reload-page';
        reload.textContent = '重新整理';
        $('#error').append(reload);
      }
    } else if (value.type === 'info') {
      message(value.message, 'info');
    } else if (value.type === 'error') {
      if (hello.type === 'resume' && $('#connection').textContent !== '已連線') leaveHome();
      message(value.message);
      if (!state) {
        ws.intentional = true;
        ws.close();
        persistSession(null);
        session = null;
        $('#connection').textContent = '已就緒';
      }
    }
  };
}

function leaveHome() {
  shapes?.close();
  solo?.stop();
  solo = null;
  bootstrapGeneration++;
  bootstrapEngine?.close();
  bootstrapEngine = null;
  bootstrappingLocal = false;
  $('main').inert = false;
  roomLoadKey = null;
  roomLoadReady = false;
  roomLoadError = '';
  resetAssets();
  resetReviews();
  vectorController?.abort();
  vectorView = null;
  vectorViewport = null;
  clearTimeout(vectorTimer);
  if (socket) {
    socket.intentional = true;
    socket.close();
  }
  clearTimeout(draftTimer);
  persistSession(null);
  session = null;
  roomChanges.reset();
  if (state) {
    if (!state.daily && !isBlitz()) settings = { ...state.settings };
    mode = state.mode;
  }
  state = null;
  lastQuestion = null;
  lastPhase = null;
  $('#connection').textContent = '';
  fade(renderHome);
}

const roomChanges = latestOnly(settings => send({ type: 'settings', settings }), () => {
  if (state?.mode === 'multi' && state.phase === 'lobby') renderLobby();
});
// Somebody new takes their seat; the ones already there stay put.
let seated = { code: null, ids: [] };

function seatsFill(ids) {
  const before = seated;
  seated = { code: state.code, ids };
  if (before.code !== state.code || reducedMotion()) return;
  $('#lobby').querySelectorAll('.seat:not(.is-empty)').forEach((el, i) => {
    if (!before.ids.includes(ids[i])) {
      el.animate?.(
        [
          { opacity: 0, transform: 'scale(.86)' },
          { opacity: 1, transform: 'scale(1.03)', offset: .7 },
          { opacity: 1, transform: 'none' }
        ],
        { duration: 320, easing: 'ease-out' }
      );
    }
  });
}

function renderLobby() {
  show('lobby');
  $('#lobby').setAttribute('aria-label', '多人房間');
  const me = state.players.find(p => p.id === state.you);
  const host = state.hostId === state.you;
  // The host sees each pick at once; the others see it when the room has it.
  const chosen = roomChanges.wanted || state.settings;
  const loaded = me.loaded && roomLoadReady;
  const participants = state.players.filter(p => !p.left);
  // The host is ready by pressing the button.
  const pending = participants.filter(p => p.id !== state.hostId && (!p.loaded || !p.ready)).length;
  const canStart = loaded && !roomChanges.wanted && participants.length >= 2 && !pending;
  let status = '';
  if (roomLoadError) {
    status = roomLoadError;
  } else if (!loaded) {
    status = '載入地圖中…';
  } else if (!host) {
    status = me.ready ? '已準備，等待房主開始' : '';
  } else if (participants.length < 2) {
    status = '至少需要 2 人';
  } else {
    status = pending ? `還差 ${pending} 人準備` : '都準備好了';
  }

  const seatState = p => {
    if (!p.loaded || (p.id === state.you && !loaded)) return ['wait', '載入中'];
    if (p.id === state.hostId) return ['host', '房主'];
    return p.ready ? ['ready', '已準備'] : ['wait', '未準備'];
  };
  const seatButton = p => {
    if (p.id === state.you) {
      return `<button data-action="rename" aria-label="改名字" title="改名字">${PEN}</button>`;
    }
    if (!host) return '';
    return `<button data-action="kick" data-player="${p.id}" aria-label="移除 ${esc(playerLabel(p, state.players))}" title="移除">✕</button>`;
  };
  const seats = participants.map(p => {
    const [tone, label] = seatState(p);
    return `<li class="seat is-${tone}"><span class="seat-face" data-color="${p.color}" aria-hidden="true">${esc([
      ...p.name
    ][0] ||
      '')}</span>
      <span class="seat-who"><strong class="player-name">${playerIdentity(
        p,
        '<span class="me">（你）</span>'
      )}</strong><small class="seat-state">${label}</small></span>${seatButton(p)}</li>`;
  });
  const empty = Array(Math.max(0, chosen.capacity - participants.length)).fill('<li class="seat is-empty">等待加入</li>');
  const lobbyMarkup = `<div class="lobby-grid${host ? '' : ' is-guest'}"><div class="card lobby-room">
    <div class="invite-row"><div><h1>多人房間・房號</h1><code class="room-code">${esc(state.code)}</code><button data-action="copy-invite">複製邀請連結</button></div>${inviteQr(state.code)}</div>
    <span id="invite-status" class="sr-only" role="status"></span>
    <p id="manual-invite" hidden><label>邀請連結（請選取複製）<input id="invite-url" type="url" readonly></label></p>
    <div class="seats-head"><h2>旅伴 <small>${participants.length}／${chosen.capacity} 人</small></h2><p class="load-status" role="status">${esc(status)}</p>${roomLoadError
      ? '<button data-action="retry-load">重試載入</button>'
      : ''}</div>
    <ul class="seats">${[...seats, ...empty].join('')}</ul>
    ${tripTicket(chosen)}
    <div class="lobby-actions"><button data-action="leave">離開房間</button>${host
      ? `<button class="primary" data-action="start" ${canStart ? '' : 'disabled'}>開始遊戲</button>`
      : `<button class="primary" data-action="ready" ${loaded ? '' : 'disabled'}>${me.ready
        ? '取消準備'
        : '我準備好了'}</button>`}</div></div>
    ${host
      ? `<form id="room-settings" class="card lobby-settings"><h2>本局設定</h2><div class="settings-fields">${settingsFields(chosen, state.mode)}</div></form>`
      : ''}</div>`;
  // Polling re-renders the lobby every few seconds; rebuilding unchanged markup would steal focus from the settings form.
  const lobby = $('#lobby');
  if (lobbyMarkup !== lobbyRender.markup || lobby.firstElementChild !== lobbyRender.node) {
    const active = lobby.contains(document.activeElement) ? document.activeElement : null;
    const settingsScroll = lobby.querySelector('.lobby-settings')?.scrollTop || 0;
    lobby.innerHTML = lobbyMarkup;
    lobbyRender = { markup: lobbyMarkup, node: lobby.firstElementChild };
    const settingsPanel = lobby.querySelector('.lobby-settings');
    if (settingsPanel) settingsPanel.scrollTop = settingsScroll;
    seatsFill(state.players.filter(p => !p.left).map(p => p.id));
    restoreFocus(lobby, active, '#lobby h1');
  }
  for (const el of $('#lobby').querySelectorAll?.('[data-color]') || []) {
    el.style.backgroundColor = tone(el.dataset.color);
  }
  for (const el of $('#lobby').querySelectorAll?.('[data-text-color]') || []) {
    el.style.color = tone(el.dataset.textColor);
  }
}

// A state that belongs to another screen fades over to it; whatever arrives meanwhile is part of that picture.
let turning = false;

function renderState() {
  if (turning) return;
  if (document.body.dataset.screen === ({ results: 'results', lobby: 'lobby' }[state.phase] || 'play')) {
    drawState();
    return;
  }
  turning = true;
  fade(() => {
    turning = false;
    if (state) drawState();
  });
}

function drawState() {
  if (state.phase === 'results') {
    clearTimeout(vectorTimer);
    vectorController?.abort();
    roomLoadKey = null;
    roomLoadReady = false;
    renderResults();
    return;
  }
  ensureRoomLoaded();
  if (state.phase === 'lobby') {
    if (reviews.size || reviewPending.size || reviewFailed.size) resetReviews();
    renderLobby();
    return;
  }
  const playing = document.body.dataset.screen === 'play';
  const sheetFrom = sheetHeld ?? sheetTop();
  sheetHeld = null;
  show('play');
  const q = state.question, me = state.players.find(p => p.id === state.you);
  const comparisonButtons = '#compare button, #ranking-tabs button, #round-rankings button';
  const activeComparison = [...document.querySelectorAll(comparisonButtons)].indexOf(document.activeElement);
  const single = state.mode === 'single';
  const tap = isTap(state.settings);
  const kind = scoreKind(state.settings);
  const landmark = state.settings.challenge === 'landmark';
  const scored = state.phase === 'reveal-scores';
  const newQuestion = lastQuestion !== q.id;
  if (newQuestion) {
    playersExpanded = false;
    rankingView = 'round';
  }
  const answering = ['countdown', 'answering'].includes(state.phase);
  if (newQuestion && playing && sheetFrom !== null) sheetLeaves();
  // The desktop rail has room for the players all the time; elsewhere they open from a button.
  const wide = wideRail.matches;
  const blitz = isBlitz();
  const panelVisible = single ? scored && !blitz : !answering || playersExpanded || wide;
  $('#result-panel').hidden = !panelVisible;
  $('#multiplayer-panel').hidden = single;
  $('#single-result').hidden = !single || !scored;
  $('#play').classList.toggle('has-panel', panelVisible);
  $('#play').classList.toggle('is-answering', answering || blitz);
  $('#play').classList.toggle('is-reveal', scored && !blitz);
  $('#play').classList.toggle('is-blitz', blitz);
  $('#play').classList.toggle('is-waiting', !single && !scored && !answering);
  $('#play').classList.toggle('has-sheet', panelVisible && !answering);
  $('#play').classList.toggle('is-landmark', landmark || tap);
  $('#play').classList.toggle('is-tap', tap);
  $('#play').classList.toggle('is-single', single);
  $('#players-toggle').hidden = single || !answering || wide;
  $('#players-toggle').setAttribute('aria-expanded', String(playersExpanded));
  $('#players-toggle').textContent = `玩家 (${state.players.filter(p => !p.left).length})`;
  syncTouchInput();
  $('#input-switch').hidden = !answering || tap || !coarsePointer();
  map.cluesVisible = state.settings.difficulty === 'easy';
  map.countiesVisible = false;
  if (!landmark && !tap && !outlinesCounty(state.settings)) {
    map.scopeOutline = map.internalBoundaries = map.spotlight = null;
  }
  if (!tap) map.tapRegions = null;
  map.tapDone = tap && q.done ? new Map(q.done) : null;
  map.strokeColor = single ? null : me?.color || null;
  if (newQuestion) {
    clearTimeout(draftTimer);
    lastQuestion = q.id;
    focus = null;
    resetAssets(q.id);
    $('#play').classList.remove('result-collapsed');
    map.points = q.points || [];
    map.beforeStroke = null;
    map.reveal = map.story = null;
    map.mode = 'draw';
    map.keyboardDrawing = state.local && !q.closed;
    map.resetGestures();
    for (const el of document.querySelectorAll('.tools button')) {
      el.setAttribute('aria-pressed', el.dataset.action === 'draw');
    }
  }
  if (!['answering', 'countdown'].includes(state.phase) && q.points) map.points = q.points;
  const lives = state.lives ?? null;
  const questionNumber = blitz ? `答對 ${state.right} 題` : q.count == null
    ? `第 ${q.number} 題 · ${'♥'.repeat(lives ?? 0)}${'♡'.repeat(SURVIVAL_LIVES - (lives ?? 0))}`
    : `第 ${q.number}／${q.count} 題`;
  if ($('#q-number').textContent !== questionNumber) $('#q-number').textContent = questionNumber;
  if ($('#q-name').textContent !== questionName(q)) {
    $('#q-name').textContent = questionName(q);
    $('#q-name').classList.toggle('is-long', questionName(q).length > 10);
  }
  if (newQuestion) {
    focusHeading('#q-name');
    if (playing && !reducedMotion()) {
      $('#q-name').animate?.(
        [{ opacity: 0, transform: 'translateY(7px)' }, { opacity: 1, transform: 'none' }],
        { duration: 280, easing: 'ease-out' }
      );
    }
  }
  const reveal = state.phase.startsWith('reveal');
  if (reveal) map.mode = 'move';
  $('.target-kicker').hidden = !answering && !blitz;
  $('.target-kicker').textContent = tap ? tapKicker() : landmark ? landmarkKicker() : '圈出行政區範圍';
  $('.tools').hidden = !answering || tap;
  $('.play-tip').textContent = `${tap ? '' : '右鍵'}拖曳移動，滾輪縮放`;
  if (newQuestion && answering && (tap ? tapTutorialPending : tutorialPending) && single && q.number === 1) {
    openTutorial(true);
  }
  $('#timer-pill').hidden = single
    ? !isTimed(state.settings) && !blitz
    : state.phase === 'countdown' || !answering && !(scored && q.nextAt);
  // The heading and the controls around the map are set, so it is measured once, at the size it keeps for this question.
  map.resize(newQuestion);
  if (!reveal) endPlainLook();
  if (newQuestion) {
    map.places = null;
    placesRun++;
    if (roams(state.settings)) {
      enterCounty(q);
    } else {
      map.fit(q.extent, playing && Boolean(lastPhase?.startsWith('reveal')));
      queueViewportClues(map.viewFor(q.extent));
    }
  }
  for (const el of document.querySelectorAll('.tools button')) {
    el.setAttribute('aria-pressed', el.dataset.action === map.mode);
  }
  if (scored && (newQuestion || lastPhase !== state.phase)) focus = single ? state.you : null;
  const review = single && scored ? reviewAsset(q.id) : null;
  // Until the others' marks arrive, this player's own stays where it is.
  const drawings = !reveal
    ? []
    : (single ? review && [{ ...me, points: review.points }] : roundAsset('drawings')) ||
    [{ ...me, points: map.points }];
  const target = landmark ? null : single ? review?.target : scored ? roundAsset('target') : null;
  const targetPoint = !landmark ? null : single ? review?.targetPoint : scored ? roundAsset('targetPoint') : null;
  const preloadPlayer = !single && scored ? focus || state.you : null;
  const hasComparison = preloadPlayer && q.results?.[preloadPlayer]?.status === 'ok';
  if (!single && scored) roundAsset('neutral');
  const preloadedDetail = hasComparison ? roundAsset('comparison', preloadPlayer) : null;
  const detail = focus ? preloadedDetail : null;
  const arrived = ['drawings:', landmark ? 'targetPoint:' : 'target:', 'neutral:'].every(key => assets.values.has(key));
  const comparisonReady = single ? Boolean(review) : arrived && (!focus || !hasComparison || Boolean(detail));
  // Tap games: the gap line belongs to the player in focus, or to you when everyone is shown.
  const tapDetail = !tap ? null : single ? review?.results[state.you]?.tap : (detail || preloadedDetail)?.tap;
  const tapPoint = tap ? drawings.find(p => p.id === (single ? state.you : preloadPlayer))?.points?.[0] : null;
  const failed = single ? reviewFailed.has(q.id) : assets.failed.size > 0;
  const untold = scored && glided !== q.id && !failed;
  map.reveal = reveal && tap ? {
    tap: true,
    untold,
    you: state.you,
    players: single ? drawings.map(p => ({ ...p, color: null })) : drawings,
    target,
    targetPoint,
    landmark: null,
    focus,
    gap: tapDetail?.distanceM > 0 ? kilometres(tapDetail.distanceM) : '',
    lines: tapPoint && tapDetail?.nearestPoint && tapDetail.distanceM > 0 ? [[tapPoint, tapDetail.nearestPoint]] : []
  }
    : reveal ? {
      untold,
      you: state.you,
      players: single ? drawings.map(p => ({ ...p, color: null })) : drawings,
      target,
      targetPoint,
      landmark: single
        ? review?.results[state.you]?.landmark
        : detail?.landmark || (preloadPlayer === state.you ? preloadedDetail?.landmark : null),
      results: single
        ? landmark && review
          ? { [state.you]: { ...review.results[state.you], answer: review.answer } }
          : review?.results
        : detail ? { [focus]: detail } : null,
      neutral: single ? review?.neutral || [] : detail?.neutral || assets.values.get('neutral:') || [],
      focus
    } : null;
  if (map.reveal?.landmark?.hit === false) {
    map.reveal.gap = kilometres(map.reveal.landmark.outsideDistanceM);
  }
  const fitLabel = (landmark || tap) && scored ? tap ? '查看答案與圖針' : '查看目標與圈選' : '回到完整地圖';
  $('[data-action="home-map"]').setAttribute('aria-label', fitLabel);
  $('[data-action="home-map"]').title = fitLabel;
  const countyReady = !roams(state.settings) || (visit?.question === q.id && visit.ready);
  const connected = state.local || socket?.readyState === 1;
  const inTime = q.deadline === null || now() < q.deadline;
  map.editable = state.phase === 'answering' &&
    roomLoadReady &&
    me.loaded &&
    !me.left &&
    !q.locked &&
    countyReady &&
    connected &&
    inTime;
  if (!map.cluesVisible) $('#clue-status').textContent = '';
  // Circle games name the enclosed city that does not count; in a tap game that would give the answer away.
  $('#map-context').textContent = !tap && q.neutralNames?.length ? `${q.neutralNames.join('、')}不計分` : '';
  const collapsed = $('#play').classList.contains('result-collapsed');
  if ($('#multi-toggle-result')) {
    $('#multi-toggle-result').hidden = single || !reveal;
    $('#multi-toggle-result').setAttribute('aria-expanded', String(!collapsed));
    $('#multi-toggle-result').textContent = collapsed ? '展開' : '收合';
  }
  const totals = new Map((state.cumulativeStandings || []).map(p => [p.id, p.points]));
  $('#players').innerHTML = state.players.map(p => {
    const statusText = q.voided
      ? '本題作廢'
      : q.results?.[p.id]?.status === 'forced_missing'
        ? '未交卷 · 0 分'
        : q.results?.[p.id]
          ? score(q.results[p.id].score)
          : p.left
            ? '已離開'
            : p.submitted ? '✓ 已寄出' : p.id === state.you && q.checking ? '計分中…' : now() < q.deadline ? '作答中…' : '還沒送出';
    return `<div class="player"><span class="player-name" data-text-color="${p.color}"><i class="dot" data-color="${p.color}"></i>${playerIdentity(p)}</span><span class="score ${!q.results?.[p.id] &&
      p.submitted
      ? 'status-done'
      : ''}">${answering && !q.locked ? `${totals.get(p.id) ?? 0} 點` : statusText}</span></div>`;
  }).join('');
  $('#players').hidden = scored;
  const cumulative = rankingView === 'total';
  $('#ranking-tabs').hidden = single || !scored;
  $('#ranking-tabs').innerHTML = scored && !single
    ? [['round', '本題'], ['total', '累積']].map(([view, label]) =>
      `<button type="button" id="rank-tab-${view}" role="tab" data-action="ranking-view" data-view="${view}" aria-controls="ranking-view" aria-selected="${rankingView === view}" tabindex="${rankingView === view
        ? 0
        : -1}">${label}</button>`).join('')
    : '';
  $('#round-rankings').innerHTML = scored && !single
    ? `${q.voided ? '<p role="status">計分失敗，本題不計分</p>' : ''}<div id="ranking-view" role="tabpanel" aria-labelledby="rank-tab-${cumulative
      ? 'total'
      : 'round'}">${ranking(
        cumulative ? state.cumulativeStandings : state.roundStandings,
        cumulative ? '累積排名' : '本題名次',
        cumulative
      )}</div>`
    : '';
  let feedback = '';
  if (!single && !(me.loaded && roomLoadReady)) {
    feedback = roomLoadError
      ? `<p>${esc(roomLoadError)}</p><button data-action="retry-load">重試載入</button>`
      : '<p>載入地圖中…</p>';
  }
  $('#room-feedback').innerHTML = feedback;
  $('#compare').innerHTML = reveal
    ? `<button type="button" data-action="compare" data-player="" aria-pressed="${!focus}">比較全部</button>`
    : '';
  for (const el of document.querySelectorAll('[data-color]')) {
    el.style.backgroundColor = tone(el.dataset.color);
  }
  for (const el of document.querySelectorAll('[data-text-color]')) {
    el.style.color = tone(el.dataset.textColor);
  }
  const focusedLandmark = detail?.landmark || preloadedDetail?.landmark;
  const focusedResult = q.results?.[preloadPlayer];
  const focusedTap = detail?.tap || preloadedDetail?.tap;
  $('#landmark-detail').hidden = single ||
    !scored ||
    !(landmark || tap) ||
    !focusedResult ||
    (hasComparison && !(tap ? focusedTap : focusedLandmark) && !q.voided);
  $('#landmark-detail').textContent = focusedResult
    ? `${focus && focus !== state.you
      ? `${state.players.find(p => p.id === focus)?.name || ''}：`
      : ''}${plain(
        tap
          ? tapFeedback(
            { ...focusedResult, voided: q.voided, tap: focusedTap },
            kind,
            tappedName(tapPoint),
            !focus || focus === state.you ? '你' : ''
          )
          : landmarkFeedback({ ...focusedResult, voided: q.voided, landmark: focusedLandmark })
      )}`
    : '';
  $('#submit').hidden = !['countdown', 'answering'].includes(state.phase) || blitz;
  syncStrokeButtons();
  $('#submit').textContent = !single && state.phase === 'answering' && q.checking
    ? '計分中…'
    : !single && state.phase === 'answering' && q.locked ? '✓ 已寄出' : tap ? '就是這裡 →' : '寄出 →';
  $('#clear').disabled = !map.editable && !(state.local && state.phase === 'error');
  $('#clear').hidden = !(state.local && state.phase === 'error');
  $('#undo').hidden = tap || state.phase !== 'answering';
  $('#reveal-status').innerHTML = reveal
    ? (single ? reviewFailed.has(q.id) : assets.failed.size)
      ? '<span>答案載入失敗，成績已保留</span> <button data-action="retry-reveal">重試</button>'
      : !comparisonReady ? '載入答案中…' : ''
    : '';
  $('#reveal-status').dataset.ready = String(reveal && comparisonReady);
  $('#next').hidden = state.mode !== 'single' || state.phase !== 'reveal-scores' || blitz;
  $('#next').disabled = false;
  $('#next').textContent = (q.count == null ? state.lives === 0 || q.left === 0 : q.number === q.count)
    ? '看整局成績'
    : '下一題';
  // In the lightning round it keeps its place, so the dock does not come and go with every question.
  $('#skip-question').hidden = state.mode !== 'single' || state.phase !== 'answering' && !(blitz && state.phase !== 'error');
  $('#skip-question').disabled = !map.editable;
  $('#force').hidden = single || !scored || state.hostId !== state.you;
  $('#force').textContent = q.number === q.count ? '看整局成績' : '下一題';
  $('#retry').hidden = state.phase !== 'error';
  $('#retry').textContent = state.localFailure === 'upload' ? '重新送出' : '重新計分';
  $('#report-failure').hidden = !state.canReportFailure;
  $('#failure-note').hidden = $('#report-failure').hidden;
  if (single && scored) {
    const result = q.results[state.you];
    if (tap) {
      $('#single-result').innerHTML =
        `<div class="score-big"><span class="count" data-kind="${kind}" data-value="${result.score}">${scoreNumber(
          countedScore(q.id, result.score),
          kind
        )}</span><small>分</small></div><p class="landmark-verdict">${verdictHTML(tapFeedback(
          result,
          kind,
          tappedName(review?.points?.[0])
        ))}</p><p class="score-message">${seconds(result.elapsed)}</p>${survivalNote(result)}${kind === 'pin'
          ? revealPlace(q)
          : ''}`;
    } else if (landmark) {
      $('#single-result').innerHTML =
        `<div class="score-big"><span class="count" data-kind="${kind}" data-value="${result.score}">${scoreNumber(
          countedScore(q.id, result.score),
          kind
        )}</span><small>分</small></div><p class="landmark-verdict">${verdictHTML(landmarkFeedback(result))}</p><p class="score-message">${seconds(result.elapsed)}</p>${survivalNote(result)}${revealPlace(q)}`;
    } else {
      $('#single-result').innerHTML =
        `<div class="score-big"><span class="count" data-kind="${kind}" data-value="${result.score}">${scoreNumber(
          countedScore(q.id, result.score),
          kind
        )}</span><small>% 吻合度</small></div><p class="score-message">${result.status === 'skipped'
          ? '已跳過 · '
          : missText(q.id, result, review)}${seconds(result.elapsed)}</p>${survivalNote(result)}<div class="breakdown" aria-label="占聯集面積的比例">${[
            ['hit', '圈對'],
            ['extra', '多圈'],
            ['miss', '漏圈']
          ].map(
            ([key, label]) =>
              `<div class="breakdown-row"><span>${label}</span><meter min="0" max="100" value="${result.breakdown[key]}" aria-label="${label}占聯集面積"></meter><strong>${result.breakdown[key].toFixed(1)}%</strong></div>`
          ).join('')}</div>`;
    }
  }
  if (single && scored) {
    $('#single-result').insertAdjacentHTML('beforeend', '<ol class="trail in-result" aria-label="這局的行程"></ol>');
  }
  if (panelVisible && !answering) {
    measureSheet();
    map.resize();
  }
  sheetMoves(newQuestion ? null : sheetFrom);
  if (reveal) layReveal();
  // Once per question, when everything to compare has arrived and the map has its final size: bring the answer and the marks
  // into view together.
  if (scored && comparisonReady && glided !== q.id) {
    glided = q.id;
    map.reveal.untold = false;
    map.handled = false;
    storyEnd = performance.now() + revealView(true);
    countUp.ms = Math.max(650, storyEnd - countUp.start);
  }
  // Waiting for the others, the sheet with their names comes up over the map; it must not cover this player's own answer.
  if (state.phase === 'scoring' && !single && lastPhase !== 'scoring' && map.points.length) {
    if (!map.bring(map.points)) map.glide(map.closeUp({ points: map.points }, q.extent, { near: 0 }));
  }
  if (scored && roams(state.settings)) preloadCounty();
  // One stamp per round for the player: verdict, score, and for multiplayer the points earned.
  const mine = q.results?.[state.you];
  if (scored && mine) leaveFootprint(q, mine);
  const stampEl = $('#stamp');
  const showStamp = Boolean(scored && mine && !map.reveal?.untold);
  if (showStamp) {
    const verdict = stampVerdict(
      {
        ...mine,
        voided: q.voided,
        landmark: mine.landmark || (preloadPlayer === state.you ? preloadedDetail?.landmark : undefined)
      },
      kind
    );
    if (trail.code !== state.code) {
      trail = { code: state.code, marks: new Map() };
    }
    trail.marks.set(q.number, {
      tier: verdict.tier,
      name: questionName(q),
      text: ['skip', 'none', 'void'].includes(verdict.tier) ? '—' : scoreNumber(mine.score, kind, !single)
    });
    const earned = single ? null : state.roundStandings?.find(p => p.id === state.you)?.points;
    const line = Number.isFinite(earned) ? `+${earned} 點` : questionName(q);
    const key = `${q.id}:${verdict.tier}:${mine.score}:${line}`;
    if (stampEl.dataset.key !== key) {
      const pressed = !stampEl.dataset.key?.startsWith(`${q.id}:`);
      stampEl.dataset.key = key;
      stampEl.className = `stamp tier-${verdict.tier}${verdict.label.length > 2 ? ' is-long' : ''}`;
      stampEl.style.setProperty('--tilt', `${stampTilt(q.id)}deg`);
      stampEl.querySelector('.stamp-verdict').textContent = verdict.label;
      stampEl.querySelector('.stamp-score').textContent = score(mine.score);
      stampEl.querySelector('.stamp-place').textContent = line;
      stampEl.querySelector('.stamp-date').textContent = stampDate();
      if (pressed) {
        void stampEl.offsetWidth;
        const wait = Math.max(0, storyEnd - performance.now());
        const id = q.id;
        stampEl.style.setProperty('--stamp-at', `${Math.round(wait)}ms`);
        stampEl.classList.add('is-pressed');
        setTimeout(() => {
          if (state?.question?.id === id && state.phase === 'reveal-scores') {
            sound.play(stampSound(verdict.tier));
            haptic('stamp');
          }
        }, wait);
      }
    }
  } else {
    stampEl.dataset.key = '';
  }
  stampEl.hidden = !showStamp;
  renderTrail(q);
  renderEstimate();
  $('#map-overlay').hidden = !['countdown', 'scoring', 'error'].includes(state.phase);
  $('#map-overlay').classList.toggle('is-countdown', state.phase === 'countdown');
  $('#map-overlay').textContent = state.phase === 'countdown'
    ? String(Math.max(0, Math.ceil((q.start - now()) / 1000)))
    : state.phase === 'error' ? state.error : state.phase === 'scoring' ? '計分中…' : '';
  delete $('#map-overlay').dataset.left;
  if (!single && state.phase === 'scoring') showWaiting();
  if (activeComparison >= 0) {
    document.querySelectorAll(comparisonButtons)[activeComparison]?.focus({ preventScroll: true });
  }
  lastPhase = state.phase;
  map.render();
  updateClock();
  if (tap && single && scored) autoNext(q);
}

// Sweeps and tours move on by themselves after a right answer, so a run keeps its rhythm; a wrong one waits to be studied.
const movesOn = q =>
  state.mode === 'single' &&
  [SWEEP, COUNTY_TOUR].includes(state.settings.count) &&
  Boolean(q.results?.[state.you]?.tap?.hit);

function autoNext(q) {
  const blitz = isBlitz(), result = q.results[state.you];
  if (!blitz && !movesOn(q) || autoNextFor === q.id) return;
  autoNextFor = q.id;
  if (blitz && !result.tap?.hit && result.status !== 'skipped') cutClock();
  const next = () => {
    if (!state?.local || state.phase !== 'reveal-scores' || state.question?.id !== q.id) return;
    if (!document.querySelector('dialog[open]')) {
      send({ type: 'next', questionId: q.id });
    } else if (blitz) {
      // There is no button to go on with, so it waits for the dialog to close.
      setTimeout(next, 400);
    }
  };
  // A miss stays long enough to see where the place was.
  setTimeout(next, !blitz ? 1100 : result.tap?.hit ? 480 : 1250);
}

// The seconds a wrong tap costs, leaving the clock.
function cutClock() {
  const pill = $('#timer-pill');
  pill.dataset.cut = `−${BLITZ_PENALTY}`;
  pill.classList.remove('is-cut');
  void pill.offsetWidth;
  pill.classList.add('is-cut');
}

// When the answer on screen has been told: the stamp comes down then, and the score has finished counting.
let storyEnd = 0;

// The map view of a reveal: the answer with every mark shown (or the one in focus). The first time it tells a story: the map
// travels there from where the player left it, the answer appears, and a miss is measured out. Returns how long that takes.
function revealView(tell = false) {
  const r = map.reveal, q = state.question;
  if (!r) return 0;
  const shown = map.shownMarks(r), points = shown.flatMap(p => p.points);
  if (!points.length && !r.target?.length && !r.targetPoint) return 0;
  const own = middle(r.players.find(p => p.id === (r.focus || state.you))?.points);

  // A run that moves on by itself keeps the map still for a right answer; zooming in and out every second is tiring.
  const [x0, y0, x1, y1] = boxOf(r.target, points, r.targetPoint);
  const still = tell && (movesOn(q) || isBlitz()) && map.bring([[x0, y0], [x1, y1]], own);
  let ms = map.glideTo?.ms || 0;
  if (!still) {
    const frame = revealFrame(r, q, points, shown.length > 1);
    ms = map.glide(frame, own);
    showTowns(q, frame);
  }
  if (!tell) return 0;
  const missed = Boolean(r.lines?.length || r.landmark?.hit === false);
  return map.tell(ms, missed);
}

// The part of the map a reveal shows. It is worked out twice: the first time tells how long the scale bar will be there, and
// whether the island will be shown in its corner, for the second to keep the answer clear of both.
function revealFrame(r, q, points, named) {
  const pins = [r.targetPoint, ...(r.tap ? points : [])].filter(Boolean);
  const marks = { target: r.target, points, targetPoint: r.targetPoint, pins };
  const first = map.closeUp(marks, q.extent, { covers: map.uiCovers, named });
  layReveal(map.viewFor(first).scale);
  const covers = map.uiCovers.slice();
  if (map.islandSpot && showsIsland(first, data.bounds)) {
    const [x, y, height] = map.islandSpot;
    covers.push([x, y, islandWidth(data.bounds, height), height]);
  }
  return map.closeUp(marks, q.extent, { covers, named });
}

// What lies on the map while an answer is shown, in its pixels, and the corner that is left for the island. Read once per change
// of the page, at the places things come to rest in, not while they slide there.
function layReveal(scale = (map.glideTo?.to || map.view).scale) {
  const canvas = $('#map').getBoundingClientRect();
  const stage = $('.map-stage').getBoundingClientRect();
  const left = canvas.left - stage.left, top = canvas.top - stage.top;
  const [, , bottom] = map.coveredEdges();
  const floor = map.height - bottom;
  // On a phone held upright the result comes up from below, and the scale bar and the zoom buttons ride on top of it.
  const onSheet = bottom > map.height * .2;
  const boxOn = (selector, ridesOnSheet = false) => {
    const el = $(selector), hidden = el.hidden;
    // The stamp comes down later, but its place is already taken.
    if (selector === '#stamp') el.hidden = false;
    const width = el.offsetWidth, height = el.offsetHeight;
    const x = el.offsetLeft - left;
    const y = ridesOnSheet && onSheet ? floor - 20 - height : el.offsetTop - top;
    el.hidden = hidden;
    const onMap = width && y < floor && y + height > 0 && x < map.width;
    return onMap ? [x, y, width, height] : null;
  };

  const stamped = state.phase === 'reveal-scores' && state.question.results?.[state.you];
  const stamp = stamped ? boxOn('#stamp') : null;
  const above = [boxOn('.map-guide'), boxOn('#players-toggle')].filter(Boolean);
  const scaleBar = boxOn('.map-north', true);
  if (scaleBar) {
    // It changes its length with the zoom, and the last figure hangs over its end.
    scaleBar[2] = barMetres(scale) * scale + (map.width < 500 && onSheet ? 26 : 62);
  }
  map.stampBox = stamp;
  map.uiCovers = [stamp, ...above, scaleBar, boxOn('.zoom', true)].filter(Boolean);

  const inset = wideRail.matches ? 20 : 10, tallest = wideRail.matches ? 132 : 100;
  const height = Math.round(Math.max(0, Math.min(tallest, floor * .4)));
  // In a room on a phone the stamp has this corner, and a smaller island goes beside it.
  map.islandSpot = islandCorner(data.bounds, { corner: [inset, inset], height, stamp, above, below: scaleBar, floor });
}

// The towns around a landmark once it is shown, each with its name. Games that ask for counties and towns go without: a name
// or a border next door may be a later question.
let placesRun = 0;
const townOutlines = townPacks(key => localAssets.outline(key));

const townsOf = async counties => {
  const known = new Map(data.regions.map(r => [r.id, r]));
  return (await townOutlines(counties)).map(t => ({
    ...t,
    bounds: known.get(t.id).bounds,
    label: known.get(t.id).label
  }));
};

function showTowns(q, frame) {
  if (state.settings.challenge !== 'landmark' || !map.reveal.targetPoint || !townsShow(map.viewFor(frame).scale)) {
    return;
  }
  const run = ++placesRun, key = frame.map(Math.round).join();
  if (map.places?.key === key) return;
  localAssets.boundaryPack('county').then(shapes => townsOf(countiesIn(frame, shapes))).then(towns => {
    if (run !== placesRun || state?.question?.id !== q.id || !map.reveal?.targetPoint) return;
    // The map of one county draws its town lines already.
    map.places = {
      key,
      at: performance.now(),
      towns,
      home: regionAt(map.reveal.targetPoint, towns),
      names: true,
      lines: state.settings.scope !== 'county'
    };
    map.render();
  }, () => { /* The answer does without them. */ });
}

const middle = points => points?.length ? [0, 1].map(i => {
  let low = Infinity;
  let high = -Infinity;
  for (const p of points) {
    low = Math.min(low, p[i]);
    high = Math.max(high, p[i]);
  }
  return (low + high) / 2;
}) : null;

const SHEET = { duration: 600, easing: 'cubic-bezier(.2, .72, .24, 1)' };
// While the sheet is up its height changes: more players, a picked player, folded up. It moves there from where it is seen, together
// with the buttons above it. sheetHeld is where it was before a press changed it.
let sheetHeld = null, sheetRest = null;

const sheetTop = () => {
  const el = $('#result-panel');
  return el.hidden || wideRail.matches || !$('#play').classList.contains('has-sheet')
    ? null
    : el.getBoundingClientRect().top - $('.map-stage').getBoundingClientRect().top;
};

function sheetMoves(from) {
  const el = $('#result-panel');
  const rest = sheetTop() === null ? null : el.offsetTop;
  const was = sheetRest;
  sheetRest = rest;
  if (from === null || rest === null || rest === was || Math.abs(from - rest) < 2 || reducedMotion()) {
    return;
  }
  el.animate?.([{ transform: `translateY(${from - rest}px)` }, { transform: 'none' }], SHEET);
}

// The sheet goes down as the next question comes up; what slides away is only its picture.
function sheetLeaves() {
  if (reducedMotion() || wideRail.matches) return;
  const panel = $('#result-panel');
  const ghost = panel.cloneNode(true);
  ghost.classList.add('is-leaving');
  ghost.inert = true;
  ghost.setAttribute('aria-hidden', 'true');
  for (const el of [ghost, ...ghost.querySelectorAll('[id]')]) el.removeAttribute('id');
  Object.assign(ghost.style, {
    top: `${panel.offsetTop}px`,
    left: `${panel.offsetLeft}px`,
    width: `${panel.offsetWidth}px`,
    height: `${panel.offsetHeight}px`
  });
  panel.after(ghost);
  setTimeout(() => ghost.remove(), 260);
}

function updateClock() {
  if (socket instanceof MultiplayerHTTP) socket.tick();
  if (!state?.question || ['lobby', 'results'].includes(state.phase)) return;
  const q = state.question;
  const { phase } = state;
  const time = now();
  const single = state.mode === 'single';
  const secondsTo = moment => Math.max(0, Math.ceil((moment - time) / 1000));
  const remain = phase === 'countdown' ? secondsTo(q.start) : phase === 'answering' ? secondsTo(q.deadline) : null;
  if (phase === 'countdown') setText('#map-overlay', String(remain));
  timerCue(q, remain, time);

  // The lightning round counts down, and stands still while an answer is on screen.
  const left = state.left == null ? null : Math.max(0, state.left - (phase === 'answering' ? Math.max(0, time - q.start) : 0));
  if (left !== null) {
    const tick = Math.ceil(left / 1000);
    if (phase === 'answering' && !left) {
      solo.expire().catch(error => message(error.message));
      return;
    }
    setText('#timer-prefix', '');
    setText('#clock', String(tick));
    setText('#phase-label', '秒');
    if (phase === 'answering' && tick <= 5 && cueKey !== `${state.code}:${tick}`) {
      cueKey = `${state.code}:${tick}`;
      sound.play('hurry');
    }
  } else if (single) {
    // Alone, the clock adds up the time spent answering and stands still while an answer is on screen.
    const spent = state.spent + (phase === 'answering' ? Math.max(0, time - q.start) : 0);
    setText('#timer-prefix', '');
    setText('#clock', clockText(spent / 1000, false));
    setText('#phase-label', '');
  } else {
    let clock = '—';
    if (remain !== null) {
      clock = String(remain);
    } else if (phase === 'scoring') {
      clock = q.checking ? '計分中…' : '等待結果';
    } else if (phase === 'reveal-scores') {
      clock = q.nextAt ? `${secondsTo(q.nextAt)} 秒後${q.number === q.count ? '結算' : '換題'}` : '本題揭曉';
    }
    setText('#timer-prefix', { countdown: '準備', answering: q.locked ? '已寄出・倒數' : '倒數' }[phase] || '');
    setText('#clock', clock);
    setText('#phase-label', { countdown: '秒後開始', answering: '秒', error: '計分失敗' }[phase] || '');
  }
  const running = !single && phase === 'answering';
  $('#timer-pill')?.classList.toggle('is-urgent', left !== null ? left <= 10000 : running && !q.locked && remain <= 5);
  $('#timer-pill')?.classList.toggle('is-submitted', running && Boolean(q.locked));
  if (running && time >= q.deadline) {
    map.editable = false;
    syncStrokeButtons();
  }
  if (!single && phase === 'scoring') showWaiting();
}

// Multiplayer: ticks for the last three seconds before a question, a higher note as it starts, and quiet ticks in the last
// five seconds while this player still has to send. Each cue plays once, keyed by question and second.
function timerCue(q, remain, time) {
  if (state.mode !== 'multi') return;
  const answering = state.phase === 'answering';
  const [cue, key] = state.phase === 'countdown' && remain >= 1 && remain <= 3
    ? ['tick', remain]
    : (state.phase === 'countdown' && remain === 0) || (answering && time - q.start < 1000) ? ['go', 'go']
      : answering && !q.locked && remain >= 1 && remain <= 5 ? ['hurry', `h${remain}`] : [];
  if (cue && cueKey !== `${q.id}:${key}`) {
    cueKey = `${q.id}:${key}`;
    sound.play(cue);
  }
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
// Survival: say whether this round cost a life; a score of 50 on screen can be on either side of the line.
function survivalNote(result) {
  if (state.settings.count !== SURVIVAL) return '';
  const lost = isMiss(result, state.settings.challenge);
  return `<p class="survival-note${lost ? ' is-lost' : ''}">${lost ? `♡ 扣 1 命・剩 ${state.lives} 命` : '♥ 保住生命'}</p>`;
}

// Where the landmark is, so a miss still teaches something; the official name only when it differs from the short one.
function revealPlace(q) {
  const place = (data.regions.find(r => r.id === q.town) || data.regions.find(r => r.id === q.county))?.name;
  if (!place) return '';
  const official = q.officialName && q.officialName !== q.name ? `<small>${esc(q.officialName)}</small>` : '';
  return `<div class="reveal-place"><span>這裡是</span><strong>${esc(place)}</strong>${official}</div>`;
}

// Finished strokes are measured by the game's own scoring worker (see estimate.js), so the estimate matches the score.
const strokeAreas = new StrokeAreas(async points => {
  const engine = state?.mode === 'multi' ? await socket.loadEngine() : solo?.engine;
  if (!engine) throw new Error('計分引擎尚未就緒');
  return engine.area(points, data.playBounds);
});

function refreshEstimate(points) {
  if (map?.points === points &&
    state?.settings?.challenge === 'landmark' &&
    !isTap(state.settings) &&
    state.phase === 'answering') {
    $('.target-kicker').textContent = landmarkKicker(points);
    renderEstimate(points);
  }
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

// Once per question: a right answer leaves a footprint at its place, alone or in a room.
let printed = null;

function leaveFootprint(q, result) {
  if (printed === q.id || q.voided) return;
  printed = q.id;
  const id = state.local ? solo.current.regionId : socket.details?.questions[q.number - 1];
  keepFootprint(data.regions.find(r => r.id === id), state.settings, result.score);
}

// The parts of the map canvas under the controls and the result (over the map on phones and tablets; the desktop rail sits
// beside it). In a reveal every mark has to be seen: pins and names stand above their point, and on a small map the zoom
// buttons take the right edge.
function mapInsets() {
  const canvas = $('#map').getBoundingClientRect();
  const dock = $('.game-dock').getBoundingClientRect();
  const zoom = $('.zoom').getBoundingClientRect();
  if (!canvas.height) return null;
  const over = r =>
    r.height && r.right > canvas.left && r.left < canvas.right && r.bottom > canvas.top && r.top < canvas.bottom;
  const reveal = Boolean(state?.phase?.startsWith('reveal'));
  // Where the panel comes to rest, also while it is still sliding in.
  const el = $('#result-panel');
  const stage = $('.map-stage').getBoundingClientRect();
  const left = stage.left + el.offsetLeft;
  const top = stage.top + el.offsetTop;
  const panel = { left, top, right: left + el.offsetWidth, bottom: top + el.offsetHeight, height: el.offsetHeight };
  const shown = over(panel);
  const across = shown && el.offsetWidth > canvas.width * .6;
  const beside = shown && !across ? canvas.right - left : 0;
  return [
    reveal && $('#play').classList.contains('is-landmark')
      ? state.mode === 'single' ? 30 : 50
      : $('#play').classList.contains('is-waiting') ? 56 : 0,
    Math.max(beside, reveal && canvas.width - beside < 600 && over(zoom) ? canvas.right - zoom.left : 0),
    Math.max(
      across ? canvas.bottom - top : 0,
      over(dock) && dock.top > canvas.top + canvas.height / 2 && (!beside || dock.left < left)
        ? canvas.bottom - dock.top
        : 0
    ),
    0
  ];
}

// Submit and Undo follow the map in every mode; multiplayer drafts return early, so this runs first.
// Close appears while a stroke is placed point by point: keyboard strokes in single player, tapped ones in every mode.
function syncStrokeButtons() {
  $('#submit').disabled = !map.canSubmit();
  $('#undo').disabled = !map.canUndo();
  $('#finish-stroke').hidden = !map.editable || !map.keyboardDrawing || !(state?.local || map.input === 'tap');
  $('#finish-stroke').disabled = map.points.length < 3;
}

// Phones keep the player's choice; mice and trackpads always drag.
function syncTouchInput() {
  map.input = isTap(state?.settings) ? 'pin' : coarsePointer() ? touchInput : 'free';
  for (const el of document.querySelectorAll('#input-switch button')) {
    el.setAttribute('aria-pressed', String(el.dataset.action === `input-${touchInput}`));
  }
}

// Three cards: draw, zoom, send. Opened by itself before a first game's first question, whose clock restarts when it closes
// (the map is covered until then); the help dialog can open it again at any time.
function openTutorial(auto = false) {
  const tap = isTap(state?.settings || settings);
  coachStep = 0;
  coachAuto = auto;
  markTutorialSeen(localStore(), tap ? TAP_TUTORIAL_KEY : TUTORIAL_KEY);
  if (tap) {
    tapTutorialPending = false;
  } else {
    tutorialPending = false;
  }
  renderCoach();
  $('#coach-dialog').showModal();
  $('#coach-dialog [data-action="coach-next"]').focus();
}

function renderCoach() {
  const s = state?.settings || settings;
  const steps = tutorialSteps({
    touch: coarsePointer(),
    landmark: s.challenge === 'landmark',
    tap: isTap(s),
    near: scoreKind(s) === 'pin',
    ink: INK,
    motion: !reducedMotion()
  });
  const step = steps[coachStep], last = coachStep === steps.length - 1;
  $('#coach-dialog').innerHTML =
    `<div class="coach-art">${step.art}</div><p class="coach-count" aria-label="第 ${coachStep + 1} 步，共 ${steps.length} 步">${steps.map(
      (_, i) => `<i class="${i === coachStep ? 'is-now' : ''}"></i>`
    ).join('')}</p><h2 id="coach-title">${step.title}</h2><p>${step.body}</p><div class="coach-actions">${last
      ? ''
      : '<button type="button" class="quiet" data-action="coach-close">略過教學</button>'}<button type="button" class="primary" data-action="coach-next">${!last
        ? '下一步 →'
        : document.body.dataset.screen === 'play' ? isTap(s) ? '開始點 →' : '開始圈 →' : '知道了'}</button></div>`;
}

// Tap games say what a tap does until there is a pin, then what to do with it.
function tapKicker(points = map?.points || []) {
  const what = { county: '點出這個縣市', town: '點出這個鄉鎮市區', village: '點出這個村里', landmark: '點出景點位置' }[state.settings.challenge];
  return points.length === 1 && !isBlitz() ? '選好了就按「就是這裡」' : what;
}

// The region a pin landed in, when the map knows the shapes in play.
function tappedName(point) {
  const region = point && regionAt(point, map.tapRegions);
  return region
    ? data.regions.find(r => r.id === region.id)?.label || data.regions.find(r => r.id === region.id)?.name || ''
    : '';
}

function landmarkKicker(points) {
  const e = landmarkEstimate(points);
  return e?.size ? `圈內 ${e.size} · 命中約 ${e.score} 分` : '圈出景點位置';
}

function renderEstimate(points) {
  const el = $('#estimate');
  const shown = state?.settings?.challenge === 'landmark' && !isTap(state.settings) && state.phase === 'answering';
  el.hidden = !shown;
  if (!shown) return;
  const e = landmarkEstimate(points);
  $('#estimate-score').textContent = e?.size ? e.score : '—';
  $('#estimate-fill').style.setProperty('--fill', `${e?.size ? e.score : 0}%`);
  $('#estimate-note').textContent = e?.size ? `圈內 ${e.size}` : e?.unavailable ? '暫時無法估分' : e?.pending ? '估算中…' : '還沒圈';
}

// One postmark per question: earned ones show the score, the current one waits, later ones are empty slots.
// The desktop rail lists this game like an itinerary: where you have been and how it went, where you are, what is still ahead.
const RAIL_ROWS = 10;

function renderTrail(q) {
  if (trail.code !== state.code) trail = { code: state.code, marks: new Map() };
  const count = q.count ?? q.number + 1;
  const first = Math.max(1, Math.min(q.number - RAIL_ROWS + 3, count - RAIL_ROWS + 1));
  const html = Array.from({ length: Math.min(RAIL_ROWS, count) }, (_, i) => first + i).map(n => {
    const m = trail.marks.get(n);
    if (m) {
      return `<li class="stop tier-${m.tier}${n === q.number ? ' is-now' : ''}"><i>${n}</i><span>${esc(m.name)}</span><b>${m.text}</b></li>`;
    }
    return n === q.number
      ? `<li class="stop is-now"><i>${n}</i><span>${esc(questionName(q))}</span></li>`
      : `<li class="stop is-ahead"><i>${n}</i></li>`;
  }).join('');
  // The reveal replaces the rail's answering tools, so the list moves under the result there.
  for (const el of document.querySelectorAll('.trail')) {
    if (el.dataset.rows !== html) {
      el.dataset.rows = html;
      el.innerHTML = html;
    }
  }
}

// The scale bar picks a round distance that spans roughly 70 to 175 pixels at the current zoom, on phones from 45: a longer
// one would run under the south of the island.
const barMetres = scale =>
  [100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000].find(n => n * scale >= (map.width < 500 ? 45 : 70)) ||
  100000;

function updateScaleBar() {
  const el = $('#map-scale');
  if (!map?.view) return;
  const metres = barMetres(map.view.scale);
  const width = metres * map.view.scale;
  const label = metres < 1000 ? `${metres} m` : `${metres / 1000} km`;
  if (el.dataset.label === label && Math.abs(Number(el.dataset.width) - width) < .5) return;
  el.dataset.label = label;
  el.dataset.width = String(width);
  el.style.setProperty('--w', `${width.toFixed(1)}px`);
  el.querySelector('.map-scale-label').textContent = label;
}

function flushDraft(submit = false) {
  if (state?.mode === 'multi') {
    if (submit && (map.gesture?.drawing || map.keyboardDrawing)) {
      message('請先放開筆畫，或按 Enter 封閉後再送出');
      return;
    }
    socket.draft(map.points);
    if (submit) socket.freeze(map.points);
    return;
  }
  clearTimeout(draftTimer);
  draftTimer = null;
  if (!state?.question || state.phase !== 'answering' || state.question.locked) return;
  const closed = !map.gesture?.drawing && !map.keyboardDrawing;
  solo.draft(map.points, closed);
  if (submit) solo.submit(state.question.id).catch(error => message(error.message));
}

// Saves today's run (the first finished run of a date counts) and says whether this one counted.
function dailyResult(mine) {
  const plan = { ...state.daily, settings: state.settings, questions: state.history.map(q => q.regionId) };
  dailyRun = dailyRecord(plan, state.history.map(q => q.results[state.you]), mine, staticManifest?.dataVersion);
  const saved = saveDaily(dailyRun), streak = dailyStreak(undefined, plan.date).streak;
  const note = saved === 'failed'
    ? '這台裝置無法保存紀錄，連續天數不會累積'
    : saved === 'kept' ? `${streak ? `連續 ${streak} 天 · ` : ''}今天已經有成績，這次不另計` : `連續 ${streak} 天，明天再來就 ${streak + 1} 天`;
  return { title: `今日五題 No.${plan.number}`, note };
}

// Top of the single-player panel: today's kind, the streak and, once played, the stamps and a copy button.
// Once played, the streak follows the score on the same line, so the card stays short in the desktop panel.
function dailyCard(play) {
  const today = taipeiDate();
  const done = dailyDays(undefined, play)[today] || null;
  const status = dailyStreak(undefined, today);
  const kind = done && dailyKind(done);
  // The other game may already have kept today's streak.
  const streak = status.today
    ? (status.streak > 1 ? `連續 ${status.streak} 天` : '')
    : status.streak ? `已連續 ${status.streak} 天，今天玩完就 ${status.streak + 1} 天` : '';
  const result = done
    ? `<p class="daily-result">${stampDots(tiersOf(done.results, kind), ' is-small')}<span>${inPoints(kind)
      ? '平均得分'
      : '平均吻合度'} ${esc(scoreText(done.score, kind))}</span>${streak
        ? `<span class="daily-streak">· ${esc(streak)}</span>`
        : ''}</p>`
    : '';
  return `<section class="daily-card${done ? ' is-done' : ''}" aria-labelledby="daily-title"><h2 id="daily-title">今日五題 <small>No.${dailyNumber(today)}</small></h2><p class="daily-date">${esc(dailyDateLabel(today))}</p><p class="daily-topic"><strong>${esc(dailyTheme(dailySettings(today)))}</strong><span>全台同題</span></p>${result}${streak &&
    !done
    ? `<p class="daily-streak">${esc(streak)}</p>`
    : ''}${done
      ? '<button type="button" class="daily-go" data-action="daily-copy">複製成績</button>'
      : '<button type="button" class="daily-go" data-action="daily-start">開始 →</button>'}<div id="daily-fallback" class="daily-fallback"></div></section>`;
}

// What the small maps draw around an answer: county lines, rivers and lakes, and the towns of the counties they show. A circle
// game has none of it yet, so it arrives after the page; whatever fails to load is left out.
let mapExtras = null;

// The ground a question was asked on, which caps how far its small map backs away.
function smallExtent(s, round) {
  if (!roams(s)) return extentForSettings(s, data.regions, data.bounds);
  const town = data.regions.find(r => r.id === round.regionId);
  return data.regions.find(r => r.id === town?.county)?.bounds || data.bounds;
}

function currentMapExtras() {
  const game = state.history.map(q => q.id).join(',');
  if (mapExtras?.game !== game) {
    mapExtras = {
      game,
      version: 0,
      done: new Set(),
      pending: new Map(),
      frames: new Map(),
      lines: null,
      water: null,
      towns: []
    };
  }
  return mapExtras;
}

// frames: what the small maps show, as they report it while they are drawn. The towns of a county are fetched when a map that
// is close enough to draw them shows a part of it, whatever the size of that map. Resolves when all of it has arrived or failed;
// what failed is asked for again the next time.
async function loadMapExtras(frames) {
  const extras = currentMapExtras(), counties = state.settings.challenge !== 'county';
  fetchOnce(extras, 'lines', () => localAssets.countyBoundaries(), lines => { extras.lines = lines; });
  fetchOnce(extras, 'water', () => localAssets.features(data.bounds, 0), features => {
    extras.water = waterPaths(features);
  });
  const close = counties ? frames.filter(({ scale }) => townsShow(scale) > 0) : [];
  if (close.length) {
    const shapes = await localAssets.boundaryPack('county').catch(() => []);
    const inView = new Set(close.flatMap(({ frame }) => countiesIn(frame, shapes)));
    for (const county of inView) {
      fetchOnce(extras, `town-${county}`, () => townsOf([county]), towns => {
        extras.towns = extras.towns.concat(towns);
      });
    }
  }
  await Promise.all(extras.pending.values());
  return extras;
}

// The long rivers and large waters of the far map, which are usually at hand.
function waterPaths(features) {
  const lakes = new Path2D(), rivers = new Path2D();
  for (const f of features) {
    for (const points of f.paths) {
      if (!points.length || f.kind === 'road') continue;
      const path = f.kind === 'water' ? lakes : rivers;
      path.moveTo(...points[0]);
      for (const p of points.slice(1)) path.lineTo(...p);
      if (f.kind === 'water') path.closePath();
    }
  }
  return { lakes, rivers };
}

function comparisonScope() {
  const s = state.settings, tap = isTap(s);
  const { lines = null, towns = [], water = null } = mapExtras || {};
  const outlined = s.scope === 'county' && s.challenge !== 'county' && (tap || s.challenge === 'landmark');
  return {
    tap,
    lines,
    towns,
    water,
    // Next door to a village is mostly the same town, so its name says nothing there.
    names: s.challenge === 'village' ? null : 0,
    scopeOutline: outlined ? map.scopeOutline : null,
    extentOf: round => smallExtent(s, round)
  };
}

// Drawn at the size it is shown, so the map fills its frame; again when the theme changes or the county lines arrive.
// Returns what the map shows, { frame, scale }, or null when there is no room to draw it yet.
function drawComparison(canvas, review) {
  const box = canvas.getBoundingClientRect();
  const density = Math.min(devicePixelRatio || 1, 2);
  if (!box.width || !box.height) return null;
  const enlarged = Boolean(canvas.closest('dialog'));
  // The postmark sits over the corner of the map by most of its width.
  const stamped = (canvas.closest('.summary-item')?.querySelector('.mini-stamp')?.offsetWidth || 50) - 2;
  const coversOf = ([width, height]) => [[width - stamped, 0, stamped, stamped], [width - 32, height - 32, 32, 32]];
  let shown = null;
  const scope = {
    ...comparisonScope(),
    density,
    covers: enlarged ? null : coversOf,
    onFrame: report => { shown = report; }
  };
  if (enlarged && state.settings.challenge === 'landmark') scope.names = 8;
  canvas.width = Math.round(box.width * density);
  canvas.height = Math.round(box.height * density);
  comparison(canvas.getContext('2d'), data, review, state.you, 0, 0, canvas.width, canvas.height, scope, INK);
  return shown;
}

function renderResults() {
  if (state.mode === 'multi') resetAssets();
  const finished = `${state.code}:${state.history.map(q => q.id).join(',')}`;
  if (finishCue !== finished) {
    finishCue = finished;
    sound.play('finish');
  }
  show('results');
  const mine = state.standings.find(p => p.id === state.you);
  const landmark = state.settings.challenge === 'landmark';
  const tap = isTap(state.settings);
  const kind = scoreKind(state.settings);
  const points = inPoints(kind);
  if (state.mode === 'single') {
    const key = state.history.map(q => q.id).join(',');
    if (resultKey !== key) {
      resultKey = key;
      const results = state.history.map(q => q.results[state.you]);
      const skips = results.filter(r => r.status === 'skipped').length;
      if ([SURVIVAL, BLITZ].includes(state.settings.count)) {
        rememberQuestions(state.settings.challenge, state.history.map(q => q.regionId));
      }
      const daily = state.daily ? dailyResult(mine) : null;
      const done = outcome(state.settings, results);
      const shown = headline(done);
      // The daily five keep their own record: one run a day.
      const { best, record } = daily ? {} : keepBest(state.settings, done);
      const top = done.measure !== 'score'
        ? ''
        : plain(
          tap ? tapSummary(state.history, state.you, kind) : landmark ? landmarkSummary(state.history, state.you) : ''
        );
      askedName = false;
      gameRecord = record;
      $('#results').innerHTML = postcardHTML({
        title: daily?.title, note: daily?.note, results, kind, extra: duelResult(done),
        card: `<p class="score-card-label">${shown.label}</p><p class="score-card-value${shown.value.length > 5
          ? ' is-long'
          : ''}">${shown.value}<small>${shown.unit}</small></p>${top ? `<p>${esc(top)}</p>` : ''}<p>${esc(shown.detail)}${skips
            ? ` · ${skips} 題跳過`
            : ''}</p>${best
              ? `<p class="best${record ? ' is-new' : ''}">${record ? '🏆 新紀錄！上次' : '最佳'} ${esc(outcomeBeside(best, done))}</p>`
              : ''}`
      }) + actionsHTML(resultActions(daily)) + trailHTML(results, kind);
      $('#results').insertAdjacentHTML('beforeend', '<p id="history-status" role="status"></p>');
      tiltStamps();
      renderSender();
    }
    drawResultThumbs();
    const complete = state.history.every(q => reviews.has(q.id));
    $('#results [data-action="share"]').disabled = !complete;
    $('#history-status').innerHTML = reviewFailed.size
      ? '部分圖片載入失敗 <button data-action="retry-reveal">重試</button>'
      : complete ? '' : '載入逐題對照圖…';
    return;
  }
  $('#results').innerHTML = `${postcardHTML({
    results: mine?.perQuestion, kind,
    card: `<p class="score-card-label">${mine?.rank == null
      ? '本局無有效成績'
      : `第 ${mine.rank} 名／${state.standings.length} 人`}</p><p class="score-card-value">${mine?.rank == null
        ? '—'
        : `${mine.points}<small>點</small>`}</p><p>${mine
          ? `平均${points ? '得分' : '吻合度'} ${score(mine.score)}</p><p>作答 ${totalTime(mine.time)}`
          : `共 ${state.standings.length} 位參賽者完成本局`}</p>`
  })}${actionsHTML(
    '<button type="button" class="primary" data-action="replay">返回大廳</button><button type="button" data-action="share">分享成績</button><button type="button" data-action="copy-result">複製成績</button><button type="button" data-action="leave">離開房間</button>'
  )}
${standingsHTML(kind)}`;
  for (const row of $('#results').querySelectorAll('[data-share]')) {
    row.style.setProperty('--player', tone(row.dataset.player));
    row.style.setProperty('--share', row.dataset.share);
  }
  tiltStamps();
}

let thumbRun = 0;

function drawResultThumbs() {
  const extras = currentMapExtras(), { version } = extras;
  const ready = `${INK.theme}:${version}`, run = ++thumbRun, waiting = [];
  for (const canvas of $('#results').querySelectorAll('[data-comparison]')) {
    const review = reviewAsset(state.history[Number(canvas.dataset.comparison)].id);
    if (review && canvas.dataset.ready !== ready) waiting.push([canvas, review]);
  }
  if (!waiting.length) return;

  // Once all are drawn: fetch what they are missing, and draw them again if any of it came.
  const finish = async () => {
    await loadMapExtras([...extras.frames.values()]);
    const current = extras === mapExtras && state?.phase === 'results' && state.mode === 'single';
    if (current && extras.version !== version) drawResultThumbs();
  };
  // A few at a time between frames, so the page scrolls and answers presses while a long game's maps fill in.
  const step = () => {
    if (run !== thumbRun || document.body.dataset.screen !== 'results') return;
    const start = performance.now();
    while (waiting.length && performance.now() - start < 10) {
      const [canvas, review] = waiting.shift(), shown = drawComparison(canvas, review);
      if (!shown) continue;
      canvas.dataset.ready = ready;
      extras.frames.set(canvas.dataset.comparison, shown);
    }
    if (waiting.length) {
      setTimeout(step, 0);
    } else {
      finish();
    }
  };
  requestAnimationFrame(() => setTimeout(step, 0));
}

// The game as a postcard (report.js).
function postcardHTML({ title, note, results, kind, card, extra = '' }) {
  const single = state.mode === 'single';
  const trip = tripLines(data, state.settings, state.history.length);
  const me = state.players.find(p => p.id === state.you);
  return reportHTML({
    kicker: single ? '旅程結算' : '多人結算',
    title: title || trip.title,
    sub: title ? `${trip.title} · ${trip.sub}` : trip.sub,
    note: note ? `<p class="daily-note">${esc(note)}</p>` : '',
    stamps: results ? stampRow(results, kind) : '',
    extra,
    card,
    sender: single ? '' : esc(me?.name || nickname),
    recipient: recipient(state)
  });
}

// One postmark a question, small numbered ones for a long run. Today's five stay unnamed here, so a picture of the postcard
// does not give them away.
function stampRow(results, kind) {
  if (results.length > 10) return stampDots(tiersOf(results, kind));
  return `<ol class="stamp-row" aria-hidden="true">${results.map((r, i) =>
    `<li>${miniStamp(r, state.history[i].id, kind)}${state.daily
      ? ''
      : `<span class="stamp-place">${placeHTML(state.history[i])}</span>`}</li>`).join('')}</ol>`;
}

// The final standings of a room: who won and by how much (the bar), and where the points came from. Every question is a stamp
// with its points, coloured like all stamps; the best answers to a question stand on gold.
function standingsHTML(kind) {
  const rows = state.standings;
  const most = Math.max(1, ...rows.map(p => p.points));
  const best = state.history.map((q, i) => Math.max(1, ...rows.map(p => p.perQuestion[i].points)));
  return `<div class="summary-content"><div class="section-heading"><h2>整局排名</h2><p>circle.hiyaowl.com</p></div><table class="standings${state.history.length > 5
    ? ''
    : ' is-short'}"><thead><tr><th scope="col">名次</th><th scope="col">玩家</th><th scope="col">積分</th>${state.history.map(
      (q, i) => `<th scope="col" class="of-question"><small>${i + 1}</small><span>${placeHTML(q)}</span></th>`
    ).join('')}</tr></thead><tbody>${rows.map(p =>
      `<tr class="${p.id === state.you ? 'is-you' : ''}${p.rank === 1 ? ' is-first' : ''}" data-player="${p.color}" data-share="${p.points / most}"><td class="place"><span class="medal medal-${p.rank}">${p.rank ??
      '—'}</span></td><td class="who"><strong class="player-name">${playerIdentity(p)}${p.left
        ? '（已離開）'
        : ''}</strong><span class="bar" aria-hidden="true"><i></i></span><small><span class="whole">平均 ${score(p.score)}</span> · <span class="whole">${totalTime(p.time)}</span></small></td><td class="sum"><strong>${p.points}<small>點</small></strong></td>${p.perQuestion.map((r, i) => {
          const cell = roundCell(r, kind);
          return `<td class="of-question${r.points === best[i] ? ' is-best' : ''}"><div><span class="stamp-dots"><i class="tier-${stampVerdict(r, kind).tier}">${cell.points}</i></span><small>${esc(cell.note)}</small></div></td>`;
        }).join('')}</tr>`).join('')}</tbody></table></div>`;
}

function trailHTML(results, kind) {
  return `<div class="summary-content"><div class="section-heading"><h2>沿途郵戳</h2><p>circle.hiyaowl.com</p></div><div class="summary-list${results.length < 5
    ? ' is-few'
    : ''}">${state.history.map((q, i) => {
      const r = results[i];
      const name = esc(questionName(q));
      const note = roundNote(q, r, state.settings);
      return `<article class="summary-item"><button type="button" class="summary-map" data-action="zoom-review" data-index="${i}" aria-label="放大第 ${i + 1} 題：${name}"><canvas width="440" height="320" data-comparison="${i}"></canvas>${LENS}</button>${miniStamp(r, q.id, kind)}<h3><small>${i + 1}</small><span>${placeHTML(q)}</span></h3><strong>${esc(scoreNumber(r.score, kind))}<small>${inPoints(kind)
        ? '分'
        : '%'}</small></strong><p>${note ? `<span>${esc(note)}</span>` : ''}<span>${seconds(r.elapsed)}</span></p></article>`;
    }).join('')}</div></div>`;
}

function tiltStamps() {
  for (const el of $('#results').querySelectorAll('[data-tilt]')) {
    el.style.setProperty('--tilt', `${el.dataset.tilt}deg`);
  }
}

// Alone there is no form to fill in first, so the name is written where it shows: on the postcard. Rooms use the same one.
const senderName = () => nickname === NO_NAME ? '' : nickname;
let askedName = false, gameRecord = false;

function renderSender(editing = false) {
  const el = $('#sender');
  if (!el || state && state.mode !== 'single') return;
  const name = senderName();
  el.innerHTML = editing
    ? `<form id="sender-form"><input name="sender" maxlength="${NAME_LIMIT}" value="${esc(name)}" placeholder="你的名字" autocomplete="nickname" enterkeyhint="done" aria-label="你的名字"><button type="submit">好</button></form>`
    : `<button type="button" class="sender-name${name ? '' : ' is-empty'}" data-action="edit-name" aria-label="${name
      ? `寄件人 ${esc(name)}，按一下修改`
      : '寫上你的名字'}">${name ? `${esc(name)}${PEN}` : `${PEN}寫上你的名字`}</button>`;
  if (editing) {
    const field = el.querySelector('input');
    field.focus();
    field.select();
  }
}

let savingName = false;

function saveSender() {
  const field = $('#sender-form input');
  if (!field || savingName) return;
  nickname = cleanName(field.value) || NO_NAME;
  try { localStorage.setItem('circle-nickname', nickname); } catch {}
  // Taking the field away can report another loss of focus.
  savingName = true;
  renderSender();
  savingName = false;
}

document.addEventListener('focusout', e => {
  if (e.target.closest?.('#sender-form') && !e.relatedTarget?.closest?.('#sender-form')) saveSender();
});

// What to do after a game: another go, the same trip played the other way, or a friend.
const otherPlay = () => isTap(state.settings) ? 'circle' : 'tap';

function resultActions(daily) {
  const button = (action, label, look = '') =>
    `<button type="button"${look ? ` class="${look}"` : ''} data-action="${action}">${label}</button>`;
  const challenge = challengeable(state.settings);
  // The other game has its own five for today; offer them while they are still open.
  const next = daily && state.daily.date === taipeiDate() && !dailyDays(undefined, otherPlay())[state.daily.date];
  const first = next
    ? button('daily-other', `接著玩「${playTitle(otherPlay())}」的五題`, 'primary')
    : daily ? '' : button('replay', '再玩一局', 'primary');
  // Circling has no whole-county sweep, so there the other play can be a shorter game: say so on the button.
  const other = daily || isBlitz() ? null : fixSelection({ ...state.settings, play: otherPlay() }, 'single');
  const asks = other && other.count !== SURVIVAL && questionCount(other);
  return `${first}${challenge ? button('challenge', '挑戰朋友', first ? 'is-challenge' : 'primary') : ''}${button('share', '分享成績')}${button('copy-result', '複製成績')}${other
    ? button('switch-play', `改玩「${playTitle(otherPlay())}」${asks && asks !== state.history.length ? ` ${asks} 題` : ''}`)
    : ''}${button('leave', '回首頁')}`;
}

function duelResult(done) {
  const rival = state.rival;
  if (!rival) return '';
  const gap = compareOutcomes(done, rival.result);
  const [verdict, look] = gap > 0 ? ['你贏了！', 'is-win'] : gap < 0 ? [`${rival.name}贏了`, 'is-loss'] : ['平手！', 'is-tie'];
  return `<div class="duel ${look}"><strong>${esc(verdict)}</strong><dl><div><dt>你</dt><dd>${esc(outcomeBeside(done, rival.result))}</dd></div><div><dt>${esc(rival.name)}</dt><dd>${esc(outcomeBeside(rival.result, done))}${rival.tiers
    ? stampDots(rival.tiers, ' is-small')
    : ''}</dd></div></dl></div>`;
}

// A challenge that arrived with the address (theme-boot.js took it out of there): kept until it is taken up or turned down, so
// reloading the page does not lose it. A newer one takes its place at once, also when the older one is still loading.
let offer = null;

function arrivedChallenge() {
  try {
    return globalThis.circleChallenge || sessionStorage.getItem('circle-challenge');
  } catch {
    return null;
  }
}

function keepChallenge(hash) {
  offer = null;
  globalThis.circleChallenge = hash;
  try {
    sessionStorage.setItem('circle-challenge', hash);
  } catch {}
}

function dropChallenge() {
  offer = null;
  globalThis.circleChallenge = null;
  try {
    sessionStorage.removeItem('circle-challenge');
  } catch {}
}

async function openChallenge() {
  const hash = arrivedChallenge(), current = () => hash === arrivedChallenge();
  try {
    const raw = parseChallenge(hash);
    if (!raw) return false;
    if (raw.settings.challenge === 'village') await needVillages();
    if (!current()) return false;
    offer = { ...readChallenge(raw, defaultData.regions), hash };
    return true;
  } catch (error) {
    if (!current()) return false;
    // Only a link that can never work is thrown away; one that met a bad connection is tried again on the next visit.
    if (['broken', 'expired'].includes(error.code)) dropChallenge();
    message(error.message);
    return false;
  }
}

// Shows a challenge on the home screen. The list of villages can take a while, and a game started meanwhile is left alone.
async function receiveChallenge() {
  if (!await openChallenge()) return;
  if (document.body.dataset.screen !== 'home') {
    message('收到一個挑戰，回首頁就能接受', 'info');
    return;
  }
  mode = 'single';
  renderHome();
  focusHeading('#duel-title');
  window.scrollTo(0, 0);
}

function offerCard() {
  if (!offer || mode !== 'single') return '';
  const { rival, settings: s, questions } = offer;
  return `<section class="duel-offer" aria-labelledby="duel-title"><h2 id="duel-title">${esc(rival.name)} 找你挑戰</h2><p>${esc(challengeScope(data, s))}${s.difficulty === 'hard'
    ? ' · 高手模式'
    : ''} · ${questions?.length ?? rival.result.total} 題</p><p class="duel-mark">${esc(rival.name)}的成績 <strong>${esc(outcomeText(rival.result))}</strong></p><div class="duel-actions"><button type="button" class="go-button" data-action="duel-start">接受挑戰 →</button><button type="button" class="quiet" data-action="duel-skip">先不要</button></div></section>`;
}

async function sendChallenge(button) {
  if (!senderName() && !askedName) {
    askedName = true;
    renderSender(true);
    message('先寫上名字，朋友才知道是誰', 'info');
    return;
  }
  const results = state.history.map(q => q.results[state.you]);
  const done = outcome(state.settings, results);
  const kind = done.kind;
  const url = externalUrl(`${location.origin}/`) + challengeHash({
    settings: state.settings,
    questions: state.history.map(q => q.regionId),
    name: senderName(),
    result: done,
    tiers: tiersOf(results, kind),
    date: state.daily?.date
  });
  const text = [
    `圈出台灣｜${state.daily ? `今日五題 No.${state.daily.number} · ` : ''}${challengeScope(data, state.settings)}`,
    state.history.length <= 10 ? stampGrid(results, kind) : '',
    `${outcomeLine(done)}，你能贏我嗎？`
  ].filter(Boolean).join('\n');
  // Phones open their own share sheet; a computer, or an app without one, copies the message instead.
  if (coarsePointer() && navigator.share) {
    try {
      await navigator.share({ text, url });
      return;
    } catch (error) { if (error.name === 'AbortError') return; }
  }
  await copyText(`${text}\n${url}`, button, $('#share-fallback'), '挑戰已複製，貼給朋友就能玩同一組題目');
}

function openReviewModal(index) {
  const q = state?.history?.[index];
  if (!q) return;
  const review = reviews.get(q.id);
  if (!review) {
    message('圖片載入中…', 'info');
    return;
  }
  const r = q.results[state.you];
  const kind = scoreKind(state.settings);
  const tap = isTap(state.settings);
  const skipped = r.status === 'skipped';
  $('#review-dialog-title').textContent = `${index + 1}. ${questionName(q)}`;
  $('#review-dialog-meta').textContent = `${inPoints(kind) ? '得分' : '吻合度'} ${score(r.score)}${skipped
    ? '（已跳過）'
    : ''} · 用時 ${seconds(r.elapsed)}`;
  const note = $('#review-dialog .pool-note');
  note.hidden = skipped || !(tap || review.targetPoint);
  note.textContent = note.hidden ? '' : tap ? plain(tapFeedback(r, kind)) : landmarkDetails(r.landmark);
  $('#review-dialog').dataset.question = q.id;
  $('#review-dialog').showModal();
  drawReviewMap(q.id, review);
}

// The enlarged map shows more ground than its thumbnail, so it may need towns nobody has fetched yet.
async function drawReviewMap(id, review) {
  const canvas = $('#review-dialog-canvas'), shown = drawComparison(canvas, review);
  if (!shown) return;
  const extras = currentMapExtras(), { version } = extras;
  await loadMapExtras([shown]);
  const open = $('#review-dialog').open && $('#review-dialog').dataset.question === id;
  if (open && extras === mapExtras && extras.version !== version) drawComparison(canvas, review);
}

// The picture is shown first, in the page's own look; the other look is one press away. A phone sends it to an app or the photos,
// and a long press saves it in browsers inside other apps, which ignore downloads. A computer copies or saves it.
let picture = null, pictureRun = 0;
// How the picture on show was asked for. Today's five go out without names and maps unless the player wants them.
let shownPicture = { look: 'day', kind: 'quiet' };

// Messages would end up behind the picture, so the hint and the buttons say what works here.
function offerSharing(works) {
  const phone = coarsePointer();
  const copies = !phone && Boolean(navigator.clipboard?.write && globalThis.ClipboardItem);
  $('#picture-share').hidden = !(phone && works);
  $('#picture-copy').hidden = !copies;
  $('#picture-copy').textContent = '複製圖片';
  $('#picture-save').classList.toggle('primary', phone ? !works : !copies);
  $('#picture-note').hidden = !phone || works;
}

async function openPicture({ look = INK.theme, kind = 'quiet' } = {}) {
  const run = ++pictureRun;
  const quiet = Boolean(state?.daily) && kind === 'quiet';
  let canvas = null;
  try {
    const single = state?.mode === 'single';
    if (single && !quiet && !state.history.every(q => reviews.has(q.id))) {
      message('圖片載入中，請稍候', 'info');
      return;
    }
    // A room's state is a new object after every sync, so only its phase tells whether the results are still there.
    const shape = !state;
    const current = () => run === pictureRun && (shape ? !state && shapes.finished : state?.phase === 'results');
    canvas = shape
      ? shapes.picture(look, senderName())
      : quiet
        ? quietPicture(look)
        : isBlitz() ? blitzPicture(look) : single ? await singlePicture(look, current) : roomPicture(look);
    if (!canvas || !current()) return;
    const { width, height } = canvas;
    const blob = await new Promise(done => canvas.toBlob(done, 'image/png'));
    if (!blob) throw new Error('No picture');
    if (!current()) return;

    if (picture) URL.revokeObjectURL(picture.url);
    const name = `圈出台灣-${stampDate().replaceAll('.', '')}${look === 'night' ? '-夜間' : ''}${quiet ? '-無雷' : ''}.png`;
    picture = { url: URL.createObjectURL(blob), file: new File([blob], name, { type: 'image/png' }) };
    const link = $('#picture-save'), shown = $('#picture');
    link.href = picture.url;
    link.download = picture.file.name;
    shown.width = width;
    shown.height = height;
    shown.src = picture.url;
    shownPicture = { look, kind };
    $('#picture-kinds').hidden = !state?.daily;
    for (const button of document.querySelectorAll('.picture-head [aria-pressed]')) {
      button.setAttribute('aria-pressed', String([look, kind].includes(button.dataset.look || button.dataset.kind)));
    }
    offerSharing(Boolean(navigator.canShare?.({ files: [picture.file] })));
    if (!$('#picture-dialog').open) $('#picture-dialog').showModal();
  } catch (error) {
    console.error('Score image failed', error);
    message('成績圖沒有做出來，請再按一次');
  } finally {
    if (canvas) canvas.width = canvas.height = 0;
  }
}

// Only what a score is made of goes in: a full result also says where the answer lies.
const bareResult = ({ status, voided, score, elapsed, landmark, tap }) => ({
  status,
  voided,
  score,
  elapsed,
  ...(landmark ? { landmark: { hit: landmark.hit } } : {}),
  ...(tap ? { tap: { hit: tap.hit } } : {})
});

function quietPicture(look) {
  const results = state.history.map(q => bareResult(q.results[state.you]));
  const { streak } = dailyStreak(undefined, state.daily.date);
  return dailyImage(
    data,
    { settings: state.settings, daily: state.daily, sender: senderName(), streak, results },
    undefined,
    look
  );
}

function blitzPicture(look) {
  return blitzImage(data, {
    settings: state.settings,
    sender: senderName(),
    record: gameRecord,
    results: state.history.map(q => q.results[state.you]),
    names: state.history.map(questionName)
  }, undefined, look);
}

function roomPicture(look) {
  const sender = state.players.find(p => p.id === state.you)?.name;
  return multiplayerScoreImage(data, { ...state, sender }, undefined, look);
}

// Drawn with what is at hand; if a map on it lacks its towns or rivers, they are asked for and the picture is drawn once more.
// It waits a moment for them, but never for a bad connection. Returns null when the player has left meanwhile.
async function singlePicture(look, current) {
  const extras = currentMapExtras(), { version } = extras, frames = [];
  const history = state.history.map(q => reviews.get(q.id));
  const game = { ...state, sender: senderName(), record: gameRecord, history };
  const draw = () => scoreImage(
    data,
    game,
    { ...comparisonScope(), onFrame: report => frames.push(report) },
    undefined,
    look
  );
  const canvas = draw();
  await Promise.race([loadMapExtras(frames), new Promise(done => setTimeout(done, 2500))]);
  if (extras.version === version) return canvas;
  canvas.width = canvas.height = 0;
  if (!current()) return null;
  drawResultThumbs();
  return draw();
}

async function copyPicture(button) {
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': picture.file })]);
    button.textContent = '已複製';
    setTimeout(() => {
      button.textContent = '複製圖片';
    }, 2000);
  }
  catch {
    button.hidden = true;
    $('#picture-save').classList.add('primary');
  }
}

// A new name in the room: sent once, and only while everyone waits (free-rooms.js). The dialog stands outside the lobby, which
// is rebuilt whenever someone comes or gets ready.
function openRename() {
  const field = $('#rename-form input');
  field.value = state.players.find(p => p.id === state.you)?.name || '';
  $('#rename-dialog').showModal();
  field.focus();
  field.select();
}

$('#rename-form').addEventListener('submit', e => {
  e.preventDefault();
  const field = e.target.elements.nickname, name = cleanName(field.value);
  if (!name) {
    field.value = '';
    field.reportValidity();
    return;
  }
  $('#rename-dialog').close();
  if (state?.mode !== 'multi' ||
    state.phase !== 'lobby' ||
    name === state.players.find(p => p.id === state.you)?.name) {
    return;
  }
  nickname = name;
  try { localStorage.setItem('circle-nickname', nickname); } catch {}
  send({ type: 'rename', nickname });
});
document.addEventListener('submit', async e => {
  if (e.target.closest('dialog')) return;
  e.preventDefault();
  clearMessage();
  if (e.target.id === 'sender-form') {
    saveSender();
    $('#sender button')?.focus();
    return;
  }
  if (e.target.id === 'setup') {
    if (mode === 'multi' && homeEntry === 'join') {
      joinRoom(joinCode);
      return;
    }
    const form = e.target, chosenMode = mode;
    nickname = form.elements.nickname.value.trim();
    settings = formSettings(form, settings);
    rememberSettings(settings);
    try {
      localStorage.setItem('circle-nickname', nickname);
    } catch {}
    const chosen = { ...settings };
    for (const control of form.querySelectorAll('input,select,button')) control.disabled = true;
    form.setAttribute('aria-busy', 'true');
    try {
      if (chosenMode === 'single') {
        await runLocal();
      } else {
        connect({ type: 'create', nickname, settings: chosen });
      }
    } catch (error) { message(error.message); }
    finally {
      for (const control of form.querySelectorAll('input,select,button')) control.disabled = false;
      form.removeAttribute('aria-busy');
    }
  } else if (e.target.id === 'join') {
    joinRoom(e.target.elements.code.value);
  }
});

function joinRoom(code) {
  const name = $('#setup')?.elements.nickname;
  if (name && !name.reportValidity()) return;
  code = (code || '').trim().toUpperCase();
  if (!code) {
    $('#join')?.elements.code?.focus();
    message('請先輸入 6 碼房號');
    return;
  }
  nickname = name?.value.trim() || nickname;
  try { localStorage.setItem('circle-nickname', nickname); } catch {}
  connect({ type: 'join', code, nickname });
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
  renderState();
  $(`[data-action="ranking-view"][data-view="${rankingView}"]`).focus();
});
document.addEventListener('change', e => {
  if (!e.target.matches('[data-setting]')) return;
  clearMessage();
  const form = e.target.closest('form');
  if (form.id === 'setup') {
    nickname = form.elements.nickname.value;
    settings = formSettings(form, settings);
    renderHome();
  } else if (form.id === 'room-settings') {
    roomChanges.push(formSettings(form, roomChanges.wanted || state.settings));
  }
});
document.addEventListener('click', async e => {
  const button = e.target.closest('[data-action]');
  if (!button) return;
  const action = button.dataset.action;
  clearMessage();
  if (action === 'home') e.preventDefault();
  if (action === 'toggle-theme') {
    const wanted = INK.theme === 'night' ? 'day' : 'night';
    switchTheme(wanted);
    if (wanted === 'day' && boot.recoloured) message('手機瀏覽器會把日間版調暗，顏色會有落差', 'info');
    return;
  }
  if (action === 'toggle-sound') {
    sound.set(!sound.on).then(running => {
      if (running) sound.play('go');
    });
    syncSound();
    if (sound.on) haptic('close');
    message(`${coarsePointer() && navigator.vibrate ? '音效與震動' : '音效'}：${sound.on ? '開' : '關'}`, 'info', 1600);
    return;
  }
  if (action === 'coach-next') {
    if (coachStep < 2) {
      coachStep++;
      renderCoach();
      $('#coach-dialog [data-action="coach-next"]').focus();
    } else {
      closeTutorial();
    }
    return;
  }
  if (action === 'coach-close') {
    closeTutorial();
    return;
  }
  if (action === 'tutorial') {
    $('#help-dialog').close();
    openTutorial();
    return;
  }
  if (!map && !['help', 'reload-page'].includes(action)) return;
  try {
    if (action === 'help') {
      const multi = (state?.mode || mode) === 'multi';
      const chosen = state?.settings || settings;
      const tap = isTap(chosen);
      const kind = scoreKind(chosen);
      $('#help-list').innerHTML = helpRows({
        kind,
        tap,
        multi,
        touch: coarsePointer(),
        night: INK.theme === 'night'
      }).map(
        ([name, text]) => `<div><dt>${name}</dt><dd>${esc(text)}</dd></div>`
      ).join('');
      $('#help-notes').innerHTML = helpNotes({
        kind,
        tap,
        multi,
        speedBonus: chosen.speedBonus === true
      }).map(text => `<li>${esc(text)}</li>`).join('');
      for (const more of document.querySelectorAll('#help-dialog details')) more.open = false;
      $('#help-dialog').showModal();
    } else if (action === 'retry-local-load') {
      await bootstrapRetry?.();
    } else if (action === 'quick-start') {
      if (button.dataset.preset === 'shapes') {
        nickname = $('#setup')?.elements.nickname?.value.trim() || nickname;
        await startShapes();
        return;
      }
      const picked = [...PRESETS, ...TAP_PRESETS].find(p => p.id === button.dataset.preset)?.settings;
      if (!picked) return;
      if (picked.count === BLITZ) {
        nickname = $('#setup')?.elements.nickname?.value.trim() || nickname;
        await startBlitz(picked);
        return;
      }
      const preset = picked.county === 'random' ? { ...picked, county: randomCounty(settings.county) } : picked;
      nickname = $('#setup')?.elements.nickname?.value.trim() || nickname;
      settings = fixSelection({ ...defaultSettings, ...preset }, 'single');
      rememberSettings(settings);
      for (const preset of document.querySelectorAll('.preset')) preset.disabled = true;
      await runLocal();
    } else if (action === 'copy-result') {
      await copyResult(button);
    } else if (action === 'daily-start') {
      nickname = $('#setup')?.elements.nickname?.value.trim() || nickname;
      button.disabled = true;
      await runLocal(dailyPlan(defaultData, undefined, settings.play));
    } else if (action === 'daily-other') {
      settings = fixSelection({ ...settings, play: otherPlay() }, 'single');
      await runLocal(dailyPlan(defaultData, undefined, settings.play));
    } else if (action === 'switch-play') {
      settings = fixSelection({ ...state.settings, play: otherPlay() }, 'single');
      rememberSettings(settings);
      await runLocal();
    } else if (action === 'shape-choose') {
      shapes.choose(button.dataset.choice);
    } else if (action === 'shape-next') {
      shapes.next();
    } else if (action === 'footprints') {
      footprints ||= new FootprintPage(defaultData, key => localAssets.outline(key));
      footprints.open();
    } else if (action === 'footprints-county') {
      footprints.toggle(button.dataset.county);
    } else if (action === 'footprints-all') {
      footprints.pick(null);
    } else if (action === 'footprints-close' || action === 'footprints-go') {
      footprints.close();
    } else if (action === 'edit-name') {
      renderSender(true);
    } else if (action === 'challenge') {
      await sendChallenge(button);
    } else if (action === 'duel-skip') {
      dropChallenge();
      renderHome();
    } else if (action === 'duel-start') {
      const taken = offer;
      button.disabled = true;
      const today = taken.date === taipeiDate() ? dailyPlan(defaultData, taken.date, taken.settings.play) : null;
      const daily = today &&
        JSON.stringify([taken.settings, taken.questions]) === JSON.stringify([today.settings, today.questions]);
      await runLocal({
        settings: taken.settings,
        questions: taken.questions || selectQuestions(defaultData, taken.settings).questions,
        rival: taken.rival,
        hash: taken.hash,
        ...(daily ? { date: today.date, number: today.number } : {})
      });
    } else if (action === 'daily-copy') {
      const today = taipeiDate(), done = dailyDays(undefined, settings.play)[today];
      if (done) {
        await copyText(
          dailyShareText(done, dailyStreak(undefined, today).streak, externalUrl(`${location.origin}/`)),
          button,
          $('#daily-fallback')
        );
      }
    } else if (action === 'retry-clues') {
      vectorViewport = null;
      queueViewportClues();
    } else if (action === 'use-hard') {
      if (localPlan) {
        await runLocal({ ...localPlan, settings: { ...localPlan.settings, difficulty: 'hard' } });
      } else {
        settings.difficulty = 'hard';
        await runLocal();
      }
    } else if (action === 'back-home') {
      leaveHome();
    } else if (action === 'finish-stroke') {
      if (map.closeStroke()) renderState();
    } else if (action === 'input-free' || action === 'input-tap') {
      touchInput = action.slice(6);
      try { localStorage.setItem(TOUCH_INPUT_KEY, touchInput); } catch {}
      if (touchInput === 'free' && map.input === 'tap') map.endPointStroke();
      syncTouchInput();
      renderState();
    } else if (action === 'dismiss-line-hint') {
      $('#line-hint').hidden = true;
      try {
        sessionStorage.setItem(LINE_HINT_KEY, '1');
      } catch {}
    } else if (action === 'toggle-result') {
      sheetHeld = sheetTop();
      $('#play').classList.toggle('result-collapsed');
      renderState();
      map.resize();
    } else if (action === 'toggle-players') {
      playersExpanded = !playersExpanded;
      renderState();
      map.resize();
    } else if (action === 'ranking-view') {
      rankingView = button.dataset.view;
      renderState();
      $(`[data-action="ranking-view"][data-view="${rankingView}"]`).focus();
    } else if (action === 'toggle-setup') {
      setupOpen = !setupOpen;
      renderHome();
    } else if (action === 'entry-join' || action === 'entry-create') {
      homeEntry = action === 'entry-join' ? 'join' : 'create';
      renderHome();
      $(`[data-action="${action}"]`).focus();
    } else if (action === 'choose-setting') {
      const form = button.closest('form');
      const key = button.dataset.settingKey;
      const whichMode = state?.mode || mode;
      const next = {
        ...formSettings(form, form.id === 'setup' ? settings : roomChanges.wanted || state.settings),
        [key]: key === 'count' ? Number(button.dataset.value) : button.dataset.value
      };
      if (next.challenge === 'village') {
        await needVillages();
        if (!form.isConnected) return;
      }
      // A new challenge type starts from its own suggested time; the host can still change it afterwards.
      if (['challenge', 'play'].includes(key) && whichMode === 'multi') {
        next.seconds = (isTap(next) ? TAP_SECONDS : CHALLENGE_SECONDS)[next.challenge] || next.seconds;
      }
      const s = fixSelection(next, whichMode);
      if (form.id === 'setup') {
        nickname = form.elements.nickname.value;
        settings = s;
        renderHome();
      } else {
        roomChanges.push(s);
      }
    } else if (action.endsWith('-mode')) {
      nickname = $('#setup')?.elements.nickname.value || nickname;
      mode = action === 'single-mode' ? 'single' : 'multi';
      if (mode === 'multi') {
        data = defaultData;
        map.data = data;
      }
      renderHome();
      if (!reducedMotion()) {
        $('#home-form .trip-panel')?.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
      }
    } else if (action === 'reload-page') {
      location.reload();
    } else if (action === 'join-room') {
      joinRoom($('#join').elements.code.value);
    } else if (action === 'zoom-review') {
      openReviewModal(Number(button.dataset.index));
    } else if (action === 'ready') {
      send({ type: 'ready', ready: !state.players.find(p => p.id === state.you).ready });
    } else if (action === 'calculation-failed') {
      send({ type: 'calculation-failed' });
    } else if (action === 'retry-load') {
      roomLoadKey = null;
      roomLoadError = '';
      renderState();
    } else if (action === 'retry-reveal') {
      assets.failed.clear();
      reviewFailed.clear();
      renderState();
    } else if (action === 'start') {
      const me = state.players.find(p => p.id === state.you);
      if (me && !me.ready) send({ type: 'ready', ready: true });
      send({ type: 'start' });
    } else if (action === 'force-next' || action === 'retry') {
      send({ type: action, questionId: state.question?.id });
    } else if (action === 'next' || action === 'skip-question') {
      send({ type: action, questionId: state.question.id });
    } else if (action === 'replay') {
      if (!state) {
        await startShapes();
      } else if (isBlitz()) {
        await startBlitz(state.settings);
      } else if (state.local) {
        settings = fixSelection({ ...state.settings }, 'single');
        await runLocal();
      } else {
        send({ type: 'replay' });
      }
    } else if (action === 'submit') {
      haptic('submit');
      flushDraft(true);
    } else if (action === 'clear') {
      if (state?.local && state.phase === 'error') solo.redraw();
      map.clear();
    } else if (action === 'undo') {
      map.undo();
    } else if (['draw', 'move'].includes(action)) {
      map.mode = action;
      renderState();
    } else if (action === 'zoom-in') {
      map.zoomBy(1.4);
    } else if (action === 'zoom-out') {
      map.zoomBy(1 / 1.4);
    } else if (action === 'home-map') {
      if (map.reveal?.targetPoint || map.reveal?.tap) {
        revealView();
      } else {
        map.fit(state.question.extent, true);
      }
    } else if (action === 'compare') {
      const target = button.dataset.player || null;
      focus = target && focus === target ? null : target;
      renderState();
    } else if (action === 'kick') {
      const target = state.players.find(p => p.id === button.dataset.player);
      if (target && confirm(removePrompt(target, state.players))) {
        send({ type: 'kick', playerId: target.id });
      }
    } else if (action === 'leave' || action === 'home') {
      const ask = leavePrompt(state);
      if (ask && !confirm(ask)) return;
      if (state?.mode === 'multi') {
        socket.removePending();
        socket.command({ type: 'leave' }).catch(() => {});
      }
      leaveHome();
    } else if (action === 'copy-invite') {
      const url = new URL(inviteUrl(state.code));
      try {
        await navigator.clipboard.writeText(url.href);
        button.textContent = '已複製';
        setTimeout(() => { if (button.isConnected) button.textContent = '複製邀請連結'; }, 2000);
        $('#invite-status').textContent = '邀請連結已複製';
      }
      catch {
        $('#manual-invite').hidden = false;
        const field = $('#invite-url');
        field.value = url.href;
        field.focus();
        field.select();
      }
    } else if (action === 'share') {
      await openPicture();
    } else if (action === 'picture-look') {
      await openPicture({ ...shownPicture, look: button.dataset.look });
    } else if (action === 'picture-kind') {
      await openPicture({ ...shownPicture, kind: button.dataset.kind });
    } else if (action === 'picture-copy') {
      await copyPicture(button);
    } else if (action === 'picture-share') {
      await navigator.share({ files: [picture.file] }).catch(error => {
        if (error.name !== 'AbortError') offerSharing(false);
      });
    } else if (action === 'picture-close') {
      $('#picture-dialog').close();
    } else if (action === 'rename') {
      openRename();
    } else if (action === 'rename-close') {
      $('#rename-dialog').close();
    }
  } catch (error) { message(error.message); }
});

// 看形狀猜地名: the screen before stays up, held still, until the outlines are here.
async function startShapes() {
  const main = $('main');
  if (main.inert) return;
  shapes ||= new ShapePage(defaultData, {
    outline: key => localAssets.outline(key),
    onAnswer(tier) {
      sound.play(stampSound(tier));
      haptic('stamp');
    },
    onDone: () => fade(showShapeResults)
  });
  main.inert = true;
  try {
    const rounds = await shapes.prepare();
    fade(() => {
      show('shapes');
      shapes.begin(rounds);
    });
  } catch (error) {
    console.warn('Outlines unavailable', error);
    message('地圖載入失敗，請重試');
  } finally {
    main.inert = false;
  }
}

function showShapeResults() {
  sound.play('finish');
  show('results');
  $('#results').innerHTML = shapes.resultsHTML();
  tiltStamps();
  renderSender();
  shapes.drawCards();
}

// The lightning round is a trip of its own: it leaves the itinerary in the form alone.
async function startBlitz(trip) {
  const wanted = { ...defaultSettings, ...trip };
  await runLocal(selectQuestions(defaultData, wanted, Math.random, 'single', recentQuestions(wanted.challenge)));
}

// A daily plan brings its own settings and questions and leaves the itinerary in the form alone.
async function runLocal(plan = null) {
  const generation = ++bootstrapGeneration;
  bootstrappingLocal = true;
  mode = 'single';
  localPlan = plan;
  bootstrapEngine?.close();
  solo?.stop();
  solo = null;
  if (socket) {
    socket.intentional = true;
    socket.close();
    socket = null;
  }
  persistSession(null);
  session = null;
  clearTimeout(draftTimer);
  clearTimeout(vectorTimer);
  vectorController?.abort();
  vectorView = null;
  vectorViewport = null;
  resetReviews();
  resetAssets();
  state = null;
  $('#clue-status').textContent = '';
  bootstrapRetry = () => runLocal(plan);
  // The map is usually there already: the screen before stays up, held still, and the waiting one comes only when there is a wait.
  $('main').inert = true;
  const settle = () => {
    clearTimeout(late);
    $('main').inert = false;
  };
  const late = setTimeout(() => {
    if (generation === bootstrapGeneration) {
      settle();
      show('lobby');
    }
  }, 350);
  $('#lobby').setAttribute('aria-label', '準備單人挑戰');
  const outline = islandPath(defaultData.land, defaultData.bounds, 70, 126, 400);
  $('#lobby').innerHTML =
    `<div class="card island-loader"><svg viewBox="0 0 70 126" aria-hidden="true"><path class="trace-base" d="${outline}"/><path class="trace" pathLength="1" d="${outline}"/></svg><div><h1>準備出發</h1><p id="startup-status" role="status"></p><button data-action="back-home">返回設定</button></div></div>`;
  let clueFailure = false;
  const current = () => generation === bootstrapGeneration && bootstrappingLocal;
  // The outline traces itself as the scoring engine and each map layer finish loading.
  const planned = plan?.settings || settings;
  const finished = new Set();
  const stages = 1 + (planned.challenge === 'landmark' || isTap(planned) || outlinesCounty(planned)
    ? 1
    : 0) + (planned.difficulty === 'easy' ? 2 : 0);
  const progress = (name, done) => {
    if (!current()) return;
    if (done) finished.add(name);
    $('#lobby .trace')?.style.setProperty('--remaining', String(Math.max(0, .92 * (1 - finished.size / stages))));
    $('#startup-status').textContent = '載入地圖中…';
  };
  progress();
  try {
    data = defaultData;
    if (map.data !== data) {
      map.baseKey = null;
      map.baseContentKey = null;
      map.vectorPaths = null;
    }
    map.data = data;
    const selected = plan
      ? { settings: plan.settings, questions: plan.questions }
      : selectQuestions(data, settings, Math.random, 'single', recentQuestions(settings.challenge));
    const s = selected.settings;
    if (!plan) settings = { ...s };
    // Survival and the lightning round remember only the questions actually played, when the game ends.
    if (![SURVIVAL, BLITZ].includes(s.count)) rememberQuestions(s.challenge, selected.questions);
    const engine = bootstrapEngine = new SoloEngine(
      staticManifest,
      data,
      selected.questions,
      s.challenge === 'landmark'
        ? landmarkRulesForSettings(s, data.regions.find(r => r.id === s.county)?.areaM2)
        : undefined,
      tapRulesForSettings(s, data.regions, data.bounds),
      { ahead: 5 }
    );
    await Promise.all([
      engine.ready().then(() => progress('計分引擎', true)),
      prepareClues(s, current, progress).catch(error => {
        clueFailure = ['地形', '道路與河川'].includes(error.clueStage);
        throw error;
      })
    ]);
    if (generation !== bootstrapGeneration) {
      engine.close();
      return;
    }
    const record = createSoloRecord(s, selected.questions, nickname);
    if (plan?.date) record.daily = { date: plan.date, number: plan.number };
    // Taken up for good once the game starts; until then a failed download leaves the offer on the home screen.
    if (plan?.rival) {
      record.rival = plan.rival;
      if (arrivedChallenge() === plan.hash) dropChallenge();
    }
    settle();
    bootstrapEngine = null;
    bootstrappingLocal = false;
    roomLoadReady = true;
    roomLoadError = '';
    roomLoadKey = null;
    clockOffset = 0;
    lastQuestion = null;
    lastPhase = null;
    solo = new SoloGame(record, {
      data, engine, onChange(value) {
        if (!solo?.active) return;
        state = value;
        $('#connection').textContent = '';
        renderState();
      }, onMessage: message
    });
    solo.publish();
  } catch (error) {
    if (generation !== bootstrapGeneration) return;
    settle();
    show('lobby');
    bootstrappingLocal = false;
    bootstrapEngine?.close();
    bootstrapEngine = null;
    vectorController?.abort();
    vectorView = null;
    $('#lobby').innerHTML =
      `<div class="card"><h1>載入失敗</h1><p role="alert">${esc(error.message)}</p><div class="row"><button class="primary" data-action="retry-local-load">重試</button>${clueFailure && !plan
        ? '<button data-action="use-hard">改用高手模式</button>'
        : ''}<button data-action="back-home">返回首頁</button></div></div>`;
    focusHeading('#lobby h1');
  }
}

// Closing the tutorial (finished, skipped, Esc or the back gesture) also covers the touch hint, and restarts the clock it held
// up. It runs before the dialog closes: the dialog's own close event arrives a task later, after a quick next key press.
function closeTutorial() {
  const dialog = $('#coach-dialog');
  if (!dialog.open) return;
  if (coachAuto && state?.local) solo?.restartClock();
  coachAuto = false;
  dialog.close();
}

$('#coach-dialog').addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    e.preventDefault();
    closeTutorial();
  }
});
$('#coach-dialog').addEventListener('cancel', e => {
  e.preventDefault();
  closeTutorial();
});
document.addEventListener('visibilitychange', () => { if (document.hidden && state?.local) flushDraft(); });
// Shortcuts press the visible button, so every rule about when an action is allowed stays in one place.
document.addEventListener('keydown', e => {
  if (e.defaultPrevented ||
    e.altKey ||
    document.querySelector('dialog[open]') ||
    e.target.closest?.('input, select, textarea, [contenteditable="true"]')) {
    return;
  }
  // The same action can exist on several screens (home and play both have a help button): use the one on screen.
  const press = selector => {
    const el = [...document.querySelectorAll(selector)].find(b =>
      !b.disabled && !b.closest('[hidden]') && b.getClientRects().length);
    if (!el) return false;
    e.preventDefault();
    el.click();
    return true;
  };
  const hostNext = () => state?.phase === 'reveal-scores' && press('#force');
  if (e.key === '?') {
    press('[data-action="help"]');
    return;
  }
  if (document.body.dataset.screen === 'shapes') {
    if (/^[1-4]$/.test(e.key)) {
      press(`#shapes .shape-choice:nth-child(${e.key})`);
    } else if (['Enter', ' ', 'n', 'N'].includes(e.key) && !e.target.closest?.('button')) {
      press('#shapes .shape-next');
    }
    return;
  }
  if (document.body.dataset.screen !== 'play' || !map) return;
  if (e.ctrlKey || e.metaKey) {
    if (e.key.toLowerCase() === 'z') press('#undo');
    return;
  }
  if (e.key === 'Enter') {
    if (!e.target.closest?.('button, a, summary')) press('#submit') || press('#next') || hostNext();
  } else if (e.key === 's' || e.key === 'S') {
    press('#skip-question');
  } else if (e.key === 'r' || e.key === 'R') {
    press('#clear');
  } else if (e.key === 'n' || e.key === 'N') {
    press('#next') || hostNext();
  } else if (e.key === '+' || e.key === '=') {
    e.preventDefault();
    map.zoomBy(1.4);
  } else if (e.key === '-' || e.key === '_') {
    e.preventDefault();
    map.zoomBy(1 / 1.4);
  } else if (e.key === '0') {
    press('[data-action="home-map"]');
  }
});

// Shows the message as it will look once pasted.
async function copyScore(text, button) {
  if (await copyText(text, button, $('#share-fallback'), '')) {
    $('#share-fallback').innerHTML = `<p class="copied-note">${esc(text)}</p>`;
  }
}

async function copyResult(button) {
  if (!state) {
    await copyScore(shapes.shareText(externalUrl(`${location.origin}/`)), button);
    return;
  }
  if (state.daily && dailyRun) {
    await copyScore(
      dailyShareText(dailyRun, dailyStreak(undefined, dailyRun.date).streak, externalUrl(`${location.origin}/`)),
      button
    );
    return;
  }
  const single = state.mode === 'single';
  const landmark = state.settings.challenge === 'landmark';
  const tap = isTap(state.settings);
  const challenge = scoreKind(state.settings);
  const me = state.standings.find(p => p.id === state.you);
  const results = single ? state.history.map(q => q.results[state.you]) : me?.perQuestion || [];
  const average = me ? `${inPoints(challenge) ? '平均得分' : '平均吻合度'} ${scoreText(me.score, challenge, !single)}` : '';
  const done = single ? outcome(state.settings, results) : null;
  const led = done && done.measure !== 'score' ? `${outcomeLine(done)} · ` : '';
  const summary = single
    ? `${led}${average}${landmark || tap
      ? ` · ${(tap
        ? tapSummary(state.history, state.you, challenge)
        : landmarkSummary(state.history, state.you)).replace(/^🎯\s*/, '')}`
      : ''}`
    : `${me?.rank == null
      ? '本局無有效名次'
      : `第 ${me.rank} 名／${state.standings.length} 人 · ${me.points} 點`}${average ? ` · ${average}` : ''}`;
  const blitz = isBlitz();
  const text = shareText({
    heading: `圈出台灣｜${blitz ? BLITZ_TITLE : challengeScope(data, state.settings)}${state.settings.difficulty === 'hard' ? '・高手模式' : ''}`,
    results,
    challenge,
    summary: blitz ? outcomeLine(done) : summary,
    url: externalUrl(`${location.origin}/`)
  });
  await copyScore(text, button);
}

try {
  const response = await fetch('/assets/current.json');
  if (!response.ok) throw new Error('地圖載入失敗，請重試');
  staticManifest = await response.json();
  localAssets = new SoloAssets(staticManifest, { night: () => INK.theme === 'night', onTileEvicted: releaseNightTile });
  data = defaultData = await localAssets.catalog();
  startFootprints(defaultData.regions);
  try {
    const response = await fetch('/environment.json');
    if (!response.ok) throw new Error();
    environment = await response.json();
    if (!['local', 'coming', 'available', 'unavailable'].includes(environment.multiplayer) ||
      (environment.multiplayer === 'available' && !/^https?:$/.test(new URL(environment.url).protocol))) {
      throw new Error();
    }
  } catch { environment = { multiplayer: 'unavailable', url: null }; }
  map = new GameMap($('#map'), data, {
    onMessage: message, onFeedback: haptic, insets: mapInsets, onTravel: queueViewportClues, onViewChange() {
      queueViewportClues();
      updateScaleBar();
    }, onChange(points, immediate) {
      syncStrokeButtons();
      if (isTap(state?.settings)) {
        if (state.phase === 'answering') {
          $('.target-kicker').textContent = tapKicker(points);
          if (points.length && $('#error').classList.contains('is-info')) clearMessage();
        }
      } else if (state?.settings?.challenge === 'landmark' && state.phase === 'answering') {
        $('.target-kicker').textContent = landmarkKicker(points);
        renderEstimate(points);
      }

      if (immediate && isBlitz() && points.length) {
        flushDraft(true);
      } else if (immediate || state?.mode === 'multi') {
        flushDraft();
      } else if (!draftTimer) {
        draftTimer = setTimeout(() => flushDraft(), 160);
      }
    }
  });
  if (settings.challenge === 'village') {
    await needVillages().catch(() => { settings.challenge = 'county'; });
  }
  for (const button of $('#mode-tabs').querySelectorAll('button')) button.disabled = false;
  $('#connection').textContent = '';
  renderHome();
  setInterval(updateClock, 100);
  let stored;
  try { stored = sessionStorage.getItem('circle-session'); } catch {}
  const invite = new URLSearchParams(location.search).get('room');
  const saved = savedSession(stored, invite);
  if (stored && !saved) persistSession(null);
  // A challenge opened in a tab that already shows the game only changes the part after #.
  addEventListener('hashchange', () => {
    const { hash } = location;
    if (!hash.startsWith('#c=')) return;
    history.replaceState(null, '', location.pathname + location.search);
    keepChallenge(hash);
    if (document.body.dataset.screen === 'home') renderHome();
    receiveChallenge();
  });
  if (saved && environment.multiplayer === 'local') {
    session = saved;
    connect({ type: 'resume', code: session.code, token: session.token });
  } else if (invite) {
    if (stored) persistSession(null);
    session = null;
    mode = 'multi';
    homeEntry = 'join';
    joinCode = invite;
    renderHome();
    focusHeading('#home-form h1');
  } else {
    await receiveChallenge();
  }
} catch (error) {
  console.error('Game loading failed', error);
  show('home');
  const detail = error instanceof TypeError || error instanceof SyntaxError ? '請檢查網路並重試' : error.message;
  $('#home-form').innerHTML =
    `<div class="card"><h1>地圖載入失敗</h1><p role="alert">${esc(detail)}</p><button data-action="reload-page">重試</button></div>`;
}
