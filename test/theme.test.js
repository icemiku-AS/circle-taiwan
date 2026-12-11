import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DAY, NIGHT, INK, applyInk, tone } from "../public/theme.js";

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

test("夜光島：夜間 CSS 覆寫白天每個顏色變數，分享圖固定用白天色票", () => {
  const day = tokens(css.slice(css.indexOf(":root {"), css.indexOf("}", css.indexOf(":root {"))));
  const nightStart = css.indexOf(':root[data-theme="night"] {');
  const night = tokens(css.slice(nightStart, css.indexOf("}", nightStart)));
  for (const name of day) if (!["--serif", "--mono"].includes(name)) assert.ok(night.has(name), `${name} has a night value`);
  const share = readFileSync(new URL("../public/share.js", import.meta.url), "utf8");
  assert.match(share, /import \{ DAY as INK \} from '\.\/theme\.js'/);
  const page = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  assert.ok(page.indexOf("/theme-boot.js") < page.indexOf("</head>"), "the saved theme is applied before first paint");
  assert.equal((page.match(/data-action="toggle-theme"/g) || []).length, 2, "one switch on the pages, one on the play rail");
});
