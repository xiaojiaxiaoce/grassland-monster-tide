// 随机道具 + 流派（角色定流派/分支/核心件进化）+ 宝箱来源 的无头自测。
//   node test/builds-test.mjs
import { CARDS, CHARS, BUILDS, buildProgress } from '../public/data.js';
import { Sim, newFrame, decodeSnapshot, PICKUPS, DROP_TABLE, REACTIONS } from '../public/sim.js';

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓ ' + msg); } else { fail++; console.log('  ✗ ' + msg); } };
const section = (t) => console.log('\n== ' + t + ' ==');

const mk = (seed = 4242, n = 1) => {
  const players = []; for (let i = 0; i < n; i++) players.push({ id: i + 1, name: 'bot' + (i + 1), char: i % CHARS.length });
  return new Sim({ players, hostId: 1, seed, view: { hw: 14, hd: 26 } });
};
const run = (sim, sec, each) => { for (let i = 0; i < Math.round(sec * 60) && !sim.over; i++) { if (each) each(i); sim.step(1 / 60); } };
const fxOf = (sim, k) => sim.fx.filter((a) => a[0] === k);
/* 往玩家脚下丢一个道具并推进一帧，让它被拾取 */
const grab = (sim, code) => { const P = sim.players[0]; sim.gems.push({ x: P.x + 0.2, z: P.z, v: code, m: 0, life: DROP_TABLE.life }); sim.fx.length = 0; sim.step(1 / 60); return P; };

section('接口对齐');
ok(PICKUPS.length === 7 && PICKUPS.map((p) => p.code).join() === '-1,-10,-11,-12,-13,-14,-2', 'PICKUPS 顺序与 code：' + PICKUPS.map((p) => p.id + p.code).join(' '));
ok(Array.isArray(REACTIONS) && REACTIONS.length === 45, 'REACTIONS 团队反应表 45 组（队友配合触发）');
ok(DROP_TABLE.life > 0 && DROP_TABLE.sceneEvery[1] > DROP_TABLE.sceneEvery[0], 'DROP_TABLE 有效');

section('道具掉落生成');
{
  const sim = mk(7); run(sim, 0.5);
  let picked = 0; const seen = new Set();
  for (let i = 0; i < 400; i++) { const c = sim.rollPickup(); if (c < 0) { picked++; seen.add(c); } }
  ok(picked === 400 && seen.size >= 6, 'rollPickup 按权重抽出多种道具（' + seen.size + ' 种）');
  const E = sim.spawn(0, 5, 5, 0); const before = sim.gems.length;
  let drops = 0;
  for (let i = 0; i < 400 && E; i++) { const g0 = sim.gems.length; sim.kill(E, sim.players[0]); drops += sim.gems.slice(g0).filter((g) => g.v < 0 && g.v !== -3).length; E.dead = false; }
  ok(drops > 0, '普通怪击杀可掉道具（400 次击杀掉 ' + drops + ' 个）');
  ok(sim.gems.length > before || drops > 0, '掉落进入 gems 通道');
  // 精英 / Boss 概率更高
  const el = mk(11); run(el, 0.3); let ed = 0;
  for (let i = 0; i < 100; i++) { const g0 = el.gems.length; const X = el.spawn(0, 4, 4, 1); el.kill(X, el.players[0]); ed += el.gems.slice(g0).filter((g) => g.v < 0 && g.v !== -3 && g.v !== -2).length; X.dead = false; }
  ok(ed > 10, '精英击杀掉落率明显更高（100 次掉 ' + ed + ' 个）');
  // 道具带 life，会过期
  const s2 = mk(3); run(s2, 0.2); s2.dropPickup(30, 30);
  const g = s2.gems.find((q) => q.life > 0);
  ok(!!g, '道具带 life=' + (g ? g.life : 0) + '；普通宝石 life=0');
  g.life = 0.05; run(s2, 0.3);
  ok(!s2.gems.includes(g), '道具到期后被移除');
  ok(s2.gems.filter((q) => q.v > 0).every((q) => q.life === 0), '普通宝石不过期');
}

section('道具不被磁铁吸 / 场景刷新');
{
  const sim = mk(21); run(sim, 0.3);
  const P = sim.players[0];
  sim.dropPickup(P.x + 3, P.z, -10);
  const g = sim.gems[sim.gems.length - 1], x0 = g.x, z0 = g.z;
  run(sim, 1.5);
  ok(Math.abs(g.x - x0) < 1e-6 && Math.abs(g.z - z0) < 1e-6 && sim.gems.includes(g), '道具原地不动（未被磁铁吸走）');
  ok(Math.hypot(g.x - P.x, g.z - P.z) > 1.5, '3 米外的道具不会被自动拾取');
  const s2 = mk(22); run(s2, 0.3); const P2 = s2.players[0];
  s2.sceneT = 0.01; const n0 = s2.gems.length; run(s2, 0.1);
  const it = s2.gems.find((q) => q.v < 0 && q.v !== -3);
  ok(s2.gems.length === n0 + 1 && !!it, '场景刷新生成一个道具');
  const d = it ? Math.hypot(it.x - P2.x, it.z - P2.z) : 0;
  ok(d >= 7.5 && d <= 17, '生成在玩家附近 8–16 米（实测 ' + d.toFixed(1) + '）');
  // 场上道具达到上限不再刷新
  for (let i = 0; i < DROP_TABLE.sceneCap + 2; i++) s2.dropPickup(40 + i, 40, -10);
  const n1 = s2.gems.length; s2.sceneT = 0.01; run(s2, 0.1);
  ok(s2.gems.length === n1, '场上道具达 sceneCap 时不再刷新');
}

section('7 种拾取生效');
{
  let sim = mk(31); run(sim, 0.2); let P = sim.players[0];
  P.hp = 10; grab(sim, -1);
  ok(Math.abs(P.hp - Math.min(P.maxHp, 10 + P.maxHp * 0.25)) < 1 || P.hp === P.maxHp, 'heal 回 25% 生命（' + P.hp.toFixed(1) + '/' + P.maxHp + '）');

  sim = mk(32); run(sim, 0.2); P = sim.players[0];
  for (let i = 0; i < 5; i++) sim.drop(20 + i, 20, 1);
  grab(sim, -10);
  ok(sim.gems.filter((g) => g.v > 0).every((g) => g.m === 1) && fxOf(sim, 17).length === 1, 'magnet 全场宝石 m=1 并 emit[17]');

  sim = mk(33); run(sim, 0.2); P = sim.players[0];
  const A = sim.spawn(0, P.x + 4, P.z, 0), B = sim.spawn(0, P.x + 30, P.z, 0), hpA = A.hp, hpB = B.hp;
  grab(sim, -11);
  ok(hpA - A.hp > 20 && B.hp === hpB, 'bomb 半径 18 内小怪大伤害、圈外无伤');
  const boss = sim.spawn(6, P.x + 5, P.z, 0); boss.boss = 1; const bh = boss.maxHp; grab(sim, -11);
  ok(bh - boss.hp <= bh * 0.08 + 1e-6, 'bomb 对 Boss 伤害不超过其最大生命 8%');

  sim = mk(34); run(sim, 0.2); P = sim.players[0];
  sim.need = 100000;                       // 避免升级暂停世界
  grab(sim, -12);
  ok(sim.xpBuffT > 29.9 && sim.xpBuffT <= 30, 'xp2 全队 xpBuffT=30（实测 ' + sim.xpBuffT.toFixed(2) + '）');
  const xp0 = sim.xp; sim.addXp(10);
  ok(Math.abs(sim.xp - xp0 - 20 * sim.diff.xp) < 1e-6, 'xp2 期间 addXp 翻倍');
  const F = newFrame(); sim.writeFrame(F); const sn = sim.snapshot(); decodeSnapshot(sn, newFrame());
  ok(F.lv[3] === 30 && sn.lv[3] === 30, 'frame.lv[3] 与 snapshot.lv[3] 同步 xpBuff');
  sim.xpBuffT = 1; run(sim, 1.2); ok(sim.xpBuffT <= 0, 'xpBuff 到期');

  sim = mk(35); run(sim, 0.2); P = sim.players[0];
  P.inv = 0; grab(sim, -13);
  ok(P.starT > 7 && P.inv >= 8, 'star P.starT=8 且 inv>=8');
  const x0 = P.x; sim.setInput(P.id, 1, 0); run(sim, 0.5);
  const fast = P.x - x0, spd = P.st.speed;
  const s3 = mk(35); run(s3, 0.2); const Q = s3.players[0]; const y0 = Q.x; s3.setInput(Q.id, 1, 0); run(s3, 0.5);
  ok(fast > (Q.x - y0) * 1.3, 'star 期间移速 ×1.35（' + (fast / (Q.x - y0)).toFixed(2) + 'x）');

  sim = mk(36); run(sim, 0.2); P = sim.players[0];
  grab(sim, -14);
  ok(P.speedT > 11, 'speed P.speedT=12');
  const z0 = P.x; sim.setInput(P.id, 1, 0); run(sim, 0.5);
  ok(P.x - z0 > spd * 0.5 * 1.3, 'speed 期间移速 ×1.35');

  sim = mk(37); run(sim, 0.2); P = sim.players[0];
  const gold0 = sim.gold, xp0b = sim.xp, lv0 = sim.level; P.hp = 10; grab(sim, -2);
  ok(P.pending === 1 && P.chestLuck === 1 && P.hp > 10, 'chest pending++ / chestLuck / 回血');
  ok(sim.gold > gold0 || sim.xp > xp0b || sim.level > lv0, 'chest 额外给金币或经验');

  // 拾取事件 codeIndex 按 PICKUPS 顺序 0-6
  const idxOk = PICKUPS.every((p, i) => { const s = mk(40 + i); run(s, 0.2); s.gems.push({ x: s.players[0].x, z: s.players[0].z, v: p.code, m: 0, life: 9 }); s.fx.length = 0; s.step(1 / 60); const f = fxOf(s, 17)[0]; return f ? f[3] === i && f[4] === 1 : p.id === 'heal' || p.id === 'chest'; });
  ok(idxOk, 'emit[17,x,z,codeIndex,pickerId] 的 codeIndex 与 PICKUPS 顺序一致');
}

section('跨元素反应已移除');
{
  const sim = mk(51); run(sim, 0.2); const P = sim.players[0];
  const E = sim.spawn(2, 5, 0, 0, 50); sim.rebuild(); sim.fx.length = 0;
  E.windT = 3; E.wetT = 3; E.poiT = 4; E.poiD = 10; E.slowT = 2;
  const hp = E.hp;
  sim.hurt(E, 5, P, 'fire', { kb: 0 }); sim.hurt(E, 5, P, 'lightning', { kb: 0 });
  ok(fxOf(sim, 18).length === 0 && sim.stats.reactions === 0, '风+火/水+雷/毒+火/减速+雷 均不触发反应（无 fx18）');
  ok(E.poiT === 4 && !(E.vulnT > 0), '毒不被引爆清掉、无超导易伤');
  ok(hp - E.hp < 30, '只有直伤（实测 ' + (hp - E.hp).toFixed(1) + '）');
}

section('snapshot / frame 携带道具与 xpBuff');
{
  const sim = mk(61); run(sim, 0.3);
  const P = sim.players[0];
  sim.dropPickup(P.x + 12, P.z, -11); sim.dropPickup(P.x - 12, P.z, -13);
  const sn = sim.snapshot();
  const codes = sn.G.map((g) => g[2]).filter((v) => v < 0);
  ok(codes.includes(-11) && codes.includes(-13), 'snapshot.G 含道具 code：' + codes.join());
  const F = newFrame(); sim.writeFrame(F);
  const fc = []; for (let i = 0; i < F.nG; i++) fc.push(F.G[i * 3 + 2]);
  ok(fc.includes(-11) && fc.includes(-13), 'frame.G 含道具 code');
  sim.xpBuffT = 12; const sn2 = sim.snapshot();
  ok(sn2.lv[3] === 12, 'snapshot.lv[3] = xpBuff 剩余秒数');
  ok(JSON.stringify(sn).length > 10, 'snapshot 可 JSON 序列化');
}

section('3 条流派配卡跑 20 秒');
for (const id of ['mage', 'storm', 'venom']) {
  const b = BUILDS.find((x) => x.id === id);
  const sim = mk(700 + id.length, 1);
  const P = sim.players[0];
  P.weapons = [];
  for (const k of [...b.core, ...b.links]) { if (k.startsWith('w_')) { for (let i = 0; i < 3; i++) sim.give(P, k); } else sim.give(P, k); }
  let err = '';
  try {
    run(sim, 20, (i) => {
      const P2 = sim.players[0];
      if (P2.choosing) { sim.pick(P2.id, 0); return; }
      if (i % 30 === 0) sim.setInput(P2.id, Math.cos(i / 40), Math.sin(i / 40));
    });
  } catch (e) { err = e.message; }
  const fin = (v) => typeof v === 'number' && v === v;
  ok(!err && sim.kills > 0 && fin(P.x) && fin(P.z) && fin(sim.xp), `流派 ${b.name}(${id})：击杀 ${sim.kills}、等级 ${sim.level}${err ? '、异常 ' + err : ''}`);
  if (typeof buildProgress === 'function') {
    const bp = buildProgress(P.cards, P.weapons).find((x) => x.id === id);
    ok(bp && bp.tier === b.core.length && bp.coreOwned === b.core.length && bp.branches.length === 3, `  buildProgress(${id}) 核心件 ${bp ? bp.coreOwned : '?'}/${b.core.length}、三分支齐`);
  } else console.log('  （跳过：data.js 未导出 buildProgress）');
}

console.log('\nPASS ' + pass + ' / FAIL ' + fail);
process.exit(fail ? 1 : 0);
