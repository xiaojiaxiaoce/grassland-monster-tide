// 草原怪潮 — 模拟核心（房主权威 / 单人本地共用同一套逻辑）
// 纯逻辑：不依赖 DOM / Three.js，可在 Node 里无头运行（自测）。
// 坐标系：地面平面 (x, z)，单位≈米。移动、碰撞、技能范围全部在平面上计算。
import {
  ARENA, TAU, WEAPONS, EVOS, CARD, CARDS, CHARS, ENEMIES, RARITY, DECOR,
  E_GRUNT, E_RUNNER, E_MINI, REVIVE, diffOf, mulberry32, computeStats, weaponStats, xpNeed, cardOf, cardArg,
} from './data.js';

export const MAX_ENEMIES = 340, MAX_GEMS = 260, MAX_BULLETS = 220, MAX_SHOTS = 160, MAX_ZONES = 48, MAX_SUMMONS = 24;
const CS = 2.5;                       // 空间网格边长
const ELEM = { phys: 0, fire: 1, frost: 2, lightning: 3, poison: 4, summon: 5 };
const DOT = { dot: true, noProc: true };
const NOP = { kb: 0 };
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const r1 = (v) => Math.round(v * 10) / 10;

/* 帧缓冲：主机的渲染与客户端的快照解码共用同一布局 */
export function newFrame() {
  return {
    ms: 0, ps: 0, go: 0, lv: [1, 0, 5], kl: 0, gd: 0, bo: null,
    P: new Float32Array(64), nP: 0, E: new Float32Array(600), nE: 0, B: new Float32Array(200), nB: 0,
    G: new Float32Array(300), nG: 0, J: new Float32Array(240), nJ: 0, Z: new Float32Array(100), nZ: 0,
    U: new Float32Array(60), nU: 0, F: [],
  };
}
function buf(F, k, n, stride) {
  const need = n * stride;
  if (F[k].length < need) { const a = new Float32Array(Math.max(need, F[k].length * 2)); a.set(F[k]); F[k] = a; }
  return F[k];
}

/* 武器的连续形态（主机判定与客户端渲染共用同一公式，保证所见即所得） */
export function swordPhase(s, t) { return t * 3.4 * s.speed; }
export function swordRadius(s) { return 3.0 * s.area; }
export function laserAngle(s, t) { return t * 1.5 * s.speed; }
export function laserLen(s) { return 9 * s.area; }
export function wardAngle(s, t) { return t * 2.6 * s.speed; }
export function wardRadius(s) { return 2.4 * s.area; }
export function droneAngle(t) { return t * 1.2; }
export function frostRadius(s) { return 5.5 * s.area; }

export class Sim {
  constructor(o) {
    this.rnd = mulberry32(o.seed || 12345);
    this.time = 0; this.tick = 0;
    this.hostId = o.hostId;
    this.view = o.view || { hw: 14, hd: 26 };
    this.diff = diffOf(o.diff);   // 难度：普通 / 困难 / 噩梦（倍率表见 data.js 的 DIFFS）
    this.players = []; this.pm = new Map();
    this.enemies = []; this.em = new Map(); this.bullets = []; this.gems = []; this.shots = []; this.zones = []; this.summons = [];
    this.grid = new Map();
    this.fx = []; this.nfx = [];
    this.xp = 0; this.level = 1; this.need = xpNeed(1); this.kills = 0; this.gold = 0;
    this.eid = 1; this.zid = 1; this.uid = 1;
    this.spawnAcc = 0; this.surgeT = 60; this.bossIdx = 1; this.boss = null;
    this.over = false; this.win = false; this.paused = false;
    this.curse = { hp: 1, count: 1 };
    this.onBuild = null; this.onOffer = null; this.saved = new Map();
    for (const d of o.players) this.addPlayer(d);
    const n = this.players.length;
    this.players.forEach((p, i) => { if (p.restored) return; const a = (i / n) * TAU + 0.6; p.x = Math.cos(a) * 2.2; p.z = Math.sin(a) * 2.2; });
  }

  /* ------------------------------------------------------------ 玩家与构筑 */
  addPlayer(d) {
    const ci = clamp(Math.floor(d.char) || 0, 0, CHARS.length - 1);
    const P = {
      id: d.id, name: d.name || '幸存者', char: ci, isHost: d.id === this.hostId,
      x: 0, z: 0, mx: 0, mz: 0, fx: 1, fz: 0, lastIn: 0,
      hp: 100, maxHp: 100, shield: 0, shieldT: 0, cards: {}, weapons: [], st: null, revLeft: 0,
      alive: true, dead: false, downT: 0, inv: 2, choosing: false, offer: null, offerT: 0, pending: 0, chestLuck: 0, rerolls: 3, revCd: 0, chT: 0, chId: 0,
      dashT: 0, dashCd: 0, dashCdMax: 0, dashDx: 0, dashDz: 0, dashDmg: 0, dashElem: 'phys', dashTx: 0, dashTz: 0, blinkCd: 0, blinkCdMax: 0, shadowT: 3, shadowTMax: 3, purifyT: 0, bleedAcc: 0,
      dmg: 0, kills: 0, gone: false, ver: 0,
    };
    this.players = this.players.filter((q) => q.id !== d.id);   // 重连：去掉掉线时的旧条目
    this.players.push(P); this.pm.set(P.id, P);
    const sv = this.saved.get(d.id);
    if (sv) {   // 断线重连：恢复掉线前的构筑
      this.saved.delete(d.id); P.cards = sv.cards; P.weapons = sv.weapons; this.recalc(P);
      P.hp = Math.round(P.maxHp * 0.5); P.inv = 3; P.ver++; P.restored = true; P.x = sv.x; P.z = sv.z;
      if (this.onBuild) this.onBuild(P);
    } else this.give(P, 'w_' + CHARS[ci].weapon);
    if (!sv) P.hp = P.maxHp;
    return P;
  }

  give(P, key) {
    const c = cardOf(key), a = cardArg(key);
    if (!c) return;
    if (c.weapon) {
      let w = P.weapons.find((x) => x.id === c.weapon);
      if (!w) { w = { id: c.weapon, lv: 0, evo: false, mods: { dmg: 0, amount: 0, area: 0, dur: 0, cd: 0, speed: 0, pierce: 0 }, t: 0.6, n: 0 }; P.weapons.push(w); }
      w.lv = Math.min(5, w.lv + 1);
    } else if (c.up) {
      const w = P.weapons.find((x) => x.id === a);
      if (!w) return;
      if (c.up === 'lv') w.lv = Math.min(5, w.lv + 1); else w.mods[c.up] = Math.min(3, w.mods[c.up] + 1);
    } else if (c.evo) {
      const w = P.weapons.find((x) => x.id === c.evo);
      if (!w || w.evo) return;
      w.evo = true; P.cards[c.id] = 1;
    } else {
      P.cards[c.id] = Math.min(c.max, (P.cards[c.id] || 0) + 1);
      if (c.id === 'c_reroll') P.rerolls += 1;
      if (c.id === 'c_feast') { this.recalc(P); this.heal(P, P.maxHp * 0.35); }
    }
    this.recalc(P);
    if (P.st.revive > P.revLeft) P.revLeft = P.st.revive;
    P.ver++;
    if (this.onBuild) this.onBuild(P);
  }

  recalc(P) {
    const st = computeStats(CHARS[P.char], P.cards, P.weapons);
    const old = P.maxHp;
    P.st = st; P.maxHp = Math.round(st.maxHp);
    if (P.maxHp > old) P.hp += P.maxHp - old;
    if (P.hp > P.maxHp) P.hp = P.maxHp;
    let hp = 1, cnt = 1;
    for (const q of this.players) { if (q.gone || !q.st) continue; hp = Math.max(hp, q.st.enemyHp); cnt = Math.max(cnt, q.st.enemyCount); }
    this.curse.hp = hp; this.curse.count = cnt;
  }

  buildOf(P) {
    return {
      t: 'b', p: P.id, v: P.ver, n: P.name, ch: P.char, c: Object.entries(P.cards),
      w: P.weapons.map((w) => [w.id, w.lv, w.evo ? 1 : 0, w.mods.dmg, w.mods.amount, w.mods.area, w.mods.dur, w.mods.cd, w.mods.speed, w.mods.pierce]),
    };
  }
  offerOf(P) { return { t: 'o', p: P.id, c: P.offer, r: P.rerolls, ch: P.chestLuck }; }

  heal(P, v) {
    if (!P.alive) return;
    const b = P.hp; P.hp = Math.min(P.maxHp, P.hp + v);
    const d = P.hp - b;
    if (d >= 1) this.emit([14, r1(P.x), r1(P.z), Math.round(d)]);
  }

  emit(a) { this.fx.push(a); if (this.nfx.length < 160) this.nfx.push(a); }

  targets() { const a = []; for (const P of this.players) if (!P.gone && P.alive && !P.choosing) a.push(P); return a; }
  pickT() { const t = this.targets(); return t.length ? t[(this.rnd() * t.length) | 0] : null; }
  setInput(pid, mx, mz) { const P = this.pm.get(pid); if (!P || P.gone) return; P.mx = mx; P.mz = mz; P.lastIn = this.time; }
  removePlayer(pid) {
    const P = this.pm.get(pid); if (!P || P.gone) return;
    this.saved.set(pid, { cards: P.cards, weapons: P.weapons, x: P.x, z: P.z });
    P.gone = true; P.alive = false; P.choosing = false; P.offer = null;
    this.summons = this.summons.filter((u) => u.owner !== pid);
    if (!this.players.some((q) => !q.gone && q.alive)) { this.over = true; if (!this.win) this.emit([13, 5]); }
  }

  /* ------------------------------------------------------------ 空间网格 */
  rebuild() {
    const g = this.grid; g.clear();
    for (const E of this.enemies) {
      if (E.dead) continue;
      const k = (Math.floor(E.x / CS) + 512) * 1024 + Math.floor(E.z / CS) + 512;
      let a = g.get(k); if (!a) { a = []; g.set(k, a); }
      a.push(E);
    }
  }
  near(x, z, r, cb) {
    const x0 = Math.floor((x - r) / CS) + 512, x1 = Math.floor((x + r) / CS) + 512;
    const z0 = Math.floor((z - r) / CS) + 512, z1 = Math.floor((z + r) / CS) + 512;
    for (let cx = x0; cx <= x1; cx++) for (let cz = z0; cz <= z1; cz++) {
      const a = this.grid.get(cx * 1024 + cz); if (!a) continue;
      for (let i = 0; i < a.length; i++) {
        const E = a[i]; if (E.dead) continue;
        const dx = E.x - x, dz = E.z - z, rr = r + E.r;
        if (dx * dx + dz * dz <= rr * rr) cb(E, dx, dz);
      }
    }
  }
  nearest(x, z, r, skip) {
    let best = null, bd = r * r;
    this.near(x, z, r, (E) => { if (skip && skip(E)) return; const d = (E.x - x) * (E.x - x) + (E.z - z) * (E.z - z); if (d < bd) { bd = d; best = E; } });
    return best;
  }
  randNear(x, z, r) { let pick = null, n = 0; this.near(x, z, r, (E) => { n++; if (this.rnd() * n < 1) pick = E; }); return pick; }
  nearestPlayer(E) { let b = null, bd = 1e12; for (const P of this.players) { if (P.gone || !P.alive || P.choosing) continue; const d = (P.x - E.x) ** 2 + (P.z - E.z) ** 2; if (d < bd) { bd = d; b = P; } } return b; }

  /* ------------------------------------------------------------ 刷怪 */
  spawn(type, x, z, elite, hpMul) {
    if (this.enemies.length >= MAX_ENEMIES) return null;
    const d = ENEMIES[type], m = this.time / 60, D = this.diff, k = elite || d.boss ? D.elite : 1;   // k：精英 / Boss 额外强度
    const hp = d.hp * (1 + 0.35 * m + 0.03 * m * m) * this.curse.hp * (elite ? 8 : 1) * (hpMul || 1) * D.hp * k;
    const E = {
      id: this.eid++, type, x, z, hp, maxHp: hp, spd: d.spd * Math.min(1.6, 1 + 0.025 * m) * (0.9 + this.rnd() * 0.2),
      dmg: d.dmg * (1 + 0.12 * m) * (elite ? 1.8 : 1) * D.dmg * k, r: d.r * (elite ? 1.6 : 1), elite: elite ? 1 : 0, boss: d.boss ? 1 : 0, dead: false, age: 0,
      atkT: 0, shT: 1 + this.rnd() * 2, tg: 0, tgT: 0, skT: 3 + this.rnd() * 2, sk: 0, sx: 0, sz: 0, n: 0,
      burnT: 0, burnD: 0, poiT: 0, poiD: 0, slowT: 0, slowA: 0, frzT: 0, stunT: 0, dotAcc: 0, dotT: 0,
      swT: 0, lzT: 0, dsT: 0, numT: 0, numAcc: 0, by: null,
    };
    this.enemies.push(E); this.em.set(E.id, E);
    return E;
  }

  spawnPoint(P) {
    const hw = this.view.hw + 3, hd = this.view.hd + 3;
    let x = 0, z = 0;
    for (let k = 0; k < 4; k++) {
      const a = this.rnd() * TAU;
      x = clamp(P.x + Math.cos(a) * hw, -ARENA + 1, ARENA - 1);
      z = clamp(P.z + Math.sin(a) * hd, -ARENA + 1, ARENA - 1);
      if (Math.hypot(x - P.x, z - P.z) > 12) break;
    }
    return [x, z];
  }

  director(dt) {
    const m = this.time / 60;
    if (!this.targets().length) return;
    const cap = Math.min(MAX_ENEMIES, (50 + 22 * m) * this.diff.spawn);                          // 同屏密度
    this.spawnAcc += Math.min(34, 1.6 + 1.25 * m) * this.curse.count * this.diff.spawn * dt;   // 刷怪速率
    while (this.spawnAcc >= 1) {
      this.spawnAcc -= 1;
      const P = this.pickT();
      if (P && this.enemies.length < cap) { const p = this.spawnPoint(P); this.waveSpawn(m, p[0], p[1]); }
    }
    this.surgeT -= dt;
    if (this.surgeT <= 0) { this.surgeT = 75; this.surge(m); }
    const bi = Math.floor(this.time / 300);
    if (bi >= this.bossIdx) { this.bossIdx = bi + 1; this.spawnBoss(bi); }
  }

  waveSpawn(m, x, z) {
    const w = [Math.max(0.25, 1 - 0.04 * m), m > 0.7 ? 0.5 : 0, m > 2 ? 0.22 + 0.01 * m : 0, m > 3 ? 0.2 : 0, m > 4 ? 0.24 : 0];
    let s = 0; for (const v of w) s += v;
    let r = this.rnd() * s, t = 0;
    for (let i = 0; i < 5; i++) { r -= w[i]; if (r <= 0) { t = i; break; } }
    this.spawn(t, x, z, m > 1.5 && this.rnd() < Math.min(0.03, 0.004 * m) ? 1 : 0);
  }

  surge(m) {
    const P = this.pickT(); if (!P) return;
    const n = Math.min(60, 14 + 2 * m) * this.diff.spawn, off = this.rnd() * TAU;
    for (let i = 0; i < n; i++) {
      const a = off + (i * TAU) / n;
      this.spawn(this.rnd() < 0.6 ? E_RUNNER : E_GRUNT, clamp(P.x + Math.cos(a) * 26, -ARENA + 1, ARENA - 1), clamp(P.z + Math.sin(a) * 26, -ARENA + 1, ARENA - 1), 0);
    }
    this.emit([13, 1]);
  }

  spawnBoss(k) {
    const P = this.pickT(); if (!P) return;
    const type = k >= 6 ? 9 : 6 + ((k - 1) % 3);
    const a = this.rnd() * TAU;
    const E = this.spawn(type, clamp(P.x + Math.cos(a) * 16, -ARENA + 4, ARENA - 4), clamp(P.z + Math.sin(a) * 16, -ARENA + 4, ARENA - 4), 0, 1 + 0.2 * k);
    if (E) { this.boss = E; this.emit([13, 2]); this.emit([2, r1(E.x), r1(E.z), 5, 4]); }
  }

  /* ------------------------------------------------------------ 伤害结算 */
  hurt(E, dmg, P, elem, o) {
    if (E.dead || E.hp <= 0) return 0;
    const st = P.st; o = o || NOP;
    let crit = 0;
    if (!o.dot) {
      if (st.crit > 0 && this.rnd() < st.crit) { dmg *= st.critDmg; crit = 1; }
      dmg *= elem === 'phys' ? st.physMul : (st.elemMul[elem] || 1);
      if (o.summon) dmg *= st.summonMul;
      if (st.brittle && (E.slowT > 0 || E.frzT > 0)) dmg *= 1.2;
    }
    E.hp -= dmg; E.by = P;
    P.dmg += dmg;
    if (st.leech > 0 && P.alive && P.hp < P.maxHp) P.hp = Math.min(P.maxHp, P.hp + dmg * st.leech);
    E.numAcc += dmg;
    if (this.time - E.numT >= 0.16 || crit) {
      if (E.numAcc >= 1) this.emit([0, r1(E.x), r1(E.z), Math.round(E.numAcc), crit | ((ELEM[elem] || 0) << 1)]);
      E.numAcc = 0; E.numT = this.time;
    }
    if (o.kb && !E.boss) {
      const ox = o.x != null ? o.x : P.x, oz = o.z != null ? o.z : P.z;
      const dx = E.x - ox, dz = E.z - oz, d = Math.hypot(dx, dz) || 1;
      const k = Math.min(o.kb * 0.45, 1.6) * (E.elite ? 0.5 : 1);
      E.x += (dx / d) * k; E.z += (dz / d) * k;
    }
    if (!o.dot && !o.noProc) this.proc(E, P, st, dmg, crit);
    if (E.hp <= 0) this.kill(E, P);
    return dmg;
  }

  proc(E, P, st, dmg, crit) {
    const en = st.ench;
    if (en.fire) { E.burnT = 3; E.burnD = Math.max(E.burnD, 4 * en.fire * st.might * st.elemMul.fire * st.dotMul); }
    if (en.frost) { E.slowT = 2; E.slowA = Math.max(E.slowA, (0.2 + 0.08 * en.frost) * st.slowMul); }
    if (en.poison) { E.poiT = 4; E.poiD = Math.max(E.poiD, 3 * en.poison * st.might * st.elemMul.poison * st.dotMul); }
    if (en.lightning && this.rnd() < 0.06 * en.lightning) this.zap(E, P, 12 * en.lightning * st.might, 2);
    if (crit && st.critZap && this.rnd() < 0.2) this.zap(E, P, dmg * 0.6, 3);
  }

  zap(E, P, dmg, n) {
    const set = new Set([E]); let from = E; const pts = [r1(E.x), r1(E.z)];
    for (let i = 0; i < n; i++) {
      const N = this.nearest(from.x, from.z, 6, (q) => set.has(q)); if (!N) break;
      set.add(N); pts.push(r1(N.x), r1(N.z)); this.hurt(N, dmg, P, 'lightning', DOT); from = N;
    }
    if (pts.length > 2) this.emit([1, ...pts]);
  }

  kill(E, P) {
    if (E.dead) return;
    E.dead = true; this.kills++; P.kills++;
    if (E.numAcc >= 1) this.emit([0, r1(E.x), r1(E.z), Math.round(E.numAcc), 0]);
    const d = ENEMIES[E.type], st = P.st, D = this.diff;
    this.emit([3, r1(E.x), r1(E.z), E.type, E.elite ? 1.6 : 1]);
    if (E.boss) {
      this.emit([13, 4]); this.drop(E.x, E.z, -2); this.boss = null;
      for (let i = Math.round(8 * D.drop); i > 0; i--) this.drop(E.x + (this.rnd() - 0.5) * 5, E.z + (this.rnd() - 0.5) * 5, 10);
      if (E.type === 9) { this.win = true; this.over = true; this.emit([13, 3]); }
    } else if (E.elite) {
      this.drop(E.x, E.z, -2);
      for (let i = Math.round(5 * D.drop); i > 0; i--) this.drop(E.x + (this.rnd() - 0.5) * 3, E.z + (this.rnd() - 0.5) * 3, 5);
    } else this.drop(E.x, E.z, d.xp);
    if (this.rnd() < 0.006 * D.drop) this.drop(E.x, E.z, -1);
    if (this.rnd() < Math.min(1, (0.02 + 0.04 * st.gold) * D.drop)) this.drop(E.x, E.z, -3);
    if (d.split) for (let i = 0; i < d.split; i++) { const a = this.rnd() * TAU; this.spawn(E_MINI, E.x + Math.cos(a) * 0.8, E.z + Math.sin(a) * 0.8, 0); }
    const by = E.by || P;
    if (E.burnT > 0 && st.burnBoom) {
      this.near(E.x, E.z, 3, (O) => this.hurt(O, 18 * st.might * st.elemMul.fire, by, 'fire', DOT));
      this.emit([2, r1(E.x), r1(E.z), 3, 1]);
    }
    if (E.poiT > 0 && st.poisonBoom) this.zone(2, E.x, E.z, { r: 2, t: 2.5, dps: 4 * st.might * st.elemMul.poison * st.dotMul, by });
  }

  hurtPlayer(P, dmg, src) {
    if (!P.alive || P.inv > 0 || P.dashT > 0 || P.choosing || P.gone || this.over) return false;   // 冲刺中无敌：不结算接触/弹幕伤害
    const st = P.st;
    if (st.dodge > 0 && this.rnd() < st.dodge) { this.emit([16, r1(P.x), r1(P.z), 2]); return false; }
    if (st.block > 0 && this.rnd() < st.block) { this.emit([16, r1(P.x), r1(P.z), 0]); return false; }
    if (P.chT > 0) { P.chT = 0; P.chId = 0; }   // 引导复活时挨打（未闪避 / 未格挡）→ 中断，进度清零
    dmg *= st.dmgTaken;
    if (P.shield > 0) {
      const a = Math.min(P.shield, dmg); P.shield -= a; dmg -= a;
      if (P.shield <= 0) this.emit([16, r1(P.x), r1(P.z), 3]);
    }
    if (dmg > 0.01) { P.hp -= dmg; this.emit([4, P.id, r1(P.x), r1(P.z), Math.max(1, Math.round(dmg))]); }
    if (src && !src.dead) {
      if (st.thorns > 0) { src.poiT = 4; src.poiD = Math.max(src.poiD, 3 * st.dotMul); this.hurt(src, dmg * st.thorns, P, 'poison', DOT); }
      if (st.frostArmor > 0 && !src.boss) src.frzT = Math.max(src.frzT, 1.2 + 0.3 * st.frostArmor);
    }
    if (st.purify > 0 && P.purifyT <= 0) {
      P.purifyT = 9 - st.purify;
      for (const b of this.bullets) if (Math.hypot(b.x - P.x, b.z - P.z) < 5) b.life = 0;   // 只标记，下一次弹幕循环统一清除（避免在遍历中增删）
      this.near(P.x, P.z, 4.5, (E) => this.hurt(E, 15 * st.purify * st.might, P, 'fire', { kb: 4 }));
      this.emit([2, r1(P.x), r1(P.z), 4.5, 1]);
    }
    if (P.hp <= 0) this.down(P);
    return true;
  }

  down(P) {
    P.hp = 0; P.chT = 0; P.chId = 0; P.dashT = 0;
    if (P.revLeft > 0) { P.revLeft--; P.hp = P.maxHp; P.inv = 2.5; this.emit([15, P.id, r1(P.x), r1(P.z)]); return; }
    P.alive = false; P.shield = 0;
    if (this.players.some((q) => q !== P && !q.gone && q.alive)) { P.dead = false; P.downT = REVIVE.bleed; this.emit([16, r1(P.x), r1(P.z), 4]); }   // 倒地：开始 30 秒流血倒计时，可被「复活队友」救起
    else { P.dead = true; P.downT = 0; this.over = true; this.emit([13, 5]); }   // 全员倒地 / 阵亡 → 游戏结束
  }

  /* ------------------------------------------------------------ 掉落与经验 */
  drop(x, z, v) {
    if (this.gems.length >= MAX_GEMS) { if (v > 0) { const g = this.gems[0]; if (g.v > 0) g.v += v; } return; }
    this.gems.push({ x: clamp(x, -ARENA + 1, ARENA - 1), z: clamp(z, -ARENA + 1, ARENA - 1), v, m: 0 });
  }

  collect(g, P) {
    if (g.v === -1) { this.heal(P, P.maxHp * 0.25); this.emit([9, r1(g.x), r1(g.z), 1]); }
    else if (g.v === -3) { this.gold++; this.addXp(3 * (1 + 0.2 * P.st.gold) * P.st.xpMul); this.emit([9, r1(g.x), r1(g.z), 2]); }
    else if (g.v === -2) { P.pending++; P.chestLuck = 1; this.heal(P, P.maxHp * 0.2); this.emit([10, r1(g.x), r1(g.z), P.id]); }
    else { this.addXp(g.v * P.st.xpMul); this.emit([9, r1(g.x), r1(g.z), 0]); }
  }

  addXp(v) {
    this.xp += v * this.diff.xp;
    while (this.xp >= this.need) {
      this.xp -= this.need; this.level++; this.need = xpNeed(this.level);
      for (const P of this.players) if (!P.gone && P.alive) { P.pending++; this.emit([6, P.id, r1(P.x), r1(P.z)]); }
    }
  }

  /* ------------------------------------------------------------ 升级三选一 */
  makeOffer(P) {
    const out = [], pool = [], st = P.st;
    const luck = st.luck + (P.chestLuck ? 1 : 0);
    for (const id in EVOS) {
      const e = EVOS[id], w = P.weapons.find((x) => x.id === e.weapon);
      if (w && !w.evo && w.lv >= 5 && (P.cards[e.need] || 0) >= 5) out.push(id);
    }
    const nPass = Object.keys(P.cards).filter((k) => CARD[k] && CARD[k].cat === 'passive').length;
    const nW = P.weapons.length;
    const solo = this.players.filter((q) => !q.gone).length < 2;   // 「复活队友」联机专属：单人不出
    for (const c of CARDS) {
      if (c.cat === 'evo') continue;
      if (c.id === 'f_revive' && solo) continue;
      let w = RARITY[c.rarity].w * (c.rarity === 'common' ? 1 : 1 + luck);
      if (c.weapon) {
        const ww = P.weapons.find((x) => x.id === c.weapon);
        if (ww) { if (ww.evo || ww.lv >= 5) continue; w *= 0.7; }
        else { if (nW >= 6) continue; w *= nW >= 4 ? 0.6 : 1; }
      } else if (c.up) {
        for (const ww of P.weapons) {
          if (c.up === 'lv') { if (ww.evo || ww.lv >= 5) continue; } else if (ww.mods[c.up] >= 3) continue;
          pool.push([c.id + '@' + ww.id, (w * (c.up === 'lv' ? 0.8 : 1)) / Math.sqrt(nW)]);
        }
        continue;
      } else {
        const lv = P.cards[c.id] || 0;
        if (lv >= c.max) continue;
        if (c.cat === 'passive' && !lv && nPass >= 8) continue;
        if (c.cat === 'curse') w *= 0.5;
        if (lv) w *= 1.25;
      }
      pool.push([c.id, w]);
    }
    while (out.length < 3 && pool.length) {
      let s = 0; for (const p of pool) s += p[1];
      let r = this.rnd() * s, i = 0;
      for (; i < pool.length - 1; i++) { r -= pool[i][1]; if (r <= 0) break; }
      const k = pool[i][0]; pool[i] = pool[pool.length - 1]; pool.pop();
      if (out.indexOf(k) < 0) out.push(k);
    }
    return out;
  }

  openOffer(P) {
    P.pending--; P.offer = this.makeOffer(P); P.choosing = true;
    P.offerT = P.isHost ? 20 : 15; P.mx = 0; P.mz = 0; P.dashT = 0;
    if (this.onOffer) this.onOffer(P);
  }
  pick(pid, i) {
    const P = this.pm.get(pid); if (!P || !P.choosing) return;
    const key = P.offer[i] || P.offer[0];
    P.choosing = false; P.offer = null; P.chestLuck = 0;
    if (key) this.give(P, key);
  }
  reroll(pid) {
    const P = this.pm.get(pid); if (!P || !P.choosing || P.rerolls <= 0) return;
    P.rerolls--; P.offer = this.makeOffer(P); P.offerT = Math.max(P.offerT, 8);
    if (this.onOffer) this.onOffer(P);
  }
  skip(pid) {
    const P = this.pm.get(pid); if (!P || !P.choosing) return;
    P.choosing = false; P.offer = null; P.chestLuck = 0;
    this.heal(P, P.maxHp * 0.15); this.addXp(P.st.xpMul > 0 ? this.need * 0.05 : 0);
  }

  /* ------------------------------------------------------------ 位移 */
  startDash(P, dx, dz, dmg, elem) {
    P.dashT = 0.17; P.dashDx = dx; P.dashDz = dz; P.dashDmg = dmg; P.dashElem = elem; P.fx = dx; P.fz = dz;
    P.dashTx = P.x; P.dashTz = P.z;                       // 雷影步电痕的起点
    P.inv = Math.max(P.inv, P.dashT + 0.1);               // 冲刺全程无敌（含收尾缓冲）
    this.emit([12, P.id, r1(P.x), r1(P.z), r1(P.x + dx * 7), r1(P.z + dz * 7)]);
  }
  dash(pid, kind) {
    const P = this.pm.get(pid); if (!P || !P.alive || P.choosing || P.gone) return;
    let dx = P.mx, dz = P.mz; const l = Math.hypot(dx, dz);
    if (l > 0.1) { dx /= l; dz /= l; } else { dx = P.fx; dz = P.fz; }
    const st = P.st;
    if (kind === 0 && P.cards.d_dash && P.dashCd <= 0) {
      const lv = P.cards.d_dash; P.dashCd = P.dashCdMax = Math.max(1.2, 4.5 - 0.4 * lv) * st.cd;
      this.startDash(P, dx, dz, 20 * lv * st.might, 'frost');
    } else if (kind === 1 && P.cards.d_blink && P.blinkCd <= 0) {
      const lv = P.cards.d_blink; P.blinkCd = P.blinkCdMax = Math.max(2, 7 - 0.6 * lv) * st.cd;
      P.x = clamp(P.x + dx * 7, -ARENA + 0.6, ARENA - 0.6); P.z = clamp(P.z + dz * 7, -ARENA + 0.6, ARENA - 0.6);
      P.inv = Math.max(P.inv, 0.4);
      this.emit([12, P.id, r1(P.x - dx * 7), r1(P.z - dz * 7), r1(P.x), r1(P.z)]);
      this.near(P.x, P.z, 3, (E) => this.hurt(E, 30 * lv * st.might, P, 'fire', { kb: 2.5 }));
      this.emit([2, r1(P.x), r1(P.z), 3, 1]);
    }
  }

  /* ------------------------------------------------------------ 投射物 / 区域 / 召唤 */
  shot(k, x, z, o) {
    if (this.shots.length >= MAX_SHOTS) return null;
    const a = o.a || 0, sp = o.sp || 0;
    const s = { k, x, z, x0: x, z0: z, a, sp, vx: Math.cos(a) * sp, vz: Math.sin(a) * sp, dmg: o.dmg, r: o.r || 0.5, aoe: o.aoe || 0, tg: o.tg || 0,
      life: o.life || 1, age: 0, by: o.by, pierce: o.pierce || 0, hit: null, out: o.out || 0, dist: o.dist || 0, st: 0, oa: 0, ot: 0, orbit: 0, y: 0 };
    if (s.pierce > 0) s.hit = new Set();
    this.shots.push(s); return s;
  }

  explode(s) {
    const r = s.aoe || 1.5, sum = s.k === 6;
    this.near(s.x, s.z, r, (O) => { if (s.hit && s.hit.has(O.id)) return; this.hurt(O, s.dmg, s.by, sum ? 'summon' : 'fire', { kb: 1.2, x: s.x, z: s.z, summon: sum }); });
    this.emit([2, r1(s.x), r1(s.z), r1(r), sum ? 5 : 1]);
  }

  stepShots(dt) {
    for (let i = this.shots.length - 1; i >= 0; i--) {
      const s = this.shots[i]; let done = false;
      s.age += dt; s.life -= dt;
      if (s.k === 1) {
        let T = this.em.get(s.tg);
        if (!T || T.dead) { T = this.nearest(s.x, s.z, 12); s.tg = T ? T.id : 0; }
        if (T && !T.dead) { let d = Math.atan2(T.z - s.z, T.x - s.x) - s.a; d = Math.atan2(Math.sin(d), Math.cos(d)); s.a += clamp(d, -7 * dt, 7 * dt); }
        s.vx = Math.cos(s.a) * s.sp; s.vz = Math.sin(s.a) * s.sp; s.x += s.vx * dt; s.z += s.vz * dt;
        this.near(s.x, s.z, 0.5, (E) => { if (done || (s.hit && s.hit.has(E.id))) return; this.explode(s); if (s.pierce > 0) { s.pierce--; s.hit.add(E.id); } else done = true; });
        if (s.life <= 0 && !done) { this.explode(s); done = true; }
      } else if (s.k === 2) {
        if (s.st === 0) {
          s.x += s.vx * dt; s.z += s.vz * dt;
          if (s.age >= s.out) { if (s.orbit > 0) { s.st = 1; s.oa = Math.atan2(s.z - s.by.z, s.x - s.by.x); } else { s.st = 2; s.hit.clear(); } }
        } else if (s.st === 1) {
          s.oa += 5.5 * dt; s.ot += dt;
          s.x = s.by.x + Math.cos(s.oa) * s.orbit; s.z = s.by.z + Math.sin(s.oa) * s.orbit;
          if (s.ot > 1.6) { s.st = 2; s.hit.clear(); }
        } else {
          const dx = s.by.x - s.x, dz = s.by.z - s.z, d = Math.hypot(dx, dz) || 1, sp = s.sp * 1.2;
          s.x += (dx / d) * sp * dt; s.z += (dz / d) * sp * dt;
          if (d < 1 || s.age > 7) done = true;
        }
        this.near(s.x, s.z, s.r, (E) => { if (s.hit.has(E.id)) return; s.hit.add(E.id); this.hurt(E, s.dmg, s.by, 'phys', { kb: 0.8, x: s.x, z: s.z }); });
      } else if (s.k === 4) {
        const t = Math.min(1, s.age / s.out);
        s.x = s.x0 + Math.cos(s.a) * s.dist * t; s.z = s.z0 + Math.sin(s.a) * s.dist * t; s.y = 24 * t * (1 - t);
        if (t > 0.15 && t < 0.92) this.near(s.x, s.z, s.r, (E) => { if (s.hit.has(E.id)) return; s.hit.add(E.id); this.hurt(E, s.dmg, s.by, 'phys', { kb: 1, x: s.x, z: s.z }); });
        if (t >= 1) {
          const r = s.r * 1.6 * (s.aoe || 1);
          this.near(s.x, s.z, r, (E) => { if (!s.hit.has(E.id)) this.hurt(E, s.dmg * 0.6, s.by, 'phys', { kb: 1.5, x: s.x, z: s.z }); });
          this.emit([2, r1(s.x), r1(s.z), r1(r), 0]); done = true;
        }
      } else {
        s.x += s.vx * dt; s.z += s.vz * dt;
        this.near(s.x, s.z, s.r, (E) => {
          if (done || (s.hit && s.hit.has(E.id))) return;
          if (s.k === 6) { this.explode(s); done = true; return; }
          this.hurt(E, s.dmg, s.by, s.k === 5 ? 'summon' : 'phys', { x: s.x, z: s.z, summon: s.k === 5, kb: 0.5 });
          if (s.pierce > 0) { s.pierce--; s.hit.add(E.id); } else done = true;
        });
      }
      if (done || s.life <= 0 || Math.abs(s.x) > ARENA + 4 || Math.abs(s.z) > ARENA + 4) { this.shots[i] = this.shots[this.shots.length - 1]; this.shots.pop(); }
    }
  }

  zone(k, x, z, o) {
    if (this.zones.length >= MAX_ZONES) this.zones.shift();
    const Z = { k, x, z, r: o.r || 0, R: o.R || 0, t: o.t, T: o.t, dmg: o.dmg || 0, dps: o.dps || 0, fol: o.fol || 0, by: o.by, dl: o.dl || 0, tk: 0, hit: k === 1 ? new Set() : null };
    this.zones.push(Z); return Z;
  }

  stepZones(dt) {
    for (let i = this.zones.length - 1; i >= 0; i--) {
      const Z = this.zones[i];
      if (Z.dl > 0) { Z.dl -= dt; continue; }
      if (Z.fol) { const P = this.pm.get(Z.fol); if (P && !P.gone) { Z.x = P.x; Z.z = P.z; } }
      if (Z.k === 1) {
        const a = Math.max(0, Z.r - 1.1); Z.r += (Z.R / Z.T) * dt;
        this.near(Z.x, Z.z, Z.r + 0.5, (E, dx, dz) => {
          if (Z.hit.has(E.id) || dx * dx + dz * dz < a * a) return;
          Z.hit.add(E.id); const st = Z.by.st;
          this.hurt(E, Z.dmg, Z.by, 'fire', { kb: 1 });
          E.burnT = 3; E.burnD = Math.max(E.burnD, Z.dmg * 0.25 * st.dotMul * st.elemMul.fire);
        });
        if (Z.r >= Z.R) Z.t = 0;
      } else {
        Z.tk -= dt;
        if (Z.tk <= 0) {
          Z.tk = 0.5;
          this.near(Z.x, Z.z, Z.r, (E) => { if (Z.k === 2) { E.poiT = 3; E.poiD = Math.max(E.poiD, Z.dps); } this.hurt(E, Z.dps * 0.5, Z.by, Z.k === 2 ? 'poison' : 'fire', DOT); });
        }
      }
      Z.t -= dt;
      if (Z.t <= 0) { this.zones[i] = this.zones[this.zones.length - 1]; this.zones.pop(); }
    }
  }

  /* ------------------------------------------------------------ 主循环 */
  step(dt) {
    if (this.over) return;
    const H = this.pm.get(this.hostId);
    if (H && H.choosing) { H.offerT -= dt; if (H.offerT <= 0) this.pick(H.id, 0); return; }   // 房主（或单人玩家）选卡：世界暂停，20 秒自动选第一张兜底
    if (this.paused) return;
    this.time += dt; this.tick++;
    for (const P of this.players) if (!P.gone && P.alive && !P.choosing && P.pending > 0) this.openOffer(P);
    this.director(dt);
    this.rebuild();
    this.stepPlayers(dt);
    this.stepEnemies(dt);
    this.stepShots(dt);
    this.stepBullets(dt);
    this.stepZones(dt);
    this.stepGems(dt);
    let j = 0;
    for (let i = 0; i < this.enemies.length; i++) { const E = this.enemies[i]; if (!E.dead) { this.em.set(E.id, E); this.enemies[j++] = E; } else this.em.delete(E.id); }
    this.enemies.length = j;
  }

  /* 复活队友：靠近倒地（流血中）的队友自动引导；引导中自己挨打或走出范围即中断重来，成功后进入冷却 */
  stepRevive(P, dt) {
    const lv = P.st.reviveMate || 0;
    if (!lv || P.revCd > 0) { P.chT = 0; P.chId = 0; return; }
    let T = P.chId ? this.pm.get(P.chId) : null;
    if (!T || T.alive || T.dead || T.gone) {
      T = null; P.chT = 0; P.chId = 0;
      for (const q of this.players) if (q !== P && !q.gone && !q.alive && !q.dead && Math.hypot(q.x - P.x, q.z - P.z) <= REVIVE.range) { T = q; break; }
      if (!T) return;
      P.chId = T.id;
    }
    if (Math.hypot(T.x - P.x, T.z - P.z) > REVIVE.range) { P.chT = 0; P.chId = 0; return; }   // 走远：中断
    P.chT += dt;
    if (P.chT >= REVIVE.channel(lv)) {
      T.alive = true; T.dead = false; T.downT = 0; T.hp = Math.max(1, Math.round(T.maxHp * REVIVE.hpPct(lv))); T.inv = REVIVE.inv;
      P.chT = 0; P.chId = 0; P.revCd = REVIVE.cooldown(lv);
      this.emit([15, T.id, r1(T.x), r1(T.z)]);
    }
  }

  stepPlayers(dt) {
    for (const P of this.players) {
      if (P.gone) continue;
      if (P.inv > 0) P.inv -= dt;
      if (P.dashCd > 0) P.dashCd -= dt;
      if (P.blinkCd > 0) P.blinkCd -= dt;
      if (P.purifyT > 0) P.purifyT -= dt;
      if (P.revCd > 0) P.revCd -= dt;
      if (!P.alive) {
        if (!P.dead) {   // 倒地：流血倒计时，归零即阵亡（只有「复活队友」能救起）
          P.downT -= dt;
          if (P.downT <= 0) { P.downT = 0; P.dead = true; this.emit([16, r1(P.x), r1(P.z), 5]); }
        }
        continue;
      }
      if (P.choosing) { P.chT = 0; P.chId = 0; P.offerT -= dt; if (P.offerT <= 0) this.pick(P.id, 0); continue; }
      this.stepRevive(P, dt);
      if (!P.isHost && this.time - P.lastIn > 0.6) { P.mx = 0; P.mz = 0; }
      const st = P.st;
      if (P.dashT > 0) {
        P.dashT -= dt; P.x += P.dashDx * 42 * dt; P.z += P.dashDz * 42 * dt;
        this.near(P.x, P.z, 1.5, (E) => {
          if (this.time < E.dsT) return; E.dsT = this.time + 0.3;
          this.hurt(E, P.dashDmg, P, P.dashElem, { kb: 2 });
          if (P.dashElem === 'frost' && !E.boss) E.frzT = Math.max(E.frzT, 1);
        });
        if (P.dashElem === 'lightning') {           // 雷影步：沿途留下电痕，对穿过的敌人再结算一次雷伤
          this.emit([1, r1(P.dashTx), r1(P.dashTz), r1(P.x), r1(P.z)]);
          P.dashTx = P.x; P.dashTz = P.z;
          this.near(P.x, P.z, 1.6, (E) => {
            if (this.time < (E.trT || 0)) return; E.trT = this.time + 0.5;   // 电痕独立结算：同一次冲刺对同一敌人只电一次
            this.hurt(E, P.dashDmg, P, 'lightning', { kb: 1 });
          });
        }
      } else {
        const l = Math.hypot(P.mx, P.mz);
        if (l > 0.05) { const k = 1 / Math.max(1, l); P.x += P.mx * k * st.speed * dt; P.z += P.mz * k * st.speed * dt; P.fx = P.mx / l; P.fz = P.mz / l; }
      }
      for (const o of DECOR) {
        const dx = P.x - o.x, dz = P.z - o.z, rr = o.r + 0.45, d2 = dx * dx + dz * dz;
        if (d2 < rr * rr && d2 > 1e-6) { const d = Math.sqrt(d2); P.x = o.x + (dx / d) * rr; P.z = o.z + (dz / d) * rr; }
      }
      P.x = clamp(P.x, -ARENA + 0.6, ARENA - 0.6); P.z = clamp(P.z, -ARENA + 0.6, ARENA - 0.6);
      if (st.regen > 0 && P.hp < P.maxHp) P.hp = Math.min(P.maxHp, P.hp + st.regen * dt);
      if (st.bleed > 0 && P.hp > 1) { P.bleedAcc += st.bleed * P.maxHp * dt; if (P.bleedAcc >= 1) { const b = Math.floor(P.bleedAcc); P.bleedAcc -= b; P.hp = Math.max(1, P.hp - b); } }
      if (st.shieldAmt > 0) { P.shieldT -= dt; if (P.shieldT <= 0) { P.shield = st.shieldAmt; P.shieldT = st.shieldCd; } }
      if (P.cards.d_shadow) {
        P.shadowT -= dt;
        if (P.shadowT <= 0) {
          const lv = P.cards.d_shadow, E = this.nearest(P.x, P.z, 9);
          let dx = P.mx, dz = P.mz; const l = Math.hypot(dx, dz);
          if (l > 0.1) { dx /= l; dz /= l; } else { dx = P.fx; dz = P.fz; }   // 有输入按输入方向，无输入按朝向
          if (E) {
            const ex = (E.x - P.x), ez = (E.z - P.z), d = Math.hypot(ex, ez) || 1, ahead = (ex * dx + ez * dz) / d;
            // 正前方近处有敌人（或已贴脸）：改为反向脱离，绝不冲进人堆
            if (d < 2.6 || (d < 5 && ahead > 0.55)) { dx = -ex / d; dz = -ez / d; }
            P.shadowT = P.shadowTMax = (6 - 0.5 * lv) * st.cd;
            this.startDash(P, dx, dz, 25 * lv * st.might, 'lightning');
          } else P.shadowT = 0.3;
        }
      }
      for (const w of P.weapons) { const s = weaponStats(w, st); w.cdMax = s.cd; w.cd = w.t > 0 ? w.t : 0; WTICK[w.id](this, P, w, s, dt); }
    }
  }

  stepEnemies(dt) {
    const tg = this.targets(), m = this.time / 60;
    for (const E of this.enemies) {
      if (E.dead) continue;
      E.age += dt;
      if (E.burnT > 0 || E.poiT > 0) {
        let d = 0;
        if (E.burnT > 0) { E.burnT -= dt; d += E.burnD * dt; if (E.burnT <= 0) E.burnD = 0; }
        if (E.poiT > 0) { E.poiT -= dt; d += E.poiD * dt; if (E.poiT <= 0) E.poiD = 0; }
        E.dotAcc += d; E.dotT -= dt;
        if (E.dotT <= 0) { E.dotT = 0.5; if (E.by && E.dotAcc > 0) this.hurt(E, E.dotAcc, E.by, E.poiT > 0 ? 'poison' : 'fire', DOT); E.dotAcc = 0; }
        if (E.dead) continue;
      }
      if (E.slowT > 0) E.slowT -= dt; else E.slowA = 0;
      if (E.frzT > 0) { E.frzT -= dt; continue; }
      if (E.stunT > 0) { E.stunT -= dt; continue; }
      if (!tg.length) continue;
      E.tgT -= dt;
      let T = E.tgT > 0 ? this.pm.get(E.tg) : null;
      if (!T || !T.alive || T.choosing || T.gone) { T = this.nearestPlayer(E); E.tg = T ? T.id : 0; E.tgT = 0.6 + this.rnd() * 0.4; }
      if (!T) continue;
      const dx = T.x - E.x, dz = T.z - E.z, dist = Math.hypot(dx, dz) || 0.001, d = ENEMIES[E.type];
      let sp = E.spd * (E.slowT > 0 ? 1 - Math.min(0.9, E.slowA) : 1), mvx = dx / dist, mvz = dz / dist, hold = false;
      if (E.boss) { if (this.bossAI(E, d, T, dist, dt, m)) continue; }
      else if (d.range) {
        if (dist < d.range * 0.6) { mvx = -mvx; mvz = -mvz; } else if (dist < d.range) sp = 0;
        E.shT -= dt;
        if (E.shT <= 0 && dist < d.range + 2 && E.age > 1) { E.shT = d.shootCd; this.bullet(E.x, E.z, Math.atan2(dz, dx), d.bs, d.bdmg * (1 + 0.12 * m), 0); }
      }
      let px = 0, pz = 0;
      this.near(E.x, E.z, E.r + 0.2, (O, ox, oz) => { if (O === E || O.boss) return; const dd = Math.hypot(ox, oz) || 0.01, ov = E.r + O.r - dd; if (ov > 0) { px -= (ox / dd) * ov; pz -= (oz / dd) * ov; } });
      const stop = E.r + 0.75;
      if (dist > stop || d.range || E.boss) { E.x += mvx * sp * dt; E.z += mvz * sp * dt; } else hold = true;
      E.x += px * 0.35; E.z += pz * 0.35;
      for (const o of DECOR) {
        const ox = E.x - o.x, oz = E.z - o.z, rr = o.r + E.r * 0.6, d2 = ox * ox + oz * oz;
        if (d2 < rr * rr && d2 > 1e-6) { const dd = Math.sqrt(d2); E.x = o.x + (ox / dd) * rr; E.z = o.z + (oz / dd) * rr; }
      }
      E.x = clamp(E.x, -ARENA, ARENA); E.z = clamp(E.z, -ARENA, ARENA);
      if (!hold && dist < stop && this.time >= E.atkT) { E.atkT = this.time + 0.9; this.hurtPlayer(T, E.dmg, E); }
    }
  }

  bossAI(E, d, T, dist, dt, m) {
    if (E.sk === 2) { E.skT -= dt; if (E.skT <= 0) { E.sk = 1; E.skT = 0.85; } return true; }
    if (E.sk === 1) {
      E.skT -= dt; E.x = clamp(E.x + E.sx * 16.5 * dt, -ARENA, ARENA); E.z = clamp(E.z + E.sz * 16.5 * dt, -ARENA, ARENA);
      if (dist < E.r + 0.9 && this.time >= E.atkT) { E.atkT = this.time + 0.6; this.hurtPlayer(T, E.dmg * 1.3, E); }
      if (E.skT <= 0) { E.sk = 0; E.skT = 3.5; }
      return true;
    }
    E.skT -= dt;
    if (E.skT > 0) return false;
    let k = d.skill === 'charge' ? 0 : d.skill === 'summon' ? 1 : d.skill === 'barrage' ? 2 : (E.n = (E.n + 1) % 3);
    E.skT = 3.5;
    if (k === 0) {
      E.sk = 2; E.skT = 0.9; E.sx = (T.x - E.x) / dist; E.sz = (T.z - E.z) / dist;
      this.emit([8, r1(E.x), r1(E.z), r1(E.x + E.sx * 14), r1(E.z + E.sz * 14), 0.9]);
    } else if (k === 1) {
      for (let i = 0; i < 6; i++) { const a = this.rnd() * TAU; this.spawn(i % 2 ? E_RUNNER : E_GRUNT, clamp(E.x + Math.cos(a) * 3.5, -ARENA + 1, ARENA - 1), clamp(E.z + Math.sin(a) * 3.5, -ARENA + 1, ARENA - 1), 0); }
      this.emit([2, r1(E.x), r1(E.z), 3.5, 4]);
    } else {
      const n = 14, off = E.n * 0.35 + this.time;
      for (let i = 0; i < n; i++) this.bullet(E.x, E.z, off + (i * TAU) / n, 6.5, 8 * (1 + 0.12 * m), 1);
    }
    return false;
  }

  bullet(x, z, a, sp, dmg, kind) {
    if (this.bullets.length >= MAX_BULLETS) return;
    this.bullets.push({ x, z, vx: Math.cos(a) * sp, vz: Math.sin(a) * sp, dmg: dmg * this.diff.dmg * (kind ? this.diff.elite : 1), r: kind ? 0.45 : 0.35, life: 4, kind });   // kind 1 = Boss 弹幕，另吃精英 / Boss 强度
  }

  stepBullets(dt) {
    const ps = this.targets();
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i]; b.x += b.vx * dt; b.z += b.vz * dt; b.life -= dt;
      let hit = b.life <= 0 || Math.abs(b.x) > ARENA + 2 || Math.abs(b.z) > ARENA + 2;
      for (let k = 0; k < ps.length && !hit; k++) {
        const P = ps[k], dx = P.x - b.x, dz = P.z - b.z, rr = 0.5 + b.r;
        if (dx * dx + dz * dz < rr * rr && this.hurtPlayer(P, b.dmg, null)) hit = true;
      }
      if (hit) { this.bullets[i] = this.bullets[this.bullets.length - 1]; this.bullets.pop(); }
    }
  }

  stepGems(dt) {
    const ps = this.targets();
    for (let i = this.gems.length - 1; i >= 0; i--) {
      const g = this.gems[i];
      let T = null, bd = 1e9;
      for (const P of ps) { const d = Math.hypot(P.x - g.x, P.z - g.z); if (d < bd) { bd = d; T = P; } }
      if (!T) continue;
      if (g.m || bd < T.st.magnet) {
        g.m = 1;
        if (bd < 0.9) { this.collect(g, T); this.gems[i] = this.gems[this.gems.length - 1]; this.gems.pop(); continue; }
        const s = Math.min(16 * dt, bd); g.x += ((T.x - g.x) / bd) * s; g.z += ((T.z - g.z) / bd) * s;
      }
    }
  }

  /* ------------------------------------------------------------ 输出：渲染帧 / 网络快照 / 构筑 */
  writeFrame(F) {
    F.ms = this.time * 1000; F.ps = this.paused ? 2 : this.players.length > 1 && this.pm.get(this.hostId) && this.pm.get(this.hostId).choosing ? 1 : 0;
    F.go = this.over ? (this.win ? 2 : 1) : 0; F.lv[0] = this.level; F.lv[1] = this.xp; F.lv[2] = this.need; F.kl = this.kills; F.gd = this.gold;
    F.bo = this.boss && !this.boss.dead ? [this.boss.id, Math.ceil(this.boss.hp), Math.ceil(this.boss.maxHp), this.boss.type] : null;
    let a = buf(F, 'P', this.players.length, 10), n = 0;
    for (const p of this.players) {
      if (p.gone) continue;
      a[n] = p.id; a[n + 1] = p.x; a[n + 2] = p.z; a[n + 3] = p.hp; a[n + 4] = p.maxHp; a[n + 5] = p.shield;
      a[n + 6] = pflags(p);
      a[n + 7] = Math.atan2(p.fz, p.fx); a[n + 8] = p.st.speed; a[n + 9] = p.char; n += 10;
    }
    F.nP = n / 10;
    a = buf(F, 'E', this.enemies.length, 6); n = 0;
    for (const E of this.enemies) {
      if (E.dead) continue;
      a[n] = E.id; a[n + 1] = E.type; a[n + 2] = E.x; a[n + 3] = E.z; a[n + 4] = E.hp;
      a[n + 5] = (E.elite ? 1 : 0) | (E.boss ? 2 : 0) | (E.frzT > 0 ? 4 : 0) | (E.slowT > 0 ? 8 : 0) | (E.burnT > 0 ? 16 : 0) | (E.poiT > 0 ? 32 : 0) | (E.stunT > 0 ? 64 : 0);
      n += 6;
    }
    F.nE = n / 6;
    a = buf(F, 'B', this.bullets.length, 5); n = 0;
    for (const b of this.bullets) { a[n] = b.x; a[n + 1] = b.z; a[n + 2] = b.vx; a[n + 3] = b.vz; a[n + 4] = b.kind; n += 5; }
    F.nB = n / 5;
    a = buf(F, 'G', this.gems.length, 3); n = 0;
    for (const g of this.gems) { a[n] = g.x; a[n + 1] = g.z; a[n + 2] = g.v; n += 3; }
    F.nG = n / 3;
    a = buf(F, 'J', this.shots.length, 6); n = 0;
    for (const s of this.shots) { a[n] = s.k; a[n + 1] = s.x; a[n + 2] = s.z; a[n + 3] = s.vx; a[n + 4] = s.vz; a[n + 5] = s.y; n += 6; }
    F.nJ = n / 6;
    a = buf(F, 'Z', this.zones.length, 5); n = 0;
    for (const Z of this.zones) { if (Z.dl > 0) continue; a[n] = Z.k; a[n + 1] = Z.x; a[n + 2] = Z.z; a[n + 3] = Z.k === 1 ? Z.r : Z.r; a[n + 4] = Z.k === 1 ? Math.max(0, 1 - Z.r / Z.R) : Math.max(0, Z.t / Z.T); n += 5; }
    F.nZ = n / 5;
    a = buf(F, 'U', this.summons.length, 6); n = 0;
    for (const u of this.summons) { a[n] = u.id; a[n + 1] = u.k; a[n + 2] = u.x; a[n + 3] = u.z; a[n + 4] = u.a; a[n + 5] = u.owner; n += 6; }
    F.nU = n / 6;
    F.F = this.fx; this.fx = [];
    return F;
  }

  snapshot() {
    const q = (v) => Math.round(v * 100) / 100;   // 快照坐标保留两位小数（1 厘米精度）
    const H = this.pm.get(this.hostId);
    const s = {
      t: 's', k: this.tick, ms: Math.round(this.time * 1000),
      ps: this.paused ? 2 : H && H.choosing && this.players.length > 1 ? 1 : 0,
      go: this.over ? (this.win ? 2 : 1) : 0, lv: [this.level, Math.round(this.xp), this.need], kl: this.kills, gd: this.gold,
    };
    s.P = []; for (const p of this.players) { if (p.gone) continue; s.P.push([p.id, q(p.x), q(p.z), Math.ceil(p.hp), p.maxHp, Math.ceil(p.shield), pflags(p), Math.round(Math.atan2(p.fz, p.fx) * 100), Math.round(p.st.speed * 10), p.char]); }
    s.E = []; for (const E of this.enemies) { if (E.dead) continue; s.E.push([E.id, E.type, q(E.x), q(E.z), Math.ceil(E.hp), eflags(E)]); }
    s.B = []; for (const b of this.bullets) s.B.push([q(b.x), q(b.z), q(b.vx), q(b.vz), b.kind]);
    s.G = []; for (const g of this.gems) s.G.push([q(g.x), q(g.z), g.v]);
    s.J = []; for (const j of this.shots) s.J.push([j.k, q(j.x), q(j.z), q(j.vx), q(j.vz), q(j.y)]);
    s.Z = []; for (const Z of this.zones) { if (Z.dl > 0) continue; s.Z.push([Z.k, q(Z.x), q(Z.z), q(Z.r), Math.round((Z.k === 1 ? Math.max(0, 1 - Z.r / Z.R) : Math.max(0, Z.t / Z.T)) * 100)]); }
    s.U = []; for (const u of this.summons) s.U.push([u.id, u.k, q(u.x), q(u.z), Math.round(u.a * 100), u.owner]);
    s.F = this.nfx; this.nfx = [];
    if (this.boss && !this.boss.dead) s.bo = [this.boss.id, Math.ceil(this.boss.hp), Math.ceil(this.boss.maxHp), this.boss.type];
    return s;
  }
}

/* 玩家状态位（主机帧与网络快照共用，客户端靠它显示倒地倒计时与引导进度）：
   bit0 存活 · bit1 选卡 · bit2 冲刺 · bit3 护盾 · bit4 无敌 · bit5 倒地流血（可救）· bit6 正在引导复活
   bit8–14 引导进度 0–99（%）· bit16–21 流血剩余秒数 0–63 —— 倒地状态与倒计时随 flags 一起发给客户端 */
export const PF_BLEED = 32, PF_CHANNEL = 64;
export const pfDownT = (f) => (f >> 16) & 63;
export const pfChan = (f) => (f >> 8) & 127;
function pflags(p) {
  let f = (p.alive ? 1 : 0) | (p.choosing ? 2 : 0) | (p.dashT > 0 ? 4 : 0) | (p.shield > 0 ? 8 : 0) | (p.inv > 0 ? 16 : 0);
  if (!p.alive && !p.dead) f |= PF_BLEED | (clamp(Math.ceil(p.downT), 0, 63) << 16);
  else if (p.chT > 0) f |= PF_CHANNEL | (clamp(Math.floor((p.chT / REVIVE.channel(p.st.reviveMate || 1)) * 100), 1, 99) << 8);
  return f;
}
function eflags(E) { return (E.elite ? 1 : 0) | (E.boss ? 2 : 0) | (E.frzT > 0 ? 4 : 0) | (E.slowT > 0 ? 8 : 0) | (E.burnT > 0 ? 16 : 0) | (E.poiT > 0 ? 32 : 0) | (E.stunT > 0 ? 64 : 0); }

/* 客户端把快照解码进帧缓冲（主机渲染与客户端渲染走同一条路径） */
export function decodeSnapshot(m, F) {
  F.ms = m.ms; F.ps = m.ps; F.go = m.go; F.lv[0] = m.lv[0]; F.lv[1] = m.lv[1]; F.lv[2] = m.lv[2]; F.kl = m.kl; F.gd = m.gd || 0; F.bo = m.bo || null;
  let a = buf(F, 'P', m.P.length, 10), n = 0;
  for (const p of m.P) { a[n] = p[0]; a[n + 1] = p[1]; a[n + 2] = p[2]; a[n + 3] = p[3]; a[n + 4] = p[4]; a[n + 5] = p[5]; a[n + 6] = p[6]; a[n + 7] = p[7] / 100; a[n + 8] = p[8] / 10; a[n + 9] = p[9]; n += 10; }
  F.nP = m.P.length;
  a = buf(F, 'E', m.E.length, 6); n = 0;
  for (const e of m.E) { a[n] = e[0]; a[n + 1] = e[1]; a[n + 2] = e[2]; a[n + 3] = e[3]; a[n + 4] = e[4]; a[n + 5] = e[5]; n += 6; }
  F.nE = m.E.length;
  a = buf(F, 'B', m.B.length, 5); n = 0;
  for (const b of m.B) { a[n] = b[0]; a[n + 1] = b[1]; a[n + 2] = b[2]; a[n + 3] = b[3]; a[n + 4] = b[4]; n += 5; }
  F.nB = m.B.length;
  a = buf(F, 'G', m.G.length, 3); n = 0;
  for (const g of m.G) { a[n] = g[0]; a[n + 1] = g[1]; a[n + 2] = g[2]; n += 3; }
  F.nG = m.G.length;
  a = buf(F, 'J', m.J.length, 6); n = 0;
  for (const j of m.J) { a[n] = j[0]; a[n + 1] = j[1]; a[n + 2] = j[2]; a[n + 3] = j[3]; a[n + 4] = j[4]; a[n + 5] = j[5]; n += 6; }
  F.nJ = m.J.length;
  a = buf(F, 'Z', m.Z.length, 5); n = 0;
  for (const z of m.Z) { a[n] = z[0]; a[n + 1] = z[1]; a[n + 2] = z[2]; a[n + 3] = z[3]; a[n + 4] = z[4] / 100; n += 5; }
  F.nZ = m.Z.length;
  a = buf(F, 'U', m.U.length, 6); n = 0;
  for (const u of m.U) { a[n] = u[0]; a[n + 1] = u[1]; a[n + 2] = u[2]; a[n + 3] = u[3]; a[n + 4] = u[4] / 100; a[n + 5] = u[5]; n += 6; }
  F.nU = m.U.length;
  F.F = m.F || [];
  return F;
}

/* ------------------------------------------------------------------ 武器行为 */
const WTICK = {
  sword(S, P, w, s) {
    const R = swordRadius(s), hr = 0.75 + 0.2 * s.area, ph = swordPhase(s, S.time), rings = s.ev ? 2 : 1;
    for (let r = 0; r < rings; r++) {
      const RR = R * (r ? 1.85 : 1), dir = r ? -0.7 : 1;
      for (let i = 0; i < s.n; i++) {
        const a = ph * dir + (i * TAU) / s.n, x = P.x + Math.cos(a) * RR, z = P.z + Math.sin(a) * RR;
        S.near(x, z, hr, (E) => { if (S.time >= E.swT) { E.swT = S.time + 0.45; S.hurt(E, s.dmg, P, 'phys', { kb: 1.5 }); } });
      }
    }
  },

  lightning(S, P, w, s, dt) {
    w.t -= dt; if (w.t > 0) return;
    let fired = 0;
    for (let c = 0; c < (s.ev ? 2 : 1); c++) {
      const set = new Set(), pts = [r1(P.x), r1(P.z)];
      let from = P, dmg = s.dmg, k = 0, cur = S.nearest(P.x, P.z, 12 * s.area, (E) => set.has(E));
      while (cur && k < s.n + 2) {
        k++; set.add(cur); pts.push(r1(cur.x), r1(cur.z));
        S.hurt(cur, dmg, P, 'lightning', { kb: 0.4 });
        if (s.ev && !cur.boss) cur.stunT = Math.max(cur.stunT, 0.6);
        from = cur; dmg *= 0.85;
        cur = S.nearest(from.x, from.z, 6 * s.area, (E) => set.has(E));
      }
      if (k) { S.emit([1, ...pts]); fired++; }
    }
    w.t = fired ? s.cd : 0.3;
  },

  nova(S, P, w, s, dt) {
    w.t -= dt; if (w.t > 0) return; w.t = s.cd;
    const R = 6.5 * s.area;
    S.zone(1, P.x, P.z, { r: 0.8, R, t: s.dur, dmg: s.dmg, fol: P.id, by: P });
    if (s.ev) {
      S.zone(1, P.x, P.z, { r: 0.8, R: R * 1.25, t: s.dur, dmg: s.dmg, fol: P.id, by: P, dl: 0.3 });
      S.zone(3, P.x, P.z, { r: 4 * s.area, t: 3, dps: s.dmg * 0.35, by: P });
    }
    S.emit([7, P.id, 2, r1(P.x), r1(P.z)]);
  },

  frost(S, P, w, s, dt) {
    w.t -= dt; if (w.t > 0) return; w.t = s.cd;
    const R = frostRadius(s), sl = (s.ev ? 0.5 : 0.35) * P.st.slowMul;
    S.near(P.x, P.z, R, (E) => { E.slowT = 1.2; E.slowA = Math.max(E.slowA, sl); S.hurt(E, s.dmg, P, 'frost', null); });
    if (s.ev) {
      w.n = (w.n + 1) % 12;
      if (w.n === 0) { S.near(P.x, P.z, R, (E) => { if (!E.boss) E.frzT = Math.max(E.frzT, 1.5); }); S.emit([11, r1(P.x), r1(P.z), r1(R)]); }
    }
  },

  missile(S, P, w, s, dt) {
    w.t -= dt; if (w.t > 0) return; w.t = s.cd;
    for (let i = 0; i < s.n; i++) {
      const E = S.randNear(P.x, P.z, 17);
      S.shot(1, P.x, P.z, { a: S.rnd() * TAU, sp: 13 * s.speed, dmg: s.dmg, aoe: 2.2 * s.area, tg: E ? E.id : 0, life: 3, by: P, pierce: s.pierce });
    }
    S.emit([7, P.id, 4, r1(P.x), r1(P.z)]);
  },

  laser(S, P, w, s, dt) {
    w.t -= dt; if (w.t > 0) return; w.t = 0.2;
    const L = laserLen(s), a0 = laserAngle(s, S.time), tmin = s.ev ? -L : -0.5;
    for (let b = 0; b < s.n; b++) {
      const a = a0 + (b * TAU) / s.n, dx = Math.cos(a), dz = Math.sin(a);
      S.near(P.x, P.z, L, (E, ox, oz) => {
        const t = ox * dx + oz * dz;
        if (t < tmin || t > L || Math.abs(ox * dz - oz * dx) > E.r + 0.45 || S.time < E.lzT) return;
        E.lzT = S.time + 0.3;
        S.hurt(E, s.dmg, P, 'lightning', { kb: 0.3 });
      });
    }
  },

  poison(S, P, w, s, dt) {
    w.t -= dt; if (w.t > 0) return; w.t = s.cd;
    if (s.ev) S.zone(2, P.x, P.z, { r: (3.4 + 0.5 * s.n) * s.area, t: s.dur + 1, dps: s.dmg, by: P, fol: P.id });
    else for (let i = 0; i < s.n; i++) {
      const E = S.randNear(P.x, P.z, 10);
      S.zone(2, E ? E.x : P.x + Math.cos(i * 2.4) * 3, E ? E.z : P.z + Math.sin(i * 2.4) * 3, { r: 2.6 * s.area, t: s.dur, dps: s.dmg, by: P });
    }
    S.emit([7, P.id, 6, r1(P.x), r1(P.z)]);
  },

  boomerang(S, P, w, s, dt) {
    w.t -= dt; if (w.t > 0) return; w.t = s.cd;
    const base = Math.atan2(P.fz, P.fx), n = s.n, out = 0.75 * s.dur, sp = 14 * s.speed;
    for (let i = 0; i < n; i++) S.shot(2, P.x, P.z, { a: base + (i - (n - 1) / 2) * 0.4, sp, dmg: s.dmg, r: (s.ev ? 1.7 : 0.85) * s.area, life: 9, by: P, pierce: 99, out, orbit: s.ev ? out * sp : 0 });
    S.emit([7, P.id, 7, r1(P.x), r1(P.z)]);
  },

  dagger(S, P, w, s, dt) {
    w.t -= dt; if (w.t > 0) return; w.t = s.cd;
    const base = Math.atan2(P.fz, P.fx), n = s.n;
    for (let d = 0; d < (s.ev ? 2 : 1); d++) for (let i = 0; i < n; i++) {
      S.shot(3, P.x, P.z, { a: base + d * Math.PI + (i - (n - 1) / 2) * 0.14, sp: 21 * s.speed, dmg: s.dmg, r: 0.45, life: 0.9 * s.dur, by: P, pierce: s.pierce });
    }
    S.emit([7, P.id, 8, r1(P.x), r1(P.z)]);
  },

  axe(S, P, w, s, dt) {
    w.t -= dt; if (w.t > 0) return; w.t = s.cd;
    const base = Math.atan2(P.fz, P.fx), n = s.n;
    for (let i = 0; i < n; i++) {
      const a = base + (i - (n - 1) / 2) * 0.6 + (S.rnd() - 0.5) * 0.3, dist = (6.5 + S.rnd() * 2.5) * s.area, out = 1.05 * Math.sqrt(s.dur);
      S.shot(4, P.x, P.z, { a, sp: dist / out, dmg: s.dmg, r: 1.1 * s.area, life: 9, by: P, pierce: 3, out, dist, aoe: s.ev ? 2 : 1 });
    }
    S.emit([7, P.id, 9, r1(P.x), r1(P.z)]);
  },

  ward(S, P, w, s, dt) {
    const n = s.n, R = wardRadius(s), a0 = wardAngle(s, S.time), hr = 0.95 * Math.sqrt(s.area);
    w.t -= dt;
    const tick = w.t <= 0; if (tick) w.t = 0.12;
    for (let i = 0; i < n; i++) {
      const a = a0 + (i * TAU) / n, x = P.x + Math.cos(a) * R, z = P.z + Math.sin(a) * R, rr = (hr + 0.4) * (hr + 0.4);
      for (let j = S.bullets.length - 1; j >= 0; j--) {
        const b = S.bullets[j], dx = b.x - x, dz = b.z - z;
        if (dx * dx + dz * dz < rr) { S.emit([5, r1(b.x), r1(b.z)]); S.bullets[j] = S.bullets[S.bullets.length - 1]; S.bullets.pop(); }
      }
      if (tick) S.near(x, z, hr, (E) => { if (S.time >= E.swT) { E.swT = S.time + 0.5; S.hurt(E, s.dmg, P, 'phys', { kb: 3, x, z }); } });
    }
  },

  drone(S, P, w, s, dt) {
    w.t -= dt; if (w.t > 0) return; w.t = s.cd;
    const a0 = droneAngle(S.time), n = s.n;
    for (let i = 0; i < n; i++) {
      const a = a0 + (i * TAU) / n, x = P.x + Math.cos(a) * 2.2, z = P.z + Math.sin(a) * 2.2;
      const E = S.nearest(x, z, 13 * s.area); if (!E) continue;
      const ta = Math.atan2(E.z - z, E.x - x);
      for (let k = 0; k < (s.ev ? 2 : 1); k++) S.shot(5, x, z, { a: ta + (s.ev ? (k ? 0.22 : -0.22) : 0), sp: 24, dmg: s.dmg, r: 0.35, life: 0.6 * s.dur, by: P, pierce: s.pierce });
    }
  },

  turret(S, P, w, s, dt) {
    w.t -= dt; if (w.t > 0) return; w.t = s.cd;
    const mine = S.summons.filter((u) => u.owner === P.id && u.k === 0);
    while (mine.length < s.n && S.summons.length < MAX_SUMMONS) {
      const a = S.rnd() * TAU, u = { id: S.uid++, k: 0, x: P.x + Math.cos(a) * 2.6, z: P.z + Math.sin(a) * 2.6, a: 0, owner: P.id, cd: 0 };
      S.summons.push(u); mine.push(u);
    }
    let fired = false;
    for (const u of mine) {
      if (Math.hypot(u.x - P.x, u.z - P.z) > 15) { const a = S.rnd() * TAU; u.x = P.x + Math.cos(a) * 2.6; u.z = P.z + Math.sin(a) * 2.6; }
      const E = S.nearest(u.x, u.z, 12 * s.area); if (!E) continue;
      u.a = Math.atan2(E.z - u.z, E.x - u.x);
      S.shot(6, u.x, u.z, { a: u.a, sp: 20, dmg: s.dmg, r: 0.4, life: 0.7, by: P, pierce: 0, aoe: (s.ev ? 2.2 : 1.3) * s.area });
      fired = true;
    }
    if (fired) S.emit([7, P.id, 11, r1(P.x), r1(P.z)]);
  },

  spirit(S, P, w, s, dt) {
    const mine = S.summons.filter((u) => u.owner === P.id && u.k === 1);
    while (mine.length < s.n && S.summons.length < MAX_SUMMONS) {
      const a = S.rnd() * TAU, u = { id: S.uid++, k: 1, x: P.x + Math.cos(a) * 2, z: P.z + Math.sin(a) * 2, a: 0, owner: P.id, cd: 0 };
      S.summons.push(u); mine.push(u);
    }
    for (const u of mine) {
      const E = S.nearest(u.x, u.z, 13);
      const tx = E ? E.x : P.x, tz = E ? E.z : P.z, stop = E ? E.r + 0.6 : 2.2;
      const dx = tx - u.x, dz = tz - u.z, d = Math.hypot(dx, dz) || 0.01;
      u.a = Math.atan2(dz, dx);
      if (d > stop) { const sp = (E ? 7.5 : 6) * s.speed; u.x += (dx / d) * sp * dt; u.z += (dz / d) * sp * dt; }
      if (E && d < E.r + 1.3 && S.time >= u.cd) {
        u.cd = S.time + s.cd;
        if (s.ev) S.near(E.x, E.z, 2.2 * s.area, (O) => S.hurt(O, s.dmg, P, 'summon', { kb: 1, summon: true, x: u.x, z: u.z }));
        else S.hurt(E, s.dmg, P, 'summon', { kb: 1.2, summon: true, x: u.x, z: u.z });
      }
    }
  },
};
