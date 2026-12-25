// Small helpers for the page itself: finding elements, writing text, messages, focus, fades and the clipboard. None of them
// knows about a game.
import { matchControl } from './controls.js';

export const $ = selector => document.querySelector(selector);

// A finger rather than a mouse.
export const coarsePointer = () => Boolean(globalThis.matchMedia?.('(pointer: coarse)').matches);

export const esc = value => String(value).replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const totalTime = value => Number.isFinite(value) ? `${value.toFixed(1)} 秒` : '—';

export const seconds = ms => `${(Math.round(ms / 100) / 10).toFixed(1)} 秒`;

// One picture fades into the next while the page changes underneath. The change itself runs a frame later, or at once where the
// browser cannot fade, motion is reduced or a dialog is in front.
export function fade(change) {
  if (!document.startViewTransition || document.hidden || reducedMotion() || document.querySelector('dialog[open]')) {
    change();
    return;
  }
  document.startViewTransition(change).ready.catch(() => {});
}

export const reducedMotion = () => Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

// "差 10.6 km" never breaks between the number and its unit.
// The stamp's colour already tells right from wrong, so the coloured ball of the plain-text version stays out.
export const plain = text => text.replace(/^(🎯|🟢|🔴)\s*/u, '');

export const verdictHTML = text => esc(plain(text)).replace(/差(不到)? [\d.]+ km/, '<span class="keep">$&</span>');

let messageTimer;

export function message(text, kind = 'error', duration = 3200) {
  clearTimeout(messageTimer);
  const el = $('#error');
  el.textContent = text;
  el.classList.toggle('is-info', kind === 'info');
  el.hidden = false;
  el.setAttribute('role', kind === 'info' ? 'status' : 'alert');
  if (document.body.dataset.screen === 'home') el.scrollIntoView({ block: 'nearest' });
  if (kind === 'info') {
    messageTimer = setTimeout(() => {
      el.hidden = true;
      el.classList.remove('is-info');
    }, duration);
  }
}

export function clearMessage() {
  clearTimeout(messageTimer);
  const el = $('#error');
  el.hidden = true;
  el.classList.remove('is-info');
}

export function focusHeading(selector) {
  const heading = $(selector);
  if (heading && !document.querySelector('dialog[open]')) {
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }
}

export function options(values, selected, label = v => v) {
  return values.map(v =>
    `<option value="${esc(v)}" ${String(v) === String(selected) ? 'selected' : ''}>${esc(label(v))}</option>`).join('');
}

// After a form is rebuilt, put the keyboard back on the same control (see matchControl). When it is gone, for example
// the Remove button of a player who just left, focus goes to the fallback heading instead of a neighbour's control.
export function restoreFocus(container, active, fallback) {
  if (!active || container.contains(active)) return;
  const target = matchControl(
    [...container.querySelectorAll('button, input:not([type="hidden"]), select, textarea')],
    active
  );
  if (target) {
    target.focus({ preventScroll: true });
  } else if (fallback) {
    focusHeading(fallback);
  }
}

// The clock ticks ten times a second; the page is only touched when the words change.
export function setText(selector, text) {
  const el = $(selector);
  if (el.textContent !== text) el.textContent = text;
}

// Copies the text, or offers it in a box to select when the clipboard is refused.
export async function copyText(text, button, fallback, done = '成績已複製，可以貼到聊天室') {
  const label = button.dataset.label ||= button.textContent;
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = '已複製';
    setTimeout(() => { if (button.isConnected) button.textContent = label; }, 2000);
    if (done) message(done, 'info');
    return true;
  } catch {
    fallback.innerHTML =
      `<label class="share-fallback">請選取後複製<textarea readonly rows="5">${esc(text)}</textarea></label>`;
    const field = fallback.querySelector('textarea');
    field.focus();
    field.select();
  }
}
