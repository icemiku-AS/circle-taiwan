import test from 'node:test';
import assert from 'node:assert/strict';
import { stampVerdict, stampGrid, shareText, stampDate, stampTilt, islandPath } from '../public/passport.js';
import { reedSolomon, formatBits, versionBits, qrMatrix, qrPath } from '../public/qr.js';

test('郵戳判定：景點依命中與分數分級，行政區依吻合度分級', () => {
  const hit = score => ({ status: 'valid', score, landmark: { hit: true } });
  assert.deepEqual(stampVerdict(hit(100), 'landmark'), { tier: 'perfect', label: '神準' });
  assert.equal(stampVerdict(hit(75), 'landmark').label, '精準');
  assert.equal(stampVerdict(hit(10), 'landmark').label, '命中');
  assert.equal(stampVerdict({ status: 'valid', score: 0, landmark: { hit: false } }, 'landmark').label, '未中');
  assert.equal(stampVerdict({ status: 'valid', score: 0, landmark: { hit: null } }, 'landmark').label, '無效');
  assert.equal(stampVerdict({ status: 'skipped', score: 0 }, 'landmark').tier, 'skip');
  assert.equal(stampVerdict({ status: 'ok', score: 42 }, 'landmark').label, '命中', 'Without detail a positive score is a hit');
  assert.equal(stampVerdict({ status: 'ok', score: 0 }, 'landmark').label, '未中');
  assert.equal(stampVerdict({ status: 'ok', score: 92.4 }).label, '神準');
  assert.equal(stampVerdict({ status: 'ok', score: 80 }).label, '精準');
  assert.equal(stampVerdict({ status: 'ok', score: 50 }).label, '到此一遊');
  assert.equal(stampVerdict({ status: 'ok', score: 12 }).label, '擦身而過');
  assert.equal(stampVerdict({ status: 'ok', score: 0 }).label, '未中');
  assert.equal(stampVerdict({ status: 'forced_missing', score: 0 }).label, '未作答');
  assert.equal(stampVerdict({ status: 'calculation_failed', score: null }).tier, 'void');
  assert.equal(stampVerdict({ status: 'ok', score: 95, voided: true }).tier, 'void');
  assert.equal(stampVerdict(null).label, '未作答');
});

test('文字成績：一題一格，依序組成標題、格子、摘要與網址', () => {
  const results = [{ status: 'ok', score: 95 }, { status: 'ok', score: 80 }, { status: 'ok', score: 60 }, { status: 'ok', score: 20 }, { status: 'skipped', score: 0 }];
  assert.equal(stampGrid(results, 'county'), '🟩🟨🟧🟥⬜');
  assert.equal(shareText({ heading: '圈出台灣｜縣市挑戰', results, challenge: 'county', summary: '平均吻合度 51.00%', url: 'https://circle.hiyaowl.com/' }),
    '圈出台灣｜縣市挑戰\n🟩🟨🟧🟥⬜\n平均吻合度 51.00%\nhttps://circle.hiyaowl.com/');
  assert.equal(shareText({ heading: 'A', results: [], summary: '', url: '' }), 'A');
});

test('郵戳細節：日期用本地時間，傾角固定且落在 -12～6 度', () => {
  assert.equal(stampDate(new Date(2026, 11, 1, 0, 30)), '2026.12.01');
  assert.equal(stampTilt('q-1'), stampTilt('q-1'));
  for (const id of ['a', 'b', 'lm-taipei-101', '', '台北']) { const t = stampTilt(id); assert.ok(t >= -12 && t <= 6, `${id}: ${t}`); }
});

test('島嶼輪廓：取最大環、抽點並翻轉 y 軸', () => {
  const big = [[0, 0], [10, 0], [10, 20], [0, 20], [0, 0]], small = [[30, 30], [31, 30], [31, 31]];
  const d = islandPath([[big], [small]], [0, 0, 10, 20], 60, 120, 600, 10);
  assert.match(d, /^M/); assert.match(d, /Z$/);
  assert.equal(d.split('L').length, big.length);
  assert.ok(d.startsWith('M10.0 100.0L50.0 100.0'), d);
  assert.equal(islandPath([[[]]], [0, 0, 1, 1], 10, 10), '');
});

test('QR：Reed–Solomon、格式與版本資訊符合標準範例', () => {
  // HELLO WORLD at 1-M, a widely published worked example.
  assert.deepEqual(reedSolomon([32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17], 10), [196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
  const expected = ['101010000010010', '101000100100101', '101111001111100', '101101101001011', '100010111111001', '100000011001110', '100111110010111', '100101010100000'];
  expected.forEach((bits, mask) => assert.equal(formatBits(mask).toString(2).padStart(15, '0'), bits, `mask ${mask}`));
  assert.equal(versionBits(7).toString(2).padStart(18, '0'), '000111110010010100');
});

test('QR：邀請連結選最小版本，定位圖形與時序圖形正確', () => {
  const m = qrMatrix('https://circle.hiyaowl.com/?room=ABC123');
  assert.equal(m.length, 29, 'A 39-byte link fits version 3 at level M');
  const finder = (x0, y0) => { for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) { const d = Math.max(Math.abs(x - 3), Math.abs(y - 3)); assert.equal(m[y0 + y][x0 + x], d !== 2, `${x0 + x},${y0 + y}`); } };
  finder(0, 0); finder(m.length - 7, 0); finder(0, m.length - 7);
  for (let i = 8; i < m.length - 8; i++) { assert.equal(m[6][i], i % 2 === 0); assert.equal(m[i][6], i % 2 === 0); }
  assert.equal(m[m.length - 8][8], true, 'Dark module');
  assert.equal(qrMatrix('x'.repeat(100)).length, 4 * 6 + 17, '100 bytes need version 6');
  assert.throws(() => qrMatrix('x'.repeat(300)), /過長/);
  assert.match(qrPath([[true, false], [false, true]], 1), /^M1 1h1v1h-1zM2 2h1v1h-1z$/);
});
