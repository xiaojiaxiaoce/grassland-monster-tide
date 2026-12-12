// 「复活队友」卡（f_revive）无头模拟测试：   node test/revive-test.mjs
// 覆盖：卡牌数据、倒地与流血倒计时、快照携带倒地状态（完整 / 联机瘦身）、引导复活、受伤 / 走远打断、
//       等级缩放、冷却、流血阵亡、全员倒地才结束、单人不出卡。
import { CARD, REVIVE, CHARS } from '../public/data.js';
import { Sim, newFrame, decodeSnapshot, PF_BLEED, PF_CHANNEL, pfDownT, pfChan } from '../public/sim.js';
import { slimSnapshot, unslimSnapshot, newSlimState, newUnslimState } from '../public/netcode.js';

let failed = 0;
const ok = (name, cond, extra) => { console.log((cond ? '  ✓ ' : '  ✗ ') + name + (extra !== undefined ? '  [' + extra + ']' : '')); if (!cond) failed++; };
const near = (a, b, e) => Math.abs(a - b) <= (e || 0.02);

function mk(n) {
  const players = [];
  for (let i = 0; i < n; i++) players.push({ id: i + 1, name: 'p' + (i + 1), char: i % CHARS.length });
  const sim = new Sim({ players, hostId: 1, seed: 4242 + n, view: { hw: 14, hd: 26 } });
  for (const P of sim.players) { P.inv = 0; P.x = (P.id - 1) * 1.5; P.z = 0; }   // 去掉出生无敌，站到空旷处
  return sim;
}
// 推进 sec 秒；每步清掉敌人 / 弹幕与升级待选，保证结果只取决于被测逻辑
function step(sim, sec, each) {
  const n = Math.round(sec * 60);
  for (let i = 0; i < n && !sim.over; i++) {
    for (const P of sim.players) { P.pending = 0; if (P.choosing) sim.pick(P.id, 0); }
    if (each) each(i);
    sim.step(1 / 60);
    sim.enemies.length = 0; sim.em.clear(); sim.bullets.length = 0; sim.gems.length = 0;
  }
}
const flagOf = (F, id) => { for (let i = 0; i < F.nP; i++) if (F.P[i * 10] === id) return F.P[i * 10 + 6]; return -1; };

/* ---------------------------------------------------------------- 卡牌数据 */
const c = CARD.f_revive;
ok('卡牌存在：史诗 / 防御 / 冰霜流派 / 可叠 5 级', !!c && c.rarity === 'epic' && c.cat === 'defense' && c.max === 5 && c.tags.includes('frost'), c ? c.name + ' ' + c.tags.join('/') : '缺失');
ok('卡面写明联机专属与引导机制', !!c && c.desc.includes('联机专属') && c.desc.includes('引导'));

/* ---------------------------------------------------------------- 倒地 → 引导 → 复活 */
console.log('联机：倒地与引导');
const sim = mk(2), A = sim.players[0], B = sim.players[1];
sim.give(A, 'f_revive');
ok('持有 1 级', A.st.reviveMate === 1 && (A.cards.f_revive || 0) === 1);
sim.hurtPlayer(B, 1e6, null);
ok('队友 HP 归零 → 倒地而非结束（30 秒流血）', !B.alive && !B.dead && !sim.over && near(B.downT, REVIVE.bleed), 'downT=' + B.downT);
const F = newFrame();
decodeSnapshot(JSON.parse(JSON.stringify(sim.snapshot())), F);
const fb = flagOf(F, B.id);
ok('完整快照携带倒地状态与倒计时', !!(fb & PF_BLEED) && !(fb & 1) && pfDownT(fb) === 30, 'flags=' + fb + ' 剩余=' + pfDownT(fb) + 's');
const slimSt = newSlimState(), unSt = newUnslimState();
let slim = null;
for (let i = 0; i < 25; i++) slim = unslimSnapshot(slimSnapshot(sim.snapshot(), slimSt), unSt);
const rec = slim.P.find((p) => p[0] === B.id)[6];
ok('联机瘦身快照（客户端实际收到的）同样携带', !!(rec & PF_BLEED) && pfDownT(rec) === 30, 'flags=' + rec);
step(sim, 2.9);
ok('引导 2.9 秒时尚未复活', !B.alive && A.chId === B.id && A.chT > 2.8 && A.chT < 3, 'chT=' + A.chT.toFixed(2));
decodeSnapshot(sim.snapshot(), F);
const fa = flagOf(F, A.id);
ok('引导进度随快照发给客户端', !!(fa & PF_CHANNEL) && pfChan(fa) >= 90 && pfChan(fa) <= 99, '进度=' + pfChan(fa) + '%');
step(sim, 0.2);
ok('引导满 3 秒 → 队友复活并恢复 40% 生命', B.alive && !B.dead && B.hp === Math.round(B.maxHp * REVIVE.hpPct(1)) && B.hp > 0, 'hp=' + B.hp + '/' + B.maxHp);
ok('复活后约 2 秒无敌', B.inv > 1.8 && B.inv <= REVIVE.inv, 'inv=' + B.inv.toFixed(2));
ok('无敌期间不结算伤害', sim.hurtPlayer(B, 50, null) === false && B.hp === Math.round(B.maxHp * REVIVE.hpPct(1)));
ok('进入冷却（1 级 39 秒）', near(A.revCd, REVIVE.cooldown(1), 0.3), 'revCd=' + A.revCd.toFixed(1));

/* ---------------------------------------------------------------- 打断 */
console.log('联机：打断');
const s2 = mk(2), A2 = s2.players[0], B2 = s2.players[1];
s2.give(A2, 'f_revive'); s2.hurtPlayer(B2, 1e6, null);
step(s2, 1.5);
ok('引导中', A2.chT > 1.4 && !B2.alive);
s2.hurtPlayer(A2, 5, null);
ok('自己受伤 → 引导中断、进度清零', A2.chT === 0 && !B2.alive);
step(s2, 1.5);
ok('中断后进度不保留（需重新引导满 3 秒）', !B2.alive && A2.chT > 1.4 && A2.chT < 1.6, 'chT=' + A2.chT.toFixed(2));
step(s2, 1.6);
ok('重新引导完成 → 复活', B2.alive && B2.hp === Math.round(B2.maxHp * REVIVE.hpPct(1)));

const s3 = mk(2), A3 = s3.players[0], B3 = s3.players[1];
s3.give(A3, 'f_revive'); s3.hurtPlayer(B3, 1e6, null);
step(s3, 1);
step(s3, 0.6, () => s3.setInput(A3.id, -1, 0));
ok('走远 → 引导中断', A3.chT === 0 && A3.chId === 0 && !B3.alive && Math.hypot(A3.x - B3.x, A3.z - B3.z) > REVIVE.range, '距离=' + Math.hypot(A3.x - B3.x, A3.z - B3.z).toFixed(1));

/* ---------------------------------------------------------------- 等级缩放与冷却 */
console.log('联机：等级缩放与冷却');
const s4 = mk(2), A4 = s4.players[0], B4 = s4.players[1];
for (let i = 0; i < 5; i++) s4.give(A4, 'f_revive'); s4.hurtPlayer(B4, 1e6, null);
ok('5 级封顶', A4.st.reviveMate === 5);
step(s4, REVIVE.channel(5) - 0.1);
ok('5 级引导更短（1.7 秒时尚未完成，1 级需 3 秒）', !B4.alive && A4.chT > 1.6);
step(s4, 0.2);
ok('5 级恢复 80% 生命', B4.alive && B4.hp === Math.round(B4.maxHp * REVIVE.hpPct(5)), 'hp=' + B4.hp + '/' + B4.maxHp);
ok('5 级冷却 15 秒', near(A4.revCd, REVIVE.cooldown(5), 0.3), 'revCd=' + A4.revCd.toFixed(1));

const s5 = mk(3), A5 = s5.players[0], B5 = s5.players[1], C5 = s5.players[2];
for (let i = 0; i < 5; i++) s5.give(A5, 'f_revive');
B5.x = 1; C5.x = -1;
s5.hurtPlayer(B5, 1e6, null); s5.hurtPlayer(C5, 1e6, null);
ok('两名队友倒地，对局继续', !B5.alive && !C5.alive && !s5.over);
step(s5, 2.0);
ok('先救起范围内的一个', B5.alive && !C5.alive);
step(s5, 5);
ok('冷却中不会引导第二人', !C5.alive && A5.chT === 0 && A5.revCd > 0, 'revCd=' + A5.revCd.toFixed(1));
step(s5, 14);
ok('冷却结束后救起第二人', C5.alive && C5.hp === Math.round(C5.maxHp * REVIVE.hpPct(5)));

/* ---------------------------------------------------------------- 流血阵亡与结束条件 */
console.log('联机：流血阵亡与结束条件');
const s6 = mk(2), A6 = s6.players[0], B6 = s6.players[1];
s6.hurtPlayer(B6, 1e6, null);
step(s6, 29);
ok('29 秒时仍在倒地', !B6.alive && !B6.dead);
step(s6, 1.5);
ok('流血 30 秒归零 → 阵亡（未被救起）', B6.dead && !B6.alive && !s6.over);
step(s6, 3);
ok('队友阵亡后对局继续', !s6.over);
s6.hurtPlayer(A6, 1e6, null);
ok('全员倒地 / 阵亡 → 游戏结束', s6.over);

const s7 = mk(2);
s7.hurtPlayer(s7.players[1], 1e6, null);
ok('一人倒地、另一人存活 → 不结束', !s7.over);
s7.hurtPlayer(s7.players[0], 1e6, null);
ok('最后一人也倒地 → 结束', s7.over);

/* ---------------------------------------------------------------- 单人 */
console.log('单人');
const s8 = mk(1), A8 = s8.players[0];
let soloSeen = 0;
for (let i = 0; i < 4000; i++) if (s8.makeOffer(A8).includes('f_revive')) soloSeen++;
ok('单人升级三选一从不出现「复活队友」', soloSeen === 0, '4000 次中出现 ' + soloSeen + ' 次');
const s9 = mk(2);
let mpSeen = 0;
for (let i = 0; i < 4000; i++) if (s9.makeOffer(s9.players[0]).includes('f_revive')) mpSeen++;
ok('联机按正常权重出现', mpSeen > 0, '4000 次中出现 ' + mpSeen + ' 次');
const s10 = mk(1);
s10.give(s10.players[0], 'f_revive'); s10.hurtPlayer(s10.players[0], 1e6, null);
ok('单人即使强塞此卡也无可复活对象 → 直接结束', s10.over);

if (failed) { console.error('复活队友测试失败：' + failed + ' 项'); process.exit(1); }
console.log('复活队友测试全部通过');
