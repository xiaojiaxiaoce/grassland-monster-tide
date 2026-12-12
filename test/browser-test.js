'use strict';
// 端到端自测：无头 Chromium + DevTools 协议（零依赖，需要 Node ≥ 22 的全局 WebSocket）。
// 覆盖：载入、单人流程、升级选卡、联机（房主 + 客户端）、房主选卡全队暂停、客户端预测、断线重连，并保存截图。
//   node test/browser-test.js [截图目录]
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const PORT = Number(process.env.TEST_PORT) || 3458;
const DBG = Number(process.env.DBG_PORT) || 9333;
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'nt-shots');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const ok = (name, cond, extra) => { results.push([name, !!cond]); console.log((cond ? '  ✓ ' : '  ✗ ') + name + (extra !== undefined ? '  [' + extra + ']' : '')); };

function findChrome() {
  return [process.env.CHROME, '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => p && fs.existsSync(p));
}
function req(method, p, port) {
  return new Promise((res, rej) => {
    const r = http.request({ host: '127.0.0.1', port: port || DBG, path: p, method }, (x) => { const c = []; x.on('data', (d) => c.push(d)); x.on('end', () => res(Buffer.concat(c).toString())); });
    r.on('error', rej); r.end();
  });
}
function launchChrome(port) {
  const proc = spawn(findChrome(), ['--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio', '--hide-scrollbars',
    '--remote-debugging-port=' + port, '--user-data-dir=' + path.join(os.tmpdir(), 'nt-chrome-' + port + '-' + process.pid), 'about:blank'], { stdio: 'ignore' });
  return proc;
}

class Tab {
  constructor(url, port) { this.url = url; this.port = port || DBG; this.id = 0; this.pending = new Map(); this.errors = []; this.wsCount = 0; }
  async open() {
    this.target = JSON.parse(await req('PUT', '/json/new?' + encodeURIComponent(this.url), this.port));
    const ws = this.ws = new WebSocket(this.target.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('CDP 连接失败')); });
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id) { const p = this.pending.get(m.id); if (p) { this.pending.delete(m.id); if (m.error) p.rej(new Error(m.error.message)); else p.res(m.result); } return; }
      if (m.method === 'Runtime.exceptionThrown') { const d = m.params.exceptionDetails; this.errors.push((d.exception && d.exception.description) || d.text); }
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') this.errors.push('console.error: ' + m.params.args.map((a) => a.value || a.description).join(' '));
      if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') this.errors.push('log: ' + m.params.entry.text + ' ' + (m.params.entry.url || ''));
      if (m.method === 'Network.webSocketCreated') this.wsCount++;
    };
    await this.send('Runtime.enable'); await this.send('Page.enable'); await this.send('Log.enable'); await this.send('Network.enable');
    await this.send('Emulation.setDeviceMetricsOverride', { width: 412, height: 915, deviceScaleFactor: 2, mobile: true });
  }
  send(method, params) { const id = ++this.id; return new Promise((res, rej) => { this.pending.set(id, { res, rej }); this.ws.send(JSON.stringify({ id, method, params: params || {} })); }); }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error('页面内异常: ' + ((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text));
    return r.result.value;
  }
  async wait(expr, ms) { const t0 = Date.now(); for (;;) { let v = false; try { v = await this.eval(expr); } catch (e) { v = false; } if (v) return true; if (Date.now() - t0 > (ms || 15000)) return false; await sleep(150); } }
  async shot(name) { const r = await this.send('Page.captureScreenshot', { format: 'png' }); const f = path.join(SHOTS, name + '.png'); fs.writeFileSync(f, Buffer.from(r.data, 'base64')); return f; }
}

(async () => {
  const chrome = findChrome();
  if (!chrome) { console.log('未找到 Chromium/Chrome，跳过浏览器自测（可用环境变量 CHROME 指定路径）'); process.exit(0); }
  if (typeof WebSocket === 'undefined') { console.log('Node 版本过低（需要 ≥ 22 的全局 WebSocket），跳过浏览器自测'); process.exit(0); }
  fs.mkdirSync(SHOTS, { recursive: true });
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: Object.assign({}, process.env, { PORT: String(PORT) }), stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  srv.stdout.on('data', (d) => { out += d; }); srv.stderr.on('data', (d) => { out += d; });
  const procs = [launchChrome(DBG), launchChrome(DBG + 1)];
  const cleanup = () => { for (const p of procs) { try { p.kill('SIGKILL'); } catch (e) { /* ignore */ } } try { srv.kill(); } catch (e) { /* ignore */ } };
  let stat = null;
  process.on('exit', cleanup);
  try {
    for (let i = 0; i < 60 && !out.includes('已启动'); i++) await sleep(100);
    for (const port of [DBG, DBG + 1]) for (let i = 0; i < 80; i++) { try { await req('GET', '/json/version', port); break; } catch (e) { await sleep(150); } }

    console.log('— 单人 —');
    const URL = 'http://127.0.0.1:' + PORT + '/';
    const A = new Tab(URL); await A.open();
    ok('页面载入并完成初始化', await A.wait('!!(window.__nt && window.__nt.ready)', 40000));
    ok('主菜单可见且标题正确', await A.eval(`!document.getElementById('menu').classList.contains('hide') && document.title.includes('草原怪潮')`));
    await sleep(800); await A.shot('01-menu');
    await A.eval(`document.getElementById('bSolo').click()`);
    ok('选角界面 8 个角色', (await A.eval(`document.querySelectorAll('#cgrid .ch').length`)) === 8);
    await A.eval(`document.querySelector('#cgrid .ch[data-i="4"]').click()`);
    await sleep(600); await A.shot('02-charsel');
    await A.eval(`document.getElementById('cgo').click()`);
    ok('进入单人游戏', await A.wait(`__nt.state === 'playing' && __nt.mode === 'solo'`, 6000));
    await sleep(1500);
    const p0 = await A.eval(`({x: __nt.sim.players[0].x, z: __nt.sim.players[0].z})`);
    await A.eval(`window.dispatchEvent(new KeyboardEvent('keydown', {code:'KeyD'}))`);
    await sleep(1200);
    const p1 = await A.eval(`({x: __nt.sim.players[0].x, z: __nt.sim.players[0].z})`);
    await A.eval(`window.dispatchEvent(new KeyboardEvent('keyup', {code:'KeyD'}))`);
    ok('键盘移动生效', p1.x - p0.x > 1, 'Δx=' + (p1.x - p0.x).toFixed(2));
    const p2 = await A.eval(`({x: __nt.sim.players[0].x, z: __nt.sim.players[0].z})`);
    await A.eval(`(() => { const t = document.getElementById('touch'), o = { pointerId: 7, pointerType: 'touch', bubbles: true, cancelable: true, clientX: 120, clientY: 700 };
      t.dispatchEvent(new PointerEvent('pointerdown', o));
      t.dispatchEvent(new PointerEvent('pointermove', Object.assign({}, o, { clientX: 120, clientY: 770 }))); })()`);
    await sleep(1000);
    const p3 = await A.eval(`({x: __nt.sim.players[0].x, z: __nt.sim.players[0].z, joy: !document.getElementById('joy').classList.contains('hide')})`);
    await A.eval(`document.getElementById('touch').dispatchEvent(new PointerEvent('pointerup', { pointerId: 7, pointerType: 'touch' }))`);
    ok('虚拟摇杆（触摸拖动）生效并显示', p3.joy && p3.z - p2.z > 1 && Math.abs(p3.x - p2.x) < 1.5, 'Δz=' + (p3.z - p2.z).toFixed(2));
    await A.send('Emulation.setDeviceMetricsOverride', { width: 915, height: 412, deviceScaleFactor: 2, mobile: true });
    await sleep(2500); await A.shot('03b-solo-landscape');
    await A.send('Emulation.setDeviceMetricsOverride', { width: 412, height: 915, deviceScaleFactor: 2, mobile: true });
    await sleep(1000); await A.shot('03-solo-early');
    await A.eval(`__nt.warp(300, false, true)`);
    await sleep(1500);
    const st = await A.eval(`({t: Math.round(__nt.sim.time), lv: __nt.sim.level, e: __nt.sim.enemies.length, kills: __nt.sim.kills, w: __nt.sim.players[0].weapons.length, fps: Math.round(__nt.fps)})`);
    ok('快进 5 分钟：等级、击杀、敌人正常增长', st.t > 290 && st.lv > 3 && st.kills > 50, JSON.stringify(st));
    await A.shot('04-solo-5min');
    await A.eval(`__nt.warp(20, true, true)`);
    ok('升级三选一弹出', await A.wait(`!document.getElementById('cards').classList.contains('hide') && document.querySelectorAll('#crow .card').length === 3`, 10000));
    await sleep(400); await A.shot('05-cards');
    await A.eval(`document.querySelector('#crow .card').click()`);
    ok('选卡后界面关闭', await A.wait(`document.getElementById('cards').classList.contains('hide')`, 6000));
    await A.eval(`document.getElementById('pausebtn').click()`);
    await sleep(300); await A.shot('06-pause');
    await A.eval(`document.getElementById('bResume').click()`);

    console.log('— 联机（房主 A + 客户端 B）—');
    await A.eval(`__nt.menu()`);
    const B = new Tab(URL, DBG + 1); await B.open();
    await B.wait('!!(window.__nt && window.__nt.ready)', 40000);
    await A.eval(`document.getElementById('bCoop').click(); document.getElementById('pname').value = '房主A'; document.getElementById('bCreate').click()`);
    ok('创建房间得到房间码', await A.wait(`!document.getElementById('lroom').classList.contains('hide') && document.getElementById('rcode').textContent.length === 5`, 10000));
    const code = await A.eval(`document.getElementById('rcode').textContent`);
    await sleep(300); await A.shot('07-lobby-host');
    await B.eval(`document.getElementById('bCoop').click(); document.getElementById('pname').value = '队友B'; document.getElementById('jcode').value = '${code}'; document.getElementById('bJoin').click()`);
    ok('队友凭房间码加入', await B.wait(`!document.getElementById('lroom').classList.contains('hide') && document.querySelectorAll('#mems .mem').length === 2`, 10000));
    await B.eval(`document.getElementById('bChar').click(); document.querySelector('#cgrid .ch[data-i="3"]').click(); document.getElementById('cgo').click()`);
    ok('选角同步到房主大厅', await A.wait(`document.getElementById('mems').textContent.includes('圣骑士') && document.getElementById('mems').textContent.includes('队友B')`, 8000));
    await sleep(300); await A.shot('08-lobby-2p');
    await A.eval(`document.getElementById('bStart').click()`);
    ok('房主开始，全员进入游戏', (await A.wait(`__nt.state === 'playing' && __nt.mode === 'host'`, 10000)) && (await B.wait(`__nt.state === 'playing' && __nt.mode === 'client'`, 10000)));
    const got = await B.wait(`__nt.view.players.size === 2 && __nt.view.enemies.size > 0 && [...__nt.view.players.values()].every(p => p.hasBuild && p.name)`, 20000);
    if (!got) console.log('    客户端状态', await B.eval(`JSON.stringify({mode: __nt.mode, state: __nt.state, id: __nt.view.localId, ms: __nt.view.frame && __nt.view.frame.ms, ps: [...__nt.view.players.values()].map(p => [p.id, p.hasBuild, p.name, p.x, p.tx]), en: __nt.view.enemies.size})`));
    ok('客户端收到快照、构筑与敌人', got);
    const q = `(() => { const m = __nt.view.players.get(__nt.view.localId); return {x: m.x, z: m.z, sx: m.tx, sz: m.tz}; })()`;
    const b0 = await B.eval(q);
    await B.eval(`window.dispatchEvent(new KeyboardEvent('keydown', {code:'KeyW'}))`);
    await sleep(2500);
    const b1 = await B.eval(q);
    const aB = await A.eval(`(() => { const p = __nt.sim.players.find(p => p.name === '队友B'); return {z: p.z, mz: p.mz}; })()`);
    await B.eval(`window.dispatchEvent(new KeyboardEvent('keyup', {code:'KeyW'}))`);
    ok('客户端输入同步到房主模拟', aB.mz < -0.5 && b1.sz < b0.z - 1, JSON.stringify({ before: b0, after: b1, host: aB }));
    ok('客户端本地预测与权威位置一致', Math.hypot(b1.x - b1.sx, b1.z - b1.sz) < 3, '误差 ' + Math.hypot(b1.x - b1.sx, b1.z - b1.sz).toFixed(2));
    await sleep(1200); await A.shot('09-coop-host'); await B.shot('10-coop-client');
    await A.eval(`__nt.warp(20, true, true)`);
    ok('房主选卡时队友看到全队暂停', await B.wait(`__nt.view.ps === 1 && !document.getElementById('note').classList.contains('hide')`, 10000));
    await A.shot('11-coop-host-cards');
    await A.eval(`document.querySelector('#crow .card').click()`);
    ok('房主选完后世界继续', await B.wait(`__nt.view.ps === 0`, 10000));
    ok('队友独立选卡（世界不暂停）', await B.wait(`!document.getElementById('cards').classList.contains('hide') && __nt.view.ps === 0`, 20000));
    await sleep(300); await B.shot('12-coop-client-cards');
    await B.eval(`document.querySelector('#crow .card').click()`);
    await B.eval(`__nt.net.ws.close()`);
    const rb = await B.wait(`__nt.net.connected && __nt.view.players.size === 2 && __nt.state === 'playing'`, 20000);
    const ra = await A.wait(`(() => { const p = __nt.sim.players.find(p => p.name === '队友B'); return p && !p.gone && p.weapons.length > 0; })()`, 20000);
    if (!rb || !ra) console.log('    重连状态 B:', await B.eval(`JSON.stringify({conn: __nt.net.connected, n: __nt.view.players.size, state: __nt.state, mode: __nt.mode, ids: [...__nt.view.players.keys()], myId: __nt.view.localId, netId: __nt.net.id, room: __nt.net.room, want: __nt.net.want})`), '\n    重连状态 A:', await A.eval(`JSON.stringify({ps: __nt.sim.players.map(p => [p.id, p.name, p.gone, p.alive, p.weapons.length]), over: __nt.sim.over, go: __nt.view.go})`));
    ok('队友掉线后自动重连回对局', rb && ra);
    const info = await A.eval(`({fps: Math.round(__nt.fps), q: __nt.R.q, e: __nt.sim.enemies.length})`);
    // 房主刷新页面：队友应回到大厅而不是卡在停更的旧对局里
    await A.eval(`location.reload()`);
    const readyA = await A.wait('!!(window.__nt && window.__nt.ready)', 60000);
    const back = readyA && await B.wait(`__nt.state === 'lobby' && __nt.mode === 'none' && !document.getElementById('lroom').classList.contains('hide')`, 15000);
    if (!back) {
      const dump = (who) => who.eval(`JSON.stringify({ ready: !!(window.__nt && __nt.ready), mode: window.__nt && __nt.mode, state: window.__nt && __nt.state, net: window.__nt && __nt.net ? { id: __nt.net.id, host: __nt.net.host, room: __nt.net.room, started: __nt.net.started, connected: __nt.net.connected } : null, saved: sessionStorage.getItem('nt_room'), toast: document.getElementById('toast').textContent })`);
      console.log('    房主:', await dump(A), '\n    队友:', await dump(B));
    }
    ok('房主刷新后队友回到大厅', back);
    await A.eval(`document.getElementById('bStart').click()`);
    ok('刷新后可重新开始', (await A.wait(`__nt.state === 'playing' && __nt.mode === 'host'`, 10000)) && (await B.wait(`__nt.state === 'playing' && __nt.mode === 'client'`, 10000)));

    console.log('— 纯静态服务器（无 WebSocket 服务）—');
    let stat = null;
    if (fs.existsSync('/usr/bin/python3')) {
      const SP = PORT + 20;
      stat = spawn('/usr/bin/python3', ['-m', 'http.server', String(SP), '--bind', '127.0.0.1', '--directory', path.join(__dirname, '..', 'public')], { stdio: 'ignore' });
      for (let i = 0; i < 40; i++) { try { await new Promise((res, rej) => { http.get({ host: '127.0.0.1', port: SP, path: '/' }, (r) => { r.resume(); res(); }).on('error', rej); }); break; } catch (e) { await sleep(150); } }
      procs.push(launchChrome(DBG + 2));
      for (let i = 0; i < 80; i++) { try { await req('GET', '/json/version', DBG + 2); break; } catch (e) { await sleep(150); } }
      const C = new Tab('http://127.0.0.1:' + SP + '/', DBG + 2); await C.open();
      ok('静态服务器下页面可载入', await C.wait('!!(window.__nt && window.__nt.ready)', 40000));
      await C.eval(`document.getElementById('bSolo').click(); document.querySelector('#cgrid .ch[data-i="7"]').click(); document.getElementById('cgo').click()`);
      const playing = await C.wait(`__nt.state === 'playing' && __nt.mode === 'solo'`, 8000);
      await C.wait(`__nt.sim.time > 1.5 && __nt.sim.enemies.length > 0`, 20000);
      const cs = await C.eval(`({e: __nt.sim.enemies.length, t: +__nt.sim.time.toFixed(2), net: __nt.net === null ? 'null' : 'object'})`);
      ok('单人模式无需 WebSocket 服务即可游玩', playing && cs.e > 0 && cs.t > 1.5 && cs.net === 'null' && C.wsCount === 0, JSON.stringify(cs) + ' WebSocket 连接数 ' + C.wsCount);
      await sleep(300); await C.shot('13-static-solo');
    } else console.log('  （未找到 python3，跳过静态服务器检查）');
    ok('全程无脚本错误', A.errors.length === 0 && B.errors.length === 0, [...new Set([...A.errors, ...B.errors])].slice(0, 6).join(' | '));
    console.log('  渲染信息', JSON.stringify(info));
  } catch (e) {
    ok('自测异常: ' + ((e && e.stack) || e), false);
  } finally {
    if (stat) { try { stat.kill('SIGKILL'); } catch (e) { /* ignore */ } }
    cleanup();
  }
  console.log('截图目录: ' + SHOTS);
  const fail = results.filter((r) => !r[1]).length;
  console.log(fail ? '\n' + fail + ' 项失败' : '\n全部 ' + results.length + ' 项通过');
  process.exit(fail ? 1 : 0);
})();
