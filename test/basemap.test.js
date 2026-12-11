import test from "node:test";
import assert from "node:assert/strict";
import { terrainPixels } from "../public/basemap.js";

test("地形缺值：左右有資料的缺口補平塗底色，碰到邊緣的保持透明", () => {
  const N = 65535;
  const heights = Uint16Array.from([
    100, 100, 100, 100, 100,
    100, N, N, N, 500,
    N, N, 100, 100, 100,
  ]);
  const pixels = terrainPixels(heights, 5, 3);
  const at = (x, y) => [...pixels.slice((y * 5 + x) * 4, (y * 5 + x) * 4 + 4)];
  for (const x of [1, 2, 3]) assert.equal(at(x, 1)[3], 255);
  assert.ok(at(1, 1)[0] > at(3, 1)[0], "缺口顏色依兩側高程內插，越高越深");
  assert.deepEqual(at(0, 2), [0, 0, 0, 0]);
  assert.deepEqual(at(1, 2), [0, 0, 0, 0]);
});
