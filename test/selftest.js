'use strict';
// 草原怪潮 — 服务端自测（零依赖）：
//   静态文件 / 目录穿越防护 / WebSocket 握手 / 房间创建·加入·选角同步·开始 / 快照与输入中转 /
//   ping-pong / 64 位长度帧 / 断线重连 / 房主离开
//   node test/selftest.js
const net = require('net');
const http = require('http');
const crypto = require('crypto');
const path = require('path');
const { spawn } = require('child_process');

const PORT = Number(process.env.TEST_PORT) || 3457;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const ok = (name, cond, extra) => { results.push([name, !!cond]); console.log((cond ? '  ✓ ' : '  ✗ ') + name + (extra !== undefined ? '  [' + extra + ']' : '')); };

function httpGet(p, port) {
  return new Promise((res, rej) => {
    const req = http.get({ host: '127.0.0.1', port: port || PORT, path: p }, (r) => {
      const c = [];
      r.on('data', (d) => c.push(d));
      r.on('end', () => res({ status: r.statusCode, headers: r.headers, body: Buffer.concat(c).toString('utf8') }));
    });
    req.on('error', rej);
  });
}

/* 极简 WebSocket 客户端（手写 RFC6455，服务端帧不掩码） */
class WS {
  constructor(port) { this.port = port || PORT; this.buf = Buffer.alloc(0); this.q = []; this.waiters = []; this.open = false; this.pongs = 0; this.closeCode = 0; this.frag = null; }
  connect() {
    return new Promise((res, rej) => {
      let hs = false;
      this.sock = net.connect(this.port, '127.0.0.1', () => {
        const key = crypto.randomBytes(16).toString('base64');
        this.expect = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
        this.sock.write('GET / HTTP/1.1\r\nHost: 127.0.0.1:' + PORT + '\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ' + key + '\r\nSec-WebSocket-Version: 13\r\n\r\n');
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
  onText(t) { let m; try { m = JSON.parse(t); } catch (e) { m = { t: '#bad', raw: t }; } this.pump(m); }
  pump(m) {
    if (m) { const w = this.waiters.find((x) => x.type === m.t); if (w) { this.waiters.splice(this.waiters.indexOf(w), 1); clearTimeout(w.timer); return w.res(m); } this.q.push(m); }
    for (const w of this.waiters.slice()) if (w.type === null) { this.waiters.splice(this.waiters.indexOf(w), 1); clearTimeout(w.timer); w.res(m); }
  }
  frame(op, payload, fin) {
    const len = payload.length, mask = crypto.randomBytes(4);
    let head;
    if (len < 126) { head = Buffer.alloc(2); head[1] = 0x80 | len; }
    else if (len < 65536) { head = Buffer.alloc(4); head[1] = 0x80 | 126; head.writeUInt16BE(len, 2); }
    else { head = Buffer.alloc(10); head[1] = 0x80 | 127; head.writeUInt32BE(0, 2); head.writeUInt32BE(len, 6); }
    head[0] = (fin === false ? 0 : 0x80) | op;   // 未指定 fin 时默认 FIN=1
    const out = Buffer.allocUnsafe(len);
    for (let i = 0; i < len; i++) out[i] = payload[i] ^ mask[i & 3];
    this.sock.write(Buffer.concat([head, mask, out]));
  }
  send(obj) { this.frame(0x1, Buffer.from(typeof obj === 'string' ? obj : JSON.stringify(obj), 'utf8')); }
  ping() { this.frame(0x9, Buffer.from('hi')); }
  next(type, ms) {
    const i = this.q.findIndex((m) => m.t === type);
    if (i >= 0) return Promise.resolve(this.q.splice(i, 1)[0]);
    return new Promise((res) => { const w = { type, res }; w.timer = setTimeout(() => { const k = this.waiters.indexOf(w); if (k >= 0) this.waiters.splice(k, 1); res(null); }, ms || 2500); this.waiters.push(w); });
  }
  close() { try { this.frame(0x8, Buffer.from([0x03, 0xe8])); } catch (e) { /* ignore */ } }
  destroy() { try { this.sock.destroy(); } catch (e) { /* ignore */ } }
}

(async () => {
  let srv2 = null;
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: Object.assign({}, process.env, { PORT: String(PORT) }), stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  srv.stdout.on('data', (d) => { out += d; });
  srv.stderr.on('data', (d) => { out += d; });
  try {
    for (let i = 0; i < 60 && !out.includes('已启动'); i++) await sleep(100);
    console.log('— HTTP —');
    ok('server 启动', out.includes('已启动'));
    const home = await httpGet('/');
    ok('首页 200 且含「草原怪潮」', home.status === 200 && home.body.includes('草原怪潮') && home.body.includes('importmap'), 'status ' + home.status + ', ' + home.body.length + ' 字节');
    const js = await httpGet('/game.js');
    ok('/game.js 200 且为脚本类型', js.status === 200 && js.headers['content-type'].includes('javascript') && js.body.includes('草原怪潮'));
    // 入口页引用的每个同源脚本都必须能取到
    const refs = [...home.body.matchAll(/(?:src|href)="([^"#:]+)"/g)].map((m) => m[1]).filter((u) => !u.startsWith('http') && !u.startsWith('data:'));
    let miss = 0; for (const u of refs) if ((await httpGet('/' + u.replace(/^\.\//, ''))).status !== 200) { miss++; console.log('    缺失资源', u); }
    ok('入口页引用的 ' + refs.length + ' 个同源资源全部 200', miss === 0);
    const mf = await httpGet('/manifest.webmanifest');
    ok('/manifest.webmanifest 200', mf.status === 200 && mf.body.includes('草原怪潮'));
    const trav = await httpGet('/..%2f..%2fserver.js');
    ok('目录穿越被拒', trav.status === 403 || trav.status === 404, 'status ' + trav.status);
    ok('不存在的文件 404', (await httpGet('/nope.txt')).status === 404);
    const bad = await new Promise((res) => {
      const s = net.connect(PORT, '127.0.0.1', () => s.write('GET / HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\n\r\n'));
      let d = ''; s.on('data', (c) => { d += c; }); s.on('close', () => res(d)); setTimeout(() => s.destroy(), 1500);
    });
    ok('缺少 Sec-WebSocket-Key 的握手被拒', /^HTTP\/1\.1 400/.test(bad));

    console.log('— WebSocket / 房间 —');
    const a = await new WS().connect();
    ok('RFC6455 握手 101 + 正确的 Sec-WebSocket-Accept', a.open);
    a.send({ t: 'hello', ver: '20261213-9' });
    const wa = await a.next('welcome');
    ok('hello → welcome（分配 id 与重连 token）', wa && wa.id > 0 && wa.token);
    a.send({ t: 'ping', ts: 123 });
    ok('应用层 ping → pong', (await a.next('pong')).ts === 123);
    a.ping();
    ok('WebSocket ping 帧 → pong 帧', (await a.next('#pong')) !== null);
    a.send({ t: 'create', name: '<b>房主', mode: 'host' });
    const room = await a.next('room');
    ok('创建房间得到 5 位房间码', /^[A-Z0-9]{5}$/.test(room.code), room.code);
    ok('房主默认已准备', room.players.length === 1 && room.host === wa.id && room.players[0].ready && room.players[0].name === 'b房主');

    const b = await new WS().connect();
    b.send({ t: 'hello', ver: '20261213-9' });
    const wb = await b.next('welcome');
    b.send({ t: 'join', code: room.code.toLowerCase(), name: '队友B' });
    const rb = await b.next('room'), ra = await a.next('room');
    ok('队友凭房间码加入', rb.players.length === 2 && rb.code === room.code && rb.players.some((p) => p.id === wb.id));
    ok('房主收到成员更新', ra.players.length === 2);
    b.send({ t: 'lobby', char: 5, ready: false });
    const rl = await a.next('room');
    ok('选角与准备状态同步全队', rl.players.find((p) => p.id === wb.id).char === 5 && rl.players.find((p) => p.id === wb.id).ready === false);
    b.send({ t: 'lobby', char: 5, ready: true });
    await a.next('room'); await b.next('room');

    const c = await new WS().connect();
    c.send({ t: 'hello', ver: '20261213-9' }); await c.next('welcome');
    c.send({ t: 'join', code: 'ZZZZZ' });
    ok('错误房间码返回 err', !!(await c.next('err')));
    b.send({ t: 'start' });
    ok('非房主不能开始', (await a.next('start', 300)) === null);
    a.send({ t: 'start' });
    const s1 = await a.next('start'), s2 = await b.next('start');
    ok('房主开始 → 全员收到 start', s1 && s2 && s2.players.length === 2 && typeof s1.seed === 'number', 'seed ' + (s1 && s1.seed));
    c.send({ t: 'join', code: room.code });
    ok('开始后无法加入', !!(await c.next('err')));

    a.send({ t: 'relay', d: { t: 's', k: 1, E: [[1, 0, 10, 20, 5, 0]] } });
    const r1 = await b.next('relay');
    ok('房主快照经服务器中转到队友', r1 && r1.d.t === 's' && r1.d.E[0][2] === 10);
    b.send({ t: 'act', d: { t: 'i', x: 0.5, z: -0.5, ts: 1 } });
    const ac = await a.next('act');
    ok('队友输入转发给房主', ac && ac.from === wb.id && ac.d.x === 0.5 && ac.d.z === -0.5);
    b.send({ t: 'relay', d: { t: 's' } });
    ok('非房主不能广播', (await a.next('relay', 300)) === null);
    const big = 'x'.repeat(70000);
    a.send({ t: 'relay', d: { t: 's', big } });
    const r3 = await b.next('relay', 5000);
    ok('70KB 消息（64 位长度帧）中转', r3 && r3.d.big.length === 70000);
    a.send({ t: 'relay', d: { t: 's', k: 2, pad: 'x'.repeat(300) } });   // 超过 126 字节的 16 位长度帧
    const r4 = await b.next('relay');
    ok('16 位长度帧中转', r4 && r4.d.k === 2);

    a.send({ t: 'again' });
    const ag1 = await a.next('room'), ag2 = await b.next('room');
    ok('房主结束对局回大厅（again）→ 全员收到未开始状态', ag1 && ag2 && ag1.started === false && ag2.started === false && ag2.players.length === 2);
    a.send({ t: 'start' });
    const s3 = await a.next('start'), s4 = await b.next('start');
    ok('回到大厅后可再次开始', s3 && s4 && s4.players.length === 2);

    const tk = wb.token;
    b.destroy();
    const g = await a.next('gone');
    ok('队友掉线：通知房主并保留位置', g && g.id === wb.id && !g.host);
    const b2 = await new WS().connect();
    b2.send({ t: 'hello', ver: '20261213-9', token: tk });
    await b2.next('welcome');
    b2.send({ t: 'join', code: room.code });
    const rj = await b2.next('room'), bk = await a.next('back');
    ok('断线重连回房间（同一身份）', rj.players.length === 2 && rj.you === wb.id && bk && bk.id === wb.id);
    b2.send({ t: 'act', d: { t: 'p', i: 1 } });
    ok('重连后输入仍按原身份转发', (await a.next('act')).from === wb.id);
    const ta = wa.token;
    a.destroy();
    const gh = await b2.next('gone');
    b2.q.length = 0;   // 清掉上一轮（队友重连时）残留的 back
    ok('房主掉线：通知队友并保留重连窗口', gh && gh.host && gh.id === wa.id);
    const a2 = await new WS().connect();
    a2.send({ t: 'hello', ver: '20261213-9', token: ta });
    await a2.next('welcome');
    a2.send({ t: 'join', code: room.code });
    const rj2 = await a2.next('room'), bk2 = await b2.next('back');
    ok('房主重连后仍是房主', rj2.host === wa.id && rj2.you === wa.id && bk2 && bk2.id === wa.id);
    a2.send({ t: 'leave' });
    const hg = await b2.next('hostgone');
    ok('房主主动离开 → 游戏结束并提示其他成员', !!hg && !hg.reason);
    c.destroy(); b2.destroy(); a2.destroy();

    // 语音信令（WebRTC offer / answer / ICE）：只在同一房间内点对点转发
    const v1 = await new WS().connect(); v1.send({ t: 'hello', ver: '20261213-9' }); const w1 = await v1.next('welcome');
    v1.send({ t: 'create', name: 'V1' }); const rv1 = await v1.next('room');
    const v2 = await new WS().connect(); v2.send({ t: 'hello', ver: '20261213-9' }); const w2 = await v2.next('welcome');
    v2.send({ t: 'join', code: rv1.code }); await v2.next('room'); await v1.next('room');
    const v3 = await new WS().connect(); v3.send({ t: 'hello', ver: '20261213-9' }); const w3 = await v3.next('welcome');
    v3.send({ t: 'join', code: rv1.code }); await v3.next('room'); await v1.next('room'); await v2.next('room');
    const z = await new WS().connect(); z.send({ t: 'hello', ver: '20261213-9' }); const wz = await z.next('welcome');
    z.send({ t: 'create', name: 'Z' }); await z.next('room');
    v1.send({ t: 'rtc', to: w2.id, data: { k: 'o', gen: 1, sdp: { type: 'offer', sdp: 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n' } } });
    const o2 = await v2.next('rtc');
    ok('语音 offer 转发给指定队友', o2 && o2.from === w1.id && o2.data.k === 'o' && o2.data.gen === 1 && o2.data.sdp.sdp.indexOf('v=0') === 0);
    ok('同房间的其他队友收不到', (await v3.next('rtc', 300)) === null);
    ok('发送者自己收不到', (await v1.next('rtc', 300)) === null);
    v2.send({ t: 'rtc', to: w1.id, data: { k: 'a', gen: 1, sdp: { type: 'answer', sdp: 'v=0\r\n' } } });
    const a1 = await v1.next('rtc');
    ok('语音 answer 转发回发起者', a1 && a1.from === w2.id && a1.data.k === 'a' && a1.data.sdp.type === 'answer');
    v1.send({ t: 'rtc', to: w2.id, data: { k: 'c', gen: 1, cand: { candidate: 'candidate:1 1 udp 2122252543 192.168.1.2 54321 typ host', sdpMid: '0', sdpMLineIndex: 0 } } });
    const c2 = await v2.next('rtc');
    ok('ICE candidate 转发给指定队友', c2 && c2.from === w1.id && c2.data.k === 'c' && /typ host/.test(c2.data.cand.candidate));
    v1.send({ t: 'rtc', to: wz.id, data: { k: 'o', gen: 2, sdp: { type: 'offer', sdp: 'v=0' } } });
    ok('跨房间目标被拒（另一房间收不到）', (await z.next('rtc', 400)) === null);
    z.send({ t: 'rtc', to: w1.id, data: { k: 'o', gen: 3, sdp: { type: 'offer', sdp: 'v=0' } } });
    ok('跨房间发送被拒（本房间收不到）', (await v1.next('rtc', 400)) === null);
    v1.send({ t: 'rtc', to: w2.id, data: { k: 'x', gen: 1 } });
    ok('非 offer/answer/candidate 的信令被丢弃', (await v2.next('rtc', 300)) === null);
    const v4 = await new WS().connect(); v4.send({ t: 'hello', ver: '20261213-9' }); await v4.next('welcome');
    v4.send({ t: 'rtc', to: w1.id, data: { k: 'o', gen: 1, sdp: { type: 'offer', sdp: 'v=0' } } });
    ok('不在房间内的连接不能发信令', (await v1.next('rtc', 300)) === null);
    v1.destroy(); v2.destroy(); v3.destroy(); z.destroy(); v4.destroy();

    // 房主掉线后一直不回来：超时兜底关闭房间并提示
    const P2 = PORT + 11;
    srv2 = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: Object.assign({}, process.env, { PORT: String(P2), RECONNECT_MS: '800' }), stdio: ['ignore', 'pipe', 'pipe'] });
    let out2 = '';
    srv2.stdout.on('data', (d) => { out2 += d; });
    for (let i = 0; i < 60 && !out2.includes('已启动'); i++) await sleep(100);
    const d = await new WS(P2).connect(); d.send({ t: 'hello', ver: '20261213-9' }); await d.next('welcome');
    d.send({ t: 'create', name: 'D', mode: 'host' }); const r2 = await d.next('room');
    const e = await new WS(P2).connect(); e.send({ t: 'hello', ver: '20261213-9' }); await e.next('welcome');
    e.send({ t: 'join', code: r2.code }); await e.next('room'); await d.next('room');
    d.send({ t: 'start' }); await d.next('start'); await e.next('start');
    d.destroy();
    ok('（超时测试）房主掉线 → 队友收到通知', !!(await e.next('gone')));
    const hg2 = await e.next('hostgone', 6000);
    ok('房主超时未归 → 房间关闭并提示游戏结束', !!hg2 && hg2.reason === 'timeout');

    // 房间人数上限：4 人可进，第 5 人被拒
    e.send({ t: 'create', name: 'E2' });
    const rFull = await e.next('room');
    const extra = [], xs = [];
    for (let i = 0; i < 3; i++) {
      const x = await new WS(P2).connect(); x.send({ t: 'hello', ver: '20261213-9' }); await x.next('welcome');
      x.send({ t: 'join', code: rFull.code }); extra.push(await x.next('room')); xs.push(x);
    }
    ok('房间可容纳 4 人', extra[2] && extra[2].players.length === 4 && extra[2].code === rFull.code);
    const x5 = await new WS(P2).connect(); x5.send({ t: 'hello', ver: '20261213-9' }); await x5.next('welcome');
    x5.send({ t: 'join', code: rFull.code });
    const full = await x5.next('err');
    ok('第 5 人被拒绝（房间已满）', !!full && /已满/.test(full.m));
    const hl = JSON.parse((await httpGet('/health', P2)).body);
    console.log('  服务端内存 RSS ' + hl.rss + ' MB（4 个连接、1 个房间）');
    x5.destroy(); for (const x of xs) x.destroy();
    e.destroy();
  } catch (e) {
    ok('自测异常: ' + (e && e.stack || e), false);
  } finally {
    srv.kill();
    if (srv2) srv2.kill();
  }
  const fail = results.filter((r) => !r[1]).length;
  console.log(fail ? '\n' + fail + ' 项失败' : '\n全部 ' + results.length + ' 项通过');
  process.exit(fail ? 1 : 0);
})();
