// 草原怪潮 — 主程序：界面流转、输入、主循环、三种运行模式（单人 / 房主 / 客户端）
import { CARDS, CARD, CATS, CAT_ORDER, CHARS, WEAPONS, EVOS, ENEMIES, RARITY, TAGS, SYNERGY, ICONS, ARENA, STEP, cardOf, cardArg, cardTitle, cardDesc, cardLevel, tagCounts, DIFFS, DIFF_ORDER, diffOf } from './data.js';
import { Sim, newFrame, decodeSnapshot } from './sim.js';
import { Renderer, View } from './render.js';
import { Sfx } from './audio.js';
import { Net } from './net.js';

/* ------------------------------------------------------------------ 语音 UI（麦克风按钮 + 说话指示） */
const MIC_SVG = '<svg viewBox="0 0 24 24"><path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3"/><path class="sl" d="M4 4l16 16"/></svg>';
let voiceT = 0;
function mountMicButtons() {   // 大厅与游戏内各一个麦克风按钮（默认静音，不申请麦克风）
  const mk = () => { const b = document.createElement('button'); b.type = 'button'; b.className = 'ib micbtn hide'; b.setAttribute('aria-label', '麦克风开关'); b.setAttribute('aria-pressed', 'false'); b.innerHTML = MIC_SVG; return b; };
  const tr = document.getElementById('tr'); if (tr) tr.insertBefore(mk(), tr.firstChild);
  const st = document.querySelector('#lroom .stack');
  if (st) { const row = document.createElement('div'); row.className = 'row'; row.innerHTML = '<span class="grow muted">语音 · 默认静音</span>'; row.appendChild(mk()); st.insertBefore(row, st.firstChild); }
}
function voiceUi() {
  const v = net && net.voice, inRoom = !!(v && net.room), on = !!(v && v.on);
  for (const b of document.querySelectorAll('.micbtn')) {
    b.classList.toggle('hide', !inRoom);
    if (b.classList.contains('on') !== on) { b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); }
  }
  if (!inRoom) { for (const el of document.querySelectorAll('.spk')) el.classList.remove('spk'); return; }
  const mark = (el, id) => { const sp = v.speaking(id); if (el.classList.contains('spk') !== sp) el.classList.toggle('spk', sp); };
  for (const el of document.querySelectorAll('[data-vid]')) mark(el, +el.dataset.vid);   // 大厅成员行 / 游戏内 HUD 列表
  if (R && R.players) for (const [id, o] of R.players) if (o.label) mark(o.label, id);   // 头顶名字牌
}
document.addEventListener('click', (e) => {
  const b = e.target && e.target.closest ? e.target.closest('.micbtn') : null;
  if (!b) return;
  const v = net && net.voice; if (!v) return;
  sfx.unlock(); sfx.play('click');
  if (v.on) v.mute(); else v.unmute().catch((err) => toast('无法打开麦克风：' + ((err && err.message) || err)));
  voiceUi();
});
mountMicButtons();
import { SNAP_HZ, pingQuality, shouldSendInput, predictMove, reconcile, InterpBuffer, newSlimState, slimSnapshot, newUnslimState, unslimSnapshot } from './netcode.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const hex = (n) => n.toString(16).padStart(6, '0');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (n) => '<svg viewBox="0 0 24 24"><path d="' + (ICONS[n] || ICONS.star) + '"/></svg>';
/* 生成图标（public/icons/<icon>.webp，128px）铺在图标位上；onerror 时移除自身，露出后面原有的矢量字形 */
const icImg = (n) => '<img class="icimg" alt="" decoding="async" src="icons/' + n + '.webp" onerror="this.remove()">';
const glyph = (g) => '<i class="g">' + g + '</i>';
const show = (id, on) => $(id).classList.toggle('hide', !on);

/* ------------------------------------------------------------------ 设置 */
const S = { snd: true, vol: 0.6, shake: true, shakeLv: 'weak', shadows: false, q: 'auto', name: '' };
try { Object.assign(S, JSON.parse(localStorage.getItem('nt_settings') || '{}')); } catch (e) { /* 首次运行 */ }
const saveS = () => { try { localStorage.setItem('nt_settings', JSON.stringify(S)); } catch (e) { /* 隐私模式 */ } };

/* ------------------------------------------------------------------ 难度（普通 / 困难 / 噩梦；上次的选择存在 localStorage 的 nt_settings.diff） */
function diffDesc(D) {
  return '敌人生命 ×' + D.hp + ' · 伤害 ×' + D.dmg + ' · 刷怪 ×' + D.spawn + ' · 精英 / Boss ×' + D.elite + ' · 经验 ×' + D.xp + ' · 掉落 ×' + D.drop;
}
function diffSeg(el) {
  el.innerHTML = DIFF_ORDER.map((k) => '<button class="segb" type="button" data-d="' + k + '" aria-pressed="false">' + DIFFS[k].name + '</button>').join('');
}
function syncDiffSeg(el, cur, locked) {
  for (const b of el.querySelectorAll('.segb')) { const on = b.dataset.d === cur; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.disabled = !!locked; }
}
function syncDiffUi() {
  const solo = csFor === 'solo';
  show('drow', solo);
  if (solo) { syncDiffSeg($('dseg'), diffOf(S.diff).id, false); $('ddesc').textContent = diffDesc(diffOf(S.diff)); }
  if (state === 'lobby') { const isHost = !!net && net.id === net.host; syncDiffSeg($('ldseg'), roomDiff, !isHost); $('ldesc').textContent = diffDesc(diffOf(roomDiff)) + (isHost ? '' : '（由房主选择）'); }
}
function setDiff(k) { if (!DIFFS[k] || S.diff === k) return; S.diff = k; saveS(); syncDiffUi(); }

const sfx = new Sfx();
let R, view, F = newFrame();
const QL = [[1, 600, 1], [1, 250, 1], [0.75, 250, 1], [0.6, 120, 0], [0.5, 60, 0]];   // [DPR 系数, 粒子上限, 阴影]
let qLevel = 0, fps = 60, fpsN = 0, fpsT = 0, low = 0;

/* ------------------------------------------------------------------ 运行状态 */
let mode = 'none';            // none | solo | host | client
let state = 'menu';           // menu | charsel | lobby | playing | over
let sim = null, net = null, myId = 0, paused = false, offer = null, cur = 'menu', prev = 'menu';
let charSel = 0, csFor = 'solo', myReady = true, reconnecting = false, ping = 0, roster = [], offerAt = 0, hostDown = false;
let roomDiff = 'normal', gameDiff = DIFFS.normal;   // 大厅当前难度（房主决定）/ 本局难度
let acc = 0, snapAcc = 0, last = performance.now(), hudT = 0, lastCt = '', hudHtml = '', actsHtml = '';
let ix = 0, iz = 0, sentX = 0, sentZ = 0, inT = 1e9;
let interp = null, slimSt = null, unslimSt = null, snapN = 0, snapBytes = 0;   // 客户端插值缓冲 / 主机瘦身缓存 / 快照流量统计
const cdMax = [0, 0], cdUntil = [0, 0];
const SCREENS = ['menu', 'charsel', 'lobby', 'cards', 'pause', 'settings', 'codex', 'over'];

function screen(name) {
  for (const s of SCREENS) show(s, s === name);
  cur = name;
}
let toastT = 0;
function toast(msg, ms) {
  const t = $('toast'); t.textContent = msg; show('toast', true);
  clearTimeout(toastT); toastT = setTimeout(() => show('toast', false), ms || 2600);
}
function banner(text, red) {
  const b = $('banner'); b.textContent = text; b.className = red ? 'red' : '';
  void b.offsetWidth; b.className = 'show' + (red ? ' red' : '');
}

function applyQuality() {
  const q = QL[qLevel];
  R.setQuality({ dpr: q[0], particles: q[1], shadows: !!q[2] && S.shadows });
  R.setShake(S.shake ? (S.shakeLv === 'off' || S.shakeLv === 'strong' ? S.shakeLv : 'weak') : 'off'); sfx.setOn(S.snd); sfx.setVol(S.vol);   // 屏幕震动：关 / 弱（默认）/ 强
}
function setQ(v) { S.q = v; qLevel = v === 'mid' ? 2 : v === 'low' ? 4 : 0; low = 0; applyQuality(); saveS(); }
/* 主菜单画质分段控件：流畅 / 均衡 / 精美（档位的 DPR 与阴影由 render 的档位表决定，这里只保存并通知） */
const QSEG = ['smooth', 'balanced', 'ultra'];
function readQ() { try { const v = localStorage.getItem('grass-quality'); return QSEG.includes(v) ? v : 'balanced'; } catch (e) { return 'balanced'; } }
function syncQSeg() {
  const cur = (window.__quality && window.__quality().tier) || readQ();
  for (const b of document.querySelectorAll('#qseg .segb, #sQseg .segb')) {
    const on = b.dataset.q === cur; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
}
function pickQ(name) {
  if (!QSEG.includes(name)) return;
  try { localStorage.setItem('grass-quality', name); } catch (e) { /* 隐私模式 */ }
  if (typeof window.__setQuality === 'function') window.__setQuality(name);
  syncQSeg();
}
function fpsTick(dt) {
  fpsN++; fpsT += dt;
  if (fpsT < 2) return;
  fps = fpsN / fpsT; fpsN = 0; fpsT = 0;
  if (S.q !== 'auto' || state !== 'playing' || document.hidden) { low = 0; return; }
  low = fps < 38 ? low + 1 : 0;
  if (low >= 2 && qLevel < QL.length - 1) { qLevel++; low = 0; applyQuality(); }
}

/* ------------------------------------------------------------------ 菜单 / 选角 / 图鉴 / 设置 */
function enterMenu() {
  mode = 'none'; sim = null; paused = false; offer = null; state = 'menu'; reconnecting = false;
  view.reset(); R.reset(); R.setShowcase(charSel);
  show('hud', false); show('touch', false); show('vig', false);
  screen('menu');
}
function openCharsel(forWhat) { csFor = forWhat; state = forWhat === 'solo' ? 'charsel' : 'lobby'; renderCharsel(); screen('charsel'); R.setShowcase(charSel); }
function renderCharsel() {
  $('cst').textContent = csFor === 'solo' ? '选择角色' : '更换角色';
  $('cgo').textContent = csFor === 'solo' ? '开始' : '确定';
  $('cgrid').innerHTML = CHARS.map((c, i) => {
    const who = csFor === 'lobby' && net && net.players ? net.players.filter((p) => p.char === i).map((p) => p.id === net.id ? '你' : esc(p.name)).slice(0, 3) : [];
    return '<button class="ch' + (i === charSel ? ' on' : '') + '" data-i="' + i + '" style="--cc:#' + hex(c.color) + '">' + (who.length ? '<span class="who">' + who.join(' ') + '</span>' : '') + '<div class="sw"><img class="icimg" src="icons/' + (WEAPONS[c.weapon].icon || 'sword') + '.webp" onerror="this.remove()" alt=""></div><b>' + c.name + '</b><small>' + WEAPONS[c.weapon].name + '</small></button>';
  }).join('');
  const c = CHARS[charSel], w = WEAPONS[c.weapon], L = [['攻击', 'atk'], ['攻速', 'spd'], ['坦度', 'tank'], ['暴击', 'crit'], ['移速', 'move'], ['范围', 'range']];
  $('cdet').innerHTML = '<div class="nm2"><b style="color:#' + hex(c.color) + '">' + c.name + '</b><span>' + c.title + '</span></div><div class="bars">' +
    L.map((l) => '<span>' + l[0] + '</span><div class="tr"><div class="tf" style="width:' + c.bars[l[1]] * 20 + '%"></div></div>').join('') +
    '</div><div class="kv"><b>起始武器 · ' + w.name + '</b>　' + w.desc + '<br><b>专属特长</b>　' + c.passive + '<br><b>生命 ' + c.base.hp + '</b>　<b>移速 ' + c.base.speed + '</b>　<b>暴击 ' + Math.round(c.base.crit * 100) + '%</b>　<b>拾取 ' + c.base.magnet + '</b></div>';
  syncDiffUi();
}

function codexHtml() {
  const it = (rc, name, tag, body) => '<div class="it" style="--rc:' + rc + '"><b>' + name + (tag ? '<i>' + tag + '</i>' : '') + '</b><span>' + body + '</span></div>';
  let h = '<div class="sec">角色（' + CHARS.length + '）</div><div class="list">' + CHARS.map((c) => it('#' + hex(c.color), c.name, c.title, '起始：' + WEAPONS[c.weapon].name + '<br>' + c.passive)).join('') + '</div>';
  h += '<div class="sec">武器（' + Object.keys(WEAPONS).length + '，含召唤）</div><div class="list">' + Object.values(WEAPONS).map((w) => it(RARITY[w.rarity].color, w.name, RARITY[w.rarity].name, w.desc + '<br>' + w.tags.map((t) => TAGS[t].name).join(' / '))).join('') + '</div>';
  h += '<div class="sec">进化（武器满级 + 对应被动满级后出现）</div><div class="list">' + Object.values(EVOS).map((e) => it(RARITY.legend.color, e.name, '传说', WEAPONS[e.weapon].name + ' + ' + CARD[e.need].name + ' 满级<br>' + e.desc)).join('') + '</div>';
  for (const cat of CAT_ORDER) {
    if (cat === 'evo') continue;
    const list = CARDS.filter((c) => c.cat === cat);
    h += '<div class="sec">' + CATS[cat] + '（' + list.length + '）</div><div class="list">' + list.map((c) => it(RARITY[c.rarity].color, c.name, RARITY[c.rarity].name, c.desc + (c.tags.length ? '<br>' + c.tags.map((t) => TAGS[t].name).join(' / ') : ''))).join('') + '</div>';
  }
  h += '<div class="sec">流派加成（集齐 3 / 5 张不同卡）</div><div class="list">' + Object.keys(SYNERGY).map((t) => it(TAGS[t].color, TAGS[t].name, '', SYNERGY[t].join('<br>'))).join('') + '</div>';
  h += '<div class="sec">敌人</div><div class="list">' + ENEMIES.map((e) => it(e.boss ? '#ff5c6c' : '#8fa3b8', e.name, e.boss ? 'BOSS' : '', '生命 ' + e.hp + ' · 伤害 ' + e.dmg + ' · 移速 ' + e.spd)).join('') + '</div>';
  return h;
}

function openSettings(from) { prev = from; syncSettings(); screen('settings'); }
function syncSettings() {
  $('sSnd').classList.toggle('on', S.snd); $('sShd').classList.toggle('on', S.shadows); for (const id of ['sPop', 'sPop2']) $(id).classList.toggle('on', S.pop !== false);
  for (const b of document.querySelectorAll('#sShkSeg .segb')) { const on = b.dataset.v === (S.shake && S.shakeLv !== 'off' ? S.shakeLv : 'off'); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); }
  $('sVol').value = Math.round(S.vol * 100); $('sQ').value = S.q;
  $('sInfo').textContent = '当前 ' + fps.toFixed(0) + ' FPS · 档位 ' + qLevel + (S.q === 'auto' ? '（自动）' : '');
  syncQSeg();
}

/* ------------------------------------------------------------------ 开始游戏 */
function beginCommon() {
  hostDown = false;
  view.reset(); R.reset(); R.setShowcase(-1);
  show('hud', true); show('touch', true); show('cards', false);
  paused = false; offer = null; acc = 0; snapAcc = 0; reconnecting = false; lastCt = ''; hudHtml = ''; actsHtml = '';
  state = 'playing'; screen(null);
  $('acts').innerHTML = ''; $('banner').className = ''; $('dif').textContent = gameDiff.name;
}
function startSolo(c) {
  mode = 'solo'; myId = 1;
  gameDiff = diffOf(S.diff);
  sim = new Sim({ players: [{ id: 1, name: S.name || '幸存者', char: c }], hostId: 1, seed: (Math.random() * 2147483647) | 0, view: { hw: R.hw, hd: R.hd }, diff: gameDiff.id });
  view.remote = false; view.predict = false; view.localId = myId;
  beginCommon();
  hookSim();
}
function startHost(m) {
  mode = 'host'; myId = net.id; roster = m.players;
  gameDiff = diffOf(m.diff);
  sim = new Sim({ players: m.players, hostId: net.id, seed: m.seed, view: { hw: R.hw, hd: R.hd }, diff: gameDiff.id });
  view.remote = false; view.predict = false; view.localId = myId; slimSt = null; snapN = 0; snapBytes = 0;   // 新对局：清掉快照瘦身缓存
  beginCommon();
  hookSim();
}
function startClient(m) {
  mode = 'client'; myId = net.id; sim = null; F = newFrame(); roster = m.players; gameDiff = diffOf(m.diff);
  view.remote = true; view.predict = true; view.localId = myId;
  beginCommon();
  interp = new InterpBuffer(newFrame); unslimSt = newUnslimState();
  for (const p of m.players) view.names.set(p.id, p.name);
}
function hookSim() {
  sim.onBuild = (P) => {
    const b = sim.buildOf(P);
    view.setBuild(b, P.name, P.char);
    if (P.id === myId) { refreshActs(); if (offer) renderCards(); }
    if (mode === 'host') net.relay(b);
  };
  sim.onOffer = (P) => {
    if (mode === 'host') net.relay(sim.offerOf(P));
    if (P.id === myId) showOffer(sim.offerOf(P));
  };
  for (const P of sim.players) { const b = sim.buildOf(P); view.setBuild(b, P.name, P.char); if (mode === 'host') net.relay(b); }
  refreshActs();
}

/* ------------------------------------------------------------------ 联机 */
function netHandlers() {
  return {
    name: () => S.name || '幸存者',
    room: (m) => {
      roomDiff = diffOf(m.diff).id;   // 难度随时记下（即使正在选角界面），回到大厅时显示的一定是最新值
      if (cur === 'charsel') return;
      if (m.started) {                                  // 对局进行中的房间状态
        if (mode !== 'none') return;                    // 断线重连成功：留在游戏里
        if (net.id === net.host) { net.send({ t: 'again' }); toast('你是房主：刷新后对局已中断，回到大厅重新开始'); }   // 房主的模拟状态在刷新时丢失
        else startClient({ players: m.players, diff: m.diff });       // 队友刷新页面：凭同一 token 回到原位置继续
        return;
      }
      if (mode !== 'none') toast('房主结束了对局，回到大厅');   // 房主刷新 / 再来一局 / 重连后回大厅
      enterLobbyRoom(m);
    },
    start: (m) => { if (net.id === net.host) startHost(m); else startClient(m); },
    relay: (d) => {
      if (mode !== 'client') return;
      if (d.t === 's') { if (interp) interp.push(unslimSnapshot(d, unslimSt), decodeSnapshot, performance.now()); }   // 只入缓冲，渲染走插值帧
      else if (d.t === 'b') { view.setBuild(d, d.n, d.ch); if (d.p === myId) { refreshActs(); if (offer) renderCards(); } }
      else if (d.t === 'o' && d.p === myId) showOffer(d);
    },
    act: (from, d) => {
      if (mode !== 'host' || !sim) return;
      if (d.t === 'i') sim.setInput(from, +d.x || 0, +d.z || 0);
      else if (d.t === 'd') sim.dash(from, d.k);
      else if (d.t === 'p') sim.pick(from, d.i | 0);
      else if (d.t === 'r') sim.reroll(from);
      else if (d.t === 's') sim.skip(from);
    },
    gone: (id, host) => { if (host && id !== myId) hostDown = true; if (sim && id !== myId) { sim.removePlayer(id); toast((host ? '房主' : '队友') + '掉线，30 秒内可重连'); } },
    back: (id) => {
      if (id === net.host) hostDown = false;
      if (!sim) return;
      const p = roster.find((q) => q.id === id), q = sim.pm.get(id);
      if (p && (!q || q.gone)) { sim.addPlayer({ id, name: p.name, char: p.char }); if (id === myId) toast('已重新连接'); }
      if (mode === 'host') for (const P of sim.players) if (!P.gone) net.relay(sim.buildOf(P));   // 给刚回来的客户端补发全队构筑
    },
    left: (id) => { if (sim) sim.removePlayer(id); },
    hostgone: () => { toast('房主已离开，游戏结束'); enterMenu(); },
    err: (m) => { $('lerr').textContent = m; if (state !== 'lobby') toast(m); if (reconnecting) { reconnecting = false; enterMenu(); } },
    status: (s) => {
      if (s === 'reconnecting') { reconnecting = true; if (state === 'lobby') $('lerr').textContent = '连接中断，正在重连…'; }
      else if (s === 'closed') { if (state === 'lobby' || state === 'playing' || state === 'over') { toast('与服务器的连接已断开'); enterMenu(); } }
    },
    latency: (ms) => { ping = ms; },
  };
}
function enterLobbyRoom(m) {
  state = 'lobby'; mode = 'none'; sim = null; offer = null; paused = false; reconnecting = false;
  view.reset(); R.reset(); R.setShowcase(charSel);
  show('hud', false); show('touch', false); show('vig', false);
  show('lpre', false); show('lroom', true); screen('lobby');
  renderRoom(m);
}
function renderRoom(m) {
  $('rcode').textContent = m.code;
  $('mems').innerHTML = m.players.map((p) => {
    const c = CHARS[p.char] || CHARS[0];
    return '<div class="mem' + (p.ready ? ' rdy' : '') + '" data-vid="' + p.id + '" style="--cc:#' + hex(c.color) + '"><i></i><b>' + esc(p.name) + '</b><em>' + c.name + ' · ' + WEAPONS[c.weapon].name + '</em><span class="st">' + (p.id === m.host ? '房主' : p.ready ? '已准备' : '未准备') + (p.on ? '' : ' · 掉线') + '</span></div>';
  }).join('');
  roomDiff = diffOf(m.diff).id; syncDiffUi();
  const me = m.players.find((p) => p.id === net.id);
  if (me) { charSel = me.char; myReady = me.ready; R.setShowcase(charSel); }
  const isHost = net.id === m.host, all = m.players.every((p) => p.ready || p.id === m.host), live = !!m.started;
  show('bStart', isHost || live); show('bReady', !isHost && !live); show('bChar', !live);
  $('bReady').textContent = myReady ? '取消准备' : '准备';
  $('bStart').disabled = !all || live;
  $('bStart').textContent = live ? '对局进行中 · 已回到原位置' : all ? '开始游戏' : '等待队友准备…';
}
function lobbyConnect(fn) {
  $('lerr').textContent = '';
  if (!net) net = new Net(netHandlers());
  $('lerr').textContent = '正在连接服务器…';
  net.connect().then(fn).catch((e) => { $('lerr').textContent = e.message || '连接失败'; });
}
function openLobby() {
  state = 'lobby'; show('lpre', true); show('lroom', false); $('lerr').textContent = ''; $('pname').value = S.name;
  let lastCode = ''; try { lastCode = sessionStorage.getItem('nt_room') || ''; } catch (e) { /* 隐私模式 */ }
  $('jcode').value = lastCode;
  R.setShowcase(charSel); screen('lobby');
}

/* ------------------------------------------------------------------ 选卡 */
function myBuild() { const me = view.players.get(myId); return me && me.hasBuild ? me : { weapons: [], cards: {} }; }
function showOffer(o) {
  offer = o; offerAt = performance.now(); renderCards(); screen('cards');
  if (o.c.some((k) => { const r = cardOf(k).rarity; return r === 'epic' || r === 'legend'; })) sfx.play('legend'); else sfx.play('level');
}
function closeOffer() { offer = null; if (cur === 'cards') screen(null); }
// 描述里的数值收益高亮：带符号的数字与「X×等级」；诅咒卡正负号含义相反
function numHi(s, curse) {
  return String(s).replace(/([+\-−]\s?\d+(?:\.\d+)?\s?%?)|(\d+(?:\.\d+)?\s*[×x]\s*等级)/g, (m, a, b) => {
    if (b) return '<em>' + b + '</em>';
    const bad = m[0] === '-' || m[0] === '−' ? !curse : curse;
    return '<em' + (bad ? ' class="dn"' : '') + '>' + m + '</em>';
  });
}
function cardTags(key) { const c = cardOf(key), a = cardArg(key); return c.tags.length ? c.tags : (c.up && a && WEAPONS[a] ? WEAPONS[a].tags : []); }
// 进化 / 流派联动提示（优先用 EVOS / SYNERGY 数据）
function cardHint(key, c, lv, P, tc) {
  const out = [], tg = cardTags(key);
  if (c.weapon) { for (const k in EVOS) { const e = EVOS[k]; if (e.weapon === c.weapon) out.push((P.cards[e.need] ? '已拥有【' + CARD[e.need].name + '】，' : '搭配【' + CARD[e.need].name + '】，') + '满级后进化为「' + e.name + '」'); } }
  else if (!c.up && !c.evo) { for (const k in EVOS) { const e = EVOS[k]; const w = e.need === c.id && P.weapons.find((x) => x.id === e.weapon && !x.evo); if (w) out.push('【' + WEAPONS[e.weapon].name + '】Lv.' + w.lv + ' → 5 后进化为「' + e.name + '」'); } }
  const t = tg[0];
  if (!out.length && t && tc[t] != null && SYNERGY[t]) {
    const n = tc[t] + (!c.up && !c.evo && lv === 0 ? 1 : 0);
    if (n > tc[t] && tc[t] < 3) out.push(TAGS[t].name + ' ' + tc[t] + ' → ' + n + '：解锁「' + SYNERGY[t][0] + '」');
    else if (n > tc[t] && tc[t] < 5) out.push(TAGS[t].name + ' ' + tc[t] + ' → ' + n + '：解锁「' + SYNERGY[t][1] + '」');
    else if (n > tc[t]) out.push(TAGS[t].name + ' 流派已满（' + SYNERGY[t][1] + '）');
    else if (tc[t] >= 3) out.push('已激活 ' + TAGS[t].name + ' ' + SYNERGY[t][tc[t] >= 5 ? 1 : 0]);
  }
  return out[0] || '';
}
function renderCards() {
  if (!offer) return;
  const P = myBuild();
  $('cttl').textContent = offer.ch ? '宝箱' : '升级';
  const tc = tagCounts(P.cards, P.weapons);
  $('crow').innerHTML = offer.c.map((key, i) => {
    const c = cardOf(key), r = RARITY[c.rarity], lv = cardLevel(key, P), tg = cardTags(key);
    let lt;
    if (c.evo) lt = '进化';
    else if (c.weapon) lt = lv ? 'Lv.' + lv + ' → ' + (lv + 1) : '新武器';
    else if (c.up && c.up === 'lv') lt = '武器 Lv.' + lv + ' → ' + (lv + 1);
    else lt = lv ? 'Lv.' + lv + ' → ' + (lv + 1) : c.up ? '新强化' : '新';
    const lp = lt.split(' → '), lh = lp.length > 1 ? lp[0] + '<i>→</i><b>' + lp[1] + '</b>' : '<b>' + lp[0] + '</b>';
    return '<button class="card r-' + c.rarity + '" data-i="' + i + '" style="--rc:' + r.color + ';--ic:' + (tg[0] ? TAGS[tg[0]].color : r.color) + '"><div class="ct"><span>' + CATS[c.cat] + '</span><span>' + r.name + '</span></div><div class="ci">' + icImg(c.icon) + icon(c.icon) + '</div><div class="cn">' + cardTitle(key) + '</div><div class="cl">' + lh + '</div><div class="cd">' + numHi(cardDesc(key), c.cat === 'curse') + '</div>' +
      (tg.length ? '<div class="chips">' + tg.map((t) => '<span class="tg" style="--tc:' + TAGS[t].color + '">' + TAGS[t].name + '</span>').join('') + '</div>' : '') +
      '<div class="cs">' + cardHint(key, c, lv, P, tc) + '</div><span class="key">' + (i + 1) + '</span></button>';
  }).join('');
  $('bReroll').textContent = '刷新（' + offer.r + '）'; $('bReroll').disabled = offer.r <= 0;
  $('bSkip').textContent = '跳过（回血 + 经验）';
  const syn = [];
  const tags = Object.keys(TAGS).map((t) => '<span class="' + (tc[t] >= 3 ? 'on' : '') + '" style="--tc:' + TAGS[t].color + '">' + TAGS[t].name + ' ' + tc[t] + '<i>/3/5</i></span>').join('');
  const own = P.weapons.map((w) => '<span style="--rc:' + RARITY[WEAPONS[w.id].rarity].color + '">' + (w.evo ? EVOS[Object.keys(EVOS).find((k) => EVOS[k].weapon === w.id)].name : WEAPONS[w.id].name) + ' Lv.' + w.lv + '</span>')
    .concat(Object.keys(P.cards).filter((k) => CARD[k] && CARD[k].cat !== 'evo').map((k) => '<span style="--rc:' + RARITY[CARD[k].rarity].color + '">' + CARD[k].name + ' ' + P.cards[k] + '</span>')).join('');
  for (const t in SYNERGY) { if (tc[t] >= 3) syn.push(TAGS[t].name + ' ' + SYNERGY[t][0]); if (tc[t] >= 5) syn.push(TAGS[t].name + ' ' + SYNERGY[t][1]); }
  $('build').innerHTML = '<div class="tags">' + tags + '</div><div class="own">' + (own || '<span>还没有强化</span>') + '</div><div class="syn">' + (syn.length ? '已激活：' + syn.join('；') : '同流派集齐 3 / 5 张不同卡可获得额外加成') + '</div>';
}
function pick(i) { if (!offer) return; sfx.play('card'); act({ t: 'p', i }); closeOffer(); }
function reroll() { if (!offer || offer.r <= 0) return; sfx.play('reroll'); act({ t: 'r' }); }
function skip() { if (!offer) return; sfx.play('heal'); act({ t: 's' }); closeOffer(); }
function act(d) { if (mode === 'client') net.act(d); else if (sim) { if (d.t === 'p') sim.pick(myId, d.i); else if (d.t === 'r') sim.reroll(myId); else if (d.t === 's') sim.skip(myId); } }

/* ------------------------------------------------------------------ 位移按钮 / 冲刺 */
function refreshActs() {
  const me = view.players.get(myId), c = me && me.hasBuild ? me.cards : {}, st = me && me.st ? me.st : { cd: 1 };
  cdMax[0] = c.d_dash ? Math.max(1.2, 4.5 - 0.4 * c.d_dash) * st.cd : 0;
  cdMax[1] = c.d_blink ? Math.max(2, 7 - 0.6 * c.d_blink) * st.cd : 0;
  const html = (c.d_dash ? actBtn(0) : '') + (c.d_blink ? actBtn(1) : '') + (c.d_shadow ? actBtn(2) : '');
  if (html !== actsHtml) { actsHtml = html; $('acts').innerHTML = html; for (const k in skState) skState[k].was = false; }
}
// 按钮面 = 生成图标（失败回退到单字字形）+ 冷却扇形扫描（::before）+ 秒数
function actBtn(k) {
  const S = SKILLS[k], c = CARD[S.key], n = (c && c.icon) || '';
  return '<button class="act' + (S.auto ? ' auto' : '') + '" data-k="' + k + '" style="--c:' + S.color + '" aria-label="' + S.name + '">' + (n ? icImg(n) : '') + '<span class="gl">' + glyph(S.gl) + '</span><span class="sec"></span></button>';
}
function triggerDash(kind) {
  if (mode === 'none' || state !== 'playing' || !cdMax[kind]) return;
  if (cdUntil[kind] > performance.now()) return;
  cdUntil[kind] = performance.now() + cdMax[kind] * 1000;
  // 与双击屏幕 / 空格 / Shift 完全同一条路径：主机本地直接结算，客户端发给主机；方向取当前摇杆输入，无输入时模拟取朝向 / 远离敌人
  if (mode === 'client') net.act({ t: 'd', k: kind }); else sim.dash(myId, kind);
}
function tapDash() {
  const now = performance.now();
  const k = cdMax[0] && cdUntil[0] <= now ? 0 : cdMax[1] ? 1 : cdMax[0] ? 0 : -1;
  if (k >= 0) triggerDash(k);
}

/* ------------------------------------------------------------------ 技能冷却 HUD / 触发飘字 / 暂停一览 */
// 主动与位移技能：key = 玩家卡牌 id；cd / max 取自模拟玩家状态（客户端收不到时用同一公式本地估算）
const SKILLS = [
  { key: 'd_dash', name: '寒霜冲刺', gl: '冲', color: '#7fd8ff', cd: 'dashCd', max: 'dashCdMax', est: (lv, st) => Math.max(1.2, 4.5 - 0.4 * lv) * st.cd },
  { key: 'd_blink', name: '炎闪', gl: '闪', color: '#ff7a3c', cd: 'blinkCd', max: 'blinkCdMax', est: (lv, st) => Math.max(2, 7 - 0.6 * lv) * st.cd },
  // 雷影步在模拟里是自动触发（无手动入口），按钮只做状态显示：自动充能 + 冷却扫描
  { key: 'd_shadow', name: '雷影步', gl: '雷', color: '#e8c22e', cd: 'shadowT', max: 'shadowTMax', auto: true, est: (lv, st) => Math.max(1, 6 - 0.5 * lv) * st.cd },
];
const WEAPON_COLORS = { phys: '#8f8676', fire: '#ff7a3c', frost: '#7fd8ff', lightning: '#e8c22e', poison: '#7be36a', summon: '#c79bff' };
const skState = {};            // key → { lv, cd, max, on, was }
let skRowHtml = '', skWsHtml = '', skOn = false;
const escAttr = (s) => esc(s).replace(/"/g, '&quot;');
function skRead(S, me, H) {
  const st = (me && me.st) || { cd: 1 }, lv = (me && me.cards && me.cards[S.key]) | 0;
  const src = H || me || {}, o = skState[S.key] || (skState[S.key] = { lv: 0, cd: 0, max: 0, on: false, was: false });
  o.lv = lv;
  let max = +src[S.max] || 0, cd = +src[S.cd] || 0;
  if (!max || !(cd >= 0)) {                                                 // 字段缺失（联机客户端）：用本地按键冷却估算；无本地记录则退化为「已就绪」
    max = lv ? S.est(lv, st) : 0; cd = 0;
    const k = S.key === 'd_dash' ? 0 : S.key === 'd_blink' ? 1 : -1;
    if (k >= 0 && cdMax[k] > 0) cd = clamp((cdUntil[k] - performance.now()) / 1000, 0, max);
  }
  if (cd > max) cd = max;
  o.cd = cd; o.max = max; o.on = !!lv && max > 0;
  if (o.on && o.was && cd > o.was + 0.25) skPop(S.name, S.color);           // 冷却被重置 = 技能刚触发
  o.was = cd;
}
function skPop(text, color) {
  if (!S.pop || state !== 'playing') return;
  const box = $('skpop'), el = document.createElement('div');
  el.className = 'skp'; el.textContent = text; el.style.setProperty('--c', color);
  box.appendChild(el);
  while (box.children.length > 3) box.removeChild(box.firstChild);
  setTimeout(() => { if (el.parentNode) el.parentNode.removeChild(el); }, 1150);
}
function skHud() {
  const me = view.players.get(myId), H = sim && sim.pm ? sim.pm.get(myId) : null;
  if (!me || !me.hasBuild || state !== 'playing') {            // 还没构筑 / 已回菜单：收起并清空记忆
    if (skOn) { skOn = false; skRowHtml = skWsHtml = ''; for (const k in skState) delete skState[k]; $('skpop').textContent = ''; }
    show('skhud', false); return;
  }
  skOn = true; show('skhud', true);
  for (const id of ['sPop', 'sPop2']) $(id).classList.toggle('on', S.pop !== false);
  let wh = '';
  for (const S of SKILLS) skRead(S, me, H);
  const ws = me.weapons || [];
  for (const w of ws) { const d = WEAPONS[w.id]; if (d) wh += '<div class="skw" style="--c:' + (WEAPON_COLORS[d.tags && d.tags[0]] || RARITY[d.rarity].color) + '">' + icImg(d.icon) + glyph(esc(d.name.charAt(0))) + '<div class="bar"><i></i></div></div>'; }
  if (wh !== skWsHtml) { skWsHtml = wh; $('skws').innerHTML = wh; show('skws', !!wh); }
  for (const S of SKILLS) {                                     // 右侧按钮：扇形扫描 + 剩余秒数；就绪瞬间脉冲并响一声轻提示
    const o = skState[S.key]; if (!o.on) continue;
    const q = $('acts').querySelector('[data-k="' + SKILLS.indexOf(S) + '"]'); if (!q) continue;
    const f = o.max > 0 ? clamp(o.cd / o.max, 0, 1) : 0, sec = q.lastChild, txt = f > 0 ? (o.cd >= 1 ? String(Math.ceil(o.cd)) : o.cd.toFixed(1)) : '';
    q.style.setProperty('--f', f.toFixed(3));
    q.classList.toggle('cd', f > 0);
    if (sec.textContent !== txt) sec.textContent = txt;
    if (f <= 0 && q.dataset.cd === '1') { q.classList.remove('rdy'); void q.offsetWidth; q.classList.add('rdy'); sfx.play('card'); }
    q.dataset.cd = f > 0 ? '1' : '0';
  }
  const wq = $('skws').children;
  for (let i = 0; i < ws.length && i < wq.length; i++) {         // 武器细冷却条：缺字段时按 0 处理，只显示图标
    const w = ws[i], hw = H && H.weapons ? H.weapons.find((x) => x.id === w.id) : null, src = hw || w;
    const max = +src.cdMax || 0, cd = +src.cd || 0;
    wq[i].style.setProperty('--f', max > 0 ? clamp(cd / max, 0, 1).toFixed(3) : '0');
  }
}
for (const id of ['sPop', 'sPop2']) { const el = $(id); if (el) el.onclick = () => { sfx.unlock(); sfx.play('click'); S.pop = S.pop === false; saveS(); }; }
function skPanel() {
  const me = view.players.get(myId), P = me && me.hasBuild ? me : { weapons: [], cards: {} };
  const row = (gl, c, name, lv, rc, desc, ic) => '<div class="it" style="--rc:' + rc + '"><div class="gl" style="--c:' + c + '">' + (ic ? icImg(ic) : '') + glyph(gl) + '</div><div><b>' + name + '<i>' + lv + '</i></b><span>' + desc + '</span></div></div>';
  let h = '', any = false;
  for (const S of SKILLS) { const lv = P.cards[S.key] | 0; if (!lv || !CARD[S.key]) continue; any = true; h += row(S.gl, S.color, CARD[S.key].name, 'Lv.' + lv, S.color, CARD[S.key].desc, CARD[S.key].icon); }
  if (any) h = '<div class="sec">技能</div>' + h;
  if (P.weapons.length) {
    any = true;
    h += '<div class="sec">武器</div>' + P.weapons.map((w) => {
      const d = WEAPONS[w.id], e = Object.keys(EVOS).find((k) => EVOS[k].weapon === w.id);
      const nm = w.evo && e ? EVOS[e].name : d.name, desc = w.evo && e ? EVOS[e].desc : d.desc;
      return row(escAttr(nm.charAt(0)), WEAPON_COLORS[d.tags && d.tags[0]] || RARITY[d.rarity].color, esc(nm), 'Lv.' + w.lv + (w.evo ? ' · 已进化' : ''), RARITY[d.rarity].color, esc(desc), d.icon);
    }).join('');
  }
  show('psk', any);
  if (any) $('psk').innerHTML = h;
}

/* ------------------------------------------------------------------ HUD */
function hud() {
  if (mode === 'none') return;
  const now = performance.now();
  const me = view.players.get(myId);
  $('xpf').style.width = clamp((view.lv[1] / view.lv[2]) * 100, 0, 100).toFixed(1) + '%';
  const t = Math.floor(view.time), ct = String((t / 60) | 0).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
  if (ct !== lastCt) { $('clock').firstChild.nodeValue = ct; lastCt = ct; }
  $('lvt').textContent = 'Lv.' + view.lv[0];
  $('kills').textContent = '击杀 ' + view.kl;
  let h = '';
  for (const P of view.players.values()) {
    // 倒地队友在 HUD 里显示流血倒计时（flags 位 5 = 倒地可救，高位 = 剩余秒数；见 sim.js 的 pflags）
    const tag = !(P.flags & 1) ? (P.flags & 32 ? ' · 倒地 ' + ((P.flags >> 16) & 63) + ' 秒' : ' · 阵亡') : '';
    h += '<div class="pp' + (P.flags & 1 ? '' : ' down') + '" data-vid="' + P.id + '"><b>' + esc(P.name || '…') + tag + '</b><div class="hb"><div class="hf" style="width:' + clamp((P.hp / P.maxHp) * 100, 0, 100).toFixed(0) + '%"></div><div class="hs" style="width:' + clamp((P.shield / P.maxHp) * 100, 0, 100).toFixed(0) + '%"></div></div></div>';
  }
  if (h !== hudHtml) { hudHtml = h; $('plist').innerHTML = h; }
  const b = view.bo; show('boss', !!b);
  if (b) { $('bossn').textContent = ENEMIES[b[3]].name; $('bossf').style.width = clamp((b[1] / b[2]) * 100, 0, 100).toFixed(1) + '%'; }
  let note = '';
  if (reconnecting) note = '连接中断，正在重连（30 秒内可回到房间）…';
  else if (hostDown) note = '房主掉线，等待重连（30 秒内不回来则游戏结束）…';
  else if (view.ps === 1) note = '房主正在选卡，全队暂停中…';
  else if (view.ps === 2 && mode === 'client') note = '房主已暂停';
  show('note', !!note); if (note) $('note').textContent = note;
  $('vig').classList.toggle('on', !!me && !!(me.flags & 1) && me.hp < me.maxHp * 0.3 && state === 'playing');
  if (offer) {
    const H = sim ? sim.pm.get(myId) : null;
    if (mode !== 'client' && H && H.choosing) $('csub').textContent = (mode === 'host' ? '全队暂停中 · ' : '') + Math.max(0, Math.ceil(H.offerT)) + ' 秒后自动选择第一张';
    else if (mode === 'client') $('csub').textContent = '选择一张强化（世界不会暂停）';
    if (me && !(me.flags & 2) && now - offerAt > 700) closeOffer();   // 已被自动选择或失效
  }
  $('net').innerHTML = mode === 'solo' ? '单人' : mode === 'host' ? '联机 · 房主' : mode === 'client' ? '联机 · 客户端' : '';
  show('ping', mode !== 'solo' && mode !== 'none' && ping > 0);
  if (ping > 0) { $('pingv').textContent = ping.toFixed(0) + ' ms'; $('pingd').className = 'q' + pingQuality(ping); }
}

function endGame() {
  state = 'over'; offer = null; show('touch', false); show('vig', false);
  const win = view.go === 2, t = Math.floor(view.time);
  $('otitle').textContent = win ? '夜潮退散' : '全员倒下'; $('otitle').className = 'big ' + (win ? 'win' : 'lose');
  const D = gameDiff, score = Math.round((t * 10 + view.kl * 5 + view.lv[0] * 100 + (win ? 5000 : 0)) * D.hp * D.dmg * D.spawn * D.elite);   // 得分 = 基础分 × 难度倍率
  let h = '<tr><td>难度</td><td>' + D.name + '（生命 ×' + D.hp + ' · 伤害 ×' + D.dmg + ' · 刷怪 ×' + D.spawn + '）</td></tr><tr><td>得分</td><td>' + score + '</td></tr><tr><td>存活时间</td><td>' + ((t / 60) | 0) + ' 分 ' + (t % 60) + ' 秒</td></tr><tr><td>队伍等级</td><td>' + view.lv[0] + '</td></tr><tr><td>击杀</td><td>' + view.kl + '</td></tr><tr><td>金币</td><td>' + view.gd + '</td></tr>';
  for (const P of view.players.values()) h += '<tr><td>' + esc(P.name) + '（' + CHARS[P.char].name + '）</td><td>' + P.weapons.map((w) => WEAPONS[w.id].name + (w.evo ? '★' : '') + ' ' + w.lv).join('、') + '</td></tr>';
  $('otab').innerHTML = h;
  screen('over');
  sfx.play(win ? 'banner3' : 'banner5');
}

function setPaused(p) {
  if (state !== 'playing' || offer) return;
  paused = p;
  if (sim) sim.paused = p && mode === 'host';
  if (p) { $('pttl').textContent = mode === 'client' ? '暂停（世界仍在继续）' : '暂停'; skPanel(); screen('pause'); } else screen(null);
}

/* ------------------------------------------------------------------ 输入 */
const keys = new Set();
function keyDir() {
  let x = 0, z = 0;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) x -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) x += 1;
  if (keys.has('KeyW') || keys.has('ArrowUp')) z -= 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) z += 1;
  const l = Math.hypot(x, z);
  return l ? [x / l, z / l] : null;
}
let joyId = null, jx = 0, jy = 0, jv = [0, 0], lastTap = 0, ltx = 0, lty = 0, lastTap2 = 0;
function applyInput() {
  const k = keyDir();
  if (k) { ix = k[0]; iz = k[1]; } else { ix = jv[0]; iz = jv[1]; }
}
function bindInput() {
  const touch = $('touch'), joy = $('joy'), knob = $('knob');
  const move = (e) => {
    let dx = e.clientX - jx, dy = e.clientY - jy; const d = Math.hypot(dx, dy), R0 = 52;
    if (d > R0) { jx += (dx / d) * (d - R0); jy += (dy / d) * (d - R0); dx = e.clientX - jx; dy = e.clientY - jy; joy.style.transform = 'translate(' + jx + 'px,' + jy + 'px)'; }
    knob.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
    const m = Math.min(1, d / R0);
    jv = d > 7 ? [(dx / d) * m, (dy / d) * m] : [0, 0];
  };
  const end = (e) => { if (e.pointerId !== joyId) return; joyId = null; jv = [0, 0]; show('joy', false); };
  touch.addEventListener('pointerdown', (e) => {
    sfx.unlock();
    const now = performance.now();
    if (joyId === null) {
      if (now - lastTap < 300 && Math.hypot(e.clientX - ltx, e.clientY - lty) < 64) { tapDash(); lastTap = 0; } else { lastTap = now; ltx = e.clientX; lty = e.clientY; }
      joyId = e.pointerId; jx = e.clientX; jy = e.clientY;
      try { touch.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
      joy.style.transform = 'translate(' + jx + 'px,' + jy + 'px)'; knob.style.transform = 'translate(0,0)'; show('joy', true);
      if (e.pointerType === 'mouse') move(e);
    } else if (now - lastTap2 < 320) { tapDash(); lastTap2 = 0; } else lastTap2 = now;
    e.preventDefault();
  });
  touch.addEventListener('pointermove', (e) => { if (e.pointerId === joyId) { move(e); e.preventDefault(); } });
  touch.addEventListener('pointerup', end); touch.addEventListener('pointercancel', end); touch.addEventListener('lostpointercapture', end);
  // 主动技能按钮：点击即放（手动技能走 triggerDash = 双击 / 空格 / Shift 的同一入口；雷影步为自动技能，按钮只显示状态）
  $('acts').addEventListener('pointerdown', (e) => { const b = e.target.closest('.act'); if (b && !b.classList.contains('auto')) { sfx.unlock(); triggerDash(+b.dataset.k); e.preventDefault(); e.stopPropagation(); } });

  addEventListener('keydown', (e) => {
    if (e.target && e.target.tagName === 'INPUT') return;
    sfx.unlock();
    if (e.code === 'Escape' || e.code === 'KeyP') { if (state === 'playing' && cur !== 'settings' && cur !== 'codex') setPaused(!paused); else if (cur === 'settings') screen(prev); return; }
    if (cur === 'cards' && offer) {
      if (e.code === 'Digit1' || e.code === 'Numpad1') return pick(0);
      if (e.code === 'Digit2' || e.code === 'Numpad2') return pick(1);
      if (e.code === 'Digit3' || e.code === 'Numpad3') return pick(2);
      if (e.code === 'KeyR') return reroll();
    }
    if (state !== 'playing') return;
    if (e.code === 'Space') { triggerDash(0); e.preventDefault(); return; }
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.code === 'KeyE') { triggerDash(1); return; }
    if (/^(Key[WASD]|Arrow)/.test(e.code)) { keys.add(e.code); e.preventDefault(); }
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => { keys.clear(); joyId = null; jv = [0, 0]; show('joy', false); });
  document.addEventListener('touchmove', (e) => { if (!(e.target.closest && e.target.closest('.screen'))) e.preventDefault(); }, { passive: false });
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  document.addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener('dblclick', (e) => e.preventDefault());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { sfx.suspend(); if (mode !== 'client') setPaused(true); else if (net) net.act({ t: 'i', x: 0, z: 0, ts: performance.now() }); }
    else { last = performance.now(); if (!paused) sfx.resume(); }
  });
  addEventListener('resize', () => R.resize());
  addEventListener('orientationchange', () => setTimeout(() => R.resize(), 200));
}

/* ------------------------------------------------------------------ 界面事件 */
function bindUi() {
  const on = (id, fn) => $(id).addEventListener('click', (e) => { sfx.unlock(); sfx.play('click'); fn(e); });
  on('bSolo', () => openCharsel('solo'));
  on('bCoop', openLobby);
  on('bCodex', () => { $('cx').innerHTML = codexHtml(); screen('codex'); });
  on('bCxBack', () => screen('menu'));
  on('bSet', () => openSettings('menu'));
  on('bPSet', () => openSettings('pause'));
  on('bSetBack', () => screen(prev));
  on('bFull', () => { const d = document.documentElement; if (document.fullscreenElement) document.exitFullscreen(); else if (d.requestFullscreen) d.requestFullscreen().catch(() => {}); });
  $('sSnd').onclick = () => { S.snd = !S.snd; applyQuality(); saveS(); syncSettings(); };
  $('sShkSeg').onclick = (e) => { const b = e.target.closest('.segb'); if (!b) return; sfx.unlock(); sfx.play('click'); S.shakeLv = b.dataset.v === 'off' || b.dataset.v === 'strong' ? b.dataset.v : 'weak'; S.shake = S.shakeLv !== 'off'; applyQuality(); saveS(); syncSettings(); };   // 关 / 弱 / 强，随 nt_settings 一起保存
  $('sShd').onclick = () => { S.shadows = !S.shadows; applyQuality(); saveS(); syncSettings(); };
  $('sVol').oninput = (e) => { S.vol = +e.target.value / 100; applyQuality(); saveS(); };
  $('sQ').onchange = (e) => { setQ(e.target.value); syncSettings(); };
  for (const id of ['qseg', 'sQseg']) $(id).onclick = (e) => { const b = e.target.closest('.segb'); if (!b) return; sfx.unlock(); sfx.play('click'); pickQ(b.dataset.q); syncSettings(); };
  syncQSeg();

  $('dseg').onclick = (e) => { const b = e.target.closest('.segb'); if (!b) return; sfx.unlock(); sfx.play('click'); setDiff(b.dataset.d); };
  $('ldseg').onclick = (e) => { const b = e.target.closest('.segb'); if (!b || b.disabled || !net || net.id !== net.host) return; sfx.unlock(); sfx.play('click'); net.lobby({ diff: b.dataset.d }); };   // 只有房主能改，服务器广播后全员同步
  diffSeg($('dseg')); diffSeg($('ldseg')); syncDiffUi();
  $('cgrid').onclick = (e) => { const b = e.target.closest('.ch'); if (!b) return; sfx.unlock(); sfx.play('click'); charSel = +b.dataset.i; renderCharsel(); R.setShowcase(charSel); };
  on('cgo', () => {
    if (csFor === 'solo') startSolo(charSel);
    else { net.lobby({ char: charSel }); screen('lobby'); }
  });
  on('bCreate', () => { S.name = $('pname').value.trim().slice(0, 12); saveS(); lobbyConnect(() => net.create(S.name)); });
  on('bJoin', () => {
    const code = $('jcode').value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length < 4) return ($('lerr').textContent = '请输入 4–6 位房间码');
    S.name = $('pname').value.trim().slice(0, 12); saveS();
    lobbyConnect(() => net.join(code, S.name));
  });
  on('bChar', () => openCharsel('lobby'));
  on('bReady', () => net.lobby({ ready: !myReady }));
  on('bStart', () => net.start());
  on('bLeave', () => { if (net) net.leave(); openLobby(); });
  on('bLBack', () => { if (net) net.leave(); enterMenu(); });
  $('pname').addEventListener('change', () => { S.name = $('pname').value.trim().slice(0, 12); saveS(); });

  $('crow').onclick = (e) => { const c = e.target.closest('.card'); if (c) pick(+c.dataset.i); };
  on('bReroll', reroll); on('bSkip', skip);
  on('pausebtn', () => setPaused(true));
  on('bResume', () => setPaused(false));
  on('bQuit', () => { if (net && net.room) net.leave(); enterMenu(); });
  on('bAgain', () => { if (mode === 'solo') openCharsel('solo'); else if (net && net.connected && net.room) { if (net.id === net.host) { net.send({ t: 'again' }); toast('已回到大厅'); } else toast('等待房主返回大厅…'); } else enterMenu(); });
  on('bOMenu', () => { if (net && net.room) net.leave(); enterMenu(); });
}

/* ------------------------------------------------------------------ 主循环 */
/* 客户端主循环：插值缓冲产出渲染帧 → 本地玩家预测 + 平滑校正 → 插值帧驱动视图 */
function clientFrame(dt, now) {
  const P = interp.sample(dt * 1000, ping, now);
  if (P) view.apply(P, false);
  const me = view.players.get(myId); if (!me || me.tx === undefined) return;   // 还没收到第一份快照
  const can = state === 'playing' && view.ps === 0 && (me.flags & 1) && !(me.flags & 6);
  if (can) {
    predictMove(me, ix, iz, dt, ARENA - 0.6);                         // 本地输入即时生效（与主机同一套速度规则）
    reconcile(me, ix, iz, Math.min(0.3, interp.gapMs / 1000), dt);    // 快照校正：误差小则平滑拉回，误差过大才直接对齐
    me.x = clamp(me.x, -ARENA + 0.6, ARENA - 0.6); me.z = clamp(me.z, -ARENA + 0.6, ARENA - 0.6);
  } else { const k = Math.min(1, dt * 12); me.x += (me.tx - me.x) * k; me.z += (me.tz - me.z) * k; }
}

function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000)); last = now;
  fpsTick(dt);
  applyInput();
  if (mode !== 'none' && sim) {
    if (state === 'playing' && !paused) {
      acc += dt; let n = 0;
      while (acc >= STEP && n < 4) { sim.setInput(myId, ix, iz); sim.step(STEP); acc -= STEP; n++; }
      if (n === 4) acc = 0;
    }
    sim.writeFrame(F); view.apply(F, true);
    if (mode === 'host') { snapAcc += dt; if (snapAcc >= 1 / SNAP_HZ) { snapAcc = 0; if (!slimSt) slimSt = newSlimState(); const d = slimSnapshot(sim.snapshot(), slimSt); snapN++; snapBytes += JSON.stringify(d).length; net.relay(d); } }
  } else if (mode === 'client' && interp) {
    clientFrame(dt, now);
    if (state === 'playing') { inT += dt * 1000; if (shouldSendInput(ix !== sentX || iz !== sentZ, inT)) { inT = 0; sentX = ix; sentZ = iz; net.act({ t: 'i', x: ix, z: iz }); } }
  }
  if (mode !== 'none') {
    view.update(dt);
    if (view.go && state !== 'over') endGame();
  }
  R.render(view, dt);
  hudT += dt; if (hudT >= 0.1) { hudT = 0; hud(); }
  voiceT += dt; if (voiceT >= 0.08) { voiceT = 0; if (net && net.voice) net.voice.tick(); voiceUi(); }
  if (mode !== 'none') skHud();
}

/* ------------------------------------------------------------------ 启动 */
function boot() {
  try { R = new Renderer($('c'), $('layer')); }
  catch (e) { $('loadm').innerHTML = '无法创建 WebGL 画面：' + esc(e.message) + '<br>请使用支持 WebGL 的浏览器。'; return; }
  view = new View();
  R.onEvent = (n) => {
    if (n.startsWith('banner')) {
      const k = +n.slice(6);
      banner(['怪潮来袭', 'BOSS 降临', '夜潮退散', 'BOSS 已被讨伐', '全员倒下'][k - 1] || '', k === 1 || k === 2 || k === 5);
    }
    sfx.play(n);
  };
  setQ(S.q); applyQuality();
  bindUi(); bindInput();
  $('ver').textContent = 'Three.js r160 · 零构建 · 2–4 人联机';
  enterMenu();
  show('load', false);
  setInterval(() => { if (net && net.connected) net.send({ t: 'ping', ts: performance.now() }); }, 1000);   // 每秒测一次 RTT
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) navigator.serviceWorker.register('sw.js').catch(() => {});
  // 断线重连：刷新页面后凭 sessionStorage 里的房间码与 token 自动回到房间（房主回来后回到大厅，队友回到原位置）
  let lastRoom = ''; try { lastRoom = sessionStorage.getItem('nt_room') || ''; } catch (e) { /* 隐私模式 */ }
  if (lastRoom) { net = new Net(netHandlers()); net.connect().then(() => net.join(lastRoom, S.name || '幸存者')).catch(() => {}); }
  requestAnimationFrame(loop);
}

// 调试 / 自测入口（控制台里 __nt.warp(秒) 可快进模拟）
window.__nt = {
  ready: false, sfx, get view() { return view; }, get R() { return R; },
  get state() { return state; }, get mode() { return mode; }, get sim() { return sim; }, get net() { return net; }, get fps() { return fps; }, get offer() { return offer; },
  menu: enterMenu,
  // warp(秒, 保留选卡, 无敌)：快进模拟。keepOffers 时每 2 秒自动选一张并在结束时补一次升级；god 时玩家不会受伤
  warp(sec, keepOffers, god) {
    if (!sim) return 0;
    const n = Math.round(sec * 60);
    for (let i = 0; i < n && !sim.over; i++) {
      for (const P of sim.players) {
        if (god) P.inv = 1e9;
        if (P.choosing) { if (!keepOffers || i % 120 === 0) sim.pick(P.id, (Math.random() * P.offer.length) | 0); continue; }
        if (!P.alive) continue;
        let ax = 0, az = 0, near = 0;
        for (const E of sim.enemies) { const dx = P.x - E.x, dz = P.z - E.z, d = Math.hypot(dx, dz) || 0.01; if (d < 5) { const k = (5 - d) / 5; ax += (dx / d) * k; az += (dz / d) * k; near += k; } }
        if (near < 0.6) { let g = null, gd = 40; for (const q of sim.gems) { const d = Math.hypot(q.x - P.x, q.z - P.z); if (d < gd) { gd = d; g = q; } } if (g) { ax += ((g.x - P.x) / (gd || 1)) * 1.5; az += ((g.z - P.z) / (gd || 1)) * 1.5; } }
        ax -= P.x / 80; az -= P.z / 80;
        const l = Math.hypot(ax, az);
        sim.setInput(P.id, l > 0.05 ? ax / l : 0, l > 0.05 ? az / l : 0);
      }
      sim.step(STEP);
    }
    if (god) for (const P of sim.players) P.inv = 1;
    if (keepOffers) for (const P of sim.players) if (P.alive && !P.choosing && !P.gone) P.pending = 1;
    return sim.time;
  },
};
boot();
window.__nt.ready = true;
