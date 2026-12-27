// The result as a postcard, the same card for every kind of game. People post screenshots of it, so it holds what belongs in
// the picture and nothing else: the buttons wait outside.
import { esc } from './page.js';
import { stampDate } from './passport.js';
import { WAVES } from './postmarks.js';

// kicker, title and sub are plain words; everything else is ready-made HTML.
export function reportHTML({ kicker, title, sub, note = '', stamps = '', extra = '', card, sender = '', recipient }) {
  const postmark =
    `<svg viewBox="0 0 230 112"><path class="waves" d="${WAVES}"/><circle cx="172" cy="56" r="50"/><circle cx="172" cy="56" r="43"/><text x="172" y="52" text-anchor="middle">圈出台灣</text><text class="postmark-date" x="172" y="74" text-anchor="middle">${esc(stampDate())}</text></svg>`;
  return `<div class="report-hero"><div class="report-main"><div class="report-copy"><p class="report-kicker">${kicker}</p>`
    + `<h1>${esc(title)}</h1><p class="settings-summary">${esc(sub)}</p>${note}</div>${stamps}${extra}`
    + '<p class="report-mark"><strong>圈出台灣</strong> circle.hiyaowl.com</p></div>'
    + `<div class="report-side"><div class="report-stamps"><div class="score-card">${card}</div>`
    + `<div class="result-postmark" aria-hidden="true">${postmark}</div></div>`
    + `<dl class="postcard-address"><div class="postcard-from"><dt>寄件人</dt><dd id="sender">${sender}</dd></div>`
    + `<div><dt>收件人</dt><dd>${recipient}</dd></div></dl></div></div>`;
}

export const actionsHTML = buttons => `<div class="summary-actions">${buttons}</div><div id="share-fallback"></div>`;
