// First-game tutorial: three short cards over the map (draw, zoom, send). Shown once per device, before a first game's
// first question; the help dialog can replay it. The pictures are inline SVG coloured from the live map palette.

import { localStore } from './storage.js';

export const TUTORIAL_KEY = 'circle-tutorial';
// Players who already played on this device (an earlier release, or another tab) skip it.
const PLAYED_KEYS = ['circle-recent', 'circle-touch-hint', 'circle-daily'];

export function shouldShowTutorial(storage = localStore()) {
  try { return !storage.getItem(TUTORIAL_KEY) && !PLAYED_KEYS.some(key => storage.getItem(key)); } catch { return true; }
}
export function markTutorialSeen(storage = localStore()) {
  try { storage.setItem(TUTORIAL_KEY, '1'); } catch { /* Shown again next time when storage is blocked. */ }
}

const BLOB = 'M60 30 C78 18 104 22 118 34 C134 47 150 52 146 72 C142 92 118 100 98 96 C80 93 66 102 54 88 C42 74 44 42 60 30Z';
const LOOP = 'M58 22 C84 8 116 14 132 30 C150 46 162 60 154 80 C146 102 116 110 94 104 C74 100 56 108 44 92 C30 74 34 36 58 22';
const PIN = 'M100 44 c-7 0 -12 5 -12 12 c0 9 12 20 12 20 s12 -11 12 -20 c0 -7 -5 -12 -12 -12Z';

// ink is the live map palette (theme.js INK); motion is false when the player asked for reduced motion.
function art(kind, { ink, landmark, touch, motion }) {
  const land = `<path d="${BLOB}" fill="${ink.land}" stroke="${ink.coast}" stroke-width="1.5"/>`;
  const pin = `<path d="${PIN}" fill="${ink.pin}"/><circle cx="100" cy="56" r="4" fill="${ink.land}"/>`;
  if (kind === 'draw') {
    const loop = landmark ? 'M100 28 C124 28 132 46 130 60 C128 78 114 88 100 88 C84 88 70 78 70 60 C70 42 80 28 100 28' : LOOP;
    const draw = motion ? `<animate attributeName="stroke-dashoffset" values="1;0;0" keyTimes="0;.7;1" dur="2.6s" repeatCount="indefinite"/>` : '';
    const dot = !motion ? '' : `<circle r="${touch ? 7 : 4}" fill="${ink.stroke}" fill-opacity="${touch ? .28 : .9}"><animateMotion path="${loop}" keyPoints="0;1;1" keyTimes="0;.7;1" calcMode="linear" dur="2.6s" repeatCount="indefinite"/></circle>`;
    return `${land}${landmark ? pin : ''}<path d="${loop}" pathLength="1" stroke-dasharray="1" stroke-dashoffset="${motion ? 1 : 0}" fill="none" stroke="${ink.stroke}" stroke-width="3" stroke-linecap="round">${draw}</path>${dot}`;
  }
  if (kind === 'zoom') {
    // The middle group scales the picture around its centre.
    const grow = motion ? '<animateTransform attributeName="transform" type="scale" values="1;1.45;1.45;1" keyTimes="0;.45;.8;1" dur="2.8s" repeatCount="indefinite"/>' : '';
    const scaled = `<g transform="translate(100 62)"><g>${grow}<g transform="translate(-100 -62)">${land}${landmark ? pin : ''}</g></g></g>`;
    const spread = (axis, from, to) => `<animate attributeName="${axis}" values="${from};${to};${to};${from}" keyTimes="0;.45;.8;1" dur="2.8s" repeatCount="indefinite"/>`;
    const fingers = touch ? [-1, 1].map(d => `<circle cx="${100 + d * 18}" cy="${62 + d * 14}" r="8" fill="${ink.stroke}" fill-opacity=".3">${motion ? spread('cx', 100 + d * 18, 100 + d * 42) + spread('cy', 62 + d * 14, 62 + d * 34) : ''}</circle>`).join('')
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

// touch: a phone or tablet; single: solo games are untimed, so the first card says there is no hurry;
// clues: terrain, rivers and roads are on the map (expert games strip them).
export function tutorialSteps({ touch = false, landmark = false, single = true, clues = true, ink, motion = true }) {
  const finger = touch ? '用單指按住拖曳' : '按住滑鼠左鍵拖曳';
  const picture = kind => `<svg viewBox="0 0 200 124" aria-hidden="true" focusable="false">${art(kind, { ink, landmark, touch, motion })}</svg>`;
  return [
    { title: landmark ? '把景點圈起來' : '把題目圈起來', art: picture('draw'),
      body: [`看上方的${landmark ? '景點' : '地名'}，${finger}，${landmark ? '把它的位置圈在裡面' : '沿著它的邊界繞一圈'}，放開就自動封閉。`, `再畫一次會取代原本的圈，「復原」可以回到上一次。${single ? '單人不限時，慢慢來。' : ''}`] },
    { title: touch ? '先放大，再圈' : '移動與縮放', art: picture('zoom'),
      body: touch ? ['雙指移動、縮放地圖，點兩下也能放大。放大後再圈，邊界比較準。', '手指圈不準時，可以切到下方的「點點」，一下一下點出邊界。']
        : ['滾輪縮放，右鍵拖曳移動地圖。地圖上的 ＋、−、⌂ 也能縮放或回到題目範圍。', clues ? '地圖上有地形、河川與道路可以對照，但沒有地名。' : '高手模式的地圖只留輪廓，全憑記憶。'] },
    { title: '寄出，蓋郵戳', art: picture('score'),
      body: landmark ? ['圈好按「寄出」，答案揭曉並蓋上郵戳。', '景點在圈裡就算命中，圈越小分數越高；沒圈到是 0 分。']
        : ['圈好按「寄出」，答案揭曉並蓋上郵戳。', '吻合度看「圈對」占全部的比例：多圈、漏圈都會扣分，圈得剛剛好才高分。'] }
  ];
}
