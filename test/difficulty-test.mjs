// 难度模式自测：node test/difficulty-test.mjs
// 三档难度（普通 / 困难 / 噩梦）在模拟里的 生命 / 伤害 / 刷怪 / 经验 / 掉落 路径，都必须按 data.js 的难度表生效。
import assert from 'node:assert/strict';
import { Sim, MAX_ENEMIES } from '../public/sim.js';
import { ENEMIES, DIFFS, DIFF_ORDER, diffOf, E_GRUNT, E_BOSS0, STEP } from '../public/data.js';

let passed = 0;
const ok = (name, fn) => { fn(); passed++; console.log('  ✓ ' + name); };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, msg + '：期望 ' + b + '（±' + tol + '），实际 ' + a);
const mk = (diff, seed = 7) => new Sim({ players: [{ id: 1, name: 't', char: 0 }], hostId: 1, seed, diff });
// 快进 sec 秒：玩家不开武器（不杀怪）且无敌，数出来的敌人数就是刷出来的数量
const run = (diff, sec) => {
  const s = mk(diff, 99), P = s.players[0];
  P.weapons = []; P.inv = 1e9;
  for (let i = 0; i < sec * 60; i++) { s.step(STEP); if (P.choosing) s.pick(P.id, 0); }   // 选卡不暂停世界：立刻选掉，避免单人选卡期间无索敌目标停刷
  return s.enemies.length;
};
// 连杀 200000 只腐尸，数掉出来的金币（同一随机种子，各难度随机序列一致）
const coinCache = {};
const coins = (diff) => {
  if (coinCache[diff] != null) return coinCache[diff];
  const s = mk(diff), P = s.players[0];
  let n = 0;
  for (let i = 0; i < 200000; i++) {
    s.enemies.length = 0; s.em.clear(); s.gems.length = 0; s.fx.length = 0;
    s.hurt(s.spawn(E_GRUNT, 0, 0, 0), 1e9, P, 'phys');
    for (const g of s.gems) if (g.v === -3) n++;
  }
  return (coinCache[diff] = n);
};

console.log('难度模式自测');
ok('难度表：三档名称与倍率', () => {
  assert.deepEqual(DIFF_ORDER, ['normal', 'hard', 'nightmare']);
  assert.deepEqual(DIFF_ORDER.map((k) => DIFFS[k].name), ['普通', '困难', '噩梦']);
  const row = (k) => ['hp', 'dmg', 'spawn', 'elite', 'xp', 'drop'].map((f) => DIFFS[k][f]);
  assert.deepEqual(row('normal'), [1, 1, 1, 1, 1, 1]);
  assert.deepEqual(row('hard'), [1.6, 1.35, 1.3, 1.5, 1.5, 1.4]);
  assert.deepEqual(row('nightmare'), [2.6, 1.8, 1.7, 2.2, 2.2, 2.0]);
});
ok('未知 / 缺省难度回落到普通', () => {
  assert.equal(diffOf(), DIFFS.normal); assert.equal(diffOf('bogus'), DIFFS.normal);
  const s = mk('bogus');
  assert.equal(s.diff, DIFFS.normal);
  assert.equal(s.spawn(E_GRUNT, 0, 0, 0).hp, ENEMIES[E_GRUNT].hp);
});

for (const k of DIFF_ORDER) {
  const D = DIFFS[k];
  ok(D.name + '：敌人 / 精英 / Boss 生命', () => {
    const s = mk(k);
    const g = s.spawn(E_GRUNT, 0, 0, 0), e = s.spawn(E_GRUNT, 0, 0, 1), b = s.spawn(E_BOSS0, 0, 0, 0, 1);
    near(g.hp, ENEMIES[E_GRUNT].hp * D.hp, 1e-6, '普通怪生命');
    near(e.hp, ENEMIES[E_GRUNT].hp * 8 * D.hp * D.elite, 1e-6, '精英生命');
    near(b.hp, ENEMIES[E_BOSS0].hp * D.hp * D.elite, 1e-6, 'Boss 生命');
  });
  ok(D.name + '：敌人 / 精英 / Boss 伤害（含真实受击与弹幕）', () => {
    const s = mk(k), P = s.players[0];
    const g = s.spawn(E_GRUNT, 0, 0, 0), e = s.spawn(E_GRUNT, 0, 0, 1), b = s.spawn(E_BOSS0, 0, 0, 0, 1);
    near(g.dmg, ENEMIES[E_GRUNT].dmg * D.dmg, 1e-6, '普通怪伤害');
    near(e.dmg, ENEMIES[E_GRUNT].dmg * 1.8 * D.dmg * D.elite, 1e-6, '精英伤害');
    near(b.dmg, ENEMIES[E_BOSS0].dmg * D.dmg * D.elite, 1e-6, 'Boss 伤害');
    s.bullet(0, 0, 0, 7, 6, 0);
    near(s.bullets[0].dmg, 6 * D.dmg, 1e-9, '弹幕伤害');
    const t = mk(k), Q = t.players[0];            // 伤害路径：Boss 贴身一击真实扣血
    t.spawn(E_BOSS0, Q.x + 1, Q.z, 0, 1); Q.inv = 0;
    t.step(STEP);
    near(Q.maxHp - Q.hp, ENEMIES[E_BOSS0].dmg * D.dmg * D.elite, 1e-2, '玩家实际掉血');
  });
  ok(D.name + '：经验获取（宝石 / 金币 / 直接获取）', () => {
    const s = mk(k), P = s.players[0];
    s.need = 1e9;                          // 隔离：只观察经验累加，不触发升级
    s.drop(0, 0, 2); s.collect(s.gems[0], P);
    near(s.xp, 2 * D.xp, 1e-9, '宝石经验');
    s.drop(0, 0, -3); s.collect(s.gems[1], P);
    assert.equal(s.gold, 1);
    near(s.xp, 5 * D.xp, 1e-9, '金币经验');
    s.addXp(1);
    near(s.xp, 6 * D.xp, 1e-9, '直接加经验');
  });
  ok(D.name + '：掉落（Boss / 精英额外宝石数、金币掉率）', () => {
    const s = mk(k), P = s.players[0];
    s.hurt(s.spawn(E_BOSS0, 0, 0, 0, 1), 1e9, P, 'phys');
    assert.equal(s.gems.filter((g) => g.v === 10).length, Math.round(8 * D.drop), 'Boss 额外宝石数');
    s.hurt(s.spawn(E_GRUNT, 5, 5, 1), 1e9, P, 'phys');
    assert.equal(s.gems.filter((g) => g.v === 5).length, Math.round(5 * D.drop), '精英额外宝石数');
    near(coins(k) / coins('normal'), D.drop, 0.15, '金币掉率 / 普通');
  });
}

const n30 = DIFF_ORDER.map((k) => run(k, 30)), n120 = DIFF_ORDER.map((k) => run(k, 120));
DIFF_ORDER.forEach((k, i) => ok(DIFFS[k].name + '：刷怪速率 / 同屏密度', () => {
  near(n30[i] / n30[0], DIFFS[k].spawn, 0.05, '30 秒刷怪数 / 普通');
  near(n120[i] / n120[0], DIFFS[k].spawn, 0.05, '120 秒同屏上限 / 普通');
  assert.ok(n120[i] <= MAX_ENEMIES);
}));

console.log('通过 ' + passed + ' 项');
