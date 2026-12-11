// Recently asked question IDs per challenge, so new games prefer places this browser has not seen lately.
const KEY = 'circle-recent', LIMIT = 400;

function readAll(storage) {
  try {
    const value = JSON.parse(storage?.getItem(KEY) || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}

export function recentQuestions(challenge, storage = globalThis.localStorage) {
  const list = readAll(storage)[challenge];
  return Array.isArray(list) ? list.filter(id => typeof id === 'string') : [];
}

export function rememberQuestions(challenge, ids, storage = globalThis.localStorage) {
  try {
    const all = readAll(storage), asked = new Set(ids);
    all[challenge] = recentQuestions(challenge, storage).filter(id => !asked.has(id)).concat(ids).slice(-LIMIT);
    storage?.setItem(KEY, JSON.stringify(all));
  } catch {}
}
