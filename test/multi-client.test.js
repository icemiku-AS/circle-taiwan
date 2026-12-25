import assert from 'node:assert/strict';
import test from 'node:test';
import { MultiplayerHTTP } from '../public/multi-client.js';
import { RULES_VERSION } from '../shared/rules.js';

async function fixture(t, respond) {
  let wall = 1000, sequence = 0;
  const timers = new Map(), requests = [], events = [], serverOffset = 500000;
  t.mock.method(Date, 'now', () => wall);
  t.mock.method(globalThis, 'setTimeout', (fn, delay = 0) => { const id = ++sequence; timers.set(id, { fn, at: wall + delay }); return id; });
  t.mock.method(globalThis, 'clearTimeout', id => timers.delete(id));
  const manifest = { dataVersion: 'data', rulesVersion: RULES_VERSION, runtimeVersion: 'runtime' };
  const data = { bounds: [0, 0, 10, 10], regions: ['a', 'b'].map(id => ({ id, name: id, level: 'county', bounds: [0, 0, 10, 10] })) };
  const packet = {
    summary: { room: 'room', game: 'game', round: 'round-a', phase: 'reveal', index: 0, start: 500000, deadline: 511000, nextAt: 511000, expires: 2301000, now: 501000, version: 1, metadata: 1, plan: 1, host: 0, you: 1, players: [[0, 1, 1, 0, 'ok'], [1, 1, 1, 0, 'ok']] },
    details: { code: 'ABCD23', settings: { challenge: 'county', scope: 'mainland', difficulty: 'easy', count: 3, seconds: 20 }, questions: ['a', 'b'], versions: manifest,
      players: [{ id: 'host', seat: 0, name: 'A' }, { id: 'guest', seat: 1, name: 'B' }], rounds: [{ id: 'round-a', index: 0, regionId: 'a', results: { host: { status: 'ok', score: 80, elapsed: 1000 }, guest: { status: 'ok', score: 90, elapsed: 1000 } } }], roundStandings: [], cumulativeStandings: [] }
  };
  const serverNow = () => wall + serverOffset;
  const snapshot = () => structuredClone({ ...packet, summary: { ...packet.summary, now: serverNow() } });
  const advanceRound = () => Object.assign(packet.summary, { phase: 'playing', round: 'round-b', index: 1, version: 2, metadata: 2, start: serverNow() + 6000, deadline: serverNow() + 26000, nextAt: null, players: [[0, 1, 1, 0, null], [1, 1, 1, 0, null]] });
  const client = new MultiplayerHTTP({ releaseId: 'build-a', manifest, data, document: { hidden: false, addEventListener() {}, removeEventListener() {} }, storage: { getItem() { return null; }, removeItem() {} },
    fetch: async (url, options) => {
      assert.equal(options.headers['X-Circle-Release'], 'build-a');
      const input = options.body ? JSON.parse(options.body) : null;
      requests.push({ method: options.method, input });
      const response = await respond?.({ input, packet, requests, serverNow, advanceRound });
      return response || Response.json(snapshot());
    } });
  client.onmessage = event => events.push(JSON.parse(event.data));
  await Promise.resolve();
  client.session = { code: 'ABCD23', token: 'token', id: 'guest' };
  client.apply(snapshot());
  t.after(() => client.close());
  async function advance(milliseconds) {
    const target = wall + milliseconds;
    for (;;) {
      const entry = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (!entry || entry[1].at > target) break;
      assert.ok(entry[1].at >= wall, 'a timer must not move time backwards');
      wall = entry[1].at; timers.delete(entry[0]);
      await entry[1].fn();
    }
    wall = target;
  }
  return { client, packet, requests, events, timers, advance, snapshot, advanceRound };
}

test('多人共用伺服器時鐘；重用單一輪詢 timer，房主到期換題', async t => {
  const f = await fixture(t, ({ input, serverNow, packet, advanceRound }) => {
    if (input?.type === 'next') { assert.equal(serverNow(), packet.summary.nextAt); advanceRound(); }
  });
  f.packet.summary.you = 0; f.client.apply(f.snapshot());
  assert.equal(f.client.state.question.nextAt, 511000);
  assert.equal(f.timers.size, 1);
  await f.advance(9999);
  assert.deepEqual(f.requests.map(r => r.method), ['GET', 'GET']);
  assert.equal(f.timers.size, 1);
  await f.advance(1);
  assert.deepEqual(f.requests.map(r => r.method), ['GET', 'GET', 'POST']);
  assert.equal(f.requests.at(-1).input.questionId, 'round-a');
  assert.equal(f.client.summary.round, 'round-b');
  assert.equal(f.client.state.question.nextAt, null);
  assert.equal(f.timers.size, 1);
  const stale = f.snapshot(); stale.summary.version = 1; stale.summary.round = 'round-a';
  f.client.apply(stale);
  assert.equal(f.client.summary.round, 'round-b');
});

test('換題由房主送出：其他人晚一點只同步一次，房主沒動才代為換題', async t => {
  const f = await fixture(t, ({ input, advanceRound }) => { if (input?.type === 'next') advanceRound(); });
  await f.advance(10000);
  const polls = f.requests.length; assert.ok(f.requests.every(r => r.method === 'GET'), 'nothing is sent at the deadline itself');
  f.advanceRound();
  await f.advance(1200);
  assert.deepEqual(f.requests.slice(polls).map(r => r.method), ['GET'], 'one look is enough when the host moved on');
  assert.equal(f.client.summary.round, 'round-b');
});

test('房主沒有換題時，其他人同步後代為換題', async t => {
  const f = await fixture(t, ({ input, advanceRound }) => { if (input?.type === 'next') advanceRound(); });
  await f.advance(11200);
  assert.deepEqual(f.requests.slice(-2).map(r => r.method), ['GET', 'POST']); assert.equal(f.requests.at(-1).input.type, 'next');
  assert.equal(f.client.summary.round, 'round-b');
});

// The room as it is while a question is being answered: this player has sent, the host has not.
const asking = f => { f.advanceRound(); f.packet.summary.players[1][4] = 'ok'; f.client.apply(f.snapshot()); f.requests.length = 0; };
const settles = f => f.requests.filter(r => r.input?.type === 'force-settle');
test('房主離開頁面時，時間到十秒後由其他人代為揭曉；房主自己在就由房主送出', async t => {
  const reveal = packet => Object.assign(packet.summary, { phase: 'reveal', version: 3, metadata: 3, nextAt: packet.summary.deadline + 21000, deadline: packet.summary.deadline + 21000 });
  const f = await fixture(t, ({ input, packet }) => { if (input?.type === 'force-settle') { assert.equal(input.questionId, 'round-b'); reveal(packet); } });
  asking(f);
  await f.advance(26000 + 10000 + 1000); assert.equal(settles(f).length, 0, 'the host gets the first try');
  await f.advance(300); assert.equal(settles(f).length, 1); assert.equal(f.client.summary.phase, 'reveal');
  assert.equal(f.requests.at(-2).method, 'GET', 'one look first, in case the answer has just arrived');
  assert.equal(f.events.filter(e => e.type === 'error').length, 0);
});

test('自己的答案還在路上時不代為揭曉；別人先揭曉或時間未到都安靜重試', async t => {
  let answer = Response.json({ error: 'grace_active', message: '請等候其他玩家送出' }, { status: 409 });
  const f = await fixture(t, ({ input }) => input?.type === 'force-settle' ? answer.clone() : null);
  f.packet.summary.you = 0; f.advanceRound(); f.client.apply(f.snapshot()); f.requests.length = 0;
  f.client.pending = { gameId: 'game', questionId: 'round-b', points: [] };
  await f.advance(45000); assert.equal(settles(f).length, 0);
  f.client.pending = null; while (!settles(f).length) await f.advance(100);
  await f.advance(4300); assert.equal(settles(f).length, 1, 'backs off'); await f.advance(200); assert.equal(settles(f).length, 2);
  assert.equal(f.events.filter(e => e.type === 'error').length, 0);
});

test('送不出去的答案在時限前再送一次，不直接當成沒作答；仍然失敗也不會連續重送', async t => {
  let down = true;
  const f = await fixture(t, ({ input, packet }) => {
    if (input?.type !== 'submit') return;
    if (down) return Response.json({ error: 'unavailable', message: '服務暫時無法使用' }, { status: 503 });
    packet.summary.players[0][4] = 'ok'; packet.summary.version = 3;
  });
  const sent = () => f.requests.filter(r => r.input?.type === 'submit').length;
  f.packet.summary.you = 0; f.advanceRound(); f.client.apply(f.snapshot()); f.requests.length = 0;
  f.client.pending = { gameId: 'game', questionId: 'round-b', points: [], attempts: 1, answer: { submissionId: 's', status: 'ok', score: 80, elapsed: 1, points: [] } }; f.client.localError = 'upload';
  await f.advance(35900); assert.equal(sent(), 0); await f.advance(200); assert.equal(sent(), 1); assert.equal(settles(f).length, 0);
  await f.advance(4000); assert.equal(sent(), 1, 'backs off'); down = false; await f.advance(1000); assert.equal(sent(), 2); assert.equal(settles(f).length, 0);
});

test('揭曉回應附上大家的筆跡時直接使用，不再另外請求；換題後不沿用', async t => {
  const f = await fixture(t);
  f.client.apply({ ...f.snapshot(), drawings: { round: 'round-a', list: [{ id: 'host', points: '[[1,2]]' }, { id: 'guest', points: '[]' }] } });
  const drawn = await f.client.roundAsset('drawings');
  assert.deepEqual(drawn.map(p => p.points), [[[1, 2]], []]); assert.equal(f.requests.length, 0);
  f.advanceRound(); f.client.apply({ ...f.snapshot(), drawings: { round: 'round-a', list: [] } });
  assert.equal(f.client.roundLoad, null, 'marks of an earlier question are ignored');
});

test('自動換題遇到競爭先同步；暫時失敗退避，不形成零延遲迴圈', async t => {
  let attempts = 0;
  const f = await fixture(t, ({ input, advanceRound }) => {
    if (input?.type !== 'next') return;
    if (++attempts === 1) return Response.json({ error: 'unavailable', message: '暫時無法連線' }, { status: 503 });
    advanceRound();
    return Response.json({ error: 'round_changed', message: '回合已更新' }, { status: 409 });
  });
  f.packet.summary.you = 0; f.client.apply(f.snapshot());
  await f.advance(10000);
  assert.equal(attempts, 1); assert.equal(f.timers.size, 1);
  await f.advance(4499); assert.equal(attempts, 1);
  await f.advance(1);
  assert.equal(attempts, 2); assert.equal(f.client.summary.round, 'round-b');
  assert.equal(f.requests.at(-1).method, 'GET');
  assert.equal(f.events.filter(e => e.type === 'error').length, 1);
});

test('背景暫停；回到前景先同步，離開後不再換題', async t => {
  const f = await fixture(t);
  f.client.setHidden(true);
  assert.equal(f.timers.size, 0);
  await f.advance(20000);
  assert.equal(f.requests.length, 0);
  f.advanceRound();
  f.client.setHidden(false);
  await new Promise(setImmediate);
  assert.deepEqual(f.requests.map(r => r.method), ['GET']);
  assert.equal(f.client.summary.round, 'round-b');
  assert.equal(f.timers.size, 1);
  f.client.close();
  await f.advance(60000);
  assert.equal(f.requests.length, 1); assert.equal(f.timers.size, 0);
});

test('舊局沒有 nextAt 時不自動換題；非房主返回大廳只做一次 GET', async t => {
  const f = await fixture(t);
  delete f.packet.summary.nextAt;
  f.client.apply(f.snapshot());
  await f.advance(15000);
  assert.ok(f.requests.every(r => r.method === 'GET'));
  Object.assign(f.packet.summary, { phase: 'results', round: null, deadline: null, version: 2, metadata: 2 });
  f.client.apply(f.snapshot());
  assert.equal(f.timers.size, 0);
  const before = f.requests.length;
  await f.client.send(JSON.stringify({ type: 'replay' }));
  assert.equal(f.requests.length, before + 1); assert.equal(f.requests.at(-1).method, 'GET');
  assert.equal(f.client.summary.phase, 'results'); assert.equal(f.timers.size, 0);
  assert.equal(f.events.at(-1).type, 'info');
  Object.assign(f.packet.summary, { phase: 'lobby', game: null, version: 3, metadata: 3, plan: 2 });
  await f.client.send(JSON.stringify({ type: 'replay' }));
  assert.equal(f.requests.length, before + 2); assert.equal(f.requests.at(-1).method, 'GET');
  assert.equal(f.client.summary.phase, 'lobby'); assert.equal(f.client.final, false); assert.equal(f.timers.size, 1);
});

test('發布切換後停止輪詢、清除待送答案，只通知移除一次', async t => {
  const f = await fixture(t, () => Response.json({ error: 'version_mismatch', message: '請重新整理' }, { status: 409 }));
  const removed = [];
  f.client.storage.removeItem = key => removed.push(key);
  f.client.pending = { answer: {} };
  await f.advance(30000);
  assert.equal(f.requests.length, 1);
  assert.deepEqual(removed, ['circle-pending:ABCD23']);
  assert.equal(f.client.pending, null);
  assert.equal(f.client.readyState, 3);
  assert.equal(f.timers.size, 0);
  assert.deepEqual(f.events.filter(e => e.type !== 'state'), [{ type: 'removed', code: 'version_mismatch', message: '請重新整理' }]);
});

test('交卷時換版不進入重新上傳迴圈', async t => {
  const f = await fixture(t, () => Response.json({ error: 'room_closed', message: '請重新開房' }, { status: 410 }));
  f.client.pending = { answer: { status: 'ok' } };
  await f.client.upload();
  await f.advance(30000);
  assert.deepEqual(f.requests.map(r => r.input.type), ['submit']);
  assert.equal(f.client.pending, null);
  assert.equal(f.events.at(-1).type, 'removed');
  assert.equal(f.timers.size, 0);
});

test('中斷連線顯示中文提示，離線交卷重送沿用相同識別，保留待送答案', async t => {
  const f = await fixture(t, () => { throw new TypeError('Failed to fetch'); });
  await f.advance(4500);
  assert.equal(f.events.at(-1).message, '暫時無法連線，請檢查網路後重試');
  f.client.pending = { answer: { status: 'ok', submissionId: 'answer' } };
  const upload = f.client.upload();
  await new Promise(setImmediate);
  await f.advance(1000);
  await upload;
  const attempts = f.requests.filter(r => r.input?.type === 'submit');
  assert.equal(attempts.length, 2);
  assert.deepEqual(attempts[0].input, attempts[1].input);
  assert.equal(f.client.pending.answer.submissionId, 'answer');
  assert.equal(f.client.localError, 'upload');
  assert.equal(f.events.filter(e => e.type === 'error').length, 1);
});

// Puts the fixture into a lobby where nothing happens, and returns how long the page waits before each of its looks.
async function lobby(t, { seat = 1, ready = false } = {}) {
  const f = await fixture(t);
  const seats = [[0, 0, 1, 0, null], [1, ready ? 1 : 0, 1, 0, null]];
  Object.assign(f.packet.summary, {
    phase: 'lobby', game: null, round: null, start: null, deadline: null, nextAt: null, version: 2, metadata: 2, you: seat, players: seats
  });
  f.client.apply(f.snapshot());
  const waits = async count => {
    const seen = [];
    for (let i = 0; i < count; i++) {
      const [timer] = f.timers.values(), wait = timer.at - Date.now();
      seen.push(wait);
      await f.advance(wait);
    }
    return seen;
  };
  const next = () => [...f.timers.values()][0].at - Date.now();
  return { ...f, waits, next };
}
const PACE = [4500, 4500, 4500, 4500, 8000, 8000, 8000, 8000, 8000, 8000, 12000, 12000];

test('大廳沒動靜就越看越慢：還沒準備的人與房主由 4.5 秒放慢到 8、12 秒', async t => {
  const guest = await lobby(t);
  assert.deepEqual(await guest.waits(12), PACE);
  assert.equal(guest.timers.size, 1, 'one timer throughout');
});

test('大廳放慢：房主也適用', async t => {
  const host = await lobby(t, { seat: 0 });
  assert.deepEqual(await host.waits(12), PACE);
});

test('已準備的人不放慢：房主隨時會開始，倒數只有六秒', async t => {
  const guest = await lobby(t, { ready: true });
  assert.deepEqual(await guest.waits(14), Array(14).fill(4500));
});

test('大廳有變動、自己操作或回到前景，立刻恢復 4.5 秒', async t => {
  const f = await lobby(t);
  await f.waits(6);
  assert.equal(f.next(), 8000);
  f.packet.summary.version++;
  await f.advance(8000);
  assert.equal(f.next(), 4500, 'somebody did something');

  await f.waits(11);
  assert.equal(f.next(), 12000);
  await f.client.send(JSON.stringify({ type: 'rename', nickname: '小圈' }));
  assert.equal(f.next(), 4500, 'this player did something, even if the room stayed the same');

  await f.waits(11);
  f.client.setHidden(true);
  assert.equal(f.timers.size, 0, 'a hidden page does not look at all');
  f.client.setHidden(false);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.next(), 4500);
});

test('多人筆跡在計分之前就取到 0.1 公尺：計分、暫存與送出是同一份，也不會因此超出可作答範圍', async t => {
  const scored = [], stored = [];
  const f = await fixture(t);
  f.client.storage = { getItem() { return null; }, removeItem() {}, setItem(key, value) { stored.push(JSON.parse(value).points); } };
  f.client.data.playBounds = [100.04, 200.009, 900.06, 800.08];
  f.client.loadEngine = async () => ({
    async score(region, points) {
      scored.push(structuredClone(points));
      return { result: { status: 'valid', score: 88 } };
    }
  });
  f.advanceRound();
  f.client.apply(f.snapshot());
  await f.advance(7000);
  const drawn = [[123.456789, 654.321987], [100.04, 200.009], [900.06, 800.08], [300.06, 400.049]];
  const untouched = structuredClone(drawn);
  f.client.freeze(drawn);
  for (let i = 0; i < 20; i++) await Promise.resolve();

  const expected = [[123.5, 654.3], [100.04, 200.009], [900.06, 800.08], [300.1, 400]];
  const [sent] = f.requests.filter(request => request.input?.type === 'submit');
  assert.deepEqual(scored, [expected]);
  assert.deepEqual(sent.input.answer.points, expected);
  for (const points of stored) assert.deepEqual(points, expected);
  assert.deepEqual(drawn, untouched, 'the circle on the map is not redrawn');
  const [left, bottom, right, top] = f.client.data.playBounds;
  assert.ok(expected.every(([x, y]) => x >= left && x <= right && y >= bottom && y <= top));
});
