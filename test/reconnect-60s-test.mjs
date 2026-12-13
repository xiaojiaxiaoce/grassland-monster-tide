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


/* 后台断线宽限验收：server 模式双人开局 → 客人断线 60 秒（真实时长）→
   断言席位保留、角色在快照中且血量不变（托管无敌）、重连补 build+关键帧、
   位置/构筑恢复、继续输入能移动。默认宽限 180 秒，本脚本不断言缩短。
   运行：node test/reconnect-60s-test.mjs（约 70 秒） */
const PORT = await freePort();
const srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
let srvOut = '';
srv.stdout.on('data', (d) => { srvOut += d; });
srv.stderr.on('data', (d) => { srvOut += d; });
const findP = (arr, id) => arr && arr.find((p) => p[0] === id);
const snapWith = (ws, id, ms) => new Promise((res) => {
  const to = setTimeout(() => { ws.listeners.splice(ws.listeners.indexOf(l), 1); res(null); }, ms || 5000);
  const l = { type: 'relay', fn: (m) => { if (m.d && m.d.t === 's' && findP(m.d.P, id)) { clearTimeout(to); ws.listeners.splice(ws.listeners.indexOf(l), 1); res(m.d); } } };
  ws.listeners.push(l);
});
try {
  for (let i = 0; i < 100 && !srvOut.includes('已启动'); i++) await sleep(100);
  ok('server 启动', srvOut.includes('已启动'));
  const a = await new WS(PORT).connect();
  a.send({ t: 'hello', ver: '20261213-9' });
  const wa = await a.next('welcome');
  a.send({ t: 'create', name: 'HostA', mode: 'server' });
  const room = await a.next('room');
  ok('建房 server 模式', room && room.mode === 'server');
  const b = await new WS(PORT).connect();
  b.send({ t: 'hello', ver: '20261213-9' });
  const wb = await b.next('welcome');
  b.send({ t: 'join', code: room.code, name: 'MateB' });
  const rb = await b.next('room');
  b.send({ t: 'lobby', char: 3 });
  await b.next('room', 2000);
  ok('客人加入', rb && rb.players.length === 2);
  a.send({ t: 'start' });
  const s1 = await a.next('start'), s2 = await b.next('start');
  ok('开局', !!(s1 && s2));
  await sleep(600);
  // 客人先移动一段，记下位置/血量/构筑
  b.send({ t: 'act', d: { t: 'i', x: 1, z: 0 } });
  await sleep(1500);
  b.send({ t: 'act', d: { t: 'i', x: 0, z: 0 } });
  const snap0 = await snapWith(a, wb.id);
  const p0 = findP(snap0.P, wb.id);
  ok('断线前快照含客人', !!p0, p0 && ('pos=' + p0[1] + ',' + p0[2] + ' hp=' + p0[3] + '/' + p0[4] + ' char=' + p0[9]));
  console.log('  …客人断线 60 秒（模拟手机切后台）…');
  const t0 = Date.now();
  b.destroy();
  await sleep(30000);
  const snapMid = await snapWith(a, wb.id, 5000);
  const pMid = snapMid && findP(snapMid.P, wb.id);
  ok('断线 30 秒角色仍在快照（托管）', !!pMid, pMid && ('hp=' + pMid[3]));
  ok('托管期间血量不变', !!pMid && pMid[3] === p0[3], pMid && (p0[3] + '→' + pMid[3]));
  ok('托管期间位置不动', !!pMid && Math.hypot(pMid[1] - p0[1], pMid[2] - p0[2]) < 0.6);
  await sleep(Math.max(0, 60000 - (Date.now() - t0)));
  const snap60 = await snapWith(a, wb.id, 5000);
  ok('断线 60 秒席位/角色仍保留', !!(snap60 && findP(snap60.P, wb.id)));
  // 同 token 重连
  const b2 = await new WS(PORT).connect();
  b2.send({ t: 'hello', token: wb.token, ver: '20261213-9' });
  const wb2 = await b2.next('welcome');
  b2.send({ t: 'join', code: room.code, name: 'MateB' });   // token 恢复席位靠 join 匹配
  const room2 = await b2.next('room', 3000);
  ok('重连恢复原席位 id', room2 && room2.you === wb.id, room2 && ('you=' + room2.you));
  ok('重连回房间 started', room2 && room2.started === true && room2.players.length === 2);
  let buildGot = false, keyGot = false;
  for (let i = 0; i < 40 && !(buildGot && keyGot); i++) {
    const m = await b2.next('relay', 300);
    if (m && m.d && m.d.t === 'b' && m.d.p === wb.id) buildGot = true;
    if (m && m.d && m.d.t === 's' && m.d.f === 1) keyGot = true;
  }
  ok('重连补发 build', buildGot);
  ok('重连补发完整关键帧', keyGot);
  const snapR = await snapWith(b2, wb.id);
  const pR = findP(snapR.P, wb.id);
  ok('重连位置恢复', !!pR && Math.hypot(pR[1] - p0[1], pR[2] - p0[2]) < 1.5, pR && ('pos=' + pR[1] + ',' + pR[2]));
  ok('重连血量原样（非 50% 恢复）', !!pR && pR[3] === p0[3], pR && (p0[3] + '→' + pR[3]));
  ok('重连职业保留', !!(room2 && room2.players.find((p) => p.id === wb.id && p.char === 3)));
  // 托管期间可能攒了升级：重连后先选卡（act p），再持续输入移动
  for (let i = 0; i < 6; i++) { b2.send({ t: 'act', d: { t: 'p', i: 0 } }); b2.send({ t: 'act', d: { t: 'i', x: 0, z: 1 } }); await sleep(500); }
  const snapM = await snapWith(a, wb.id);
  const pM = findP(snapM.P, wb.id);
  ok('重连后输入能移动', !!pM && Math.hypot(pM[1] - pR[1], pM[2] - pR[2]) > 1, pM && ('moved=' + Math.hypot(pM[1] - pR[1], pM[2] - pR[2]).toFixed(2)));
  a.destroy(); b2.destroy();
} finally {
  srv.kill();
}
const failed = results.filter((r) => !r[1]);
console.log('\nreconnect-60s: ' + (results.length - failed.length) + '/' + results.length + ' 通过');
process.exit(failed.length ? 1 : 0);
