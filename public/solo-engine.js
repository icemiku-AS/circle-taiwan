export class SoloEngine {
  constructor(manifest, data, ids, landmarkRules, tapRules) {
    this.init = { manifest, land: data.land, ids, ...(landmarkRules ? { landmarkRules: { ...landmarkRules } } : {}), ...(tapRules ? { tapRules: { ...tapRules } } : {}) };
    this.pending = new Map(); this.sequence = 0;
  }
  request(action, payload) {
    return new Promise((resolve, reject) => {
      const id = ++this.sequence;
      // Bound a silent worker; the game retains the original points and submission time for retry.
      const timer = setTimeout(() => this.close(new Error('計分逾時，圈選已保留，請重試')), 60000);
      this.pending.set(id, { resolve, reject, timer });
      try { this.worker.postMessage({ id, action, ...payload }); } catch (error) { clearTimeout(timer); this.pending.delete(id); reject(error); }
    });
  }
  async ready() {
    if (!this.worker) {
      this.worker = new Worker(`/runtime/${this.init.manifest.runtimeVersion}/solo-worker.js`, { type: 'module' });
      this.worker.onmessage = ({ data }) => {
        const pending = this.pending.get(data.id); if (!pending) return;
        clearTimeout(pending.timer); this.pending.delete(data.id); if (data.error) pending.reject(new Error(data.error)); else pending.resolve(data.value);
      };
      this.worker.onerror = event => { event.preventDefault(); this.close(new Error('計分失敗，圈選已保留，請重試', { cause: event.error || new Error(event.message || 'Worker error') })); };
      this.worker.onmessageerror = event => this.close(new Error('計分失敗，請重試', { cause: event }));
      this.initializing = this.request('init', this.init).catch(error => { this.close(error); throw error; });
    }
    return this.initializing;
  }
  async score(regionId, points, bounds) { await this.ready(); return this.request('score', { regionId, points, bounds }); }
  async prepare(regionId) { await this.ready(); return this.request('prepare', { regionId }); }
  async geometry(regionId) { await this.ready(); return this.request('geometry', { regionId }); }
  // Area of a finished stroke after the same union the score uses, for the live landmark estimate.
  async area(points, bounds) { await this.ready(); return this.request('area', { points, bounds }); }
  close(error = new Error('已取消計分')) {
    this.worker?.terminate(); this.worker = null; this.initializing = null;
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(error); } this.pending.clear();
  }
}
