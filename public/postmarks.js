// The small pieces of the results page and the daily card: postmarks, dots, place names and the few drawings.
import { esc } from './page.js';
import { stampTilt, stampVerdict } from './passport.js';
import { questionName } from './share.js';

export function miniStamp(result, id, challenge) {
  const v = stampVerdict(result, challenge);
  return `<span class="mini-stamp tier-${v.tier}${v.label.length > 2 ? ' is-long' : ''}" data-tilt="${stampTilt(id)}" aria-hidden="true">${v.label}</span>`;
}

// The lines of a postmark that run out over the card.
export const WAVES = [30, 50, 70].map(y => `M0 ${y}q11-8 22 0t22 0t22 0t22 0t22 0`).join('');

export const tiersOf = (results, kind) => results.map(r => stampVerdict(r, kind).tier);

export const stampDots = (tiers, look = '') =>
  `<span class="stamp-dots${look}" aria-hidden="true">${tiers.map((tier, i) =>
    `<i class="tier-${tier}">${i + 1}</i>`).join('')}</span>`;

export const LENS =
  '<svg class="lens" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5M10.5 8v5M8 10.5h5"/></svg>';

// A town keeps its county and its own name each on one line.
export const placeHTML = q =>
  esc(questionName(q)).replace(
    /^(..[縣市])(.{2,}[鄉鎮市區])$/,
    '<span class="whole">$1</span><wbr><span class="whole">$2</span>'
  );

export const PEN = '<svg class="pen" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20l1-5L16 4l4 4L9 19z"/></svg>';
