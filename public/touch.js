// Phone helpers: links shared in LINE, the touch drawing style and short vibrations.
// LINE's in-app browser can be swiped away while a finger draws downwards, so shared links ask LINE to use the phone's browser.

export const TOUCH_INPUTS = ['free', 'tap'];
export const HAPTIC_MS = Object.freeze({ vertex: 6, close: 12, submit: 20, stamp: 24 });

export function isLineApp(userAgent = '') { return /\bLine\/\d/i.test(userAgent); }

// LINE opens a link carrying this parameter in the phone's default browser; the game itself ignores it.
export function externalUrl(href) {
  const url = new URL(href);
  url.searchParams.set('openExternalBrowser', '1');
  return url.href;
}

// The player's last choice wins; inside LINE, where dragging is risky, tapping points is the first suggestion.
export function initialTouchInput(stored, userAgent = '') {
  return TOUCH_INPUTS.includes(stored) ? stored : isLineApp(userAgent) ? 'tap' : 'free';
}
