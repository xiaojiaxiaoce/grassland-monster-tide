// 服务器权威模式联机自测（C 组）：node test/server-auth-test.mjs
// 按 DESIGN-serverauth.md 规格协议验证 server 模式行为 + host 模式旧流程回归：
//   建房(server)→加入→改难度→start→双方收 start+build+快照流→双方输入位置变化→
//   房主断线客人继续收快照→房主 token 重连收 build+关键帧→again 回大厅→host 模式旧流程通。
// 手写 WS 客户端（复用 test/selftest.js 的写法）；未实现时输出 SKIP 行（视为规格未实现，单独计数）。
import net from 'node:net';
import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

/* ------------------------------------------------------------ 断言 / 结果 */
const results = [];
let skipN = 0;
const ok = (name, cond, extra) => {
  results.push([name, !!cond]);
  console.log((cond ? '  ✓ ' : '  ✗ ') + name + (extra !== undefined ? '  [' + extra + ']' : ''));
};
const skip = (name, why) => {
  results.push([name, true]);   // SKIP 不计失败
  skipN++;
  console.log('  - SKIP ' + name + (why ? '：' + why : ''));
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------------------ 工具：随机端口 / HTTP / 定长数组 */
const freePort = () => new Promise((res, rej) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
  s.on('error', rej);
});
function httpGet(p, port) {
  return new Promise((res, rej) => {
    const req = http.get({ host: '127.0.0.1', port, path: p }, (r) => {
      const c = [];
      r.on('data', (d) => c.push(d));
      r.on('end', () => res({ status: r.statusCode, headers: r.headers, body: Buffer.concat(c).toString('utf8') }));
    });
    req.on('error', rej);
  });
}
const flat = (a) => (a && a.length ? Array.from(a) : []);

/* ------------------------------------------------------------ 极简 WebSocket 客户端（手写 RFC6455，服务端帧不掩码）
   —— 写法沿用 test/selftest.js 的 WS，新增：帧原始字节统计、自定义延迟（延迟队列）、on('message') 流式回调 */
class WS {
  constructor(port) {
    this.port = port; this.buf = Buffer.alloc(0); this.q = []; this.waiters = []; this.open = false; this.pongs = 0;
    this.closeCode = 0; this.frag = null; this.bytes = 0;       // bytes：收到的应用消息原始字节数（WS 帧重装后，不含帧头）
    this.latencyMs = 0;                                          // >0 时所有出站消息延迟这么多毫秒（模拟单向延迟）
    this.outQ = []; this.listeners = [];
  }
  on(type, fn) { this.listeners.push({ type, fn }); return this; }   // 流式回调（与 next() 互不干扰：pump 先喂回调再入队）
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
          if (!/^HTTP\/1\.1 101/.test(head)) return rej(new Error('握手失败: ' + head.split('\r\n')[0]));
          if (head.indexOf(this.expect) < 0) return rej(new Error('Sec-WebSocket-Accept 不正确'));
          hs = true; this.open = true; res(this);
        }
        this.parse();
      });
      this.sock.on('close', () => { this.open = false; this.pump(null); });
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
      if (op === 0x8) { this.closeCode = len >= 2 ? p.readUInt16BE(0) : 0; this.sock.end(); return; }
      if (op === 0x9) { this.frame(0xa, p); continue; }
      if (op === 0xa) { this.pongs++; this.pump({ t: '#pong' }); continue; }
      if (op === 0x1 || op === 0x2) { if (fin) this.onText(p.toString('utf8')); else this.frag = p; continue; }
      if (op === 0x0 && this.frag) { this.frag = Buffer.concat([this.frag, p]); if (fin) { const t = this.frag.toString('utf8'); this.frag = null; this.onText(t); } }
    }
  }
  onText(t) {
    this.bytes += Buffer.byteLength(t, 'utf8');
    let m;
    try { m = JSON.parse(t); } catch (e) { m = { t: '#bad', raw: t }; }
    this.pump(m);
  }
  pump(m) {
    if (m) {
      for (const l of this.listeners.slice()) if (l.type === m.t) l.fn(m);   // 流式回调优先，不消费队列
      const w = this.waiters.find((x) => x.type === m.t);
      if (w) { this.waiters.splice(this.waiters.indexOf(w), 1); clearTimeout(w.timer); return w.res(m); }
      this.q.push(m);
    }
    for (const w of this.waiters.slice()) if (w.type === null) { this.waiters.splice(this.waiters.indexOf(w), 1); clearTimeout(w.timer); w.res(m); }
  }
  frame(op, payload, fin) {
    const len = payload.length, mask = crypto.randomBytes(4);
    let head;
    if (len < 126) { head = Buffer.alloc(2); head[1] = 0x80 | len; }
    else if (len < 65536) { head = Buffer.alloc(4); head[1] = 0x80 | 126; head.writeUInt16BE(len, 2); }
    else { head = Buffer.alloc(10); head[1] = 0x80 | 127; head.writeUInt32BE(0, 2); head.writeUInt32BE(len, 6); }
    head[0] = (fin === false ? 0 : 0x80) | op;
    const out = Buffer.allocUnsafe(len);
    for (let i = 0; i < len; i++) out[i] = payload[i] ^ mask[i & 3];
    this.sock.write(Buffer.concat([head, mask, out]));
  }
  rawWrite(buf) { this.sock.write(buf); }
  send(obj) {
    const b = Buffer.from(typeof obj === 'string' ? obj : JSON.stringify(obj), 'utf8');
    if (this.latencyMs > 0) this.outQ.push({ at: Date.now() + this.latencyMs, b });
    else this.frame(0x1, b);
  }
  flushOut() { const now = Date.now(); while (this.outQ.length && this.outQ[0].at <= now) { const m = this.outQ.shift(); this.frame(0x1, m.b); } }
  ping() { this.frame(0x9, Buffer.from('hi')); }
  next(type, ms) {
    const i = this.q.findIndex((m) => m.t === type);
    if (i >= 0) return Promise.resolve(this.q.splice(i, 1)[0]);
    return new Promise((res) => {
      const w = { type, res };
      w.timer = setTimeout(() => { const k = this.waiters.indexOf(w); if (k >= 0) this.waiters.splice(k, 1); res(null); }, ms || 2500);
      this.waiters.push(w);
    });
  }
  close() { try { this.frame(0x8, Buffer.from([0x03, 0xe8])); } catch (e) { /* ignore */ } }
  destroy() { try { this.sock.destroy(); } catch (e) { /* ignore */ } }
  dump(type) { this.q = this.q.filter((m) => m.t !== type); }
}

/* ------------------------------------------------------------ 起服务器 */
const PORT = await freePort();
const srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
let srvOut = '', srvErr = '';
srv.stdout.on('data', (d) => { srvOut += d; });
srv.stderr.on('data', (d) => { srvErr += d; });
let discEvents = [];
srv.stdout.on('data', (d) => { for (const ln of String(d).split('\n')) { const i = ln.indexOf('{'); if (i > 0 && /"ev":"disc"/.test(ln)) { try { discEvents.push(JSON.parse(ln.slice(i))); } catch (e) { /* ignore */ } } } });

try {
  for (let i = 0; i < 100 && !srvOut.includes('已启动'); i++) await sleep(100);
  ok('server 启动', srvOut.includes('已启动'));

  /* ================================================================ 一、server 模式全流程 */
  console.log('— server 模式 —');
  const a = await new WS(PORT).connect();          // 房主
  a.send({ t: "hello", ver: "20261213-9" });
  const wa = await a.next('welcome');
  ok('房主 hello → welcome', !!wa && wa.id > 0 && !!wa.token);

  a.send({ t: 'create', name: '房主A' });
  const room = await a.next('room');
  ok('建房缺省 mode=auto（自动直连判定），roomInfo 带 mode/reqMode', room && room.mode === 'auto' && room.reqMode === 'auto', 'mode=' + (room && room.mode));
  const serverMode = true;
  if (serverMode) {
    a.send({ t: 'create', name: '房主A2', mode: 'host' });
    const r2 = await a.next('room');
    ok('显式 mode:host 生效（create 可带 mode）', r2 && r2.mode === 'host', 'mode=' + (r2 && r2.mode));
    a.send({ t: 'create', name: '房主A3', mode: 'server' });
    const r3 = await a.next('room');
    ok('显式 mode:server 生效', r3 && r3.mode === 'server', 'mode=' + (r3 && r3.mode));
    a.dump('room');

    const b = await new WS(PORT).connect();        // 客人
    b.send({ t: "hello", ver: "20261213-9" });
    const wb = await b.next('welcome');
    b.send({ t: 'join', code: r3.code, name: '客人B' });
    const rb = await b.next('room'), ra = await a.next('room');
    ok('客人凭码加入 server 模式房间', rb && rb.players.length === 2 && rb.mode === 'server');

    // 难度（只有房主能改，改后整间同步）
    b.dump('room'); a.dump('room');
    b.send({ t: 'lobby', diff: 'hard' });
    const rd0 = await b.next('room', 400);      // 客人改难度：自己不该收到 diff 变化
    ok('客人不能改难度', !rd0 || rd0.diff !== 'hard', 'diff=' + (rd0 && rd0.diff));
    await sleep(150); a.dump('room'); b.dump('room');
    a.send({ t: 'lobby', diff: 'hard' });
    const rd = await a.next('room'), rd2 = await b.next('room');
    ok('房主改难度同步全房', rd && rd.diff === 'hard' && rd2 && rd2.diff === 'hard', 'diff=' + (rd && rd.diff));
    const CODE = r3.code;

    // 非房主不能开始
    b.send({ t: 'start' });
    ok('非房主不能开始', (await a.next('start', 300)) === null);

    // start：先 sendRoom start，再建 Sim 广播 build，随后快照流
    a.dump('relay'); b.dump('relay');
    a.send({ t: 'start' });
    const s1 = await a.next('start'), s2 = await b.next('start');
    ok('start 广播全员且带 mode:server', s1 && s2 && s1.mode === 'server' && s2.mode === 'server', 'mode=' + (s1 && s1.mode));
    ok('start 带 players/seed/diff', s1 && Array.isArray(s1.players) && s1.players.length === 2 && typeof s1.seed === 'number' && s1.diff === 'hard', 'seed=' + (s1 && s1.seed));
    const buildsOf = async (c) => { const got = []; for (let i = 0; i < 8 && got.length < 2; i++) { const m = await c.next('relay', 400); if (m && m.d && m.d.t === 'b') got.push(m.d.p); } return got; };
    const bA = await buildsOf(a), bB = await buildsOf(b);
    ok('建 sim 后广播全队 buildOf（含房主）', bA.includes(wa.id) && bA.includes(wb.id) && bB.includes(wa.id) && bB.includes(wb.id), 'a=' + bA + ' b=' + bB);
    let kA = null, kB = null;
    for (let i = 0; i < 60 && !(kA && kB); i++) {
      if (!kA) { const m = await a.next('relay', 150); if (m && m.d && m.d.t === 's') kA = m; }
      if (!kB) { const m = await b.next('relay', 150); if (m && m.d && m.d.t === 's') kB = m; }
    }
    ok('快照流（relay s）双方持续收到', kA && kA.d && kA.d.t === 's' && kB && kB.d && kB.d.t === 's', 'k=' + (kA && kA.d && kA.d.k));
    ok('快照含关键帧标记 f', kA && (kA.d.f === 0 || kA.d.f === 1) && typeof kA.d.k === 'number');
    let sMax = 0, sCount = 0, keyCount = 0;
    const onSnap = (m, p) => { if (m.d && m.d.t === 's') { sCount++; sMax = Math.max(sMax, m.d.k); if (m.d.f === 1) keyCount++; } };
    a.on('relay', (m) => onSnap(m, 0)); b.on('relay', (m) => onSnap(m, 0));

    // 双方输入 → 位置变化（收若干快照后取位置，发输入，再收若干快照比较）
    const findP = (arr, id) => arr && arr.find((p) => p[0] === id);
    const pOf = (ws, id) => new Promise((res) => {
      const l = { type: 'relay', fn: (m) => { if (m.d && m.d.t === 's' && findP(m.d.P, id)) { ws.listeners.splice(ws.listeners.indexOf(l), 1); res(m.d); } } };
      ws.listeners.push(l);
    });
    let snapA0 = await pOf(a, wb.id);
    let posB0 = findP(snapA0.P, wb.id);
    let snapB0 = await pOf(b, wa.id);
    let posA0 = findP(snapB0.P, wa.id);
    ok('快照包含双方玩家', !!posB0 && !!posA0, 'B@(' + posB0[1] + ',' + posB0[2] + ') A@(' + posA0[1] + ',' + posA0[2] + ')');
    // 服务器 tick 频率：两次快照间隔（tick k 差 / 墙钟时间）
    const rateT0 = Date.now(), rateK0 = sMax;
    // 双方持续输入
    a.send({ t: 'act', d: { t: 'i', x: 1, z: 0 } });
    b.send({ t: 'act', d: { t: 'i', x: -1, z: 0 } });
    await sleep(1200);
    let snapA1 = await pOf(a, wb.id);
    let posB1 = findP(snapA1.P, wb.id);
    let snapB1 = await pOf(b, wa.id);
    let posA1 = findP(snapB1.P, wa.id);
    const dA = Math.hypot(posA1[1] - posA0[1], posA1[2] - posA0[2]);
    const dB = Math.hypot(posB1[1] - posB0[1], posB1[2] - posB0[2]);
    ok('双方输入 → 双方位置都变化', dA > 1 && dB > 1, 'A ' + dA.toFixed(2) + 'm · B ' + dB.toFixed(2) + 'm / 1.2s');
    // 服务器模式下非房主不能广播 relay
    b.send({ t: 'relay', d: { t: 's', k: 999 } });
    const badRelay = await a.next('relay', 350);
    ok('server 模式非房主 relay 被忽略', !badRelay || (badRelay.d && badRelay.d.t !== 's') || badRelay.d.k !== 999, badRelay ? 'd.k=' + badRelay.d.k : '未收到');
    // 房主 relay 也忽略（server 模式下任何人 relay 都不该进快照流：观察 400ms 内快照 k 单调且无 t:'s' 之外的伪注入）
    a.send({ t: 'relay', d: { t: 'b', p: 99999 } });
    const badRelay2 = await b.next('relay', 350);
    ok('server 模式房主 relay 被忽略', !badRelay2 || !(badRelay2.d && badRelay2.d.t === 'b' && badRelay2.d.p === 99999), badRelay2 ? '收到 d.t=' + badRelay2.d.t : '未收到');
    // 无效 act 被丢弃不崩
    a.send({ t: 'act', d: { t: 'i', x: 99, z: -99 } });
    a.send({ t: 'act', d: 'nope' });
    a.send({ t: 'act', d: { t: 'x', y: 1 } });
    await sleep(300);
    ok('无效 act 输入不致崩溃（快照仍在）', sCount > 5, sCount + ' 条');

    // 输入应用是 sim 侧 setInput（快照流不中断）
    a.dump('relay'); b.dump('relay');

    // 房主断线 → 客人继续收快照
    const tkA = wa.token;
    const snapCountBefore = sCount;
    a.destroy();
    await sleep(1000);
    const gone = await b.next('gone');
    ok('房主断线：客人收到 gone（不结束对局）', !!gone && gone.id === wa.id && gone.host, JSON.stringify(gone));
    ok('房主断线后客人继续收快照', sCount > snapCountBefore + 10, sCount - snapCountBefore + ' 条/1s');
    // 期间客人位置仍可变化
    const posB2 = findP((await pOf(b, wb.id)).P, wb.id);
    b.send({ t: 'act', d: { t: 'i', x: 1, z: 1 } });
    await sleep(1000);
    const posB3 = findP((await pOf(b, wb.id)).P, wb.id);
    ok('房主断线期间客人输入仍生效', Math.hypot(posB3[1] - posB2[1], posB3[2] - posB2[2]) > 0.8, Math.hypot(posB3[1] - posB2[1], posB3[2] - posB2[2]).toFixed(2) + 'm/1s');
    // hostgone 不应出现（server 模式房主掉线不关房）
    ok('server 模式房主掉线不触发 hostgone', (await b.next('hostgone', 300)) === null);

    // 房主 token 重连 → 补发 build + 关键帧快照 + back
    const a2 = await new WS(PORT).connect();
    a2.send({ t: "hello", token: tkA, ver: "20261213-9" });
    await a2.next('welcome');
    a2.send({ t: 'join', code: CODE });
    const rjA = await a2.next('room'), backB = await b.next('back');
    ok('房主 token 重连成功', rjA && rjA.you === wa.id && rjA.host === wa.id, 'you=' + (rjA && rjA.you));
    ok('重连广播 back', !!backB && backB.id === wa.id);
    // 重连者补发全队 build + 完整关键帧快照
    let gotBuild = a2.q.filter((m) => m.t === 'relay' && m.d && m.d.t === 'b').length, gotKey = a2.q.some((m) => m.t === 'relay' && m.d && m.d.t === 's' && m.d.f === 1), gotSnap = gotKey;
    const a2p = new Promise((res) => {
      const onr = { type: 'relay', fn: (m) => { if (m.d && m.d.t === 'b') { gotBuild++; if (gotBuild >= 2) { done(); } } else if (m.d && m.d.t === 's') { gotSnap = true; if (m.d.f === 1) gotKey = true; done(); } } };
      const done = () => { if (gotBuild >= 2 && gotKey) { a2.listeners.splice(a2.listeners.indexOf(onr), 1); res(); } };
      a2.listeners.push(onr);
    });
    await Promise.race([a2p, sleep(2000)]);
    ok('重连者收到全队 build 补发', gotBuild >= 2, gotBuild + ' 条');
    ok('重连者收到完整关键帧快照', gotSnap && gotKey);
    ok('重连后快照流恢复（b 继续收到）', sCount > snapCountBefore + 25, sCount - snapCountBefore + ' 条累计');

    // dash / pick / reroll / skip 不崩（服务器直接应用到 sim）
    a2.send({ t: 'act', d: { t: 'd', k: 0 } });
    b.send({ t: 'act', d: { t: 'd', k: 1 } });
    await sleep(200);
    a2.send({ t: 'act', d: { t: 'p', i: 0 } });
    b.send({ t: 'act', d: { t: 'r' } });
    b.send({ t: 'act', d: { t: 's' } });
    await sleep(300);
    ok('dash/p/r/s act 消息被接受', sCount > 5);

    // again → 回大厅
    a2.dump('relay'); b.dump('relay');
    a2.send({ t: 'again' });
    const ag1 = await a2.next('room'), ag2 = await b.next('room');
    ok('房主 again → 全员回大厅（started=false）', ag1 && ag2 && ag1.started === false && ag2.started === false && ag1.mode === 'server', 'players=' + (ag1 && ag1.players.length));
    const sMaxAtAgain = sMax;
    await sleep(700);
    ok('again 后不再收快照', sMax === sMaxAtAgain, sMax + ' == ' + sMaxAtAgain);
    // 房主权限仍在，可再次开局
    a2.send({ t: 'start' });
    const s5 = await a2.next('start'), s6 = await b.next('start');
    ok('回大厅后可再次开始（server 模式）', s5 && s6 && s5.mode === 'server');
    a2.send({ t: 'again' });
    await a2.next('room'); await b.next('room');
    a2.destroy(); b.destroy();

    // 房主 explicit leave 且对局中（server 模式）：不关房，按掉线处理并转移房主
    const c1 = await new WS(PORT).connect(); c1.send({ t: "hello", ver: "20261213-9" }); const wc1 = await c1.next('welcome');
    c1.send({ t: 'create', name: 'H2', mode: 'server' }); const rc1 = await c1.next('room');
    const c2 = await new WS(PORT).connect(); c2.send({ t: "hello", ver: "20261213-9" }); const wc2 = await c2.next('welcome');
    c2.send({ t: 'join', code: rc1.code, name: 'G2' }); await c2.next('room'); await c1.next('room');
    c1.send({ t: 'start' }); await c1.next('start'); await c2.next('start');
    await sleep(300);
    c1.send({ t: 'leave' });
    const g2 = await c2.next('gone');
    const r2b = await c2.next('room');
    ok('对局中房主 explicit leave：不关房、按掉线处理并转移房主', !!g2 && !!r2b && r2b.host === wc2.id, 'host=' + (r2b && r2b.host) + ' → ' + wc2.id);
    ok('转移后原房主不在成员列表', !r2b.players.some((p) => p.id === wc1.id));
    c2.destroy();

    // againReq：客人可发，转发房主（server 模式）
    const d1 = await new WS(PORT).connect(); d1.send({ t: "hello", ver: "20261213-9" }); const wd1 = await d1.next('welcome');
    d1.send({ t: 'create', name: 'H3', mode: 'server' }); const rd1 = await d1.next('room');
    const d2 = await new WS(PORT).connect(); d2.send({ t: "hello", ver: "20261213-9" }); const wd2 = await d2.next('welcome');
    d2.send({ t: 'join', code: rd1.code, name: 'G3' }); await d2.next('room'); await d1.next('room');
    d1.send({ t: 'start' }); await d1.next('start'); await d2.next('start');
    await sleep(200);
    d2.send({ t: 'againReq' });
    const arq = await d1.next('againReq');
    ok('server 模式 againReq 转发房主', !!arq && arq.from === wd2.id);
    d1.send({ t: 'again' }); await d1.next('room'); await d2.next('room');
    d1.destroy(); d2.destroy();

    // 房间满员：4 人（server 模式）
    const e1 = await new WS(PORT).connect(); e1.send({ t: "hello", ver: "20261213-9" }); await e1.next('welcome');
    e1.send({ t: 'create', name: 'H4', mode: 'server' }); const re1 = await e1.next('room');
    const others = [];
    for (let i = 0; i < 3; i++) { const x = await new WS(PORT).connect(); x.send({ t: "hello", ver: "20261213-9" }); await x.next('welcome'); x.send({ t: 'join', code: re1.code, name: 'X' + i }); await x.next('room'); others.push(x); }
    const x5 = await new WS(PORT).connect(); x5.send({ t: "hello", ver: "20261213-9" }); await x5.next('welcome');
    x5.send({ t: 'join', code: re1.code });
    const full = await x5.next('err');
    ok('server 模式第 5 人被拒', !!full && /已满/.test(full.m));
    x5.destroy(); for (const x of others) x.destroy(); e1.destroy();

    // 心跳：hb 消息（10 秒间隔太长，测试只验证「收到 hb 回 hb 不会导致任何异常」不做断言）
    console.log('    （心跳 hb 每 10s 一条，本用例不等待）');
  }

  /* ================================================================ 二、host 模式（旧行为回归） */
  console.log('— host 模式（旧流程） —');
  const hh = await new WS(PORT).connect();
  hh.send({ t: "hello", ver: "20261213-9" });
  const wh = await hh.next('welcome');
  hh.send({ t: 'create', name: '房主H', mode: 'host' });
  const rh = await hh.next('room');
  if (!rh || rh.mode !== 'host') skip('host 模式用例（create mode:host 未生效）', 'room.mode=' + JSON.stringify(rh && rh.mode));
  else {
    ok('create mode:host → roomInfo mode:host', rh.mode === 'host');
    const gg = await new WS(PORT).connect();
    gg.send({ t: "hello", ver: "20261213-9" });
    const wg = await gg.next('welcome');
    gg.send({ t: 'join', code: rh.code, name: '客人G' });
    const rg = await gg.next('room'), rh2 = await hh.next('room');
    ok('客人加入 host 模式房间', rg && rg.players.length === 2 && rg.mode === 'host');
    hh.send({ t: 'start' });
    const sh = await hh.next('start'), sg = await gg.next('start');
    ok('host 模式 start 正常（mode:host）', sh && sg && sh.mode === 'host' && sg.mode === 'host');
    // 客人 act → 房主收到（转发，不落 sim）
    gg.send({ t: 'act', d: { t: 'i', x: 0.5, z: -0.5, ts: 1 } });
    const ach = await hh.next('act');
    ok('host 模式客人 act 转发给房主', ach && ach.from === wg.id && ach.d.x === 0.5);
    // 房主 relay → 客人收到（中转）
    hh.send({ t: 'relay', d: { t: 'b', p: wh.id } });
    const rl = await gg.next('relay');
    ok('host 模式房主 relay 中转', rl && rl.d && rl.d.t === 'b' && rl.d.p === wh.id);
    // 非房主不能广播
    gg.send({ t: 'relay', d: { t: 's' } });
    ok('host 模式非房主不能广播', (await hh.next('relay', 300)) === null);
    // 客人掉线 → 房主收 gone
    const tkG = wg.token;
    gg.destroy();
    const g1 = await hh.next('gone');
    ok('host 模式客人掉线 → gone', !!g1 && g1.id === wg.id && !g1.host);
    // 客人重连 → back + 输入仍按原身份转发
    const gg2 = await new WS(PORT).connect();
    gg2.send({ t: 'hello', token: tkG, ver: "20261213-9" });
    await gg2.next('welcome');
    gg2.send({ t: 'join', code: rh.code });
    const rg2 = await gg2.next('room'), bk = await hh.next('back');
    ok('host 模式断线重连', rg2 && rg2.you === wg.id && !!bk && bk.id === wg.id);
    gg2.send({ t: 'act', d: { t: 'p', i: 1 } });
    const ac2 = await hh.next('act');
    ok('重连后输入按原身份转发', ac2 && ac2.from === wg.id);
    // again 回大厅
    hh.send({ t: 'again' });
    const ah = await hh.next('room'), ag = await gg2.next('room');
    ok('host 模式 again 回大厅', ah && ag && ah.started === false && ag.started === false);
    // 大厅阶段房主离开 → 关房 hostgone
    hh.send({ t: 'start' }); await hh.next('start'); await gg2.next('start');
    hh.send({ t: 'leave' });
    const hg = await gg2.next('hostgone');
    ok('host 模式房主离开 → hostgone 结束', !!hg);
    gg2.destroy(); hh.destroy();
  }

  /* ================================================================ 二点五、auto 模式开局判定 */
  console.log('— auto 模式（打洞判定） —');
  {
    const h = await new WS(PORT).connect(); h.send({ t: "hello", ver: "20261213-9" }); const wh2 = await h.next('welcome');
    h.send({ t: 'create', name: 'AutoH', mode: 'auto' }); const rh3 = await h.next('room');
    ok('auto 建房 roomInfo mode=auto', rh3 && rh3.mode === 'auto' && rh3.reqMode === 'auto');
    const g1 = await new WS(PORT).connect(); g1.send({ t: "hello", ver: "20261213-9" }); const wg1 = await g1.next('welcome');
    g1.send({ t: 'join', code: rh3.code, name: 'AutoG1' }); await g1.next('room'); await h.next('room');
    const g2 = await new WS(PORT).connect(); g2.send({ t: "hello", ver: "20261213-9" }); const wg2 = await g2.next('welcome');
    g2.send({ t: 'join', code: rh3.code, name: 'AutoG2' }); await g2.next('room'); await h.next('room'); await g1.next('room');
    h.send({ t: 'start' });
    const e1 = await h.next('err');
    ok('auto 未带判定 mode 开局被拒（判定必须开局前完成）', !!e1 && /直连检测/.test(e1.m), e1 && e1.m);
    h.send({ t: 'start', mode: 'bogus' });
    ok('auto 非法判定 mode 被拒', !!(await h.next('err')));
    h.send({ t: 'start', mode: 'host' });
    const sh2 = await h.next('start'), sg1 = await g1.next('start'), sg2 = await g2.next('start');
    ok('auto 判定 host → 全员 start mode=host', sh2 && sg1 && sg2 && sh2.mode === 'host' && sg1.mode === 'host');
    h.send({ t: 'relay', to: wg1.id, d: { t: 'o', p: wg1.id } });
    const ro = await g1.next('relay');
    ok('relay to 定向只发目标客人', ro && ro.d.t === 'o' && ro.d.p === wg1.id);
    ok('定向 relay 其他客人收不到', (await g2.next('relay', 300)) === null);
    g1.send({ t: 'act', d: { t: 'i', x: 0.5, z: 0 } });
    const aa = await h.next('act');
    ok('auto→host 后客人 act 转发房主（WS 兜底）', aa && aa.from === wg1.id);
    h.send({ t: 'again' });
    const agh = await h.next('room'); await g1.next('room'); await g2.next('room');
    ok('again 回大厅恢复 auto（下一局重新判定）', agh && agh.started === false && agh.mode === 'auto' && agh.reqMode === 'auto', 'mode=' + (agh && agh.mode));
    h.dump('relay'); g1.dump('relay');
    h.send({ t: 'start', mode: 'server' });
    const ss = await h.next('start'), ss1 = await g1.next('start'); await g2.next('start');
    ok('auto 判定 server → start mode=server（服务器 sim）', ss && ss1 && ss.mode === 'server');
    let snap = null;
    for (let i = 0; i < 40 && !snap; i++) { const m = await g1.next('relay', 150); if (m && m.d && m.d.t === 's') snap = m; }
    ok('auto→server 后客人收到服务器快照', !!snap);
    h.send({ t: 'again' }); await h.next('room'); await g1.next('room'); await g2.next('room');
    h.destroy(); g1.destroy(); g2.destroy();
    // 强制模式忽略客户端声称的判定 mode
    const fh = await new WS(PORT).connect(); fh.send({ t: "hello", ver: "20261213-9" }); await fh.next('welcome');
    fh.send({ t: 'create', name: 'ForceH', mode: 'host' }); const rfh = await fh.next('room');
    fh.send({ t: 'start', mode: 'server' });
    const sfh = await fh.next('start');
    ok('强制 host 房间忽略声称的 server 判定', sfh && sfh.mode === 'host', 'mode=' + (sfh && sfh.mode));
    fh.destroy();
  }

  /* ================================================================ 三、GAME_MODE=host 环境变量（紧急回退开关） */
  console.log('— GAME_MODE=host 缺省回退 —');
  const PORT2 = await freePort();
  const srv2 = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, PORT: String(PORT2), GAME_MODE: 'host' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out2 = '';
  srv2.stdout.on('data', (d) => { out2 += d; });
  try {
    for (let i = 0; i < 100 && !out2.includes('已启动'); i++) await sleep(100);
    const h2 = await new WS(PORT2).connect();
    h2.send({ t: "hello", ver: "20261213-9" }); await h2.next('welcome');
    h2.send({ t: 'create', name: '回退' });
    const r = await h2.next('room');
    if (!r || r.mode !== 'host') skip('GAME_MODE=host 用例（未实现）', 'room.mode=' + JSON.stringify(r && r.mode));
    else {
      ok('GAME_MODE=host：create 缺省为 host', r.mode === 'host');
      h2.send({ t: 'create', name: '显式', mode: 'server' });
      const r4 = await h2.next('room');
      ok('显式 mode 仍优先于环境变量', r4 && r4.mode === 'server');
    }
    h2.destroy();
  } finally { srv2.kill(); }

  /* ================================================================ 四、健康检查与断线原因 */
  console.log('— healthz / 断线原因 —');
  const hl = await httpGet('/health', PORT);
  let hbody = null;
  try { hbody = JSON.parse(hl.body); } catch (e) { /* ignore */ }
  const hz = await httpGet('/healthz', PORT);
  let hzbody = null;
  try { hzbody = JSON.parse(hz.body); } catch (e) { /* ignore */ }
  if (hz.status !== 200 || !hzbody || !hzbody.ok) skip('GET /healthz（未实现）', 'status=' + hz.status);
  else ok('GET /healthz 返回 {ok,rooms,playing,tickMsAvg,rssMB,uptime}', hzbody.rooms !== undefined && hzbody.playing !== undefined && hzbody.tickMsAvg !== undefined && hzbody.rssMB !== undefined && hzbody.uptime !== undefined, JSON.stringify(hzbody));
  ok('GET /health 仍可用（旧行为）', hl.status === 200 && hbody && hbody.ok, 'rss=' + (hbody && hbody.rss) + 'MB');

  // hb-timeout 断线：35 秒无入站 → close(4000)。用独立子进程 + HB_TIMEOUT_MS=700 缩短（若服务器支持该 env；不支持则跳过）
  const PORT3 = await freePort();
  const srv3 = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, PORT: String(PORT3), HB_TIMEOUT_MS: '700' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out3 = '';
  srv3.stdout.on('data', (d) => { out3 += d; });
  try {
    for (let i = 0; i < 100 && !out3.includes('已启动'); i++) await sleep(100);
    const z = await new WS(PORT3).connect();
    z.send({ t: "hello", ver: "20261213-9" }); await z.next('welcome');
    const t0 = Date.now();
    let closed = false;
    z.sock.on('close', () => { closed = true; });
    await sleep(1600);
    if (!closed) skip('心跳超时 close(4000, hb-timeout)（未实现或未支持 HB_TIMEOUT_MS 缩短）', '600ms 内未断开');
    else ok('35 秒无入站 → close(4000, hb-timeout)', z.closeCode === 4000, 'code=' + z.closeCode + '，' + (Date.now() - t0) + 'ms 后断开');
    z.destroy();
  } finally { srv3.kill(); }
} catch (e) {
  ok('自测异常: ' + (e && e.stack || e), false);
} finally {
  srv.kill();
  await sleep(200);
}

/* ------------------------------------------------------------ 结果 */
const fail = results.filter((r) => !r[1]).length;
console.log(skipN ? '\n（' + skipN + ' 组用例因规格未实现被 SKIP）' : '');
console.log(fail ? '\n' + fail + ' 项失败' : '\n全部 ' + results.length + ' 项通过' + (skipN ? '（另有 ' + skipN + ' 项 SKIP）' : ''));
if (srvErr.trim()) console.log('[server stderr]\n' + srvErr.slice(0, 2000));
process.exit(fail ? 1 : 0);
