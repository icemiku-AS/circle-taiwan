import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { build } from 'esbuild';
import { Log, LogLevel, Miniflare } from 'miniflare';
import { RULES_VERSION } from '../shared/rules.js';
import { createFreeWorker } from '../server/free-rooms.js';

const versions = { dataVersion: 'test-data', rulesVersion: RULES_VERSION, runtimeVersion: 'test-runtime' };
const config = { ...versions, releaseId: 'build-a' };
const headers = { 'X-Circle-Release': config.releaseId };


test('房間 API：等待時可以改名字，只改到自己、大家下次同步就看到；名字沒變不更新，開局後不能改', { timeout: 30000 }, async t => {
  const bundle = await build({ stdin: { contents: `import { createFreeWorker } from './server/free-rooms.js'; export default createFreeWorker(${JSON.stringify(config)});`, resolveDir: process.cwd() }, bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022' });
  const mf = new Miniflare({ script: bundle.outputFiles[0].text, modules: true, compatibilityDate: '2026-05-15', cf: false, port: 0, d1Databases: { DB: 'test-rename' }, log: new Log(LogLevel.ERROR) }); t.after(() => mf.dispose());
  const db = await mf.getD1Database('DB'), schema = await readFile(new URL('../server/free-schema.sql', import.meta.url), 'utf8'); await db.batch(schema.split(';').map(sql => sql.trim()).filter(Boolean).map(sql => db.prepare(sql)));
  const command = async (input, session, expected = 200) => { const response = await mf.dispatchFetch('http://localhost/api/room', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json', ...(session ? { Authorization: `Bearer ${session.token}` } : {}) }, body: JSON.stringify({ requestId: crypto.randomUUID(), code: session?.code, ...input }) }), value = await response.json(); assert.equal(response.status, expected, JSON.stringify(value)); return value; };
  const created = await command({ type: 'create', nickname: '甲', settings: { challenge: 'county', difficulty: 'easy', scope: 'mainland', count: 1, seconds: 20, capacity: 4 }, questions: ['county-a'], versions }), host = created.session;
  const guest = (await command({ type: 'join', code: created.details.code, nickname: '乙', versions })).session, names = value => value.details.players.map(p => p.name);
  const seen = await command({ type: 'poll' }, host); assert.deepEqual(names(seen), ['甲', '乙']);
  // The id of somebody else is ignored: a player can only name themselves.
  const renamed = await command({ type: 'rename', nickname: ' 小圈 ', playerId: host.id }, guest); assert.deepEqual(names(renamed), ['甲', '小圈']);
  const next = await command({ type: 'poll', metadata: seen.summary.metadata }, host); assert.deepEqual(names(next), ['甲', '小圈'], 'the usual poll brings the new name'); assert.equal((await command({ type: 'poll', metadata: next.summary.metadata }, host)).details, undefined, 'and only once');
  assert.deepEqual(names(await command({ type: 'rename', nickname: '房主' }, host)), ['房主', '小圈'], 'the host keeps the room');
  const same = await command({ type: 'rename', nickname: '房主' }, host); assert.equal(same.summary.metadata, next.summary.metadata + 1, 'the same name again changes nothing');
  for (const nickname of ['', '   ', '一二三四五六七八九十一二三四五六七', 'a\nb', 7]) await command({ type: 'rename', nickname }, guest, 400);
  await command({ type: 'rename', nickname: '丙' }, { ...guest, token: 'x'.repeat(72) }, 403);
  for (const session of [host, guest]) { await command({ type: 'loaded', revision: 1, versions }, session); await command({ type: 'ready', revision: 1, ready: true }, session); }
  assert.equal((await command({ type: 'poll' }, host)).summary.players.every(([, ready, loaded]) => ready && loaded), true); await command({ type: 'rename', nickname: '阿乙' }, guest);
  assert.equal((await command({ type: 'poll' }, host)).summary.players.every(([, ready, loaded]) => ready && loaded), true, 'a new name leaves everyone ready');
  await command({ type: 'start', revision: 1 }, host); assert.equal((await command({ type: 'rename', nickname: '丁' }, guest, 409)).error, 'game_started'); assert.deepEqual(names(await command({ type: 'poll' }, host)), ['房主', '阿乙']);
});

test('房間 API：房主改設定或返回大廳時，剛好有人加入、載入好、準備、改名或離開都不受影響；人數上限仍然守得住', { timeout: 30000 }, async t => {
  const mf = new Miniflare({ script: 'export default { fetch() { return new Response(); } }', modules: true, compatibilityDate: '2026-05-15', cf: false, port: 0, d1Databases: { DB: 'test-race' }, log: new Log(LogLevel.ERROR) }); t.after(() => mf.dispose());
  const db = await mf.getD1Database('DB'), schema = await readFile(new URL('../server/free-schema.sql', import.meta.url), 'utf8'); await db.batch(schema.split(';').map(sql => sql.trim()).filter(Boolean).map(sql => db.prepare(sql)));
  // meanwhile runs after the host's command has read the room and right before it writes: the moment the other request arrives.
  let meanwhile = null, armed = false; const worker = createFreeWorker(config), env = { DB: { prepare(sql) { if (sql.startsWith('UPDATE rooms SET settings=?')) armed = true; return db.prepare(sql); }, async batch(list) { if (armed) { armed = false; const act = meanwhile; meanwhile = null; await act?.(); } return db.batch(list); } } };
  const command = async (input, session, expected = 200) => { const response = await worker.fetch(new Request('http://localhost/api/room', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json', ...(session ? { Authorization: `Bearer ${session.token}` } : {}) }, body: JSON.stringify({ requestId: crypto.randomUUID(), code: session?.code, ...input }) }), env, { waitUntil() {} }), value = await response.json(); assert.equal(response.status, expected, JSON.stringify(value)); return value; };
  const settings = { challenge: 'county', difficulty: 'easy', scope: 'mainland', count: 1, seconds: 20, capacity: 4 }, questions = ['county-a'], created = await command({ type: 'create', nickname: '甲', settings, questions, versions }), host = created.session, join = nickname => command({ type: 'join', code: created.details.code, nickname, versions }).then(value => value.session);
  const guest = await join('乙'); let third, plan = 1; const change = (more, expected) => command({ type: 'settings', revision: plan, settings: { ...settings, ...more }, questions, versions }, host, expected);
  for (const act of [() => command({ type: 'loaded', revision: plan, versions }, guest), async () => { third = await join('丙'); }, () => command({ type: 'rename', nickname: '小丙' }, third), () => command({ type: 'leave' }, third)]) { meanwhile = act; const value = await change({ seconds: plan % 2 ? 30 : 45 }); assert.equal(value.summary.plan, ++plan, 'the change goes through'); assert.equal(meanwhile, null, 'something did happen in between'); }
  // Somebody takes the last seat while the host is lowering the limit: then the limit has to give way.
  meanwhile = async () => { third = await join('丁'); }; assert.equal((await change({ capacity: 2 }, 409)).error, 'state_changed'); assert.equal((await command({ type: 'poll' }, host)).details.settings.capacity, 4);
  // Two changes from the same page state: the second one is told to look again.
  meanwhile = () => change({ seconds: 60 }); assert.equal((await change({ seconds: 10 }, 409)).error, 'state_changed'); plan++;
  for (const session of [host, guest, third]) { await command({ type: 'loaded', revision: plan, versions }, session); await command({ type: 'ready', revision: plan, ready: true }, session); }
  const started = await command({ type: 'start', revision: plan }, host), game = started.summary.game; await db.prepare("UPDATE rooms SET phase='results' WHERE code=?").bind(created.details.code).run();
  meanwhile = () => command({ type: 'leave' }, third); const replay = { type: 'replay', gameId: game, settings, questions, versions }, back = await command(replay, host);
  assert.equal(back.summary.phase, 'lobby', 'the host gets back although somebody just left'); assert.deepEqual(back.details.players.map(p => p.name), ['甲', '乙']); assert.equal((await command(replay, host, 409)).error, 'round_changed', 'a game is only left once');
});

test('房間 API：新版積分、固定開局人數、缺件、作廢與舊局版本', { timeout: 30000 }, async t => {
  const bundle = await build({ stdin: { contents: `import { createFreeWorker } from './server/free-rooms.js'; export default createFreeWorker(${JSON.stringify(config)});`, resolveDir: process.cwd() }, bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022' });
  const mf = new Miniflare({ script: bundle.outputFiles[0].text, modules: true, compatibilityDate: '2026-05-15', cf: false, port: 0, d1Databases: { DB: 'test-rooms' }, log: new Log(LogLevel.ERROR) });
  t.after(() => mf.dispose());
  const db = await mf.getD1Database('DB');
  const schema = await readFile(new URL('../server/free-schema.sql', import.meta.url), 'utf8');
  await db.batch(schema.split(';').map(sql => sql.trim()).filter(Boolean).map(sql => db.prepare(sql)));
  const settings = { challenge: 'county', difficulty: 'easy', scope: 'mainland', count: 3, seconds: 20, capacity: 8 };
  async function command(input, session, expectedStatus = 200) {
    const response = await mf.dispatchFetch('http://localhost/api/room', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json', ...(session ? { Authorization: `Bearer ${session.token}` } : {}) },
      body: JSON.stringify({ requestId: crypto.randomUUID(), code: session?.code, ...input }) });
    const value = await response.json();
    assert.equal(response.status, expectedStatus, JSON.stringify(value));
    return value;
  }
  const plan = { type: 'create', nickname: 'A', settings, questions: ['county-a', 'county-b', 'county-c'], versions };
  for (const field of Object.keys(versions)) {
    const outdated = await command({ ...plan, versions: { ...versions, [field]: 'old' } }, null, 409);
    assert.equal(outdated.error, 'version_mismatch');
  }
  const created = await command(plan), players = [created.session];
  assert.equal(created.details.settings.pool, 'popular'); assert.equal(created.details.settings.speedBonus, false);
  for (const nickname of ['B', 'C', 'D']) players.push((await command({ type: 'join', code: created.details.code, nickname, versions })).session);
  for (const session of players) {
    await command({ type: 'loaded', revision: 1, versions }, session);
    await command({ type: 'ready', revision: 1, ready: true }, session);
  }
  await db.prepare('UPDATE rooms SET versions=? WHERE id=?').bind(JSON.stringify(versions), created.summary.room).run();
  assert.equal((await command({ type: 'start', revision: 1 }, players[0], 410)).error, 'room_closed');
  await db.prepare('UPDATE rooms SET versions=? WHERE id=?').bind(JSON.stringify(config), created.summary.room).run();
  let state = await command({ type: 'start', revision: 1 }, players[0]);
  const roomId = state.summary.room;
  async function allowAnswers() { await db.prepare('UPDATE rooms SET start_at=? WHERE id=?').bind(Date.now() - 1000, roomId).run(); }
  async function submit(index, score, status = 'ok') {
    state = await command({ type: 'submit', gameId: state.summary.game, questionId: state.summary.round,
      answer: { submissionId: crypto.randomUUID(), status, score, elapsed: (index + 1) * 1000, points: status === 'ok' ? [[0, 0], [1, 0], [0, 1]] : [] } }, players[index]);
  }
  async function forceSettle() {
    await db.prepare('UPDATE rooms SET deadline=? WHERE id=?').bind(Date.now() - 11000, roomId).run();
    state = await command({ type: 'force-settle', gameId: state.summary.game, questionId: state.summary.round }, players[0]);
  }
  async function next() { state = await command({ type: 'next', gameId: state.summary.game, questionId: state.summary.round }, players[0]); }
  await allowAnswers();
  for (const [index, score] of [95, 95, 92, 0].entries()) await submit(index, score, index === 3 ? 'invalid' : 'ok');
  assert.equal(state.summary.phase, 'reveal');
  assert.deepEqual(state.details.roundStandings.map(p => [p.points, p.rank]), [[10, 1], [10, 1], [5, 3], [0, 4]]);
  const firstPoints = state.details.cumulativeStandings.map(p => [p.id, p.points]);
  await command({ type: 'leave' }, players[3]);
  state = await command({ type: 'resume' }, players[0]);
  assert.equal(state.details.players.length, 4);
  assert.deepEqual(state.details.cumulativeStandings.map(p => [p.id, p.points]), firstPoints);
  await next(); await allowAnswers();
  await submit(0, 100); await submit(1, null, 'calculation_failed'); await submit(2, 92); await forceSettle();
  assert.ok(state.details.roundStandings.every(p => p.points === 0 && p.rank === null));
  assert.deepEqual(state.details.cumulativeStandings.map(p => [p.id, p.points]), firstPoints);
  await next(); await allowAnswers();
  await submit(0, 5); await submit(1, 5); await submit(2, 0, 'unanswered'); await forceSettle();
  assert.ok(state.details.roundStandings.every(p => p.points === 0));
  await next();
  assert.equal(state.summary.phase, 'results');
  assert.deepEqual(state.details.cumulativeStandings.map(p => [p.points, p.rank, p.validRounds]), [[10, 1, 2], [10, 1, 2], [5, 3, 2], [0, 4, 2]]);
  for (const p of state.details.cumulativeStandings) assert.equal(p.points, p.perQuestion.reduce((sum, q) => sum + q.points, 0));
  await db.prepare('UPDATE rooms SET versions=? WHERE id=?').bind(JSON.stringify({ ...config, releaseId: 'previous' }), roomId).run();
  assert.equal((await command({ type: 'resume' }, players[0], 410)).error, 'room_closed');
  for (const input of [
    { pool: 'unknown' }, { pool: 'classic' }, { scope: 'town' },
    { scope: 'county', county: '63000', pool: 'trip' },
    { scope: 'county', county: '' }, { scope: 'county', county: 63000 }
  ]) {
    await command({ ...plan, settings: { ...settings, challenge: 'landmark', ...input } }, null, 400);
  }
  for (const difficulty of ['easy', 'hard']) await t.test(`景點 ${difficulty}：範圍／題庫設定、既有收件、回執、揭曉、結算與重開`, async () => {
    const config = { ...settings, challenge: 'landmark', difficulty, count: 1, capacity: 2,
      scope: difficulty === 'easy' ? 'county' : 'mainland', county: difficulty === 'easy' ? '63000' : '', pool: difficulty === 'easy' ? 'popular' : 'trip' };
    const host = await command({ ...plan, settings: config, questions: ['lm-taipei-101'] });
    assert.equal(host.details.settings.pool, config.pool); assert.equal(host.details.settings.scope, config.scope);
    assert.equal(host.details.settings.county, config.county);
    const guest = await command({ type: 'join', code: host.details.code, nickname: '景點 B', versions });
    for (const session of [host.session, guest.session]) {
      await command({ type: 'loaded', revision: 1, versions }, session);
      await command({ type: 'ready', revision: 1, ready: true }, session);
    }
    let current = await command({ type: 'start', revision: 1 }, host.session);
    await db.prepare('UPDATE rooms SET start_at=? WHERE id=?').bind(Date.now() - 1000, current.summary.room).run();
    const submit = { type: 'submit', gameId: current.summary.game, questionId: current.summary.round,
      answer: { submissionId: crypto.randomUUID(), status: 'ok', score: 10, elapsed: 1000, points: [[0, 0], [1, 0], [0, 1]] } };
    await command({ ...submit, answer: { ...submit.answer, score: 101 } }, host.session, 400);
    const first = await command(submit, host.session), repeated = await command(submit, host.session);
    assert.deepEqual(repeated.receipt, first.receipt);
    // API accepts the client's score; it does not look up POIs or recompute these coordinates.
    current = await command({ ...submit, answer: { ...submit.answer, submissionId: crypto.randomUUID(), score: 0 } }, guest.session);
    assert.equal(current.summary.phase, 'reveal');
    assert.deepEqual(current.details.roundStandings.map(p => [p.score, p.points]), [[10, 1], [0, 0]]);
    const drawings = await mf.dispatchFetch(`http://localhost/api/round?code=${host.details.code}&game=${current.summary.game}&question=${current.summary.round}`,
      { headers: { ...headers, Authorization: `Bearer ${host.session.token}` } });
    assert.equal(drawings.status, 200); assert.equal((await drawings.json()).drawings.length, 2);
    current = await command({ type: 'next', gameId: current.summary.game, questionId: current.summary.round }, host.session);
    assert.equal(current.summary.phase, 'results');
    assert.deepEqual(current.details.cumulativeStandings.map(p => p.points), [1, 0]);
    current = await command({ type: 'replay', gameId: current.summary.game, settings: config, questions: ['lm-taipei-101'], versions }, host.session);
    assert.equal(current.summary.phase, 'lobby'); assert.equal(current.details.settings.difficulty, difficulty);
    assert.equal(current.details.settings.pool, config.pool); assert.equal(current.details.settings.county, config.county);
  });
});

test('房間自動換題：共用期限、原子推進、舊局與身分限制', { timeout: 30000 }, async t => {
  const bundle = await build({ stdin: { contents: `import { createFreeWorker } from './server/free-rooms.js'; export default { fetch(request, env, ctx) { const at = Number(request.headers.get('X-Test-Now')); return createFreeWorker({ ...${JSON.stringify(config)}, now: () => at }).fetch(request, env, ctx); } };`, resolveDir: process.cwd() }, bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022' });
  const mf = new Miniflare({ script: bundle.outputFiles[0].text, modules: true, compatibilityDate: '2026-05-15', cf: false, port: 0, d1Databases: { DB: 'test-auto-next' }, log: new Log(LogLevel.ERROR) });
  t.after(() => mf.dispose());
  const db = await mf.getD1Database('DB');
  const schema = await readFile(new URL('../server/free-schema.sql', import.meta.url), 'utf8');
  await db.batch(schema.split(';').map(sql => sql.trim()).filter(Boolean).map(sql => db.prepare(sql)));
  let at = 1800000000000;
  const settings = { challenge: 'county', difficulty: 'easy', scope: 'mainland', count: 3, seconds: 20, capacity: 3 };
  const plan = { settings, questions: ['a', 'b', 'c'], versions };
  async function request(input, session, expected = 200) {
    const response = await mf.dispatchFetch('http://localhost/api/room', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json', 'X-Test-Now': String(at), ...(session ? { Authorization: `Bearer ${session.token}` } : {}) },
      body: JSON.stringify({ requestId: crypto.randomUUID(), code: session?.code, ...input }) });
    const value = await response.json();
    if (expected !== null) assert.equal(response.status, expected, JSON.stringify(value));
    return { status: response.status, ...value };
  }
  async function poll(session) {
    const response = await mf.dispatchFetch(`http://localhost/api/room?code=${session.code}`, { headers: { ...headers, Authorization: `Bearer ${session.token}`, 'X-Test-Now': String(at) } });
    assert.equal(response.status, 200);
    return response.json();
  }
  async function start() {
    const created = await request({ type: 'create', nickname: 'A', ...plan }), players = [created.session];
    for (const nickname of ['B', 'C']) players.push((await request({ type: 'join', code: created.details.code, nickname, versions })).session);
    for (const session of players) {
      await request({ type: 'loaded', revision: 1, versions }, session);
      await request({ type: 'ready', revision: 1, ready: true }, session);
    }
    const state = await request({ type: 'start', revision: 1 }, players[0]);
    at = state.summary.start;
    return { state, players };
  }
  const next = state => ({ type: 'next', gameId: state.summary.game, questionId: state.summary.round });
  const submit = (state, status = 'ok') => ({ type: 'submit', gameId: state.summary.game, questionId: state.summary.round,
    answer: { submissionId: crypto.randomUUID(), status, score: status === 'ok' ? 80 : null, elapsed: 1000, points: [[0, 0], [1, 0], [0, 1]] } });
  // The marks of a question that is over are still in the table, but no request brings them back.
  async function assertMarksHidden(state, over, players) {
    for (const player of players) {
      const view = await poll(player);
      assert.equal(view.drawings, undefined);
      assert.ok(view.details.rounds.some(round => round.id === over.questionId), 'its scores are still there');
      assert.equal(JSON.stringify(view).includes('[[0,0],[1,0],[0,1]]'), false, 'but no marks');
      const query = new URLSearchParams({ code: player.code, game: over.gameId, question: over.questionId });
      const response = await mf.dispatchFetch(`http://localhost/api/round?${query}`, {
        headers: { ...headers, Authorization: `Bearer ${player.token}`, 'X-Test-Now': String(at) }
      });
      assert.equal(response.status, 409);
      assert.equal((await response.json()).error, 'round_changed');
    }
  }
  async function reveal(state, players) {
    for (const player of players) state = await request(submit(state), player);
    return state;
  }

  await t.test('最後收件與強制結算寫入十秒期限；回執／輪詢不重設，作廢及最後一題皆能推進', async () => {
    let { state, players } = await start();
    const answerDeadline = state.summary.deadline;
    state = await request(submit(state), players[0]);
    state = await request(submit(state), players[1]);
    assert.equal(state.summary.nextAt, null); assert.equal(state.summary.deadline, answerDeadline);
    at += 1000;
    const lastAnswer = submit(state);
    assert.equal(state.drawings, undefined, 'nobody sees a mark before the reveal'); assert.equal((await poll(players[1])).drawings, undefined);
    state = await request(lastAnswer, players[2]);
    const revealed = state.summary;
    for (const packet of [state, await poll(players[0])]) { assert.equal(packet.drawings.round, revealed.round); assert.deepEqual(packet.drawings.list.map(a => JSON.parse(a.points)), Array(3).fill([[0, 0], [1, 0], [0, 1]])); }
    assert.equal(revealed.phase, 'reveal'); assert.equal(revealed.nextAt, at + 10000); assert.equal(revealed.deadline, revealed.nextAt);
    at += 3000;
    const repeated = await request(lastAnswer, players[2]), observed = await poll(players[0]);
    assert.deepEqual(repeated.receipt, state.receipt);
    for (const response of [repeated, observed]) {
      assert.equal(response.summary.nextAt, revealed.nextAt);
      assert.equal(response.summary.expires, revealed.expires);
      assert.equal(response.summary.version, revealed.version);
    }
    at = revealed.nextAt - 1;
    assert.equal((await request(next(state), players[1], 409)).error, 'reveal_active');
    const previous = next(state);
    state = await request({ ...previous, type: 'force-next' }, players[0]);
    assert.equal(state.summary.index, 1); assert.equal(state.summary.nextAt, null);
    assert.equal(state.summary.start, at + 6000); assert.equal(state.summary.deadline, at + 26000);
    assert.equal((await request(previous, players[1], 409)).error, 'round_changed');
    await assertMarksHidden(state, previous, players);
    at = state.summary.start;
    state = await request(submit(state, 'calculation_failed'), players[0]);
    state = await request(submit(state), players[1]);
    at = state.summary.deadline + 10000;
    state = await request({ ...next(state), type: 'force-settle' }, players[0]);
    assert.equal(state.summary.nextAt, at + 10000);
    assert.equal(state.details.rounds.at(-1).voided, true);
    assert.ok(state.details.roundStandings.every(p => p.points === 0));
    at = state.summary.nextAt;
    state = await request(next(state), players[1]);
    assert.equal(state.summary.index, 2);
    at = state.summary.deadline + 10000;
    state = await request({ ...next(state), type: 'force-settle' }, players[0]);
    assert.equal(state.summary.nextAt, at + 10000);
    at = state.summary.nextAt;
    const ended = next(state);
    state = await request(ended, players[2]);
    await assertMarksHidden(state, ended, players);
    assert.equal(state.summary.phase, 'results'); assert.equal(state.summary.nextAt, null); assert.equal(state.summary.deadline, null);
    state = await request({ type: 'replay', gameId: state.summary.game, ...plan }, players[0]);
    assert.equal(state.summary.phase, 'lobby'); assert.equal(state.summary.nextAt, null); assert.equal(state.summary.deadline, null);
  });

  await t.test('有人沒送出：時間到十秒後誰都能揭曉，同時到達只算一次；缺的人記為未交卷', async () => {
    let { state, players } = await start(); const settle = { ...next(state), type: 'force-settle' };
    await request(submit(state), players[1]); state = await request(submit(state), players[2]); assert.equal(state.summary.phase, 'playing');
    at = state.summary.deadline + 9999; assert.equal((await request(settle, players[1], 409)).error, 'grace_active');
    at++; const version = state.summary.version, both = await Promise.all([request(settle, players[1]), request(settle, players[2])]);
    for (const value of both) { assert.equal(value.summary.phase, 'reveal'); assert.equal(value.summary.version, version + 1); assert.equal(value.summary.nextAt, at + 10000); }
    state = await poll(players[0]); assert.deepEqual(players.map(p => state.details.rounds[0].results[p.id].status), ['forced_missing', 'ok', 'ok']);
    assert.equal((await request(submit(state), players[0], 409)).error, 'round_closed', 'too late');
    at = state.summary.nextAt; state = await request(next(state), players[1]); assert.equal(state.summary.index, 1);
  });

  await t.test('按了離開的人不再等：最後一位送出就揭曉，剩下的人都送出後才離開也立刻揭曉', async () => {
    let { state, players } = await start();
    await request({ type: 'leave' }, players[2]); await request(submit(state), players[0]);
    assert.equal((await poll(players[0])).summary.phase, 'playing');
    state = await request(submit(state), players[1]); assert.equal(state.summary.phase, 'reveal', 'the last one still here');
    assert.equal(state.details.rounds[0].results[players[2].id].status, 'forced_missing');
    const other = await start(); await request(submit(other.state), other.players[0]); await request(submit(other.state), other.players[1]);
    assert.equal((await poll(other.players[0])).summary.phase, 'playing'); await request({ type: 'leave' }, other.players[2]);
    state = await poll(other.players[0]); assert.equal(state.summary.phase, 'reveal'); assert.equal(state.summary.nextAt, at + 10000); assert.equal(state.details.rounds[0].results[other.players[2].id].status, 'forced_missing');
    at += 1000; await request({ type: 'leave' }, other.players[1]); assert.equal((await poll(other.players[0])).summary.nextAt, at + 9000, 'leaving during a reveal does not restart it');
  });

  await t.test('房主手動與多人自動同時到達只前進一次', async () => {
    let { state, players } = await start();
    state = await reveal(state, players);
    const previous = state.summary, input = next(state);
    at = previous.nextAt;
    const responses = await Promise.all(players.map((player, index) => request({ ...input, type: index ? 'next' : 'force-next' }, player, null)));
    assert.equal(responses.filter(r => r.status === 200).length, 1);
    assert.ok(responses.filter(r => r.status !== 200).every(r => r.status === 409 && r.error === 'round_changed'));
    state = await poll(players[0]);
    assert.equal(state.summary.index, 1); assert.equal(state.summary.version, previous.version + 1);
    assert.equal((await request(input, players[0], 409)).error, 'round_changed');
  });

  await t.test('離場、非本局成員與過期房間不可自動推進', async () => {
    let { state, players } = await start();
    state = await reveal(state, players);
    const input = next(state);
    at = state.summary.nextAt;
    await request({ type: 'leave' }, players[1]);
    assert.equal((await request(input, players[1], 403)).error, 'identity_lost');
    await db.prepare('UPDATE room_players SET in_game=0 WHERE room_id=? AND id=?').bind(state.summary.room, players[2].id).run();
    assert.equal((await request(input, players[2], 403)).error, 'identity_lost');
    assert.equal((await poll(players[0])).summary.phase, 'reveal');
    at = state.summary.expires;
    assert.equal((await request(input, players[0], 410)).error, 'room_closed');
  });

  await t.test('已揭曉的舊房不能再換題或讀取筆跡', async () => {
    let { state, players } = await start();
    state = await reveal(state, players);
    await db.prepare('UPDATE rooms SET versions=? WHERE id=?').bind(JSON.stringify(versions), state.summary.room).run();
    assert.equal((await request(next(state), players[0], 410)).error, 'room_closed');
    const response = await mf.dispatchFetch(`http://localhost/api/round?code=${players[0].code}&game=${state.summary.game}&question=${state.summary.round}`,
      { headers: { ...headers, Authorization: `Bearer ${players[0].token}`, 'X-Test-Now': String(at) } });
    assert.equal(response.status, 410);
    assert.equal((await response.json()).error, 'room_closed');
  });
});

test('舊分頁與未帶發布識別的請求一律在 D1 之前停止', async () => {
  assert.throws(() => createFreeWorker(), /configuration/);
  const worker = createFreeWorker(config);
  for (const release of [null, 'build-b']) {
    const headers = release ? { 'X-Circle-Release': release } : {};
    for (const action of ['create', 'join', 'resume', 'poll', 'submit', 'replay', 'leave', 'GET', 'round']) {
      const url = 'https://example.test/api/' + (action === 'round' ? 'round' : 'room');
      const options = ['GET', 'round'].includes(action) ? { headers } : {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: action, requestId: crypto.randomUUID(), versions })
      };
      const response = await worker.fetch(new Request(url, options), {});
      assert.equal(response.status, release ? 409 : 410, action);
      const error = await response.json();
      assert.equal(error.error, release ? 'version_mismatch' : 'room_closed');
      assert.match(error.message, /重新整理/);
    }
  }
});

test('同庫換版、房號碰撞、併發滿房與重連查詢次數', async t => {
  const mf = new Miniflare({ script: 'export default { fetch() { return new Response() } }', modules: true,
    compatibilityDate: '2026-05-15', cf: false, port: 0, d1Databases: { DB: 'test-limit' }, log: new Log(LogLevel.ERROR) });
  t.after(() => mf.dispose());
  const db = await mf.getD1Database('DB');
  const schema = await readFile(new URL('../server/free-schema.sql', import.meta.url), 'utf8');
  await db.batch(schema.split(';').map(sql => sql.trim()).filter(Boolean).map(sql => db.prepare(sql)));
  const sql = [];
  const DB = {
    prepare(text) { sql.push(text); return db.prepare(text); },
    batch(statements) { return db.batch(statements); }
  };
  const plan = { type: 'create', nickname: 'A', questions: ['a'], versions,
    settings: { challenge: 'county', difficulty: 'easy', scope: 'mainland', count: 1, seconds: 20, capacity: 2 } };
  const worker = createFreeWorker(config);
  async function post(input, session, expected = 200, app = worker, release = config.releaseId) {
    const response = await app.fetch(new Request('https://example.test/api/room', { method: 'POST',
      headers: { 'X-Circle-Release': release, 'Content-Type': 'application/json', ...(session && { Authorization: `Bearer ${session.token}` }) },
      body: JSON.stringify({ requestId: crypto.randomUUID(), code: session?.code, ...input }) }), { DB });
    const value = await response.json();
    if (expected) assert.equal(response.status, expected, value.error);
    return value;
  }
  const previous = createFreeWorker({ ...config, releaseId: 'previous' });
  const old = await post(plan, null, 200, previous, 'previous');
  assert.equal((await post({ type: 'resume' }, old.session, 410)).error, 'room_closed');
  assert.equal((await post({ type: 'join', code: old.session.code, nickname: 'B', versions }, null, 410)).error, 'room_closed');

  const create = { ...plan, requestId: crypto.randomUUID() };
  const first = await post(create);
  for (const type of ['resume', 'poll']) {
    sql.length = 0;
    const result = await post({ type }, first.session);
    assert.equal(sql.length, 3);
    assert.deepEqual(result.details, first.details);
    assert.equal((await post({ type }, { ...first.session, token: 'invalid' }, 403)).error, 'identity_lost');
  }
  // Force exactly one collision, then let the generator draw a free code.
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  t.mock.method(crypto, 'getRandomValues', bytes => {
    bytes.set([...first.session.code].map(c => alphabet.indexOf(c)));
    return bytes;
  }, { times: 1 });
  sql.length = 0;
  const second = await post(plan);
  assert.notEqual(second.session.code, first.session.code);
  assert.equal(sql.filter(text => text.startsWith('INSERT OR IGNORE INTO rooms(')).length, 2);
  // Fill to 63 current rooms, leaving one slot for two simultaneous hosts.
  for (let n = 2; n < 63; n++) await post(plan);
  const last = await Promise.all([post(plan, null, 0), post(plan, null, 0)]);
  assert.equal(last.filter(v => v.session).length, 1);
  assert.equal(last.filter(v => v.error === 'rooms_full').length, 1);
  sql.length = 0;
  assert.equal((await post(plan, null, 503)).error, 'rooms_full');
  assert.equal(sql.filter(text => text.startsWith('INSERT OR IGNORE INTO rooms(')).length, 1);
  assert.deepEqual((await post(create)).session, first.session);
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM rooms WHERE versions=?').bind(JSON.stringify(config)).first('n'), 64);
  await post({ type: 'leave' }, second.session);
  assert.ok((await post(plan)).session);
});

// A room server in this process over a local D1, counting what each request costs there.
async function countedRoom(t, name) {
  const mf = new Miniflare({
    script: 'export default { fetch() { return new Response(); } }', modules: true, compatibilityDate: '2026-05-15',
    cf: false, port: 0, d1Databases: { DB: name }, log: new Log(LogLevel.ERROR)
  });
  t.after(() => mf.dispose());
  const db = await mf.getD1Database('DB');
  const schema = await readFile(new URL('../server/free-schema.sql', import.meta.url), 'utf8');
  await db.batch(schema.split(';').map(sql => sql.trim()).filter(Boolean).map(sql => db.prepare(sql)));

  const cost = { trips: 0, written: 0 };
  const clock = { at: 1800000000000 };
  const tally = results => {
    cost.trips++;
    for (const result of results) cost.written += result.meta.rows_written;
  };
  const counted = statement => ({
    statement,
    bind: (...values) => counted(statement.bind(...values)),
    async run() {
      const result = await statement.run();
      tally([result]);
      return result;
    },
    async first() {
      const result = await statement.all();
      tally([result]);
      return result.results[0] ?? null;
    }
  });
  const env = {
    DB: {
      prepare: sql => counted(db.prepare(sql)),
      async batch(list) {
        const results = await db.batch(list.map(item => item.statement));
        tally(results);
        return results;
      }
    }
  };
  const worker = createFreeWorker({ ...config, now: () => clock.at });
  async function ask(input, session, expected = 200) {
    Object.assign(cost, { trips: 0, written: 0 });
    const response = await worker.fetch(new Request('https://example.test/api/room', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json', ...(session ? { Authorization: `Bearer ${session.token}` } : {}) },
      body: JSON.stringify({ requestId: crypto.randomUUID(), code: session?.code, ...input })
    }), env, {});
    const value = await response.json();
    assert.equal(response.status, expected, JSON.stringify(value));
    return value;
  }
  // Opens a room, fills it and starts the game; the clock stands at the first question.
  async function play(people, questions) {
    const settings = { challenge: 'county', difficulty: 'easy', scope: 'mainland', count: 5, seconds: 20, capacity: people };
    const created = await ask({ type: 'create', nickname: '一二三四五六七八九十一二三四五六', settings, questions, versions });
    const players = [created.session];
    while (players.length < people) {
      const joined = await ask({ type: 'join', code: created.session.code, nickname: `旅伴${players.length}`, versions });
      players.push(joined.session);
    }
    for (const player of players) {
      await ask({ type: 'loaded', revision: 1, versions }, player);
      await ask({ type: 'ready', revision: 1, ready: true }, player);
    }
    const state = await ask({ type: 'start', revision: 1 }, players[0]);
    clock.at = state.summary.start;
    return { state, players };
  }
  return { ask, play, cost, clock, db };
}
const answerTo = ({ summary }, status = 'ok') => ({
  type: 'submit', gameId: summary.game, questionId: summary.round,
  answer: { submissionId: crypto.randomUUID(), status, score: status === 'ok' ? 80 : null, elapsed: 1000, points: [[0, 0], [1, 0], [0, 1]] }
});

test('省 D1：交卷三趟、寫三列，不展延房間期限；換題只寫房間，不碰已收下的答案', { timeout: 30000 }, async t => {
  const { ask, play, cost, clock, db } = await countedRoom(t, 'test-cost');
  const { state: started, players } = await play(3, ['a', 'b']);
  let state = started;
  for (const [index, player] of players.entries()) {
    clock.at += 1000;
    state = await ask(answerTo(state), player);
    assert.equal(cost.trips, 3, 'look, write, look again');
    assert.equal(cost.written, 3, 'the answer, its key and the room');
    assert.equal(state.summary.expires, started.summary.expires, 'only a new question extends the room');
    assert.equal(state.summary.phase, index < 2 ? 'playing' : 'reveal');
  }
  const before = state.summary;
  state = await ask({ type: 'next', gameId: before.game, questionId: before.round }, players[0]);
  assert.equal(cost.written, 2, 'the room and the index of its time limit');
  assert.equal(state.summary.expires, clock.at + 30 * 60 * 1000);
  const { count } = await db.prepare('SELECT COUNT(points) AS count FROM room_answers WHERE round_id=?').bind(before.round).first();
  assert.equal(count, 3);
});

test('交卷的回覆弄丟時重送：同一題、下一題開始後都拿回原本的回執；換一份答案或太晚都不收', { timeout: 30000 }, async t => {
  const { ask, play, clock } = await countedRoom(t, 'test-receipt');
  const { state: started, players: [host, guest] } = await play(2, ['a', 'b']);
  const first = answerTo(started);
  const { receipt } = await ask(first, host);
  assert.equal(receipt.submission_id, first.answer.submissionId);
  assert.deepEqual((await ask(first, host)).receipt, receipt);
  assert.equal((await ask(answerTo(started), host, 409)).error, 'answer_locked');

  let state = await ask(answerTo(started), guest);
  state = await ask({ type: 'next', gameId: state.summary.game, questionId: state.summary.round }, host);
  assert.equal(state.summary.index, 1);
  assert.deepEqual((await ask(first, host)).receipt, receipt, 'also after the room has moved on');

  clock.at = state.summary.start;
  await ask(answerTo(state), host);
  clock.at = state.summary.deadline + 10000;
  await ask({ type: 'force-settle', gameId: state.summary.game, questionId: state.summary.round }, host);
  assert.equal((await ask(answerTo(state), guest, 409)).error, 'round_closed');
});

test('輪詢摘要：八人滿房、每個狀態都最長時仍在 1 KiB 內', { timeout: 30000 }, async t => {
  const { ask, play, db } = await countedRoom(t, 'test-summary');
  const { state: started, players } = await play(8, ['a', 'b', 'c', 'd', 'e']);
  let state = started;
  for (const player of players) state = await ask(answerTo(state, 'calculation_failed'), player);
  await db.prepare('UPDATE rooms SET version=999999,metadata_version=999999,plan_version=999999').run();
  const { summary } = await ask({ type: 'poll' }, players[7]);
  assert.equal(summary.phase, 'reveal');
  assert.equal(summary.players.length, 8);
  const bytes = new TextEncoder().encode(JSON.stringify(summary)).byteLength;
  assert.ok(bytes <= 1024, `${bytes} bytes`);
});
