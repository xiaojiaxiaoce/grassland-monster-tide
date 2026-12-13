'use strict';
/* 每 10 级进化 + 队友配合元素反应验收截图（无头 Chromium + CDP，零依赖）
   用法：node tools/shots-evo.js [截图目录]   默认 /data/home/survivor-game/shots-evo
   覆盖：进化选择界面、8 职业二阶/三阶形态、模拟双玩家团队反应飘字特效 */
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const PORT = Number(process.env.TEST_PORT) || 3491;
const DBG = Number(process.env.DBG_PORT) || 9371;
const SHOTS = process.argv[2] || '/data/home/survivor-game/shots-evo';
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
  return spawn('/usr/bin/chromium', ['--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio', '--hide-scrollbars', '--remote-debugging-port=' + port, '--user-data-dir=' + path.join(os.tmpdir(), 'grass-evo-' + port + '-' + process.pid), 'about:blank'], { stdio: 'ignore' });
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
    const r = await this.send('Page.captureScreenshot', { format: 'jpeg', quality: 85 });
    fs.mkdirSync(SHOTS, { recursive: true });
    fs.writeFileSync(path.join(SHOTS, name + '.jpg'), Buffer.from(r.data, 'base64'));
    console.log('shot', name);
  }
}
const CHAR_NAMES = ['sword', 'mage', 'ranger', 'paladin', 'storm', 'venom', 'shadow', 'engineer'];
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
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; srv.stdout.on('data', (d) => out += d); srv.stderr.on('data', (d) => out += d);
  const procs = [launch(DBG)];
  const cleanup = () => { procs.forEach((p) => { try { p.kill('SIGKILL'); } catch (e) {} }); try { srv.kill(); } catch (e) {} };
  process.on('exit', cleanup);
  try {
    for (let i = 0; i < 60 && !out.includes('已启动'); i++) await sleep(100);
    for (let i = 0; i < 80; i++) { try { await req('GET', '/json/version', DBG); break; } catch (e) { await sleep(150); } }
    const A = new Tab('http://127.0.0.1:' + PORT + '/?quality=ultra', DBG); await A.open();
    ok('ready', await A.wait('!!(window.__nt && __nt.ready)', 40000));

    // 1) 进化选择界面：法师升到 10 级
    await soloSetup(A, 1);
    await A.eval(`(() => { const sim = __nt.sim; sim.level = 9; sim.xp = sim.need - 1; sim.addXp(2); return sim.level; })()`);
    ok('进化界面打开', await A.wait(`__nt.offer && __nt.offer.kind === 'evo'`, 8000));
    await sleep(700); await A.shot('evo-offer-mage');
    const ttl = await A.eval(`document.getElementById('cttl').textContent + '|' + document.querySelectorAll('#crow .card').length`);
    ok('进化三方向卡', /一阶进化\|3/.test(ttl), ttl);

    // 2) 8 职业二阶 / 三阶形态（爆发向叠深）
    for (const tier of [2, 3]) {
      for (let c = 0; c < 8; c++) {
        await A.eval('__nt.menu()'); await sleep(350);
        await soloSetup(A, c);
        const info = await A.eval(`(() => { const sim = __nt.sim, P = sim.players[0];
          for (let i = 0; i < ${tier}; i++) sim.applyEvolution(P, 0);
          sim.enemies.length = 0; sim.gems.length = 0; P.x = 0; P.z = 0; P.ang = 0.6; P.inv = 0;
          P.alive = true; P.dead = false; P.hp = P.maxHp; P.choosing = false; P.pending = 0;
          return P.evoTier + ' alive=' + P.alive + ' hp=' + Math.round(P.hp); })()`);
        await sleep(3600);
        const rig = await A.eval(`(() => { const o = __nt.R.players.get(__nt.view.localId), vp = __nt.view.players.get(__nt.view.localId); return o ? o.evoTier + '/' + o.evoPath + ' flags=' + (vp && vp.flags) + ' rotz=' + o.group.rotation.z.toFixed(2) + ' pos=' + o.group.position.x.toFixed(1) + ',' + o.group.position.z.toFixed(1) + ' offer=' + !!__nt.offer + ' t=' + __nt.sim.time.toFixed(1) + ' simAlive=' + __nt.sim.players[0].alive + ' hp=' + Math.round(__nt.sim.players[0].hp) + ' over=' + __nt.sim.over + ' state=' + __nt.state : 'none'; })()`);
        ok(CHAR_NAMES[c] + ' ' + tier + '阶形态', String(info).startsWith(tier + ' ') && rig.startsWith(tier + '/0'), info + ' rig=' + rig);
        await A.shot('evo' + tier + '-' + CHAR_NAMES[c]);
      }
    }

    // 3) 团队反应飘字：模拟双玩家（毒术士 + 雷电使），一圈敌人轮流触发麻毒/扩散燃烧/超导破防
    await A.eval('__nt.menu()'); await sleep(350);
    await soloSetup(A, 5);
    await A.eval(`(() => { const sim = __nt.sim, A1 = sim.players[0];
      const B = sim.addPlayer({ id: 2, name: '队友雷电使', char: 4 });
      A1.x = -1.6; A1.z = 0.8; A1.ang = 0.8; A1.inv = 1e9;
      B.x = 1.6; B.z = 0.8; B.ang = -0.8; B.inv = 1e9;
      sim.applyEvolution(A1, 0); sim.applyEvolution(B, 0);
      __nt.view.setBuild(sim.buildOf(B), B.name, B.char);
      sim.enemies.length = 0; sim.gems.length = 0;
      window.__rxE = [];
      for (let i = 0; i < 14; i++) { const a = i / 14 * Math.PI * 2, r = 3.2 + (i % 3) * 1.1;
        const E = sim.spawn(i % 6, Math.cos(a) * r, Math.sin(a) * r - 0.5, 0, 1); E.hp = E.maxHp = 999999; E.spd = 0; window.__rxE.push(E); }
      sim.rebuild();
      const combos = [['poison', 'lightning'], ['fire', 'wind'], ['frost', 'lightning'], ['holy', 'shadow']];
      let tick = 0;
      window.__rxIv = setInterval(() => { tick++;
        for (let j = 0; j < 4; j++) { const E = window.__rxE[(tick * 4 + j) % window.__rxE.length]; if (!E || E.hp <= 0) continue;
          const cb = combos[(tick + j) % combos.length]; E.rxT = 0;
          sim.hurt(E, 30, A1, cb[0]); sim.hurt(E, 30, B, cb[1]); }
      }, 380);
      return sim.players.length; })()`);
    await sleep(1500); await A.shot('team-reaction-0');
    await sleep(900); await A.shot('team-reaction-1');
    const rx = await A.eval(`(() => { clearInterval(window.__rxIv); const s = __nt.sim.stats; return s.reactions + '|' + JSON.stringify(s.reactionBy); })()`);
    ok('团队反应触发计数', parseInt(rx) >= 8, rx);

    console.log('errors:', A.errors.slice(0, 5));
    ok('无页面错误', A.errors.length === 0);
    const failed = results.filter((r) => !r[1]);
    console.log(failed.length ? 'FAIL ' + failed.length + ': ' + failed.map((r) => r[0]).join('/') : 'PASS 全部 ' + results.length + ' 项');
    process.exitCode = failed.length ? 1 : 0;
  } catch (e) { console.error('ERR', e.message); process.exitCode = 1; }
  cleanup(); setTimeout(() => process.exit(process.exitCode || 0), 300);
})();
