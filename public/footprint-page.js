// The footprints page, a dialog over the home screen, and the line on the home screen that opens it.
import { FootprintMap } from './footprint-map.js';
import { bestOf, footprintCount, footprintProgress, readFootprints } from './footprints.js';
import { $, esc } from './page.js';

const PIN =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s7-6.5 7-11.5a7 7 0 1 0-14 0C5 14.5 12 21 12 21Z"/><circle cx="12" cy="9.5" r="2.5"/></svg>';

// One line, the same height with and without footprints, so the buttons under it stay where they are.
export function footprintRow(regions) {
  const { done, total, unit } = footprintCount(footprintProgress(regions, readFootprints()));
  const share = total ? done / total : 0;
  return `<button type="button" class="footprint-row" data-action="footprints" data-fill="${share}" aria-label="足跡，去過 ${done}／${total} 個${unit || '鄉鎮市區'}">${PIN}<strong>足跡</strong><i aria-hidden="true"></i><span>${done}<small>／${total}${unit && ` ${unit}`}</small></span></button>`;
}

function countyRow({ id, name, done, total }) {
  const count = done === total ? '<em>制霸</em>' : `<span>${done}<small>／${total}</small></span>`;
  return `<li><button type="button" data-action="footprints-county" data-county="${id}" data-fill="${done / total}" aria-pressed="false" aria-label="${esc(name)}，${done}／${total}"><strong>${esc(name)}</strong>${count}</button></li>`;
}

const NOWHERE_YET =
  '<li class="footprints-none"><p>還沒有足跡</p><button type="button" class="stamp-button" data-action="footprints-go">出發 →</button></li>';

// The widths of the bars; style attributes in markup are not allowed on this site.
export function fillBars(root) {
  for (const el of root.querySelectorAll('[data-fill]')) {
    el.style.setProperty('--fill', el.dataset.fill);
  }
}

export class FootprintPage {
  constructor(data, outline) {
    this.data = data;
    this.dialog = $('#footprints-dialog');
    this.map = new FootprintMap(this.dialog.querySelector('canvas'), data, {
      outline,
      onPick: place => this.pick(place)
    });
    // The dialog fades out first; the map is let go once it is out of sight.
    this.dialog.addEventListener('close', () => setTimeout(() => {
      if (!this.dialog.open) this.map.close();
    }, 220));
  }

  open() {
    this.prints = readFootprints();
    this.progress = footprintProgress(this.data.regions, this.prints);
    const { counties, touched } = this.progress;
    const { done, total, unit } = footprintCount(this.progress);
    this.dialog.classList.toggle('is-empty', !touched);
    this.dialog.querySelector('.footprints-count').innerHTML = `<strong>${done}</strong>／${total}${unit && ` ${unit}`}`;
    this.dialog.querySelector('.footprints-list').innerHTML = touched ? counties.map(countyRow).join('') : NOWHERE_YET;
    fillBars(this.dialog);
    this.dialog.showModal();
    this.map.open(this.prints);
    this.caption();
  }

  close() {
    this.dialog.close();
  }

  // A press on the map or on a row; the same county again, or the sea, goes back to the whole island.
  pick(place) {
    if (!this.progress.touched) return;
    const { county = null, town = null } = place || {};
    this.map.show(county, town);
    for (const row of this.dialog.querySelectorAll('[data-county]')) {
      const chosen = row.dataset.county === county;
      row.setAttribute('aria-pressed', String(chosen));
      if (chosen) row.scrollIntoView({ block: 'nearest' });
    }
    this.caption();
  }

  toggle(county) {
    this.pick(this.map.county === county ? null : { county });
  }

  // What is being looked at. A town without a footprint is not named: it may be a question some day.
  caption() {
    const { county, town } = this.map;
    const el = this.dialog.querySelector('.footprints-caption');
    const row = this.progress.counties.find(c => c.id === county);
    const seen = town && this.prints[town] ? this.data.regions.find(r => r.id === town) : null;
    const best = bestOf(this.prints[seen ? town : county]);
    el.hidden = !row;
    if (!row) return;
    const name = seen ? `${esc(row.name)}<b>${esc(seen.label)}</b>` : esc(row.name);
    el.innerHTML =
      `<strong>${name}</strong>${best ? `<span>最佳 ${best}</span>` : ''}<button type="button" class="text-link" data-action="footprints-all">全島</button>`;
  }

  redraw() {
    this.map.render();
  }
}
