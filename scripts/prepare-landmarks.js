import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, stat } from 'node:fs/promises';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { unzipSync } from 'fflate';
import proj4 from 'proj4';
import { locatePointInGeometry } from '../shared/scoring.js';
import { LANDMARK_PACKS, POPULAR_SIZE, COUNTY_PICK } from '../shared/rules.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const MAX_SOURCE_BYTES = 64 * 1024 * 1024;
const datasetUrl = 'https://data.gov.tw/dataset/7777', licenseUrl = 'https://data.gov.tw/license';
// Points missing from the tourism dataset come from Wikidata (CC0) or OpenStreetMap (ODbL), one reviewed point each.
const SUPPLEMENT_SOURCES = {
  wikidata: { ref: /^Q[1-9]\d*$/, url: ref => `https://www.wikidata.org/wiki/${ref}`, licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/' },
  osm: { ref: /^(node|way|relation)\/[1-9]\d*$/, url: ref => `https://www.openstreetmap.org/${ref}`, licenseUrl: 'https://opendatacommons.org/licenses/odbl/1-0/' }
};
const ID = /^lm-[a-z0-9]+(?:-[a-z0-9]+)*$/;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' && value.trim().length > 0;
const date = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const byId = (a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
const recordIdToId = recordId => 'lm-' + recordId.replace(/^Attraction_/, '').toLowerCase().replaceAll('_', '-');

export function readTourismRecords(payload) {
  assert.ok(object(payload) && Array.isArray(payload.Attractions) && payload.Attractions.length,
    '觀光來源必須包含非空的 Attractions 陣列（AttractionList.json）');
  return payload.Attractions;
}

export function decodeTourismSource(bytes, zipped = false) {
  assert.ok(bytes.length > 0 && bytes.length <= MAX_SOURCE_BYTES, '觀光來源檔案須介於 1 byte 與 64 MiB');
  if (zipped) {
    const files = unzipSync(bytes, { filter: entry => {
      if (entry.name !== 'AttractionList.json') return false;
      assert.ok(entry.originalSize <= MAX_SOURCE_BYTES, 'AttractionList.json 解壓後超過 64 MiB');
      return true;
    } });
    bytes = files['AttractionList.json'];
    assert.ok(bytes && bytes.length <= MAX_SOURCE_BYTES, 'ZIP 缺少有效的 AttractionList.json');
  }
  return readTourismRecords(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
}

function checkSourceInfo(sourceInfo, version) {
  assert.match(version, /^landmarks-\d{4}-\d{2}-\d{2}-\d{2,}$/);
  assert.ok(date(version.slice(10, 20)), '題庫版本日期無效');
  assert.ok(object(sourceInfo) && /^[a-f0-9]{64}$/.test(sourceInfo.sourceSha256), '來源 SHA-256 無效');
  assert.ok(typeof sourceInfo.retrievedAt === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(sourceInfo.retrievedAt) &&
    date(sourceInfo.retrievedAt.slice(0, 10)) && Number.isFinite(Date.parse(sourceInfo.retrievedAt)), '來源取得時間須為含時區的 ISO 日期');
  assert.ok(typeof sourceInfo.sourceUrl === 'string' && /^https?:$/.test(new URL(sourceInfo.sourceUrl).protocol), '來源網址須為 HTTP(S)');
}

const officialSource = (record, sourceInfo) => ({ datasetUrl, recordId: record.AttractionID, licenseUrl, retrievedAt: sourceInfo.retrievedAt,
  snapshotSha256: sourceInfo.sourceSha256, ...(record.UpdateTime === undefined ? {} : { updatedAt: record.UpdateTime }) });

// Converts reviewed records one by one; any bad field on a chosen record stops the build instead of dropping the question.
export function prepareLandmarks(records, selection, sourceInfo, { projection, bounds, counties }, version) {
  assert.ok(Array.isArray(records), '觀光紀錄格式錯誤');
  assert.ok(Array.isArray(selection) && selection.length > 0 && selection.length <= 1000, '選題清單須有 1～1000 題');
  checkSourceInfo(sourceInfo, version);
  assert.ok(text(projection) && Array.isArray(bounds) && bounds.length === 4 && bounds.every(Number.isFinite) &&
    bounds[0] < bounds[2] && bounds[1] < bounds[3] && Array.isArray(counties), '行政圖資範圍或投影無效');
  const ids = new Set(), sourceIds = new Set();
  for (const item of selection) {
    assert.ok(object(item) && typeof item.id === 'string' && ID.test(item.id) && item.id.length <= 40, '景點 ID 無效');
    assert.ok(!ids.has(item.id), `景點 ID 重複：${item.id}`); ids.add(item.id);
    assert.ok(text(item.recordId) && !sourceIds.has(item.recordId), `來源 ID 缺少或重複：${item.id}`); sourceIds.add(item.recordId);
    assert.ok(text(item.name) && item.name.trim().length <= 80 && text(item.anchorLabel) && item.anchorLabel.trim().length <= 80, `題名或定位對象無效：${item.id}`);
    if (item.county !== undefined) assert.ok(typeof item.county === 'string' && /^\d{5}$/.test(item.county) && counties.includes(item.county), `縣市不存在於遊戲範圍：${item.id}`);
    assert.ok(date(item.reviewedAt), `缺少有效審查日期：${item.id}`);
  }
  const bySource = new Map();
  for (const record of records) if (object(record) && sourceIds.has(record.AttractionID)) {
    assert.ok(!bySource.has(record.AttractionID), `觀光來源紀錄重複：${record.AttractionID}`);
    bySource.set(record.AttractionID, record);
  }
  const transform = proj4('EPSG:4326', projection);
  const landmarks = selection.map(item => {
    const record = bySource.get(item.recordId);
    assert.ok(record, `觀光來源缺題：${item.recordId}`);
    assert.ok(text(record.AttractionName), `觀光來源名稱無效：${item.recordId}`);
    const lon = record.PositionLon, lat = record.PositionLat;
    assert.ok(Number.isFinite(lon) && Number.isFinite(lat) && lon >= -180 && lon <= 180 && lat >= -90 && lat <= 90,
      `經緯度須為有效數值：${item.recordId}`);
    if (record.UpdateTime !== undefined) assert.ok(text(record.UpdateTime), `來源更新時間無效：${item.recordId}`);
    if (item.county !== undefined && record.PostalAddress?.CityCode) assert.equal(record.PostalAddress.CityCode, item.county, `來源縣市與選題不符：${item.id}`);
    const point = transform.forward([lon, lat]);
    assert.ok(point.every(Number.isFinite) && point[0] >= bounds[0] && point[0] <= bounds[2] && point[1] >= bounds[1] && point[1] <= bounds[3],
      `景點超出遊戲圖資範圍：${item.id}`);
    return { id: item.id, name: item.name.trim(), county: item.county ?? record.PostalAddress?.CityCode, anchorLabel: item.anchorLabel.trim(), wgs84: [lon, lat], point,
      source: officialSource(record, sourceInfo), reviewedAt: item.reviewedAt };
  }).sort(byId);
  return { schemaVersion: 1, version, crs: 'EPSG:3826', projection, landmarks };
}

// The playable county is where the point lies on the map, so border records count for the county the player sees.
function placeOnLand(point, declared, counties, land) {
  if (!land.some(polygon => locatePointInGeometry(point, [polygon]).relation !== 'outside')) return null;
  if (declared && locatePointInGeometry(point, declared.geometry).relation !== 'outside') return declared;
  return counties.find(c => c !== declared && locatePointInGeometry(point, c.geometry).relation !== 'outside') || null;
}

export function prepareLandmarkPools(records, selection, pool, supplement, sourceInfo, administrative, version) {
  assert.ok(Array.isArray(records), '觀光紀錄格式錯誤');
  checkSourceInfo(sourceInfo, version);
  assert.ok(object(selection) && selection.schemaVersion === 2 && Array.isArray(selection.landmarks) && object(selection.packs), '精選題包格式錯誤');
  assert.ok(object(pool) && pool.schemaVersion === 1 && Array.isArray(pool.landmarks) && date(pool.reviewedAt), '全部題庫清單格式錯誤');
  assert.ok(object(supplement) && supplement.schemaVersion === 1 && Array.isArray(supplement.landmarks) && date(supplement.reviewedAt), '補充景點格式錯誤');
  assert.ok(Array.isArray(administrative.land) && administrative.land.length, '缺少本島幾何');
  const counties = administrative.regions.filter(r => r.level === 'county'), countyById = new Map(counties.map(r => [r.id, r]));
  const projection = administrative.manifest.projection, bounds = administrative.bounds;
  const transform = proj4('EPSG:4326', projection);
  const curated = prepareLandmarks(records, selection.landmarks, sourceInfo, { projection, bounds, counties: counties.map(r => r.id) }, version).landmarks;
  const curatedBySource = new Map(curated.map(r => [r.source.recordId, r]));
  const poolNames = new Map();
  for (const item of pool.landmarks) {
    assert.ok(object(item) && text(item.recordId) && !poolNames.has(item.recordId) && !curatedBySource.has(item.recordId), `全部題庫來源 ID 無效或重複：${item?.recordId}`);
    assert.ok(item.name === undefined || (text(item.name) && item.name.trim().length <= 80), `全部題庫題名無效：${item.recordId}`);
    poolNames.set(item.recordId, item.name?.trim());
  }
  const sourceIds = new Set(), landmarks = [], poolOrder = new Map([...poolNames.keys()].map((id, i) => [id, i])), found = new Set();
  const excludedCounts = { nonMainlandCounty: 0, invalidRequiredFields: 0, outsideBounds: 0, offLand: 0, notReviewed: 0 };
  let reassignedCounty = 0;
  for (const record of records) {
    if (text(record?.AttractionID)) {
      assert.ok(!sourceIds.has(record.AttractionID), `觀光來源紀錄重複：${record.AttractionID}`); sourceIds.add(record.AttractionID);
    }
    const declared = countyById.get(record?.PostalAddress?.CityCode), chosen = curatedBySource.get(record?.AttractionID);
    if (!declared && !chosen) { excludedCounts.nonMainlandCounty++; continue; }
    const lon = record.PositionLon, lat = record.PositionLat;
    if (!chosen && (!text(record.AttractionID) || !ID.test(recordIdToId(record.AttractionID)) || recordIdToId(record.AttractionID).length > 40 || !text(record.AttractionName) ||
      record.AttractionName.trim().length > 80 || !Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90 ||
      (record.UpdateTime !== undefined && !text(record.UpdateTime)))) { excludedCounts.invalidRequiredFields++; continue; }
    if (!chosen && !poolNames.has(record.AttractionID)) { excludedCounts.notReviewed++; continue; }
    const point = chosen?.point || transform.forward([lon, lat]);
    if (!chosen && (!point.every(Number.isFinite) || point[0] < bounds[0] || point[0] > bounds[2] || point[1] < bounds[1] || point[1] > bounds[3])) { excludedCounts.outsideBounds++; continue; }
    const county = placeOnLand(point, declared, counties, administrative.land);
    assert.ok(county || !chosen, `精選景點不在地圖陸地上：${chosen?.id}`);
    if (!county) { excludedCounts.offLand++; continue; }
    if (county !== declared) reassignedCounty++;
    found.add(record.AttractionID);
    landmarks.push(chosen ? { ...chosen, county: county.id, officialName: record.AttractionName.trim() } :
      { id: recordIdToId(record.AttractionID), name: poolNames.get(record.AttractionID) || record.AttractionName.trim(), county: county.id, anchorLabel: '官方登錄代表點',
        wgs84: [lon, lat], point, source: officialSource(record, sourceInfo), officialName: record.AttractionName.trim(), reviewedAt: pool.reviewedAt });
  }
  const poolUnavailable = [...poolNames.keys()].filter(id => !found.has(id)).sort();
  for (const item of supplement.landmarks) {
    const kind = SUPPLEMENT_SOURCES[item?.source?.kind];
    assert.ok(object(item) && /^lm-x-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(item.id) && item.id.length <= 40, `補充景點 ID 無效：${item?.id}`);
    assert.ok(text(item.name) && item.name.trim().length <= 80 && text(item.anchorLabel) && item.anchorLabel.trim().length <= 80, `補充景點題名無效：${item.id}`);
    assert.ok(kind && kind.ref.test(item.source.ref), `補充景點來源無效：${item.id}`);
    assert.ok(Array.isArray(item.wgs84) && item.wgs84.length === 2 && item.wgs84.every(Number.isFinite) && Math.abs(item.wgs84[0]) <= 180 && Math.abs(item.wgs84[1]) <= 90, `補充景點經緯度無效：${item.id}`);
    const declared = countyById.get(item.county), point = transform.forward(item.wgs84);
    assert.ok(declared, `補充景點縣市不存在：${item.id}`);
    assert.ok(placeOnLand(point, declared, [declared], administrative.land) === declared, `補充景點須在所屬縣市的陸地上：${item.id}`);
    landmarks.push({ id: item.id, name: item.name.trim(), county: item.county, anchorLabel: item.anchorLabel.trim(), wgs84: item.wgs84, point,
      source: { datasetUrl: kind.url(item.source.ref), recordId: `${item.source.kind}:${item.source.ref}`, licenseUrl: kind.licenseUrl },
      officialName: item.name.trim(), reviewedAt: supplement.reviewedAt });
  }
  const output = new Map();
  for (const item of landmarks) { assert.ok(!output.has(item.id), `景點 ID 重複：${item.id}`); output.set(item.id, { ...item, packs: [], countyPick: false }); }
  assert.deepEqual(Object.keys(selection.packs).sort(), [...LANDMARK_PACKS].sort(), '題包種類不符');
  for (const pack of LANDMARK_PACKS) {
    const ids = selection.packs[pack];
    assert.ok(Array.isArray(ids) && ids.length && new Set(ids).size === ids.length, `題包內容無效：${pack}`);
    for (const id of ids) { assert.ok(output.has(id), `題包缺少景點：${pack} ${id}`); output.get(id).packs.push(pack); }
  }
  assert.equal(selection.packs.popular.length, POPULAR_SIZE, `熱門題包必須是 ${POPULAR_SIZE} 題`);
  // County picks: the county's popular and trip entries first, then the reviewed pool order.
  const ranked = [...selection.packs.popular, ...selection.packs.trip,
    ...[...output.values()].filter(r => poolOrder.has(r.source.recordId)).sort((a, b) => poolOrder.get(a.source.recordId) - poolOrder.get(b.source.recordId)).map(r => r.id)];
  const countyCounts = {};
  for (const county of counties) {
    const names = new Set(); let picked = 0;
    for (const id of ranked) {
      const item = output.get(id);
      if (picked === COUNTY_PICK || item.county !== county.id || item.countyPick || names.has(item.name)) continue;
      item.countyPick = true; names.add(item.name); picked++;
    }
    assert.equal(picked, COUNTY_PICK, `縣市不足 ${COUNTY_PICK} 個不同名稱的景點：${county.id}`);
    countyCounts[county.id] = { all: [...output.values()].filter(r => r.county === county.id).length, pick: picked };
  }
  const all = [...output.values()].sort(byId);
  assert.ok(all.length <= 10000, '全量景點超過 10000 筆');
  const poolCounts = { all: all.length, ...Object.fromEntries(LANDMARK_PACKS.map(p => [p, selection.packs[p].length])), countyPick: counties.length * COUNTY_PICK };
  return { catalog: { schemaVersion: 3, version, crs: 'EPSG:3826', projection, landmarks: all },
    summary: { sourceCount: records.length, excludedCounts, reassignedCounty, poolUnavailable, supplementCount: supplement.landmarks.length, poolCounts, countyCounts } };
}

export async function writeLandmarks(catalog, manifest, output) {
  const content = Buffer.from(JSON.stringify(catalog, null, 2) + '\n');
  assert.equal(manifest.outputSha256, sha(content), '題庫產物雜湊不符');
  output = resolve(output);
  await mkdir(dirname(output), { recursive: true });
  // Fresh staging directories preserve published versions and leave interrupted builds inspectable.
  await mkdir(output);
  await writeFile(join(output, 'landmarks.json.tmp'), content, { flag: 'wx' });
  await writeFile(join(output, 'landmarks-manifest.json.tmp'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
  await rename(join(output, 'landmarks.json.tmp'), join(output, 'landmarks.json'));
  await rename(join(output, 'landmarks-manifest.json.tmp'), join(output, 'landmarks-manifest.json'));
}

async function main() {
  const { values } = parseArgs({ options: {
    source: { type: 'string' }, selection: { type: 'string' }, pool: { type: 'string' }, supplement: { type: 'string' },
    'source-info': { type: 'string' }, version: { type: 'string' }, output: { type: 'string' }
  } });
  assert.ok(values.source && values.selection && values.pool && values.supplement && values['source-info'] && values.version,
    '用法：npm run data:landmarks -- --source <ZIP或JSON> --selection <題包JSON> --pool <全部題庫JSON> --supplement <補充景點JSON> --source-info <來源JSON> --version landmarks-YYYY-MM-DD-NN [--output <全新目錄>]');
  assert.ok(/\.(zip|json)$/i.test(values.source), '來源須為 ZIP 或 JSON');
  assert.ok((await stat(values.source)).size <= MAX_SOURCE_BYTES, '觀光來源檔案超過 64 MiB');
  const [source, selectionBytes, poolBytes, supplementBytes, sourceInfoBytes, administrativeBytes, administrativeManifestBytes] = await Promise.all([
    readFile(values.source), readFile(values.selection), readFile(values.pool), readFile(values.supplement), readFile(values['source-info']),
    readFile(join(root, 'data/taiwan.json')), readFile(join(root, 'data/manifest.json'))
  ]);
  const sourceInfo = JSON.parse(sourceInfoBytes), administrativeManifest = JSON.parse(administrativeManifestBytes);
  assert.equal(sha(source), sourceInfo.sourceSha256, '來源快照 SHA-256 不符');
  assert.equal(sha(administrativeBytes), administrativeManifest.outputSha256, '行政圖資 SHA-256 不符');
  const administrative = JSON.parse(administrativeBytes);
  assert.equal(administrativeManifest.crs, 'EPSG:3826');
  assert.equal(administrative.manifest.projection, administrativeManifest.projection, '行政圖資投影不符');
  const { catalog, summary } = prepareLandmarkPools(decodeTourismSource(source, /\.zip$/i.test(values.source)), JSON.parse(selectionBytes), JSON.parse(poolBytes),
    JSON.parse(supplementBytes), sourceInfo, administrative, values.version);
  const manifest = { schemaVersion: 3, version: catalog.version, count: catalog.landmarks.length, crs: catalog.crs,
    sourceUrl: sourceInfo.sourceUrl, retrievedAt: sourceInfo.retrievedAt, sourceSha256: sha(source), selectionSha256: sha(selectionBytes),
    poolSha256: sha(poolBytes), supplementSha256: sha(supplementBytes), projectionSha256: sha(catalog.projection),
    scriptSha256: sha(await readFile(fileURLToPath(import.meta.url))), outputSha256: sha(JSON.stringify(catalog, null, 2) + '\n'), licenseUrl, ...summary };
  const output = values.output || join(root, '.cache/landmarks', catalog.version);
  await writeLandmarks(catalog, manifest, output);
  console.log(JSON.stringify({ output: resolve(output), count: manifest.count, outputSha256: manifest.outputSha256, excludedCounts: summary.excludedCounts,
    reassignedCounty: summary.reassignedCounty, poolUnavailable: summary.poolUnavailable.length }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
