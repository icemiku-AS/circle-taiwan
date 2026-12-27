import {
  validateSettings, questionPool, extentForQuestion, standings, displayName, BLITZ, BLITZ_PENALTY, SURVIVAL, SURVIVAL_LIVES, isMiss,
  isTap
} from '../shared/rules.js';
import { validatePoints } from '../shared/scoring.js';

let sequence = 0;

function localId() {
  if (globalThis.crypto?.getRandomValues) {
    return [...globalThis.crypto.getRandomValues(new Uint8Array(16))].map(n =>
      n.toString(16).padStart(2, '0')).join('');
  }
  return `${Date.now().toString(36)}-${++sequence}-${Math.random().toString(36).slice(2)}`;
}

// Questions this browser asked recently go last, oldest first, so repeats wait until the pool runs out.
function freshFirst(list, recent) {
  if (!recent?.length) return list;
  const age = new Map(recent.map((id, i) => [id, i]));
  return [
    ...list.filter(r => !age.has(r.id)),
    ...list.filter(r => age.has(r.id)).sort((a, b) => age.get(a.id) - age.get(b.id))
  ];
}

// Town games rotate through small, medium and large towns so one game is not all tiny city districts.
function mixSizes(list, random) {
  if (list.length < 6 || !list.every(r => Number.isFinite(r.areaM2))) return list;
  const ranked = [...list].sort((a, b) => a.areaM2 - b.areaM2);
  const size = Math.ceil(ranked.length / 3);
  const tier = new Map(ranked.map((r, i) => [r.id, Math.floor(i / size)]));
  const buckets = [0, 1, 2].map(t => list.filter(r => tier.get(r.id) === t));
  const out = [];
  const start = Math.floor(random() * 3);
  for (let i = 0; out.length < list.length; i++) {
    const bucket = buckets[(start + i) % 3];
    if (bucket.length) out.push(bucket.shift());
  }
  return out;
}

export function selectQuestions(data, input, random = Math.random, mode = 'single', recent = []) {
  const settings = validateSettings(input, mode, data.regions);
  const pool = questionPool(settings, data.regions);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const seen = new Set();
  const unique = settings.challenge !== 'landmark' ? pool : pool.filter(r => {
    const key = `${r.county}:${r.officialName || r.name}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const ordered = freshFirst(unique, recent);
  const picked = settings.challenge === 'town' ? mixSizes(ordered, random) : ordered;
  return { settings, questions: picked.slice(0, settings.count).map(r => r.id) };
}

export function createSoloRecord(settings, questions, nickname, now = Date.now(), id = localId) {
  return {
    id: id(), settings, questions, nickname, phase: 'answering', index: 0,
    rounds: [
      {
        id: id(),
        regionId: questions[0],
        start: now,
        points: [],
        closed: true,
        submittedAt: null,
        skipped: false,
        result: null
      }
    ]
  };
}

export class SoloGame {
  constructor(record, { data, engine, onChange = () => {}, onMessage = () => {}, now = Date.now, id = localId }) {
    Object.assign(this, { record, data, engine, onChange, onMessage, now, id });
    this.reviews = new Map();
    this.active = true;
    this.byId = new Map(data.regions.map(r => [r.id, r]));
    this.prewarm();
  }

  prewarm() { this.engine.prepare?.(this.current.regionId).catch(() => {}); }
  get current() { return this.record.rounds.at(-1); }
  nameOf(region) { return displayName(region, this.record.settings, this.data.regions); }

  get extent() {
    return extentForQuestion(
      this.record.settings,
      this.byId.get(this.current.regionId),
      this.data.regions,
      this.data.bounds
    );
  }

  get tap() { return isTap(this.record.settings); }
  get survival() { return this.record.settings.count === SURVIVAL; }

  get misses() {
    return this.record.rounds.filter(q => q.result && isMiss(q.result, this.record.settings.challenge)).length;
  }

  // Answering time of the questions already sent; one still being scored counts too.
  get spent() {
    const time = q => q.result?.elapsed ?? (q.submittedAt ? q.submittedAt - q.start : 0);
    return this.record.rounds.reduce((sum, q) => sum + time(q), 0);
  }

  // Lightning round: the time left as the question on screen began, and how many are right so far.
  get blitz() { return this.record.settings.count === BLITZ; }

  get left() {
    const wrong = this.record.rounds.filter(q => q.result && !q.skipped && !q.result.tap?.hit).length;
    return Math.max(0, (BLITZ - BLITZ_PENALTY * wrong) * 1000 - this.spent);
  }

  get right() { return this.record.rounds.filter(q => q.result?.tap?.hit === true).length; }

  // Time is up. The question on screen was never answered, so it is not part of the game; if it was the very first, it counts as
  // skipped, and there is something to show.
  async expire() {
    if (!this.active || !this.blitz || this.record.phase !== 'answering') return;
    if (this.record.rounds.length === 1) {
      await this.submit(this.current.id, true);
      return;
    }
    this.record.rounds.pop();
    this.record.phase = 'results';
    this.engine.close();
    this.publish();
  }

  publish() { if (this.active) this.onChange(this.view()); }

  // The first-game tutorial covers the map; the first question's clock starts once it closes.
  restartClock() {
    const q = this.current;
    if (this.active && this.record.phase === 'answering' && !q.submittedAt && !q.points.length) {
      q.start = this.now();
      this.publish();
    }
  }

  draft(points, closed = true) {
    if (!this.active || this.record.phase !== 'answering') return;
    this.current.points = validatePoints(points, this.data.playBounds);
    this.current.closed = closed;
  }

  async submit(questionId, skip = false) {
    if (!this.active || this.record.phase !== 'answering' || this.current.id !== questionId) return;
    if (!skip && !this.current.closed) throw new Error('請先完成圈選再送出');
    if (!skip && (this.tap ? this.current.points.length !== 1 : this.current.points.length < 3)) {
      throw new Error(this.tap ? '先在地圖上點一下，或跳過本題' : '請圈出範圍，或跳過本題');
    }
    const q = this.current;
    // A tap that comes in as the clock runs out is too late.
    if (this.blitz && this.record.rounds.length > 1 && this.now() - q.start >= this.left) {
      await this.expire();
      return;
    }
    q.submittedAt = this.now();
    q.skipped = skip;
    if (skip) {
      q.points = [];
      q.closed = true;
    }
    this.record.phase = 'scoring';
    this.publish();
    await this.compute(q);
  }

  async compute(q) {
    try {
      const review = await this.calculateReview(q);
      if (!this.active || this.current !== q) return;
      const result = review.results.solo;
      if (result.status === 'invalid' || result.status === 'unanswered') {
        this.record.phase = 'answering';
        q.submittedAt = null;
        q.skipped = false;
        this.onMessage(this.tap ? '先在地圖上點一下，或跳過本題' : '請圈出一個範圍，或跳過本題');
      } else {
        q.result = {
          score: result.score,
          status: result.status,
          elapsed: result.elapsed,
          breakdown: result.breakdown,
          ...(result.landmark ? { landmark: result.landmark } : {}),
          ...(result.tap ? { tap: result.tap } : {})
        };
        this.reviews.set(q.id, review);
        this.record.phase = 'reveal-scores';
      }
    } catch (error) {
      if (!this.active || this.current !== q) return;
      this.record.phase = 'error';
      this.error = error;
    }
    this.publish();
  }

  async retry() {
    if (!this.active || this.record.phase !== 'error') return;
    this.record.phase = 'scoring';
    this.error = null;
    this.publish();
    await this.compute(this.current);
  }

  redraw() {
    if (!this.active || this.record.phase !== 'error') return;
    this.current.submittedAt = null;
    this.current.skipped = false;
    this.record.phase = 'answering';
    this.error = null;
    this.publish();
  }

  next(questionId) {
    if (!this.active || this.record.phase !== 'reveal-scores' || this.current.id !== questionId) return;
    if (this.record.rounds.length === this.record.questions.length ||
      (this.survival && this.misses >= SURVIVAL_LIVES) ||
      (this.blitz && this.left <= 0)) {
      this.record.phase = 'results';
      this.engine.close();
    } else {
      this.record.index++;
      this.record.phase = 'answering';
      this.record.rounds.push({
        id: this.id(),
        regionId: this.record.questions[this.record.index],
        start: this.now(),
        points: [],
        closed: true,
        submittedAt: null,
        skipped: false,
        result: null
      });
      this.prewarm();
    }
    this.publish();
  }

  async calculateReview(q) {
    const value = await this.engine.score(q.regionId, q.points, this.data.playBounds);
    // Older compatible workers also return an unused clipped-answer geometry.
    const { answer, ...summary } = value.result;
    const result = { ...summary, elapsed: Math.max(0, q.submittedAt - q.start) };
    if (q.skipped) {
      result.status = 'skipped';
      result.score = 0;
    }
    const region = this.byId.get(q.regionId);
    return {
      regionId: q.regionId,
      name: this.nameOf(region),
      officialName: region.officialName,
      anchorLabel: region.anchorLabel,
      points: q.points,
      target: value.target,
      neutral: value.neutral,
      neutralNames: region.neutralNames || [],
      results: { solo: result },
      ...(value.targetPoint ? { targetPoint: value.targetPoint, answer: value.answer } : {})
    };
  }

  async review(id) {
    if (!this.active) throw new Error('本局已結束');
    if (!this.reviews.has(id)) throw new Error('尚未揭曉');
    return this.reviews.get(id);
  }

  view() {
    const r = this.record, q = this.current, revealed = r.phase === 'reveal-scores';
    const player = { id: 'solo', name: r.nickname, color: '#4a6b5a', loaded: true, left: false };
    const region = this.byId.get(q.regionId);
    return {
      local: true,
      type: 'state',
      mode: 'single',
      code: r.id,
      phase: r.phase,
      settings: r.settings,
      settingsRevision: 1,
      you: 'solo',
      hostId: 'solo',
      players: [player],
      daily: r.daily || null,
      serverNow: this.now(),
      error: this.tap ? '計分失敗，圖針已保留，請重試' : '計分失敗，圈選已保留，請重試或重畫',
      lives: this.survival ? Math.max(0, SURVIVAL_LIVES - this.misses) : null,
      left: this.blitz ? this.left : null,
      right: this.blitz ? this.right : null,
      question: r.phase === 'results' ? null : {
        id: q.id,
        name: this.nameOf(region),
        officialName: region.officialName,
        anchorLabel: region.anchorLabel,
        county: region.county,
        number: r.index + 1,
        count: this.survival || this.blitz ? null : r.questions.length,
        left: r.questions.length - r.rounds.length,
        start: q.start,
        deadline: null,
        points: q.points,
        closed: q.closed,
        extent: this.extent,
        locked: r.phase !== 'answering',
        checking: false,
        town: region.town,
        neutralNames: region.neutralNames || [],
        results: revealed ? { solo: q.result } : null,
        // Tap games colour in what is already answered; the question on screen shows its own reveal.
        ...(this.tap
          ? {
            done: r.rounds.filter(round => round !== q && round.result).map(round => [
              round.regionId,
              round.result.tap?.hit === true
            ])
          }
          : {})
      },
      spent: this.spent,
      rival: r.rival || null,
      history: r.phase === 'results' ? r.rounds.map(q => {
        const region = this.byId.get(q.regionId);
        return {
          id: q.id,
          regionId: q.regionId,
          name: this.nameOf(region),
          officialName: region.officialName,
          anchorLabel: region.anchorLabel,
          neutralNames: region.neutralNames || [],
          results: { solo: q.result }
        };
      }) : null,
      standings: r.phase === 'results'
        ? standings([player], r.rounds.map(q => ({ results: { solo: q.result } })), 0, 'single')
        : null
    };
  }

  stop() {
    this.active = false;
    this.reviews.clear();
    this.engine.close();
  }
}
