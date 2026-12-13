// 每 10 级进化 + 队友配合元素反应单测：node test/evo-reaction-test.mjs
import { Sim, newFrame, decodeSnapshot, pfEvoTier, pfEvoPath } from '../public/sim.js';
import { EVOLUTIONS, REACTIONS, reactionOf, computeStats, CHARS, evolutionOf } from '../public/data.js';
import { slimSnapshot, newSlimState, unslimSnapshot, newUnslimState } from '../public/netcode.js';
let pass = 0, fail = 0;
const ok = (n, c, extra) => { console.log((c ? '  ✓ ' : '  ✗ ') + n + (extra !== undefined ? '  [' + extra + ']' : '')); c ? pass++ : fail++; };
const xpTo = (sim, lv) => { while (sim.level < lv) sim.addXp(sim.need - sim.xp + 0.01); };

// ---- 进化树完整性
ok('8 职业各 3 个进化方向', Object.keys(EVOLUTIONS).length === 8 && Object.values(EVOLUTIONS).every((e) => e.dirs.length === 3 && e.dirs.every((d) => d.name && d.desc && d.mods)));
ok('法师方向为爆炎/熔火/炎龙', evolutionOf(1).dirs.map((d) => d.name).join('/') === '爆炎法师/熔火咏者/炎龙术士', evolutionOf(1).dirs.map((d) => d.name).join('/'));
ok('反应表 45 组全覆盖（10 元素两两组合）', REACTIONS.length === 45);
for (const [a, b, n] of [['poison','lightning','麻毒'],['fire','wind','扩散燃烧'],['frost','lightning','超导破防'],['fire','frost','融化爆发'],['holy','shadow','湮灭'],['lightning','water','感电'],['tech','lightning','过载'],['holy','fire','净化燃'],['shadow','poison','蚀骨']])
  ok(`反应 ${a}+${b}=${n}`, reactionOf(a, b) && reactionOf(a, b).name === n && reactionOf(b, a).name === n);

// ---- 进化触发/选择/属性（单人）
{
  const sim = new Sim({ seed: 11, hostId: 1, players: [{ id: 1, name: 'A', char: 1 }] });
  const P = sim.players[0];
  xpTo(sim, 9); sim.step(1 / 60);
  ok('9 级不触发进化', P.pendingEvo === 0 && P.offerKind === 'card');
  // 清掉普通选卡队列到 10 级
  P.pending = 0; P.choosing = false;
  xpTo(sim, 10);
  ok('10 级触发进化待选', P.pendingEvo === 1, 'pendingEvo=' + P.pendingEvo);
  sim.step(1 / 60);
  ok('进化选择先于普通选卡打开', P.choosing && P.offerKind === 'evo' && P.offer.length === 3);
  const offer = sim.offerOf(P);
  ok('进化 offer 带三方向名称/数值', offer.kind === 'evo' && offer.evo.tier === 1 && offer.evo.opts.length === 3 && offer.evo.opts[0].name === '爆炎法师');
  const might0 = P.st.might, maxHp0 = P.maxHp;
  sim.reroll(1); ok('进化不可刷新', P.choosing && P.offerKind === 'evo');
  sim.pick(1, 0);
  ok('选爆炎后一阶形态字段', P.evoTier === 1 && P.evoPath === 0 && P.evoCounts[0] === 1 && !P.choosing);
  ok('一阶属性强化（伤害/生命/火系）', P.st.might > might0 && P.maxHp > maxHp0 && P.st.elemMul.fire > 1.1, `might ${might0.toFixed(2)}->${P.st.might.toFixed(2)} hp ${maxHp0}->${P.maxHp} fire=${P.st.elemMul.fire.toFixed(2)}`);
  ok('build 通道带进化阶+方向+层数', JSON.stringify(sim.buildOf(P).e) === '[1,0,1,0,0]', JSON.stringify(sim.buildOf(P).e));
  // flags 同步字段（快照/小包/主机帧）
  const snap = sim.snapshot(); const rec = snap.P.find((p) => p[0] === 1);
  ok('快照 flags 带进化阶+方向', pfEvoTier(rec[6]) === 1 && pfEvoPath(rec[6]) === 0, 'flags=' + rec[6]);
  const slim = slimSnapshot(snap, newSlimState()); const full = unslimSnapshot(slim, newUnslimState());
  const F = decodeSnapshot(full, newFrame());
  ok('瘦身快照还原后 flags 进化字段不丢', pfEvoTier(F.P[6]) === 1 && pfEvoPath(F.P[6]) === 0);
  { // 主机帧 Float32 缓冲：flags 必须 <2^24 且存活位不被舍入（回归：bit24-25 编码曾吃掉存活位、模型躺平）
    const sim3 = new Sim({ seed: 13, hostId: 1, players: [{ id: 1, name: 'A', char: 0 }] });
    const Q = sim3.players[0]; sim3.applyEvolution(Q, 2); sim3.applyEvolution(Q, 2); sim3.applyEvolution(Q, 2);
    const F3 = sim3.writeFrame(newFrame());
    ok('三阶 flags 经 Float32 帧缓冲存活位+阶位+方向不丢', (F3.P[6] & 1) === 1 && pfEvoTier(F3.P[6]) === 3 && pfEvoPath(F3.P[6]) === 2 && F3.P[6] < 16777216, 'flags=' + F3.P[6]);
  }
  // 20/30 级二阶三阶，可同方向叠深
  P.pending = 0; xpTo(sim, 20); sim.step(1 / 60);
  ok('20 级触发二阶进化', P.choosing && P.offerKind === 'evo' && sim.offerOf(P).evo.tier === 2);
  sim.pick(1, 0);
  ok('同方向叠深二阶', P.evoTier === 2 && P.evoCounts[0] === 2);
  P.pending = 0; xpTo(sim, 30); sim.step(1 / 60);
  sim.skip(1);   // 跳过=选第一方向
  ok('30 级三阶（跳过选第一方向）', P.evoTier === 3 && P.evoCounts[0] === 3);
  P.pending = 0; xpTo(sim, 40);
  ok('40 级不再触发进化（封顶三阶）', P.pendingEvo === 0);
  const st = computeStats(CHARS[1], {}, [], [3, 0, 3, 0, 0]);
  ok('三阶爆炎属性累计', st.might > 1.8 && st.crit >= 0.16, `might=${st.might.toFixed(2)} crit=${st.crit.toFixed(2)}`);
}
// 联机：进化本人暂停、队友继续
{
  const sim = new Sim({ seed: 12, hostId: 1, players: [{ id: 1, name: 'A', char: 0 }, { id: 2, name: 'B', char: 3 }] });
  xpTo(sim, 10); sim.step(1 / 60);
  const [A, B] = sim.players;
  ok('联机两人各得进化选择', A.offerKind === 'evo' && B.offerKind === 'evo');
  sim.pick(1, 2);
  const t0 = sim.time, bx = B.x;
  sim.setInput(2, 1, 0);
  for (let i = 0; i < 30; i++) sim.step(1 / 60);
  ok('选进化者无敌且世界继续（队友选卡中不被索敌）', sim.time > t0 && B.inv > 0 && A.evoTier === 1);
  sim.pick(2, 1);
  ok('队友随后完成进化', B.evoTier === 1 && B.evoPath === 1);
}

// ---- 团队反应判定
function duo() {
  const sim = new Sim({ seed: 21, hostId: 1, players: [{ id: 1, name: 'A', char: 5 }, { id: 2, name: 'B', char: 4 }] });
  const E = sim.spawn(2, 3, 0, 0, 1); E.hp = E.maxHp = 100000; sim.rebuild();
  return { sim, E, A: sim.players[0], B: sim.players[1] };
}
{
  const { sim, E, A, B } = duo();
  sim.hurt(E, 10, A, 'poison');
  ok('命中打元素标记（来源+元素+时限）', E.mark && E.mark.elem === 'poison' && E.mark.by === 1 && E.mark.until > sim.time);
  sim.hurt(E, 10, A, 'lightning');
  ok('同人不同元素自触发不算', sim.stats.reactions === 0);
  E.rxT = 0; sim.hurt(E, 10, A, 'poison');
  sim.hurt(E, 10, B, 'lightning');
  ok('队友不同元素触发麻毒', sim.stats.reactions === 1 && sim.stats.reactionBy['麻毒'] === 1);
  ok('麻毒效果：麻痹+持续毒伤', E.stunT > 0 && E.poiT > 0 && E.poiD > 0, `stun=${E.stunT} poiD=${E.poiD.toFixed(1)}`);
  ok('反应 FX 带合并计数', sim.fx.some((f) => f[0] === 18 && f[4] >= 1));
  // 同元素不触发
  E.rxT = 0; sim.hurt(E, 10, A, 'fire'); const n0 = sim.stats.reactions;
  sim.hurt(E, 10, B, 'fire');
  ok('队友同元素不触发', sim.stats.reactions === n0);
  // 标记过期不触发
  E.mark = { elem: 'fire', by: 1, until: sim.time - 0.1 }; E.rxT = 0;
  sim.hurt(E, 10, B, 'wind');
  ok('标记过期不触发', sim.stats.reactions === n0 && E.mark.elem === 'wind');
  // 超导破防 + 融化 + 湮灭
  E.mark = { elem: 'frost', by: 1, until: sim.time + 4 }; E.rxT = 0;
  sim.hurt(E, 10, B, 'lightning');
  ok('冰+雷=超导破防（受伤放大）', sim.stats.reactionBy['超导破防'] === 1 && E.vulnMul >= 1.4);
  const hp0 = E.hp;
  E.mark = { elem: 'fire', by: 1, until: sim.time + 4 }; E.rxT = 0; E.vulnT = 0; E.vulnMul = 1;
  sim.hurt(E, 10, B, 'frost');
  ok('火+冰=融化爆发（额外伤害）', sim.stats.reactionBy['融化爆发'] === 1 && hp0 - E.hp > 30, 'dmg=' + Math.round(hp0 - E.hp));
  E.mark = { elem: 'holy', by: 1, until: sim.time + 4 }; E.rxT = 0;
  sim.hurt(E, 10, B, 'shadow');
  ok('圣光+影=湮灭', sim.stats.reactionBy['湮灭'] === 1);
  // 结算统计字段随快照
  const st = sim.snapshot().st;
  ok('快照统计带反应总数+按类型', st.reactions === sim.stats.reactions && st.reactionBy['麻毒'] === 1);
}
// 单人不触发、不打标记
{
  const sim = new Sim({ seed: 22, hostId: 1, players: [{ id: 1, name: 'A', char: 1 }] });
  const E = sim.spawn(2, 3, 0, 0, 1); E.hp = E.maxHp = 100000; sim.rebuild();
  sim.hurt(E, 10, sim.players[0], 'fire'); sim.hurt(E, 10, sim.players[0], 'wind');
  ok('单人流派内不搞反应', sim.stats.reactions === 0 && !E.mark);
}
// 节流计数：密集触发 FX 合并，统计逐次计
{
  const { sim, E, A, B } = duo();
  let fx18 = 0;
  for (let i = 0; i < 40; i++) {
    E.rxT = 0; E.mark = { elem: 'poison', by: 1, until: sim.time + 4 };
    sim.hurt(E, 5, B, 'lightning');
    fx18 += sim.fx.filter((f) => f[0] === 18).length; sim.fx = []; sim.nfx = [];
  }
  ok('密集反应统计逐次计（40 次）', sim.stats.reactions === 40, 'reactions=' + sim.stats.reactions);
  ok('密集反应 FX 飘字节流合并（同类 0.25s 一次）', fx18 <= 2, 'fx18=' + fx18);
  // 时间推进后合并计数随 FX 发出
  sim.time += 0.3; E.rxT = 0; E.mark = { elem: 'poison', by: 1, until: sim.time + 4 };
  sim.hurt(E, 5, B, 'lightning');
  const f = sim.fx.find((x) => x[0] === 18);
  ok('合并计数随下一次 FX 发出（×N）', !!f && f[4] >= 39, f ? 'count=' + f[4] : 'no fx');
}
console.log(`\nevo-reaction: ${pass}/${pass + fail} 通过`);
process.exit(fail ? 1 : 0);
