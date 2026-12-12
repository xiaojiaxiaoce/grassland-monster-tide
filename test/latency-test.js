// 联机延迟优化自测（纯逻辑，Node 直接跑，不依赖浏览器 / 服务器）：
//   node test/latency-test.js [单向延迟毫秒=150]
// 覆盖：本地预测与快照校正、插值缓冲、快照瘦身往返、输入节流、Ping 质量分级；
// 并用真实 Sim 模拟「主机 + 客户端」两端（默认单向往返各 150ms 延迟）。
const path = require('path');
const imp = (f) => import('file://' + path.resolve(__dirname, '..', 'public', f));
let fails = 0, total = 0;
function ok(name, cond, extra) { total++; if (cond) console.log('  ✓ ' + name + (extra ? '  — ' + extra : '')); else { fails++; console.error('  ✗ ' + name + (extra ? '  — ' + extra : '')); } }
const near = (a, b, e) => Math.abs(a - b) <= (e || 1e-6);

(async () => {
  const { Sim, newFrame, decodeSnapshot } = await imp('sim.js');
  const nc = await imp('netcode.js');
  const D = Number(process.argv[2]) || 150, DT = 1000 / 60, LIM = 61.4;

  /* ------------------------------------------------------------ 1. 预测与校正（纯函数） */
  console.log('[1] 本地预测 / 快照校正');
  const P = { x: 0, z: 0, speed: 5.7, tx: 0, tz: 0 };
  nc.predictMove(P, 1, 0, 1 / 60, LIM);
  ok('输入当帧生效，按主机速度规则移动', near(P.x, 5.7 / 60) && P.z === 0, 'dx=' + P.x.toFixed(4));
  const P2 = { x: 0, z: 0, speed: 5.7, tx: 0, tz: 0 };
  nc.predictMove(P2, 1, 1, 1, 1e9);
  ok('斜向输入按单位向量归一化', near(Math.hypot(P2.x, P2.z), 5.7), '位移=' + Math.hypot(P2.x, P2.z).toFixed(3));
  const P3 = { x: 0, z: 0, speed: 5.7, tx: 0, tz: 0 };
  nc.predictMove(P3, -1, 0, 100, LIM);
  ok('场地边界与主机一致', P3.x === -LIM);
  const A = { x: 10, z: 0, speed: 5, tx: 10.5, tz: 0 };
  const e1 = nc.reconcile(A, 1, 0, 0, 1 / 60);
  ok('移动时输入在途的正常领先量不拉扯', near(e1, 0.5) && A.x === 10, 'err=' + e1.toFixed(2) + ' ≤ 容差 ' + (5 * nc.LEAD_TOL).toFixed(2));
  const A2 = { x: 10, z: 0, speed: 5, tx: 10.1, tz: 0 };
  nc.reconcile(A2, 0, 0, 0, 1 / 60);
  ok('站立时小误差不抖动', A2.x === 10);
  const B = { x: 9, z: 0, speed: 5, tx: 10.5, tz: 0 };
  const e2 = nc.reconcile(B, 0, 0, 0, 1 / 60);
  ok('误差超出容差时平滑拉回（不瞬移）', near(e2, 1.5) && B.x > 9 && B.x < 9.2, 'err=' + e2.toFixed(2) + ' 修正后 x=' + B.x.toFixed(3));
  const C = { x: 0, z: 0, speed: 5, tx: 20, tz: 5 };
  const e3 = nc.reconcile(C, 0, 0, 0, 1 / 60);
  ok('误差过大直接对齐', e3 > nc.SNAP_ERR && C.x === 20 && C.z === 5, 'err=' + e3.toFixed(1));

  /* ------------------------------------------------------------ 2. 插值缓冲 */
  console.log('[2] 插值缓冲（20Hz 快照流，渲染落后约 100ms，含一次丢包）');
  const VX = 3, VZ = -2;
  const mkSnap = (ms, k) => ({ t: 's', f: 1, k, ms, ps: 0, go: 0, lv: [1, 0, 5], kl: 0, gd: 0,
    P: [[1, 0, 0, 10, 10, 0, 1, 0, 60, 0], [2, VX * ms / 1000, VZ * ms / 1000, 10, 10, 0, 1, 0, 57, 1]],
    E: [[7, 1, VX * ms / 1000, VZ * ms / 1000, 20, 0]], B: [[VX * ms / 1000, VZ * ms / 1000, VX, VZ, 0]], G: [],
    J: [[2, VX * ms / 1000, VZ * ms / 1000, VX, VZ, 0.5]], Z: [], U: [], F: [] });
  const ib = new nc.InterpBuffer(newFrame);
  ok('冷启动丢弃非关键帧', ib.push(Object.assign(mkSnap(0, 0), { f: 0 }), decodeSnapshot, 0) === false && !ib.ready);
  const pick = (o, key) => (key === 'e' ? [o.E[2], o.E[3]] : key === 'b' ? [o.B[0], o.B[1]] : key === 'j' ? [o.J[1], o.J[2]] : [o.P[11], o.P[12]]);
  const KEYS = ['e', 'b', 'j', 'p'];
  let maxStep = 0, maxTruth = 0, minLag = 1e9, maxLag = 0, sMin = 1e9, sMax = 0, prev = null, k = 0;
  for (let f = 0; f < 600; f++) {
    const now = f * DT;
    if (f % 3 === 0) { if (k !== 20) ib.push(mkSnap(k * 50, k), decodeSnapshot, now); k++; }   // k=20 模拟丢包
    const o = ib.sample(DT, 100, now);
    if (!o) continue;
    const cur = {}; for (const key of KEYS) cur[key] = pick(o, key);
    if (prev && f >= 30) {
      for (const key of KEYS) maxStep = Math.max(maxStep, Math.hypot(cur[key][0] - prev[key][0], cur[key][1] - prev[key][1]));
      maxTruth = Math.max(maxTruth, Math.abs(o.E[2] - VX * o.ms / 1000), Math.abs(o.E[3] - VZ * o.ms / 1000));
      const lag = ib.fr[ib.fr.length - 1].ms - o.ms;
      if (f >= 30) { minLag = Math.min(minLag, lag); maxLag = Math.max(maxLag, lag); }                      // 全程（含丢包）
      if (f >= 120 && (k < 20 || k >= 30)) { sMin = Math.min(sMin, lag); sMax = Math.max(sMax, lag); }       // 稳态
    }
    prev = cur;
  }
  const stepLimit = Math.hypot(VX, VZ) * (DT / 1000) * 1.6;
  ok('敌人 / 队友 / 弹幕 / 飞弹逐帧位移连续', maxStep <= stepLimit, '最大单帧位移 ' + maxStep.toFixed(4) + 'm ≤ ' + stepLimit.toFixed(4) + 'm');
  ok('插值位置与渲染时刻的真实位置一致', maxTruth < 0.02, '最大偏差 ' + maxTruth.toFixed(4) + 'm');
  ok('稳态渲染时间落后最新快照约 100ms', sMin >= 85 && sMax <= 135, '落后 ' + sMin.toFixed(0) + '–' + sMax.toFixed(0) + 'ms');
  ok('丢包后不追尾、不瞬移（自动追回渲染时间）', minLag >= 30 && maxLag <= 200, '全程落后 ' + minLag.toFixed(0) + '–' + maxLag.toFixed(0) + 'ms');

  /* ------------------------------------------------------------ 3. 双端延迟闭环 */
  console.log('[3] 主机 + 客户端闭环（单向往返各 ' + D + 'ms）');
  const sim = new Sim({ players: [{ id: 1, name: 'host', char: 0 }, { id: 2, name: 'guest', char: 1 }], hostId: 1, seed: 4242, view: { hw: 14, hd: 26 } });
  const hostP = sim.pm.get(2);
  const slimSt = nc.newSlimState(), ust = nc.newUnslimState(), interp = new nc.InterpBuffer(newFrame);
  const wire = [], wireIn = [];
  const me = { id: 2, x: 0, z: 0, tx: 0, tz: 0, speed: 0, flags: 1, has: false };
  const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  let ix = 0, iz = 0, sentX = 0, sentZ = 0, inT = 1e9, hx = 0, hz = 0;
  let maxErr = 0, sumErr = 0, nErr = 0, maxCorr = 0, medCorr = 0, medErr = 0, firstMove = -1, sends = 0, teleAt = -1, recovered = -1, lead = 0;
  for (let f = 0; f < 60 * 16; f++) {
    const now = f * DT;
    if (f >= 30) { const d = DIRS[((f - 30) / 90 | 0) % 4]; ix = d[0]; iz = d[1]; }   // 0.5 秒后开始走，每 1.5 秒换向
    inT += DT;
    if (nc.shouldSendInput(ix !== sentX || iz !== sentZ, inT)) { inT = 0; sentX = ix; sentZ = iz; sends++; wireIn.push({ at: now + D, x: ix, z: iz }); }
    while (wireIn.length && wireIn[0].at <= now) { const m = wireIn.shift(); hx = m.x; hz = m.z; }
    for (const p of sim.players) { p.inv = 1e9; if (p.choosing) sim.pick(p.id, 0); }
    sim.setInput(1, 0, 0); sim.setInput(2, hx, hz);
    sim.step(1 / 60);
    if (f === 600) { hostP.x += 12; hostP.z -= 9; teleAt = now; }   // 主机侧瞬移（重生 / 拉回）：允许直接对齐
    if (f === 900) hostP.x -= 2.5;                                 // 中等误差：应平滑拉回
    if (f % 3 === 0) wire.push({ at: now + D, d: nc.slimSnapshot(sim.snapshot(), slimSt) });
    while (wire.length && wire[0].at <= now) { const w = wire.shift(); interp.push(nc.unslimSnapshot(w.d, ust), decodeSnapshot, now); }
    const F = interp.sample(DT, D * 2, now);
    if (F) for (let i = 0; i < F.nP; i++) { const n = i * 10; if (F.P[n] === 2) { me.tx = F.P[n + 1]; me.tz = F.P[n + 2]; me.speed = F.P[n + 8]; me.flags = F.P[n + 6]; me.has = true; } }
    if (!me.has || !(me.flags & 1) || (me.flags & 6)) continue;
    const ox = me.x, oz = me.z;
    nc.predictMove(me, ix, iz, DT / 1000, LIM);
    if (firstMove < 0 && (ix || iz)) firstMove = Math.hypot(me.x - ox, me.z - oz);
    const bx = me.x, bz = me.z;
    nc.reconcile(me, ix, iz, Math.min(0.3, interp.gapMs / 1000), DT / 1000);
    const corr = Math.hypot(me.x - bx, me.z - bz);
    if (teleAt < 0 || now - teleAt > 600) maxCorr = Math.max(maxCorr, corr);   // 瞬移后 600ms 内允许直接对齐
    if (f >= 900 && f < 960) medCorr = Math.max(medCorr, corr);
    const err = Math.hypot(me.x - hostP.x, me.z - hostP.z);
    if ((teleAt < 0 || now - teleAt > 600) && (f < 900 || f >= 1000)) { maxErr = Math.max(maxErr, err); sumErr += err; nErr++; }
    else if (teleAt >= 0 && now - teleAt <= 600 && recovered < 0 && err < 2) recovered = now - teleAt;
    if (f === 90) lead = me.x - hostP.x;
    if (f === 959) medErr = err;
  }
  ok('本地角色在输入当帧就移动（不等快照）', firstMove > 0.05, '首帧位移 ' + firstMove.toFixed(4) + 'm');
  ok('预测领先主机（输入还在路上）', lead > 0.3 && lead < 1.5, '领先 ' + lead.toFixed(2) + 'm');
  ok('预测误差有界', maxErr < 2.5, '最大 ' + maxErr.toFixed(2) + 'm，平均 ' + (sumErr / nErr).toFixed(2) + 'm');
  ok('校正始终平滑（无瞬移）', maxCorr < 0.35, '最大单帧校正 ' + maxCorr.toFixed(3) + 'm');
  ok('中等误差平滑拉回', medCorr > 0 && medCorr < 0.35 && medErr < 1.5, '单帧最多 ' + medCorr.toFixed(3) + 'm，1 秒后误差 ' + medErr.toFixed(2) + 'm');
  ok('主机瞬移后很快对齐', recovered >= 0 && recovered < 500, recovered.toFixed(0) + 'ms');
  ok('输入发送被节流', sends <= 16 * nc.INPUT_HZ + 8, sends + ' 次 / 16 秒');

  /* ------------------------------------------------------------ 4. 快照瘦身往返 + 包体 */
  console.log('[4] 快照瘦身往返（真实对局 90 秒）');
  const s2 = new Sim({ players: [{ id: 1, name: 'a', char: 0 }, { id: 2, name: 'b', char: 2 }], hostId: 1, seed: 2025, view: { hw: 14, hd: 26 } });
  const F1 = newFrame(), F2 = newFrame(), st2 = nc.newSlimState(), us2 = nc.newUnslimState();
  const r10 = (v) => Math.round(v * 10);
  const legacy = (s) => ({ t: 's', k: s.k, ms: s.ms, ps: s.ps, go: s.go, lv: s.lv, kl: s.kl, gd: s.gd, bo: s.bo,
    P: s.P.map((p) => [p[0], r10(p[1]), r10(p[2]), p[3], p[4], p[5], p[6], p[7], p[8], p[9]]),
    E: s.E.map((e) => [e[0], e[1], r10(e[2]), r10(e[3]), e[4], e[5]]), B: s.B.map((b) => [r10(b[0]), r10(b[1]), r10(b[2]), r10(b[3]), b[4]]),
    G: s.G.map((g) => [r10(g[0]), r10(g[1]), g[2]]), J: s.J.map((j) => [j[0], r10(j[1]), r10(j[2]), r10(j[3]), r10(j[4]), r10(j[5])]),
    Z: s.Z.map((z) => [z[0], r10(z[1]), r10(z[2]), r10(z[3]), z[4]]), U: s.U.map((u) => [u[0], u[1], r10(u[2]), r10(u[3]), u[4], u[5]]), F: s.F });
  const cmp = (A, B) => {
    if (A.nP !== B.nP || A.nE !== B.nE || A.nB !== B.nB || A.nG !== B.nG || A.nJ !== B.nJ || A.nZ !== B.nZ || A.nU !== B.nU) return Infinity;
    for (let i = 0; i < A.nP; i++) { const n = i * 10; if (A.P[n] !== B.P[n] || A.P[n + 4] !== B.P[n + 4] || A.P[n + 9] !== B.P[n + 9] || A.P[n + 6] !== B.P[n + 6]) return Infinity; }
    for (let i = 0; i < A.nE; i++) { const n = i * 6; if (A.E[n] !== B.E[n] || A.E[n + 1] !== B.E[n + 1] || A.E[n + 5] !== B.E[n + 5]) return Infinity; }
    for (let i = 0; i < A.nU; i++) { const n = i * 6; if (A.U[n] !== B.U[n] || A.U[n + 1] !== B.U[n + 1] || A.U[n + 5] !== B.U[n + 5]) return Infinity; }
    let m = 0;
    const d = (X, Y, n, s, i0, i1) => { for (let i = 0; i < n; i++) for (let j = i0; j <= i1; j++) m = Math.max(m, Math.abs(X[i * s + j] - Y[i * s + j])); };
    d(A.P, B.P, A.nP, 10, 1, 2); d(A.E, B.E, A.nE, 6, 2, 3); d(A.B, B.B, A.nB, 5, 0, 1); d(A.G, B.G, A.nG, 3, 0, 1); d(A.J, B.J, A.nJ, 6, 1, 2); d(A.Z, B.Z, A.nZ, 5, 1, 2); d(A.U, B.U, A.nU, 6, 2, 3);
    return m;
  };
  let oldB = 0, fullB = 0, slimB = 0, maxSlim = 0, n = 0, worst = 0, twoDec = true, keyOk = true;
  for (let i = 0; i < 60 * 90; i++) {
    for (const p of s2.players) {
      p.inv = 1e9; if (p.choosing) { s2.pick(p.id, 0); continue; }
      const a = i / 50 + p.id; s2.setInput(p.id, Math.cos(a), Math.sin(a));
    }
    s2.step(1 / 60);
    if (i % 3) continue;
    const full = s2.snapshot(), slim = nc.slimSnapshot(full, st2);
    s2.writeFrame(F1); decodeSnapshot(nc.unslimSnapshot(slim, us2), F2);
    worst = Math.max(worst, cmp(F1, F2));
    const jl = JSON.stringify(legacy(full)).length, js = JSON.stringify(slim).length;
    oldB += jl; fullB += JSON.stringify(full).length; slimB += js; maxSlim = Math.max(maxSlim, js); n++;
    for (const p of full.P) if (!near(p[1] * 100, Math.round(p[1] * 100), 1e-6) || !near(p[2] * 100, Math.round(p[2] * 100), 1e-6)) twoDec = false;
    if ((n - 1) % nc.KEY_EVERY === 0 ? slim.f !== 1 || slim.P.some((p) => p.length !== 10) || slim.E.some((e) => e.length !== 6) : slim.f !== 0) keyOk = false;
  }
  ok('坐标保留两位小数', twoDec);
  ok('关键帧节奏正确（每 ' + nc.KEY_EVERY + ' 份一条完整快照）', keyOk);
  ok('精简 → 还原 → 解码 与主机渲染帧一致', worst < 0.02, '最大偏差 ' + worst.toFixed(4) + 'm');
  const kOld = oldB / n * 15 / 1024, kNew = slimB / n * nc.SNAP_HZ / 1024, kFull = fullB / n * nc.SNAP_HZ / 1024;
  ok('单包体积明显变小', slimB / n < fullB / n * 0.8, '旧格式 ' + (oldB / n).toFixed(0) + ' B/包 → 新格式 ' + (slimB / n).toFixed(0) + ' B/包（最大 ' + maxSlim + ' B）');
  console.log('    带宽：旧 15Hz ' + kOld.toFixed(1) + ' KB/s → 新 20Hz ' + kNew.toFixed(1) + ' KB/s（若 20Hz 不精简：' + kFull.toFixed(1) + ' KB/s）');

  /* ------------------------------------------------------------ 5. 节流与 Ping 分级 */
  console.log('[5] 输入节流 / Ping 分级');
  let n1 = 0, t = 1e9, x = 1, sx = 1;
  for (let f = 0; f < 120; f++) { t += DT; if (nc.shouldSendInput(x !== sx, t)) { t = 0; sx = x; n1++; } }
  ok('输入不变时不超过 30Hz', n1 <= 61 && n1 >= 59, n1 + ' 次 / 2 秒');
  ok('输入变化时立即发送', nc.shouldSendInput(true, 0) === true && nc.shouldSendInput(false, nc.INPUT_MS) === true && nc.shouldSendInput(false, nc.INPUT_MS - 1) === false);
  ok('Ping 质量分级', nc.pingQuality(50) === 0 && nc.pingQuality(79.9) === 0 && nc.pingQuality(80) === 1 && nc.pingQuality(179.9) === 1 && nc.pingQuality(180) === 2 && nc.pingQuality(0) === -1);

  console.log('\n' + (fails ? '失败 ' + fails + ' / ' + total : '全部通过 ' + total + ' / ' + total));
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
