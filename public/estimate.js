// Live landmark estimate. While a stroke is being drawn it uses the raw ring; a finished stroke is measured by the
// scoring worker, which unions crossings and loops exactly as the official score does. A failed measurement is not
// remembered: the next look after a short pause asks again, so a dropped connection recovers without a reload.
export class StrokeAreas {
  constructor(measure, { retryMs = 2000, now = Date.now } = {}) {
    Object.assign(this, { measure, retryMs, now });
    this.entries = new WeakMap();
  }

  // { areaM2 } once measured, { pending: true } while the worker works, { failed: true } after an error.
  // onSettled(points) runs when an answer arrives for the stroke it was asked about; the caller checks it is still current.
  get(points, onSettled = () => {}) {
    const known = this.entries.get(points);
    if (known && known.length === points.length && !(known.failed && this.now() >= known.retryAt)) {
      return known;
    }
    const entry = { length: points.length, pending: true };
    this.entries.set(points, entry);
    Promise.resolve().then(() => this.measure(points.map(p => p.slice())))
      .then(areaM2 => {
        if (!Number.isFinite(areaM2)) throw new Error('面積無效');
        entry.areaM2 = areaM2;
      })
      .catch(() => {
        entry.failed = true;
        entry.retryAt = this.now() + this.retryMs;
      })
      .finally(() => {
        entry.pending = false;
        if (this.entries.get(points) === entry) onSettled(points);
      });
    return entry;
  }
}

// What the estimate box shows: a measured (or, while drawing or measuring, raw) area, "measuring" when the raw ring
// says nothing useful yet (a figure eight cancels itself out), or "unavailable" after a failure. Null means not circled.
export function shownArea(official, rawAreaM2) {
  if (official?.failed) return { unavailable: true };
  const areaM2 = official && !official.pending ? official.areaM2 : rawAreaM2;
  if (areaM2 > 1) return { areaM2 };
  return official?.pending ? { pending: true } : null;
}
