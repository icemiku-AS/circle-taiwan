import './vendor/polygon-clipping.umd.min.js';
import './vendor/polyclip-ts.umd.min.js';
import { area, createScoring, prepareTapScorer, validatePoints } from './shared/scoring.js';
import { compressedJSON } from './solo-assets.js';

const { normalizeStroke, prepareScorer, prepareLandmarkScorer } = createScoring(globalThis.polygonClipping, globalThis.polyclip);
let land, landmarkRules, tapRules, manifest, order = [], ahead = 0, regions = new Map(), packs = new Map(), regionId, score, queue = Promise.resolve();
// One download per pack, shared by everyone waiting for it; a failed one is forgotten, so the next attempt starts over.
function load(key) {
  if (!packs.has(key)) {
    const asset = manifest.answerPacks[key]; if (!asset) return Promise.reject(new Error('題目資料版本不符'));
    const loading = compressedJSON(asset).then(list => { for (const r of list) if (manifest.regionPacks[r.id] === key) regions.set(r.id, r); });
    packs.set(key, loading); loading.catch(() => { if (packs.get(key) === loading) packs.delete(key); });
  }
  return packs.get(key);
}
async function region(id) {
  if (!(id in manifest.regionPacks)) throw new Error('題目資料尚未就緒');
  await load(manifest.regionPacks[id]); const r = regions.get(id); if (!r) throw new Error('題目資料不完整');
  // Long games fetch the next few questions while this one is played, instead of all of them up front.
  for (const next of ahead ? order.slice(order.indexOf(id) + 1, order.indexOf(id) + 1 + ahead) : []) load(manifest.regionPacks[next]).catch(() => {});
  return r;
}
// Only circled regions are clipped to the exact coastline; pins and landmarks never need it.
function coast() { return land ||= compressedJSON(manifest.land).catch(error => { land = null; throw error; }); }
self.onmessage = ({ data }) => {
  queue = queue.then(async () => {
    try {
      let value;
      if (data.action === 'init') {
        ({ manifest, landmarkRules, tapRules } = data); order = data.ids; ahead = data.ahead || 0; land = null; regions.clear(); packs.clear(); regionId = null; score = null;
        const start = ahead ? order.slice(0, 1) : [...order]; let next = 0;
        await Promise.all([...Array.from({ length: Math.min(6, start.length) }, async () => { while (next < start.length) await region(start[next++]); }), data.coast ? coast() : null]);
        value = true;
      } else if (data.action === 'geometry') {
        const r = await region(data.regionId);
        value = r.kind === 'landmark' ? { target: [], targetPoint: r.point, neutral: [] } : { target: r.geometry, neutral: r.neutral };
      } else if (data.action === 'score' || data.action === 'prepare') {
        const r = await region(data.regionId);
        if (regionId !== r.id) { score = tapRules ? prepareTapScorer(r.kind === 'landmark' ? { point: r.point } : { geometry: r.geometry }, tapRules) : r.kind === 'landmark' ? prepareLandmarkScorer(r.point, landmarkRules) : prepareScorer(r.geometry, await coast(), r.neutral); regionId = r.id; }
        if (data.action === 'prepare') value = true;
        else {
          const { answer, ...result } = score(validatePoints(data.points, data.bounds));
          value = r.kind === 'landmark' ? { result, answer, target: [], targetPoint: r.point, neutral: [] } : { result, target: r.geometry, neutral: r.neutral };
        }
      } else if (data.action === 'area') value = area(normalizeStroke(validatePoints(data.points, data.bounds)));
      else throw new Error('未知計分操作');
      self.postMessage({ id: data.id, value });
    } catch (error) { console.error('計分處理失敗', error); self.postMessage({ id: data.id, error: error.message }); }
  });
};
