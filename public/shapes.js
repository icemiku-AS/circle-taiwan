// 看形狀猜地名: the outline of one county or town and four names. Which places are asked, which names stand beside the right
// one, and what a finished game comes to. Nothing here draws, downloads or knows the page.
import { roundTime } from '../shared/rules.js';

// Two counties to warm up, then three towns.
export const SHAPE_ROUNDS = ['county', 'county', 'town', 'town', 'town'];
export const SHAPE_CHOICES = 4;
// How this game is filed among the best results and the recently asked questions.
export const SHAPE_SETTINGS = { play: 'shape', challenge: 'shape', difficulty: 'easy', count: SHAPE_ROUNDS.length };

// A town is asked for when people may know it and its outline says something: three places of the landmark pool lie in it, it
// is not a speck, and it is not nearly a disc. ROUND lists the towns that share 80% or more with a disc of their size.
const KNOWN = 3, SMALLEST_M2 = 5e6;
export const ROUND = new Set([
  '10007110', '10007170', '10008080', '10009100', '10015050', '63000020', '63000100', '64000220', '65000140', '66000090',
  '67000190', '67000240', '67000310', '68000090'
]);
// Two counties, or two towns of one county, that share 75% or more once they are brought to the same size: never side by side.
export const ALIKE = new Set([
  '10002=67000', '10008=67000', '10005120=10005180', '10007010=10007240', '10007080=10007100', '10007240=10007260',
  '10008010=10008060', '10008080=10008120', '10009090=10009150', '10009100=10009130', '10009160=10009190',
  '10013010=10013210', '10013090=10013290', '10013090=10013300', '10013090=10013310', '10013170=10013260',
  '10013270=10013300', '10013290=10013300', '10014070=10014080', '10014080=10014100', '64000010=64000130',
  '64000010=64000220', '64000130=64000220', '64000150=64000290', '64000310=64000350', '64000330=64000350',
  '65000020=65000200', '65000130=65000200', '65000130=65000280', '65000140=65000180', '65000180=65000200',
  '66000060=66000160', '66000120=66000180', '67000050=67000080', '67000070=67000320', '67000100=67000350',
  '67000120=67000140', '67000160=67000200', '67000200=67000350', '67000240=67000310', '67000240=67000320',
  '67000340=67000350'
]);
export const pairOf = (a, b) => [a, b].sort().join('=');

export function askable(regions) {
  const known = new Map();
  for (const r of regions) {
    if (r.level === 'landmark' && r.town) known.set(r.town, (known.get(r.town) || 0) + 1);
  }
  return {
    county: regions.filter(r => r.level === 'county'),
    town: regions.filter(r =>
      r.level === 'town' && r.areaM2 >= SMALLEST_M2 && known.get(r.id) >= KNOWN && !ROUND.has(r.id))
  };
}

function shuffled(list, random) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// The other names come from the same county and are about as large, so neither the county nor the size gives the answer away.
// A county with too few towns is filled up with towns of that size from elsewhere.
export function choicesFor(answer, regions, random = Math.random) {
  const others = regions.filter(r =>
    r.level === answer.level && r.id !== answer.id && !ALIKE.has(pairOf(r.id, answer.id)));
  const apart = r => Math.abs(Math.log(r.areaM2 / answer.areaM2));
  const nearest = list => shuffled([...list].sort((a, b) => apart(a) - apart(b)).slice(0, 6), random);
  const home = answer.level === 'town' ? others.filter(r => r.county === answer.county) : others;
  const wrong = [...nearest(home), ...nearest(others.filter(r => !home.includes(r)))].slice(0, SHAPE_CHOICES - 1);
  return shuffled([answer, ...wrong], random).map(r => r.id);
}

// Places asked lately wait until the others had their turn.
export function shapePlan(regions, { random = Math.random, recent = [] } = {}) {
  const pools = askable(regions), age = new Map(recent.map((id, i) => [id, i + 1]));
  for (const level of Object.keys(pools)) {
    pools[level] = shuffled(pools[level], random).sort((a, b) => (age.get(a.id) || 0) - (age.get(b.id) || 0));
  }
  return SHAPE_ROUNDS.map(level => {
    const answer = pools[level].shift();
    return { id: answer.id, level, county: answer.county, choices: choicesFor(answer, regions, random) };
  });
}

// One finished question, in the words the stamps and the shared text already know.
export const shapeResult = (round, chosen, elapsed) =>
  ({ status: 'ok', score: chosen === round.id ? 100 : 0, elapsed, chosen });

export function shapeOutcome(results) {
  const right = results.filter(r => r.score === 100).length;
  return {
    measure: 'time',
    kind: 'tap',
    total: results.length,
    right,
    score: results.length ? 100 * right / results.length : 0,
    time: roundTime(results.reduce((sum, r) => sum + r.elapsed, 0))
  };
}
