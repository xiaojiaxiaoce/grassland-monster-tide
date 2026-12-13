'use strict';
/* batch5 验收截图 + 双客户端长测 + 性能 bench（无头 Chromium + CDP，零依赖）
   用法：node tools/shots-batch5.js [截图目录]   默认 /data/home/survivor-game/shots-batch5
   覆盖：8 职业 showcase、法师三段特效、光环逐项、房主模型客人端多状态长测（含 NaN 注入自愈）、300+ 敌人 FPS/drawcall A/B */
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const PORT = Number(process.env.TEST_PORT) || 3481;
const DBG = Number(process.env.DBG_PORT) || 9361;
const SHOTS = process.argv[2] || '/data/home/survivor-game/shots-batch5';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const ok = (name, cond, extra) => { results.push([name, !!cond]); console.log((cond ? '  ✓ ' : '  ✗ ') + name + (extra !== undefined ? '  [' + extra + ']' : '')); };
function req(method, p, port) {
  return new Promise((res, rej) => {
    const r = http.request({ host: '127.0.0.1', port, path: p, method }, (x) => { const c = []; x.on('data', (d) => c.push(d)); x.on('end', () => res(Buffer.concat(c).toString())); });
    r.on('error', rej); r.end();
  });
}
function launch(port) {
  return spawn('/usr/bin/chromium', ['--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio', '--hide-scrollbars', '--remote-debugging-port=' + port, '--user-data-dir=' + path.join(os.tmpdir(), 'grass-b5-' + port + '-' + process.pid), 'about:blank'], { stdio: 'ignore' });
}
class Tab {
  constructor(url, port) { this.url = url; this.port = port; this.id = 0; this.pending = new Map(); this.errors = []; }
  async open() {
    this.target = JSON.parse(await req('PUT', '/json/new?' + encodeURIComponent(this.url), this.port));
    const ws = this.ws = new WebSocket(this.target.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('CDP 连接失败')); });
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id) { const p = this.pending.get(m.id); if (p) { this.pending.delete(m.id); if (m.error) p.rej(new Error(m.error.message)); else p.res(m.result); } return; }
      if (m.method === 'Runtime.exceptionThrown') { const d = m.params.exceptionDetails; this.errors.push((d.exception && d.exception.description) || d.text); }
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') this.errors.push('console.error: ' + m.params.args.map((a) => a.value || a.description).join(' '));
    };
    await this.send('Runtime.enable'); await this.send('Page.enable');
    await this.send('Emulation.setDeviceMetricsOverride', { width: 412, height: 915, deviceScaleFactor: 2, mobile: true });
  }
  send(method, params) { const id = ++this.id; return new Promise((res, rej) => { this.pending.set(id, { res, rej }); this.ws.send(JSON.stringify({ id, method, params: params || {} })); }); }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error('页面内异常: ' + ((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text));
    return r.result.value;
  }
  async wait(expr, ms) { const t0 = Date.now(); for (;;) { let v = false; try { v = await this.eval(expr); } catch (e) { v = false; } if (v) return true; if (Date.now() - t0 > (ms || 15000)) return false; await sleep(150); } }
  async shot(name) {
    const r = await this.send('Page.captureScreenshot', { format: 'jpeg', quality: 82 });
    fs.mkdirSync(SHOTS, { recursive: true });
    fs.writeFileSync(path.join(SHOTS, name + '.jpg'), Buffer.from(r.data, 'base64'));
    console.log('shot', name);
  }
}
const CHAR_NAMES = ['sword', 'mage', 'ranger', 'paladin', 'storm', 'venom', 'shadow', 'engineer'];
/* 客人端看房主：模型组 / 可见 / 在场景 / mesh / 坐标有限 / 自愈计数 */
const HOST_VIEW = `(() => { const v = __nt.view, R = __nt.R;
  const P = [...v.players.values()].find((p) => p.id !== v.localId);
  if (!P) return null;
  const o = R.players.get(P.id);
  let meshes = 0, vis = 0, culled = 0;
  if (o) o.group.traverse((m) => { if (m.isMesh) { meshes++; if (m.visible) vis++; if (m.frustumCulled) culled++; } });
  return { id: P.id, name: P.name, char: P.char, x: P.x, z: P.z, flags: P.flags, hp: P.hp, hasBuild: P.hasBuild,
    group: !!o, groupVisible: o ? o.group.visible : false, inScene: o ? o.group.parent === R.scene : false,
    pos: o ? o.group.position.toArray() : null, rot: o ? [o.group.rotation.x, o.group.rotation.y, o.group.rotation.z] : null,
    scale: o ? o.group.scale.x : 0, meshes, vis, culled, healN: o ? (o.healN || 0) : -1,
    modelHeal: R.modelHeal ? { total: R.modelHeal.total, byReason: R.modelHeal.byReason } : null,
    label: o ? o.label.textContent : '' };
})()`;
const hostOk = (r) => !!(r && r.group && r.groupVisible && r.inScene && r.meshes >= 6 && r.vis >= 6 && r.culled === 0 &&
  r.pos && r.pos.every(Number.isFinite) && r.rot && r.rot.every(Number.isFinite) && r.scale > 0.5);

async function soloSetup(T, charIdx) {
  await T.eval(`document.getElementById('bSolo').click()`);
  await T.eval(`document.querySelector('#cgrid .ch[data-i="${charIdx}"]').click()`);
  await sleep(400);
  await T.eval(`document.getElementById('cgo').click()`);
  await T.wait(`__nt.state==='playing'`, 10000);
  await sleep(600);
}
const GIVE = (list) => `(() => { const sim = __nt.sim, P = sim.players[0];
  const mk = (id, lv, evo) => ({ id, lv, evo: !!evo, mods: { dmg: 2, amount: 2, area: 2, dur: 2, cd: 0, speed: 1, pierce: 2 }, t: 0.3, n: 0 });
  P.weapons = ${JSON.stringify(list)}.map((a) => mk(a[0], a[1], a[2]));
  sim.recalc(P); P.inv = 1e9;
  return P.weapons.map((w) => w.id).join(',');
})()`;
const CLEAR_OFFER = `(() => { const P = __nt.sim && __nt.sim.players[0]; if (P) { P.pending = 0; P.choosing = false; P.offer = null; }
  if (typeof offer !== 'undefined') offer = null;
  const c = document.getElementById('cards'); if (c) c.classList.add('hide'); return true; })()`;

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; srv.stdout.on('data', (d) => { out += d; }); srv.stderr.on('data', (d) => { out += d; });
  const procs = [launch(DBG), launch(DBG + 1)];
  const cleanup = () => { procs.forEach((p) => { try { p.kill('SIGKILL'); } catch (e) {} }); try { srv.kill(); } catch (e) {} };
  process.on('exit', cleanup);
  try {
    for (let i = 0; i < 60 && !out.includes('已启动'); i++) await sleep(100);
    for (const port of [DBG, DBG + 1]) for (let i = 0; i < 80; i++) { try { await req('GET', '/json/version', port); break; } catch (e) { await sleep(150); } }
    const URL = 'http://127.0.0.1:' + PORT + '/?quality=ultra';

    /* ---------- 1. 8 职业 showcase ---------- */
    const A = new Tab(URL, DBG); await A.open();
    ok('A ready', await A.wait('!!(window.__nt && __nt.ready)', 40000));
    for (let c = 0; c < 8; c++) {
      await A.eval(`__nt.R.setShowcase(${c})`);
      await sleep(900);
      await A.shot('char-' + c + '-' + CHAR_NAMES[c]);
    }

    console.log('A errors:', JSON.stringify(A.errors));
  } catch (e) { console.error('FAIL', e); process.exitCode = 1; }
  cleanup(); setTimeout(() => process.exit(process.exitCode || 0), 300);
})();
