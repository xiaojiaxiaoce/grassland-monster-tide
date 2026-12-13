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

    /* ---------- 2. 法师三段：蓄力 / 火球火墙 / 命中暴击 ---------- */
    await soloSetup(A, 1);
    console.log('mage weapons', await A.eval(GIVE([['nova', 5, true]])));
    await A.eval(`(() => { const sim = __nt.sim, P = sim.players[0];
      for (let i = 0; i < 14; i++) { const a = i / 14 * Math.PI * 2; sim.spawn(i % 3, P.x + Math.cos(a) * 4.5, P.z + Math.sin(a) * 4.5, 0, 60); }
      return sim.enemies.length; })()`);
    await A.eval(`__nt.warp(1.2, true, true)`); await A.eval(CLEAR_OFFER); await sleep(350);
    await A.shot('mage-nova-fireballs');
    await A.eval(`(() => { const v = __nt.view, me = v.players.get(v.localId);
      __nt.R.fx([7, me.id, 2, me.x, me.z], v); return true; })()`);
    await sleep(120); await A.shot('mage-charge-orb');
    await A.eval(`(() => { const v = __nt.view, me = v.players.get(v.localId);
      __nt.R.fx([0, me.x + 2.2, me.z, 88, 1 | (1 << 1)], v);
      __nt.R.fx([0, me.x - 2.4, me.z + 1, 42, (1 << 1)], v); return true; })()`);
    await sleep(90); await A.shot('mage-hit-crit-fireball');

    /* ---------- 3. 光环逐项 ---------- */
    const auraScenes = [
      ['aura-frost', [['frost', 5, true]]],
      ['aura-poison', [['poison', 5, true]]],
      ['aura-holy-ward', [['ward', 5, false]]],
      ['aura-fire-ground', [['nova', 5, true]]],
      ['aura-lightning-laser', [['laser', 5, false], ['lightning', 5, true]]],
    ];
    for (const [name, weapons] of auraScenes) {
      await A.eval(`__nt.menu()`); await sleep(500);
      await soloSetup(A, 4);
      await A.eval(GIVE(weapons));
      await A.eval(`(() => { const sim = __nt.sim, P = sim.players[0];
        for (let i = 0; i < 10; i++) { const a = i / 10 * Math.PI * 2; sim.spawn(i % 3, P.x + Math.cos(a) * 5, P.z + Math.sin(a) * 5, 0, 80); }
        return true; })()`);
      await A.eval(`__nt.warp(3, true, true)`); await A.eval(CLEAR_OFFER); await sleep(900);
      await A.shot(name);
    }
    // 经验宝石光晕 + 道具光环 + 场景光斑（水晶/火把在出生点附近）
    await A.eval(`__nt.menu()`); await sleep(500);
    await soloSetup(A, 0);
    await A.eval(`(() => { const sim = __nt.sim, P = sim.players[0];
      for (let i = 0; i < 16; i++) sim.gems.push({ x: P.x + (i % 4 - 1.5) * 1.6, z: P.z + ((i / 4 | 0) - 1.5) * 1.6, v: [1, 5, 20, 50][i % 4], m: 0, life: 0 });
      [-1, -10, -11, -12, -13, -14, -2].forEach((v, i) => sim.gems.push({ x: P.x + (i - 3) * 1.9, z: P.z + 3.4, v, m: 0, life: 0 }));
      return sim.gems.length; })()`);
    await sleep(700);
    await A.shot('aura-gems-pickups');
    await A.eval(`__nt.menu()`); await sleep(600);
    await A.eval(`__nt.R.setShowcase(3)`); await sleep(900);
    await A.shot('aura-scene-spots');

    /* ---------- 4. 双客户端：房主模型客人端多状态长测（host 模式，房主 sim 可操纵状态） ---------- */
    const B = new Tab(URL, DBG + 1); await B.open();
    ok('B ready', await B.wait('!!(window.__nt && __nt.ready)', 40000));
    await A.eval(`__nt.menu()`); await sleep(600);
    await A.eval(`document.getElementById('bCoop').click(); document.querySelector('#modeSeg .segb[data-m="host"]').click();
      document.getElementById('pname').value='HostA'; document.getElementById('bCreate').click()`);
    ok('建房', await A.wait(`document.getElementById('rcode').textContent.length===5`, 10000));
    const code = await A.eval(`document.getElementById('rcode').textContent`);
    await B.eval(`document.getElementById('bCoop').click(); document.getElementById('pname').value='MateB';
      document.getElementById('jcode').value='${code}'; document.getElementById('bJoin').click()`);
    ok('队友加入', await B.wait(`document.querySelectorAll('#mems .mem').length===2`, 10000));
    await A.eval(`document.getElementById('bChar').click(); document.querySelector('#cgrid .ch[data-i="3"]').click(); document.getElementById('cgo').click()`);
    await B.eval(`document.getElementById('bChar').click(); document.querySelector('#cgrid .ch[data-i="1"]').click(); document.getElementById('cgo').click()`);
    await sleep(800);
    await A.eval(`document.getElementById('bStart').click()`);
    ok('双方进入对局', (await A.wait(`__nt.state==='playing'`, 12000)) && (await B.wait(`__nt.state==='playing'`, 12000)));
    ok('客人看到房主模型（出生/无敌期）', await B.wait(`(() => { const r = ${HOST_VIEW}; return !!(r && r.groupVisible && r.inScene && r.meshes >= 6); })()`, 20000));
    console.log('  guest sees host:', JSON.stringify(await B.eval(HOST_VIEW)));
    await B.shot('dual-guest-sees-host-spawn');

    let samples = 0, visOk = 0;
    const sampleFor = async (label, ms) => {
      const t0 = Date.now(); let n = 0, good = 0, last = null;
      while (Date.now() - t0 < ms) {
        const r = await B.eval(HOST_VIEW); last = r; n++; samples++;
        if (hostOk(r)) { good++; visOk++; }
        await sleep(200);
      }
      console.log('  [' + label + '] ' + good + '/' + n, JSON.stringify(last));
      ok('房主模型可见 · ' + label, good === n, good + '/' + n);
      return last;
    };
    await sampleFor('出生无敌', 2000);
    // 房主移动 + 冲刺
    await A.eval(`window.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyD'}))`);
    await sleep(1200);
    await A.eval(`__nt.sim.dash(__nt.sim.players[0].id, 0)`);
    await sampleFor('移动+冲刺', 2000);
    await A.eval(`window.dispatchEvent(new KeyboardEvent('keyup',{code:'KeyD'}))`);
    await B.shot('dual-guest-sees-host-moved');
    // 护盾（圣骑士房主）
    await A.eval(`(() => { const P = __nt.sim.players[0]; P.shield = 60; P.inv = 5; return P.shield; })()`);
    await sampleFor('护盾+无敌', 1600);
    // 选卡状态
    await A.eval(`(() => { const sim = __nt.sim, P = sim.players[0]; P.pending = 1; sim.openOffer(P); return P.choosing; })()`);
    await sampleFor('选卡中', 1600);
    await B.shot('dual-guest-sees-host-choosing');
    await A.eval(`(() => { const sim = __nt.sim, P = sim.players[0]; if (P.choosing) sim.pick(P.id, 0); P.inv = 3; return true; })()`);
    // 倒地 → 复活
    await A.eval(`(() => { const sim = __nt.sim, P = sim.players[0]; P.revLeft = 0; P.inv = 0; P.hp = 1; sim.hurtPlayer(P, 9999, null); return { alive: P.alive, downT: P.downT }; })()`);
    await sampleFor('倒地', 1800);
    await B.shot('dual-guest-sees-host-down');
    await A.eval(`(() => { const P = __nt.sim.players[0]; P.alive = true; P.dead = false; P.downT = 0; P.hp = P.maxHp; P.inv = 3; return true; })()`);
    await sampleFor('复活后', 1800);
    await B.shot('dual-guest-sees-host-revived');
    // NaN 注入 + 摘除模型：自愈看门狗必须恢复
    const healBefore = await B.eval(`__nt.R.modelHeal ? __nt.R.modelHeal.total : -1`);
    await B.eval(`(() => { const v = __nt.view, R = __nt.R;
      const P = [...v.players.values()].find((p) => p.id !== v.localId);
      const o = R.players.get(P.id);
      o.ang = NaN; o.run = NaN; o.rig.ph = NaN; o.group.visible = false; R.scene.remove(o.group);
      o.group.rotation.set(NaN, NaN, NaN);
      return true; })()`);
    let healed = null;
    for (let i = 0; i < 25; i++) { await sleep(300); healed = await B.eval(HOST_VIEW); if (hostOk(healed) && healed.modelHeal && healed.modelHeal.total > healBefore) break; }   // SwiftShader 帧慢，轮询等自愈帧
    console.log('  NaN 注入自愈后:', JSON.stringify(healed), 'healBefore=', healBefore);
    ok('NaN/摘除注入后模型自愈', hostOk(healed) && healed.modelHeal && healed.modelHeal.total > healBefore,
      'heal total ' + healBefore + ' -> ' + (healed && healed.modelHeal && healed.modelHeal.total));
    await B.shot('dual-guest-host-healed');
    await sampleFor('自愈后长测', 3000);
    ok('双客户端长测模型恒可见（总采样）', visOk === samples, visOk + '/' + samples);

    /* ---------- 5. 性能 bench：300+ 敌人 FPS / draw call A/B ---------- */
    await B.eval(`__nt.menu()`); await sleep(500);
    await soloSetup(B, 0);
    await B.eval(`__setQuality('ultra')`); await sleep(400);
    await B.eval(`(() => { const sim = __nt.sim, P = sim.players[0]; P.inv = 1e9;
      for (let i = 0; i < 330; i++) { const a = Math.random() * Math.PI * 2, r = 3 + Math.random() * 26;
        sim.spawn(i % 6, P.x + Math.cos(a) * r, P.z + Math.sin(a) * r, i % 37 === 0 ? 1 : 0, 400); }
      return sim.enemies.length; })()`);
    const bench = async (label, setup) => {
      if (setup) await B.eval(setup);
      await sleep(600);
      const r = await B.eval(`new Promise((res) => { let n = 0; const t0 = performance.now();
        const tick = () => { n++; if (performance.now() - t0 < 4000) requestAnimationFrame(tick);
          else { const R = __nt.R, info = R.renderer.info.render;
            res({ fps: Math.round(n / ((performance.now() - t0) / 1000) * 10) / 10, calls: info.calls, tris: info.triangles,
              enemies: __nt.sim.enemies.length, dpr: R.renderer.getPixelRatio(), autoScale: R.autoScale,
              perf: R.perfInfo || null }); } };
        requestAnimationFrame(tick); })`);
      console.log('  BENCH ' + label + ':', JSON.stringify(r));
      return r;
    };
    const benchOn = await bench('优化开（默认）', null);
    await B.shot('perf-dense-330');
    const benchOff = await bench('优化关（对照）', `(() => { const R = __nt.R;
      if (R.perfOpts) { R.perfOpts.cull = false; R.perfOpts.dynRes = false; R.perfOpts.loadScale = false; }
      R.autoScale = 1; R.applyPixelRatio(); return true; })()`);
    await bench('优化恢复', `(() => { const R = __nt.R;
      if (R.perfOpts) { R.perfOpts.cull = true; R.perfOpts.dynRes = true; R.perfOpts.loadScale = true; }
      return true; })()`);
    ok('密集局 draw call 不高于对照', benchOn.calls <= benchOff.calls, benchOn.calls + ' vs ' + benchOff.calls);
    console.log('  BENCH summary: on fps=' + benchOn.fps + ' calls=' + benchOn.calls + ' tris=' + benchOn.tris +
      ' | off fps=' + benchOff.fps + ' calls=' + benchOff.calls + ' tris=' + benchOff.tris + ' (SwiftShader 软件渲染，仅参考)');

    console.log('A errors:', A.errors.slice(0, 5));
    console.log('B errors:', B.errors.slice(0, 5));
    const failed = results.filter((r) => !r[1]);
    console.log(failed.length ? '\nFAIL ' + failed.length + ' 项: ' + failed.map((r) => r[0]).join(' / ') : '\nPASS 全部 ' + results.length + ' 项');
    process.exitCode = failed.length ? 1 : 0;
  } finally { cleanup(); }
})().catch((e) => { console.error(e.stack || e); process.exit(1); });
