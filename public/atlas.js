// Home atlas: a quiet map sheet of the island and a strip of postcards that tours real places.
// The postcards come from the same reviewed catalogue as the questions; a card that later turns up as a question is just luck.
import { thinRing } from './outlines.js';
import { esc } from './page.js';
import { SEAS, WAVE, letters, shoreRings, waveSpots } from './sea.js';
const KM = 1000;
const GRID = 50 * KM;
const HEIGHT = 1000;
const PAD = 28;
const CARDS = 10;
const DWELL = 6000;

export function shuffled(values, random = Math.random) {
  const list = [...values];
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

// Every island (outer rings only), thinned to about a third of a pixel on the sheet.
function landPath(land, project, metres = 200) {
  const rings = land.map(polygon => polygon[0]).filter(ring => ring?.length > 3);
  return rings.map(ring => {
    const points = thinRing(ring, metres);
    return 'M' + points.map(p => project(p).map(n => n.toFixed(1)).join(' ')).join('L') + 'Z';
  }).join('');
}

export function postmark(county, countyEn) {
  const short = county.replace(/[縣市]$/, '');
  return `<svg class="postmark" viewBox="0 0 100 60" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.4"><path d="M2 20q5-4 10 0t10 0 10 0 10 0"/><path d="M2 30q5-4 10 0t10 0 10 0 10 0"/><path d="M2 40q5-4 10 0t10 0 10 0 10 0"/><circle cx="72" cy="30" r="25"/><circle cx="72" cy="30" r="20.5" stroke-width=".7"/></g><text x="72" y="32" text-anchor="middle" class="postmark-zh">${esc(short)}</text><text x="72" y="42" text-anchor="middle" class="postmark-en">${esc(countyEn)}</text></svg>`;
}

export function postcard(spot, index, total) {
  return `<article class="postcard" aria-roledescription="字卡" aria-label="第 ${index + 1} 張，共 ${total} 張：${esc(spot.name)}"><span class="postcard-place">${esc(spot.county)}・${esc(spot.town)}</span><h3>${esc(spot.name)}</h3><i class="postcard-rule" aria-hidden="true"></i><p>${esc(spot.text)}</p><small>資料：交通部觀光署</small>${postmark(spot.county, spot.countyEn)}</article>`;
}

export class Atlas {
  constructor(root, data, { reducedMotion = () => false } = {}) {
    this.root = root;
    this.reducedMotion = reducedMotion;
    this.spots = [];
    this.index = 0;
    this.paused = false;
    this.hovered = false;
    const [x0, y0, x1, y1] = data.bounds;
    this.bounds = data.bounds;
    this.scale = (HEIGHT - PAD * 2) / (y1 - y0);
    this.width = (x1 - x0) * this.scale + PAD * 2;
    this.project = ([x, y]) => [PAD + (x - x0) * this.scale, PAD + (y1 - y) * this.scale];
    const km = n => n * KM * this.scale, outline = landPath(data.land, this.project);
    // The south-west and north-west corners of the island's box are open sea: room for the scale bar and the compass.
    root.innerHTML = `<div class="atlas-sheet">
      <div class="atlas-cartouche"><p class="atlas-title">把記憶<span>圈成一座島</span></p><p class="atlas-lede">看到地名，憑印象把它圈在地圖上</p></div>
      <svg class="atlas-svg" role="img" aria-label="臺灣地圖，圖釘標出目前字卡介紹的景點" preserveAspectRatio="xMidYMid meet">
        <defs><filter id="atlas-glow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="10"/></filter></defs>
        <g class="atlas-grid"></g>
        <g class="atlas-sea" aria-hidden="true">${waveSpots(shoreRings(data.land)).map(spot =>
      `<path class="atlas-wave" data-at="${this.project(spot.at).map(n => n.toFixed(1)).join(' ')}" d="${WAVE}"/>`).join('')}${SEAS.flatMap(letters).map(
        l =>
          `<text class="atlas-sea-name" data-at="${this.project(l.at).map(n => n.toFixed(1)).join(' ')}" text-anchor="middle">${l.char}</text>`
      ).join('')}</g>
        ${[44, 27, 12].map((_, i) => `<path class="atlas-shallow shallow-${i}" d="${outline}"/>`).join('')}
        <path class="atlas-shadow" d="${outline}"/>
        <path class="atlas-halo" d="${outline}" filter="url(#atlas-glow)"/>
        <path class="atlas-land" d="${outline}"/>
        <g class="atlas-lights"></g>
        <g class="atlas-dots"></g>
        <g class="atlas-pin" hidden><g class="atlas-pin-scale"><circle class="atlas-ripple" r="9"/><g class="atlas-pin-drop"><path class="atlas-pin-head" d="M0 0C-2.4-5.6-8-9-8-15.5a8 8 0 0 1 16 0C8-9 2.4-5.6 0 0Z"/><circle class="atlas-pin-eye" cy="-15.5" r="2.9"/></g></g></g>
        <g class="atlas-compass" data-x="${(PAD + km(16)).toFixed(1)}" data-y="${(PAD + km(26)).toFixed(1)}"><text y="-19" text-anchor="middle">N</text><circle r="12.5"/><path class="atlas-needle" d="M0-12l3.6 12h-7.2z"/><path d="M0 12l3.6-12h-7.2z"/></g>
        <g class="atlas-scale" data-x="${(PAD + km(8)).toFixed(1)}" data-y="${(HEIGHT - PAD - km(16)).toFixed(1)}"><path class="atlas-scale-light" d="M0 0h${km(50).toFixed(1)}"/><path class="atlas-scale-dark" d="M0 0h${km(25).toFixed(1)}"/><text class="atlas-scale-zero" dy="1.7em" text-anchor="middle">0</text><text class="atlas-scale-km" dy="1.7em" x="${km(50).toFixed(1)}" text-anchor="middle">50 km</text></g>
      </svg>
    </div>
    <section class="spotlight is-waiting" aria-labelledby="spotlight-title">
      <div class="spotlight-head"><h2 id="spotlight-title">隨機帶你逛台灣</h2>
        <div class="spotlight-nav"><button type="button" data-spot="prev" aria-label="上一張字卡">‹</button><button type="button" data-spot="pause" aria-pressed="false" aria-label="暫停輪播">❚❚</button><button type="button" data-spot="next" aria-label="下一張字卡">›</button></div></div>
      <div class="spotlight-track" tabindex="0" aria-label="景點字卡，可左右捲動">${postcard(
        { county: '', countyEn: '', town: '', name: '　', text: '　'.repeat(24) },
        0,
        1
      )}</div>
      <div class="spotlight-progress" aria-hidden="true"><i></i></div>
    </section>`;
    this.svg = root.querySelector('.atlas-svg');
    this.track = root.querySelector('.spotlight-track');
    this.fit();
    this.resize = new ResizeObserver(() => this.fit());
    this.resize.observe(root.querySelector('.atlas-sheet'));
    root.addEventListener('click', e => {
      const button = e.target.closest('[data-spot]');
      if (!button) return;
      if (button.dataset.spot === 'pause') {
        this.paused = !this.paused;
        this.syncPause();
      } else {
        this.go(this.index + (button.dataset.spot === 'next' ? 1 : -1), true);
      }
    });
    const spotlight = root.querySelector('.spotlight');
    spotlight.addEventListener('pointerenter', () => {
      this.hovered = true;
      this.syncPause();
    });
    spotlight.addEventListener('pointerleave', () => {
      this.hovered = false;
      this.syncPause();
    });
    spotlight.addEventListener('focusin', () => {
      this.hovered = true;
      this.syncPause();
    });
    spotlight.addEventListener('focusout', e => {
      if (!spotlight.contains(e.relatedTarget)) {
        this.hovered = false;
        this.syncPause();
      }
    });
    let settle;
    this.track.addEventListener('scroll', () => {
      clearTimeout(settle);
      settle = setTimeout(() => this.settle(), 90);
    }, { passive: true });
  }

  // The sheet keeps the island's scale and widens the sea, so the grid always reaches the edges.
  fit() {
    const box = this.svg.getBoundingClientRect();
    if (!box.width || !box.height) return;
    // --atlas-bias puts more of the spare sea on the left (where the desktop title sits) or centres the island.
    const bias = parseFloat(getComputedStyle(this.svg).getPropertyValue('--atlas-bias')) || .5;
    // Short sheets add sea above and below: 30 px over the north coast leaves room for a pin's head, 18 px under the south
    // tip keeps it off the frame. Sheets tall enough already have that room inside PAD and keep the island's full size.
    const k = Math.min(box.height / HEIGHT, (box.height - 48) / (HEIGHT - PAD * 2));
    const top = Math.min(0, PAD - 30 / k);
    const span = Math.max(HEIGHT, box.height / k);
    const width = Math.max(this.width, span * box.width / box.height);
    const left = -(width - this.width) * bias;
    if (this.viewWidth === width && this.box === box.height && this.bias === bias) {
      return;
    }
    this.viewWidth = width;
    this.box = box.height;
    this.bias = bias;
    // u = user units per screen pixel; marks, text and offsets are sized in pixels through it.
    const u = this.u = span / Math.min(box.height, box.width * span / width);
    this.svg.style.setProperty('--u', u.toFixed(3));
    this.svg.querySelector('.atlas-shadow').setAttribute(
      'transform',
      `translate(${(3 * u).toFixed(1)} ${(4 * u).toFixed(1)})`
    );
    // On small sheets the compass and the scale labels keep clear of the frame.
    const compass = this.svg.querySelector('.atlas-compass');
    const bar = this.svg.querySelector('.atlas-scale');
    compass.setAttribute(
      'transform',
      `translate(${Math.max(+compass.dataset.x, left + 34 * u).toFixed(1)} ${Math.max(
        +compass.dataset.y,
        top + 46 * u
      ).toFixed(1)}) scale(${u.toFixed(3)})`
    );
    // The label keeps west of the south tip, which reaches down beside it.
    bar.setAttribute(
      'transform',
      `translate(${Math.max(
        Math.min(+bar.dataset.x, PAD + 6 * KM * this.scale - 22 * u),
        left + 24 * u
      ).toFixed(1)} ${Math.min(+bar.dataset.y, top + span - 34 * u).toFixed(1)})`
    );
    this.svg.querySelector('.atlas-pin-scale').setAttribute('transform', `scale(${u.toFixed(3)})`);
    // Waves keep off the title, the compass and the scale bar.
    const at = el => el.getAttribute('transform').match(/translate\(([^)]*)\)/)[1].split(' ').map(Number);
    const [cx, cy] = at(compass);
    const [bx, by] = at(bar);
    const length = 50 * KM * this.scale;
    const taken = [
      [left, top, left + 300 * u, top + 190 * u],
      [cx - 36 * u, cy - 44 * u, cx + 36 * u, cy + 30 * u],
      [bx - 30 * u, by - 18 * u, bx + length + 44 * u, by + 36 * u]
    ];
    for (const mark of this.svg.querySelectorAll('.atlas-sea > *')) {
      const [x, y] = mark.dataset.at.split(' ').map(Number);
      mark.setAttribute('transform', `translate(${mark.dataset.at}) scale(${u.toFixed(3)})`);
      if (mark.classList.contains('atlas-wave')) {
        mark.classList.toggle('is-covered', taken.some(b => x > b[0] && x < b[2] && y > b[1] && y < b[3]));
      }
    }
    this.svg.setAttribute('viewBox', `${left.toFixed(1)} ${top.toFixed(1)} ${width.toFixed(1)} ${span.toFixed(1)}`);
    const [x0, y0, , y1] = this.bounds, lines = [];
    const fromX = x0 + (left - PAD) / this.scale;
    const toX = x0 + (left + width - PAD) / this.scale;
    for (let x = Math.ceil(fromX / GRID) * GRID; x <= toX; x += GRID) {
      const px = this.project([x, y0])[0];
      lines.push(`M${px.toFixed(1)} ${top.toFixed(1)}V${(top + span).toFixed(1)}`);
    }
    for (let y = Math.ceil((y0 - (top + span - HEIGHT + PAD) / this.scale) / GRID) * GRID; y <= y1 + (PAD - top) / this.scale; y += GRID) {
      const py = this.project([x0, y])[1];
      lines.push(`M${left.toFixed(1)} ${py.toFixed(1)}h${width.toFixed(1)}`);
    }
    this.svg.querySelector('.atlas-grid').innerHTML = `<path d="${lines.join('')}"/>`;
  }

  show(spots) {
    // Until now an invisible card held the strip's place, so nothing below it moves when the real ones arrive.
    const strip = this.root.querySelector('.spotlight');
    strip.classList.remove('is-waiting');
    this.lights(spots);
    this.spots = shuffled(spots).slice(0, CARDS);
    if (!this.spots.length) {
      strip.hidden = true;
      return;
    }
    this.track.innerHTML = this.spots.map((spot, i) => postcard(spot, i, this.spots.length)).join('');
    // Zero-length round-capped strokes draw dots that keep their pixel size at any zoom.
    this.svg.querySelector('.atlas-dots').innerHTML = this.spots.map(spot => {
      const [x, y] = this.project(spot.point);
      return `<path d="M${x.toFixed(1)} ${y.toFixed(1)}h0"/>`;
    }).join('');
    this.go(Math.min(1, this.spots.length - 1), false, true);
    this.syncPause();
    this.timer = setInterval(() => { if (this.running()) this.go(this.index + 1); }, DWELL);
  }

  // Night theme only (CSS hides them by day): a few town lights around every postcard place. Seeded, so they never jump.
  lights(spots) {
    let seed = 20261211;
    const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    const layers = ['', '', ''];
    for (const spot of spots) {
      for (let i = 0; i < 6; i++) {
        const angle = random() * Math.PI * 2;
        const reach = i ? Math.sqrt(random()) * 2.6 * KM : 0;
        const bright = random();
        const [x, y] = this.project([spot.point[0] + Math.cos(angle) * reach, spot.point[1] + Math.sin(angle) * reach]);
        layers[bright < .5 ? 0 : bright < .85 ? 1 : 2] += `M${x.toFixed(1)} ${y.toFixed(1)}h0`;
      }
    }
    this.svg.querySelector('.atlas-lights').innerHTML = `<path class="light-halo" d="${layers.join('')}"/>`
      + layers.map((d, i) => `<path class="light-${i}" d="${d}"/>`).join('');
  }

  running() {
    return !this.paused &&
      !this.hovered &&
      !this.reducedMotion() &&
      !document.hidden &&
      this.root.isConnected &&
      this.root.offsetParent !== null;
  }

  syncPause() {
    const button = this.root.querySelector('[data-spot="pause"]');
    // With reduced motion there is no autoplay, so the pause button goes away.
    const still = this.reducedMotion();
    button.hidden = still;
    button.setAttribute('aria-pressed', String(this.paused));
    button.setAttribute('aria-label', this.paused ? '繼續輪播' : '暫停輪播');
    button.textContent = this.paused ? '▶' : '❚❚';
    this.root.querySelector('.spotlight').classList.toggle('is-still', !this.running());
  }

  go(index, manual = false, instant = false) {
    if (!this.spots.length) return;
    index = (index + this.spots.length) % this.spots.length;
    const card = this.track.children[index];
    const wrap = !instant && Math.abs(index - this.index) > 1 && !this.reducedMotion();
    const move = () => this.track.scrollTo({
      left: card.offsetLeft - (this.track.clientWidth - card.offsetWidth) / 2,
      behavior: instant || wrap || this.reducedMotion() ? 'auto' : 'smooth'
    });
    if (wrap) {
      this.track.classList.add('is-wrapping');
      setTimeout(() => {
        move();
        this.track.classList.remove('is-wrapping');
      }, 260);
    } else {
      move();
    }
    this.mark(index);
    if (manual) {
      clearInterval(this.timer);
      this.timer = setInterval(() => {
        if (this.running()) this.go(this.index + 1);
      }, DWELL);
    }
  }

  // After a swipe, the card nearest the snap point becomes the one the pin follows.
  settle() {
    if (!this.spots.length) return;
    const anchor = this.track.scrollLeft + this.track.clientWidth / 2;
    let best = 0, distance = Infinity;
    [...this.track.children].forEach((card, i) => {
      const d = Math.abs(card.offsetLeft + card.offsetWidth / 2 - anchor);
      if (d < distance) {
        distance = d;
        best = i;
      }
    });
    if (best !== this.index) this.mark(best);
  }

  mark(index) {
    this.index = index;
    [...this.track.children].forEach((card, i) => card.classList.toggle('is-current', i === index));
    [...this.svg.querySelectorAll('.atlas-dots path')].forEach((dot, i) =>
      dot.classList.toggle('is-current', i === index));
    const pin = this.svg.querySelector('.atlas-pin');
    const [x, y] = this.project(this.spots[index].point);
    pin.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
    pin.removeAttribute('hidden');
    // Restart the drop and ripple for each new place.
    pin.classList.remove('is-dropping');
    void pin.getBoundingClientRect();
    pin.classList.add('is-dropping');
    const progress = this.root.querySelector('.spotlight-progress i');
    progress.classList.remove('is-running');
    void progress.offsetWidth;
    progress.classList.add('is-running');
  }
}
