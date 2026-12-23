export const TILE_CACHE_BYTES = 96 * 1024 * 1024;
export const intersects = (a, b) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
export const tileLevels = pyramid => pyramid ? [...pyramid.levels, ...(pyramid.terrain?.levels || [])] : [];

export function tilePlan(pyramid, bounds, mpp, dpr = 1, night = false) {
  if (!pyramid || !Number.isFinite(mpp) || mpp <= pyramid.minMpp || mpp > pyramid.maxMpp) return null;
  const levels = pyramid.levels.filter(l => l.dpr === (dpr > 1 ? 2 : 1));
  const level = levels.reduce((best, l) => !best || Math.abs(Math.log(l.mpp / mpp)) < Math.abs(Math.log(best.mpp / mpp)) ? l : best, null);
  if (!level) return null;
  const span = pyramid.size * level.mpp, origin = pyramid.origin || [0, 0];
  const tiles = level.tiles.filter(t => intersects([origin[0] + t.x * span, origin[1] + t.y * span, origin[0] + (t.x + 1) * span, origin[1] + (t.y + 1) * span], bounds));
  const pixels = (pyramid.size + 2 * pyramid.gutter) ** 2 * level.dpr ** 2 * 4;
  const terrain = pyramid.terrain ? tilePlan(pyramid.terrain, bounds, 100, 1) : null;
  // Very large displays retain vectors rather than exceed the decoded image budget. At night each terrain tile also keeps a
  // recoloured copy of the same size (theme.js), which counts against the same budget.
  if (new Set(tiles.map(t => t.url)).size * pixels + (terrain ? new Set(terrain.tiles.map(t => t.url)).size * terrain.pixels * (night ? 2 : 1) : 0) > TILE_CACHE_BYTES) return null;
  return { level, tiles, pixels, size: pyramid.size, gutter: pyramid.gutter, span, origin, terrain };
}

// The night theme recolours the baked hillshade (style.terrain). style.overTerrain paints between the hillshade and the road
// and water line tiles, which are drawn at style.alpha.
export function drawClueTiles(context, raster, bounds, style = {}, isTerrain = false) {
  const { span, level, size, gutter, tiles, images, origin = [0, 0] } = raster, g = gutter * level.dpr, s = size * level.dpr;
  if (raster.terrain) drawClueTiles(context, { ...raster.terrain, images }, bounds, style, true);
  if (!isTerrain) style.overTerrain?.();
  const alpha = isTerrain ? 1 : style.alpha ?? 1;
  for (const tile of tiles) {
    if (!intersects([origin[0] + tile.x * span, origin[1] + tile.y * span, origin[0] + (tile.x + 1) * span, origin[1] + (tile.y + 1) * span], bounds)) continue;
    const bitmap = images.get(tile.url)?.bitmap, image = bitmap && isTerrain && style.terrain ? style.terrain(bitmap) : bitmap;
    // The terrain overview remains underneath while a new viewport replaces evicted tiles.
    if (!image) continue;
    context.save(); context.globalAlpha = alpha; context.translate(origin[0] + tile.x * span, origin[1] + (tile.y + 1) * span); context.scale(1, -1);
    context.drawImage(image, g, g, s, s, 0, 0, span, span); context.restore();
  }
}
