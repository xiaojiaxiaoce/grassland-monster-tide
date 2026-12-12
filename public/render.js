// 草原怪潮 — Three.js 渲染层（低多边形 2.5D、实例化批渲染、特效池）
// 所有敌人 / 宝石 / 弹幕 / 粒子 / 线段特效都走 InstancedMesh；伤害数字用 HTML 池。
import * as THREE from 'three';
import { ARENA, CHARS, ENEMIES, DECOR, TAU, computeStats, weaponStats } from './data.js';
import { swordPhase, swordRadius, laserAngle, laserLen, wardAngle, wardRadius, droneAngle, frostRadius } from './sim.js';

/* ------------------------------------------------------------------ 画质档位 */
const QUALITY_KEY = 'grass-quality';   // localStorage 键；默认「均衡」
const QUALITY = {
  smooth: { name: 'smooth', label: '流畅', dpr: 1.25, particles: 300, shadows: false },
  balanced: { name: 'balanced', label: '均衡', dpr: 1.75, particles: 600, shadows: false },
  ultra: { name: 'ultra', label: '精美', dpr: 2, particles: 900, shadows: true },
};
const QUALITY_ALIAS = { 流畅: 'smooth', 均衡: 'balanced', 精美: 'ultra', low: 'smooth', mid: 'balanced', high: 'ultra' };
function readQuality() {
  let url = null, saved = null;
  try { url = new URLSearchParams(window.location.search).get('quality'); } catch (e) { /* ignore */ }
  const u = QUALITY[url] ? url : QUALITY_ALIAS[url];
  if (u) return { name: u, forced: true };   // ?quality=ultra|balanced|smooth 强制覆盖
  try { saved = window.localStorage.getItem(QUALITY_KEY); } catch (e) { /* ignore */ }
  const s = QUALITY[saved] ? saved : QUALITY_ALIAS[saved];
  return { name: s || 'balanced', forced: false };
}
function skyTexture() {   // 蓝天渐变背景
  const c = document.createElement('canvas'); c.width = 8; c.height = 256;
  const g = c.getContext('2d'), gr = g.createLinearGradient(0, 0, 0, 256);
  gr.addColorStop(0, '#2c8ce8'); gr.addColorStop(0.42, '#62baf6'); gr.addColorStop(0.78, '#b9e4ff'); gr.addColorStop(1, '#eaf8ff');
  g.fillStyle = gr; g.fillRect(0, 0, 8, 256);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

const MAXE = 340;
const LIGHT_DIR = new THREE.Vector3(-30, 60, 20).normalize();   // 阳光方向（目标点 → 光源），阴影相机沿此方向
const _o = new THREE.Object3D(), _c = new THREE.Color(), _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _e = new THREE.Euler();
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const ELEM_RGB = { 0: [0.95, 0.92, 0.85], 1: [1, 0.5, 0.15], 2: [0.5, 0.85, 1], 3: [1, 0.95, 0.4], 4: [0.45, 0.95, 0.4], 5: [0.8, 0.6, 1] };
const DEATH_RGB = [[1, 0.25, 0.3], [0.15, 0.85, 0.8], [0.45, 0.3, 1], [1, 0.35, 0.7], [0.6, 0.95, 0.25], [0.78, 0.95, 0.35], [0.9, 0.15, 0.25], [0.4, 0.3, 1], [0.8, 0.2, 0.85], [0.3, 0.25, 0.75]];   // 与敌人糖果色模型一致
// 敌人动画参数（下标 = 类型）：[步频, 颠簸高度, 左右摇摆, 挤压幅度, 悬浮高度, 悬浮浮动, 悬浮频率]
const ENEMY_ANIM = [[9, 0.07, 0.16, 0.07, 0, 0, 0], [22, 0, 0.06, 0.1, 0.25, 0.16, 9], [5, 0.05, 0.08, 0.04, 0, 0, 0], [6.5, 0.04, 0.12, 0.05, 0, 0, 0], [6, 0.2, 0.05, 0.13, 0, 0, 0], [10, 0.16, 0.08, 0.12, 0, 0, 0],
  [3.6, 0.1, 0.06, 0.04, 0, 0, 0], [2, 0, 0.04, 0.03, 0.5, 0.2, 2], [3, 0, 0.03, 0.05, 0.15, 0, 0], [2.4, 0.05, 0.04, 0.03, 0.4, 0.25, 1.6]];

/* ------------------------------------------------------------------ 几何拼搭 */
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cyl = (rt, rb, h, seg = 6) => new THREE.CylinderGeometry(rt, rb, h, seg);
const cone = (r, h, seg = 6) => new THREE.ConeGeometry(r, h, seg);
const ico = (r, det = 0) => new THREE.IcosahedronGeometry(r, det);
const icoF = (r, det = 0) => { const g = new THREE.IcosahedronGeometry(r, det); g.computeVertexNormals(); return g; };   // 平面着色（低模棱角感）
const sph = (r) => new THREE.SphereGeometry(r, 8, 6);

/* 圆润卡通几何（去像素化）：高细分 + 平滑法线，全部由球 / 椭球 / 胶囊 / 圆柱 / 圆锥 / 圆环拼成 */
const SEG_OF = { smooth: 0.8, balanced: 1, ultra: 1.25 };
let SEG = 1;                                                    // 画质档位细分倍率（流畅 0.8 / 均衡 1 / 精美 1.3）
const sg = (n) => Math.max(6, Math.round(n * SEG));
const sphS = (r, w = 16, h = 12) => new THREE.SphereGeometry(r, sg(w), sg(h));
const ell = (w, h, d) => new THREE.SphereGeometry(0.5, sg(16), sg(12)).scale(w, h, d);          // 圆角「盒子」→ 椭球
const cylS = (rt, rb, h, seg = 18) => new THREE.CylinderGeometry(rt, rb, h, sg(seg));
const discZ = (r, h, seg = 24) => new THREE.CylinderGeometry(r, r, h, sg(seg)).rotateX(Math.PI / 2);   // 轴朝 Z 的圆盘（盾 / 齿轮）
const coneS = (r, h, seg = 16) => new THREE.ConeGeometry(r, h, sg(seg));
const torS = (R, r, arc = TAU, seg = 28, tube = 10) => new THREE.TorusGeometry(R, r, sg(tube), sg(seg), arc);
const ringH = (R, r, seg = 28) => new THREE.TorusGeometry(R, r, sg(10), sg(seg)).rotateX(Math.PI / 2);  // 水平圆环（腰带 / 帽檐 / 领口）
const dome = (r, cut = 0.5) => new THREE.SphereGeometry(r, sg(20), sg(10), 0, TAU, 0, Math.PI * cut);     // 半球 / 穹顶（头盔 / 安全帽）
function capGeo(r, len, seg = 16) {                             // 胶囊 = 圆柱 + 两端球（平滑法线）
  const h = Math.max(6, sg(seg) >> 1);
  const a = cylS(r, r, len, seg).toNonIndexed(), b = sphS(r, seg, h).translate(0, len / 2, 0).toNonIndexed(), c = sphS(r, seg, h).translate(0, -len / 2, 0).toNonIndexed();
  const n = a.attributes.position.count + b.attributes.position.count + c.attributes.position.count;
  const g = new THREE.BufferGeometry(), pos = new Float32Array(n * 3), nor = new Float32Array(n * 3); let o = 0;
  for (const p of [a, b, c]) { pos.set(p.attributes.position.array, o * 3); nor.set(p.attributes.normal.array, o * 3); o += p.attributes.position.count; }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return g;
}
const smileGeo = (w) => torS(w, w * 0.22, Math.PI).rotateX(Math.PI).rotateY(Math.PI / 2);   // 微笑弧线（下半圆弧，位于 YZ 平面 → 朝 +X）
function xf(ps, x, y, z, rx = 0, ry = 0, rz = 0) {               // 把一组已上色的部件整体平移 + 旋转（武器挂点 / 盾牌朝向）
  const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1));
  return ps.map((g) => g.applyMatrix4(m));
}

function part(geo, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz)));
  const n = g.attributes.position.count, col = new Float32Array(n * 3);
  _c.set(color);
  for (let i = 0; i < n; i++) { col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}
function merge(parts) {
  let total = 0;
  for (const p of parts) total += p.attributes.position.count;
  const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), col = new Float32Array(total * 3);
  let o = 0;
  for (const p of parts) {
    pos.set(p.attributes.position.array, o * 3); nor.set(p.attributes.normal.array, o * 3); col.set(p.attributes.color.array, o * 3);
    o += p.attributes.position.count;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

/* 敌人模型（全部朝 +X；下标与 data.js 的 ENEMIES 一致）—— 圆润糖果色：球 / 椭球 / 胶囊 / 圆柱 / 圆锥拼装，平滑着色 */
function enemyGeo(t) {
  const hi = t >= 6;                                              // Boss 实例少 → 更高细分
  const S = (r, w, h) => sphS(r, w || (hi ? 26 : 12), h || (hi ? 18 : 9));
  const E = (r) => sphS(r, 8, 6);
  const C = (rt, rb, h, seg) => cylS(rt, rb, h, seg || (hi ? 28 : 16));
  const K = (r, h, seg) => coneS(r, h, seg || (hi ? 18 : 10));
  const T = (R, r) => torS(R, r);
  const CP = (r, len, seg) => capGeo(r, len, seg || (hi ? 16 : 10));
  const white = 0xffffff, ink = 0x241033;
  const eyes = (x, y, z, s = 1, c = white, p = ink) => [   // 眼白 + 瞳孔 + 高光（左右各一）
    part(E(0.11 * s), c, x, y, z, 0, 0, 0, 0.6, 1.1, 1), part(E(0.11 * s), c, x, y, -z, 0, 0, 0, 0.6, 1.1, 1),
    part(E(0.055 * s), p, x + 0.07 * s, y, z * 0.97, 0, 0, 0, 0.6, 1.2, 1), part(E(0.055 * s), p, x + 0.07 * s, y, -z * 0.97, 0, 0, 0, 0.6, 1.2, 1),
    part(E(0.026 * s), white, x + 0.1 * s, y + 0.045 * s, z * 0.86), part(E(0.026 * s), white, x + 0.1 * s, y + 0.045 * s, -z * 0.86),
  ];
  switch (t) {
    case 0: return merge([   // 腐尸：樱桃红果冻僵尸，双臂前伸
      part(ell(0.46, 0.3, 0.36), 0x7a1226, 0.04, 0.14, 0.17), part(ell(0.46, 0.3, 0.36), 0x7a1226, 0.04, 0.14, -0.17),
      part(S(0.4), 0xff2d3a, 0, 0.72, 0, 0, 0, 0, 0.95, 1.1, 1), part(S(0.27), 0xffb3a0, 0.2, 0.68, 0, 0, 0, 0, 0.7, 1, 1),
      part(S(0.33), 0xff4d5a, 0.06, 1.36, 0, 0, 0, 0, 1, 0.95, 1.05), ...eyes(0.34, 1.42, 0.14, 1.1),
      part(ell(0.07, 0.09, 0.24), white, 0.37, 1.22, 0),
      part(CP(0.075, 0.4), 0xd41e30, 0.36, 0.94, 0.4, 0, 0, 1.5), part(CP(0.075, 0.4), 0xd41e30, 0.36, 0.94, -0.4, 0, 0, 1.5),
      part(E(0.12), 0x7be0c3, 0.62, 0.98, 0.4), part(E(0.12), 0x7be0c3, 0.62, 0.98, -0.4),
      part(K(0.09, 0.26), 0x7be0c3, 0.02, 1.76, 0),
    ]);
    case 1: return merge([   // 夜蝠：青绿小身体 + 深蓝圆翼 + 粉耳
      part(S(0.3), 0x19d3c5, 0, 0.95, 0, 0, 0, 0, 1, 1.1, 1), part(S(0.2), 0x9ff5ea, 0.16, 0.9, 0, 0, 0, 0, 0.7, 1, 1),
      part(S(0.24), 0x22e3d4, 0.06, 1.36, 0), ...eyes(0.27, 1.4, 0.11, 0.9, 0xfff27a),
      part(K(0.09, 0.3), 0xff7ad9, 0.04, 1.68, 0.15, 0, 0, 0.15), part(K(0.09, 0.3), 0xff7ad9, 0.04, 1.68, -0.15, 0, 0, 0.15),
      part(ell(0.07, 0.06, 0.12), white, 0.285, 1.25, 0),
      part(ell(0.1, 0.6, 0.72), 0x2b2f77, -0.05, 1.08, 0.52, 0.5, 0, 0), part(ell(0.1, 0.6, 0.72), 0x2b2f77, -0.05, 1.08, -0.52, -0.5, 0, 0),
      part(ell(0.08, 0.38, 0.44), 0x3d43a0, -0.05, 1.3, 0.9, 0.75, 0, 0), part(ell(0.08, 0.38, 0.44), 0x3d43a0, -0.05, 1.3, -0.9, -0.75, 0, 0),
      part(CP(0.045, 0.14), 0x2b2f77, -0.1, 0.56, 0.1, 0, 0, 0.3), part(CP(0.045, 0.14), 0x2b2f77, -0.1, 0.56, -0.1, 0, 0, 0.3),
    ]);
    case 2: return merge([   // 石魔：靛紫巨岩，肩宽背生青晶
      part(ell(0.54, 0.52, 0.52), 0x341a80, 0.05, 0.25, 0.42), part(ell(0.54, 0.52, 0.52), 0x341a80, 0.05, 0.25, -0.42),
      part(S(0.75), 0x5a35d8, 0, 1.0, 0, 0, 0, 0, 0.95, 0.95, 1.25), part(S(0.4), 0x7c5cff, 0.05, 1.82, 0, 0, 0, 0, 1, 0.8, 1),
      ...eyes(0.4, 1.86, 0.16, 0.9, 0xfff27a),
      part(S(0.42), 0x4a2ab8, 0.05, 1.35, 0.82), part(S(0.42), 0x4a2ab8, 0.05, 1.35, -0.82),
      part(CP(0.24, 0.5, 12), 0x40209e, 0.12, 0.82, 1.02), part(CP(0.24, 0.5, 12), 0x40209e, 0.12, 0.82, -1.02),
      part(ell(0.64, 0.4, 0.56), 0x341a80, 0.12, 0.32, 1.02), part(ell(0.64, 0.4, 0.56), 0x341a80, 0.12, 0.32, -1.02),
      part(K(0.16, 0.6, 8), 0x5cf2ff, -0.35, 1.75, 0.3, 0, 0, 0.5), part(K(0.2, 0.8, 8), 0x5cf2ff, -0.4, 1.85, 0, 0, 0, 0.6), part(K(0.16, 0.6, 8), 0x5cf2ff, -0.35, 1.75, -0.3, 0, 0, 0.5),
      part(CP(0.07, 0.36), 0xffd23c, 0.72, 1.0, 0, Math.PI / 2, 0, 0),
    ]);
    case 3: return merge([   // 吐息者：亮粉细长脖 + 柠檬黄喷口
      part(C(0.3, 0.42, 0.5), 0xc2187a, 0, 0.25, 0), part(S(0.36), 0xff4fa8, 0, 0.75, 0, 0, 0, 0, 1, 1.25, 1),
      part(CP(0.17, 0.5), 0xff8cc8, 0.08, 1.4, 0, 0, 0, -0.25), part(S(0.3), 0xff4fa8, 0.2, 1.82, 0),
      part(C(0.2, 0.13, 0.34), 0xffe14a, 0.5, 1.8, 0, 0, 0, -1.57), part(T(0.17, 0.05), 0xffe14a, 0.67, 1.8, 0, 0, 1.57, 0),
      ...eyes(0.38, 2.02, 0.17, 0.85),
      part(K(0.1, 0.34), 0xc2187a, 0.02, 2.18, 0.14, 0, 0, 0.2), part(K(0.1, 0.34), 0xc2187a, 0.02, 2.18, -0.14, 0, 0, 0.2),
      part(E(0.1), 0x9be83a, -0.28, 0.9, 0.2), part(E(0.1), 0x9be83a, -0.3, 0.65, -0.18), part(E(0.08), 0x9be83a, -0.22, 1.15, 0),
      part(CP(0.05, 0.24), 0xc2187a, -0.4, 0.5, 0.2, 0, 0.4, 0.6), part(CP(0.05, 0.24), 0xc2187a, -0.4, 0.5, -0.2, 0, -0.4, 0.6),
    ]);
    case 4: {   // 潮泥：青柠大史莱姆，带裙边与气泡
      const p = [
        part(S(0.86, 18, 10), 0x4fc22e, 0, 0.24, 0, 0, 0, 0, 1, 0.34, 1), part(S(0.8, 18, 12), 0x9be83a, 0, 0.55, 0, 0, 0, 0, 1, 0.7, 1),
        ...eyes(0.78, 0.62, 0.3, 1.5), part(smileGeo(0.16), ink, 0.785, 0.4, 0),
        part(E(0.13), 0xd4ff7a, 0.1, 1.06, 0.2), part(E(0.09), 0xd4ff7a, -0.25, 0.98, -0.3), part(E(0.07), 0xd4ff7a, 0.35, 0.95, -0.25),
      ];
      for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU + 0.3; p.push(part(K(0.14, 0.3), 0x5fd03a, Math.cos(a) * 0.74, 0.16, Math.sin(a) * 0.74)); }
      return merge(p);
    }
    case 5: return merge([   // 小潮泥：独眼小史莱姆
      part(S(0.45, 14, 8), 0x7fd43a, 0, 0.13, 0, 0, 0, 0, 1, 0.3, 1), part(S(0.42), 0xc4f25a, 0, 0.3, 0, 0, 0, 0, 1, 0.75, 1),
      part(E(0.16), white, 0.38, 0.38, 0, 0, 0, 0, 0.6, 1.1, 1), part(E(0.08), ink, 0.46, 0.38, 0, 0, 0, 0, 0.6, 1.2, 1), part(E(0.035), white, 0.5, 0.43, 0.02),
      part(K(0.07, 0.2), 0x7fd43a, 0, 0.68, 0),
    ]);
    case 6: return merge([   // 裂潮巨兽：绯红四足巨兽，金角金刺重甲
      ...[0.9, -0.9].flatMap((x) => [0.85, -0.85].map((z) => part(CP(0.36, 0.4, 14), 0x8f1226, x, 0.56, z))),
      part(S(1.3), 0xd81f3c, 0, 1.75, 0, 0, 0, 0, 1.25, 0.8, 0.95), part(S(0.95), 0xff6b7d, 0.25, 1.4, 0, 0, 0, 0, 1.1, 0.6, 0.8),
      part(S(0.85), 0xe8324f, 1.75, 2.15, 0, 0, 0, 0, 1.1, 0.9, 1), part(S(0.5), 0xff8fa0, 2.35, 1.9, 0, 0, 0, 0, 1, 0.7, 1.1),
      ...eyes(2.42, 2.55, 0.42, 1.6, 0xfff27a, 0x3a0a12),
      part(K(0.2, 1.2), 0xffe9a8, 1.8, 3.25, 0.6, 0.45, 0, -0.35), part(K(0.2, 1.2), 0xffe9a8, 1.8, 3.25, -0.6, -0.45, 0, -0.35),
      part(S(0.62), 0x4a1020, 0.7, 2.35, 0.95), part(S(0.62), 0x4a1020, 0.7, 2.35, -0.95),
      part(K(0.2, 0.6), 0xffd23c, 0.7, 3.0, 1.15, 0.3, 0, 0), part(K(0.2, 0.6), 0xffd23c, 0.7, 3.0, -1.15, -0.3, 0, 0),
      ...[0.5, -0.1, -0.7, -1.3].map((x, i) => part(K(0.26, 0.8 - i * 0.1), 0xffd23c, x, 2.95 - i * 0.12, 0, 0, 0, 0.35)),
      part(C(0.1, 0.4, 1.8, 14), 0xb01830, -2.2, 1.9, 0, 0, 0, 1.2), part(S(0.34), 0xffd23c, -3.1, 2.3, 0),
      part(K(0.09, 0.3), white, 2.6, 1.55, 0.3, Math.PI, 0, 0), part(K(0.09, 0.3), white, 2.6, 1.55, -0.3, Math.PI, 0, 0),
    ]);
    case 7: return merge([   // 唤潮祭司：靛蓝长袍、金冠白须、宝石法杖
      part(C(0.55, 1.5, 2.6), 0x4a2fc8, 0, 1.3, 0), part(C(1.52, 1.56, 0.22), 0xffd23c, 0, 0.12, 0), part(ringH(1.52, 0.11), 0xffd23c, 0, 0.2, 0), part(C(0.62, 0.8, 0.5), 0x6a4be8, 0, 2.7, 0),
      part(S(0.72), 0xf2e8ff, 0.05, 3.35, 0), ...eyes(0.68, 3.45, 0.26, 1.3, 0x7df9ff, 0x1a0f3a),
      part(K(0.5, 1.5), white, 0.42, 2.55, 0, 0, 0, Math.PI + 0.25),
      part(C(0.62, 0.62, 0.2), 0xffd23c, 0.05, 3.95, 0), part(E(0.14), 0xff4fa0, 0.68, 3.95, 0),
      ...[0, 1, 2, 3, 4].map((i) => { const a = (i / 5) * TAU; return part(K(0.12, 0.5), 0xffd23c, 0.05 + Math.cos(a) * 0.5, 4.28, Math.sin(a) * 0.5); }),
      part(C(0.08, 0.08, 4.4), 0x8a5a2a, 0.8, 2.2, 1.25), part(S(0.3), 0x7df9ff, 0.8, 4.55, 1.25), part(T(0.42, 0.07), 0xffd23c, 0.8, 4.55, 1.25, 0, 1.57, 0),
      part(CP(0.2, 0.8), 0x6a4be8, 0.45, 2.35, 1.0, 0, 0, -1.1), part(E(0.2), 0xf2e8ff, 1.0, 2.6, 1.12),
      part(CP(0.2, 0.8), 0x6a4be8, 0.45, 2.35, -1.0, 0, 0, -1.1), part(E(0.2), 0xf2e8ff, 1.0, 2.6, -1.12),
      part(ell(0.08, 1.6, 0.5), 0x7df9ff, 1.2, 1.0, 0, 0, 0, 0.33),
    ]);
    case 8: {   // 千眼之潮：洋红巨球，主眼 + 满身副眼 + 触须
      const p = [
        part(S(1.7), 0xc22fd0, 0, 2.0, 0), part(S(1.2), 0x8f1fa0, 0, 0.7, 0, 0, 0, 0, 1.25, 0.5, 1.25),
        part(S(0.85), white, 1.25, 2.1, 0), part(S(0.48), 0xffd23c, 1.82, 2.1, 0), part(S(0.24), ink, 2.16, 2.1, 0), part(S(0.1), white, 2.33, 2.2, 0.08),
        part(T(1.0, 0.12), 0xffd23c, 0, 3.45, 0, Math.PI / 2, 0, 0),
      ];
      for (let i = 0; i < 10; i++) {
        const th = 0.55 + (i % 5) * 0.42, ph = i * 2.4, dx = Math.sin(th) * Math.cos(ph), dy = Math.cos(th), dz = Math.sin(th) * Math.sin(ph);
        if (dx > 0.7 && Math.abs(dy) < 0.55) continue;
        p.push(part(sphS(0.27, 12, 8), white, dx * 1.62, 2 + dy * 1.62, dz * 1.62), part(sphS(0.13, 10, 8), i % 2 ? 0xffd23c : ink, dx * 1.84, 2 + dy * 1.84, dz * 1.84));
      }
      for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU; p.push(part(CP(0.11, 1.0), 0x8f1fa0, Math.cos(a) * 1.5, 0.45, Math.sin(a) * 1.5, Math.sin(a) * 0.7, 0, -Math.cos(a) * 0.7)); }
      for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU + 0.3; p.push(part(K(0.2, 0.9), 0xff7ad9, Math.cos(a) * 0.9, 3.6, Math.sin(a) * 0.9, Math.sin(a) * 0.6, 0, -Math.cos(a) * 0.6)); }
      return merge(p);
    }
    default: {   // 夜潮之主：暗靛巨袍、金冠、绯红披风、浮游眼
      const p = [
        part(C(1.0, 2.4, 4.2), 0x1f1650, 0, 2.1, 0), part(C(2.44, 2.5, 0.3), 0xffd23c, 0, 0.16, 0), part(ringH(2.44, 0.16), 0xffd23c, 0, 0.28, 0),
        part(S(1.5), 0x2f2478, -0.1, 3.6, 0, 0, 0, 0, 0.9, 0.6, 1.5), part(S(1.0), 0x3a2d8f, 0.1, 4.9, 0),
        ...eyes(1.0, 5.0, 0.4, 1.5, 0xff4060, 0xfff0a0), part(E(0.2), 0x7df9ff, 1.02, 5.4, 0),
        part(ell(0.36, 3.7, 3.5), 0x8f1d3a, -1.35, 2.4, 0, 0, 0, 0.25),
        part(C(0.95, 0.95, 0.3), 0xffd23c, 0.1, 5.75, 0),
        part(S(0.8), 0xffd23c, 1.15, 3.2, 0, 0, 0, 0, 0.5, 1, 1.2), part(S(0.35), 0xff4060, 1.5, 3.2, 0),
        part(CP(0.3, 1.7), 0x2f2478, 0.6, 2.9, 1.9, 0, 0, -0.9), part(S(0.42), 0x3a2d8f, 1.55, 2.2, 1.9),
        part(CP(0.3, 1.7), 0x2f2478, 0.6, 2.9, -1.9, 0, 0, -0.9), part(S(0.42), 0x3a2d8f, 1.55, 2.2, -1.9),
        part(K(0.3, 1.2), 0xffd23c, -0.1, 4.7, 1.9, 0.5, 0, 0), part(K(0.3, 1.2), 0xffd23c, -0.1, 4.7, -1.9, -0.5, 0, 0),
      ];
      for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU; p.push(part(K(0.16, i % 2 ? 0.7 : 1.1), 0xffd23c, 0.1 + Math.cos(a) * 0.85, 6.2 + (i % 2 ? 0 : 0.15), Math.sin(a) * 0.85)); }
      for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU + 0.5, y = 1 + (i % 3) * 0.8, rr = 2.45 - (y / 4.2) * 1.4; p.push(part(sphS(0.2, 12, 8), 0x7df9ff, Math.cos(a) * rr, y, Math.sin(a) * rr)); }
      return merge(p);
    }
  }
}

/* 精英标记：悬浮金冠（套在精英敌人头顶，随身体一起摆动） */
function eliteGeo() {
  const p = [part(torS(0.34, 0.06).rotateX(Math.PI / 2), 0xffd23c, 0, 0, 0), part(sphS(0.09, 12, 10), 0xff4fa0, 0.36, 0, 0)];
  for (let i = 0; i < 5; i++) { const a = (i / 5) * TAU; p.push(part(coneS(0.08, 0.3, 12), 0xffe14a, Math.cos(a) * 0.34, 0.2, Math.sin(a) * 0.34), part(sphS(0.05, 10, 8), i % 2 ? 0x5cf2ff : 0xff4fa0, Math.cos(a) * 0.34, 0.37, Math.sin(a) * 0.34)); }
  return merge(p);
}
const ELITE_H = [1.74, 1.52, 2.08, 2.12, 1.02, 0.7];   // 各类型头顶高度（未缩放）

/* 角色骨架（8 个职业）：圆润高细分卡通人偶；头 / 手臂 / 腿各带枢轴（跑动 / 待机动画用），全部朝 +X；下标与 data.js 的 CHARS 一致 */
function charRig(i, mat) {
  const c = CHARS[i].color, skin = 0xf8d0a8, ink = 0x1b1d2e, white = 0xffffff, gold = 0xffd23c, wood = 0x8a5a2a, steel = 0xdfe8f2;
  const mesh = (parts) => { const m = new THREE.Mesh(merge(parts), mat); m.castShadow = true; return m; };
  const face = (ec = ink) => [   // 头 + 耳 + 眼白 + 瞳孔 + 高光 + 腮红 + 微笑
    part(sphS(0.33, 22, 16), skin, 0, 0.24, 0, 0, 0, 0, 1, 0.95, 1),
    part(sphS(0.062, 10, 8), skin, -0.02, 0.21, 0.315), part(sphS(0.062, 10, 8), skin, -0.02, 0.21, -0.315),
    part(sphS(0.085, 14, 10), white, 0.262, 0.27, 0.125, 0, 0, 0, 0.62, 1.2, 1), part(sphS(0.085, 14, 10), white, 0.262, 0.27, -0.125, 0, 0, 0, 0.62, 1.2, 1),
    part(sphS(0.052, 12, 8), ec, 0.305, 0.265, 0.122, 0, 0, 0, 0.6, 1.25, 1), part(sphS(0.052, 12, 8), ec, 0.305, 0.265, -0.122, 0, 0, 0, 0.6, 1.25, 1),
    part(sphS(0.023, 8, 6), white, 0.334, 0.305, 0.104), part(sphS(0.023, 8, 6), white, 0.334, 0.305, -0.104),
    part(sphS(0.06, 12, 8), 0xff9aa8, 0.235, 0.14, 0.205, 0, 0, 0, 0.55, 0.55, 1), part(sphS(0.06, 12, 8), 0xff9aa8, 0.235, 0.14, -0.205, 0, 0, 0, 0.55, 0.55, 1),
    part(smileGeo(0.05), 0x8a2f3c, 0.318, 0.15, 0),
  ];
  const torso = (top, pants, belt, buckle = gold) => [   // 上衣 + 胯 + 腰带 + 肩
    part(capGeo(0.235, 0.3, 18), top, 0, 0.93, 0, 0, 0, 0, 1, 1, 1.12),
    part(sphS(0.27, 18, 12), pants, 0, 0.6, 0, 0, 0, 0, 1, 0.62, 1.12),
    part(ringH(0.262, 0.042), belt, 0, 0.69, 0), part(sphS(0.05, 10, 8), buckle, 0.265, 0.69, 0, 0, 0, 0, 0.6, 1, 1.2),
    part(sphS(0.25, 16, 10), top, 0, 1.15, 0, 0, 0, 0, 1, 0.42, 1.22),
  ];
  const leg = (pants, shoe, cuff) => {   // 枢轴在胯：裤腿 + 靴
    const p = [part(capGeo(0.105, 0.28, 14), pants, 0, -0.2, 0), part(ell(0.3, 0.17, 0.2), shoe, 0.045, -0.47, 0)];
    if (cuff) p.push(part(ringH(0.112, 0.034), cuff, 0, -0.39, 0));
    return p;
  };
  const arm = (sleeve, glove, cuff) => {   // 枢轴在肩：袖子 + 手
    const p = [part(capGeo(0.085, 0.28, 14), sleeve, 0, -0.17, 0), part(sphS(0.095, 12, 10), glove, 0, -0.42, 0)];
    if (cuff) p.push(part(ringH(0.092, 0.03), cuff, 0, -0.33, 0));
    return p;
  };
  const hold = (ps, rz = 0) => xf(ps, 0, -0.42, 0, 0, 0, rz);   // 武器装到手上（武器自身 +Y 为指向）
  const root = new THREE.Group(), T = new THREE.Group(), H = new THREE.Group(), AL = new THREE.Group(), AR = new THREE.Group(), LL = new THREE.Group(), LR = new THREE.Group();
  H.position.set(0, 1.3, 0); AL.position.set(0, 1.13, -0.33); AR.position.set(0, 1.13, 0.33); LL.position.set(0, 0.56, -0.135); LR.position.set(0, 0.56, 0.135);
  root.add(T, LL, LR); T.add(H, AL, AR);
  const body = [], head = [], aL = [], aR = [], lL = [], lR = [];
  let restL = 0, restR = 0.3;
  switch (i) {
    case 0: {   // 剑客：蓝衣白围巾、棕刺猬头红头带、长剑
      body.push(...torso(0x2f8fd8, 0x2b3a55, 0x8a5a2a), part(ringH(0.24, 0.075), white, 0, 1.27, 0),
        part(capGeo(0.06, 0.34, 10), white, -0.42, 1.18, 0.09, 0, 0, 1.9, 1, 1, 0.45), part(capGeo(0.055, 0.28, 10), 0xe6f2ff, -0.38, 1.1, -0.1, 0, 0, 2.1, 1, 1, 0.45));
      head.push(...face(), part(dome(0.352, 0.45), 0x8a4f2a, 0, 0.25, 0, 0, 0, 0.45),
        part(coneS(0.11, 0.3, 12), 0x8a4f2a, 0.12, 0.62, 0, 0, 0, -0.5), part(coneS(0.11, 0.32, 12), 0x9c5a30, -0.06, 0.66, 0.13, 0.4, 0, 0.2), part(coneS(0.11, 0.32, 12), 0x9c5a30, -0.06, 0.66, -0.13, -0.4, 0, 0.2),
        part(coneS(0.12, 0.34, 12), 0x8a4f2a, -0.25, 0.58, 0, 0, 0, 0.9), part(coneS(0.1, 0.26, 12), 0x9c5a30, 0.2, 0.52, 0.11, 0.3, 0, -0.9),
        part(ringH(0.34, 0.032), 0xff4d5e, 0, 0.41, 0, 0, 0, 0.25), part(capGeo(0.035, 0.24, 8), 0xff4d5e, -0.42, 0.3, 0.06, 0, 0, 1.9), part(capGeo(0.035, 0.2, 8), 0xff4d5e, -0.4, 0.26, -0.05, 0, 0, 2.2));
      aR.push(...arm(0x2f8fd8, skin, white), ...hold([
        part(capGeo(0.032, 0.2, 10), wood, 0, 0, 0), part(sphS(0.05, 10, 8), gold, 0, -0.14, 0),
        part(ell(0.34, 0.08, 0.13), gold, 0, 0.15, 0), part(sphS(0.042, 10, 8), 0x4fd1ff, 0, 0.15, 0.06), part(sphS(0.042, 10, 8), 0x4fd1ff, 0, 0.15, -0.06),
        part(capGeo(0.06, 0.95, 12), 0xeef8ff, 0, 0.7, 0, 0, 0, 0, 1, 1, 0.26), part(capGeo(0.03, 0.8, 8), 0xbfe6ff, 0, 0.68, 0, 0, 0, 0, 1, 1, 0.75),
        part(coneS(0.06, 0.22, 12), 0xeef8ff, 0, 1.29, 0, 0, 0, 0, 1, 1, 0.26)], -0.85));
      aL.push(...arm(0x2f8fd8, skin, white)); lL.push(...leg(0x2b3a55, 0x7a4a2a)); lR.push(...leg(0x2b3a55, 0x7a4a2a));
      restR = 0.35;
      break;
    }
    case 1: {   // 法师：紫长袍金边、弯尖帽、银白长发、火焰法杖
      body.push(...torso(0x9a5ae0, 0x5a3a8a, gold), part(cylS(0.27, 0.56, 0.66, 24), 0x7a45c0, 0, 0.36, 0), part(ringH(0.56, 0.045), gold, 0, 0.06, 0), part(ringH(0.25, 0.06), 0xf2f2ff, 0, 1.27, 0));
      head.push(...face(0x5a2aa0), part(dome(0.352, 0.5), 0xf2f2ff, 0, 0.25, 0, 0, 0, 0.55), part(ell(0.3, 0.5, 0.5), 0xf2f2ff, -0.24, 0.12, 0),
        part(capGeo(0.05, 0.26, 10), 0xf2f2ff, 0.2, 0.02, 0.27, 0, 0, 0.15), part(capGeo(0.05, 0.26, 10), 0xf2f2ff, 0.2, 0.02, -0.27, 0, 0, 0.15),
        part(cylS(0.56, 0.58, 0.05, 28), 0x7a45c0, -0.02, 0.5, 0, 0, 0, 0.12), part(ringH(0.575, 0.03), 0x5a3a8a, -0.02, 0.5, 0, 0, 0, 0.12),
        part(cylS(0.3, 0.35, 0.1, 22), gold, -0.03, 0.57, 0, 0, 0, 0.12), part(coneS(0.33, 0.8, 22), 0x7a45c0, -0.1, 0.98, 0, 0, 0, 0.28),
        part(coneS(0.11, 0.36, 12), 0x9a5ae0, -0.3, 1.36, 0, 0, 0, 1.0), part(sphS(0.085, 12, 10), gold, -0.46, 1.44, 0));
      aR.push(...arm(0x9a5ae0, skin, gold), ...hold([
        part(capGeo(0.035, 1.5, 10), wood, 0, 0.45, 0), part(sphS(0.06, 10, 8), gold, 0, -0.33, 0), part(ringH(0.2, 0.035), gold, 0, 1.3, 0),
        part(sphS(0.17, 16, 12), 0xff7a1c, 0, 1.3, 0), part(sphS(0.1, 12, 10), 0xffe45c, 0.06, 1.34, 0.06),
        part(coneS(0.09, 0.26, 12), 0xffa63c, 0, 1.52, 0), part(coneS(0.07, 0.2, 10), 0xffd23c, 0, 1.46, 0.1), part(coneS(0.07, 0.2, 10), 0xffd23c, 0, 1.46, -0.1)], -0.3));
      aL.push(...arm(0x9a5ae0, skin, gold)); lL.push(...leg(0x5a3a8a, 0x7a45c0)); lR.push(...leg(0x5a3a8a, 0x7a45c0));
      break;
    }
    case 2: {   // 游侠：绿衣、尖帽红羽、橙发马尾、长弓 + 箭袋
      body.push(...torso(0x3fae62, 0x5a4630, 0x8a5a2a), part(ringH(0.25, 0.06), 0x2f8a4a, 0, 1.27, 0),
        part(cylS(0.1, 0.085, 0.56, 14), 0x8a5a2a, -0.3, 1.0, -0.16, 0, 0, 0.3), part(ringH(0.097, 0.02), gold, -0.36, 1.24, -0.16, 0, 0, 0.3),
        part(coneS(0.045, 0.16, 8), 0xff4d5e, -0.4, 1.37, -0.13, 0, 0, 0.3), part(coneS(0.045, 0.16, 8), white, -0.37, 1.38, -0.2, 0, 0, 0.3));
      head.push(...face(0x2f6a35), part(dome(0.35, 0.5), 0xd9822b, 0, 0.25, 0, 0, 0, 0.6), part(capGeo(0.07, 0.3, 10), 0xd9822b, -0.42, 0.2, 0, 0, 0, 2.2),
        part(cylS(0.37, 0.37, 0.06, 24), 0x2f8a4a, -0.02, 0.43, 0, 0, 0, 0.12), part(coneS(0.37, 0.7, 22), 0x2f8a4a, -0.12, 0.78, 0, 0, 0, 0.35),
        part(coneS(0.05, 0.56, 10), 0xff4d5e, -0.26, 0.72, 0.26, 0.35, 0, 0.75, 1, 1, 0.4), part(coneS(0.04, 0.38, 10), 0xffe45c, -0.34, 0.62, 0.2, 0.35, 0, 0.95, 1, 1, 0.4));
      aR.push(...arm(0x3fae62, skin, 0x8a5a2a), ...hold([
        part(torS(0.56, 0.038, Math.PI), wood, -0.56, 0, 0, 0, 0, -Math.PI / 2), part(capGeo(0.05, 0.14, 10), 0x2f6a35, 0, 0, 0),
        part(cylS(0.012, 0.012, 1.12, 6), 0xf2f2e8, -0.56, 0, 0),
        part(cylS(0.016, 0.016, 0.85, 6), 0xd9c39a, -0.16, 0, 0, 0, 0, Math.PI / 2), part(coneS(0.045, 0.14, 10), steel, 0.33, 0, 0, 0, 0, -Math.PI / 2),
        part(coneS(0.05, 0.14, 8), 0xff4d5e, -0.52, 0.04, 0, 0, 0, Math.PI / 2), part(coneS(0.05, 0.14, 8), white, -0.52, -0.04, 0, 0, 0, Math.PI / 2)], 0));
      aL.push(...arm(0x3fae62, skin, 0x8a5a2a)); lL.push(...leg(0x5a4630, 0x3a2a1a, 0x8a5a2a)); lR.push(...leg(0x5a4630, 0x3a2a1a, 0x8a5a2a));
      restR = 0.15;
      break;
    }
    case 3: {   // 圣骑士：银甲金边、金盔红缨、圆盾、战锤
      body.push(...torso(steel, 0x8b97a6, gold), part(capGeo(0.03, 0.26, 8), gold, 0.245, 0.98, 0), part(capGeo(0.03, 0.2, 8), gold, 0.25, 1.0, 0, Math.PI / 2, 0, 0),
        part(sphS(0.08, 10, 8), 0xff5a4a, 0.262, 1.0, 0), part(ringH(0.25, 0.07), gold, 0, 1.27, 0));
      head.push(...face(0x2a4a9a), part(dome(0.36, 0.42), steel, 0, 0.25, 0, 0, 0, 0.3), part(ringH(0.35, 0.03), gold, -0.026, 0.336, 0, 0, 0, 0.3),
        part(ell(0.16, 0.26, 0.1), steel, 0.02, 0.13, 0.3), part(ell(0.16, 0.26, 0.1), steel, 0.02, 0.13, -0.3),
        part(capGeo(0.075, 0.34, 10), 0xff4d5e, -0.08, 0.63, 0, 0, 0, 0.9), part(sphS(0.09, 10, 8), 0xff7a6a, -0.3, 0.5, 0));
      aR.push(...arm(0xffd866, steel, gold), part(sphS(0.13, 14, 10), gold, 0, 0.02, 0.02), ...hold([
        part(capGeo(0.04, 1.0, 10), wood, 0, 0.35, 0), part(sphS(0.06, 10, 8), gold, 0, -0.17, 0),
        part(cylS(0.13, 0.13, 0.36, 18), steel, 0, 0.92, 0, 0, 0, Math.PI / 2), part(ringH(0.135, 0.03), gold, 0.12, 0.92, 0, 0, 0, Math.PI / 2), part(ringH(0.135, 0.03), gold, -0.12, 0.92, 0, 0, 0, Math.PI / 2),
        part(coneS(0.06, 0.2, 10), gold, 0, 1.12, 0)], -0.55));
      aL.push(...arm(0xffd866, steel, gold), part(sphS(0.13, 14, 10), gold, 0, 0.02, -0.02),
        ...xf([   // 圆盾朝左前方（略转 29°），俯视镜头下也能看清盾面
          part(discZ(0.42, 0.07, 28), white, 0, 0, 0), part(torS(0.42, 0.045), gold, 0, 0, -0.02), part(sphS(0.11, 12, 10), gold, 0, 0, -0.05, 0, 0, 0, 1, 1, 0.6),
          part(capGeo(0.035, 0.56, 8), gold, 0, 0, -0.045), part(capGeo(0.035, 0.56, 8), gold, 0, 0, -0.045, 0, 0, Math.PI / 2)], 0.07, -0.3, -0.2, 0, -0.5, 0));
      lL.push(...leg(0x8b97a6, gold)); lR.push(...leg(0x8b97a6, gold));
      restR = 0.3; restL = -0.1;
      break;
    }
    case 4: {   // 雷电使：黄衣、金色闪电刺猬头、蓝披风、水晶雷杖
      body.push(...torso(0xffd23c, 0x3a4a8a, 0x3a5ad0, 0xffe45c), part(ell(0.14, 0.95, 0.72), 0x3a5ad0, -0.33, 0.78, 0, 0, 0, -0.12), part(ell(0.12, 0.5, 0.6), 0x4a6ae0, -0.4, 0.36, 0, 0, 0, -0.35), part(ringH(0.25, 0.07), 0x3a5ad0, 0, 1.27, 0));
      head.push(...face(0x2a5ad0), part(dome(0.35, 0.46), 0xfff27a, 0, 0.25, 0, 0, 0, 0.45),
        part(coneS(0.12, 0.5, 12), 0xffe45c, 0.14, 0.68, 0, 0, 0, -0.55), part(coneS(0.12, 0.56, 12), 0xfff27a, -0.04, 0.76, 0, 0, 0, 0.1),
        part(coneS(0.11, 0.46, 12), 0xffe45c, -0.2, 0.64, 0.15, 0.5, 0, 0.5), part(coneS(0.11, 0.46, 12), 0xffe45c, -0.2, 0.64, -0.15, -0.5, 0, 0.5),
        part(coneS(0.1, 0.4, 12), 0xfff27a, -0.33, 0.5, 0, 0, 0, 1.2), part(ringH(0.34, 0.032), 0x3a5ad0, 0, 0.41, 0, 0, 0, 0.25));
      aR.push(...arm(0xffd23c, skin, 0x3a5ad0), ...hold([
        part(capGeo(0.032, 1.7, 10), 0x8fa3b8, 0, 0.4, 0), part(ringH(0.2, 0.03), 0x8fa3b8, 0, 1.2, 0),
        part(ell(0.26, 0.42, 0.26), 0x7df9ff, 0, 1.42, 0), part(sphS(0.07, 10, 8), white, 0.07, 1.5, 0.08),
        part(coneS(0.05, 0.36, 8), 0xffe45c, 0, 1.42, 0.2, 0.5, 0, 0), part(coneS(0.05, 0.36, 8), 0xffe45c, 0, 1.42, -0.2, -0.5, 0, 0), part(coneS(0.05, 0.3, 8), 0xfff27a, 0, 1.74, 0)], -0.3));
      aL.push(...arm(0xffd23c, skin, 0x3a5ad0)); lL.push(...leg(0x3a4a8a, 0x2a3566)); lR.push(...leg(0x3a4a8a, 0x2a3566));
      break;
    }
    case 5: {   // 毒术士：墨绿外套、宽檐帽、圆眼镜、冒泡毒药瓶
      body.push(...torso(0x2f6a3a, 0x2a2f3a, 0x1c3a22, 0x7be36a), part(ringH(0.25, 0.06), 0x1c3a22, 0, 1.27, 0),
        part(cylS(0.055, 0.055, 0.15, 10), 0xff5fa8, 0.2, 0.55, 0.3), part(sphS(0.04, 8, 6), 0xdfffe6, 0.2, 0.65, 0.3),
        part(cylS(0.055, 0.055, 0.15, 10), 0x7df9ff, -0.06, 0.55, 0.33), part(sphS(0.04, 8, 6), 0xdfffe6, -0.06, 0.65, 0.33));
      head.push(...face(0x2f6a3a), part(dome(0.35, 0.5), 0x3a2a4a, 0, 0.25, 0, 0, 0, 0.55), part(ell(0.26, 0.42, 0.5), 0x3a2a4a, -0.22, 0.1, 0),
        part(torS(0.105, 0.02), gold, 0.3, 0.27, 0.125, 0, Math.PI / 2, 0), part(torS(0.105, 0.02), gold, 0.3, 0.27, -0.125, 0, Math.PI / 2, 0), part(capGeo(0.015, 0.06, 6), gold, 0.31, 0.27, 0, Math.PI / 2, 0, 0),
        part(cylS(0.56, 0.58, 0.05, 28), 0x1c3a22, -0.02, 0.5, 0, 0, 0, 0.1), part(cylS(0.24, 0.3, 0.34, 22), 0x24502c, -0.03, 0.68, 0, 0, 0, 0.1), part(cylS(0.305, 0.315, 0.07, 22), 0x7be36a, -0.035, 0.6, 0, 0, 0, 0.1),
        part(sphS(0.06, 10, 8), 0x7be36a, 0.28, 0.61, 0, 0, 0, 0, 1, 1, 0.5));
      aR.push(...arm(0x3f8a4a, 0x2a2f3a, 0x1c3a22), ...hold([
        part(sphS(0.2, 18, 14), 0x7be36a, 0, 0.2, 0), part(sphS(0.12, 12, 10), 0xc8ff8a, 0.07, 0.25, 0.09),
        part(cylS(0.065, 0.09, 0.2, 14), 0xdfffe6, 0, 0.44, 0), part(cylS(0.075, 0.075, 0.07, 14), wood, 0, 0.57, 0),
        part(sphS(0.055, 10, 8), 0xc8ff8a, 0.06, 0.72, 0.05), part(sphS(0.04, 8, 6), 0xc8ff8a, -0.07, 0.82, 0.04), part(sphS(0.03, 8, 6), 0x7be36a, 0.02, 0.94, 0)], 0.25));
      aL.push(...arm(0x3f8a4a, 0x2a2f3a, 0x1c3a22)); lL.push(...leg(0x2a2f3a, 0x1c2a22)); lR.push(...leg(0x2a2f3a, 0x1c2a22));
      restR = 0.55;
      break;
    }
    case 6: {   // 影刃：夜行衣、高马尾、红头带红围巾、双匕首
      const dag = () => [part(capGeo(0.03, 0.14, 8), 0x16161c, 0, 0, 0), part(sphS(0.04, 8, 6), c, 0, -0.1, 0), part(ell(0.2, 0.05, 0.08), c, 0, 0.1, 0),
        part(capGeo(0.055, 0.36, 10), 0xeef8ff, 0, 0.34, 0, 0, 0, 0, 1, 1, 0.3), part(coneS(0.055, 0.18, 10), 0xeef8ff, 0, 0.62, 0, 0, 0, 0, 1, 1, 0.3)];
      body.push(...torso(0x2a2a36, 0x16161c, c), part(ringH(0.25, 0.08), c, 0, 1.27, 0),
        part(capGeo(0.07, 0.5, 10), c, -0.44, 1.14, 0.08, 0, 0, 1.75, 1, 1, 0.45), part(capGeo(0.06, 0.4, 10), 0xe04460, -0.4, 1.08, -0.08, 0, 0, 1.95, 1, 1, 0.45));
      head.push(...face(c), part(dome(0.352, 0.48), 0x16161c, 0, 0.25, 0, 0, 0, 0.5), part(coneS(0.12, 0.6, 12), 0x16161c, -0.54, 0.3, 0, 0, 0, 1.9),
        part(coneS(0.1, 0.3, 12), 0x16161c, 0.14, 0.62, 0.1, 0.3, 0, -0.6), part(coneS(0.1, 0.3, 12), 0x16161c, 0.14, 0.62, -0.1, -0.3, 0, -0.6),
        part(ringH(0.34, 0.032), c, 0, 0.41, 0, 0, 0, 0.25), part(capGeo(0.035, 0.26, 8), c, -0.44, 0.3, 0.06, 0, 0, 1.9), part(capGeo(0.035, 0.22, 8), c, -0.42, 0.26, -0.05, 0, 0, 2.2));
      aR.push(...arm(0x34344a, 0x2a2a36, c), ...hold(dag(), -0.9)); aL.push(...arm(0x34344a, 0x2a2a36, c), ...hold(dag(), -0.9));
      lL.push(...leg(0x16161c, 0x16161c, c)); lR.push(...leg(0x16161c, 0x16161c, c));
      restR = 0.3; restL = 0.3;
      break;
    }
    default: {  // 工程师：橙色工装、安全帽护目镜、背包天线、大扳手
      body.push(...torso(c, 0x3a4a66, 0x4a3524, 0xb8c2cc), part(ell(0.1, 0.34, 0.42), 0x4a7ab0, 0.215, 0.98, 0), part(ringH(0.25, 0.06), 0x4a7ab0, 0, 1.27, 0),
        part(sphS(0.3, 16, 12), 0x7a5530, -0.36, 0.95, 0, 0, 0, 0, 0.7, 1.1, 1), part(cylS(0.1, 0.1, 0.5, 14), 0xb8c2cc, -0.44, 1.2, 0, 0, 0, Math.PI / 2),
        part(ringH(0.1, 0.02), gold, -0.44, 1.2, 0.2, Math.PI / 2, 0, 0), part(ringH(0.1, 0.02), gold, -0.44, 1.2, -0.2, Math.PI / 2, 0, 0),
        part(capGeo(0.015, 0.5, 6), 0xb8c2cc, -0.36, 1.5, -0.16), part(sphS(0.06, 10, 8), 0xff4d5e, -0.36, 1.8, -0.16));
      head.push(...face(0x2a5a8a), part(dome(0.35, 0.5), 0x7a5530, 0, 0.25, 0, 0, 0, 0.7),
        part(dome(0.37, 0.5), gold, 0, 0.37, 0, 0, 0, 0.12), part(cylS(0.37, 0.37, 0.05, 24), gold, 0, 0.375, 0, 0, 0, 0.12), part(ell(0.36, 0.06, 0.5), 0xffc21c, 0.2, 0.365, 0, 0, 0, 0.12),
        part(torS(0.1, 0.025), 0x2a2f3a, 0.31, 0.5, 0.13, 0, Math.PI / 2, 0), part(torS(0.1, 0.025), 0x2a2f3a, 0.31, 0.5, -0.13, 0, Math.PI / 2, 0),
        part(sphS(0.09, 12, 10), 0x9fe8ff, 0.295, 0.5, 0.13, 0, 0, 0, 0.5, 1, 1), part(sphS(0.09, 12, 10), 0x9fe8ff, 0.295, 0.5, -0.13, 0, 0, 0, 0.5, 1, 1), part(ringH(0.365, 0.03), 0x2a2f3a, 0, 0.5, 0, 0, 0, 0.12));
      aR.push(...arm(c, 0xffd866, 0x4a7ab0), ...hold([
        part(capGeo(0.045, 0.7, 10), 0xc4ced8, 0, 0.35, 0), part(torS(0.16, 0.05, Math.PI * 1.4), 0xc4ced8, 0, 0.82, 0, 0, 0, -Math.PI * 0.2),
        part(ell(0.16, 0.16, 0.1), 0xc4ced8, 0, -0.06, 0), part(ell(0.1, 0.12, 0.11), 0xff9d4d, 0, 0.1, 0)], -0.6));
      aL.push(...arm(c, 0xffd866, 0x4a7ab0)); lL.push(...leg(0x3a4a66, 0x4a3524)); lR.push(...leg(0x3a4a66, 0x4a3524));
      restR = 0.3;
    }
  }
  T.add(mesh(body)); H.add(mesh(head)); AL.add(mesh(aL)); AR.add(mesh(aR)); LL.add(mesh(lL)); LR.add(mesh(lR));
  return { root, parts: { torso: T, head: H, armL: AL, armR: AR, legL: LL, legR: LR }, restL, restR, headY: 1.3, ph: i * 1.3 };
}
/* 伤害数字按元素着色（写在表现层，不依赖样式表）：0 物理白 / 1 火橙 / 2 冰青 / 3 雷黄 / 4 毒绿 / 5 召唤紫；每项 = [字色, 外发光] */
const NUM_CSS = [null, ['#ff8a2a', 'rgba(255,90,0,.8)'], ['#6fe8ff', 'rgba(0,170,255,.8)'], ['#ffe93c', 'rgba(255,190,0,.8)'], ['#7dff6a', 'rgba(30,210,40,.8)'], ['#cfa8ff', 'rgba(150,80,255,.8)']];
/* 跑动 / 待机动画：四肢绕各自枢轴摆动（run 0 = 待机呼吸，1 = 全速奔跑） */
function charAnim(rig, t, run, dt) {
  const p = rig.parts, idle = 1 - run, d = dt || 0;
  rig.ph += d * (4 + run * 9);
  const sn = Math.sin(rig.ph), cs = Math.cos(rig.ph), sw = sn * run, br = Math.sin(t * 2.2), br2 = Math.sin(t * 1.1 + 1);
  // 腿：前后大幅摆动，迈步相位再抬一点（像屈膝抬腿）；双臂与同侧腿反相（对侧手脚同相）
  p.legL.rotation.z = sw * 1.0 + Math.max(0, cs) * 0.28 * run; p.legR.rotation.z = -sw * 1.0 + Math.max(0, -cs) * 0.28 * run;
  p.armL.rotation.z = rig.restL - sw * 0.75 + br * 0.035 * idle; p.armR.rotation.z = rig.restR + sw * 0.6 - br * 0.035 * idle;
  p.armL.rotation.x = 0.14 * run; p.armR.rotation.x = -0.14 * run;   // 摆臂时略向外张，不贴身
  // 身体：每迈一步颠一次 + 前倾 + 随步伐左右扭转
  p.torso.position.y = Math.abs(cs) * 0.085 * run + br * 0.02 * idle;
  p.torso.rotation.z = -0.17 * run - br * 0.012 * idle;
  p.torso.rotation.y = sn * 0.17 * run + br2 * 0.06 * idle;
  p.torso.scale.set(1 - br * 0.015 * idle, 1 + br * 0.032 * idle, 1 - br * 0.015 * idle);   // 待机呼吸：吸气时身体拉长变瘦，呼气回落
  p.head.rotation.z = Math.sin(t * 1.6) * 0.04 * idle + 0.1 * run;   // 头抵消身体前倾，视线保持水平
  p.head.rotation.y = -sn * 0.1 * run;
  p.head.position.y = rig.headY + br * 0.012 * idle;
}
function disposeRig(rig) { rig.root.traverse((o) => { if (o.geometry) o.geometry.dispose(); }); }

function radialTex(stops) {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  for (const s of stops) gr.addColorStop(s[0], 'rgb(' + s[1] + ',' + s[1] + ',' + s[1] + ')');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function inst(geo, mat, cap, scene, colored) {
  const m = new THREE.InstancedMesh(geo, mat, cap);
  m.count = 0; m.frustumCulled = false; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  if (colored) { m.setColorAt(0, _c.setRGB(1, 1, 1)); m.instanceColor.setUsage(THREE.DynamicDrawUsage); }
  scene.add(m);
  return m;
}
function put(m, i, x, y, z, ry, sx, sy, sz, rx) {
  _o.position.set(x, y, z); _o.rotation.set(rx || 0, ry || 0, 0); _o.scale.set(sx, sy == null ? sx : sy, sz == null ? sx : sz); _o.updateMatrix();
  m.setMatrixAt(i, _o.matrix);
}
function rgb(m, i, r, g, b) { const f=(v)=>Number.isFinite(v)?Math.min(2.5,Math.max(0,v)):0; m.setColorAt(i, _c.setRGB(f(r), f(g), f(b))); }
function putE(m, i, x, y, z, yaw, lean, sway, sx, sy, sz) {   // 敌人专用：偏航 + 前俯后仰（绕自身 Z）+ 左右摇摆（绕自身 X），支点在脚底
  _o.position.set(x, y, z); _e.set(sway, yaw, lean, 'YXZ'); _o.quaternion.setFromEuler(_e); _o.scale.set(sx, sy, sz); _o.updateMatrix();
  m.setMatrixAt(i, _o.matrix);
}
function done(m, n) { m.count = n; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }

/* ------------------------------------------------------------------ 视图状态（主机 / 客户端共用） */
export class View {
  constructor() {
    this.players = new Map(); this.enemies = new Map(); this.seen = new Set(); this.names = new Map(); this.corpses = [];
    this.localId = 0; this.time = 0; this.lag = 0; this.frame = null; this.fx = []; this.remote = false; this.predict = false;
    this.ps = 0; this.go = 0; this.lv = [1, 0, 5]; this.kl = 0; this.gd = 0; this.bo = null;
  }
  reset() { this.players.clear(); this.enemies.clear(); this.corpses.length = 0; this.fx.length = 0; this.frame = null; this.ps = 0; this.go = 0; this.bo = null; }
  setBuild(m, name, char) {
    let P = this.players.get(m.p);
    if (!P) { P = { id: m.p, x: 0, z: 0, ang: 0, hp: 1, maxHp: 1, shield: 0, flags: 1, speed: 6, weapons: [], cards: {}, st: null, hasBuild: false, name: '', char: 0 }; this.players.set(m.p, P); }
    if (char != null) P.char = char;   // 快照到达前也要能画出模型
    P.cards = {}; for (const e of m.c) P.cards[e[0]] = e[1];
    P.weapons = m.w.map((a) => ({ id: a[0], lv: a[1], evo: !!a[2], mods: { dmg: a[3], amount: a[4], area: a[5], dur: a[6], cd: a[7], speed: a[8], pierce: a[9] } }));
    P.st = computeStats(CHARS[char], P.cards, P.weapons); P.stChar = char; P.hasBuild = true; P.ver = m.v;
    if (name) P.name = name;
  }
  apply(F, snap) {
    this.frame = F; this.lag = 0;
    for (const f of F.F) if (this.fx.length < 220) this.fx.push(f);
    const a = F.P, seen = this.seen; seen.clear();
    for (let i = 0; i < F.nP; i++) {
      const n = i * 10, id = a[n];
      let P = this.players.get(id);
      if (!P) { P = { id, x: a[n + 1], z: a[n + 2], ang: 0, hp: 1, maxHp: 1, shield: 0, flags: 1, speed: 6, weapons: [], cards: {}, st: null, hasBuild: false, name: this.names.get(id) || '' }; this.players.set(id, P); }
      P.tx = a[n + 1]; P.tz = a[n + 2]; P.hp = a[n + 3]; P.maxHp = a[n + 4]; P.shield = a[n + 5]; P.flags = a[n + 6]; P.ang = a[n + 7]; P.speed = a[n + 8]; P.char = a[n + 9];
      if (P.hasBuild && P.stChar !== P.char) { P.st = computeStats(CHARS[P.char], P.cards, P.weapons); P.stChar = P.char; }
      if (snap || !(P.x === P.x) || !(P.z === P.z)) { P.x = P.tx; P.z = P.tz; }
      seen.add(id);
    }
    for (const id of this.players.keys()) if (!seen.has(id)) this.players.delete(id);
    const e = F.E;
    for (let i = 0; i < F.nE; i++) {
      const n = i * 6, id = e[n];
      let E = this.enemies.get(id);
      if (!E) { E = { id, type: e[n + 1], x: e[n + 2], z: e[n + 3], age: 0, s: 0, flash: 0, hit: 0, mv: 0, walk: 0, ang: 0, hp: e[n + 4] }; this.enemies.set(id, E); }
      else if (e[n + 4] < E.hp) { E.flash = 0.09; E.hit = 0.2; }   // 掉血 → 受击闪白 + 后仰
      E.hp = e[n + 4]; E.type = e[n + 1]; E.tx = e[n + 2]; E.tz = e[n + 3]; E.flags = e[n + 5];
      if (snap) { E.x = E.tx; E.z = E.tz; }
      seen.add(id);
    }
    for (const id of this.enemies.keys()) if (!seen.has(id)) {   // 本帧消失 = 死亡 → 留下倒地尸体做「倒下 + 缩小」动画
      const E = this.enemies.get(id);
      if (this.corpses.length < 90) this.corpses.push({ type: E.type, x: E.x, z: E.z, ang: E.ang, big: E.flags & 1 ? 1.6 : 1, boss: E.flags & 2 ? 1 : 0, t: 0, dur: E.flags & 2 ? 1.2 : 0.55, side: id & 1 ? 1 : -1 });
      this.enemies.delete(id);
    }
    this.ps = F.ps; this.go = F.go; this.lv[0] = F.lv[0]; this.lv[1] = F.lv[1]; this.lv[2] = F.lv[2]; this.kl = F.kl; this.gd = F.gd; this.bo = F.bo;
  }
  update(dt) {
    this.lag += dt;
    const F = this.frame;
    if (F) this.time = F.ms / 1000 + (this.remote ? 0 : Math.min(this.lag, 0.2));   // 客户端的帧时间已经是插值时间
    const k = this.remote ? 1 : Math.min(1, dt * 14);   // 客户端的目标点已经是插值结果，直接采用，不再叠加一层滞后
    for (const E of this.enemies.values()) {
      const ox = E.x, oz = E.z;
      E.x += (E.tx - E.x) * k; E.z += (E.tz - E.z) * k; E.age += dt;
      if (E.s < 1) E.s = Math.min(1, E.age / 0.35);
      if (E.flash > 0) E.flash -= dt; if (E.hit > 0) E.hit -= dt;
      const mv = dt > 0 ? Math.min(6, Math.hypot(E.x - ox, E.z - oz) / dt) : 0;   // 实际移动速度 → 步频
      E.mv += (mv - E.mv) * Math.min(1, dt * 8);
      E.walk += dt * (ENEMY_ANIM[E.type] || ENEMY_ANIM[0])[0] * (0.3 + Math.min(1, E.mv / 2.5));
    }
    for (let i = this.corpses.length - 1; i >= 0; i--) { const c = this.corpses[i]; c.t += dt; if (c.t >= c.dur) { this.corpses[i] = this.corpses[this.corpses.length - 1]; this.corpses.pop(); } }
    for (const P of this.players.values()) {
      if (P.id === this.localId && this.predict) continue;   // 本地玩家的位置由 game.js 做预测与校正
      if (!this.remote) { P.x = P.tx; P.z = P.tz; }
      else { P.x += (P.tx - P.x) * k; P.z += (P.tz - P.z) * k; }
    }
  }
}

/* ------------------------------------------------------------------ 渲染器 */
export class Renderer {
  constructor(canvas, layer) {
    this.canvas = canvas; this.layer = layer;
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', alpha: false, stencil: false });
    r.setClearColor(0x8fd0ff);
    this.scene = new THREE.Scene();
    this.scene.background = skyTexture();
    this.scene.fog = new THREE.Fog(0xd2eeff, 60, 160);   // 淡雾
    this.camera = new THREE.PerspectiveCamera(50, 1, 1, 600);
    this.pitch = 45 * Math.PI / 180; this.d = 30; this.hw = 13; this.hd = 15;   // 俯角约 45°，只平移跟随、不旋转
    const qi = readQuality(), tier = QUALITY[qi.name];
    this.q = { tier: tier.name, dpr: tier.dpr, particles: tier.particles, shadows: tier.shadows }; SEG = SEG_OF[tier.name];
    this.qualityForced = qi.forced; this.autoScale = 1; this.perf = { t: 0, n: 0, low: 0, high: 0 };
    this.shk = 0; this.shakeOn = true; this.cx = 0; this.cz = 0; this.t = 0; this.onEvent = null;
    this.pv = []; this.plist = [];
    this.segs = []; this.rings = []; this.flashes = [];
    this.pts = Array.from({ length: 600 }, () => ({ life: 0, max: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, g: 0, s: 0.1, r: 1, gr: 1, b: 1 }));
    this.pi = 0; this.pcap = 600;
    this.nums = []; this.ni = 0;
    for (let i = 0; i < 44; i++) { const el = document.createElement('div'); el.className = 'dn'; layer.appendChild(el); this.nums.push(el); }
    this.buildLights(); this.buildArena(); this.buildDecor(); this.buildSky(); this.buildEnemies(); this.buildFx(); this.applyShadows();
    this.players = new Map(); this.show = null; this.showcase = -1;
    this.resize();
    if (typeof window !== 'undefined') {   // 测试 / 截图强制画质入口
      window.__setQuality = (name) => { const t = QUALITY[name] || QUALITY_ALIAS[name]; if (t) this.setQuality(t.name); return this.q.tier; };
      window.__quality = () => ({ tier: this.q.tier, label: QUALITY[this.q.tier].label, dpr: this.renderer.getPixelRatio(), shadows: !!this.q.shadows, particles: this.q.particles, autoScale: this.autoScale });
    }
  }

  buildLights() {
    this.scene.add(new THREE.HemisphereLight(0x9fd8ff, 0x74c34d, 1.6));   // 天蓝 / 草绿
    const d = this.dir = new THREE.DirectionalLight(0xfff0cc, 2.2);        // 暖白阳光
    d.position.set(-30, 60, 20);
    const sh = d.shadow, sm = this.shadowMapSize = this.q.tier === 'ultra' ? 2048 : 1024;   // 阴影相机只罩住玩家周围一圈
    sh.mapSize.set(sm, sm); sh.camera.near = 1; sh.camera.far = 220;
    sh.bias = -0.0006; sh.normalBias = 0.035; sh.radius = 2.5;
    this.shadowHalf = 34; this.setShadowFrustum(this.shadowHalf);
    const R = this.sunR = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), LIGHT_DIR).normalize(), U = this.sunU = new THREE.Vector3().crossVectors(LIGHT_DIR, R).normalize();   // 阴影相机的右 / 上轴
    d.castShadow = !!this.q.shadows; this.renderer.shadowMap.enabled = !!this.q.shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.scene.add(d, d.target);
    this.pl = new THREE.PointLight(0xffe7b0, 22, 26, 2);
    this.scene.add(this.pl);
  }
  setShadowFrustum(half) {   // 阴影正交相机：以玩家为中心的方形范围
    const c = this.dir.shadow.camera; this.shadowHalf = half;
    c.left = -half; c.right = half; c.top = half; c.bottom = -half; c.updateProjectionMatrix();
  }
  applyShadows() {   // 精美档：真实方向光阴影；均衡 / 流畅：只留假阴影
    const on = !!this.q.shadows, d = this.dir;
    this.renderer.shadowMap.enabled = on; d.castShadow = on;
    const sm = this.q.tier === 'ultra' ? 2048 : 1024;
    if (sm !== this.shadowMapSize) {   // 换档时改阴影贴图分辨率
      this.shadowMapSize = sm; d.shadow.mapSize.set(sm, sm);
      if (d.shadow.map) { d.shadow.map.dispose(); d.shadow.map = null; }
    }
    if (this.dshade) this.dshade.visible = !on;
    if (this.shadow) this.shadow.visible = !on;   // 角色假阴影同样只在非真实阴影档显示
  }

  buildSky() {   // 白云：蓬松低模云团，缓缓飘动
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, fog: false });
    this.clouds = [];
    let seed = 31; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < 16; i++) {
      const p = [], n = 4 + Math.floor(rnd() * 4), sc = 5 + rnd() * 6;
      for (let k = 0; k < n; k++) p.push(part(ico(1, 1), k % 3 === 2 ? 0xe4f1ff : 0xffffff, (k - n / 2) * sc * 0.55, (rnd() - 0.3) * sc * 0.3, (rnd() - 0.5) * sc * 0.6, 0, 0, 0, sc * (0.6 + rnd() * 0.5), sc * (0.4 + rnd() * 0.25), sc * (0.6 + rnd() * 0.4)));
      const m = new THREE.Mesh(merge(p), mat), a = rnd() * TAU, rad = 70 + rnd() * 150;
      m.position.set(Math.cos(a) * rad, 34 + rnd() * 40, Math.sin(a) * rad);
      m.userData.v = 1.2 + rnd() * 1.6;
      this.scene.add(m); this.clouds.push(m);
    }
  }

  buildArena() {
    const S = 512, c = document.createElement('canvas'); c.width = c.height = S;
    const g = c.getContext('2d');
    let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    g.fillStyle = '#5cbd3e'; g.fillRect(0, 0, S, S);
    const wrap = (fn) => { for (let ox = -S; ox <= S; ox += S) for (let oy = -S; oy <= S; oy += S) fn(ox, oy); };   // 3×3 偏移绘制 → 平铺无接缝
    const blob = (x, y, rad, rgb, a) => wrap((ox, oy) => {
      const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, rad);
      gr.addColorStop(0, 'rgba(' + rgb + ',' + a + ')'); gr.addColorStop(1, 'rgba(' + rgb + ',0)');
      g.fillStyle = gr; g.beginPath(); g.arc(x + ox, y + oy, rad, 0, TAU); g.fill();
    });
    for (let i = 0; i < 70; i++) blob(rnd() * S, rnd() * S, 26 + rnd() * 60, rnd() < 0.5 ? '152,224,96' : '50,148,56', 0.16 + rnd() * 0.2);   // 深浅色块
    for (let i = 0; i < 40; i++) blob(rnd() * S, rnd() * S, 10 + rnd() * 22, rnd() < 0.5 ? '200,234,122' : '36,126,50', 0.12 + rnd() * 0.16);
    for (let i = 0; i < 4200; i++) {   // 噪点
      const x = rnd() * S, y = rnd() * S, s = 1 + rnd() * 3, a = 0.1 + rnd() * 0.24;
      g.fillStyle = (rnd() < 0.5 ? 'rgba(184,240,126,' : 'rgba(28,108,44,') + a + ')';
      wrap((ox, oy) => g.fillRect(x + ox, y + oy, s, s));
    }
    g.lineCap = 'round';
    for (let i = 0; i < 2600; i++) {   // 细碎草叶
      const x = rnd() * S, y = rnd() * S, l = 3 + rnd() * 6, a = -1.2 + (rnd() - 0.5) * 1.1;
      g.strokeStyle = (rnd() < 0.55 ? 'rgba(198,246,134,' : 'rgba(34,122,48,') + (0.25 + rnd() * 0.35) + ')'; g.lineWidth = 0.8 + rnd() * 0.8;
      wrap((ox, oy) => { g.beginPath(); g.moveTo(x + ox, y + oy); g.lineTo(x + ox + Math.cos(a) * l, y + oy + Math.sin(a) * l); g.stroke(); });
    }
    const FL = ['255,255,255', '255,236,120', '255,170,200', '196,168,255'];
    for (let i = 0; i < 150; i++) {   // 零星小花点
      const x = rnd() * S, y = rnd() * S, r = 1.3 + rnd() * 1.5, col = FL[(rnd() * FL.length) | 0];
      wrap((ox, oy) => { g.fillStyle = 'rgba(' + col + ',0.95)'; g.beginPath(); g.arc(x + ox, y + oy, r, 0, TAU); g.fill(); g.fillStyle = 'rgba(255,196,56,0.9)'; g.beginPath(); g.arc(x + ox, y + oy, r * 0.45, 0, TAU); g.fill(); });
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(75, 75); tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());   // 俯角 45° 下的透视拉伸更清晰
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(900, 900).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ map: tex }));
    ground.receiveShadow = true;
    this.scene.add(ground);

  }

  /* 场景装饰（纯渲染、不参与任何碰撞）：围栏环 + 角柱 + 彩旗、树 / 石 / 石柱 / 水晶 / 草丛 / 花丛、两层远山 */
  buildDecor() {
    const lam = new THREE.MeshLambertMaterial({ vertexColors: true });
    const glow = new THREE.MeshBasicMaterial({ vertexColors: true });
    const mk = (geo, cap, colored, mat, cast, recv) => {
      const m = inst(geo, mat || lam, cap, this.scene, !!colored);
      m.castShadow = cast; m.receiveShadow = recv; m.instanceMatrix.setUsage(THREE.StaticDrawUsage);
      return m;
    };
    const tint = (m, i, hex, k) => { _c.set(hex).multiplyScalar(k == null ? 1 : k); m.setColorAt(i, _c); };
    let seed = 20261; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const pick = (a) => a[(rnd() * a.length) | 0];
    const OFF = ARENA + 1.2, blobs = [];   // blobs = 假阴影 [x, z, r]（仅均衡 / 流畅档显示）
    const free = (x, z, pad) => { for (const d of DECOR) { const dx = d.x - x, dz = d.z - z, rr = d.r + pad; if (dx * dx + dz * dz < rr * rr) return false; } return true; };
    const inside = (n, pad, fn) => { let k = 0, guard = n * 8; while (k < n && guard-- > 0) { const x = (rnd() * 2 - 1) * (ARENA - 1.2), z = (rnd() * 2 - 1) * (ARENA - 1.2); if (x * x + z * z < 6.5 || !free(x, z, pad)) continue; fn(x, z); k++; } };
    const outside = (n, fn) => { let k = 0, guard = n * 8; while (k < n && guard-- > 0) { const x = (rnd() * 2 - 1) * (OFF + 18), z = (rnd() * 2 - 1) * (OFF + 18); if (Math.max(Math.abs(x), Math.abs(z)) < OFF + 3.5) continue; fn(x, z, z > OFF); k++; } };   // south = 镜头一侧，只放矮的，避免挡住场内

    // —— 围栏环：木桩 + 双横栏 + 角柱 + 三角彩旗 ——
    const N = 42, STEP = (2 * OFF) / N, p = [0, 0], q = [0, 0];
    const at = (s, t, o) => { o[0] = s < 2 ? t : (s === 2 ? -OFF : OFF); o[1] = s < 2 ? (s === 0 ? -OFF : OFF) : t; return o; };
    const posts = mk(merge([part(box(0.36, 1.7, 0.36), 0xa9743f, 0, 0.85, 0), part(box(0.5, 0.16, 0.5), 0xdcab66, 0, 1.76, 0), part(box(0.44, 0.22, 0.44), 0x8a5c30, 0, 0.11, 0)]), 170, false, null, true, true);
    const rails = mk(part(box(1, 0.17, 0.1), 0xc98f52), 340, false, null, true, true);
    const poles = mk(merge([part(cyl(0.08, 0.11, 3.6, 5), 0x8a5c30, 0, 1.8, 0), part(ico(0.17), 0xffd23c, 0, 3.68, 0)]), 60, false, null, true, false);
    const rope = mk(part(box(1, 0.05, 0.05), 0xf4e6b8), 220, false, null, false, false);
    const flags = mk(part(cone(0.34, 0.8, 4), 0xffffff, 0, -0.4, 0, Math.PI, 0, 0, 1, 1, 0.4), 220, true, null, false, false);
    const FLAG = [0xff4d5e, 0xffd23c, 0x3fa9ff, 0x5fe07a, 0xff7ad9, 0xff9d4d, 0xb48cff];
    const beam = (m, i, x0, y0, z0, x1, y1, z1) => {
      const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0, len = Math.hypot(dx, dy, dz) || 1;
      _o.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); _o.quaternion.setFromUnitVectors(_v.set(1, 0, 0), _v2.set(dx / len, dy / len, dz / len)); _o.scale.set(len, 1, 1); _o.updateMatrix();
      m.setMatrixAt(i, _o.matrix);
    };
    let np = 0, nr = 0, nl = 0, nrp = 0, nf = 0;
    for (let s = 0; s < 4; s++) {
      const ry = s < 2 ? 0 : Math.PI / 2;
      for (let i = 1; i < N; i++) {
        at(s, -OFF + i * STEP, p);
        if (i % 3 === 0) put(poles, nl++, p[0], 0, p[1], 0, 1);
        else put(posts, np++, p[0], 0, p[1], (rnd() - 0.5) * 0.3, 1, 0.9 + rnd() * 0.3, 1);
        at(s, -OFF + (i + 1) * STEP, q);
        const mx = (p[0] + q[0]) / 2, mz = (p[1] + q[1]) / 2;
        put(rails, nr++, mx, 0.6 + (rnd() - 0.5) * 0.1, mz, ry, STEP + 0.12, 1, 1);
        put(rails, nr++, mx, 1.26 + (rnd() - 0.5) * 0.1, mz, ry, STEP + 0.12, 1, 1);
      }
      for (let i = 3; i < N; i += 3) {   // 彩旗绳：相邻高杆之间下垂（最后一个跨度接到角柱）
        const last = i + 3 === N, t0 = -OFF + i * STEP, t1 = t0 + 3 * STEP;
        at(s, t0, p); let ax = p[0], az = p[1], ay = 3.45;
        for (let k = 1; k <= 4; k++) {
          const u = k / 4; at(s, t0 + (t1 - t0) * u, q);
          const bx = q[0], bz = q[1], by = 3.45 + (last ? 0.9 * u : 0) - 2.4 * u * (1 - u);
          beam(rope, nrp++, ax, ay, az, bx, by, bz);
          const sc = 0.85 + rnd() * 0.35;
          put(flags, nf, (ax + bx) / 2, (ay + by) / 2 - 0.02, (az + bz) / 2, (rnd() - 0.5) * 0.5, sc); tint(flags, nf, FLAG[nf % FLAG.length], 1); nf++;
          ax = bx; ay = by; az = bz;
        }
      }
    }
    done(posts, np); done(rails, nr); done(poles, nl); done(rope, nrp); done(flags, nf);
    const corner = mk(merge([
      part(box(2.0, 0.5, 2.0), 0xb9b2a4, 0, 0.25, 0), part(box(1.5, 0.3, 1.5), 0xd6cfc0, 0, 0.65, 0), part(box(1.2, 4.2, 1.2), 0xe6dfd0, 0, 2.9, 0),
      part(box(1.3, 0.5, 1.3), 0x5cf2ff, 0, 3.3, 0), part(box(1.7, 0.34, 1.7), 0xc9c1b2, 0, 5.1, 0),
      part(cone(1.3, 1.4, 4), 0xff5a4d, 0, 5.95, 0, 0, Math.PI / 4, 0), part(ico(0.24), 0xffd23c, 0, 6.75, 0),
    ]), 4, false, null, true, true);
    let nc = 0; for (let i = 0; i < 4; i++) put(corner, nc++, i & 1 ? OFF : -OFF, 0, i & 2 ? OFF : -OFF, 0, 1);
    done(corner, nc);

    // —— 场内碰撞装饰：位置 / 半径沿用 data.js 的 DECOR，仅换新模型 ——
    const cnt = [0, 0, 0, 0]; for (const d of DECOR) cnt[d.k]++;
    const trunkG = merge([part(cyl(0.2, 0.34, 3.0, 6), 0x8a5a2a, 0, 1.5, 0), part(cyl(0.09, 0.15, 0.9, 5), 0x7a4e24, 0.34, 2.4, 0.08, 0, 0, -0.85), part(cyl(0.08, 0.13, 0.8, 5), 0x7a4e24, -0.3, 2.2, -0.1, 0, 0, 0.8)]);
    const canG = merge([part(icoF(1.25, 1), 0xffffff, 0, 3.7, 0, 0, 0, 0, 1, 0.9, 1), part(icoF(0.95, 1), 0xe6e6e6, 0.85, 3.3, 0.3), part(icoF(0.9, 1), 0xd2d2d2, -0.8, 3.25, -0.35), part(icoF(0.8, 1), 0xf4f4f4, 0.1, 4.5, -0.2)]);
    const rockG = merge([part(icoF(1, 1), 0x9aa6ba, 0, 0.45, 0, 0, 0, 0, 1, 0.72, 1), part(icoF(0.45, 1), 0x8592a8, 0.5, 0.18, 0.3, 0, 1, 0, 1, 0.7, 1), part(icoF(0.42, 0), 0x6fd04a, -0.15, 0.84, 0.1, 0, 0, 0, 1.2, 0.35, 1)]);
    const pillarG = merge([part(box(1.0, 0.28, 1.0), 0xb7b0a2, 0, 0.14, 0), part(box(0.66, 2.0, 0.66), 0xe6dfd0, 0, 1.28, 0), part(box(0.84, 0.22, 0.84), 0xcbc4b5, 0, 2.39, 0), part(cone(0.5, 0.5, 4), 0xd9d2c3, 0, 2.75, 0, 0, Math.PI / 4, 0), part(box(0.3, 0.9, 0.08), 0x5cf2ff, 0, 1.4, 0.34)]);
    const torchG = merge([part(cyl(0.07, 0.1, 2.2, 5), 0x8a5c30, 0, 1.1, 0), part(cyl(0.26, 0.14, 0.26, 6), 0x4a4f5c, 0, 2.25, 0)]);
    const trunks = mk(trunkG, 200, false, null, true, true), canopies = mk(canG, 200, true, null, true, true);
    const rocks = mk(rockG, 110, true, null, true, true), pillars = mk(pillarG, 16, false, null, true, true), torches = mk(torchG, 16, false, null, true, false);
    this.flame = inst(cone(0.2, 0.62, 5).translate(0, 0.31, 0), new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false }), cnt[3], this.scene, true);
    this.flamePos = [];
    const LEAF = [0x58d83c, 0x6fe64a, 0x45c432, 0x8bea55, 0x3fb83a, 0x7be05a], BLOOM = [0xff9ecb, 0xffd95e, 0xff8f6b, 0xc9a2ff];
    const leaf = () => (rnd() < 0.14 ? pick(BLOOM) : pick(LEAF));
    let nT = 0, nR = 0, nP = 0, nTo = 0;
    const tree = (x, z, s, sy, hex) => { const rot = rnd() * TAU; put(trunks, nT, x, 0, z, rot, s, sy, s); put(canopies, nT, x, 0, z, rot, s, sy, s); tint(canopies, nT, hex, 1); nT++; blobs.push(x, z, 1.35 * s); };
    for (const d of DECOR) {
      const s = 0.85 + d.s * 0.5;
      if (d.k === 0) { put(rocks, nR, d.x, 0, d.z, d.rot, s, s * (0.8 + rnd() * 0.5), s); tint(rocks, nR, 0xffffff, 0.9 + rnd() * 0.25); nR++; blobs.push(d.x, d.z, d.r * 1.15); }
      else if (d.k === 1) tree(d.x, d.z, 0.72 + d.s * 0.3, (0.72 + d.s * 0.3) * (0.9 + rnd() * 0.25), leaf());
      else if (d.k === 2) { put(pillars, nP++, d.x, 0, d.z, d.rot, s, s * (0.75 + rnd() * 0.75), s); blobs.push(d.x, d.z, 0.8); }
      else { put(torches, nTo++, d.x, 0, d.z, d.rot, s); this.flamePos.push(d.x, d.z); }
    }
    // —— 场外环带：只做景观，不可达 ——
    outside(170, (x, z, south) => { const s = south ? 0.55 + rnd() * 0.2 : 1 + rnd() * 1.2; tree(x, z, s, s * (south ? 0.9 + rnd() * 0.2 : 0.9 + rnd() * 0.4), leaf()); });
    outside(64, (x, z, south) => { const s = south ? 0.6 + rnd() * 0.5 : 0.8 + rnd() * 1.6; put(rocks, nR, x, 0, z, rnd() * TAU, s, s * (0.7 + rnd() * 0.6), s); tint(rocks, nR, 0xffffff, 0.9 + rnd() * 0.25); nR++; blobs.push(x, z, s * 1.1); });
    done(trunks, nT); done(canopies, nT); done(rocks, nR); done(pillars, nP); done(torches, nTo);
    const bushG = merge([part(icoF(0.7, 1), 0xffffff, 0, 0.42, 0, 0, 0, 0, 1, 0.8, 1), part(icoF(0.52, 1), 0xe2e2e2, 0.55, 0.34, 0.15), part(icoF(0.48, 1), 0xd2d2d2, -0.5, 0.3, -0.2), part(icoF(0.4, 1), 0xf2f2f2, 0.05, 0.78, 0.1)]);
    const bushes = mk(bushG, 90, true, null, true, true);
    let nB = 0;
    outside(70, (x, z, south) => { const s = south ? 0.7 + rnd() * 0.3 : 0.9 + rnd() * 1.3; put(bushes, nB, x, 0, z, rnd() * TAU, s, s * (0.8 + rnd() * 0.4), s); tint(bushes, nB++, leaf(), 1); });
    done(bushes, nB);

    // —— 发光水晶：自发光材质 + 地面光晕（场内只有矮晶簇，不挡路）——
    const oct = (r) => new THREE.OctahedronGeometry(r);
    const cryG = merge([
      part(oct(0.5), 0xffffff, 0, 0.75, 0, 0, 0, 0, 0.62, 1.7, 0.62), part(oct(0.4), 0xd8f6ff, 0.4, 0.42, 0.12, 0, 0, -0.55, 0.6, 1.5, 0.6),
      part(oct(0.34), 0xc8ecff, -0.36, 0.36, -0.14, 0.25, 0, 0.6, 0.6, 1.4, 0.6), part(oct(0.26), 0xe8fbff, -0.06, 0.26, 0.38, -0.5, 0, 0.1, 0.6, 1.3, 0.6),
    ]);
    const CRY = [0x5cf2ff, 0xff7ad9, 0xb48cff, 0xffe14a, 0x7dff9a];
    const crystals = mk(cryG, 120, true, glow, true, false);
    const halo = inst(new THREE.CircleGeometry(1, 16).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, map: radialTex([[0, 255], [0.45, 110], [1, 0]]), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false }), 120, this.scene, true);
    halo.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    let nC = 0;
    const crystal = (x, z, s) => {
      const hex = pick(CRY);
      put(crystals, nC, x, 0, z, rnd() * TAU, s, s * (0.85 + rnd() * 0.45), s); tint(crystals, nC, hex, 1.15);
      put(halo, nC, x, 0.045, z, 0, s * 1.9, 1, s * 1.9); tint(halo, nC, hex, 0.5); nC++;
    };
    inside(46, 0.6, (x, z) => crystal(x, z, 0.26 + rnd() * 0.14));
    outside(54, (x, z, south) => crystal(x, z, south ? 0.6 + rnd() * 0.4 : 1 + rnd() * 1.6));
    done(crystals, nC); done(halo, nC);

    // —— 草丛 / 花丛 / 碎石：数量多、个头矮，不投影（只接收阴影）——
    const blade = (r, h, c, x, z, rx, rz) => part(new THREE.ConeGeometry(r, h, 3, 1, true), c, x, h / 2, z, rx, 0, rz);
    const tuftG = merge([blade(0.11, 0.75, 0x4fd63a, 0, 0, 0, 0.1), blade(0.1, 0.62, 0x7be84a, 0.17, 0.08, 0.2, -0.32), blade(0.1, 0.56, 0x3fbf2e, -0.16, 0.06, -0.15, 0.34), blade(0.09, 0.5, 0x9af25a, 0.02, -0.18, -0.36, 0), blade(0.09, 0.46, 0x5fe040, -0.04, 0.19, 0.42, 0.1)]);
    const tufts = mk(tuftG, 2800, true, null, false, true);
    let nG = 0;
    const tuft = (x, z, k) => { const s = (0.7 + rnd() * 0.9) * k; put(tufts, nG, x, 0, z, rnd() * TAU, s, s * (0.8 + rnd() * 0.7), s); tufts.setColorAt(nG++, _c.setRGB(0.85 + rnd() * 0.4, 0.9 + rnd() * 0.3, 0.7 + rnd() * 0.45)); };
    inside(2200, 0.1, (x, z) => tuft(x, z, 1));
    outside(520, (x, z) => tuft(x, z, 1.2));
    done(tufts, nG);
    const fl = (x, z, h) => [part(new THREE.CylinderGeometry(0.03, 0.03, h, 3, 1, true), 0x3a9a2e, x, h / 2, z), part(new THREE.OctahedronGeometry(0.16), 0xffffff, x, h + 0.04, z, 0, 0, 0, 1, 0.5, 1), part(new THREE.OctahedronGeometry(0.075), 0xffe14a, x, h + 0.1, z)];
    const flowerG = merge([...fl(0, 0, 0.42), ...fl(0.3, 0.12, 0.34), ...fl(-0.26, 0.2, 0.38), ...fl(0.08, -0.3, 0.3)]);
    const PETAL = [0xff5a6e, 0xff9ecb, 0xffe14a, 0xffffff, 0xb48cff, 0xff9d4d, 0x6fc8ff];
    const flowers = mk(flowerG, 680, true, null, false, true);
    let nF = 0;
    const flower = (x, z, k) => { const s = (0.85 + rnd() * 0.6) * k; put(flowers, nF, x, 0, z, rnd() * TAU, s, s * (0.85 + rnd() * 0.5), s); tint(flowers, nF++, pick(PETAL), 1); };
    inside(540, 0.15, (x, z) => flower(x, z, 1));
    outside(120, (x, z) => flower(x, z, 1.3));
    done(flowers, nF);
    const pebG = merge([part(icoF(0.3, 0), 0xc9d0dc, 0, 0.12, 0, 0, 0, 0, 1, 0.5, 0.8), part(icoF(0.2, 0), 0xaab3c2, 0.34, 0.07, 0.14, 0, 0, 0, 1, 0.5, 0.8), part(icoF(0.15, 0), 0xd8dee8, -0.26, 0.05, 0.2)]);
    const pebbles = mk(pebG, 340, false, null, false, true);
    let nPb = 0;
    const peb = (x, z, k) => { const s = (0.7 + rnd() * 0.9) * k; put(pebbles, nPb++, x, 0, z, rnd() * TAU, s); };
    inside(260, 0.1, (x, z) => peb(x, z, 1));
    outside(60, (x, z) => peb(x, z, 1.5));
    done(pebbles, nPb);

    // —— 远景：两层绿色丘陵（近层鲜绿、远层偏蓝绿，不吃雾，蓝天下有层次）——
    const hills = (n, c0, c1, h0, h1, w0, w1, cols) => {   // 沿方形环带摆放（Chebyshev 距离），不侵入围栏
      const ps = [];
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU + rnd() * 0.16, k = 1 / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a))), c = c0 + rnd() * (c1 - c0);
        const x = Math.cos(a) * k * c, z = Math.sin(a) * k * c, w = w0 + rnd() * (w1 - w0), h = h0 + rnd() * (h1 - h0), tx = -Math.sin(a) * w * 0.6, tz = Math.cos(a) * w * 0.6;
        ps.push(part(icoF(1, 1), pick(cols), x, -h * 0.12, z, 0, rnd() * TAU, 0, w, h, w * (0.7 + rnd() * 0.4)));
        ps.push(part(icoF(1, 1), pick(cols), x + tx, -h * 0.2, z + tz, 0, rnd() * TAU, 0, w * 0.75, h * 0.72, w * 0.6));
      }
      this.scene.add(new THREE.Mesh(merge(ps), new THREE.MeshLambertMaterial({ vertexColors: true, fog: false })));
    };
    hills(36, ARENA + 34, ARENA + 54, 9, 18, 14, 22, [0x7ed957, 0x6ccb4a, 0x8fe264]);     // 近层：鲜绿丘陵（贴近场地边缘，靠近边界时出现在画面上方）
    hills(28, ARENA + 80, ARENA + 124, 26, 48, 28, 50, [0xa5ddb0, 0x97d3b4, 0xb4e4b8]);   // 远层：偏蓝绿的远山

    // —— 装饰的柔和假阴影（精美档改用真实阴影后隐藏）——
    this.dshade = inst(new THREE.CircleGeometry(1, 16).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x3b4f7a, transparent: true, opacity: 0.34, depthWrite: false, alphaMap: radialTex([[0, 255], [0.55, 215], [1, 0]]) }), blobs.length / 3, this.scene, false);
    for (let i = 0; i < blobs.length; i += 3) put(this.dshade, i / 3, blobs[i], 0.025, blobs[i + 1], 0, blobs[i + 2], 1, blobs[i + 2]);
    done(this.dshade, blobs.length / 3); this.dshade.instanceMatrix.setUsage(THREE.StaticDrawUsage); this.dshade.visible = !this.q.shadows;
  }

  buildEnemies() {
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.em = ENEMIES.map((_, i) => { const m = inst(enemyGeo(i), mat, i >= 6 ? 6 : MAXE, this.scene, true); m.castShadow = true; return m; });
    this.ec = ENEMIES.map(() => 0);
    this.elite = inst(eliteGeo(), mat, 48, this.scene, true); this.elite.castShadow = true; this.ne = 0;   // 精英头顶金冠（独立实例化批次）
    this.shadow = inst(new THREE.CircleGeometry(1, 14).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x3b4f7a, transparent: true, opacity: 0.3, depthWrite: false }), MAXE + 8, this.scene, false);   // 柔和蓝灰假阴影
  }

  rebuildModels() {   // 画质档位切换后按新细分重建敌人 / 角色几何
    for (let i = 0; i < this.em.length; i++) { this.em[i].geometry.dispose(); this.em[i].geometry = enemyGeo(i); }
    this.elite.geometry.dispose(); this.elite.geometry = eliteGeo();
    for (const o of this.players.values()) o.char = -1;   // 下一帧按新细分重建角色骨架
    if (this.show) { const ch = this.showcase; this.showcase = -1; this.setShowcase(ch); }
  }

  buildFx() {
    const add = new THREE.MeshBasicMaterial({ color: 0xffffff, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false });
    const lam = new THREE.MeshLambertMaterial({ vertexColors: true });
    const disc = new THREE.CircleGeometry(1, 30).rotateX(-Math.PI / 2);
    this.disc = inst(disc, add.clone(), 96, this.scene, true); this.disc.material.map = radialTex([[0, 255], [0.4, 110], [1, 0]]);
    this.ring = inst(disc, add.clone(), 96, this.scene, true); this.ring.material.map = radialTex([[0, 0], [0.6, 0], [0.8, 255], [0.9, 120], [1, 0]]);
    this.seg = inst(box(1, 1, 1), add, 360, this.scene, true);
    this.par = inst(box(1, 1, 1), add, 600, this.scene, true);
    this.bar = inst(box(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false }), 64, this.scene, true);
    const g = (parts, cap) => { const m = inst(merge(parts), lam, cap, this.scene, true); m.castShadow = true; return m; };
    // 飞剑：加厚剑身 + 血槽 + 护手 + 剑首（配合 spin() 做真 3D 自转）
    this.sword = g([part(box(1.3, 0.1, 0.24), 0xe8f6ff, 0.12, 0, 0), part(box(1.12, 0.13, 0.07), 0x8fe4ff, 0.1, 0, 0), part(box(0.12, 0.16, 0.62), 0xd9b24a, -0.45, 0, 0), part(box(0.26, 0.1, 0.12), 0x6b4a2a, -0.62, 0, 0), part(ico(0.09), 0xffd76a, -0.78, 0, 0)], 80);
    // 竖向渐变贴图（0 = 顶部，1 = 底部）
    const lin = (stops) => { const c = document.createElement('canvas'); c.width = 4; c.height = 64; const g2 = c.getContext('2d'), gr = g2.createLinearGradient(0, 0, 0, 64); for (const s of stops) gr.addColorStop(s[0], 'rgb(' + s[1] + ',' + s[1] + ',' + s[1] + ')'); g2.fillStyle = gr; g2.fillRect(0, 0, 4, 64); return new THREE.CanvasTexture(c); };
    // 火焰新星：开口圆柱火墙（底部亮、顶部淡出）
    this.wall = inst(new THREE.CylinderGeometry(1, 1, 1, 40, 1, true).translate(0, 0.5, 0), add.clone(), 48, this.scene, true);
    this.wall.material.map = lin([[0, 0], [0.3, 70], [0.7, 190], [1, 255]]); this.wall.material.side = THREE.DoubleSide;
    // 柔光片（始终朝向镜头）：宝石光晕
    this.halo = inst(new THREE.PlaneGeometry(2, 2), add.clone(), 280, this.scene, true); this.halo.material.map = radialTex([[0, 255], [0.25, 120], [0.6, 30], [1, 0]]);
    // 毒雾：多层半透明球
    this.fogb = inst(sph(1), add.clone(), 96, this.scene, true);
    // 冰霜领域：立起的冰刺（锥体，底面在 y=0）
    this.spike = g([part(cone(0.2, 1.3, 5), 0xffffff, 0, 0.65, 0), part(cone(0.13, 0.8, 5), 0xe6fbff, 0.22, 0.4, 0.05)], 96);
    // 真 3D 姿态：偏航(Y) → 俯仰(Z) → 滚转(X)，用完立刻把欧拉顺序还原，避免影响 put()
    this.spin = (m, i, x, y, z, yaw, pitch, roll, s, sy) => { _o.position.set(x, y, z); _o.rotation.set(roll, yaw, pitch, 'YZX'); _o.scale.set(s, sy == null ? s : sy, s); _o.updateMatrix(); m.setMatrixAt(i, _o.matrix); _o.rotation.order = 'XYZ'; };
    this.ward = g([part(cyl(0.62, 0.62, 0.1, 8), 0xffe9a8, 0, 0, 0, 0, 0, 1.57), part(box(0.14, 0.14, 0.9), 0xd9b24a, 0.06, 0, 0), part(box(0.14, 0.8, 0.14), 0xd9b24a, 0.06, 0, 0)], 24);
    this.drone = g([part(cyl(0.26, 0.3, 0.16, 6), 0x8a94a8, 0, 0, 0), part(box(1.0, 0.05, 0.1), 0x566070, 0, 0.08, 0), part(box(0.1, 0.05, 1.0), 0x566070, 0, 0.08, 0), part(ico(0.1), 0x7df9ff, 0.28, -0.06, 0)], 32);
    this.turret = g([part(cyl(0.45, 0.6, 0.5, 6), 0x4a5262, 0, 0.25, 0), part(box(0.7, 0.36, 0.5), 0xff9d4d, 0, 0.68, 0), part(cyl(0.09, 0.09, 0.7, 5), 0x2a2e38, 0.55, 0.7, 0, 0, 0, 1.57)], 16);
    this.spirit = g([part(cone(0.42, 1.1, 5), 0xb48cff, 0, 0.75, 0), part(sph(0.3), 0xe6dcff, 0, 1.35, 0), part(box(0.06, 0.08, 0.1), 0x2a1a4a, 0.26, 1.4, 0.1), part(box(0.06, 0.08, 0.1), 0x2a1a4a, 0.26, 1.4, -0.1)], 16);
    this.missile = g([part(cyl(0.14, 0.14, 0.7, 6), 0xb8c2cc, 0, 0, 0, 0, 0, 1.57), part(cone(0.14, 0.3, 6), 0xff5a3c, 0.5, 0, 0, 0, 0, -1.57), part(box(0.2, 0.02, 0.44), 0x6b7686, -0.3, 0, 0)], 48);
    this.boom = g([part(box(0.9, 0.08, 0.18), 0xe8dcc0, 0.4, 0, 0, 0, 0.6, 0), part(box(0.9, 0.08, 0.18), 0xe8dcc0, -0.4, 0, 0, -0.6, 0), part(box(0.18, 0.08, 0.9), 0xc8b890, 0, 0, 0.4, 0.6, 0, 0), part(box(0.18, 0.08, 0.9), 0xc8b890, 0, 0, -0.4, -0.6, 0, 0)], 40);
    this.dagger = g([part(box(0.7, 0.04, 0.1), 0xe8f4ff, 0.1, 0, 0), part(box(0.06, 0.06, 0.24), 0x6b4a2a, -0.26, 0, 0)], 80);
    this.axe = g([part(cyl(0.05, 0.05, 1.2, 5), 0x6b4a2a, 0, 0, 0, 0, 0, 1.57), part(box(0.5, 0.08, 0.6), 0xb8c2cc, 0.45, 0, 0.1), part(box(0.5, 0.08, 0.3), 0x8a94a8, 0.45, 0, -0.3)], 40);
    this.orb = g([part(ico(1, 1), 0xffffff, 0, 0, 0)], 400);
    this.gem = g([part(new THREE.OctahedronGeometry(0.3), 0xffffff, 0, 0, 0, 0, 0, 0, 1, 1.4, 1)], 260);
    this.heart = g([part(sph(0.24), 0xff4a5c, 0, 0.1, 0.12), part(sph(0.24), 0xff4a5c, 0, 0.1, -0.12), part(cone(0.33, 0.45, 4), 0xff4a5c, 0, -0.2, 0, Math.PI, 0, 0)], 12);
    this.coin = g([part(cyl(0.26, 0.26, 0.07, 8), 0xffd23c, 0, 0, 0, 0, 0, 1.57)], 40);
    this.chest = g([part(box(0.9, 0.55, 0.6), 0x8a5a2a, 0, 0.28, 0), part(box(0.94, 0.2, 0.64), 0xffd23c, 0, 0.6, 0), part(box(0.16, 0.24, 0.1), 0xfff2a8, 0, 0.45, 0.32)], 8);
  }

  /* ------------------------------------------------------------ 画质 / 尺寸 */
  setQuality(q) {
    const tier = QUALITY[typeof q === 'string' ? q : q && q.tier] || QUALITY_ALIAS[typeof q === 'string' ? q : q && q.tier];
    if (tier) {   // 流畅 / 均衡 / 精美
      this.q.tier = tier.name; this.q.dpr = tier.dpr; this.q.particles = tier.particles; this.q.shadows = tier.shadows;
      if (SEG !== SEG_OF[tier.name]) { SEG = SEG_OF[tier.name]; this.rebuildModels(); }   // 换档 → 按新细分重建模型
      this.autoScale = 1; this.qualityForced = false;
      try { window.localStorage.setItem(QUALITY_KEY, tier.name); } catch (e) { /* ignore */ }
    } else if (q && typeof q === 'object') {
      // 旧调用兼容：只接受粒子上限（且不超过当前档位上限）；DPR 与阴影一律由档位决定（永不低于 1.0）
      if (q.particles != null) this.q.particles = clamp(Math.min(q.particles | 0, QUALITY[this.q.tier].particles), 60, 900);
    }
    this.pcap = this.q.particles;
    this.applyShadows();
    this.scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
    this.resize();
  }
  applyPixelRatio() {
    const cap = this.q.dpr, base = Math.min(window.devicePixelRatio || 1, cap);
    this.renderer.setPixelRatio(Math.max(1, Math.min(cap, base * this.autoScale)));   // DPR 下限永远不低于 1
  }
  perfTick(dt) {   // 只在持续低帧时自动降档，持续高帧后回升
    if (document.hidden || !(dt > 0) || dt > 0.5) return;
    const p = this.perf; p.t += dt; p.n++;
    if (p.t < 1) return;
    const fps = p.n / p.t; p.t = 0; p.n = 0;
    if (fps < 42) {
      p.high = 0;
      if (++p.low >= 4 && this.autoScale > 0.7) { this.autoScale = Math.max(0.7, this.autoScale - 0.15); p.low = 0; this.applyPixelRatio(); }
    } else if (fps > 55) {
      p.low = 0;
      if (++p.high >= 8 && this.autoScale < 1) { this.autoScale = Math.min(1, this.autoScale + 0.15); p.high = 0; this.applyPixelRatio(); }
    } else { p.low = 0; p.high = 0; }
  }
  resize() {
    const w = window.innerWidth || 360, h = window.innerHeight || 640;
    this.applyPixelRatio();
    this.renderer.setSize(w, h, false);
    this.w = w; this.h = h;
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    const hf = Math.tan((25 * Math.PI) / 180) * (w / h);
    this.d = clamp(13 / hf, 26, 64);
    this.hw = this.d * hf; this.hd = (this.d * Math.tan((25 * Math.PI) / 180)) / Math.sin(this.pitch);
    this.scene.fog.near = this.d * 1.15; this.scene.fog.far = this.d * 2.7;
    const far = (this.d * Math.sin(this.pitch)) / Math.tan(this.pitch - 25 * Math.PI / 180) - this.d * Math.cos(this.pitch);   // 屏幕顶端对应的地面距离
    this.setShadowFrustum(clamp(Math.max(this.hw, far) + 3, 24, 56));   // 阴影范围只覆盖镜头里玩家周围的一圈
  }
  /* SHAKE-CORE-BEGIN  纯逻辑（不依赖 three）：test/shake-test.mjs 会原样提取两个标记之间的文本，在 node 里求值 */
  static makeShakeCore() {
    const SHAKE_CAP = 0.42;            // 震动幅度硬上限：再密集的触发也压在这一档
    const SHAKE_DECAY = 3.4;           // 每秒线性衰减（约 0.12 秒内必回到 0）
    const SHAKE_INTENSITY = { off: 0, weak: 0.55, strong: 1 };   // 设置里的 关 / 弱（默认）/ 强
    const SHAKE_PRESETS = { heavy: 0.42, boss: 0.36, bossdie: 0.42, ult: 0.26 };   // 允许震动的只有：玩家重击 / Boss 技能 / Boss 倒下 / 大招
    class ShakeCore {
      constructor() { this.amp = 0; this.gain = SHAKE_INTENSITY.weak; }
      setMode(m) { this.gain = SHAKE_INTENSITY[m] != null ? SHAKE_INTENSITY[m] : SHAKE_INTENSITY.weak; return this.gain; }
      trigger(kind, k) {   // 同帧多次触发取最大值，不累加；未登记的事件（闪电链 / 小爆炸 / 小怪死亡…）与旧式数值调用一律不震
        const a = Math.min(SHAKE_CAP, (SHAKE_PRESETS[kind] || 0) * (k == null ? 1 : k));
        if (a > this.amp) this.amp = a;
        return this.amp * this.gain;
      }
      step(dt) { if (this.amp > 0) this.amp = Math.max(0, this.amp - SHAKE_DECAY * Math.max(0, dt)); return this.amp * this.gain; }
    }
    return { SHAKE_CAP, SHAKE_DECAY, SHAKE_INTENSITY, SHAKE_PRESETS, ShakeCore };
  }
  /* SHAKE-CORE-END */
  core() { return this.shakeCore || (this.shakeCore = new (this.constructor.makeShakeCore().ShakeCore)()); }
  shake(kind, k) { this.core().trigger(kind, k); }
  setShake(mode) { const c = this.core(); c.setMode(mode); c.amp = 0; this.shk = 0; }
  stepShake(dt) { this.shk = this.core().step(dt); return this.shk; }
  reset() { for (const o of this.players.values()) { this.scene.remove(o.group); o.label.remove(); } this.players.clear(); this.segs.length = 0; this.rings.length = 0; this.flashes.length = 0; for (const p of this.pts) p.life = 0; }

  /* ------------------------------------------------------------ 小工具 */
  project(x, y, z) { _v.set(x, y, z).project(this.camera); return [(_v.x * 0.5 + 0.5) * this.w, (-_v.y * 0.5 + 0.5) * this.h, _v.z]; }
  /* 范围技能的地面边界：亮环正好压在半径 r 上 + 沿边缘转动的刻度（刻度数随画质档位） */
  edge(x, z, r, cr, cg, cb, ph, n) {
    this.addDisc('ring', x, z, r * 1.19, cr, cg, cb, 0.09);   // 环贴图的亮带在 0.8~0.9 处 → 乘 1.19 后亮环落在半径 r 上
    if (n == null) n = this.pcap >= 900 ? 12 : this.pcap >= 600 ? 9 : 6;
    for (let i = 0; i < n; i++) { const a = ph + (i * TAU) / n, cs = Math.cos(a) * r, sn = Math.sin(a) * r; this.addSeg(x + cs * 0.9, 0.08, z + sn * 0.9, x + cs * 1.05, 0.08, z + sn * 1.05, 0.09, cr * 0.8, cg * 0.8, cb * 0.8); }
  }
  num(x, y, z, text, cls, elem) {
    const p = this.project(x, y, z);
    if (p[2] > 1 || p[0] < -40 || p[0] > this.w + 40 || p[1] < -40 || p[1] > this.h + 40) return;
    const el = this.nums[this.ni = (this.ni + 1) % this.nums.length], ec = NUM_CSS[elem | 0];
    el.textContent = text; el.className = 'dn ' + cls;
    if (ec) { el.style.color = ec[0]; el.style.textShadow = '0 1px 2px rgba(8,10,20,.95), 0 0 7px ' + ec[1]; }   // 元素伤害：字色 + 同色外发光（暴击只放大字号，颜色仍按元素）
    else { el.style.color = ''; el.style.textShadow = ''; }   // 物理：白色
    const b = 'translate(' + (p[0] + (Math.random() - 0.5) * 22).toFixed(0) + 'px,' + p[1].toFixed(0) + 'px) ';
    if (el.animate) el.animate([{ opacity: 1, transform: b + 'translate(-50%,-50%) scale(1.35)' }, { opacity: 1, transform: b + 'translate(-50%,-90%) scale(1)', offset: 0.25 }, { opacity: 0, transform: b + 'translate(-50%,-190%) scale(0.9)' }], { duration: 700, easing: 'ease-out' });
  }
  burst(x, y, z, n, c, sp, size, life, up) {
    for (let i = 0; i < n; i++) {
      if (this.pn >= this.pcap) return;
      const p = this.pts[this.pi = (this.pi + 1) % this.pts.length]; this.pn++;
      const a = Math.random() * TAU, v = sp * (0.4 + Math.random() * 0.6);
      p.x = x; p.y = y; p.z = z; p.vx = Math.cos(a) * v; p.vz = Math.sin(a) * v; p.vy = (up || 0) * (0.5 + Math.random()); p.g = 14;
      p.s = size * (0.6 + Math.random() * 0.6); p.max = p.life = life * (0.6 + Math.random() * 0.5); p.r = c[0]; p.gr = c[1]; p.b = c[2];
    }
  }
  seg3(x0, y0, z0, x1, y1, z1, w, c, life) {
    if (this.segs.length > 260) return;
    this.segs.push({ x0, y0, z0, x1, y1, z1, w, r: c[0], g: c[1], b: c[2], life, max: life });
  }
  addSeg(x0, y0, z0, x1, y1, z1, w, r, g, b) {
    if (this.ns >= 360) return;
    const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0, len = Math.hypot(dx, dy, dz) || 0.001;
    _o.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    _o.quaternion.setFromUnitVectors(_v.set(1, 0, 0), _v2.set(dx / len, dy / len, dz / len));
    _o.scale.set(len, w, w); _o.updateMatrix();
    this.seg.setMatrixAt(this.ns, _o.matrix); rgb(this.seg, this.ns, r, g, b); this.ns++;
  }
  addDisc(m, x, z, r, cr, cg, cb, y) { const k = m === 'disc' ? 'ndisc' : 'nring', n = this[k]; if (n >= 96) return; put(this[m], n, x, y || 0.06, z, 0, r, 1, r); rgb(this[m], n, cr, cg, cb); this[k] = n + 1; }

  /* ------------------------------------------------------------ 特效事件 */
  fx(f, view) {
    const k = f[0], ev = this.onEvent;
    if (k === 0) {
      const fl = f[4], crit = fl & 1, c = ELEM_RGB[(fl >> 1) & 7] || ELEM_RGB[0];
      const el = (fl >> 1) & 7;
      this.num(f[1], 2.0, f[2], f[3] + (crit ? '!' : ''), (crit ? 'crit' : '') + (el ? ' e' + el : ''), el);   // 按元素着色
      if (crit) { this.burst(f[1], 1, f[2], 4, c, 5, 0.16, 0.3, 4); if (ev) ev('hit'); }
    } else if (k === 1) {
      for (let i = 2; i + 1 < f.length; i += 2) {
        const x0 = f[i - 1], z0 = f[i], x1 = f[i + 1], z1 = f[i + 2], d = Math.hypot(x1 - x0, z1 - z0), n = clamp(Math.round(d / 1.8), 2, 7);
        let px = x0, pz = z0;
        const y0 = i === 2 ? 1.6 : 1.1, ox = -(z1 - z0) / (d || 1), oz = (x1 - x0) / (d || 1);
        let py = y0;
        for (let j = 1; j <= n; j++) {
          const t = j / n, jt = j === n ? 0 : (Math.random() - 0.5) * 1.3, jy = j === n ? 0 : (Math.random() - 0.5) * 1.2;   // 折线在高度上也有起伏：真 3D 闪电
          const x = x0 + (x1 - x0) * t + ox * jt, z = z0 + (z1 - z0) * t + oz * jt, y = y0 + (1.1 - y0) * t + jy;
          this.seg3(px, py, pz, x, y, z, 0.2, [1.7, 1.5, 0.55], 0.16 + Math.random() * 0.08);   // 亮芯（雷电 = 黄色折线，与冰 / 火的直线 / 火墙区分）
          this.seg3(px, py, pz, x, y, z, 0.6, [0.6, 0.42, 0.05], 0.14);   // 外晕
          if (j === n || (j & 1) === 0) this.addDisc('disc', x, z, 0.9, 0.6, 0.5, 0.12, y);   // 节点光晕
          px = x; py = y; pz = z;
        }
        if (i > 2) { this.rings.push({ x: x1, z: z1, r0: 0.3, r1: 1.6, life: 0.18, max: 0.18, c: [1.4, 1.1, 0.3] }); this.burst(x1, 1, z1, 3, ELEM_RGB[3], 6, 0.14, 0.25, 5); }
      }
      if (ev) ev('zap');   // 闪电链：不震
    } else if (k === 2) {
      const c = ELEM_RGB[f[4]] || ELEM_RGB[1], r = f[3];
      this.flashes.push({ x: f[1], z: f[2], r: r * 1.25, life: 0.28, max: 0.28, c });
      this.rings.push({ x: f[1], z: f[2], r0: r * 0.3, r1: r * 1.15, life: 0.32, max: 0.32, c });
      this.burst(f[1], 0.8, f[2], Math.round(clamp(r * 5, 6, 22)), c, 3 + r * 2.2, 0.2, 0.5, 7);
      /* 爆炸里只有 Boss 技能（元素 4）与召唤系大招（元素 5）会震；玩家自己的火 / 冰小爆炸不震 */
      if (f[4] === 4) this.shake('boss', clamp(r / 5, 0.7, 1)); else if (f[4] === 5) this.shake('ult', clamp(r / 5, 0.7, 1));
      if (ev) ev('boom');
    } else if (k === 3) {
      const c = DEATH_RGB[f[3]] || DEATH_RGB[0], big = f[4];
      this.burst(f[1], 0.8 * big, f[2], big > 1 ? 22 : 7, c, 4.5 * big, 0.2 * big, 0.5, 6);
      if (big > 1) this.rings.push({ x: f[1], z: f[2], r0: 0.5, r1: 3.5, life: 0.4, max: 0.4, c: [1, 0.8, 0.3] });   // 小怪 / 精英死亡：只有光环，不震
      if (ev) ev('kill');
    } else if (k === 4) {
      const o = this.players.get(f[1]); if (o) o.flashT = 0.18;
      this.num(f[2], 2.3, f[3], '-' + f[4], 'hurt');
      this.burst(f[2], 1, f[3], 6, [1, 0.2, 0.25], 4, 0.15, 0.4, 5);
      /* 玩家受击：只有「重击」（单次掉血 ≥ 最大生命的 12%）才震，被小怪蹭一下不震 */
      if (f[1] === view.localId) { const vp = view.players.get(f[1]); if (f[4] >= (vp && vp.maxHp || 100) * 0.12) this.shake('heavy'); if (ev) ev('hurt'); }
    } else if (k === 5) { this.burst(f[1], 1, f[2], 5, [1, 0.9, 0.5], 4, 0.12, 0.25, 4); if (ev) ev('block'); }
    else if (k === 6) {
      this.rings.push({ x: f[2], z: f[3], r0: 0.5, r1: 5, life: 0.6, max: 0.6, c: [1, 0.85, 0.35] });
      this.rings.push({ x: f[2], z: f[3], r0: 0.3, r1: 3, life: 0.9, max: 0.9, c: [0.5, 0.9, 1] });
      this.seg3(f[2], 0, f[3], f[2], 16, f[3], 0.7, [1, 0.85, 0.4], 0.6);
      this.burst(f[2], 0.5, f[3], 26, [1, 0.85, 0.35], 5, 0.18, 0.8, 10);
      if (f[1] === view.localId && ev) ev('level');
    } else if (k === 7) { if (f[1] === view.localId && ev) ev('shoot' + f[2]); }
    else if (k === 8) { this.seg3(f[1], 0.08, f[2], f[3], 0.08, f[4], 2.6, [0.5, 0.04, 0.06], f[5]); if (ev) ev('warn'); }
    else if (k === 9) {
      if (f[3] === 0) { this.burst(f[1], 0.5, f[2], 2, [0.5, 0.8, 1], 2, 0.08, 0.25, 4); if (ev) ev('gem'); }
      else if (f[3] === 1) { this.burst(f[1], 0.6, f[2], 10, [1, 0.3, 0.4], 3, 0.15, 0.5, 7); if (ev) ev('heal'); }
      else { this.burst(f[1], 0.6, f[2], 6, [1, 0.85, 0.3], 3, 0.12, 0.4, 6); if (ev) ev('coin'); }
    } else if (k === 10) {
      this.rings.push({ x: f[1], z: f[2], r0: 0.5, r1: 4.5, life: 0.6, max: 0.6, c: [1, 0.85, 0.35] });
      this.burst(f[1], 0.8, f[2], 30, [1, 0.85, 0.35], 6, 0.2, 0.9, 12);
      if (ev) ev('chest');
    } else if (k === 11) {
      this.rings.push({ x: f[1], z: f[2], r0: 0.5, r1: f[3], life: 0.4, max: 0.4, c: [0.6, 0.9, 1.5] });
      this.flashes.push({ x: f[1], z: f[2], r: f[3], life: 0.35, max: 0.35, c: [0.3, 0.6, 0.9] });
      if (ev) ev('freeze');
    } else if (k === 12) {
      const P = view.players.get(f[1]); _c.set(P && P.char != null ? CHARS[P.char].color : 0xffffff);
      for (let i = 0; i < 4; i++) { const o = (i - 1.5) * 0.35; this.seg3(f[2] + o, 0.4 + i * 0.3, f[3], f[4] + o, 0.4 + i * 0.3, f[5], 0.22, [_c.r * 1.5, _c.g * 1.5, _c.b * 1.5], 0.28); }
      if (ev && f[1] === view.localId) ev('dash');
    } else if (k === 13) { if (ev) ev('banner' + f[1]); }
    else if (k === 14) { this.num(f[1], 2.4, f[2], '+' + f[3], 'heal'); }
    else if (k === 15) {
      this.rings.push({ x: f[2], z: f[3], r0: 0.4, r1: 4, life: 0.7, max: 0.7, c: [1, 1, 1] });
      this.seg3(f[2], 0, f[3], f[2], 18, f[3], 0.9, [0.8, 0.9, 1.2], 0.7);
      if (ev) ev('level');
    } else if (k === 16) { this.num(f[1], 2.5, f[2], ['格挡', '闪避', '护盾', '破盾', '倒地', '阵亡'][f[3]] || '', 'txt'); }
  }

  /* ------------------------------------------------------------ 每帧更新 */
  updatePlayers(view, dt) {
    const pv = this.pv; pv.length = 0;
    for (const o of this.players.values()) o.seen = false;
    for (const P of view.players.values()) {
      let o = this.players.get(P.id);
      const ci = P.char | 0;
      if (!o) {
        const group = new THREE.Group(), mat = new THREE.MeshLambertMaterial({ vertexColors: true });
        const rig = charRig(ci, mat); group.add(rig.root);
        const bubble = new THREE.Mesh(sph(1.25), new THREE.MeshBasicMaterial({ color: 0x7fd8ff, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
        bubble.position.y = 1.0; group.add(bubble);
        const label = document.createElement('div'); label.className = 'nm'; this.layer.appendChild(label);
        o = { group, rig, mat, bubble, label, char: ci, ang: P.ang || 0, flashT: 0, seen: true, txt: '', run: 0 }; this.players.set(P.id, o); this.scene.add(group);
      }
      o.seen = true; pv.push(P);
      if (o.char !== ci) { o.char = ci; o.group.remove(o.rig.root); disposeRig(o.rig); o.rig = charRig(ci, o.mat); o.group.add(o.rig.root); }
      const down = !(P.flags & 1), ch = !!(P.flags & 2);
      // 实测位移 → 移速 + 移动方向；跑动时朝移动方向平滑转身，停下后转回模拟朝向
      const mv = o.px != null && P.x === P.x && dt > 0, vx = mv ? (P.x - o.px) / dt : 0, vz = mv ? (P.z - o.pz) / dt : 0, sp = Math.hypot(vx, vz); o.px = P.x; o.pz = P.z;
      o.run += (clamp(sp / 5, 0, 1) - o.run) * Math.min(1, (dt || 0) * 10);
      const moving = sp > 1.2 && !down, tgt = moving ? Math.atan2(vz, vx) : (P.ang || 0);
      let da = tgt - o.ang; da = Math.atan2(Math.sin(da), Math.cos(da)); o.ang += da * Math.min(1, dt * (moving ? 12 : 8));
      o.group.position.set(P.x, down ? 0.4 : 0, P.z); o.group.rotation.set(0, -o.ang, down ? 1.45 : 0); o.group.scale.setScalar(1.38);
      charAnim(o.rig, this.t + P.id * 0.9, o.run, dt);
      // 脚下扬尘：每迈一步在身后脚侧喷一小团（走粒子池，发射频率随画质档位粒子上限浮动）
      if (moving && o.run > 0.45) {
        o.dust = (o.dust || 0) + dt * (8 + this.pcap * 0.012) * o.run;
        if (o.dust >= 1) {
          o.dust = 0; const side = Math.sin(o.rig.ph) > 0 ? 0.17 : -0.17, ux = vx / sp, uz = vz / sp;
          this.burst(P.x - ux * 0.24 - uz * side, 0.1, P.z - uz * 0.24 + ux * side, 2, [0.5, 0.44, 0.34], 1.1, 0.2, 0.5, 1.3);
        }
      }
      o.group.visible = !(P.flags & 16) || ((this.t * 16) & 1) || down;
      o.bubble.visible = (P.flags & 8) !== 0; if (o.bubble.visible) o.bubble.scale.setScalar(1 + Math.sin(this.t * 5) * 0.05);
      if (o.flashT > 0) { o.flashT -= dt; o.mat.emissive.setRGB(0.9, 0.1, 0.1); } else if (down) o.mat.emissive.setRGB(0.05, 0.05, 0.08); else o.mat.emissive.setRGB(ch ? 0.24 : 0.1, ch ? 0.24 : 0.1, ch ? 0.34 : 0.14);
      _c.set(CHARS[ci].color);
      const me = P.id === view.localId, k = down ? 0.25 : me ? 1.1 : 0.7;
      this.addDisc('ring', P.x, P.z, me ? 1.05 : 0.9, _c.r * k, _c.g * k, _c.b * k, 0.07);
      if (down) this.addDisc('disc', P.x, P.z, 2.2, 0.25, 0.02, 0.03, 0.05);
      // 头顶名牌：倒地 → 「✚ 倒地 N 秒」（可救，N 为流血倒计时）；引导复活 → 「救援中 N%」（位 5/6 与高位来自 sim.js 的 pflags）
      const txt = (P.name || '') + (P.char != null ? ' · ' + CHARS[P.char].name : '') + (down ? (P.flags & 32 ? ' · ✚ 倒地 ' + ((P.flags >> 16) & 63) + ' 秒' : ' · 阵亡') : (P.flags & 64) ? ' · 救援中 ' + ((P.flags >> 8) & 127) + '%' : ch ? ' · 选卡中' : '');
      if (txt !== o.txt) { o.txt = txt; o.label.textContent = txt; o.label.className = 'nm' + (me ? ' me' : '') + (down ? ' dn' : ''); }
      const s = this.project(P.x, 2.75, P.z); o.label.style.transform = 'translate(' + s[0].toFixed(1) + 'px,' + s[1].toFixed(1) + 'px) translate(-50%,-100%)';
    }
    for (const [id, o] of this.players) if (!o.seen) { this.scene.remove(o.group); disposeRig(o.rig); o.label.remove(); this.players.delete(id); }
  }

  updateEnemies(view) {
    const ec = this.ec, pv = this.pv, t = this.t, corpses = view.corpses; let ne = 0;
    ec.fill(0);
    let ns = 0, nb = 0; const mm = view.time / 60;
    for (const e of view.enemies.values()) {
      const ty = e.type | 0, m = this.em[ty], i = ec[ty], an = ENEMY_ANIM[ty] || ENEMY_ANIM[0];
      if (!m) continue;
      if (i >= m.instanceMatrix.count) continue;
      ec[ty] = i + 1;
      const big = e.flags & 1 ? 1.6 : 1, s = big * (0.25 + 0.75 * e.s), frz = e.flags & 4, boss = e.flags & 2, stun = e.flags & 64;
      let bd = 1e9, bx = 1, bz = 0;
      for (let k = 0; k < pv.length; k++) { const P = pv[k], dx = P.x - e.x, dz = P.z - e.z, d = dx * dx + dz * dz; if (d < bd) { bd = d; bx = dx; bz = dz; } }
      if (!frz) e.ang = Math.atan2(bz, bx);
      const ph = e.walk + e.id * 1.7, still = frz || stun;   // 冰冻 / 眩晕时定格
      const sn = Math.sin(ph), cs = Math.cos(ph);
      // 行走：颠簸 + 左右摇摆 + 挤压拉伸；悬浮型：上下浮动 + 翅膀抖动
      const mvk = still ? 0 : 0.4 + 0.6 * Math.min(1, (e.mv || 0) / 2.5);   // 颠簸 / 摇摆幅度随实际移速缩放：站定时只剩轻微晃动
      let y = still ? (an[4] || 0) : an[4] + (an[5] ? Math.sin(t * an[6] + e.id) * an[5] : 0) + Math.abs(sn) * an[1] * mvk * 1.25;
      let sq = still ? 1 : 1 + sn * an[3] * mvk * 1.3, sway = still ? 0 : cs * an[2] * mvk * 1.4, lean = still ? 0 : -Math.min(0.16, (e.mv || 0) * 0.04);   // 负值 = 移动时前倾
      if (!still && an[5]) sq = 1 + Math.sin(t * 22 + e.id) * an[3];
      if (stun && !frz) { sway = Math.sin(t * 30 + e.id) * 0.12; y = (an[4] || 0) + 0.02; }   // 眩晕：原地打晃
      // 受击：后仰 + 轻微弹跳，随后回正
      if (e.hit > 0) { const h = e.hit / 0.2; lean = Math.sin(h * Math.PI) * (boss ? 0.12 : 0.42); y += Math.sin(h * Math.PI) * 0.12; sq *= 1 + h * 0.12; }   // 正值 = 后仰
      const wide = 1 + (sq - 1) * -0.5;   // 体积近似守恒
      putE(m, i, e.x, y, e.z, -e.ang, lean, sway, s * wide, s * sq, s * wide);
      let r = 1, g = 1, b = 1;
      if (frz) { r = 0.55; g = 0.95; b = 1.8; }
      else {
        if (e.flags & 8) { r = 0.75; g = 0.92; b = 1.3; }
        if (e.flags & 16) { r *= 1.5; g *= 0.8; b *= 0.55; }
        if (e.flags & 32) { r *= 0.75; g *= 1.35; b *= 0.7; }
      }
      if (big > 1) { r *= 1.3; g *= 1.1; b *= 0.6; }
      if (e.flash > 0) { const f = 2.8 - (1 - e.flash / 0.09) * 0.8; r = f; g = f; b = f; }
      rgb(m, i, r, g, b);
      if (big > 1 && !boss && ne < 48) {   // 精英：头顶悬浮金冠
        const cy = (ELITE_H[ty] || 1.6) * s * sq + y + 0.22 + Math.sin(t * 3 + e.id) * 0.05, ks = s * 0.85;
        putE(this.elite, ne, e.x, cy, e.z, -e.ang + t * 1.5, lean * 0.6, sway * 0.6, ks, ks, ks); rgb(this.elite, ne, e.flash > 0 ? 2.2 : 1.5, e.flash > 0 ? 2.2 : 1.4, e.flash > 0 ? 2.2 : 1.2); ne++;
      }
      const rad = ENEMIES[ty].r * s;
      if (ns < MAXE + 8) put(this.shadow, ns++, e.x, 0.03, e.z, 0, rad * 1.2, 1, rad * 1.2);
      if (big > 1 && nb < 30) {
        const h = ENEMIES[ty].r * 3.4 + 0.5, w = 1.6 * big, f = clamp(e.hp / (ENEMIES[ty].hp * 8 * (1 + 0.35 * mm + 0.03 * mm * mm)), 0.02, 1);
        put(this.bar, nb, e.x, h, e.z, 0, w, 0.16, 0.05, -0.6); rgb(this.bar, nb, 0.1, 0.02, 0.03); nb++;
        put(this.bar, nb, e.x - (w * (1 - f)) / 2, h, e.z + 0.01, 0, w * f, 0.12, 0.05, -0.6); rgb(this.bar, nb, 1, 0.75, 0.2); nb++;
        this.addDisc('ring', e.x, e.z, rad * 1.5, 0.5, 0.38, 0.1, 0.05);
      }
    }
    // 尸体：向后倒下 → 贴地 → 缩小消失（Boss 倒下更慢并伴随碎裂闪光）
    for (let c = 0; c < corpses.length; c++) {
      const k = corpses[c], ty = k.type | 0, m = this.em[ty], i = ec[ty], an = ENEMY_ANIM[ty] || ENEMY_ANIM[0];
      if (!m || i >= m.instanceMatrix.count) continue;
      ec[ty] = i + 1;
      const u = Math.min(1, k.t / k.dur), fall = Math.min(1, u / 0.45), ease = 1 - (1 - fall) * (1 - fall);
      const shrink = u < 0.5 ? 1 : Math.max(0.02, 1 - (u - 0.5) / 0.5), s = k.big * shrink;
      const lean = ease * 1.45, pop = Math.sin(Math.min(1, u / 0.45) * Math.PI) * 0.25 * k.big, f = 2.2 - u * 1.4;   // 向后仰倒
      putE(m, i, k.x, (an[4] || 0) * (1 - ease) + pop + Math.sin(fall * Math.PI) * 0.35 * k.big, k.z, -k.ang, lean, k.side * ease * 0.25, s, s * (1 - ease * 0.12), s);
      rgb(m, i, f, f * (0.8 + 0.2 * u), f * (0.8 + 0.2 * u));
      const rad = ENEMIES[ty].r * s;
      if (ns < MAXE + 8) put(this.shadow, ns++, k.x, 0.03, k.z, 0, rad * 1.2, 1, rad * 1.2);
      if (k.boss && !k.done && u > 0.25) { k.done = 1; this.burst(k.x, 1.6, k.z, 26, DEATH_RGB[ty] || DEATH_RGB[0], 7, 0.34, 0.9, 9); this.rings.push({ x: k.x, z: k.z, r0: 0.6, r1: 5, life: 0.5, max: 0.5, c: [1, 0.85, 0.4] }); this.shake('bossdie'); }
    }
    for (let i = 0; i < this.em.length; i++) done(this.em[i], ec[i]);
    done(this.elite, ne);
    done(this.shadow, ns); done(this.bar, nb);
  }

  updateWorld(F, view) {
    const t = this.t; let n = 0, nm = 0, nb = 0, nd = 0, na = 0;
    for (let i = 0; i < F.nB; i++) { const a = i * 5, k = F.B[a + 4], s = k ? 0.42 : 0.3; put(this.orb, n, F.B[a] + F.B[a + 2] * view.lag * (view.remote ? 1 : 0), 1.0, F.B[a + 1] + F.B[a + 3] * view.lag * (view.remote ? 1 : 0), 0, s); rgb(this.orb, n, k ? 1.6 : 1.5, k ? 0.35 : 0.25, k ? 0.2 : 1.2); n++; }
    for (let i = 0; i < F.nJ; i++) {
      if (n >= 400) break;
      const a = i * 6, k = F.J[a], x = F.J[a + 1], z = F.J[a + 2], vx = F.J[a + 3], vz = F.J[a + 4], y = F.J[a + 5], ry = -Math.atan2(vz, vx);
      if (k === 1) {   // 追踪导弹：抛物弧线高度 + 俯仰 + 尾焰粒子（纯表现层）
        let bd = 12; for (let q = 0; q < this.pv.length; q++) { const Q = this.pv[q], dq = Math.hypot(x - Q.x, z - Q.z); if (dq < bd) bd = dq; }
        const u = bd / 12, sl = Math.cos(u * Math.PI) * 0.445, hy = 1.2 + Math.sin(u * Math.PI) * 1.7, sp = Math.hypot(vx, vz) || 1;   // 弧线高度及其斜率
        if (nm < 48) { this.spin(this.missile, nm, x, hy, z, ry, Math.atan(sl), 0, 1); nm++; }
        this.addSeg(x, hy, z, x - vx * 0.11, hy - sl * sp * 0.11, z - vz * 0.11, 0.2, 1.2, 0.5, 0.12);
        if (Math.random() < 0.4) this.burst(x - (vx / sp) * 0.5, hy, z - (vz / sp) * 0.5, 1, [1, 0.55, 0.18], 0.6, 0.13, 0.3, 0.8);
      }
      else if (k === 2) { if (nb < 40) { put(this.boom, nb, x, 1.1, z, t * 22 + i); rgb(this.boom, nb, 1.3, 1.3, 1.3); nb++; } }
      else if (k === 3) { if (nd < 80) { put(this.dagger, nd, x, 1.0, z, ry); rgb(this.dagger, nd, 1.4, 1.4, 1.4); nd++; } }
      else if (k === 4) { if (na < 40) { put(this.axe, na, x, y + 1.0, z, t * 16 + i); rgb(this.axe, na, 1.2, 1.2, 1.2); na++; } }
      else { put(this.orb, n, x, k === 5 ? 2.2 : 1.0, z, 0, k === 5 ? 0.16 : 0.24); rgb(this.orb, n, k === 5 ? 0.7 : 1.8, k === 5 ? 1.5 : 0.9, k === 5 ? 1.9 : 0.3); }
      n++;
    }
    done(this.orb, n); done(this.missile, nm); done(this.boom, nb); done(this.dagger, nd); done(this.axe, na);
    n = 0; let h = 0, c = 0, co = 0, nh = 0;
    for (let i = 0; i < F.nG; i++) {
      const a = i * 3, v = F.G[a + 2], x = F.G[a], z = F.G[a + 1];
      if (v > 0) {
        if (n >= 260) continue;
        const tier = v < 3 ? 0 : v < 10 ? 1 : v < 40 ? 2 : 3, sc = 0.9 + tier * 0.22, gy = 0.95 + Math.sin(t * 3 + i) * 0.14;
        const cr = tier === 0 ? 0.3 : tier === 1 ? 0.35 : tier === 2 ? 1.7 : 1.8, cg = tier === 0 ? 0.75 : tier === 1 ? 1.5 : tier === 2 ? 0.4 : 1.3, cb = tier === 0 ? 1.6 : tier === 1 ? 0.5 : tier === 2 ? 0.9 : 0.3;
        // 被吸向最近的玩家：朝玩家倾倒、抬升、拉长并拖出尾迹（纯表现，不改位置）
        let bd = 3.4, bx = 0, bz = 0;
        for (let q = 0; q < this.pv.length; q++) { const Q = this.pv[q], dx = Q.x - x, dz = Q.z - z, dq = Math.hypot(dx, dz); if (dq < bd) { bd = dq; bx = dx / (dq || 1); bz = dz / (dq || 1); } }
        const sk = bd < 3.4 ? 1 - bd / 3.4 : 0, y2 = gy + sk * 0.5, tq = this.tq || (this.tq = new THREE.Quaternion());
        _o.position.set(x, y2, z); _e.set(0, t * 2.6 + i, 0); _o.quaternion.setFromEuler(_e);   // 绕长轴自转
        if (sk > 0) { _v.set(bz, 0, -bx); _o.quaternion.premultiply(tq.setFromAxisAngle(_v, sk * 0.85)); }   // 再朝玩家方向倾倒
        _o.scale.set(sc * (1 + sk * 0.25), sc * (1 + sk * 0.25), sc * (1 + sk * 0.25)); _o.updateMatrix(); this.gem.setMatrixAt(n, _o.matrix);
        rgb(this.gem, n, cr * 1.3, cg * 1.3, cb * 1.3);   // 自发光提亮
        if (sk > 0) this.addSeg(x, y2, z, x - bx * (0.5 + sk), y2, z - bz * (0.5 + sk), 0.12, cr * sk * 0.8, cg * sk * 0.8, cb * sk * 0.8);
        if (nh < 280) {   // 光晕：始终朝向镜头的加色柔光片
          const hs = 0.6 + tier * 0.1 + Math.sin(t * 5 + i) * 0.06;
          _o.position.set(x, y2, z); _o.quaternion.copy(this.camera.quaternion); _o.scale.setScalar(hs); _o.updateMatrix(); this.halo.setMatrixAt(nh, _o.matrix); rgb(this.halo, nh, cr * 0.5, cg * 0.5, cb * 0.5); nh++;
        }
        n++;
      } else if (v === -1) { if (h < 12) put(this.heart, h++, x, 0.55 + Math.sin(t * 4 + i) * 0.1, z, t + i); }
      else if (v === -3) { if (co < 40) put(this.coin, co++, x, 0.5, z, t * 5 + i); }
      else if (c < 8) { put(this.chest, c, x, 0, z, 0); this.addDisc('disc', x, z, 2.2, 0.5, 0.4, 0.12, 0.05); c++; }
    }
    done(this.gem, n); done(this.heart, h); done(this.coin, co); done(this.chest, c); done(this.halo, nh);
    let nw = 0, nf = 0;
    for (let i = 0; i < F.nZ; i++) {
      const a = i * 5, k = F.Z[a], x = F.Z[a + 1], z = F.Z[a + 2], r = F.Z[a + 3], f = F.Z[a + 4];
      if (k === 1) {
        this.edge(x, z, r, 2.0 * f, 0.8 * f, 0.16 * f, t * 1.3 + i); this.addDisc('disc', x, z, r, 0.5 * f, 0.17 * f, 0.04 * f, 0.07);   // 边界火环（压在半径 r 上）+ 地面焦光
        if (nw < 48) { const hw = 0.95 + f * 1.25 + Math.sin(t * 14 + i) * 0.14; put(this.wall, nw, x, 0.05, z, t * 1.5 + i, r, hw, r); rgb(this.wall, nw, 1.8 * f, 0.62 * f, 0.12 * f); nw++; }   // 立起的火墙
        if (Math.random() < 0.5) { const an = Math.random() * TAU; this.burst(x + Math.cos(an) * r, 0.3, z + Math.sin(an) * r, 1, [1, 0.6, 0.15], 0.5, 0.14, 0.4, 5); }   // 沿火墙上升的火星
      }
      else if (k === 2) {
        const p = 0.75 + Math.sin(t * 4 + i) * 0.12, a2 = Math.min(1, f * 4); this.addDisc('disc', x, z, r * p * 1.15, 0.14 * a2, 0.58 * a2, 0.12 * a2, 0.06); this.edge(x, z, r, 0.5 * a2, 1.9 * a2, 0.45 * a2, -t * 0.5 + i);   // 毒沼边界：绿环逆向慢转（与火环 / 冰域区分）
        for (let q = 0; q < 3 && nf < 96; q++) {   // 体积毒雾：三层缓慢漂移的半透明球叠加
          const an = t * (0.5 + q * 0.22) + i * 2.1 + q * 2.09, rr = r * (0.45 - q * 0.12), bs = r * (0.62 - q * 0.13) * (0.9 + Math.sin(t * 2 + i + q) * 0.1), gk = a2 * (0.1 + q * 0.045);
          put(this.fogb, nf, x + Math.cos(an) * rr, 0.35 + q * 0.35 + Math.sin(t * 1.7 + i + q * 2) * 0.12, z + Math.sin(an) * rr, an, bs, bs * 0.62, bs); rgb(this.fogb, nf, 0.5 * gk, 1.5 * gk, 0.35 * gk); nf++;
        }
      }
      else { const a2 = Math.min(1, f * 4); this.edge(x, z, r, 1.5 * a2, 0.5 * a2, 0.1 * a2, t * 0.8 + i); this.addDisc('disc', x, z, r, 0.55 * a2, 0.2 * a2, 0.04 * a2, 0.06); }   // 余烬地面：橙红边界
    }
    done(this.wall, nw); done(this.fogb, nf);
    let nt = 0, nsp = 0;
    for (let i = 0; i < F.nU; i++) {
      const a = i * 6, k = F.U[a + 1], y = 0.3 + Math.sin(t * 5 + i) * 0.15;
      if (k === 0) { if (nt < 16) put(this.turret, nt++, F.U[a + 2], 0, F.U[a + 3], -F.U[a + 4]); }
      else { if (nsp < 16) put(this.spirit, nsp++, F.U[a + 2], y, F.U[a + 3], -F.U[a + 4]); this.addDisc('disc', F.U[a + 2], F.U[a + 3], 1.0, 0.3, 0.2, 0.5, 0.05); }
    }
    done(this.turret, nt); done(this.spirit, nsp);
  }

  updateWeapons(view) {
    const t = view.time; let ns = 0, nw = 0, nd = 0, nk = 0;
    for (const P of view.players.values()) {
      if (!P.hasBuild || !(P.flags & 1)) continue;
      const x = P.x, z = P.z;
      for (const w of P.weapons) {
        const s = weaponStats(w, P.st);
        if (w.id === 'sword') {
          const R = swordRadius(s), ph = swordPhase(s, t);
          for (let r = 0; r < (s.ev ? 2 : 1); r++) {
            const RR = R * (r ? 1.85 : 1), dir = r ? -0.7 : 1, ev = s.ev ? 1 : 0;
            for (let i = 0; i < s.n && ns < 80; i++) {
              const a = ph * dir + (i * TAU) / s.n, sx0 = x + Math.cos(a) * RR, sz0 = z + Math.sin(a) * RR, sx1 = x + Math.cos(a - 0.5 * dir) * RR, sz1 = z + Math.sin(a - 0.5 * dir) * RR, sy = 1.05 + Math.sin(t * 5 + i) * 0.12;
              // 真 3D：绕自身长轴滚转 + 沿切线方向前后俯仰（不是平面旋转）
              this.spin(this.sword, ns, sx0, sy, sz0, -(a * dir + 1.57), Math.sin(t * 6 + i * 1.3) * 0.5, t * 16 + i, 1); rgb(this.sword, ns, ev ? 2.2 : 1.2, ev ? 1.7 : 1.4, ev ? 0.7 : 1.6); ns++;
              // 剑光拖尾：沿轨道弧线的两段渐细光带
              this.addSeg(sx0, sy, sz0, (sx0 + sx1) / 2, sy + 0.03, (sz0 + sz1) / 2, 0.3, ev ? 1.0 : 0.35, ev ? 0.8 : 0.6, ev ? 0.35 : 0.85);
              this.addSeg((sx0 + sx1) / 2, sy + 0.03, (sz0 + sz1) / 2, sx1, sy + 0.06, sz1, 0.15, ev ? 0.4 : 0.12, ev ? 0.32 : 0.22, ev ? 0.12 : 0.34);
            }
          }
        } else if (w.id === 'ward') {
          const R = wardRadius(s), a0 = wardAngle(s, t), sc = Math.sqrt(s.area);
          for (let i = 0; i < s.n && nw < 24; i++) { const a = a0 + (i * TAU) / s.n; put(this.ward, nw, x + Math.cos(a) * R, 1.05, z + Math.sin(a) * R, -a, sc * 1.2); rgb(this.ward, nw, 1.3, 1.25, 1.1); nw++; }
        } else if (w.id === 'laser') {
          const L = laserLen(s), a0 = laserAngle(s, t), k = s.ev ? 1 : 0.7, pu = 0.85 + Math.sin(t * 30) * 0.15;
          for (let b = 0; b < s.n; b++) {
            const a = a0 + (b * TAU) / s.n, dx = Math.cos(a), dz = Math.sin(a), s0 = s.ev ? -L : 0;
            // 两层：细亮白芯 + 粗的彩色外晕（外晕带呼吸）
            this.addSeg(x + dx * s0, 1.05, z + dz * s0, x + dx * L, 1.05, z + dz * L, 0.1, 1.6 * k * pu, 1.9 * k * pu, 2.0 * k * pu);
            this.addSeg(x + dx * s0, 1.05, z + dz * s0, x + dx * L, 1.05, z + dz * L, 0.75 * pu, 0.07 * k, 0.24 * k, 0.4 * k);
          }
        } else if (w.id === 'frost') {
          const R = frostRadius(s), p = 0.85 + Math.sin(t * 3) * 0.08;
          this.addDisc('disc', x, z, R, 0.06 * p, 0.24 * p, 0.42 * p, 0.05);
          this.edge(x, z, R, 0.35, 1.05, 1.6, t * 0.6);   // 冰霜领域边界：亮青环压在半径 R 上 + 沿边缘转动的刻度
          for (let i = 0; i < 6; i++) { const a = t * 0.6 + (i * TAU) / 6; this.addSeg(x + Math.cos(a) * R * 0.55, 0.07, z + Math.sin(a) * R * 0.55, x + Math.cos(a) * R * 0.95, 0.07, z + Math.sin(a) * R * 0.95, 0.07, 0.2, 0.5, 0.7); }
          for (let i = 0; i < 10 && nk < 96; i++) {   // 冰刺：从地面升起、缓慢生长回缩，随领域缓慢转动并略微外倾
            const a = (i * TAU) / 10 + Math.floor(t * 0.6 / (TAU / 6)) * 0.7 + i * 0.61, rr = R * (0.5 + ((i * 0.37) % 1) * 0.42), cyc = (t * 0.45 + i * 0.37) % 1, g = Math.sin(cyc * Math.PI), hs = (0.45 + ((i * 0.53) % 1) * 0.75) * g * (s.ev ? 1.3 : 1), bs = (0.75 + ((i * 0.29) % 1) * 0.5) * (0.4 + 0.6 * g);
            this.spin(this.spike, nk, x + Math.cos(a) * rr, 0, z + Math.sin(a) * rr, -a, 0, -0.32, bs, hs); rgb(this.spike, nk, 0.75 + g * 0.5, 1.05 + g * 0.5, 1.35 + g * 0.6); nk++;
          }
        } else if (w.id === 'drone') {
          const a0 = droneAngle(t);
          for (let i = 0; i < s.n && nd < 32; i++) { const a = a0 + (i * TAU) / s.n; put(this.drone, nd, x + Math.cos(a) * 2.2, 2.7 + Math.sin(t * 4 + i) * 0.12, z + Math.sin(a) * 2.2, t * 6 + i); this.addDisc('disc', x + Math.cos(a) * 2.2, z + Math.sin(a) * 2.2, 0.5, 0.1, 0.3, 0.4, 0.05); nd++; }
        }
      }
    }
    done(this.sword, ns); done(this.ward, nw); done(this.drone, nd); done(this.spike, nk);
  }

  updateTransients(dt) {
    /* 过曝抑制：本帧叠加层越多（圆盘 / 光环 / 线段 / 粒子），每一层越暗；同时按画质档位限制同时存在的叠加层数，保证角色轮廓始终可辨 */
    const cap = this.fxCap = this.pcap >= 900 ? 40 : this.pcap >= 600 ? 28 : 18, load = this.ndisc + this.nring + (this.ns >> 2) + (this.pn >> 1);
    this.fxDim = clamp(1 - load / (cap * 2.2), 0.34, 1) * 0.8;
    for (let i = this.segs.length - 1; i >= 0; i--) {
      const s = this.segs[i]; s.life -= dt;
      if (s.life <= 0) { this.segs[i] = this.segs[this.segs.length - 1]; this.segs.pop(); continue; }
      if (this.segs.length > cap) continue;   // 超出同时层数上限的线段直接不画
      const f = (s.life / s.max) * this.fxDim; this.addSeg(s.x0, s.y0, s.z0, s.x1, s.y1, s.z1, s.w, s.r * f, s.g * f, s.b * f);
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i]; r.life -= dt;
      if (r.life <= 0) { this.rings[i] = this.rings[this.rings.length - 1]; this.rings.pop(); continue; }
      if (this.rings.length > cap) continue;   // 同上
      const f = (r.life / r.max) * this.fxDim, k = 1 - r.life / r.max; this.addDisc('ring', r.x, r.z, r.r0 + (r.r1 - r.r0) * k, r.c[0] * f, r.c[1] * f, r.c[2] * f, 0.09);
    }
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const r = this.flashes[i]; r.life -= dt;
      if (r.life <= 0) { this.flashes[i] = this.flashes[this.flashes.length - 1]; this.flashes.pop(); continue; }
      if (this.flashes.length > cap) continue;   // 同上
      const f = (r.life / r.max) * this.fxDim * 1.2; this.addDisc('disc', r.x, r.z, r.r * (1.15 - 0.3 * f), r.c[0] * f, r.c[1] * f, r.c[2] * f, 0.1);
    }
    let n = 0;
    for (let i = 0; i < this.pts.length; i++) {
      const p = this.pts[i]; if (p.life <= 0) continue;
      p.life -= dt; if (p.life <= 0) continue;
      p.vy -= p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.y < 0.05) { p.y = 0.05; p.vy *= -0.35; p.vx *= 0.6; p.vz *= 0.6; }
      if (n >= cap * 4) continue;   // 粒子同时层数上限（按画质档位）
      const f = (p.life / p.max) * this.fxDim, s = p.s * (0.4 + 0.6 * f);
      put(this.par, n, p.x, p.y, p.z, p.life * 9, s); rgb(this.par, n, p.r * f, p.gr * f, p.b * f); n++;
    }
    done(this.par, n);
    for (let i = 0; i < this.flamePos.length; i += 2) {
      const x = this.flamePos[i], z = this.flamePos[i + 1], fl = 0.85 + Math.sin(this.t * 17 + i) * 0.15 + Math.sin(this.t * 31 + i * 2) * 0.08;
      put(this.flame, i / 2, x, 2.35, z, this.t * 3 + i, 1, fl, 1); rgb(this.flame, i / 2, 1.6, 0.6 * fl, 0.12);
      this.addDisc('disc', x, z, 4.2 * fl, 0.26, 0.1, 0.02, 0.04);
    }
    done(this.flame, this.flamePos.length / 2);
    done(this.seg, this.ns); done(this.disc, this.ndisc); done(this.ring, this.nring);   // 提交本帧实例数（必须最后）
  }

  updateCamera(view, dt) {
    const cam = this.camera, sh = this.stepShake(dt);   // 震动在上一帧出图后衰减：硬上限 + 快速线性衰减 + 同帧取最大值
    const sx = (Math.random() - 0.5) * sh, sz = (Math.random() - 0.5) * sh;
    if (this.showcase >= 0) {
      const a = this.t * 0.3 + 0.6, d = 5.4;   // 镜头在出生点火把圈（半径 6.5）以内，不会被挡住
      cam.position.set(Math.cos(a) * d, 3.6, Math.sin(a) * d); cam.lookAt(0, 1.25, 0); cam.updateMatrixWorld();
      this.scene.fog.near = 16; this.scene.fog.far = 70; this.pl.position.set(0, 3, 2);
      this.dir.target.position.set(0, 0, 0); this.dir.position.copy(LIGHT_DIR).multiplyScalar(90); this.dir.target.updateMatrixWorld();
      return;
    }
    let me = view.players.get(view.localId);
    if (!me) { const it = view.players.values().next(); me = it.done ? null : it.value; }
    // 相机只平移跟随：取上一帧与本帧位置的差值平滑推进（不回拉，避免预测误差导致镜头抖动）
    const k = 1 - Math.exp(-dt * 9);
    if (me) { this.cx += (me.x - this.cx) * k; this.cz += (me.z - this.cz) * k; }
    cam.position.set(this.cx + sx, this.d * Math.sin(this.pitch), this.cz + this.d * Math.cos(this.pitch) + sz);
    cam.lookAt(this.cx + sx, 0, this.cz + sz); cam.updateMatrixWorld();
    this.scene.fog.near = this.d * 1.15; this.scene.fog.far = this.d * 2.7;
    if (me) { this.pl.position.set(me.x, 3.2, me.z + 1); this.addDisc('disc', me.x, me.z, 7.5, 0.035, 0.05, 0.09, 0.035); }
    // 阴影相机跟随玩家：把中心吸附到阴影贴图的纹素网格上，避免移动时阴影边缘闪烁
    const h = this.shadowHalf, tex = (2 * h) / this.shadowMapSize, fx0 = me ? me.x : this.cx, fz0 = me ? me.z : this.cz;
    const fr = Math.round((fx0 * this.sunR.x + fz0 * this.sunR.z) / tex) * tex, fu = Math.round((fx0 * this.sunU.x + fz0 * this.sunU.z) / tex) * tex;
    const tx = fr * this.sunR.x + fu * this.sunU.x, ty = fu * this.sunU.y, tz = fr * this.sunR.z + fu * this.sunU.z;
    this.dir.target.position.set(tx, ty, tz); this.dir.position.set(tx, ty, tz).addScaledVector(LIGHT_DIR, 110); this.dir.target.updateMatrixWorld();
  }

  setShowcase(char) {
    if (this.showcase === char) return;
    this.showcase = char;
    if (this.show) { this.scene.remove(this.show.group); disposeRig(this.show.rig); this.show = null; }
    if (char < 0) return;
    const rig = charRig(char, new THREE.MeshLambertMaterial({ vertexColors: true }));
    const group = rig.root; group.scale.setScalar(1.12); group.position.set(0, 0, 0);
    this.scene.add(group); this.show = { group, rig };
  }

  render(view, dt) {
    this.t += dt;
    this.perfTick(dt);
    for (const c of this.clouds) { c.position.x += c.userData.v * dt; if (c.position.x > 240) c.position.x -= 480; }   // 白云缓缓飘动
    this.ns = 0; this.ndisc = 0; this.nring = 0; this.pn = 0;
    const F = view.frame;
    for (let i = 0; i < view.fx.length; i++) this.fx(view.fx[i], view);
    view.fx.length = 0;
    this.updateCamera(view, dt);
    if (this.show) { this.show.group.rotation.y = Math.sin(this.t * 0.7) * 0.5 + 0.4; charAnim(this.show.rig, this.t, 0, dt); }
    this.updatePlayers(view, dt);
    this.updateEnemies(view);
    if (F) { this.updateWorld(F, view); this.updateWeapons(view); }
    else { for (const k of ['orb', 'missile', 'boom', 'dagger', 'axe', 'gem', 'heart', 'coin', 'chest', 'turret', 'spirit', 'sword', 'ward', 'drone', 'halo', 'wall', 'fogb', 'spike']) done(this[k], 0); }
    this.updateTransients(dt);
    this.renderer.render(this.scene, this.camera);
  }
}
