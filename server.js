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
const { pathToFileURL } = require('url');

const PORT = Number(process.env.PORT) || 3000;
const ROOT = path.join(__dirname, 'public');
const MAX_PLAYERS = 4;            // 每房间人数
const MAX_ROOMS = 200;           // 同时在线房间上限
const MAX_MSG = 256 * 1024;      // 单条 WebSocket 消息上限（字节）
const RECONNECT_MS = Number(process.env.RECONNECT_MS) || 180000;     // 掉线后保留席位+托管角色的宽限（3 分钟，手机切后台回来可续局）
const PING_MS = 10000;           // WebSocket ping 间隔（浏览器自动回 pong）
const HB_MS = 10000;             // 应用层心跳：每 10 秒发 {t:'hb'}，客户端原样回执
const HB_TIMEOUT_MS = Number(process.env.HB_TIMEOUT_MS) || RECONNECT_MS;   // 无入站超过宽限才判定断线（后台挂起期间不踢人）
const RATE_PER_SEC = 160;        // 每连接消息速率上限（快照 20Hz + 输入，远低于此）
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/* ---------------------------------------------------------- 服务器权威参数 */
const STEP = 1 / 60;             // 与 public/data.js 的 STEP 一致
const TICK_MS = 33;              // 每 33ms 跑约 2 步并广播一份快照（30Hz，降低输入量化延迟）
const MAX_STEPS = 6;             // 单次 tick 最多补 6 步，避免卡顿后雪崩
const OVER_GRACE_MS = 5000;      // sim.over 后继续发 5 秒快照再停 tick
const MAX_SIM_ROOMS = 40;        // 同时跑 sim 的房间上限（超过则拒绝新开局）
const CLIENT_VER = '20261213-9';   // 客户端版本门：旧缓存客户端与服务器模拟脱节（互看站桩），强制刷新
const DEFAULT_MODE = process.env.GAME_MODE === 'host' ? 'host' : process.env.GAME_MODE === 'server' ? 'server' : 'auto';   // 缺省 auto：开局前按打洞结果判定 host/server；GAME_MODE 可强制回退

// ESM 动态加载（public/sim.js 与 public/netcode.js 都是纯逻辑 ESM，可在 Node 里直接跑）
let Sim = null;
let newSlimState = null;
let slimSnapshot = null;
const modulesReady = Promise.all([
  import(pathToFileURL(path.join(ROOT, 'sim.js')).href),
  import(pathToFileURL(path.join(ROOT, 'netcode.js')).href),
]).then(([simMod, ncMod]) => {
  Sim = simMod.Sim;
  newSlimState = ncMod.newSlimState;
  slimSnapshot = ncMod.slimSnapshot;
}).catch((e) => {
  console.error('动态加载 sim.js / netcode.js 失败：' + (e && e.message));
});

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
  if (urlPath === '/diag') {
    const ray = String(req.headers['cf-ray'] || '');
    const body = JSON.stringify({ ray, colo: ray.split('-')[1] || '', country: req.headers['cf-ipcountry'] || '', proto: req.headers['x-forwarded-proto'] || '' });
    res.writeHead(200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
    return res.end(body);
  }
  if (urlPath === '/healthz') {
    let playing = 0;
    for (const r of rooms.values()) if (r.started && r.sim) playing++;
    const body = JSON.stringify({
      ok: true,
      rooms: rooms.size,
      playing,
      tickMsAvg: Math.round(tickMsAvg * 100) / 100,
      rssMB: Math.round(process.memoryUsage().rss / 1048576),
      uptime: Math.round(process.uptime()),
    });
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
      'Cache-Control': /\.(js|html)$/.test(file) ? 'no-store' : 'no-cache',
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
let tickingRooms = 0;        // 正在跑 sim tick 的房间数
let tickMsAvg = 0;           // tick 耗时滑动平均（毫秒）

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
  // mode = 当前生效模式（对局中 auto 已判定为 host/server；大厅里是建房选的 auto/host/server），reqMode = 建房选择
  return { t: 'room', code: room.code, host: room.host, started: room.started, diff: room.diff || 'normal', mode: effMode(room), reqMode: room.mode || 'auto', players };
}

function sendRoom(room, msg, except) {
  for (const p of room.players.values()) {
    if (p.conn && p.conn !== except && p.conn.open) p.conn.send(msg);
  }
}

/* 只发给某个房间成员（掉线/已关闭则丢弃） */
function sendPlayer(room, id, msg) {
  const p = room.players.get(id);
  if (p && p.conn && p.conn.open) p.conn.send(msg);
}

/* 生效模式：auto 房间开局判定后 finalMode 落定（局中不迁移）；未判定/强制模式用 room.mode */
function effMode(room) { return room.started && room.finalMode ? room.finalMode : (room.mode || 'auto'); }

/* 广播全队构筑（server 模式 start / 重连后） */
function broadcastBuild(room, P) {
  if (!room.sim || !P) return;
  sendRoom(room, { t: 'relay', d: room.sim.buildOf(P) });
}

/* 完整关键帧快照：把瘦身计数归零后取一份 f=1 的全量快照（重连补发用） */
function keyframeOf(room) {
  if (!room.sim || !room.slimSt) return null;
  room.slimSt.n = 0;                       // 下一次必然是关键帧
  return slimSnapshot(room.sim.snapshot(), room.slimSt);
}

/* 只停 tick（sim 保留：结算后仍允许重连看结果） */
function stopTick(room) {
  if (room.tick) {
    clearInterval(room.tick);
    room.tick = null;
    tickingRooms = Math.max(0, tickingRooms - 1);
  }
  room.acc = 0;
}

/* 停 tick 并销毁 sim（保留房间对象） */
function stopSim(room) {
  stopTick(room);
  room.sim = null;
  room.slimSt = null;
  room.overAt = 0;
}

/* 删除房间并摘掉所有连接 */
function deleteRoom(room) {
  stopSim(room);
  for (const q of room.players.values()) { if (q.conn) q.conn.room = null; }
  rooms.delete(room.code);
}

/* 房主转移：在线成员中 id 最小者（server 模式） */
function transferHost(room) {
  let best = null;
  for (const q of room.players.values()) {
    if (!q.on || q.id === room.host) continue;
    if (!best || q.id < best.id) best = q;
  }
  if (!best) return false;
  room.host = best.id;
  if (room.sim) {
    room.sim.hostId = best.id;
    for (const P of room.sim.players) P.isHost = P.id === best.id;
  }
  sendRoom(room, roomInfo(room));
  return true;
}

/* 一帧服务器权威模拟：累积真实时间 → 最多补 6 步 → 20Hz 广播瘦身快照 */
function tickRoom(room) {
  const sim = room.sim;
  if (!room.started || !sim) { stopSim(room); return; }
  const t0 = process.hrtime.bigint();
  const now = Date.now();
  let dt = (now - room.lastTick) / 1000;
  room.lastTick = now;
  if (!(dt > 0)) dt = 0;
  if (dt > 0.25) dt = 0.25;                // 进程卡死/系统休眠后不追太多
  if (!sim.over) {
    room.acc += dt;
    let steps = 0;
    while (room.acc >= STEP && steps < MAX_STEPS) {
      sim.step(STEP);
      room.acc -= STEP;
      steps++;
    }
    if (room.acc > STEP * MAX_STEPS) room.acc = STEP * MAX_STEPS;
  } else {
    room.acc = 0;
  }
  // 广播：玩家小包 30Hz（位置不站桩）+ 世界快照自适应降频（密集 15/10Hz）+ 按玩家兴趣半径过滤 + 背压丢过期包
  room.snapN = (room.snapN || 0) + 1;
  const full = sim.snapshot();
  const mini = { t: 'relay', d: { t: 'p', ms: full.ms, P: full.P } };
  const every = sim.enemies.length > 260 ? 3 : sim.enemies.length > 140 ? 2 : 1;
  const worldDue = room.snapN % every === 0 || sim.over;
  for (const p of room.players.values()) {
    if (!p.conn || !p.conn.open) continue;
    p.conn.send(mini, true);
    if (!worldDue) continue;
    if (!p.slimSt) p.slimSt = newSlimState();
    const me = sim.pm.get(p.id);
    const view = me && !me.gone ? { x: me.x, z: me.z, r: 31 } : null;
    p.conn.send({ t: 'relay', d: slimSnapshot(full, p.slimSt, view) }, true);
  }
  if (sim.over) {
    if (!room.overAt) room.overAt = now;
    if (now - room.overAt >= OVER_GRACE_MS) stopTick(room);   // 结算快照发满 5 秒后停 tick；sim 保留，房间等 again
  }
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  tickMsAvg = tickMsAvg ? tickMsAvg * 0.95 + ms * 0.05 : ms;
}

/* 开始 server 模式 tick（调用前 room.sim / room.slimSt 必须已建好） */
function startTick(room) {
  if (room.tick) return;
  room.acc = 0;
  room.lastTick = Date.now();
  room.overAt = 0;
  room.tick = setInterval(() => {
    try { tickRoom(room); } catch (e) { console.error('tick 错误：' + (e && e.stack || e)); }
  }, TICK_MS);
  tickingRooms++;
}

/* 断线原因：一行 JSON 日志 */
function logDisc(conn, room) {
  console.log(JSON.stringify({
    ev: 'disc',
    code: conn.closeCode || 0,
    reason: conn.closeReason || '',
    room: room ? room.code : '',
    id: conn.id,
    host: !!(room && room.host === conn.id),
    started: !!(room && room.started),
  }));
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

  if (effMode(room) === 'server' && room.started) {
    if (!explicit) {
      // 服务器权威模式掉线：保留席位 3 分钟，角色由服务器托管（站立无敌、不输出），对局继续
      p.conn = null;
      p.on = false;
      p.discAt = Date.now();
      if (room.sim && room.sim.setAway) room.sim.setAway(p.id, true);
      else if (room.sim) room.sim.removePlayer(p.id);
      sendRoom(room, { t: 'gone', id: p.id, host: p.id === room.host }, p);
      return;                       // 房主掉线不关房、不立即转移：等宽限超时
    }
    if (p.id === room.host) {
      // 房主 explicit leave 且对局中：自愿离开，移除成员并立即转移房主（对局继续）
      room.players.delete(p.id);
      if (room.sim) room.sim.removePlayer(p.id);
      sendRoom(room, { t: 'gone', id: p.id, host: true }, p);
      if (!transferHost(room)) {
        let online = false;
        for (const q of room.players.values()) if (q.on) online = true;
        if (!online) deleteRoom(room);
      }
      return;
    }
    // 普通成员 explicit leave：立即移除
    room.players.delete(p.id);
    if (room.sim) room.sim.removePlayer(p.id);
    if (room.players.size === 0) { deleteRoom(room); return; }
    sendRoom(room, { t: 'left', id: p.id });
    return;
  }

  /* ---------------- host 模式：以下保持旧行为完全不变 ---------------- */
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
  deleteRoom(room);
}

setInterval(() => {
  const now = Date.now();
  for (const room of Array.from(rooms.values())) {
    for (const p of Array.from(room.players.values())) {
      if (p.on || !p.discAt) continue;
      if (now - p.discAt <= RECONNECT_MS) continue;
      room.players.delete(p.id);

      if (effMode(room) === 'server' && room.started) {
        if (room.sim) room.sim.removePlayer(p.id);
        const wasHost = p.id === room.host;
        sendRoom(room, { t: 'left', id: p.id });
        if (wasHost && !transferHost(room)) {
          // 没有在线成员可接任：直接清房
          deleteRoom(room);
          break;
        }
        let online = false;
        for (const q of room.players.values()) if (q.on) online = true;
        if (room.players.size === 0 || !online) { deleteRoom(room); break; }
        continue;
      }

      /* host 模式：房主超时关房，保持旧行为 */
      if (p.id === room.host) { closeRoom(room, 'timeout'); break; }
      sendRoom(room, { t: 'left', id: p.id });
      if (room.players.size === 0) { deleteRoom(room); break; }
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
    this.lastSeen = Date.now();      // 最后一次入站消息（应用层心跳保活用）
    this.closeCode = 0;              // 记录关闭码 / 原因，断线日志用
    this.closeReason = '';
    socket.setNoDelay(true);
    socket.on('data', (d) => this.onData(d));
    // 对端发送 FIN：升级后的 socket 不会再自动触发 close，必须显式处理
    socket.on('end', () => { if (!this.closeCode) { this.closeCode = 1006; this.closeReason = 'sock-end'; } this.onClose(); });
    socket.on('close', () => { if (!this.closeCode) { this.closeCode = 1006; this.closeReason = 'sock-close'; } this.onClose(); });
    socket.on('error', () => { if (!this.closeCode) { this.closeCode = 1006; this.closeReason = 'sock-error'; } this.onClose(); });
  }

  onData(d) {
    if (!this.open) return;
    this.lastSeen = Date.now();       // 任何入站字节都算活（含浏览器自动回 pong / 应用层 hb 回执）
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
    if (op === 0x8) {
      // 解析客户端关闭帧的 code / reason（0x8 帧前两字节为 code，其余为 UTF-8 原因）
      const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1005;
      const reason = payload.length > 2 ? payload.subarray(2).toString('utf8') : '';
      this.closeCode = code;
      this.closeReason = reason || 'peer-close';
      return this.close(code, reason);
    }
    if (op === 0x9) return this.sendFrame(0xA, payload);
    if (op === 0xA) { this.alive = true; this.lastSeen = Date.now(); return; }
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

  send(obj, droppable) {
    // 背压：慢客户端队列积压时丢弃过期快照（只留最新），避免 ping/位置被旧包堵在 TCP 队列里
    if (droppable && this.sock.writableLength > 49152) { this.dropped = (this.dropped || 0) + 1; return; }
    this.sendFrame(0x1, Buffer.from(typeof obj === 'string' ? obj : JSON.stringify(obj), 'utf8'));
  }

  close(code, reason) {
    if (this.closed) return;
    this.closeCode = code || this.closeCode || 1000;
    this.closeReason = reason || this.closeReason || '';
    const wasOpen = this.open;
    this.open = false;
    if (wasOpen && !this.sock.destroyed) {
      const r = Buffer.from(reason || '', 'utf8');
      const p = Buffer.allocUnsafe(2 + r.length);
      p.writeUInt16BE(code === 1005 || code === 1006 ? 1000 : code, 0);   // 1005/1006 只用于本地记录，不能写进关闭帧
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
    const room = this.room;
    conns.delete(this);
    logDisc(this, room);             // 断线原因：一行 JSON（code / reason / 房间 / 身份 / 是否开局）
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
        this.ver = String(m.ver || 'old');
        console.log(JSON.stringify({ ev: 'hello', ver: this.ver }));
        if (this.ver !== CLIENT_VER) { this.send({ t: 'err', m: '游戏已更新，请刷新页面后再进房（旧版本会与队友画面脱节）' }); return this.close(4001, 'stale-client'); }
        this.id = nextId++;
        this.token = String(m.token || '').slice(0, 40) || crypto.randomBytes(8).toString('hex');
        this.send({ t: 'welcome', id: this.id, token: this.token });
        break;
      }
      case 'ping': this.send({ t: 'pong', ts: m.ts }); break;
      case 'hb': break;          // 应用层心跳回执：到达即算活（onData 已刷新 lastSeen）
      case 'create': {
        if (!this.id) return this.send({ t: 'err', m: '尚未握手' });
        if (this.room) leaveRoom(this, true);
        if (rooms.size >= MAX_ROOMS) return this.send({ t: 'err', m: '服务器房间已满' });
        const code = makeCode();
        if (!code) return this.send({ t: 'err', m: '无法生成房间码' });
        // 显式 mode 优先；缺省/非法按服务器默认（GAME_MODE=host 时回退旧模式）
        const mode = m.mode === 'host' || m.mode === 'server' || m.mode === 'auto' ? m.mode : DEFAULT_MODE;
        const room = {
          code, host: this.id, started: false, diff: 'normal', players: new Map(),
          mode, finalMode: '', sim: null, slimSt: null, tick: null, acc: 0, lastTick: 0, overAt: 0,
        };
        room.players.set(this.id, { id: this.id, name: cleanName(m.name), char: 0, ready: true, on: true, conn: this, discAt: 0, token: this.token });
        rooms.set(code, room);
        this.room = room;
        console.log(JSON.stringify({ ev: 'create', room: code, mode, ver: this.ver }));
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
          // 服务器权威对局中重连：清托管（位置/血量/构筑原样）+ 补发全队 build + 完整关键帧快照
          if (effMode(room) === 'server' && room.started && room.sim) {
            const cur = room.sim.pm.get(slot.id);
            if (cur && !cur.gone && room.sim.setAway) room.sim.setAway(slot.id, false);
            else room.sim.addPlayer({ id: slot.id, name: slot.name, char: slot.char });
            for (const P of room.sim.players) {
              if (!P.gone) this.send({ t: 'relay', d: room.sim.buildOf(P) });
            }
            slot.slimSt = newSlimState();
            const meP = room.sim.pm.get(slot.id);
            const full = slimSnapshot(room.sim.snapshot(), slot.slimSt, meP ? { x: meP.x, z: meP.z, r: 31 } : null);
            this.send({ t: 'relay', d: full });
          }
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
        if (m.char != null) p.char = Math.max(0, Math.min(7, Math.floor(Number(m.char) || 0)));   // CHARS 只有 8 个职业
        if (m.ready != null) p.ready = !!m.ready;
        if (m.diff != null && room.host === this.id) room.diff = m.diff === 'hard' || m.diff === 'nightmare' ? m.diff : 'normal';   // 难度只有房主能改，改后整间同步
        sendRoom(room, roomInfo(room));
        break;
      }
      case 'start': {
        const room = this.room;
        if (!room || room.started || room.host !== this.id) return;
        // auto 房间：房主开局前完成打洞判定并带最终 mode，服务器校验后落定（局中不迁移）；
        // 强制 host/server 房间忽略客户端声称的 mode，一律按建房选择
        let finalMode = room.mode;
        if (room.mode === 'auto') {
          if (m.mode !== 'host' && m.mode !== 'server') return this.send({ t: 'err', m: '直连检测未完成，请稍后再开始' });
          finalMode = m.mode;
        }
        room.finalMode = finalMode;
        if (finalMode === 'server') {
          if (!Sim || !newSlimState || !slimSnapshot) return this.send({ t: 'err', m: '模拟模块未就绪，请稍后重试' });
          if (tickingRooms >= MAX_SIM_ROOMS) return this.send({ t: 'err', m: '服务器负载已满，请稍后再开' });
          room.started = true;
          const players = [];
          for (const p of room.players.values()) players.push({ id: p.id, name: p.name, char: p.char });
          const seed = crypto.randomBytes(4).readUInt32BE(0);
          sendRoom(room, { t: 'start', players, seed, diff: room.diff || 'normal', mode: 'server' });
          stopSim(room);                       // 保险：清掉上一局残留
          try {
            room.sim = new Sim({
              players, hostId: room.host, seed,
              view: { hw: 14, hd: 26 }, diff: room.diff || 'normal',
              hostPause: false,                // 服务器权威：房主选卡不暂停世界
            });
          } catch (e) {
            // 初始化失败：回大厅，避免卡在 started 但没有 sim 的状态
            room.started = false;
            room.finalMode = '';
            room.sim = null;
            room.slimSt = null;
            console.error('sim 初始化失败：' + (e && e.stack || e));
            sendRoom(room, roomInfo(room));
            return this.send({ t: 'err', m: '对局初始化失败，请重试' });
          }
          room.slimSt = newSlimState();
          room.sim.onBuild = (P) => broadcastBuild(room, P);
          room.sim.onOffer = (P) => sendPlayer(room, P.id, { t: 'relay', d: room.sim.offerOf(P) });
          for (const P of room.sim.players) if (!P.gone) broadcastBuild(room, P);
          startTick(room);
          break;
        }
        room.started = true;
        const players = [];
        for (const p of room.players.values()) players.push({ id: p.id, name: p.name, char: p.char });
        sendRoom(room, { t: 'start', players, seed: crypto.randomBytes(4).readUInt32BE(0), diff: room.diff || 'normal', mode: 'host' });
        break;
      }
      case 'relay': {            // host 生效模式：房主 -> 客人（快照、构筑、选卡）；server 生效模式忽略。to 定向只发一人（逐客人瘦身/选卡）
        const room = this.room;
        if (!room || effMode(room) !== 'host') return;
        if (!room.started || room.host !== this.id || !m.d || typeof m.d !== 'object') return;
        const drop = m.d.t === 's' || m.d.t === 'p';   // 快照/小包可丢过期包（背压），构筑/选卡不可丢
        const to = Number(m.to) | 0;
        if (to) {
          const p = room.players.get(to);
          if (p && p.id !== this.id && p.conn && p.conn.open) p.conn.send({ t: 'relay', d: m.d }, drop);
        } else {
          for (const p of room.players.values()) if (p.conn && p.conn !== this && p.conn.open) p.conn.send({ t: 'relay', d: m.d }, drop);
        }
        break;
      }
      case 'act': {              // host 模式：其他玩家 -> 房主；server 模式：服务器直接应用
        const room = this.room;
        if (!room || !room.started) return;
        if (effMode(room) === 'server') {
          const sim = room.sim;
          const me = room.players.get(this.id);
          if (!sim || !me || !me.on) return;
          const d = m.d;
          if (!d || typeof d !== 'object') return;
          if (d.t === 'i') {                          // 摇杆输入：有限数并钳制到 [-1,1]
            const x = Number(d.x), z = Number(d.z);
            sim.setInput(this.id, Number.isFinite(x) ? Math.max(-1, Math.min(1, x)) : 0, Number.isFinite(z) ? Math.max(-1, Math.min(1, z)) : 0);
          } else if (d.t === 'd') {                   // 冲刺 / 闪现
            const k = Number(d.k);
            sim.dash(this.id, Number.isFinite(k) ? (k | 0) : 0);
          } else if (d.t === 'p') {                   // 选卡
            const i = Number(d.i);
            sim.pick(this.id, Number.isFinite(i) ? (i | 0) : 0);
          } else if (d.t === 'r') {                   // 重随
            sim.reroll(this.id);
          } else if (d.t === 's') {                   // 跳过
            sim.skip(this.id);
          }
          return;
        }
        if (!m.d) return;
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
        stopSim(room);           // server 模式：停 tick、销毁 sim，保留房间等 again
        room.started = false;
        room.finalMode = '';     // 回大厅恢复 auto，下一局重新判定
        sendRoom(room, roomInfo(room));
        break;
      }
      case 'againReq': {         // 队友请求再来一局：只转给房主，由房主决定是否带全员回大厅（队友不能自己重置房间）
        const room = this.room;
        if (!room || !room.started || room.host === this.id) return;    // 只有对局进行中房间里的非房主成员能发
        const me = room.players.get(this.id);
        if (!me || !me.on) return;                                       // 发送者必须是本房间的在线成员
        const now = Date.now();
        if (now - (me.againAt || 0) < 1000) return;                      // 每秒最多提醒房主一次
        me.againAt = now;
        const host = room.players.get(room.host);
        if (host && host.conn && host.conn.open) host.conn.send({ t: 'againReq', from: this.id, name: me.name });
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
  const now = Date.now();
  for (const c of Array.from(conns)) {
    // 手机切后台 ws 被系统挂起、pong 停发：宽限内不踢人（旧版无 pong 约 10-20 秒就 close，
    // 是「挂后台一会就显示断开」的主因）；超过宽限无任何入站才断开，席位再保留宽限等重连。
    if (now - c.lastSeen > HB_TIMEOUT_MS) { c.close(1001, 'ws-timeout'); continue; }
    c.alive = false;
    c.sendFrame(0x9, Buffer.alloc(0));
  }
}, PING_MS).unref();

/* 应用层心跳：每 10 秒发 {t:'hb'}；超过宽限无任何入站消息则断开并记录原因 */
setInterval(() => {
  const now = Date.now();
  for (const c of Array.from(conns)) {
    if (now - c.lastSeen > HB_TIMEOUT_MS) { c.close(4000, 'hb-timeout'); continue; }
    if (c.id) c.send({ t: 'hb', ts: now });
  }
}, Math.min(HB_MS, Math.max(100, HB_TIMEOUT_MS / 2))).unref();

// 先加载 sim.js / netcode.js 再开始监听（host 模式不依赖它们，加载失败也照常启动）
modulesReady.then(() => {
  server.listen(PORT, () => {
    console.log('草原怪潮 已启动： http://localhost:' + PORT + '/');
    console.log('联机：同一局域网内的手机访问 http://<本机IP>:' + PORT + '/  （WebSocket 走同一端口）');
    console.log('默认房间模式：' + DEFAULT_MODE + (Sim ? '（sim.js 已加载）' : '（sim.js 未加载）'));
  });
});

process.on('SIGINT', () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 500).unref(); });
process.on('SIGTERM', () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 500).unref(); });
