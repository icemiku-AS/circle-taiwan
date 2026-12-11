// Hillshade of level ground under the light used below: .86 + .707 × .21.
const FLAT = .86 + .707 * .21;
function tint(pixels, p, h, shade) {
  const elevation = Math.min(1, h / 3500);
  pixels[p] = (220 - elevation * 20) * shade; pixels[p + 1] = (229 - elevation * 29) * shade;
  pixels[p + 2] = (211 - elevation * 26) * shade; pixels[p + 3] = 255;
}
export function terrainPixels(heights, width, height, cell = 100) {
  if (heights.length !== width * height || width < 2 || height < 2) throw new Error('地形資料尺寸錯誤');
  const pixels = new Uint8ClampedArray(width * height * 4);
  const value = (x, y, fallback) => { const n = heights[Math.max(0, Math.min(height - 1, y)) * width + Math.max(0, Math.min(width - 1, x))]; return n === 65535 ? fallback : n; };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x, h = heights[i]; if (h === 65535) continue;
    const dx = (value(x + 1, y, h) - value(x - 1, y, h)) / (2 * cell), dy = (value(x, y - 1, h) - value(x, y + 1, h)) / (2 * cell);
    const light = (-dx * -.5 - dy * .5 + .707) / Math.hypot(dx, dy, 1);
    tint(pixels, i * 4, h, .86 + light * .21);
  }
  // NoData gaps inside a row (the source DTM leaves ~150 km² of the Hsinchu–Miaoli mountains empty) would otherwise show the
  // pale land fill as a white patch. They get a flat, unshaded tint between the elevations on either side, so no relief is
  // invented. Gaps that reach the grid edge stay transparent; sea gaps between land are clipped away by the coastline.
  for (let y = 0; y < height; y++) {
    const row = y * width; let last = -1;
    for (let x = 0; x < width; x++) {
      if (heights[row + x] === 65535) continue;
      if (last >= 0 && x - last > 1) {
        const a = heights[row + last], b = heights[row + x];
        for (let g = last + 1; g < x; g++) tint(pixels, (row + g) * 4, a + (b - a) * (g - last) / (x - last), FLAT);
      }
      last = x;
    }
  }
  return pixels;
}
