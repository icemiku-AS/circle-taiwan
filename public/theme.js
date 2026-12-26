// Canvas colours for the two themes; keep them in step with the custom properties at the top of style.css.
// Day is the passport theme (kraft paper, passport green). Night is 夜光島: a dark sea, a glowing teal coast, coral circles and lamp-gold pins.
export const DAY = Object.freeze({
  theme: 'day',
  sea: '#e8dabb',
  seaGlow: null,
  land: '#fbf7ee',
  landTint: '#e7eee1',
  coast: '#34503f',
  grid: '#c8b38b4d',
  landShadow: '#34503f24',
  landGlow: null,
  veil: '#e8dabb99',
  shallow: '#8fbfc4',
  seaInk: '#8a7a55a6',
  countyLine: '#98a89d',
  internalEasy: '#4f6f5e',
  internalHard: '#98a89d',
  scopeEasy: '#4a6b5a',
  scopeHard: '#6f8b7b',
  water: '#9BCADB',
  river: '#79ADC5',
  roadMajor: '#B59D78',
  roadMinor: '#C5B799',
  clueAlpha: 1,
  reliefWash: .28,
  stroke: '#34503f',
  glow: false,
  target: '#c23a2e',
  targetUnder: '#ffffffcc',
  pin: '#c23a2e',
  pinRim: '#fffaf0',
  pinGlow: null,
  mine: '#c23a2e',
  answer: '#dc9a1e',
  answerRim: '#6d4708',
  answerLine: '#8a5c0c',
  gap: '#9e2a20',
  halo: '#fffaf0',
  hit: '#dfa233d9',
  extra: '#4a6b5a40',
  miss: '#c23a2e38',
  neutral: '#d9cfbd',
  targetWash: '#c23a2e1f',
  label: '#fcf8eff2',
  ink: '#2a2620',
  muted: '#6e6455',
  paper: '#f3ead7',
  card: '#fcf8ef',
  rule: '#dfd2b8',
  accent: '#4a6b5a',
  red: '#c23a2e'
});
export const NIGHT = Object.freeze({
  ...DAY,
  theme: 'night',
  sea: '#041018',
  seaGlow: '#0c2e3c',
  land: '#10333a',
  landTint: '#10333a',
  coast: '#2fd2b0',
  grid: '#2fd2b012',
  landShadow: '#00000000',
  landGlow: '#2fd2b066',
  veil: '#041018a6',
  shallow: null,
  seaInk: '#4fa59a80',
  countyLine: '#2e6a66',
  internalEasy: '#4a9a8f',
  internalHard: '#2e6a66',
  scopeEasy: '#2fd2b0',
  scopeHard: '#28a58d',
  clueAlpha: .8,
  reliefWash: 0,
  stroke: '#ff7a59',
  glow: true,
  target: '#ffd27a',
  targetUnder: '#041018cc',
  pin: '#ffd27a',
  pinRim: '#08202b',
  pinGlow: '#ffd27a',
  mine: '#ff7a59',
  answer: '#ffd27a',
  answerRim: '#08202b',
  answerLine: '#ffd27a',
  gap: '#ffd27a',
  halo: '#041018',
  hit: '#ffd27abf',
  extra: '#2fd2b02e',
  miss: '#ff7a5933',
  neutral: '#183840',
  targetWash: '#ffd27a1c',
  label: '#08202bf0',
  ink: '#e9f6f2',
  muted: '#8fb4ad',
  paper: '#071a26',
  card: '#0d2731',
  rule: '#1f4550',
  accent: '#2fd2b0',
  red: '#ff7a59'
});
export const THEMES = Object.freeze({ day: DAY, night: NIGHT });
export const THEME_KEY = 'circle-theme';
export const THEME_BAR = Object.freeze({ day: '#f3ead7', night: '#061722' });

// The live palette. Drawing code reads it at paint time, so switching themes only needs a repaint.
// theme-boot.js sets data-theme before the first paint; reading it here keeps the first canvas frame in step.
export const INK = { ...(globalThis.document?.documentElement?.dataset?.theme === 'night' ? NIGHT : DAY) };

export function applyInk(name) {
  Object.assign(INK, THEMES[name] || DAY);
  if (INK.theme !== 'night') {
    for (const source of [...nightTiles.keys()]) releaseNightTile(source);
    pendingTiles.length = 0;
  }
  return INK.theme;
}

// Room colours are picked for paper; on the night sea the darker ones (blue, purple, grey) vanish, so each gets a lit twin.
const NIGHT_PLAYERS = {
  '#D55E00': '#FF8A4C',
  '#0072B2': '#5AB8FF',
  '#CC79A7': '#F2A6D0',
  '#9A7300': '#E6B53C',
  '#5B3F8C': '#B49BF0',
  '#009E73': '#3FE3B2',
  '#B14444': '#FF7B7B',
  '#495057': '#C3CBD2'
};

export const tone = (color, theme = INK.theme) =>
  (theme === 'night' && typeof color === 'string' && NIGHT_PLAYERS[color.toUpperCase()]) || color;

// The terrain clue is a light hillshade baked into images. At night it is remapped to dark teal by brightness, which keeps the
// light-and-shadow contrast of the relief; nothing else about the clue changes. The overview copy is cached per image. Detail
// tile copies count against the tile cache's 96 MiB budget (SoloAssets.tileUsage) and are dropped with their tile, or all
// at once when the day theme returns.
const nightTerrain = new WeakMap(), nightTiles = new Map(), pendingTiles = [];
let terrainReady = null, converting = false, shade = null;

function recolour(source) {
  const canvas = document.createElement('canvas');
  canvas.width = source.width;
  canvas.height = source.height;
  const c = canvas.getContext('2d', { willReadFrequently: true });
  c.drawImage(source, 0, 0);
  const image = c.getImageData(0, 0, canvas.width, canvas.height);
  const pixels = new Uint32Array(image.data.buffer);
  if (!shade) {
    // One packed RGB per brightness sum (r+g+b, 0..765); pixels are little-endian RGBA.
    shade = new Uint32Array(766);
    for (let sum = 0; sum < 766; sum++) {
      const t = Math.max(0, Math.min(1, (sum / 3 - 150) / 90));
      shade[sum] = Math.round(4 + t * 24) | Math.round(18 + t * 58) << 8 | Math.round(24 + t * 60) << 16;
    }
  }
  for (let i = 0; i < pixels.length; i++) {
    const v = pixels[i], alpha = v >>> 24;
    if (alpha) pixels[i] = (shade[(v & 255) + (v >>> 8 & 255) + (v >>> 16 & 255)] | alpha << 24) >>> 0;
  }
  c.putImageData(image, 0, 0);
  return canvas;
}

// The overview is the fallback under every tile, so it is converted at once.
export function themedTerrain(source) {
  if (INK.theme !== 'night' || !source?.width || !globalThis.document) return source;
  if (!nightTerrain.has(source)) nightTerrain.set(source, recolour(source));
  return nightTerrain.get(source);
}

// Detail tiles are converted a few at a time between frames; until a tile is ready the map shows the overview there.
export function themedTile(source) {
  if (INK.theme !== 'night' || !source?.width || !globalThis.document) return source;
  const ready = nightTiles.get(source);
  if (ready) return ready;
  if (!pendingTiles.includes(source)) pendingTiles.push(source);
  if (!converting) {
    converting = true;
    setTimeout(convertTiles, 0);
  }
  return null;
}

function convertTiles() {
  const start = performance.now();
  while (pendingTiles.length && performance.now() - start < 8) {
    const source = pendingTiles.shift();
    if (source.width && INK.theme === 'night' && !nightTiles.has(source)) {
      nightTiles.set(source, recolour(source));
    }
  }
  if (pendingTiles.length) {
    setTimeout(convertTiles, 0);
    return;
  }
  converting = false;
  terrainReady?.();
}

export function releaseNightTile(source) {
  const copy = nightTiles.get(source);
  if (copy) {
    copy.width = copy.height = 0;
    nightTiles.delete(source);
  }
  const queued = pendingTiles.indexOf(source);
  if (queued >= 0) pendingTiles.splice(queued, 1);
}

// The map registers here to repaint once converted tiles are available.
export function onTerrainReady(listener) { terrainReady = listener; }
