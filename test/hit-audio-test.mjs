// 分层打击音验收：元素音色齐全、命中族节流、距离衰减、触发计数
import { Sfx } from '../public/audio.js';
const sfx = new Sfx();
let osc = 0, gains = [];
sfx.ctx = { state: 'running', currentTime: 0,
  createOscillator: () => { osc++; return { type: '', frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, start() {}, stop() {} }; },
  createGain: () => { const g = { gain: { v: 0, setValueAtTime(x) { this.v = x; gains.push(x); }, exponentialRampToValueAtTime() {} }, connect() {} }; return g; },
  createBufferSource: () => ({ buffer: null, loop: false, connect() {}, start() {}, stop() {} }),
  createBiquadFilter: () => ({ type: '', frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }) };
sfx.master = {}; sfx.buf = {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (n, c, extra) => { console.log((c ? '  ✓ ' : '  ✗ ') + n + (extra ? '  [' + extra + ']' : '')); c ? pass++ : fail++; };
await sleep(150);
// 6 元素命中+暴击+破空+击杀各触发一次
for (let i = 0; i < 6; i++) { sfx.play('hit' + i, 3); await sleep(80); }
for (let i = 0; i < 6; i++) { sfx.play('crit' + i, 3); await sleep(130); }
sfx.play('slash'); await sleep(120); sfx.play('kill', 5);
const names = [...Array(6).keys()].flatMap((i) => ['hit' + i, 'crit' + i]).concat(['slash', 'kill']);
ok('14 种打击音色全部发声', names.every((n) => (sfx.stats.played[n] || 0) >= 1), names.map((n) => n + ':' + (sfx.stats.played[n] || 0)).join(' '));
// 密集命中 1 秒 100 次 → 命中族上限
await sleep(1100);
const before = { ...sfx.stats.played };
for (let i = 0; i < 100; i++) { sfx.play('hit' + (i % 6), 4); await sleep(10); }
let total = 0; for (let i = 0; i < 6; i++) total += (sfx.stats.played['hit' + i] || 0) - (before['hit' + i] || 0);
ok('密集命中 100 次/1秒 → 发声 ≤17（族上限16+边界）', total <= 17 && total >= 8, 'played=' + total);
// 距离衰减：近处 vs 远处增益峰值
await sleep(1100); gains = []; sfx.play('crit0', 1); const near = Math.max(...gains);
await sleep(200); gains = []; sfx.play('crit0', 30); const far = Math.max(...gains);
ok('距离衰减 30米 < 近处 40%', far < near * 0.4, 'near=' + near.toFixed(3) + ' far=' + far.toFixed(3));
console.log('触发计数:', JSON.stringify(sfx.stats.played));
console.log('\nhit-audio: ' + pass + '/' + (pass + fail) + ' 通过');
process.exit(fail ? 1 : 0);
