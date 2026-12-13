// 屏幕震动回归测试：从 public/render.js 原样提取 SHAKE-CORE（不依赖 three / DOM），在 node 里跑密集触发。
//   node test/shake-test.mjs
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../public/render.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const game = readFileSync(new URL('../public/game.js', import.meta.url), 'utf8');
const m = src.match(/\/\* SHAKE-CORE-BEGIN[\s\S]*?\n([\s\S]*?)\/\* SHAKE-CORE-END/);
if (!m) { console.error('✗ render.js 里找不到 SHAKE-CORE 标记'); process.exit(1); }
const { SHAKE_CAP, SHAKE_DECAY, SHAKE_INTENSITY, SHAKE_PRESETS, ShakeCore } = new Function('return (class {' + m[1] + '}).makeShakeCore()')();

let failed = 0;
const ok = (name, cond, extra) => { if (!cond) failed++; console.log((cond ? '  ✓ ' : '  ✗ ') + name + (extra !== undefined ? '  [' + extra + ']' : '')); };
const kinds = Object.keys(SHAKE_PRESETS);
const dt = 1 / 60;

console.log('预设:', JSON.stringify(SHAKE_PRESETS), '| 上限', SHAKE_CAP, '| 衰减', SHAKE_DECAY + '/s');
ok('所有预设值都不超过硬上限', kinds.every((k) => SHAKE_PRESETS[k] > 0 && SHAKE_PRESETS[k] <= SHAKE_CAP));
ok('预设里没有小怪死亡 / 闪电链 / 普通爆炸', !('kill' in SHAKE_PRESETS) && !('zap' in SHAKE_PRESETS) && !('boom' in SHAKE_PRESETS));

/* 1. 密集触发：每帧 40 次、持续 10 秒（每秒 2400 次，远超 9 分钟 / 30 级的人海），幅度永远 ≤ 上限 */
{
  const c = new ShakeCore(); c.setMode('strong');
  let max = 0, maxRaw = 0, over = 0;
  for (let f = 0; f < 600; f++) {
    for (let i = 0; i < 40; i++) { const r = c.trigger(kinds[(f + i) % kinds.length], 0.7 + Math.random() * 0.6); if (r > maxRaw) maxRaw = r; }
    const a = c.step(dt); if (a > max) max = a; if (a > SHAKE_CAP + 1e-9) over++;
  }
  ok('密集触发时幅度从不超过上限', over === 0 && max <= SHAKE_CAP + 1e-9 && maxRaw <= SHAKE_CAP + 1e-9, '镜头用 max=' + max.toFixed(3) + ' 触发瞬间 max=' + maxRaw.toFixed(3));
  ok('密集触发时确实顶到了上限', maxRaw === SHAKE_CAP, 'max=' + maxRaw.toFixed(3));
  /* 2. 停止触发后快速衰减到 0 */
  let frames = 0; while (c.step(dt) > 0 && frames < 600) frames++;
  ok('停止触发后衰减到 0', c.step(dt) === 0 && frames * dt <= 0.2, frames + ' 帧 ≈ ' + (frames * dt * 1000).toFixed(0) + 'ms');
}

/* 3. 同帧多次触发取最大值，不累加 */
{
  const c = new ShakeCore(); c.setMode('strong');
  c.trigger('ult'); c.trigger('heavy'); c.trigger('boss'); c.trigger('heavy');
  ok('同帧 4 次触发取最大值而不是求和', c.amp === SHAKE_PRESETS.heavy && c.amp <= SHAKE_CAP, 'amp=' + c.amp + '（求和会是 ' + (SHAKE_PRESETS.ult + SHAKE_PRESETS.heavy + SHAKE_PRESETS.boss + SHAKE_PRESETS.heavy).toFixed(2) + '）');
  const c2 = new ShakeCore();
  for (let i = 0; i < 100; i++) c2.trigger('heavy', 1.5);
  ok('100 次触发 + 超大倍率仍被压在上限', c2.amp <= SHAKE_CAP, 'amp=' + c2.amp);
}

/* 4. 普通小怪死亡 / 闪电链 / 小爆炸 / 旧式数值调用一律不震 */
{
  const c = new ShakeCore(); c.setMode('strong');
  for (const k of ['kill', 'zap', 'boom', 'hit', 'level', 'hurt', 0.25, 0.08, 0.35, undefined]) c.trigger(k);
  ok('未登记的事件与旧式数值调用不震', c.amp === 0 && c.step(dt) === 0);
}

/* 5. 强度档位：关 = 0，弱 < 强 */
{
  const off = new ShakeCore(); off.setMode('off'); off.trigger('heavy'); const aOff = off.step(dt);
  const weak = new ShakeCore(); weak.setMode('weak'); weak.trigger('heavy'); const aWeak = weak.step(dt);
  const strong = new ShakeCore(); strong.setMode('strong'); strong.trigger('heavy'); const aStrong = strong.step(dt);
  ok('关：触发后幅度为 0', aOff === 0);
  ok('弱 < 强，且弱不超过上限', aWeak > 0 && aWeak < aStrong && aStrong <= SHAKE_CAP, '弱 ' + aWeak.toFixed(3) + ' / 强 ' + aStrong.toFixed(3));
  ok('默认档位是弱', new ShakeCore().gain === SHAKE_INTENSITY.weak);
}

/* 6. 静态审计：render.js 里所有 shake 调用点都用登记过的事件名；过曝抑制按画质封顶 */
{
  const calls = [...src.matchAll(/this\.shake\('([a-z]+)'/g)].map((x) => x[1]);
  const others = [...src.matchAll(/this\.shake\((?!'[a-z]+')/g)].length;
  ok('所有 shake 调用点都用登记过的事件名', calls.length >= 3 && others === 0 && calls.every((k) => k in SHAKE_PRESETS), calls.join(', '));
  const dim = src.match(/clamp\(1 - load \/ \(cap \* [\d.]+\), (0\.\d+), 1\) \* (0\.\d+)/);   // batch5 视觉线改 1.85 系数+负载收缩，断言只看下限乘积
  ok('叠加层最多时单层亮度压到 40% 以下', !!dim && +dim[1] * +dim[2] <= 0.4, dim ? (dim[1] * dim[2]).toFixed(2) : '未找到');
  ok('叠加层数量按画质档位封顶', /this\.pcap >= 900 \? 40 : this\.pcap >= 600 \? 28 : 18/.test(src));
}

/* 7. 设置：关 / 弱 / 强 三档，默认弱，沿用 nt_settings 存储 */
ok('设置界面有 关 / 弱 / 强 三档', ['off', 'weak', 'strong'].every((v) => html.includes('data-v="' + v + '"')) && html.includes('id="sShkSeg"'));
ok('默认弱并随 nt_settings 保存', game.includes("shakeLv: 'weak'") && game.includes('S.shakeLv = b.dataset.v') && game.includes('saveS()'));

console.log(failed ? '\n✗ ' + failed + ' 项失败' : '\n✓ 全部通过');
process.exit(failed ? 1 : 0);
