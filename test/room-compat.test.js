import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { ENGINE_FILES, RUNTIME_FILES } from "../scripts/build-static.js";

// The release whose rooms the current code can still join. Update both values together, on purpose, and only when
// the CHANGELOG says multiplayer rooms opened on the previous release are not compatible.
const COMPATIBLE_WITH = "v2.1.1";
const ROOM_FILES_SHA256 = "0f7ad2a34eec5d3f0831bdafa5fe19e1abf010a9b05a5aef98f4986e824f133c";

test(`多人相容：計分與執行檔和 ${COMPATIBLE_WITH} 相同，新舊版玩家可同房`, () => {
  const files = [...ENGINE_FILES, ...RUNTIME_FILES.map(f => `public/${f}`)], hash = createHash("sha256");
  for (const f of files) hash.update(`${f}\n${readFileSync(new URL(`../${f}`, import.meta.url), "utf8").replace(/\r\n/g, "\n")}`);
  assert.equal(hash.digest("hex"), ROOM_FILES_SHA256,
    `改到 ${files.join("、")} 會讓這版與 ${COMPATIBLE_WITH} 的多人房互不相容。若是刻意的，請更新本測試的兩個值，並在 CHANGELOG 註明。`);
});
