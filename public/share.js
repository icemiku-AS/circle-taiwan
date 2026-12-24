import { drawPath, drawLandmarkTarget, drawPlayerPin } from './map.js';
import { paintShallows, shoreRings } from './sea.js';
// Postcards are printed on paper: share images keep the day palette whatever theme the page shows.
import { DAY as INK } from './theme.js';
import { SURVIVAL, inPoints, isTap, poolName, scoreKind } from '../shared/rules.js';
import { stampVerdict, stampDate, stampTilt } from './passport.js';
import { clockText, durationText, outcome, shownScore } from './outcome.js';

const SERIF = '"Noto Serif TC", "Songti TC", "PMingLiU", serif', SANS = '"Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif';
const CREDIT = landmark => `${landmark ? '景點：交通部觀光署、Wikidata、© OpenStreetMap 貢獻者；' : ''}行政邊界：內政部國土測繪中心／政府資料開放授權條款第 1 版`;
export const STAMP_COLORS = { perfect: INK.red, great: INK.red, hit: INK.red, near: INK.red, miss: INK.muted, skip: INK.muted, none: INK.muted, void: INK.muted };

// A round rubber stamp: a verdict, with a line under it if there is one, tilted the same way as on screen.
export function drawStamp(c, x, y, radius, verdict, line, tilt = -8, color = INK.red) {
  c.save(); c.translate(x, y); c.rotate(tilt * Math.PI / 180);
  c.globalAlpha = .9; c.strokeStyle = color; c.fillStyle = color; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillStyle = '#fcf8efd9'; c.beginPath(); c.arc(0, 0, radius, 0, Math.PI * 2); c.fill(); c.fillStyle = color;
  c.lineWidth = radius * .07; c.stroke();
  c.lineWidth = radius * .025; c.beginPath(); c.arc(0, 0, radius * .84, 0, Math.PI * 2); c.stroke();
  c.font = `900 ${Math.round(radius * (line ? verdict.length > 2 ? .35 : .44 : verdict.length > 2 ? .36 : .56))}px ${SERIF}`; c.fillText(verdict, 0, line ? -radius * .14 : radius * .03, radius * 1.5);
  if (line) { c.font = `700 ${Math.round(radius * .24)}px ${SANS}`; c.fillText(line, 0, radius * .38, radius * 1.4); }
  c.restore();
}

function airmailBorder(c, width, height, band = 14) {
  c.save(); c.beginPath(); c.rect(0, 0, width, height); c.rect(band, band, width - band * 2, height - band * 2); c.clip('evenodd');
  for (let k = 0, i = -height; i < width + height; k++, i += 56) {
    c.fillStyle = k % 2 ? INK.accent : INK.red;
    c.beginPath(); c.moveTo(i, 0); c.lineTo(i + 28, 0); c.lineTo(i + 28 - height, height); c.lineTo(i - height, height); c.closePath(); c.fill();
  }
  c.restore();
}

function postageStamp(c, data, x, y, width, height) {
  c.save();
  c.fillStyle = INK.card; c.fillRect(x - 8, y - 8, width + 16, height + 16);
  c.fillStyle = INK.paper;
  for (let i = 0; i <= width + 16; i += 16) { for (const yy of [y - 8, y + height + 8]) { c.beginPath(); c.arc(x - 8 + i, yy, 4.5, 0, Math.PI * 2); c.fill(); } }
  for (let i = 0; i <= height + 16; i += 16) { for (const xx of [x - 8, x + width + 8]) { c.beginPath(); c.arc(xx, y - 8 + i, 4.5, 0, Math.PI * 2); c.fill(); } }
  c.fillStyle = INK.accent; c.fillRect(x, y, width, height);
  const b = data.bounds, s = Math.min((width - 40) / (b[2] - b[0]), (height - 64) / (b[3] - b[1]));
  c.save(); c.translate(x + width / 2, y + (height - 26) / 2 + 4); c.scale(s, -s); c.translate(-(b[0] + b[2]) / 2, -(b[1] + b[3]) / 2);
  drawPath(c, data.land); c.fillStyle = INK.card; c.fill('nonzero'); c.restore();
  c.fillStyle = INK.card; c.font = `700 20px ${SERIF}`; c.textAlign = 'center'; c.fillText('臺灣', x + width / 2, y + height - 16);
  c.restore();
}

// Scores show one decimal (outcome.js). Rooms rank circled rounds on two, so there (fine) both are shown:
// two players on the same number share a place. Tapped rounds are often a plain 100 or 0 and drop the zeros.
export const scoreNumber = (value, kind = 'county', fine = false) => {
  const tapped = ['tap', 'pin'].includes(kind); if (fine && !tapped) return value.toFixed(2);
  const shown = shownScore(value); return tapped ? String(shown) : shown.toFixed(1);
};
export const scoreText = (value, kind = 'county', fine = false) => Number.isFinite(value) ? `${scoreNumber(value, kind, fine)}${inPoints(kind) ? ' 分' : '%'}` : '—';
export const questionName = question => question.name || question.officialName;
// A finished single-player game (outcome.js) in words: the big number is what that kind of game is about.
export const outcomeText = o => o.measure === 'survival' ? `${o.right} 題` : o.measure === 'time' ? `${o.right}／${o.total} 題 · ${clockText(o.time)}` : scoreText(o.score, o.kind);
// Beside another result: level on the score, the clock decides, so then it shows.
export const outcomeBeside = (o, other) => `${outcomeText(o)}${o.measure === 'score' && outcomeText(o) === outcomeText(other) ? ` · ${durationText(o.time)}` : ''}`;
// The same on one line, for messages.
export const outcomeLine = o => `${o.measure === 'survival' ? '生存' : o.measure === 'time' ? o.kind === 'tap' ? '答對' : '吻合過半' : inPoints(o.kind) ? '平均得分' : '平均吻合度'} ${outcomeText(o)}`;
export function headline(o) {
  const average = `平均${inPoints(o.kind) ? '得分' : '吻合度'} ${scoreText(o.score, o.kind)}`;
  if (o.measure === 'survival') return { label: '這次活了', value: String(o.right), unit: '題', detail: `${average} · 作答 ${durationText(o.time)}` };
  // A circled region counts from an overlap of one half, the same line survival draws.
  if (o.measure === 'time') return { label: '總時間', value: clockText(o.time), unit: '', detail: o.kind === 'tap' ? `答對 ${o.right}／${o.total} 題` : `吻合過半 ${o.right}／${o.total} 題 · ${average}` };
  return { label: `本局平均${inPoints(o.kind) ? '得分' : '吻合度'}`, value: scoreNumber(o.score, o.kind), unit: inPoints(o.kind) ? '分' : '%', detail: `作答 ${durationText(o.time)}` };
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
    for (let i = 0, step = Math.max(1, Math.ceil(from.length / 256)); i < from.length; i += step)
      for (let j = 0; j < ring.length; j++) best = Math.min(best, toSegment(from[i], ring[j], ring[(j + 1) % ring.length]));
    return best;
  };
  let best = Infinity;
  for (const ring of target.flat()) best = Math.min(best, nearest(points, ring), nearest(ring, points));
  return Number.isFinite(best) ? best : null;
}
export function landmarkSummary(history, playerId) {
  const rounds = history.filter(q => !q.voided && !Object.values(q.results || {}).some(r => r.status === 'calculation_failed'));
  const hits = rounds.filter(q => ['valid', 'ok'].includes(q.results[playerId]?.status) && q.results[playerId].landmark?.hit === true).length;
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
  if (kind === 'pin') return distanceM === 0 ? '🟢 點中了' : `${hit ? '🟢' : '🔴'} ${landmarkDistance(distanceM)}`;
  return hit ? '🟢 答對了' : `🔴 ${tappedName ? `${who}點到${tappedName}，` : ''}${landmarkDistance(distanceM)}`;
}
export function tapSummary(history, playerId, kind) {
  const taps = history.map(q => q.results[playerId]).filter(r => ['valid', 'ok'].includes(r?.status) && r.tap);
  const hits = taps.filter(r => r.tap.hit).length;
  if (kind === 'tap') return `🎯 答對：${hits} / ${history.length} 題（${history.length ? Math.round(100 * hits / history.length) + '%' : '—'}）`;
  return taps.length ? `🎯 平均差 ${(taps.reduce((sum, r) => sum + r.tap.distanceM, 0) / taps.length / 1000).toFixed(1)} km` : '🎯 這局沒有作答';
}
// One formatter, unit included, for every area on screen and on share images: m² below 10,000 m², km² above, where small
// values keep decimals and large ones get thousands separators. Display only; scores keep full precision.
export const areaText = areaM2 => {
  const m2 = Math.round(areaM2), km2 = areaM2 / 1e6;
  if (m2 < 10000) return `${m2.toLocaleString('zh-TW')} m²`;
  return `${km2 < 1 ? km2.toFixed(2) : km2 < 100 ? km2.toFixed(1) : Math.round(km2).toLocaleString('zh-TW')} km²`;
};
const landmarkDistance = meters => meters < 100 ? '差不到 0.1 km' : `差 ${(meters / 1000).toFixed(1)} km`;
export function landmarkDetails(detail) {
  if (!detail || detail.hit === null) return '圈選無效';
  return `${detail.hit ? '命中' : `未中 · ${landmarkDistance(detail.outsideDistanceM)}`} · 面積 ${areaText(detail.areaM2)}`;
}

// A trip in two lines, a title and the rest of what was chosen.
export function tripLines(data, settings, count) {
  const [what, where, ...rest] = challengeScope(data, settings).split(' · ');
  return { title: `${what} · ${where}`, sub: [...rest, settings.difficulty === 'hard' && '高手模式', settings.count === SURVIVAL && '生存模式', `${count} 題`, settings.seconds != null && `每題 ${settings.seconds} 秒`, settings.speedBonus && '快手加成'].filter(Boolean).join(' · ') };
}
// What the stamp on a finished question leaves unsaid: how far off, or how large the circle was.
export function roundNote(round, result, settings) {
  if (result.status === 'skipped') return '';
  if (isTap(settings)) return result.tap?.hit && scoreKind(settings) === 'tap' ? '' : tapFeedback(result, scoreKind(settings)).replace(/^[^ ]+ /, '');
  if (settings.challenge === 'landmark') return result.landmark?.hit ? `面積 ${areaText(result.landmark.areaM2)}` : result.landmark?.hit === false ? landmarkDistance(result.landmark.outsideDistanceM) : '';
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
  if (settings.challenge === 'landmark') return `景點挑戰 · ${settings.scope === 'county' ? data.regions.find(r => r.id === settings.county)?.name || '指定縣市' : '臺灣本島'} · ${poolName(settings)}`;
  if (settings.challenge === 'county') return '縣市挑戰 · 臺灣本島';
  const region = data.regions.find(r => r.id === (settings.challenge === 'village' ? settings.town : settings.county));
  return `${settings.challenge === 'village' ? '村里' : '鄉鎮市區'}挑戰 · ${region?.name || '全島'}`;
}

export function roundScoreText(result, challenge = 'county') {
  if (!result) return '—';
  if (result.voided) return `本題作廢${result.status === 'calculation_failed' ? '（計分失敗）' : ''}`;
  const status = { forced_missing: '未交卷', unanswered: '未作答', invalid: '圈選無效', calculation_failed: '計分失敗' }[result.status];
  return `${result.points > 0 ? `+${result.points}` : '0'} 點 · ${scoreText(result.score, challenge, true)}${status ? `（${status}）` : ''}`;
}

// Room option, as multiplayerRoundPoints in shared/rules.js applies it: the earliest answer at or above the threshold
// earns one point on top of the base, and exact ties for earliest all earn it.
export const speedBonusRule = challenge => `${challenge === 'landmark' ? '50 分' : '吻合度 50%'}以上、最早送出的人多 1 點`;

export function comparisonBounds(target = [], points = [], targetPoint = null) {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const ring of [...target.flat(), points, targetPoint ? [targetPoint] : []]) for (const [x, y] of ring) {
    box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y);
  }
  const span = Math.max(100, box[2] - box[0], box[3] - box[1]), margin = span * .12;
  return [box[0] - margin, box[1] - margin, box[2] + margin, box[3] + margin];
}

// What a reveal frames: the answer and everyone's marks, but never closer than a slice of the question's own map, so a
// near-perfect pin or a tiny district still shows where in Taiwan it is.
export function revealBounds(target, points, targetPoint, extent, share = .22) {
  const b = comparisonBounds(target || [], points || [], targetPoint || null), least = share * Math.max(extent[2] - extent[0], extent[3] - extent[1]);
  if (!b.every(Number.isFinite)) return extent.slice();
  return [0, 1, 2, 3].map(i => { const axis = i % 2, grow = Math.max(0, least - (b[axis + 2] - b[axis])) / 2; return b[i] + (i < 2 ? -grow : grow); });
}

let shore = { land: null, rings: null };
// ink: the page passes its live palette for on-screen thumbnails; share images use the day palette. scope.lines are the
// county lines, so a small map still says where in Taiwan it is; scope.density is canvas pixels per screen pixel.
export function comparison(context, data, round, playerId, x, y, width, height, scope = {}, ink = INK) {
  const points = round.points, result = round.results[playerId];
  // A small map has to say where it is, so it frames more around the answer than the reveal does: most of a county, or a
  // good piece of the island.
  const extent = scope.extentOf?.(round) || scope.extent, b = scope.tap && extent ? revealBounds(round.target, points, round.targetPoint, extent, extent === data.bounds ? .3 : .7) : round.targetPoint && scope.scopeOutline?.length ? comparisonBounds(scope.scopeOutline, points, round.targetPoint)
    : round.targetPoint && !points.length ? extent || data.bounds : comparisonBounds(round.target, points, round.targetPoint);
  const density = scope.density || 1, inset = round.targetPoint || scope.tap ? 30 * density : 0; // Leave room for the fixed-size pin at the edge of a comparison.
  const fitted = Math.min((width - inset * 2) / (b[2] - b[0]), (height - inset * 2) / (b[3] - b[1])), scale = fitted / density;
  context.save(); context.beginPath(); context.rect(x, y, width, height); context.clip();
  context.fillStyle = ink.sea; context.fillRect(x, y, width, height);
  context.translate(x + width / 2, y + height / 2); context.scale(fitted, -fitted); context.translate(-(b[0] + b[2]) / 2, -(b[1] + b[3]) / 2);
  const fill = (geometry, color) => { drawPath(context, geometry); context.fillStyle = color; context.fill('nonzero'); };
  if (shore.land !== data.land) shore = { land: data.land, rings: shoreRings(data.land) };
  if (ink.shallow) paintShallows(context, shore.rings, .4 / scale, ink.shallow);
  fill(data.land, ink.landTint);
  if (scope.lines) { drawPath(context, scope.lines); context.strokeStyle = ink.countyLine; context.lineWidth = 1 / scale; context.stroke(); }
  if (round.targetPoint && round.answer) fill(round.answer, `${ink.stroke}35`);
  for (const [key, color] of [['hit', ink.hit], ['extra', ink.extra], ['miss', ink.miss]]) if (result[key]) fill(result[key], color);
  if (scope.tap && round.target?.length) fill(round.target, ink.hit);
  if (round.neutral?.length && !scope.tap) fill(round.neutral, ink.neutral);
  if (round.targetPoint && scope.scopeOutline?.length) {
    drawPath(context, scope.scopeOutline); context.strokeStyle = ink.scopeHard; context.lineWidth = 1.2 / scale; context.stroke();
  }
  drawPath(context, data.land); context.strokeStyle = ink.coast; context.lineWidth = .8 / scale; context.stroke();
  context.lineJoin = 'round'; context.lineWidth = 2 / scale;
  if (points.length && !scope.tap) { drawPath(context, [[points]]); context.strokeStyle = ink.stroke; context.stroke(); }
  if (scope.tap && points.length && result.tap?.nearestPoint && result.tap.distanceM > 0) {
    context.beginPath(); context.moveTo(...points[0]); context.lineTo(...result.tap.nearestPoint); context.strokeStyle = ink.gap; context.setLineDash([6 / scale, 4 / scale]); context.stroke(); context.setLineDash([]);
  }
  if (round.targetPoint) drawLandmarkTarget(context, round.targetPoint, result.landmark, scale, 1, ink, scope.tap);
  else { drawPath(context, round.target); context.strokeStyle = scope.tap ? ink.answerLine : ink.target; context.setLineDash(scope.tap ? [] : [6 / scale, 4 / scale]); context.stroke(); context.setLineDash([]); }
  if (scope.tap && points.length === 1) drawPlayerPin(context, points[0], scale, ink.mine, ink.halo);
  context.restore();
}

// How many cards go in each row, so that no row ends in a gap: five are two and three.
export function cardRows(count) {
  const wide = count > 12 ? 4 : 3; if (count < wide) return count ? [count] : [];
  const short = (wide - count % wide) % wide;
  return [...Array(short).fill(wide - 1), ...Array((count - short * (wide - 1)) / wide).fill(wide)];
}
// Writes one line, smaller when it would not fit.
function line(c, text, x, y, { size, width, weight = 400, family = SANS, color = INK.ink, align = 'left' }) {
  c.fillStyle = color; c.textAlign = align; c.textBaseline = 'alphabetic';
  const font = px => { c.font = `${weight} ${px}px ${family}`; }; font(size);
  if (width) { const need = c.measureText(text).width; if (need > width) font(Math.max(size * .6, Math.floor(size * width / need))); }
  c.fillText(text, x, y, width);
  return c.measureText(text).width;
}
// The single-player result as a postcard: the trip and its score on the left, stamp, postmark and address on the right, and a
// picture for every question under them. Five questions make a 4:5 picture, the tallest that timelines show whole.
export function scoreImage(data, state, scope = {}, date = new Date()) {
  const landmark = state.settings.challenge === 'landmark', tap = isTap(state.settings), kind = scoreKind(state.settings), unit = inPoints(kind) ? '分' : '%';
  const results = state.history.map(q => q.results[state.you]), done = headline(outcome(state.settings, results)), trip = tripLines(data, state.settings, results.length);
  const rows = cardRows(results.length), tall = rows.at(-1) === 4 ? 350 : 430, gap = 20, top = 500, left = 64, right = 1136;
  const canvas = document.createElement('canvas'); canvas.width = 1200; canvas.height = top + rows.length * (tall + gap) + 100;
  const c = canvas.getContext('2d'); c.fillStyle = INK.paper; c.fillRect(0, 0, canvas.width, canvas.height);
  airmailBorder(c, canvas.width, canvas.height, 18);
  c.fillStyle = INK.card; c.fillRect(28, 28, canvas.width - 56, canvas.height - 56);
  // Left: the message.
  const brand = line(c, '圈出台灣', left, 104, { size: 38, weight: 900, family: SERIF, color: INK.accent });
  line(c, state.daily ? `今日五題 No.${state.daily.number}` : '旅行明信片', left + brand + 18, 102, { size: 24, weight: 700, color: INK.red });
  line(c, trip.title.replace(' · ', '・'), left, 182, { size: 54, width: 600, weight: 900, family: SERIF, color: INK.coast });
  line(c, trip.sub, left, 226, { size: 25, width: 600, color: INK.muted });
  const label = line(c, done.label.replace('本局', ''), left, 292, { size: 25, weight: 700, color: INK.coast });
  if (state.record) line(c, '新紀錄！', left + label + 16, 292, { size: 25, weight: 700, color: INK.red });
  const number = line(c, done.value, left - 4, 412, { size: 128, width: 520, weight: 900, family: SERIF, color: INK.red });
  if (done.unit) line(c, done.unit, left + number + 10, 408, { size: 40, weight: 700, family: SERIF, color: INK.red });
  const summary = tap ? tapSummary(state.history, state.you, kind) : landmark ? landmarkSummary(state.history, state.you) : '';
  line(c, [done.label === '總時間' ? '' : summary.replace(/^🎯\s*/u, ''), done.detail].filter(Boolean).join(' · '), left, 460, { size: 25, width: 600 });
  // Right: the address side.
  c.strokeStyle = INK.rule; c.lineWidth = 2; c.beginPath(); c.moveTo(704, 76); c.lineTo(704, top - 40); c.stroke();
  postageStamp(c, data, 986, 76, 142, 180);
  c.save(); c.strokeStyle = INK.red; c.globalAlpha = .75; c.lineWidth = 4;
  for (const y of [222, 246, 270]) { c.beginPath(); c.moveTo(738, y); for (let x = 738; x < 850; x += 28) c.quadraticCurveTo(x + 7, y - 12, x + 14, y), c.quadraticCurveTo(x + 21, y + 12, x + 28, y); c.stroke(); }
  c.restore();
  drawStamp(c, 924, 236, 78, '圈出台灣', stampDate(date), -12);
  [['寄件人', state.sender], ['收件人', recipient(state)]].filter(([, name]) => name).reverse().forEach(([who, name], i) => {
    const y = 446 - i * 62; line(c, who, 738, y, { size: 21, color: INK.muted }); line(c, name, 822, y, { size: 32, width: right - 822, weight: 700, family: SERIF, color: INK.coast });
    c.strokeStyle = INK.rule; c.beginPath(); c.moveTo(738, y + 16); c.lineTo(right, y + 16); c.stroke();
  });
  // A picture for every question.
  let index = 0, y = top;
  for (const inRow of rows) {
    const wide = Math.min(530, (right - left - gap * (inRow - 1)) / inRow), start = (canvas.width - wide * inRow - gap * (inRow - 1)) / 2;
    for (let i = 0; i < inRow; i++, index++) {
      const round = state.history[index], r = results[index], verdict = stampVerdict(r, kind), x = start + i * (wide + gap), pad = 12, photo = tall - 100, radius = inRow === 4 ? 40 : 52;
      c.save(); c.shadowColor = '#2a262026'; c.shadowBlur = 14; c.shadowOffsetY = 5; c.fillStyle = '#fffdf7'; c.fillRect(x, y, wide, tall); c.restore();
      c.strokeStyle = INK.rule; c.lineWidth = 1; c.strokeRect(x + .5, y + .5, wide - 1, tall - 1);
      comparison(c, data, round, state.you, x + pad, y + pad, wide - pad * 2, photo, { ...scope, density: inRow === 4 ? 1.1 : 1.35 });
      drawStamp(c, x + wide - radius - 4, y + radius + 4, radius, verdict.label, '', stampTilt(round.id), STAMP_COLORS[verdict.tier]);
      const base = y + pad + photo, order = line(c, String(index + 1), x + 16, base + 34, { size: 20, weight: 700, color: INK.muted });
      line(c, questionName(round), x + 24 + order, base + 35, { size: 26, width: wide - 40 - order, weight: 900, family: SERIF, color: INK.coast });
      const shown = line(c, scoreNumber(r.score, kind), x + 16, base + 73, { size: 30, weight: 900, family: SERIF, color: INK.coast }), after = x + 20 + shown;
      const mark = line(c, unit, after, base + 72, { size: 19, weight: 700, color: INK.coast });
      line(c, [roundNote(round, r, state.settings), `${(Math.round(r.elapsed / 100) / 10).toFixed(1)} 秒`].filter(Boolean).join(' · '), x + wide - 16, base + 72, { size: 19, width: x + wide - 28 - after - mark, color: INK.muted, align: 'right' });
    }
    y += tall + gap;
  }
  line(c, tap ? '紅針：你點的位置　金色：正解' : landmark ? '實線：圈的範圍　紅針：景點　虛線：差多遠' : '實線：圈的範圍　紅色虛線：正解　金色：圈對的地方', left, y + 26, { size: 19, width: 680, color: INK.ink });
  line(c, 'circle.hiyaowl.com', right, y + 28, { size: 28, weight: 900, family: SERIF, color: INK.accent, align: 'right' });
  line(c, CREDIT(landmark), left, y + 58, { size: 14, width: right - left, color: INK.muted });
  return canvas;
}

export function multiplayerScoreImage(data, state) {
  const landmark = state.settings.challenge === 'landmark', kind = scoreKind(state.settings);
  const canvas = document.createElement('canvas'), c = canvas.getContext('2d');
  const players = state.standings, groups = Math.ceil(players.length / 4), cellWidth = 840 / Math.min(4, players.length), lineHeight = 26;
  const wrap = (text, width) => {
    const lines = [''];
    for (const char of text) {
      if (lines.at(-1) && c.measureText(lines.at(-1) + char).width > width) lines.push('');
      lines[lines.length - 1] += char;
    }
    return lines;
  };
  const playerName = p => `${p.name}${p.id === state.you ? '（你）' : ''}${players.some(other => other.id !== p.id && other.name === p.name) ? ` #${p.id.slice(0, 4)}` : ''}`;
  c.font = `20px ${SANS}`;
  const blocks = Array.from({ length: groups }, (_, group) => {
    const entries = players.slice(group * 4, group * 4 + 4);
    const names = entries.map(p => wrap(playerName(p), cellWidth - 24));
    const rows = state.history.map((q, index) => {
      const title = wrap(`${index + 1}. ${questionName(q)}`, 245), cells = entries.map(p => wrap(roundScoreText(p.perQuestion[index], kind), cellWidth - 24));
      return { title, cells, height: 24 + Math.max(title.length, ...cells.map(lines => lines.length)) * lineHeight };
    });
    return { entries, names, rows, headerHeight: 24 + Math.max(...names.map(lines => lines.length)) * lineHeight };
  });
  canvas.width = 1200;
  canvas.height = 280 + players.length * 64 + blocks.reduce((height, block) => height + 60 + block.headerHeight + block.rows.reduce((sum, row) => sum + row.height, 0), 0) + 80;
  c.fillStyle = INK.paper; c.fillRect(0, 0, canvas.width, canvas.height); airmailBorder(c, canvas.width, canvas.height);
  c.fillStyle = INK.accent; c.font = `900 40px ${SERIF}`; c.fillText('圈出台灣｜多人結算', 40, 65);
  c.fillStyle = INK.ink; c.font = `23px ${SANS}`; c.fillText(challengeScope(data, state.settings), 40, 108, 1120);
  c.fillText(`${state.settings.difficulty === 'hard' ? '高手模式 · ' : ''}${state.history.length} 題 · 每題 ${state.settings.seconds} 秒 · ${players.length} 人`, 40, 146);
  if (players.every(p => p.rank == null)) { c.fillStyle = INK.gap; c.font = `19px ${SANS}`; c.fillText('本局無有效成績', 40, 185); }
  c.fillStyle = INK.muted; c.font = `20px ${SANS}`;
  ['名次', '玩家', '總積分', inPoints(kind) ? '平均得分' : '平均吻合度', '總時間'].forEach((text, i) => c.fillText(text, [40, 128, 640, 815, 1005][i], 220));
  let y = 260;
  players.forEach(p => {
    c.fillStyle = INK.ink; c.font = `bold 25px ${SANS}`;
    c.fillText(p.rank == null ? '—' : `#${p.rank}`, 40, y);
    c.fillStyle = p.color; c.fillText(playerName(p), 128, y, 450);
    c.fillStyle = INK.ink; c.fillText(`${p.points} 點`, 640, y);
    c.font = `23px ${SANS}`; c.fillText(scoreText(p.score, kind, true), 815, y);
    c.fillText(p.time == null ? '—' : `${p.time.toFixed(1)} 秒`, 1005, y);
    c.strokeStyle = INK.rule; c.beginPath(); c.moveTo(40, y + 20); c.lineTo(1160, y + 20); c.stroke(); y += 64;
  });
  blocks.forEach((block, index) => {
    y += 30; c.fillStyle = INK.accent; c.font = `900 26px ${SERIF}`;
    c.fillText(`逐題成績${groups > 1 ? `（${index * 4 + 1}–${index * 4 + block.entries.length} 位玩家）` : ''}`, 40, y); y += 30;
    c.font = `20px ${SANS}`;
    block.names.forEach((lines, column) => { c.fillStyle = block.entries[column].color; lines.forEach((line, i) => c.fillText(line, 320 + column * cellWidth, y + 24 + i * lineHeight)); });
    y += block.headerHeight;
    block.rows.forEach(row => {
      c.fillStyle = INK.ink; row.title.forEach((line, i) => c.fillText(line, 40, y + 24 + i * lineHeight));
      row.cells.forEach((lines, column) => lines.forEach((line, i) => c.fillText(line, 320 + column * cellWidth, y + 24 + i * lineHeight)));
      y += row.height; c.strokeStyle = INK.rule; c.beginPath(); c.moveTo(40, y); c.lineTo(1160, y); c.stroke();
    });
  });
  c.fillStyle = INK.muted; c.font = `15px ${SANS}`;
  c.fillText(`${CREDIT(landmark)} · circle.hiyaowl.com`, 40, canvas.height - 36, 1120);
  return canvas;
}
