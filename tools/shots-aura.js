'use strict';
// SA-D 专项截图：冰霜领域 / 毒雾 / 圣光 ward 特写（存 shots/aura-*.jpg）
// 用法：node tools/shots-aura.js   （无头 Chromium + CDP，零依赖）
const { spawn } = require('child_process'); const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const PORT = 3463, DBG = 9337, SHOTS = '/data/home/survivor-game/shots';
const sleep = ms => new Promise(r => setTimeout(r, ms));
function req(m, p) { return new Promise((res, rej) => { const r = http.request({ host: '127.0.0.1', port: DBG, path: p, method: m }, x => { const c = []; x.on('data', d => c.push(d)); x.on('end', () => res(Buffer.concat(c).toString())); }); r.on('error', rej); r.end(); }); }
class Tab {
  constructor(u) { this.url = u; this.id = 0; this.pending = new Map(); }
  async open() {
    this.target = JSON.parse(await req('PUT', '/json/new?' + encodeURIComponent(this.url)));
    const ws = this.ws = new WebSocket(this.target.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('cdp')); });
    ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && this.pending.has(m.id)) { const p = this.pending.get(m.id); this.pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); } };
    await this.send('Runtime.enable'); await this.send('Page.enable');
    await this.send('Emulation.setDeviceMetricsOverride', { width: 412, height: 915, deviceScaleFactor: 2, mobile: true });
  }
  send(method, params) { const id = ++this.id; return new Promise((res, rej) => { this.pending.set(id, { res, rej }); this.ws.send(JSON.stringify({ id, method, params: params || {} })); }); }
  async eval(x) { const r = await this.send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails)); return r.result.value; }
  async wait(x, ms) { const t0 = Date.now(); for (;;) { let v = false; try { v = await this.eval(x); } catch (e) { } if (v) return true; if (Date.now() - t0 > (ms || 20000)) return false; await sleep(200); } }
  async shot(n) { const r = await this.send('Page.captureScreenshot', { format: 'jpeg', quality: 82 }); fs.writeFileSync(path.join(SHOTS, n + '.jpg'), Buffer.from(r.data, 'base64')); console.log('shot', n); }
}
// 直接改模拟层构筑：给 0 号玩家塞 frost / poison(evo) / ward 武器并升到高级，再让模拟跑几秒产生持续光环
// 注：ward 没有进化卡（EVOS 里只有 sword/nova/lightning/boom/poison/frost），evo 只给 frost/poison 开
const GIVE = `(() => {
  const sim = __nt.sim, P = sim.players[0];
  const mk = (id, lv, evo) => ({ id, lv, evo: !!evo, mods: { dmg: 2, amount: 2, area: 2, dur: 2, cd: 0, speed: 1, pierce: 2 }, t: 0.5, n: 0 });
  P.weapons = [mk('frost', 5, true), mk('ward', 5, false), mk('poison', 5, true)];
  sim.recalc(P);
  return P.weapons.map(w => w.id + (w.evo ? '+' : '')).join(',');
})()`;
(async () => {
  const srv = spawn(process.execPath, ['/data/home/survivor-game/server.js'], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
  const chrome = spawn('/usr/bin/chromium', ['--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio', '--hide-scrollbars', '--remote-debugging-port=' + DBG, '--user-data-dir=' + path.join(os.tmpdir(), 'grass-aura-' + process.pid), 'about:blank'], { stdio: 'ignore' });
  try {
    await sleep(2500);
    const A = new Tab('http://127.0.0.1:' + PORT + '/?quality=ultra'); await A.open();
    console.log('ready', await A.wait('!!(window.__nt&&window.__nt.ready)', 40000));
    console.log('quality', JSON.stringify(await A.eval('window.__quality()')));
    await sleep(800);
    await A.eval(`document.getElementById('bSolo').click()`);
    await A.eval(`document.querySelector('#cgrid .ch[data-i="4"]').click()`); await sleep(600);
    await A.eval(`document.getElementById('cgo').click()`);
    await A.wait(`__nt.state==='playing'`, 10000);
    console.log('weapons', await A.eval(GIVE));
    await A.eval(`__nt.warp(6, true, true)`); await sleep(2200);   // 跑 6 秒让三个光环同时生效
    // 关掉选卡浮层再截（warp 的 keepOffers 会在结束时补一次升级）
    await A.eval(`(() => { const P = __nt.sim.players[0]; P.pending = 0; P.choosing = false; P.offer = null; offer = null; if (typeof closeOffer === 'function') closeOffer(); document.getElementById('cards').classList.add('hide'); return true; })()`);
    await sleep(400);
    await A.shot('aura-frost-poison-ward');
    console.log('info', JSON.stringify(await A.eval(`({t:Math.round(__nt.sim.time), w:__nt.sim.players[0].weapons.map(w=>w.id), zones:__nt.sim.zones.length})`)));
    // 流畅档对照（?quality=smooth 会被 localStorage 覆盖？—— forced 参数优先，再开一个标签）
    const B = new Tab('http://127.0.0.1:' + PORT + '/?quality=smooth'); await B.open();
    console.log('ready-b', await B.wait('!!(window.__nt&&window.__nt.ready)', 40000));
    console.log('quality-b', JSON.stringify(await B.eval('window.__quality()')));
    await B.eval(`document.getElementById('bSolo').click()`);
    await B.eval(`document.querySelector('#cgrid .ch[data-i="4"]').click()`); await sleep(600);
    await B.eval(`document.getElementById('cgo').click()`);
    await B.wait(`__nt.state==='playing'`, 10000);
    console.log('weapons-b', await B.eval(GIVE));
    await B.eval(`__nt.warp(6, true, true)`); await sleep(2200);
    await B.eval(`(() => { const P = __nt.sim.players[0]; P.pending = 0; P.choosing = false; P.offer = null; offer = null; if (typeof closeOffer === 'function') closeOffer(); document.getElementById('cards').classList.add('hide'); return true; })()`);
    await sleep(400);
    await B.shot('aura-smooth');
    console.log('info-b', JSON.stringify(await B.eval(`({t:Math.round(__nt.sim.time), zones:__nt.sim.zones.length})`)));
  } finally { chrome.kill(); srv.kill(); }
})().catch(e => { console.error(e); process.exit(1); });
