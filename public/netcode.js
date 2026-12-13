// 草原怪潮 — 联机延迟优化（纯函数 / 无 DOM / 无依赖，可在 Node 里直接单测）
// 预测：本地玩家按与主机相同的速度规则即时移动，快照到达后平滑校正，误差过大才直接对齐；
// 插值：敌人 / 队友 / 弹幕 / 召唤物在缓冲里包住「渲染时间」的两份快照之间插值（渲染时间落后最新快照约 100ms），不出现瞬移抖动；
// 瘦身：快照 20Hz，坐标保留两位小数，未变化的字段省略（每 20 份快照发一条完整关键帧兜底）。
// 帧布局与 sim.js 的 newFrame 保持一致：P=10 E=6 B=5 G=3 J=6 Z=5 U=6（每条记录的前两个数是坐标）。

export const SNAP_HZ = 20;                 // 快照频率（15 → 20Hz）
export const SNAP_MS = 1000 / SNAP_HZ;
export const INTERP_MS = 100;              // 插值延迟：渲染时间落后最新快照的时间
export const INPUT_HZ = 30;                // 输入发送上限（方向变化立即发送，不变时最多 30Hz）
export const INPUT_MS = 1000 / INPUT_HZ;
export const KEY_EVERY = 60;               // 关键帧间隔拉长（原20@30Hz=0.66s一发大包）               // 每 20 份快照（1 秒）发一条完整关键帧，防止两端缓存漂移
export const SNAP_ERR = 4;                 // 预测误差超过这个距离（米）直接对齐，否则平滑拉回
export const LEAD_TOL = 0.2;               // 移动时输入在途造成的正常领先量（秒 × 速度）不校正，避免匀速跑时被「橡皮筋」拖慢
export const STILL_TOL = 0.25;             // 站立时只容忍这么点误差
export const PING_GOOD = 80, PING_FAIR = 180;

const SP = 10, SE = 6, SB = 5, SG = 3, SJ = 6, SZ = 5, SU = 6;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const r1 = (v) => Math.round(v * 10) / 10;   // 速度 / 高度：一位小数就够
const EMPTY = [];

/* 坐标保留两位小数 */
export function q2(v) { return Math.round(v * 100) / 100; }

/* 延迟质量：0 绿（<80ms）/ 1 黄（<180ms）/ 2 红 / -1 未知 */
export function pingQuality(ms) { return !(ms > 0) ? -1 : ms < PING_GOOD ? 0 : ms < PING_FAIR ? 1 : 2; }

/* 输入节流：方向变了立刻发，否则最多 INPUT_HZ */
export function shouldSendInput(changed, sinceMs) { return changed || sinceMs >= INPUT_MS; }

/* ------------------------------------------------------------------ 本地预测 */
const _d = { x: 0, z: 0 };
/* 输入归一化（与主机一致：长度超过 1 时按单位向量处理），返回共享对象，用完即弃 */
export function inputDir(ix, iz) { const l = Math.hypot(ix, iz); _d.x = l > 1 ? ix / l : ix; _d.z = l > 1 ? iz / l : iz; return _d; }

/* 本地玩家按主机速度规则前进一步 */
export function predictMove(P, ix, iz, dt, lim) {
  const d = inputDir(ix, iz);
  P.x = clamp(P.x + d.x * P.speed * dt, -lim, lim);
  P.z = clamp(P.z + d.z * P.speed * dt, -lim, lim);
}

/* 快照校正：把本地位置平滑拉向「主机位置 + 延迟期间按当前输入走过的路程」；误差过大直接对齐。返回误差距离 */
export function reconcile(P, ix, iz, gapS, dt, rate) {
  const d = inputDir(ix, iz);
  const ex = P.tx + d.x * P.speed * gapS - P.x, ez = P.tz + d.z * P.speed * gapS - P.z;
  const err = Math.hypot(ex, ez), tol = (d.x || d.z) ? P.speed * LEAD_TOL : STILL_TOL;
  if (err > SNAP_ERR) { P.x += ex; P.z += ez; }
  else if (err > tol) { const k = Math.min(1, dt * (rate || 6)) * (err - tol) / err; P.x += ex * k; P.z += ez * k; }
  return err;
}

/* ------------------------------------------------------------------ 插值缓冲 */
function fit(a, n) { if (a.length >= n) return a; const b = new Float32Array(n); b.set(a); return b; }

export class InterpBuffer {
  constructor(mkFrame, depth) {
    this.mk = mkFrame; this.depth = depth || 7; this.fr = []; this.out = mkFrame();   // 7 份 = 300ms 历史：渲染时间落后约 150ms 时仍留有 2 份余量
    this.rt = -1; this.primed = false; this.gapMs = INTERP_MS; this.fxPending = false; this.idx = new Map();
  }
  clear() { this.fr.length = 0; this.rt = -1; this.primed = false; this.fxPending = false; }
  get ready() { return this.primed; }

  /* 收到一份快照：解码进最旧的缓冲槽并轮换到队尾（m 为已还原的完整快照，decode(m, F)）。冷启动时先等一条关键帧 */
  push(m, decode, nowMs) {
    if (!this.primed) { if (m.f !== 1) return false; this.primed = true; }
    let slot;
    if (this.fr.length < this.depth) { slot = this.mk(); this.fr.push(slot); }
    else { slot = this.fr.shift(); this.fr.push(slot); }
    decode(m, slot);
    slot.at = nowMs || 0;
    if (this.fr.length === 1) this.rt = slot.ms - INTERP_MS - SNAP_MS / 2;   // 首帧落后 125ms，稳态在 92–125ms 之间循环（平均约 108ms）
    this.fxPending = true;
    return true;
  }

  /* 每帧调用：推进渲染时间并生成插值帧；返回 this.out（没有快照时返回 null） */
  sample(dtMs, rttMs, nowMs) {
    const fr = this.fr, n = fr.length, o = this.out;
    if (!n) return null;
    // 渲染时间按真实时间推进，并缓慢收敛到「落后最新快照约 125ms（平均）」：丢包 / 抖动后自动追回或放慢，只调时间流速，
    // 位置始终是「包住渲染时间的两份快照」之间的线性插值，所以不会出现瞬移
    const newest = fr[n - 1];
    this.rt += dtMs * (1 + clamp((newest.ms - this.rt - INTERP_MS - SNAP_MS / 2) / 400, -0.25, 0.25));
    if (this.rt > newest.ms) this.rt = newest.ms;      // 缓冲耗尽（主机暂停 / 断流）：停在最新一份，不外推
    const floor = n > 1 ? fr[1].ms : fr[0].ms;
    if (this.rt < floor) this.rt = floor;              // 保证下一份快照轮换后仍能取到包住渲染时间的两份
    let i = n - 2; while (i >= 0 && fr[i].ms > this.rt) i--;
    const a = i >= 0 ? fr[i] : null, b = a ? fr[i + 1] : fr[0];
    const al = a && b.ms > a.ms ? clamp((this.rt - a.ms) / (b.ms - a.ms), 0, 1) : 1;
    this.gapMs = clamp((nowMs || 0) - newest.at + (rttMs || 0) / 2 + newest.ms - this.rt, 0, 400);   // 渲染时间 → 主机当前时间的差距
    o.ms = this.rt; o.ps = newest.ps; o.go = newest.go; o.lv = newest.lv; o.kl = newest.kl; o.gd = newest.gd; o.bo = newest.bo;

    // 实体数据取「包住渲染时间」的两份快照（a → b），坐标在两者之间插值；标量（HUD / 暂停 / 结束）取最新一份
    const bP = b.P, aP = a ? a.P : null, oP = o.P = fit(o.P, b.nP * SP);
    for (let i = 0, k = 0; i < b.nP; i++, k += SP) {
      const s = i * SP;
      for (let j = 0; j < SP; j++) oP[k + j] = bP[s + j];
      if (aP) for (let j = 0; j < a.nP; j++) { const t = j * SP; if (aP[t] === bP[s]) { oP[k + 1] = aP[t + 1] + (bP[s + 1] - aP[t + 1]) * al; oP[k + 2] = aP[t + 2] + (bP[s + 2] - aP[t + 2]) * al; break; } }
    }
    o.nP = b.nP;
    // 外推：快照迟到（缓冲耗尽）时按最近两帧速度继续推远程玩家/敌人，最多 300ms，不站桩
    const ageMs = (nowMs || 0) - newest.at;
    if (a && b === newest && ageMs > 60) {
      const ext = Math.min(ageMs - 60, 300) / 1000, span = Math.max(1, b.ms - a.ms) / 1000;
      for (let i = 0, k = 0; i < b.nP; i++, k += SP) {
        const s = i * SP;
        for (let j = 0; j < a.nP; j++) { const t = j * SP; if (aP[t] === bP[s]) {
          let vx = (bP[s + 1] - aP[t + 1]) / span, vz = (bP[s + 2] - aP[t + 2]) / span;
          const sp = Math.hypot(vx, vz); if (sp > 14) { vx *= 14 / sp; vz *= 14 / sp; }
          oP[k + 1] += vx * ext; oP[k + 2] += vz * ext; break; } }
      }
    }

    // 敌人（按 id 匹配；新出现 / 消失的按较新一份处理）
    const bE = b.E, idx = this.idx; idx.clear();
    if (a) for (let i = 0; i < a.nE; i++) idx.set(a.E[i * SE], i);
    const oE = o.E = fit(o.E, b.nE * SE);
    for (let i = 0, k = 0; i < b.nE; i++, k += SE) {
      const s = i * SE, j = idx.get(bE[s]);
      for (let q = 0; q < SE; q++) oE[k + q] = bE[s + q];
      if (j !== undefined) { const t = j * SE; oE[k + 2] = a.E[t + 2] + (bE[s + 2] - a.E[t + 2]) * al; oE[k + 3] = a.E[t + 3] + (bE[s + 3] - a.E[t + 3]) * al; }
    }
    o.nE = b.nE;
    if (a && b === newest && ageMs > 60) {
      const ext = Math.min(ageMs - 60, 300) / 1000, span = Math.max(1, b.ms - a.ms) / 1000;
      for (let i = 0, k = 0; i < b.nE; i++, k += SE) {
        const j = idx.get(bE[k]); if (j === undefined) continue; const t = j * SE;
        let vx = (bE[k + 2] - a.E[t + 2]) / span, vz = (bE[k + 3] - a.E[t + 3]) / span;
        const sp = Math.hypot(vx, vz); if (sp > 10) { vx *= 10 / sp; vz *= 10 / sp; }
        oE[k + 2] += vx * ext; oE[k + 3] += vz * ext;
      }
    }

    // 弹幕 / 武器飞弹 / 法阵 / 召唤物：按下标匹配，位移过大（说明下标错位）就退回较新一份
    o.B = lerpIdx(o.B, b.B, a ? a.B : null, b.nB, a ? a.nB : 0, SB, al, 0, 1, 2, 3);
    o.nB = b.nB;
    o.J = lerpIdx(o.J, b.J, a ? a.J : null, b.nJ, a ? a.nJ : 0, SJ, al, 1, 2, 3, 4);
    o.nJ = b.nJ;
    o.Z = lerpIdx(o.Z, b.Z, a ? a.Z : null, b.nZ, a ? a.nZ : 0, SZ, al, 1, 2, 3, 3);
    o.nZ = b.nZ;
    o.U = lerpIdx(o.U, b.U, a ? a.U : null, b.nU, a ? a.nU : 0, SU, al, 2, 3, 4, 4);
    o.nU = b.nU;

    // 宝石基本静止，直接取较新一份
    o.G = fit(o.G, b.nG * SG);
    for (let i = 0, k = b.nG * SG; i < k; i++) o.G[i] = b.G[i];
    o.nG = b.nG;

    o.F = this.fxPending ? newest.F : EMPTY;   // 特效事件每份快照只投递一次
    this.fxPending = false;
    return o;
  }
}

/* 按下标插值位置字段（i0/i1），并用位移上限识别下标错位 */
function lerpIdx(oA, bA, aA, nB, nA, stride, al, i0, i1, v0, v1) {
  const out = fit(oA, nB * stride);
  for (let i = 0, k = 0; i < nB; i++, k += stride) {
    for (let j = 0; j < stride; j++) out[k + j] = bA[k + j];
    if (i >= nA) continue;
    const dx = bA[k + i0] - aA[k + i0], dz = bA[k + i1] - aA[k + i1];
    if (dx * dx + dz * dz > 36) continue;   // 两份快照间位移超过 6 米：不是同一个物体
    out[k + i0] = aA[k + i0] + dx * al; out[k + i1] = aA[k + i1] + dz * al;
    if (v0 !== i0) out[k + v0] = aA[k + v0] + (bA[k + v0] - aA[k + v0]) * al;
    if (v1 !== i1 && v1 !== v0) out[k + v1] = aA[k + v1] + (bA[k + v1] - aA[k + v1]) * al;
  }
  return out;
}

/* ------------------------------------------------------------------ 快照瘦身（主机端） */
const TOP = ['ps', 'go', 'lv', 'kl', 'gd'];
export function newSlimState() { return { n: 0, top: {}, P: new Map(), E: new Map(), U: new Map(), G: [] }; }

/* 输入完整快照 s，输出精简快照（不修改 s）。st 为主机端缓存 */
export function slimSnapshot(s, st, view) {
  // 兴趣管理：view={x,z,r} 时只同步半径内实体（玩家全发）；远处敌人/弹幕/宝石不占带宽
  if (view) {
    const r2 = view.r * view.r, near = (x, z) => { const dx = x - view.x, dz = z - view.z; return dx * dx + dz * dz <= r2; };
    s = Object.assign({}, s, {
      E: s.E.filter((e) => near(e[2], e[3])),
      B: s.B.filter((b) => near(b[0], b[1])).sort((a, b) => ((a[0]-view.x)**2+(a[1]-view.z)**2) - ((b[0]-view.x)**2+(b[1]-view.z)**2)).slice(0, 140),
      J: s.J.filter((j) => near(j[1], j[2])),
      Z: s.Z.filter((z) => near(z[1], z[2])),
      U: s.U.filter((u) => near(u[2], u[3])),
      G: s.G.filter((g) => near(g[0], g[1])),
      F: s.F.filter((f) => typeof f[1] !== 'number' || typeof f[2] !== 'number' || near(f[1], f[2])),
    });
    st.viewG = true;
  }
  const key = st.n++ % KEY_EVERY === 0;
  const o = { t: 's', k: s.k, ms: s.ms, f: key ? 1 : 0 };
  for (const f of TOP) {
    const j = JSON.stringify(s[f]);
    if (key || j !== st.top[f]) { o[f] = s[f]; st.top[f] = j; }
  }
  o.bo = s.bo || 0;
  // 玩家：maxHp / char 不变时省略
  const pm = new Map();
  o.P = s.P.map((p) => {
    const k = p[4] * 64 + p[9]; pm.set(p[0], k);
    if (!key && st.P.get(p[0]) === k) return [p[0], p[1], p[2], p[3], p[5], p[6], p[7], p[8]];
    return p;
  });
  st.P = pm;
  // 敌人：type / hp / flags 不变时只发 id 与坐标
  const em = new Map();
  o.E = s.E.map((e) => {
    const k = (e[1] * 1048576 + (e[4] >> 4)) * 128 + e[5];   // hp 按 16 分桶：小掉血不触发全量记录 em.set(e[0], k);
    if (!key && st.E.get(e[0]) === k) return [e[0], e[2], e[3]];
    return e;
  });
  st.E = em;
  // 召唤物：类型 / 主人不变时省略
  const um = new Map();
  o.U = s.U.map((u) => {
    const k = u[1] * 64 + u[5]; um.set(u[0], k);
    if (!key && st.U.get(u[0]) === k) return [u[0], u[2], u[3], u[4]];
    return u;
  });
  st.U = um;
  // 宝石：静止的宝石不重发，只发有变化 / 新增的下标
  const G = s.G, pg = st.G, g = [];
  if (st.viewG) { st.gemN = (st.gemN || 0) + 1; if (st.gemN % 3 === 1 || key) { for (let i = 0; i < G.length; i++) g.push([i, G[i][0], G[i][1], G[i][2]]); o.G = g; o.nG = G.length; } else { o.G = []; o.nG = -1; } }
  for (let i = 0; !st.viewG && i < G.length; i++) {
    const k = Math.round(G[i][0] * 100) * 1e8 + Math.round(G[i][1] * 100) * 1e4 + Math.round(G[i][2] * 10);
    if (key || i >= pg.length || pg[i] !== k) { g.push([i, G[i][0], G[i][1], G[i][2]]); pg[i] = k; }
  }
  if (!st.viewG) { pg.length = G.length; o.G = g; o.nG = G.length; }
  // 弹幕 / 飞弹：位置两位小数，速度与高度一位小数
  o.B = s.B.map((b) => [b[0], b[1], r1(b[2]), r1(b[3]), b[4]]);
  o.J = s.J.map((j) => [j[0], j[1], j[2], r1(j[3]), r1(j[4]), r1(j[5])]);
  o.Z = s.Z; o.F = s.F;
  return o;
}

/* ------------------------------------------------------------------ 快照还原（客户端） */
export function newUnslimState() {
  return { top: { ps: 0, go: 0, lv: [1, 0, 5], kl: 0, gd: 0 }, P: new Map(), E: new Map(), U: new Map(), G: [], out: { P: [], E: [], B: [], G: [], J: [], Z: [], U: [], F: [] } };
}

/* 把精简快照还原成 decodeSnapshot 认识的完整快照（省略的字段沿用上一份的缓存） */
export function unslimSnapshot(m, st) {
  const o = st.out, t = st.top;
  if (m.ps !== undefined) t.ps = m.ps;
  if (m.go !== undefined) t.go = m.go;
  if (m.lv !== undefined) t.lv = m.lv;
  if (m.kl !== undefined) t.kl = m.kl;
  if (m.gd !== undefined) t.gd = m.gd;
  o.t = 's'; o.f = m.f; o.ms = m.ms; o.k = m.k; o.ps = t.ps; o.go = t.go; o.lv = t.lv; o.kl = t.kl; o.gd = t.gd; o.bo = m.bo ? m.bo : null;
  o.P = m.P.map((p) => {
    if (p.length >= 10) { st.P.set(p[0], p); return p; }
    const c = st.P.get(p[0]);
    return c ? [p[0], p[1], p[2], p[3], c[4], p[4], p[5], p[6], p[7], c[9]] : [p[0], p[1], p[2], p[3], 1, 0, p[4], p[5], p[6], 0];
  });
  o.E = m.E.map((e) => {
    if (e.length >= 6) { st.E.set(e[0], e); return e; }
    const c = st.E.get(e[0]);
    return c ? [e[0], c[1], e[1], e[2], c[4], c[5]] : [e[0], 0, e[1], e[2], 1, 0];
  });
  o.U = m.U.map((u) => {
    if (u.length >= 6) { st.U.set(u[0], u); return u; }
    const c = st.U.get(u[0]);
    return c ? [u[0], c[1], u[1], u[2], u[3], c[5]] : [u[0], 0, u[1], u[2], u[3], 0];
  });
  const G = st.G, n = m.nG === undefined || m.nG < 0 ? G.length : m.nG;
  for (const g of m.G) G[g[0]] = [g[1], g[2], g[3]];
  G.length = n;
  for (let i = 0; i < n; i++) if (!G[i]) G[i] = [0, 0, 0];   // 兜底：正常不会缺
  o.G = G;
  o.B = m.B || EMPTY; o.J = m.J || EMPTY; o.Z = m.Z || EMPTY; o.F = m.F || EMPTY;
  return o;
}
