// Runs in <head> before the first paint, so a saved 夜光島 theme does not flash the day colours; app.js handles switching.
try {
  if (localStorage.getItem('circle-theme') === 'night') {
    document.documentElement.dataset.theme = 'night';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#061722');
  }
} catch { /* Storage can be blocked; the day theme is the default. */ }

// A challenge link carries a friend's name and score after the #. They leave the address before anything else runs, so nothing
// that reads it, the visitor statistics included, gets to see them. app.js picks them up (challenge.js).
if (location.hash?.startsWith('#c=')) {
  globalThis.circleChallenge = location.hash;
  try { sessionStorage.setItem('circle-challenge', location.hash); } catch { /* Then a reload forgets the challenge. */ }
  history.replaceState(null, '', location.pathname + location.search);
}

// For a few seconds after a release, a page can get the new app.js with an older module beside it. The game then never starts
// and the home page stays empty, while a later load is fine. So when app.js fails to load or link, load the page again: at
// most three times, a little later each time. app.js sets circleStarted and clears the count once it runs.
addEventListener('error', event => {
  const script = event.target?.tagName === 'SCRIPT' ? event.target.src : event.target === globalThis ? event.filename : '';
  if (globalThis.circleStarted || globalThis.circleRetry || !script?.startsWith(location.origin + '/')) return;
  const say = text => { const status = document.querySelector('#connection'); if (status) status.textContent = text; };
  let tries = 3;
  try { tries = Number(sessionStorage.getItem('circle-retry')) || 0; if (tries < 3) sessionStorage.setItem('circle-retry', String(tries + 1)); } catch { /* Without storage the tries cannot be counted, so ask instead. */ }
  if (tries >= 3) { say('載入失敗，請稍後重新整理'); return; }
  say('遊戲剛更新，重新載入中…'); globalThis.circleRetry = setTimeout(() => location.reload(), [1500, 4000, 10000][tries]);
}, true);
