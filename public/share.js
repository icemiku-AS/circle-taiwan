import { drawPath, drawLandmarkTarget, drawPlayerPin, trace } from './map.js';
import {
  closeUp, gapLabel, islandWidth, leanFrom, leanFromLine, mapText, paintIsland, paintNames, paintTowns,
  placeNames, showsIsland, townsShow
} from './closeup.js';
import { regionAt } from '../shared/scoring.js';
import { paintShallows, shoreRings } from './sea.js';
import { DAY, NIGHT, tone } from './theme.js';
import { BLITZ, SURVIVAL, inPoints, isTap, poolName, scoreKind } from '../shared/rules.js';
import { stampVerdict, stampDate, stampTilt } from './passport.js';
import { clockText, durationText, outcome, shownScore } from './outcome.js';

const SERIF = '"Noto Serif TC", "Songti TC", "PMingLiU", serif';
const SANS = '"Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif';
const CREDIT = landmark => `${landmark ? '景點：交通部觀光署、Wikidata、© OpenStreetMap 貢獻者；' : ''}行政邊界：內政部國土測繪中心／政府資料開放授權條款第 1 版`;
// The two looks a score picture can have: the map colours, and what only the picture uses. strong: titles; figure: the big number;
// sheet: paper lying on the card; under: the paper showing through a stamp; best, soft, deep, onRed: the round marks of a room.
const LOOKS = {
  day: {
    ...DAY,
    strong: DAY.coast,
    figure: DAY.red,
    brand: DAY.accent,
    sheet: '#fffdf7',
    under: '#fcf8efd9',
    shadow: '#2a262026',
    stripes: [DAY.red, DAY.accent],
    stamp: [DAY.accent, DAY.card],
    best: '#f3dfae',
    soft: '#efd2cb',
    deep: '#9e2a20',
    onRed: '#fffdf7'
  },
  night: {
    ...NIGHT,
    strong: '#8ff0db',
    figure: '#ffd27a',
    brand: NIGHT.accent,
    sheet: '#0f2c37',
    under: '#0d2731d9',
    shadow: '#00000066',
    stripes: ['#a35646', '#1f806f'],
    stamp: ['#10474a', '#8ff0db'],
    best: '#4a4530',
    soft: '#4d2f29',
    deep: '#ff9b80',
    onRed: '#08202b'
  }
};
// The look of the picture being drawn. A picture is drawn in one go, so its first line sets this for everything after it.
let INK = LOOKS.day;
const stampColor = tier => ['perfect', 'great', 'hit', 'near'].includes(tier) ? INK.red : INK.muted;

// A round rubber stamp: a verdict, with a line under it if there is one, tilted the same way as on screen.
export function drawStamp(c, x, y, radius, verdict, line, tilt = -8, color = INK.red) {
  c.save();
  c.translate(x, y);
  c.rotate(tilt * Math.PI / 180);
  c.globalAlpha = .9;
  c.strokeStyle = color;
  c.fillStyle = color;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillStyle = INK.under;
  c.beginPath();
  c.arc(0, 0, radius, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = color;
  c.lineWidth = radius * .07;
  c.stroke();
  c.lineWidth = radius * .025;
  c.beginPath();
  c.arc(0, 0, radius * .84, 0, Math.PI * 2);
  c.stroke();
  c.font = `900 ${Math.round(
    radius * (line ? verdict.length > 2 ? .35 : .44 : verdict.length > 2 ? .36 : .56)
  )}px ${SERIF}`;
  c.fillText(verdict, 0, line ? -radius * .14 : radius * .03, radius * 1.5);
  if (line) {
    c.font = `700 ${Math.round(radius * .24)}px ${SANS}`;
    c.fillText(line, 0, radius * .38, radius * 1.4);
  }
  c.restore();
}

function airmailBorder(c, width, height, band = 14) {
  c.save();
  c.beginPath();
  c.rect(0, 0, width, height);
  c.rect(band, band, width - band * 2, height - band * 2);
  c.clip('evenodd');
  for (let k = 0, i = -height; i < width + height; k++, i += 56) {
    c.fillStyle = INK.stripes[k % 2];
    c.beginPath();
    c.moveTo(i, 0);
    c.lineTo(i + 28, 0);
    c.lineTo(i + 28 - height, height);
    c.lineTo(i - height, height);
    c.closePath();
    c.fill();
  }
  c.restore();
}

function postageStamp(c, data, x, y, width, height) {
  c.save();
  c.fillStyle = INK.card;
  c.fillRect(x - 8, y - 8, width + 16, height + 16);
  c.fillStyle = INK.paper;
  for (let i = 0; i <= width + 16; i += 16) {
    for (const yy of [y - 8, y + height + 8]) {
      c.beginPath();
      c.arc(x - 8 + i, yy, 4.5, 0, Math.PI * 2);
      c.fill();
    }
  }
  for (let i = 0; i <= height + 16; i += 16) {
    for (const xx of [x - 8, x + width + 8]) {
      c.beginPath();
      c.arc(xx, y - 8 + i, 4.5, 0, Math.PI * 2);
      c.fill();
    }
  }
  c.fillStyle = INK.stamp[0];
  c.fillRect(x, y, width, height);
  const b = data.bounds;
  const s = Math.min((width - 40) / (b[2] - b[0]), (height - 64) / (b[3] - b[1]));
  c.save();
  c.translate(x + width / 2, y + (height - 26) / 2 + 4);
  c.scale(s, -s);
  c.translate(-(b[0] + b[2]) / 2, -(b[1] + b[3]) / 2);
  drawPath(c, data.land);
  c.fillStyle = INK.stamp[1];
  c.fill('nonzero');
  c.restore();
  c.fillStyle = INK.stamp[1];
  c.font = `700 20px ${SERIF}`;
  c.textAlign = 'center';
  c.fillText('臺灣', x + width / 2, y + height - 16);
  c.restore();
}

// Scores show one decimal (outcome.js). Rooms rank circled rounds on two, so there (fine) both are shown:
// two players on the same number share a place. Tapped rounds are often a plain 100 or 0 and drop the zeros.
export const scoreNumber = (value, kind = 'county', fine = false) => {
  const tapped = ['tap', 'pin'].includes(kind);
  if (fine && !tapped) return value.toFixed(2);
  const shown = shownScore(value);
  return tapped ? String(shown) : shown.toFixed(1);
};

export const scoreText = (value, kind = 'county', fine = false) =>
  Number.isFinite(value) ? `${scoreNumber(value, kind, fine)}${inPoints(kind) ? ' 分' : '%'}` : '—';

export const questionName = question => question.name || question.officialName;

// A finished single-player game (outcome.js) in words: the big number is what that kind of game is about.
export const outcomeText = o =>
  ['survival', 'blitz'].includes(o.measure)
    ? `${o.right} 題`
    : o.measure === 'time' ? `${o.right}／${o.total} 題 · ${clockText(o.time)}` : scoreText(o.score, o.kind);

// Beside another result: level on the score, the clock decides, so then it shows.
export const outcomeBeside = (o, other) =>
  `${outcomeText(o)}${o.measure === 'score' && outcomeText(o) === outcomeText(other)
    ? ` · ${durationText(o.time)}`
    : ''}`;

// The same on one line, for messages.
export const outcomeLine = o =>
  `${{ survival: '生存', blitz: '答對' }[o.measure]
    || (o.measure === 'time' ? o.kind === 'tap' ? '答對' : '吻合過半' : inPoints(o.kind) ? '平均得分' : '平均吻合度')} ${outcomeText(o)}`;

export function headline(o) {
  const average = `平均${inPoints(o.kind) ? '得分' : '吻合度'} ${scoreText(o.score, o.kind)}`;
  if (o.measure === 'survival') {
    return { label: '這次活了', value: String(o.right), unit: '題', detail: `${average} · 作答 ${durationText(o.time)}` };
  }
  if (o.measure === 'blitz') {
    return { label: '答對', value: String(o.right), unit: '題', detail: `出了 ${o.total} 題` };
  }
  // A circled region counts from an overlap of one half, the same line survival draws.
  if (o.measure === 'time') {
    return {
      label: '總時間',
      value: clockText(o.time),
      unit: '',
      detail: o.kind === 'tap' ? `答對 ${o.right}／${o.total} 題` : `吻合過半 ${o.right}／${o.total} 題 · ${average}`
    };
  }
  return {
    label: `本局平均${inPoints(o.kind) ? '得分' : '吻合度'}`,
    value: scoreNumber(o.score, o.kind),
    unit: inPoints(o.kind) ? '分' : '%',
    detail: `作答 ${durationText(o.time)}`
  };
}

// Shortest gap between a missed drawing and the target region, for "off by N km" feedback.
// Both sides are sampled to at most 256 vertices per ring, which is plenty for a km-level hint.
export function missGapM(points, target) {
  if (!points?.length || !target?.length) return null;
  const toSegment = ([x, y], [ax, ay], [bx, by]) => {
    const dx = bx - ax, dy = by - ay, length = dx * dx + dy * dy;
    const t = length ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length)) : 0;
    return Math.hypot(ax + t * dx - x, ay + t * dy - y);
  };
  const nearest = (from, ring) => {
    let best = Infinity;
    for (let i = 0, step = Math.max(1, Math.ceil(from.length / 256)); i < from.length; i += step) {
      for (let j = 0; j < ring.length; j++) {
        best = Math.min(best, toSegment(from[i], ring[j], ring[(j + 1) % ring.length]));
      }
    }
    return best;
  };
  let best = Infinity;
  for (const ring of target.flat()) {
    best = Math.min(best, nearest(points, ring), nearest(ring, points));
  }
  return Number.isFinite(best) ? best : null;
}

export function landmarkSummary(history, playerId) {
  const rounds = history.filter(q =>
    !q.voided && !Object.values(q.results || {}).some(r => r.status === 'calculation_failed'));
  const hits = rounds.filter(q =>
    ['valid', 'ok'].includes(q.results[playerId]?.status) && q.results[playerId].landmark?.hit === true).length;
  return `🎯 命中率：${hits} / ${rounds.length} 題（${rounds.length ? Math.round(100 * hits / rounds.length) + '%' : '—'}）`;
}

export function landmarkFeedback(result) {
  if (!result) return '未作答';
  if (result.voided || result.status === 'calculation_failed') return '本題作廢';
  if (['unanswered', 'forced_missing'].includes(result.status)) return '未作答';
  if (result.status === 'skipped') return '已跳過';
  const detail = result.landmark;
  if (!detail || detail.hit === null) return '圈選無效';
  return detail.hit ? `🟢 命中 · 面積 ${areaText(detail.areaM2)}`
    : `🔴 未中 · ${landmarkDistance(detail.outsideDistanceM)}`;
}

// Tap games: right or wrong for a region (naming the one actually tapped), the distance for a place.
// who: 'you', or '' when the round belongs to another player.
export function tapFeedback(result, kind, tappedName, who = '你') {
  if (!result) return '未作答';
  if (result.voided || result.status === 'calculation_failed') return '本題作廢';
  if (['unanswered', 'forced_missing', 'invalid'].includes(result.status)) return '未作答';
  if (result.status === 'skipped') return '已跳過';
  if (!result.tap) return '';
  const { hit, distanceM } = result.tap;
  if (kind === 'pin') {
    return distanceM === 0 ? '🟢 點中了' : `${hit ? '🟢' : '🔴'} ${landmarkDistance(distanceM)}`;
  }
  return hit ? '🟢 答對了' : `🔴 ${tappedName ? `${who}點到${tappedName}，` : ''}${landmarkDistance(distanceM)}`;
}

export function tapSummary(history, playerId, kind) {
  const taps = history.map(q => q.results[playerId]).filter(r => ['valid', 'ok'].includes(r?.status) && r.tap);
  const hits = taps.filter(r => r.tap.hit).length;
  if (kind === 'tap') {
    return `🎯 答對：${hits} / ${history.length} 題（${history.length
      ? Math.round(100 * hits / history.length) + '%'
      : '—'}）`;
  }
  return taps.length
    ? `🎯 平均差 ${(taps.reduce((sum, r) => sum + r.tap.distanceM, 0) / taps.length / 1000).toFixed(1)} km`
    : '🎯 這局沒有作答';
}

// One formatter, unit included, for every area on screen and on share images: m² below 10,000 m², km² above, where small
// values keep decimals and large ones get thousands separators. Display only; scores keep full precision.
export const areaText = areaM2 => {
  const m2 = Math.round(areaM2), km2 = areaM2 / 1e6;
  if (m2 < 10000) return `${m2.toLocaleString('zh-TW')} m²`;
  return `${km2 < 1 ? km2.toFixed(2) : km2 < 100 ? km2.toFixed(1) : Math.round(km2).toLocaleString('zh-TW')} km²`;
};

export const kilometres = meters => meters < 100 ? '' : `${(meters / 1000).toFixed(1)} km`;
const landmarkDistance = meters => meters < 100 ? '差不到 0.1 km' : `差 ${kilometres(meters)}`;

export function landmarkDetails(detail) {
  if (!detail || detail.hit === null) return '圈選無效';
  return `${detail.hit ? '命中' : `未中 · ${landmarkDistance(detail.outsideDistanceM)}`} · 面積 ${areaText(detail.areaM2)}`;
}

export const BLITZ_TITLE = `${BLITZ} 秒閃電戰`;

// A trip in two lines, a title and the rest of what was chosen.
export function tripLines(data, settings, count) {
  const [what, where, ...rest] = challengeScope(data, settings).split(' · ');
  if (settings.count === BLITZ) return { title: BLITZ_TITLE, sub: [what, where, ...rest].join(' · ') };
  return {
    title: `${what} · ${where}`,
    sub: [
      ...rest,
      settings.difficulty === 'hard' && '高手模式',
      settings.count === SURVIVAL && '生存模式',
      `${count} 題`,
      settings.seconds != null && `每題 ${settings.seconds} 秒`,
      settings.speedBonus && '快手加成'
    ].filter(Boolean).join(' · ')
  };
}

// What the stamp on a finished question leaves unsaid: how far off, or how large the circle was.
export function roundNote(round, result, settings) {
  if (result.status === 'skipped') return '';
  if (isTap(settings)) {
    return result.tap?.hit && scoreKind(settings) === 'tap'
      ? ''
      : tapFeedback(result, scoreKind(settings)).replace(/^[^ ]+ /, '');
  }
  if (settings.challenge === 'landmark') {
    return result.landmark?.hit
      ? `面積 ${areaText(result.landmark.areaM2)}`
      : result.landmark?.hit === false ? landmarkDistance(result.landmark.outsideDistanceM) : '';
  }
  return round.neutralNames?.length ? `${round.neutralNames.join('、')}不計分` : '';
}

export const recipient = state => state.mode === 'multi' ? '同房的旅伴們' : state.daily ? '明天再來的你' : '下一次出發的你';

export function challengeScope(data, settings) {
  if (isTap(settings)) {
    const name = id => data.regions.find(r => r.id === id)?.name;
    if (settings.challenge === 'county') return '點縣市 · 臺灣本島';
    if (settings.challenge === 'village') return `點村里 · ${name(settings.town) || '指定鄉鎮'}`;
    const place = settings.scope === 'county' ? name(settings.county) || '指定縣市' : '全島';
    return settings.challenge === 'town' ? `點鄉鎮市區 · ${place}` : `點景點 · ${place} · ${poolName(settings)}`;
  }
  if (settings.challenge === 'landmark') {
    return `景點挑戰 · ${settings.scope === 'county'
      ? data.regions.find(r => r.id === settings.county)?.name || '指定縣市'
      : '臺灣本島'} · ${poolName(settings)}`;
  }
  if (settings.challenge === 'county') return '縣市挑戰 · 臺灣本島';
  const region = data.regions.find(r => r.id === (settings.challenge === 'village' ? settings.town : settings.county));
  return `${settings.challenge === 'village' ? '村里' : '鄉鎮市區'}挑戰 · ${region?.name || '全島'}`;
}

// One player's answer to one question in a room, in two short pieces: the points, and the score they came from.
export function roundCell(result, kind = 'county') {
  if (!result) return { points: '—', note: '' };
  if (result.voided) return { points: '—', note: '作廢' };
  const status = { forced_missing: '未交卷', unanswered: '未作答', invalid: '圈選無效' }[result.status];
  return { points: result.points > 0 ? `+${result.points}` : '0', note: status || scoreText(result.score, kind, true) };
}

let shore = { land: null, rings: null };

// The frame of a small map, and where the island goes on it: the left corner that hides less of the answer.
function smallFrame(data, round, tap, size, extent, covers) {
  const pins = [round.targetPoint, ...(tap ? round.points : [])].filter(Boolean);
  const marks = { target: round.target, points: round.points, targetPoint: round.targetPoint, pins };
  const plain = closeUp(marks, size, extent, { covers });
  if (!showsIsland(plain.frame, data.bounds)) return { ...plain, marks, covers };
  const height = Math.max(40, Math.min(78, size[1] * .3));
  const withIslandAt = top => {
    const all = [...covers, [6, top, islandWidth(data.bounds, height), height]];
    return { ...closeUp(marks, size, extent, { covers: all }), marks, covers: all, island: [6, top, height] };
  };
  const upper = withIslandAt(6), lower = withIslandAt(size[1] - height - 6);
  return lower.cost < upper.cost - .05 ? lower : upper;
}

// ink: the page passes its live palette for on-screen thumbnails; score pictures use their own look. scope.lines are the
// county lines, scope.towns the towns around the answers and scope.water the rivers and lakes, so a small map says where in
// Taiwan it is; scope.covers lists what the page puts on top of it. scope.density is canvas pixels per screen pixel.
// scope.onFrame hears what the map shows, so the page can fetch the towns it is still missing.
export function comparison(context, data, round, playerId, x, y, width, height, scope = {}, ink = INK) {
  const points = round.points, result = round.results[playerId], tap = Boolean(scope.tap);
  const density = scope.density || 1, size = [width / density, height / density];
  const extent = scope.extentOf?.(round) || scope.extent || data.bounds;
  const { frame, scale, marks, covers, island } = smallFrame(
    data,
    round,
    tap,
    size,
    extent,
    scope.covers?.(size) || []
  );
  const fitted = scale * density;
  scope.onFrame?.({ frame, scale });

  context.save();
  context.beginPath();
  context.rect(x, y, width, height);
  context.clip();
  context.fillStyle = ink.sea;
  context.fillRect(x, y, width, height);
  context.translate(x + width / 2, y + height / 2);
  context.scale(fitted, -fitted);
  context.translate(-(frame[0] + frame[2]) / 2, -(frame[1] + frame[3]) / 2);

  const fill = (geometry, color) => {
    drawPath(context, geometry);
    context.fillStyle = color;
    context.fill('nonzero');
  };
  const stroke = (geometry, color, thickness) => {
    drawPath(context, geometry);
    context.strokeStyle = color;
    context.lineWidth = thickness / scale;
    context.stroke();
  };

  // The ground: land, water, towns and counties.
  if (shore.land !== data.land) shore = { land: data.land, rings: shoreRings(data.land) };
  if (ink.shallow) paintShallows(context, shore.rings, .4 / scale, ink.shallow);
  fill(data.land, ink.landTint);
  if (scope.water) {
    context.save();
    context.globalAlpha = ink.theme === 'night' ? .5 : .75;
    context.fillStyle = ink.water;
    context.strokeStyle = ink.river;
    context.lineWidth = 1.1 / scale;
    context.fill(scope.water.lakes);
    context.stroke(scope.water.rivers);
    context.restore();
  }
  const near = scope.towns?.length ? townsShow(scale) : 0;
  const home = near && round.targetPoint ? regionAt(round.targetPoint, scope.towns) : null;
  const own = near && tap && scope.names !== null && points.length ? regionAt(points[0], scope.towns) : null;
  if (near) paintTowns(context, scope.towns, frame, scale, ink, { alpha: near, home });
  if (scope.lines) stroke(scope.lines, ink.countyLine, near ? 1.4 : 1);

  // The answer and how much of it was hit.
  if (round.targetPoint && round.answer) fill(round.answer, `${ink.stroke}35`);
  for (const [key, color] of [['hit', ink.hit], ['extra', ink.extra], ['miss', ink.miss]]) {
    if (result[key]) fill(result[key], color);
  }
  if (tap && round.target?.length) fill(round.target, ink.hit);
  if (round.neutral?.length && !tap) fill(round.neutral, ink.neutral);
  if (round.targetPoint && scope.scopeOutline?.length) stroke(scope.scopeOutline, ink.scopeHard, 1.2);
  stroke(data.land, ink.coast, .8);

  // What the player drew, and the way from it to the answer.
  context.lineJoin = 'round';
  context.lineWidth = 2 / scale;
  if (points.length && !tap) stroke([[points]], ink.stroke, 2);
  const missed = missedLine(round, result, tap);
  if (tap && missed) {
    context.beginPath();
    context.moveTo(...missed[0]);
    context.lineTo(...missed[1]);
    context.strokeStyle = ink.gap;
    context.setLineDash([6 / scale, 4 / scale]);
    context.stroke();
    context.setLineDash([]);
  }
  const missedBy = tap ? result.tap?.distanceM : result.landmark?.outsideDistanceM;
  const gap = missed ? gapLabel(missed, kilometres(missedBy), scale, 12) : null;
  if (near && (home || own && result.tap?.hit === false)) {
    const lines = missed ? [missed] : [];
    if (!tap && points.length) lines.push([...points, points[0]]);
    const names = placeNames(scope.towns, frame, scale, {
      first: [{ town: home, color: ink.answerLine }, { town: own, color: ink.mine }],
      most: scope.names || 0,
      near: round.targetPoint || points[0],
      size: 12.5,
      covers: gap ? [...covers, gapBox(gap, frame, scale)] : covers,
      pins: marks.pins,
      lines
    });
    paintNames(context, names, scale, ink, near);
  }

  if (round.targetPoint) {
    const lean = tap
      ? -leanFrom(points[0], round.targetPoint, scale)
      : leanFromLine(result.landmark, round.targetPoint, scale);
    drawLandmarkTarget(context, round.targetPoint, result.landmark, scale, 1, ink, tap, lean);
  } else {
    if (!tap) context.setLineDash([6 / scale, 4 / scale]);
    stroke(round.target, tap ? ink.answerLine : ink.target, 2);
    context.setLineDash([]);
  }
  if (gap) {
    mapText(context, gap.text, gap.at, scale, { size: gap.size, color: ink.gap, halo: ink.halo });
  }
  if (tap && points.length === 1) {
    drawPlayerPin(context, points[0], scale, ink.mine, ink.halo, .86, 1, leanFrom(points[0], round.targetPoint, scale));
  }
  context.restore();

  if (island) {
    const [left, top, tall] = island;
    paintIsland(context, data, frame, [x + left * density, y + top * density], tall, ink, { density });
  }
}

// From the player's mark to the answer it missed, or null.
function missedLine(round, result, tap) {
  if (tap) {
    const { nearestPoint, distanceM } = result.tap || {};
    return round.points.length && nearestPoint && distanceM > 0 ? [round.points[0], nearestPoint] : null;
  }
  const { hit, nearestPoint } = result.landmark || {};
  return hit === false && nearestPoint && round.targetPoint ? [nearestPoint, round.targetPoint] : null;
}

// The room the distance takes up beside its line, in pixels of the map.
function gapBox(gap, frame, scale) {
  const x = (gap.at[0] - frame[0]) * scale, y = (frame[3] - gap.at[1]) * scale;
  return [x - gap.wide / 2 - 3, y - 9, gap.wide + 6, 18];
}

// How many cards go in each row, so that no row ends in a gap: five are two and three.
export function cardRows(count) {
  const wide = count > 12 ? 4 : 3;
  if (count < wide) return count ? [count] : [];
  const short = (wide - count % wide) % wide;
  return [...Array(short).fill(wide - 1), ...Array((count - short * (wide - 1)) / wide).fill(wide)];
}

// Writes one line, smaller when it would not fit.
function line(c, text, x, y, { size, width, weight = 400, family = SANS, color = INK.ink, align = 'left' }) {
  c.fillStyle = color;
  c.textAlign = align;
  c.textBaseline = 'alphabetic';
  const font = px => { c.font = `${weight} ${px}px ${family}`; };
  font(size);
  if (width) {
    const need = c.measureText(text).width;
    if (need > width) font(Math.max(size * .6, Math.floor(size * width / need)));
  }
  c.fillText(text, x, y, width);
  return c.measureText(text).width;
}

const LEFT = 64, RIGHT = 1136, TOP = 500;

// The upper part of every score picture: the trip and its score on the left, stamp, postmark and address on the right. below is
// the height of what the caller draws under it, from TOP on.
function postcard(data, state, { mark, label, record, value, unit, detail, below }, date) {
  const trip = state.trip || tripLines(data, state.settings, state.history.length);
  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = TOP + below + 100;
  const c = canvas.getContext('2d');
  c.fillStyle = INK.paper;
  c.fillRect(0, 0, canvas.width, canvas.height);
  airmailBorder(c, canvas.width, canvas.height, 18);
  c.fillStyle = INK.card;
  c.fillRect(28, 28, canvas.width - 56, canvas.height - 56);
  const brand = line(c, '圈出台灣', LEFT, 104, { size: 38, weight: 900, family: SERIF, color: INK.brand });
  line(c, mark, LEFT + brand + 18, 102, { size: 24, weight: 700, color: INK.red });
  line(c, trip.title.replace(' · ', '・'), LEFT, 182, {
    size: 54,
    width: 600,
    weight: 900,
    family: SERIF,
    color: INK.strong
  });
  line(c, trip.sub, LEFT, 226, { size: 25, width: 600, color: INK.muted });
  const labelled = line(c, label, LEFT, 292, { size: 25, weight: 700, color: INK.strong });
  if (record) line(c, '新紀錄！', LEFT + labelled + 16, 292, { size: 25, weight: 700, color: INK.red });
  const number = line(c, value, LEFT - 4, 412, {
    size: 128,
    width: 520,
    weight: 900,
    family: SERIF,
    color: INK.figure
  });
  if (unit) {
    line(c, unit, LEFT + number + 10, 408, { size: 40, weight: 700, family: SERIF, color: INK.figure });
  }
  line(c, detail, LEFT, 460, { size: 25, width: 600 });
  c.strokeStyle = INK.rule;
  c.lineWidth = 2;
  c.beginPath();
  c.moveTo(704, 76);
  c.lineTo(704, TOP - 40);
  c.stroke();
  postageStamp(c, data, 986, 76, 142, 180);
  c.save();
  c.strokeStyle = INK.red;
  c.globalAlpha = .75;
  c.lineWidth = 4;
  for (const y of [222, 246, 270]) {
    c.beginPath();
    c.moveTo(738, y);
    for (let x = 738; x < 850; x += 28) {
      c.quadraticCurveTo(x + 7, y - 12, x + 14, y);
      c.quadraticCurveTo(x + 21, y + 12, x + 28, y);
    }
    c.stroke();
  }
  c.restore();
  drawStamp(c, 924, 236, 78, '圈出台灣', stampDate(date), -12);
  [['寄件人', state.sender], ['收件人', recipient(state)]].filter(([, name]) => name).reverse().forEach(([who, name], i) => {
    const y = 446 - i * 62;
    line(c, who, 738, y, { size: 21, color: INK.muted });
    line(c, name, 822, y, { size: 32, width: RIGHT - 822, weight: 700, family: SERIF, color: INK.strong });
    c.strokeStyle = INK.rule;
    c.beginPath();
    c.moveTo(738, y + 16);
    c.lineTo(RIGHT, y + 16);
    c.stroke();
  });
  return { canvas, c };
}

function postcardFoot(c, y, note, landmark) {
  if (note) line(c, note, LEFT, y + 26, { size: 19, width: 680, color: INK.ink });
  line(c, 'circle.hiyaowl.com', RIGHT, y + 28, {
    size: 28,
    weight: 900,
    family: SERIF,
    color: INK.brand,
    align: 'right'
  });
  line(c, CREDIT(landmark), LEFT, y + 58, { size: 14, width: RIGHT - LEFT, color: INK.muted });
}

// A sheet of paper lying on the postcard.
function sheet(c, x, y, width, height) {
  c.save();
  c.shadowColor = INK.shadow;
  c.shadowBlur = 14;
  c.shadowOffsetY = 5;
  c.fillStyle = INK.sheet;
  c.fillRect(x, y, width, height);
  c.restore();
  c.strokeStyle = INK.rule;
  c.lineWidth = 1;
  c.strokeRect(x + .5, y + .5, width - 1, height - 1);
}

// The single-player result: the postcard with a picture for every question under it. Five questions make a 4:5 picture, the
// tallest that timelines show whole.
export function scoreImage(data, state, scope = {}, date = new Date(), look = 'day') {
  INK = LOOKS[look];
  const landmark = state.settings.challenge === 'landmark';
  const tap = isTap(state.settings);
  const kind = scoreKind(state.settings);
  const unit = inPoints(kind) ? '分' : '%';
  const results = state.history.map(q => q.results[state.you]);
  const done = headline(outcome(state.settings, results));
  const rows = cardRows(results.length);
  const tall = rows.at(-1) === 4 ? 350 : 430;
  const gap = 20;
  const summary = tap
    ? tapSummary(state.history, state.you, kind)
    : landmark ? landmarkSummary(state.history, state.you) : '';
  const { canvas, c } = postcard(data, state, {
    mark: state.daily ? `今日五題 No.${state.daily.number}` : '旅行明信片',
    label: done.label.replace('本局', ''),
    record: state.record,
    value: done.value,
    unit: done.unit,
    detail: [done.label === '總時間' ? '' : summary.replace(/^🎯\s*/u, ''), done.detail].filter(Boolean).join(' · '),
    below: rows.length * (tall + gap)
  }, date);
  // A picture for every question.
  let index = 0, y = TOP;
  for (const inRow of rows) {
    const wide = Math.min(530, (RIGHT - LEFT - gap * (inRow - 1)) / inRow);
    const start = (canvas.width - wide * inRow - gap * (inRow - 1)) / 2;
    for (let i = 0; i < inRow; i++, index++) {
      const round = state.history[index];
      const r = results[index];
      const verdict = stampVerdict(r, kind);
      const x = start + i * (wide + gap);
      const pad = 12;
      const photo = tall - 100;
      const radius = inRow === 4 ? 40 : 52;
      const density = inRow === 4 ? 1.1 : 1.35;
      sheet(c, x, y, wide, tall);
      comparison(c, data, round, state.you, x + pad, y + pad, wide - pad * 2, photo, {
        ...scope,
        density,
        covers: ([w]) => [
          [w - (radius * 2 - pad + 8) / density, 0, (radius * 2 - pad + 8) / density, (radius * 2 - pad + 8) / density]
        ]
      });
      drawStamp(
        c,
        x + wide - radius - 4,
        y + radius + 4,
        radius,
        verdict.label,
        '',
        stampTilt(round.id),
        stampColor(verdict.tier)
      );
      const base = y + pad + photo;
      const order = line(c, String(index + 1), x + 16, base + 34, { size: 20, weight: 700, color: INK.muted });
      line(c, questionName(round), x + 24 + order, base + 35, {
        size: 26,
        width: wide - 40 - order,
        weight: 900,
        family: SERIF,
        color: INK.strong
      });
      const shown = line(c, scoreNumber(r.score, kind), x + 16, base + 73, {
        size: 30,
        weight: 900,
        family: SERIF,
        color: INK.strong
      });
      const after = x + 20 + shown;
      const mark = line(c, unit, after, base + 72, { size: 19, weight: 700, color: INK.strong });
      line(
        c,
        [roundNote(round, r, state.settings), `${(Math.round(r.elapsed / 100) / 10).toFixed(1)} 秒`].filter(Boolean).join(' · '),
        x + wide - 16,
        base + 72,
        { size: 19, width: x + wide - 28 - after - mark, color: INK.muted, align: 'right' }
      );
    }
    y += tall + gap;
  }
  postcardFoot(
    c,
    y,
    look === 'night'
      ? tap ? '紅針：你點的位置　金色：正解' : landmark ? '橘圈：圈的範圍　金針：景點　虛線：差多遠' : '橘線：圈的範圍　金色虛線：正解　金色：圈對的地方'
      : tap ? '紅針：你點的位置　金色：正解' : landmark ? '實線：圈的範圍　紅針：景點　虛線：差多遠' : '實線：圈的範圍　紅色虛線：正解　金色：圈對的地方',
    landmark
  );
  return canvas;
}

// Today's five without giving them away: the postcard, and a postmark for each question with its score. It is handed scores and
// nothing else, so no name, map or place can end up in the picture.
export function dailyImage(data, { settings, daily, sender, streak = 0, results }, date = new Date(), look = 'day') {
  INK = LOOKS[look];
  const kind = scoreKind(settings);
  const done = headline(outcome(settings, results));
  const below = 260;
  const { canvas, c } = postcard(data, { mode: 'single', settings, daily, sender, history: results }, {
    mark: `今日五題 No.${daily.number}`,
    label: done.label.replace('本局', ''),
    value: done.value,
    unit: done.unit,
    detail: [streak > 1 ? `連續 ${streak} 天` : '', done.detail].filter(Boolean).join(' · '),
    below
  }, date);
  const wide = (RIGHT - LEFT) / results.length;
  results.forEach((r, i) => {
    const x = LEFT + wide * (i + .5), verdict = stampVerdict(r, kind);
    drawStamp(c, x, TOP + 88, 82, verdict.label, '', stampTilt(`${daily.date}:${i}`), stampColor(verdict.tier));
    line(c, scoreText(r.score, kind), x, TOP + 222, {
      size: 30,
      weight: 900,
      family: SERIF,
      color: INK.strong,
      align: 'center'
    });
  });
  postcardFoot(c, TOP + below, '', false);
  return canvas;
}

// The lightning round has too many answers for a map each: the postcard, and under it every place with the mark it earned.
export function blitzImage(data, { settings, sender, record, results, names }, date = new Date(), look = 'day') {
  INK = LOOKS[look];
  const kind = scoreKind(settings), done = headline(outcome(settings, results));
  const columns = 4;
  const row = 56;
  const below = Math.ceil(results.length / columns) * row + 34;
  const { canvas, c } = postcard(data, { mode: 'single', settings, sender, history: results }, {
    mark: '旅程結算', label: done.label, record, value: done.value, unit: done.unit, detail: done.detail, below
  }, date);
  const wide = (RIGHT - LEFT) / columns;
  results.forEach((r, i) => {
    const x = LEFT + wide * (i % columns), y = TOP + row * Math.floor(i / columns) + row / 2;
    const { tier } = stampVerdict(r, kind), hit = r.tap?.hit === true;
    c.beginPath();
    c.arc(x + 18, y, 17, 0, Math.PI * 2);
    c.fillStyle = tier === 'perfect' ? INK.red : hit ? INK.soft : INK.under;
    c.fill();
    c.lineWidth = 2;
    c.strokeStyle = hit ? INK.red : INK.muted;
    c.setLineDash(tier === 'skip' ? [4, 4] : []);
    c.stroke();
    c.setLineDash([]);
    line(c, String(i + 1), x + 18, y + 6, {
      size: 16, weight: 700, color: tier === 'perfect' ? INK.onRed : hit ? INK.deep : INK.muted, align: 'center'
    });
    line(c, names[i], x + 44, y + 8, {
      size: 24, width: wide - 56, weight: 700, family: SERIF, color: hit ? INK.strong : INK.muted
    });
  });
  postcardFoot(c, TOP + below, '', true);
  return canvas;
}

// 看形狀猜地名: the postcard, and under it the five outlines with their names. places: { id, geometry, label, county, result }.
export function shapesImage(data, { title, sender, record, done, places }, date = new Date(), look = 'day') {
  INK = LOOKS[look];
  const tall = 330;
  const gap = 16;
  const { canvas, c } = postcard(data, { mode: 'single', trip: { title, sub: `${done.total} 題` }, sender }, {
    mark: '旅程結算',
    label: '答對',
    record,
    value: String(done.right),
    unit: `／${done.total} 題`,
    detail: `作答 ${durationText(done.time)}`,
    below: tall + 28
  }, date);
  const wide = (RIGHT - LEFT - gap * (places.length - 1)) / places.length;
  places.forEach(({ id, geometry, label, county, result }, i) => {
    const x = LEFT + (wide + gap) * i, verdict = stampVerdict(result, 'tap');
    sheet(c, x, TOP, wide, tall);
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [px, py] of geometry.flat(2)) {
      box[0] = Math.min(box[0], px);
      box[1] = Math.min(box[1], py);
      box[2] = Math.max(box[2], px);
      box[3] = Math.max(box[3], py);
    }
    const scale = Math.min((wide - 40) / (box[2] - box[0]), 172 / (box[3] - box[1]));
    c.save();
    c.translate(x + wide / 2, TOP + 138);
    c.scale(scale, -scale);
    c.translate(-(box[0] + box[2]) / 2, -(box[1] + box[3]) / 2);
    c.fillStyle = verdict.tier === 'perfect' ? INK.brand : INK.rule;
    trace(c, geometry, 'fill', 'evenodd');
    c.restore();
    drawStamp(c, x + wide - 34, TOP + 34, 32, verdict.label, '', stampTilt(id), stampColor(verdict.tier));
    if (county) line(c, county, x + wide / 2, TOP + 262, { size: 19, width: wide - 20, color: INK.muted, align: 'center' });
    line(c, label, x + wide / 2, TOP + 298, {
      size: 30, width: wide - 20, weight: 900, family: SERIF, color: INK.strong, align: 'center'
    });
  });
  postcardFoot(c, TOP + tall + 28, '', false);
  return canvas;
}

const MEDALS = { 1: ['#d9a83f', '#3b2c08'], 2: ['#c3c8ca', '#2f3436'], 3: ['#cc9468', '#3a2413'] };

// The result of a room: the same postcard with the final standings under it, a strip of paper for every player.
export function multiplayerScoreImage(data, state, date = new Date(), look = 'day') {
  INK = LOOKS[look];
  const landmark = state.settings.challenge === 'landmark';
  const kind = scoreKind(state.settings);
  const players = state.standings;
  const count = state.history.length;
  const mine = players.find(p => p.id === state.you);
  const average = `平均${inPoints(kind) ? '得分' : '吻合度'}`;
  const ranked = mine?.rank != null;
  const long = count > 5;
  const head = 46;
  const tall = 96;
  const gap = 12;
  const legend = long ? Math.ceil(count / 5) * 32 + 14 : 0;
  const { canvas, c } = postcard(data, state, {
    mark: '多人結算',
    label: ranked ? `第 ${mine.rank} 名／${players.length} 人` : mine ? '本局無有效成績' : `${players.length} 人完成`,
    value: ranked ? String(mine.points) : '—',
    unit: ranked ? '點' : '',
    detail: ranked ? `${average} ${scoreText(mine.score, kind, true)} · 作答 ${durationText(mine.time)}` : '',
    below: head + players.length * (tall + gap) + legend
  }, date);
  const cell = Math.min(116, 580 / count);
  const cells = RIGHT - 8 - cell * count;
  const most = Math.max(1, ...players.map(p => p.points));
  const best = state.history.map((q, i) => Math.max(1, ...players.map(p => p.perQuestion[i].points)));
  state.history.forEach((q, i) => {
    const x = cells + cell * (i + .5);
    if (long) {
      line(c, String(i + 1), x, TOP + 28, { size: 20, weight: 700, color: INK.muted, align: 'center' });
    } else {
      line(c, questionName(q), x, TOP + 28, {
        size: 19,
        width: cell - 8,
        weight: 700,
        family: SERIF,
        color: INK.strong,
        align: 'center'
      });
    }
  });
  let y = TOP + head;
  for (const p of players) {
    sheet(c, LEFT, y, RIGHT - LEFT, tall);
    if (p.id === state.you) {
      c.strokeStyle = INK.accent;
      c.lineWidth = 3;
      c.strokeRect(LEFT + 1.5, y + 1.5, RIGHT - LEFT - 3, tall - 3);
    }
    const [fill, text] = MEDALS[p.rank] || [INK.sheet, INK.muted];
    c.beginPath();
    c.arc(LEFT + 48, y + tall / 2, 23, 0, Math.PI * 2);
    c.fillStyle = fill;
    c.fill();
    if (!MEDALS[p.rank]) {
      c.strokeStyle = INK.rule;
      c.lineWidth = 2;
      c.stroke();
    }
    line(c, p.rank == null ? '—' : String(p.rank), LEFT + 48, y + tall / 2 + 9, {
      size: 26,
      weight: 900,
      family: SERIF,
      color: text,
      align: 'center'
    });
    const x = LEFT + 88, wide = cells - x - 128;
    line(c, p.name, x, y + 37, { size: 27, width: wide, weight: 900, family: SERIF, color: INK.strong });
    c.fillStyle = INK.rule;
    c.fillRect(x, y + 49, wide, 8);
    c.fillStyle = tone(p.color, look);
    c.fillRect(x, y + 49, wide * p.points / most, 8);
    line(
      c,
      `平均 ${scoreText(p.score, kind, true)} · ${Number.isFinite(p.time) ? `${p.time.toFixed(1)} 秒` : '—'}`,
      x,
      y + 80,
      { size: 17, width: wide, color: INK.muted }
    );
    line(c, '點', cells - 22, y + 60, { size: 20, weight: 700, family: SERIF, color: INK.strong, align: 'right' });
    line(c, String(p.points), cells - 46, y + 61, {
      size: 42,
      weight: 900,
      family: SERIF,
      color: INK.strong,
      align: 'right'
    });
    p.perQuestion.forEach((r, i) => {
      const left = cells + cell * i;
      const middle = left + cell / 2;
      const { points, note } = roundCell(r, kind);
      const { tier } = stampVerdict(r, kind);
      const color = stampColor(tier);
      const full = tier === 'perfect';
      const radius = long ? 21 : 24;
      if (r.points === best[i]) {
        c.fillStyle = INK.best;
        c.fillRect(left + 3, y + 7, cell - 6, tall - 14);
      }
      c.beginPath();
      c.arc(middle, y + 38, radius, 0, Math.PI * 2);
      c.fillStyle = full ? color : ['great', 'hit'].includes(tier) ? INK.soft : INK.sheet;
      c.fill();
      c.strokeStyle = color;
      c.lineWidth = 2.5;
      c.stroke();
      line(c, points, middle, y + 45, {
        size: long ? 18 : 20,
        weight: 700,
        color: full ? INK.onRed : tier === 'miss' ? color : INK.deep,
        align: 'center'
      });
      line(c, note, middle, y + 82, { size: 16, width: cell - 10, color: INK.muted, align: 'center' });
    });
    y += tall + gap;
  }
  if (long) {
    state.history.forEach((q, i) => line(
      c,
      `${i + 1}　${questionName(q)}`,
      LEFT + (i % 5) * 216,
      y + 24 + Math.floor(i / 5) * 32,
      { size: 18, width: 206, color: INK.strong }
    ));
  }
  postcardFoot(c, y + legend, '', landmark);
  return canvas;
}
