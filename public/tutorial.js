// First-game tutorial: three short cards over the map (draw, zoom, send). Shown once per device, before a first game's
// first question; the help dialog can replay it. The pictures are inline SVG coloured from the live map palette.

import { localStore } from './storage.js';

// Circling and tapping are taught separately, so whichever a new player tries second is still explained.
export const TUTORIAL_KEY = 'circle-tutorial', TAP_TUTORIAL_KEY = 'circle-tutorial-tap';
// Players who already played on this device (an earlier release, or another tab) skip it.
const PLAYED_KEYS = ['circle-recent', 'circle-touch-hint', 'circle-daily'];

export function shouldShowTutorial(storage = localStore(), key = TUTORIAL_KEY) {
  try { return !storage.getItem(key) && !PLAYED_KEYS.some(key => storage.getItem(key)); } catch { return true; }
}

export function markTutorialSeen(storage = localStore(), key = TUTORIAL_KEY) {
  try { storage.setItem(key, '1'); } catch { /* Shown again next time when storage is blocked. */ }
}

const BLOB =
  'M60 30 C78 18 104 22 118 34 C134 47 150 52 146 72 C142 92 118 100 98 96 C80 93 66 102 54 88 C42 74 44 42 60 30Z';
const LOOP =
  'M58 22 C84 8 116 14 132 30 C150 46 162 60 154 80 C146 102 116 110 94 104 C74 100 56 108 44 92 C30 74 34 36 58 22';
const PIN = 'M100 44 c-7 0 -12 5 -12 12 c0 9 12 20 12 20 s12 -11 12 -20 c0 -7 -5 -12 -12 -12Z';

// ink is the live map palette (theme.js INK); motion is false when the player asked for reduced motion.
function art(kind, { ink, landmark, touch, motion, tap }) {
  const land = `<path d="${BLOB}" fill="${ink.land}" stroke="${ink.coast}" stroke-width="1.5"/>`;
  const pin = `<path d="${PIN}" fill="${ink.pin}"/><circle cx="100" cy="56" r="4" fill="${ink.land}"/>`;
  // Tap games: the pin drops onto the place, or onto the region it lights up.
  const player = (x, y, size = 1) =>
    `<g transform="translate(${x} ${y}) scale(${size})"><path d="M0 0 c-4 -6 -11 -12 -11 -20 a11 11 0 0 1 22 0 c0 8 -7 14 -11 20Z" fill="${ink.mine}" stroke="${ink.halo}" stroke-width="2"/><circle cx="0" cy="-20" r="3.5" fill="${ink.halo}"/></g>`;
  if (tap && kind === 'draw') {
    const fall = motion
      ? '<animateTransform attributeName="transform" type="translate" values="0 -34;0 0;0 0;0 -34" keyTimes="0;.25;.9;1" dur="2.4s" repeatCount="indefinite"/><animate attributeName="opacity" values="0;1;1;0" keyTimes="0;.2;.9;1" dur="2.4s" repeatCount="indefinite"/>'
      : '';
    const split = `<path d="M96 22 C92 46 104 66 98 96" fill="none" stroke="${ink.coast}" stroke-width="1.2"/>`;
    return `${land}${landmark
      ? ''
      : `<path d="M96 21 C92 46 104 66 98 96 C118 100 142 92 146 72 C150 52 134 47 118 34 C112 29 104 24 96 21Z" fill="${ink.mine}" fill-opacity=".32"/>${split}`}<g>${fall}${player(122, 70)}</g>`;
  }
  if (tap && kind === 'score') {
    const far = player(60, 92, .8);
    const line = `<path d="M60 92L128 62" stroke="${ink.gap}" stroke-width="1.8" stroke-dasharray="5 4"/>`;
    if (landmark) {
      return `${land}${line}<g transform="translate(28 -14)"><path d="${PIN}" fill="${ink.answer}" stroke="${ink.answerRim}" stroke-width="1.4"/><circle cx="100" cy="56" r="4" fill="${ink.land}"/></g>${far}<text x="194" y="118" font-size="11" font-weight="700" text-anchor="end" fill="${ink.ink}">越近分數越高</text>`;
    }
    return `${land}<path d="M96 21 C92 46 104 66 98 96 C118 100 142 92 146 72 C150 52 134 47 118 34 C112 29 104 24 96 21Z" fill="${ink.hit}" stroke="${ink.answerLine}" stroke-width="1.8"/>${player(122, 74)}<text x="194" y="118" font-size="11" font-weight="700" text-anchor="end" fill="${ink.ink}">點對 100 分</text>`;
  }
  if (kind === 'draw') {
    const loop = landmark
      ? 'M100 28 C124 28 132 46 130 60 C128 78 114 88 100 88 C84 88 70 78 70 60 C70 42 80 28 100 28'
      : LOOP;
    const draw = motion
      ? `<animate attributeName="stroke-dashoffset" values="1;0;0" keyTimes="0;.7;1" dur="2.6s" repeatCount="indefinite"/>`
      : '';
    const dot = !motion
      ? ''
      : `<circle r="${touch ? 7 : 4}" fill="${ink.stroke}" fill-opacity="${touch ? .28 : .9}"><animateMotion path="${loop}" keyPoints="0;1;1" keyTimes="0;.7;1" calcMode="linear" dur="2.6s" repeatCount="indefinite"/></circle>`;
    return `${land}${landmark ? pin : ''}<path d="${loop}" pathLength="1" stroke-dasharray="1" stroke-dashoffset="${motion
      ? 1
      : 0}" fill="none" stroke="${ink.stroke}" stroke-width="3" stroke-linecap="round">${draw}</path>${dot}`;
  }
  if (kind === 'zoom') {
    // The middle group scales the picture around its centre.
    const grow = motion
      ? '<animateTransform attributeName="transform" type="scale" values="1;1.45;1.45;1" keyTimes="0;.45;.8;1" dur="2.8s" repeatCount="indefinite"/>'
      : '';
    const scaled = `<g transform="translate(100 62)"><g>${grow}<g transform="translate(-100 -62)">${land}${landmark
      ? pin
      : ''}</g></g></g>`;
    const spread = (axis, from, to) =>
      `<animate attributeName="${axis}" values="${from};${to};${to};${from}" keyTimes="0;.45;.8;1" dur="2.8s" repeatCount="indefinite"/>`;
    const fingers = touch
      ? [-1, 1].map(d =>
        `<circle cx="${100 + d * 18}" cy="${62 + d * 14}" r="8" fill="${ink.stroke}" fill-opacity=".3">${motion
          ? spread('cx', 100 + d * 18, 100 + d * 42) + spread('cy', 62 + d * 14, 62 + d * 34)
          : ''}</circle>`).join('')
      : `<g fill="none" stroke="${ink.muted}" stroke-width="1.6"><rect x="178" y="30" width="18" height="28" rx="9"/><path d="M187 36v6"/></g><text x="187" y="74" text-anchor="middle" font-size="11" fill="${ink.muted}">滾輪</text>`;
    return scaled + fingers;
  }
  // Scoring: a region shows hit, extra and missed area in the reveal colours (solid line the player, dashed the answer); a landmark shows that a smaller circle around the pin scores more.
  if (landmark) {
    return `${land}${pin}<circle cx="100" cy="58" r="44" fill="none" stroke="${ink.stroke}" stroke-width="2" stroke-dasharray="5 4" stroke-opacity=".55"/><circle cx="100" cy="58" r="24" fill="none" stroke="${ink.stroke}" stroke-width="3"/>`
      + `<text x="6" y="20" font-size="11" fill="${ink.muted}">大圈・分數低</text><text x="194" y="118" font-size="11" font-weight="700" text-anchor="end" fill="${ink.ink}">小圈・分數高</text>`;
  }
  return `<defs><clipPath id="coach-answer"><circle cx="122" cy="62" r="36"/></clipPath></defs>`
    + `<circle cx="78" cy="62" r="36" fill="${ink.extra}"/><circle cx="122" cy="62" r="36" fill="${ink.miss}"/>`
    + `<circle cx="78" cy="62" r="36" fill="${ink.hit}" clip-path="url(#coach-answer)"/>`
    + `<circle cx="122" cy="62" r="36" fill="none" stroke="${ink.target}" stroke-width="2" stroke-dasharray="5 4"/><circle cx="78" cy="62" r="36" fill="none" stroke="${ink.stroke}" stroke-width="2.5"/>`
    + `<g font-size="12" text-anchor="middle" fill="${ink.ink}"><text x="62" y="66">多圈</text><text x="100" y="66" font-weight="700">圈對</text><text x="138" y="66">漏圈</text></g>`;
}

// The help dialog: a few lines picked for the game and the device in hand. Play teaches the rest.
export function helpRows({ kind, tap, multi, touch, night }) {
  const landmark = kind === 'landmark';
  return [
    ['作答', tap ? '點一下地圖，再按「就是這裡」' : `${landmark ? '把景點圈進去' : '圈出範圍'}，再按「寄出」`],
    ['移動', touch ? tap ? '單指拖曳，雙指縮放，點兩下放大' : '雙指移動與縮放，點兩下放大' : `${tap ? '' : '右鍵'}拖曳移動，滾輪縮放`],
    ...(touch && !tap ? [['圈不準', '切到「描點」，一下一下點出邊界']] : []),
    ['計分', { tap: '點對 100 分，點錯 0 分', pin: '離正確位置越近越高分', landmark: '圈到才有分，圈越小越高分' }[kind] || '和正確邊界越吻合越高分'],
    [
      '顏色',
      tap
        ? `${multi ? '' : '紅色是你，'}金色是答案`
        : landmark ? `${night ? '金色' : '紅色'}圖針是答案` : `金色圈對、${night ? '青色' : '綠色'}多圈、${night ? '珊瑚色' : '紅色'}漏圈`
    ],
    ...(multi ? [['名次', `分數越高點數越多${tap ? '，同分比誰先送出' : ''}`]] : [])
  ];
}

// The numbers behind the score, folded away for whoever wants them.
export function helpNotes({ kind, tap, multi, speedBonus }) {
  const unit = tap || kind === 'landmark' ? '分' : '%';
  return [
    {
      tap: '點錯會寫出你點到哪裡、差幾公里',
      pin: '1 km 內 100 分，10 km 約 73 分，20 km 約 50 分',
      landmark: '圈選約 3 km² 以內 100 分，圈到至少 10 分'
    }[kind] ||
    '吻合度是圈對的面積 ÷ 兩塊合起來的面積',
    ...(multi
      ? [
        `名次最高 8 點，75${unit} 起加 1 點，90${unit} 起加 2 點`,
        ...(speedBonus ? [`快手加成：50${unit} 以上、最早送出的人再加 1 點`] : []),
        '時間到沒送出，這題 0 分',
        '房主離開，房間就關閉'
      ]
      : ['跳過 0 分；生存模式失誤 3 次結束', '今日五題只記每天第一次的成績'])
  ];
}

// touch: a phone or tablet; tap: answers are one pin instead of a circle, and near says that place games go by distance.
// One line a card: the picture shows the rest.
export function tutorialSteps({ touch = false, landmark = false, tap = false, near = landmark, ink, motion = true }) {
  const picture = kind =>
    `<svg viewBox="0 0 200 124" aria-hidden="true" focusable="false">${art(kind, {
      ink,
      landmark: tap ? near : landmark,
      touch,
      motion,
      tap
    })}</svg>`;
  if (tap) {
    return [
      { title: '點一下地圖', art: picture('draw'), body: '看到地名，點它的位置' },
      { title: touch ? '看不清楚就放大' : '移動與縮放', art: picture('zoom'), body: touch ? '單指拖曳，雙指縮放' : '拖曳移動，滾輪縮放' },
      { title: '按「就是這裡」', art: picture('score'), body: '金色是答案' }
    ];
  }
  return [
    { title: landmark ? '把景點圈起來' : '把題目圈起來', art: picture('draw'), body: touch ? '用手指圈一圈，放開就好' : '按住左鍵圈一圈，放開就好' },
    { title: touch ? '先放大，再圈' : '移動與縮放', art: picture('zoom'), body: touch ? '雙指縮放；圈不準就切到「描點」' : '右鍵拖曳移動，滾輪縮放' },
    { title: '寄出，蓋郵戳', art: picture('score'), body: landmark ? '圈到才有分，圈越小越高分' : '圈得越剛好，分數越高' }
  ];
}
