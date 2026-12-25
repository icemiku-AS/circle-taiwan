import { drawClueTiles, intersects } from './clue-tiles.js';
import { INK, tone, themedTerrain, themedTile, onTerrainReady } from './theme.js';
import { regionAt } from '../shared/scoring.js';
import {
  closeUp, gapLabel, islandWidth, leanFrom, leanFromLine, mapText, paintIsland, paintNames, paintTowns,
  placeNames, showsIsland, townsShow
} from './closeup.js';
import { paintSeaMarks, paintShallows, shoreRings, waveSpots } from './sea.js';

// Touch gestures, in CSS pixels and milliseconds: a tap barely moves, a double tap lands twice in one spot,
// and a point stroke closes when the finger comes back to its first point.
const TAP_SLOP = 10;
const TAP_MS = 350;
const DOUBLE_TAP_MS = 320;
const DOUBLE_TAP_SLOP = 24;
const CLOSE_SLOP = 22;
const now = () => globalThis.performance?.now() ?? Date.now();
const clamp01 = n => Math.max(0, Math.min(1, n));
const calm = () => !globalThis.matchMedia || globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches;
// How the map travels: off at once, never fast, a long soft landing, like a weight on a damped spring.
const SPRING = 6;
const settle = t => 1 - (1 + SPRING * t) * Math.exp(-SPRING * t);
const spring = t => settle(t) / settle(1);
// The base map gets simpler with distance, so the question stays the thing you see. The whole-island view (over 200 m per
// pixel) keeps the relief, long rivers and large water only. Closer in, roads and streams join, faint at first and clearer
// with every step of zoom.
export const LONG_RIVER = 15000, LARGE_WATER = 4000;
// The cached base reaches past the land by this many pixels, for the shallow water; the sea's names need a wide map.
const SHORE = 48, WIDE_SEA = 700, AHEAD = 1.28;
export const lineFade = mpp => mpp > 200 ? .75 : Math.min(.85, .42 + .4 * Math.log(200 / mpp) / Math.log(200 / 35));

export function drawPath(context, geometry) {
  context.beginPath();
  for (const poly of geometry) {
    for (const ring of poly) {
      if (!ring.length) continue;
      context.moveTo(...ring[0]);
      for (let i = 1; i < ring.length; i++) context.lineTo(...ring[i]);
      context.closePath();
    }
  }
}

// The coastline and the borders are drawn again at every zoom step, so their paths are built once and kept with the geometry.
const shapes = new WeakMap();

function shape(geometry) {
  if (typeof Path2D === 'undefined') return null;
  if (!shapes.has(geometry)) {
    const path = new Path2D();
    path.beginPath = () => {};
    drawPath(path, geometry);
    shapes.set(geometry, path);
  }
  return shapes.get(geometry);
}

export function trace(c, geometry, action, ...rule) {
  const path = shape(geometry);
  if (path) {
    c[action](path, ...rule);
  } else {
    drawPath(c, geometry);
    c[action](...rule);
  }
}

// progress 0→1 drops the pin in, then draws the miss distance from the nearest point of the stroke to it.
// In tap games your own pin is red, so the answer comes in gold with a star. lean turns the pin about its point (closeup.js).
export function drawLandmarkTarget(c, point, detail, scale, progress = 1, ink = INK, tap = false, lean = 0) {
  if (!point) return;
  const px = 1 / scale;
  const drop = Math.min(1, progress / .55);
  const reach = Math.max(0, Math.min(1, (progress - .45) / .55));
  c.save();
  if (detail?.hit === false && detail.nearestPoint && reach > 0) {
    const from = detail.nearestPoint;
    const end = [from[0] + (point[0] - from[0]) * reach, from[1] + (point[1] - from[1]) * reach];
    c.beginPath();
    c.moveTo(...from);
    c.lineTo(...end);
    c.strokeStyle = ink.halo;
    c.lineWidth = 5 * px;
    c.stroke();
    c.strokeStyle = ink.gap;
    c.lineWidth = 2 * px;
    c.setLineDash([6 * px, 4 * px]);
    c.stroke();
    c.setLineDash([]);
  }
  // Falls from above with a small bounce, like a stamp landing.
  const lift = drop < 1 ? (1 - drop) ** 2 * 34 - Math.sin(drop * Math.PI) * 3 : 0;
  c.translate(...point);
  c.scale(px, px);
  c.rotate(lean);
  c.translate(0, lift);
  c.globalAlpha = Math.min(1, drop * 2.5);
  c.beginPath();
  c.moveTo(0, 0);
  c.bezierCurveTo(-4, 6, -11, 12, -11, 20);
  c.arc(0, 20, 11, Math.PI, 0, true);
  c.bezierCurveTo(11, 12, 4, 6, 0, 0);
  c.closePath();
  c.fillStyle = tap ? ink.answer : ink.pin;
  c.strokeStyle = tap ? ink.answerRim : ink.pinRim;
  c.lineWidth = tap ? 2 : 3;
  if (ink.pinGlow) {
    c.shadowColor = ink.pinGlow;
    c.shadowBlur = 18;
  }
  c.fill();
  c.shadowBlur = 0;
  c.stroke();
  c.beginPath();
  if (tap) {
    for (let i = 0; i < 10; i++) {
      const r = i % 2 ? 2.7 : 6.4;
      const a = Math.PI / 2 + i * Math.PI / 5;
      c.lineTo(Math.cos(a) * r, 20 + Math.sin(a) * r);
    }
  } else {
    c.arc(0, 20, 3.5, 0, Math.PI * 2);
  }
  c.fillStyle = tap && ink.theme === 'day' ? '#fffaf0' : ink.pinRim;
  c.fill();
  c.restore();
}

// A player's pin: the same teardrop as the answer, smaller, in the player's colour. Its tip marks the exact spot.
// landed 0→1 lets it fall the last bit, like the answer's.
export function drawPlayerPin(c, point, scale, color, rim, size = .86, landed = 1, lean = 0) {
  c.save();
  c.translate(...point);
  c.scale(size / scale, size / scale);
  c.rotate(lean);
  c.translate(0, (1 - landed) ** 2 * 20 - Math.sin(landed * Math.PI) * 2.5 * (landed > .6));
  c.beginPath();
  c.moveTo(0, 0);
  c.bezierCurveTo(-4, 6, -11, 12, -11, 20);
  c.arc(0, 20, 11, Math.PI, 0, true);
  c.bezierCurveTo(11, 12, 4, 6, 0, 0);
  c.closePath();
  c.fillStyle = color;
  c.strokeStyle = rim;
  c.lineWidth = 3;
  c.stroke();
  c.fill();
  c.beginPath();
  c.arc(0, 20, 3.5, 0, Math.PI * 2);
  c.fillStyle = rim;
  c.fill();
  c.restore();
}

export class GameMap {
  constructor(canvas, data, { onChange, onMessage, onViewChange, onTravel, onFeedback, insets }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.data = data;
    this.onChange = onChange;
    this.onMessage = onMessage;
    this.points = [];
    this.reveal = null;
    // Set by the page while an answer is shown, in canvas pixels: what lies on the map, and the corner left for the island.
    this.uiCovers = [];
    this.stampBox = null;
    this.islandSpot = null;
    // input: 'free' draws with a dragged finger, 'tap' places one point per tap, 'pin' answers with a single pin (tap games).
    // tapRegions are the shapes a tap game chooses between, tapDone the ones already answered (id → right or wrong).
    // insets() names the edges that controls cover.
    this.onFeedback = onFeedback;
    this.insets = insets;
    this.input = 'free';
    this.press = this.lastTap = null;
    this.tapRegions = null;
    this.tapDone = null;
    this.tapOutlined = false;
    onTerrainReady(() => {
      this.baseKey = this.baseContentKey = null;
      this.render();
    });
    // onTravel hears where the map is going as it sets off, so what belongs there can be on its way too.
    this.onViewChange = onViewChange;
    this.onTravel = onTravel;
    this.background = document.createElement('canvas');
    this.cluesVisible = false;
    this.clues = null;
    this.scopeOutline = this.internalBoundaries = null;
    // spotlight is the county in play: everything around it is veiled, from veilAt on.
    this.spotlight = null;
    this.veilAt = 0;
    this.extent = data.bounds;
    this.mode = 'draw';
    this.editable = false;
    this.pointers = new Map();
    this.view = null;
    this.cursor = [(data.bounds[0] + data.bounds[2]) / 2, (data.bounds[1] + data.bounds[3]) / 2];
    this.observer = new ResizeObserver(() => {
      this.resize();
      this.flush();
    });
    this.observer.observe(canvas);
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    canvas.addEventListener('wheel', e => {
      e.preventDefault();
      this.zoom(Math.exp(-e.deltaY * .0015), this.local(e));
    }, { passive: false });
    canvas.addEventListener('pointerdown', e => this.down(e));
    canvas.addEventListener('pointermove', e => this.move(e));
    canvas.addEventListener('pointerup', e => this.up(e));
    canvas.addEventListener('pointercancel', e => this.up(e));
    canvas.addEventListener('keydown', e => this.key(e));
    canvas.addEventListener('focus', () => this.render());
    canvas.addEventListener('blur', () => this.render());
  }

  local(e) {
    const b = this.canvas.getBoundingClientRect();
    return [e.clientX - b.left, e.clientY - b.top];
  }

  world([x, y]) {
    return [
      this.view.x + (x - this.width / 2) / this.view.scale,
      this.view.y - (y - this.height / 2) / this.view.scale
    ];
  }

  screen([x, y], view = this.view) {
    return [(x - view.x) * view.scale + this.width / 2, (view.y - y) * view.scale + this.height / 2];
  }

  // uncovered: without what lies under the result panel and the buttons.
  visibleBounds(view = this.view, uncovered = false) {
    const x = this.width / 2;
    const y = this.height / 2;
    const [top, right, bottom, left] = uncovered ? this.coveredEdges() : [0, 0, 0, 0];
    return [
      view.x - (x - left) / view.scale,
      view.y - (y - bottom) / view.scale,
      view.x + (x - right) / view.scale,
      view.y + (y - top) / view.scale
    ].map((n, i) => Math.max(this.data.playBounds[i % 2], Math.min(this.data.playBounds[i % 2 + 2], n)));
  }

  scaleFor(bounds) {
    return Math.min(this.width / (bounds[2] - bounds[0]), this.height / (bounds[3] - bounds[1])) * .88;
  }

  // still: the map stays where it is and shows more or less of itself; otherwise it keeps the same part in view.
  resize(still = false) {
    const b = this.canvas.getBoundingClientRect();
    if (b.width < 2 || b.height < 2) return;
    if (!this.suspended &&
      this.width === b.width &&
      this.height === b.height &&
      this.dpr === Math.min(devicePixelRatio || 1, 2)) {
      return;
    }
    this.suspended = false;
    const oldWidth = this.width;
    const oldHeight = this.height;
    this.width = b.width;
    this.height = b.height;
    this.dpr = Math.min(devicePixelRatio || 1, 2);
    if (this.glideTo?.spring && this.glideTo.into) this.glideTo.to = this.viewFor(this.glideTo.into);
    if (!this.view) {
      this.fit(this.extent);
    } else {
      const dx = this.extent[2] - this.extent[0], dy = this.extent[3] - this.extent[1];
      if (still && oldWidth) {
        this.view.x += (this.width - oldWidth) / 2 / this.view.scale;
        this.view.y -= (this.height - oldHeight) / 2 / this.view.scale;
      } else if (oldWidth && oldHeight) {
        this.view.scale *= Math.min(this.width / dx, this.height / dy) / Math.min(oldWidth / dx, oldHeight / dy);
      }
      this.render();
    }
  }

  suspend() {
    if (this.suspended) return;
    this.suspended = true;
    clearTimeout(this.settleTimer);
    this.interacting = false;
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = undefined;
    this.glideTo = this.story = null;
    this.resetGestures();
    this.reveal = null;
    this.canvas.width = this.canvas.height = this.background.width = this.background.height = 0;
    this.baseKey = this.baseContentKey = this.vectorPaths = null;
    this.revealPaths?.clear();
  }

  // The extent fills the part of the canvas no control covers, so on phones the bottom buttons do not hide the south of the island.
  // smooth: the map draws back to it from where it is. A tap on the way counts, at the place under the finger; a drag stops it.
  fit(extent = this.extent, smooth = false) {
    this.extent = extent;
    this.glideTo = null;
    if (!this.width) return;
    if (smooth && this.view && !calm()) {
      this.travel({ to: this.viewFor(extent), into: extent, done() {} });
      this.cursor = [(extent[0] + extent[2]) / 2, (extent[1] + extent[3]) / 2];
      return;
    }
    this.view = this.viewFor(extent);
    this.cursor = [(extent[0] + extent[2]) / 2, (extent[1] + extent[3]) / 2];
    this.render();
  }

  viewFor(extent) {
    const [top, right, bottom, left] = this.coveredEdges();
    const width = this.width - left - right, height = this.height - top - bottom;
    const scale = Math.min(width / (extent[2] - extent[0]), height / (extent[3] - extent[1])) * .88;
    const x = (extent[0] + extent[2]) / 2, y = (extent[1] + extent[3]) / 2;
    return {
      x: x - (left + width / 2 - this.width / 2) / scale,
      y: y + (top + height / 2 - this.height / 2) / scale,
      scale
    };
  }

  // The free part of the canvas once the map has come to rest, as viewFor fills it: [x, y, width, height] in screen pixels.
  freeArea() {
    const [top, right, bottom, left] = this.coveredEdges();
    const width = this.width - left - right;
    const height = this.height - top - bottom;
    return [left + width * .06, top + height * .06, width * .88, height * .88];
  }

  // The frame of closeUp for this canvas. covers are boxes in canvas pixels that lie on the map: the stamp, the island, buttons.
  closeUp(marks, extent, { covers = [], near, named } = {}) {
    if (!this.width) return extent.slice();
    const [x, y, width, height] = this.freeArea();
    return closeUp(marks, [width, height], extent, {
      near,
      named,
      covers: covers.map(([a, b, w, h]) => [a - x, b - y, w, h])
    }).frame;
  }

  // Moves smoothly to an extent, or to a view. anchor is a place that matters on the way: it slides straight across the screen
  // and never leaves it. Any touch, wheel or key takes the map back at once, and reduced motion jumps straight there.
  glide(to, anchor = null) {
    if (!this.width || !this.view) return 0;
    const extent = Array.isArray(to) ? to : null, view = extent ? this.viewFor(extent) : to;
    if (calm()) {
      this.view = view;
      this.clamp();
      this.render();
      return 0;
    }
    return this.travel({ extent, to: view, anchor });
  }

  // The further it goes, the longer it takes, so near and far feel equally unhurried.
  travel(trip) {
    const from = { ...this.view }, to = trip.to || this.viewFor(trip.extent);
    const way =
      Math.abs(Math.log(to.scale / from.scale)) + Math.hypot(to.x - from.x, to.y - from.y) * Math.min(from.scale, to.scale) / Math.max(
        1,
        Math.min(this.width, this.height)
      );
    const ms = way < .01 ? 0 : trip.ms || Math.min(860, 540 + 170 * way);
    if (!ms) {
      this.glideTo = null;
      this.interacting = false;
      this.view = to;
      this.render();
      trip.done?.();
      return 0;
    }
    this.glideTo = { spring: true, ...trip, from, to, start: now(), ms };
    this.onTravel?.(to);
    this.render();
    return ms;
  }

  // The answer waits until the map has nearly arrived; then its place appears, and a miss is measured out from the player's
  // own mark. Returns when the last of it is drawn, in milliseconds from now, for the stamp and the score to land on.
  tell(ms, gap) {
    if (calm()) {
      this.story = null;
      return 0;
    }
    const answer = ms * .58, line = answer + 230, end = gap ? line + 330 : answer + 240;
    this.story = { start: now(), answer, line, end };
    this.render();
    return end;
  }

  told(from, ms) {
    const s = this.story;
    return this.reveal?.untold ? 0 : s ? Math.max(0, Math.min(1, (now() - s.start - (s[from] || 0)) / ms)) : 1;
  }

  // Shifts the map just enough to bring these points clear of the controls, without zooming; false when they would not fit.
  bring(points, anchor = null) {
    if (!points.length || !this.width || !this.view) return false;
    // Still on the way to a question: what counts is where that ends.
    const v = this.glideTo?.into ? this.glideTo.to : this.view;
    const [top, right, bottom, left] = this.coveredEdges();
    const at = points.map(p => this.screen(p, v));
    const pad = 26;
    const box = [
      Math.min(...at.map(p => p[0])) - pad,
      Math.min(...at.map(p => p[1])) - pad,
      Math.max(...at.map(p => p[0])) + pad,
      Math.max(...at.map(p => p[1])) + pad
    ];
    const free = [left, top, this.width - right, this.height - bottom];
    if (box[2] - box[0] > free[2] - free[0] || box[3] - box[1] > free[3] - free[1]) return false;
    const shift = i => box[i] < free[i] ? free[i] - box[i] : box[i + 2] > free[i + 2] ? free[i + 2] - box[i + 2] : 0;
    const dx = shift(0);
    const dy = shift(1);
    this.glide({ x: v.x - dx / v.scale, y: v.y + dy / v.scale, scale: v.scale }, anchor);
    return true;
  }

  // A question travelling to its county: back out to the whole island if need be, a beat to see which county lights up, then
  // down into it. done runs once it lands; any press, wheel, key or zoom button lands it at once.
  fly(out, into, done) {
    this.extent = into;
    this.cursor = [(into[0] + into[2]) / 2, (into[1] + into[3]) / 2];
    this.veilAt = 0;
    if (!this.width) {
      queueMicrotask(done);
      return;
    }
    if (calm()) {
      this.view = this.viewFor(into);
      this.render();
      queueMicrotask(done);
      return;
    }
    const home = this.viewFor(out);
    const legs = [{ extent: out, ms: 260, veil: true }, { extent: into, ms: 900 }];
    if (this.view?.scale > home.scale * 1.2) {
      legs.unshift({ extent: out, ms: 460 });
    } else {
      this.view = home;
    }
    this.veilAt = Infinity;
    this.glideTo = { into, done, legs };
    this.nextLeg();
    this.render();
  }

  nextLeg() {
    const g = this.glideTo, leg = g.legs.shift();
    if (leg.veil) this.veilAt = now();
    Object.assign(g, { from: { ...this.view }, extent: leg.extent, start: now(), ms: leg.ms });
  }

  land() {
    const g = this.glideTo;
    if (!g?.into) return false;
    this.glideTo = null;
    this.interacting = false;
    this.view = g.spring ? { ...g.to } : this.viewFor(g.into);
    this.veilAt = Math.min(this.veilAt, now());
    this.clamp();
    this.render();
    queueMicrotask(g.done);
    return true;
  }

  // A flight into a county is never left half way: the question waits for it.
  arrive() {
    if (this.glideTo?.into && !this.glideTo.spring) return this.land();
    return false;
  }

  // Stops where it is, under the finger that took hold of it.
  halt() {
    if (this.glideTo) {
      this.glideTo = null;
      this.interacting = false;
    }
  }

  stepGlide() {
    const g = this.glideTo;
    if (!g) return;
    if (g.extent) g.to = this.viewFor(g.extent);
    const t = Math.min(1, (now() - g.start) / g.ms);
    const k = g.spring ? spring(t) : t < .5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;
    const scale = g.from.scale * (g.to.scale / g.from.scale) ** k;
    if (t === 1) {
      this.view = { ...g.to };
    } else if (g.anchor) {
      const [x, y] = g.anchor, slide = (a, b) => a + (b - a) * k;
      this.view = {
        x: x - slide((x - g.from.x) * g.from.scale, (x - g.to.x) * g.to.scale) / scale,
        y: y - slide((y - g.from.y) * g.from.scale, (y - g.to.y) * g.to.scale) / scale,
        scale
      };
    } else {
      this.view = { x: g.from.x + (g.to.x - g.from.x) * k, y: g.from.y + (g.to.y - g.from.y) * k, scale };
    }
    if (t < 1) {
      this.interacting = true;
    } else if (g.legs?.length) {
      this.nextLeg();
    } else if (g.into) {
      this.land();
      return;
    } else {
      this.glideTo = null;
      this.interacting = false;
    }
    this.clamp();
    this.render();
  }

  // Whatever covers the map, a good quarter of it each way stays free, so a large panel never squeezes the view to nothing.
  coveredEdges() {
    const edges = this.insets?.() || [];
    const [top, right, bottom, left] = [0, 1, 2, 3].map(i => Math.max(0, Number(edges[i]) || 0));
    const fair = (a, b, size) => {
      const most = Math.max(0, size * .74);
      return a + b > most ? [a * most / (a + b), b * most / (a + b)] : [a, b];
    };
    const [t, b] = fair(top, bottom, this.height), [l, r] = fair(left, right, this.width);
    return [t, r, b, l];
  }

  // Buttons, keys and double taps: a short move, and quick presses add up.
  zoomBy(factor, point = [this.width / 2, this.height / 2]) {
    if (!this.view) return;
    this.handled = true;
    this.arrive();
    const v = this.glideTo?.spring ? this.glideTo.to : this.view;
    const scale = this.zoomed(v.scale * factor);
    const dx = point[0] - this.width / 2;
    const dy = point[1] - this.height / 2;
    if (calm()) {
      this.zoom(factor, point);
      return;
    }
    const to = this.clamped({ x: v.x + dx / v.scale - dx / scale, y: v.y - dy / v.scale + dy / scale, scale });
    this.halt();
    this.travel({ to, ms: 260 });
  }

  zoomed(scale) {
    return Math.max(this.scaleFor(this.data.bounds) * .6, Math.min(this.scaleFor(this.extent) * 80, scale));
  }

  zoom(factor, point = [this.width / 2, this.height / 2]) {
    if (!this.view) return;
    this.interact();
    const anchor = this.world(point);
    this.view.scale = this.zoomed(this.view.scale * factor);
    this.view.x = anchor[0] - (point[0] - this.width / 2) / this.view.scale;
    this.view.y = anchor[1] + (point[1] - this.height / 2) / this.view.scale;
    this.clamp();
    this.render();
  }

  clamped(view) {
    const b = this.data.playBounds;
    return { ...view, x: Math.max(b[0], Math.min(b[2], view.x)), y: Math.max(b[1], Math.min(b[3], view.y)) };
  }

  clamp() { this.view = this.clamped(this.view); }

  interact() {
    this.handled = true;
    this.land();
    this.glideTo = null;
    this.interacting = true;
    clearTimeout(this.settleTimer);
    this.settleTimer = setTimeout(() => {
      this.interacting = false;
      this.render();
    }, 150);
  }

  safePoint(point) {
    const b = this.data.playBounds;
    return [Math.max(b[0], Math.min(b[2], point[0])), Math.max(b[1], Math.min(b[3], point[1]))];
  }

  down(e) {
    const point = this.local(e);
    const goesOn = this.glideTo?.spring &&
      this.glideTo.into &&
      this.editable &&
      this.mode === 'draw' &&
      ['tap', 'pin'].includes(this.input) &&
      !this.pointers.size &&
      !e.button;
    if (this.arrive()) {
      e.preventDefault();
      return;
    }
    if (!goesOn) {
      this.halt();
    }
    this.cursorUsed = false;
    e.preventDefault();
    this.canvas.focus({ preventScroll: true });
    this.canvas.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, this.local(e));
    if (this.pointers.size === 2) {
      // A second finger always means pan and zoom; the stroke the first finger began is withdrawn, and nothing counts as a tap.
      if (this.gesture?.drawing) this.restoreStroke();
      const [a, b] = [...this.pointers.values()];
      this.press = null;
      this.gesture = { pinch: Math.hypot(a[0] - b[0], a[1] - b[1]), center: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
      return;
    }
    if (this.pointers.size !== 1) return;
    this.press = {
      id: e.pointerId,
      start: point,
      place: goesOn ? this.world(point) : null,
      at: now(),
      moved: 0,
      type: e.pointerType
    };
    if (this.mode === 'move' || e.button === 2 || e.button === 1) {
      this.gesture = { pan: point };
    } else if (this.editable && (this.input === 'tap' || this.input === 'pin')) {
      // Points and pins wait: a press that stays put lands when it lifts, one that travels pans the map instead.
      this.gesture = { tap: point };
    } else if (this.editable) {
      const undoBefore = this.beforeStroke;
      this.beforeStroke = { points: this.points.slice(), keyboardDrawing: this.keyboardDrawing };
      this.points = [this.safePoint(this.world(point))];
      this.gesture = { drawing: true, last: point, undoBefore };
      this.keyboardDrawing = false;
      this.onChange(this.points);
    } else {
      this.gesture = { pan: point };
    }
    this.render();
  }

  move(e) {
    if (!this.pointers.has(e.pointerId) || !this.view) return;
    const point = this.local(e);
    this.pointers.set(e.pointerId, point);
    if (this.press?.id === e.pointerId) {
      this.press.moved = Math.max(
        this.press.moved,
        Math.hypot(point[0] - this.press.start[0], point[1] - this.press.start[1])
      );
    }
    if (this.gesture?.tap && this.press?.moved >= TAP_SLOP) {
      this.halt();
      this.gesture = { pan: this.gesture.tap };
    }
    const g = this.gesture;
    if (!g) return;
    if (g.pan || g.pinch) this.interact();
    if (g.pinch && this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      const distance = Math.hypot(a[0] - b[0], a[1] - b[1]);
      const center = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      this.zoom(distance / Math.max(1, g.pinch), center);
      this.view.x -= (center[0] - g.center[0]) / this.view.scale;
      this.view.y += (center[1] - g.center[1]) / this.view.scale;
      g.pinch = distance;
      g.center = center;
    } else if (g.pan) {
      this.view.x -= (point[0] - g.pan[0]) / this.view.scale;
      this.view.y += (point[1] - g.pan[1]) / this.view.scale;
      g.pan = point;
    } else if (g.drawing && this.editable && Math.hypot(point[0] - g.last[0], point[1] - g.last[1]) >= 3) {
      if (this.points.length >= this.data.maxPoints) {
        if (!g.full) this.onMessage('筆畫已達點數上限，請放開或重畫');
        g.full = true;
      } else {
        this.points.push(this.safePoint(this.world(point)));
        g.last = point;
        this.onChange(this.points);
      }
    }
    this.clamp();
    this.render();
  }

  up(e) {
    const press = this.press?.id === e.pointerId ? this.press : null;
    if (press) this.press = null;
    // A quick touch that barely moved is a tap, never a stroke: it cannot replace the answer with a speck.
    // Placing a point may take its time; only a finger that travelled turned into a pan.
    const tap = Boolean(press) &&
      e.type !== 'pointercancel' &&
      press.moved < TAP_SLOP &&
      (Boolean(this.gesture?.tap) || now() - press.at < TAP_MS);
    this.pointers.delete(e.pointerId);
    const drawing = this.gesture?.drawing;
    if (drawing && (tap || this.points.length < 3 || e.type === 'pointercancel')) {
      this.restoreStroke();
    } else {
      this.gesture = null;
      if (drawing) {
        this.fresh = now();
        this.onChange(this.points, true);
        this.onFeedback?.('close');
      }
    }
    if (tap) this.tapped(press.start, press.type, press.place);
    this.render();
  }

  // Two taps in one spot zoom in (not for mice, which have the wheel); a point the first tap placed is taken back.
  tapped(point, type, spot = null) {
    const at = now(), last = this.lastTap;
    if (type !== 'mouse' &&
      last &&
      at - last.at < DOUBLE_TAP_MS &&
      Math.hypot(point[0] - last.point[0], point[1] - last.point[1]) < DOUBLE_TAP_SLOP) {
      this.lastTap = null;
      if (last.undo) {
        Object.assign(this, last.undo);
        this.onChange(this.points, true);
      }
      this.zoomBy(2, point);
      return;
    }
    const place = this.editable && this.mode === 'draw'
      ? { tap: this.placePoint, pin: this.placePin }[this.input]
      : null;
    const undo = place ? place.call(this, point, spot || this.world(point)) : null;
    this.lastTap = { at, point, undo };
  }

  // One tap, one corner. Tapping the first corner again closes the stroke once it has three.
  placePoint(point, spot) {
    const undo = {
      points: this.points.slice(),
      keyboardDrawing: this.keyboardDrawing,
      beforeStroke: this.beforeStroke
    };
    if (this.keyboardDrawing && this.points.length >= 3) {
      const first = this.screen(this.points[0]);
      if (Math.hypot(point[0] - first[0], point[1] - first[1]) <= CLOSE_SLOP) {
        this.closeStroke();
        return undo;
      }
    }
    if (!this.keyboardDrawing) {
      this.beforeStroke = { points: this.points.slice(), keyboardDrawing: false };
      this.points = [];
      this.keyboardDrawing = true;
    }
    if (this.points.length >= this.data.maxPoints) {
      this.onMessage('筆畫已達點數上限，請封閉或重畫');
      return null;
    }
    this.points.push(this.safePoint(spot));
    this.onChange(this.points);
    this.onFeedback?.('vertex');
    return undo;
  }

  // Tap games: one pin is the whole answer, and a new tap simply moves it.
  placePin(point, spot) {
    const undo = { points: this.points.slice(), keyboardDrawing: false, beforeStroke: undefined };
    this.dropPin(spot);
    return undo;
  }

  dropPin(place) {
    this.fresh = now();
    this.points = [this.safePoint(place)];
    this.keyboardDrawing = false;
    this.beforeStroke = undefined;
    this.onChange(this.points, true);
    this.onFeedback?.('vertex');
  }

  // 0→1 while a new pin lands or a closed circle fills in; drawing goes on until it has.
  arrived(ms = 170) {
    const t = this.fresh === undefined || calm() ? 1 : Math.min(1, (now() - this.fresh) / ms);
    if (t < 1) this.render();
    return t;
  }

  // Looked up once per pin: panning and zooming repaint many times without moving it.
  regionUnderPin() {
    const [pin] = this.points;
    if (!this.underPin || this.underPin.pin !== pin || this.underPin.regions !== this.tapRegions) {
      this.underPin = { pin, regions: this.tapRegions, region: pin ? regionAt(pin, this.tapRegions) : null };
    }
    return this.underPin.region;
  }

  closeStroke() {
    if (!this.keyboardDrawing || this.points.length < 3) return false;
    this.fresh = now();
    this.keyboardDrawing = false;
    this.onChange(this.points, true);
    this.onFeedback?.('close');
    this.render();
    return true;
  }

  // Switching back to dragging ends an open point stroke: closed if it can be, otherwise taken back.
  endPointStroke() { if (this.keyboardDrawing && !this.closeStroke()) this.restoreStroke(); }

  resetGestures() {
    this.gesture = null;
    this.pointers.clear();
    this.press = this.lastTap = null;
  }

  restoreStroke() {
    const before = this.beforeStroke || { points: [], keyboardDrawing: false };
    this.points = before.points;
    this.keyboardDrawing = before.keyboardDrawing;
    this.beforeStroke = this.gesture?.undoBefore;
    this.gesture = null;
    this.onChange(this.points, true);
    this.render();
  }

  // What the dock offers right now. The app reads both after every change, in every mode.
  canSubmit() {
    return this.editable && this.input === 'pin'
      ? this.points.length === 1
      : this.editable && this.points.length >= 3 && !this.gesture?.drawing && !this.keyboardDrawing;
  }

  canUndo() {
    return this.input !== 'pin' &&
      this.editable &&
      !this.gesture?.drawing &&
      (Boolean(this.beforeStroke) || (this.keyboardDrawing && this.points.length > 0));
  }

  // While a stroke is still being placed point by point, Undo takes back its last point; otherwise the whole stroke.
  undo() {
    if (!this.canUndo()) return;
    if (this.keyboardDrawing && this.points.length > 1) {
      this.points = this.points.slice(0, -1);
      this.onChange(this.points, true);
      this.render();
    } else {
      this.restoreStroke();
    }
  }

  clear() {
    if (!this.editable || !this.points.length) return;
    this.beforeStroke = { points: this.points.slice(), keyboardDrawing: this.keyboardDrawing };
    this.points = [];
    this.keyboardDrawing = false;
    this.onChange(this.points, true);
    this.render();
  }

  key(e) {
    if (!this.view) return;
    this.land();
    const arrows = { ArrowLeft: [-12, 0], ArrowRight: [12, 0], ArrowUp: [0, 12], ArrowDown: [0, -12] };
    if (this.editable && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      this.undo();
    } else if (arrows[e.key]) {
      e.preventDefault();
      const d = arrows[e.key];
      this.glideTo = null;
      this.cursorUsed = true;
      if (this.mode === 'move' || e.shiftKey || !this.editable) {
        this.interact();
        this.view.x += d[0] / this.view.scale;
        this.view.y += d[1] / this.view.scale;
        this.clamp();
      } else {
        this.cursor = this.safePoint([
          this.cursor[0] + d[0] / this.view.scale,
          this.cursor[1] + d[1] / this.view.scale
        ]);
      }
    } else if (this.editable && this.mode === 'draw' && e.code === 'Space') {
      e.preventDefault();
      if (this.input === 'pin') {
        this.dropPin(this.cursor.slice());
        this.render();
        return;
      }
      if (!this.keyboardDrawing) {
        this.beforeStroke = { points: this.points.slice(), keyboardDrawing: false };
        this.points = [];
        this.keyboardDrawing = true;
      }
      if (this.points.length < this.data.maxPoints) {
        this.points.push(this.cursor.slice());
        this.onChange(this.points);
      }
    } else if (this.editable && e.key === 'Enter' && this.keyboardDrawing) {
      e.preventDefault();
      this.keyboardDrawing = false;
      this.onChange(this.points, true);
    } else {
      return;
    }
    this.render();
  }

  path(geometry) {
    drawPath(this.ctx, geometry);
  }

  line(points, color, dash = false, fill = 0, closed = true) {
    if (!points.length) return;
    const c = this.ctx, px = 1 / this.view.scale;
    if (closed) {
      this.path([[points]]);
    } else {
      c.beginPath();
      c.moveTo(...points[0]);
      for (const p of points.slice(1)) c.lineTo(...p);
    }
    if (fill && closed && points.length >= 3) {
      c.fillStyle = color + Math.round(0x35 * fill).toString(16).padStart(2, '0');
      c.fill('nonzero');
    }
    c.strokeStyle = INK.halo;
    c.lineWidth = 5 * px;
    c.stroke();
    c.strokeStyle = color;
    c.lineWidth = 2.4 * px;
    if (INK.glow) {
      c.shadowColor = color;
      c.shadowBlur = 10 * this.dpr;
    }
    c.setLineDash(dash ? [7 * px, 5 * px] : []);
    c.stroke();
    c.setLineDash([]);
    c.shadowBlur = 0;
  }

  cluePaths(detail) {
    if (this.vectorPaths?.generation === this.clues.generation && this.vectorPaths.detail === detail) {
      return this.vectorPaths;
    }
    const water = [], lines = new Map(), order = new Map();
    for (const f of this.clues.features) {
      if (f.kind !== 'water' && f.tier > detail) continue;
      if (!detail &&
        (f.kind === 'road' ||
          Math.hypot(f.bounds[2] - f.bounds[0], f.bounds[3] - f.bounds[1]) < (f.kind === 'water'
            ? LARGE_WATER
            : LONG_RIVER))) {
        continue;
      }
      // Stable 16km batches reuse native paths across pans; wide overviews retain the original small stroke count.
      const cell = detail
        ? `:${Math.floor((f.bounds[0] + f.bounds[2]) / 32000)}:${Math.floor((f.bounds[1] + f.bounds[3]) / 32000)}`
        : '';
      const category = `${f.kind}:${f.tier}`, key = category + cell;
      if (!order.has(category)) order.set(category, order.size);
      if (f.kind !== 'water' && !lines.has(key)) {
        lines.set(key, {
          kind: f.kind,
          tier: f.tier,
          order: order.get(category),
          bounds: [...f.bounds],
          path: new Path2D()
        });
      }
      const group = lines.get(key), path = f.kind === 'water' ? new Path2D() : group.path;
      if (group) {
        for (let i = 0; i < 4; i++) {
          group.bounds[i] = i < 2 ? Math.min(group.bounds[i], f.bounds[i]) : Math.max(group.bounds[i], f.bounds[i]);
        }
      }
      for (const points of f.paths) {
        if (!points.length) continue;
        path.moveTo(...points[0]);
        for (let i = 1; i < points.length; i++) path.lineTo(...points[i]);
        if (f.kind === 'water') path.closePath();
      }
      if (f.kind === 'water') water.push({ bounds: f.bounds, path });
    }
    return this.vectorPaths = {
      generation: this.clues.generation,
      detail,
      water,
      lines: [...lines.values()].sort((a, b) => a.order - b.order)
    };
  }

  // While the map travels, its base is drawn a little ahead of it and shown slightly reduced: always sharp, and the last one
  // is the view it lands on, so nothing changes when it stops.
  baseAhead() {
    const g = this.glideTo, v = this.view;
    if (!g?.to || !this.interacting) return v;
    const goal = g.to.scale;
    if (goal >= v.scale) {
      return goal <= v.scale * AHEAD ? { ...g.to } : { ...v, scale: v.scale * AHEAD };
    }
    return v.scale <= goal * 1.12 ? { ...g.to } : v;
  }

  covers(base) {
    const reach = 1.4 / base.scale;
    const w = this.width;
    const h = this.height;
    const v = this.view;
    return Math.abs(base.x - v.x) * 2 + w / v.scale <= w * reach &&
      Math.abs(base.y - v.y) * 2 + h / v.scale <= h * reach;
  }

  paintBase() {
    let v = this.view;
    const d = this.dpr;
    if (this.baseData !== this.data ||
      this.baseScopeOutline !== this.scopeOutline ||
      this.baseInternalBoundaries !== this.internalBoundaries ||
      this.baseCountyBoundaries !== this.countyBoundaries) {
      this.baseData = this.data;
      this.baseScopeOutline = this.scopeOutline;
      this.baseInternalBoundaries = this.internalBoundaries;
      this.baseCountyBoundaries = this.countyBoundaries;
      this.boundaryRevision = (this.boundaryRevision || 0) + 1;
    }
    const contentKey = [INK.theme, this.width, this.height, d, this.cluesVisible, this.countiesVisible,
    this.clues?.generation, this.boundaryRevision].join(':');
    const key = [INK.theme, this.width, this.height, d, v.x, v.y, v.scale, this.cluesVisible, this.countiesVisible,
    this.clues?.generation, this.boundaryRevision].join(':');
    if (this.baseKey === key) return;
    // Panning does not change pixel density; keep exact-scale pixels until coverage or content changes.
    const ahead = this.baseAhead(), base = this.baseView;
    const due = ahead !== v &&
      base &&
      (v.scale > base.scale * 1.001
        ? base.scale !== ahead.scale
        : ahead.scale === this.glideTo.to.scale && base.scale !== ahead.scale && ahead.scale < v.scale);
    if (!due && (this.interacting || this.baseView?.scale === v.scale) && this.baseContentKey === contentKey) {
      if (this.baseFull) return;
      const { x, y, scale } = this.baseTransform();
      if (x <= 0 &&
        y <= 0 &&
        x + this.background.width * scale >= this.canvas.width &&
        y + this.background.height * scale >= this.canvas.height) {
        return;
      }
    }
    if (ahead !== v) v = this.covers(ahead) ? ahead : { ...this.view, scale: ahead.scale };
    const px = 1 / v.scale;
    const b = this.data.bounds;
    const fullWidth = (b[2] - b[0]) * d * v.scale + 2 * SHORE * d;
    const fullHeight = (b[3] - b[1]) * d * v.scale + 2 * SHORE * d;
    this.baseFull = fullWidth <= this.canvas.width * 1.4 && fullHeight <= this.canvas.height * 1.4;
    this.baseContentKey = contentKey;
    this.baseView = this.baseFull
      ? { x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2, scale: v.scale, dpr: d }
      : { ...v, dpr: d };
    const center = this.baseView;
    this.baseKey = key;
    const c = this.background.getContext('2d');
    const width = Math.ceil(this.baseFull ? fullWidth : this.canvas.width * 1.4);
    const height = Math.ceil(this.baseFull ? fullHeight : this.canvas.height * 1.4);
    if (this.background.width !== width) this.background.width = width;
    if (this.background.height !== height) this.background.height = height;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.background.width, this.background.height);
    c.setTransform(
      d * v.scale,
      0,
      0,
      -d * v.scale,
      this.background.width / 2 - d * center.x * v.scale,
      this.background.height / 2 + d * center.y * v.scale
    );
    if (INK.shallow) paintShallows(c, this.shore().rings, px, INK.shallow);
    // Day: a soft offset silhouette lifts the island off the paper. Night: the island glows on the dark sea instead.
    if (INK.landGlow) {
      c.save();
      c.shadowColor = INK.landGlow;
      c.shadowBlur = 26 * d;
      c.fillStyle = INK.land;
      trace(c, this.data.land, 'fill', 'nonzero');
      c.restore();
    } else {
      c.save();
      c.translate(3 * px, -4 * px);
      c.fillStyle = INK.landShadow;
      trace(c, this.data.land, 'fill', 'nonzero');
      c.restore();
    }
    c.fillStyle = INK.land;
    trace(c, this.data.land, 'fill', 'nonzero');
    if (this.cluesVisible && this.clues) {
      c.save();
      trace(c, this.data.land, 'clip', 'nonzero');
      const [x0, y0, x1, y1] = this.clues.terrain.bounds;
      const overview = themedTerrain(this.clues.canvas);
      if (overview) {
        c.save();
        c.translate(x0, y1);
        c.scale(1, -1);
        c.drawImage(overview, 0, 0, x1 - x0, y1 - y0);
        c.restore();
      }
      const half = [this.width * .7 * px, this.height * .7 * px];
      const bounds = (this.baseFull
        ? b
        : [v.x - half[0], v.y - half[1], v.x + half[0], v.y + half[1]].map((n, i) =>
          Math.max(this.data.playBounds[i % 2], Math.min(this.data.playBounds[i % 2 + 2], n)))).map(
            (n, i) => n + (i < 2 ? -2 : 2) * px
          );
      const plain = Boolean(this.clues.plain);
      const detail = plain || px > 200 ? 0 : px > 35 ? 1 : 2;
      const alpha = INK.clueAlpha * (plain ? .75 : lineFade(px));
      // A thin wash of the land colour over the relief, under the lines: mountains stay readable without competing.
      const wash = () => {
        if (!INK.reliefWash) return;
        c.save();
        c.globalAlpha = INK.reliefWash;
        c.fillStyle = INK.land;
        c.fillRect(bounds[0], bounds[1], bounds[2] - bounds[0], bounds[3] - bounds[1]);
        c.restore();
      };
      if (this.clues.raster) {
        drawClueTiles(c, this.clues.raster, bounds, { terrain: themedTile, alpha, overTerrain: wash });
      } else if (this.clues.relief) {
        drawClueTiles(c, this.clues.relief, bounds, { terrain: themedTile, overTerrain: wash });
      } else {
        wash();
      }
      const paths = this.clues.raster ? { water: [], lines: [] } : this.cluePaths(detail);
      c.globalAlpha = alpha;
      c.fillStyle = INK.water;
      for (const f of paths.water) {
        if (f.bounds[0] > bounds[2] || f.bounds[2] < bounds[0] || f.bounds[1] > bounds[3] || f.bounds[3] < bounds[1]) {
          continue;
        }
        c.fill(f.path, 'nonzero');
      }
      for (const f of paths.lines) {
        if (!intersects(f.bounds, bounds)) continue;
        c.strokeStyle = f.kind === 'river' ? INK.river : f.tier === 0 ? INK.roadMajor : INK.roadMinor;
        c.lineWidth = (f.kind === 'river' ? 1.05 : f.tier === 0 ? 1.2 : .65) * px;
        c.stroke(f.path);
      }
      c.globalAlpha = 1;
      c.restore();
    }
    if (this.countiesVisible && this.countyBoundaries) {
      drawPath(c, this.countyBoundaries);
      c.strokeStyle = INK.countyLine;
      c.lineWidth = 1.1 * px;
      c.stroke();
    }
    if (this.internalBoundaries?.length) {
      c.strokeStyle = this.cluesVisible ? INK.internalEasy : INK.internalHard;
      c.lineWidth = (this.cluesVisible ? 1.4 : 1.1) * px;
      trace(c, this.internalBoundaries, 'stroke');
    }
    c.strokeStyle = INK.coast;
    c.lineWidth = px;
    if (INK.glow) {
      c.shadowColor = INK.coast;
      c.shadowBlur = 6 * d;
    }
    trace(c, this.data.land, 'stroke');
    c.shadowBlur = 0;
    if (this.scopeOutline?.length) {
      c.strokeStyle = this.cluesVisible ? INK.scopeEasy : INK.scopeHard;
      c.lineWidth = (this.cluesVisible ? 1.8 : 1.6) * px;
      trace(c, this.scopeOutline, 'stroke');
    }
  }

  // Dims everything around the county in play, so the choices stand out from the roads and rivers next door.
  paintVeil() {
    if (!this.spotlight?.length) return;
    const strength = Math.max(0, Math.min(1, (now() - this.veilAt) / 420));
    if (!strength) return;
    if (this.veil?.of !== this.spotlight) {
      const path = new Path2D(), far = 5e6;
      path.rect(-far, -far, 2 * far, 2 * far);
      for (const polygon of this.spotlight) {
        for (const ring of polygon) {
          path.moveTo(...ring[0]);
          for (let i = 1; i < ring.length; i++) path.lineTo(...ring[i]);
          path.closePath();
        }
      }
      this.veil = { of: this.spotlight, path };
    }
    const c = this.ctx;
    c.save();
    c.globalAlpha = strength;
    c.fillStyle = INK.veil;
    c.fill(this.veil.path, 'evenodd');
    c.restore();
    if (strength < 1) this.render();
  }

  shore() {
    if (this.shoreOf?.land !== this.data.land) {
      const rings = shoreRings(this.data.land);
      this.shoreOf = { land: this.data.land, rings, waves: null };
    }
    return this.shoreOf;
  }

  // The names and waves belong to the whole-island view on a wide map; they fade out while zooming in.
  paintSea() {
    const mpp = 1 / this.view.scale;
    const strength = this.width < WIDE_SEA ? 0 : Math.max(0, Math.min(1, (mpp - 170) / 90));
    if (!strength) return;
    const c = this.ctx, shore = this.shore();
    shore.waves ||= waveSpots(shore.rings);
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    paintSeaMarks(c, shore.waves, p => this.screen(p), this.view.scale, INK.seaInk, strength, this.width, this.height);
  }

  // A real kilometre grid in TWD97, spaced so lines stay about a thumb apart at any zoom.
  paintGrid() {
    const c = this.ctx, v = this.view, d = this.dpr;
    this.gridStep = [1000, 2000, 5000, 10000, 25000, 50000, 100000, 200000].find(n => n * v.scale >= 90) || 200000;
    const step = this.gridStep;
    const [x0, y1] = this.world([0, 0]);
    const [x1, y0] = this.world([this.width, this.height]);
    c.setTransform(
      d * v.scale,
      0,
      0,
      -d * v.scale,
      d * (this.width / 2 - v.x * v.scale),
      d * (this.height / 2 + v.y * v.scale)
    );
    c.beginPath();
    for (let x = Math.floor(x0 / step) * step; x <= x1; x += step) {
      c.moveTo(x, y0);
      c.lineTo(x, y1);
    }
    for (let y = Math.floor(y0 / step) * step; y <= y1; y += step) {
      c.moveTo(x0, y);
      c.lineTo(x1, y);
    }
    c.strokeStyle = INK.grid;
    c.lineWidth = 1 / v.scale;
    c.stroke();
  }

  baseTransform() {
    const b = this.baseView, v = this.view, scale = v.scale / b.scale * this.dpr / b.dpr;
    return {
      scale, x: this.canvas.width / 2 + (b.x - v.x) * v.scale * this.dpr - this.background.width / 2 * scale,
      y: this.canvas.height / 2 + (v.y - b.y) * v.scale * this.dpr - this.background.height / 2 * scale
    };
  }

  render() {
    if (this.suspended || !this.view || !this.width) return;
    if (this.frame !== undefined) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = undefined;
      this.paint();
    });
  }

  // A size change is noticed after this frame's drawing is done; waiting for the next one would show the old picture stretched.
  flush() {
    if (this.frame === undefined) return;
    cancelAnimationFrame(this.frame);
    this.frame = undefined;
    this.paint();
  }

  paint() {
    this.stepGlide();
    const c = this.ctx;
    const v = this.view;
    const d = this.dpr;
    const px = 1 / v.scale;
    const wide = Math.round(this.width * d);
    const high = Math.round(this.height * d);
    // Setting the size empties a canvas, so it happens here, right before everything is drawn again: never an empty map in between.
    if (this.canvas.width !== wide) this.canvas.width = wide;
    if (this.canvas.height !== high) this.canvas.height = high;
    this.paintBase();
    this.onViewChange?.();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = INK.sea;
    if (INK.seaGlow && c.createRadialGradient) {
      const w = this.canvas.width;
      const h = this.canvas.height;
      const sea = c.createRadialGradient(w * .45, h * .45, 0, w * .45, h * .45, Math.max(w, h) * .75);
      sea.addColorStop(0, INK.seaGlow);
      sea.addColorStop(1, INK.sea);
      c.fillStyle = sea;
    }
    c.fillRect(0, 0, this.canvas.width, this.canvas.height);
    this.paintGrid();
    this.paintSea();
    const base = this.baseTransform();
    c.setTransform(base.scale, 0, 0, base.scale, base.x, base.y);
    c.drawImage(this.background, 0, 0);
    c.setTransform(
      d * v.scale,
      0,
      0,
      -d * v.scale,
      d * (this.width / 2 - v.x * v.scale),
      d * (this.height / 2 + v.y * v.scale)
    );
    c.lineJoin = 'round';
    c.lineCap = 'round';
    this.paintVeil();
    const r = this.reveal;
    this.island = r ? this.islandCard(r) : null;
    // Keep only the displayed comparison; original coordinates remain available for sharing.
    const answered = !r && this.input === 'pin' && this.tapRegions
      ? this.tapRegions.filter(region => this.tapDone?.has(region.id))
      : [];
    // The region under the pin stays lit until the answer takes over.
    const lit = r ? 1 - this.told('answer', 280) : 1;
    const under = lit && this.input === 'pin' && this.tapOutlined ? this.regionUnderPin() : null;
    const geometries = [...answered.map(region => region.geometry), under?.geometry].filter(Boolean).concat(
      r
        ? [
          r.neutral,
          r.target,
          ...Object.values(r.results || {}).flatMap(v => [v.hit, v.extra, v.miss, v.answer])
        ].filter(Boolean)
        : []
    );
    this.revealPaths ||= new Map();
    for (const geometry of this.revealPaths.keys()) {
      if (!geometries.includes(geometry)) this.revealPaths.delete(geometry);
    }
    const retainedPath = geometry => {
      if (!this.revealPaths.has(geometry)) {
        const path = new Path2D();
        for (const polygon of geometry || []) {
          for (const ring of polygon) {
            if (!ring.length) continue;
            path.moveTo(...ring[0]);
            for (const point of ring.slice(1)) path.lineTo(...point);
            path.closePath();
          }
        }
        this.revealPaths.set(geometry, path);
      }
      return this.revealPaths.get(geometry);
    };
    // Sweeps and tours keep the regions already answered coloured in, so progress shows on the map itself;
    // a reveal shows its own answer alone.
    for (const region of answered) {
      c.fillStyle = this.tapDone.get(region.id) ? INK.hit : INK.miss;
      c.fill(retainedPath(region.geometry), 'nonzero');
    }
    if (r && this.story && now() < this.story.start + this.story.end + 60) this.render();
    const mine = tone(this.strokeColor) || INK.mine;
    if (under) {
      c.globalAlpha = lit;
      c.fillStyle = `${mine}66`;
      c.fill(retainedPath(under.geometry), 'nonzero');
      c.strokeStyle = mine;
      c.lineWidth = 2.4 * px;
      c.stroke(retainedPath(under.geometry));
      c.globalAlpha = 1;
    }
    if (r?.tap) {
      this.paintTapReveal(r, retainedPath);
    } else if (r) {
      // Until the answer shows, a circle looks the way it was sent; then its colouring gives way to the result's.
      const shown = this.told('answer', 280), open = !r.target && !r.targetPoint;
      this.paintPlaces(r);
      c.globalAlpha = shown;
      if (r.neutral?.length) {
        c.fillStyle = INK.neutral;
        c.fill(retainedPath(r.neutral), 'nonzero');
      }
      const focused = r.results?.[r.focus];
      if (focused?.landmark) {
        c.fillStyle = `${tone(r.players.find(p => p.id === r.focus)?.color) || INK.stroke}35`;
        c.fill(retainedPath(focused.answer), 'nonzero');
      } else if (focused) {
        for (const [key, color] of [['hit', INK.hit], ['extra', INK.extra], ['miss', INK.miss]]) {
          c.fillStyle = color;
          c.fill(retainedPath(focused[key]), 'nonzero');
        }
      } else if (r.target && r.players.length > 1) {
        c.fillStyle = INK.targetWash;
        c.fill(retainedPath(r.target), 'nonzero');
      }
      for (const p of r.players) {
        if (!r.focus || r.focus === p.id) {
          c.globalAlpha = this.present(r, p);
          this.line(p.points, tone(p.color) || INK.stroke, false, open ? 1 : 1 - shown);
        }
      }
      c.globalAlpha = shown;
      if (r.target) {
        if (!focused && r.players.length > 1) {
          c.strokeStyle = INK.targetUnder;
          c.lineWidth = 4.6 * px;
          c.setLineDash([8 * px, 5 * px]);
          c.stroke(retainedPath(r.target));
        }
        c.strokeStyle = INK.target;
        c.lineWidth = 2.6 * px;
        c.setLineDash([8 * px, 5 * px]);
        c.stroke(retainedPath(r.target));
        c.setLineDash([]);
      }
      this.paintTownNames(r);
      this.paintNames(r);
      c.globalAlpha = 1;
      this.paintGap(r, clamp01(this.told('answer', 560) * 2 - 1));
      this.paintTarget(r);
    } else if (this.input === 'pin') {
      if (this.points.length === 1) {
        drawPlayerPin(c, this.points[0], v.scale, mine, INK.halo, .86, this.arrived());
      }
    } else {
      const color = tone(this.strokeColor) || INK.stroke;
      this.line(
        this.points,
        color,
        false,
        this.gesture?.drawing || this.keyboardDrawing ? 0 : this.arrived(200),
        !this.gesture?.drawing && !this.keyboardDrawing
      );
      // A stroke placed point by point shows its corners; once it has three, a ring on the first one marks where to tap to close it.
      if (this.keyboardDrawing && this.points.length) {
        c.fillStyle = color;
        for (const [x, y] of this.points) {
          c.beginPath();
          c.arc(x, y, 3.2 * px, 0, Math.PI * 2);
          c.fill();
        }
        if (this.points.length >= 3) {
          const [x, y] = this.points[0];
          c.beginPath();
          c.arc(x, y, CLOSE_SLOP * .6 * px, 0, Math.PI * 2);
          c.strokeStyle = color;
          c.lineWidth = 2 * px;
          c.stroke();
        }
      }
    }
    // The keyboard crosshair; in tap games it waits for an arrow key, so it is not mistaken for the pin.
    if (document.activeElement === this.canvas &&
      this.mode === 'draw' &&
      this.editable &&
      (this.input !== 'pin' || this.cursorUsed)) {
      const [x, y] = this.cursor;
      c.beginPath();
      c.moveTo(x - 8 * px, y);
      c.lineTo(x + 8 * px, y);
      c.moveTo(x, y - 8 * px);
      c.lineTo(x, y + 8 * px);
      c.strokeStyle = INK.accent;
      c.lineWidth = 1.5 * px;
      c.stroke();
    }
    this.paintIsland();
  }

  frameOf(v = this.view) {
    const w = this.width / 2 / v.scale;
    const h = this.height / 2 / v.scale;
    return [v.x - w, v.y - h, v.x + w, v.y + h];
  }

  // The marks a reveal shows right now: everyone's, or those of the player in focus.
  shownMarks(r) { return r.players.filter(p => (!r.focus || r.focus === p.id) && p.points?.length); }

  // Towns fade in with the answer, or as soon as their lines have arrived.
  placesShow(r) {
    const places = this.places;
    if (!places || r.untold) return 0;
    const since = calm() ? 1 : clamp01((now() - places.at) / 220);
    if (since < 1) this.render();
    return townsShow(this.view.scale) * Math.min(since, this.told('answer', 280));
  }

  paintPlaces(r) {
    const alpha = this.placesShow(r);
    if (!alpha) return;
    this.ctx.save();
    paintTowns(this.ctx, this.places.towns, this.frameOf(), this.view.scale, INK, {
      alpha,
      lines: this.places.lines,
      home: this.places.home
    });
    this.ctx.restore();
  }

  // Worked out for the view the map comes to rest in, and kept while a finger or the wheel moves it.
  paintTownNames(r) {
    const alpha = this.placesShow(r), places = this.places;
    if (!alpha || !places.names) return;
    const view = this.glideTo?.to || this.view;
    const key = [view.x, view.y, view.scale, this.width, this.height, r.focus, places.at, INK.theme].join(':');
    const held = this.interacting && !this.glideTo && this.townNames?.at === places.at;
    if (this.townNames?.key !== key && !held) {
      this.townNames = { key, at: places.at, list: this.placeTownNames(r, view) };
    }
    paintNames(this.ctx, this.townNames.list, this.view.scale, INK, alpha);
  }

  placeTownNames(r, view) {
    const { towns, home } = this.places;
    const [top, right, bottom, left] = this.coveredEdges();
    const small = this.width - left - right < 600;
    const shown = this.shownMarks(r), alone = shown.length === 1;
    const own = alone && r.tap ? shown[0] : null;
    const missed = r.landmark?.hit === false && r.landmark.nearestPoint;

    const first = [{ town: home, color: INK.answerLine }];
    if (own) first.push({ town: regionAt(own.points[0], towns), color: tone(own.color) || INK.mine });
    const covers = [
      ...(this.uiCovers || []),
      ...(this.island ? [this.island] : []),
      ...this.gapBox(r, view),
      // The strips under the header, the result panel and the buttons.
      [0, 0, this.width, top],
      [0, this.height - bottom, this.width, bottom],
      [this.width - right, 0, right, this.height],
      [0, 0, left, this.height]
    ];
    const pins = [r.targetPoint, ...(r.tap ? shown.map(p => p.points[0]) : [])].filter(Boolean);
    const lines = [...(r.lines || [])];
    if (!r.tap) lines.push(...shown.map(p => [...p.points, p.points[0]]));
    if (missed) lines.push([missed, r.targetPoint]);

    return placeNames(towns, this.frameOf(view), view.scale, {
      first,
      most: !alone ? 1 : small ? 6 : 12,
      size: this.width < 600 ? 12 : 13,
      near: r.targetPoint,
      covers,
      pins,
      lines
    });
  }

  // While an answer is on screen: where on the island this is, unless the map shows most of it anyway.
  islandCard(r) {
    if (r.untold || !this.islandSpot) return null;
    const [x, y, height] = this.islandSpot;
    const [top, , bottom] = this.coveredEdges();
    const { scale } = this.glideTo?.to || this.view;
    const shownHeight = (this.height - top - bottom) / scale;
    if (!showsIsland([0, 0, 0, shownHeight], this.data.bounds)) return null;
    return [x, y, islandWidth(this.data.bounds, height), height];
  }

  // The mark on it closes in as the map does.
  paintIsland() {
    if (!this.island) return;
    const [x, y, , height] = this.island;
    const [top, right, bottom, left] = this.coveredEdges();
    const f = this.frameOf();
    const px = 1 / this.view.scale;
    const frame = [f[0] + left * px, f[1] + bottom * px, f[2] - right * px, f[3] - top * px];
    const c = this.ctx;
    const d = this.dpr;
    c.save();
    c.setTransform(1, 0, 0, 1, 0, 0);
    paintIsland(c, this.data, frame, [x * d, y * d], height, INK, { density: d, alpha: this.told('go', 260) });
    c.restore();
  }

  // The distance beside the dashed line of a miss; with everyone's marks and names on the map it stays in the panel.
  gapOf(r, v = this.view) {
    return this.shownMarks(r).length > 1
      ? null
      : gapLabel(
        r.lines?.[0] ||
        (r.landmark?.hit === false && r.landmark.nearestPoint && r.targetPoint
          ? [r.landmark.nearestPoint, r.targetPoint]
          : null),
        r.gap,
        v.scale
      );
  }

  gapBox(r, v) {
    const label = this.gapOf(r, v);
    if (!label) return [];
    const [x, y] = this.screen(label.at, v);
    return [[x - label.wide / 2 - 3, y - label.size * .7, label.wide + 6, label.size * 1.4]];
  }

  paintGap(r, alpha) {
    const label = alpha && this.gapOf(r);
    if (label) {
      mapText(this.ctx, label.text, label.at, this.view.scale, {
        size: label.size,
        color: INK.gap,
        halo: INK.halo,
        alpha
      });
    }
  }

  // How far each pin leans so that neither hides the other: the players' away from the answer, the answer from a lone player.
  leans(r) {
    const shown = r.tap ? this.shownMarks(r) : [];
    const grown = this.told('answer', 460);
    const scale = this.view.scale;
    return {
      of: p => leanFrom(p.points[0], r.targetPoint, scale) * grown,
      answer: shown.length === 1
        ? -leanFrom(shown[0].points[0], r.targetPoint, scale)
        : r.tap ? 0 : leanFromLine(r.landmark, r.targetPoint, scale)
    };
  }

  // Your own mark stays where it was; the others' fade in as the map sets off.
  present(r, p) { return r.players.length < 2 || p.id === r.you ? 1 : this.told('go', 220); }

  // Player names beside their marks when everyone is shown; chips that would collide with each other or cover someone's pin
  // step up or down. rise clears the mark.
  paintNames(r, rise = 14) {
    const c = this.ctx, v = this.view, d = this.dpr;
    if (r.focus || r.players.length < 2 || !c.fillText) return;
    c.save();
    c.setTransform(d, 0, 0, d, 0, 0);
    c.font = '700 11px "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif';
    c.textBaseline = 'middle';
    const cards = [this.stampBox, this.island].filter(Boolean);
    const placed = !r.tap
      ? []
      : r.players.filter(p => p.points?.length === 1).map(({ points: [[x, y]] }) => ({
        x: this.width / 2 + (x - v.x) * v.scale,
        y: this.height / 2 - (y - v.y) * v.scale - 14,
        w: 22,
        h: 28
      }));
    for (const p of r.players) {
      if (!p.points?.length || !p.name) continue;
      let top = p.points[0];
      for (const pt of p.points) {
        if (pt[1] > top[1]) top = pt;
      }
      let sx = this.width / 2 + (top[0] - v.x) * v.scale;
      let sy = this.height / 2 - (top[1] - v.y) * v.scale - rise;
      const text = [...p.name].slice(0, 10).join('');
      const tw = (c.measureText ? c.measureText(text).width : text.length * 11) + 18;
      const th = 20;
      sx = Math.max(tw / 2 + 6, Math.min(this.width - tw / 2 - 6, sx));
      sy = Math.max(th / 2 + 6, Math.min(this.height - th / 2 - 6, sy));
      // Off the island and the stamp, to the side its mark is on.
      for (const [x, y, w, h] of cards) {
        if (sx + tw / 2 > x && sx - tw / 2 < x + w && sy + th / 2 > y && sy - th / 2 < y + h) {
          sx = sx > x + w / 2 ? x + w + tw / 2 + 4 : Math.max(tw / 2 + 6, x - tw / 2 - 4);
        }
      }
      const initialY = sy;
      for (let tries = 1; tries <= r.players.length * 4 &&
        placed.some(b => Math.abs(sx - b.x) < (tw + b.w) / 2 + 4 && Math.abs(sy - b.y) < (th + b.h) / 2 + 3); tries++) {
        const offset = Math.ceil(tries / 2) * (tries % 2 ? 1 : -1) * (th + 4);
        sy = Math.max(th / 2 + 6, Math.min(this.height - th / 2 - 6, initialY + offset));
      }
      placed.push({ x: sx, y: sy, w: tw, h: th });
      const x0 = sx - tw / 2, y0 = sy - th / 2;
      c.fillStyle = INK.label;
      c.strokeStyle = tone(p.color) || INK.ink;
      c.lineWidth = 1.5;
      c.beginPath();
      if (c.roundRect) {
        c.roundRect(x0, y0, tw, th, 10);
      } else {
        c.rect(x0, y0, tw, th);
      }
      c.fill();
      c.stroke();
      c.fillStyle = tone(p.color) || INK.ink;
      c.beginPath();
      c.arc(x0 + 8, sy, 3.2, 0, Math.PI * 2);
      c.fill();
      c.fillText(text, x0 + 14, sy + 0.5);
    }
    c.restore();
  }

  paintTarget(r) {
    const progress = this.told('answer', r.tap ? 460 : 560);
    if (progress) {
      drawLandmarkTarget(
        this.ctx,
        r.targetPoint,
        r.landmark,
        this.view.scale,
        progress,
        INK,
        Boolean(r.tap),
        this.leans(r).answer
      );
    }
  }

  // Tap games reveal the right region (or landmark), then a dashed gap from a wrong pin to it, under every pin.
  paintTapReveal(r, path) {
    const c = this.ctx;
    const v = this.view;
    const px = 1 / v.scale;
    const shown = this.told('answer', 280);
    const reach = 1 - (1 - this.told('line', 330)) ** 3;
    const leans = this.leans(r);
    this.paintPlaces(r);
    if (r.target?.length && shown) {
      c.globalAlpha = shown;
      c.fillStyle = INK.hit;
      c.fill(path(r.target), 'nonzero');
      c.strokeStyle = INK.targetUnder;
      c.lineWidth = 4.6 * px;
      c.stroke(path(r.target));
      c.strokeStyle = INK.answerLine;
      c.lineWidth = 2.6 * px;
      c.stroke(path(r.target));
      c.globalAlpha = 1;
    }
    for (const [from, end] of reach ? r.lines || [] : []) {
      const to = [from[0] + (end[0] - from[0]) * reach, from[1] + (end[1] - from[1]) * reach];
      c.beginPath();
      c.moveTo(...from);
      c.lineTo(...to);
      c.strokeStyle = INK.halo;
      c.lineWidth = 5 * px;
      c.stroke();
      c.strokeStyle = INK.gap;
      c.lineWidth = 2 * px;
      c.setLineDash([6 * px, 4 * px]);
      c.stroke();
      c.setLineDash([]);
    }
    this.paintTownNames(r);
    if (reach) this.paintGap(r, clamp01(this.told('line', 330) * 2 - 1));
    c.globalAlpha = 1;
    this.paintTarget(r);
    for (const p of r.players) {
      if ((!r.focus || r.focus === p.id) && p.points?.length === 1) {
        c.globalAlpha = this.present(r, p);
        drawPlayerPin(c, p.points[0], v.scale, tone(p.color) || INK.mine, INK.halo, .86, 1, leans.of(p));
      }
    }
    c.globalAlpha = shown;
    this.paintNames(r, 44);
    c.globalAlpha = 1;
  }
}
