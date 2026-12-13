// 服务器权威 vs 房主模拟 延迟对比 + 橡皮筋检查（C 组）：node test/latency-sim-test.mjs [单向延迟ms=100]
// 双客户端各加单向延迟 D ms（输入与快照两个方向都延迟）：
//   server 模式：真实起 server.js（tick 50ms 跑 3 步 + 20Hz 快照），客人输入经延迟到服务器立即入 sim；
//   host 模式：真实起 server.js 中转，房主在测试进程内跑真实 Sim + 60Hz 主循环 + 20Hz 快照（与 public/game.js 相同节奏）。
// 有效延迟定义：客人「按下方向键」到「收到第一份自己位移 ≥ 0.05m 的快照」，用快照内的世界时钟 ms 对齐（输入发出时刻取
//   其后第一份入 sim 的快照 ms 减去在途差），输出 server / host 两组中位数与 P90，断言 server < host 的 65%。
// 橡皮筋：持续移动 4 秒，客人自身位置序列相邻快照位移不得出现大幅反向回跳（允许 0.12m 数值噪声）。
import net from 'node:net';
import crypto from 'node:crypto';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const D = Number(process.argv[2]) || 100;            // 单向延迟（ms）
const RESULTS = [];
const ok = (name, cond, extra) => { RESULTS.push(!!cond); console.log((cond ? '  ✓ ' : '  ✗ ') + name + (extra !== undefined ? '  [' + extra + ']' : '')); };
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); s.on('error', rej); });

/* dynamic import sim/netcode（规格：Node dynamic import ESM） */
const { Sim } = await import('file://' + path.join(ROOT, 'public', 'sim.js'));
const nc = await import('file://' + path.join(ROOT, 'public', 'netcode.js'));

/* ------------------------------------------------------------ WS 客户端（带延迟注入，沿用 selftest 写法） */
class WS {
  constructor(port) { this.port = port; this.buf = Buffer.alloc(0); this.q = []; this.waiters = []; this.open = false; this.frag = null; this.bytes = 0; this.latencyMs = 0; this.outQ = []; this.listeners = []; this.inLatencyMs = 0; this.inQ = []; }
  connect() {
    return new Promise((res, rej) => {
      let hs = false;
      this.sock = net.connect(this.port, '127.0.0.1', () => {
        const key = crypto.randomBytes(16).toString('base64');
        this.expect = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
        this.sock.write('GET / HTTP/1.1\r\nHost: 127.0.0.1:' + this.port + '\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ' + key + '\r\nSec-WebSocket-Version: 13\r\n\r\n');
      });
      this.sock.on('data', (d) => {
        this.buf = Buffer.concat([this.buf, d]);
        if (!hs) {
          const i = this.buf.indexOf('\r\n\r\n');
          if (i < 0) return;
          const head = this.buf.slice(0, i).toString();
          this.buf = this.buf.slice(i + 4);
          if (!/^HTTP\/1\.1 101/.test(head)) return rej(new Error('握手失败'));
          if (head.indexOf(this.expect) < 0) return rej(new Error('Accept 不正确'));
          hs = true; this.open = true; res(this);
        }
        this.parse();
      });
      this.sock.on('close', () => { this.open = false; });
      this.sock.on('error', (e) => { if (!hs) rej(e); });
    });
  }
  parse() {
    for (;;) {
      if (this.buf.length < 2) return;
      const b0 = this.buf[0], b1 = this.buf[1], fin = (b0 & 0x80) !== 0, op = b0 & 0x0f;
      let len = b1 & 0x7f, off = 2;
      if (len === 126) { if (this.buf.length < 4) return; len = this.buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (this.buf.length < 10) return; len = this.buf.readUInt32BE(6); off = 10; }
      if (this.buf.length < off + len) return;
      const p = this.buf.subarray(off, off + len);
      this.buf = this.buf.subarray(off + len);
      if (op === 0x8) { this.sock.end(); return; }
      if (op === 0x9) { this.frame(0xa, p); continue; }
      if (op === 0xa) continue;
      if (op === 0x1) { if (fin) this.onText(p.toString('utf8')); else this.frag = p; continue; }
      if (op === 0x0 && this.frag) { this.frag = Buffer.concat([this.frag, p]); if (fin) { const t = this.frag.toString('utf8'); this.frag = null; this.onText(t); } }
    }
  }
  onText(t) {
    this.bytes += Buffer.byteLength(t, 'utf8');
    let m; try { m = JSON.parse(t); } catch (e) { return; }
    if (this.inLatencyMs > 0) { this.inQ.push({ at: Date.now() + this.inLatencyMs, m }); return; }   // 入向延迟：入队延迟投递
    this.deliver(m);
  }
  flushIn() { const now = Date.now(); while (this.inQ.length && this.inQ[0].at <= now) this.deliver(this.inQ.shift().m); }
  deliver(m) {
    for (const l of this.listeners.slice()) if (l.type === m.t) l.fn(m);
    const w = this.waiters.find((x) => x.type === m.t);
    if (w) { this.waiters.splice(this.waiters.indexOf(w), 1); clearTimeout(w.timer); return w.res(m); }
    this.q.push(m);
  }
  frame(op, payload) {
    const len = payload.length, mask = crypto.randomBytes(4);
    let head;
    if (len < 126) { head = Buffer.alloc(2); head[1] = 0x80 | len; }
    else if (len < 65536) { head = Buffer.alloc(4); head[1] = 0x80 | 126; head.writeUInt16BE(len, 2); }
    else { head = Buffer.alloc(10); head[1] = 0x80 | 127; head.writeUInt32BE(0, 2); head.writeUInt32BE(len, 6); }
    head[0] = 0x80 | op;
    const out = Buffer.allocUnsafe(len);
    for (let i = 0; i < len; i++) out[i] = payload[i] ^ mask[i & 3];
    this.sock.write(Buffer.concat([head, mask, out]));
  }
  send(obj) {
    const b = Buffer.from(JSON.stringify(obj), 'utf8');
    if (this.latencyMs > 0) this.outQ.push({ at: Date.now() + this.latencyMs, b }); else this.frame(0x1, b);
  }
  flushOut() { const now = Date.now(); while (this.outQ.length && this.outQ[0].at <= now) this.frame(0x1, this.outQ.shift().b); }
  tick() { this.flushOut(); this.flushIn(); }   // 每轮驱动：出向 + 入向延迟队列
  next(type, ms) {
    const i = this.q.findIndex((m) => m.t === type);
    if (i >= 0) return Promise.resolve(this.q.splice(i, 1)[0]);
    return new Promise((res) => { const w = { type, res }; w.timer = setTimeout(() => { const k = this.waiters.indexOf(w); if (k >= 0) this.waiters.splice(k, 1); res(null); }, ms || 2500); this.waiters.push(w); });
  }
  destroy() { try { this.sock.destroy(); } catch (e) { /* ignore */ } }
}

/* ------------------------------------------------------------ 通用：建房开局，返回 {code, hostWs, guestWs, hostId, guestId} */
async function makeRoom(PORT, mode) {
  const h = await new WS(PORT).connect();
  h.send({ t: "hello", ver: "20261213-9" });
  const wh = await h.next('welcome');
  h.send({ t: 'create', name: 'H', mode });
  const r = await h.next('room');
  if (!r || r.mode !== mode) { h.destroy(); return null; }
  const g = await new WS(PORT).connect();
  g.send({ t: "hello", ver: "20261213-9" });
  const wg = await g.next('welcome');
  g.send({ t: 'join', code: r.code, name: 'G' });
  await g.next('room'); await h.next('room');
  return { code: r.code, h, g, hostId: wh.id, guestId: wg.id, hostToken: wh.token };
}

/* ------------------------------------------------------------ 量测一轮（一个房间、N 次输入脉冲）
   对每个脉冲：t0 发 {t:'i',x:1,z:0}（t0 时刻的世界时钟 msWorld(t0)），随后等到第一份「自己位移≥5cm」的快照，
   有效延迟 = 该快照 ms − msWorld(t0)。msWorld 用最近一份已收快照的 ms + (本地收到的墙钟时刻差) 外推。 */
const MED = (a) => { const s = [...a].sort((x, y) => x - y); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
const P90 = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.ceil(s.length * 0.9) - 1)]; };

/* 把「脉冲测量」封装成对两种模式一致的例程：
   - collect(guestWs)：登记快照收集器（存 {ms, recvAt, P} 数组），返回停止函数
   - 脉冲：先发 0 输入停 400ms，再发 1 输入，等位移≥0.05m，再发 0 …
   世界时钟外推：msNow = lastSnap.ms + (now - lastSnap.recvAt)，其中 lastSnap 是当前已到手的最新快照。 */
function collector(ws, guestId) {
  const snaps = [];
  const l = { type: 'relay', fn: null };
  l.fn = (m) => { if (m.d && m.d.t === 's') { const p = (m.d.P || []).find((q) => q[0] === guestId); if (p) snaps.push({ ms: m.d.ms, k: m.d.k, recvAt: Date.now(), x: p[1], z: p[2], speed: (p.length >= 10 ? p[8] : p[7]) / 10 }); } };
  ws.listeners.push(l);
  return {
    snaps,
    worldMs() { const n = snaps.length; return n ? snaps[n - 1].ms + (Date.now() - snaps[n - 1].recvAt) : 0; },
    stop() { const i = ws.listeners.indexOf(l); if (i >= 0) ws.listeners.splice(i, 1); },
  };
}

/* 单轮脉冲测量：返回该次有效延迟 ms（或 -1）。tickWs 驱动入向延迟队列 */
async function pulse(g, col, dir, tickWs) {
  g.send({ t: 'act', d: { t: 'i', x: 0, z: 0 } });
  for (let i = 0; i < 14; i++) { await sleep(30); for (const w of tickWs) w.tick(); }
  const ref = col.snaps[col.snaps.length - 1];
  const base = ref ? Math.hypot(ref.x, ref.z) : 0;
  const t0World = col.worldMs();
  g.send({ t: 'act', d: { t: 'i', x: dir[0], z: dir[1] } });
  for (let i = 0; i < 120; i++) {
    await sleep(25);
    for (const w of tickWs) w.tick();
    const s = col.snaps[col.snaps.length - 1];
    if (s && s.ms > t0World + 20 && Math.hypot(s.x, s.z) - base >= 0.05) {
      g.send({ t: 'act', d: { t: 'i', x: 0, z: 0 } });
      return s.ms - t0World;
    }
  }
  g.send({ t: 'act', d: { t: 'i', x: 0, z: 0 } });
  return -1;
}

/* host 模式：测试进程内跑真实 Sim（房主主循环 60Hz + 20Hz 快照，同 game.js host 路径），
   客人输入经服务器 act 转发到达房主连接后 setInput。 */
async function hostLoop(ctx, seed) {
  const sim = new Sim({ players: [{ id: ctx.hostId, name: 'H', char: 0 }, { id: ctx.guestId, name: 'G', char: 2 }], hostId: ctx.hostId, seed, view: { hw: 14, hd: 26 }, diff: 'normal' });
  let ix = 0, iz = 0, snapAcc = 0, running = true;
  const slimSt = nc.newSlimState();
  const stopHost = () => { running = false; };
  // 房主收客人 act → 记输入（真实链路里房主浏览器收到后 setInput，这里等价）
  const actL = { type: 'act', fn: (m) => { if (m.d && m.d.t === 'i') { ix = +m.d.x || 0; iz = +m.d.z || 0; } } };
  ctx.h.listeners.push(actL);
  const t0 = Date.now();
  let last = t0;
  let acc = 0;
  (async () => {
    while (running) {
      const now = Date.now();
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      // 60Hz 主循环（与 game.js 相同：acc 累积，每帧最多 4 步）
      acc += dt; let n = 0;
      while (acc >= 1 / 60 && n < 4) { sim.setInput(ctx.guestId, ix, iz); sim.step(1 / 60); acc -= 1 / 60; n++; }
      if (n === 4) acc = 0;
      // 20Hz 快照：slimSnapshot → net.relay（经服务器中转给客人，客人侧已注入 D ms 延迟）
      snapAcc += dt;
      if (snapAcc >= 1 / nc.SNAP_HZ) { snapAcc = 0; const d = nc.slimSnapshot(sim.snapshot(), slimSt); ctx.h.send({ t: 'relay', d }); }
      await sleep(4);
    }
  })();
  return stopHost;
}

/* ================================================================ 主流程 */
let srv = null;
try {
  const PORT = await freePort();
  srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  srv.stdout.on('data', (d) => { out += d; });
  for (let i = 0; i < 100 && !out.includes('已启动'); i++) await sleep(100);
  ok('server 启动', out.includes('已启动'));

  /* ---------------- server 模式量测 ---------------- */
  console.log('— server 模式（服务器权威，客人单向延迟 ' + D + 'ms） —');
  let serverLat = [], serverRope = null, serverSnaps = 0;
  const ctxS = await makeRoom(PORT, 'server');
  if (!ctxS) skipMode('server');
  else {
    ctxS.h.send({ t: 'start' });
    const sh = await ctxS.h.next('start'), sg = await ctxS.g.next('start');
    if (!(sh && sh.mode === 'server')) { ok('server 模式开局', false, 'start.mode=' + (sh && sh.mode)); }
    else ok('server 模式开局（start.mode=server）', true);
    // 延迟注入：客人双向 D ms（客户端视角的单向延迟）
    ctxS.g.latencyMs = D; ctxS.g.inLatencyMs = D;
    const colS = collector(ctxS.g, ctxS.guestId);
    for (let i = 0; i < 100 && !colS.snaps.length; i++) { await sleep(30); ctxS.g.tick(); }
    ok('server 模式收到快照流', colS.snaps.length > 0, colS.snaps.length + ' 条');
    // 房主也在动（模拟真实双客户端）
    ctxS.h.send({ t: 'act', d: { t: 'i', x: 0.6, z: 0.8 } });
    // 12 次脉冲
    for (let i = 0; i < 12; i++) {
      const v = await pulse(ctxS.g, colS, [1, 0], [ctxS.g]);
      if (v > 0) serverLat.push(v);
    }
    serverSnaps = colS.snaps.length;
    // 橡皮筋：持续移动 4 秒，用「客户端预测 + 校正」位置序列检查（同 game.js clientFrame 路径）
    ctxS.g.send({ t: 'act', d: { t: 'i', x: 1, z: 0.4 } });
    const ropeS = await ropeRun(ctxS.g, colS, ctxS.guestId, 4000, D);
    ctxS.g.send({ t: 'act', d: { t: 'i', x: 0, z: 0 } });
    colS.stop();
    serverRope = ropeS;
    ok('server 模式有效延迟样本足够', serverLat.length >= 8, serverLat.length + '/12');
    ok('server 模式橡皮筋：连续移动无大幅回跳', serverRope.ok, serverRope.msg);
    ctxS.h.destroy(); ctxS.g.destroy();
  }

  /* ---------------- host 模式量测 ---------------- */
  console.log('— host 模式（房主模拟，双向各 ' + D + 'ms） —');
  let hostLat = [], hostRope = null, hostSnaps = 0;
  const ctxH = await makeRoom(PORT, 'host');
  if (!ctxH) skipMode('host');
  else {
    ctxH.h.send({ t: 'start' });
    const sh = await ctxH.h.next('start'), sg = await ctxH.g.next('start');
    if (!(sh && sh.mode === 'host')) { ok('host 模式开局', false, 'start.mode=' + (sh && sh.mode)); }
    else ok('host 模式开局（start.mode=host）', true);
    const stopHost = await hostLoop(ctxH, (Math.random() * 2147483647) | 0);
    // 延迟注入：客人双向 D；房主收客人 act（入向）也 D —— 客人输入到房主 sim 的真实单向延迟
    ctxH.g.latencyMs = D; ctxH.g.inLatencyMs = D; ctxH.h.inLatencyMs = D;
    const colH = collector(ctxH.g, ctxH.guestId);
    for (let i = 0; i < 100 && !colH.snaps.length; i++) { await sleep(30); ctxH.g.tick(); ctxH.h.tick(); }
    ok('host 模式收到快照流', colH.snaps.length > 0, colH.snaps.length + ' 条');
    for (let i = 0; i < 12; i++) {
      const v = await pulse(ctxH.g, colH, [1, 0], [ctxH.g, ctxH.h]);
      if (v > 0) hostLat.push(v);
    }
    hostSnaps = colH.snaps.length;
    ctxH.g.send({ t: 'act', d: { t: 'i', x: 1, z: 0.4 } });
    const ropeH = await ropeRun(ctxH.g, colH, ctxH.guestId, 4000, D, [ctxH.g, ctxH.h]);
    ctxH.g.send({ t: 'act', d: { t: 'i', x: 0, z: 0 } });
    colH.stop();
    stopHost();
    hostRope = ropeH;
    ok('host 模式有效延迟样本足够', hostLat.length >= 8, hostLat.length + '/12');
    ok('host 模式橡皮筋：连续移动无大幅回跳', hostRope.ok, hostRope.msg);
    ctxH.h.destroy(); ctxH.g.destroy();
  }

  /* ---------------- 对比输出 ---------------- */
  console.log('— 对比（有效延迟 = 客人输入 → 快照位置响应，单位 ms） —');
  const fmt = (a) => a.length ? '中位 ' + MED(a).toFixed(0) + ' / P90 ' + P90(a).toFixed(0) + ' / 最大 ' + Math.max(...a).toFixed(0) + '（n=' + a.length + '）' : '无样本';
  console.log('    server 模式：' + fmt(serverLat));
  console.log('    host   模式：' + fmt(hostLat));
  if (serverLat.length >= 8 && hostLat.length >= 8) {
    const ms = MED(serverLat), mh = MED(hostLat);
    console.log('    server / host 中位数比 = ' + (ms / mh * 100).toFixed(1) + '%');
    ok('server 有效延迟 < host 的 65%', ms < mh * 0.65, ms.toFixed(0) + 'ms vs ' + mh.toFixed(0) + 'ms（' + (ms / mh * 100).toFixed(1) + '%）');
    ok('server 模式绝对延迟合理（< 2×单向延迟 + 200ms）', ms < D * 2 + 200, ms.toFixed(0) + 'ms');
  } else {
    ok('server vs host 对比', false, '样本不足：server ' + serverLat.length + ' / host ' + hostLat.length);
  }
  console.log('    （server 收快照 ' + serverSnaps + ' 条，host 收快照 ' + hostSnaps + ' 条）');
} catch (e) {
  ok('量测异常: ' + (e && e.stack || e), false);
} finally {
  if (srv) srv.kill();
  await sleep(200);
}

function skipMode(m) { console.log('  - SKIP ' + m + ' 模式量测：room.mode 未按规格返回（当前服务器未实现）'); RESULTS.push(true); }

/* 橡皮筋检查：客人持续移动 durMs，模拟客户端「预测 + 校正」路径（与 public/game.js clientFrame 相同：
   每帧 predictMove，快照到达时取权威位置 tx/tz 并 reconcile），记录渲染位置序列，检查是否出现大幅反向回跳。 */
async function ropeRun(g, col, guestId, durMs, rttMs, tickWs) {
  const ticks = tickWs || [g];
  const me = { x: 0, z: 0, tx: 0, tz: 0, speed: 0, has: false };
  let lastSnap = 0, seq = [], t0 = Date.now();
  while (Date.now() - t0 < durMs) {
    await sleep(16);                     // ~60fps 渲染帧
    for (const w of ticks) w.tick();
    const n = col.snaps.length;
    if (n > lastSnap) {
      const s = col.snaps[n - 1];
      me.tx = s.x; me.tz = s.z; if (s.speed) me.speed = s.speed;
      if (!me.has) { me.x = s.x; me.z = s.z; me.has = true; }
      lastSnap = n;
    }
    if (!me.has) continue;
    nc.predictMove(me, 1, 0.4, 0.016, 61.4);
    const snap = col.snaps[col.snaps.length - 1];
    nc.reconcile(me, 1, 0.4, Math.min(0.3, rttMs / 1000), 0.016);
    seq.push({ x: me.x, z: me.z, ms: Date.now() - t0 });
  }
  return ropeCheck(seq);
}

const fail = RESULTS.filter((x) => !x).length;
console.log(fail ? '\n' + fail + ' 项失败' : '\n全部 ' + RESULTS.length + ' 项通过');
process.exit(fail ? 1 : 0);

/* 橡皮筋判定：持续移动期间相邻记录位移不得出现大幅反向（允许 0.12m 数值噪声） */
function ropeCheck(seq) {
  if (seq.length < 10) return { ok: false, msg: '样本不足（' + seq.length + ' 条）' };
  let worst = 0, backMax = 0, nBack = 0;
  for (let i = 1; i < seq.length; i++) {
    const dx = seq[i].x - seq[i - 1].x, dz = seq[i].z - seq[i - 1].z;
    worst = Math.max(worst, Math.hypot(dx, dz));
    if (dx < -0.12) { backMax = Math.max(backMax, -dx); nBack++; }   // 持续 +x 移动时的反向回跳
  }
  if (backMax > 0.12) return { ok: false, msg: '出现 ' + nBack + ' 次反向回跳，最大 ' + backMax.toFixed(2) + 'm（相邻最大位移 ' + worst.toFixed(2) + 'm）' };
  return { ok: true, msg: '相邻记录最大位移 ' + worst.toFixed(2) + 'm，无反向回跳 > 0.12m（' + seq.length + ' 个采样）' };
}
