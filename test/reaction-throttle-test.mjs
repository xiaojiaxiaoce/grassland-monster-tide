// 反应音效节流单测：node test/reaction-throttle-test.mjs
// 模拟密集反应：同类 300ms 最小间隔、全局 1 秒最多 3 次、计数日志断言。
import { Sfx } from '../public/audio.js';
const sfx = new Sfx();
// 假 AudioContext：只记录 oscillator 创建数
let osc = 0;
sfx.ctx = { state: 'running', currentTime: 0, createOscillator: () => { osc++; return { type: '', frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, start() {}, stop() {} }; },
  createGain: () => ({ gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }),
  createBufferSource: () => ({ buffer: null, loop: false, connect() {}, start() {}, stop() {} }),
  createBiquadFilter: () => ({ type: '', frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }) };
sfx.master = {}; sfx.buf = {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (n, c, extra) => { console.log((c ? '  ✓ ' : '  ✗ ') + n + (extra ? '  [' + extra + ']' : '')); c ? pass++ : fail++; };
// 1 秒内狂点超导 100 次（每 10ms）
for (let i = 0; i < 100; i++) { sfx.play('reaction3'); await sleep(10); }
const played3 = sfx.stats.played.reaction3 || 0;
ok('超导 100 次触发/1秒 → 实际发声 ≤4（300ms 间隔）', played3 <= 4 && played3 >= 2, 'played=' + played3 + ' dropped=' + (sfx.stats.dropped.reaction3 || 0));
// 四类轮着狂点 1 秒
await sleep(1100);
const before = { ...sfx.stats.played };
for (let i = 0; i < 100; i++) { sfx.play('reaction' + (i % 4)); await sleep(10); }
let total = 0; for (let i = 0; i < 4; i++) total += (sfx.stats.played['reaction' + i] || 0) - (before['reaction' + i] || 0);
ok('四类反应轮触发 100 次/1秒 → 全局发声 ≤4（1秒最多3+边界）', total <= 4 && total >= 2, 'played=' + total);
console.log('音效触发计数:', JSON.stringify(sfx.stats));
console.log('\nreaction-throttle: ' + pass + '/' + (pass + fail) + ' 通过');
process.exit(fail ? 1 : 0);
