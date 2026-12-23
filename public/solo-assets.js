import { sha256 } from './sha256.js';
import { terrainPixels } from './basemap.js';
import { tilePlan, TILE_CACHE_BYTES } from './clue-tiles.js';
import { unpackGeometry, unpackRing } from './outlines.js';

// Hashed files are cached for good, and so is a "not found" that a page may meet in the seconds of a release. So a missing
// file is asked for once more, past the cache; a good answer then replaces the stored one.
export async function download(url, signal) {
  const response = await fetch(url, { signal });
  return response.status === 404 ? fetch(url, { signal, cache: 'reload' }) : response;
}
export async function compressedBytes(asset, signal) {
  let response;
  try { response = await download(asset.url, signal); }
  catch (error) { if (error.name === 'AbortError') throw error; throw new Error('地圖下載中斷，請重試', { cause: error }); }
  if (!response.ok) throw new Error('地圖載入失敗，請重試', { cause: new Error(`HTTP ${response.status}: ${asset.name || asset.url}`) });
  const bytes = await response.arrayBuffer();
  if (await sha256(bytes) !== asset.sha256) throw new Error('地圖資料有誤，請重新載入', { cause: new Error(`圖資雜湊不符: ${asset.name || asset.url}`) });
  if (!globalThis.DecompressionStream) throw new Error('請更新瀏覽器後再試', { cause: new Error('DecompressionStream unavailable') });
  const decoded = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  if (decoded.byteLength !== asset.decodedBytes) throw new Error('地圖資料有誤，請重新載入', { cause: new Error(`圖資資料大小不符: ${asset.name || asset.url}`) });
  return decoded;
}
export async function compressedJSON(asset, signal) {
  return JSON.parse(new TextDecoder().decode(await compressedBytes(asset, signal)));
}
export class SoloAssets {
  // night() says whether terrain tiles get recoloured copies; onTileEvicted lets the theme drop a copy with its tile.
  constructor(manifest, { night = () => false, onTileEvicted = () => {} } = {}) {
    this.manifest = manifest; this.cache = new Map(); this.cacheBytes = 0; this.terrain = null; this.boundaryPacks = new Map(); this.landmarkViews = new Map();
    this.tileCache = new Map(); this.tileBytes = 0; this.tileRevision = 0; this.pinnedTiles = new Set(); this.night = night; this.onTileEvicted = onTileEvicted;
  }
  tileKey(bounds, mpp, dpr) {
    if (typeof createImageBitmap !== 'function') return null;
    return tilePlan(this.manifest.clues.tiles, bounds, mpp, dpr, this.night())?.level.id || null;
  }
  clearTiles() {
    for (const value of this.tileCache.values()) { this.onTileEvicted(value.bitmap); value.bitmap.close(); }
    this.tileCache.clear(); this.tileBytes = 0; this.tileRevision++;
  }
  // Decoded bytes held for clue tiles, counting the night copy every cached terrain tile may have.
  tileUsage() {
    let bytes = this.tileBytes;
    if (this.night()) for (const value of this.tileCache.values()) if (value.terrain) bytes += value.bytes;
    return bytes;
  }
  // Frees room for `reserve` more bytes: least recently used tiles go first, and tiles of the current view never do.
  trimTiles(reserve = 0) {
    const night = this.night(); let usage = this.tileUsage();
    for (const [key, item] of this.tileCache) {
      if (usage + reserve <= TILE_CACHE_BYTES) break;
      if (this.pinnedTiles.has(key)) continue;
      this.tileCache.delete(key); this.tileBytes -= item.bytes; usage -= item.bytes * (night && item.terrain ? 2 : 1);
      this.onTileEvicted(item.bitmap); item.bitmap.close();
    }
  }
  async tileView(bounds, mpp, dpr, signal) {
    const plan = tilePlan(this.manifest.clues.tiles, bounds, mpp, dpr, this.night());
    if (!plan) throw new Error('地圖載入失敗，請重試', { cause: new Error('目前視野沒有對應圖塊') });
    return this.loadTiles(plan, [plan, ...(plan.terrain ? [plan.terrain] : [])], signal);
  }
  // Closer in than the line tiles go, roads and rivers are drawn as vectors over the same relief tiles.
  async reliefView(bounds, signal) {
    const terrain = typeof createImageBitmap === 'function' ? tilePlan(this.manifest.clues.tiles?.terrain, bounds, 100, 1) : null;
    return terrain && this.loadTiles({ terrain, tiles: [], level: terrain.level, size: terrain.size, gutter: terrain.gutter, span: terrain.span }, [terrain], signal);
  }
  async loadTiles(plan, layers, signal) {
    const downloads = [...new Map(layers.flatMap(layer => layer.tiles.map(tile => [tile.url, { tile, layer }]))).values()];
    const pinned = this.pinnedTiles = new Set(downloads.map(t => t.tile.url)), controller = new AbortController();
    const abort = () => controller.abort(signal.reason); signal?.throwIfAborted(); signal?.addEventListener('abort', abort, { once: true });
    let next = 0;
    try {
      await Promise.all(Array.from({ length: Math.min(6, downloads.length) }, async () => {
        while (next < downloads.length) {
          controller.signal.throwIfAborted(); const { tile, layer } = downloads[next++];
          let value = this.tileCache.get(tile.url);
          if (!value) {
            const response = await download(tile.url, controller.signal);
            if (!response.ok) throw new Error('地圖載入失敗，請重試', { cause: new Error(`HTTP ${response.status}: ${tile.name || tile.url}`) });
            const bytes = await response.arrayBuffer(); controller.signal.throwIfAborted();
            if (bytes.byteLength !== tile.bytes || await sha256(bytes) !== tile.sha256) throw new Error('地圖資料有誤，請重新載入', { cause: new Error(`地圖圖塊雜湊或大小不符: ${tile.name || tile.url}`) });
            const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/webp' }));
            if (controller.signal.aborted || bitmap.width !== (layer.size + 2 * layer.gutter) * layer.level.dpr || bitmap.height !== bitmap.width) {
              bitmap.close(); controller.signal.throwIfAborted(); throw new Error('地圖資料有誤，請重新載入', { cause: new Error(`地圖圖塊尺寸不符: ${tile.name || tile.url}`) });
            }
            value = { bitmap, bytes: layer.pixels, terrain: layer !== plan };
            this.trimTiles(value.bytes * (value.terrain && this.night() ? 2 : 1));
            this.tileBytes += value.bytes; this.tileRevision++;
          } else this.tileCache.delete(tile.url);
          this.tileCache.set(tile.url, value);
        }
      }));
      controller.signal.throwIfAborted();
      const key = layers.map(layer => layer.level.id + ':' + layer.tiles.map(t => `${t.x}:${t.y}:${t.url}`).join(',')).join('|') + ':' + this.tileRevision;
      return { ...plan, images: this.tileCache, key };
    } catch (error) { controller.abort(); throw error; }
    finally { signal?.removeEventListener('abort', abort); }
  }
  async catalog() { const { packedLand, ...data } = await compressedJSON(this.manifest.catalog); return { ...data, land: unpackGeometry(packedLand) }; }
  async villages() { return compressedJSON(this.manifest.villages); }
  // Home postcards; older manifests have none, and the home simply shows no strip.
  async spotlight() { return this.manifest.spotlight ? compressedJSON(this.manifest.spotlight) : []; }
  // Lines to draw: the thinned outlines where there are some, the exact shapes for villages.
  async outline(key) {
    const asset = this.manifest.outlines?.[key];
    return asset ? (await compressedJSON(asset)).map(({ id, packed }) => ({ id, geometry: unpackGeometry(packed) })) : compressedJSON(this.manifest.answerPacks[key]);
  }
  async boundaryPack(key) {
    if (!this.boundaryPacks.has(key)) {
      const asset = this.manifest.outlines?.[key] || this.manifest.answerPacks[key];
      if (!asset) throw new Error('邊界載入失敗，請重試', { cause: new Error(`範圍邊界資料不完整: ${key}`) });
      if (key.startsWith('town-') && key !== `town-${this.townBoundaryCounty}`) return this.outline(key);
      const loading = this.outline(key).catch(error => { if (this.boundaryPacks.get(key) === loading) this.boundaryPacks.delete(key); throw error; });
      this.boundaryPacks.set(key, loading);
    }
    return this.boundaryPacks.get(key);
  }
  async countyBoundaries() {
    if (!this.counties) this.counties = this.boundaryPack('county')
      .then(regions => regions.flatMap(r => r.geometry)).catch(error => { this.counties = null; throw error; });
    return this.counties;
  }
  async landmarkBoundaries({ scope, county }) {
    const key = scope === 'county' ? county : 'mainland';
    if (scope === 'county' && this.townBoundaryCounty !== county) {
      // A county's detailed town lines can decode to several MB; retain only the latest county.
      this.boundaryPacks.delete(`town-${this.townBoundaryCounty}`); this.landmarkViews.delete(this.townBoundaryCounty);
      this.townBoundaryCounty = county;
    }
    if (!this.landmarkViews.has(key)) {
      const loading = (async () => {
        if (scope !== 'county') return { scopeOutline: [], internalBoundaries: await this.countyBoundaries() };
        const regions = await this.boundaryPack('county'), selected = regions.find(r => r.id === county);
        if (!selected?.geometry?.length) throw new Error('邊界載入失敗，請重試', { cause: new Error(`所選縣市邊界資料不完整: ${county}`) });
        const towns = await this.boundaryPack(`town-${county}`);
        return { scopeOutline: selected.geometry, internalBoundaries: towns.flatMap(r => r.geometry) };
      })().catch(error => { if (this.landmarkViews.get(key) === loading) this.landmarkViews.delete(key); throw error; });
      this.landmarkViews.set(key, loading);
    }
    return this.landmarkViews.get(key);
  }
  // Tap games: the outlines a player chooses between, and each region's own shape for highlighting the one under the pin.
  // A whole-island town game starts from the county lines; each question then asks again for its own county. In expert
  // games it stays on the island and scores by place alone.
  // bounds: each region's box from the catalogue, so finding the one under a pin walks only a few outlines.
  async tapBoundaries({ challenge, scope, county, town }, bounds = new Map()) {
    const listed = regions => regions.map(({ id, geometry }) => ({ id, geometry, bounds: bounds.get(id) }));
    if (challenge === 'village') { const villages = await this.boundaryPack(`village-${town}`); return { scopeOutline: [], internalBoundaries: villages.flatMap(r => r.geometry), tapRegions: listed(villages) }; }
    const lines = await this.landmarkBoundaries({ scope: challenge === 'county' ? 'mainland' : scope, county });
    if (challenge === 'county') return { ...lines, tapRegions: listed(await this.boundaryPack('county')) };
    return { ...lines, tapRegions: challenge === 'town' && scope === 'county' ? listed(await this.boundaryPack(`town-${county}`)) : null };
  }
  async terrainCanvas(overview = false) {
    const info = this.manifest.clues, asset = overview ? info.overviewTerrain : info.terrainAsset;
    const bytes = await compressedBytes(asset), { width, height } = overview ? asset : info.terrain;
    if (info.crs !== 'EPSG:3826' || bytes.byteLength !== width * height * (overview ? 4 : 2) || (!overview && await sha256(bytes) !== info.terrainSha256)) throw new Error('地圖資料有誤，請重新載入', { cause: new Error('地形版本或資料大小不符') });
    let pixels = new Uint8ClampedArray(bytes);
    if (!overview) {
      const view = new DataView(bytes), heights = new Uint16Array(bytes.byteLength / 2);
      for (let i = 0; i < heights.length; i++) heights[i] = view.getUint16(i * 2, true);
      pixels = terrainPixels(heights, width, height, info.terrain.cell);
    }
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    canvas.getContext('2d').putImageData(new ImageData(pixels, width, height), 0, 0);
    return canvas;
  }
  async clues(detail = 0) {
    if (!this.terrain) this.terrain = (async () => {
      const info = this.manifest.clues, overview = Boolean(info.overviewTerrain);
      return { ...info, canvas: await this.terrainCanvas(overview), terrainDetail: overview ? 0 : 1, features: [], generation: 0, bounds: null, detail: -1 };
    })().catch(error => { this.terrain = null; throw error; });
    const clues = await this.terrain;
    if (detail > 0 && clues.terrainDetail === 0) {
      if (!this.fullTerrain) this.fullTerrain = this.terrainCanvas().then(canvas => {
        clues.canvas.width = clues.canvas.height = 0; clues.canvas = canvas; clues.terrainDetail = 1; clues.generation++;
      }).catch(error => { this.fullTerrain = null; throw error; });
      await this.fullTerrain;
    }
    return clues;
  }
  async features(bounds, detail, signal, onProgress = () => {}) {
    const intersects = b => b[0] <= bounds[2] && b[2] >= bounds[0] && b[1] <= bounds[3] && b[3] >= bounds[1];
    const { island } = this.manifest.clues, chunks = !detail && island ? [island] : this.manifest.clues.chunks.filter(c => c.detail <= detail && intersects(c.bounds)), parts = [];
    const controller = new AbortController(), abort = () => controller.abort(signal.reason);
    signal?.throwIfAborted(); signal?.addEventListener('abort', abort, { once: true });
    let next = 0, completed = 0;
    try {
      await Promise.all(Array.from({ length: Math.min(6, chunks.length) }, async () => {
        while (next < chunks.length) {
          controller.signal.throwIfAborted(); const index = next++, chunk = chunks[index]; let value = this.cache.get(chunk.url);
          const downloaded = !value;
          if (!value) {
            const features = await compressedJSON(chunk, controller.signal);
            value = { features: chunk === island ? features.map(({ packed, ...f }) => ({ ...f, paths: packed.map(unpackRing) })) : features, bytes: chunk.decodedBytes };
            controller.signal.throwIfAborted();
            this.cache.set(chunk.url, value); this.cacheBytes += value.bytes;
          } else { this.cache.delete(chunk.url); this.cache.set(chunk.url, value); }
          // Byte budget avoids evicting small visible tiles just because there are more than sixteen.
          while (this.cacheBytes > 32 * 1024 * 1024) {
            const key = this.cache.keys().next().value; this.cacheBytes -= this.cache.get(key).bytes; this.cache.delete(key);
          }
          controller.signal.throwIfAborted(); parts[index] = value.features.filter(f => intersects(f.bounds)); completed++;
          if (downloaded && (completed === 1 || completed % 3 === 0)) onProgress(parts.flat());
        }
      }));
      controller.signal.throwIfAborted();
      return parts.flat();
    } catch (error) { controller.abort(); throw error; }
    finally { signal?.removeEventListener('abort', abort); }
  }
}
