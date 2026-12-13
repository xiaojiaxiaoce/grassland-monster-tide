'use strict';
// 双客户端验收：服务器权威模式下远程玩家模型完整可见并移动 + 断线自动重连恢复。
//   node test/remote-model-browser-test.js [截图目录]
const { spawn } = require('child_process');
const fs = require('fs'); const os = require('os'); const path = require('path'); const http = require('http');
const PORT = Number(process.env.TEST_PORT) || 3471;
const DBG = Number(process.env.DBG_PORT) || 9351;
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'nt-remote-shots');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const ok = (name, cond, extra) => { results.push([name, !!cond]); console.log((cond ? '  ✓ ' : '  ✗ ') + name + (extra !== undefined ? '  [' + extra + ']' : '')); };
function findChrome() { return [process.env.CHROME, '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'].find((p) => p && fs.existsSync(p)); }
function req(method, p, port) { return new Promise((res, rej) => { const r = http.request({ host: '127.0.0.1', port, path: p, method }, (x) => { const c = []; x.on('data', (d) => c.push(d)); x.on('end', () => res(Buffer.concat(c).toString())); }); r.on('error', rej); r.end(); }); }
function launch(port) { return spawn(findChrome(), ['--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio', '--hide-scrollbars', '--remote-debugging-port=' + port, '--user-data-dir=' + path.join(os.tmpdir(), 'nt-rm-' + port + '-' + process.pid), 'about:blank'], { stdio: 'ignore' }); }
class Tab {
  constructor(url, port) { this.url = url; this.port = port; this.id = 0; this.pending = new Map(); this.errors = []; }
  async open() {
    this.target = JSON.parse(await req('PUT', '/json/new?' + encodeURIComponent(this.url), this.port));
    const ws = this.ws = new WebSocket(this.target.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('CDP 连接失败')); });
    ws.onmessage = (e) => { const m = JSON.parse(e.data);
      if (m.id) { const p = this.pending.get(m.id); if (p) { this.pending.delete(m.id); if (m.error) p.rej(new Error(m.error.message)); else p.res(m.result); } return; }
      if (m.method === 'Runtime.exceptionThrown') { const d = m.params.exceptionDetails; this.errors.push((d.exception && d.exception.description) || d.text); }
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') this.errors.push('console.error: ' + m.params.args.map((a) => a.value || a.description).join(' '));
    };
    await this.send('Runtime.enable'); await this.send('Page.enable');
    await this.send('Emulation.setDeviceMetricsOverride', { width: 412, height: 915, deviceScaleFactor: 2, mobile: true });
  }
  send(method, params) { const id = ++this.id; return new Promise((res, rej) => { this.pending.set(id, { res, rej }); this.ws.send(JSON.stringify({ id, method, params: params || {} })); }); }
  async eval(expr) { const r = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error('页面内异常: ' + ((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text)); return r.result.value; }
  async wait(expr, ms) { const t0 = Date.now(); for (;;) { let v = false; try { v = await this.eval(expr); } catch (e) { v = false; } if (v) return true; if (Date.now() - t0 > (ms || 15000)) return false; await sleep(150); } }
  async shot(name) { const r = await this.send('Page.captureScreenshot', { format: 'png' }); fs.mkdirSync(SHOTS, { recursive: true }); fs.writeFileSync(path.join(SHOTS, name + '.png'), Buffer.from(r.data, 'base64')); }
}
const REMOTE = `(() => { const v = __nt.view, R = __nt.R;
  const P = [...v.players.values()].find((p) => p.id !== v.localId);
  if (!P) return null;
  const o = R.players.get(P.id);
  let meshes = 0, vis = 0, culled = 0;
  if (o) o.group.traverse((m) => { if (m.isMesh) { meshes++; if (m.visible) vis++; if (m.frustumCulled) culled++; } });
  return { id: P.id, name: P.name, char: P.char, x: P.x, z: P.z, flags: P.flags, hp: P.hp, hasBuild: P.hasBuild,
    group: !!o, groupVisible: o ? o.group.visible : false, inScene: o ? o.group.parent === R.scene : false,
    pos: o ? o.group.position.toArray() : null, scale: o ? o.group.scale.x : 0, meshes, vis, culled,
    label: o ? o.label.textContent : '', labelT: o ? o.label.style.transform : '' };
})()`;
(async () => {
  if (!findChrome() || typeof WebSocket === 'undefined') { console.log('无 Chromium 或 Node<22，跳过'); process.exit(0); }
  fs.mkdirSync(SHOTS, { recursive: true });
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; srv.stdout.on('data', (d) => { out += d; }); srv.stderr.on('data', (d) => { out += d; });
  const procs = [launch(DBG), launch(DBG + 1)];
  const cleanup = () => { procs.forEach((p) => { try { p.kill('SIGKILL'); } catch (e) {} }); try { srv.kill(); } catch (e) {} };
  process.on('exit', cleanup);
  try {
    for (let i = 0; i < 60 && !out.includes('已启动'); i++) await sleep(100);
    for (const port of [DBG, DBG + 1]) for (let i = 0; i < 80; i++) { try { await req('GET', '/json/version', port); break; } catch (e) { await sleep(150); } }
    const URL = 'http://127.0.0.1:' + PORT + '/';
    const A = new Tab(URL, DBG); await A.open(); await A.wait('!!(window.__nt && __nt.ready)', 40000);
    const B = new Tab(URL, DBG + 1); await B.open(); await B.wait('!!(window.__nt && __nt.ready)', 40000);
    await A.eval(`document.getElementById('bCoop').click(); document.querySelector('#modeSeg .segb[data-m="server"]').click(); document.getElementById('pname').value='HostA'; document.getElementById('bCreate').click()`);
    ok('建房', await A.wait(`document.getElementById('rcode').textContent.length===5`, 10000));
    const code = await A.eval(`document.getElementById('rcode').textContent`);
    await B.eval(`document.getElementById('bCoop').click(); document.getElementById('pname').value='MateB'; document.getElementById('jcode').value='${code}'; document.getElementById('bJoin').click()`);
    ok('队友加入', await B.wait(`document.querySelectorAll('#mems .mem').length===2`, 10000));
    await B.eval(`document.getElementById('bChar').click(); document.querySelector('#cgrid .ch[data-i="3"]').click(); document.getElementById('cgo').click()`);
    await sleep(600);
    await A.eval(`document.getElementById('bStart').click()`);
    ok('双方进入服务器权威对局', (await A.wait(`__nt.state==='playing'&&__nt.mode==='client'&&__nt.net.roomMode==='server'`, 10000)) && (await B.wait(`__nt.state==='playing'&&__nt.mode==='client'`, 10000)));
    ok('双方收到双玩家构筑', (await A.wait(`__nt.view.players.size===2&&[...__nt.view.players.values()].every(p=>p.hasBuild&&p.name)`, 20000)) && (await B.wait(`__nt.view.players.size===2`, 20000)));
    // 等首份快照到达（构筑先到时 view 玩家是占位 hp=1/原点，模型随首帧创建）
    ok('首帧后远程模型创建', await A.wait(`(() => { const P=[...__nt.view.players.values()].find(p=>p.id!==__nt.view.localId); const o=P&&__nt.R.players.get(P.id); return !!(o&&o.group.visible&&P.hp>1); })()`, 10000));
    // 采样：无敌闪烁期 + 稳定期，远程模型 group 必须恒可见、mesh 齐全、不剔除、坐标与 view 一致
    let samples = 0, visOk = 0, posOk = 0, meshOk = 0;
    for (let i = 0; i < 24; i++) {
      const r = await A.eval(REMOTE); samples++;
      if (i < 10) console.log('  sample' + i + ':', JSON.stringify(r));
      if (r && r.groupVisible && r.inScene) visOk++;
      if (r && r.pos && Math.hypot(r.pos[0] - r.x, r.pos[2] - r.z) < 0.01 && r.pos[1] >= 0 && r.pos[1] < 0.5 && r.scale > 1) posOk++;
      if (r && r.meshes >= 6 && r.vis >= 6 && r.culled === 0) meshOk++;
      await sleep(120);
    }
    const r0 = await A.eval(REMOTE);
    console.log('  A 看队友:', JSON.stringify(r0));
    ok('远程模型恒可见（采样 ' + samples + ' 次）', visOk === samples, visOk + '/' + samples);
    ok('远程模型坐标/Y/缩放正确', posOk === samples, posOk + '/' + samples);
    ok('远程模型 mesh 齐全且关视锥剔除', meshOk === samples, meshOk + '/' + samples);
    await A.shot('remote-A-start'); await B.shot('remote-B-start');
    // 队友移动：A 画面里模型与名牌一起动
    await B.eval(`window.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyD'}))`);
    await sleep(2200);
    const r1 = await A.eval(REMOTE);
    await B.eval(`window.dispatchEvent(new KeyboardEvent('keyup',{code:'KeyD'}))`);
    console.log('  A 看队友移动后:', JSON.stringify(r1));
    ok('队友模型在 A 画面移动', r1 && r0 && Math.hypot(r1.x - r0.x, r1.z - r0.z) > 1.5, r0 && r1 ? 'Δ=' + Math.hypot(r1.x - r0.x, r1.z - r0.z).toFixed(2) : '无数据');
    ok('队友名牌随模型移动', !!(r1 && r0 && r1.labelT !== r0.labelT && r1.label.includes('MateB')), r1 && r1.label);
    ok('移动后模型仍可见', !!(r1 && r1.groupVisible && r1.inScene));
    await A.shot('remote-A-mate-moved'); await B.shot('remote-B-moved');
    // 断线自动重连：B 关 ws，靠客户端自动重连回局（不刷新页面）
    const before = await B.eval(`(() => { const P=[...__nt.view.players.values()].find(p=>p.id===__nt.view.localId); return {id:P.id,hp:P.hp,x:P.x,z:P.z,weapons:P.weapons.length}; })()`);
    await B.eval(`__nt.net.ws.close()`);
    const back = await B.wait(`__nt.net.connected && __nt.state==='playing' && __nt.view.players.size===2`, 30000);
    const after = back ? await B.eval(`(() => { const P=[...__nt.view.players.values()].find(p=>p.id===__nt.view.localId); return P?{id:P.id,hp:P.hp,x:P.x,z:P.z,weapons:P.weapons.length,hasBuild:P.hasBuild}:null; })()`) : null;
    console.log('  B 断线前:', JSON.stringify(before), '重连后:', JSON.stringify(after));
    ok('断线自动重连回对局', back);
    ok('重连恢复身份/构筑/位置', !!(after && before && after.id === before.id && after.hasBuild && after.weapons >= before.weapons && Math.hypot(after.x - before.x, after.z - before.z) < 6));
    const r2 = await A.eval(REMOTE);
    ok('重连后 A 仍能看到队友模型', !!(r2 && r2.groupVisible && r2.inScene && r2.meshes >= 6), JSON.stringify(r2));
    await A.shot('remote-A-after-reconnect'); await B.shot('remote-B-after-reconnect');
    // 先处理可能弹出的选卡，免得密集反应截图被选卡界面挡住
    await A.eval(`(() => { const c = document.querySelector('#cards:not(.hide) .card'); if (c) c.click(); })()`);
    await sleep(600);
    // 密集反应场景：60 次超导 + 40 次其他反应 + 120 个伤害数字同屏触发
    const rx = await A.eval(`(async () => {
      const v = __nt.view, R = __nt.R, me = v.players.get(v.localId);
      __nt.sfx.unlock();
      const before = JSON.parse(JSON.stringify(__nt.sfx.stats.played));
      for (let i = 0; i < 60; i++) R.fx([18, me.x + (i % 5 - 2), me.z + (i % 3 - 1), 3], v);
      for (let i = 0; i < 40; i++) R.fx([18, me.x, me.z, i % 3], v);
      for (let i = 0; i < 120; i++) R.fx([0, me.x + (i % 9 - 4) * 1.7, me.z + (i % 7 - 3) * 1.7, 10 + i, ((i % 6) << 1)], v);
      await new Promise((r) => setTimeout(r, 120));
      const dn = [...document.querySelectorAll('.dn')].filter((e) => e.textContent).map((e) => e.textContent);
      return { rxText: R.rxFloat[3] && R.rxFloat[3].el.textContent, rxN: R.rxFloat[3] && R.rxFloat[3].n,
        rxKinds: Object.keys(R.rxFloat).length, dmgActive: R.dmgFloat.size,
        superconductTexts: dn.filter((t) => t.includes('超导破防')).length,
        sfxBefore: before, sfxAfter: JSON.parse(JSON.stringify(__nt.sfx.stats.played)),
        sfxDropped: JSON.parse(JSON.stringify(__nt.sfx.stats.dropped)), ctxState: __nt.sfx.ctx && __nt.sfx.ctx.state };
    })()`);
    console.log('  密集反应:', JSON.stringify(rx));
    ok('超导飘字合并计数（×N）', !!(rx && rx.rxN >= 50 && /超导破防×\d+/.test(rx.rxText || '')), rx && rx.rxText);
    ok('同屏超导飘字只有一个', !!(rx && rx.superconductTexts === 1), rx && ('count=' + rx.superconductTexts));
    ok('伤害飘字同屏上限 ≤18', !!(rx && rx.dmgActive <= 18), rx && ('active=' + rx.dmgActive));
    const rxPlayed = rx ? [0,1,2,3].reduce((n, i) => n + ((rx.sfxAfter['reaction' + i] || 0) - (rx.sfxBefore['reaction' + i] || 0)), 0) : 99;
    ok('密集反应音效触发有上限（≤3/瞬时）', rxPlayed <= 3, 'played=' + rxPlayed + ' ctx=' + (rx && rx.ctxState));
    await A.eval(`(() => { const v = __nt.view, me = v.players.get(v.localId); for (let i = 0; i < 5; i++) __nt.R.fx([18, me.x, me.z, 3], v); for (let i = 0; i < 3; i++) __nt.R.fx([18, me.x, me.z, 1], v); })()`);
    await A.shot('reaction-dense-A');
    ok('全程无脚本错误', A.errors.length === 0 && B.errors.length === 0, [...new Set([...A.errors, ...B.errors])].slice(0, 4).join(' | '));
  } catch (e) { ok('自测异常: ' + ((e && e.stack) || e), false); }
  finally { cleanup(); }
  console.log('截图目录: ' + SHOTS);
  const fail = results.filter((r) => !r[1]).length;
  console.log(fail ? '\n' + fail + ' 项失败' : '\n全部 ' + results.length + ' 项通过');
  process.exit(fail ? 1 : 0);
})();
