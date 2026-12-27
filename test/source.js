// The page's own code as text, for checks on wiring that no unit test reaches. Layout does not count: line breaks and
// indentation become one space, and brackets have none inside.
import { readFileSync } from 'node:fs';

export const PAGE_FILES = ['app.js', 'page.js', 'trips.js', 'postmarks.js', 'invite.js', 'report.js'];

export function flat(code) {
  return code.replace(/\s+/g, ' ').replace(/([([]) /g, '$1').replace(/ ([)\]])/g, '$1');
}

const read = file => readFileSync(new URL(`../public/${file}`, import.meta.url), 'utf8');

export const pageCode = () => flat(PAGE_FILES.map(read).join('\n'));
