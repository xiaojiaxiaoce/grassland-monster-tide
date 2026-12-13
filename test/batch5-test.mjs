// 本批逻辑验收：流派选卡过滤 / 选卡不暂停 / 宝箱受控 / 敌人时间强度
//   node test/batch5-test.mjs
import { Sim } from '../public/sim.js';
import { CHARS, BUILDS, CARD, cardOf, enemyScale, DIFFS, DROP_TABLE } from '../public/data.js';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const section = (t) => console.log('\n== ' + t + ' ==');

section('流派结构：8 角色各一流派、三分支、核心件');
ok(BUILDS.length === 8 && CHARS.every((c, i) => c.build === BUILDS.find((b) => b.char === i).id), '8 角色各定一流派');
ok(BUILDS.every((b) => b.branches.length === 3 && b.core.length === 3 && b.desc && b.name), '每流派三分支+3 核心件+一句话说明');
{
  const all = Object.values(CARD);
  ok(all.every((c) => c.build && c.branch && c.tier >= 1 && c.tier <= 3), '全部 ' + all.length + ' 张卡标注 build/branch/tier');
  for (const b of BUILDS) {
    const own = all.filter((c) => c.build === b.id).length;
    ok(own >= 5, `${b.name} 本流派卡 ${own} 张`);
  }
}

section('选卡只出本流派 + 少量通用');
for (let ci = 0; ci < 8; ci++) {
  const sim = new Sim({ seed: 100 + ci, hostId: 1, players: [{ id: 1, char: ci }] });
  const P = sim.players[0];
  let bad = 0, common = 0, total = 0;
  for (let i = 0; i < 300; i++) for (const k of sim.makeOffer(P)) {
    const c = cardOf(k); total++;
    if (c.build !== CHARS[ci].build && c.build !== 'common') bad++;
    if (c.build === 'common' && !c.up) common++;
  }
  ok(bad === 0 && common / total < 0.45, `${CHARS[ci].name}(${CHARS[ci].build}) 300 次选卡：跨流派 ${bad} 张，通用占比 ${(common / total * 100).toFixed(0)}%`);
}

section('选卡不暂停世界：选卡者无敌+不被索敌，其他人继续');
{
  const sim = new Sim({ seed: 7, hostId: 1, players: [{ id: 1, char: 0 }, { id: 2, char: 1 }] });
  const [A, B] = sim.players;
  A.x = 0; A.z = 0; B.x = 3; B.z = 0;
  const E = sim.spawn(0, -6, 0, 0, 100);   // 怪在房主一侧
  A.pending = 1;
  sim.step(1 / 60);
  ok(A.choosing, '房主进入选卡');
  const t0 = sim.time, hpA = A.hp, ex0 = E.x;
  // 怪贴到选卡者身上也不掉血、不索敌选卡者
  E.x = A.x + 0.8; E.z = A.z; E.atkT = 0;
  let hurt = false;
  for (let i = 0; i < 60 * 3; i++) {
    sim.setInput(2, 1, 0);
    const before = A.hp;
    sim.step(1 / 60);
    if (A.hp < before) hurt = true;
    if (B.choosing) sim.pick(2, 0);
  }
  ok(sim.time > t0 + 2.9, '选卡期间世界时间继续推进（+' + (sim.time - t0).toFixed(1) + ' 秒）');
  ok(B.x > 3.5, '其他玩家继续移动（x=' + B.x.toFixed(1) + '）');
  ok(!hurt && A.hp === hpA, '选卡者不受伤害');
  ok(sim.targets().every((P) => P !== A) && sim.nearestPlayer(E) !== A, '怪物不索敌选卡者');
  ok(A.choosing, '选卡未超时仍在选（超时自动选见下）');
  A.offerT = 0.01;
  sim.step(1 / 60); sim.step(1 / 60);
  ok(!A.choosing, '选卡超时自动选第一张');
  // 服务器模式（hostPause=false）同逻辑
  const s2 = new Sim({ seed: 8, hostId: 1, hostPause: false, players: [{ id: 1, char: 0 }, { id: 2, char: 1 }] });
  s2.players[0].pending = 1; s2.step(1 / 60);
  const tt = s2.time;
  for (let i = 0; i < 60; i++) { s2.step(1 / 60); if (s2.players[1].choosing) s2.pick(2, 0); }
  ok(s2.time > tt + 0.9 && s2.players[0].choosing, '服务器模式选卡同样不暂停');
}

section('宝箱受控：精英 30% / Boss 必掉 / 随机池无宝箱 / 同屏上限 / 选卡不刷');
ok(DROP_TABLE.eliteChest === 0.3, '精英宝箱概率配置 = 30%');
{
  const sim = new Sim({ seed: 11, hostId: 1, players: [{ id: 1, char: 0 }] });
  const P = sim.players[0];
  let chestRolls = 0;
  for (let i = 0; i < 2000; i++) if (sim.rollPickup() === -2) chestRolls++;
  ok(chestRolls === 0, '随机道具池 2000 次不出宝箱');
  // 精英掉率实测
  let chests = 0; const N = 600;
  for (let i = 0; i < N; i++) {
    sim.gems.length = 0; sim.fx.length = 0;
    const E = sim.spawn(0, 5, 5, 1); sim.kill(E, P);
    if (sim.gems.some((g) => g.v === -2)) chests++;
    sim.enemies.length = 0; sim.em.clear();
  }
  const rate = chests / N;
  ok(rate > 0.22 && rate < 0.38, `精英宝箱实测 ${(rate * 100).toFixed(0)}%（${chests}/${N}，配置 30%）`);
  // Boss 必掉
  sim.gems.length = 0;
  const B = sim.spawn(6, 5, 5, 0); sim.kill(B, P);
  ok(sim.gems.some((g) => g.v === -2), 'Boss 必掉宝箱');
  // 同屏上限
  sim.gems.length = 0;
  for (let i = 0; i < 5; i++) sim.dropChest(i, 0);
  ok(sim.chestCount() === DROP_TABLE.chestCap, '宝箱同屏上限 ' + DROP_TABLE.chestCap + '（实测 ' + sim.chestCount() + '）');
  // 选卡期间场景不刷
  const s2 = new Sim({ seed: 12, hostId: 1, players: [{ id: 1, char: 0 }, { id: 2, char: 1 }] });
  s2.players[0].pending = 1; s2.step(1 / 60);
  ok(s2.players[0].choosing, '（前置）玩家选卡中');
  s2.gems.length = 0; s2.sceneT = 0.01;
  for (let i = 0; i < 30; i++) s2.step(1 / 60);
  ok(s2.gems.filter((g) => g.v < 0 && g.v !== -3).length === 0, '选卡期间场景不刷道具/宝箱');
  s2.pick(1, 0); s2.sceneT = 0.01;
  for (let i = 0; i < 30; i++) { s2.step(1 / 60); for (const q of s2.players) if (q.choosing) s2.pick(q.id, 0); }
  ok(s2.gems.some((g) => g.v < 0 && g.v !== -3 && g.v !== -2), '选卡结束后场景恢复刷新（且非宝箱）');
}

section('敌人随时间变强：阶梯单调 + 上限 + 难度叠加封顶');
{
  const rows = [0, 5, 10, 20, 30].map((m) => enemyScale(m, DIFFS.normal));
  const mono = (f) => rows.every((r, i) => i === 0 || f(r) >= f(rows[i - 1]));
  ok(mono((r) => r.hp) && mono((r) => r.dmg) && mono((r) => r.spd) && mono((r) => r.spawnRate) && mono((r) => r.cap), '血/伤/速/刷怪/密度随分钟单调上升');
  ok(rows[4].hp <= 24 && rows[4].dmg <= 5 && rows[4].spd <= 1.55 && rows[4].cap <= 300, '30 分钟各项不超上限');
  const nm = enemyScale(30, DIFFS.nightmare);
  ok(nm.hp <= 24 && nm.dmg <= 5, `噩梦 30 分钟叠加封顶（hp×${nm.hp} dmg×${nm.dmg}）`);
  ok(enemyScale(5, DIFFS.normal).eliteAffix === 0 && enemyScale(10, DIFFS.normal).eliteAffix === 1 && enemyScale(20, DIFFS.normal).eliteAffix === 2, '精英词缀 10 分钟 1 条 / 20 分钟 2 条');
  ok(enemyScale(25, DIFFS.normal).bossHp > enemyScale(5, DIFFS.normal).bossHp, 'Boss 轮次强化');
  // sim 实测：30 分钟刷出的怪比 0 分钟强
  const sim = new Sim({ seed: 3, hostId: 1, players: [{ id: 1, char: 0 }] });
  const e0 = sim.spawn(0, 5, 5, 0);
  sim.time = 30 * 60;
  const e30 = sim.spawn(0, 6, 5, 0);
  const el30 = sim.spawn(0, 7, 5, 1);
  ok(e30.maxHp > e0.maxHp * 10 && e30.dmg > e0.dmg * 2.5 && e30.spd > e0.spd, `30 分钟怪：血×${(e30.maxHp / e0.maxHp).toFixed(1)} 伤×${(e30.dmg / e0.dmg).toFixed(1)} 速×${(e30.spd / e0.spd).toFixed(2)}`);
  ok(el30.affixes.length === 2, '30 分钟精英带 2 条词缀：' + el30.affixes.join(','));
}
console.log('\nPASS ' + pass + ' / FAIL ' + fail);
process.exit(fail ? 1 : 0);
