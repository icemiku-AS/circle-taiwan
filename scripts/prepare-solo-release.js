import assert from 'node:assert/strict';
import { copyFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildStatic, staticAssets } from './build-static.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const sha = value => createHash('sha256').update(value).digest('hex');

export function prepareSoloRelease(out, releaseId) {
  out = resolve(out);
  if (existsSync(out) && readdirSync(out).length) throw new Error('發布目錄必須為空，請使用新目錄。');
  const coastBytes = readFileSync(join(root, 'data/coast-manifest.json')), coast = JSON.parse(coastBytes);
  const geography = JSON.parse(readFileSync(join(root, 'data/manifest.json')));
  assert.equal(sha(readFileSync(join(root, 'data/coast-source.zip'))), coast.inputSha256, '海洋原始資料與來源紀錄不符');
  assert.equal(geography.coast.manifestSha256, sha(coastBytes), '答案未使用目前這份海岸來源紀錄');
  assert.equal(geography.coast.inputSha256, coast.inputSha256, '答案與海洋原始資料版本不符');
  const nearshoreBytes = readFileSync(join(root, 'data/nearshore-manifest.json')), nearshore = JSON.parse(nearshoreBytes);
  assert.equal(geography.nearshore.manifestSha256, sha(nearshoreBytes), '答案未使用目前這份近岸核准清單');
  assert.equal(nearshore.coastSourceSha256, coast.inputSha256, '近岸清單與海洋原始資料不符');
  assert.equal(nearshore.coastManifestSha256, sha(coastBytes), '近岸清單與海岸來源紀錄不符');
  assert.deepEqual(nearshore.administrativeSources, geography.sources.map(({ level, sha256 }) => ({ level, sha256 })), '近岸清單與行政來源不符');
  const manifest = buildStatic(out);
  copyFileSync(join(root, 'LICENSE'), join(out, 'license.txt'));
  copyFileSync(join(root, 'data/SOURCES.md'), join(out, 'data-notes.txt'));
  const html = readFileSync(join(out, 'index.html'), 'utf8')
    .replace('href="/LICENSE"', 'href="/license.txt"')
    .replace('href="/data-notes"', 'href="/data-notes.html"');
  writeFileSync(join(out, 'index.html'), html);
  writeFileSync(join(out, 'robots.txt'), 'User-agent: *\nAllow: /\n');
  const assets = staticAssets(manifest);
  for (const asset of assets) {
    assert.match(asset.url, /^\/assets\/blobs\/[a-f0-9]{64}\.bin$/);
    assert.equal(sha(readFileSync(join(out, asset.url))), asset.sha256, asset.name);
  }
  assert.deepEqual(JSON.parse(readFileSync(join(out, 'environment.json'))), { multiplayer: 'coming', url: null });
  assert.ok(existsSync(join(out, 'runtime', manifest.runtimeVersion, 'solo-worker.js')));
  const files = readdirSync(out, { recursive: true, withFileTypes: true }).filter(f => f.isFile());
  assert.ok(files.every(f => !['.git', '.cache', 'node_modules', 'server', 'prototype'].some(name => f.parentPath.split(/[\\/]/).slice(out.split(/[\\/]/).length).includes(name))));
  assert.ok(files.every(f => !/\.(cmd|ps1|patch)$/.test(f.name)), '發布包不可包含舊啟動器或還原補丁');
  const evidence = { schema: 1, version: JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version, fingerprint: manifest.fingerprint, engineVersion: manifest.engineVersion,
    runtimeVersion: manifest.runtimeVersion, dataVersion: manifest.dataVersion, releaseId, preserved: null, assets: assets.length,
    assetBytes: assets.reduce((n, asset) => n + asset.bytes, 0),
    sourceData: Object.fromEntries(['taiwan.json', 'basemap.json.gz', 'terrain.bin.gz'].map(f => [f, sha(readFileSync(join(root, 'data', f)))])) };
  writeFileSync(join(out, 'release.json'), JSON.stringify(evidence, null, 2) + '\n');
  return evidence;
}

