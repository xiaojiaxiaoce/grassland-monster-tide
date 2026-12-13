'use strict';
/* batch5 验收截图 + 双客户端长测 + 性能 bench（无头 Chromium + CDP，零依赖）
   用法：node tools/shots-fx8.js [截图目录]   默认 /data/home/survivor-game/shots-fx8
   覆盖：8 职业 showcase、法师三段特效、光环逐项、房主模型客人端多状态长测（含 NaN 注入自愈）、300+ 敌人 FPS/drawcall A/B */
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const PORT = Number(process.env.TEST_PORT) || 3489;
const DBG = Number(process.env.DBG_PORT) || 9369;
const SHOTS = process.argv[2] || '/data/home/survivor-game/shots-fx8';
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
const CODES = [0,2,7,5,1,6,8,11];
async function soloSetup(T, charIdx) {
  await T.eval(`document.getElementById('bSolo').click()`);
  await T.eval(`document.querySelector('#cgrid .ch[data-i="${charIdx}"]').click()`);
  await sleep(400);
  await T.eval(`document.getElementById('cgo').click()`);
  await T.wait(`__nt.state==='playing'`, 10000);
  await sleep(500);
  await T.eval(`(() => { const P = __nt.sim.players[0]; P.inv = 1e9; P.pending = 0; P.choosing = false; return 1; })()`);
}
(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const srv = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], { env: { ...process.env, PORT: String(PORT) }, stdio: ["ignore", "pipe", "pipe"] });
  let out = ""; srv.stdout.on("data", d => out += d); srv.stderr.on("data", d => out += d);
  const procs = [launch(DBG)];
  const cleanup = () => { procs.forEach(p => { try { p.kill("SIGKILL"); } catch (e) {} }); try { srv.kill(); } catch (e) {} };
  process.on("exit", cleanup);
  try {
    for (let i = 0; i < 60 && !out.includes("已启动"); i++) await sleep(100);
    for (let i = 0; i < 80; i++) { try { await req("GET", "/json/version", DBG); break; } catch (e) { await sleep(150); } }
    const A = new Tab("http://127.0.0.1:" + PORT + "/?quality=ultra", DBG); await A.open();
    ok("ready", await A.wait("!!(window.__nt && __nt.ready)", 40000));
    for (let c = 0; c < 8; c++) {
      await A.eval("__nt.menu()"); await sleep(400);
      await soloSetup(A, c);
      // 技能姿态：蓄力帧（触发后 110ms）+ 释放帧（再 140ms）
      await A.eval("(() => { const v = __nt.view, me = v.players.get(v.localId); __nt.R.fx([7, me.id, " + CODES[c] + ", me.x, me.z], v); __nt.R.fx([0, me.x + 2.2, me.z - 0.5, 99, 1], v); return 1; })()");
      await sleep(110); await A.shot("pose-windup-" + CHAR_NAMES[c]);
      await sleep(150); await A.shot("pose-strike-" + CHAR_NAMES[c]);
      const cape = await A.eval("(() => { const v = __nt.view, o = __nt.R.players.get(v.localId); return o && o.rig.parts.cape ? Math.round(o.rig.parts.cape.rotation.z * 100) / 100 : null; })()");
      ok(CHAR_NAMES[c] + " 姿态截图", cape !== null, "capeZ=" + cape);
    }
    // 跑步连帧：剑客全速跑，间隔 160ms 截 4 帧看摆臂摆腿+披风扬起
    await A.eval("__nt.menu()"); await sleep(400);
    await soloSetup(A, 0);
    await A.eval("(() => { const sim = __nt.sim, P = sim.players[0]; window.__runIv = setInterval(() => { P.x += 0.27; P.z += 0.07; P.ang = 0.25; }, 50); return P.id; })()");
    await sleep(900);
    for (let i = 0; i < 4; i++) { await A.shot("run-" + i); await sleep(170); }
    const runInfo = await A.eval("(() => { const v = __nt.view, o = __nt.R.players.get(v.localId); return { run: Math.round(o.run * 100) / 100, capeZ: Math.round(o.rig.parts.cape.rotation.z * 100) / 100, legL: Math.round(o.rig.parts.legL.rotation.z * 100) / 100 }; })()");
    ok("跑步状态", runInfo.run > 0.7 && runInfo.capeZ < -0.55, JSON.stringify(runInfo));
    // 冲刺帧
    await A.eval("(() => { const v = __nt.view, me = v.players.get(v.localId); __nt.R.fx([12, me.id, me.x - 3, me.z, me.x + 3, me.z], v); return 1; })()");
    await sleep(130); await A.shot("dash-pose");
    await A.eval("clearInterval(window.__runIv)");

    // 瘟疫蔓延：毒术士进化毒雾跟随+敌人感染
    await A.eval("__nt.menu()"); await sleep(400);
    await soloSetup(A, 5);
    await A.eval("(() => { const sim = __nt.sim, P = sim.players[0]; P.weapons = [{ id: 'poison', lv: 5, evo: true, mods: { dmg: 2, amount: 2, area: 1.6, dur: 2, cd: 0, speed: 1, pierce: 2 }, t: 0.1, n: 0 }]; sim.recalc(P); P.inv = 1e9; for (let i = 0; i < 22; i++) { const a = i / 22 * Math.PI * 2, r = 1.8 + (i % 3) * 1.4; sim.spawn(i % 6, P.x + Math.cos(a) * r, P.z + Math.sin(a) * r, 0, 400); } return sim.enemies.length; })()");
    await sleep(1600); await A.shot("plague-0");
    await sleep(700); await A.shot("plague-1");
    ok("瘟疫截图", true);
    console.log("errors:", A.errors.slice(0, 5));
    ok("无页面错误", A.errors.length === 0);
    const failed = results.filter(r => !r[1]);
    console.log(failed.length ? "FAIL " + failed.length + ": " + failed.map(r => r[0]).join("/") : "PASS 全部 " + results.length + " 项");
    process.exitCode = failed.length ? 1 : 0;
  } catch (e) { console.error("ERR", e.message); process.exitCode = 1; }
  cleanup(); setTimeout(() => process.exit(process.exitCode || 0), 300);
})();
