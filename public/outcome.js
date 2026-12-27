// What a finished single-player game is measured by, and the best of each kind kept on this device.
// Survival and the lightning round count questions, runs over a whole set (every county, every town of one) race the clock, the rest average their scores.
import { BLITZ, RULES_VERSION, SURVIVAL, isMiss, isTimed, roundScore, roundTime, scoreKind } from '../shared/rules.js';
import { localStore } from './storage.js';

export const measureOf = settings =>
  ({ [SURVIVAL]: 'survival', [BLITZ]: 'blitz' })[settings.count] || (isTimed(settings) ? 'time' : 'score');

export function outcome(settings, results) {
  const total = results.length;
  const sum = pick => results.reduce((n, r) => n + (pick(r) || 0), 0);
  return {
    measure: measureOf(settings),
    kind: scoreKind(settings),
    total,
    right: results.filter(r => !isMiss(r, settings.challenge)).length,
    score: total ? roundScore(sum(r => r.score) / total) : 0,
    time: roundTime(sum(r => r.elapsed))
  };
}

// Scores show one decimal, and only a perfect one reads 100.
export const shownScore = value => value < 100 ? Math.min(99.9, Math.round(value * 10) / 10) : value;

// Positive when a beats b. A race is won by getting more right and then by the clock, so a fast run of guesses is no record.
// Scores count as shown: two that read the same are level, and the quicker one wins.
export function compareOutcomes(a, b) {
  if (['survival', 'blitz'].includes(a.measure)) return a.right - b.right;
  return (a.measure === 'time' ? a.right - b.right : Math.round((shownScore(a.score) - shownScore(b.score)) * 10)) ||
    b.time - a.time;
}

export const clockText = (seconds, tenths = true) => {
  const n = tenths ? Math.round(seconds * 10) / 10 : Math.floor(seconds);
  const minutes = Math.floor(n / 60);
  return `${minutes}:${(n - minutes * 60).toFixed(tenths ? 1 : 0).padStart(tenths ? 4 : 2, '0')}`;
};

export const durationText = seconds =>
  seconds < 60
    ? `${seconds.toFixed(1)} 秒`
    : `${Math.floor(Math.round(seconds * 10) / 600)} 分 ${((Math.round(seconds * 10) % 600) / 10).toFixed(1)} 秒`;

export const BEST_KEY = 'circle-best';
const LIMIT = 300;
const gameKey = s => [s.play, s.challenge, s.difficulty, s.scope, s.county, s.town, s.pool, s.count].join('|');

function readAll(storage) {
  try {
    const value = JSON.parse(storage?.getItem(BEST_KEY) || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

// Files a finished game and returns the best before it: { best, record }. The first game of a kind sets the mark without being
// called a record, a game with nothing right leaves no mark, and marks made under other scoring rules no longer count.
export function keepBest(settings, result, storage = localStore(), now = Date.now()) {
  const all = readAll(storage);
  const key = gameKey(settings);
  const stored = all[key];
  const numbers = ['right', 'score', 'time'];
  const best = stored?.rules === RULES_VERSION && numbers.every(n => Number.isFinite(stored[n]))
    ? { ...result, ...Object.fromEntries(numbers.map(n => [n, stored[n]])) }
    : null;
  const worth = result.measure === 'score' ? result.score > 0 : result.right > 0;
  const record = Boolean(best) && worth && compareOutcomes(result, best) > 0;
  if (worth && (!best || record)) {
    all[key] = { rules: RULES_VERSION, right: result.right, score: result.score, time: result.time, at: now };
    const kept = Object.entries(all).sort((a, b) => (b[1]?.at || 0) - (a[1]?.at || 0)).slice(0, LIMIT);
    try {
      storage?.setItem(BEST_KEY, JSON.stringify(Object.fromEntries(kept)));
    } catch { /* No record is kept when storage is blocked. */ }
  }
  return { best, record };
}
