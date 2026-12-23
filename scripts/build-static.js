import { readFileSync, writeFileSync, mkdirSync, copyFileSync, readdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { join, posix, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { loadCatalog } from '../server/catalog.js';
import { loadBasemap } from '../server/basemap.js';
import { CONTENT_SECURITY_POLICY } from '../server/static.js';
import { terrainPixels } from '../public/basemap.js';
import { tileLevels } from '../public/clue-tiles.js';
import { packGeometry, packKey, packRing, thinRing } from '../public/outlines.js';
import { LARGE_WATER, LONG_RIVER } from '../public/map.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
// How far a drawn line may stray from the exact one, in metres. Scoring always reads the exact shapes.
const THIN = { land: 5, county: 10, town: 5, island: 30 };
export const staticAssets = m => [m.catalog, m.villages, m.land, m.spotlight, ...Object.values(m.answerPacks), ...Object.values(m.outlines), m.clues.terrainAsset, m.clues.overviewTerrain, m.clues.island, ...m.clues.chunks,
  ...tileLevels(m.clues.tiles).flatMap(l => l.tiles)].filter(Boolean);
export function buildStatic(out = join(root, 'dist'), { catalog, basemap, multiplayerUrl = null } = {}) {
  out = resolve(out); mkdirSync(out, { recursive: true });
  if (multiplayerUrl && !/^https?:$/.test(new URL(multiplayerUrl).protocol)) throw new Error('多人入口必須使用 HTTP／HTTPS');
  const engineVersion = sha(Buffer.concat(['shared/scoring.js', 'shared/rules.js', 'node_modules/polygon-clipping/dist/polygon-clipping.umd.min.js', 'node_modules/polyclip-ts/dist/polyclip-ts.umd.min.js'].map(f => readFileSync(join(root, f)))));
  const runtimeFiles = ['solo-worker.js', 'solo-assets.js', 'basemap.js', 'sha256.js', 'clue-tiles.js', 'outlines.js'];
  const runtimeVersion = sha(Buffer.concat(runtimeFiles.map(f => readFileSync(join(root, 'public', f))).concat(Buffer.from(engineVersion))));
  const sourceManifest = JSON.parse(readFileSync(join(root, 'data/manifest.json'), 'utf8'));
  const clueManifest = JSON.parse(readFileSync(join(root, 'data/basemap-manifest.json'), 'utf8'));
  const displayBytes = catalog || basemap ? Buffer.alloc(0) : readFileSync(join(root, 'data/display-tiles/manifest.json'));
  const display = displayBytes.length ? JSON.parse(displayBytes) : null;
  if (display && (display.inputs.vectorsSha256 !== clueManifest.vectorsSha256 || display.inputs.terrainFileSha256 !== clueManifest.terrainFileSha256)) throw new Error('顯示圖塊與正式線索版本不符，請重新產生');
  if (!catalog && sha(readFileSync(join(root, 'data/taiwan.json'))) !== sourceManifest.outputSha256) throw new Error('行政圖資雜湊不符');
  if (!basemap && (sha(readFileSync(join(root, 'data/terrain.bin.gz'))) !== clueManifest.terrainFileSha256 || sha(readFileSync(join(root, 'data/basemap.json.gz'))) !== clueManifest.vectorsSha256)) throw new Error('線索圖資雜湊不符');
  const landmarkBytes = readFileSync(join(root, 'data/landmarks.json'));
  const landmarkManifest = JSON.parse(readFileSync(join(root, 'data/landmarks-manifest.json')));
  if (sha(landmarkBytes) !== landmarkManifest.outputSha256) throw new Error('景點題庫雜湊不符');
  const fingerprint = sha(Buffer.concat(['data/manifest.json', 'data/landmarks-manifest.json', 'data/basemap-manifest.json', 'data/spotlight.json', 'scripts/build-static.js', 'server/catalog.js', 'public/map.js'].map(f => readFileSync(join(root, f))).concat(landmarkBytes, displayBytes, Buffer.from(engineVersion + runtimeVersion))));
  const currentFile = join(out, 'assets', 'current.json');
  let manifest = existsSync(currentFile) ? JSON.parse(readFileSync(currentFile, 'utf8')) : null;
  if (catalog || basemap || manifest?.fingerprint !== fingerprint) {
    catalog ||= loadCatalog(); basemap ||= loadBasemap();
    const directory = `assets/${fingerprint}`, target = join(out, directory), blobs = join(out, 'assets', 'blobs'); mkdirSync(target, { recursive: true }); mkdirSync(blobs, { recursive: true });
    function compressed(name, bytes) {
      const payload = gzipSync(bytes), digest = sha(payload); writeFileSync(join(blobs, digest + '.bin'), payload);
      return { name, url: `/assets/blobs/${digest}.bin`, sha256: digest, bytes: payload.length, decodedBytes: bytes.length };
    }
    const pack = (name, value) => compressed(name, Buffer.from(JSON.stringify(value)));
    const publicData = catalog.publicData();
    publicData.regions = publicData.regions.map(r => ({ ...r, neutralNames: catalog.byId.get(r.id).neutralNames }));
    // One answer pack per county and per town, so a game downloads the places it asks about and no others. The map draws from
    // the outlines instead: every county in one pack, and one pack per county with all its towns.
    const groups = new Map(), drawn = new Map();
    for (const meta of publicData.regions) {
      const key = packKey(meta);
      if (!groups.has(key)) groups.set(key, []);
      const r = catalog.byId.get(meta.id);
      groups.get(key).push(r.kind === 'landmark' ? { id: r.id, kind: 'landmark', point: r.point } : { id: r.id, geometry: r.geometry, neutral: r.neutral });
      if (['county', 'town'].includes(meta.level)) { const sheet = meta.level === 'county' ? 'county' : `town-${meta.county}`; if (!drawn.has(sheet)) drawn.set(sheet, []); drawn.get(sheet).push({ id: r.id, packed: packGeometry(r.geometry, THIN[meta.level]) }); }
    }
    // Home postcards: hand-written intros joined with the reviewed landmark name, county and point at build time.
    const spotlightSource = JSON.parse(readFileSync(join(root, 'data/spotlight.json'), 'utf8'));
    const countyNames = new Map(publicData.regions.filter(r => r.level === 'county').map(r => [r.id, r.name]));
    const spotlight = spotlightSource.items.map(item => {
      const r = catalog.byId.get(item.id);
      if (r?.kind !== 'landmark' || !countyNames.has(r.county) || !spotlightSource.countyEn[r.county]) throw new Error('首頁景點卡對不到題庫：' + item.id);
      return { name: r.name, county: countyNames.get(r.county), countyEn: spotlightSource.countyEn[r.county], town: item.town, text: item.text, point: r.point };
    });
    const answerPacks = Object.fromEntries([...groups].map(([key, values]) => [key, pack(`${key}.json.gz`, values)]));
    const outlines = Object.fromEntries([...drawn].map(([key, values]) => [key, pack(`outline-${key}.json.gz`, values)]));
    // Villages are a third of the catalogue and few games ask for them, so they download when a village game is chosen. The
    // catalogue's coastline is for drawing; the exact one goes to the scoring engine.
    const { land: exactLand, regions: listed, ...shared } = publicData;
    const menu = { ...shared, packedLand: packGeometry(exactLand, THIN.land), regions: listed.filter(r => r.level !== 'village') };
    const vectorGroups = new Map();
    for (const f of basemap.features) {
      const detail = f.kind === 'water' ? Math.max(f.bounds[2] - f.bounds[0], f.bounds[3] - f.bounds[1]) >= 500 ? 0 : 1 : f.tier;
      const key = `${detail}-${Math.floor((f.bounds[0] + f.bounds[2]) / 80000)}-${Math.floor((f.bounds[1] + f.bounds[3]) / 80000)}`;
      if (!vectorGroups.has(key)) vectorGroups.set(key, { detail, bounds: [Infinity, Infinity, -Infinity, -Infinity], features: [] });
      const group = vectorGroups.get(key); group.features.push(f);
      for (let i = 0; i < 4; i++) group.bounds[i] = i < 2 ? Math.min(group.bounds[i], f.bounds[i]) : Math.max(group.bounds[i], f.bounds[i]);
    }
    const chunks = [...vectorGroups].map(([key, group]) => ({ ...pack(`clues-${key}.json.gz`, group.features), detail: group.detail, bounds: group.bounds }));
    // The whole-island view draws only long rivers and large water (see map.js), so it gets just those, thinned to a fraction of a pixel.
    const span = f => Math.hypot(f.bounds[2] - f.bounds[0], f.bounds[3] - f.bounds[1]), far = basemap.features.filter(f => f.kind === 'water' ? span(f) >= LARGE_WATER : f.kind === 'river' && f.tier === 0 && span(f) >= LONG_RIVER);
    const island = { ...pack('clues-island.json.gz', far.map(({ paths, ...f }) => ({ ...f, packed: paths.map(path => packRing(thinRing(path, THIN.island))) }))), detail: 0, bounds: publicData.bounds };
    // The original gzip is copied byte-for-byte; no resampling or geometry simplification.
    const terrainDigest = sha(basemap.terrain); writeFileSync(join(blobs, terrainDigest + '.bin'), basemap.terrain);
    let overviewTerrain;
    if (basemap.manifest.terrain) {
      const info = basemap.manifest.terrain, bytes = gunzipSync(basemap.terrain), heights = new Uint16Array(info.width * info.height);
      if (bytes.length !== heights.length * 2 || sha(bytes) !== basemap.manifest.terrainSha256) throw new Error('地形版本或資料大小不符');
      for (let i = 0; i < heights.length; i++) heights[i] = bytes.readUInt16LE(i * 2);
      const pixels = terrainPixels(heights, info.width, info.height, info.cell), width = Math.ceil(info.width / 4), height = Math.ceil(info.height / 4), overview = Buffer.alloc(width * height * 4);
      // Only the display overview is reduced; both canvases cover the original exact extent.
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const x0 = Math.floor(x * info.width / width), x1 = Math.floor((x + 1) * info.width / width), y0 = Math.floor(y * info.height / height), y1 = Math.floor((y + 1) * info.height / height);
        let red = 0, green = 0, blue = 0, alpha = 0;
        for (let sy = y0; sy < y1; sy++) for (let sx = x0; sx < x1; sx++) {
          const i = (sy * info.width + sx) * 4, a = pixels[i + 3];
          red += pixels[i] * a; green += pixels[i + 1] * a; blue += pixels[i + 2] * a; alpha += a;
        }
        const i = (y * width + x) * 4;
        if (alpha) { overview[i] = Math.round(red / alpha); overview[i + 1] = Math.round(green / alpha); overview[i + 2] = Math.round(blue / alpha); }
        overview[i + 3] = Math.round(alpha / ((x1 - x0) * (y1 - y0)));
      }
      overviewTerrain = { ...compressed('terrain-overview.rgba.gz', overview), width, height };
    }
    const displayLevel = level => ({ ...level, tiles: level.tiles.map(tile => {
      if (!/^(terrain-)?\d+-[12]-\d+-\d+\.webp$/.test(tile.file)) throw new Error('顯示圖塊檔名不符');
      const bytes = readFileSync(join(root, 'data/display-tiles', tile.file));
      if (bytes.length !== tile.bytes || sha(bytes) !== tile.sha256) throw new Error('顯示圖塊雜湊不符：' + tile.file);
      copyFileSync(join(root, 'data/display-tiles', tile.file), join(blobs, tile.sha256 + '.bin'));
      const { file, ...meta } = tile; return { ...meta, name: file, url: `/assets/blobs/${tile.sha256}.bin` };
    }) });
    const tiles = display && { ...display, levels: display.levels.map(displayLevel), ...(display.terrain ? { terrain: { ...display.terrain, levels: display.terrain.levels.map(displayLevel) } } : {}) };
    manifest = { schema: 1, fingerprint, engineVersion, runtimeVersion, runtimeFiles: [...runtimeFiles, 'shared/rules.js', 'shared/scoring.js', 'vendor/polygon-clipping.umd.min.js', 'vendor/polyclip-ts.umd.min.js'], rulesVersion: publicData.rulesVersion, dataVersion: publicData.manifest.version,
      catalog: pack('catalog.json.gz', menu), villages: pack('villages.json.gz', listed.filter(r => r.level === 'village')), land: pack('land.json.gz', exactLand), outlines, spotlight: pack('spotlight.json.gz', spotlight), answerPacks,
      clues: { ...basemap.manifest, overviewTerrain, terrainAsset: { name: 'terrain.bin.gz', url: `/assets/blobs/${terrainDigest}.bin`, sha256: terrainDigest, bytes: basemap.terrain.length, decodedBytes: basemap.manifest.terrain ? basemap.manifest.terrain.width * basemap.manifest.terrain.height * 2 : 0 }, island, chunks, ...(tiles ? { tiles } : {}) } };
    writeFileSync(join(target, 'manifest.json'), JSON.stringify(manifest));
    writeFileSync(currentFile, JSON.stringify(manifest));
  }
  for (const file of readdirSync(join(root, 'public'))) if (/\.(js|html|css|svg|ico|png)$/.test(file)) copyFileSync(join(root, 'public', file), join(out, file));
  // The page names everything it is about to need, so the browser fetches the modules, the map index and the catalogue side by
  // side instead of finding them one after another.
  const modules = [], follow = file => { if (modules.includes(file)) return; modules.push(file); for (const [, next] of readFileSync(join(root, file), 'utf8').matchAll(/^import [^'\n]*'(\.[^']+)';/gm)) follow(posix.join(posix.dirname(file), next)); };
  follow('public/app.js');
  const hints = [...modules.map(file => `<link rel="modulepreload" href="/${file.replace('public/', '')}">`), ...['/assets/current.json', manifest.catalog.url, manifest.spotlight.url].map(url => `<link rel="preload" href="${url}" as="fetch" crossorigin>`)];
  writeFileSync(join(out, 'index.html'), readFileSync(join(out, 'index.html'), 'utf8').replace('</head>', `  ${hints.join('\n  ')}\n</head>`));
  writeFileSync(join(out, '404.html'), '<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>找不到頁面｜圈出台灣</title><link rel="stylesheet" href="/style.css"><main class="page-shell"><h1>找不到頁面</h1><a href="/">返回首頁</a></main></html>');
  mkdirSync(join(out, 'shared'), { recursive: true });
  for (const file of ['rules.js', 'scoring.js']) copyFileSync(join(root, 'shared', file), join(out, 'shared', file));
  mkdirSync(join(out, 'vendor'), { recursive: true });
  copyFileSync(join(root, 'node_modules/polygon-clipping/dist/polygon-clipping.umd.min.js'), join(out, 'vendor/polygon-clipping.umd.min.js'));
  copyFileSync(join(root, 'node_modules/polyclip-ts/dist/polyclip-ts.umd.min.js'), join(out, 'vendor/polyclip-ts.umd.min.js'));
  copyFileSync(join(root, 'node_modules/polyclip-ts/LICENSE'), join(out, 'vendor/polyclip-ts-LICENSE.txt'));
  copyFileSync(join(root, 'node_modules/bignumber.js/LICENCE.md'), join(out, 'vendor/bignumber-LICENSE.md'));
  copyFileSync(join(root, 'node_modules/splaytree-ts/LICENSE'), join(out, 'vendor/splaytree-ts-LICENSE.txt'));
  copyFileSync(join(root, 'node_modules/polygon-clipping/LICENSE.md'), join(out, 'vendor/polygon-clipping-LICENSE.md'));
  copyFileSync(join(root, 'node_modules/robust-predicates/LICENSE'), join(out, 'vendor/robust-predicates-LICENSE.txt'));
  const splaytreeReadme = readFileSync(join(root, 'node_modules/splaytree/Readme.md'), 'utf8');
  writeFileSync(join(out, 'vendor/splaytree-LICENSE.txt'), splaytreeReadme.slice(splaytreeReadme.lastIndexOf('## License')));
  const runtime = join(out, 'runtime', runtimeVersion); mkdirSync(join(runtime, 'shared'), { recursive: true }); mkdirSync(join(runtime, 'vendor'), { recursive: true });
  for (const file of runtimeFiles) copyFileSync(join(root, 'public', file), join(runtime, file));
  for (const file of ['rules.js', 'scoring.js']) copyFileSync(join(root, 'shared', file), join(runtime, 'shared', file));
  for (const file of readdirSync(join(out, 'vendor'))) copyFileSync(join(out, 'vendor', file), join(runtime, 'vendor', file));
  copyFileSync(join(root, 'LICENSE'), join(out, 'LICENSE')); copyFileSync(join(root, 'LICENSE'), join(out, 'license.txt'));
  writeFileSync(join(out, 'data-notes.html'), `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="only light"><meta name="robots" content="noindex,nofollow"><title>資料來源與授權｜圈出台灣</title><link rel="stylesheet" href="/style.css"><script src="/theme-boot.js"></script></head><body><main class="page-shell data-notes"><a href="/">返回首頁</a><h1>資料來源與授權</h1>
<ul><li>景點：交通部觀光署 <a href="https://data.gov.tw/dataset/7777">觀光資訊資料庫</a>（2026-12-11 快照），首頁景點字卡依同一快照的景點說明節錄改寫；官方資料缺漏或代表點落海的少數景點取自 <a href="https://www.wikidata.org/">Wikidata</a>（CC0）與 © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>（ODbL 1.0）。</li><li>行政邊界：<a href="https://maps.nlsc.gov.tw/pro/download.jsp">內政部國土測繪中心</a>；地形：內政部 <a href="https://data.gov.tw/dataset/176927">2025 年版數值地形模型</a>。上述政府資料依<a href="https://data.gov.tw/license">政府資料開放授權條款第 1 版</a>提供。</li><li>道路與河川：© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>／<a href="https://download.geofabrik.de/asia/taiwan.html">Geofabrik</a>（2026-10-17 快照），依 <a href="https://opendatacommons.org/licenses/odbl/1-0/">ODbL 1.0</a> 使用。</li><li>遊戲程式：<a href="https://github.com/icemiku-AS/circle-taiwan">GitHub 原始碼</a>，採 <a href="/license.txt">AGPL 3.0</a>。</li><li>靈感來自 <a href="https://kskdazegames.com/games/kenkyo" target="_blank" rel="noreferrer">KSKだぜGAMES《県境王》</a>，感謝原作。</li></ul>
<p>瀏覽統計：正式站使用 <a href="https://www.cloudflare.com/web-analytics/">Cloudflare Web Analytics</a> 了解瀏覽量、載入速度與操作反應。暱稱、房號、圈選內容與成績不在統計範圍。</p>
</main></body></html>`);
  writeFileSync(join(out, 'environment.json'), JSON.stringify({ multiplayer: multiplayerUrl ? 'available' : 'coming', url: multiplayerUrl }));
  // Cloudflare allows one * per rule and ignores a rule with two. Files under these two paths carry their hash in the name, so
  // browsers may keep them for good; everything else is checked on every visit.
  const revalidate = ['/', '/environment.json', '/release.json', '/assets/current.json', '/shared/rules.js', '/shared/scoring.js', ...readdirSync(join(root, 'public')).filter(f => /\.(js|html|css|svg|ico|png)$/.test(f)).map(f => '/' + f)];
  writeFileSync(join(out, '_headers'), '/assets/blobs/*\n  Cache-Control: public, max-age=31536000, immutable\n/runtime/*\n  Cache-Control: public, max-age=31536000, immutable\n' + revalidate.map(path => `${path}\n  Cache-Control: no-cache\n`).join('') + '/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n  Content-Security-Policy: ' + CONTENT_SECURITY_POLICY + '\n');
  return manifest;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const manifest = buildStatic(undefined, { multiplayerUrl: process.env.MULTIPLAYER_URL || null });
  console.log(`單人靜態檔已建立：dist/，圖資 ${manifest.dataVersion}，${Object.keys(manifest.answerPacks).length} 個答案分包。`);
}
