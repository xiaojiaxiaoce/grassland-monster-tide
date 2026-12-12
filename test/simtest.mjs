// 无头模拟自测：统计卡池，并用机器人跑完整局，验证模拟不崩、不出 NaN、实体数受限。
//   node test/simtest.mjs [分钟=12] [玩家数=1]
import { CARDS, CATS, CAT_ORDER, CHARS, WEAPONS, EVOS, CARD } from '../public/data.js';
import { Sim, newFrame, decodeSnapshot, MAX_ENEMIES } from '../public/sim.js';

const minutes = Number(process.argv[2]) || 12;
const nPlayers = Number(process.argv[3]) || 1;

const byCat = {};
for (const c of CARDS) byCat[c.cat] = (byCat[c.cat] || 0) + 1;
console.log('卡池总数:', CARDS.length);
for (const k of CAT_ORDER) console.log('  ' + CATS[k] + ' (' + k + '):', byCat[k] || 0);
console.log('角色数:', CHARS.length, '| 武器:', Object.keys(WEAPONS).length, '| 被动:', CARDS.filter((c) => c.cat === 'passive').length, '| 进化:', Object.keys(EVOS).length);
const dup = CARDS.map((c) => c.id).filter((id, i, a) => a.indexOf(id) !== i);
if (dup.length) { console.error('重复卡牌 id:', dup); process.exit(1); }
for (const id in EVOS) if (!CARD[id] || !WEAPONS[EVOS[id].weapon] || !CARD[EVOS[id].need]) { console.error('进化配置错误:', id); process.exit(1); }

const players = [];
for (let i = 0; i < nPlayers; i++) players.push({ id: i + 1, name: 'bot' + (i + 1), char: i % CHARS.length });
const sim = new Sim({ players, hostId: 1, seed: 987654 + nPlayers, view: { hw: 14, hd: 26 } });
const F = newFrame(), F2 = newFrame();
let round = 0;
// 快照往返校验：解码后的帧必须与主机直接写出的帧逐项一致（否则客户端会画错）
function checkRoundTrip(A, B, tag) {
  const near = (x, y) => Math.abs(x - y) < 0.06;
  if (A.nP !== B.nP || A.nE !== B.nE || A.nB !== B.nB || A.nG !== B.nG || A.nJ !== B.nJ || A.nZ !== B.nZ || A.nU !== B.nU) return tag + ': 实体数量不一致 ' + [A.nP, A.nE, A.nB, A.nG, A.nJ, A.nZ, A.nU] + ' vs ' + [B.nP, B.nE, B.nB, B.nG, B.nJ, B.nZ, B.nU];
  for (let i = 0; i < A.nP; i++) { const n = i * 10; if (A.P[n] !== B.P[n] || !near(A.P[n + 1], B.P[n + 1]) || !near(A.P[n + 2], B.P[n + 2]) || A.P[n + 6] !== B.P[n + 6] || A.P[n + 9] !== B.P[n + 9] || Math.abs(A.P[n + 3] - B.P[n + 3]) > 1) return tag + ': 玩家字段不一致 @' + i; }
  for (let i = 0; i < A.nE; i++) { const n = i * 6; if (A.E[n] !== B.E[n] || A.E[n + 1] !== B.E[n + 1] || !near(A.E[n + 2], B.E[n + 2]) || !near(A.E[n + 3], B.E[n + 3]) || A.E[n + 5] !== B.E[n + 5]) return tag + ': 敌人字段不一致 @' + i; }
  for (let i = 0; i < A.nG; i++) { const n = i * 3; if (A.G[n + 2] !== B.G[n + 2] || !near(A.G[n], B.G[n])) return tag + ': 掉落不一致 @' + i; }
  for (let i = 0; i < A.nJ; i++) { const n = i * 6; if (A.J[n] !== B.J[n] || !near(A.J[n + 1], B.J[n + 1]) || !near(A.J[n + 5], B.J[n + 5])) return tag + ': 投射物不一致 @' + i; }
  for (let i = 0; i < A.nZ; i++) { const n = i * 5; if (A.Z[n] !== B.Z[n] || !near(A.Z[n + 3], B.Z[n + 3])) return tag + ': 区域不一致 @' + i; }
  for (let i = 0; i < A.nU; i++) { const n = i * 6; if (A.U[n] !== B.U[n] || A.U[n + 1] !== B.U[n + 1] || A.U[n + 5] !== B.U[n + 5]) return tag + ': 召唤物不一致 @' + i; }
  round++;
  return '';
}
const t0 = Date.now();
const steps = Math.round(minutes * 60 * 60);
let maxE = 0, maxG = 0, snapBytes = 0, snapMax = 0, snaps = 0, offers = 0, evolved = 0, t5 = 0, lv5 = 0, bad = '';
sim.onBuild = (P) => { if (P.weapons.some((w) => w.evo)) evolved = 1; };
sim.onOffer = () => { offers++; };

for (let i = 0; i < steps && !sim.over; i++) {
  for (const P of sim.players) {
    if (P.choosing) { if (i % 90 === 0) sim.pick(P.id, (Math.random() * 3) | 0); continue; }
    // 绕圈走位机器人：贴着最近的敌人绕圈（让近战武器能打到），被围就后撤，没危险就去捡宝石
    let ax = 0, az = 0, bd = 1e9, near = 0, nx = 0, nz = 0;
    for (const E of sim.enemies) {
      const dx = P.x - E.x, dz = P.z - E.z, d = Math.hypot(dx, dz) || 0.01;
      if (d < bd) { bd = d; nx = dx / d; nz = dz / d; }
      if (d < 5) { const k = (5 - d) / 5; ax += (dx / d) * k; az += (dz / d) * k; near += k; }
    }
    const rad = bd > 3.4 ? -0.9 : bd < 2.6 ? 1 : 0;
    let vx = -nz + nx * rad + ax * 0.7, vz = nx + nz * rad + az * 0.7;
    if (near < 0.4) {
      let gx = 0, gz = 0, gd = 14;
      for (const g of sim.gems) { const d = Math.hypot(g.x - P.x, g.z - P.z); if (d < gd && g.v !== -2) { gd = d; gx = (g.x - P.x) / (d || 1); gz = (g.z - P.z) / (d || 1); } }
      vx += gx * 1.2; vz += gz * 1.2;
    }
    vx -= P.x / 90; vz -= P.z / 90;
    const l = Math.hypot(vx, vz);
    if (l > 0.05) sim.setInput(P.id, vx / l, vz / l); else sim.setInput(P.id, 0, 0);
    if (i % 400 === 0) sim.dash(P.id, (i / 400) % 2 | 0);
  }
  sim.step(1 / 60);
  if (i % 4 === 0) {
    const s = sim.snapshot(); const j = JSON.stringify(s);
    snapBytes += j.length; snaps++; if (j.length > snapMax) snapMax = j.length;
    decodeSnapshot(JSON.parse(j), F);
  }
  if (i % 60 === 0) {
    sim.writeFrame(F);
    decodeSnapshot(JSON.parse(JSON.stringify(sim.snapshot())), F2);
    if (!bad) bad = checkRoundTrip(F, F2, 't=' + sim.time.toFixed(1));   // F：主机直接写出的帧；F2：快照经 JSON 往返后解码的帧
    maxE = Math.max(maxE, sim.enemies.length); maxG = Math.max(maxG, sim.gems.length);
    for (const P of sim.players) if (!(P.x === P.x) || !(P.z === P.z) || !(P.hp === P.hp)) bad = 'NaN in player ' + P.id;
    for (const E of sim.enemies) if (!(E.x === E.x) || !(E.hp === E.hp)) { bad = 'NaN in enemy ' + E.id; break; }
    if (sim.enemies.length > MAX_ENEMIES) bad = 'enemy cap exceeded';
    if (!lv5 && sim.time >= 300) { t5 = sim.time; lv5 = sim.level; }
  }
}
const P0 = sim.players[0];
console.log('模拟', minutes, '分钟 /', nPlayers, '人 | 用时', ((Date.now() - t0) / 1000).toFixed(1) + 's', '| 结束:', sim.over ? (sim.win ? '胜利' : '团灭') : '存活');
console.log('  存活到', (sim.time / 60).toFixed(2), '分钟');
console.log('  等级', sim.level, '| 击杀', sim.kills, '| 5 分钟时等级', lv5, '| 选卡次数', offers, '| 出现进化', !!evolved, '| 最大敌人数', maxE, '| 最大宝石数', maxG);
console.log('  快照往返校验', round, '次通过');
console.log('  快照均值', Math.round(snapBytes / Math.max(1, snaps)), '字节 | 最大', snapMax, '字节 | 玩家构筑:', P0.weapons.map((w) => w.id + (w.evo ? '*' : '') + w.lv).join(','), '| 被动', Object.keys(P0.cards).filter((k) => CARD[k].cat === 'passive').map((k) => k + P0.cards[k]).join(','));
if (bad) { console.error('失败:', bad); process.exit(1); }
console.log('无头模拟自测通过');
