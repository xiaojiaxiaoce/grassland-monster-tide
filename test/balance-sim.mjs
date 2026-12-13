// 平衡模拟：敌人强度曲线 5/10/20/30 分钟（脚本跑 sim 实测 + 曲线表）
//   node test/balance-sim.mjs
import { Sim } from '../public/sim.js';
import { enemyScale, DIFFS, ENEMIES } from '../public/data.js';
console.log('分钟 | 血倍率 | 伤倍率 | 速倍率 | 刷怪/秒 | 同屏上限 | 精英率 | 精英词缀 | Boss血× | Boss伤× | 腐尸实测血/伤');
for (const m of [0, 5, 10, 20, 30]) {
  const sc = enemyScale(m, DIFFS.normal);
  const sim = new Sim({ seed: 5, hostId: 1, players: [{ id: 1, char: 0 }] });
  sim.time = m * 60; sim.nbWeak = false;
  const E = sim.spawn(0, 5, 5, 0);
  console.log([m, sc.hp.toFixed(2), sc.dmg.toFixed(2), sc.spd.toFixed(2), sc.spawnRate.toFixed(1), Math.round(sc.cap),
    (sc.eliteChance * 100).toFixed(0) + '%', sc.eliteAffix, sc.bossHp.toFixed(2), sc.bossDmg.toFixed(2),
    Math.round(E.maxHp) + '/' + E.dmg.toFixed(1)].join(' | '));
}
console.log('\n难度叠加（30 分钟，封顶后）：');
for (const k of ['normal', 'hard', 'nightmare']) {
  const sc = enemyScale(30, DIFFS[k]);
  console.log(`${DIFFS[k].name}: 血×${sc.hp.toFixed(1)} 伤×${sc.dmg.toFixed(1)} 刷怪${sc.spawnRate.toFixed(0)}/秒 同屏${Math.round(sc.cap)}`);
}
console.log('\nBoss 实测血量（裂潮巨兽，含轮次强化）：');
for (const m of [5, 10, 15, 20, 25]) {
  const sim = new Sim({ seed: 6, hostId: 1, players: [{ id: 1, char: 0 }] });
  sim.time = m * 60;
  sim.spawnBoss(m / 5);
  console.log(`${m} 分钟第 ${m / 5} 轮: 血 ${Math.round(sim.boss.maxHp)} 伤 ${sim.boss.dmg.toFixed(1)}`);
}
