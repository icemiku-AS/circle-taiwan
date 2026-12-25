// A finished question seen from close by: how near the map goes, the names of the towns around it, and the island in a corner
// with the place marked on it. The reveal, the small maps on the results page and the score picture share these rules, so the
// same answer looks the same everywhere. Distances are metres on the ground, sizes are screen pixels.
import { trace } from './map.js';
import { regionAt } from '../shared/scoring.js';

// Close enough to tell two pins apart, far enough for a coast, a river or a few towns to say where it is.
const NEAR = 14000, FINEST = 40;
// Nobody answered: a wider look, since there is no miss to see. A slice of the question's own map caps both, so a village or a
// county game never backs away from its own ground.
const ALONE = 30000, SLICE = .22;
// Seen this large, the island in the corner would only repeat the map; town lines and names give way when they get too small.
const ISLAND_SHARE = .42, TOWNS_FADE = [212, 218];
const HEAD = 42, clamp = (n, low = 0, high = 1) => Math.max(low, Math.min(high, n));

export function boxOf(target, points, targetPoint) {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const ring of [...(target || []).flat(), points || [], targetPoint ? [targetPoint] : []]) {
    for (const [x, y] of ring) {
      box[0] = Math.min(box[0], x);
      box[1] = Math.min(box[1], y);
      box[2] = Math.max(box[2], x);
      box[3] = Math.max(box[3], y);
    }
  }
  return box;
}

// The part of the map to show: everything marked, with room for the pins that stand on it, and nothing hidden under `covers`
// (boxes [x, y, width, height] that lie on the map). pins are the marks with a pin; near 0 keeps the wide look of a question
// still being answered. named pins carry a player's name, so they need more room to the sides. cost tells how much stays covered, to choose between two places for something.
export function closeUp(
  { target, points = [], targetPoint, pins = [] },
  [width, height],
  extent,
  { covers = [], near = NEAR, named = false } = {}
) {
  const box = boxOf(target, points, targetPoint);
  const span = Math.min(width, height);
  const whole = Math.max(extent[2] - extent[0], extent[3] - extent[1]);
  if (!box.every(Number.isFinite) || !(span > 0)) return { frame: extent.slice(), scale: 0, cost: 0 };
  const least = Math.min(!points.length ? ALONE : near ? Math.max(near, FINEST * span) : Infinity, SLICE * whole);
  const most = span / least;
  const strokes = points.length > 2 ? points : [];
  const outline = (target || []).flatMap(polygon => polygon[0]);
  const fit = ([top, right, bottom, left]) => {
    const w = Math.max(span * .3, width - left - right);
    const h = Math.max(span * .3, height - top - bottom);
    const scale = Math.min(w / Math.max(1, box[2] - box[0]), h / Math.max(1, box[3] - box[1]), most);
    const x = box[0] - (left + (w - (box[2] - box[0]) * scale) / 2) / scale;
    const y = box[3] + (top + (h - (box[3] - box[1]) * scale) / 2) / scale;
    const at = ([px, py]) => [(px - x) * scale, (y - py) * scale];
    const under = ([cx, cy, cw, ch], [px, py], pad = 0) =>
      px > cx - pad && px < cx + cw + pad && py > cy - pad && py < cy + ch + pad;
    const heads = pins.map(at);
    const hidden = covers.map(cover =>
      heads.filter(([px, py]) =>
        under(cover, [px, py - 20], named ? 26 : 13) || under(cover, [px, py])).length + [strokes, outline].reduce(
          (n, list) => n + (list.length ? list.filter(p => under(cover, at(p))).length / list.length : 0),
          0
        ));
    return {
      frame: [x, y - height / scale, x + width / scale, y],
      scale,
      heads,
      hidden,
      cost: hidden.reduce((a, b) => a + b, 0) * 2 + Math.log(most / scale)
    };
  };
  // A pin's head needs room above its point; a circle around a landmark usually has it already.
  const roomy = ([top, ...rest]) => {
    let now;
    for (let tries = 0; tries < 4; tries++) {
      now = fit([top, ...rest]);
      const short = Math.max(0, ...now.heads.map(([, y]) => HEAD - y));
      if (short < 1) break;
      top += short;
    }
    return now;
  };
  const settle = (edges, tries) => {
    const now = roomy(edges);
    const worst = now.hidden.reduce((at, n, i) => n > .04 && (at < 0 || n > now.hidden[at]) ? i : at, -1);
    if (worst < 0 || !tries) return now;
    const [x, y, w, h] = covers[worst], aside = edges.slice(), over = edges.slice();
    if (x + w / 2 < width / 2) {
      aside[3] = Math.max(aside[3], x + w + 14);
    } else {
      aside[1] = Math.max(aside[1], width - x + 14);
    }
    if (y + h / 2 < height / 2) {
      over[0] = Math.max(over[0], y + h + (now.heads.length ? HEAD : 8));
    } else {
      over[2] = Math.max(over[2], height - y + 8);
    }
    return [now, settle(aside, tries - 1), settle(over, tries - 1)].reduce((a, b) => b.cost < a.cost - .01 ? b : a);
  };
  const edge = Math.max(10, span * .1);
  const { frame, scale, cost } = settle([edge, edge * 1.2, edge, edge * 1.2], 2);
  return { frame, scale, cost };
}

// Two pins too close together lean apart, each standing on its own point, and straighten up as the map comes nearer.
// Returns how far a leans (radians, to the left when positive); b leans just as far the other way.
export function leanFrom(a, b, scale) {
  if (!a || !b) return 0;
  return (a[0] <= b[0] ? 1 : -1) * .62 * clamp((44 - Math.hypot(a[0] - b[0], a[1] - b[1]) * scale) / 16);
}

// The pin of a landmark just outside a circle leans away from the line, unless the line runs below it, where no pin stands.
export function leanFromLine(detail, point, scale) {
  const line = detail?.hit === false && detail.nearestPoint;
  if (!line || !point) return 0;
  return leanFrom(point, line, scale) * 1.5 * clamp(((line[1] - point[1]) * scale + 12) / 12);
}

export const townsShow = scale => clamp((TOWNS_FADE[1] - 1 / scale) / (TOWNS_FADE[1] - TOWNS_FADE[0]));
export const showsIsland = (frame, bounds) => frame[3] - frame[1] < (bounds[3] - bounds[1]) * ISLAND_SHARE;
const meets = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

// The counties a frame really shows a part of: a county's box alone would fetch half the island next to 南投.
export function countiesIn(frame, counties) {
  const near = counties.filter(({ geometry }) => geometry.some(([ring]) => ring.some(([x, y]) =>
    x > frame[0] && x < frame[2] && y > frame[1] && y < frame[3])));
  const found = new Set(near.map(c => c.id));
  const others = counties.filter(c => !found.has(c.id));
  // No border in sight: the frame lies inside one county.
  const inside = others.length && regionAt([(frame[0] + frame[2]) / 2, (frame[1] + frame[3]) / 2], others);
  if (inside) found.add(inside.id);
  return [...found];
}

// The towns of some counties as thin outlines, about 30 KB a county; the last few counties stay unpacked. load fetches one.
export function townPacks(load, most = 8) {
  const packs = new Map();
  return Object.assign(async counties => (await Promise.all(counties.map(county => {
    const pack = packs.get(county) || load(`town-${county}`).catch(error => {
      packs.delete(county);
      throw error;
    });
    packs.delete(county);
    packs.set(county, pack);
    while (packs.size > most) packs.delete(packs.keys().next().value);
    return pack;
  }))).flat(), { packs });
}

// Where to write the names of the towns in a frame: inside each town, clear of its borders, of everything marked and of what
// lies on the map. first: towns named before the others, in their own colours; then the roomiest ones, up to `most` names.
export function placeNames(towns, frame, scale, options = {}) {
  const { first = [], most = 6, size = 12, covers = [], pins = [], lines = [], near = null } = options;
  const wanted = first.filter((entry, i) => entry.town && first.findIndex(other => other.town === entry.town) === i);
  if (!wanted.length && !most) return [];

  const width = (frame[2] - frame[0]) * scale;
  const height = (frame[3] - frame[1]) * scale;
  const at = ([x, y]) => [(x - frame[0]) * scale, (frame[3] - y) * scale];
  const seen = towns.filter(town => meets(town.bounds, frame));
  // With no room for further names, a small map asks each spot only about the one or two towns it will name.
  const named = wanted.map(entry => entry.town);
  const candidates = most <= wanted.length ? seen.filter(town => named.includes(town)) : seen;
  const cells = gridOf(width, height).map(([x, y]) => {
    const town = regionAt([frame[0] + x / scale, frame[3] - y / scale], candidates);
    return { x, y, town };
  });

  const taken = covers.slice();
  for (const pin of pins) {
    const [x, y] = at(pin);
    taken.push([x - 15, y - HEAD, 30, HEAD + 4]);
  }
  const dots = lines.flatMap(line => dotsAlong(line.map(at)));
  const goal = near && at(near);

  const isFree = (x, y, halfWidth, halfHeight) => {
    if (x - halfWidth < 4 || x + halfWidth > width - 4) return false;
    if (y - halfHeight < 4 || y + halfHeight > height - 4) return false;
    const covered = taken.some(([left, top, w, h]) =>
      x + halfWidth > left - 5 && x - halfWidth < left + w + 5 &&
      y + halfHeight > top - 3 && y - halfHeight < top + h + 3);
    if (covered) return false;
    return !dots.some(([dotX, dotY]) => Math.abs(dotX - x) < halfWidth + 2 && Math.abs(dotY - y) < halfHeight + 2);
  };
  // The best spot inside a town. A wanted town may be named in a tight place, but not far from the answer.
  const bestSpot = (town, isWanted) => {
    const halfWidth = [...town.label].length * size / 2 + 3;
    const halfHeight = size * .72;
    const others = cells.filter(cell => cell.town !== town);
    const leastRoom = isWanted ? 0 : size * .8;
    let best = null;
    for (const { x, y, town: here } of cells) {
      if (here !== town || !isFree(x, y, halfWidth, halfHeight)) continue;
      let room = 60;
      for (const other of others) {
        room = Math.min(room, Math.max(Math.abs(other.x - x) - halfWidth * .55, Math.abs(other.y - y)));
      }
      if (room < leastRoom) continue;
      const away = goal && isWanted ? Math.hypot(goal[0] - x, goal[1] - y) * .35 : 0;
      const value = room - away;
      if (!best || value > best.value) best = { x, y, halfWidth, halfHeight, room, value };
    }
    return best;
  };

  const names = [];
  const write = (town, color, spot) => {
    if (!spot) return;
    const { x, y, halfWidth, halfHeight } = spot;
    taken.push([x - halfWidth - 5, y - halfHeight - 4, halfWidth * 2 + 10, halfHeight * 2 + 8]);
    names.push({ text: town.label, color, at: [frame[0] + x / scale, frame[3] - y / scale], size });
  };
  for (const { town, color } of wanted) write(town, color, bestSpot(town, true));
  if (candidates !== seen || names.length >= most) return names;

  const roomiest = seen
    .filter(town => !named.includes(town))
    .map(town => ({ town, spot: bestSpot(town, false) }))
    .filter(entry => entry.spot)
    .sort((a, b) => b.spot.room - a.spot.room);
  for (const { town } of roomiest) {
    if (names.length >= most) break;
    // Looked up again: a name written meanwhile may have taken the spot.
    write(town, null, bestSpot(town, false));
  }
  return names;
}

// About 520 spots spread evenly over a map of this size.
function gridOf(width, height) {
  const step = Math.max(9, Math.sqrt(width * height / 520));
  const spots = [];
  for (let y = step / 2; y < height; y += step) {
    for (let x = step / 2; x < width; x += step) spots.push([x, y]);
  }
  return spots;
}

// Points every seven pixels along a line, so names can keep clear of it.
function dotsAlong(points) {
  const dots = [];
  for (let i = 1; i < points.length; i++) {
    const [fromX, fromY] = points[i - 1], [toX, toY] = points[i];
    const count = Math.max(1, Math.min(80, Math.ceil(Math.hypot(toX - fromX, toY - fromY) / 7)));
    for (let k = 0; k <= count; k++) {
      dots.push([fromX + (toX - fromX) * k / count, fromY + (toY - fromY) * k / count]);
    }
  }
  return dots;
}

// Text that stays readable over lines, upright on a map whose y axis points up.
export function mapText(c, text, [x, y], scale, { size, color, halo, alpha = 1, align = 'center' }) {
  c.save();
  c.translate(x, y);
  c.scale(1 / scale, -1 / scale);
  c.font = `700 ${size}px "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif`;
  c.textAlign = align;
  c.textBaseline = 'middle';
  c.lineJoin = 'round';
  c.globalAlpha = alpha * .8;
  c.strokeStyle = halo;
  c.lineWidth = size * .3;
  c.strokeText(text, 0, 0);
  c.globalAlpha = alpha;
  c.fillStyle = color;
  c.fillText(text, 0, 0);
  c.restore();
}

// How far off, written beside the dashed line: null when the line is too short to carry it. box is its place in screen pixels
// from the middle of the line, for whatever has to keep clear of it.
export function gapLabel(line, text, scale, size = 13) {
  if (!line || !text) return null;
  const [a, b] = line;
  const dx = (b[0] - a[0]) * scale;
  const dy = (b[1] - a[1]) * scale;
  const length = Math.hypot(dx, dy);
  const wide = text.length * size * .56;
  if (length < wide + 34) return null;
  // Off to the upper side of the line, far enough for a steep line to miss the words.
  const side = dx >= 0 ? 1 : -1;
  const nx = -dy / length * side;
  const ny = dx / length * side;
  const off = Math.abs(nx) * wide / 2 + Math.abs(ny) * size * .6 + 5;
  return { text, size, at: [(a[0] + b[0]) / 2 + nx * off / scale, (a[1] + b[1]) / 2 + ny * off / scale], wide };
}

export function paintNames(c, names, scale, ink, alpha = 1) {
  for (const n of names) {
    mapText(c, n.text, n.at, scale, {
      size: n.size,
      color: n.color || ink.muted,
      halo: ink.halo,
      alpha: alpha * (n.color ? 1 : .9)
    });
  }
}

// The town lines of a frame, and the answer's own town tinted in gold, the colour of an answer in every game.
export function paintTowns(c, towns, frame, scale, ink, { alpha = 1, lines = true, home = null } = {}) {
  c.save();
  c.lineJoin = 'round';
  if (home) {
    c.globalAlpha = alpha * (ink.theme === 'night' ? .13 : .17);
    c.fillStyle = ink.answer;
    trace(c, home.geometry, 'fill', 'nonzero');
  }
  if (lines) {
    c.globalAlpha = alpha * .8;
    c.strokeStyle = ink.countyLine;
    c.lineWidth = 1 / scale;
    c.setLineDash([4 / scale, 3 / scale]);
    for (const t of towns) {
      if (meets(t.bounds, frame)) trace(c, t.geometry, 'stroke');
    }
    c.setLineDash([]);
  }
  if (home) {
    c.globalAlpha = alpha * .55;
    c.strokeStyle = ink.answer;
    c.lineWidth = 1.5 / scale;
    trace(c, home.geometry, 'stroke');
  }
  c.restore();
}

// The corner of the map that is left for the island, [x, y, height], or null when it does not fit. corner is where it would
// like to be; a stamp in that corner moves it to the side and makes it smaller, anything else moves it down.
export function islandCorner(bounds, { corner: [left, top], height, stamp = null, above = [], below = null, floor }) {
  let x = left, y = top, high = height;
  const hits = box => {
    if (!box) return false;
    const [boxX, boxY, boxWidth, boxHeight] = box;
    const wide = islandWidth(bounds, high);
    return boxX < x + wide + 6 && boxX + boxWidth > x - 6 && boxY < y + high + 6 && boxY + boxHeight > y - 6;
  };
  if (hits(stamp)) {
    x = stamp[0] + stamp[2] + 8;
    high = Math.min(high, 78);
  }
  for (const box of above) {
    if (hits(box)) y = box[1] + box[3] + 8;
  }
  const fits = high >= 58 && !hits(below) && y + high < floor - 8;
  return fits ? [x, y, high] : null;
}

// Starts a download unless it is done or under way. Only a success is recorded: after a failure the next look asks again.
// store: { done: Set, pending: Map, version }, version counts what has arrived.
export function fetchOnce(store, key, load, use) {
  if (store.done.has(key) || store.pending.has(key)) return;
  const task = load().then(value => {
    use(value);
    store.done.add(key);
    store.version++;
  }).catch(() => { /* Whatever fails to load is left out of the picture. */ });
  store.pending.set(key, task.finally(() => store.pending.delete(key)));
}

// The island on a small card, [x, y] its top left corner and height its full height; a frame on it marks what the map shows.
export const islandWidth = (bounds, height) => (height - 10) * (bounds[2] - bounds[0]) / (bounds[3] - bounds[1]) + 12;

export function paintIsland(c, { land, bounds }, frame, [x, y], height, ink, { density = 1, alpha = 1 } = {}) {
  const [x0, y0, x1, y1] = bounds;
  const tall = (height - 10) * density;
  const k = tall / (y1 - y0);
  const wide = islandWidth(bounds, height) * density;
  const high = height * density;
  c.save();
  c.globalAlpha = alpha * .92;
  c.beginPath();
  if (c.roundRect) {
    c.roundRect(x, y, wide, high, 7 * density);
  } else {
    c.rect(x, y, wide, high);
  }
  c.fillStyle = ink.card;
  c.fill();
  c.globalAlpha = alpha;
  c.strokeStyle = ink.rule;
  c.lineWidth = density;
  c.stroke();
  c.clip();
  c.translate(x + (wide - (x1 - x0) * k) / 2, y + 5 * density + tall);
  c.scale(k, -k);
  c.translate(-x0, -y0);
  c.fillStyle = ink.countyLine;
  trace(c, land, 'fill', 'nonzero');
  const side = Math.max(frame[2] - frame[0], frame[3] - frame[1], 8 * density / k);
  const room = 3.5 * density / k;
  // The mark stays whole at the ends of the island.
  const cx = clamp((frame[0] + frame[2]) / 2, x0 + side / 2 - room, x1 - side / 2 + room);
  const cy = clamp((frame[1] + frame[3]) / 2, y0 + side / 2 - room, y1 - side / 2 + room);
  c.strokeStyle = ink.mine;
  c.lineWidth = 2 * density / k;
  c.strokeRect(cx - side / 2, cy - side / 2, side, side);
  c.restore();
}
