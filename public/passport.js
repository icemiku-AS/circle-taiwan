// Passport stamps: one verdict per round, shared by the reveal, the results page and the copied text.
const PERFECT = { tier: 'perfect', label: '神準' };
const GREAT = { tier: 'great', label: '精準' };

export function stampVerdict(result, challenge = 'county') {
  if (!result) return { tier: 'none', label: '未作答' };
  if (result.voided || result.status === 'calculation_failed') return { tier: 'void', label: '作廢' };
  if (result.status === 'skipped') return { tier: 'skip', label: '跳過' };
  if (['unanswered', 'forced_missing'].includes(result.status)) return { tier: 'none', label: '未作答' };
  if (result.status === 'invalid') return { tier: 'none', label: '無效' };
  const score = Number.isFinite(result.score) ? result.score : 0;
  // Tapped regions are right (100) or wrong (0); tapped places go by distance. The score alone tells.
  if (challenge === 'tap') {
    return score >= 100 ? { tier: 'perfect', label: '答對' } : { tier: 'miss', label: '答錯' };
  }
  if (challenge === 'pin') {
    return score >= 90
      ? PERFECT
      : score >= 75
        ? GREAT
        : score >= 50
          ? { tier: 'hit', label: '接近' }
          : score >= 20 ? { tier: 'near', label: '偏了' } : { tier: 'miss', label: '太遠' };
  }
  if (challenge === 'landmark') {
    // Multiplayer tables omit the landmark detail; a hit always scores at least the floor, a miss scores 0.
    const hit = result.landmark ? result.landmark.hit : score > 0;
    if (hit == null) return { tier: 'none', label: '無效' };
    if (!hit) return { tier: 'miss', label: '未中' };
    return score >= 90 ? PERFECT : score >= 75 ? GREAT : { tier: 'hit', label: '命中' };
  }
  if (score <= 0) return { tier: 'miss', label: '未中' };
  return score >= 90
    ? PERFECT
    : score >= 75 ? GREAT : score >= 50 ? { tier: 'hit', label: '到此一遊' } : { tier: 'near', label: '擦身而過' };
}

export const TIER_EMOJI = Object.freeze({
  perfect: '🟩',
  great: '🟨',
  hit: '🟧',
  near: '🟥',
  miss: '⬜',
  skip: '⬜',
  none: '⬜',
  void: '▫️'
});

// Challenge links name a stamp by its place in this list.
export const TIERS = Object.freeze(Object.keys(TIER_EMOJI));

export function stampGrid(results, challenge) {
  return results.map(r => TIER_EMOJI[stampVerdict(r, challenge).tier]).join('');
}

export function shareText({ heading, results, challenge, summary, url }) {
  return [heading, stampGrid(results, challenge), summary, url].filter(Boolean).join('\n');
}

export function stampDate(date = new Date()) {
  const pad = n => String(n).padStart(2, '0');
  return `${date.getFullYear()}.${pad(date.getMonth() + 1)}.${pad(date.getDate())}`;
}

// A stable tilt per question keeps each stamp looking hand-pressed without changing on re-render.
export function stampTilt(id = '') {
  let h = 2166136261;
  for (const char of String(id)) h = Math.imul(h ^ char.codePointAt(0), 16777619);
  return -12 + ((h >>> 0) % 19);
}

// The largest ring, thinned to at most maxPoints, as an SVG path fitted into width × height (y flipped to screen).
export function islandPath(land, bounds, width, height, maxPoints = 600, padding = 4) {
  const ring = land.flat().reduce((best, r) => r.length > best.length ? r : best, []);
  if (!ring.length) return '';
  const step = Math.max(1, Math.ceil(ring.length / maxPoints));
  const scale = Math.min(
    (width - padding * 2) / (bounds[2] - bounds[0]),
    (height - padding * 2) / (bounds[3] - bounds[1])
  );
  const ox = (width - (bounds[2] - bounds[0]) * scale) / 2;
  const oy = (height - (bounds[3] - bounds[1]) * scale) / 2;
  const points = [];
  for (let i = 0; i < ring.length; i += step) points.push(ring[i]);
  return 'M'
    + points.map(([x, y]) =>
      `${(ox + (x - bounds[0]) * scale).toFixed(1)} ${(oy + (bounds[3] - y) * scale).toFixed(1)}`).join('L')
    + 'Z';
}
