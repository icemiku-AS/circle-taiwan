// Today's five: on a Taiwan date everyone gets the same five questions, one kind per weekday,
// and this browser keeps the first finished run of each date and the streak of days in a row.
// Circling and tapping each have their own five of the same kind, and their own result; either one keeps the streak going.
import { RULES_VERSION, inPoints, isTap, roundScore, roundTime, scoreKind } from '../shared/rules.js';
import { selectQuestions } from './solo-game.js';
import { shareText } from './passport.js';
import { scoreText } from './share.js';
import { localStore } from './storage.js';

export const DAILY_KEY = 'circle-daily', DAILY_TAP_KEY = 'circle-daily-tap';
const keyOf = play => play === 'tap' ? DAILY_TAP_KEY : DAILY_KEY;
// Day No.1. Move it to the release date if the numbering should start there.
export const DAILY_START = '2026-12-12';
export const DAILY_COUNT = 5;
const KEEP = 400;
const DAY_MS = 864e5;
const TAIPEI_MS = 8 * 36e5;
const WEEKDAYS = '日一二三四五六';
// Weekends take two of the themed landmark packs in turn, so each comes back every other week.
const WEEKEND_PACKS = ['oldstreet', 'rail', 'spring', 'trip'];
const THEMES = {
  county: '縣市',
  town: '鄉鎮市區',
  popular: '熱門景點',
  night: '夜市',
  oldstreet: '老街',
  rail: '鐵道車站',
  spring: '溫泉',
  trip: '畢旅景點'
};
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const midnight = date => Date.parse(`${date}T00:00:00Z`);
export const taipeiDate = (ms = Date.now()) => new Date(ms + TAIPEI_MS).toISOString().slice(0, 10);
export const shiftDate = (date, days) => new Date(midnight(date) + days * DAY_MS).toISOString().slice(0, 10);
export const dailyNumber = date => Math.round((midnight(date) - midnight(DAILY_START)) / DAY_MS) + 1;
export const weekdayName = date => WEEKDAYS[new Date(midnight(date)).getUTCDay()];
export const dailyTheme = s => THEMES[s.challenge === 'landmark' ? s.pool : s.challenge];
// 12/12（六）
export const dailyDateLabel = date => `${Number(date.slice(5, 7))}/${Number(date.slice(8))}（${weekdayName(date)}）`;

// Monday counties, Tuesday and Thursday towns, Wednesday the top 100 landmarks, Friday night markets, weekends a theme.
export function dailySettings(date, play = 'circle') {
  const weekday = new Date(midnight(date)).getUTCDay();
  const base = {
    play,
    scope: 'mainland',
    county: '',
    town: '',
    pool: 'popular',
    count: DAILY_COUNT,
    seconds: null,
    capacity: 5,
    difficulty: 'easy',
    speedBonus: false
  };
  if (weekday === 1) return { ...base, challenge: 'county' };
  if (weekday === 2 || weekday === 4) return { ...base, challenge: 'town' };
  // Weeks run Monday to Sunday, counted from Monday 1970-01-05.
  const week = Math.floor((midnight(date) - midnight('1970-01-05')) / (7 * DAY_MS));
  const pool = weekday === 3
    ? 'popular'
    : weekday === 5 ? 'night' : WEEKEND_PACKS[(2 * week + (weekday === 0 ? 1 : 0)) % WEEKEND_PACKS.length];
  return { ...base, challenge: 'landmark', pool };
}

// A small seeded generator (FNV-1a hash into mulberry32): the same text always gives the same sequence.
export function seededRandom(text) {
  let seed = 2166136261;
  for (const char of String(text)) seed = Math.imul(seed ^ char.codePointAt(0), 16777619);
  seed >>>= 0;
  return () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = Math.imul(seed ^ (seed >>> 15), seed | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The date seeds the draw and this browser's recent questions are ignored, so every player with the same game data gets the same five.
// The tap five leave out the circle five of that day: finishing one game must not give away the other.
export function dailyPlan(data, date = taipeiDate(), play = 'circle') {
  const tap = play === 'tap', taken = tap ? dailyPlan(data, date).questions : [];
  const { settings, questions } = selectQuestions(
    data,
    dailySettings(date, play),
    seededRandom(`circle-daily:${tap ? 'tap:' : ''}${date}`),
    'single',
    taken
  );
  return { date, number: dailyNumber(date), settings, questions };
}

// What a finished run keeps; the fields are what a later leaderboard would need to receive.
export function dailyRecord(plan, results, standing, dataVersion, now = Date.now()) {
  const landmark = plan.settings.challenge === 'landmark', tap = isTap(plan.settings);
  return {
    date: plan.date,
    number: plan.number,
    play: tap ? 'tap' : 'circle',
    rules: RULES_VERSION,
    data: dataVersion || null,
    challenge: plan.settings.challenge,
    pool: landmark ? plan.settings.pool : null,
    questions: plan.questions.slice(),
    results: results.map(r => ({
      score: roundScore(Number.isFinite(r?.score) ? r.score : 0),
      time: roundTime(Number.isFinite(r?.elapsed) ? r.elapsed : 0),
      status: r?.status || 'unanswered',
      ...(tap
        ? {
          tap: {
            hit: r?.tap?.hit === true,
            distanceM: Number.isFinite(r?.tap?.distanceM) ? Math.round(r.tap.distanceM) : null
          }
        }
        : landmark ? { landmark: { hit: r?.landmark?.hit === true } } : {})
    })),
    score: Number.isFinite(standing?.score) ? standing.score : 0,
    time: Number.isFinite(standing?.time) ? standing.time : 0,
    finishedAt: now
  };
}

export function dailyDays(storage = localStore(), play = 'circle') {
  try {
    const days = JSON.parse(storage?.getItem(keyOf(play)) || '{}')?.days;
    if (!days || typeof days !== 'object' || Array.isArray(days)) return {};
    return Object.fromEntries(Object.entries(days).filter(([date, r]) =>
      DATE.test(date) && r && typeof r === 'object' && Array.isArray(r.results)));
  } catch { return {}; }
}

// The streak counts days, whichever game was played.
export const dailyStreak = (storage = localStore(), today = taipeiDate()) => dailyStatus(
  { ...dailyDays(storage, 'tap'), ...dailyDays(storage) },
  today
);

// The first finished run of a date is the one that counts: a second tab or a restart after finishing leaves it alone.
// Returns 'saved', 'kept' (that date already has a run) or 'failed' (no storage).
export function saveDaily(record, storage = localStore()) {
  const days = dailyDays(storage, record.play);
  if (days[record.date]) return 'kept';
  days[record.date] = record;
  const kept = Object.keys(days).sort().slice(-KEEP);
  try {
    if (!storage) return 'failed';
    storage.setItem(
      keyOf(record.play),
      JSON.stringify({ v: 1, days: Object.fromEntries(kept.map(date => [date, days[date]])) })
    );
    return 'saved';
  } catch { return 'failed'; }
}

// A streak survives until a whole Taiwan day passes without a finished run: before today's run it still counts yesterday's.
export function dailyStatus(days, today = taipeiDate()) {
  const run = from => {
    let n = 0;
    for (let date = from; days[date]; date = shiftDate(date, -1)) n++;
    return n;
  };
  const dates = Object.keys(days).sort();
  let best = 0, length = 0;
  dates.forEach((date, i) => {
    length = i && shiftDate(dates[i - 1], 1) === date ? length + 1 : 1;
    best = Math.max(best, length);
  });
  return {
    today: days[today] || null,
    streak: days[today] ? run(today) : run(shiftDate(today, -1)),
    best,
    total: dates.length
  };
}

// How a kept run was scored: the daily five always cover the whole island.
export const dailyKind = record => scoreKind({ play: record.play, challenge: record.challenge, scope: 'mainland' });

export function dailyShareText(record, streak, url) {
  const kind = dailyKind(record);
  const counted = record.results.filter(r => r.status !== 'calculation_failed');
  const answered = counted.filter(r => ['valid', 'ok'].includes(r.status));
  const hits = key => `${answered.filter(r => r[key]?.hit === true).length} / ${counted.length} 題`;
  const gaps = answered.map(r => r.tap?.distanceM).filter(Number.isFinite);
  const detail = kind === 'landmark'
    ? ` · 命中 ${hits('landmark')}`
    : kind === 'tap'
      ? ` · 答對 ${hits('tap')}`
      : kind === 'pin' && gaps.length
        ? ` · 平均差 ${(gaps.reduce((a, b) => a + b, 0) / gaps.length / 1000).toFixed(1)} km`
        : '';
  const average = `${inPoints(kind) ? '平均得分' : '平均吻合度'} ${scoreText(record.score, kind)}${detail}`;
  return shareText({
    heading: `圈出台灣｜今日五題 No.${record.number}${isTap(record) ? '（點一下）' : ''} · ${dailyTheme(record)} · ${record.date.replaceAll('-', '.')}`,
    results: record.results, challenge: kind, summary: `${average}${streak > 1 ? ` · 連續 ${streak} 天` : ''}`, url
  });
}
