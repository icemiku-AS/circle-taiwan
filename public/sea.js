// The sea around the island, drawn like an old chart: shallow water along the coast, the names of the seas and a scatter of
// waves. Decoration only: it says nothing about the questions, and phones, which show little sea, get the shallows alone.
// Coordinates are TWD97 metres, like the rest of the map.
export const SEAS = [
  { name: '臺灣海峽', from: [146000, 2716000], to: [90000, 2586000] },
  { name: '太平洋', from: [398000, 2652000], to: [380000, 2564000] },
  { name: '巴士海峽', from: [282000, 2434000], to: [372000, 2430000] },
  { name: '東海', from: [396000, 2786000], to: [428000, 2786000] }
];
const SPACING = 44000;
const CLEAR_OF_LAND = 34000;
const CLEAR_OF_NAMES = 30000;
const FIELD = [-210000, 2300000, 710000, 2920000];

// Outer rings with a fixed budget of points: soft wide strokes do not need every bay.
export function shoreRings(land, budget = 1500) {
  const rings = land.map(polygon => polygon[0]).filter(ring => ring?.length > 3);
  const step = Math.max(1, Math.ceil(rings.reduce((sum, ring) => sum + ring.length, 0) / budget));
  return rings.map(ring => ring.length > step * 8 ? ring.filter((_, i) => i % step === 0) : ring);
}

const inside = ([x, y], ring) => {
  let odd = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i];
    const [bx, by] = ring[j];
    if (ay > y !== by > y && x < (bx - ax) * (y - ay) / (by - ay) + ax) odd = !odd;
  }
  return odd;
};

export const letters = sea => [...sea.name].map((char, i, all) => {
  const k = all.length > 1 ? i / (all.length - 1) : 0;
  return { char, at: [sea.from[0] + (sea.to[0] - sea.from[0]) * k, sea.from[1] + (sea.to[1] - sea.from[1]) * k] };
});

// Waves sit on a loose lattice, always in the same places, clear of the coast and of the names.
export function waveSpots(rings) {
  let seed = 20261223;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const names = SEAS.flatMap(letters).map(l => l.at);
  const spots = [];
  const near = (p, points, reach) => points.some(q => Math.hypot(p[0] - q[0], p[1] - q[1]) < reach);
  for (let row = 0, y = FIELD[1]; y < FIELD[3]; y += SPACING, row++) {
    for (let x = FIELD[0] + (row % 2 ? SPACING * .8 : 0); x < FIELD[2]; x += SPACING * 1.6) {
      const p = [x + (random() - .5) * SPACING * .7, y + (random() - .5) * SPACING * .5];
      const size = .8 + random() * .4;
      if (!near(p, names, CLEAR_OF_NAMES) && !rings.some(ring => inside(p, ring) || near(p, ring, CLEAR_OF_LAND))) {
        spots.push({ at: p, size, pair: random() < .4 });
      }
    }
  }
  return spots;
}

// The transform is already in metres; px is one screen pixel in metres.
export function paintShallows(c, rings, px, color) {
  c.save();
  c.strokeStyle = color;
  c.lineJoin = 'round';
  for (const [reach, alpha] of [[44, .1], [27, .14], [12, .2]]) {
    c.beginPath();
    for (const ring of rings) {
      c.moveTo(...ring[0]);
      for (let i = 1; i < ring.length; i++) c.lineTo(...ring[i]);
      c.closePath();
    }
    c.globalAlpha = alpha;
    c.lineWidth = 2 * reach * px;
    c.stroke();
  }
  c.restore();
}

// The transform is in screen pixels; screen() turns metres into pixels. Fades out as the map is zoomed in.
// One wave, 24 units wide, as an SVG path for the home sheet.
export const WAVE = 'M-12 0q4-4.4 8 0m0 0q4-4.4 8 0m0 0q4-4.4 8 0';

export function paintSeaMarks(c, spots, screen, scale, ink, strength, width, height) {
  const size = Math.max(18, Math.min(38, 12500 * scale));
  c.save();
  c.globalAlpha = strength;
  c.strokeStyle = c.fillStyle = ink;
  c.lineWidth = 1.4;
  c.lineCap = 'round';
  for (const spot of spots) {
    const [x, y] = screen(spot.at);
    const w = 8 * spot.size;
    if (x < -40 || y < -40 || x > width + 40 || y > height + 40) continue;
    for (const [dx, dy] of spot.pair ? [[0, 0], [w * 1.4, w * .9]] : [[0, 0]]) {
      c.beginPath();
      for (let i = -1; i < 2; i++) {
        c.moveTo(x + dx + i * w - w / 2, y + dy);
        c.quadraticCurveTo(x + dx + i * w, y + dy - w * .55, x + dx + i * w + w / 2, y + dy);
      }
      c.stroke();
    }
  }
  c.font = `700 ${size}px "Noto Serif TC", "Songti TC", "PMingLiU", serif`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  for (const sea of SEAS) {
    for (const { char, at } of letters(sea)) {
      const [x, y] = screen(at);
      c.fillText(char, x, y);
    }
  }
  c.restore();
}
