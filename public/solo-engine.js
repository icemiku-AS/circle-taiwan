import { packKey } from './outlines.js';

// Set when the worker's own files did not load. They are cached for good (see download in solo-assets.js), so the next start
// fetches them past the cache first.
let broken = false;

export class SoloEngine {
  // ahead: how many questions to have ready beyond the current one; without it, all of them download before the game starts.
  constructor(manifest, data, ids, landmarkRules, tapRules, { ahead } = {}) {
    // The worker needs the packs of these questions only, not the whole manifest.
    const byId = new Map(data.regions.map(r => [r.id, r]));
    const regionPacks = Object.fromEntries(ids.map(id => [id, byId.has(id) ? packKey(byId.get(id)) : undefined]));
    const answerPacks = Object.fromEntries(Object.values(regionPacks).map(key => [key, manifest.answerPacks?.[key]]));
    this.init = {
      manifest: { runtimeVersion: manifest.runtimeVersion, regionPacks, answerPacks, land: manifest.land },
      coast: !tapRules && Object.values(regionPacks).some(key => key !== 'landmark'),
      ids,
      ...(ahead ? { ahead } : {}),
      ...(landmarkRules ? { landmarkRules: { ...landmarkRules } } : {}),
      ...(tapRules ? { tapRules: { ...tapRules } } : {})
    };
    this.runtimeFiles = manifest.runtimeFiles;
    this.pending = new Map();
    this.sequence = 0;
  }

  request(action, payload) {
    return new Promise((resolve, reject) => {
      const id = ++this.sequence;
      // Bound a silent worker; the game retains the original points and submission time for retry.
      const timer = setTimeout(() => this.close(new Error('計分逾時，圈選已保留，請重試')), 60000);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.worker.postMessage({ id, action, ...payload });
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  async ready() {
    if (!this.initializing) {
      const starting = this.initializing = broken ? this.refresh().then(() => {
        if (this.initializing !== starting) throw new Error('已取消計分');
        return this.start();
      }) : this.start();
      starting.catch(() => { if (this.initializing === starting) this.initializing = null; });
    }
    return this.initializing;
  }

  async refresh() {
    const base = `/runtime/${this.init.manifest.runtimeVersion}/`;
    await Promise.all((this.runtimeFiles || []).map(file => fetch(base + file, { cache: 'reload' }).catch(() => {})));
    broken = false;
  }

  async start() {
    let running = false;
    const worker = this.worker = new Worker(
      `/runtime/${this.init.manifest.runtimeVersion}/solo-worker.js`,
      { type: 'module' }
    );
    worker.onmessage = ({ data }) => {
      const pending = this.pending.get(data.id);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pending.delete(data.id);
      if (data.error) {
        pending.reject(new Error(data.error));
      } else {
        pending.resolve(data.value);
      }
    };
    worker.onerror = event => {
      event.preventDefault();
      if (!running) broken = true;
      this.close(new Error('計分失敗，圈選已保留，請重試', { cause: event.error || new Error(event.message || 'Worker error') }));
    };
    worker.onmessageerror = event => this.close(new Error('計分失敗，請重試', { cause: event }));
    try {
      const value = await this.request('init', this.init);
      running = true;
      return value;
    } catch (error) {
      if (this.worker === worker) this.close(error);
      throw error;
    }
  }

  async score(regionId, points, bounds) {
    await this.ready();
    return this.request('score', { regionId, points, bounds });
  }

  async prepare(regionId) {
    await this.ready();
    return this.request('prepare', { regionId });
  }

  async geometry(regionId) {
    await this.ready();
    return this.request('geometry', { regionId });
  }

  // Area of a finished stroke after the same union the score uses, for the live landmark estimate.
  async area(points, bounds) {
    await this.ready();
    return this.request('area', { points, bounds });
  }

  close(error = new Error('已取消計分')) {
    this.worker?.terminate();
    this.worker = null;
    this.initializing = null;
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(error);
    }
    this.pending.clear();
  }
}
