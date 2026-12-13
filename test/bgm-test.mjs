// 背景音乐回归测试：mock AudioContext + 手动推进 mock setInterval，验证 public/audio.js 的排程行为。
//   node test/bgm-test.mjs
import { pathToFileURL } from 'node:url';

const url =pathToFileURL(new URL('../public/audio.js', import.meta.url).pathname).href + '?t=' + Date.now();
const { Sfx } = await import(url);

// ───────── mock ─────────
const realSetInterval = globalThis.setInterval, realClearInterval = globalThis.clearInterval;
let clock = 1e6;          // 模拟墙钟（ms），mock setInterval / performance.now 共用
let timers = new Map();   // id → { at, every, fn }
let nextId = 1;
globalThis.performance = { now: () => clock };   // 音效节流也走模拟时钟
globalThis.setInterval = (fn, ms) => { const id = nextId++; timers.set(id, { at: clock + ms, every: ms, fn }); return id; };
globalThis.clearInterval = (id) => { timers.delete(id); };
const tick = (ms) => {    // 推进墙钟并触发到期的定时器
  const end = clock + ms;
  for (;;) {
    let pick = null;
    for (const [id, t] of timers) if (t.at <= end && (!pick || t.at < pick[1].at)) pick = [id, t];
    if (!pick) break;
    clock = Math.max(clock, pick[1].at); pick[1].fn(); pick[1].at += pick[1].every;
  }
  clock = end;
};

let nodes = 0;
let started = [];        // 已 start 的声部：{ kind, type, f, t }
function makeParam(v) {
  return {
    value: v,
    setValueAtTime(x) { this.value = x; return this; },
    linearRampToValueAtTime(x) { this.value = x; return this; },
    exponentialRampToValueAtTime(x) { this.value = x; return this; },
  };
}
class MockCtx {
  constructor() { this.state = 'running'; this.sampleRate = 44100; this.currentTime = 0; this.destination = { kind: 'dest' }; }
  resume() { this.state = 'running'; return Promise.resolve(); }
  suspend() { this.state = 'suspended'; return Promise.resolve(); }
  createGain() { nodes++; const g = { kind: 'gain', gain: makeParam(1), dest: null, connect(d) { this.dest = d; return d; } }; return g; }
  createOscillator() { nodes++; return { kind: 'osc', type: 'sine', frequency: makeParam(440), start(t) { started.push({ kind: 'osc', type: this.type, f: this.frequency.value, t: t || 0 }); }, stop() {}, connect(d) { this.dest = d; return d; } }; }
  createBiquadFilter() { nodes++; return { kind: 'filter', type: 'lowpass', frequency: makeParam(1000), connect(d) { this.dest = d; return d; } }; }
  createBufferSource() { nodes++; return { kind: 'noise', buffer: null, loop: false, start(t) { started.push({ kind: 'noise', type: 'noise', f: 0, t: t || 0 }); }, stop() {}, connect(d) { this.dest = d; return d; } }; }
  createDynamicsCompressor() { nodes++; return { kind: 'comp', connect(d) { this.dest = d; return d; } }; }
  createBuffer(ch, len) { const d = new Float32Array(len); return { getChannelData: () => d }; }
}

// 推进一段音乐时间：墙钟走 ms → 定时器跑 → 音频时钟同步前进
const run = (sfx, ms) => {
  const c = sfx.ctx, step = 10;
  for (let t = 0; t < ms; t += step) { c.currentTime += step / 1000; tick(step); }
};

let failed = 0;
const ok = (name, cond, extra) => { if (!cond) failed++; console.log((cond ? '  ✓ ' : '  ✗ ') + name + (extra !== undefined ? '  [' + extra + ']' : '')); };

// ───────── 1. 无 AudioContext / mock 时不抛错 ─────────
console.log('1) 无 AudioContext 不抛错');
{
  let s;
  let threw = null;
  try {
    globalThis.window = {};                       // 没有 AudioContext
    s = new Sfx();
    s.setScene('battle', { intensity: 0.8 }); s.setMusicVol(0.5); s.setMusicOn(true);
    s.unlock(); s.play('pickup0'); s.play('reaction'); s.suspend(); s.resume(); s.play('nope');
    ok('无 ctx 时记录了场景/强度/音量状态', s.mWant === 'battle' && s.mWantInt === 0.8 && s.musicVol === 0.5 && s.musicOn === true);
    s.setScene('off'); s.setMusicOn(false);
  } catch (e) { threw = e; }
  ok('无 ctx 调用全部 API 不抛错', !threw, threw && threw.message);
  ok('无 ctx 时不启动调度器', s._mTimer == null && s.ctx === null);
  ok('无 ctx 时 off / 关闭音乐后仍不启动', s.mWant === 'off' && s.musicOn === false && s._mTimer == null);
  ok('setScene 非法值被忽略', (() => { const before = s.mWant; s.setScene('nope'); return s.mWant === before; })());
  delete globalThis.window;
}

// ───────── 2. unlock 前记状态，unlock 后启动 ─────────
console.log('2) unlock 前记状态 → unlock 后启动');
let sfx;
{
  globalThis.window = { AudioContext: MockCtx };
  sfx = new Sfx();
  const before = timers.size;
  sfx.setScene('menu'); sfx.setMusicOn(true); sfx.setMusicVol(0.35);
  ok('unlock 前不排定时器', timers.size === before && sfx._mTimer == null);
  ok('默认值：音乐开 / 0.35', sfx.musicOn === true && sfx.musicVol === 0.35);
  sfx.unlock();
  ok('unlock 后启动且仅一个调度器', timers.size === before + 1 && sfx._mTimer != null);
  ok('musicGain 接 compressor（不经 master）', sfx.music.dest === sfx.comp && sfx.master.dest === sfx.comp && sfx.comp.dest === sfx.ctx.destination);
}

// ───────── 3. 四场景都排音符 ─────────
console.log('3) 四场景都排音符');
const perScene = {};
for (const sc of ['menu', 'battle', 'boss', 'over']) {
  sfx.setScene(sc, { intensity: 0.6 });
  run(sfx, 4000);                       // 跨过小节边界，让新场景生效
  const n0 = nodes;
  run(sfx, 4000);
  perScene[sc] = nodes - n0;
  ok(sc + ' 排出了音符', perScene[sc] > 20 && sfx.mScene === sc, perScene[sc] + ' 节点');
}
ok('小节边界切场景：当前场景已切换', sfx.mScene === 'over');
ok('四场景调度器始终只有一份', timers.size === 1, timers.size);

// ───────── 4. battle intensity 1 比 0 密 ─────────
console.log('4) battle 强度分层');
const dens = {};
for (const I of [0, 1]) {
  sfx.setScene('battle', { intensity: I });
  run(sfx, 2600);                       // 跨过小节边界，让新强度层生效
  ok('intensity ' + I + ' 在小节边界生效', sfx.mInt === I, sfx.mInt);
  const n0 = nodes;
  run(sfx, 8000);
  dens[I] = nodes - n0;
}
ok('intensity 1 排的音符比 0 多', dens[1] > dens[0] * 1.5, '0→' + dens[0] + ' / 1→' + dens[1]);

// ───────── 5. setMusicOn(false) 停排；开关互不影响 ─────────
console.log('5) 开关与音量');
{
  sfx.setMusicOn(false);
  ok('setMusicOn(false) 停掉调度器', timers.size === 0 && sfx._mTimer == null);
  ok('musicGain 归零', sfx.music.gain.value === 0);
  const n0 = nodes;
  run(sfx, 1000);
  ok('关音乐后不再排音符', nodes === n0);
  sfx.setOn(false);
  ok('音效开关不影响音乐音量', sfx.music.gain.value === 0 && sfx.master.gain.value === 0);
  sfx.setMusicOn(true);
  ok('重新打开后恢复调度', timers.size === 1 && sfx.music.gain.value > 0, sfx.music.gain.value.toFixed(3));
  const n1 = nodes; run(sfx, 1000);
  ok('重新打开后继续排音符', nodes > n1);
  sfx.setMusicVol(1); const hi = sfx.music.gain.value;
  sfx.setOn(true); sfx.setVol(0.1);
  ok('音效音量不影响音乐音量', hi === sfx.music.gain.value && hi === 0.6 && sfx.master.gain.value === 0.1, hi.toFixed(3));
  sfx.setMusicVol(0.35);
  ok('setMusicVol 夹到 0..1', (() => { sfx.setMusicVol(9); const a = sfx.music.gain.value; sfx.setMusicVol(-3); const b = sfx.music.gain.value; sfx.setMusicVol(0.35); return a === 0.6 && b === 0; })());
}

// ───────── 6. suspend 停调度 / resume 恢复 ─────────
console.log('6) suspend / resume');
{
  sfx.suspend();
  ok('suspend 停调度', timers.size === 0 && sfx.mSuspended === true);
  const n0 = nodes; run(sfx, 500);
  ok('suspend 期间不排音符', nodes === n0);
  sfx.resume();
  ok('resume 恢复调度', timers.size === 1 && sfx.mSuspended === false);
  const n1 = nodes; run(sfx, 500);
  ok('resume 后继续排音符', nodes > n1);
}

// ───────── 7. pickup / reaction 可播 ─────────
console.log('7) pickup0..6 / reaction');
{
  sfx.setOn(true);
  const names = ['pickup0', 'pickup1', 'pickup2', 'pickup3', 'pickup4', 'pickup5', 'pickup6', 'reaction'];
  const per = {};
  let threw = null;
  for (const n of names) {
    started = [];
    try { sfx.last = {}; sfx.play(n); } catch (e) { threw = e; }
    per[n] = started.slice();
  }
  const osc = (n) => per[n].filter((x) => x.kind === 'osc');
  ok('全部可播且不抛错', !threw && names.every((n) => osc(n).length >= 2), threw && threw.message);
  ok('各 pickup 起音音高互不相同', new Set(names.slice(0, 7).map((n) => osc(n)[0].f)).size === 7, names.slice(0, 7).map((n) => osc(n)[0].f).join(','));
  ok('pickup2 炸弹：低频轰（最低音 < 200Hz + 噪声）', Math.min(...osc('pickup2').map((x) => x.f)) < 200 && per.pickup2.some((x) => x.kind === 'noise'), osc('pickup2').map((x) => x.f).join(','));
  ok('pickup4 星星：上行闪亮（≥5 音且逐个升高）', osc('pickup4').length >= 5 && osc('pickup4').every((x, i, a) => i === 0 || x.f > a[i - 1].f), osc('pickup4').map((x) => x.f).join('<'));
  ok('reaction 为双音', osc('reaction').length === 2 && osc('reaction')[0].f !== osc('reaction')[1].f, osc('reaction').map((x) => x.f).join(','));
  started = []; sfx.last = {}; sfx.play('pickup0'); const first = started.length; sfx.play('pickup0');
  ok('同名音效有最小间隔节流', first === 3 && started.length === first, first + ' → ' + started.length);
}

// ───────── 8. 掉帧不补排、off 停排 ─────────
console.log('8) 健壮性');
{
  sfx.setScene('boss', { intensity: 0.9 }); run(sfx, 300);
  const n0 = nodes; sfx.ctx.currentTime += 5; tick(30);       // 音频时钟猛跳 5 秒（模拟卡顿）
  const burst = nodes - n0;
  ok('卡顿后只排未来 0.12s 内的音符', burst <= 40, burst + ' 节点');
  sfx.setScene('off');
  ok('setScene("off") 停排', timers.size === 0 && sfx._mTimer == null);
  sfx.setScene('menu'); run(sfx, 300);
  ok('off 后再开仍只有一个调度器', timers.size === 1);
  sfx.setScene('nope');
  ok('非法场景被忽略', sfx.mWant === 'menu');
}

globalThis.setInterval = realSetInterval; globalThis.clearInterval = realClearInterval;
console.log(failed ? 'FAIL  ' + failed + ' 项未通过' : 'PASS  全部通过');
process.exit(failed ? 1 : 0);
