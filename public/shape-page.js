// 看形狀猜地名 on the page: the sheet with the outline, the four names under it and, at the end, the postcard. It keeps its own
// questions and clock; the map, the scoring engine and the room server are not involved.
import { $, esc, seconds } from './page.js';
import { durationText, keepBest } from './outcome.js';
import { shareText, stampTilt } from './passport.js';
import { miniStamp, placeHTML } from './postmarks.js';
import { rememberQuestions, recentQuestions } from './recent.js';
import { actionsHTML, reportHTML } from './report.js';
import { ShapeMap, boundsOf, drawShape, fitTo, stampCorner } from './shape-map.js';
import { SHAPE_SETTINGS, shapeOutcome, shapePlan, shapeResult } from './shapes.js';
import { outcomeBeside, shapesImage } from './share.js';
import { INK } from './theme.js';

export const SHAPE_TITLE = '看形狀猜地名';

// The county small above the town; a county stands alone.
const choiceHTML = (region, county) =>
  `<button type="button" class="shape-choice" data-action="shape-choose" data-choice="${region.id}">${region.level === 'town'
    ? `<small>${esc(county.name)}</small>`
    : ''}<strong>${esc(region.label)}</strong></button>`;

export class ShapePage {
  // outline(key) fetches 'county' or 'town-<county>' as [{ id, geometry }]; onAnswer hears 'perfect' or 'miss'; onDone follows
  // the last question.
  constructor(data, { outline, onAnswer, onDone }) {
    this.regions = data.regions;
    this.data = data;
    this.byId = new Map(data.regions.map(r => [r.id, r]));
    this.outline = outline;
    this.onAnswer = onAnswer;
    this.onDone = onDone;
    this.section = $('#shapes');
    this.map = new ShapeMap(this.section.querySelector('canvas'));
    // The same two switches as in every other game.
    this.section.querySelector('.shape-tools').append(
      ...['.sound-toggle', '.theme-toggle'].map(name => $(`.game-header ${name}`).cloneNode(true)));
    this.section.querySelector('canvas').addEventListener('click', () => this.next());
    this.rounds = [];
    this.results = [];
    this.finished = false;
  }

  // Draws the questions and fetches the lines they need, a few at most. Nothing changes on the page until all are here.
  async prepare() {
    const rounds = shapePlan(this.regions, { recent: recentQuestions('shape') });
    const keys = [...new Set(rounds.map(r => r.level === 'county' ? 'county' : `town-${r.county}`))];
    const sheets = new Map(await Promise.all(keys.map(async key => [key, await this.outline(key)])));
    for (const round of rounds) {
      round.around = sheets.get(round.level === 'county' ? 'county' : `town-${round.county}`)
        .filter(r => this.byId.has(r.id));
      if (!round.around.some(r => r.id === round.id)) throw new Error('地圖載入失敗，請重試');
    }
    return rounds;
  }

  begin(rounds) {
    this.rounds = rounds;
    this.results = [];
    this.finished = false;
    this.ask();
  }

  place(round, chosen = null) {
    const own = round.around.find(r => r.id === round.id), taken = round.around.find(r => r.id === chosen);
    return {
      geometry: own.geometry,
      label: this.byId.get(round.id).label,
      around: round.around,
      taken: taken && chosen !== round.id ? { geometry: taken.geometry, label: this.byId.get(chosen).label } : null
    };
  }

  get round() { return this.rounds[this.results.length - (this.answered ? 1 : 0)]; }

  ask() {
    this.answered = false;
    const { round, section } = this;
    section.classList.remove('is-answered');
    section.querySelector('.shape-count').textContent = `第 ${this.results.length + 1}／${this.rounds.length} 題`;
    section.querySelector('.shape-choices').innerHTML = round.choices.map(id => {
      const region = this.byId.get(id);
      return choiceHTML(region, this.byId.get(region.county));
    }).join('');
    section.querySelector('.stamp').hidden = true;
    section.querySelector('.shape-next').disabled = true;
    section.querySelector('[role="status"]').textContent = '';
    this.map.ask(this.place(round));
    this.since = performance.now();
  }

  choose(id) {
    const { round, section } = this;
    if (this.answered || this.finished || !round?.choices.includes(id)) return;
    const result = shapeResult(round, id, performance.now() - this.since), right = result.score === 100;
    this.results.push(result);
    this.answered = true;
    for (const button of section.querySelectorAll('.shape-choice')) {
      const { choice } = button.dataset;
      button.classList.toggle('is-right', choice === round.id);
      button.classList.toggle('is-wrong', choice === id && !right);
      button.setAttribute('aria-disabled', 'true');
    }
    section.classList.add('is-answered');
    const stamp = section.querySelector('.stamp');
    stamp.className = `stamp is-pressed tier-${right ? 'perfect' : 'miss'}`;
    stamp.style.setProperty('--tilt', `${stampTilt(round.id)}deg`);
    stamp.querySelector('.stamp-verdict').textContent = right ? '答對' : '答錯';
    stamp.hidden = false;
    const place = this.place(round, id), { width, height } = this.map, reach = stamp.offsetWidth + 2 * stamp.offsetTop;
    stamp.classList.toggle('is-left', stampCorner(place, width, height, reach) === 'left');
    section.querySelector('[role="status"]').textContent = `${right ? '答對了' : '答錯了'}，${this.byId.get(round.id).name}`;
    const next = section.querySelector('.shape-next');
    next.disabled = false;
    next.textContent = this.results.length === this.rounds.length ? '看成績 →' : '下一題 →';
    this.map.reveal(place);
    this.onAnswer(right ? 'perfect' : 'miss');
  }

  next() {
    if (!this.answered || this.finished) return;
    if (this.results.length < this.rounds.length) {
      this.ask();
      return;
    }
    this.finished = true;
    this.map.close();
    rememberQuestions('shape', this.rounds.map(r => r.id));
    this.done = shapeOutcome(this.results);
    this.best = keepBest(SHAPE_SETTINGS, this.done);
    this.onDone();
  }

  // Left half way, or the results put away.
  close() {
    this.map.close();
    this.rounds = [];
    this.results = [];
    this.answered = this.finished = false;
  }

  redraw() {
    this.map.render();
    if (this.finished) this.drawCards();
  }

  resultsHTML() {
    const { done, best: { best, record } } = this;
    const button = (action, label, look = '') =>
      `<button type="button"${look ? ` class="${look}"` : ''} data-action="${action}">${label}</button>`;
    const row = this.results.map((r, i) =>
      `<li>${miniStamp(r, this.rounds[i].id, 'tap')}<span class="stamp-place">${placeHTML(this.byId.get(this.rounds[i].id))}</span></li>`);
    const cards = this.results.map((r, i) => {
      const { id } = this.rounds[i], place = this.byId.get(id);
      const note = r.score === 100 ? '' : `<span>你猜${esc(this.byId.get(r.chosen).label)}</span>`;
      return `<article class="summary-item"><div class="summary-map is-still"><canvas data-shape="${i}" role="img" aria-label="${esc(place.name)}"></canvas></div>${miniStamp(r, id, 'tap')}<h3><small>${i + 1}</small><span>${placeHTML(place)}</span></h3><p>${note}<span>${seconds(r.elapsed)}</span></p></article>`;
    });
    return reportHTML({
      kicker: '旅程結算',
      title: SHAPE_TITLE,
      sub: `${done.total} 題`,
      stamps: `<ol class="stamp-row" aria-hidden="true">${row.join('')}</ol>`,
      card: `<p class="score-card-label">答對</p><p class="score-card-value">${done.right}<small>／${done.total} 題</small></p><p>作答 ${durationText(done.time)}</p>${best
        ? `<p class="best${record ? ' is-new' : ''}">${record ? '🏆 新紀錄！上次' : '最佳'} ${esc(outcomeBeside(best, done))}</p>`
        : ''}`,
      recipient: '下一次出發的你'
    })
      + actionsHTML(button('replay', '再玩一局', 'primary') + button('share', '分享成績') + button('copy-result', '複製成績') + button('leave', '回首頁'))
      + `<div class="summary-content"><div class="section-heading"><h2>沿途郵戳</h2><p>circle.hiyaowl.com</p></div><div class="summary-list">${cards.join('')}</div></div>`;
  }

  // Each answer where it lies, on the cards of the results page.
  drawCards() {
    const density = Math.min(devicePixelRatio || 1, 2);
    for (const canvas of document.querySelectorAll('#results [data-shape]')) {
      const i = Number(canvas.dataset.shape), place = this.place(this.rounds[i], this.results[i].chosen);
      const { width, height } = canvas.getBoundingClientRect();
      if (!width) continue;
      canvas.width = Math.round(width * density);
      canvas.height = Math.round(height * density);
      const view = fitTo(boundsOf(place.around.flatMap(r => r.geometry)), width, height, .9);
      drawShape(canvas.getContext('2d'), place, { width, height, density, view, shown: 1, ink: INK, names: false });
    }
  }

  picture(look, sender) {
    return shapesImage(this.data, {
      title: SHAPE_TITLE,
      sender,
      record: this.best.record,
      done: this.done,
      places: this.rounds.map((round, i) => {
        const region = this.byId.get(round.id);
        return {
          id: round.id,
          geometry: this.place(round).geometry,
          label: region.label,
          county: region.level === 'town' ? this.byId.get(region.county).name : '',
          result: this.results[i]
        };
      })
    }, undefined, look);
  }

  shareText(url) {
    return shareText({
      heading: `圈出台灣｜${SHAPE_TITLE}`,
      results: this.results,
      challenge: 'tap',
      summary: `答對 ${this.done.right}／${this.done.total} 題 · 作答 ${durationText(this.done.time)}`,
      url
    });
  }
}
