// Draws a place for 看形狀猜地名: first the bare outline, as large as it goes; then, once answered, the same outline glides to
// where it lies, a town in its county and a county on the island, beside the one the player took it for.
import { mapText } from './closeup.js';
import { trace } from './map.js';
import { reducedMotion } from './page.js';
import { INK } from './theme.js';

const GLIDE = 620;
const spring = t => t >= 1 ? 1 : 1 - (1 + 6 * t) * Math.exp(-6 * t);

export function boundsOf(geometry) {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of geometry.flat(2)) {
    box[0] = Math.min(box[0], x);
    box[1] = Math.min(box[1], y);
    box[2] = Math.max(box[2], x);
    box[3] = Math.max(box[3], y);
  }
  return box;
}

export function fitTo([x0, y0, x1, y1], width, height, room = .86) {
  const scale = Math.min(width / (x1 - x0), height / (y1 - y0)) * room;
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, scale };
}

// A name stands on its place where there is room, and else just over it, or under it when another name is there.
function nameSpot(geometry, label, size, scale, under) {
  const [x0, y0, x1, y1] = boundsOf(geometry), x = (x0 + x1) / 2;
  const roomy = (x1 - x0) * scale > label.length * size * 1.7 && (y1 - y0) * scale > size * 2.6;
  if (roomy) return [x, (y0 + y1) / 2];
  return under ? [x, y0 - size * .85 / scale] : [x, y1 + size * .85 / scale];
}

// Which upper corner of the finished map a stamp of this size leaves readable: it may lie on land, but not on the answer or on
// the place the player took it for.
export function stampCorner(place, width, height, size) {
  const view = fitTo(boundsOf(place.around.flatMap(r => r.geometry)), width, height, .9);
  const hidden = (geometry, left) => geometry.flat(2).filter(([x, y]) => {
    const px = width / 2 + (x - view.x) * view.scale, py = height / 2 - (y - view.y) * view.scale;
    return py < size && (left ? px < size : px > width - size);
  }).length;
  const cost = left =>
    hidden(place.geometry, left) * 1000 + (place.taken ? hidden(place.taken.geometry, left) * 1000 : 0) +
    place.around.reduce((sum, r) => sum + hidden(r.geometry, left), 0);
  return cost(true) < cost(false) ? 'left' : 'right';
}

// place: { geometry, label, around: [{ id, geometry }], taken: { geometry, label } | null }. shown runs from 0, the outline
// alone, to 1, the outline among its neighbours.
export function drawShape(c, place, { width, height, density = 1, view, shown = 0, ink = INK, names = true }) {
  const night = ink.theme === 'night', { x, y, scale } = view;
  c.setTransform(density, 0, 0, density, 0, 0);
  c.clearRect(0, 0, width, height);
  c.translate(width / 2, height / 2);
  c.scale(scale, -scale);
  c.translate(-x, -y);
  c.lineJoin = 'round';
  const line = (geometry, color, thickness, dash = []) => {
    c.strokeStyle = color;
    c.lineWidth = thickness / scale;
    c.setLineDash(dash.map(n => n / scale));
    trace(c, geometry, 'stroke');
    c.setLineDash([]);
  };
  const fill = (geometry, color) => {
    c.fillStyle = color;
    trace(c, geometry, 'fill', 'evenodd');
  };

  if (shown) {
    c.globalAlpha = shown;
    for (const { geometry } of place.around) {
      fill(geometry, ink.landTint);
      line(geometry, ink.countyLine, .9);
    }
    if (place.taken) {
      fill(place.taken.geometry, ink.extra);
      line(place.taken.geometry, ink.muted, 1.4, [5, 4]);
    }
    c.globalAlpha = 1;
  }

  // At night the outline glows like the coast; by day it is a cut-out in passport green. Its place on the map is gold.
  if (night) {
    c.shadowColor = ink.coast;
    c.shadowBlur = 14 * density * (1 - shown);
  }
  fill(place.geometry, night ? ink.land : ink.accent);
  c.shadowBlur = 0;
  if (shown) {
    c.globalAlpha = shown;
    fill(place.geometry, ink.answer);
    c.globalAlpha = 1;
  }
  line(place.geometry, shown > .5 ? ink.answerRim : night ? ink.coast : ink.stroke, 1.8);

  if (names && shown > .6) {
    const alpha = (shown - .6) / .4, { taken } = place;
    // The northern one of two has its name above, the other one below.
    const north = !taken || boundsOf(place.geometry)[3] >= boundsOf(taken.geometry)[3];
    if (taken) {
      mapText(c, taken.label, nameSpot(taken.geometry, taken.label, 13, scale, north), scale, {
        size: 13, color: ink.muted, halo: ink.halo, alpha
      });
    }
    mapText(c, place.label, nameSpot(place.geometry, place.label, 15, scale, !north), scale, {
      size: 15, color: night ? ink.answer : ink.answerRim, halo: ink.halo, alpha
    });
  }
}

export class ShapeMap {
  constructor(canvas) {
    this.canvas = canvas;
    this.place = null;
    this.sizes = new ResizeObserver(() => this.resize());
  }

  // The outline alone, in the middle of the sheet.
  ask(place) {
    this.place = place;
    this.answered = false;
    this.start = null;
    this.sizes.observe(this.canvas);
    this.resize();
  }

  // The same outline, on its way to where it belongs.
  reveal(place) {
    this.place = place;
    this.answered = true;
    this.start = reducedMotion() ? -Infinity : performance.now();
    this.render();
  }

  close() {
    this.sizes.disconnect();
    cancelAnimationFrame(this.frame);
    this.frame = undefined;
    this.place = null;
    this.canvas.width = this.canvas.height = 0;
  }

  resize() {
    const box = this.canvas.getBoundingClientRect();
    if (!box.width || !box.height || !this.place) return;
    this.density = Math.min(devicePixelRatio || 1, 2);
    this.width = box.width;
    this.height = box.height;
    this.canvas.width = Math.round(box.width * this.density);
    this.canvas.height = Math.round(box.height * this.density);
    // Setting the size empties the canvas, so it is drawn again at once.
    this.draw();
  }

  render() {
    if (!this.place || this.frame !== undefined) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = undefined;
      this.draw();
    });
  }

  draw() {
    const { place, width, height, density } = this;
    if (!place || !width) return;
    const near = fitTo(boundsOf(place.geometry), width, height, .74);
    let view = near, shown = 0;
    if (this.answered) {
      const t = Math.min(1, (performance.now() - this.start) / GLIDE), k = spring(t);
      const far = fitTo(boundsOf(place.around.flatMap(r => r.geometry)), width, height, .9);
      // The zoom goes by ratio, so it looks equally fast all the way.
      const scale = near.scale * (far.scale / near.scale) ** k;
      const share = far.scale === near.scale ? k : (1 / scale - 1 / near.scale) / (1 / far.scale - 1 / near.scale);
      view = { x: near.x + (far.x - near.x) * share, y: near.y + (far.y - near.y) * share, scale };
      shown = Math.min(1, t * 1.6);
      if (t < 1) this.render();
    }
    drawShape(this.canvas.getContext('2d'), place, { width, height, density, view, shown });
  }
}
