// 草原怪潮 — 主程序：界面流转、输入、主循环、三种运行模式（单人 / 房主 / 客户端）
import { CARDS, CARD, CATS, CAT_ORDER, CHARS, WEAPONS, EVOS, ENEMIES, RARITY, TAGS, BUILDS, ICONS, ARENA, STEP, computeStats, cardOf, cardArg, cardTitle, cardDesc, cardLevel, buildProgress, DIFFS, DIFF_ORDER, diffOf, EVOLUTIONS, EVO_TIER_NAMES, evolutionOf, REACTIONS } from './data.js?v=20261213-9';
import { Sim, newFrame, decodeSnapshot } from './sim.js?v=20261213-9';
import { Renderer, View, clampChar } from './render.js?v=20261213-9';
import { Sfx } from './audio.js?v=20261213-9';
import { Net } from './net.js?v=20261213-9';

/* ------------------------------------------------------------------ 语音 UI（麦克风按钮 + 说话指示） */
const MIC_SVG = '<svg viewBox="0 0 24 24"><path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3"/><path class="sl" d="M4 4l16 16"/></svg>';
let voiceT = 0;
function mountMicButtons() {   // 大厅与游戏内各一个麦克风按钮（默认静音，不申请麦克风）
  const mk = () => { const b = document.createElement('button'); b.type = 'button'; b.className = 'ib micbtn hide'; b.setAttribute('aria-label', '麦克风开关'); b.setAttribute('aria-pressed', 'false'); b.title = '点击开麦'; b.innerHTML = MIC_SVG + '<span class="miclab">已静音</span>'; return b; };
  const tr = document.getElementById('tr'); if (tr) tr.insertBefore(mk(), tr.firstChild);
  const st = document.querySelector('#lroom .stack');
  if (st) { const row = document.createElement('div'); row.className = 'row'; row.innerHTML = '<span class="grow muted">语音 · 默认静音</span>'; row.appendChild(mk()); st.insertBefore(row, st.firstChild); }
}
function voiceUi() {
  const v = net && net.voice, inRoom = !!(v && net.room), on = !!(v && v.on);
  const selfSpk = on && v.speaking && net.id != null && v.speaking(net.id);   // 自己正在说话：按钮脉冲
  for (const b of document.querySelectorAll('.micbtn')) {
    b.classList.toggle('hide', !inRoom);
    b.classList.toggle('spkbtn', !!selfSpk);
    if (b.classList.contains('on') !== on) {
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.title = on ? '麦克风已开，点击静音' : '点击开麦';
      const lab = b.querySelector('.miclab'); if (lab) lab.textContent = on ? '开麦中' : '已静音';
    }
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
  if (v.on) { v.mute(); toast('已静音，队友听不到你', 1800); }
  else v.unmute().then(() => { toast('麦克风已开，队友能听到你说话', 2200); voiceUi(); }).catch((err) => toast('无法打开麦克风：' + ((err && err.message) || err)));
  voiceUi();
});
mountMicButtons();
import { SNAP_HZ, pingQuality, shouldSendInput, predictMove, reconcile, InterpBuffer, newSlimState, slimSnapshot, newUnslimState, unslimSnapshot } from './netcode.js?v=20261213-9';

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const hex = (n) => n.toString(16).padStart(6, '0');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (n) => '<svg viewBox="0 0 24 24"><path d="' + (ICONS[n] || ICONS.star) + '"/></svg>';
/* 生成图标（public/icons/<icon>.webp，128px）铺在图标位上；onerror 时移除自身，露出后面原有的矢量字形 */
const ICON_ALIAS = { target: 'eye', skull: 'dagger', evo: 'crown' };   // 缺图复用现有图标（鹰眼/处决/进化），不发 404 请求
const icImg = (n) => '<img class="icimg" alt="" decoding="async" src="icons/' + (ICON_ALIAS[n] || n) + '.webp" onerror="this.remove()">';
const glyph = (g) => '<i class="g">' + g + '</i>';
const show = (id, on) => $(id).classList.toggle('hide', !on);

/* ------------------------------------------------------------------ 设置 */
const S = { snd: true, vol: 0.6, mus: true, musVol: 0.35, shake: true, shakeLv: 'weak', shadows: false, q: 'auto', name: '' };
try { Object.assign(S, JSON.parse(localStorage.getItem('nt_settings') || '{}')); } catch (e) { /* 首次运行 */ }
if (typeof S.mus !== 'boolean') S.mus = true;
if (!(S.musVol >= 0 && S.musVol <= 1)) S.musVol = 0.35;
const saveS = () => { try { localStorage.setItem('nt_settings', JSON.stringify(S)); } catch (e) { /* 隐私模式 */ } };

/* ------------------------------------------------------------------ 元数据（成就 / 每日挑战 / 新手引导）：localStorage nt_meta */
const META_KEY = 'nt_meta', REC_KEY = 'nt_records';
const META = { ach: {}, dailyDone: '', tutorial: false, chests: 0, pickups: 0, reactions: 0, bestStreak: 0, days: 0 };
try { Object.assign(META, JSON.parse(localStorage.getItem(META_KEY) || '{}')); } catch (e) { /* 首次运行 */ }
if (!META.ach || typeof META.ach !== 'object') META.ach = {};
const saveM = () => { try { localStorage.setItem(META_KEY, JSON.stringify(META)); } catch (e) { /* 隐私模式 */ } };
function loadRec() { try { const r = JSON.parse(localStorage.getItem(REC_KEY) || '{}'); return r && typeof r === 'object' ? r : {}; } catch (e) { return {}; } }
function saveRec(r) { try { localStorage.setItem(REC_KEY, JSON.stringify(r)); } catch (e) { /* 隐私模式 */ } }
const todayKey = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
function daySeed(k) { let h = 2166136261; for (let i = 0; i < k.length; i++) { h ^= k.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) || 1; }
/* 每日挑战词缀表（按日期种子选一个；开局时作为 Sim opts.affix 传入） */
const AFFIXES = [
  { id: 'swift', name: '疾风', desc: '怪物移动更快，但经验 +20%' },
  { id: 'rich', name: '丰饶', desc: '金币掉率 ×3，怪物生命 +10%' },
  { id: 'fragile', name: '脆弱', desc: '受到的伤害 +25%，经验 +35%' },
  { id: 'swarm', name: '虫群', desc: '怪物数量 +25%，经验 +25%' },
  { id: 'lucky', name: '幸运', desc: '稀有卡牌出现率 +50%' },
];
function todayAffix() { return AFFIXES[daySeed(todayKey()) % AFFIXES.length]; }
let dailyRun = false;              // 本局是否为每日挑战
/* 成就表（12 个）：id / 名称 / 说明 / 判定函数（ctx 见 endGame） */
const ACHS = [
  { id: 'boss', name: '讨伐者', desc: '击杀第一个 Boss', test: (c) => c.bossKills >= 1 },
  { id: 'k1000', name: '千军辟易', desc: '单局击杀 1000 个敌人', test: (c) => c.kills >= 1000 },
  { id: 't10', name: '十分钟', desc: '单局存活 10 分钟', test: (c) => c.time >= 600 },
  { id: 'win', name: '夜潮退散', desc: '通关一局', test: (c) => c.win },
  { id: 'night', name: '噩梦幸存者', desc: '噩梦难度通关', test: (c) => c.win && c.diff === 'nightmare' },
  { id: 'streak', name: '百连杀', desc: '达成 100 连杀', test: (c) => c.bestStreak >= 100 },
  { id: 'branch6', name: '流派大成', desc: '单局本流派卡牌达到 6 张', test: (c) => c.buildCards >= 6 },
  { id: 'evo', name: '进化', desc: '让一件武器进化', test: (c) => c.evo },
  { id: 'chest10', name: '寻宝者', desc: '累计开启 10 个宝箱', test: (c) => c.chests >= 10 },
  { id: 'pick20', name: '拾荒客', desc: '累计拾取 20 个道具', test: (c) => c.pickups >= 20 },
  { id: 'core3', name: '核心集齐', desc: '单局集齐本流派全部核心件', test: (c) => c.coreFull },
  { id: 'daily', name: '每日挑战', desc: '完成一次每日挑战', test: (c) => c.dailyDone },
  { id: 'evo3', name: '三阶进化', desc: '单局进化到三阶（30 级）', test: (c) => c.evoTier >= 3 },
  { id: 'rx50', name: '默契配合', desc: '单局团队反应达到 50 次', test: (c) => c.reactions >= 50 },
];
const achCount = () => ACHS.filter((a) => META.ach[a.id]).length;
function achHtml() {
  return '<div class="sec">成就（' + achCount() + ' / ' + ACHS.length + '）</div><div class="list">' + ACHS.map((a) => {
    const on = !!META.ach[a.id];
    return '<div class="it' + (on ? ' achon' : ' achno') + '" style="--rc:' + (on ? '#b07a00' : '#9aa890') + '"><b>' + a.name + (on ? '<i>已达成 ' + META.ach[a.id] + '</i>' : '<i>未达成</i>') + '</b><span>' + a.desc + '</span></div>';
  }).join('') + '</div>';
}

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
  const solo = csFor === 'solo', daily = csFor === 'daily';
  show('drow', solo || daily);
  if (solo) { syncDiffSeg($('dseg'), diffOf(S.diff).id, false); $('ddesc').textContent = diffDesc(diffOf(S.diff)); }
  else if (daily) { const af = todayAffix(); syncDiffSeg($('dseg'), 'normal', true); $('ddesc').textContent = '今日词缀「' + af.name + '」：' + af.desc + ' · 固定普通难度 · 存活 10 分钟或通关即完成'; }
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
let clientSt = null;            // 联机客户端收到的本局统计（快照 st 字段；没有则保持 null，结算退回本地计数）
let acc = 0, snapAcc = 0, last = performance.now(), hudT = 0, lastCt = '', hudHtml = '', actsHtml = '';
let ix = 0, iz = 0, sentX = 0, sentZ = 0, inT = 1e9;
let interp = null, slimSt = null, unslimSt = null, snapN = 0, snapBytes = 0; const miniPos = new Map(); let diagInfo = '';
const pendingBuilds = new Map();   // start 前到达的 build 包缓存（房主模型根因：旧逻辑 mode!=='client' 直接丢弃，客人端永远建不出房主模型）   // 客户端插值缓冲 / 主机瘦身缓存 / 快照流量统计
const guestTx = new Map();   // 房主端逐客人传输表 id -> { via:'dc'|'ws'|'', slimSt }（DC 直连优先，WS 中转兜底）
let hostSnapN = 0, pendingFx = [], lastSnapMs = -1, lastMiniMs = -1, lastRoomMsg = null, dcUiAt = 0;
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
  // 音乐与音效分开控制（audio.js 未落盘时静默跳过）
  if (typeof sfx.setMusicOn === 'function') sfx.setMusicOn(S.mus);
  if (typeof sfx.setMusicVol === 'function') sfx.setMusicVol(S.musVol);
}
/* ------------------------------------------------------------------ 音乐场景（菜单 / 战斗 / Boss / 结算） */
let musScene = '', musInt = -1, musT = 0;
function setMusic(scene, intensity) {
  if (typeof sfx.setScene !== 'function') return;
  const it = intensity == null ? undefined : clamp(intensity, 0, 1);
  if (scene === musScene && (it === undefined || Math.abs(it - musInt) < 0.05)) return;   // 场景没变且强度变化很小：不重复下发
  musScene = scene; if (it !== undefined) musInt = it;
  try { sfx.setScene(scene, it === undefined ? undefined : { intensity: it }); } catch (e) { /* 音乐失败不影响游戏 */ }
}
/* 主循环里每 0.5 秒估算一次战斗强度：时间越久 / 敌人越密越紧张 */
function musicTick(dt) {
  musT += dt; if (musT < 0.5) return; musT = 0;
  if (state === 'playing') setMusic(view.bo ? 'boss' : 'battle', clamp(view.time / 900, 0, 1) * 0.55 + clamp(view.enemies.size / 140, 0, 1) * 0.45);
  else if (state === 'over') setMusic('over');
  else setMusic('menu');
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
// 离开对局（回菜单 / 大厅 / 选角）：旧模拟、视图、渲染与结算按钮状态一律清空，残留的结束标记不会再弹出旧结算
function clearRun() {
  mode = 'none'; sim = null; paused = false; offer = null; hostDown = false;
  view.reset(); R.reset();
  show('hud', false); show('touch', false); show('vig', false);
  againReset();
}
function syncDailyUi() {
  const af = todayAffix(), done = META.dailyDone === todayKey(), el = $('dailyInfo');
  if (!el) return;
  el.innerHTML = '今日词缀 <b>' + af.name + '</b>：' + af.desc + (done ? ' · <i>今日已完成</i>' : ' · 存活 10 分钟或通关即完成');
  $('bDaily').classList.toggle('done', done);
  $('bCodex').innerHTML = '图鉴<small>成就 ' + achCount() + ' / ' + ACHS.length + '</small>';
}
function enterMenu() {
  clearRun(); state = 'menu'; reconnecting = false; R.setShowcase(charSel);
  setMusic('menu'); syncDailyUi();
  screen('menu');
}
function openCharsel(forWhat) { clearRun(); csFor = forWhat; state = forWhat === 'solo' || forWhat === 'daily' ? 'charsel' : 'lobby'; renderCharsel(); screen('charsel'); R.setShowcase(charSel); }
function renderCharsel() {
  const daily = csFor === 'daily', af = todayAffix();
  $('cst').textContent = daily ? '每日挑战 · ' + af.name : csFor === 'solo' ? '选择角色' : '更换角色';
  $('cgo').textContent = daily ? '开始挑战' : csFor === 'solo' ? '开始' : '确定';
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
  let h = '<div class="sec">流派（开局角色决定，' + BUILDS.length + '）</div><div class="list">' + BUILDS.map((b) => it(b.color, b.name, TAGS[b.elem].name, b.desc + '<br>' + b.branches.map((x) => x.name + '：' + x.desc).join('<br>') + '<br>核心：' + b.core.map((id) => (id.startsWith('w_') ? WEAPONS[id.slice(2)] : CARD[id]) ? (id.startsWith('w_') ? WEAPONS[id.slice(2)] : CARD[id]).name : id).join(' / ') + (b.evo ? '<br>核心集齐 + 主武器满级可进化' : ''))).join('') + '</div>';
  h += '<div class="sec">角色（' + CHARS.length + '）</div><div class="list">' + CHARS.map((c) => it('#' + hex(c.color), c.name, c.title, '起始：' + WEAPONS[c.weapon].name + '<br>' + c.passive)).join('') + '</div>';
  h += '<div class="sec">武器（' + Object.keys(WEAPONS).length + '，含召唤）</div><div class="list">' + Object.values(WEAPONS).map((w) => it(RARITY[w.rarity].color, w.name, RARITY[w.rarity].name, w.desc + '<br>' + w.tags.map((t) => TAGS[t].name).join(' / '))).join('') + '</div>';
  h += '<div class="sec">进化（武器满级 + 对应被动满级后出现）</div><div class="list">' + Object.values(EVOS).map((e) => it(RARITY.legend.color, e.name, '传说', WEAPONS[e.weapon].name + ' + ' + CARD[e.need].name + ' 满级<br>' + e.desc)).join('') + '</div>';
  for (const cat of CAT_ORDER) {
    if (cat === 'evo') continue;
    const list = CARDS.filter((c) => c.cat === cat);
    h += '<div class="sec">' + CATS[cat] + '（' + list.length + '）</div><div class="list">' + list.map((c) => it(RARITY[c.rarity].color, c.name, RARITY[c.rarity].name, c.desc + (c.tags.length ? '<br>' + c.tags.map((t) => TAGS[t].name).join(' / ') : ''))).join('') + '</div>';
  }
  h += '<div class="sec">敌人</div><div class="list">' + ENEMIES.map((e) => it(e.boss ? '#ff5c6c' : '#8fa3b8', e.name, e.boss ? 'BOSS' : '', '生命 ' + e.hp + ' · 伤害 ' + e.dmg + ' · 移速 ' + e.spd)).join('') + '</div>';
  return h;
}

function openSettings(from) { prev = from; syncSettings(); screen('settings'); }
function syncSettings() {
  $('sSnd').classList.toggle('on', S.snd); $('sShd').classList.toggle('on', S.shadows); for (const id of ['sPop', 'sPop2']) $(id).classList.toggle('on', S.pop !== false);
  if ($('sMus')) $('sMus').classList.toggle('on', S.mus);
  if ($('sMusVol')) $('sMusVol').value = Math.round(S.musVol * 100);
  for (const b of document.querySelectorAll('#sShkSeg .segb')) { const on = b.dataset.v === (S.shake && S.shakeLv !== 'off' ? S.shakeLv : 'off'); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); }
  $('sVol').value = Math.round(S.vol * 100); $('sQ').value = S.q;
  $('sInfo').textContent = '当前 ' + fps.toFixed(0) + ' FPS · 档位 ' + qLevel + (S.q === 'auto' ? '（自动）' : '');
  const tut = $('sTut'); if (tut) tut.textContent = META.tutorial ? '重置新手引导（已完成）' : '重置新手引导（进行中）';
  syncQSeg();
}

/* ------------------------------------------------------------------ 开始游戏 */
function beginCommon() {
  hostDown = false;
  view.reset(); R.reset(); R.setShowcase(-1);
  show('hud', true); show('touch', true); show('cards', false); show('joy', false);
  paused = false; offer = null; acc = 0; snapAcc = 0; reconnecting = false; lastCt = ''; hudHtml = ''; actsHtml = '';
  keys.clear(); joyId = null; jv = [0, 0]; ix = iz = 0; sentX = sentZ = 0; inT = 1e9;   // 新对局：按键 / 摇杆 / 输入从零开始
  cdMax[0] = cdMax[1] = 0; cdUntil[0] = cdUntil[1] = 0; for (const k in skState) delete skState[k];   // 技能冷却与 HUD 记忆清空
  state = 'playing'; screen(null);
  againReset();
  $('acts').innerHTML = ''; $('banner').className = ''; $('dif').textContent = gameDiff.name + (dailyRun ? ' · 每日挑战「' + todayAffix().name + '」' : '');
  tierSeen = {}; tutInit(); runStats(); musT = 0.5; setMusic('battle', 0);
}
function startSolo(c, affix) {
  mode = 'solo'; myId = 1;
  dailyRun = !!affix;
  gameDiff = diffOf(affix ? 'normal' : S.diff);   // 每日挑战固定普通难度
  const o = { players: [{ id: 1, name: S.name || '幸存者', char: c }], hostId: 1, seed: (Math.random() * 2147483647) | 0, view: { hw: R.hw, hd: R.hd }, diff: gameDiff.id };
  if (affix) o.affix = affix;                      // 词缀 id 交给模拟（sim 未支持时忽略）
  sim = new Sim(o);
  view.remote = false; view.predict = false; view.localId = myId;
  beginCommon();
  hookSim();
}
function startHost(m) {
  mode = 'host'; myId = net.id; roster = m.players; dailyRun = false;
  gameDiff = diffOf(m.diff);
  sim = new Sim({ players: m.players, hostId: net.id, seed: m.seed, view: { hw: R.hw, hd: R.hd }, diff: gameDiff.id });
  view.remote = false; view.predict = false; view.localId = myId; slimSt = null; snapN = 0; snapBytes = 0;   // 新对局：清掉快照瘦身缓存
  guestTx.clear(); hostSnapN = 0; pendingFx = [];
  for (const q of m.players) if (q.id !== myId) guestTx.set(q.id, { via: '', slimSt: newSlimState() });
  beginCommon();
  hookSim();
}
function startClient(m) {
  mode = 'client'; myId = net.id; sim = null; F = newFrame(); roster = m.players; gameDiff = diffOf(m.diff); dailyRun = false;
  view.remote = true; view.predict = true; view.localId = myId;
  beginCommon();
  miniPos.clear();   // 跨局小包残留会把新局玩家拉到旧位置
  interp = new InterpBuffer(newFrame); unslimSt = newUnslimState(); lastSnapMs = -1; lastMiniMs = -1;
  for (const p of m.players) {   // roster 预建玩家：小包/快照凭 id 就能定位，build 包丢了模型也在（char/name 来自 roster）
    view.names.set(p.id, p.name);
    if (!view.players.has(p.id)) view.players.set(p.id, { id: p.id, x: 0, z: 0, ang: 0, hp: 1, maxHp: 1, shield: 0, flags: 1, speed: 6, weapons: [], cards: {}, st: null, hasBuild: false, name: p.name, char: clampChar(p.char) });
  }
  for (const d of pendingBuilds.values()) { view.setBuild(d, d.n, d.ch); if (d.p === myId) refreshActs(); }   // 回放 start 前缓存的 build 包
  pendingBuilds.clear();
}
/* 房主→客人发送：DataChannel 直连优先，未通/背压时走服务器定向中转（relay to） */
function sendToGuest(id, obj) {
  if (net && net.voice.sendDc(id, obj)) return 'dc';
  if (net) net.relayTo(id, obj);
  return 'ws';
}
function guestsOf() { return sim ? sim.players.filter((P) => P.id !== myId && !P.gone) : []; }
function txOf(id) { let tx = guestTx.get(id); if (!tx) { tx = { via: '', slimSt: newSlimState() }; guestTx.set(id, tx); } return tx; }

/* 房主广播：30Hz 玩家小包 + 世界快照自适应降频（同服务器 tickRoom），逐客人兴趣半径 r=31 瘦身 */
function hostBroadcast() {
  hostSnapN++;
  const full = sim.snapshot();
  const mini = { t: 'p', ms: full.ms, P: full.P };
  const every = sim.enemies.length > 260 ? 3 : sim.enemies.length > 140 ? 2 : 1;
  const worldDue = hostSnapN % every === 0 || sim.over;
  if (worldDue) { if (pendingFx.length) { full.F = pendingFx.concat(full.F); pendingFx = []; } }
  else if (full.F && full.F.length) { pendingFx.push.apply(pendingFx, full.F); if (pendingFx.length > 240) pendingFx.splice(0, pendingFx.length - 240); }
  for (const P of guestsOf()) {
    const tx = txOf(P.id);
    const dc = net.voice.dcState(P.id);
    const via = dc.open ? 'dc' : 'ws';
    if (tx.via && tx.via !== via) tx.slimSt.n = 0;   // 传输切换：下一份世界快照强制关键帧，防跨通道乱序污染增量缓存
    tx.via = via;
    if (via === 'dc') { if (dc.buffered <= 262144) net.voice.sendDc(P.id, mini); }
    else net.relayTo(P.id, mini);
    if (!worldDue) continue;
    if (via === 'dc' && dc.buffered > 262144) { tx.slimSt.n = 0; continue; }   // 背压跳帧：不瘦身、强制关键帧补齐
    const d = slimSnapshot(full, tx.slimSt, { x: P.x, z: P.z, r: 31 });
    d.st = full.st;
    snapN++; snapBytes += JSON.stringify(d).length;
    if (via === 'dc') { if (!net.voice.sendDc(P.id, d)) { tx.slimSt.n = 0; net.relayTo(P.id, d); } }
    else net.relayTo(P.id, d);
  }
}

function hookSim() {
  sim.onBuild = (P) => {
    const b = sim.buildOf(P);
    view.setBuild(b, P.name, P.char);
    if (P.id === myId) { refreshActs(); checkTier(myBuild()); if (offer) renderCards(); }
    if (mode === 'host') for (const G of guestsOf()) sendToGuest(G.id, b);
  };
  sim.onOffer = (P) => {
    if (mode === 'host' && P.id !== myId) sendToGuest(P.id, sim.offerOf(P));   // 选卡只发本人
    if (P.id === myId) showOffer(sim.offerOf(P));
  };
  for (const P of sim.players) { const b = sim.buildOf(P); view.setBuild(b, P.name, P.char); if (mode === 'host') for (const G of guestsOf()) sendToGuest(G.id, b); }
  refreshActs();
}

/* ------------------------------------------------------------------ 联机 */
/* 房间模拟位置：host 模式 = 房主本机 sim；server 模式 = 服务器 sim。
   客户端的语义判断按「模拟在哪」分：isRemoteSim() = server 模式或本端不是房主。
   房主权限（开始 / 改难度 / again / againReq 接收）一律用 net.id===net.host，与模式无关。 */
const isServerMode = () => !!(net && net.roomMode === 'server');   // 服务器权威模式（老服务器 roomMode 为空 → 走旧 host 流程）
const isRemoteSim = () => mode === 'client' || (mode !== 'none' && isServerMode());   // 本端没有 sim、只收快照（含 server 模式房主）
const isRoomHost = () => !!(net && net.id && net.id === net.host);   // 房主身份（权限判断专用）
/* 客人收到房主世界数据（WS 中转与 DC 直连共用）：旧包（跨通道乱序）直接丢弃 */
function handleRelay(d) {
  if (!d) return;
  if (!isRemoteSim()) { if (d.t === 'b' && d.p != null) pendingBuilds.set(d.p, d); return; }   // start 前的 build 包先缓存，startClient 回放（不再丢弃）
  if (d.t === 'p') { if (d.ms != null && d.ms < lastMiniMs) return; lastMiniMs = d.ms || 0; for (const q of d.P) { miniPos.set(q[0], q);
    if (!view.players.has(q[0])) { const r = roster.find((x) => x.id === q[0]);   // 小包凭 roster 建人：build 包没到模型也先出现
      view.players.set(q[0], { id: q[0], x: q[1], z: q[2], tx: q[1], tz: q[2], ang: 0, hp: 1, maxHp: 1, shield: 0, flags: 1, speed: 6, weapons: [], cards: {}, st: null, hasBuild: false, name: r ? r.name : (view.names.get(q[0]) || ''), char: clampChar(r ? r.char : q[9]) }); } } }
  else if (d.t === 's') { if (d.ms != null && d.ms < lastSnapMs) return; lastSnapMs = d.ms || 0; if (d.st) clientSt = d.st; if (interp) interp.push(unslimSnapshot(d, unslimSt), decodeSnapshot, performance.now()); }
  else if (d.t === 'b') { view.setBuild(d, d.n, d.ch); if (d.p === myId) { refreshActs(); checkTier(myBuild()); if (offer) renderCards(); } }
  else if (d.t === 'o' && d.p === myId) showOffer(d);
}
/* 房主处理客人输入（WS act 与 DC act 共用）：数值钳制 + NaN 防护，不信任客人端 */
function handleGuestAct(from, d) {
  if (mode !== 'host' || !sim || !d || typeof d.t !== 'string') return;
  if (!sim.pm.get(from)) return;
  const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  if (d.t === 'i') sim.setInput(from, clamp(num(d.x), -1, 1), clamp(num(d.z), -1, 1));
  else if (d.t === 'd') sim.dash(from, clamp(num(d.k) | 0, 0, 2));
  else if (d.t === 'p') sim.pick(from, clamp(num(d.i) | 0, 0, 2));
  else if (d.t === 'r') sim.reroll(from);
  else if (d.t === 's') sim.skip(from);
}
/* 客人发输入：host 生效模式且 DC 通走直连，否则 WS（server 模式一律 WS 到服务器 sim） */
function sendAct(d) {
  if (!net) return;
  if (mode === 'client' && net.roomMode === 'host' && net.voice.sendDc(net.host, { t: 'act', d })) return;
  net.act(d);
}
function netHandlers() {
  return {
    name: () => S.name || '幸存者',
    room: (m) => {
      roomDiff = diffOf(m.diff).id;   // 难度随时记下（即使正在选角界面），回到大厅时显示的一定是最新值
      if (cur === 'charsel') return;
      if (m.started) {                                  // 对局进行中的房间状态
        if (mode !== 'none') {                          // 断线重连成功：留在游戏里，只小字提示
          if (reconnecting) { reconnecting = false; toast('已重连', 1500); }
          return;
        }
        if (isServerMode()) {                           // server 模式：模拟在服务器，房主刷新回来也直接续玩，不踢回大厅
          startClient({ players: m.players, diff: m.diff });
          toast('已回到进行中的对局');
          return;
        }
        if (net.id === net.host) { net.send({ t: 'again' }); toast('你是房主：刷新后对局已中断，回到大厅重新开始'); }   // 房主的模拟状态在刷新时丢失
        else startClient({ players: m.players, diff: m.diff });       // 队友刷新页面：凭同一 token 回到原位置继续
        return;
      }
      if (mode !== 'none') toast('房主结束了对局，回到大厅');   // 房主刷新 / 再来一局 / 重连后回大厅
      enterLobbyRoom(m);
    },
    start: (m) => {
      if (isServerMode()) startClient(m);   // server 模式：全员（含房主）只发输入收快照，本地不建 sim
      else if (net.id === net.host) startHost(m);   // host 模式：房主跑模拟
      else startClient(m);
    },
    againReq: (from, name) => {   // 队友想再来一局：只有房主能带全员回大厅，这里只做提示并高亮按钮
      if (!isRoomHost() || state !== 'over') return;   // 房主身份判断（server 模式房主也是客户端，同样会收到这条）
      toast((name || '队友') + '想再来一局 · 请点「再来一局」带全员回到大厅', 4500);
      $('bAgain').classList.add('pulse');
    },
    relay: (d) => handleRelay(d),
    act: (from, d) => handleGuestAct(from, d),
    dc: (from, d) => {   // DataChannel 游戏消息：客人 act 到房主 / 房主快照·构筑·选卡到客人
      if (!d || typeof d.t !== 'string') return;
      if (d.t === 'act') handleGuestAct(from, d.d);
      else if (from === net.host) handleRelay(d);   // 只认房主发的世界数据
    },
    dcState: (id, open) => {   // DC 开/关（含局中重建）：房主端重置该客人瘦身缓存，下一份关键帧
      const tx = guestTx.get(id);
      if (tx) { tx.slimSt.n = 0; tx.via = ''; }
    },
    gone: (id, host) => {
      if (id === myId) return;   // 自己掉线重连过程中收到的广播：不处理（重连者会收到 room + 补发数据）
      if (host) {
        if (isServerMode()) toast('房主掉线，角色托管中（3 分钟内可重连）');   // server 模式：模拟在服务器，不置 hostDown、不结束对局
        else { hostDown = true; toast('房主掉线：直连模式整局将结束（3 分钟内房主重连可回大厅重开）', 4500); }
      } else if (!isServerMode() || mode !== 'client') toast('队友掉线，角色托管中（3 分钟内可重连）');
      if (sim) sim.removePlayer(id);   // 本端有 sim（host 模式房主）才需要本地移除；server 模式的 sim 在服务器上，快照里自然消失
    },
    back: (id) => {
      if (id === net.host && !isServerMode()) hostDown = false;
      if (!sim) return;   // server 模式 / 普通客户端：构筑与位置都在服务器快照里，无需本地恢复
      const p = roster.find((q) => q.id === id), q = sim.pm.get(id);
      if (p && (!q || q.gone)) { sim.addPlayer({ id, name: p.name, char: p.char }); if (id === myId) toast('已重新连接'); }
      if (mode === 'host') { const tx = txOf(id); tx.slimSt = newSlimState(); tx.via = ''; for (const P of sim.players) if (!P.gone) sendToGuest(id, sim.buildOf(P)); }   // 客人重连：DC 将重建（失败回 WS），先定向补发全队构筑 + 关键帧
    },
    left: (id) => { guestTx.delete(id); if (sim) sim.removePlayer(id); },
    hostgone: (reason) => {
      // server 模式：hostgone 只在房间真关闭时才会发来（服务器权威下房主掉线不会关房）；host 模式 = 旧行为
      toast(reason === 'timeout' ? '房主长时间未归，房间已解散' : '房主已离开，游戏结束');
      enterMenu();
    },
    err: (m) => { $('lerr').textContent = m; if (state !== 'lobby') toast(m); if (reconnecting) { reconnecting = false; enterMenu(); } },
    status: (s, code, reason) => {
      const why = code ? '（' + code + (reason ? ' ' + reason : '') + '）' : '';
      if (s === 'reconnecting') {
        // 后台挂起/短暂断线走静默自动重连：只在 HUD 小字区提示，不弹大 toast 吓人；
        // 画面保留最后一帧，宽限（3 分钟）内回来原样续局。真正失败走 err/hostgone/closed 才弹窗。
        reconnecting = true;
        if (state === 'lobby') $('lerr').textContent = '连接中断，正在重连…';
      }
      else if (s === 'closed') { if (state === 'lobby' || state === 'playing' || state === 'over') { toast('与服务器的连接已断开' + why); enterMenu(); } }
    },
    latency: (ms) => { ping = ms; if (ms > 320 && !diagInfo) { diagInfo = 'hinted'; toast('延迟偏高：若开着 Clash，请给 game.jaycee.kz.ci / game.jaycee91.cv 加直连规则（DOMAIN,域名,DIRECT），或换个入口试试', 6000); } },
  };
}
/* ------------------------------------------------------------------ 建房模式选择（默认 auto 自动直连；localStorage 记住，旧回退开关迁移） */
const MODE_KEY = 'nt_room_mode_pref';
function roomModePref() {
  try {
    const v = localStorage.getItem(MODE_KEY);
    if (v === 'auto' || v === 'server' || v === 'host') return v;
    if (localStorage.getItem('nt_fallback_host') === '1') return 'host';   // 旧版开过房主模拟回退：尊重原选择
  } catch (e) { /* 隐私模式 */ }
  return 'auto';
}
function setRoomModePref(m) { try { localStorage.setItem(MODE_KEY, m); } catch (e) { /* 隐私模式 */ } syncModePrefUi(); }
function syncModePrefUi() {
  const cur = roomModePref(), h = $('fbHint');
  for (const b of document.querySelectorAll('#modeSeg .segb')) { const on = b.dataset.m === cur; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); }
  if (h) h.textContent = cur === 'auto' ? '自动直连（推荐）：开局前检测与队友的打洞，直连通则房主模拟+点对点低延迟，不通自动走服务器。直连时房主掉线整局结束。'
    : cur === 'server' ? '强制服务器模拟：延迟取决于到服务器的线路，房主掉线不中断对局。'
    : '强制房主模拟：直连优先、不通走服务器中转；房主掉线整局结束。仅作应急回退。';
}

function enterLobbyRoom(m) {
  clearRun(); state = 'lobby'; reconnecting = false; R.setShowcase(charSel);
  show('lpre', false); show('lroom', true); screen('lobby');
  renderRoom(m);
}
function dcLabel(p) {
  if (!net) return '';
  if (p.id === net.id) return '本机';
  if (!p.on) return '掉线';
  const involvesHost = p.id === net.host || net.id === net.host;
  const st = net.voice.dcState(p.id);
  const cand = st.cand ? ' · ' + st.cand : (st.candLocal.length ? ' · ' + st.candLocal.join('/') : '');
  if (st.open) return (st.cand === 'relay' ? '中转 ' : '直连 ') + (st.rtt ? st.rtt + 'ms' : '') + cand;
  if (st.conn === 'connected') return involvesHost ? '已连 · 通道建立中' + cand : '语音直连' + cand;
  if (st.conn === 'failed' || st.ice === 'failed') return involvesHost ? '打洞失败 · 将走服务器' : '语音未通';
  return '检测中…' + cand;
}
function updateLobbyDc() {
  if (state !== 'lobby' || !net || !lastRoomMsg) return;
  for (const el of document.querySelectorAll('[data-dcid]')) {
    const p = lastRoomMsg.players.find((q) => q.id === +el.dataset.dcid);
    if (p) { const t = dcLabel(p); if (el.textContent !== t) el.textContent = t; el.className = 'dcst' + (t.startsWith('直连') ? ' ok' : t.startsWith('打洞失败') ? ' bad' : ''); }
  }
}
function renderRoom(m) {
  lastRoomMsg = m;
  $('rcode').textContent = m.code;
  // 模式小字：客人也能看到本房间怎么跑（auto 开局判定 / host 房主模拟 / server 服务器权威）
  const lm = $('lmode');
  if (lm) lm.textContent = m.mode === 'auto' ? '自动直连 · 开局前检测打洞，通则房主直连（低延迟），不通走服务器；直连时房主掉线整局结束'
    : m.mode === 'server' ? '强制服务器模拟 · 房主掉线不中断'
    : m.mode === 'host' ? '强制房主模拟 · 直连优先，不通走服务器中转；房主掉线整局结束' : '';
  $('mems').innerHTML = m.players.map((p) => {
    const c = CHARS[p.char] || CHARS[0];
    return '<div class="mem' + (p.ready ? ' rdy' : '') + '" data-vid="' + p.id + '" style="--cc:#' + hex(c.color) + '"><i></i><b>' + esc(p.name) + '</b><em>' + c.name + ' · ' + WEAPONS[c.weapon].name + '</em><span class="dcst" data-dcid="' + p.id + '">' + esc(dcLabel(p)) + '</span><span class="st">' + (p.id === m.host ? '房主' : p.ready ? '已准备' : '未准备') + (p.on ? '' : ' · 掉线') + '</span></div>';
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
/* 房主点开始：auto 房间先等打洞判定（最多 6 秒），再带最终 mode 开局；判定只在开局前做，局中不迁移 */
let probing = false;
async function startWithProbe() {
  if (!net || net.id !== net.host || probing) return;
  const req = net.reqMode || net.roomMode;
  if (req !== 'auto') { net.start(); return; }
  const guests = net.players.filter((p) => p.id !== net.id && p.on);
  if (!guests.length) { net.start('host'); return; }
  probing = true;
  const btn = $('bStart'); btn.disabled = true; btn.textContent = '检测直连中…';
  const deadline = performance.now() + 6000;
  let open = 0;
  for (;;) {
    open = 0; let settled = true;
    for (const g of guests) {
      const st = net.voice.dcState(g.id);
      if (st.open) open++;
      else if (st.conn !== 'failed' && st.ice !== 'failed') settled = false;
    }
    if (settled || performance.now() >= deadline || state !== 'lobby') break;
    await new Promise((r) => setTimeout(r, 200));
  }
  probing = false;
  if (state !== 'lobby' || !net.room) return;
  const finalMode = guests.length === 1 ? (open === 1 ? 'host' : 'server') : (open > guests.length / 2 ? 'host' : 'server');
  toast(finalMode === 'host' ? '直连成功（' + open + '/' + guests.length + '），房主直连开局 · 房主掉线整局结束' : '直连未通（' + open + '/' + guests.length + '），走服务器模拟开局', 3600);
  net.start(finalMode);
  setTimeout(() => { if (state === 'lobby' && lastRoomMsg) renderRoom(lastRoomMsg); }, 3000);   // 服务器拒绝时恢复按钮
}
function lobbyConnect(fn) {
  $('lerr').textContent = '';
  if (!net) net = new Net(netHandlers());
  $('lerr').textContent = '正在连接服务器…';
  net.connect().then(fn).catch((e) => { $('lerr').textContent = e.message || '连接失败'; });
}
function openLobby() {
  state = 'lobby'; show('lpre', true); show('lroom', false); $('lerr').textContent = ''; $('pname').value = S.name;
  syncModePrefUi();   // 建房模式选择随 localStorage 恢复
  let lastCode = ''; try { lastCode = sessionStorage.getItem('nt_room') || ''; } catch (e) { /* 隐私模式 */ }
  $('jcode').value = lastCode;
  R.setShowcase(charSel); screen('lobby');
}

/* ------------------------------------------------------------------ 选卡 */
function myBuild() { const me = view.players.get(myId); return me && me.hasBuild ? me : { weapons: [], cards: {} }; }
function showOffer(o) {
  offer = o; offerAt = performance.now(); renderCards(); screen('cards');
  if (o.kind === 'evo') sfx.play('legend');
  else if ((o.c || []).some((k) => { const c = cardOf(k); return c && (c.rarity === 'epic' || c.rarity === 'legend'); })) sfx.play('legend'); else sfx.play('level');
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
/* 流派显示（batch5）：流派由开局角色决定（offer.bf），每卡 info[] 带 build/branch/branchName/tier。
   旧共鸣凑数/跨元素反应已移除（SYNERGY/REACTIONS 空表），UI 只讲支线进度与核心件。 */
const buildById = (id) => BUILDS.find((b) => b.id === id) || null;
const coreName = (id) => (id.startsWith('w_') ? WEAPONS[id.slice(2)] : CARD[id]) ? (id.startsWith('w_') ? WEAPONS[id.slice(2)] : CARD[id]).name : id;
// 进化 / 核心件提示
function cardHint(key, c, info, bf) {
  const out = [];
  if (c.weapon) { for (const k in EVOS) { const e = EVOS[k]; if (e.weapon === c.weapon) out.push('满级后可进化为「' + e.name + '」'); } }
  else if (!c.up && !c.evo) { for (const k in EVOS) { const e = EVOS[k]; if (e.need === c.id) out.push('【' + WEAPONS[e.weapon].name + '】满级后进化为「' + e.name + '」'); } }
  const B = buildById(bf);
  if (B && B.core.includes(key)) out.push('本流派核心件：集齐 ' + B.core.length + ' 件 + 主武器满级可进化');
  else if (info && info.build === bf && info.branchName) { const br = B && B.branches.find((x) => x.id === info.branch); if (br) out.push(br.name + '：' + br.desc); }
  return out[0] || '';
}
/* 流派进度提示：核心件集齐时 toast + 音效（按流派记录防重复） */
let tierSeen = {};
function checkTier(P) {
  for (const b of buildProgress(P.cards, P.weapons)) {
    if (b.coreOwned >= b.coreTotal && b.coreTotal > 0 && !tierSeen[b.id]) {
      tierSeen[b.id] = 1;
      toast(b.name + '核心集齐 · 主武器满级即可进化', 4200);
      sfx.play('legend');
    }
  }
}
function renderCards() {
  if (!offer) return;
  if (offer.kind === 'evo' && offer.evo) {   // 每 10 级进化选择：三方向卡（形态+数值），不可刷新/跳过，本人无敌、队友继续
    const ev = offer.evo, me = view.players.get(myId), chName = me ? CHARS[me.char].name : '';
    $('cttl').textContent = ev.tierName + '进化';
    $('csub').textContent = chName + ' · 队伍 ' + ev.level + ' 级 · 选择进化方向（可选同方向叠深）· 世界不暂停，你处于无敌';
    if ($('chint')) $('chint').textContent = ev.tier === 1 ? '一阶：铠甲升级 + 披风纹路' : ev.tier === 2 ? '二阶：光翼 / 背饰展开' : '三阶：武器变大发光 + 披风纹路全开 + 环绕元素增多';
    $('crow').innerHTML = ev.opts.map((d, i) =>
      '<button class="card r-legend rec" data-i="' + i + '" style="--rc:' + d.color + ';--ic:' + d.color + '"><div class="ct"><span>进化</span><span class="recb">' + ev.tierName + '</span><span>' + esc(d.title) + '</span></div>' +
      '<div class="ci">' + icImg(d.icon) + icon(d.icon) + '</div><div class="cn">' + esc(d.name) + '</div>' +
      '<div class="cl"><b>' + (d.layers ? '已选 ' + d.layers + ' 层 → ' + (d.layers + 1) + ' 层' : '新方向') + '</b></div>' +
      '<div class="cd">' + numHi(d.desc) + '</div>' +
      '<div class="cs">每阶基础：伤害 +6%，最大生命 +5%，进化回血 25%</div><span class="key">' + (i + 1) + '</span></button>').join('');
    $('bReroll').textContent = '进化不可刷新'; $('bReroll').disabled = true;
    $('bSkip').textContent = '进化不可跳过'; $('bSkip').disabled = true;
    $('build').innerHTML = '<div class="bptop"><b>' + esc(chName) + '进化树</b><span>10 / 20 / 30 级各选一次，共三阶</span><i>' + ev.tierName + '</i></div>';
    return;
  }
  const P = myBuild();
  $('cttl').textContent = offer.ch ? '宝箱' : '升级';
  const bp = buildProgress(P.cards, P.weapons);
  const bf = offer.bf || (bp[0] && bp[0].id);              // 本流派 id（sim offerOf 新增 bf）
  const lead = bp.find((b) => b.id === bf) || bp[0];       // 本流派进度（branchCounts/coreOwned）
  const B = buildById(bf);
  checkTier(P);
  let recN = 0;
  $('crow').innerHTML = offer.c.map((key, i) => {
    const c = cardOf(key), r = RARITY[c.rarity], lv = cardLevel(key, P), tg = cardTags(key);
    const info = (offer.info && offer.info[i]) || { build: c.build, branch: c.branch, branchName: c.branch, tier: c.tier };
    let lt;
    if (c.evo) lt = '进化';
    else if (c.weapon) lt = lv ? 'Lv.' + lv + ' → ' + (lv + 1) : '新武器';
    else if (c.up && c.up === 'lv') lt = '武器 Lv.' + lv + ' → ' + (lv + 1);
    else lt = lv ? 'Lv.' + lv + ' → ' + (lv + 1) : c.up ? '新强化' : '新';
    const lp = lt.split(' → '), lh = lp.length > 1 ? lp[0] + '<i>→</i><b>' + lp[1] + '</b>' : '<b>' + lp[0] + '</b>';
    const mine = info.build === bf, isCore = !!(B && B.core.includes(key));
    const rec = mine || !!c.evo;                            // 推荐 = 本流派卡 / 进化卡
    if (rec) recN++;
    const eh = offer.hint && offer.hint[i], ehTxt = eh ? (eh.k === 'evo' ? '可进化为「' + eh.name + '」' : '选它即可解锁进化「' + eh.name + '」') : '';
    const bName = info.build === 'common' ? '通用' : ((buildById(info.build) || {}).name || info.build || '');
    const branchChip = '<span class="tg btg' + (mine ? ' on' : '') + '" style="--tc:' + (mine && B ? B.color : '#8fa3b8') + '">' + esc(bName + ' · ' + (info.branchName || info.branch || '') + ' · ' + (info.tier || 1) + '层') + (isCore ? ' · 核心件' : '') + '</span>';
    return '<button class="card r-' + c.rarity + (rec ? ' rec' : '') + '" data-i="' + i + '" style="--rc:' + r.color + ';--ic:' + (tg[0] ? TAGS[tg[0]].color : r.color) + '"><div class="ct"><span>' + CATS[c.cat] + '</span>' + (rec ? '<span class="recb">推荐</span>' : '') + '<span>' + r.name + '</span></div><div class="ci">' + icImg(c.icon) + icon(c.icon) + '</div><div class="cn">' + cardTitle(key) + '</div><div class="cl">' + lh + '</div><div class="cd">' + numHi(cardDesc(key), c.cat === 'curse') + '</div>' +
      '<div class="chips">' + branchChip + tg.map((x) => '<span class="tg" style="--tc:' + TAGS[x].color + '">' + TAGS[x].name + '</span>').join('') + '</div>' +
      '<div class="cs">' + (ehTxt || cardHint(key, c, info, bf)) + '</div><span class="key">' + (i + 1) + '</span></button>';
  }).join('');
  $('bReroll').textContent = '刷新（' + offer.r + '）'; $('bReroll').disabled = offer.r <= 0;
  $('bSkip').textContent = '跳过（回血 + 经验）'; $('bSkip').disabled = false;
  if ($('chint')) { const fh = (offer.hint || []).find((x) => x); $('chint').textContent = fh ? (fh.k === 'evo' ? '可进化：' + fh.name : '本次可解锁进化：' + fh.name) : ''; }
  const own = P.weapons.map((w) => '<span style="--rc:' + RARITY[WEAPONS[w.id].rarity].color + '">' + (w.evo ? EVOS[Object.keys(EVOS).find((k) => EVOS[k].weapon === w.id)].name : WEAPONS[w.id].name) + ' Lv.' + w.lv + '</span>')
    .concat(Object.keys(P.cards).filter((k) => CARD[k] && CARD[k].cat !== 'evo').map((k) => '<span style="--rc:' + RARITY[CARD[k].rarity].color + '">' + CARD[k].name + ' ' + P.cards[k] + '</span>')).join('');
  // 顶部：一句话流派说明 + 支线层级进度（branchCounts）+ 核心件（coreOwned/coreTotal）
  let head, prog = '';
  if (lead && B) {
    const bc = lead.branchCounts || {};
    const branches = B.branches.map((x) => '<span class="' + (bc[x.id] ? 'on' : '') + '" style="--tc:' + B.color + '">' + esc(x.name) + ' ' + (bc[x.id] || 0) + '</span>').join('');
    head = '<div class="bptop" style="--bc:' + B.color + '"><b>' + B.name + '</b><span>' + esc(B.desc) + '</span><i>核心 ' + lead.coreOwned + '/' + lead.coreTotal + '</i></div>';
    const missing = B.core.filter((id) => !(id.startsWith('w_') ? P.weapons.some((w) => w.id === id.slice(2)) : P.cards[id]));
    prog = '<div class="tags">' + branches + '</div><div class="syn">' + (missing.length ? '还差核心件：' + missing.map(coreName).join(' / ') + '（集齐 + 主武器满级可进化）' : '核心已集齐：主武器满级即可进化') + (recN ? ' · 带「推荐」的是本流派卡' : '') + '</div>';
  } else head = '<div class="bptop"><b>流派未定</b><span>开局角色决定流派</span></div>';
  $('build').innerHTML = head + prog + '<div class="own">' + (own || '<span>还没有强化</span>') + '</div>';
}
function pick(i) { if (!offer) return; sfx.play('card'); act({ t: 'p', i }); closeOffer(); }
function reroll() { if (!offer || offer.r <= 0) return; sfx.play('reroll'); act({ t: 'r' }); }
function skip() { if (!offer) return; sfx.play('heal'); act({ t: 's' }); closeOffer(); }
function act(d) {
  // 本端没有 sim（host 模式客人 / server 模式全员，含房主）→ 一律发给服务器；有本地 sim（solo / host 模式房主）→ 直接应用
  if (isRemoteSim()) sendAct(d);
  else if (sim) { if (d.t === 'p') sim.pick(myId, d.i); else if (d.t === 'r') sim.reroll(myId); else if (d.t === 's') sim.skip(myId); }
}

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
  // 与双击屏幕 / 空格 / Shift 完全同一条路径：本端有 sim 就本地结算，没有（host 客人 / server 全员含房主）就发给服务器；
  // 方向取当前摇杆输入，无输入时模拟取朝向 / 远离敌人
  if (isRemoteSim()) sendAct({ t: 'd', k: kind }); else sim.dash(myId, kind);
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

/* ------------------------------------------------------------------ 本局计数 / 新手引导 / FX 19–21 */
/* 本局本地计数（联机客户端收不到 sim.stats 时也能判定成就） */
let run = { chests: 0, pickups: 0, reactions: 0, maxStreak: 0, boss: 0 };
let metaDirty = false;
function runStats() { run = { chests: 0, pickups: 0, reactions: 0, maxStreak: 0, boss: 0 }; fxSeen = 0; clientSt = null; }
/* 新手引导：首次进入对局（nt_meta.tutorial 未完成）前 3 分钟依次提示 8 条（带进度编号） */
const TUT = [
  { t: 1.5, msg: '新手提示 1/8：按住屏幕拖动摇杆（或 WASD / 方向键）移动，武器会自动攻击' },
  { t: 9, msg: '新手提示 2/8：靠近蓝色经验宝石即可拾取，攒满顶部经验条升级选卡' },
  { t: 20, need: () => !!offer, msg: '新手提示 3/8：选卡优先挑本流派的卡（带「推荐」角标），集齐核心件 + 主武器满级可进化' },
  { t: 38, msg: '新手提示 4/8：选卡时世界不暂停，但选卡的你处于无敌状态，别慌慢慢挑' },
  { t: 55, msg: '新手提示 5/8：地上发光的道具记得捡：回血、磁铁、双倍经验、无敌星…' },
  { t: 80, msg: '新手提示 6/8：拿到位移卡后，点右侧技能按钮 / 双击屏幕 / 空格发动' },
  { t: 110, msg: '新手提示 7/8：金边精英 30% 掉宝箱、Boss 必掉；约 2 分钟有只小精英必掉宝箱，别放过' },
  { t: 155, msg: '新手提示 8/8：怪物随时间变强，前期先补本流派核心件，别贪宝石站着不动' },
];
let tutI = 0, tutT = 0, tutOn = false;
function tutInit() { tutOn = !META.tutorial; tutI = 0; tutT = 0; }
function tutTick(dt) {
  if (!tutOn || state !== 'playing' || paused) return;
  tutT += dt;
  const s = TUT[tutI];
  if (!s) { tutOn = false; META.tutorial = true; saveM(); return; }
  if (tutT < s.t || (s.need && !s.need() && tutT < s.t + 30)) return;   // 需要条件的步骤最多再等 30 秒
  toast(s.msg, 5200); tutI++;
}
/* 随机事件（FX 20）：[20, 事件序号] 0 金币雨 1 怪潮突袭 2 幸运草 3 经验泉涌 */
const EVENTS = [
  { name: '金币雨', tip: '四周掉落了金币，快去捡' },
  { name: '怪潮突袭', tip: '快怪从四面涌来，击杀经验 ×2' },
  { name: '幸运草', tip: '下一次选卡更容易出稀有' },
  { name: '经验泉涌', tip: '全场经验宝石价值翻倍' },
];
/* 特效事件里属于界面层的部分：19 连杀里程碑 / 20 随机事件 / 21 Boss 大奖励（17 拾取由 render 飘字，这里只计数）
   队列由 render 清空；render 顿帧时会晚几帧才清，所以按「已处理条数」只读新增部分，避免重复计数 */
let fxSeen = 0;
function fxHooks(list) {
  if (list.length < fxSeen) fxSeen = 0;
  for (let i = fxSeen; i < list.length; i++) {
    const f = list[i], k = f[0];
    if (k === 10) { if (f[3] == null || f[3] === myId) { run.chests++; META.chests++; metaDirty = true; } }
    else if (k === 13 && f[1] === 4) run.boss++;   // 「BOSS 已被讨伐」横幅：联机客户端收不到 sim.stats 时用它数 Boss 击杀
    else if (k === 17) { if (f[4] == null || f[4] === myId) { run.pickups++; META.pickups++; metaDirty = true; } }
    else if (k === 18) { const n = Math.max(1, f[4] | 0); run.reactions += n; META.reactions += n; metaDirty = true; }   // 团队反应计数（合并飘字带计数）
    else if (k === 22) {   // 进化：本人横幅，队友 toast
      const P = view.players.get(f[1]), dir = P ? evolutionOf(P.char).dirs[f[5] | 0] : null;
      const txt = (P ? P.name : '队友') + ' ' + (EVO_TIER_NAMES[f[4] | 0] || '') + '进化' + (dir ? '·' + dir.name : '');
      if (state === 'playing') { if (f[1] === myId) banner(txt + '！', false); else toast(txt, 3200); }
    }
    else if (k === 19) {
      const n = f[1] | 0;
      if (n > run.maxStreak) run.maxStreak = n;
      if (n > (META.bestStreak | 0)) { META.bestStreak = n; metaDirty = true; }
      if (state === 'playing') { banner(n + ' 连杀！', false); sfx.play('legend'); }
    } else if (k === 20) {
      const e = EVENTS[f[1] | 0];
      if (e && state === 'playing') { banner(e.name, false); toast('随机事件 · ' + e.name + '：' + e.tip, 3600); sfx.play('banner4'); }
    } else if (k === 21) {
      if (state === 'playing') { banner('BOSS 大奖励', false); toast('Boss 掉落大宝箱：必出高稀有卡', 3600); sfx.play('chest'); }
    }
  }
  fxSeen = list.length;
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
  // 双倍经验剩余 / 连杀计数（帧里 lv[3] = 双倍经验秒，lv[4] = 连杀；模拟未落盘时为 0）
  const fr = view.frame, lv = fr && fr.lv ? fr.lv : [], xp2 = lv[3] | 0, stk = lv[4] | 0;
  if (stk > run.maxStreak) run.maxStreak = stk;
  if (stk > (META.bestStreak | 0)) { META.bestStreak = stk; metaDirty = true; }
  show('xp2', xp2 > 0); if (xp2 > 0) $('xp2').textContent = '双倍经验 ' + xp2 + 's';
  show('streak', stk >= 10); if (stk >= 10) $('streak').textContent = stk + ' 连杀';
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
  if (reconnecting) note = '重连中…（3 分钟内回来可继续本局）';
  else if (hostDown) note = '房主掉线：直连模式整局将结束，等待房主重连回大厅…';   // 只在 host 生效模式会置位
  else if (view.ps === 1) note = '队友正在选卡（世界不暂停）…';   // batch5：选卡不暂停全队
  else if (view.ps === 2 && isRemoteSim()) note = '房主已暂停';
  show('note', !!note); if (note) $('note').textContent = note;
  $('vig').classList.toggle('on', !!me && !!(me.flags & 1) && me.hp < me.maxHp * 0.3 && state === 'playing');
  if (offer) {
    const H = sim ? sim.pm.get(myId) : null;
    if (offer.kind === 'evo') { /* 进化副标题由 renderCards 写，不覆盖 */ }
    else if (!isRemoteSim() && H && H.choosing) $('csub').textContent = '选卡不暂停 · ' + Math.max(0, Math.ceil(H.offerT)) + ' 秒后自动选择第一张';
    else if (isRemoteSim()) $('csub').textContent = '选择一张强化（世界不会暂停）';
    if (me && !(me.flags & 2) && now - offerAt > 700) closeOffer();   // 已被自动选择或失效
  }
  // 延迟显示区分直连 / 服务器：直连显示 DC ping，服务器显示 WS ping
  let netTxt = '', pingMs = 0, pingKind = '服务器';
  if (mode === 'solo') netTxt = '单人';
  else if (mode === 'host' && net) {
    const gs = guestsOf(); let dcN = 0, worst = 0;
    for (const G of gs) { const st = net.voice.dcState(G.id); if (st.open) { dcN++; worst = Math.max(worst, st.rtt); } }
    netTxt = gs.length && dcN === gs.length ? '联机 · 房主直连 ' + dcN + '/' + gs.length : dcN ? '联机 · 房主模拟（直连 ' + dcN + '/' + gs.length + '，余走中转）' : '联机 · 房主模拟（服务器中转）';
    pingMs = dcN && worst ? worst : ping; pingKind = dcN && worst ? '直连' : '服务器';
  } else if (mode === 'client' && net) {
    if (isServerMode()) { netTxt = '联机 · 服务器权威' + (isRoomHost() ? ' · 房主' : ''); pingMs = ping; }
    else {
      const st = net.voice.dcState(net.host);
      if (st.open) { netTxt = '联机 · 直连房主' + (st.cand ? ' · ' + st.cand : ''); pingMs = st.rtt || ping; pingKind = '直连'; }
      else { netTxt = '联机 · 服务器中转'; pingMs = ping; }
    }
  }
  $('net').innerHTML = netTxt;
  show('ping', mode !== 'solo' && mode !== 'none' && pingMs > 0);
  if (pingMs > 0) { $('pingv').textContent = pingMs.toFixed(0) + ' ms ' + pingKind; $('pingd').className = 'q' + pingQuality(pingMs); }
}

/* 结算「再来一局」按钮状态：忙碌时禁用两个按钮并换成等待文案；againReset 恢复（进大厅 / 开新局 / 新结算 / 超时失败都会调用） */
let againBusy = false, againT = 0;
function againSet(text) {
  againBusy = true;
  const b = $('bAgain'), m = $('bOMenu');
  b.textContent = text; b.disabled = true; b.classList.remove('pulse'); if (m) m.disabled = true;
}
function againReset() {
  clearTimeout(againT); againT = 0; againBusy = false;
  const b = $('bAgain'), m = $('bOMenu');
  if (b) { b.disabled = false; b.textContent = '再来一局'; b.classList.remove('pulse'); }
  if (m) m.disabled = false;
}

let overAt = 0;                  // 结算出现的时间：键盘 R / 空格 0.8 秒后才响应，防误触
function endGame() {
  if (state !== 'playing' || mode === 'none') return;   // 只从对局进行中进入结算：回菜单 / 大厅 / 选角后的残留结束标记一律忽略
  state = 'over'; offer = null; show('touch', false); show('vig', false);
  againReset();
  overAt = performance.now(); setMusic('over');
  const win = view.go === 2, t = Math.floor(view.time);
  $('otitle').textContent = win ? '夜潮退散' : '全员倒下'; $('otitle').className = 'big ' + (win ? 'win' : 'lose');
  const D = gameDiff, score = Math.round((t * 10 + view.kl * 5 + view.lv[0] * 100 + (win ? 5000 : 0)) * D.hp * D.dmg * D.spawn * D.elite);   // 得分 = 基础分 × 难度倍率
  const row = (k, v) => '<tr><td>' + k + '</td><td>' + v + '</td></tr>';
  // 本局统计：单人 / 房主读 sim.stats，联机客户端读快照里的 st（模拟未落盘时退回本地计数与 HUD 值）
  const fr = view.frame, st = (sim && sim.stats) || clientSt || (fr && fr.st) || {};
  const me = view.players.get(myId), P = me && me.hasBuild ? me : { weapons: [], cards: {} };
  const bp = buildProgress(P.cards, P.weapons), lead = bp.filter((b) => b.count > 0);
  const buildCards = lead.length ? lead[0].count : 0, coreFull = lead.some((b) => b.coreTotal > 0 && b.coreOwned >= b.coreTotal), evo = P.weapons.some((w) => w.evo);
  const kills = Math.max(st.kills | 0, view.kl | 0), bestStreak = Math.max(st.bestStreak | 0, run.maxStreak | 0);
  const chests = Math.max(st.chests | 0, run.chests | 0), pickups = Math.max(st.pickups | 0, run.pickups | 0);   // 本局计数（旧版误用 META 累计值，结算数字越打越大）
  // 每日挑战：存活 ≥ 10 分钟或通关即完成
  const dailyOk = dailyRun && (t >= 600 || win);
  if (dailyOk && META.dailyDone !== todayKey()) { META.dailyDone = todayKey(); META.days = (META.days | 0) + 1; }
  if (META.bestStreak < bestStreak) META.bestStreak = bestStreak;
  // 成就判定（已解锁的不重复提示）
  const ctx = { kills, bossKills: Math.max(st.bossKills | 0, run.boss | 0), time: t, win, diff: D.id, bestStreak, buildCards, coreFull, evo, chests, pickups, dailyDone: dailyOk, evoTier: me ? me.evoTier | 0 : 0, reactions: Math.max(st.reactions | 0, run.reactions | 0) };
  const fresh = ACHS.filter((a) => !META.ach[a.id] && a.test(ctx));
  for (const a of fresh) { META.ach[a.id] = todayKey(); }
  saveM(); metaDirty = false;
  // 最佳纪录（按难度）：存活 / 击杀 / 等级
  const rec = loadRec(), old = rec[D.id] || { time: 0, kills: 0, level: 0 };
  const isNew = { time: t > (old.time | 0), kills: kills > (old.kills | 0), level: view.lv[0] > (old.level | 0) };
  rec[D.id] = { time: Math.max(t, old.time | 0), kills: Math.max(kills, old.kills | 0), level: Math.max(view.lv[0] | 0, old.level | 0) };
  saveRec(rec);
  const nr = (k, on) => (on ? ' <b class="nr">新纪录！</b>' : '');
  // 难度：名称醒目 + 小号倍率同一行；幸存者：姓名 / 角色两行，武器逐个不拆行
  let h = '<tr class="odiff"><td>难度</td><td><span class="odname">' + D.name + (dailyRun ? ' · 每日挑战' : '') + '</span><span class="odmul">生命×' + D.hp + ' · 伤害×' + D.dmg + ' · 刷怪×' + D.spawn + '</span></td></tr>' +
    row('得分', score) + row('存活时间', ((t / 60) | 0) + ' 分 ' + (t % 60) + ' 秒' + nr('time', isNew.time)) + row('队伍等级', view.lv[0] + nr('level', isNew.level)) + row('击杀', kills + nr('kills', isNew.kills)) + row('金币', view.gd);
  // 本局流派构成（前 2）+ 主流派三分支明细 + 战况关键数据
  h += row('流派构成', lead.length ? lead.slice(0, 2).map((b) => '<span class="ob" style="--bc:' + b.color + '">' + b.name + ' · ' + b.count + ' 张 · 核心 ' + b.coreOwned + '/' + b.coreTotal + '</span>').join('　') : '尚未成型');
  if (lead.length) {
    const b0 = lead[0], bc = b0.branchCounts || {};
    h += row('分支构成', b0.branches.map((br) => '<span class="obr">' + br.name + ' ' + (bc[br.id] | 0) + '</span>').join('') + (bc.core ? '<span class="obr">核心 ' + bc.core + '</span>' : '') + (evo ? '<span class="obr evo">已进化★</span>' : ''));
  }
  h += row('本局战况', 'Boss 讨伐 ' + Math.max(st.bossKills | 0, run.boss | 0) + ' · 精英 ' + (st.elites | 0) + ' · 宝箱 ' + chests + ' · 道具 ' + pickups + ' · 最高连杀 ' + bestStreak);
  { // 团队反应（按类型统计；单人无反应）+ 本人进化形态
    const rb = (st && st.reactionBy) || {}, entries = Object.entries(rb).sort((a, b) => b[1] - a[1]);
    const total = Math.max(st.reactions | 0, run.reactions | 0);
    h += row('团队反应', total > 0 ? '共 ' + total + ' 次' + (entries.length ? '：' + entries.slice(0, 8).map(([n, c]) => esc(n) + '×' + c).join(' · ') : '') : '无（联机时队友不同元素命中同一敌人触发）');
    const meEvo = (me && (me.evoTier | 0) > 0) ? EVO_TIER_NAMES[me.evoTier] + '·' + ((evolutionOf(me.char).dirs[me.evoPath] || {}).name || '') : '未进化（10 级起进化）';
    h += row('进化形态', esc(meEvo));
  }
  // 最佳纪录对比
  h += row('最佳纪录', '存活 ' + ((rec[D.id].time / 60) | 0) + ' 分 ' + (rec[D.id].time % 60) + ' 秒 · 击杀 ' + rec[D.id].kills + ' · 等级 ' + rec[D.id].level);
  // 差一点提示
  const tips = [];
  if (!isNew.time && rec[D.id].time > t) tips.push('距最佳存活差 ' + (rec[D.id].time - t) + ' 秒');
  if (!isNew.kills && rec[D.id].kills > kills) tips.push('距最佳击杀差 ' + (rec[D.id].kills - kills));
  for (const b of lead.slice(0, 2)) if (b.next) tips.push('「' + b.name + '」还差 ' + b.next + ' 件核心即可进化');
  if (tips.length) h += row('差一点', tips.join('；'));
  if (fresh.length) h += '<tr class="oach"><td>新成就</td><td>' + fresh.map((a) => '<span class="oa"><i></i>' + a.name + '</span>').join('　') + '</td></tr>';
  for (const P of view.players.values()) {
    const pb = P.hasBuild ? buildProgress(P.cards, P.weapons).filter((b) => b.count > 0)[0] : null;
    const btxt = pb ? pb.name + '（' + pb.branches.map((br) => br.name.split('·')[0] + (pb.branchCounts[br.id] | 0)).join('/') + '）' : (BUILDS.find((b) => b.char === P.char) || {}).name || '';
    h += '<tr class="opl"><td><b>' + esc(P.name) + '</b><span class="oc">' + CHARS[P.char].name + ((P.evoTier | 0) > 0 ? ' · ' + EVO_TIER_NAMES[P.evoTier] + '·' + ((evolutionOf(P.char).dirs[P.evoPath] || {}).name || '') : '') + (btxt ? ' · ' + btxt : '') + '</span></td><td>' + P.weapons.map((w) => '<span class="ow">' + WEAPONS[w.id].name + (w.evo ? '★' : '') + ' ' + w.lv + '</span>').join('') + '</td></tr>';
  }
  $('otab').innerHTML = h;
  screen('over');
  sfx.play(win ? 'banner3' : 'banner5');
  if (fresh.length) setTimeout(() => { toast('解锁 ' + fresh.length + ' 个成就：' + fresh.map((a) => a.name).join('、'), 5000); sfx.play('legend'); }, 900);
}

function setPaused(p) {
  if (state !== 'playing' || offer) return;
  paused = p;
  if (sim) sim.paused = p && mode === 'host';   // 只有 host 模式房主的 sim 才是权威模拟：暂停它 = 暂停全世界；server 模式世界在服务器上继续
  if (p) { $('pttl').textContent = isRemoteSim() ? '暂停（世界仍在继续）' : '暂停'; skPanel(); screen('pause'); } else screen(null);   // server 模式房主同样是客户端：只停本地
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
    if (state === 'over' && cur === 'over' && !againBusy && (e.code === 'KeyR' || e.code === 'Space') && performance.now() - overAt > 800) { e.preventDefault(); $('bAgain').click(); return; }   // 结算：R / 空格 = 再来一局（出现 0.8 秒后才响应，防误触）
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
  // 回前台：后台期间 ws 可能被系统挂起/断开——立即重连（不等退避计时器），已连接则测 RTT + 重发输入
  const wakeFromBackground = () => {
    last = performance.now();
    if (net) {
      if (net.connected) { net.ping(); if (mode !== 'none' && isRemoteSim() && state === 'playing') { sentX = 1e9; sentZ = 1e9; inT = 1e9; } }
      else if (net.want) net.wake();
    }
    if (!paused) sfx.resume();
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      sfx.suspend();
      if (isRemoteSim()) { if (net) sendAct({ t: 'i', x: 0, z: 0, ts: performance.now() }); }   // 没有本地 sim：退后台先停走，别让角色撞墙
      else setPaused(true);
    } else wakeFromBackground();
  });
  addEventListener('focus', wakeFromBackground);
  addEventListener('pageshow', wakeFromBackground);
  addEventListener('resize', () => R.resize());
  addEventListener('orientationchange', () => setTimeout(() => R.resize(), 200));
}

/* ------------------------------------------------------------------ 界面事件 */
function bindUi() {
  const on = (id, fn) => $(id).addEventListener('click', (e) => { sfx.unlock(); sfx.play('click'); fn(e); });
  on('bSolo', () => openCharsel('solo'));
  on('bDaily', () => openCharsel('daily'));
  on('bCoop', openLobby);
  on('bCodex', () => { $('cx').innerHTML = achHtml() + codexHtml(); screen('codex'); });
  on('bCxBack', () => screen('menu'));
  on('bSet', () => openSettings('menu'));
  on('bDiag', async () => {
    const el = $('sDiag'); if (el) el.textContent = '检测中…';
    try {
      const [d, t] = await Promise.all([
        fetch('/diag').then((r) => r.json()).catch(() => ({})),
        fetch('/cdn-cgi/trace').then((r) => r.text()).catch(() => ''),
      ]);
      const colo = (t.match(/colo=(\w+)/) || [])[1] || d.colo || '?';
      const loc = (t.match(/loc=(\w+)/) || [])[1] || d.country || '?';
      if (el) el.textContent = '边缘 ' + colo + ' · 出口 ' + loc + ' · ping ' + (ping ? ping.toFixed(0) + 'ms' : '未联机') + (colo === 'HKG' ? '（香港，最优）' : '（非香港，可能绕路：Clash 给本域名加直连）');
    } catch (e) { if (el) el.textContent = '检测失败'; }
  });
  on('bPSet', () => openSettings('pause'));
  on('bSetBack', () => screen(prev));
  on('bFull', () => { const d = document.documentElement; if (document.fullscreenElement) document.exitFullscreen(); else if (d.requestFullscreen) d.requestFullscreen().catch(() => {}); });
  $('sSnd').onclick = () => { S.snd = !S.snd; applyQuality(); saveS(); syncSettings(); };
  if ($('sMus')) $('sMus').onclick = () => { sfx.unlock(); sfx.play('click'); S.mus = !S.mus; applyQuality(); saveS(); syncSettings(); };
  if ($('sMusVol')) $('sMusVol').oninput = (e) => { S.musVol = +e.target.value / 100; applyQuality(); saveS(); };
  if ($('sTut')) $('sTut').onclick = () => { sfx.unlock(); sfx.play('click'); META.tutorial = false; saveM(); tutInit(); toast('新手引导已重置：下一局开始时重新提示'); syncSettings(); };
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
    else if (csFor === 'daily') startSolo(charSel, todayAffix().id);   // 每日挑战：传词缀 id，普通难度
    else { net.lobby({ char: charSel }); screen('lobby'); }
  });
  // 建房模式：auto（默认）/ server / host，create 带 mode 给服务器
  if ($('modeSeg')) $('modeSeg').onclick = (e) => { const b = e.target.closest('.segb'); if (!b) return; sfx.unlock(); sfx.play('click'); setRoomModePref(b.dataset.m); };
  on('bCreate', () => { S.name = $('pname').value.trim().slice(0, 12); saveS(); lobbyConnect(() => net.create(S.name, roomModePref())); });
  on('bJoin', () => {
    const code = $('jcode').value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length < 4) return ($('lerr').textContent = '请输入 4–6 位房间码');
    S.name = $('pname').value.trim().slice(0, 12); saveS();
    lobbyConnect(() => net.join(code, S.name));
  });
  on('bChar', () => openCharsel('lobby'));
  on('bReady', () => net.lobby({ ready: !myReady }));
  on('bStart', () => startWithProbe());
  on('bLeave', () => { if (net) net.leave(); openLobby(); });
  on('bLBack', () => { if (net) net.leave(); enterMenu(); });
  $('pname').addEventListener('change', () => { S.name = $('pname').value.trim().slice(0, 12); saveS(); });

  $('crow').onclick = (e) => { const c = e.target.closest('.card'); if (c) pick(+c.dataset.i); };
  on('bReroll', reroll); on('bSkip', skip);
  on('pausebtn', () => setPaused(true));
  on('bResume', () => setPaused(false));
  on('bQuit', () => { if (net && net.room) net.leave(); enterMenu(); });
  on('bAgain', () => {
    if (againBusy || state !== 'over') return;                     // 防连点：忙碌中 / 不在结算时直接忽略
    if (mode === 'solo') {                                         // 单人：同角色、同难度直接开新局
      const c = sim && sim.players[0] ? sim.players[0].char : charSel;   // 以刚结束这局的角色为准
      againSet('正在重开…');
      // 先让「正在重开…」画出来再开新局：等一帧 + 0ms；标签页在后台时 rAF 不触发，120ms 兜底
      let fired = false;
      const go = () => {
        if (fired) return; fired = true;
        if (state !== 'over' || mode !== 'solo') return againReset();
        try { charSel = c; startSolo(c, dailyRun ? todayAffix().id : null); } catch (e) { againReset(); toast('重开失败，请再试一次'); }
      };
      requestAnimationFrame(() => setTimeout(go, 0)); setTimeout(go, 120);
    } else if (net && net.connected && net.room && net.id === net.host) {   // 房主：整间同步回大厅（服务器广播）
      againSet('正在返回大厅…');
      net.send({ t: 'again' });
      againT = setTimeout(() => { if (againBusy && state === 'over') { againReset(); toast('服务器未响应，请再点一次「再来一局」'); } }, 6000);
    } else if (net && net.connected && net.room) {                 // 队友：只通知房主，不能自己重置房间
      againSet('已通知房主…');
      net.send({ t: 'againReq' });
      toast('已通知房主，等待房主带全员回到大厅…', 4000);
      againT = setTimeout(() => { if (againBusy && state === 'over') { againReset(); toast('房主暂未响应，可再点一次「再来一局」或返回主菜单'); } }, 8000);
    } else enterMenu();
  });
  on('bOMenu', () => { if (againBusy) return; if (net && net.room) net.leave(); enterMenu(); });
}

/* ------------------------------------------------------------------ 主循环 */
/* 客户端主循环：插值缓冲产出渲染帧 → 本地玩家预测 + 平滑校正 → 插值帧驱动视图 */
function clientFrame(dt, now) {
  const P = interp.sample(dt * 1000, ping, now);
  if (P) view.apply(P, false);
  // 远程玩家用 30Hz 小包平滑跟随（快照降频/迟到/被背压丢弃时也不站桩）
  // 小包是完整玩家元组 [id,x,z,hp,maxHp,shield,flags,ang*100,speed*10,char]：
  // 除位置外同步 hp/护盾/flags/朝向/移速/职业——旧版只同步 x/z，名牌靠小包动、
  // 模型可见性与职业靠世界快照，快照一丢就脱节（看得到名牌看不到人）。
  for (const [id, q] of miniPos) {
    const vp = view.players.get(id); if (!vp) continue;
    const firstPos = vp.tx === undefined;
    vp.tx = q[1]; vp.tz = q[2];
    if (q.length >= 10) {
      vp.hp = q[3]; vp.maxHp = q[4]; vp.shield = q[5]; vp.flags = q[6]; vp.ang = q[7] / 100; vp.speed = q[8] / 10;
      vp.evoTier = (q[6] >> 22) & 3; vp.evoPath = (((q[6] >> 7) & 1) | (((q[6] >> 15) & 1) << 1)) - 1;   // 进化形态随小包 flags 同步
      const ci = clampChar(q[9]);
      if (vp.char !== ci) { vp.char = ci; if (vp.hasBuild && vp.stChar !== ci) { vp.st = computeStats(CHARS[ci], vp.cards, vp.weapons, [vp.evoTier, vp.evoPath, ...(vp.evoCounts || [0, 0, 0])]); vp.stChar = ci; } }
    }
    if (firstPos) { vp.x = q[1]; vp.z = q[2]; }   // 首次真实位置直接吸附，不从占位原点滑过去
    else if (id !== myId) { const k = Math.min(1, dt * 14); vp.x += (q[1] - vp.x) * k; vp.z += (q[2] - vp.z) * k; }
  }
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
    if (mode === 'host') { snapAcc += dt; if (snapAcc >= 1 / 30) { snapAcc = 0; hostBroadcast(); } }   // 30Hz 小包 + 逐客人瘦身世界快照（DC 优先）
  } else if (mode === 'client' && interp) {
    clientFrame(dt, now);
    if (state === 'playing') { inT += dt * 1000; if (shouldSendInput(ix !== sentX || iz !== sentZ, inT)) { inT = 0; sentX = ix; sentZ = iz; sendAct({ t: 'i', x: ix, z: iz }); } }
  }
  if (mode !== 'none') {
    view.update(dt);
    if (view.go && state === 'playing') endGame();   // 结束标记只在对局进行中生效
    fxHooks(view.fx);                                // 界面层特效：19 连杀 / 20 事件 / 21 Boss 大奖励 + 本地计数（render 随后清空这份队列）
  }
  tutTick(dt);
  musicTick(dt);
  if (metaDirty) { metaDirty = false; saveM(); }
  R.render(view, dt);
  hudT += dt; if (hudT >= 0.1) { hudT = 0; hud(); }
  voiceT += dt; if (voiceT >= 0.08) { voiceT = 0; if (net && net.voice) net.voice.tick(); voiceUi(); if (now - dcUiAt >= 400) { dcUiAt = now; updateLobbyDc(); } }
  if (mode !== 'none') skHud();
}

/* ------------------------------------------------------------------ 启动 */
function boot() {
  try { R = new Renderer($('c'), $('layer')); }
  catch (e) { $('loadm').innerHTML = '无法创建 WebGL 画面：' + esc(e.message) + '<br>请使用支持 WebGL 的浏览器。'; return; }
  view = new View();
  R.onEvent = (n, dist) => {
    if (n.startsWith('banner')) {
      const k = +n.slice(6);
      banner(['怪潮来袭', 'BOSS 降临', '夜潮退散', 'BOSS 已被讨伐', '全员倒下'][k - 1] || '', k === 1 || k === 2 || k === 5);
    }
    sfx.play(n, dist);   // 打击音分层：hit/crit+元素码，距离衰减在 audio 侧
  };
  setQ(S.q); applyQuality();
  bindUi(); bindInput();
  setMusic('menu');
  $('ver').textContent = 'Three.js r160 · 零构建 · 2–4 人联机';
  enterMenu();
  show('load', false);
  setInterval(() => { if (net && net.connected) net.ping(); }, 1000);   // 每秒测一次 RTT（回前台时也会立即补测一次）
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
  get guestTx() { return guestTx; }, dc: (id) => net && net.voice.dcState(id),
  get meta() { return META; }, get records() { return loadRec(); }, get daily() { return todayAffix(); }, get run() { return run; }, get music() { return { scene: musScene, intensity: musInt }; },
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
