import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { DAY, NIGHT, INK, applyInk, tone } from "../public/theme.js";
import { flat } from './source.js';

const css = readFileSync(new URL("../public/style.css", import.meta.url), "utf8");
const tokens = block => new Set([...block.matchAll(/(--[\w-]+)\s*:/g)].map(m => m[1]));

test("夜光島：畫布色票與白天同一組欄位，切換後地圖讀到的是夜間顏色", () => {
  assert.deepEqual(Object.keys(NIGHT).sort(), Object.keys(DAY).sort());
  assert.equal(applyInk("night"), "night");
  assert.equal(INK.sea, NIGHT.sea);
  assert.equal(applyInk("unknown"), "day", "unknown names fall back to day");
  assert.equal(INK.sea, DAY.sea);
});

test("夜光島：深色玩家顏色在夜間換成亮色，白天維持原色", () => {
  applyInk("night");
  assert.equal(tone("#0072B2"), "#5AB8FF");
  assert.equal(tone("#123456"), "#123456", "unknown colours pass through");
  assert.equal(tone(null), null);
  applyInk("day");
  assert.equal(tone("#0072B2"), "#0072B2");
});

test("夜光島：夜間 CSS 覆寫白天每個顏色變數，成績圖日夜兩套欄位一致", () => {
  const day = tokens(css.slice(css.indexOf(":root {"), css.indexOf("}", css.indexOf(":root {"))));
  const nightStart = css.indexOf(':root[data-theme="night"] {');
  const night = tokens(css.slice(nightStart, css.indexOf("}", nightStart)));
  for (const name of day) if (!["--serif", "--mono"].includes(name)) assert.ok(night.has(name), `${name} has a night value`);
  const share = flat(readFileSync(new URL("../public/share.js", import.meta.url), "utf8")), fields = look => [...share.match(new RegExp(`${look}: \\{ \\.\\.\\.\\w+, ([^}]+) \\}`))[1].matchAll(/(\w+): /g)].map(m => m[1]);
  assert.ok(fields("day").length > 10); assert.deepEqual(fields("night"), fields("day"), "a score picture has every colour in both looks");
  assert.doesNotMatch(share.slice(share.indexOf("export function scoreImage"), share.indexOf("const MEDALS")), /#[0-9a-f]{6}/i, "and takes them all from there");
  const page = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  assert.ok(page.indexOf("/theme-boot.js") < page.indexOf("</head>"), "the saved theme is applied before first paint");
  assert.equal((page.match(/data-action="toggle-theme"/g) || []).length, 2, "one switch on the pages, one on the play rail");
});

// theme-boot.js on a phone: what it reports, what was chosen before, and what a white picture looks like when read back.
function bootTheme({ dark = false, chosen = null, pixels = null, before } = {}) {
  const root = { dataset: {} }, media = { matches: dark, addEventListener(type, fn) { media.change = fn; } }, images = [];
  const context = { document: { documentElement: root, querySelector: () => null, createElement: () => ({ getContext: () => ({ drawImage() {}, getImageData: () => ({ data: pixels || Array(16).fill(255) }) }) }) },
    localStorage: { getItem: () => chosen }, sessionStorage: { getItem: () => null }, matchMedia: () => media, Image: class { constructor() { images.push(this); } }, location: { origin: "https://game.test" }, addEventListener() {} };
  context.globalThis = context; vm.runInNewContext(readFileSync(new URL("../public/theme-boot.js", import.meta.url), "utf8"), context);
  const first = root.dataset.theme || "day"; before?.(context.circleTheme); images.forEach(image => image.onload()); return { first, get now() { return root.dataset.theme || "day"; }, media, theme: context.circleTheme };
}
test("日夜跟著手機：沒選過才跟，選過就照玩家的", () => {
  assert.equal(bootTheme().now, "day"); assert.equal(bootTheme({ dark: true }).first, "night", "before the first paint");
  assert.equal(bootTheme({ dark: true, chosen: "day" }).now, "day"); assert.equal(bootTheme({ chosen: "night" }).now, "night");
  const page = bootTheme(); page.media.matches = true; page.media.change(); assert.equal(page.now, "night"); page.media.matches = false; page.media.change(); assert.equal(page.now, "day");
});
test("會自己調暗網頁的瀏覽器：白圖讀回來變灰就換夜光島；打亂像素的不算，以前選的日間讓開，這次選的留著", () => {
  const grey = Array.from({ length: 16 }, (_, i) => i % 4 === 3 ? 255 : 48), noise = Array.from({ length: 16 }, (_, i) => i % 4 === 3 ? 255 : i * 11 % 190);
  assert.equal(bootTheme({ pixels: grey }).now, "night"); assert.equal(bootTheme({ pixels: noise }).now, "day"); assert.equal(bootTheme({ pixels: Array(16).fill(0) }).now, "day", "a blank canvas says nothing");
  const old = bootTheme({ pixels: grey, chosen: "day" }); assert.equal(old.first, "day"); assert.equal(old.now, "night"); assert.equal(old.theme.recoloured, true, "app.js can say why day looks dull");
  const now = bootTheme({ pixels: grey, before: theme => { theme.chosen = "day"; theme.picked = true; } }); assert.equal(now.now, "day");
});

// Runs theme-boot.js as the browser does, with a page whose app.js never started.
function bootPage(store = new Map(), { blocked = false, started = false } = {}) {
  const listeners = [], timers = [], status = { textContent: "" }, page = { reloads: 0, status, timers };
  const storage = { getItem: k => { if (blocked) throw new Error("blocked"); return store.get(k) ?? null; }, setItem: (k, v) => store.set(k, v) };
  const context = { document: { documentElement: { dataset: {} }, querySelector: s => s === "#connection" ? status : null }, localStorage: { getItem: () => null }, sessionStorage: storage,
    location: { origin: "https://game.test", reload() { page.reloads++; } }, addEventListener: (type, fn) => listeners.push(fn), setTimeout: (fn, ms) => { timers.push(ms); fn(); return 1; }, circleStarted: started };
  context.globalThis = context; vm.runInNewContext(readFileSync(new URL("../public/theme-boot.js", import.meta.url), "utf8"), context);
  page.fail = event => listeners.forEach(fn => fn({ target: vm.runInNewContext("globalThis", context), ...event })); page.window = context;
  return page;
}

test("剛部署時新舊檔案混用：自動重新載入，最多三次，之後請玩家自己重整", () => {
  const store = new Map(), waits = [];
  for (let i = 0; i < 3; i++) { const page = bootPage(store); page.fail({ target: { tagName: "SCRIPT", src: "https://game.test/app.js" } }); assert.equal(page.reloads, 1); assert.match(page.status.textContent, /重新載入中/); waits.push(...page.timers); }
  assert.deepEqual(waits, [1500, 4000, 10000]);
  const last = bootPage(store); last.fail({ target: { tagName: "SCRIPT", src: "https://game.test/app.js" } });
  assert.equal(last.reloads, 0); assert.match(last.status.textContent, /稍後重新整理/);
});

test("自動重新載入只看自己的程式：外部腳本、圖片、已開始的遊戲與無法計次時都不動作", () => {
  for (const target of [{ tagName: "SCRIPT", src: "https://static.cloudflareinsights.com/beacon.min.js" }, { tagName: "IMG", src: "https://game.test/a.png" }]) { const page = bootPage(); page.fail({ target }); assert.equal(page.reloads, 0); assert.equal(page.status.textContent, ""); }
  const playing = bootPage(new Map(), { started: true }); playing.fail({ target: { tagName: "SCRIPT", src: "https://game.test/app.js" } }); assert.equal(playing.reloads, 0);
  const blocked = bootPage(new Map(), { blocked: true }); blocked.fail({ target: { tagName: "SCRIPT", src: "https://game.test/app.js" } }); assert.equal(blocked.reloads, 0, "without a count it could reload forever"); assert.match(blocked.status.textContent, /重新整理/);
  const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8"), start = app.indexOf("globalThis.circleStarted = true");
  assert.ok(start > app.lastIndexOf("\nimport ") && app.includes("sessionStorage.removeItem('circle-retry')"), "app.js reports that it started and clears the count");
});

test("樣式表的大括號成對：多一個或少一個都會讓後面整段規則失效", () => {
  let depth = 0; for (const [i, line] of css.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, "")).split("\n").entries()) for (const c of line) { if (c === "{") depth++; if (c === "}") depth--; assert.ok(depth >= 0, `unexpected } on line ${i + 1}`); }
  assert.equal(depth, 0);
});
