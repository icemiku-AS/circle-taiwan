export const RULES_VERSION = 'circle-taiwan-1.3';
export const TIMES = [10, 20, 30, 45, 60];
export const COUNTS = { single: [5, 10], multi: [1, 3, 5, 10] };
// Multiplayer default per challenge: finer regions and landmarks need more time to find.
export const CHALLENGE_SECONDS = { county: 20, town: 30, village: 30, landmark: 30 };
// Two ways to answer: circle the place, or tap it (one pin, no drawing). Tapping is quicker, so its rounds default to less time.
export const PLAYS = ['circle', 'tap'];
export const TAP_SECONDS = { county: 10, town: 20, village: 20, landmark: 20 };
export const isTap = s => s?.play === 'tap';
// How a round's score reads: an overlap percentage for circled regions, points for everything else.
// 'tap' is a tapped region (right or wrong), 'pin' a tapped place (nearer is better).
// Towns of the whole island: 349 of them, most a few pixels wide on a phone. So every question is played inside its own
// county, which the question names anyway: the map flies there. Tap games draw that county's towns; circle games only the
// county's own outline. Expert questions leave the county out, so flying there would give half the answer away: they stay on
// the bare island, where a tap goes by distance.
const islandTowns = s => s?.challenge === 'town' && s.scope === 'mainland';
export const roams = s => islandTowns(s) && s.difficulty !== 'hard';
export const scoreKind = s => !isTap(s) ? s?.challenge : s.challenge === 'landmark' || (islandTowns(s) && s.difficulty === 'hard') ? 'pin' : 'tap';
export const inPoints = kind => ['landmark', 'tap', 'pin'].includes(kind);
// Single-player round-the-island run: every county once, timed in total.
export const COUNTY_TOUR = 19;
// Single-player survival: questions keep coming until the third miss or the pool runs out.
export const SURVIVAL = 50;
export const SURVIVAL_LIVES = 3;
// Single-player sweep of one county: tap every town in it, timed in total. The largest county has 38.
export const SWEEP = 40;
// Single-player lightning round: 90 seconds, one tap a question on the whole island. The count is also how many are drawn, more
// than anyone gets through. The clock stands still while an answer is shown; a wrong tap costs some of it, a skip does not.
export const BLITZ = 90;
export const BLITZ_PENALTY = 3;
export const blitzAllowed = s => isTap(s) && s.challenge === 'landmark' && s.scope === 'mainland';
export const sweepAllowed = s => isTap(s) && s.challenge === 'town' && s.scope === 'county';
// Runs over a whole set of places, played against the clock.
export const isTimed = s => [COUNTY_TOUR, SWEEP].includes(s?.count);
export const countAllowed = (count, mode, challenge, s = {}) => COUNTS[mode]?.includes(count) ||
  (mode === 'single' && ((challenge === 'county' && count === COUNTY_TOUR) || count === SURVIVAL ||
    (count === SWEEP && sweepAllowed({ ...s, challenge })) || (count === BLITZ && blitzAllowed({ ...s, challenge }))));
// A miss: a landmark circle that does not contain the point, a region at 50% or less, or a tap that is wrong or too far;
// skips count too.
export const isMiss = (result, challenge) => !result || !['valid', 'ok'].includes(result.status) ||
  (result.tap ? !result.tap.hit : challenge === 'landmark' ? !result.landmark?.hit : !(result.score > 50));
// Reviewed landmark packs: the headline 100, the school-trip set and whole-island themes. County games use each county's top 20.
export const LANDMARK_PACKS = ['popular', 'trip', 'night', 'oldstreet', 'rail', 'spring', 'temple', 'museum'];
export const POOLS = [...LANDMARK_PACKS, 'all'];
export const COUNTY_POOLS = ['popular', 'all'];
export const POOL_NAMES = { popular: '熱門 100', trip: '畢旅回憶', night: '夜市', oldstreet: '老街', rail: '鐵道車站', spring: '溫泉', temple: '廟宇', museum: '博物館', all: '全部題庫' };
export const POPULAR_SIZE = 100;
export const COUNTY_PICK = 20;
export const poolName = s => s.scope === 'county' ? s.pool === 'all' ? POOL_NAMES.all : '縣市精選' : POOL_NAMES[s.pool] || POOL_NAMES.popular;
export const DEFAULTS = { play: 'circle', challenge: 'county', scope: 'mainland', county: '', town: '', pool: 'popular', count: 5, seconds: 20, capacity: 5, difficulty: 'easy', speedBonus: false };
export const MAX_POINTS = 2048;
// Omit browser-only scoring constants from the API bundle, including the Math.PI reads.
export const LANDMARK_RULES = /* @__PURE__ */ (() => Object.freeze({
  minAreaM2: Math.PI * 1000 ** 2, maxAreaM2: Math.PI * 60000 ** 2,
  minScore: 10, invalidAreaM2: 1, boundaryEpsilonM: 1e-6
}))();

export function validateSettings(input, mode, regions) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('遊戲設定格式錯誤');
  const s = { ...DEFAULTS, ...input };
  if (!['single', 'multi'].includes(mode) || !['county', 'town', 'village', 'landmark'].includes(s.challenge)) throw new Error('請選擇有效的挑戰類型');
  if (!PLAYS.includes(s.play)) throw new Error('請選擇有效的玩法');
  if (!countAllowed(s.count, mode, s.challenge, s)) throw new Error('題數選項無效');
  if (!['easy', 'hard'].includes(s.difficulty)) throw new Error('難度選項無效');
  if (mode === 'single') s.seconds = null;
  else if (!TIMES.includes(s.seconds)) throw new Error('時間選項無效');
  if (!Number.isInteger(s.capacity) || s.capacity < 2 || s.capacity > 8) throw new Error('人數上限需為 2～8 人');
  if (typeof s.speedBonus !== 'boolean') throw new Error('快手加成選項無效');
  // Tapped rounds already rank equal scores by time, so the speed bonus would count the same thing twice.
  if (mode === 'single' || isTap(s)) s.speedBonus = false;
  if (s.challenge !== 'landmark') s.pool = 'popular';
  else if (s.pool === 'classic') s.pool = 'popular';
  if (!POOLS.includes(s.pool)) throw new Error('請選擇有效的題庫');
  if (s.challenge === 'county') { s.scope = 'mainland'; s.county = ''; s.town = ''; }
  if (s.challenge === 'landmark') {
    if (!['mainland', 'county'].includes(s.scope)) throw new Error('請選擇出題範圍');
    if (s.scope === 'county' && !regions.some(r => r.level === 'county' && r.id === s.county)) throw new Error('縣市不存在');
    if (s.scope === 'mainland') s.county = '';
    else if (!COUNTY_POOLS.includes(s.pool)) throw new Error('指定縣市只能選縣市精選或全部題庫');
    s.town = '';
  }
  if (s.challenge === 'town') {
    if (!['county', 'mainland'].includes(s.scope)) throw new Error('請選擇出題範圍');
    if (s.scope === 'county' && !regions.some(r => r.level === 'county' && r.id === s.county)) throw new Error('縣市不存在');
    if (s.scope === 'mainland') s.county = '';
    s.town = '';
  }
  if (s.challenge === 'village') {
    s.scope = 'town';
    if (!regions.some(r => r.level === 'town' && r.id === s.town && r.county === s.county)) throw new Error('請選擇有效的鄉鎮市區');
  }
  if (!questionPool(s, regions).length) throw new Error('此範圍目前沒有題目');
  return Object.fromEntries(Object.keys(DEFAULTS).map(k => [k, s[k]]));
}

export function questionPool(s, regions) {
  return regions.filter(r => r.level === s.challenge &&
    (s.challenge !== 'town' || s.scope === 'mainland' || r.county === s.county) &&
    (s.challenge !== 'village' || r.town === s.town) &&
    (s.challenge !== 'landmark' || ((s.scope !== 'county' || r.county === s.county) &&
      (s.pool === 'all' || (s.scope === 'county' ? r.countyPick === true : r.packs?.includes(s.pool) === true)))));
}

// Hard town games show the town alone; names shared by several counties (東區, 北區…) keep their county.
const sharedTownLabels = new WeakMap();
export function displayName(region, settings, regions) {
  if (!region) return undefined;
  if (region.level !== 'town' || settings?.difficulty !== 'hard' || !region.label) return region.name;
  let shared = sharedTownLabels.get(regions);
  if (!shared) {
    const counts = new Map();
    for (const r of regions) if (r.level === 'town') counts.set(r.label, (counts.get(r.label) || 0) + 1);
    shared = new Set([...counts].filter(([, n]) => n > 1).map(([label]) => label));
    sharedTownLabels.set(regions, shared);
  }
  return shared.has(region.label) ? region.name : region.label;
}

export function extentForSettings(settings, regions, bounds) {
  const id = settings.challenge === 'village' ? settings.town :
    ['town', 'landmark'].includes(settings.challenge) && settings.scope === 'county' ? settings.county : null;
  return id ? regions.find(r => r.id === id)?.bounds || bounds : bounds;
}
export const extentForQuestion = (settings, region, regions, bounds) => roams(settings) ? regions.find(r => r.id === region?.county)?.bounds || bounds : extentForSettings(settings, regions, bounds);

export const roundScore = n => Math.round((n + Number.EPSILON * Math.max(1, Math.abs(n))) * 100) / 100;
export const roundTime = milliseconds => Math.round(milliseconds / 100) / 10;

// Speed bonus (room option): the earliest answer scoring at least 50 earns one extra point; exact ties share it.
// Tap games (byTime) rank equal scores by who answered first; circle games leave them tied. A wrong region scores 0 and so
// earns nothing. Being right must outweigh being quick, so a tapped score also guarantees one rank point per 25: a slow right
// answer still earns 6 of the 10.
function multiplayerRoundPoints(roster, round, speedBonus = false, byTime = false) {
  if (roster.length < 2 || roster.length > 8) throw new Error('多人計分需保留開局的 2～8 位參賽者');
  const scores = new Map(roster.filter(p => round.results[p.id]?.status === 'ok').map(p => [p.id, roundScore(round.results[p.id].score)]));
  const fastest = speedBonus ? Math.min(...[...scores].filter(([, score]) => score >= 50).map(([id]) => round.results[id].elapsed)) : Infinity;
  return new Map(roster.map(player => {
    if (!scores.has(player.id)) return [player.id, 0];
    const score = scores.get(player.id);
    let rank = 1;
    for (const [id, other] of scores) if (other > score || (byTime && other === score && round.results[id].elapsed < round.results[player.id].elapsed)) rank++;
    const ranked = 1 + Math.round(7 * (roster.length - rank) / (roster.length - 1)), base = byTime ? Math.max(ranked, Math.floor(score / 25)) : ranked;
    const cap = Math.floor(score / 10), bonus = score >= 90 ? 2 : score >= 75 ? 1 : 0;
    return [player.id, Math.min(base, cap) + bonus + (score >= 50 && round.results[player.id].elapsed === fastest ? 1 : 0)];
  }));
}

export function standings(roster, rounds, seconds, mode = 'single', rulesVersion = RULES_VERSION, { speedBonus = false, play = 'circle' } = {}) {
  // Existing rooms keep their stored rules until replay starts a new game.
  const rankedPoints = mode === 'multi' && rulesVersion !== 'circle-taiwan-0.5', byTime = play === 'tap';
  const voided = r => r.voided || Object.values(r.results || {}).some(result => result.status === 'calculation_failed');
  const valid = rounds.filter(r => !voided(r));
  const pointsByRound = rankedPoints ? new Map(valid.map(r => [r, multiplayerRoundPoints(roster, r, speedBonus, byTime)])) : null;
  const compare = (a, b) => (mode === 'multi' ? b.points - a.points : 0) || b.score - a.score || (rankedPoints && !byTime ? 0 : a.time - b.time);
  const rows = roster.map(player => {
    const result = r => r.results[player.id] || { score: 0, elapsed: seconds * 1000, status: 'unanswered' };
    const results = valid.map(result);
    return { ...player, points: rankedPoints ? valid.reduce((sum, r) => sum + pointsByRound.get(r).get(player.id), 0) : results.filter(r => r.score > 50).length,
      score: valid.length ? roundScore(results.reduce((sum, r) => sum + r.score, 0) / valid.length) : null,
      time: valid.length ? roundTime(results.reduce((sum, r) => sum + r.elapsed, 0)) : null,
      validRounds: valid.length,
      perQuestion: rounds.map(q => { const r = result(q), cancelled = voided(q); return { points: cancelled ? 0 : rankedPoints ? pointsByRound.get(q).get(player.id) : r.score > 50 ? 1 : 0,
        score: cancelled ? null : roundScore(r.score), time: cancelled ? null : roundTime(r.elapsed), status: r.status, voided: cancelled }; }) };
  }).sort(compare);
  rows.forEach((r, i) => { r.rank = !valid.length ? null : i && compare(r, rows[i - 1]) === 0 ? rows[i - 1].rank : i + 1; });
  return rows;
}
