import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { zipSync } from 'fflate';
import { readTourismRecords, decodeTourismSource, prepareLandmarks, prepareLandmarkPools, writeLandmarks } from '../scripts/prepare-landmarks.js';

const fixture = JSON.parse(await readFile(new URL('./fixtures/landmarks-tourism.json', import.meta.url)));
const { projection } = JSON.parse(await readFile(new URL('../data/manifest.json', import.meta.url)));
const context = { projection, bounds: [150000, 2400000, 350000, 2900000], counties: ['63000', '67000'] };
const selection = fixture.Attractions.map((record, index) => ({
  id: index ? 'lm-chimei' : 'lm-taipei-101', recordId: record.AttractionID, name: record.AttractionName,
  county: record.PostalAddress.CityCode, anchorLabel: '來源代表點（測試）', reviewedAt: '2026-10-26'
}));
const version = 'landmarks-2026-10-26-01';
const prepare = (records = fixture.Attractions, choices = selection, info = fixture._source, map = context, tag = version) =>
  prepareLandmarks(records, choices, info, map, tag);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const bytesOf = value => Buffer.from(JSON.stringify(value, null, 2) + '\n');

test('觀光署 adapter：實際 Attractions 結構、ZIP 篩選與錯誤來源', () => {
  assert.deepEqual(readTourismRecords(fixture), fixture.Attractions);
  const json = bytesOf(fixture);
  assert.deepEqual(decodeTourismSource(json), fixture.Attractions);
  assert.deepEqual(decodeTourismSource(zipSync({ 'AttractionList.json': json, 'AttractionFeeList.json': Buffer.from('unrelated') }), true), fixture.Attractions);
  for (const payload of [[], {}, { Attractions: [] }, { Attractions: null }]) assert.throws(() => readTourismRecords(payload));
  for (const bytes of [Buffer.alloc(0), Buffer.from('{'), Buffer.from([0xff])]) assert.throws(() => decodeTourismSource(bytes));
  assert.throws(() => decodeTourismSource(zipSync({ 'wrong.json': json }), true), /AttractionList/);
});

test('轉檔：穩定排序、保留來源與原始座標；兩份 Schema 可解析', async () => {
  const before = structuredClone({ fixture, selection }), result = prepare();
  assert.deepEqual(result.landmarks.map(item => item.id), ['lm-chimei', 'lm-taipei-101']);
  assert.equal(result.crs, 'EPSG:3826');
  assert.equal(result.projection, projection);
  for (const item of result.landmarks) {
    const record = fixture.Attractions.find(row => row.AttractionID === item.source.recordId);
    assert.deepEqual(item.wgs84, [record.PositionLon, record.PositionLat]);
    assert.ok(item.point.every(Number.isFinite));
    assert.equal(item.source.snapshotSha256, fixture._source.sourceSha256);
    assert.equal(item.source.updatedAt, record.UpdateTime);
    assert.equal(item.source.licenseUrl, 'https://data.gov.tw/license');
  }
  assert.deepEqual({ fixture, selection }, before);
  const sourceSchema = JSON.parse(await readFile(new URL('../data/landmarks-source.schema.json', import.meta.url)));
  const schema = JSON.parse(await readFile(new URL('../data/landmarks.schema.json', import.meta.url)));
  for (const record of fixture.Attractions) for (const key of sourceSchema.required) assert.ok(Object.hasOwn(record, key));
  assert.deepEqual(Object.keys(result).sort(), schema.required.toSorted());
  for (const item of result.landmarks) assert.deepEqual(Object.keys(item).sort(), ['id', 'name', 'county', 'anchorLabel', 'wgs84', 'point', 'source', 'reviewedAt'].sort());
  assert.equal(schema.properties.schemaVersion.const, 3);
});

test('投影：中央經線赤道控制點及湖泊點不作陸地裁切', () => {
  const record = { ...fixture.Attractions[0], PositionLon: 121, PositionLat: 0 };
  const [item] = prepare([record], [selection[0]], fixture._source, { ...context, bounds: [200000, -10, 300000, 10] }).landmarks;
  assert.ok(Math.abs(item.point[0] - 250000) < 0.01);
  assert.ok(Math.abs(item.point[1]) < 0.01);
  // This tests coordinate acceptance only; it does not approve a real lake question or its anchor.
  const lake = { ...record, PositionLon: 120.917, PositionLat: 23.85, PostalAddress: { CityCode: '10008' } };
  assert.equal(prepare([lake], [{ ...selection[0], county: '10008' }], fixture._source, { ...context, counties: ['10008'] }).landmarks.length, 1);
});

test('選中資料驗證：缺欄位、錯誤數值、經緯度對調及縣市／範圍錯誤', () => {
  const record = fixture.Attractions[0], choice = [selection[0]];
  for (const PositionLon of [null, '', '121.5', true, NaN, Infinity, -181, 181]) {
    assert.throws(() => prepare([{ ...record, PositionLon }], choice), /經緯度/);
  }
  for (const PositionLat of [null, '', '25', false, NaN, Infinity, -91, 91]) {
    assert.throws(() => prepare([{ ...record, PositionLat }], choice), /經緯度/);
  }
  const missing = { ...record }; delete missing.PositionLat;
  assert.throws(() => prepare([missing], choice), /經緯度/);
  assert.throws(() => prepare([{ ...record, AttractionName: ' ' }], choice), /名稱/);
  assert.throws(() => prepare([{ ...record, PositionLon: record.PositionLat, PositionLat: record.PositionLon }], choice), /經緯度/);
  assert.throws(() => prepare([{ ...record, PositionLon: 0, PositionLat: 0 }], choice), /範圍/);
  assert.throws(() => prepare([record], [{ ...choice[0], county: '67000' }]), /縣市與選題不符/);
  assert.throws(() => prepare([record], [{ ...choice[0], county: '09020' }]), /縣市不存在/);
  assert.throws(() => prepare([{ ...record, UpdateTime: null }], choice), /更新時間/);
  assert.equal(prepare([record, { AttractionID: 'not-selected', PositionLon: null }], choice).landmarks.length, 1);
});

test('選題與追溯：重複 ID、缺題、無效日期、版本及來源資訊明確失敗', () => {
  assert.throws(() => prepare([], selection), /缺題/);
  assert.throws(() => prepare([...fixture.Attractions, fixture.Attractions[0]]), /紀錄重複/);
  assert.throws(() => prepare(undefined, [selection[0], selection[0]]), /景點 ID 重複/);
  assert.throws(() => prepare(undefined, [selection[0], { ...selection[0], id: 'lm-another' }]), /來源 ID/);
  for (const change of [{ id: 'bad' }, { name: '' }, { anchorLabel: ' ' }, { reviewedAt: '2026-02-30' }]) {
    assert.throws(() => prepare(undefined, [{ ...selection[0], ...change }]));
  }
  for (const choices of [[], Array(1001).fill(selection[0])]) assert.throws(() => prepare(undefined, choices), /1～1000/);
  for (const tag of ['bad', 'landmarks-2026-02-30-01']) assert.throws(() => prepare(undefined, undefined, undefined, undefined, tag));
  for (const change of [{ sourceSha256: '' }, { sourceUrl: 'file:///local' }, { retrievedAt: '2026-10-26' }, { retrievedAt: '2026-02-30T12:00:00Z' }]) {
    assert.throws(() => prepare(undefined, undefined, { ...fixture._source, ...change }));
  }
});

test('產檔：輸入一致可重建；座標改變更新雜湊；失敗不覆寫已產出版本', async t => {
  const temp = await mkdtemp(join(tmpdir(), 'circle-landmarks-'));
  t.after(async () => {
    assert.equal(dirname(resolve(temp)), resolve(tmpdir()));
    await rm(temp, { recursive: true, force: true });
  });
  const catalog = prepare(), manifest = { version, count: 2, outputSha256: sha(bytesOf(catalog)) };
  assert.deepEqual(prepare(), catalog);
  assert.deepEqual(prepare(fixture.Attractions.toReversed(), selection.toReversed()), catalog);
  const changed = structuredClone(fixture.Attractions); changed[0].PositionLon += 0.001;
  assert.notEqual(sha(bytesOf(prepare(changed))), manifest.outputSha256);
  const first = join(temp, 'first'), second = join(temp, 'second');
  await writeLandmarks(catalog, manifest, first);
  await writeLandmarks(catalog, manifest, second);
  assert.deepEqual(await readdir(first), ['landmarks-manifest.json', 'landmarks.json']);
  for (const file of await readdir(first)) assert.deepEqual(await readFile(join(first, file)), await readFile(join(second, file)));
  await assert.rejects(writeLandmarks(catalog, manifest, first), { code: 'EEXIST' });
  await assert.rejects(writeLandmarks(catalog, { ...manifest, outputSha256: 'wrong' }, join(temp, 'bad')), /雜湊/);
  assert.equal(sha(await readFile(join(first, 'landmarks.json'))), manifest.outputSha256);
  assert.deepEqual((await readdir(temp)).sort(), ['first', 'second']);
});

test('全量題庫：熱門 100、題包、縣市各 20 題、補充點、陸地判定與穩定重建', async () => {
  const read = path => readFile(new URL('../data/' + path, import.meta.url));
  const files = ['landmarks-selection.json', 'landmarks-pool.json', 'landmarks-supplement.json', 'landmarks-source-info.json', 'taiwan.json', 'landmarks.json', 'landmarks-manifest.json', 'landmarks.schema.json'];
  const [source, selection, pool, supplement, info, administrative, stored, manifest, schema] = await Promise.all([read('landmarks-source.zip'), ...files.map(async path => JSON.parse(await read(path)))]);
  const records = decodeTourismSource(source, true), bySource = new Map(records.map(r => [r.AttractionID, r]));
  const build = ({ rows = records, choices = selection, reviewed = pool, extra = supplement, map = administrative } = {}) =>
    prepareLandmarkPools(rows, choices, reviewed, extra, info, map, stored.version);
  const result = build();
  assert.deepEqual(result.catalog, stored);
  assert.equal(sha(source), manifest.sourceSha256);
  for (const [file, key] of [['landmarks-selection.json', 'selectionSha256'], ['landmarks-pool.json', 'poolSha256'], ['landmarks-supplement.json', 'supplementSha256']]) assert.equal(sha(await read(file)), manifest[key], file);
  assert.equal(sha(bytesOf(stored)), manifest.outputSha256);
  assert.equal(sha(await readFile(new URL('../scripts/prepare-landmarks.js', import.meta.url))), manifest.scriptSha256);
  assert.equal(result.summary.sourceCount, 5945);
  // Only reviewed records enter the game; four border records count for the county they sit in on the map.
  assert.deepEqual(result.summary.excludedCounts, { nonMainlandCounty: 452, invalidRequiredFields: 0, outsideBounds: 0, offLand: 0, notReviewed: 3882 });
  assert.equal(result.summary.reassignedCounty, 4); assert.deepEqual(result.summary.poolUnavailable, []);
  assert.deepEqual(result.summary.poolCounts, { all: 1662, popular: 100, trip: 91, night: 44, oldstreet: 60, rail: 48, spring: 24, temple: 62, museum: 58, countyPick: 380 });
  const all = result.catalog.landmarks, byId = new Map(all.map(r => [r.id, r]));
  assert.equal(byId.size, 1662);
  for (const choice of selection.landmarks) {
    const item = byId.get(choice.id);
    for (const key of ['name', 'anchorLabel', 'reviewedAt']) assert.equal(item[key], choice[key]);
    assert.equal(item.source.recordId, choice.recordId); assert.ok(item.packs.length, choice.id);
  }
  for (const extra of supplement.landmarks) {
    const item = byId.get(extra.id);
    assert.deepEqual(item.wgs84, extra.wgs84); assert.equal(item.county, extra.county);
    assert.equal(item.source.recordId, `${extra.source.kind}:${extra.source.ref}`); assert.equal(item.reviewedAt, supplement.reviewedAt);
  }
  for (const item of all) {
    for (const key of schema.$defs.landmark.required) assert.ok(Object.hasOwn(item, key), `${item.id}: ${key}`);
    assert.ok(Object.keys(item).every(key => Object.hasOwn(schema.$defs.landmark.properties, key)));
    assert.match(item.id, /^lm-[a-z0-9]+(?:-[a-z0-9]+)*$/); assert.ok(item.id.length <= 40);
    assert.ok(Array.isArray(item.packs) && typeof item.countyPick === 'boolean');
    if (item.id.startsWith('lm-x-')) continue;
    // Official coordinates are kept as published; the game never snaps them.
    const record = bySource.get(item.source.recordId);
    assert.equal(item.officialName, record.AttractionName.trim());
    assert.deepEqual(item.wgs84, [record.PositionLon, record.PositionLat]);
  }
  for (const county of Object.keys(result.summary.countyCounts)) {
    const picks = all.filter(r => r.county === county && r.countyPick);
    assert.equal(picks.length, 20); assert.equal(new Set(picks.map(r => r.name)).size, 20);
  }
  // Invalid, unreviewed, out-of-bounds and sea records are left out; reordering the source changes nothing.
  const base = records.find(r => r.AttractionID === pool.landmarks[0].recordId);
  const bad = { ...base, AttractionID: 'Attraction_test_1', PositionLon: '121' };
  const malformed = { ...base, AttractionID: 'Attraction_test_2', AttractionName: ' ' };
  const noCounty = { ...base, AttractionID: 'Attraction_test_3', PostalAddress: {} };
  const outside = { ...base, AttractionID: 'Attraction_test_4', PositionLon: 0, PositionLat: 0 };
  const sea = { ...base, AttractionID: 'Attraction_test_5', PositionLon: 120.4, PositionLat: 24.3 };
  const unreviewed = { ...base, AttractionID: 'Attraction_test_6' };
  const reviewed = { ...pool, landmarks: [...pool.landmarks, ...['4', '5'].map(n => ({ recordId: `Attraction_test_${n}` }))] };
  const reordered = build({ rows: [bad, malformed, noCounty, outside, sea, unreviewed, ...records.toReversed()],
    choices: { ...selection, landmarks: selection.landmarks.toReversed() }, reviewed });
  assert.deepEqual(reordered.catalog, stored);
  assert.deepEqual(reordered.summary.excludedCounts, { nonMainlandCounty: 453, invalidRequiredFields: 2, outsideBounds: 1, offLand: 1, notReviewed: 3883 });
  assert.deepEqual(reordered.summary.poolUnavailable, ['Attraction_test_4', 'Attraction_test_5']);
  const curated = selection.landmarks[0], atSea = records.map(r => r.AttractionID === curated.recordId ? { ...r, PositionLon: 120.4, PositionLat: 24.3 } : r);
  const packs = patch => ({ ...selection, packs: { ...selection.packs, ...patch } });
  const extra = patch => ({ ...supplement, landmarks: [{ ...supplement.landmarks[0], ...patch }, ...supplement.landmarks.slice(1)] });
  for (const [input, error] of [
    [{ rows: [records[0], ...records] }, /紀錄重複/],
    [{ rows: atSea }, /精選景點不在地圖陸地上/],
    [{ choices: packs({ popular: selection.packs.popular.slice(1) }) }, /熱門題包必須是 100 題/],
    [{ choices: packs({ falls: ['lm-taipei-101'] }) }, /題包種類不符/],
    [{ choices: packs({ trip: ['lm-not-there'] }) }, /題包缺少景點/],
    [{ reviewed: { ...pool, landmarks: [pool.landmarks[0], ...pool.landmarks] } }, /全部題庫來源 ID/],
    [{ reviewed: { ...pool, landmarks: [{ recordId: curated.recordId }, ...pool.landmarks] } }, /全部題庫來源 ID/],
    [{ extra: extra({ wgs84: [120.4, 24.3] }) }, /陸地/],
    [{ extra: extra({ source: { kind: 'osm', ref: 'Q1' } }) }, /來源無效/],
    [{ extra: extra({ id: 'lm-taipei-101' }) }, /補充景點 ID/],
    [{ map: { ...administrative, land: [] } }, /本島幾何/]
  ]) assert.throws(() => build(input), error);
});
