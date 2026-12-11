// Runs in <head> before the first paint, so a saved 夜光島 theme does not flash the day colours; app.js handles switching.
try {
  if (localStorage.getItem('circle-theme') === 'night') {
    document.documentElement.dataset.theme = 'night';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#061722');
  }
} catch { /* Storage can be blocked; the day theme is the default. */ }
