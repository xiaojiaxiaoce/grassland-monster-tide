// 游侠远程自动攻击回归测试：node test/ranger-test.mjs
// bug 根因：回旋镖只朝面朝方向投掷、无索敌，风筝走位（背对怪跑）时全扔反方向，
// 只有怪贴到身前/回程路径上才掉血。修复：自动索敌最近敌人（13 米）、射程约 11 米。
import { Sim } from '../public/sim.js';
import { CHARS } from '../public/data.js';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };

function trial(label, ex, ez, mx, mz) {
  const sim = new Sim({ seed: 1, hostId: 1, players: [{ id: 1, char: 2 }] });
  const P = sim.players[0]; P.x = 0; P.z = 0; P.inv = 999; P.fx = 1; P.fz = 0;
  const E = sim.spawn(2, ex, ez, 0, 50);   // 石魔大血量
  const hp0 = E.hp;
  for (let i = 0; i < 60 * 6 && !sim.over; i++) {
    sim.setInput(1, mx, mz);
    if (!mx && !mz) { E.x = ex; E.z = ez; }   // 站立试验钉住敌人，排除接触伤害干扰
    sim.step(1 / 60);
    if (P.choosing) sim.pick(1, 0);
  }
  ok(E.hp < hp0, `${label}：6 秒造成远程伤害 ${Math.round(hp0 - E.hp)}`);
}
ok(CHARS[2].id === 'ranger' && CHARS[2].weapon === 'boomerang', '游侠起始武器 boomerang');
trial('正前方 6 米站立', 6, 0, 0, 0);
trial('身后 6 米站立（旧 bug：0 伤害）', -6, 0, 0, 0);
trial('侧面 6 米站立（旧 bug：0 伤害）', 0, 6, 0, 0);
trial('正前方 10 米站立（旧射程外）', 10, 0, 0, 0);
trial('向 +x 移动、怪在身后（风筝）', -6, 0, 1, 0);
// 无敌人不空扔：冷却不被浪费，怪一进索敌圈立刻出手
{
  const sim = new Sim({ seed: 2, hostId: 1, players: [{ id: 1, char: 2 }] });
  const P = sim.players[0]; P.inv = 999;
  for (let i = 0; i < 60 * 3; i++) sim.step(1 / 60);
  ok(sim.shots.length === 0, '无敌人时不空扔回旋镖');
  const E = sim.spawn(2, -8, 0, 0, 50); const hp0 = E.hp;
  for (let i = 0; i < 60 * 3; i++) { E.x = -8; E.z = 0; sim.step(1 / 60); if (P.choosing) sim.pick(1, 0); }
  ok(E.hp < hp0, '敌人进入索敌圈后自动攻击（伤害 ' + Math.round(hp0 - E.hp) + '）');
}
console.log('\nPASS ' + pass + ' / FAIL ' + fail);
process.exit(fail ? 1 : 0);
