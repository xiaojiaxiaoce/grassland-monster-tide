'use strict';
/*
 * 草原怪潮 — 服务端
 * 同一个端口上提供：静态文件（public/）+ 手写 RFC6455 WebSocket（零依赖）。
 * 联机时服务器只做房间管理与消息中转，不做任何图形/物理计算。
 *   node server.js            （默认 3000）
 *   PORT=8080 node server.js
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const ROOT = path.join(__dirname, 'public');
const MAX_PLAYERS = 4;            // 每房间人数
const MAX_ROOMS = 200;           // 同时在线房间上限
const MAX_MSG = 256 * 1024;      // 单条 WebSocket 消息上限（字节）
const RECONNECT_MS = Number(process.env.RECONNECT_MS) || 30000;      // 掉线后保留位置的时长
const PING_MS = 15000;           // 心跳间隔
const RATE_PER_SEC = 160;        // 每连接消息速率上限（快照 15Hz + 输入，远低于此）
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

/* ------------------------------------------------------------------ 静态文件 */
function serveStatic(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Method Not Allowed');
  }
  let urlPath;
  try {
    urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  } catch (e) {
    res.writeHead(400);
    return res.end('Bad Request');
  }
  if (urlPath === '/health') {
    const body = JSON.stringify({ ok: true, rooms: rooms.size, conns: conns.size, rss: Math.round(process.memoryUsage().rss / 1048576) });
    res.writeHead(200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
    return res.end(body);
  }
  if (urlPath === '/') urlPath = '/index.html';
  if (urlPath.indexOf('\0') !== -1) { res.writeHead(400); return res.end('Bad Request'); }
  const file = path.normalize(path.join(ROOT, urlPath));
  if (file !== ROOT && !file.startsWith(ROOT + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Forbidden');
  }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('404 Not Found');
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': 'no-cache',
    });
    if (req.method === 'HEAD') return res.end();
    const stream = fs.createReadStream(file);
    stream.on('error', () => { try { res.destroy(); } catch (e) { /* ignore */ } });
    stream.pipe(res);
  });
}

/* ------------------------------------------------------------------ 房间 */
const rooms = new Map();     // code -> room
const conns = new Set();     // 所有连接
let nextId = 1;

function makeCode() {
  for (let tries = 0; tries < 50; tries++) {
    let c = '';
    const bytes = crypto.randomBytes(5);
    for (let i = 0; i < 5; i++) c += CODE_CHARS[bytes[i] % CODE_CHARS.length];
    if (!rooms.has(c)) return c;
  }
  return null;
}

function roomInfo(room) {
  const players = [];
  for (const p of room.players.values()) {
    players.push({ id: p.id, name: p.name, char: p.char, ready: p.ready, on: p.on });
  }
  return { t: 'room', code: room.code, host: room.host, started: room.started, diff: room.diff || 'normal', players };
}

function sendRoom(room, msg, except) {
  for (const p of room.players.values()) {
    if (p.conn && p.conn !== except && p.conn.open) p.conn.send(msg);
  }
}

function cleanName(n) {
  n = String(n == null ? '' : n).replace(/[\u0000-\u001f\u007f<>]/g, '').trim();
  return Array.from(n).slice(0, 12).join('') || '幸存者';
}

function leaveRoom(conn, explicit) {
  const room = conn.room;
  if (!room) return;
  conn.room = null;
  const p = room.players.get(conn.id);
  if (!p) return;
  if (!explicit && room.started) {
    // 游戏中掉线：保留位置，等待重连
    p.conn = null;
    p.on = false;
    p.discAt = Date.now();
    p.conn = null;   // 先摘掉旧连接，避免掉线者自己收到 gone
    sendRoom(room, { t: 'gone', id: p.id, host: p.id === room.host }, p);
    return;
  }
  room.players.delete(p.id);
  if (p.id === room.host) {
    // 房主离开：游戏结束并提示其他成员
    sendRoom(room, { t: 'hostgone' }, p);
    room.players.delete(p.id);                                   // 房主自己不需要再收到提示
    for (const q of room.players.values()) { if (q.conn) { q.conn.room = null; } }
    rooms.delete(room.code);
    return;
  }
  if (room.players.size === 0) { rooms.delete(room.code); return; }
  if (room.started) sendRoom(room, { t: 'left', id: p.id }); else sendRoom(room, roomInfo(room));
}

function closeRoom(room, reason) {
  sendRoom(room, { t: 'hostgone', reason });
  for (const q of room.players.values()) { if (q.conn) q.conn.room = null; }
  rooms.delete(room.code);
}

setInterval(() => {
  const now = Date.now();
  for (const room of Array.from(rooms.values())) {
    for (const p of Array.from(room.players.values())) {
      if (p.on || !p.discAt) continue;
      if (now - p.discAt <= RECONNECT_MS) continue;
      room.players.delete(p.id);
      if (p.id === room.host) { closeRoom(room, 'timeout'); break; }
      sendRoom(room, { t: 'left', id: p.id });
      if (room.players.size === 0) { rooms.delete(room.code); break; }
    }
  }
}, Math.min(5000, Math.max(500, RECONNECT_MS / 4))).unref();

/* ------------------------------------------------------------------ WebSocket 连接 */
class Conn {
  constructor(socket) {
    this.sock = socket;
    this.buf = Buffer.alloc(0);
    this.frag = null;
    this.open = true;
    this.closed = false;
    this.alive = true;
    this.id = 0;
    this.room = null;
    this.token = '';
    this.tokens = RATE_PER_SEC;
    this.rateAt = Date.now();
    socket.setNoDelay(true);
    socket.on('data', (d) => this.onData(d));
    socket.on('end', () => this.onClose());      // 对端发送 FIN：升级后的 socket 不会再自动触发 close，必须显式处理
    socket.on('close', () => this.onClose());
    socket.on('error', () => this.onClose());
  }

  onData(d) {
    if (!this.open) return;
    this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
    for (;;) {
      if (this.buf.length < 2) return;
      const b0 = this.buf[0], b1 = this.buf[1];
      const fin = (b0 & 0x80) !== 0, op = b0 & 0x0f, masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f, off = 2;
      if (len === 126) {
        if (this.buf.length < 4) return;
        len = this.buf.readUInt16BE(2); off = 4;
      } else if (len === 127) {
        if (this.buf.length < 10) return;
        if (this.buf.readUInt32BE(2) !== 0) return this.close(1009, 'too big');
        len = this.buf.readUInt32BE(6); off = 10;
      }
      if (len > MAX_MSG) return this.close(1009, 'too big');
      if (!masked) return this.close(1002, 'unmasked');
      if (this.buf.length < off + 4 + len) return;
      const mask = this.buf.subarray(off, off + 4);
      off += 4;
      const payload = Buffer.allocUnsafe(len);
      for (let i = 0; i < len; i++) payload[i] = this.buf[off + i] ^ mask[i & 3];
      this.buf = this.buf.subarray(off + len);
      this.onFrame(fin, op, payload);
      if (!this.open) return;
    }
  }

  onFrame(fin, op, payload) {
    if (op === 0x8) return this.close(1000, '');
    if (op === 0x9) return this.sendFrame(0xA, payload);
    if (op === 0xA) { this.alive = true; return; }
    if (op === 0x1 || op === 0x2) {
      if (fin) return this.onMessage(payload.toString('utf8'));
      this.frag = payload;
      return;
    }
    if (op === 0x0 && this.frag) {
      this.frag = Buffer.concat([this.frag, payload]);
      if (this.frag.length > MAX_MSG) return this.close(1009, 'too big');
      if (fin) { const p = this.frag; this.frag = null; this.onMessage(p.toString('utf8')); }
      return;
    }
    this.close(1002, 'bad opcode');
  }

  writeRaw(head, payload) {
    try {
      this.sock.write(head);
      if (payload.length) this.sock.write(payload);
    } catch (e) { /* socket 已断开 */ }
  }

  sendFrame(op, payload) {
    if (!this.open || this.sock.destroyed) return;
    const len = payload.length;
    let head;
    if (len < 126) { head = Buffer.allocUnsafe(2); head[1] = len; }
    else if (len < 65536) { head = Buffer.allocUnsafe(4); head[1] = 126; head.writeUInt16BE(len, 2); }
    else { head = Buffer.allocUnsafe(10); head[1] = 127; head.writeUInt32BE(0, 2); head.writeUInt32BE(len, 6); }
    head[0] = 0x80 | op;
    this.writeRaw(head, payload);
  }

  send(obj) {
    this.sendFrame(0x1, Buffer.from(typeof obj === 'string' ? obj : JSON.stringify(obj), 'utf8'));
  }

  close(code, reason) {
    if (this.closed) return;
    const wasOpen = this.open;
    this.open = false;
    if (wasOpen && !this.sock.destroyed) {
      const r = Buffer.from(reason || '', 'utf8');
      const p = Buffer.allocUnsafe(2 + r.length);
      p.writeUInt16BE(code, 0);
      r.copy(p, 2);
      const head = Buffer.from([0x88, p.length]);
      this.writeRaw(head, p);
      try { this.sock.end(); } catch (e) { /* ignore */ }
    }
    this.onClose();
  }

  onClose() {
    if (this.closed) return;
    this.closed = true;
    this.open = false;
    try { this.sock.destroy(); } catch (e) { /* ignore */ }
    conns.delete(this);
    leaveRoom(this, false);
  }

  onMessage(text) {
    // 速率限制（令牌桶）
    const now = Date.now();
    this.tokens = Math.min(RATE_PER_SEC * 2, this.tokens + (now - this.rateAt) / 1000 * RATE_PER_SEC);
    this.rateAt = now;
    if (this.tokens < 1) return;
    this.tokens -= 1;

    let m;
    try { m = JSON.parse(text); } catch (e) { return; }
    if (!m || typeof m !== 'object' || typeof m.t !== 'string') return;
    try { this.handle(m); } catch (e) { /* 单条消息出错不影响连接 */ }
  }

  handle(m) {
    switch (m.t) {
      case 'hello': {
        if (this.id) return;
        this.id = nextId++;
        this.token = String(m.token || '').slice(0, 40) || crypto.randomBytes(8).toString('hex');
        this.send({ t: 'welcome', id: this.id, token: this.token });
        break;
      }
      case 'ping': this.send({ t: 'pong', ts: m.ts }); break;
      case 'create': {
        if (!this.id) return this.send({ t: 'err', m: '尚未握手' });
        if (this.room) leaveRoom(this, true);
        if (rooms.size >= MAX_ROOMS) return this.send({ t: 'err', m: '服务器房间已满' });
        const code = makeCode();
        if (!code) return this.send({ t: 'err', m: '无法生成房间码' });
        const room = { code, host: this.id, started: false, diff: 'normal', players: new Map() };
        room.players.set(this.id, { id: this.id, name: cleanName(m.name), char: 0, ready: true, on: true, conn: this, discAt: 0, token: this.token });
        rooms.set(code, room);
        this.room = room;
        this.send(roomInfo(room));
        break;
      }
      case 'join': {
        if (!this.id) return this.send({ t: 'err', m: '尚未握手' });
        const code = String(m.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
        const room = rooms.get(code);
        if (!room) return this.send({ t: 'err', m: '房间不存在或已结束' });
        if (this.room === room) return this.send(roomInfo(room));
        // 断线重连：同一 token 的掉线成员
        let slot = null;
        for (const p of room.players.values()) if (!p.on && p.token && p.token === this.token) slot = p;
        if (slot) {
          if (slot.conn && slot.conn !== this) slot.conn.room = null;
          slot.conn = this; slot.on = true; slot.discAt = 0;
          this.id = slot.id;          // 重连后沿用房间内的原 id，快照与输入都对得上
          this.room = room;
          this.send(Object.assign(roomInfo(room), { you: slot.id }));
          sendRoom(room, { t: 'back', id: slot.id }, slot);   // 重连者自己不需要这条
          return;
        }
        if (room.started) return this.send({ t: 'err', m: '游戏已开始，无法加入' });
        if (room.players.size >= MAX_PLAYERS) return this.send({ t: 'err', m: '房间已满（最多 ' + MAX_PLAYERS + ' 人）' });
        if (this.room) leaveRoom(this, true);
        room.players.set(this.id, { id: this.id, name: cleanName(m.name), char: 0, ready: true, on: true, conn: this, discAt: 0, token: this.token });
        this.room = room;
        this.send(roomInfo(room));
        sendRoom(room, roomInfo(room), this);
        break;
      }
      case 'lobby': {
        const room = this.room;
        if (!room || room.started) return;
        const p = room.players.get(this.id);
        if (!p) return;
        if (m.name != null) p.name = cleanName(m.name);
        if (m.char != null) p.char = Math.max(0, Math.min(15, Math.floor(Number(m.char) || 0)));
        if (m.ready != null) p.ready = !!m.ready;
        if (m.diff != null && room.host === this.id) room.diff = m.diff === 'hard' || m.diff === 'nightmare' ? m.diff : 'normal';   // 难度只有房主能改，改后整间同步
        sendRoom(room, roomInfo(room));
        break;
      }
      case 'start': {
        const room = this.room;
        if (!room || room.started || room.host !== this.id) return;
        room.started = true;
        const players = [];
        for (const p of room.players.values()) players.push({ id: p.id, name: p.name, char: p.char });
        sendRoom(room, { t: 'start', players, seed: crypto.randomBytes(4).readUInt32BE(0), diff: room.diff || 'normal' });
        break;
      }
      case 'relay': {            // 房主 -> 其他所有人（快照、构筑、选卡）
        const room = this.room;
        if (!room || !room.started || room.host !== this.id || !m.d) return;
        sendRoom(room, { t: 'relay', d: m.d }, this);
        break;
      }
      case 'act': {              // 其他玩家 -> 房主（输入、选卡）
        const room = this.room;
        if (!room || !room.started || !m.d) return;
        const host = room.players.get(room.host);
        if (host && host.conn && host.conn.open) host.conn.send({ t: 'act', from: this.id, d: m.d });
        break;
      }
      case 'rtc': {              // 语音信令（offer / answer / ICE）：只在同一房间内点对点转发
        const room = this.room;
        const to = Number(m.to) | 0;
        if (!room || !m.data || typeof m.data !== 'object' || to === this.id) return;
        const me = room.players.get(this.id);
        if (!me || !me.on) return;                                         // 发送者必须是本房间的在线成员
        const k = m.data.k;
        if (k !== 'o' && k !== 'a' && k !== 'c') return;                 // 只放行 offer / answer / candidate
        const p = room.players.get(to);
        if (!p || !p.on || !p.conn || !p.conn.open) return;              // 目标不在本房间或已掉线：直接丢弃
        p.conn.send({ t: 'rtc', from: this.id, data: m.data });
        break;
      }
      case 'again': {            // 房主结束一局后回到大厅
        const room = this.room;
        if (!room || !room.started || room.host !== this.id) return;
        room.started = false;
        sendRoom(room, roomInfo(room));
        break;
      }
      case 'leave': leaveRoom(this, true); this.send({ t: 'left' }); break;
      default: break;
    }
  }
}

/* ------------------------------------------------------------------ 启动 */
const server = http.createServer(serveStatic);

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  const upgrade = String(req.headers.upgrade || '').toLowerCase();
  const version = req.headers['sec-websocket-version'];
  if (upgrade !== 'websocket' || !key || version !== '13') {
    socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    return socket.destroy();
  }
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    'Sec-WebSocket-Accept: ' + accept + '\r\n\r\n'
  );
  const conn = new Conn(socket);
  conns.add(conn);
});

setInterval(() => {
  for (const c of Array.from(conns)) {
    if (!c.alive) { c.close(1001, 'timeout'); continue; }
    c.alive = false;
    c.sendFrame(0x9, Buffer.alloc(0));
  }
}, PING_MS).unref();

server.listen(PORT, () => {
  console.log('草原怪潮 已启动： http://localhost:' + PORT + '/');
  console.log('联机：同一局域网内的手机访问 http://<本机IP>:' + PORT + '/  （WebSocket 走同一端口）');
});

process.on('SIGINT', () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 500).unref(); });
process.on('SIGTERM', () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 500).unref(); });
