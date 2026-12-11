// Canvas colours for the two themes; keep them in step with the custom properties at the top of style.css.
// Day is the passport theme (kraft paper, passport green). Night is 夜光島: a dark sea, a glowing teal coast, coral circles and lamp-gold pins.
export const DAY = Object.freeze({
  theme: 'day',
  sea: '#e8dabb', seaGlow: null, land: '#fbf7ee', coast: '#34503f', grid: '#c8b38b66', landShadow: '#34503f24', landGlow: null,
  countyLine: '#98a89d', internalEasy: '#5b7867', internalHard: '#98a89d', scopeEasy: '#4a6b5a', scopeHard: '#6f8b7b',
  water: '#9BCADB', river: '#79ADC5', roadMajor: '#B59D78', roadMinor: '#C5B799', clueAlpha: 1,
  stroke: '#34503f', glow: false, target: '#c23a2e', targetUnder: '#ffffffcc', pin: '#c23a2e', pinRim: '#fffaf0', pinGlow: null, gap: '#9e2a20', halo: '#fffaf0',
  hit: '#c9a24a88', extra: '#4a6b5a40', miss: '#c23a2e38', neutral: '#d9cfbd', targetWash: '#c23a2e1f',
  label: '#fcf8eff2', ink: '#2a2620', muted: '#6e6455', paper: '#f3ead7', card: '#fcf8ef', rule: '#dfd2b8', accent: '#4a6b5a', red: '#c23a2e'
});
export const NIGHT = Object.freeze({
  ...DAY, theme: 'night',
  sea: '#041018', seaGlow: '#0c2e3c', land: '#10333a', coast: '#2fd2b0', grid: '#2fd2b014', landShadow: '#00000000', landGlow: '#2fd2b066',
  countyLine: '#2e6a66', internalEasy: '#4a9a8f', internalHard: '#2e6a66', scopeEasy: '#2fd2b0', scopeHard: '#28a58d', clueAlpha: .62,
  stroke: '#ff7a59', glow: true, target: '#ffd27a', targetUnder: '#041018cc', pin: '#ffd27a', pinRim: '#08202b', pinGlow: '#ffd27a', gap: '#ffd27a', halo: '#041018',
  hit: '#ffd27a55', extra: '#2fd2b02e', miss: '#ff7a5933', neutral: '#183840', targetWash: '#ffd27a1c',
  label: '#08202bf0', ink: '#e9f6f2', muted: '#8fb4ad', paper: '#071a26', card: '#0d2731', rule: '#1f4550', accent: '#2fd2b0', red: '#ff7a59'
});
export const THEMES = Object.freeze({ day: DAY, night: NIGHT });
export const THEME_KEY = 'circle-theme';
export const THEME_BAR = Object.freeze({ day: '#f3ead7', night: '#061722' });

// The live palette. Drawing code reads it at paint time, so switching themes only needs a repaint.
// theme-boot.js sets data-theme before the first paint; reading it here keeps the first canvas frame in step.
export const INK = { ...(globalThis.document?.documentElement?.dataset?.theme === 'night' ? NIGHT : DAY) };
export function applyInk(name) { Object.assign(INK, THEMES[name] || DAY); return INK.theme; }

// Room colours are picked for paper; on the night sea the darker ones (blue, purple, grey) vanish, so each gets a lit twin.
const NIGHT_PLAYERS = { '#D55E00': '#FF8A4C', '#0072B2': '#5AB8FF', '#CC79A7': '#F2A6D0', '#9A7300': '#E6B53C', '#5B3F8C': '#B49BF0', '#009E73': '#3FE3B2', '#B14444': '#FF7B7B', '#495057': '#C3CBD2' };
export const tone = color => (INK.theme === 'night' && typeof color === 'string' && NIGHT_PLAYERS[color.toUpperCase()]) || color;

// The terrain clue is a light hillshade baked into images. At night it is remapped to dark teal by brightness, which keeps the
// light-and-shadow contrast of the relief; nothing else about the clue changes. Results are cached per source image.
const nightTerrain = new WeakMap();
export function themedTerrain(source) {
  if (INK.theme !== 'night' || !source?.width || !globalThis.document) return source;
  let canvas = nightTerrain.get(source);
  if (canvas) return canvas;
  canvas = document.createElement('canvas'); canvas.width = source.width; canvas.height = source.height;
  const c = canvas.getContext('2d', { willReadFrequently: true }); c.drawImage(source, 0, 0);
  const image = c.getImageData(0, 0, canvas.width, canvas.height), d = image.data;
  for (let i = 0; i < d.length; i += 4) {
    if (!d[i + 3]) continue;
    const t = Math.max(0, Math.min(1, ((d[i] + d[i + 1] + d[i + 2]) / 3 - 150) / 90));
    d[i] = 4 + t * 24; d[i + 1] = 18 + t * 58; d[i + 2] = 24 + t * 60;
  }
  c.putImageData(image, 0, 0); nightTerrain.set(source, canvas);
  return canvas;
}
