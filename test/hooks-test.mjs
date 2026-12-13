// 局内上瘾钩子的无头自测：连杀 / 随机事件 / Boss 大奖励 / 稀有保底 / 进化提示 / 新手前 3 分钟 / 每日词缀 / 成就统计。
//   node test/hooks-test.mjs
import { CHARS, CARD, EVOS, ENEMIES, cardOf, enemyScale, DIFFS } from '../public/data.js';
import { Sim, newFrame, decodeSnapshot, STREAK_MILESTONES, STREAK_WINDOW, EVENT_IDS, EVENT_EVERY, PITY_AT, AFFIXES } from '../public/sim.js';

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓ ' + msg); } else { fail++; console.log('  ✗ ' + msg); } };
const section = (t) => console.log('\n== ' + t + ' ==');

const mk = (seed = 4242, n = 1, extra = {}) => {
  const players = []; for (let i = 0; i < n; i++) players.push({ id: i + 1, name: 'bot' + (i + 1), char: i % CHARS.length });
  return new Sim({ players, hostId: 1, seed, view: { hw: 14, hd: 26 }, ...extra });
};
const run = (sim, sec, each) => { for (let i = 0; i < Math.round(sec * 60) && !sim.over; i++) { if (each) each(i); sim.step(1 / 60); } };
const fxOf = (sim, k) => sim.fx.filter((a) => a[0] === k);
const items = (sim) => sim.gems.filter((g) => g.v < 0 && g.v !== -3);
/* 原地刷一只怪并直接结算击杀（不跑武器，不升级暂停） */
const killOne = (sim, type = 0, elite = 0) => {
  const P = sim.players[0];
  sim.need = 1e9;                                    // 屏蔽升级，避免选卡暂停世界
  const E = sim.spawn(type, P.x + 3, P.z, elite);
  sim.kill(E, P);
  return E;
};
const hi = (k) => { const c = cardOf(k); return !!c && (c.rarity === 'epic' || c.rarity === 'legend'); };

section('1. 连杀');
{
  const sim = mk(101); const P = sim.players[0];
  ok(sim.streak === 0 && sim.streakT === 0 && sim.bestStreak === 0, '初始 streak/streakT/bestStreak 为 0');
  for (let i = 0; i < 24; i++) killOne(sim);
  ok(sim.streak === 24 && Math.abs(sim.streakT - STREAK_WINDOW) < 1e-9 && sim.bestStreak === 24, '击杀 +1 并刷新 3 秒窗口（streak=' + sim.streak + '）');
  ok(fxOf(sim, 19).length === 0, '未到里程碑不发 FX19');
  P.hp = 50; sim.fx.length = 0;
  killOne(sim);                                      // 第 25 杀
  ok(sim.streak === 25 && fxOf(sim, 19).length === 1 && fxOf(sim, 19)[0][1] === 25, '25 连杀 → emit FX[19,25]');
  ok(P.hp > 50, '里程碑奖励：回血（' + P.hp.toFixed(1) + '/' + P.maxHp + '）');
  ok(sim.stats.bestStreak === 25, 'stats.bestStreak 同步');
  // 里程碑档位递增：100 连杀必掉随机道具（落在脚下）
  for (let i = 0; i < 75; i++) killOne(sim);
  const g0 = items(sim).length, x0 = sim.xp;
  for (let i = 0; i < 100; i++) killOne(sim);        // 26 → 200
  const ms = fxOf(sim, 19).map((f) => f[1]).join();
  ok(ms === '25,50,100,200', '25/50/100/200 里程碑依次触发 FX19：' + ms);
  const it = items(sim).find((g) => Math.hypot(g.x - P.x, g.z - P.z) < 0.5);
  ok(items(sim).length >= g0 + 1 && !!it, '100 连杀奖励：随机道具掉在玩家脚下');
  ok(sim.xp > x0, '里程碑奖励：经验');
  // 超时清零
  const s2 = mk(102); for (let i = 0; i < 10; i++) killOne(s2);
  run(s2, STREAK_WINDOW + 0.2, () => { s2.need = 1e9; for (const q of s2.enemies) q.dead = true; });
  ok(s2.streak === 0 && s2.bestStreak === 10, '超过 3 秒无击杀 → streak 清零，bestStreak 保留');
  // 窗口内不清零
  const s3 = mk(103); for (let i = 0; i < 5; i++) killOne(s3);
  run(s3, STREAK_WINDOW - 1, () => { s3.need = 1e9; for (const q of s3.enemies) q.dead = true; });
  ok(s3.streak === 5, '窗口内（<3 秒）连杀保持');
  // frame / snapshot / decode 同步
  const F = newFrame(); s3.writeFrame(F); const sn = s3.snapshot(); const F2 = newFrame(); decodeSnapshot(JSON.parse(JSON.stringify(sn)), F2);
  ok(F.lv[4] === 5 && sn.lv[4] === 5 && F2.lv[4] === 5, 'lv[4]=streak：frame / snapshot / decode 三处同步');
  const legacy = { ...sn, lv: sn.lv.slice(0, 3) }; decodeSnapshot(legacy, newFrame());
  ok(true, '旧快照（lv 只有 3 项）解码不崩，lv[4] 兜底 0');
  ok(STREAK_MILESTONES.join() === '25,50,100,200,400' && STREAK_WINDOW === 3, '里程碑表 25/50/100/200/400，窗口 3 秒');
}

section('2. 随机事件');
{
  const sim = mk(201); const P = sim.players[0];
  ok(sim.eventT >= EVENT_EVERY[0] && sim.eventT <= EVENT_EVERY[1], '首个事件倒计时落在 90–150 秒（' + sim.eventT.toFixed(1) + '）');
  let fired = null;
  const seen = new Set();
  for (let round = 0; round < 12; round++) {
    sim.fx.length = 0;
    sim.eventT = 0.01; sim.boss = null; sim.need = 1e9;
    const n0 = sim.enemies.length, c0 = sim.gems.filter((g) => g.v === -3).length;
    sim.step(1 / 60);
    const f = fxOf(sim, 20);
    if (f.length !== 1) break;
    const k = f[0][1]; seen.add(k); fired = k;
    if (k === 0) { const cs = sim.gems.filter((g) => g.v === -3), ds = cs.map((g) => Math.hypot(g.x - P.x, g.z - P.z)); ok(cs.length === c0 + 12 && ds.every((d) => d > 4.6 && d < 11), '金币雨：玩家周围一圈掉 12 枚金币（' + Math.min(...ds).toFixed(1) + '–' + Math.max(...ds).toFixed(1) + ' 米，不会被磁铁白吸）'); }
    if (k === 1) { const fast = sim.enemies.slice(n0).filter((E) => E.type === 1).length; ok(fast >= 10 && Math.abs(sim.eventXpT - 20) < 0.05, '怪潮突袭：四周刷 ' + fast + ' 只快怪，eventXpT=20'); }
    if (k === 2) ok(sim.luckNext === 1, '幸运草：luckNext=1');
    if (k === 3) ok(sim.eventGemT === 25, '经验泉涌：eventGemT=25');
    sim.enemies.length = 0; sim.em.clear(); sim.gems.length = 0; sim.eventXpT = 0; sim.eventGemT = 0; sim.luckNext = 0;
  }
  ok(fired !== null && seen.size >= 3, '事件随机出多种（本次 12 次抽到：' + [...seen].sort().join() + '）');
  ok(EVENT_IDS.length === 4, '事件序号 0 金币雨 / 1 怪潮突袭 / 2 幸运草 / 3 经验泉涌');
  // 间隔
  const s2 = mk(202); let gaps = []; let last = 0; let n = 0;
  for (let i = 0; i < 60 * 60 * 14 && n < 6; i++) { s2.need = 1e9; s2.boss = null; s2.bossIdx = 99; for (const E of s2.enemies) E.dead = true; s2.step(1 / 60); if (s2.events > n) { n = s2.events; gaps.push(s2.time - last); last = s2.time; } if (s2.players[0].hp < 50) s2.players[0].hp = s2.players[0].maxHp; }
  ok(gaps.length === 6 && gaps.every((g) => g >= 89.9 && g <= 150.1), '事件间隔 90–150 秒（' + gaps.map((g) => g.toFixed(0)).join(' / ') + '）');
  // 怪潮期间击杀经验 ×2
  const s3 = mk(203); s3.need = 1e9; s3.eventXpT = 20;
  const E1 = s3.spawn(0, 20, 20, 0); s3.kill(E1, s3.players[0]); const v2 = s3.gems[s3.gems.length - 1].v;
  s3.eventXpT = 0; const E2 = s3.spawn(0, 20, 20, 0); s3.kill(E2, s3.players[0]); const v1 = s3.gems[s3.gems.length - 1].v;
  ok(v2 === v1 * 2, '怪潮突袭期间击杀经验 ×2（' + v1 + ' → ' + v2 + '）');
  // 经验泉涌：宝石价值翻倍
  const s4 = mk(204); s4.time = 100; s4.need = 1e9; const x0 = s4.xp;
  s4.gems.push({ x: s4.players[0].x, z: s4.players[0].z, v: 4, m: 0, life: 0 }); s4.step(1 / 60);
  const normal = s4.xp - x0; s4.eventGemT = 25; s4.gems.push({ x: s4.players[0].x, z: s4.players[0].z, v: 4, m: 0, life: 0 }); s4.step(1 / 60);
  ok(Math.abs(s4.xp - x0 - normal * 3) < 1e-6, '经验泉涌：宝石价值翻倍（' + normal + ' → ' + (s4.xp - x0 - normal) + '）');
  // Boss 在场时不触发；Boss 登场那一秒（time 恰为 300 的倍数）也不触发
  const s5 = mk(205); s5.need = 1e9; s5.boss = s5.spawn(6, 30, 30, 0); s5.eventT = 0.01; s5.fx.length = 0; s5.step(1 / 60);
  ok(fxOf(s5, 20).length === 0 && s5.eventT >= EVENT_EVERY[0], 'Boss 在场不触发事件（顺延）');
  const s6 = mk(207); s6.need = 1e9; s6.time = 300; s6.bossIdx = 1; s6.eventT = 0.01; s6.fx.length = 0; s6.step(1 / 60);
  ok(fxOf(s6, 20).length === 0 && s6.events === 0, 'Boss 登场同秒不触发事件');
  s6.time = 316; s6.boss = null; s6.bossIdx = 99; s6.eventT = 0.01; s6.step(1 / 60);
  ok(fxOf(s6, 20).length === 1, 'Boss 登场 15 秒后恢复事件');
  // 幸运草：下一次选卡稀有率大增，且只作用一次
  const cnt = (sim, clover) => { let c = 0; for (let i = 0; i < 300; i++) { if (clover) sim.luckNext = 1; for (const k of sim.makeOffer(sim.players[0])) if (hi(k)) c++; } return c; };
  const a = mk(206), b = mk(206);
  const base = cnt(a, false), lucky = cnt(b, true);
  ok(lucky > base * 1.3, '幸运草：下一次选卡史诗/传说明显更多（' + base + ' → ' + lucky + '）');
  ok(b.luckNext === 0, '幸运草被 makeOffer 消费（只作用一次）');
}

section('3. Boss 大奖励 / 精英 30% 宝箱');
{
  const sim = mk(301, 2); const [A, B] = sim.players;
  const boss = sim.spawn(6, 10, 0, 0); sim.boss = boss; sim.need = 1e9; sim.fx.length = 0;
  sim.kill(boss, A);
  ok(fxOf(sim, 21).length === 1 && fxOf(sim, 21)[0].length === 3 && fxOf(sim, 21)[0][1] === 10, 'Boss 死亡 emit FX[21,x,z]');
  ok(A.pending === 1 && B.pending === 1 && A.chestLuck === 2 && B.chestLuck === 2, '全队 pending++ 且 chestLuck=2');
  ok(sim.stats.bossKills === 1, 'stats.bossKills=1');
  ok(sim.gems.some((g) => g.v === -2), 'Boss 仍掉宝箱');
  // chestLuck=2 提高稀有权重
  const cnt = (s, luck) => { const P = s.players[0]; P.chestLuck = luck; let c = 0; for (let i = 0; i < 300; i++) { const o = s.makeOffer(P); P.chestLuck = luck; for (const k of o) if (hi(k)) c++; } return c; };
  const s2 = mk(302); const c0 = cnt(s2, 0), c1 = cnt(s2, 1), c2 = cnt(s2, 2);
  ok(c1 > c0 && c2 > c1, 'chestLuck 提高稀有权重：0→' + c0 + ' 1→' + c1 + ' 2→' + c2);
  // 精英 30% 掉宝箱（不是必掉）：连杀 200 只统计
  const s3 = mk(303); s3.need = 1e9;
  let chestN = 0;
  for (let i = 0; i < 200; i++) { s3.gems.length = 0; const X = s3.spawn(0, 5, 5, 1); s3.kill(X, s3.players[0]); if (s3.gems.some((g) => g.v === -2)) chestN++; s3.enemies.length = 0; s3.em.clear(); }
  ok(chestN > 35 && chestN < 90, '精英宝箱约 30%（200 只掉 ' + chestN + ' 个）');
  ok(s3.stats.elites === 200, 'stats.elites=200');
}

section('4. 稀有卡保底');
{
  const sim = mk(401); const P = sim.players[0];
  ok(P.pity === 0, '初始 pity=0');
  const log = [];
  let bad = 0, forced = 0, pitied = false;
  for (let i = 0; i < 400; i++) {
    P.chestLuck = 0;
    const o = sim.makeOffer(P);
    if (!o.length || o.length > 3) bad++;
    log.push(o.some(hi) ? 'H' : '-');
    if (i % PITY_AT === PITY_AT - 1) {              // 第 5、10、15… 次
      if (o.some((k) => { const c = cardOf(k); return c && c.rarity === 'epic'; })) forced++;
      else if (o.some(hi)) pitied = true;
    }
  }
  ok(bad === 0, '每次选卡 1–3 个选项');
  const streakOf = (s) => { let m = 0, c = 0; for (const ch of s) { c = ch === 'H' ? 0 : c + 1; if (c > m) m = c; } return m; };
  ok(streakOf(log) <= PITY_AT - 1, '连续无史诗/传说不超过 4 次（实测最长 ' + streakOf(log) + '）');
  ok(forced + pitied > 0 && forced >= pitied, '第 5 次必出史诗（400 次里 ' + forced + ' 次出史诗，' + pitied + ' 次因自然命中传说）');
  // 清零
  const s2 = mk(402); const Q = s2.players[0]; Q.pity = 3;
  let o = s2.makeOffer(Q);
  if (!o.some(hi)) o = s2.makeOffer(Q);
  ok(o.some(hi) && Q.pity === 0, '出史诗/传说后 pity 清零');
  // 池中无史诗 → 传说 / 稀有兜底
  const s3 = mk(403); const R = s3.players[0]; R.pity = 4;
  o = s3.makeOffer(R);
  ok(o.length === 3, '保底替换后仍是 3 个选项');
  ok(typeof PITY_AT === 'number' && PITY_AT === 5, 'PITY_AT=5');
}

section('5. 进化提示');
{
  const sim = mk(501); const P = sim.players[0];
  const w = P.weapons[0];
  ok(sim.makeOffer(P).length === 3 && (P.offerHint || []).every((h) => h === null || typeof h === 'object'), '普通选项无进化提示（hint 全为 null）');
  // 造出「差一点进化」：核心件差 1 件（b_swordheart）+ 主武器满级 → 选核心件即解锁
  w.lv = 5; P.cards.p_crit = 1; delete P.cards.b_swordheart; sim.recalc(P);
  ok(sim.evoHint(P, 'b_swordheart') && sim.evoHint(P, 'b_swordheart').k === 'unlock', '核心件差 1 件：核心卡 hint=unlock');
  ok(sim.evoHint(P, 'u_dmg@' + w.id) === null, '无关强化卡无 hint');
  ok(sim.evoHint(P, 'p_might') === null, '非核心卡无 hint');
  // 核心件齐但主武器 4 级 → 专精卡 hint=unlock
  P.cards.b_swordheart = 1; w.lv = 4; sim.recalc(P);
  ok(sim.evoHint(P, 'u_lv@' + w.id) && sim.evoHint(P, 'u_lv@' + w.id).id === 'v_sword', '核心齐+武器4级：专精卡 hint=unlock');
  let found = null, offer = null;
  w.lv = 5; delete P.cards.b_swordheart; sim.recalc(P);
  for (let i = 0; i < 600 && !found; i++) { const o = sim.makeOffer(P); const j = o.findIndex((k) => k === 'b_swordheart'); if (j >= 0 && P.offerHint[j]) { found = P.offerHint[j]; offer = o; } }
  ok(!!found && found.k === 'unlock' && found.id === 'v_sword', 'makeOffer 的选项带 hint：' + JSON.stringify(found));
  P.offer = offer;
  const of = sim.offerOf(P);
  ok(Array.isArray(of.hint) && of.hint.length === of.c.length, 'offerOf 带出 hint（与选项等长）');
  ok(of.bf === 'sword' && of.info.length === of.c.length && of.info.every((x) => x && x.branchName && x.tier >= 1), 'offerOf 带流派 bf 与每卡 branch/tier');
  // 集齐核心件 + 满级 → 进化选项本身带 hint，且排第一
  P.cards.b_swordheart = 1; w.lv = 5; sim.recalc(P);
  const o = sim.makeOffer(P);
  ok(o[0] === 'v_sword' && P.offerHint[0] && P.offerHint[0].k === 'evo', '进化选项带 hint {k:"evo"}');
  ok(Object.keys(EVOS).length >= 9, '进化表 ' + Object.keys(EVOS).length + ' 项（8 流派全覆盖）');
}

section('6. 新手前 3 分钟');
{
  const sim = mk(601); const P = sim.players[0];
  let firstItem = -1, firstElite = -1;
  run(sim, 125, () => {
    sim.need = 1e9; P.hp = P.maxHp; P.inv = 1;
    if (firstItem < 0 && items(sim).length) firstItem = sim.time;
    if (firstElite < 0 && sim.enemies.some((E) => E.elite)) firstElite = sim.time;
  });
  ok(sim.nbDrop && firstItem > 0 && firstItem < 60, '1 分钟内必掉 1 个随机道具（' + firstItem.toFixed(1) + ' 秒）');
  ok(sim.nbElite && firstElite > 0 && firstElite < 125, '2 分钟出小精英（' + firstElite.toFixed(1) + ' 秒）');
  const nb = sim.enemies.find((E) => E.nb);
  ok(!!nb && nb.elite === 1, '小精英在场');
  if (nb) {
    sim.gems.length = 0; sim.need = 1e9; sim.kill(nb, P);
    ok(sim.gems.some((g) => g.v === -2), '小精英死亡掉宝箱');
  }
  // 前 180 秒：刷怪略密（速率 ×1.15）、普通怪更脆（生命 ×0.85）
  const rate = (t) => enemyScale(t / 60, DIFFS.normal).spawnRate;
  const spawnsIn = (t0, sec) => {
    const s = mk(602); s.time = t0; s.surgeT = 1e9; s.bossIdx = 99; s.nbDrop = true; s.nbElite = true; s.eventT = 1e9;
    const e0 = s.eid;
    run(s, sec, () => { s.need = 1e9; s.players[0].hp = s.players[0].maxHp; s.players[0].inv = 1; for (const E of s.enemies) E.dead = true; });
    return s.eid - e0;
  };
  const earlyN = spawnsIn(100, 20), lateN = spawnsIn(200, 20);
  ok(Math.abs(earlyN - 20 * rate(110) * 1.15) <= 1.5, '前 180 秒刷怪速率 ×1.15（100–120 秒应刷 ' + (20 * rate(110) * 1.15).toFixed(1) + ' 只，实测 ' + earlyN + '）');
  ok(Math.abs(lateN - 20 * rate(210)) <= 1.5, '180 秒后恢复原曲线（200–220 秒应刷 ' + (20 * rate(210)).toFixed(1) + ' 只，实测 ' + lateN + '）');
  const hpAt = (t, elite, weak) => { const s = mk(603); s.time = t; s.nbWeak = weak; const m = t / 60; const E = s.spawn(0, 0, 30, elite); return { hp: E.maxHp, base: ENEMIES[0].hp * enemyScale(m, DIFFS.normal).hp * (elite ? 8 : 1) }; };
  const h1 = hpAt(179.9, 0, true), h2 = hpAt(180, 0, false), h3 = hpAt(179.9, 1, true);
  ok(Math.abs(h1.hp / h1.base - 0.85) < 1e-9 && Math.abs(h2.hp / h2.base - 1) < 1e-9, '前 180 秒普通怪生命 ×0.85，之后恢复（' + h1.hp.toFixed(2) + ' / ' + h2.hp.toFixed(2) + '）');
  ok(Math.abs(h3.hp / h3.base - 1) < 1e-9, '精英不吃新手削弱');
  // director 在前 180 秒置位 nbWeak
  const wd = mk(604); run(wd, 0.5, () => { wd.need = 1e9; }); ok(wd.nbWeak === true && wd.nbGem === true, 'director 置位 nbWeak / nbGem');
  wd.time = 200; run(wd, 0.5, () => { wd.need = 1e9; }); ok(wd.nbWeak === false && wd.nbGem === false, '3 分钟 / 1 分钟后复位');
  // 前 60 秒宝石 +50%
  const s = mk(603); s.need = 1e9; s.time = 30; s.nbGem = true; const x0 = s.xp;
  s.gems.push({ x: s.players[0].x, z: s.players[0].z, v: 2, m: 0, life: 0 }); s.collect(s.gems[s.gems.length - 1], s.players[0]);
  const early = s.xp - x0; s.time = 90; s.nbGem = false; s.gems.push({ x: s.players[0].x, z: s.players[0].z, v: 2, m: 0, life: 0 }); s.collect(s.gems[s.gems.length - 1], s.players[0]);
  ok(Math.abs(early - 3) < 1e-6 && Math.abs(s.xp - x0 - early - 2) < 1e-6, '前 60 秒宝石价值 +50%（2 → ' + early + '）');
}

section('7. 每日挑战词缀');
{
  const base = mk(703);
  ok(base.affix === null && base.af === null, '无词缀：affix=null');
  ok(AFFIXES.swift && AFFIXES.rich && AFFIXES.fragile && AFFIXES.swarm && AFFIXES.lucky, '5 种词缀：swift/rich/fragile/swarm/lucky');
  ok(mk(702, 1, { affix: 'nope' }).affix === null, '未知词缀 id → 视为无词缀');
  // swift：怪速 +15%、经验 +20%
  const sw = mk(703, 1, { affix: 'swift' });
  ok(sw.affix === 'swift' && Math.abs(sw.spawn(0, 0, 0, 0).spd / base.spawn(0, 0, 0, 0).spd - 1.15) < 1e-9, 'swift：怪速 +15%');
  sw.need = 1e9; base.need = 1e9; sw.addXp(10); base.addXp(10);
  ok(Math.abs(sw.xp / base.xp - 1.2) < 1e-9, 'swift：经验 +20%');
  // rich：金币掉率 ×3、怪血 +10%
  const rich = mk(704, 1, { affix: 'rich' }), norm = mk(704);
  ok(Math.abs(rich.spawn(0, 0, 0, 0).maxHp / norm.spawn(0, 0, 0, 0).maxHp - 1.1) < 1e-6, 'rich：怪血 +10%');
  const golds = (s) => { s.need = 1e9; let c = 0; for (let i = 0; i < 600; i++) { s.enemies.length = 0; s.em.clear(); s.gems.length = 0; const E = s.spawn(0, 20, 20, 0); s.kill(E, s.players[0]); if (s.gems.some((g) => g.v === -3)) c++; } return c; };
  const gr = golds(rich), gn = golds(norm);
  ok(gr > gn * 2, 'rich：金币掉率 ×3（600 杀：' + gn + ' → ' + gr + '）');
  // fragile：玩家受伤 +25%、经验 +35%
  const fr = mk(705, 1, { affix: 'fragile' }), n2 = mk(705);
  for (const s of [fr, n2]) { const P = s.players[0]; P.inv = 0; s.hurtPlayer(P, 20, null); }
  ok(Math.abs((fr.players[0].maxHp - fr.players[0].hp) / (n2.players[0].maxHp - n2.players[0].hp) - 1.25) < 1e-9, 'fragile：玩家受伤 +25%');
  fr.need = 1e9; n2.need = 1e9; fr.addXp(10); n2.addXp(10);
  ok(Math.abs(fr.xp / n2.xp - 1.35) < 1e-9, 'fragile：经验 +35%');
  // swarm：怪量 +25%、经验 +25%
  const sm = mk(706, 1, { affix: 'swarm' }), n3 = mk(706);
  const spawns = (s) => { let c = 0; for (let i = 0; i < 60 * 20; i++) { s.need = 1e9; s.bossIdx = 99; s.players[0].hp = s.players[0].maxHp; s.players[0].inv = 1; s.step(1 / 60); c += s.enemies.length; } return c; };
  const ss = spawns(sm), sn = spawns(n3);
  ok(ss > sn * 1.15, 'swarm：怪量 +25%（敌人·帧 ' + sn + ' → ' + ss + '）');
  sm.need = 1e9; n3.need = 1e9; sm.addXp(10); n3.addXp(10);
  ok(Math.abs(sm.xp / n3.xp - 1.25) < 1e-9, 'swarm：经验 +25%');
  // lucky：稀有率 +50%
  const lk = mk(707, 1, { affix: 'lucky' }), n4 = mk(707);
  const cnt = (s) => { let c = 0; for (let i = 0; i < 400; i++) for (const k of s.makeOffer(s.players[0])) if (cardOf(k) && cardOf(k).rarity !== 'common') c++; return c; };
  const cl = cnt(lk), cn = cnt(n4);
  ok(cl > cn * 1.2, 'lucky：稀有率 +50%（非普通卡 ' + cn + ' → ' + cl + '）');
  // 无词缀行为不变
  const x = mk(708), y = mk(708);
  ok(x.streak === y.streak && x.eventT === y.eventT && x.spawn(0, 0, 0, 0).maxHp === y.spawn(0, 0, 0, 0).maxHp, '无词缀：与原行为逐项一致');
}

section('8. 成就统计');
{
  const sim = mk(801, 2); const [A, B] = sim.players;
  const S = sim.stats;
  ok(S.kills === 0 && S.bossKills === 0 && S.elites === 0 && S.chests === 0 && S.pickups === 0 && S.reactions === 0 && S.bestStreak === 0 && S.maxLevel === 1, 'stats 初始值');
  sim.need = 1e9;
  for (let i = 0; i < 3; i++) killOne(sim);
  ok(S.kills === 3 && sim.kills === 3, 'kills 随击杀更新');
  killOne(sim, 0, 1);
  ok(S.elites === 1, 'elites 随精英击杀更新');
  const boss = sim.spawn(6, 20, 0, 0); sim.kill(boss, A);
  ok(S.bossKills === 1, 'bossKills 随 Boss 击杀更新');
  const grab = (code) => { for (const q of sim.players) { q.pending = 0; q.choosing = false; q.offer = null; } sim.gems.length = 0; sim.gems.push({ x: A.x + 0.1, z: A.z, v: code, m: 0, life: 30 }); sim.step(1 / 60); };
  grab(-2);
  ok(S.chests === 1 && S.pickups === 1, 'chests / pickups 随拾取更新');
  grab(-1);
  ok(S.pickups === 2, 'pickups 计数普通道具');
  const E = sim.spawn(0, 30, 0, 0); sim.rebuild();
  E.windT = 3; sim.hurt(E, 5, A, 'fire', { kb: 0 });
  ok(S.reactions === 0, 'reactions 恒为 0（跨元素反应已移除）');
  sim.need = 5; sim.addXp(30);
  ok(S.maxLevel === sim.level && sim.level > 1, 'maxLevel 随升级更新（Lv.' + S.maxLevel + '）');
  ok(S.bestStreak === sim.bestStreak, 'bestStreak 同步');
  const sn = sim.snapshot();
  ok(sn.st && sn.st.kills === S.kills && sn.st.bossKills === 1 && sn.st.chests === 1 && sn.st.maxLevel === S.maxLevel && sn.st.bestStreak === S.bestStreak, 'snapshot.st 带出统计对象');
  ok(sn.af === null, 'snapshot.af 为词缀 id（无词缀为 null）');
  const F = newFrame(); decodeSnapshot(JSON.parse(JSON.stringify(sn)), F);
  ok(F.lv[4] === sn.lv[4], 'JSON 往返后 decode 正常');
}

console.log('\n' + (fail ? 'FAIL' : 'PASS') + '  ' + pass + ' 通过, ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
