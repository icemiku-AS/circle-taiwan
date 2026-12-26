// Runs in <head>, ahead of everything else on the page.

// A challenge link carries a friend's name and score after the #. They leave the address before anything else runs, so nothing
// that reads it, the visitor statistics included, gets to see them. app.js picks them up (challenge.js).
if (location.hash?.startsWith('#c=')) {
  globalThis.circleChallenge = location.hash;
  try {
    sessionStorage.setItem('circle-challenge', location.hash);
  } catch { /* Then a reload forgets the challenge. */ }
  history.replaceState(null, '', location.pathname + location.search);
}

// The theme, before the first paint so 夜光島 does not flash the day colours; app.js handles switching. Without a saved choice
// the page follows the phone: dark phones get 夜光島.
globalThis.circleTheme = (() => {
  let chosen = null;
  try {
    chosen = localStorage.getItem('circle-theme');
  } catch { /* Storage can be blocked; then every visit follows the phone. */ }
  const root = document.documentElement;
  const dark = globalThis.matchMedia?.('(prefers-color-scheme: dark) and (pointer: coarse)');
  const theme = {
    chosen, picked: false, recoloured: false, get dark() {
      return Boolean(dark?.matches) || theme.recoloured;
    }, onchange: null
  };
  const follow = () => {
    if (theme.onchange) {
      theme.onchange();
      return;
    }
    if ((theme.chosen || (theme.dark ? 'night' : 'day')) !== 'night') {
      delete root.dataset.theme;
      return;
    }
    root.dataset.theme = 'night';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#061722');
  };
  follow();
  dark?.addEventListener?.('change', follow);
  // Samsung Internet darkens pages by itself, whatever color-scheme says, and still reports a light phone. It does the same to
  // pictures, so a white one that comes back grey gives it away.
  if (globalThis.Image) {
    const white = new Image();
    white.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 2;
        const c = canvas.getContext('2d');
        c.drawImage(white, 0, 0, 2, 2);
        const p = c.getImageData(0, 0, 2, 2).data;
        // The same dark shade in all four pixels: browsers that scramble canvases against tracking do not count.
        if (p[0] < 200 &&
          [4, 8, 12].every(i => [0, 1, 2, 3].every(k => p[i + k] === p[k])) &&
          Math.max(p[0], p[1], p[2]) < 200 &&
          p[3] === 255) {
          // Day never looks right in there, so a day picked on an earlier visit gives way; one picked on this visit stays.
          theme.recoloured = true;
          if (theme.chosen === 'day' && !theme.picked) theme.chosen = null;
          follow();
        }
      } catch { /* Then only the phone's own report counts. */ }
    };
    white.src =
      'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="2" height="2"%3E%3Crect width="2" height="2" fill="white"/%3E%3C/svg%3E';
  }
  return theme;
})();

// For a few seconds after a release, a page can get the new app.js with an older module beside it. The game then never starts
// and the home page stays empty, while a later load is fine. So when app.js fails to load or link, load the page again: at
// most three times, a little later each time. app.js sets circleStarted and clears the count once it runs.
addEventListener('error', event => {
  const script = event.target?.tagName === 'SCRIPT'
    ? event.target.src
    : event.target === globalThis ? event.filename : '';
  if (globalThis.circleStarted || globalThis.circleRetry || !script?.startsWith(location.origin + '/')) {
    return;
  }
  const say = text => {
    const status = document.querySelector('#connection');
    if (status) status.textContent = text;
  };
  let tries = 3;
  try {
    tries = Number(sessionStorage.getItem('circle-retry')) || 0;
    if (tries < 3) sessionStorage.setItem('circle-retry', String(tries + 1));
  } catch { /* Without storage the tries cannot be counted, so ask instead. */ }
  if (tries >= 3) {
    say('載入失敗，請稍後重新整理');
    return;
  }
  say('遊戲剛更新，重新載入中…');
  globalThis.circleRetry = setTimeout(() => location.reload(), [1500, 4000, 10000][tries]);
}, true);
