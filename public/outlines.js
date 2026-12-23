// Compact outlines for display. A region's exact geometry stays with the scoring engine; the map draws a thinned copy whose
// lines never stray more than the given metres, stored as whole-metre steps between points (about a tenth of the download).
export function thinRing(ring, metres) {
  const keep = new Uint8Array(ring.length), stack = [[0, ring.length - 1]]; keep[0] = keep[ring.length - 1] = 1;
  while (stack.length) {
    const [from, to] = stack.pop(), [ax, ay] = ring[from], [bx, by] = ring[to], dx = bx - ax, dy = by - ay, length = dx * dx + dy * dy;
    let far = metres * metres, at = -1;
    for (let i = from + 1; i < to; i++) {
      const [x, y] = ring[i], t = length ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length)) : 0, gap = (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2;
      if (gap > far) { far = gap; at = i; }
    }
    if (at > 0) { keep[at] = 1; stack.push([from, at], [at, to]); }
  }
  return ring.filter((_, i) => keep[i]);
}
// Which answer pack holds a region: all landmarks together, a town's villages together, and one each for counties and towns.
export const packKey = r => r.level === 'landmark' ? 'landmark' : r.level === 'village' ? `village-${r.town}` : `${r.level}-${r.id}`;
export function packRing(ring) {
  const steps = []; let x = 0, y = 0;
  for (const point of ring) { const [px, py] = point.map(Math.round); steps.push(px - x, py - y); x = px; y = py; }
  return steps;
}
export function unpackRing(steps) {
  const ring = []; let x = 0, y = 0;
  for (let i = 0; i < steps.length; i += 2) ring.push([x += steps[i], y += steps[i + 1]]);
  return ring;
}
// Specks smaller than the tolerance collapse to a line or a point; an island keeps at least its triangle, a hole just goes.
const thinPolygon = (polygon, metres) => polygon.map((ring, i) => { const thin = thinRing(ring, metres); return thin.length >= 4 ? thin : i ? null : ring; }).filter(Boolean);
export const packGeometry = (geometry, metres) => geometry.map(polygon => thinPolygon(polygon, metres).map(packRing));
export const unpackGeometry = packed => packed.map(polygon => polygon.map(unpackRing));
