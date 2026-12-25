// Where this player has been: the best score of every county and town, kept on this device only.
// A question about a town, or about a village or a landmark in it, belongs to that town; a question about a county to the
// county. Only a right answer leaves a footprint. Circling and tapping are kept apart, since a right tap is always 100.
import { isTap, scoreKind } from '../shared/rules.js';
import { dailyDays, dailyKind } from './daily.js';
import { shownScore } from './outcome.js';
import { localStore } from './storage.js';

export const FOOTPRINT_KEY = 'circle-footprints';
const PLAYS = ['circle', 'tap'];

// The county or town an answer counts for, or null.
export function placeOf(region) {
  if (!region) return null;
  if (region.level === 'county') return region.id;
  return region.town || null;
}

// Right or wrong, told by the score alone: a room tells its players no more than that. A landmark circle scores nothing unless
// the landmark is in it; a circled region has to match by more than half.
export function isRight(kind, score) {
  if (!Number.isFinite(score) || score > 100) return false;
  if (kind === 'tap') return score === 100;
  if (kind === 'pin') return score >= 50;
  if (kind === 'landmark') return score > 0;
  return score > 50;
}

const isScore = value => Number.isFinite(value) && value > 0 && value <= 100;

// { id: { circle, tap } }. Whatever does not look like that is left out, so a damaged record never stops the game.
export function readFootprints(storage = localStore()) {
  let stored;
  try {
    stored = JSON.parse(storage?.getItem(FOOTPRINT_KEY) || 'null');
  } catch {
    return {};
  }
  const places = stored?.places;
  if (!places || typeof places !== 'object' || Array.isArray(places)) return {};
  const prints = {};
  for (const [id, scores] of Object.entries(places)) {
    if (!/^\d{5,8}$/.test(id) || !scores || typeof scores !== 'object') continue;
    const kept = PLAYS.filter(play => isScore(scores[play])).map(play => [play, scores[play]]);
    if (kept.length) prints[id] = Object.fromEntries(kept);
  }
  return prints;
}

function save(prints, storage) {
  try {
    if (!storage) return false;
    storage.setItem(FOOTPRINT_KEY, JSON.stringify({ v: 1, places: prints }));
    return true;
  } catch {
    // Blocked or full: the game goes on without remembering.
    return false;
  }
}

// Adds one answer to prints and tells whether it changed anything.
function add(prints, region, settings, score) {
  const id = placeOf(region), play = isTap(settings) ? 'tap' : 'circle';
  if (!id || !isRight(scoreKind(settings), score)) return false;
  // Kept as shown: one decimal, and only a perfect score reads 100.
  const best = shownScore(score);
  if ((prints[id]?.[play] || 0) >= best) return false;
  prints[id] = { ...prints[id], [play]: best };
  return true;
}

// Files one answer. The record is read again each time, so two open tabs do not undo each other.
export function keepFootprint(region, settings, score, storage = localStore()) {
  const prints = readFootprints(storage);
  return add(prints, region, settings, score) && save(prints, storage);
}

// The first time there is no record yet: the kept runs of today's five, from before footprints existed, make a start.
export function startFootprints(regions, storage = localStore()) {
  try {
    if (!storage || storage.getItem(FOOTPRINT_KEY) !== null) return;
  } catch {
    return;
  }
  const prints = {}, byId = new Map(regions.map(r => [r.id, r]));
  for (const run of PLAYS.flatMap(play => Object.values(dailyDays(storage, play)))) {
    if (!Array.isArray(run.questions)) continue;
    const settings = { play: run.play, challenge: run.challenge, scope: 'mainland' };
    if (scoreKind(settings) !== dailyKind(run)) continue;
    run.questions.forEach((id, i) => add(prints, byId.get(id), settings, run.results[i]?.score));
  }
  save(prints, storage);
}

export const bestOf = print => Math.max(0, print?.circle || 0, print?.tap || 0);

// How strongly a place is coloured: 0 never been, then the steps of the postmarks (到此一遊, 精準, 神準).
export function stepOf(print) {
  const best = bestOf(print);
  if (!best) return 0;
  return best >= 90 ? 3 : best >= 75 ? 2 : 1;
}

// From north to south along the west, then down the east coast, the way a trip around the island reads.
const ORDER = [
  '10017', '63000', '65000', '68000', '10018', '10004', '10005', '66000', '10007', '10008',
  '10009', '10020', '10010', '67000', '64000', '10013', '10002', '10015', '10014'
];

// Every county with how many of its towns have a footprint: { id, name, done, total, best } and the same for the island.
export function footprintProgress(regions, prints) {
  const counties = new Map(regions.filter(r => r.level === 'county').map(r => [r.id, {
    id: r.id, name: r.name, done: 0, total: 0, best: bestOf(prints[r.id])
  }]));
  for (const town of regions) {
    const county = town.level === 'town' && counties.get(town.county);
    if (!county) continue;
    county.total++;
    if (prints[town.id]) county.done++;
  }
  const place = county => ORDER.includes(county.id) ? ORDER.indexOf(county.id) : ORDER.length;
  const list = [...counties.values()].sort((a, b) => place(a) - place(b));
  const sum = key => list.reduce((n, county) => n + county[key], 0);
  return { counties: list, done: sum('done'), total: sum('total'), touched: list.some(c => c.done || c.best) };
}

// The one number to show: towns. Who has only been asked for whole counties sees those, not a zero.
export function footprintCount({ counties, done, total }) {
  const been = counties.filter(county => county.best).length;
  return done || !been ? { done, total, unit: '' } : { done: been, total: counties.length, unit: '縣市' };
}
