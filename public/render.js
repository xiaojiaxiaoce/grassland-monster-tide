// 草原怪潮 — Three.js 渲染层（低多边形 2.5D、实例化批渲染、特效池）
// 所有敌人 / 宝石 / 弹幕 / 粒子 / 线段特效都走 InstancedMesh；伤害数字用 HTML 池。
import * as THREE from 'three';
import { ARENA, CHARS, ENEMIES, DECOR, TAU, computeStats, weaponStats, REACTIONS, evolutionOf, evoNorm, EVO_TIER_NAMES } from './data.js';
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
const _o = new THREE.Object3D(), _c = new THREE.Color(), _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _e = new THREE.Euler(), _q = new THREE.Quaternion();
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const ELEM_RGB = { 0: [1.15, 1.05, 0.92], 1: [1.55, 0.45, 0.05], 2: [0.25, 0.95, 1.6], 3: [1.6, 1.25, 0.15], 4: [0.35, 1.5, 0.2], 5: [1.15, 0.45, 1.7] };   // 元素色（提高饱和与对比：火橙 / 冰青 / 雷黄 / 毒绿 / 召唤紫）
const DEATH_RGB = [[1, 0.25, 0.3], [0.15, 0.85, 0.8], [0.45, 0.3, 1], [1, 0.35, 0.7], [0.6, 0.95, 0.25], [0.78, 0.95, 0.35], [0.9, 0.15, 0.25], [0.4, 0.3, 1], [0.8, 0.2, 0.85], [0.3, 0.25, 0.75]];   // 与敌人糖果色模型一致
// 道具（按 codeIndex）：飘字 / 颜色 / 光圈色；图标 = icons/pickup-<icon>.webp
const PICKUP = [
  { t: '回血', icon: 'heal', css: '#5dff9a', rgb: '20,220,80', c: [0.4, 1.4, 0.55] },
  { t: '磁铁', icon: 'magnet', css: '#ff6a7a', rgb: '255,40,70', c: [1.5, 0.3, 0.45] },
  { t: '炸弹', icon: 'bomb', css: '#ffb347', rgb: '255,130,20', c: [1.5, 0.7, 0.15] },
  { t: '双倍经验', icon: 'xp2', css: '#5cf2ff', rgb: '0,200,255', c: [0.3, 1.2, 1.5] },
  { t: '无敌星', icon: 'star', css: '#ffe45c', rgb: '255,200,0', c: [1.5, 1.25, 0.25] },
  { t: '加速', icon: 'speed', css: '#ff9d4d', rgb: '255,110,0', c: [1.5, 0.65, 0.15] },
  { t: '宝箱', icon: 'chest', css: '#ffd76a', rgb: '255,180,20', c: [1.4, 1.05, 0.3] },
];
// 队友配合元素反应（按 reactionIndex，与 data.js REACTIONS 同序 45 组）：飘字名/色/爆点色
const REACTION = REACTIONS.map((r) => ({ t: r.name, css: r.css, rgb: r.rgb, c: r.c, arc: r.kind === 'chain' || r.kind === 'vuln' || r.kind === 'stun' ? 1 : 0 }));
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

/* 角色骨架（8 个职业）：圆润高细分卡通人偶；头 / 手臂 / 腿各带枢轴（跑动 / 待机动画用），全部朝 +X；下标与 data.js 的 CHARS 一致
   层次：立体头饰 → 披风 / 肩甲 → 上衣 + 腰带 + 胯 → 靴子；武器加大并带自发光刃口 / 元素核心（GLOW_MAT，不受光照）
   画质：精美档才加细节件（HQ），流畅档去掉零碎小件（LQ），几何量受控 */
const GLOW_MAT = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false });   // 自发光部件：刃口 / 宝石 / 镜片 / 元素核心
/* 8 职业元素色（纹路 / 核心 / 环绕碎片 / 武器辉光统一走顶点色，零复杂材质）：剑青 / 法师火橙紫 / 游侠风绿 / 圣骑士圣金 / 雷电使雷黄 / 毒术士毒绿 / 影刃绯红 / 工程师橙青 */
const CHAR_ELEM = [0x38d8ff, 0xff7a1e, 0x52e88a, 0xffd23c, 0xffe45c, 0x6aff4a, 0xff3b5e, 0xff9d2e];
const CHAR_ELEM2 = [0xbff6ff, 0xb070ff, 0xd8ffb0, 0xfff2a8, 0x7df9ff, 0xd8ff9a, 0xb48cff, 0x7df9ff];
/* 边缘光（rim light）：菲涅尔勾轮廓，元素色自发光——只借渲染技法，造型自有设计 */
function rimify(mat, hex, strength) {
  mat.userData.rim = { value: new THREE.Color(hex) };
  mat.userData.rimK = { value: strength };
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uRim = mat.userData.rim; sh.uniforms.uRimK = mat.userData.rimK;
    sh.fragmentShader = 'uniform vec3 uRim; uniform float uRimK;\n' + sh.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\n{ vec3 Vv = normalize( vViewPosition ); vec3 Nn = normalize( vNormal );' +
      ' float fr = pow( 1.0 - abs( dot( Nn, Vv ) ), 2.15 ); totalEmissiveRadiance += uRim * fr * uRimK; }');   // 边缘光带宽一点，二次元描边感
  };
  mat.customProgramCacheKey = () => 'rim1';
  return mat;
}
function playerMat(ci) { return rimify(new THREE.MeshLambertMaterial({ vertexColors: true }), CHAR_ELEM[ci], 1.18); }   // 霓虹元素边缘光（菲涅尔假光，零实时光照成本）
function charRig(i, mat, evoTier = 0, evoPath = -1) {
  const HQ = SEG >= 1.2, LQ = SEG <= 0.85;
  const c = CHARS[i].color, skin = 0xf8d0a8, ink = 0x1b1d2e, white = 0xffffff, gold = 0xffd23c, wood = 0x7a4a22, steel = 0xe4edf7;
  const glowMat = GLOW_MAT.clone();   // 每 rig 独立发光材质：charAnim 脉动 color 乘子（武器/核心光效呼吸），不串扰其他玩家
  const mesh = (parts, glow) => { const m = new THREE.Mesh(merge(parts), mat); m.castShadow = true; if (glow && glow.length) m.add(new THREE.Mesh(merge(glow), glowMat)); return m; };
  const capeParts = [];   // 斗篷/围巾尾巴收集到独立飘动组（枢轴在肩颈），不再焊死在身体网格里
  const face = (ec = ink) => [   // 头 + 小耳 + 窄长眼（元素色瞳）+ 眉线：去腮红/微笑/大圆眼，不卡通
    part(sphS(0.33, 22, 16), skin, 0, 0.24, 0, 0, 0, 0, 0.94, 1.02, 0.96),
    part(sphS(0.045, 10, 8), skin, -0.02, 0.21, 0.305), part(sphS(0.045, 10, 8), skin, -0.02, 0.21, -0.305),
    part(sphS(0.062, 14, 10), white, 0.27, 0.28, 0.118, 0, 0, 0, 0.55, 0.95, 1.15), part(sphS(0.062, 14, 10), white, 0.27, 0.28, -0.118, 0, 0, 0, 0.55, 0.95, 1.15),
    part(sphS(0.04, 12, 8), ec, 0.302, 0.275, 0.118, 0, 0, 0, 0.55, 1.35, 0.8), part(sphS(0.04, 12, 8), ec, 0.302, 0.275, -0.118, 0, 0, 0, 0.55, 1.35, 0.8),
    part(sphS(0.016, 8, 6), white, 0.322, 0.31, 0.1), part(sphS(0.016, 8, 6), white, 0.322, 0.31, -0.1),
    part(capGeo(0.014, 0.11, 6), ink, 0.29, 0.385, 0.125, Math.PI / 2 - 0.25, 0, 0), part(capGeo(0.014, 0.11, 6), ink, 0.29, 0.385, -0.125, Math.PI / 2 + 0.25, 0, 0),   // 眉线微斜，英气
    part(capGeo(0.012, 0.055, 6), 0x9a5a4a, 0.312, 0.125, 0, Math.PI / 2, 0, 0),   // 抿嘴小线
  ];
  const torso = (top, pants, belt, buckle = gold, trim) => {   // 上衣 + 胯 + 腰带 + 肩（+ 镶边 / 前襟）
    const p = [   // 3-4 头身：小巧躯干、宽肩、斗篷占视觉大头
      part(capGeo(0.24, 0.34, 18), top, 0, 0.92, 0, 0, 0, 0, 0.95, 1, 1.1),
      part(sphS(0.25, 18, 12), pants, 0, 0.58, 0, 0, 0, 0, 0.95, 0.62, 1.1),
      part(ringH(0.255, 0.045), belt, 0, 0.68, 0), part(sphS(0.06, 10, 8), buckle, 0.255, 0.68, 0, 0, 0, 0, 0.6, 1, 1.25),
      part(sphS(0.25, 16, 10), top, 0, 1.12, 0, 0, 0, 0, 0.95, 0.42, 1.25),
    ];
    if (trim) p.push(part(ringH(0.245, 0.024), trim, 0, 0.78, 0), part(capGeo(0.02, 0.3, 8), trim, 0.23, 0.94, 0));
    return p;
  };
  const cape = (c1, c2, len = 0.9, w = 0.74) => {   // 斗篷/披风占视觉大头：宽大两层 + 领扣（进飘动组，body.push 收到空数组）
    capeParts.push(part(ell(0.22, len * 1.12, w * 1.22), c1, -0.32, 1.18 - len * 0.5, 0, 0, 0, -0.12), part(ell(0.16, len * 0.72, w * 1.02), c2, -0.4, 1.18 - len * 0.78, 0, 0, 0, -0.3),
      part(ell(0.1, len * 0.5, w * 0.34), c2, -0.46, 1.18 - len * 0.92, w * 0.3, 0.25, 0, -0.42), part(ell(0.1, len * 0.5, w * 0.34), c2, -0.46, 1.18 - len * 0.92, -w * 0.3, -0.25, 0, -0.42),   // 双燕尾下摆：剪影分叉、飘动时层次分明
      part(ringH(0.24, 0.06), c2, -0.07, 1.19, 0));
    return [];
  };
  const scarf = (c1, c2, len = 0.42) => {   // 围巾：颈圈留身体，两条飘带进飘动组
    capeParts.push(part(capGeo(0.08, len, 10), c1, -0.32 - len * 0.4, 1.13 - len * 0.08, 0.12, 0, 0, 1.9, 1, 1, 0.45), part(capGeo(0.07, len * 0.82, 10), c2, -0.29 - len * 0.32, 1.06 - len * 0.1, -0.12, 0, 0, 2.1, 1, 1, 0.45));
    return [part(ringH(0.27, 0.09), c1, 0, 1.19, 0)];
  };
  const pauldron = (col, rim, z) => [part(sphS(0.17, 14, 10), col, 0, 1.1, z, 0, 0, 0, 1, 0.72, 1), part(ringH(0.165, 0.028), rim, 0, 1.06, z)];
  const hoodRim = () => torS(0.36, 0.036).rotateY(Math.PI / 2);   // 兜帽开口的包边（立在 YZ 平面，围着脸）
  const leg = (pants, shoe, cuff, sole = 0x241a14) => [   // 枢轴在胯：短腿 + 大靴（小巧身形）
    part(capGeo(0.1, 0.28, 14), pants, 0, -0.19, 0), part(cylS(0.115, 0.102, 0.15, 14), shoe, 0, -0.35, 0), part(ell(0.34, 0.18, 0.22), shoe, 0.06, -0.47, 0), part(ell(0.32, 0.06, 0.21), sole, 0.06, -0.535, 0), part(ringH(0.115, 0.034), cuff || shoe, 0, -0.41, 0),
  ];
  const arm = (sleeve, glove, cuff) => [   // 枢轴在肩：短臂 + 大手套
    part(sphS(0.11, 12, 10), sleeve, 0, 0, 0), part(capGeo(0.082, 0.28, 14), sleeve, 0, -0.18, 0), part(sphS(0.095, 12, 10), glove, 0, -0.42, 0), part(ringH(0.09, 0.032), cuff, 0, -0.35, 0),
  ];
  const hold = (ps, rz = 0) => xf(ps, 0, -0.42, 0, 0, 0, rz);   // 武器装到手上（夸张武器，武器自身 +Y 为指向）
  const root = new THREE.Group(), T = new THREE.Group(), H = new THREE.Group(), AL = new THREE.Group(), AR = new THREE.Group(), LL = new THREE.Group(), LR = new THREE.Group();
  H.position.set(0, 1.26, 0); AL.position.set(0, 1.1, -0.32); AR.position.set(0, 1.1, 0.32); LL.position.set(0, 0.58, -0.14); LR.position.set(0, 0.58, 0.14);
  H.scale.setScalar(1.08);   // 大头：约 3.5 头身（头饰随头组等比）
  root.add(T, LL, LR); T.add(H, AL, AR); root.scale.set(0.97, 1.08, 0.97);   // 比例略拉长、身形更挺拔
  const body = [], head = [], aL = [], aR = [], lL = [], lR = [], gB = [], gH = [], gL = [], gR = [], gLL = [], gLR = [];
  let restL = 0, restR = 0.3;
  switch (i) {
    case 0: {   // 剑客：蓝衣白围巾、棕刺猬头 + 束发红发带、长剑（青白发光刃口）
      /* HEADGEAR:0 束发发带 */
      body.push(...torso(0x1e6fd9, 0x1c2a4a, 0x9a5a22, gold, 0xd8ecff), ...scarf(white, 0xd8ecff), ...pauldron(0x2a7fd9, gold, -0.34));
      if (!LQ) body.push(part(ell(0.15, 0.17, 0.1), 0x9a5a22, 0.08, 0.64, 0.28), part(sphS(0.035, 8, 6), gold, 0.08, 0.66, 0.335));   // 腰包
      head.push(...face(), part(dome(0.352, 0.46), 0x9a5226, 0, 0.25, 0, 0, 0, 0.45),
        part(coneS(0.11, 0.3, 12), 0x9a5226, 0.16, 0.6, 0, 0, 0, -0.55), part(coneS(0.11, 0.3, 12), 0xb8642e, 0.02, 0.66, 0.15, 0.4, 0, 0.1), part(coneS(0.11, 0.3, 12), 0xb8642e, 0.02, 0.66, -0.15, -0.4, 0, 0.1),
        part(sphS(0.125, 14, 10), 0x9a5226, -0.16, 0.64, 0), part(ringH(0.105, 0.032), 0xff3b4e, -0.16, 0.58, 0), part(coneS(0.075, 0.34, 10), 0xb8642e, -0.3, 0.78, 0, 0, 0, 0.9),   // 束发：发髻 + 红绳 + 发尾
        part(ringH(0.345, 0.038), 0xff3b4e, 0, 0.41, 0, 0, 0, 0.25), part(capGeo(0.042, 0.36, 8), 0xff3b4e, -0.5, 0.3, 0.07, 0, 0, 1.9), part(capGeo(0.036, 0.3, 8), 0xe02a40, -0.47, 0.24, -0.06, 0, 0, 2.2));   // 发带 + 两条飘带
      if (HQ) head.push(part(coneS(0.1, 0.26, 12), 0xb8642e, 0.22, 0.5, 0.12, 0.3, 0, -0.95), part(coneS(0.1, 0.26, 12), 0xb8642e, 0.22, 0.5, -0.12, -0.3, 0, -0.95), part(sphS(0.04, 8, 6), gold, 0.33, 0.4, 0));
      aR.push(...arm(0x1e6fd9, skin, white), ...hold([
        part(capGeo(0.034, 0.24, 10), 0x6b3f1c, 0, 0, 0), part(sphS(0.058, 10, 8), gold, 0, -0.16, 0),
        part(ell(0.42, 0.09, 0.15), gold, 0, 0.16, 0),
        part(capGeo(0.078, 1.1, 12), 0xf2faff, 0, 0.8, 0, 0, 0, 0, 1, 1, 0.26), part(coneS(0.078, 0.28, 12), 0xf2faff, 0, 1.49, 0, 0, 0, 0, 1, 1, 0.26),
        part(capGeo(0.034, 0.95, 8), 0x7fd0ff, 0, 0.76, 0, 0, 0, 0, 1, 1, 0.78)], -0.85));
      gR.push(...hold([   // 发光刃口 + 护手宝石
        part(capGeo(0.02, 1.08, 6), 0xbff6ff, 0.076, 0.8, 0), part(capGeo(0.02, 1.08, 6), 0xbff6ff, -0.076, 0.8, 0), part(sphS(0.045, 10, 8), 0x7fe8ff, 0, 0.16, 0.08), part(sphS(0.045, 10, 8), 0x7fe8ff, 0, 0.16, -0.08)], -0.85));
      aL.push(...arm(0x1e6fd9, skin, white)); lL.push(...leg(0x1c2a4a, 0x7a4a22, white)); lR.push(...leg(0x1c2a4a, 0x7a4a22, white));
      restR = 0.35;
      break;
    }
    case 1: {   // 法师：紫长袍金边、弯尖帽（宽檐 + 金箍 + 星坠）、银白长发、火焰法杖（发光焰心）
      /* HEADGEAR:1 法师尖帽 */
      body.push(...torso(0x6d34c9, 0x3d2566, gold, 0xfff2a8), part(cylS(0.27, 0.56, 0.66, 24), 0x55299e, 0, 0.33, 0), part(ringH(0.56, 0.045), gold, 0, 0.04, 0), part(ringH(0.43, 0.028), 0xb98cff, 0, 0.28, 0),
        part(ell(0.2, 0.26, 0.9), 0x6a38b0, -0.12, 1.16, 0, 0, 0, -0.2), part(ringH(0.25, 0.062), 0xf2f2ff, 0, 1.27, 0));   // 披肩 + 领口
      head.push(...face(0x5a2aa0), part(dome(0.352, 0.5), 0xf2f2ff, 0, 0.25, 0, 0, 0, 0.55), part(ell(0.3, 0.52, 0.5), 0xf2f2ff, -0.25, 0.1, 0),
        part(capGeo(0.05, 0.28, 10), 0xf2f2ff, 0.2, 0.0, 0.27, 0, 0, 0.15), part(capGeo(0.05, 0.28, 10), 0xf2f2ff, 0.2, 0.0, -0.27, 0, 0, 0.15),
        part(cylS(0.6, 0.62, 0.05, 28), 0x7a45c0, -0.02, 0.5, 0, 0, 0, 0.12), part(ringH(0.615, 0.034), gold, -0.02, 0.5, 0, 0, 0, 0.12),
        part(cylS(0.31, 0.36, 0.11, 22), gold, -0.03, 0.58, 0, 0, 0, 0.12), part(coneS(0.34, 0.86, 22), 0x7a45c0, -0.11, 1.03, 0, 0, 0, 0.28),
        part(coneS(0.12, 0.4, 12), 0x9a5ae0, -0.33, 1.44, 0, 0, 0, 1.0), part(sphS(0.095, 12, 10), gold, -0.5, 1.53, 0));
      gH.push(part(sphS(0.06, 10, 8), 0xffe45c, -0.5, 1.53, 0.06), part(sphS(0.06, 10, 8), 0xffe45c, -0.5, 1.53, -0.06));   // 帽尖星坠
      if (HQ) head.push(part(sphS(0.045, 8, 6), 0xffe45c, 0.3, 0.56, 0.12), part(sphS(0.045, 8, 6), 0xffe45c, 0.3, 0.56, -0.12), part(ringH(0.42, 0.022), 0x9a5ae0, -0.02, 0.5, 0, 0, 0, 0.12));
      aR.push(...arm(0x9a5ae0, skin, gold), ...hold([
        part(capGeo(0.038, 1.6, 10), 0x6b3f1c, 0, 0.48, 0), part(sphS(0.066, 10, 8), gold, 0, -0.36, 0), part(ringH(0.23, 0.04), gold, 0, 1.34, 0),
        part(coneS(0.07, 0.34, 12), 0xffa63c, 0, 1.66, 0), part(coneS(0.06, 0.26, 10), 0xffd23c, 0.04, 1.58, 0.13, 0.5, 0, 0), part(coneS(0.06, 0.26, 10), 0xffd23c, 0.04, 1.58, -0.13, -0.5, 0, 0)], -0.3));
      gR.push(...hold([part(sphS(0.23, 16, 12), 0xff5a0a, 0, 1.36, 0, 0, 0, 0, 1, 1.25, 1), part(sphS(0.14, 12, 10), 0xffa63c, 0.05, 1.44, 0.05, 0, 0, 0, 1, 1.3, 1),
        part(sphS(0.075, 10, 8), 0xfff2a8, 0.08, 1.52, 0.07), part(new THREE.OctahedronGeometry(0.07), 0xb070ff, 0.3, 1.2, 0.18, 0.4, 0, 0.3, 0.6, 1.6, 0.6),
        part(new THREE.OctahedronGeometry(0.055), 0xff7a1e, -0.28, 1.55, -0.15, -0.3, 0, -0.4, 0.6, 1.6, 0.6)], -0.3));   // 焰心分层 + 奥术碎片（火/紫双元素）
      aL.push(...arm(0x9a5ae0, skin, gold)); lL.push(...leg(0x5a3a8a, 0x7a45c0, gold)); lR.push(...leg(0x5a3a8a, 0x7a45c0, gold));
      break;
    }
    case 2: {   // 游侠：绿衣 + 深绿兜帽（帽尖后垂）、橙发马尾、短披风、长弓 + 箭袋
      /* HEADGEAR:2 游侠兜帽 */
      body.push(...torso(0x1f8a4c, 0x453322, 0x8a5a2a, gold, 0xd8f0c0), ...cape(0x2f8a4a, 0x276e3c, 0.6, 0.66), part(ringH(0.25, 0.062), 0x2f8a4a, 0, 1.27, 0),
        part(cylS(0.105, 0.09, 0.6, 14), 0x8a5a2a, -0.3, 1.0, -0.17, 0, 0, 0.3), part(ringH(0.102, 0.022), gold, -0.37, 1.26, -0.17, 0, 0, 0.3));
      if (!LQ) body.push(part(coneS(0.048, 0.18, 8), 0xff4d5e, -0.41, 1.4, -0.14, 0, 0, 0.3), part(coneS(0.048, 0.18, 8), white, -0.38, 1.41, -0.21, 0, 0, 0.3));
      head.push(...face(0x2f6a35), part(dome(0.35, 0.5), 0xd9822b, 0, 0.25, 0, 0, 0, 0.6), part(capGeo(0.07, 0.32, 10), 0xd9822b, -0.42, 0.2, 0, 0, 0, 2.2),
        part(dome(0.39, 0.56), 0x2f8a4a, -0.03, 0.24, 0, 0, 0, 0.62), part(coneS(0.16, 0.42, 12), 0x2f8a4a, -0.36, 0.5, 0, 0, 0, 1.75), part(ell(0.3, 0.3, 0.62), 0x2f8a4a, -0.2, 0.12, 0),
        part(hoodRim(), 0x276e3c, 0.06, 0.27, 0));
      if (HQ) head.push(part(coneS(0.05, 0.22, 8), 0xff4d5e, 0.1, 0.6, 0.3, 0.3, 0, 0.4), part(coneS(0.05, 0.22, 8), 0xffe45c, 0.06, 0.62, -0.3, -0.3, 0, 0.4));
      aR.push(...arm(0x3fae62, skin, 0x8a5a2a), ...hold([
        part(torS(0.66, 0.042, Math.PI), wood, -0.66, 0, 0, 0, 0, -Math.PI / 2), part(capGeo(0.055, 0.16, 10), 0x2f6a35, 0, 0, 0),
        part(cylS(0.012, 0.012, 1.32, 6), 0xf2f2e8, -0.66, 0, 0),
        part(cylS(0.018, 0.018, 1.0, 6), 0xd9c39a, -0.2, 0, 0, 0, 0, Math.PI / 2), part(coneS(0.055, 0.18, 10), steel, 0.38, 0, 0, 0, 0, -Math.PI / 2),
        part(coneS(0.06, 0.16, 8), 0xff4d5e, -0.6, 0.05, 0, 0, 0, Math.PI / 2), part(coneS(0.06, 0.16, 8), white, -0.6, -0.05, 0, 0, 0, Math.PI / 2)], 0));
      gR.push(...hold([part(coneS(0.04, 0.14, 8), 0x9dffb0, 0.45, 0, 0, 0, 0, -Math.PI / 2), part(sphS(0.045, 8, 6), 0x9dffb0, -0.66, 0.66, 0), part(sphS(0.045, 8, 6), 0x9dffb0, -0.66, -0.66, 0)], 0));   // 箭头 + 弓梢的风灵光点
      aL.push(...arm(0x3fae62, skin, 0x8a5a2a)); lL.push(...leg(0x5a4630, 0x3a2a1a, 0x8a5a2a)); lR.push(...leg(0x5a4630, 0x3a2a1a, 0x8a5a2a));
      restR = 0.15;
      break;
    }
    case 3: {   // 圣骑士：银甲金边、红披风、金盔红缨羽饰、圆盾、战锤（圣光锤头）
      /* HEADGEAR:3 圣骑士头盔羽饰 */
      body.push(...torso(steel, 0x8b97a6, gold, 0xff5a4a, gold), ...cape(0xd8324a, 0xffd23c, 0.95, 0.8), ...pauldron(gold, 0xfff2a8, 0.34), ...pauldron(gold, 0xfff2a8, -0.34),
        part(capGeo(0.03, 0.26, 8), gold, 0.245, 0.98, 0), part(capGeo(0.03, 0.2, 8), gold, 0.25, 1.0, 0, Math.PI / 2, 0, 0), part(sphS(0.08, 10, 8), 0xff5a4a, 0.262, 1.0, 0), part(ringH(0.25, 0.07), gold, 0, 1.27, 0));
      head.push(...face(0x2a4a9a), part(dome(0.365, 0.44), steel, 0, 0.25, 0, 0, 0, 0.3), part(ringH(0.355, 0.034), gold, -0.026, 0.34, 0, 0, 0, 0.3),
        part(ell(0.16, 0.26, 0.1), steel, 0.02, 0.13, 0.3), part(ell(0.16, 0.26, 0.1), steel, 0.02, 0.13, -0.3),
        part(coneS(0.085, 0.42, 10), 0xff3b4e, -0.1, 0.72, 0, 0, 0, 0.8), part(coneS(0.075, 0.46, 10), 0xff5a4a, -0.22, 0.7, 0.1, 0.3, 0, 1.2), part(coneS(0.075, 0.46, 10), 0xff5a4a, -0.22, 0.7, -0.1, -0.3, 0, 1.2), part(sphS(0.09, 10, 8), 0xff7a6a, -0.03, 0.6, 0));   // 羽饰
      if (!LQ) head.push(part(coneS(0.07, 0.4, 10), 0xffd23c, -0.3, 0.56, 0.16, 0.45, 0, 1.6), part(coneS(0.07, 0.4, 10), 0xffd23c, -0.3, 0.56, -0.16, -0.45, 0, 1.6), part(capGeo(0.03, 0.46, 8), gold, 0, 0.6, 0, 0, 0, Math.PI / 2 + 0.3));
      aR.push(...arm(0xffd866, steel, gold), part(sphS(0.13, 14, 10), gold, 0, 0.02, 0.02), ...hold([
        part(capGeo(0.044, 1.15, 10), 0x6b3f1c, 0, 0.4, 0), part(sphS(0.066, 10, 8), gold, 0, -0.2, 0),
        part(cylS(0.16, 0.16, 0.46, 18), steel, 0, 1.06, 0, 0, 0, Math.PI / 2), part(ringH(0.165, 0.034), gold, 0.15, 1.06, 0, 0, 0, Math.PI / 2), part(ringH(0.165, 0.034), gold, -0.15, 1.06, 0, 0, 0, Math.PI / 2),
        part(coneS(0.07, 0.24, 10), gold, 0, 1.3, 0)], -0.55));
      gR.push(...hold([part(sphS(0.13, 12, 10), 0xffe9a0, 0.24, 1.06, 0, 0, 0, 0, 0.5, 1, 1), part(sphS(0.13, 12, 10), 0xffe9a0, -0.24, 1.06, 0, 0, 0, 0, 0.5, 1, 1), part(sphS(0.075, 10, 8), 0xfff7c8, 0, 1.42, 0)], -0.55));   // 锤头两端的圣光
      const shield = [   // 圆盾朝左前方（略转 29°），俯视镜头下也能看清盾面
        part(discZ(0.46, 0.07, 28), white, 0, 0, 0), part(torS(0.46, 0.05), gold, 0, 0, -0.02), part(sphS(0.12, 12, 10), gold, 0, 0, -0.05, 0, 0, 0, 1, 1, 0.6),
        part(capGeo(0.038, 0.6, 8), gold, 0, 0, -0.045), part(capGeo(0.038, 0.6, 8), gold, 0, 0, -0.045, 0, 0, Math.PI / 2)];
      aL.push(...arm(0xffd866, steel, gold), part(sphS(0.13, 14, 10), gold, 0, 0.02, -0.02), ...xf(shield, 0.07, -0.3, -0.2, 0, -0.5, 0));
      gL.push(...xf([part(sphS(0.07, 10, 8), 0xffe45c, 0, 0, -0.09, 0, 0, 0, 1, 1, 0.6),
        part(capGeo(0.028, 0.52, 6), 0xffe9a0, 0, 0, -0.075), part(capGeo(0.028, 0.4, 6), 0xffe9a0, 0, 0.05, -0.075, 0, 0, Math.PI / 2)], 0.07, -0.3, -0.2, 0, -0.5, 0));   // 盾面圣光十字纹路
      lL.push(...leg(0x8b97a6, gold, gold)); lR.push(...leg(0x8b97a6, gold, gold));
      restR = 0.3; restL = -0.1;
      break;
    }
    case 4: {   // 雷电使：黄衣、金色竖发（闪电刺）、蓝披风、水晶雷杖（发光雷晶）
      /* HEADGEAR:4 雷电使竖发 */
      body.push(...torso(0xe8a812, 0x2a3566, 0x3a5ad0, 0xffe45c, 0xfff2a8), ...cape(0x3a5ad0, 0x5a8cff, 0.92, 0.74), part(ringH(0.25, 0.07), 0x3a5ad0, 0, 1.27, 0));
      head.push(...face(0x2a5ad0), part(dome(0.35, 0.46), 0xfff27a, 0, 0.25, 0, 0, 0, 0.45),
        part(coneS(0.12, 0.56, 12), 0xffe45c, 0.12, 0.74, 0, 0, 0, -0.35), part(coneS(0.13, 0.66, 12), 0xfff27a, -0.04, 0.84, 0, 0, 0, 0.08),
        part(coneS(0.11, 0.54, 12), 0xffe45c, -0.16, 0.72, 0.17, 0.4, 0, 0.4), part(coneS(0.11, 0.54, 12), 0xffe45c, -0.16, 0.72, -0.17, -0.4, 0, 0.4),
        part(coneS(0.1, 0.46, 12), 0xfff27a, -0.3, 0.54, 0, 0, 0, 1.0), part(ringH(0.345, 0.036), 0x3a5ad0, 0, 0.41, 0, 0, 0, 0.25));
      if (!LQ) head.push(part(coneS(0.09, 0.4, 10), 0xffe45c, 0.05, 0.7, 0.2, 0.5, 0, -0.1), part(coneS(0.09, 0.4, 10), 0xffe45c, 0.05, 0.7, -0.2, -0.5, 0, -0.1));
      gH.push(part(sphS(0.05, 8, 6), 0xffffff, -0.07, 1.17, 0), part(sphS(0.04, 8, 6), 0xffffff, 0.22, 1.0, 0));   // 发梢电火花
      aR.push(...arm(0xe8a812, skin, 0x3a5ad0), ...hold([
        part(capGeo(0.034, 1.8, 10), 0x8fa3b8, 0, 0.42, 0), part(ringH(0.22, 0.034), 0x8fa3b8, 0, 1.26, 0),
        part(coneS(0.055, 0.42, 8), 0xffe45c, 0, 1.5, 0.22, 0.5, 0, 0), part(coneS(0.055, 0.42, 8), 0xffe45c, 0, 1.5, -0.22, -0.5, 0, 0), part(coneS(0.06, 0.34, 8), 0xfff27a, 0, 1.86, 0)], -0.3));
      gR.push(...hold([part(ell(0.3, 0.5, 0.3), 0x7df9ff, 0, 1.5, 0), part(sphS(0.08, 10, 8), 0xffffff, 0.08, 1.6, 0.09)], -0.3));   // 雷晶
      aL.push(...arm(0xe8a812, skin, 0x3a5ad0)); lL.push(...leg(0x3a4a8a, 0x2a3566, 0x3a5ad0)); lR.push(...leg(0x3a4a8a, 0x2a3566, 0x3a5ad0));
      break;
    }
    case 5: {   // 毒术士：墨绿外套、宽檐帽 + 过滤面罩（发光镜片）、冒泡毒药瓶（发光毒液）
      /* HEADGEAR:5 毒术士面罩 */
      body.push(...torso(0x1c5a2e, 0x22262e, 0x1c3a22, 0x7be36a, 0x7be36a), part(ringH(0.25, 0.06), 0x1c3a22, 0, 1.27, 0), ...cape(0x1c3a22, 0x2f7a40, 0.8, 0.7));
      if (!LQ) body.push(part(cylS(0.06, 0.06, 0.17, 10), 0xff5fa8, 0.2, 0.55, 0.3), part(sphS(0.045, 8, 6), 0xdfffe6, 0.2, 0.66, 0.3), part(cylS(0.06, 0.06, 0.17, 10), 0x7df9ff, -0.06, 0.55, 0.33), part(sphS(0.045, 8, 6), 0xdfffe6, -0.06, 0.66, 0.33));   // 腰间药剂瓶
      head.push(...face(0x2f6a3a), part(dome(0.35, 0.5), 0x3a2a4a, 0, 0.25, 0, 0, 0, 0.55), part(ell(0.26, 0.42, 0.5), 0x3a2a4a, -0.22, 0.1, 0),
        part(ell(0.3, 0.2, 0.5), 0x1c2a22, 0.2, 0.07, 0, 0, 0, 0.2), part(cylS(0.075, 0.075, 0.1, 12), 0x3a4a44, 0.2, 0.07, 0.26, Math.PI / 2, 0, 0), part(cylS(0.075, 0.075, 0.1, 12), 0x3a4a44, 0.2, 0.07, -0.26, Math.PI / 2, 0, 0),   // 面罩：罩住口鼻 + 两侧滤罐
        part(torS(0.108, 0.022), gold, 0.3, 0.27, 0.125, 0, Math.PI / 2, 0), part(torS(0.108, 0.022), gold, 0.3, 0.27, -0.125, 0, Math.PI / 2, 0), part(capGeo(0.015, 0.06, 6), gold, 0.31, 0.27, 0, Math.PI / 2, 0, 0),
        part(cylS(0.5, 0.52, 0.05, 28), 0x1c3a22, -0.02, 0.5, 0, 0, 0, 0.1), part(cylS(0.22, 0.27, 0.34, 22), 0x24502c, -0.03, 0.68, 0, 0, 0, 0.1), part(cylS(0.275, 0.285, 0.075, 22), 0x7be36a, -0.035, 0.6, 0, 0, 0, 0.1),
        part(sphS(0.065, 10, 8), 0x7be36a, 0.28, 0.61, 0, 0, 0, 0, 1, 1, 0.5));
      gH.push(part(sphS(0.078, 10, 8), 0x9dff6a, 0.305, 0.27, 0.125, 0, 0, 0, 0.45, 1, 1), part(sphS(0.078, 10, 8), 0x9dff6a, 0.305, 0.27, -0.125, 0, 0, 0, 0.45, 1, 1));   // 护目镜片
      aR.push(...arm(0x3f9a4e, 0x2a2f3a, 0x1c3a22), ...hold([
        part(cylS(0.075, 0.1, 0.24, 14), 0xdfffe6, 0, 0.5, 0), part(cylS(0.085, 0.085, 0.08, 14), wood, 0, 0.65, 0),
        part(sphS(0.065, 10, 8), 0xc8ff8a, 0.06, 0.82, 0.05), part(sphS(0.045, 8, 6), 0xc8ff8a, -0.08, 0.94, 0.04), part(sphS(0.035, 8, 6), 0x7be36a, 0.02, 1.08, 0)], 0.25));
      gR.push(...hold([part(sphS(0.23, 18, 14), 0x7be36a, 0, 0.24, 0), part(sphS(0.13, 12, 10), 0xd8ff9a, 0.08, 0.3, 0.1)], 0.25));   // 毒液
      aL.push(...arm(0x3f9a4e, 0x2a2f3a, 0x1c3a22)); lL.push(...leg(0x2a2f3a, 0x1c2a22, 0x7be36a)); lR.push(...leg(0x2a2f3a, 0x1c2a22, 0x7be36a));
      restR = 0.55;
      break;
    }
    case 6: {   // 影刃：夜行衣、尖兜帽 + 红围巾（长飘带）、双匕首（绯红发光刃口）
      /* HEADGEAR:6 影刃兜帽围巾 */
      const dag = () => [part(capGeo(0.032, 0.16, 8), 0x16161c, 0, 0, 0), part(sphS(0.045, 8, 6), c, 0, -0.11, 0), part(ell(0.24, 0.055, 0.09), c, 0, 0.11, 0),
        part(capGeo(0.062, 0.44, 10), 0xeef8ff, 0, 0.4, 0, 0, 0, 0, 1, 1, 0.3), part(coneS(0.062, 0.22, 10), 0xeef8ff, 0, 0.73, 0, 0, 0, 0, 1, 1, 0.3)];
      const dagGlow = () => [part(capGeo(0.016, 0.46, 6), 0xff4d6a, 0.06, 0.4, 0), part(capGeo(0.016, 0.46, 6), 0xff4d6a, -0.06, 0.4, 0)];
      body.push(...torso(0x2a2a36, 0x16161c, c, 0xff4d6a), ...scarf(c, 0xe04460, 0.6), ...cape(0x1c1c26, 0x34344a, 0.66, 0.6));
      head.push(...face(c), part(dome(0.352, 0.48), 0x16161c, 0, 0.25, 0, 0, 0, 0.5),
        part(dome(0.385, 0.52), 0x24242e, -0.04, 0.25, 0, 0, 0, 0.62), part(coneS(0.15, 0.5, 12), 0x24242e, -0.42, 0.56, 0, 0, 0, 1.5), part(ell(0.3, 0.3, 0.6), 0x24242e, -0.22, 0.14, 0),   // 尖兜帽
        part(hoodRim(), c, 0.06, 0.27, 0), part(ringH(0.345, 0.036), c, 0, 0.41, 0, 0, 0, 0.25));
      aR.push(...arm(0x34344a, 0x2a2a36, c), ...hold(dag(), -0.9)); aL.push(...arm(0x34344a, 0x2a2a36, c), ...hold(dag(), -0.9));
      gR.push(...hold(dagGlow(), -0.9)); gL.push(...hold(dagGlow(), -0.9));
      lL.push(...leg(0x16161c, 0x16161c, c)); lR.push(...leg(0x16161c, 0x16161c, c));
      restR = 0.3; restL = 0.3;
      break;
    }
    default: {  // 工程师：橙色工装、安全帽 + 发光护目镜、背包天线齿轮、大扳手（发热握柄）
      /* HEADGEAR:7 工程师护目镜 */
      body.push(...torso(c, 0x3a4a66, 0x4a3524, 0xb8c2cc, 0xffe45c), part(ell(0.1, 0.34, 0.42), 0x4a7ab0, 0.215, 0.98, 0), part(ringH(0.25, 0.06), 0x4a7ab0, 0, 1.27, 0), ...pauldron(0xff9d4d, 0x4a7ab0, -0.34),
        part(sphS(0.3, 16, 12), 0x7a5530, -0.36, 0.95, 0, 0, 0, 0, 0.7, 1.1, 1), part(cylS(0.1, 0.1, 0.5, 14), 0xb8c2cc, -0.44, 1.2, 0, 0, 0, Math.PI / 2),
        part(ringH(0.1, 0.022), gold, -0.44, 1.2, 0.2, Math.PI / 2, 0, 0), part(ringH(0.1, 0.022), gold, -0.44, 1.2, -0.2, Math.PI / 2, 0, 0),
        part(capGeo(0.016, 0.56, 6), 0xb8c2cc, -0.36, 1.54, -0.16));
      gB.push(part(sphS(0.07, 10, 8), 0xff5a6a, -0.36, 1.86, -0.16));   // 天线红灯
      if (!LQ) body.push(part(discZ(0.14, 0.05, 10), gold, -0.55, 0.9, 0.13), part(discZ(0.1, 0.05, 10), 0xb8c2cc, -0.55, 0.72, -0.1));   // 背包上的齿轮
      head.push(...face(0x2a5a8a), part(dome(0.35, 0.5), 0x7a5530, 0, 0.25, 0, 0, 0, 0.7),
        part(dome(0.375, 0.5), gold, 0, 0.37, 0, 0, 0, 0.12), part(cylS(0.375, 0.375, 0.05, 24), gold, 0, 0.375, 0, 0, 0, 0.12), part(ell(0.38, 0.06, 0.52), 0xffc21c, 0.2, 0.365, 0, 0, 0, 0.12),
        part(torS(0.11, 0.028), 0x2a2f3a, 0.31, 0.5, 0.135, 0, Math.PI / 2, 0), part(torS(0.11, 0.028), 0x2a2f3a, 0.31, 0.5, -0.135, 0, Math.PI / 2, 0), part(ringH(0.37, 0.032), 0x2a2f3a, 0, 0.5, 0, 0, 0, 0.12));
      gH.push(part(sphS(0.098, 12, 10), 0x7df9ff, 0.3, 0.5, 0.135, 0, 0, 0, 0.5, 1, 1), part(sphS(0.098, 12, 10), 0x7df9ff, 0.3, 0.5, -0.135, 0, 0, 0, 0.5, 1, 1));   // 护目镜片
      aR.push(...arm(c, 0xffd866, 0x4a7ab0), ...hold([
        part(capGeo(0.05, 0.8, 10), 0xc4ced8, 0, 0.4, 0), part(torS(0.19, 0.058, Math.PI * 1.4), 0xc4ced8, 0, 0.95, 0, 0, 0, -Math.PI * 0.2),
        part(ell(0.18, 0.18, 0.12), 0xc4ced8, 0, -0.06, 0), part(ell(0.11, 0.13, 0.12), 0xff9d4d, 0, 0.1, 0)], -0.6));
      gR.push(...hold([part(capGeo(0.018, 0.7, 6), 0xffb347, 0.048, 0.4, 0), part(capGeo(0.018, 0.7, 6), 0xffb347, -0.048, 0.4, 0)], -0.6));   // 发热握柄
      aL.push(...arm(c, 0xffd866, 0x4a7ab0)); lL.push(...leg(0x3a4a66, 0x4a3524, 0xb8c2cc)); lR.push(...leg(0x3a4a66, 0x4a3524, 0xb8c2cc));
      restR = 0.3;
    }
  }
  { // 元素化统一层：胸口核心 + 双斜纹路 + 腰环 + 靴口光条（顶点色发光）+ 环绕元素碎片
    const ec = CHAR_ELEM[i], ec2 = CHAR_ELEM2[i];
    gB.push(part(new THREE.OctahedronGeometry(0.09), ec, 0.25, 1.0, 0, 0, 0, 0, 0.7, 1.35, 0.7),
      part(sphS(0.045, 10, 8), ec2, 0.28, 1.02, 0),
      part(capGeo(0.018, 0.32, 6), ec, 0.22, 0.88, 0.12, 0.7, 0, 0.25), part(capGeo(0.018, 0.32, 6), ec, 0.22, 0.88, -0.12, -0.7, 0, 0.25),
      part(ringH(0.262, 0.016), ec, 0, 0.73, 0),
      part(capGeo(0.015, 0.2, 6), ec2, 0.19, 1.15, 0.2, 0.9, 0, -0.4), part(capGeo(0.015, 0.2, 6), ec2, 0.19, 1.15, -0.2, -0.9, 0, -0.4));
    gLL.push(part(ringH(0.118, 0.018), ec, 0, -0.41, 0)); gLR.push(part(ringH(0.118, 0.018), ec, 0, -0.41, 0));
    gL.push(part(ringH(0.094, 0.016), ec, 0, -0.35, 0)); gR.push(part(ringH(0.094, 0.016), ec, 0, -0.35, 0));
  }
  { // ===== 模型大改层：元素铠甲 + 大披风 + 背饰 + 夸张武器（剪影一眼可辨，造型自有设计）=====
    const ec = CHAR_ELEM[i], ec2 = CHAR_ELEM2[i];
    const ARMOR = [[0xb9d4ea, 0x2a5a9a], [0x8a5ae0, 0x4a2a86], [0x5a7a3a, 0x33491e], [0xf2d98a, 0xb8860b],
      [0x7a9ae0, 0x2a3a7a], [0x3a6a44, 0x1c3322], [0x3a3a4e, 0x14141e], [0xe08a3a, 0x6a4a2a]][i];
    // 胸甲 + 大肩甲（带尖刺）+ 裙甲片
    body.push(part(ell(0.4, 0.5, 0.58), ARMOR[0], 0.05, 0.98, 0), part(ell(0.31, 0.4, 0.48), ARMOR[1], 0.11, 1.0, 0));
    for (const sd of [1, -1]) {
      body.push(part(sphS(0.16, 16, 12), ARMOR[0], 0, 1.13, sd * 0.37, 0, 0, 0, 1, 0.72, 1),
        part(coneS(0.065, 0.26, 10), ARMOR[1], -0.04, 1.34, sd * 0.42, sd * 0.5, 0, 0.25),
        part(ell(0.28, 0.34, 0.22), ARMOR[1], 0.02, 0.52, sd * 0.27, sd * 0.25, 0, 0));
      gB.push(part(ringH(0.18, 0.02), ec, 0, 1.09, sd * 0.37));
    }
    body.push(part(ell(0.28, 0.36, 0.34), ARMOR[1], 0.13, 0.5, 0, 0, 0, -0.15));
    gB.push(part(capGeo(0.022, 0.38, 6), ec, 0.3, 0.98, 0), part(new THREE.OctahedronGeometry(0.11), ec2, 0.31, 1.07, 0, 0, 0, 0, 0.65, 1.4, 0.65));   // 胸甲发光中线+核心
    if (i === 0) {   // 剑客：长披风 + 背后三柄浮游剑 + 夸张大剑光刃
      body.push(...cape(0x1e5ac9, 0x38d8ff, 1.05, 0.86));
      for (let q = -1; q <= 1; q++) {
        body.push(part(capGeo(0.05, 0.72, 8), 0xeaf6ff, -0.42, 1.35, q * 0.34, q * 0.35, 0, 0.5, 1, 1, 0.3),
          part(coneS(0.05, 0.2, 8), 0xeaf6ff, -0.6, 1.68, q * 0.42, q * 0.35, 0, 0.5, 1, 1, 0.3));
        gB.push(part(capGeo(0.018, 0.7, 6), 0x38d8ff, -0.38, 1.35, q * 0.34, q * 0.35, 0, 0.5));
      }
      gR.push(...hold([part(coneS(0.09, 0.55, 10), 0x9feaff, 0, 1.78, 0, 0, 0, 0, 1, 1, 0.3),
        part(capGeo(0.05, 1.5, 8), 0x38d8ff, 0, 0.95, 0, 0, 0, 0, 1, 1, 0.5)], -0.85));
      gH.push(part(sphS(0.05, 8, 6), 0xff3b4e, -0.16, 0.66, 0));
    } else if (i === 1) {   // 法师：星环背饰 + 大披风 + 巨焰法杖
      body.push(...cape(0x4a2a86, 0xb070ff, 1.1, 0.9));
      gB.push(part(torS(0.52, 0.035), 0xb070ff, -0.34, 1.62, 0, 0, Math.PI / 2, 0),
        part(torS(0.4, 0.025), 0xff7a1e, -0.36, 1.62, 0, 0, Math.PI / 2, 0.6));
      for (let q = 0; q < 4; q++) { const a = q * 1.57 + 0.4; gB.push(part(new THREE.OctahedronGeometry(0.07), q % 2 ? 0xffa63c : 0xd8b0ff, -0.34, 1.62 + Math.sin(a) * 0.52, Math.cos(a) * 0.52, 0, 0, 0, 0.6, 1.6, 0.6)); }
      gR.push(...hold([part(sphS(0.27, 16, 12), 0xff6a14, 0, 1.46, 0, 0, 0, 0, 1, 1.3, 1),
        part(torS(0.34, 0.03), 0xffd23c, 0, 1.42, 0, Math.PI / 2.4, 0, 0)], -0.3));
      gH.push(part(new THREE.OctahedronGeometry(0.11), 0xffe45c, -0.5, 1.6, 0, 0, 0, 0, 0.7, 1.5, 0.7));
    } else if (i === 2) {   // 游侠：叶翼披风 + 大弓发光弓臂 + 箭袋加大
      body.push(...cape(0x1f7a3c, 0x52e88a, 0.95, 0.8),
        part(ell(0.14, 0.62, 0.34), 0x2f9a4a, -0.36, 1.3, 0.42, 0.7, 0, -0.5), part(ell(0.14, 0.62, 0.34), 0x2f9a4a, -0.36, 1.3, -0.42, -0.7, 0, -0.5));
      gB.push(part(capGeo(0.02, 0.55, 6), 0x9dffb0, -0.4, 1.32, 0.45, 0.7, 0, -0.5), part(capGeo(0.02, 0.55, 6), 0x9dffb0, -0.4, 1.32, -0.45, -0.7, 0, -0.5));
      gR.push(...hold([part(torS(0.68, 0.032, Math.PI), 0x52e88a, -0.68, 0, 0, 0, 0, -Math.PI / 2),
        part(coneS(0.06, 0.26, 8), 0xd8ffb0, 0.52, 0, 0, 0, 0, -Math.PI / 2)], 0));
      head.push(part(coneS(0.06, 0.34, 8), 0x52e88a, -0.1, 0.72, 0.24, 0.6, 0, 0.7), part(coneS(0.06, 0.34, 8), 0x9dffb0, -0.1, 0.72, -0.24, -0.6, 0, 0.7));   // 叶饰
    } else if (i === 3) {   // 圣骑士：光翼背饰 + 巨锤圣光 + 盾环
      for (const sd of [1, -1]) {
        body.push(part(ell(0.13, 0.72, 0.32), 0xfff2c8, -0.38, 1.42, sd * 0.46, sd * 0.65, 0, -0.35),
          part(ell(0.11, 0.5, 0.26), 0xffd23c, -0.42, 1.12, sd * 0.52, sd * 0.8, 0, -0.2));
        gB.push(part(capGeo(0.022, 0.8, 6), 0xffe9a0, -0.4, 1.48, sd * 0.5, sd * 0.65, 0, -0.35));
      }
      gR.push(...hold([part(sphS(0.24, 14, 10), 0xffe9a0, 0, 1.06, 0, 0, 0, 0, 1.5, 1, 1),
        part(torS(0.3, 0.03), 0xffd23c, 0, 1.06, 0, 0, Math.PI / 2, 0)], -0.55));
      gL.push(...xf([part(torS(0.52, 0.032), 0xffe45c, 0, 0, -0.06)], 0.07, -0.3, -0.2, 0, -0.5, 0));
      head.push(part(coneS(0.1, 0.6, 10), 0xff3b4e, -0.2, 0.85, 0, 0, 0, 1.1));   // 大羽饰
    } else if (i === 4) {   // 雷电使：雷环背饰 + 巨雷晶 + 发梢电弧
      body.push(...cape(0x2a3a9a, 0xffe45c, 1.0, 0.82));
      gB.push(part(torS(0.48, 0.032), 0xffe45c, -0.36, 1.55, 0, 0, Math.PI / 2, 0),
        part(torS(0.36, 0.024), 0x7df9ff, -0.38, 1.55, 0, 0, Math.PI / 2, -0.7));
      for (let q = 0; q < 3; q++) { const a = q * 2.09; gB.push(part(coneS(0.05, 0.34, 6), 0xfff27a, -0.36, 1.55 + Math.sin(a) * 0.56, Math.cos(a) * 0.56, Math.cos(a), 0, 0)); }
      gR.push(...hold([part(new THREE.OctahedronGeometry(0.3), 0x7df9ff, 0, 1.55, 0, 0, 0, 0, 0.8, 1.7, 0.8),
        part(sphS(0.13, 10, 8), 0xffffff, 0.1, 1.68, 0.1)], -0.3));
      gH.push(part(coneS(0.045, 0.3, 6), 0xffffff, -0.04, 1.3, 0), part(coneS(0.04, 0.24, 6), 0xffe45c, 0.18, 1.12, 0.14, 0.4, 0, -0.4));
    } else if (i === 5) {   // 毒术士：双毒罐背包 + 巨毒瓶 + 帽檐毒光
      for (const sd of [1, -1]) {
        body.push(part(cylS(0.17, 0.19, 0.72, 16), 0x2a4a34, -0.4, 1.05, sd * 0.22), part(sphS(0.17, 14, 10), 0x3a6a44, -0.4, 1.42, sd * 0.22),
          part(capGeo(0.035, 0.5, 8), 0x8a9a8a, -0.3, 1.35, sd * 0.3, sd * 0.6, 0, 0.8));
        gB.push(part(cylS(0.12, 0.13, 0.5, 12), 0x6aff4a, -0.4, 1.02, sd * 0.22));
      }
      gR.push(...hold([part(sphS(0.32, 18, 14), 0x5ae03a, 0, 0.26, 0), part(sphS(0.18, 12, 10), 0xd8ff9a, 0.1, 0.36, 0.12),
        part(sphS(0.09, 10, 8), 0xc8ff8a, -0.05, 1.0, 0.05), part(sphS(0.06, 8, 6), 0x9dff6a, 0.08, 1.18, -0.04)], 0.25));
      gH.push(part(ringH(0.52, 0.025), 0x6aff4a, -0.02, 0.52, 0, 0, 0, 0.1));
    } else if (i === 6) {   // 影刃：长围巾双尾 + 背后双刃 + 匕首光刃加长
      body.push(...cape(0x14141e, 0xff3b5e, 1.0, 0.72),
        part(capGeo(0.07, 0.68, 10), 0xff3b5e, -0.55, 1.02, 0.2, 0.25, 0, 2.25, 1, 1, 0.4),
        part(capGeo(0.065, 0.6, 10), 0xe02a48, -0.52, 0.94, -0.18, -0.25, 0, 2.4, 1, 1, 0.4));
      for (const sd of [1, -1]) {
        body.push(part(capGeo(0.045, 0.66, 8), 0xeef8ff, -0.4, 1.3, sd * 0.3, sd * 0.55, 0, 0.65, 1, 1, 0.3));
        gB.push(part(capGeo(0.016, 0.64, 6), 0xff3b5e, -0.36, 1.3, sd * 0.3, sd * 0.55, 0, 0.65));
      }
      const tip = [part(coneS(0.07, 0.42, 8), 0xff6a86, 0, 0.98, 0, 0, 0, 0, 1, 1, 0.35),
        part(capGeo(0.04, 0.72, 6), 0xff3b5e, 0, 0.55, 0, 0, 0, 0, 1, 1, 0.5)];
      gR.push(...hold(tip, -0.9)); gL.push(...hold(tip, -0.9));
      head.push(part(coneS(0.09, 0.44, 10), 0xff3b5e, -0.5, 0.72, 0, 0, 0, 1.7));   // 兜帽尖饰
    } else {   // 工程师：大背包双罐 + 齿轮环 + 巨扳手光环
      body.push(...scarf(0xff9d4d, 0x7df9ff, 0.52), part(ell(0.42, 0.78, 0.66), 0x8a5a2a, -0.42, 1.0, 0),
        part(cylS(0.14, 0.14, 0.62, 14), 0xb8c2cc, -0.5, 1.12, 0.3), part(cylS(0.14, 0.14, 0.62, 14), 0x7df9ff, -0.5, 1.12, -0.3),
        part(discZ(0.22, 0.07, 12), gold, -0.62, 0.92, 0), part(capGeo(0.02, 0.7, 6), 0xb8c2cc, -0.42, 1.72, 0.2));
      gB.push(part(sphS(0.09, 10, 8), 0xff9d2e, -0.64, 0.92, 0), part(sphS(0.07, 10, 8), 0x7df9ff, -0.42, 2.12, 0.2),
        part(ringH(0.2, 0.028), 0xff9d2e, -0.5, 1.12, 0.3), part(ringH(0.2, 0.028), 0x7df9ff, -0.5, 1.12, -0.3));
      gR.push(...hold([part(torS(0.27, 0.045, Math.PI * 1.4), 0xffb347, 0, 0.98, 0, 0, 0, -Math.PI * 0.2),
        part(sphS(0.1, 10, 8), 0xffd23c, 0, 0.98, 0.08)], -0.6));
      gH.push(part(ringH(0.38, 0.03), 0x7df9ff, 0, 0.52, 0, 0, 0, 0.12));
    }
  }
  if (evoTier > 0) { // ===== 每 10 级进化形态层：一阶铠甲/披风纹路 → 二阶光翼背饰 → 三阶武器+披风+环绕全开 =====
    const ec = CHAR_ELEM[i], ec2 = CHAR_ELEM2[i];
    const pc = evoPath === 1 ? ec2 : evoPath === 2 ? 0xffd23c : ec;   // 方向色：爆发=元素色 / 持续=副色 / 范围=金
    // 一阶：大肩甲尖刺加长 + 胸核心放大 + 腰环双环 + 披风发光纹路（燕尾光条）
    for (const sd of [1, -1]) {
      body.push(part(coneS(0.085, 0.42, 10), pc, -0.06, 1.48, sd * 0.46, sd * 0.55, 0, 0.3),
        part(ell(0.34, 0.4, 0.26), pc, 0.02, 0.5, sd * 0.3, sd * 0.3, 0, 0));
      gB.push(part(capGeo(0.026, 0.62, 6), pc, -0.52, 0.62, sd * 0.26, sd * 0.25, 0, -0.42),
        part(capGeo(0.02, 0.44, 6), ec2, -0.48, 0.78, sd * 0.14, sd * 0.12, 0, -0.35));
    }
    gB.push(part(new THREE.OctahedronGeometry(0.16), pc, 0.33, 1.07, 0, 0, 0, 0, 0.65, 1.5, 0.65),
      part(ringH(0.29, 0.026), pc, 0, 0.66, 0), part(ringH(0.27, 0.02), ec2, 0, 0.8, 0));
    gH.push(part(new THREE.OctahedronGeometry(0.075), pc, 0, 0.86, 0, 0, 0, 0, 0.7, 1.6, 0.7));   // 头顶进化菱晶
    if (evoTier >= 2) { // 二阶：光翼 / 背饰展开（三层羽翼 + 翼骨光条，方向色区分）
      for (const sd of [1, -1]) {
        body.push(part(ell(0.13, 0.95, 0.4), pc, -0.44, 1.62, sd * 0.62, sd * 0.75, 0, -0.42),
          part(ell(0.11, 0.72, 0.32), ec2, -0.48, 1.3, sd * 0.7, sd * 0.9, 0, -0.28),
          part(ell(0.09, 0.5, 0.24), pc, -0.5, 1.02, sd * 0.66, sd * 1.0, 0, -0.15));
        gB.push(part(capGeo(0.03, 1.05, 6), ec2, -0.46, 1.66, sd * 0.66, sd * 0.75, 0, -0.42),
          part(new THREE.OctahedronGeometry(0.09), pc, -0.62, 2.06, sd * 0.88, 0, 0, 0, 0.65, 1.7, 0.65));
      }
      gB.push(part(torS(0.34, 0.028), pc, -0.4, 1.78, 0, 0, Math.PI / 2, 0));   // 背后光环
    }
    if (evoTier >= 3) { // 三阶：武器变大发光（右手巨型光刃/光球/光环）+ 披风纹路全开 + 头顶王冠菱晶
      gR.push(...hold([part(capGeo(0.055, 1.7, 8), pc, 0, 1.05, 0, 0, 0, 0, 1, 1, 0.42),
        part(coneS(0.1, 0.55, 10), ec2, 0, 2.1, 0, 0, 0, 0, 1, 1, 0.42),
        part(sphS(0.17, 14, 10), pc, 0, 0.28, 0),
        part(torS(0.34, 0.032), ec2, 0, 1.05, 0, Math.PI / 2.6, 0, 0)], -0.55));
      for (const sd of [1, -1]) gB.push(part(capGeo(0.032, 0.85, 6), pc, -0.56, 0.55, sd * 0.34, sd * 0.35, 0, -0.5),
        part(capGeo(0.024, 0.6, 6), ec2, -0.52, 0.72, sd * 0.05, 0, 0, -0.45));
      gB.push(part(capGeo(0.036, 0.9, 6), pc, -0.54, 0.5, 0, 0, 0, -0.48));   // 披风中线光纹
      gH.push(part(coneS(0.07, 0.34, 8), pc, 0, 1.02, 0.14, 0.35, 0, -0.2), part(coneS(0.07, 0.34, 8), pc, 0, 1.02, -0.14, -0.35, 0, -0.2),
        part(new THREE.OctahedronGeometry(0.1), ec2, 0, 1.08, 0, 0, 0, 0, 0.7, 1.8, 0.7));
    }
  }
  T.add(mesh(body, gB)); H.add(mesh(head, gH)); AL.add(mesh(aL, gL)); AR.add(mesh(aR, gR)); LL.add(mesh(lL, gLL)); LR.add(mesh(lR, gLR));
  const CP = new THREE.Group(); CP.position.set(0, 1.18, 0);   // 斗篷飘动枢轴（肩颈）：几何下移 1.18 后挂组，charAnim 低成本旋转摆动
  if (capeParts.length) { const cm = new THREE.Mesh(merge(xf(capeParts, 0, -1.18, 0)), mat); cm.castShadow = true; CP.add(cm); }
  T.add(CP);
  const orbit = new THREE.Group();   // 环绕元素碎片：3 枚菱晶公转（charAnim 驱动），流畅档 2 枚
  {
    const ec = CHAR_ELEM[i], ec2 = CHAR_ELEM2[i], shards = [];
    const nSh = (LQ ? 2 : 3) + evoTier;   // 进化环绕元素增多：一阶+1 二阶+2 三阶+3 且碎片变大
    for (let k = 0; k < nSh; k++) {
      const a = (k / nSh) * TAU;
      shards.push(part(new THREE.OctahedronGeometry(0.085 + evoTier * 0.022), k % 2 ? ec2 : ec, Math.cos(a) * (0.7 + evoTier * 0.09), 0.95 + (k % 2) * 0.38, Math.sin(a) * (0.7 + evoTier * 0.09), 0.4, a, 0.2, 0.65, 1.7, 0.65));
    }
    if (evoTier >= 3) shards.push(part(torS(0.95, 0.022), ec, 0, 1.12, 0, Math.PI / 2, 0, 0));   // 三阶环绕光环
    const sm = new THREE.Mesh(merge(shards), glowMat); sm.frustumCulled = false; orbit.add(sm); root.add(orbit);
  }
  return { root, parts: { torso: T, head: H, armL: AL, armR: AR, legL: LL, legR: LR, cape: CP }, restL, restR, headY: 1.26, ph: i * 1.3, orbit, glowMat, seed: i * 1.73, char: i, evoTier, evoPath };
}
/* 伤害数字按元素着色（写在表现层，不依赖样式表）：0 物理白 / 1 火橙 / 2 冰青 / 3 雷黄 / 4 毒绿 / 5 召唤紫；每项 = [字色, 外发光] */
const NUM_CSS = [null, ['#ff7a1a', 'rgba(255,70,0,.95)'], ['#4fe4ff', 'rgba(0,160,255,.95)'], ['#fff02e', 'rgba(255,200,0,.95)'], ['#5dff4a', 'rgba(20,220,30,.95)'], ['#d58cff', 'rgba(160,60,255,.95)']];
/* 跑动 / 待机动画：四肢绕各自枢轴摆动（run 0 = 待机呼吸，1 = 全速奔跑） */
function charAnim(rig, t, run, dt, atk, turn, dash) {   // dash：冲刺相位 0..1，-1 无   // turn：转身角速度（披风惯性拖尾）   // atk：攻击相位 0..1（蓄力→挥出→收招），-1/undefined = 无攻击
  if (!Number.isFinite(rig.ph)) rig.ph = 0;   // 相位 NaN 会毒化全部骨骼矩阵且永不自愈（名牌在动、模型消失），入口消毒
  run = Number.isFinite(run) ? clamp(run, 0, 1) : 0;
  if (!Number.isFinite(t)) t = 0;
  const p = rig.parts, idle = 1 - run, d = Number.isFinite(dt) && dt > 0 ? dt : 0;
  rig.ph += d * (2.5 + run * 11.5);   // 步频随速度：待机慢呼吸相位，全速约 14rad/s 快步频
  const sn = Math.sin(rig.ph), cs = Math.cos(rig.ph), sw = sn * run, br = Math.sin(t * 2.2), br2 = Math.sin(t * 1.1 + 1);
  // 腿：前后大幅摆动，迈步相位再抬一点（像屈膝抬腿）；双臂与同侧腿反相（对侧手脚同相）
  p.legL.rotation.z = sw * 1.28 + Math.max(0, cs) * 0.52 * run; p.legR.rotation.z = -sw * 1.28 + Math.max(0, -cs) * 0.52 * run;   // 跑步摆腿：大幅前后+屈膝抬腿
  p.armL.rotation.z = rig.restL - sw * 1.05 + br * 0.07 * idle; p.armR.rotation.z = rig.restR + sw * 0.92 - br * 0.07 * idle;   // 摆臂与对侧腿同相，幅度拉满
  p.armL.rotation.x = 0.24 * run; p.armR.rotation.x = -0.24 * run;   // 摆臂外张，跑姿打开
  // 身体：每迈一步颠一次 + 前倾 + 随步伐左右扭转
  const land = Math.pow(1 - Math.abs(cs), 3) * run;   // 落地瞬间（双脚交替触地）微沉+挤压
  p.torso.position.y = Math.abs(cs) * 0.14 * run - land * 0.055 + br * 0.02 * idle;   // 腾空上抛→落地微沉，跑步弹跳感
  p.torso.rotation.z = -0.31 * run - br * 0.012 * idle;   // 身体明显前倾冲刺姿态
  p.torso.rotation.y = sn * 0.25 * run + br2 * 0.06 * idle;   // 随步伐扭腰
  p.torso.scale.set(1 + land * 0.05 - br * 0.015 * idle, 1 - land * 0.07 + br * 0.032 * idle, 1 + land * 0.05 - br * 0.015 * idle);   // 落地挤压+待机呼吸
  p.head.rotation.z = Math.sin(t * 1.6) * 0.065 * idle + 0.19 * run + Math.sin(rig.ph * 2) * 0.03 * run; p.head.rotation.x = Math.sin(t * 1.13 + rig.seed) * 0.05 * idle;   // 头抵消前倾 + 待机微倾（二次元生气感）
  p.head.rotation.y = -sn * 0.1 * run;
  p.head.position.y = rig.headY + br * 0.012 * idle;
  // 技能释放姿态：8 职业标志性动作（蓄力前摇→释放爆发→收招后摇），与特效同拍，权重混合不硬切
  // 姿态表 [右臂z, 左臂z, 右臂x, 左臂x, 躯干前倾z, 躯干扭腰y, 头z, 下沉y]，分蓄力/爆发两组
  const POSES = [
    [[-2.2, -0.7, 0, 0.3, 0.22, -0.3, 0.25, 0.05], [1.5, 0.5, 0, -0.2, -0.42, 0.35, -0.1, 0.1]],      // 剑客：举剑过顶→力劈下斩
    [[-2.6, -2.2, -0.4, 0.4, 0.3, 0, 0.4, -0.04], [0.9, 0.7, -0.5, 0.5, -0.3, 0, -0.05, 0.06]],      // 法师：双手举杖蓄力→前推释放
    [[-1.9, 1.35, 0.2, 0, -0.05, -0.55, 0.05, 0.04], [0.6, 1.45, 0.2, 0, -0.12, -0.4, 0.05, 0.02]],   // 游侠：左臂前伸瞄准右手拉弓→撒放
    [[-1.6, -1.4, -0.5, 0.5, 0.18, 0, 0.2, 0.12], [1.1, 1.0, -0.4, 0.4, -0.55, 0, -0.15, 0.16]],      // 圣骑士：双手举锤蓄力下蹲→砸地
    [[-2.9, -0.4, 0, 0.35, 0.26, -0.15, 0.5, -0.05], [1.25, 0.3, 0, -0.3, -0.25, 0.2, 0, 0.04]],     // 雷电使：单手指天引雷→前指劈落
    [[-2.4, 0.6, 0.3, 0, 0.1, -0.6, 0.15, 0.03], [1.4, -0.5, 0.3, 0, -0.2, 0.55, 0, 0.05]],           // 毒术士：扭身蓄力→甩手抛毒瓶
    [[-0.9, -0.9, -0.9, 0.9, 0.15, -0.35, 0.1, 0.1], [0.9, 0.9, 0.9, -0.9, -0.35, 0.35, -0.05, 0.08]], // 影刃：双匕交叉蓄力→十字斩开
    [[-0.5, -0.5, -0.3, 0.3, 0.05, 0, 0.1, 0.14], [0.85, 0.85, -0.35, 0.35, -0.45, 0, -0.1, 0.18]],  // 工程师：抱炮台下蹲→前送部署
  ];
  const ap = Number.isFinite(atk) && atk >= 0 ? Math.min(1, atk) : -1;
  rig.atkW = (rig.atkW || 0) + ((ap >= 0 ? 1 : 0) - (rig.atkW || 0)) * Math.min(1, d * 14);   // 攻击权重低通：进/出攻击都平滑
  let strike = 0;
  if (ap >= 0 && rig.atkW > 0.01) {
    const eo = (u) => 1 - Math.pow(1 - u, 2.2), ei = (u) => u * u * (3 - 2 * u);
    const pose = POSES[rig.char] || POSES[0];
    // 相位曲线：0-0.3 蓄力到前摇姿态，0.3-0.56 爆发到释放姿态，0.56-1 后摇回位（过冲回弹）
    let A, B, u;
    if (ap < 0.3) { A = null; B = pose[0]; u = eo(ap / 0.3); }
    else if (ap < 0.56) { A = pose[0]; B = pose[1]; u = ei((ap - 0.3) / 0.26); }
    else { A = pose[1]; B = null; u = eo((ap - 0.56) / 0.44); }
    strike = ap >= 0.3 && ap < 0.62 ? Math.sin((ap - 0.3) / 0.32 * Math.PI) : 0;   // 命中窗口（披风扬起/发光峰值共用）
    const w = rig.atkW, mix = (cur, tgt) => cur * (1 - w) + tgt * w;
    const pv = (i, base) => { const a = A ? A[i] : base, b = B ? B[i] : base; return a + (b - a) * u; };
    p.armR.rotation.z = mix(p.armR.rotation.z, rig.restR + pv(0, 0));
    p.armL.rotation.z = mix(p.armL.rotation.z, rig.restL + pv(1, 0));
    p.armR.rotation.x = mix(p.armR.rotation.x, pv(2, 0));
    p.armL.rotation.x = mix(p.armL.rotation.x, pv(3, 0));
    p.torso.rotation.z = mix(p.torso.rotation.z, pv(4, -0.31 * run));
    p.torso.rotation.y = mix(p.torso.rotation.y, pv(5, 0));
    p.head.rotation.z = mix(p.head.rotation.z, pv(6, 0.19 * run));
    p.torso.position.y -= pv(7, 0) * w;   // 蓄力下沉/释放压低
    p.legR.rotation.z += 0.25 * strike * w; p.legL.rotation.z -= 0.35 * strike * w;   // 前腿蹬、后腿撑
  }
  // 冲刺姿态：身体极端前倾、双臂后摆、披风拉直（主动技能夸张版）
  const dp = Number.isFinite(dash) && dash >= 0 ? Math.min(1, dash) : -1;
  if (dp >= 0) {
    const dw = Math.sin(Math.min(1, dp) * Math.PI);   // 进出平滑
    p.torso.rotation.z += -0.55 * dw; p.torso.position.y -= 0.06 * dw;
    p.armR.rotation.z += 1.15 * dw; p.armL.rotation.z += 1.15 * dw;   // 双臂向后甩
    p.armR.rotation.x += -0.35 * dw; p.armL.rotation.x += 0.35 * dw;
    p.legL.rotation.z += 0.7 * dw; p.legR.rotation.z -= 0.9 * dw;   // 前腿伸后腿蹬
    p.head.rotation.z += 0.3 * dw;
    strike = Math.max(strike, dw);   // 披风配合扬起
  }
  // 披风/斗篷飘起：弹簧惯性（起跑滞后扬起、停下回落过冲、转向侧甩拖尾）+ 波浪摆动，纯组旋转零顶点成本
  if (p.cape) {
    const tv = Number.isFinite(turn) ? clamp(turn, -6, 6) : 0;
    if (!Number.isFinite(rig.capeZ)) { rig.capeZ = -0.05; rig.capeV = 0; rig.capeY = 0; rig.capeYV = 0; }
    const tgtZ = -(0.05 + run * 0.88 + strike * 0.38);   // 跑动大幅扬起近水平，停下垂落
    rig.capeV += ((tgtZ - rig.capeZ) * 26 - rig.capeV * 5.2) * d; rig.capeZ += rig.capeV * d;   // 弹簧：惯性滞后+回落过冲
    const tgtY = clamp(-tv * 0.22, -0.85, 0.85);   // 转向时披风向外侧甩
    rig.capeYV += ((tgtY - rig.capeY) * 18 - rig.capeYV * 4.6) * d; rig.capeY += rig.capeYV * d;
    p.cape.rotation.z = rig.capeZ + Math.sin(t * 4.6 + rig.seed) * 0.06 * (0.3 + run) + Math.sin(rig.ph * 2) * 0.11 * run;   // 波浪起伏随步频
    p.cape.rotation.x = Math.sin(rig.ph) * 0.17 * run + Math.sin(t * 2.6 + rig.seed) * 0.04 * (1 - run * 0.4);   // 左右翻卷
    p.cape.rotation.y = rig.capeY + Math.sin(t * 2.1 + rig.seed) * 0.07 * (0.3 + run);
    const stretch = 1 + run * 0.16 + Math.max(0, -rig.capeV) * 0.05;   // 扬起时披风拉长
    p.cape.scale.set(1, stretch, 1 + run * 0.1);
  }
  // 武器/核心发光脉动：呼吸波 + 命中瞬间冲高（color 乘子，顶点色不变）
  if (rig.glowMat) rig.glowMat.color.setScalar(Math.min(1.7, 0.86 + 0.26 * (0.5 + 0.5 * Math.sin(t * 3.4 + rig.seed)) + strike * 0.6));
  if (rig.orbit) { rig.orbit.rotation.y += d * (1.9 + run * 1.3 + strike * 7); rig.orbit.position.y = Math.sin(t * 2.3 + rig.seed) * 0.07; }   // 环绕碎片公转：跑动/命中加速（增量积分，速度变化不跳变）
}
function disposeRig(rig) { rig.root.traverse((o) => { if (o.geometry) o.geometry.dispose(); }); if (rig.glowMat) rig.glowMat.dispose(); }

function radialTex(stops) {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  for (const s of stops) gr.addColorStop(s[0], 'rgb(' + s[1] + ',' + s[1] + ',' + s[1] + ')');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
/* 地面光效统一克制上限：AURA_FILL = 填充 alpha 等效上限（中心大幅透明，看清地面/角色/敌人），AURA_EDGE = 边缘环 alpha 等效上限，WHITE_FX = 瞬时爆闪填充白光封顶 */
const AURA_FILL = 0.08, AURA_EDGE = 0.3, WHITE_FX = 0.24;   // 光环叠加上限再压：边缘环 ≤0.3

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
function done(m, n) { m.count = n; m.visible = n > 0; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }   // 空池不进 draw call

/* 职业下标钳制：服务器大厅允许 0-15、旧缓存也可能给非法值，CHARS 只有 8 个；
   非法 char 绝不能让 charRig / 名牌抛错中断整帧渲染（队友模型+名牌一起消失） */
export const clampChar = (c) => { const n = Math.floor(Number(c)); return Number.isFinite(n) ? Math.min(CHARS.length - 1, Math.max(0, n)) : 0; };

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
    char = clampChar(char != null ? char : P.char);
    P.char = char;   // 快照到达前也要能画出模型
    P.cards = {}; for (const e of m.c) P.cards[e[0]] = e[1];
    P.weapons = m.w.map((a) => ({ id: a[0], lv: a[1], evo: !!a[2], mods: { dmg: a[3], amount: a[4], area: a[5], dur: a[6], cd: a[7], speed: a[8], pierce: a[9] } }));
    const ev = evoNorm(m.e); P.evoTier = ev.tier; P.evoPath = ev.path; P.evoCounts = ev.counts;   // 进化形态（build 通道）
    P.st = computeStats(CHARS[char], P.cards, P.weapons, m.e); P.stChar = char; P.hasBuild = true; P.ver = m.v;
    if (name) P.name = name;
  }
  apply(F, snap) {
    this.frame = F; this.lag = 0;
    const ft = F.ms / 1000, fin = (v, d) => (Number.isFinite(v) ? v : d);   // 帧时间作宽限时钟；元组消毒：非有限数保留旧值，防 NaN 毒化模型矩阵
    for (const f of F.F) if (this.fx.length < 220) this.fx.push(f);
    const a = F.P, seen = this.seen; seen.clear();
    for (let i = 0; i < F.nP; i++) {
      const n = i * 10, id = a[n];
      let P = this.players.get(id);
      if (!P) { P = { id, x: a[n + 1], z: a[n + 2], ang: 0, hp: 1, maxHp: 1, shield: 0, flags: 1, speed: 6, weapons: [], cards: {}, st: null, hasBuild: false, name: this.names.get(id) || '' }; this.players.set(id, P); }
      const firstPos = P.tx === undefined;   // setBuild 先建的玩家 x/z 是占位 (0,0)，第一份真实位置直接吸附
      P.tx = fin(a[n + 1], P.tx != null ? P.tx : P.x); P.tz = fin(a[n + 2], P.tz != null ? P.tz : P.z);
      P.hp = fin(a[n + 3], P.hp); P.maxHp = fin(a[n + 4], P.maxHp) || 1; P.shield = fin(a[n + 5], P.shield);
      P.flags = fin(a[n + 6], P.flags) | 0; P.ang = fin(a[n + 7], P.ang || 0); P.speed = fin(a[n + 8], P.speed || 6); P.char = clampChar(a[n + 9]);
      P.evoTier = (P.flags >> 22) & 3; P.evoPath = (((P.flags >> 7) & 1) | (((P.flags >> 15) & 1) << 1)) - 1;   // 进化形态随 flags 同步（快照/小包/主机帧统一）
      P.seenT = ft;
      if (P.hasBuild && P.stChar !== P.char) { P.st = computeStats(CHARS[P.char], P.cards, P.weapons, [P.evoTier || 0, P.evoPath == null ? -1 : P.evoPath, ...(P.evoCounts || [0, 0, 0])]); P.stChar = P.char; }
      if (snap || firstPos || !(P.x === P.x) || !(P.z === P.z)) { P.x = P.tx; P.z = P.tz; }
      seen.add(id);
    }
    for (const [id, P] of this.players) if (!seen.has(id) && ft - (P.seenT != null ? P.seenT : ft) > 3) this.players.delete(id);   // 删除宽限 3 秒：快照临时缺席（丢包/瘦身/通道切换）不删模型，防客人端房主忽隐
    seen.clear();   // 玩家段与敌人段共用 seen 必须清：否则敌人 id 与玩家 id 撞上时敌人永不删除
    const e = F.E;
    for (let i = 0; i < F.nE; i++) {
      const n = i * 6, id = e[n];
      let E = this.enemies.get(id);
      if (!E) { E = { id, type: e[n + 1], x: e[n + 2], z: e[n + 3], age: 0, s: 0, flash: 0, hit: 0, mv: 0, walk: 0, ang: 0, hp: e[n + 4] }; this.enemies.set(id, E); }
      else if (e[n + 4] < E.hp) { E.flash = 0.11; E.hit = 0.22; }   // 受击闪白+后仰（打击感）   // 掉血 → 受击闪白 + 后仰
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
    if (!Number.isFinite(dt) || dt < 0) dt = 0;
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
      if (P.tx == null || !Number.isFinite(P.tx) || !Number.isFinite(P.tz)) continue;   // 还没收到真实位置：占位不参与平滑
      if (!Number.isFinite(P.x) || !Number.isFinite(P.z)) { P.x = P.tx; P.z = P.tz; }   // NaN 位置直接吸附回真实点，不传播
      else if (!this.remote) { P.x = P.tx; P.z = P.tz; }
      else { P.x += (P.tx - P.x) * k; P.z += (P.tz - P.z) * k; }
    }
  }
}

/* ------------------------------------------------------------------ 渲染器 */
export class Renderer {
  constructor(canvas, layer) {
    this.canvas = canvas; this.layer = layer;
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', alpha: false, stencil: false });
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.22;   // 高饱和+暗压亮提（明亮草原底色保留）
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
    this.modelHeal = { total: 0, byReason: {}, last: '' };   // 模型自愈计数（reset 不清零，长测/真机可查 R.modelHeal）
    this.perfOpts = { cull: true, dynRes: true, loadScale: true };   // 性能开关（bench A/B 对照用，默认全开）
    this.loadK = 1; this.shadowDegraded = false; this.perfInfo = { fps: 0, calls: 0, tris: 0, enemies: 0, dpr: 1, autoScale: 1, loadK: 1 };
    this.pv = []; this.plist = [];
    this.segs = []; this.rings = []; this.flashes = []; this.segPool = []; this.ringPool = []; this.flashPool = []; this.hitstop = 0; this.stopT = -9; this.hitFxT = -9;
    this.arcs = []; this.arcPool = []; this.arcT = -9; this.groundFx = []; this.groundPool = []; this.hitFxN = 0;   // 打击特效：月牙弧光池 + 地面纹路展开池
    this.pts = Array.from({ length: 600 }, () => ({ life: 0, max: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, g: 0, s: 0.1, r: 1, gr: 1, b: 1 }));
    this.pi = 0; this.pcap = 600;
    this.nums = []; this.ni = 0;
    for (let i = 0; i < 44; i++) { const el = document.createElement('div'); el.className = 'dn'; layer.appendChild(el); this.nums.push(el); }
    this.rxFloat = {};      // 反应飘字合并：每类最多一个「超导破防×N」
    this.dmgFloat = new Map();   // 伤害数字合并：同区域短时累加；同屏上限见 fx k=0
    this.buildLights(); this.buildArena(); this.buildDecor(); this.buildSky(); this.buildEnemies(); this.buildFx(); this.applyShadows();
    this.players = new Map(); this.show = null; this.showcase = -1;
    this.resize();
    if (typeof window !== 'undefined') {   // 测试 / 截图强制画质入口
      window.__setQuality = (name) => { const t = QUALITY[name] || QUALITY_ALIAS[name]; if (t) this.setQuality(t.name); return this.q.tier; };
      window.__quality = () => ({ tier: this.q.tier, label: QUALITY[this.q.tier].label, dpr: this.renderer.getPixelRatio(), shadows: !!this.q.shadows, particles: this.q.particles, autoScale: this.autoScale });
    }
  }

  buildLights() {
    this.scene.add(new THREE.HemisphereLight(0x8fd0ff, 0x4a8a34, 1.25));   // 半球光压暗部（地面色加深）
    const d = this.dir = new THREE.DirectionalLight(0xfff0cc, 2.75);        // 方向光提亮部，拉对比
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
  applyShadows() {   // 精美档：真实方向光阴影；均衡 / 流畅 / 负载降级：半球光 + 假阴影贴片
    const on = !!this.q.shadows && !this.shadowDegraded, d = this.dir;
    this.renderer.shadowMap.enabled = !!this.q.shadows; d.castShadow = on;   // 只开关 castShadow，不重编译材质
    const sm = this.q.tier === 'ultra' ? 2048 : 1024;
    if (sm !== this.shadowMapSize) {   // 换档时改阴影贴图分辨率
      this.shadowMapSize = sm; d.shadow.mapSize.set(sm, sm);
      if (d.shadow.map) { d.shadow.map.dispose(); d.shadow.map = null; }
    }
    if (this.dshade) this.dshade.visible = !on;
    if (this.shadow) this.shadow.visible = !on;   // 角色假阴影同样只在非真实阴影档显示
  }

  buildSky() {   // 白云：16 团合并为 1 个 mesh（省 15 draw call），整组缓漂
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, fog: false });
    let seed = 31; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const all = [];
    for (let i = 0; i < 16; i++) {
      const n = 4 + Math.floor(rnd() * 4), sc = 5 + rnd() * 6, a = rnd() * TAU, rad = 70 + rnd() * 150;
      const cx = Math.cos(a) * rad, cy = 34 + rnd() * 40, cz = Math.sin(a) * rad;
      for (let k = 0; k < n; k++) all.push(part(ico(1, 1), k % 3 === 2 ? 0xe4f1ff : 0xffffff, cx + (k - n / 2) * sc * 0.55, cy + (rnd() - 0.3) * sc * 0.3, cz + (rnd() - 0.5) * sc * 0.6, 0, 0, 0, sc * (0.6 + rnd() * 0.5), sc * (0.4 + rnd() * 0.25), sc * (0.6 + rnd() * 0.4)));
    }
    this.cloudMesh = new THREE.Mesh(merge(all), mat);
    this.cloudMesh.frustumCulled = false;
    this.scene.add(this.cloudMesh);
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
    done(bushes, nB); this.decorLod = [[bushes, nB]];

    // —— 发光水晶：自发光材质 + 地面光晕（场内只有矮晶簇，不挡路）——
    const oct = (r) => new THREE.OctahedronGeometry(r);
    const cryG = merge([
      part(oct(0.5), 0xffffff, 0, 0.75, 0, 0, 0, 0, 0.62, 1.7, 0.62), part(oct(0.4), 0xd8f6ff, 0.4, 0.42, 0.12, 0, 0, -0.55, 0.6, 1.5, 0.6),
      part(oct(0.34), 0xc8ecff, -0.36, 0.36, -0.14, 0.25, 0, 0.6, 0.6, 1.4, 0.6), part(oct(0.26), 0xe8fbff, -0.06, 0.26, 0.38, -0.5, 0, 0.1, 0.6, 1.3, 0.6),
    ]);
    const CRY = [0x5cf2ff, 0xff7ad9, 0xb48cff, 0xffe14a, 0x7dff9a];
    const crystals = mk(cryG, 120, true, glow, true, false);
    const halo = inst(new THREE.CircleGeometry(1, 16).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, map: radialTex([[0, 46], [0.42, 24], [1, 0]]), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false }), 120, this.scene, true);   // 水晶地面光晕：中心 70→46（场景光斑减淡）
    halo.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    let nC = 0;
    const crystal = (x, z, s) => {
      const hex = pick(CRY);
      put(crystals, nC, x, 0, z, rnd() * TAU, s, s * (0.85 + rnd() * 0.45), s); tint(crystals, nC, hex, 1.15);
      put(halo, nC, x, 0.045, z, 0, s * 1.6, 1, s * 1.6); tint(halo, nC, hex, 0.22); nC++;   // 场景光斑减淡：半径 1.9→1.6、乘子 0.34→0.22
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
    done(tufts, nG); this.decorLod = this.decorLod || []; this.decorLod.push([tufts, nG]);
    const fl = (x, z, h) => [part(new THREE.CylinderGeometry(0.03, 0.03, h, 3, 1, true), 0x3a9a2e, x, h / 2, z), part(new THREE.OctahedronGeometry(0.16), 0xffffff, x, h + 0.04, z, 0, 0, 0, 1, 0.5, 1), part(new THREE.OctahedronGeometry(0.075), 0xffe14a, x, h + 0.1, z)];
    const flowerG = merge([...fl(0, 0, 0.42), ...fl(0.3, 0.12, 0.34), ...fl(-0.26, 0.2, 0.38), ...fl(0.08, -0.3, 0.3)]);
    const PETAL = [0xff5a6e, 0xff9ecb, 0xffe14a, 0xffffff, 0xb48cff, 0xff9d4d, 0x6fc8ff];
    const flowers = mk(flowerG, 680, true, null, false, true);
    let nF = 0;
    const flower = (x, z, k) => { const s = (0.85 + rnd() * 0.6) * k; put(flowers, nF, x, 0, z, rnd() * TAU, s, s * (0.85 + rnd() * 0.5), s); tint(flowers, nF++, pick(PETAL), 1); };
    inside(540, 0.15, (x, z) => flower(x, z, 1));
    outside(120, (x, z) => flower(x, z, 1.3));
    done(flowers, nF); this.decorLod.push([flowers, nF]);
    const pebG = merge([part(icoF(0.3, 0), 0xc9d0dc, 0, 0.12, 0, 0, 0, 0, 1, 0.5, 0.8), part(icoF(0.2, 0), 0xaab3c2, 0.34, 0.07, 0.14, 0, 0, 0, 1, 0.5, 0.8), part(icoF(0.15, 0), 0xd8dee8, -0.26, 0.05, 0.2)]);
    const pebbles = mk(pebG, 340, false, null, false, true);
    let nPb = 0;
    const peb = (x, z, k) => { const s = (0.7 + rnd() * 0.9) * k; put(pebbles, nPb++, x, 0, z, rnd() * TAU, s); };
    inside(260, 0.1, (x, z) => peb(x, z, 1));
    outside(60, (x, z) => peb(x, z, 1.5));
    done(pebbles, nPb); this.decorLod.push([pebbles, nPb]);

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
    const mat = rimify(new THREE.MeshLambertMaterial({ vertexColors: true }), 0xbfe0ff, 0.32);   // 敌人淡边缘光：密集时轮廓不糊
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
    this.disc = inst(disc, add.clone(), 96, this.scene, true); this.disc.material.map = radialTex([[0, 52], [0.35, 34], [0.7, 13], [1, 0]]);   // 填充贴图：透明中心（中心 70→52），叠加不糊屏、轮廓清晰
    this.ring = inst(disc, add.clone(), 96, this.scene, true); this.ring.material.map = radialTex([[0, 0], [0.72, 0], [0.8, 28], [0.845, 118], [0.885, 34], [0.94, 0], [1, 0]]);   // 边缘环贴图：透明中心+窄边缘环（大半径不糊成粗光带）
    this.seg = inst(box(1, 1, 1), add, 360, this.scene, true);
    { // 粒子：Points 批量绘制（1 draw call、软圆贴图假辉光、逐粒子尺寸），替代实例化方块，顶点成本大降
      const pg = new THREE.BufferGeometry();
      this.pPos = new Float32Array(600 * 3); this.pCol = new Float32Array(600 * 3); this.pSize = new Float32Array(600);
      pg.setAttribute('position', new THREE.BufferAttribute(this.pPos, 3).setUsage(THREE.DynamicDrawUsage));
      pg.setAttribute('color', new THREE.BufferAttribute(this.pCol, 3).setUsage(THREE.DynamicDrawUsage));
      pg.setAttribute('aSize', new THREE.BufferAttribute(this.pSize, 1).setUsage(THREE.DynamicDrawUsage));
      pg.setDrawRange(0, 0);
      this.parMat = new THREE.ShaderMaterial({
        uniforms: { uScale: { value: 900 }, uMap: { value: radialTex([[0, 255], [0.35, 170], [0.7, 52], [1, 0]]) } },
        vertexShader: 'attribute float aSize; varying vec3 vC; uniform float uScale;' +
          'void main(){ vC = color; vec4 mv = modelViewMatrix * vec4(position, 1.0);' +
          'gl_PointSize = clamp(aSize * uScale / max(1.0, -mv.z), 1.0, 64.0); gl_Position = projectionMatrix * mv; }',
        fragmentShader: 'varying vec3 vC; uniform sampler2D uMap;' +
          'void main(){ vec4 tx = texture2D(uMap, gl_PointCoord); gl_FragColor = vec4(vC * tx.rgb, 1.0); }',
        blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, vertexColors: true, fog: false,
      });
      this.par = new THREE.Points(pg, this.parMat); this.par.frustumCulled = false; this.par.visible = false; this.scene.add(this.par);
    }
    { // 拖尾条带网格：预分配三角形缓冲，additive 顶点色衰减（黑=透明），1 draw call 画全部拖尾
      const rg2 = new THREE.BufferGeometry();
      this.ribPos = new Float32Array(512 * 6 * 3); this.ribCol = new Float32Array(512 * 6 * 3);
      rg2.setAttribute('position', new THREE.BufferAttribute(this.ribPos, 3).setUsage(THREE.DynamicDrawUsage));
      rg2.setAttribute('color', new THREE.BufferAttribute(this.ribCol, 3).setUsage(THREE.DynamicDrawUsage));
      rg2.setDrawRange(0, 0);
      this.ribbon = new THREE.Mesh(rg2, new THREE.MeshBasicMaterial({ vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false }));
      this.ribbon.frustumCulled = false; this.ribbon.visible = false; this.scene.add(this.ribbon);
      this.ribbons = []; this.ribPool = [];
    }
    { // 元素光圈贴图：双层光滑光环+四向菱晶（去刻度去内三角，不再像蜘蛛网/魔法阵）
      const c = document.createElement('canvas'); c.width = c.height = 128;
      const g2 = c.getContext('2d'); g2.lineCap = 'round';
      for (const [r, w, a] of [[54, 9, 0.22], [54, 4.5, 0.95], [43, 2.2, 0.55]]) {
        g2.beginPath(); g2.strokeStyle = 'rgba(255,255,255,' + a + ')'; g2.lineWidth = w; g2.arc(64, 64, r, 0, TAU); g2.stroke();
      }
      for (let i = 0; i < 4; i++) { const a = i / 4 * TAU + Math.PI / 4;
        g2.save(); g2.translate(64 + Math.cos(a) * 54, 64 + Math.sin(a) * 54); g2.rotate(a + Math.PI / 4);
        g2.fillStyle = 'rgba(255,255,255,0.95)'; g2.beginPath(); g2.moveTo(0, -7); g2.lineTo(4, 0); g2.lineTo(0, 7); g2.lineTo(-4, 0); g2.closePath(); g2.fill(); g2.restore(); }
      const tex = new THREE.CanvasTexture(c);
      this.rune = inst(new THREE.CircleGeometry(1, 36).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, map: tex, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false }), 28, this.scene, true);
      this.nrune = 0;
    }
    { // 2.5D 贴图精灵特效（程哥定方向）：公告板面片朝镜头，canvas 绘制贴图（刀光月牙/爆点星芒/冲击环/火焰），缩放+旋转+淡出播动效，实例化各 1 draw call
      const mkTex = (draw) => { const c = document.createElement('canvas'); c.width = c.height = 256; draw(c.getContext('2d')); const t = new THREE.CanvasTexture(c); t.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy()); return t; };   // 各向异性过滤：斜面贴图边缘不糊
      const slashTex = mkTex((g) => {   // 月牙刀光精修：分段渐变弧（弧顶最亮、两端尖细淡出）+ 多层描边 + 刃口高光 + 碎片火花
        g.translate(128, 128); g.lineCap = 'round';
        const arcSeg = (r, w, aMax) => {   // 沿弧分 24 段，alpha/线宽按 cos 渐变
          for (let i = 0; i < 24; i++) {
            const a0 = -1.3 + (i / 24) * 2.6, a1 = -1.3 + ((i + 1.15) / 24) * 2.6, k = Math.cos((a0 + a1) / 2 / 1.3 * Math.PI / 2);
            g.beginPath(); g.strokeStyle = 'rgba(255,255,255,' + (aMax * Math.pow(Math.max(0, k), 1.4)).toFixed(3) + ')';
            g.lineWidth = Math.max(1, w * (0.25 + 0.75 * k)); g.arc(0, 0, r, a0, a1); g.stroke();
          }
        };
        arcSeg(92, 72, 0.14); arcSeg(92, 44, 0.32); arcSeg(92, 22, 0.72); arcSeg(92, 9, 1);   // 外晕→中层→白芯四层描边
        arcSeg(112, 3.5, 0.85); arcSeg(74, 2.5, 0.5);   // 外刃口高光线 + 内侧细描边
        arcSeg(58, 10, 0.16);   // 内侧残影弧（第二道刀光的影子）
        const gr = g.createRadialGradient(92, 0, 4, 92, 0, 74);
        gr.addColorStop(0, 'rgba(255,255,255,0.95)'); gr.addColorStop(0.45, 'rgba(255,255,255,0.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = gr; g.beginPath(); g.arc(92, 0, 74, 0, TAU); g.fill();   // 弧顶辉光核
        for (let i = 0; i < 16; i++) {   // 碎片火花：沿弧外侧确定性散布的菱形小片
          const a = -1.25 + (i / 15) * 2.5, rr = 104 + Math.sin(i * 12.9898) * 18, sz = 2.2 + Math.abs(Math.sin(i * 7.3)) * 3.4;
          g.save(); g.translate(Math.cos(a) * rr, Math.sin(a) * rr); g.rotate(a + 0.8);
          g.fillStyle = 'rgba(255,255,255,' + (0.35 + Math.abs(Math.sin(i * 3.1)) * 0.5).toFixed(2) + ')';
          g.beginPath(); g.moveTo(0, -sz); g.lineTo(sz * 0.4, 0); g.lineTo(0, sz); g.lineTo(-sz * 0.4, 0); g.closePath(); g.fill(); g.restore();
        }
      });
      const burstTex = mkTex((g) => {   // 爆点星芒精修：主芒+副芒双层错角、芒身渐变描边、十字闪光、白核、环绕碎片
        g.translate(128, 128);
        const spike = (a, L, w, aMax) => {
          g.save(); g.rotate(a);
          const gr = g.createLinearGradient(0, 0, L, 0);
          gr.addColorStop(0, 'rgba(255,255,255,' + aMax + ')'); gr.addColorStop(0.45, 'rgba(255,255,255,' + aMax * 0.55 + ')'); gr.addColorStop(1, 'rgba(255,255,255,0)');
          g.fillStyle = gr; g.beginPath(); g.moveTo(0, -w); g.quadraticCurveTo(L * 0.42, -w * 0.32, L, 0); g.quadraticCurveTo(L * 0.42, w * 0.32, 0, w); g.closePath(); g.fill();
          g.strokeStyle = 'rgba(255,255,255,' + aMax * 0.5 + ')'; g.lineWidth = 1.6;   // 芒身描边光晕
          g.beginPath(); g.moveTo(0, -w); g.quadraticCurveTo(L * 0.42, -w * 0.32, L, 0); g.stroke(); g.restore();
        };
        for (let i = 0; i < 8; i++) spike(i / 8 * TAU + 0.39, i % 2 ? 84 : 124, i % 2 ? 9 : 16, 1);   // 主芒长短交替
        for (let i = 0; i < 8; i++) spike(i / 8 * TAU + 0.39 + Math.PI / 8, 58, 6, 0.55);   // 副芒错角填充
        for (const a of [0.39, 0.39 + Math.PI / 2]) {   // 十字闪光长线（打击瞬间光芒）
          g.save(); g.rotate(a); const gr = g.createLinearGradient(-126, 0, 126, 0);
          gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.95)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
          g.fillStyle = gr; g.fillRect(-126, -2.2, 252, 4.4); g.restore();
        }
        const gr2 = g.createRadialGradient(0, 0, 2, 0, 0, 54);
        gr2.addColorStop(0, 'rgba(255,255,255,1)'); gr2.addColorStop(0.35, 'rgba(255,255,255,0.62)'); gr2.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = gr2; g.beginPath(); g.arc(0, 0, 54, 0, TAU); g.fill();
        g.fillStyle = 'rgba(255,255,255,1)'; g.beginPath(); g.arc(0, 0, 11, 0, TAU); g.fill();   // 纯白核
        for (let i = 0; i < 12; i++) {   // 环绕碎片点
          const a = i / 12 * TAU + Math.sin(i * 5.7) * 0.2, rr = 66 + Math.abs(Math.sin(i * 9.1)) * 42, sz = 2 + Math.abs(Math.sin(i * 4.3)) * 3;
          g.save(); g.translate(Math.cos(a) * rr, Math.sin(a) * rr); g.rotate(a);
          g.fillStyle = 'rgba(255,255,255,' + (0.4 + Math.abs(Math.sin(i * 2.9)) * 0.45).toFixed(2) + ')';
          g.beginPath(); g.moveTo(0, -sz); g.lineTo(sz * 0.45, 0); g.lineTo(0, sz); g.lineTo(-sz * 0.45, 0); g.closePath(); g.fill(); g.restore();
        }
      });
      const ringTex = mkTex((g) => {   // 冲击波环精修：主环多层+内细环+符文断口段+长短刻度+四向菱晶
        g.translate(128, 128); g.lineCap = 'round';
        for (const [r, w, a] of [[104, 38, 0.16], [104, 20, 0.5], [104, 8, 1], [86, 3.5, 0.6], [120, 3, 0.45]]) {
          g.beginPath(); g.strokeStyle = 'rgba(255,255,255,' + a + ')'; g.lineWidth = w; g.arc(0, 0, r, 0, TAU); g.stroke();
        }
        for (let i = 0; i < 4; i++) {   // 四道粗亮弧段（少而粗，旋转流动，不再密刻度）
          const a0 = i / 4 * TAU + 0.18;
          g.beginPath(); g.strokeStyle = 'rgba(255,255,255,0.4)'; g.lineWidth = 14; g.arc(0, 0, 74, a0, a0 + 0.85); g.stroke();
          g.beginPath(); g.strokeStyle = 'rgba(255,255,255,0.95)'; g.lineWidth = 7; g.arc(0, 0, 74, a0, a0 + 0.85); g.stroke();
        }
        for (let i = 0; i < 4; i++) {   // 四向菱晶标记
          const a = i / 4 * TAU + Math.PI / 4;
          g.save(); g.translate(Math.cos(a) * 104, Math.sin(a) * 104); g.rotate(a + Math.PI / 4);
          g.fillStyle = 'rgba(255,255,255,0.95)'; g.beginPath(); g.moveTo(0, -9); g.lineTo(5, 0); g.lineTo(0, 9); g.lineTo(-5, 0); g.closePath(); g.fill(); g.restore();
        }
      });
      const flameTex = mkTex((g) => {   // 火焰爆团精修：五舌分叉外焰+内芯+白心+底部余烬点
        g.translate(128, 140);
        const tongue = (rot, sc, a) => {
          g.save(); g.rotate(rot); g.scale(sc, sc);
          const gr = g.createRadialGradient(0, 14, 6, 0, -24, 108);
          gr.addColorStop(0, 'rgba(255,255,255,' + a + ')'); gr.addColorStop(0.55, 'rgba(255,255,255,' + a * 0.55 + ')'); gr.addColorStop(1, 'rgba(255,255,255,0)');
          g.fillStyle = gr; g.beginPath();
          g.moveTo(0, -120); g.bezierCurveTo(36, -60, 60, -20, 52, 32); g.bezierCurveTo(44, 76, 22, 96, 0, 96);
          g.bezierCurveTo(-22, 96, -44, 76, -52, 32); g.bezierCurveTo(-60, -20, -36, -60, 0, -120); g.fill(); g.restore();
        };
        tongue(-0.42, 0.82, 0.3); tongue(0.42, 0.82, 0.3); tongue(-0.2, 1.02, 0.42); tongue(0.2, 1.02, 0.42); tongue(0, 1.18, 0.5);   // 外焰五舌
        tongue(0, 0.72, 0.85); tongue(-0.14, 0.5, 0.95); tongue(0.12, 0.42, 1);   // 内芯三层收亮
        const gr = g.createRadialGradient(0, 34, 2, 0, 34, 40);
        gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = gr; g.beginPath(); g.arc(0, 34, 40, 0, TAU); g.fill();   // 焰心白核
        for (let i = 0; i < 14; i++) {   // 余烬点：底部与舌尖散布
          const a = Math.sin(i * 12.3) * 1.2, rr = 34 + Math.abs(Math.sin(i * 6.7)) * 62;
          g.fillStyle = 'rgba(255,255,255,' + (0.35 + Math.abs(Math.sin(i * 3.7)) * 0.55).toFixed(2) + ')';
          g.beginPath(); g.arc(Math.sin(a) * rr * 0.8, 52 - Math.abs(Math.cos(a)) * rr, 1.6 + Math.abs(Math.sin(i * 8.9)) * 2.6, 0, TAU); g.fill();
        }
      });
      const plane = new THREE.PlaneGeometry(2, 2);
      const smat = (tex) => new THREE.MeshBasicMaterial({ map: tex, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false });
      this.sprSlash = inst(plane, smat(slashTex), 72, this.scene, true); this.sprSlash.renderOrder = 8;
      this.sprBurst = inst(plane, smat(burstTex), 64, this.scene, true); this.sprBurst.renderOrder = 8;
      this.sprRing = inst(plane, smat(ringTex), 48, this.scene, true); this.sprRing.renderOrder = 7;
      this.sprFlame = inst(plane, smat(flameTex), 48, this.scene, true); this.sprFlame.renderOrder = 8;
      // 序列帧图集 4x2：大招爆裂（光刃展开→碎片崩解→冲击环→余烬），canvas 逐帧绘制，shader 按实例帧号取图
      const atlas = document.createElement('canvas'); atlas.width = 1024; atlas.height = 512;
      { const g = atlas.getContext('2d');
        for (let f = 0; f < 8; f++) {
          const cx = (f % 4) * 256 + 128, cy = Math.floor(f / 4) * 256 + 128, u = f / 7;
          g.save(); g.translate(cx, cy);
          const glow = g.createRadialGradient(0, 0, 4, 0, 0, 60 + u * 70);
          glow.addColorStop(0, 'rgba(255,255,255,' + (0.95 - u * 0.55) + ')'); glow.addColorStop(0.5, 'rgba(255,255,255,' + (0.4 - u * 0.22) + ')'); glow.addColorStop(1, 'rgba(255,255,255,0)');
          g.fillStyle = glow; g.beginPath(); g.arc(0, 0, 60 + u * 70, 0, TAU); g.fill();
          if (f < 3) {   // 出手帧十字闪光（前 3 帧最亮，随后消失）
            g.save(); g.rotate(f * 0.5); const fg = g.createLinearGradient(-118, 0, 118, 0);
            fg.addColorStop(0, 'rgba(255,255,255,0)'); fg.addColorStop(0.5, 'rgba(255,255,255,' + (0.95 - f * 0.3) + ')'); fg.addColorStop(1, 'rgba(255,255,255,0)');
            g.fillStyle = fg; g.fillRect(-118, -2.4, 236, 4.8); g.rotate(Math.PI / 2); g.fillRect(-88, -1.8, 176, 3.6); g.restore();
          }
          // 能量放射刃：7 道粗楔形光刃向外展开（少而粗，无细枝，不像蜘蛛网），帧越后越长越淡
          for (let i = 0; i < 7; i++) {
            const a = i / 7 * TAU + f * 0.14, len = 52 + u * 62, wid = 13 - u * 5;
            g.save(); g.rotate(a);
            const lg = g.createLinearGradient(10, 0, len, 0);
            lg.addColorStop(0, 'rgba(255,255,255,' + (0.95 - u * 0.5) + ')'); lg.addColorStop(0.6, 'rgba(255,255,255,' + (0.55 - u * 0.3) + ')'); lg.addColorStop(1, 'rgba(255,255,255,0)');
            g.fillStyle = lg; g.beginPath();
            g.moveTo(8, -wid * 0.32); g.lineTo(len * 0.62, -wid); g.lineTo(len, 0); g.lineTo(len * 0.62, wid); g.lineTo(8, wid * 0.32); g.closePath(); g.fill();
            g.fillStyle = 'rgba(255,255,255,' + (0.9 - u * 0.45) + ')'; g.beginPath();
            g.moveTo(10, -wid * 0.14); g.lineTo(len * 0.8, 0); g.lineTo(10, wid * 0.14); g.closePath(); g.fill();
            g.restore();
          }
          // 碎片崩解：菱形碎片向外飞散旋转（填充+高光描边+拖尾短线）
          for (let i = 0; i < 16; i++) {
            const a = i / 16 * TAU + f * 0.3, d = 22 + u * (72 + (i % 4) * 17), sz = (9 - u * 4) * (0.7 + (i % 3) * 0.3);
            const px = Math.cos(a) * d, py = Math.sin(a) * d;
            g.strokeStyle = 'rgba(255,255,255,' + (0.4 - u * 0.22) + ')'; g.lineWidth = 2;   // 碎片拖尾
            g.beginPath(); g.moveTo(px - Math.cos(a) * sz * 2.4, py - Math.sin(a) * sz * 2.4); g.lineTo(px, py); g.stroke();
            g.save(); g.translate(px, py); g.rotate(a + f * 0.7);
            g.fillStyle = 'rgba(255,255,255,' + (0.95 - u * 0.6) + ')';
            g.beginPath(); g.moveTo(0, -sz); g.lineTo(sz * 0.45, 0); g.lineTo(0, sz); g.lineTo(-sz * 0.45, 0); g.closePath(); g.fill();
            g.strokeStyle = 'rgba(255,255,255,0.9)'; g.lineWidth = 1.4; g.stroke(); g.restore();
          }
          // 冲击环：双环外扩 + 刻度（随帧旋转错位）
          for (const [rr, w, al] of [[30 + u * 88, 9 - u * 5, 0.85 - u * 0.5], [18 + u * 58, 5, 0.6 - u * 0.35]]) {
            g.beginPath(); g.strokeStyle = 'rgba(255,255,255,' + Math.max(0, al) + ')'; g.lineWidth = Math.max(1, w); g.arc(0, 0, rr, 0, TAU); g.stroke();
          }
                    if (f >= 4) for (let i = 0; i < 18; i++) {   // 余烬帧飘点：后期帧升起的小火点
            const a = i / 18 * TAU + Math.sin(i * 7.7 + f) * 0.3, rr = 26 + ((i * 37 + f * 23) % 78);
            g.fillStyle = 'rgba(255,255,255,' + (0.3 + Math.abs(Math.sin(i * 4.1 + f)) * 0.5 * (1 - u * 0.5)).toFixed(2) + ')';
            g.beginPath(); g.arc(Math.cos(a) * rr, Math.sin(a) * rr - (f - 4) * 7, 1.5 + Math.abs(Math.sin(i * 9.3)) * 2.4, 0, TAU); g.fill();
          }
          g.restore();
        } }
      const atlasTex = new THREE.CanvasTexture(atlas);
      // 序列帧实例化 shader：公告板 + 每实例帧号/尺寸/旋转/颜色，1 draw call
      const FB = 48;
      const fbGeo = new THREE.InstancedBufferGeometry();
      fbGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1,-1,0, 1,-1,0, -1,1,0, 1,1,0]), 3));
      fbGeo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0,0, 1,0, 0,1, 1,1]), 2));
      fbGeo.setIndex([0,1,2, 2,1,3]);
      this.fbPos = new Float32Array(FB * 3); this.fbDat = new Float32Array(FB * 4); this.fbCol = new Float32Array(FB * 3);
      fbGeo.setAttribute('iPos', new THREE.InstancedBufferAttribute(this.fbPos, 3).setUsage(THREE.DynamicDrawUsage));
      fbGeo.setAttribute('iDat', new THREE.InstancedBufferAttribute(this.fbDat, 4).setUsage(THREE.DynamicDrawUsage));   // size, roll, frame, fade
      fbGeo.setAttribute('iCol', new THREE.InstancedBufferAttribute(this.fbCol, 3).setUsage(THREE.DynamicDrawUsage));
      fbGeo.instanceCount = 0;
      this.fbMesh = new THREE.Mesh(fbGeo, new THREE.ShaderMaterial({
        uniforms: { uMap: { value: atlasTex } },
        vertexShader: 'attribute vec3 iPos; attribute vec4 iDat; attribute vec3 iCol; varying vec2 vUv; varying vec3 vC; varying float vF;' +
          'void main(){ float fr = iDat.z; vUv = uv * vec2(0.25, 0.5) + vec2(mod(fr, 4.0) * 0.25, 0.5 - floor(fr / 4.0) * 0.5); vC = iCol; vF = iDat.w;' +
          'float cs = cos(iDat.y), sn = sin(iDat.y); vec2 p = position.xy * iDat.x; p = vec2(p.x * cs - p.y * sn, p.x * sn + p.y * cs);' +
          'vec4 mv = viewMatrix * vec4(iPos, 1.0); mv.xy += p; gl_Position = projectionMatrix * mv; }',
        fragmentShader: 'uniform sampler2D uMap; varying vec2 vUv; varying vec3 vC; varying float vF;' +
          'void main(){ vec4 tx = texture2D(uMap, vUv); gl_FragColor = vec4(vC * tx.rgb * vF, 1.0); }',
        blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false,
      }));
      this.fbMesh.frustumCulled = false; this.fbMesh.renderOrder = 9; this.fbMesh.visible = false; this.scene.add(this.fbMesh);
      this.ults = []; this.ultPool = [];
      // 地面能量放射贴图：6 道粗楔形光刃+单层光圈+中心辉光（替代蜘蛛网式细裂纹）
      const crackTex = mkTex((g) => {
        g.translate(128, 128); g.lineCap = 'round';
        g.beginPath(); g.strokeStyle = 'rgba(255,255,255,0.35)'; g.lineWidth = 16; g.arc(0, 0, 104, 0, TAU); g.stroke();
        g.beginPath(); g.strokeStyle = 'rgba(255,255,255,0.95)'; g.lineWidth = 6; g.arc(0, 0, 104, 0, TAU); g.stroke();
        for (let i = 0; i < 6; i++) {
          const a = i / 6 * TAU + 0.3, len = 98 + (i % 2) * 14, wid = 17 - (i % 3) * 3;
          g.save(); g.rotate(a);
          const lg = g.createLinearGradient(12, 0, len, 0);
          lg.addColorStop(0, 'rgba(255,255,255,0.95)'); lg.addColorStop(0.55, 'rgba(255,255,255,0.6)'); lg.addColorStop(1, 'rgba(255,255,255,0)');
          g.fillStyle = lg; g.beginPath();
          g.moveTo(10, -wid * 0.3); g.lineTo(len * 0.6, -wid); g.lineTo(len, 0); g.lineTo(len * 0.6, wid); g.lineTo(10, wid * 0.3); g.closePath(); g.fill();
          g.fillStyle = 'rgba(255,255,255,0.95)'; g.beginPath();
          g.moveTo(12, -wid * 0.13); g.lineTo(len * 0.82, 0); g.lineTo(12, wid * 0.13); g.closePath(); g.fill();
          g.restore();
        }
        const gr = g.createRadialGradient(0, 0, 2, 0, 0, 44);
        gr.addColorStop(0, 'rgba(255,255,255,0.95)'); gr.addColorStop(0.45, 'rgba(255,255,255,0.38)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = gr; g.beginPath(); g.arc(0, 0, 44, 0, TAU); g.fill();
      });
      this.crack = inst(new THREE.CircleGeometry(1, 36).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: crackTex, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false }), 24, this.scene, true);
      this.crack.renderOrder = 6;
      this.sprites = []; this.sprPool = [];
    }
    this.bar = inst(box(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false }), 64, this.scene, true);
    const g = (parts, cap) => { const m = inst(merge(parts), lam, cap, this.scene, true); m.castShadow = true; return m; };
    // 飞剑：加厚剑身 + 血槽 + 护手 + 剑首（配合 spin() 做真 3D 自转）
    this.sword = g([part(box(1.3, 0.1, 0.24), 0xe8f6ff, 0.12, 0, 0), part(box(1.12, 0.13, 0.07), 0x8fe4ff, 0.1, 0, 0), part(box(0.12, 0.16, 0.62), 0xd9b24a, -0.45, 0, 0), part(box(0.26, 0.1, 0.12), 0x6b4a2a, -0.62, 0, 0), part(ico(0.09), 0xffd76a, -0.78, 0, 0)], 80);
    // 竖向渐变贴图（0 = 顶部，1 = 底部）
    const lin = (stops) => { const c = document.createElement('canvas'); c.width = 4; c.height = 64; const g2 = c.getContext('2d'), gr = g2.createLinearGradient(0, 0, 0, 64); for (const s of stops) gr.addColorStop(s[0], 'rgb(' + s[1] + ',' + s[1] + ',' + s[1] + ')'); g2.fillStyle = gr; g2.fillRect(0, 0, 4, 64); return new THREE.CanvasTexture(c); };
    // 火焰新星：开口圆柱火墙（底部亮、顶部淡出）
    this.wall = inst(new THREE.CylinderGeometry(1, 1, 1, 40, 1, true).translate(0, 0.5, 0), add.clone(), 48, this.scene, true);
    this.wall.material.map = lin([[0, 0], [0.3, 46], [0.7, 132], [1, 186]]); this.wall.material.side = THREE.DoubleSide;   // 火墙渐变压淡，火球头才是视觉焦点
    // 柔光片（始终朝向镜头）：宝石光晕
    this.halo = inst(new THREE.PlaneGeometry(2, 2), add.clone(), 280, this.scene, true); this.halo.material.map = radialTex([[0, 62], [0.3, 36], [0.62, 10], [1, 0]]);   // 假辉光精灵贴图：中心 88→62（宝石/火球光晕共用，additive 不用后期泛光）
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
    /* —— 道具模型（圆润发光、浮动旋转；头顶图标用 THREE.Sprite 池，上限 24）—— */
    const rg = (parts, cap) => { const m = inst(merge(parts), GLOW_MAT, cap, this.scene, false); m.castShadow = false; return m; };
    const oct = (r) => new THREE.OctahedronGeometry(r);
    this.pMagnet = rg([part(torS(0.3, 0.12, Math.PI, 20, 10), 0xff3b4e, 0, 0, 0, 0, 0, Math.PI), part(cylS(0.12, 0.12, 0.24, 12), 0xff3b4e, -0.3, 0.12, 0), part(cylS(0.12, 0.12, 0.24, 12), 0xff3b4e, 0.3, 0.12, 0),
      part(cylS(0.126, 0.126, 0.13, 12), 0xffffff, -0.3, 0.3, 0), part(cylS(0.126, 0.126, 0.13, 12), 0xffffff, 0.3, 0.3, 0)], 12);   // 红白 U 形磁铁
    this.pBomb = g([part(sphS(0.34, 16, 12), 0x22242e, 0, 0, 0), part(cylS(0.09, 0.11, 0.14, 10), 0x6a7284, 0, 0.34, 0), part(torS(0.07, 0.022, TAU, 12, 6), 0xffd23c, 0.12, 0.42, 0),
      part(sphS(0.07, 8, 6), 0xffffff, -0.13, 0.14, 0.26)], 12);   // 黑球 + 引信
    this.pSpark = inst(sphS(0.09, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffc23c, fog: false }), 12, this.scene, false);   // 引信火星（闪烁）
    this.pXp2 = rg([part(oct(0.34), 0x3fe8ff, 0, 0.05, 0, 0, 0, 0, 0.72, 1.5, 0.72), part(oct(0.22), 0xc8fbff, 0.24, -0.12, 0.1, 0, 0, -0.5, 0.7, 1.3, 0.7), part(oct(0.2), 0x8ff4ff, -0.22, -0.14, -0.08, 0, 0, 0.55, 0.7, 1.3, 0.7)], 12);   // 青水晶
    const starP = []; for (let i = 0; i < 5; i++) { const a = (i / 5) * TAU; starP.push(part(coneS(0.17, 0.42, 8), 0xffd23c, Math.cos(a) * 0.22, Math.sin(a) * 0.22, 0, 0, 0, a - Math.PI / 2, 1, 1, 0.55)); }
    this.pStar = rg([...starP, part(sphS(0.26, 14, 10), 0xffb81c, 0, 0, 0, 0, 0, 0, 1, 1, 0.55), part(sphS(0.14, 10, 8), 0xfff6b0, 0.04, 0.04, 0.12, 0, 0, 0, 1, 1, 0.5)], 12);   // 金星
    this.pSpeed = g([part(capGeo(0.15, 0.3, 12), 0xff8a1c, 0, 0.12, 0), part(ell(0.56, 0.26, 0.32), 0xff8a1c, 0.1, -0.14, 0), part(ell(0.52, 0.08, 0.3), 0xfff2e0, 0.1, -0.26, 0), part(ringH(0.165, 0.04), 0xffffff, 0, 0.28, 0),
      part(coneS(0.1, 0.3, 8), 0xffe45c, -0.2, 0.4, 0.16, 0, 0, 0.9), part(coneS(0.08, 0.24, 8), 0xffe45c, -0.2, 0.3, -0.16, 0, 0, 0.9)], 12);   // 橙靴 + 闪电翼
    // 火球：分层发光球（外焰/内芯/白心顶点色）实例化 + additive 精灵假辉光，不用后期泛光
    this.fireb = rg([part(sphS(0.34, 14, 10), 0xff5a0a, 0, 0, 0, 0, 0, 0, 1.25, 1, 1), part(sphS(0.21, 12, 9), 0xffa63c, 0.1, 0.03, 0),
      part(sphS(0.11, 10, 8), 0xfff2a8, 0.18, 0.05, 0)], 96);
    this.fhalo = inst(new THREE.PlaneGeometry(2, 2), add.clone(), 96, this.scene, true);
    this.fhalo.material.map = this.halo.material.map;
    // 图标 Sprite 池：懒加载 icons/pickup-*.webp；加载失败则隐藏，不崩
    this.icons = {}; this.icoSprites = [];
    const smat = new THREE.SpriteMaterial({ transparent: true, depthWrite: false, fog: false });
    for (let i = 0; i < 24; i++) { const s = new THREE.Sprite(smat.clone()); s.visible = false; s.scale.setScalar(1.15); this.scene.add(s); this.icoSprites.push(s); }
    this.iconTex = (name) => {
      if (!(name in this.icons)) { const it = { tex: null, ok: false }; this.icons[name] = it; new THREE.TextureLoader().load('icons/pickup-' + name + '.webp', (tx) => { tx.colorSpace = THREE.SRGBColorSpace; it.tex = tx; it.ok = true; }, undefined, () => { it.ok = false; }); }
      return this.icons[name];
    };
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
    this.renderer.setPixelRatio(Math.max(0.75, Math.min(cap, base * this.autoScale)));   // 动态分辨率下限 0.75（发烫优先流畅，恢复自动回升）
    if (this.parMat && this.h) this.parMat.uniforms.uScale.value = this.h * this.renderer.getPixelRatio() * 1.07;
  }
  perfTick(dt) {   // 帧率自适应：0.5 秒窗口，低帧快速降 DPR/收缩特效/降阴影，高帧缓慢回升（流畅优先、防发烫）
    if (document.hidden || !(dt > 0) || dt > 0.5) return;
    const p = this.perf; p.t += dt; p.n++;
    if (p.t < 0.5) return;
    const fps = p.n / p.t; p.t = 0; p.n = 0; this.fpsNow = fps;
    const enemies = this.enemyN || 0;
    if (this.perfOpts.loadScale) {   // 负载系数：敌人越多/帧率越低，特效与粒子上限越收缩
      const byEnemy = enemies > 260 ? 0.42 : enemies > 180 ? 0.6 : enemies > 110 ? 0.8 : 1;
      const byFps = fps < 34 ? 0.45 : fps < 44 ? 0.65 : fps < 52 ? 0.85 : 1;
      this.loadK = Math.min(byEnemy, byFps);
    } else this.loadK = 1;
    if (this.decorLod) for (const [m, full] of this.decorLod) { const c = Math.round(full * (0.35 + 0.65 * this.loadK)); if (m.count !== c) { m.count = c; m.visible = c > 0; } }   // 装饰 LOD
    if (!this.perfOpts.dynRes) return;
    if (fps < 34) { p.high = 0; if (this.autoScale > 0.55) { this.autoScale = Math.max(0.55, this.autoScale - 0.16); this.applyPixelRatio(); } }   // 动态分辨率：低帧果断降（34 阈值）
    else if (fps < 46) { p.high = 0; if (++p.low >= 2 && this.autoScale > 0.55) { this.autoScale = Math.max(0.55, this.autoScale - 0.1); p.low = 0; this.applyPixelRatio(); } }
    else if (fps > 58) { p.low = 0; if (++p.high >= 6 && this.autoScale < 1) { this.autoScale = Math.min(1, this.autoScale + 0.06); p.high = 0; this.applyPixelRatio(); } }   // 回升小步防分辨率反复横跳
    else { p.low = 0; p.high = 0; }
    const wantDegrade = fps < 42 || enemies > 240;   // 阴影后期自动降级：真实阴影→假阴影贴片，恢复后还原
    if (wantDegrade !== this.shadowDegraded && this.q.shadows) { this.shadowDegraded = wantDegrade; this.applyShadows(); }
  }
  resize() {
    const w = window.innerWidth || 360, h = window.innerHeight || 640;
    this.applyPixelRatio();
    this.renderer.setSize(w, h, false);
    this.w = w; this.h = h;
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    if (this.parMat) this.parMat.uniforms.uScale.value = h * this.renderer.getPixelRatio() * 1.07;   // Points 尺寸换算（世界直径→像素）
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
    const SHAKE_PRESETS = { heavy: 0.42, boss: 0.36, bossdie: 0.42, ult: 0.26, crit: 0.13 };   // 震动：玩家重击 / Boss / 大招 / 暴击微震（小幅+顿帧节流，不叠加）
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
  reset() { for (const o of this.players.values()) { this.scene.remove(o.group); o.label.remove(); } this.players.clear(); this.segs.length = 0; this.rings.length = 0; this.flashes.length = 0; if (this.ribbons) this.ribbons.length = 0; if (this.arcs) this.arcs.length = 0; if (this.groundFx) this.groundFx.length = 0; if (this.sprites) this.sprites.length = 0; if (this.ults) this.ults.length = 0; this.hitstop = 0; for (const p of this.pts) p.life = 0; }
  /* 职业元素氛围：待机少量、跑步 / 攻击更密；精美全开 / 均衡减半 / 流畅极简；每个玩家独立节流，走现有粒子 / 线段 / 光圈池 */
  aura(o, P, dt, moving, atk, ux, uz) {
    const q = (this.q.tier === 'ultra' ? 1 : this.q.tier === 'balanced' ? 0.5 : 0.22) * this.loadK, ci = o.char;   // 氛围特效 LOD 随负载收缩
    o.amb = (o.amb || 0) + dt * ((moving ? 6 : 1.5) + (atk ? 5 : 0)) * q;   // 每秒触发次数
    if (o.amb < 1) return;
    o.amb = 0;
    const t = this.t + P.id * 1.7, x = P.x, z = P.z, an = t * 2.3 + P.id, ca = Math.cos(an), sa = Math.sin(an), y = 1.2 + Math.sin(t * 3) * 0.3;
    switch (ci) {
      case 0: { const a2 = an + Math.random(), r = 1.15 + Math.random() * 0.35; this.seg3(x + Math.cos(a2) * r, 1.05, z + Math.sin(a2) * r, x + Math.cos(a2 + 0.55) * (r + 0.15), 1.12, z + Math.sin(a2 + 0.55) * (r + 0.15), 0.13, [0.45, 0.95, 1.4], 0.16); this.burst(x + Math.cos(a2 + 0.55) * r, 1.1, z + Math.sin(a2 + 0.55) * r, 1, [0.5, 0.95, 1.4], 1.2, 0.1, 0.22, 2); break; }   // 剑气
      case 1: this.burst(x + ca * 0.85, y, z + sa * 0.85, 1, [1.4, 0.55, 0.1], 0.4, 0.13, 0.45, 1.8); this.seg3(x + ca * 0.85, y, z + sa * 0.85, x + Math.cos(an - 0.5) * 0.85, y, z + Math.sin(an - 0.5) * 0.85, 0.07, [1.2, 0.45, 0.08], 0.2); break;   // 环绕火星
      case 2: this.burst(x + ca * 0.9, y + 0.2, z + sa * 0.9, 1, [0.5, 1.25, 0.4], 0.7, 0.13, 0.5, 1.4); this.seg3(x + ca * 0.9, y + 0.2, z + sa * 0.9, x + Math.cos(an - 0.7) * 1.0, y + 0.25, z + Math.sin(an - 0.7) * 1.0, 0.05, [0.4, 1.1, 0.35], 0.24); break;   // 风叶
      case 3: this.burst(x + ca * 0.8, 0.45, z + sa * 0.8, 1, [1.35, 1.15, 0.5], 0.3, 0.1, 0.7, 2.8); if (q >= 1) this.addDisc('disc', x, z, 1.5, 0.11, 0.09, 0.035, 0.05); break;   // 圣光光尘
      case 4: { const a2 = an + 1.3, bx = x + Math.cos(a2) * 0.7, bz = z + Math.sin(a2) * 0.7; this.seg3(x + ca * 0.5, y + 0.3, z + sa * 0.5, bx, y + 0.1, bz, 0.07, [1.5, 1.3, 0.3], 0.1); this.seg3(bx, y + 0.1, bz, x + Math.cos(a2 + 0.6) * 0.9, y - 0.2, z + Math.sin(a2 + 0.6) * 0.9, 0.07, [1.5, 1.3, 0.3], 0.1); break; }   // 电弧
      case 5: this.burst(x + ca * 0.7, 0.35, z + sa * 0.7, 1, [0.4, 1.25, 0.3], 0.35, 0.22, 0.75, 0.9); if (q >= 0.5) this.addDisc('disc', x + ca * 0.5, z + sa * 0.5, 0.9, 0.05, 0.2, 0.05, 0.05); break;   // 毒雾
      case 6: if (moving) this.seg3(x - ux * 0.3, 0.95, z - uz * 0.3, x - ux * 1.5, 1.05, z - uz * 1.5, 0.3, [0.45, 0.16, 0.75], 0.2); this.burst(x + ca * 0.5, y, z + sa * 0.5, 1, [0.7, 0.25, 1.1], 0.5, 0.16, 0.35, 1.5); break;   // 暗影残影 / 尾迹
      default: this.burst(x + ca * 0.5, 1.0, z + sa * 0.5, 2, [1.4, 0.75, 0.2], 2.4, 0.08, 0.3, 3.6); break;   // 齿轮火花
    }
  }

  /* ------------------------------------------------------------ 小工具 */
  project(x, y, z) { _v.set(x, y, z).project(this.camera); return [(_v.x * 0.5 + 0.5) * this.w, (-_v.y * 0.5 + 0.5) * this.h, _v.z]; }
  /* 范围技能的地面边界：亮环正好压在半径 r 上 + 沿边缘转动的刻度（刻度数随画质档位；流畅档只留边缘环） */
  edge(x, z, r, cr, cg, cb, ph, n) {
    this.addDisc('ring', x, z, r * 1.16, Math.min(cr, AURA_EDGE), Math.min(cg, AURA_EDGE), Math.min(cb, AURA_EDGE), 0.09);   // 环贴图的亮带在 0.8~0.9 处 → 乘 1.19 后亮环落在半径 r 上（边缘环 ≤0.45）
    if (this.q.tier === 'smooth') return;   // 流畅档：只留边缘环 + 淡填充，去掉转动刻度
    if (n == null) n = this.pcap >= 900 ? 12 : this.pcap >= 600 ? 9 : 6;
    for (let i = 0; i < n; i++) { const a = ph + (i * TAU) / n, cs = Math.cos(a) * r, sn = Math.sin(a) * r; this.addSeg(x + cs * 0.9, 0.08, z + sn * 0.9, x + cs * 1.05, 0.08, z + sn * 1.05, 0.08, Math.min(cr, AURA_EDGE) * 0.8, Math.min(cg, AURA_EDGE) * 0.8, Math.min(cb, AURA_EDGE) * 0.8); }
  }
  num(x, y, z, text, cls, elem, big, css, dy) {
    const p = this.project(x, y, z);
    if (p[2] > 1 || p[0] < -40 || p[0] > this.w + 40 || p[1] < -40 || p[1] > this.h + 40) return null;
    // 池中跳过被合并飘字占用的元素（反应×N / 伤害累加），免得轮转复用把计数清掉
    let el = null;
    for (let i = 0; i < this.nums.length; i++) {
      const cand = this.nums[this.ni = (this.ni + 1) % this.nums.length];
      if (!(cand._holdUntil > (this.rt || 0))) { el = cand; break; }
    }
    if (!el) return null;
    const ec = css || NUM_CSS[elem | 0];
    el.textContent = text; el.className = 'dn ' + cls; el.style.fontSize = big ? big + 'px' : '';
    if (ec) { el.style.color = ec[0]; el.style.textShadow = '0 1px 2px rgba(8,10,20,.95), 0 0 7px ' + ec[1]; }   // 元素伤害：字色 + 同色外发光（暴击只放大字号，颜色仍按元素）
    else { el.style.color = ''; el.style.textShadow = ''; }   // 物理：白色
    const b = 'translate(' + (p[0] + (Math.random() - 0.5) * 22).toFixed(0) + 'px,' + (p[1] + (dy || 0)).toFixed(0) + 'px) ';
    el._base = b;
    if (el.animate) el.animate([{ opacity: 1, transform: b + 'translate(-50%,-50%) scale(1.35)' }, { opacity: 1, transform: b + 'translate(-50%,-90%) scale(1)', offset: 0.25 }, { opacity: 0, transform: b + 'translate(-50%,-190%) scale(0.9)' }], { duration: 700, easing: 'ease-out' });
    return el;
  }
  /* 合并飘字刷新：同名反应/同区伤害只更新既有元素文本与位置，不新开一排重叠字 */
  numRefresh(el, x, y, z, text, dy) {
    const p = this.project(x, y, z);
    el.textContent = text;
    const b = 'translate(' + p[0].toFixed(0) + 'px,' + (p[1] + (dy || 0)).toFixed(0) + 'px) ';
    el._base = b;
    if (el.animate) el.animate([{ opacity: 1, transform: b + 'translate(-50%,-70%) scale(1.18)' }, { opacity: 1, transform: b + 'translate(-50%,-110%) scale(1)', offset: 0.3 }, { opacity: 0, transform: b + 'translate(-50%,-190%) scale(0.9)' }], { duration: 800, easing: 'ease-out' });
  }
  burst(x, y, z, n, c, sp, size, life, up) {
    const cap = Math.round(this.pcap * this.loadK);   // 粒子上限随负载收缩
    for (let i = 0; i < n; i++) {
      if (this.pn >= cap) return;
      const p = this.pts[this.pi = (this.pi + 1) % this.pts.length]; this.pn++;
      const a = Math.random() * TAU, v = sp * (0.4 + Math.random() * 0.6);
      p.x = x; p.y = y; p.z = z; p.vx = Math.cos(a) * v; p.vz = Math.sin(a) * v; p.vy = (up || 0) * (0.5 + Math.random()); p.g = 14;
      p.s = size * (0.6 + Math.random() * 0.6); p.max = p.life = life * (0.6 + Math.random() * 0.5); p.r = c[0]; p.gr = c[1]; p.b = c[2];
    }
  }
  seg3(x0, y0, z0, x1, y1, z1, w, c, life) {   // 对象池复用，减 GC
    if (this.segs.length > 260) return;
    const o = (this.segPool && this.segPool.pop()) || {};
    o.x0 = x0; o.y0 = y0; o.z0 = z0; o.x1 = x1; o.y1 = y1; o.z1 = z1; o.w = w; o.r = c[0]; o.g = c[1]; o.b = c[2]; o.life = life; o.max = life;
    this.segs.push(o);
  }
  addRibbon(x0, y0, z0, x1, y1, z1, w, c, life) {   // 拖尾条带一段（池化）
    if (this.ribbons.length >= 500) return;
    const o = this.ribPool.pop() || {};
    o.x0 = x0; o.y0 = y0; o.z0 = z0; o.x1 = x1; o.y1 = y1; o.z1 = z1; o.w = w; o.r = c[0]; o.g = c[1]; o.b = c[2]; o.life = life; o.max = life;
    this.ribbons.push(o);
  }
  addRingFx(x, z, r0, r1, life, c) { const o = (this.ringPool && this.ringPool.pop()) || {}; o.x = x; o.z = z; o.r0 = r0; o.r1 = r1; o.life = life; o.max = life; o.c = c; this.rings.push(o); }
  addFlashFx(x, z, r, life, c) { const o = (this.flashPool && this.flashPool.pop()) || {}; o.x = x; o.z = z; o.r = r; o.life = life; o.max = life; o.c = c; this.flashes.push(o); }
  addSeg(x0, y0, z0, x1, y1, z1, w, r, g, b) {
    if (this.ns >= 360) return;
    const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0, len = Math.hypot(dx, dy, dz) || 0.001;
    _o.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    _o.quaternion.setFromUnitVectors(_v.set(1, 0, 0), _v2.set(dx / len, dy / len, dz / len));
    _o.scale.set(len, w, w); _o.updateMatrix();
    this.seg.setMatrixAt(this.ns, _o.matrix); rgb(this.seg, this.ns, r, g, b); this.ns++;
  }
  addDisc(m, x, z, r, cr, cg, cb, y) {   // 叠加上限：填充单层 ≤0.42、边缘环 ≤0.55，多少层叠加都不糊成白团（角色/敌人轮廓恒清晰）
    const k = m === 'disc' ? 'ndisc' : 'nring', n = this[k]; if (n >= 96) return;
    const cap = m === 'disc' ? 0.34 : 0.4;
    put(this[m], n, x, y || 0.06, z, 0, r, 1, r); rgb(this[m], n, Math.min(cr, cap), Math.min(cg, cap), Math.min(cb, cap)); this[k] = n + 1;
  }
  hideIcons(n) { const s = this.icoSprites; for (let i = n || 0; i < s.length; i++) s[i].visible = false; }
  /* 前摇光效：爆发类事件先出一圈向内收缩的光圈（蓄力感），再接外扩环 */
  charge(x, z, r, c, life) { this.addRingFx(x, z, r, r * 0.12, life || 0.12, [c[0] * 0.9, c[1] * 0.9, c[2] * 0.9]); }
  /* 月牙刀光：中心 (x,y,z)，朝向 ang（世界 XZ 角），半径 r，扫掠 spin（弧度/秒，带方向），tilt 俯仰（0=竖直立面，越大越躺平） */
  addArc(x, y, z, ang, r, c, life, spin, tilt) {
    if (this.arcs.length >= Math.round(72 * (0.45 + 0.55 * this.loadK))) return;   // 同屏刀光预算随负载收缩（72→约 37），防糊屏
    const o = this.arcPool.pop() || {};
    o.x = x; o.y = y; o.z = z; o.ang = ang; o.r = r; o.c = c; o.life = life || 0.22; o.max = o.life;
    o.spin = spin == null ? 9 : spin; o.tilt = tilt == null ? 0.5 : tilt; o.a0 = ang - o.spin * o.max * 0.5;
    this.arcs.push(o); this.hitFxN++;
  }
  /* 地面纹路展开：元素光圈+放射光刃从小放大+旋转+淡出（技能释放地面纹路） */
  addGround(x, z, r, c, life) {
    if (this.groundFx.length >= 20) return;
    const o = this.groundPool.pop() || {};
    o.x = x; o.z = z; o.r = r; o.c = c; o.life = life || 0.55; o.max = o.life; o.rot = Math.random() * TAU;
    this.groundFx.push(o);
  }
  /* 贴图精灵：kind slash/burst/ring/flame，公告板朝镜头，size 为世界直径，roll 初始角，rollV 旋转速度，grow 末段放大倍率 */
  addSprite(kind, x, y, z, size, c, life, roll, rollV, grow, delay, alpha) {
    const sprCap = Math.round(220 * (0.4 + 0.6 * this.loadK));   // 同屏贴图精灵预算随负载收缩（220→约 103）；高 alpha 关键帧（暴击/大招）可挤占到硬上限
    if (this.sprites.length >= sprCap && (alpha == null || alpha < 0.9)) return;
    if (this.sprites.length >= 220) return;
    const o = this.sprPool.pop() || {};
    o.kind = kind; o.x = x; o.y = y; o.z = z; o.size = size; o.c = c; o.life = life || 0.3; o.max = o.life;
    o.roll = roll || 0; o.rollV = rollV || 0; o.grow = grow == null ? 1.6 : grow;
    o.delay = delay || 0; o.alpha = alpha == null ? 1 : alpha;
    this.sprites.push(o);
  }
  /* 序列帧大招爆裂：8 帧图集（放射光刃/碎片/双环）公告板播放 + 地面裂纹 + 多层冲击波 + 泛光晕 */
  addUlt(x, z, size, c) {
    if (this.ults.length < 48) {
      const o = this.ultPool.pop() || {};
      o.x = x; o.y = 1.25; o.z = z; o.size = size; o.c = c; o.life = 0.62; o.max = 0.62; o.roll = Math.random() * TAU;
      this.ults.push(o);
    }
    this.addGround(x, z, size * 0.85, c, 0.8);   // 地面纹路（放射光刃与序列帧同拍）
    for (let i = 0; i < 3; i++)   // 冲击波多层叠加：三道环错峰外扩（出手/命中/余波）
      this.addSprite('ring', x, 0.8, z, size * (0.65 + i * 0.28), c, 0.52, i * 0.7, 1.6, 2.45, 0.03 + i * 0.1, 0.92 - i * 0.16);
    this.addSprite('burst', x, 1.3, z, size * 2.25, c, 0.42, Math.random() * TAU, 2.5, 1.4, 0, 0.36);   // 泛光垫底：大尺寸低透明（0.34→0.30 防洗白）
    for (let i = 0; i < 4; i++) { const a = i * 1.57 + Math.random();   // 余烬飘点：序列帧尾段升起
      this.addSprite('flame', x + Math.cos(a) * size * 0.3, 1.0, z + Math.sin(a) * size * 0.3, size * 0.32, c, 0.55, a, 2, 1.6, 0.3 + i * 0.07, 0.45); }
  }
  /* 命中爆点（王者式打击感核心）：方向火花喷溅 + 星芒十字 + 冲击环 + 白闪核；crit 全面放大 */
  hitBurst(x, z, c, crit, ang) {
    const n = Math.round((crit ? 19 : 10) * this.loadK) + 3;
    for (let i = 0; i < n; i++) {   // 火花沿打击方向锥形喷溅（不是均匀圆散）
      if (this.pn >= Math.round(this.pcap * this.loadK)) break;
      const p = this.pts[this.pi = (this.pi + 1) % this.pts.length]; this.pn++;
      const a = ang + (Math.random() - 0.5) * 1.9, v = (crit ? 11 : 8) * (0.45 + Math.random() * 0.75);
      p.x = x; p.y = 1.0; p.z = z; p.vx = Math.cos(a) * v; p.vz = Math.sin(a) * v; p.vy = 2.5 + Math.random() * 4.5; p.g = 16;
      p.s = (crit ? 0.17 : 0.13) * (0.6 + Math.random() * 0.7); p.max = p.life = 0.3 * (0.6 + Math.random() * 0.6);
      const w = Math.random() < 0.4 ? 1.35 : 1;   // 部分火花近白（亮芯感）
      p.r = c[0] * w; p.gr = c[1] * w; p.b = c[2] * w;
    }
    // 星芒十字：两条交叉亮线（打击瞬间闪光芒）
    const a1 = ang + 0.6, L = crit ? 2.4 : 1.6;
    this.seg3(x - Math.cos(a1) * L, 1.05, z - Math.sin(a1) * L, x + Math.cos(a1) * L, 1.05, z + Math.sin(a1) * L, crit ? 0.17 : 0.12, [c[0] * 1.5, c[1] * 1.5, c[2] * 1.5], 0.13);
    const a2 = a1 + Math.PI / 2;
    this.seg3(x - Math.cos(a2) * L * 0.7, 1.05, z - Math.sin(a2) * L * 0.7, x + Math.cos(a2) * L * 0.7, 1.05, z + Math.sin(a2) * L * 0.7, 0.1, [1.4, 1.35, 1.25], 0.11);
    this.addSprite('burst', x, 1.15, z, crit ? 4.6 : 3.1, c, crit ? 0.3 : 0.22, ang, crit ? 7 : 4.5, 1.5);   // 出手帧：贴图爆点星芒（旋转缩放淡出）
    this.addSprite('ring', x, 0.75, z, crit ? 3.6 : 2.5, c, crit ? 0.38 : 0.28, Math.random() * TAU, 2.2, crit ? 2.6 : 2.1, 0.035);   // 命中帧：冲击波环延迟 35ms 扩散，层次拉开
    this.addRingFx(x, z, 0.2, crit ? 3.0 : 1.9, crit ? 0.3 : 0.2, [c[0] * 1.15, c[1] * 1.15, c[2] * 1.15]);   // 地面冲击波扩散环
    if (crit) { this.addRingFx(x, z, 0.15, 4.4, 0.42, [c[0] * 0.8, c[1] * 0.8, c[2] * 0.8]);   // 暴击第二道外环
      this.addUlt(x, z, 5.6, c);   // 暴击序列帧爆裂（光刃碎片双环）+ 多层冲击波 + 泛光
      this.addSprite('slash', x, 1.15, z, 5.4, c, 0.26, ang + 0.7, 6, 1.3, 0, 0.95);   // 暴击交叉刀光一
      this.addSprite('slash', x, 1.15, z, 4.6, [1.3, 1.25, 1.15], 0.24, ang + 2.5, -7, 1.3, 0.055, 0.95);   // 交叉刀光二（白弧延迟错峰）
      for (let i = 0; i < 6; i++) { const a = Math.random() * TAU; this.addSprite('burst', x + Math.cos(a) * 1.1, 1.2, z + Math.sin(a) * 1.1, 1.1, c, 0.34, a, 9, 1.4, i * 0.02, 0.8); } }   // 碎片崩解小爆点
    { // 余烬层：命中后 0.12~0.22s 飘起的低透明小火点（数量随负载，暴击更多），打击感有尾巴不糊屏
      const embers = crit ? 5 : this.loadK > 0.6 ? 2 : 0;
      for (let i = 0; i < embers; i++) { const a = Math.random() * TAU, rr = 0.5 + Math.random() * 0.9;
        this.addSprite('flame', x + Math.cos(a) * rr, 0.9 + Math.random() * 0.5, z + Math.sin(a) * rr, 0.85, c, 0.42, a, 2.5, 1.5, 0.12 + i * 0.035, 0.5); }
    }
    this.addFlashFx(x, z, crit ? 1.9 : 1.15, 0.13, [Math.min(c[0], 1.1), Math.min(c[1], 1.1), Math.min(c[2], 1.1)]);   // 白闪核
  }

  /* ------------------------------------------------------------ 特效事件 */
  fx(f, view) {
    const k = f[0], ev = this.onEvent;
    if (k === 0) {
      const fl = f[4], crit = fl & 1, c = ELEM_RGB[(fl >> 1) & 7] || ELEM_RGB[0];
      const el = (fl >> 1) & 7;
      // 伤害数字合并：同区域（2.5 格）同元素 0.35 秒内累加到同一个数字；同屏伤害飘字上限 18（暴击不受限）
      const rt = this.rt || 0, dkey = Math.round(f[1] / 2.5) + ',' + Math.round(f[2] / 2.5) + ',' + el + ',' + (crit ? 1 : 0);
      let dent = this.dmgFloat.get(dkey);
      if (dent && rt < dent.until && dent.el) {
        dent.sum += f[3]; dent.until = rt + 0.35; dent.el._holdUntil = dent.until;
        this.numRefresh(dent.el, f[1], 2.0, f[2], Math.round(dent.sum) + (crit ? '!' : ''));
      } else {
        let active = 0;
        for (const [k2, v] of this.dmgFloat) { if (rt < v.until) active++; else this.dmgFloat.delete(k2); }
        if (crit || active < Math.round(18 * this.loadK)) {   // 飘字上限随负载收缩（18→约 7）
          const elx = this.num(f[1], 2.0, f[2], f[3] + (crit ? '!' : ''), (crit ? 'crit' : '') + (el ? ' e' + el : ''), el, crit ? 27 : 0);
          if (elx) { elx._holdUntil = rt + 0.35; this.dmgFloat.set(dkey, { el: elx, sum: f[3], until: rt + 0.35 }); }
        }
      }
      // 命中打击感（王者式）：方向火花+星芒+冲击环+白闪核，节流随负载（密集时 0.09s，暴击必出）
      if (crit || this.rt - this.hitFxT > 0.045 + 0.05 * (1 - this.loadK)) {
        this.hitFxT = this.rt;
        const hang = Math.random() * TAU;
        this.hitBurst(f[1], f[2], c, crit, hang);
        if (ev) ev((crit ? 'crit' : 'hit') + el, Math.hypot(f[1] - this.cx, f[2] - this.cz));   // 分层打击音：元素音色+距离衰减，audio 侧节流
        // 刀光月牙：物理命中与暴击出大弧光（扫掠方向随机交替，半径暴击 3.4 / 普通 2.3）
        if ((crit || el === 0) && this.rt - this.arcT > (crit ? 0.05 : 0.16)) {
          this.arcT = this.rt;
          const dir = (this.hitFxN & 1) ? 1 : -1;
          this.addArc(f[1], 1.05, f[2], hang, crit ? 4.1 : 2.9, c, crit ? 0.26 : 0.2, dir * (crit ? 11 : 9), crit ? 0.35 : 0.55);
          if (crit) this.addArc(f[1], 1.05, f[2], hang + 2.4, 3.2, [1.35, 1.3, 1.2], 0.22, -dir * 12, 0.8);   // 暴击交叉第二道白弧
        }
        if (el === 1) {   // 火：命中爆炸火花上冲 + 暴击大火球（大闪光+双环+火星喷泉）
          this.burst(f[1], 0.9, f[2], crit ? 16 : 6, [1.35, 0.55, 0.1], crit ? 5.5 : 3.5, crit ? 0.26 : 0.18, 0.5, 8);
          if (crit) { this.addFlashFx(f[1], f[2], 2.6, 0.22, [1.2, 0.5, 0.1]); this.addRingFx(f[1], f[2], 0.4, 2.9, 0.34, [1.3, 0.55, 0.1]);
            for (let q = 0; q < 4; q++) { const a = q * 1.57 + 0.4; this.seg3(f[1], 1.0, f[2], f[1] + Math.cos(a) * 1.7, 1.7, f[2] + Math.sin(a) * 1.7, 0.2, [1.4, 0.6, 0.1], 0.22); } }
        } else if (el === 2) { for (let q = 0; q < 3; q++) { const a = Math.random() * TAU; this.seg3(f[1], 0.7, f[2], f[1] + Math.cos(a) * 0.9, 1.6, f[2] + Math.sin(a) * 0.9, 0.1, [0.4, 0.95, 1.4], 0.2); } }   // 冰：冰刺迸射
        else if (el === 3) { this.seg3(f[1], 2.6, f[2], f[1] + (Math.random() - 0.5), 0.8, f[2] + (Math.random() - 0.5), 0.12, [1.6, 1.4, 0.4], 0.14); }   // 雷：落雷细弧
        else if (el === 4) { this.burst(f[1], 0.6, f[2], 5, [0.4, 1.25, 0.25], 1.6, 0.2, 0.65, 2.2); }   // 毒：毒泡上浮
        else if (el === 5) { this.addRingFx(f[1], f[2], 0.2, 1.3, 0.26, [0.9, 0.45, 1.3]); }   // 召唤：紫环
        else { const a = Math.random() * TAU; this.seg3(f[1] - Math.cos(a) * 0.8, 1.15, f[2] - Math.sin(a) * 0.8, f[1] + Math.cos(a) * 0.8, 0.95, f[2] + Math.sin(a) * 0.8, 0.13, [0.8, 0.95, 1.3], 0.14); }   // 物理：斩击线
        if (crit) { this.seg3(f[1], 0.5, f[2], f[1], 3.2, f[2], 0.16, [c[0] * 1.3, c[1] * 1.3, c[2] * 1.3], 0.18); this.addFlashFx(f[1], f[2], 1.5, 0.14, c); }
      }
      // 暴击顿帧：只冻结画面 40ms（不影响模拟、不加震屏），且至少间隔 0.6 秒，避免高暴击时持续卡顿
      if (crit && this.rt - this.stopT > 0.55) { this.stopT = this.rt; this.hitstop = 0.045; this.shake('crit', 0.5); }   // 暴击顿帧 45ms + 镜头微震
      // 暴击音已在上方 crit+el 分层发出
    } else if (k === 1) {
      this.charge(f[1], f[2], 2.2, [1.35, 1.1, 0.2], 0.1);   // 雷电使前摇：脚下雷环收缩蓄力
      this.burst(f[1], 1.6, f[2], 5, ELEM_RGB[3], 2.5, 0.13, 0.3, 4);
      for (let i = 2; i + 1 < f.length; i += 2) {
        const x0 = f[i - 1], z0 = f[i], x1 = f[i + 1], z1 = f[i + 2], d = Math.hypot(x1 - x0, z1 - z0), n = clamp(Math.round(d / 1.8), 2, 7);
        let px = x0, pz = z0;
        const y0 = i === 2 ? 1.6 : 1.1, ox = -(z1 - z0) / (d || 1), oz = (x1 - x0) / (d || 1);
        let py = y0;
        for (let j = 1; j <= n; j++) {
          const t = j / n, jt = j === n ? 0 : (Math.random() - 0.5) * 1.3, jy = j === n ? 0 : (Math.random() - 0.5) * 1.2;   // 折线在高度上也有起伏：真 3D 闪电
          const x = x0 + (x1 - x0) * t + ox * jt, z = z0 + (z1 - z0) * t + oz * jt, y = y0 + (1.1 - y0) * t + jy;
          this.seg3(px, py, pz, x, y, z, 0.2, [1.7, 1.5, 0.55], 0.16 + Math.random() * 0.08);   // 亮芯（雷电 = 黄色折线，与冰 / 火的直线 / 火墙区分）
          this.seg3(px, py, pz, x, y, z, 0.42, [0.42, 0.3, 0.04], 0.14);   // 外晕收窄压淡，亮芯领衔
          if (j === n || (j & 1) === 0) this.addDisc('disc', x, z, 0.75, 0.16, 0.13, 0.03, y);   // 雷电节点光晕再压
          px = x; py = y; pz = z;
        }
        { this.addRingFx(x1, z1, 0.3, 1.6, 0.18, [1.4, 1.1, 0.3]); this.burst(x1, 1, z1, 3, ELEM_RGB[3], 6, 0.14, 0.25, 5); }   // 每跳命中环（含首目标）
      }
      if (ev) ev('zap');   // 闪电链：不震
    } else if (k === 2) {
      const c = ELEM_RGB[f[4]] || ELEM_RGB[1], r = f[3];
      this.charge(f[1], f[2], r * 1.2, c, 0.1);   // 前摇：先收缩一圈
      this.addFlashFx(f[1], f[2], r * 1.25, 0.28, c);
      this.addRingFx(f[1], f[2], r * 0.3, r * 1.15, 0.32, c);
      this.addGround(f[1], f[2], r * 1.35, c, 0.6);   // 技能地面纹路展开（光圈+放射光刃放大淡出）
      this.addSprite('flame', f[1], 1.3, f[2], r * 2.3, c, 0.42, Math.random() * TAU, 1.6, 1.7);   // 贴图火焰爆团
      this.addUlt(f[1], f[2], r * 2.1, c);   // 序列帧大招爆裂 + 地面裂纹 + 多层冲击波
      this.addSprite('ring', f[1], 0.8, f[2], r * 1.7, c, 0.45, 0, 1.8, 2.2);   // 贴图冲击环
      this.burst(f[1], 0.8, f[2], Math.round(clamp(r * 5, 6, 22)), c, 3 + r * 2.2, 0.2, 0.5, 7);
      /* 爆炸里只有 Boss 技能（元素 4）与召唤系大招（元素 5）会震；玩家自己的火 / 冰小爆炸不震 */
      if (f[4] === 4) this.shake('boss', clamp(r / 5, 0.7, 1)); else if (f[4] === 5) this.shake('ult', clamp(r / 5, 0.7, 1));
      if (ev) ev('boom', Math.hypot(f[1] - this.cx, f[2] - this.cz));
    } else if (k === 3) {
      const c = DEATH_RGB[f[3]] || DEATH_RGB[0], big = f[4];
      this.burst(f[1], 0.8 * big, f[2], big > 1 ? 22 : 7, c, 4.5 * big, 0.2 * big, 0.5, 6);
      if (big > 1) this.addRingFx(f[1], f[2], 0.5, 3.5, 0.4, [1, 0.8, 0.3]);   // 小怪 / 精英死亡：只有光环，不震
      if (ev) ev('kill', Math.hypot(f[1] - this.cx, f[2] - this.cz));
    } else if (k === 4) {
      const o = this.players.get(f[1]); if (o) o.flashT = 0.18;
      this.num(f[2], 2.3, f[3], '-' + f[4], 'hurt');
      this.burst(f[2], 1, f[3], 6, [1, 0.2, 0.25], 4, 0.15, 0.4, 5);
      /* 玩家受击：只有「重击」（单次掉血 ≥ 最大生命的 12%）才震，被小怪蹭一下不震 */
      if (f[1] === view.localId) { const vp = view.players.get(f[1]); if (f[4] >= (vp && vp.maxHp || 100) * 0.12) this.shake('heavy'); if (ev) ev('hurt'); }
    } else if (k === 5) { this.burst(f[1], 1, f[2], 5, [1, 0.9, 0.5], 4, 0.12, 0.25, 4); if (ev) ev('block'); }
    else if (k === 6) {
      this.charge(f[2], f[3], 3.2, [1, 0.85, 0.35], 0.12);
      this.addRingFx(f[2], f[3], 0.5, 5, 0.6, [1, 0.85, 0.35]);
      this.addRingFx(f[2], f[3], 0.3, 3, 0.9, [0.5, 0.9, 1]);
      this.seg3(f[2], 0, f[3], f[2], 16, f[3], 0.7, [1, 0.85, 0.4], 0.6);
      this.burst(f[2], 0.5, f[3], 26, [1, 0.85, 0.35], 5, 0.18, 0.8, 10);
      if (f[1] === view.localId && ev) ev('level');
    } else if (k === 7) {   // [7, pid, weaponCode, x, z] 发射前摇：逐武器蓄力表现（轨迹/命中在弹道与 fx k=0）
      const o = this.players.get(f[1]); if (o) o.atkT = this.t;
      const x = f[3], z = f[4], code = f[2];
      { // 攻击出手弧光：按武器元素色扫一道月牙（剑客/影刃/游侠大弧，法师/雷电/毒/工程小弧+地面纹）
        const P2 = view.players.get(f[1]), ang2 = P2 && Number.isFinite(P2.ang) ? P2.ang : Math.random() * TAU;
        const WC = { 0: [0.55, 0.95, 1.45], 1: [1.45, 1.15, 0.25], 2: [1.4, 0.55, 0.1], 3: [0.35, 0.9, 1.45], 4: [1.4, 0.6, 0.15], 5: [1.3, 1.1, 0.3], 6: [0.4, 1.3, 0.3], 7: [0.45, 1.3, 0.5], 8: [1.4, 0.3, 0.5], 9: [1.3, 0.85, 0.35], 10: [1.1, 0.55, 1.4], 11: [1.45, 0.8, 0.25] };
        const cc = WC[code] || [1.2, 1.1, 0.9], big = code === 0 || code === 7 || code === 8 || code === 9;
        if (Number.isFinite(x) && Number.isFinite(z)) {
          this.addArc(x + Math.cos(ang2) * 0.7, 1.1, z + Math.sin(ang2) * 0.7, ang2, big ? 3.8 : 2.8, cc, 0.22, ((this.hitFxN & 1) ? 1 : -1) * 10, big ? 0.45 : 0.7);
          this.addGround(x, z, big ? 2.0 : 2.6, cc, 0.5);
        }
      }
      if (Number.isFinite(x) && Number.isFinite(z)) {
        if (code === 2) {   // 法师火焰新星：蓄力光球前摇（收缩环+火星汇聚+法杖高光柱）再接火墙火球
          this.charge(x, z, 3.4, [1.3, 0.5, 0.1], 0.16);
          this.addRingFx(x, z, 0.3, 2.2, 0.3, [1.25, 0.5, 0.1]);
          this.addFlashFx(x, z, 1.9, 0.2, [1.1, 0.45, 0.08]);
          this.burst(x, 1.7, z, 14, [1.4, 0.6, 0.1], 2.2, 0.2, 0.45, 3.5);
          this.seg3(x, 0.2, z, x, 3.4, z, 0.34, [1.3, 0.55, 0.1], 0.2);
          for (let q = 0; q < 6; q++) { const a = q / 6 * TAU; this.seg3(x + Math.cos(a) * 2.4, 0.5, z + Math.sin(a) * 2.4, x, 1.7, z, 0.12, [1.3, 0.55, 0.1], 0.16); }   // 火星向光球汇聚
        } else if (code === 7) { this.charge(x, z, 2.0, [0.35, 1.15, 0.4], 0.12); this.burst(x, 1.1, z, 6, [0.5, 1.25, 0.45], 3, 0.13, 0.35, 2.5); }   // 游侠回旋镖：风环蓄力
        else if (code === 8) { this.charge(x, z, 1.5, [1.25, 0.25, 0.45], 0.1); this.burst(x, 1.0, z, 5, [1.2, 0.3, 0.5], 3.5, 0.12, 0.28, 2); }   // 影刃飞刀：绯红蓄力
        else if (code === 6) { this.charge(x, z, 2.0, [0.35, 1.2, 0.25], 0.14); this.burst(x, 1.2, z, 8, [0.4, 1.25, 0.3], 2, 0.18, 0.55, 4); }   // 毒术士：毒泡蓄力抛投
        else if (code === 11) { this.charge(x, z, 1.8, [1.3, 0.7, 0.2], 0.12); this.burst(x, 1.0, z, 7, [1.4, 0.8, 0.25], 3, 0.13, 0.32, 3.5); }   // 工程师炮塔：火花蓄力
        else if (code === 4) { this.charge(x, z, 1.8, [1.3, 0.55, 0.12], 0.12); this.burst(x, 1.3, z, 8, [1.35, 0.6, 0.15], 3, 0.15, 0.35, 3); }   // 追踪导弹发射焰
        else if (code === 9) { this.charge(x, z, 1.8, [1.2, 0.8, 0.35], 0.12); }
      }
      if (f[1] === view.localId && ev) { ev('shoot' + f[2]); if (code === 0 || code === 7 || code === 8 || code === 9) ev('slash'); }   // 近战出手刀光破空层
    }
    else if (k === 8) {   // Boss 冲锋预警线：清晰但不糊 —— 窄红线 + 两侧细描边（宽度 2.6 → 1.5）
      this.seg3(f[1], 0.08, f[2], f[3], 0.08, f[4], 1.5, [0.42, 0.03, 0.05], f[5]);
      this.seg3(f[1], 0.06, f[2], f[3], 0.06, f[4], 0.4, [0.8, 0.1, 0.12], f[5]);   // 亮芯收细，保持可读
      if (ev) ev('warn');
    }
    else if (k === 9) {
      if (f[3] === 0) { this.burst(f[1], 0.5, f[2], 2, [0.5, 0.8, 1], 2, 0.08, 0.25, 4); if (ev) ev('gem'); }
      else if (f[3] === 1) { this.burst(f[1], 0.6, f[2], 10, [1, 0.3, 0.4], 3, 0.15, 0.5, 7); if (ev) ev('heal'); }
      else { this.burst(f[1], 0.6, f[2], 6, [1, 0.85, 0.3], 3, 0.12, 0.4, 6); if (ev) ev('coin'); }
    } else if (k === 10) {
      this.addRingFx(f[1], f[2], 0.5, 4.5, 0.6, [1, 0.85, 0.35]);
      this.burst(f[1], 0.8, f[2], 30, [1, 0.85, 0.35], 6, 0.2, 0.9, 12);
      if (ev) ev('chest');
    } else if (k === 11) {
      this.charge(f[1], f[2], f[3] * 0.8, [0.6, 0.9, 1.5], 0.1);
      this.addRingFx(f[1], f[2], 0.5, f[3], 0.4, [0.6, 0.9, 1.5]);
      this.addFlashFx(f[1], f[2], f[3], 0.35, [0.3, 0.6, 0.9]);
      if (ev) ev('freeze');
    } else if (k === 12) {
      { const o12 = this.players.get(f[1]); if (o12) o12.dashT = this.t; }   // 冲刺姿态计时
      const P = view.players.get(f[1]); _c.set(P && P.char != null ? CHARS[P.char].color : 0xffffff);
      for (let i = 0; i < 4; i++) { const o = (i - 1.5) * 0.35; this.seg3(f[2] + o, 0.4 + i * 0.3, f[3], f[4] + o, 0.4 + i * 0.3, f[5], 0.22, [_c.r * 1.5, _c.g * 1.5, _c.b * 1.5], 0.28); }
      this.addArc(f[4], 1.05, f[5], Math.atan2(f[5] - f[3], f[4] - f[2]), 2.9, [_c.r * 1.4 + 0.3, _c.g * 1.4 + 0.3, _c.b * 1.4 + 0.3], 0.24, 11, 0.5);   // 冲刺落点弧光
      { // 冲刺拖影：沿路径 4 枚霓虹残影贴图错峰淡出 + 一条粗拖尾带（二次元速度感，贴图假光零光照）
        const dc = [_c.r * 1.5 + 0.2, _c.g * 1.5 + 0.2, _c.b * 1.5 + 0.2];
        for (let q = 0; q < 4; q++) { const u2 = q / 4;
          this.addSprite('burst', f[2] + (f[4] - f[2]) * u2, 1.05, f[3] + (f[5] - f[3]) * u2, 2.1 - q * 0.3, dc, 0.3, Math.atan2(f[5] - f[3], f[4] - f[2]), 3, 1.25, q * 0.03, 0.55 - q * 0.1); }
        this.addRibbon(f[2], 0.95, f[3], f[4], 0.95, f[5], 0.55, dc, 0.32);
      }
      this.addGround(f[4], f[5], 2.2, [_c.r * 1.2, _c.g * 1.2, _c.b * 1.2], 0.5);
      if (ev && f[1] === view.localId) ev('dash');
    } else if (k === 13) { if (ev) ev('banner' + f[1]); }
    else if (k === 14) { this.num(f[1], 2.4, f[2], '+' + f[3], 'heal'); }
    else if (k === 15) {
      this.charge(f[2], f[3], 3, [0.8, 0.9, 1.2], 0.12);
      this.addRingFx(f[2], f[3], 0.4, 4, 0.7, [1, 1, 1]);
      this.seg3(f[2], 0, f[3], f[2], 18, f[3], 0.9, [0.8, 0.9, 1.2], 0.7);
      if (ev) ev('level');
    } else if (k === 16) { this.num(f[1], 2.5, f[2], ['格挡', '闪避', '护盾', '破盾', '倒地', '阵亡'][f[3]] || '', 'txt'); }
    else if (k === 17) {   // [17, x, z, codeIndex, pickerId] 拾取道具：飘字 + 爆点光圈 + 音效事件
      const ci = f[3] | 0, pk = PICKUP[ci] || PICKUP[6], c = pk.c, x = f[1], z = f[2];
      this.num(x, 2.9, z, pk.t, 'txt', 0, 19, [pk.css, 'rgba(' + pk.rgb + ',.95)']);
      this.charge(x, z, 2.4, c, 0.12);
      this.addRingFx(x, z, 0.4, 3.2, 0.45, c);
      this.addFlashFx(x, z, 2.2, 0.25, [c[0] * 0.6, c[1] * 0.6, c[2] * 0.6]);
      this.burst(x, 1.0, z, 14, c, 4.5, 0.18, 0.6, 7);
      this.seg3(x, 0, z, x, 5, z, 0.3, [c[0] * 0.8, c[1] * 0.8, c[2] * 0.8], 0.3);
      if (ev) ev('pickup' + ci);
    } else if (k === 18) {   // [18, x, z, reactionIndex, mergedCount] 团队反应：合并飘字 + 元素爆点
      const ri = Math.min(REACTION.length - 1, Math.max(0, f[3] | 0)), rx = REACTION[ri], c = rx.c, x = f[1], z = f[2];
      const add = Math.max(1, f[4] | 0);
      // 同名反应同屏只留一个飘字并计数（「麻毒×12」），按序号分 6 条纵向槽位不重叠；窗口 0.9 秒续命
      const rt = this.rt || 0, dy = ((ri % 6) - 2.5) * 28;
      let rent = this.rxFloat[ri];
      if (rent && rt < rent.until && rent.el) {
        rent.n += add; rent.until = rt + 0.9; rent.el._holdUntil = rent.until;
        this.numRefresh(rent.el, x, 3.1, z, rx.t + (rent.n > 1 ? '×' + rent.n : ''), dy);
      } else {
        const elx = this.num(x, 3.1, z, rx.t + (add > 1 ? '×' + add : ''), 'txt', 0, 24, [rx.css, 'rgba(' + rx.rgb + ',.95)'], dy);
        if (elx) { elx._holdUntil = rt + 0.9; this.rxFloat[ri] = { el: elx, n: add, until: rt + 0.9 }; }
      }
      this.charge(x, z, 3.0, c, 0.12);
      this.addRingFx(x, z, 0.5, 4.2, 0.5, c);
      this.addFlashFx(x, z, 3, 0.3, [c[0] * 0.7, c[1] * 0.7, c[2] * 0.7]);
      this.burst(x, 1.1, z, 20, c, 6.5, 0.22, 0.7, 8);
      if (rx.arc) { for (let i = 0; i < 5; i++) { const an = (i / 5) * TAU + Math.random(); this.seg3(x, 1.1, z, x + Math.cos(an) * 2.6, 1.1 + (Math.random() - 0.5) * 1.6, z + Math.sin(an) * 2.6, 0.14, c, 0.22); } }
      if (ev) ev('reaction' + (ri % 8));   // 按反应类型发音效（8 种音色轮换），audio 侧同类 300ms + 全局上限节流
    } else if (k === 22) {   // [22, pid, x, z, tier, path] 每 10 级进化：光柱 + 光环 + 飘字
      const x = f[2], z = f[3], tier = f[4] | 0, P = view.players.get(f[1]);
      const dir = P ? evolutionOf(P.char).dirs[f[5] | 0] : null;
      _c.set(dir ? dir.color : '#ffd866');
      const c = [_c.r * 1.5, _c.g * 1.5, _c.b * 1.5];
      this.charge(x, z, 3.6, c, 0.14);
      this.addRingFx(x, z, 0.5, 5.5, 0.8, c);
      this.addFlashFx(x, z, 3.4, 0.4, c);
      this.seg3(x, 0, z, x, 20, z, 1.1, c, 0.9);
      this.burst(x, 1.2, z, 36, c, 7, 0.22, 1.0, 12);
      for (let q = 0; q < 8; q++) { const an = (q / 8) * TAU; this.seg3(x + Math.cos(an) * 3, 0.3, z + Math.sin(an) * 3, x, 2.6, z, 0.16, c, 0.5); }
      this.num(x, 3.6, z, (EVO_TIER_NAMES[tier] || '') + '进化' + (dir ? '·' + dir.name : ''), 'txt', 0, 26, [dir ? dir.color : '#ffd866', 'rgba(255,190,60,.95)']);
      if (ev) ev('legend');
    }
  }

  /* ------------------------------------------------------------ 每帧更新 */
  heal(o, P, ci, reason) {   // 自愈计数 + 日志：正常帧不刷，异常当帧修复并留痕（真机可查 R.modelHeal）
    o.healN = (o.healN || 0) + 1;
    const mh = this.modelHeal; mh.total++; mh.byReason[reason] = (mh.byReason[reason] || 0) + 1; mh.last = P.id + ':' + reason;
    console.warn('[model-heal]', P.id, ci, reason, o.healN);
  }
  rebuildRig(o, ci, evoTier = 0, evoPath = -1) {
    if (o.mat.userData.rim) o.mat.userData.rim.value.set(CHAR_ELEM[ci]);
    if (o.rig && o.rig.root) { o.group.remove(o.rig.root); disposeRig(o.rig); }
    o.rig = charRig(ci, o.mat, evoTier, evoPath); o.char = ci; o.evoTier = evoTier; o.evoPath = evoPath;
    o.meshN = 0; o.rig.root.traverse((m) => { if (m.isMesh) { m.frustumCulled = false; m.visible = true; o.meshN++; } });   // 玩家模型永不视锥剔除（最多 4 人，成本可忽略）
    o.group.add(o.rig.root);
  }
  updatePlayers(view, dt) {
    if (!Number.isFinite(dt) || dt < 0) dt = 0;
    const pv = this.pv; pv.length = 0;
    for (const o of this.players.values()) o.seen = false;
    for (const P of view.players.values()) {
      let o = this.players.get(P.id);
      const ci = clampChar(P.char);
      if (!o) {
        const group = new THREE.Group(), mat = playerMat(ci);   // 元素色边缘光勾轮廓
        const rig = charRig(ci, mat, P.evoTier | 0, P.evoPath == null ? -1 : P.evoPath); group.add(rig.root);
        // 护盾泡压淡（0.22→0.11）：圣骑士等浅色模型曾被 additive 泡洗白到看不见，只剩名牌在动
        const bubble = new THREE.Mesh(sph(1.25), new THREE.MeshBasicMaterial({ color: 0x7fd8ff, transparent: true, opacity: 0.08, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
        bubble.position.y = 1.05; bubble.frustumCulled = false; bubble.renderOrder = 6; group.add(bubble);   // 护盾泡再压淡 0.11→0.08，additive 假辉光不洗模型
        const label = document.createElement('div'); label.className = 'nm'; this.layer.appendChild(label);
        o = { group, rig, mat, bubble, label, char: ci, evoTier: P.evoTier | 0, evoPath: P.evoPath == null ? -1 : P.evoPath, ang: Number.isFinite(P.ang) ? P.ang : 0, flashT: 0, seen: true, txt: '', run: 0, healN: 0, missT: 0, meshN: 0 };
        rig.root.traverse((m) => { if (m.isMesh) { m.frustumCulled = false; o.meshN++; } });
        this.players.set(P.id, o); this.scene.add(group);
      }
      o.seen = true; o.missT = 0; pv.push(P);
      if (!Number.isFinite(P.x) || !Number.isFinite(P.z)) { P.x = Number.isFinite(P.tx) ? P.tx : (o.px || 0); P.z = Number.isFinite(P.tz) ? P.tz : (o.pz || 0); this.heal(o, P, ci, 'nan-pos'); }
      if (o.char !== ci || o.evoTier !== (P.evoTier | 0) || o.evoPath !== (P.evoPath == null ? -1 : P.evoPath)) this.rebuildRig(o, ci, P.evoTier | 0, P.evoPath == null ? -1 : P.evoPath);   // 进化形态变化（本机/队友）当帧重建模型
      // 自愈看门狗：模型组/骨架被任何路径摘掉、隐藏或矩阵 NaN 时当帧补回，绝不留「名牌在、模型没了」的半成品
      if (o.group.parent !== this.scene) { this.scene.add(o.group); this.heal(o, P, ci, 'detached'); }
      if (!o.rig || !o.rig.root || o.rig.root.parent !== o.group || !(o.meshN >= 6)) { this.rebuildRig(o, ci, P.evoTier | 0, P.evoPath == null ? -1 : P.evoPath); this.heal(o, P, ci, 'rig'); }
      if (!o.group.visible || !o.rig.root.visible) this.heal(o, P, ci, 'hidden');
      o.group.visible = true; o.rig.root.visible = true;
      if (!Number.isFinite(o.ang) || !Number.isFinite(o.run) || !Number.isFinite(o.rig.ph)) { o.ang = Number.isFinite(P.ang) ? P.ang : 0; o.run = 0; o.rig.ph = 0; this.heal(o, P, ci, 'nan-anim'); }
      const gp = o.group.position, gr = o.group.rotation, gs = o.group.scale;
      if (!Number.isFinite(gp.x + gp.y + gp.z + gr.x + gr.y + gr.z + gs.x) || gs.x <= 0) this.heal(o, P, ci, 'nan-matrix');   // 位置/旋转/缩放下面每帧重写，NaN 当帧即被覆盖
      const down = !(P.flags & 1), ch = !!(P.flags & 2);
      // 实测位移 → 移速 + 移动方向；跑动时朝移动方向平滑转身，停下后转回模拟朝向
      const mv = o.px != null && Number.isFinite(o.px) && dt > 0, vx = mv ? (P.x - o.px) / dt : 0, vz = mv ? (P.z - o.pz) / dt : 0;
      let sp = Math.hypot(vx, vz); if (!Number.isFinite(sp) || sp > 60) sp = 0;   // 瞬移/重连跳变不算跑速，防 run 毒化
      o.px = P.x; o.pz = P.z;
      o.run += (clamp(sp / 5, 0, 1) - o.run) * Math.min(1, dt * 10);
      const moving = sp > 1.2 && !down, tgt = moving ? Math.atan2(vz, vx) : (Number.isFinite(P.ang) ? P.ang : o.ang);
      let da = tgt - o.ang; da = Math.atan2(Math.sin(da), Math.cos(da)); o.ang += da * Math.min(1, dt * (moving ? 12 : 8));
      o.group.position.set(P.x, down ? 0.4 : 0, P.z); o.group.rotation.set(0, -o.ang, down ? 1.45 : 0); o.group.scale.setScalar(1.38 * (1 + 0.045 * (P.evoTier | 0)));   // 进化体型逐阶变大
      if (o.atkT !== o.seenAtkT) { o.seenAtkT = o.atkT; if (this.t - (o.swingT == null ? -9 : o.swingT) > 0.36) o.swingT = this.t; }
      const swingAge = this.t - (o.swingT == null ? -9 : o.swingT);
      charAnim(o.rig, this.t + P.id * 0.9, o.run, dt, down ? -1 : swingAge < 0.42 ? swingAge / 0.42 : -1, dt > 0 ? da * Math.min(1, dt * (moving ? 12 : 8)) / dt : 0, down ? -1 : (this.t - (o.dashT == null ? -9 : o.dashT)) < 0.38 ? (this.t - o.dashT) / 0.38 : -1);   // 转身角速度喂披风惯性   // 挥砍 0.42s 三段，与出手弧光/命中爆点同拍
      // 脚下扬尘：每迈一步在身后脚侧喷一小团（走粒子池，发射频率随画质档位粒子上限浮动）
      if (moving && o.run > 0.45) {
        o.dust = (o.dust || 0) + dt * (8 + this.pcap * 0.012) * o.run;
        if (o.dust >= 1) {
          o.dust = 0; const side = Math.sin(o.rig.ph) > 0 ? 0.17 : -0.17, ux = vx / sp, uz = vz / sp;
          this.burst(P.x - ux * 0.24 - uz * side, 0.1, P.z - uz * 0.24 + ux * side, 2, [0.5, 0.44, 0.34], 1.1, 0.2, 0.5, 1.3);
        }
      }
      // 职业元素氛围（待机少量、跑动 / 攻击更密；按画质档位减量）
      if (!down && Math.hypot(P.x - this.cx, P.z - this.cz) < 24) this.aura(o, P, dt, moving, this.t - (o.atkT || -9) < 0.35, sp > 0 ? vx / sp : 1, sp > 0 ? vz / sp : 0);   // 特效 LOD：远处玩家不发氛围粒子
      // 无敌（出生/冲刺/星星/复活）只做 emissive 闪烁提示，模型整组永不隐藏——
      // 旧版一半时间 group.visible=false，真机上就是「名牌血条在动、看不到队友人」
      const invBlink = !down && (P.flags & 16) && ((this.t * 10) & 1);
      o.bubble.visible = (P.flags & 8) !== 0; if (o.bubble.visible) o.bubble.scale.setScalar(1 + Math.sin(this.t * 5) * 0.05);
      if (o.flashT > 0) { o.flashT -= dt; o.mat.emissive.setRGB(0.9, 0.1, 0.1); }
      else if (invBlink) o.mat.emissive.setRGB(0.55, 0.55, 0.6);
      else if (down) o.mat.emissive.setRGB(0.05, 0.05, 0.08);
      else o.mat.emissive.setRGB(ch ? 0.24 : 0.1, ch ? 0.24 : 0.1, ch ? 0.34 : 0.14);
      _c.set(CHARS[ci].color);
      const me = P.id === view.localId, k = down ? 0.12 : me ? 0.4 : 0.24;   // 脚下光圈：自己 1.1 → 0.4，队友 0.7 → 0.24（角色色细环，不糊脚）
      this.addDisc('ring', P.x, P.z, me ? 1.05 : 0.9, _c.r * k, _c.g * k, _c.b * k, 0.07);
      if (this.rune && this.nrune < 8 && !down) {   // 元素光圈：canvas 贴图（双环+菱晶）additive 假辉光，慢转，透明度克制
        put(this.rune, this.nrune, P.x, 0.055, P.z, -this.t * 0.7 - P.id, me ? 1.5 : 1.3, 1, me ? 1.5 : 1.3);
        rgb(this.rune, this.nrune, _c.r * 0.32, _c.g * 0.32, _c.b * 0.32); this.nrune++;
      }
      if (down) this.addDisc('disc', P.x, P.z, 2.2, 0.08, 0.008, 0.012, 0.05);   // 倒地红圈：0.25/0.02/0.03 → 0.08/0.008/0.012
      // 头顶名牌：倒地 → 「✚ 倒地 N 秒」（可救，N 为流血倒计时）；引导复活 → 「救援中 N%」（位 5/6 与高位来自 sim.js 的 pflags）
      const evoTxt = (P.evoTier | 0) > 0 ? ' · ' + EVO_TIER_NAMES[P.evoTier] + ((evolutionOf(ci).dirs[P.evoPath] || {}).name ? '·' + evolutionOf(ci).dirs[P.evoPath].name : '') : '';
      const txt = (P.name || '') + ' · ' + CHARS[ci].name + evoTxt + (down ? (P.flags & 32 ? ' · ✚ 倒地 ' + ((P.flags >> 16) & 63) + ' 秒' : ' · 阵亡') : (P.flags & 64) ? ' · 救援中 ' + ((P.flags >> 8) & 127) + '%' : ch ? ' · 选卡中' : '');
      if (txt !== o.txt) { o.txt = txt; o.label.textContent = txt; o.label.className = 'nm' + (me ? ' me' : '') + (down ? ' dn' : ''); }
      const s = this.project(P.x, 2.75, P.z); o.label.style.transform = 'translate(' + s[0].toFixed(1) + 'px,' + s[1].toFixed(1) + 'px) translate(-50%,-100%)';
    }
    for (const [id, o] of this.players) if (!o.seen) {   // 删除宽限 2.5 秒：view 临时缺席时模型保持可见，超时才真删（防客人端房主忽隐）
      o.missT = (o.missT || 0) + dt;
      if (o.missT > 2.5) { this.scene.remove(o.group); disposeRig(o.rig); o.label.remove(); this.players.delete(id); }
    }
  }

  updateEnemies(view) {
    const ec = this.ec, pv = this.pv, t = this.t, corpses = view.corpses; let ne = 0;
    this.enemyN = view.enemies.size;
    const cull = this.perfOpts.cull && this.showcase < 0;   // 离屏敌人不渲染（实例化批次内紧缩）
    const vx0 = this.cx - this.hw - 5, vx1 = this.cx + this.hw + 5, vz0 = this.cz - this.hd * 1.25 - 5, vz1 = this.cz + this.hd * 0.85 + 5;
    ec.fill(0);
    let ns = 0, nb = 0; const mm = view.time / 60;
    for (const e of view.enemies.values()) {
      if (cull && (e.x < vx0 || e.x > vx1 || e.z < vz0 || e.z > vz1)) continue;   // 离屏跳过：不占顶点/片元/阴影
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
        if (e.flags & 32) { const pp = 0.85 + Math.sin(t * 6 + e.id * 2.3) * 0.25; r *= 0.55; g *= 1.65 * pp; b *= 0.5; if (Math.random() < 0.06 * this.loadK) this.burst(e.x + (Math.random() - 0.5) * 0.7, 1.1 * s, e.z + (Math.random() - 0.5) * 0.7, 1, [0.4, 1.45, 0.3], 0.35, 0.16, 0.75, 1.1); }   // 中毒感染：霓虹绿变色脉动+头顶冒毒泡升腾
      }
      if (big > 1) { r *= 1.3; g *= 1.1; b *= 0.6; }
      if (e.flash > 0) { const f = 3.4 - (1 - e.flash / 0.11) * 1.1; r = f; g = f; b = f; }   // 闪白更亮更干脆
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
        this.addDisc('ring', e.x, e.z, rad * 1.5, 0.22, 0.16, 0.05, 0.05);   // 精英光环：0.5/0.38/0.1 → 0.22/0.16/0.05（细金环即可）
      }
    }
    // 尸体：向后倒下 → 贴地 → 缩小消失（Boss 倒下更慢并伴随碎裂闪光）
    for (let c = 0; c < corpses.length; c++) {
      const k = corpses[c];
      if (cull && (k.x < vx0 || k.x > vx1 || k.z < vz0 || k.z > vz1)) continue;
      const ty = k.type | 0, m = this.em[ty], i = ec[ty], an = ENEMY_ANIM[ty] || ENEMY_ANIM[0];
      if (!m || i >= m.instanceMatrix.count) continue;
      ec[ty] = i + 1;
      const u = Math.min(1, k.t / k.dur), fall = Math.min(1, u / 0.45), ease = 1 - (1 - fall) * (1 - fall);
      const shrink = u < 0.5 ? 1 : Math.max(0.02, 1 - (u - 0.5) / 0.5), s = k.big * shrink;
      const lean = ease * 1.45, pop = Math.sin(Math.min(1, u / 0.45) * Math.PI) * 0.25 * k.big, f = 2.2 - u * 1.4;   // 向后仰倒
      putE(m, i, k.x, (an[4] || 0) * (1 - ease) + pop + Math.sin(fall * Math.PI) * 0.35 * k.big, k.z, -k.ang, lean, k.side * ease * 0.25, s, s * (1 - ease * 0.12), s);
      rgb(m, i, f, f * (0.8 + 0.2 * u), f * (0.8 + 0.2 * u));
      const rad = ENEMIES[ty].r * s;
      if (ns < MAXE + 8) put(this.shadow, ns++, k.x, 0.03, k.z, 0, rad * 1.2, 1, rad * 1.2);
      if (k.boss && !k.done && u > 0.25) { k.done = 1; this.burst(k.x, 1.6, k.z, 26, DEATH_RGB[ty] || DEATH_RGB[0], 7, 0.34, 0.9, 9); this.addRingFx(k.x, k.z, 0.6, 5, 0.5, [1, 0.85, 0.4]); this.shake('bossdie'); }
    }
    for (let i = 0; i < this.em.length; i++) done(this.em[i], ec[i]);
    done(this.elite, ne);
    done(this.shadow, ns); done(this.bar, nb);
  }

  updateWorld(F, view) {
    const t = this.t; let n = 0, nm = 0, nb = 0, nd = 0, na = 0, nfb = 0, nfh = 0;
    const haloAt = (x, y, z, sc, r, g, b) => { if (nfh >= 96) return; _o.position.set(x, y, z); _o.quaternion.copy(this.camera.quaternion); _o.scale.setScalar(sc); _o.updateMatrix(); this.fhalo.setMatrixAt(nfh, _o.matrix); rgb(this.fhalo, nfh, r, g, b); nfh++; };   // additive 精灵假辉光
    for (let i = 0; i < F.nB; i++) { const a = i * 5, k = F.B[a + 4], s = k ? 0.42 : 0.3; put(this.orb, n, F.B[a] + F.B[a + 2] * view.lag * (view.remote ? 1 : 0), 1.0, F.B[a + 1] + F.B[a + 3] * view.lag * (view.remote ? 1 : 0), 0, s); rgb(this.orb, n, k ? 1.6 : 1.5, k ? 0.35 : 0.25, k ? 0.2 : 1.2); n++; }
    for (let i = 0; i < F.nJ; i++) {
      if (n >= 400) break;
      const a = i * 6, k = F.J[a], x = F.J[a + 1], z = F.J[a + 2], vx = F.J[a + 3], vz = F.J[a + 4], y = F.J[a + 5], ry = -Math.atan2(vz, vx);
      if (k === 1) {   // 追踪导弹：抛物弧线高度 + 俯仰 + 尾焰粒子（纯表现层）
        let bd = 12; for (let q = 0; q < this.pv.length; q++) { const Q = this.pv[q], dq = Math.hypot(x - Q.x, z - Q.z); if (dq < bd) bd = dq; }
        const u = bd / 12, sl = Math.cos(u * Math.PI) * 0.445, hy = 1.2 + Math.sin(u * Math.PI) * 1.7, sp = Math.hypot(vx, vz) || 1;   // 弧线高度及其斜率
        if (nm < 48) { this.spin(this.missile, nm, x, hy, z, ry, Math.atan(sl), 0, 1); nm++; }
        this.addRibbon(x - vx * 0.09, hy - sl * sp * 0.09, z - vz * 0.09, x, hy, z, 0.22, [0.85, 0.38, 0.08], 0.24);   // 火焰拖尾条带
        haloAt(x, hy, z, 0.85, 0.5, 0.22, 0.05);
        if (Math.random() < 0.55 * this.loadK) this.burst(x - (vx / sp) * 0.5, hy, z - (vz / sp) * 0.5, 1, [1.25, 0.55, 0.15], 0.7, 0.15, 0.36, 1.0);   // 拖尾火焰粒子
      }
      else if (k === 2) { if (nb < 40) { put(this.boom, nb, x, 1.1, z, t * 22 + i); rgb(this.boom, nb, 1.15, 1.25, 1.05); nb++; }
        this.addRibbon(x - vx * 0.07, 1.1, z - vz * 0.07, x, 1.1, z, 0.3, [0.22, 0.75, 0.3], 0.26);   // 游侠风拖尾条带
        if (Math.random() < 0.3 * this.loadK) this.burst(x, 1.15, z, 1, [0.5, 1.25, 0.45], 0.8, 0.12, 0.4, 1.2); }   // 风叶粒子
      else if (k === 3) { if (nd < 80) { put(this.dagger, nd, x, 1.0, z, ry); rgb(this.dagger, nd, 1.35, 1.15, 1.25); nd++; }
        this.addRibbon(x - vx * 0.08, 1.0, z - vz * 0.08, x, 1.0, z, 0.17, [0.85, 0.2, 0.38], 0.2);   // 影刃绯红拖尾条带
        this.addSeg(x, 1.0, z, x - vx * 0.05, 1.0, z - vz * 0.05, 0.09, 1.2, 0.85, 1.0); }   // 刃口亮芯
      else if (k === 4) { if (na < 40) { put(this.axe, na, x, y + 1.0, z, t * 16 + i); rgb(this.axe, na, 1.2, 1.1, 1.0); na++; }
        this.addRibbon(x - vx * 0.06, y + 1.0, z - vz * 0.06, x, y + 1.0, z, 0.34, [0.8, 0.45, 0.12], 0.24);
        if (this.q.tier !== 'smooth') this.addDisc('disc', x, z, 1.0, 0.13, 0.06, 0.018, 0.05); }   // 飞斧：地面旋影减淡
      else { put(this.orb, n, x, k === 5 ? 2.2 : 1.0, z, 0, k === 5 ? 0.16 : 0.24); rgb(this.orb, n, k === 5 ? 0.7 : 1.8, k === 5 ? 1.5 : 0.9, k === 5 ? 1.9 : 0.3);
        this.addRibbon(x - vx * 0.06, k === 5 ? 2.2 : 1.0, z - vz * 0.06, x, k === 5 ? 2.2 : 1.0, z, 0.15, k === 5 ? [0.2, 0.6, 0.85] : [0.95, 0.5, 0.14], 0.2);   // 无人机/炮塔弹拖尾
        haloAt(x, k === 5 ? 2.2 : 1.0, z, 0.55, k === 5 ? 0.15 : 0.5, k === 5 ? 0.4 : 0.26, k === 5 ? 0.55 : 0.08); }
      n++;
    }
    done(this.orb, n); done(this.missile, nm); done(this.boom, nb); done(this.dagger, nd); done(this.axe, na);
    n = 0; let h = 0, c = 0, co = 0, nh = 0, nmg = 0, nbm = 0, nxp = 0, nst = 0, nsd = 0, ni = 0;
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
          const hs = 0.48 + tier * 0.08 + Math.sin(t * 5 + i) * 0.05;
          _o.position.set(x, y2, z); _o.quaternion.copy(this.camera.quaternion); _o.scale.setScalar(hs); _o.updateMatrix(); this.halo.setMatrixAt(nh, _o.matrix); rgb(this.halo, nh, cr * 0.3, cg * 0.3, cb * 0.3); nh++;   // 经验宝石光晕减淡 0.5→0.3
        }
        n++;
      } else if (v === -3) { if (co < 40) put(this.coin, co++, x, 0.5, z, t * 5 + i); }
      else {
        // 道具：-1 回血 / -2 宝箱 / -10 磁铁 / -11 炸弹 / -12 双倍经验 / -13 无敌星 / -14 加速；未知负数一律兜底成宝箱
        const ci = v === -1 ? 0 : v === -10 ? 1 : v === -11 ? 2 : v === -12 ? 3 : v === -13 ? 4 : v === -14 ? 5 : 6, pk = PICKUP[ci], pc = pk.c;
        const bob = 0.72 + Math.sin(t * 3.2 + i) * 0.14, ry = t * 1.6 + i, pu = 0.8 + Math.sin(t * 4 + i) * 0.2;
        if (ci === 0) { if (h < 12) put(this.heart, h++, x, bob, z, ry); }
        else if (ci === 6) { if (c < 8) put(this.chest, c++, x, 0, z, Math.sin(t * 0.8 + i) * 0.35); }
        else if (ci === 1) { if (nmg < 12) put(this.pMagnet, nmg++, x, bob + 0.28, z, ry, 1.25); }
        else if (ci === 2) { if (nbm < 12) { put(this.pBomb, nbm, x, bob + 0.1, z, ry, 1.25); put(this.pSpark, nbm, x + Math.cos(ry) * 0.15, bob + 0.63, z - Math.sin(ry) * 0.15, 0, 0.7 + Math.abs(Math.sin(t * 17 + i)) * 0.7); nbm++; } }
        else if (ci === 3) { if (nxp < 12) put(this.pXp2, nxp++, x, bob, z, ry, 1.2); }
        else if (ci === 4) { if (nst < 12) put(this.pStar, nst++, x, bob + 0.05, z, ry, 1.2); }
        else if (nsd < 12) put(this.pSpeed, nsd++, x, bob + 0.05, z, ry, 1.2);
        // 地面光圈 + 光晕（道具色环收细、填充压到极淡）
        this.addDisc('ring', x, z, 0.62 * pu, pc[0] * 0.26, pc[1] * 0.26, pc[2] * 0.26, 0.06);   // 道具光环：小环再收细压淡
        this.addDisc('disc', x, z, 1.1, pc[0] * 0.05 * pu, pc[1] * 0.05 * pu, pc[2] * 0.05 * pu, 0.05);   // 道具底部光晕：透明中心再压
        // 头顶图标：Sprite 池（上限 24），贴图加载失败就隐藏
        if (ni < 24) {
          const s = this.icoSprites[ni++], it = this.iconTex(pk.icon);
          if (it.ok && it.tex) { if (s.material.map !== it.tex) { s.material.map = it.tex; s.material.needsUpdate = true; } s.visible = true; s.position.set(x, bob + 1.3, z); s.scale.setScalar(1.05 + Math.sin(t * 4 + i) * 0.06); }
          else s.visible = false;
        }
      }
    }
    done(this.gem, n); done(this.heart, h); done(this.coin, co); done(this.chest, c); done(this.halo, nh);
    done(this.pMagnet, nmg); done(this.pBomb, nbm); done(this.pSpark, nbm); done(this.pXp2, nxp); done(this.pStar, nst); done(this.pSpeed, nsd);
    this.hideIcons(ni);
    let nw = 0, nf = 0;
    const hiQ = this.q.tier === 'ultra';
    for (let i = 0; i < F.nZ; i++) {
      const a = i * 5, k = F.Z[a], x = F.Z[a + 1], z = F.Z[a + 2], r = F.Z[a + 3], f = F.Z[a + 4];
      if (k === 1) {
        this.edge(x, z, r, 0.38 * f, 0.24 * f, 0.06 * f, t * 1.3 + i); this.addDisc('disc', x, z, r, 0.09 * f, 0.032 * f, 0.008 * f, 0.07);   // 火焰地面：边缘火环+透明中心焦光（再压）
        if (nw < 48) { const hw = 0.8 + f * 1.0 + Math.sin(t * 14 + i) * 0.12; put(this.wall, nw, x, 0.05, z, t * 1.5 + i, r, hw, r); rgb(this.wall, nw, 0.62 * f, 0.28 * f, 0.07 * f); nw++; }   // 火墙压低压淡，火球头领衔
        { // 法师火球：骑火墙边缘的火球头（分层球+假辉光+火焰拖尾条带+火星），数量随负载/画质 LOD
          const nBall = Math.round((hiQ ? 9 : this.q.tier === 'balanced' ? 7 : 5) * (0.5 + 0.5 * this.loadK));
          for (let q = 0; q < nBall && nfb < 96; q++) {
            const a = (q / nBall) * TAU + t * 1.1 + i, bx = x + Math.cos(a) * r, bz = z + Math.sin(a) * r;
            const bs = (0.95 + f * 0.65) * (1 + Math.sin(t * 16 + q * 2.1) * 0.12);   // 火球头加大，远景可辨
            this.spin(this.fireb, nfb, bx, 1.05, bz, -a, 0, t * 9 + q, bs); nfb++;
            haloAt(bx, 1.05, bz, 1.7 * bs, 0.5, 0.22, 0.05);
            this.addRibbon(bx - Math.cos(a) * 0.85, 1.0, bz - Math.sin(a) * 0.85, bx, 1.05, bz, 0.3 * bs, [0.9, 0.4, 0.08], 0.22);   // 火球拖尾火焰
            if (Math.random() < 0.35 * this.loadK) this.burst(bx, 1.05, bz, 1, [1.35, 0.6, 0.12], 1.2, 0.16, 0.42, 3.5);   // 拖尾火焰粒子
          }
        }
        if (hiQ && Math.random() < 0.5) { const an = Math.random() * TAU; this.burst(x + Math.cos(an) * r, 0.3, z + Math.sin(an) * r, 1, [1, 0.6, 0.15], 0.5, 0.14, 0.4, 5); }   // 沿火墙上升的火星（仅精美档）
      }
      else if (k === 2) {   // 瘟疫蔓延：透明中心+霓虹双边缘+毒液翻滚气泡+升腾粒子，蔓延脉动扩散
        const a2 = Math.min(1, f * 4), spread = 0.82 + Math.sin(t * 2.6 + i * 1.7) * 0.1;   // 蔓延呼吸扩散
        this.addDisc('disc', x, z, r * spread, 0.012 * a2, 0.055 * a2, 0.012 * a2, 0.06);   // 中心极淡，不糊屏
        this.edge(x, z, r * spread, 0.16 * a2, 0.85 * a2, 0.16 * a2, -t * 0.9 + i);   // 外圈霓虹绿边缘（edge 内钳制 AURA_EDGE）
        this.edge(x, z, r * 0.68 * spread, 0.1 * a2, 0.6 * a2, 0.1 * a2, t * 1.4 + i, 8);   // 内圈反向转动，蔓延流动感
        for (let q = 0; q < (hiQ ? 6 : 3) && nf < 96; q++) {   // 毒液翻滚气泡球：环绕漂移+上下翻滚+呼吸胀缩
          const an = t * (0.7 + q * 0.16) + i * 2.1 + q * 1.05, rr = r * (0.28 + (q % 3) * 0.22) * spread;
          const bob = Math.sin(t * 3.4 + i + q * 2.2), bs = r * (0.21 - (q % 3) * 0.035) * (1 + bob * 0.22), gk = a2 * (0.026 + (q % 3) * 0.009) * this.loadK;   // 雾球压淡防糊屏，翻滚感靠运动不靠浓度
          put(this.fogb, nf, x + Math.cos(an) * rr, 0.32 + (q % 3) * 0.3 + bob * 0.16, z + Math.sin(an) * rr, an, bs, bs * (0.62 + bob * 0.14), bs);
          rgb(this.fogb, nf, 0.28 * gk, 1.25 * gk, 0.22 * gk); nf++;
        }
        // 毒雾升腾粒子 + 气泡贴图上浮（随负载节流）
        if (Math.random() < 0.55 * this.loadK) { const an = Math.random() * TAU, br = r * Math.sqrt(Math.random()) * 0.85;
          this.burst(x + Math.cos(an) * br, 0.25, z + Math.sin(an) * br, 1, [0.4, 1.5, 0.3], 0.3, 0.15, 0.95, 0.7); }
        if (Math.random() < 0.16 * this.loadK) { const an = Math.random() * TAU, br = r * (0.3 + Math.random() * 0.55);
          this.addSprite('flame', x + Math.cos(an) * br, 0.55, z + Math.sin(an) * br, 1.15, [0.35, 1.45, 0.28], 0.7, an, 1.6, 1.5, 0, 0.5); }   // 绿色毒焰舌升腾
      }
      else { const a2 = Math.min(1, f * 4); this.edge(x, z, r, 0.3 * a2, 0.14 * a2, 0.035 * a2, t * 0.8 + i); this.addDisc('disc', x, z, r, 0.1 * a2, 0.042 * a2, 0.009 * a2, 0.06); }   // 余烬地面：橙红边缘环+透明中心（再压）
    }
    done(this.wall, nw); done(this.fogb, nf); done(this.fireb, nfb); done(this.fhalo, nfh);
    let nt = 0, nsp = 0;
    for (let i = 0; i < F.nU; i++) {
      const a = i * 6, k = F.U[a + 1], y = 0.3 + Math.sin(t * 5 + i) * 0.15;
      if (k === 0) { if (nt < 16) put(this.turret, nt++, F.U[a + 2], 0, F.U[a + 3], -F.U[a + 4]); }
      else { if (nsp < 16) put(this.spirit, nsp++, F.U[a + 2], y, F.U[a + 3], -F.U[a + 4]); this.addDisc('disc', F.U[a + 2], F.U[a + 3], 0.85, 0.16, 0.1, 0.28, 0.05); }   // 元素灵地面光减淡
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
              // 剑光拖尾：沿轨道弧线的三段渐细光带（外圈宽亮 + 亮芯），进化后偏金
              const mx = (sx0 + sx1) / 2, mz = (sz0 + sz1) / 2, tr = ev ? 1.25 : 0.5, tg = ev ? 1.0 : 0.85, tb = ev ? 0.4 : 1.2;
              this.addSeg(sx0, sy, sz0, mx, sy + 0.03, mz, 0.52, tr, tg, tb);
              this.addSeg(mx, sy + 0.03, mz, sx1, sy + 0.06, sz1, 0.28, tr * 0.5, tg * 0.5, tb * 0.5);
              this.addSeg(sx0, sy, sz0, mx, sy + 0.03, mz, 0.14, 1.3, 1.4, 1.6);
              if (this.q.tier !== 'smooth') this.addDisc('disc', sx0, sz0, 0.9, tr * 0.17, tg * 0.17, tb * 0.17, sy - 0.3);   // 飞剑地面反光减淡
              if (Math.random() < 0.22 * this.loadK) this.burst(sx0, sy, sz0, 1, [0.55, 0.95, 1.4], 1.4, 0.11, 0.3, 1.6);   // 剑尖剑气火花
            }
          }
        } else if (w.id === 'ward') {
          const R = wardRadius(s), a0 = wardAngle(s, t), sc = Math.sqrt(s.area);
          this.addDisc('ring', x, z, R * 1.12, 0.2, 0.16, 0.05, 0.06);   // 圣光地面环（淡）
          for (let i = 0; i < s.n && nw < 24; i++) { const a = a0 + (i * TAU) / s.n, wx = x + Math.cos(a) * R, wz = z + Math.sin(a) * R;
            put(this.ward, nw, wx, 1.05, wz, -a, sc * 1.2); rgb(this.ward, nw, 0.72, 0.6, 0.34); nw++;
            this.addRibbon(x + Math.cos(a - 0.42) * R, 1.05, z + Math.sin(a - 0.42) * R, wx, 1.05, wz, 0.2, [0.55, 0.42, 0.12], 0.22);   // 圣盾轨迹条带
            if (Math.random() < 0.18 * this.loadK) this.burst(wx, 0.5, wz, 1, [1.3, 1.1, 0.45], 0.5, 0.1, 0.6, 2.6); }   // 圣光光尘
        } else if (w.id === 'laser') {
          const L = laserLen(s), a0 = laserAngle(s, t), k = s.ev ? 1 : 0.7, pu = 0.85 + Math.sin(t * 30) * 0.15;
          for (let b = 0; b < s.n; b++) {
            const a = a0 + (b * TAU) / s.n, dx = Math.cos(a), dz = Math.sin(a), s0 = s.ev ? -L : 0;
            // 两层：细亮白芯 + 粗的彩色外晕（外晕带呼吸）
            this.addSeg(x + dx * s0, 1.05, z + dz * s0, x + dx * L, 1.05, z + dz * L, 0.1, 1.6 * k * pu, 1.9 * k * pu, 2.0 * k * pu);
            this.addSeg(x + dx * s0, 1.05, z + dz * s0, x + dx * L, 1.05, z + dz * L, 0.55 * pu, 0.045 * k, 0.16 * k, 0.27 * k);   // 雷电环外晕收窄压淡
          }
        } else if (w.id === 'frost') {
          const R = frostRadius(s), p = 0.85 + Math.sin(t * 3) * 0.08, hi = this.q.tier === 'ultra';
          this.addDisc('disc', x, z, R, 0.018 * p, 0.06 * p, 0.11 * p, 0.05);   // 冰霜领域：透明中心淡填充（再压 1/3）
          this.edge(x, z, R, 0.15, 0.48, 0.78, t * 0.6);   // 冰霜领域：边缘环+转动刻度（白分量 0.22→0.15）
          if (hi) for (let i = 0; i < 6; i++) { const a = t * 0.6 + (i * TAU) / 6; this.addSeg(x + Math.cos(a) * R * 0.55, 0.07, z + Math.sin(a) * R * 0.55, x + Math.cos(a) * R * 0.95, 0.07, z + Math.sin(a) * R * 0.95, 0.07, 0.08, 0.2, 0.32); }   // 内圈冰晶刻线（淡纹理）：仅精美档（原 0.2/0.5/0.7 → 压低）
          if (hi) for (let i = 0; i < 6; i++) {   // 慢转雪花刻度（精美档才有）：贴边缘的 V 形冰晶纹理慢转
            const a = t * 0.25 + (i * TAU) / 6, ir = R * 0.88, or2 = R * 0.97;
            this.addSeg(x + Math.cos(a) * ir, 0.07, z + Math.sin(a) * ir, x + Math.cos(a + 0.35) * or2, 0.07, z + Math.sin(a + 0.35) * or2, 0.06, 0.07, 0.19, 0.3);
            this.addSeg(x + Math.cos(a) * or2, 0.07, z + Math.sin(a) * or2, x + Math.cos(a - 0.35) * ir, 0.07, z + Math.sin(a - 0.35) * ir, 0.06, 0.07, 0.19, 0.3);
          }
          for (let i = 0; i < (hi ? 10 : 4) && nk < 96; i++) {   // 冰刺：从地面升起、缓慢生长回缩（流畅档 10 → 4 根）
            const a = (i * TAU) / (hi ? 10 : 4) + Math.floor(t * 0.6 / (TAU / 6)) * 0.7 + i * 0.61, rr = R * (0.5 + ((i * 0.37) % 1) * 0.42), cyc = (t * 0.45 + i * 0.37) % 1, g = Math.sin(cyc * Math.PI), hs = (0.45 + ((i * 0.53) % 1) * 0.75) * g * (s.ev ? 1.3 : 1), bs = (0.75 + ((i * 0.29) % 1) * 0.5) * (0.4 + 0.6 * g);
            this.spin(this.spike, nk, x + Math.cos(a) * rr, 0, z + Math.sin(a) * rr, -a, 0, -0.32, bs, hs); rgb(this.spike, nk, 0.62 + g * 0.4, 0.92 + g * 0.4, 1.12 + g * 0.45); nk++;   // 冰刺自体亮度压低（0.75/1.05/1.35 → 0.62/0.92/1.12）
          }
        } else if (w.id === 'drone') {
          const a0 = droneAngle(t);
          for (let i = 0; i < s.n && nd < 32; i++) { const a = a0 + (i * TAU) / s.n; put(this.drone, nd, x + Math.cos(a) * 2.2, 2.7 + Math.sin(t * 4 + i) * 0.12, z + Math.sin(a) * 2.2, t * 6 + i); this.addDisc('disc', x + Math.cos(a) * 2.2, z + Math.sin(a) * 2.2, 0.45, 0.06, 0.18, 0.24, 0.05); nd++; }
        }
      }
    }
    done(this.sword, ns); done(this.ward, nw); done(this.drone, nd); done(this.spike, nk);
  }

  updateTransients(dt) {
    /* 过曝抑制：本帧叠加层越多（圆盘 / 光环 / 线段 / 粒子），每一层越暗；同时按画质档位限制同时存在的叠加层数，保证角色轮廓始终可辨 */
    const cap = this.fxCap = this.pcap >= 900 ? 40 : this.pcap >= 600 ? 28 : 18, load = this.ndisc + this.nring + (this.ns >> 2) + (this.pn >> 1) + this.sprites.length * 0.35 + this.arcs.length * 0.5 + this.ults.length * 1.2;   // 贴图精灵/刀光/序列帧也计入过曝负载
    this.fxDim = clamp(1 - load / (cap * 1.85), 0.27, 1) * 0.78 * (0.55 + 0.45 * this.loadK);   // 叠加越密每层越暗 + 负载收缩，保轮廓
    for (let i = this.segs.length - 1; i >= 0; i--) {
      const s = this.segs[i]; s.life -= dt;
      if (s.life <= 0) { this.segs[i] = this.segs[this.segs.length - 1]; this.segs.pop(); if (this.segPool.length < 300) this.segPool.push(s); continue; }
      if (this.segs.length > cap) continue;   // 超出同时层数上限的线段直接不画
      const f = (s.life / s.max) * this.fxDim; this.addSeg(s.x0, s.y0, s.z0, s.x1, s.y1, s.z1, s.w, s.r * f, s.g * f, s.b * f);
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i]; r.life -= dt;
      if (r.life <= 0) { this.rings[i] = this.rings[this.rings.length - 1]; this.rings.pop(); if (this.ringPool.length < 200) this.ringPool.push(r); continue; }
      if (this.rings.length > cap) continue;   // 同上
      const f = (r.life / r.max) * this.fxDim, k = 1 - r.life / r.max; this.addDisc('ring', r.x, r.z, r.r0 + (r.r1 - r.r0) * k, r.c[0] * f, r.c[1] * f, r.c[2] * f, 0.09);
    }
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const r = this.flashes[i]; r.life -= dt;
      if (r.life <= 0) { this.flashes[i] = this.flashes[this.flashes.length - 1]; this.flashes.pop(); if (this.flashPool.length < 200) this.flashPool.push(r); continue; }
      if (this.flashes.length > cap) continue;   // 同上
      const f = (r.life / r.max) * this.fxDim * 1.2; this.addDisc('disc', r.x, r.z, r.r * (1.15 - 0.3 * f), Math.min(r.c[0] * f, WHITE_FX), Math.min(r.c[1] * f, WHITE_FX), Math.min(r.c[2] * f, WHITE_FX), 0.1);   // 瞬时爆闪填充白光封顶 0.28，不糊成白团
    }
    let n = 0;
    for (let i = 0; i < this.pts.length; i++) {
      const p = this.pts[i]; if (p.life <= 0) continue;
      p.life -= dt; if (p.life <= 0) continue;
      p.vy -= p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.y < 0.05) { p.y = 0.05; p.vy *= -0.35; p.vx *= 0.6; p.vz *= 0.6; }
      if (n >= cap * 4) continue;   // 粒子同时层数上限（按画质档位）
      const f = (p.life / p.max) * this.fxDim, s = p.s * (0.4 + 0.6 * f);
      const n3 = n * 3;
      this.pPos[n3] = p.x; this.pPos[n3 + 1] = p.y; this.pPos[n3 + 2] = p.z;
      this.pCol[n3] = p.r * f; this.pCol[n3 + 1] = p.gr * f; this.pCol[n3 + 2] = p.b * f;
      this.pSize[n] = s * 2.6; n++;
    }
    this.par.visible = n > 0;
    this.par.geometry.setDrawRange(0, n);
    if (n > 0 || this._parN) {   // 空池且上帧也空：免属性上传
      this.par.geometry.attributes.position.needsUpdate = true;
      this.par.geometry.attributes.color.needsUpdate = true;
      this.par.geometry.attributes.aSize.needsUpdate = true;
    }
    this._parN = n;
    { // 拖尾条带：衰减 + 构建三角形（水平垂向展开，additive 顶点色）
      let rn = 0;
      for (let i = this.ribbons.length - 1; i >= 0; i--) {
        const r = this.ribbons[i]; r.life -= dt;
        if (r.life <= 0) { this.ribbons[i] = this.ribbons[this.ribbons.length - 1]; this.ribbons.pop(); if (this.ribPool.length < 400) this.ribPool.push(r); continue; }
        if (rn >= 500) continue;
        const dx = r.x1 - r.x0, dz = r.z1 - r.z0, len = Math.hypot(dx, dz) || 0.001;
        const px = -dz / len, pz = dx / len, f = (r.life / r.max) * this.fxDim;
        const w0 = r.w * (0.35 + 0.65 * f), w1 = r.w;
        const v = rn * 18, c3 = rn * 18;
        const ax = r.x0 + px * w0, az = r.z0 + pz * w0, bx = r.x0 - px * w0, bz = r.z0 - pz * w0;
        const cx = r.x1 + px * w1, cz = r.z1 + pz * w1, ex = r.x1 - px * w1, ez = r.z1 - pz * w1;
        this.ribPos.set([ax, r.y0, az, bx, r.y0, bz, cx, r.y1, cz, bx, r.y0, bz, ex, r.y1, ez, cx, r.y1, cz], v);
        const cr = r.r * f, cg = r.g * f, cb = r.b * f, hr = r.r * f * 1.25, hg = r.g * f * 1.25, hb = r.b * f * 1.25;
        this.ribCol.set([cr, cg, cb, cr, cg, cb, hr, hg, hb, cr, cg, cb, hr, hg, hb, hr, hg, hb], c3);
        rn++;
      }
      this.ribbon.visible = rn > 0;
      this.ribbon.geometry.setDrawRange(0, rn * 6);
      if (rn > 0 || this._ribN) { this.ribbon.geometry.attributes.position.needsUpdate = true; this.ribbon.geometry.attributes.color.needsUpdate = true; }
      this._ribN = rn;
    }
    { // 贴图精灵绘制：公告板朝镜头（相机四元数）+ 平面内旋转扫掠 + 缩放淡出，4 类各 1 draw call
      const counts = { slash: 0, burst: 0, ring: 0, flame: 0 };
      const meshes = { slash: this.sprSlash, burst: this.sprBurst, ring: this.sprRing, flame: this.sprFlame };
      const caps = { slash: 72, burst: 64, ring: 48, flame: 48 };
      const putSpr = (kind, x, y, z, size, roll, c, fade) => {
        const n = counts[kind]; if (n >= caps[kind]) return;
        _o.position.set(x, y, z);
        _o.quaternion.copy(this.camera.quaternion);
        _q.setFromAxisAngle(_v.set(0, 0, 1), roll); _o.quaternion.multiply(_q);
        _o.scale.set(size * 0.5, size * 0.5, size * 0.5);   // plane 2x2：scale=size/2 时贴图直径=size _o.updateMatrix();
        meshes[kind].setMatrixAt(n, _o.matrix);
        const cm = Math.max(c[0], c[1], c[2], 0.001), ck = Math.min(1, 1.28 / cm);   // 霓虹元素色归一（上限放宽保饱和，糊屏由 fxDim/预算兜底）
        rgb(meshes[kind], n, c[0] * ck * fade, c[1] * ck * fade, c[2] * ck * fade);
        counts[kind]++;
      };
      // 刀光弧（arcs 池）：贴图月牙，扫掠 = 平面内旋转，半径胀开
      for (let i = this.arcs.length - 1; i >= 0; i--) {
        const a = this.arcs[i]; a.life -= dt;
        if (a.life <= 0) { this.arcs[i] = this.arcs[this.arcs.length - 1]; this.arcs.pop(); if (this.arcPool.length < 90) this.arcPool.push(a); continue; }
        const u = 1 - a.life / a.max;
        const grow = 0.6 + 0.75 * Math.min(1, u * 2.4);
        const fade = Math.min(0.92, Math.pow(Math.sin(Math.min(1, u * 1.12) * Math.PI), 1.35) * this.fxDim * 0.95);   // 刀光淡出更利落 + 单层透明度钳制
        putSpr('slash', a.x, a.y, a.z, a.r * 2.1 * grow, -(a.a0 + a.spin * a.max * u), a.c, fade);
      }
      for (let i = this.sprites.length - 1; i >= 0; i--) {
        const sp = this.sprites[i];
        if (sp.delay > 0) { sp.delay -= dt; continue; }
        sp.life -= dt;
        if (sp.life <= 0) { this.sprites[i] = this.sprites[this.sprites.length - 1]; this.sprites.pop(); if (this.sprPool.length < 220) this.sprPool.push(sp); continue; }
        const u = 1 - sp.life / sp.max;
        const ease = 1 - Math.pow(1 - u, 2.4);
        const size = sp.size * (0.35 + (sp.grow - 0.35) * ease);
        const fade = Math.min(0.9, (u < 0.16 ? u / 0.16 : Math.pow(1 - (u - 0.16) / 0.84, 1.3)) * this.fxDim * 0.85);   // 快进慢出：出手帧亮、余烬尾长，单层 ≤0.9
        putSpr(sp.kind, sp.x, sp.y + u * 0.35, sp.z, size, sp.roll + sp.rollV * sp.max * u, sp.c, fade * (sp.alpha == null ? 1 : sp.alpha));
      }
      done(this.sprSlash, counts.slash); done(this.sprBurst, counts.burst); done(this.sprRing, counts.ring); done(this.sprFlame, counts.flame);
      { // 序列帧大招绘制：帧号随寿命推进（8 帧/0.62s），尺寸胀开，泛光衰减
        let fn = 0;
        for (let i = this.ults.length - 1; i >= 0; i--) {
          const o = this.ults[i]; o.life -= dt;
          if (o.life <= 0) { this.ults[i] = this.ults[this.ults.length - 1]; this.ults.pop(); if (this.ultPool.length < 60) this.ultPool.push(o); continue; }
          if (fn >= 48) continue;
          const u = 1 - o.life / o.max;
          this.fbPos[fn * 3] = o.x; this.fbPos[fn * 3 + 1] = o.y; this.fbPos[fn * 3 + 2] = o.z;
          const cm = Math.max(o.c[0], o.c[1], o.c[2], 0.001), ck = Math.min(1, 1.3 / cm);
          this.fbCol[fn * 3] = o.c[0] * ck; this.fbCol[fn * 3 + 1] = o.c[1] * ck; this.fbCol[fn * 3 + 2] = o.c[2] * ck;
          this.fbDat[fn * 4] = o.size * 0.5 * (0.55 + 0.75 * Math.min(1, u * 1.8));
          this.fbDat[fn * 4 + 1] = o.roll + u * 0.9;
          this.fbDat[fn * 4 + 2] = Math.min(7, Math.floor(u < 0.15 ? u / 0.15 * 2 : u < 0.55 ? 2 + (u - 0.15) / 0.4 * 3 : 5 + (u - 0.55) / 0.45 * 3));   // 序列帧时序：出手帧(0-1)快闪、命中帧(2-4)主体、余烬帧(5-7)停留
          this.fbDat[fn * 4 + 3] = Math.min(0.95, (u < 0.12 ? u / 0.12 : 1 - (u - 0.12) / 0.88 * 0.88) * this.fxDim * 1.05);
          fn++;
        }
        this.fbMesh.visible = fn > 0;
        this.fbMesh.geometry.instanceCount = fn;
        this.fbMesh.geometry.attributes.iPos.needsUpdate = true;
        this.fbMesh.geometry.attributes.iDat.needsUpdate = true;
        this.fbMesh.geometry.attributes.iCol.needsUpdate = true;
      }
    }
    { // 地面纹路展开：元素光圈+放射光刃放大+旋转+淡出（复用 rune 实例池，排在玩家脚下环之后）
      for (let i = this.groundFx.length - 1; i >= 0; i--) {
        const g = this.groundFx[i]; g.life -= dt;
        if (g.life <= 0) { this.groundFx[i] = this.groundFx[this.groundFx.length - 1]; this.groundFx.pop(); if (this.groundPool.length < 30) this.groundPool.push(g); continue; }
        if (this.nrune >= 28) continue;
        const u = 1 - g.life / g.max, ease = 1 - Math.pow(1 - u, 2.2);
        const rr = g.r * (0.2 + 1.1 * ease), fade = (1 - u) * 0.68 * this.fxDim;
        put(this.rune, this.nrune, g.x, 0.06, g.z, g.rot + u * 1.6, rr, 1, rr);
        rgb(this.rune, this.nrune, g.c[0] * fade, g.c[1] * fade, g.c[2] * fade); this.nrune++;
        if (this.ncrack == null) this.ncrack = 0;
        if (this.ncrack < 24) {   // 地面放射光刃层：与光圈同心展开
          put(this.crack, this.ncrack, g.x, 0.075, g.z, -g.rot - u * 0.8, rr * 1.12, 1, rr * 1.12);
          rgb(this.crack, this.ncrack, g.c[0] * fade * 1.25, g.c[1] * fade * 1.25, g.c[2] * fade * 1.25); this.ncrack++;
        }
      }
    }
    for (let i = 0; i < this.flamePos.length; i += 2) {
      const x = this.flamePos[i], z = this.flamePos[i + 1], fl = 0.85 + Math.sin(this.t * 17 + i) * 0.15 + Math.sin(this.t * 31 + i * 2) * 0.08;
      put(this.flame, i / 2, x, 2.35, z, this.t * 3 + i, 1, fl, 1); rgb(this.flame, i / 2, 1.2, 0.45 * fl, 0.1);
      this.addDisc('disc', x, z, 2.9 * fl, 0.058, 0.023, 0.005, 0.04);   // 场景光斑（火把）：半径/强度再压
    }
    done(this.flame, this.flamePos.length / 2);
    done(this.seg, this.ns); done(this.disc, this.ndisc); done(this.ring, this.nring); done(this.rune, this.nrune || 0); done(this.crack, this.ncrack || 0);   // 提交本帧实例数（必须最后）
  }

  updateCamera(view, dt) {
    const cam = this.camera, sh = this.stepShake(dt);   // 震动在上一帧出图后衰减：硬上限 + 快速线性衰减 + 同帧取最大值
    const sx = (Math.random() - 0.5) * sh, sz = (Math.random() - 0.5) * sh;
    if (this.showcase >= 0) {
      const a = 0.35 + Math.sin(this.t * 0.35) * 0.3, d = 8.2;   // 选角正面三七分缓摆，整身入画（大头斗篷+夸张武器）
      cam.position.set(Math.cos(a) * d, 3.7, Math.sin(a) * d); cam.lookAt(0, 1.05, 0); cam.updateMatrixWorld();
      this.scene.fog.near = 16; this.scene.fog.far = 70; this.pl.position.set(1.6, 3.2, 2.2); this.pl.intensity = 42; this.pl.distance = 30;   // 选角：正面柔光补亮
      // 地面光圈：角色色双环 + 呼吸光晕 + 转动刻度（整体压暗：内环 1.1 → 0.4、外环 0.5 → 0.2、填充 0.32 → 0.1）
      _c.set(CHARS[this.showcase].color); const pu = 0.85 + Math.sin(this.t * 2.4) * 0.15;
      this.addDisc('disc', 0, 0, 2.4, _c.r * 0.07 * pu, _c.g * 0.07 * pu, _c.b * 0.07 * pu, 0.04);
      this.addDisc('ring', 0, 0, 1.55, _c.r * 0.4 * pu, _c.g * 0.4 * pu, _c.b * 0.4 * pu, 0.05);
      this.addDisc('ring', 0, 0, 2.05, _c.r * 0.2, _c.g * 0.2, _c.b * 0.2, 0.045);
      for (let i = 0; i < 6; i++) { const an = this.t * 0.6 + (i * TAU) / 6; this.addSeg(Math.cos(an) * 1.75, 0.06, Math.sin(an) * 1.75, Math.cos(an) * 1.95, 0.06, Math.sin(an) * 1.95, 0.07, _c.r * 0.3, _c.g * 0.3, _c.b * 0.3); }
      this.dir.target.position.set(0, 0, 0); this.dir.position.copy(LIGHT_DIR).multiplyScalar(90); this.dir.target.updateMatrixWorld();
      return;
    }
    this.pl.intensity = 22; this.pl.distance = 26;
    let me = view.players.get(view.localId);
    if (!me) { const it = view.players.values().next(); me = it.done ? null : it.value; }
    // 相机只平移跟随：取上一帧与本帧位置的差值平滑推进（不回拉，避免预测误差导致镜头抖动）
    const k = 1 - Math.exp(-dt * 9);
    if (me) { this.cx += (me.x - this.cx) * k; this.cz += (me.z - this.cz) * k; }
    cam.position.set(this.cx + sx, this.d * Math.sin(this.pitch), this.cz + this.d * Math.cos(this.pitch) + sz);
    cam.lookAt(this.cx + sx, 0, this.cz + sz); cam.updateMatrixWorld();
    this.scene.fog.near = this.d * 1.15; this.scene.fog.far = this.d * 2.7;
    if (me) { this.pl.position.set(me.x, 3.2, me.z + 1); this.addDisc('disc', me.x, me.z, 5.2, 0.013, 0.018, 0.033, 0.035); }   // 跟随补光光斑再压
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
    const rig = charRig(char, playerMat(char));   // 选角同框：边缘光+发光纹路验收
    const group = rig.root; group.scale.setScalar(1.35); group.position.set(0, 0, 0);   // 选角展示：放大
    this.scene.add(group); this.show = { group, rig };
  }

  render(view, dt) {
    this.rt = (this.rt || 0) + dt;   // 真实时间（不受顿帧影响）
    if (this.hitstop > 0) { this.hitstop -= dt; this.renderer.render(this.scene, this.camera); return; }   // 暴击顿帧：画面定格 40ms 后再继续（模拟不受影响）
    this.t += dt;
    this.perfTick(dt);
    if (this.cloudMesh) this.cloudMesh.position.x = Math.sin(this.t * 0.014) * 9;   // 云组缓漂（合并绘制）
    this.ns = 0; this.ndisc = 0; this.nring = 0; this.nrune = 0; this.ncrack = 0; this.pn = 0;
    const F = view.frame;
    for (let i = 0; i < view.fx.length; i++) this.fx(view.fx[i], view);
    view.fx.length = 0;
    this.updateCamera(view, dt);
    if (this.show) { this.show.group.rotation.y = -0.4 + Math.sin(this.t * 0.5) * 0.3; const sp2 = this.t % 3.4, runShow = sp2 > 1.2 && sp2 < 2.9 ? Math.min(1, (sp2 - 1.2) * 3, (2.9 - sp2) * 3) : 0; charAnim(this.show.rig, this.t, runShow, dt, sp2 < 0.42 ? sp2 / 0.42 : -1, Math.cos(this.t * 0.5) * 0.15); }   // 选角秀：挥砍→原地跑步披风飘起循环   // 选角缓摆 + 每 2.6s 挥砍秀斗篷/武器光效
    this.updatePlayers(view, dt);
    this.updateEnemies(view);
    if (F) { this.updateWorld(F, view); this.updateWeapons(view); }
    else { for (const k of ['orb', 'missile', 'boom', 'dagger', 'axe', 'gem', 'heart', 'coin', 'chest', 'turret', 'spirit', 'sword', 'ward', 'drone', 'halo', 'wall', 'fogb', 'spike', 'fireb', 'fhalo', 'pMagnet', 'pBomb', 'pSpark', 'pXp2', 'pStar', 'pSpeed']) done(this[k], 0); this.hideIcons(0); }
    this.updateTransients(dt);
    this.renderer.render(this.scene, this.camera);
    const info = this.renderer.info.render;   // 验收数据：draw call / 三角面 / FPS / DPR / 负载
    this.perfInfo = { fps: Math.round((this.fpsNow || 0) * 10) / 10, calls: info.calls, tris: info.triangles, enemies: this.enemyN || 0,
      dpr: Math.round(this.renderer.getPixelRatio() * 100) / 100, autoScale: Math.round(this.autoScale * 100) / 100, loadK: Math.round(this.loadK * 100) / 100, shadowDegraded: this.shadowDegraded };
  }
}
