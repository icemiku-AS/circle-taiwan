// The map of the footprints page: the island with every town this player has been to coloured in, darker for a better score.
// Picking a county brings it near and draws its towns. Names are written only where the player has been, so the map never
// gives an answer away. Outlines are fetched when the page opens, one county at a time, and dropped when it closes.
import { regionAt } from '../shared/scoring.js';
import { mapText, placeNames } from './closeup.js';
import { stepOf } from './footprints.js';
import { trace } from './map.js';
import { reducedMotion } from './page.js';
import { paintShallows, shoreRings } from './sea.js';
import { INK } from './theme.js';

// Paler or deeper gold for the steps of stepOf; at night the towns light up like lamps, from a dim amber to full gold.
const GOLD = { day: ['#ecd8a8', '#e6bf6c', '#dc9a1e'], night: ['#5f5335', '#ab8b4f', '#ffd27a'] };
const GLIDE = 340;
const ease = t => t < .5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;

export class FootprintMap {
  // outline(key) fetches 'county' or 'town-<county>' as [{ id, geometry }]; onPick hears { county, town } or null for the sea.
  constructor(canvas, data, { outline, onPick }) {
    this.canvas = canvas;
    this.data = data;
    this.outline = outline;
    this.regions = new Map(data.regions.map(r => [r.id, r]));
    this.prints = {};
    this.county = this.town = null;
    this.isOpen = false;
    this.clear();
    canvas.addEventListener('click', e => onPick(this.placeAt(e)));
    this.sizes = new ResizeObserver(() => this.resize());
  }

  clear() {
    this.counties = [];
    this.towns = new Map();
    this.view = this.glide = null;
  }

  open(prints) {
    this.prints = prints;
    this.county = this.town = null;
    this.isOpen = true;
    this.clear();
    this.sizes.observe(this.canvas);
    this.resize();
    this.load('county', list => { this.counties = list; });
    const been = new Set(Object
      .keys(prints)
      .map(id => this.regions.get(id))
      .filter(r => r?.level === 'town')
      .map(r => r.county));
    for (const county of been) this.loadTowns(county);
  }

  close() {
    this.isOpen = false;
    this.sizes.disconnect();
    cancelAnimationFrame(this.frame);
    this.frame = undefined;
    this.clear();
    this.canvas.width = this.canvas.height = 0;
  }

  // What fails to arrive is left out; opening the page again asks for it once more.
  load(key, use) {
    const { towns } = this;
    this.outline(key).then(list => {
      if (!this.isOpen || towns !== this.towns) return;
      use(list.filter(({ id }) => this.regions.has(id)).map(({ id, geometry }) => {
        const { bounds, label } = this.regions.get(id);
        return { id, geometry, bounds, label };
      }));
      this.render();
    }).catch(() => { towns.delete(key.slice(5)); });
  }

  loadTowns(county) {
    if (this.towns.has(county)) return;
    this.towns.set(county, []);
    this.load(`town-${county}`, list => this.towns.set(county, list));
  }

  // Shows one county, or the whole island for null; town marks one town in it.
  show(county, town = null) {
    const moved = county !== this.county;
    this.county = county;
    this.town = town;
    if (county) this.loadTowns(county);
    if (!moved) {
      this.render();
      return;
    }
    const to = this.viewFor(county);
    if (reducedMotion() || !this.view) {
      this.view = to;
      this.glide = null;
    } else {
      this.glide = { from: this.view, to, start: performance.now() };
    }
    this.render();
  }

  viewFor(county) {
    const [x0, y0, x1, y1] = this.regions.get(county)?.bounds || this.data.bounds;
    // The caption of an open county lies on the foot of the map.
    const foot = county ? 46 : 0, room = county ? .88 : .94;
    const scale = Math.min(this.width / (x1 - x0), (this.height - foot) / (y1 - y0)) * room;
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2 - foot / 2 / scale, scale };
  }

  resize() {
    const box = this.canvas.getBoundingClientRect();
    if (!box.width || !box.height) return;
    this.density = Math.min(devicePixelRatio || 1, 2);
    this.width = box.width;
    this.height = box.height;
    this.canvas.width = Math.round(box.width * this.density);
    this.canvas.height = Math.round(box.height * this.density);
    this.glide = null;
    this.view = this.viewFor(this.county);
    // Setting the size empties the canvas, so it is drawn again at once.
    this.draw();
  }

  // The county under a press, and the town as well once its county is open.
  placeAt(event) {
    if (!this.view) return null;
    const box = this.canvas.getBoundingClientRect(), { x, y, scale } = this.view;
    const point = [
      x + (event.clientX - box.left - box.width / 2) / scale,
      y - (event.clientY - box.top - box.height / 2) / scale
    ];
    const county = regionAt(point, this.counties)?.id;
    if (!county) return null;
    return { county, town: county === this.county ? regionAt(point, this.towns.get(county))?.id || null : null };
  }

  render() {
    if (!this.isOpen || this.frame !== undefined) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = undefined;
      this.draw();
    });
  }

  step() {
    const { glide } = this;
    if (!glide) return;
    const t = Math.min(1, (performance.now() - glide.start) / GLIDE);
    const k = ease(t);
    const { from, to } = glide;
    this.view = {
      x: from.x + (to.x - from.x) * k,
      y: from.y + (to.y - from.y) * k,
      scale: from.scale * (to.scale / from.scale) ** k
    };
    if (t < 1) {
      this.render();
    } else {
      this.view = to;
      this.glide = null;
    }
  }

  draw() {
    if (!this.isOpen || !this.view) return;
    this.step();
    const c = this.canvas.getContext('2d'), { x, y, scale } = this.view, px = 1 / scale;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = INK.sea;
    c.fillRect(0, 0, this.canvas.width, this.canvas.height);
    c.setTransform(
      scale * this.density,
      0,
      0,
      -scale * this.density,
      this.canvas.width / 2 - x * scale * this.density,
      this.canvas.height / 2 + y * scale * this.density
    );
    c.lineJoin = 'round';
    this.shore ||= shoreRings(this.data.land);
    if (INK.shallow) paintShallows(c, this.shore, px * .6, INK.shallow);
    c.fillStyle = INK.landTint;
    trace(c, this.data.land, 'fill', 'nonzero');
    this.drawPrints(c, px);
    this.drawLines(c, px);
    if (this.county && !this.glide) this.drawNames(c);
  }

  drawPrints(c, px) {
    const gold = GOLD[INK.theme];
    // A county that was right as a whole is tinted under its towns.
    c.fillStyle = INK.answer;
    for (const county of this.counties) {
      const step = stepOf(this.prints[county.id]);
      if (!step) continue;
      c.globalAlpha = .06 + step * .05;
      trace(c, county.geometry, 'fill', 'nonzero');
    }
    c.globalAlpha = 1;
    for (const towns of this.towns.values()) {
      for (const town of towns) {
        const step = stepOf(this.prints[town.id]);
        if (!step) continue;
        c.fillStyle = gold[step - 1];
        trace(c, town.geometry, 'fill', 'nonzero');
      }
    }
    if (!this.county) return;
    c.fillStyle = INK.veil;
    for (const county of this.counties) {
      if (county.id !== this.county) trace(c, county.geometry, 'fill', 'nonzero');
    }
    const town = this.towns.get(this.county)?.find(t => t.id === this.town);
    if (!town) return;
    c.strokeStyle = INK.mine;
    c.lineWidth = 4 * px;
    trace(c, town.geometry, 'stroke');
  }

  drawLines(c, px) {
    if (this.county) {
      c.strokeStyle = INK.countyLine;
      c.lineWidth = px;
      c.setLineDash([4 * px, 3 * px]);
      for (const town of this.towns.get(this.county) || []) trace(c, town.geometry, 'stroke');
      c.setLineDash([]);
    }
    c.strokeStyle = INK.countyLine;
    c.lineWidth = px;
    for (const county of this.counties) trace(c, county.geometry, 'stroke');
    c.strokeStyle = INK.coast;
    c.lineWidth = 1.2 * px;
    if (INK.glow) {
      c.shadowColor = INK.coast;
      c.shadowBlur = 6 * this.density;
    }
    trace(c, this.data.land, 'stroke');
    c.shadowBlur = 0;
    const chosen = this.counties.find(county => county.id === this.county);
    if (!chosen) return;
    c.strokeStyle = INK.scopeEasy;
    c.lineWidth = 2 * px;
    trace(c, chosen.geometry, 'stroke');
  }

  drawNames(c) {
    const { x, y, scale } = this.view, towns = this.towns.get(this.county) || [];
    const been = towns.filter(town => stepOf(this.prints[town.id])).map(town => ({ town }));
    const wide = this.width / 2 / scale, high = this.height / 2 / scale;
    const names = placeNames(towns, [x - wide, y - high, x + wide, y + high], scale, {
      first: been,
      most: been.length,
      size: 12
    });
    for (const { text, at, size } of names) {
      mapText(c, text, at, scale, { size, color: INK.ink, halo: INK.halo });
    }
  }
}
