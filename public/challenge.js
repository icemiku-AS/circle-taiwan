// A challenge link: the questions of a finished game with the sender's name and result, so a friend can play the same ones and
// compare. Everything travels in the part of the address after #, which browsers never send to a server.
import { BLITZ, RULES_VERSION, SURVIVAL, isTimed, questionPool, scoreKind, validateSettings } from '../shared/rules.js';
import { measureOf } from './outcome.js';
import { TIERS } from './passport.js';
import { selectQuestions } from './solo-game.js';

const FIELDS = ['play', 'challenge', 'difficulty', 'scope', 'county', 'town', 'pool', 'count'];
export const NAME_LIMIT = 16;

// Links come from anyone, so marks that hide or turn around the text beside a name are left out too.
export const cleanName = value =>
  [
    ...String(value ?? '').replace(
      /[\u0000-\u001f\u007f\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/gu,
      ''
    ).trim()
  ].slice(0, NAME_LIMIT).join('').trim();

// Survival draws up to fifty questions, too many for a link.
export const challengeable = settings => ![SURVIVAL, BLITZ].includes(settings.count);

const toBase64 = text =>
  btoa(String.fromCharCode(...new TextEncoder().encode(text))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');

const fromBase64 = text =>
  new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(
    atob(text.replaceAll('-', '+').replaceAll('_', '/')),
    c => c.charCodeAt(0)
  ));

// Runs over a whole set ask every place in it, so their questions need not be listed. tiers are the sender's stamps.
export function challengeHash({ settings, questions, name, result, tiers, date }) {
  const listed = !isTimed(settings);
  return `#c=${toBase64(JSON.stringify([
    1,
    RULES_VERSION,
    FIELDS.map(f => settings[f]),
    listed ? questions : 0,
    cleanName(name),
    [result.right, result.score, result.time],
    listed ? tiers.map(tier => TIERS.indexOf(tier)) : 0,
    date || 0
  ]))}`;
}

const broken = () => Object.assign(new Error('這個挑戰連結不完整，請朋友再傳一次'), { code: 'broken' });
const expired = () => Object.assign(new Error('這個挑戰是舊版遊戲傳的，沒辦法再玩同一組題目'), { code: 'expired' });

// The outer shape only; readChallenge checks it against the questions this version of the game has.
export function parseChallenge(hash) {
  if (!hash?.startsWith('#c=')) return null;
  let value;
  try { value = JSON.parse(fromBase64(/^#c=([\w-]{1,4000})$/.exec(hash)[1])); } catch { throw broken(); }
  if (!Array.isArray(value) ||
    value[0] !== 1 ||
    !Array.isArray(value[2]) ||
    value[2].length !== FIELDS.length ||
    !Array.isArray(value[5])) {
    throw broken();
  }
  return {
    rules: value[1],
    settings: Object.fromEntries(FIELDS.map((f, i) => [f, value[2][i]])),
    questions: value[3],
    name: cleanName(value[4]),
    result: value[5],
    tiers: value[6],
    date: /^\d{4}-\d{2}-\d{2}$/.test(value[7]) ? value[7] : null
  };
}

export function readChallenge(raw, regions) {
  if (raw.rules !== RULES_VERSION) throw expired();
  let settings;
  try { settings = validateSettings(raw.settings, 'single', regions); } catch { throw broken(); }
  if (!challengeable(settings)) throw broken();
  const pool = new Set(questionPool(settings, regions).map(r => r.id));
  const timed = isTimed(settings);
  const [right, score, time] = raw.result;
  let questions = null;
  if (!timed) {
    if (!Array.isArray(raw.questions) || new Set(raw.questions).size !== raw.questions.length) {
      throw broken();
    }
    if (raw.questions.some(id => !pool.has(id))) throw expired();
    // As many as the game itself would ask: a small pool gives fewer than the setting says.
    if (raw.questions.length !== selectQuestions({ regions }, settings).questions.length) {
      throw broken();
    }
    questions = raw.questions.slice();
  }
  const total = questions?.length ?? pool.size;
  const tiers = !timed &&
    Array.isArray(raw.tiers) &&
    raw.tiers.length === total &&
    raw.tiers.every(n => Number.isInteger(n) && TIERS[n])
    ? raw.tiers.map(n => TIERS[n])
    : null;
  if (!Number.isInteger(right) ||
    right < 0 ||
    right > total ||
    !Number.isFinite(score) ||
    score < 0 ||
    score > 100 ||
    !Number.isFinite(time) ||
    time < 0) {
    throw broken();
  }
  return {
    settings,
    questions,
    date: raw.date,
    rival: {
      name: raw.name || '朋友',
      tiers,
      result: { measure: measureOf(settings), kind: scoreKind(settings), total, right, score, time }
    }
  };
}
