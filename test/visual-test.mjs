// 视觉改动静态断言（不依赖 three / DOM）：node test/visual-test.mjs
// 覆盖：8 职业头饰标记、道具 code 分支、FX 17/18 分支、头顶 Sprite 图标、元素氛围 / 攻击特效 / 顿帧。
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../public/render.js', import.meta.url), 'utf8');
let fail = 0;
const ok = (cond, name, extra) => { if (cond) console.log('PASS  ' + name); else { fail++; console.log('FAIL  ' + name + (extra ? '  → ' + extra : '')); } };
const has = (re) => re.test(src);
const all = (re) => { const m = src.match(re); return m ? m.length : 0; };

/* 1. 职业模型：8 个职业各有立体头饰标记 */
const HEADS = ['束发发带', '法师尖帽', '游侠兜帽', '圣骑士头盔羽饰', '雷电使竖发', '毒术士面罩', '影刃兜帽围巾', '工程师护目镜'];
for (let i = 0; i < HEADS.length; i++) ok(has(new RegExp('/\\* HEADGEAR:' + i + ' ' + HEADS[i] + ' \\*/')), '头饰 ' + i + ' ' + HEADS[i]);
ok(all(/case \d+: \{|\/\/ 剑客|\/\/ 法师|\/\/ 游侠|\/\/ 圣骑士|\/\/ 雷电使|\/\/ 毒术士|\/\/ 影刃|default: \{/g) >= 8, 'charRig 含 8 个职业分支');
ok(has(/root\.scale\.set\(0\.97, 1\.08, 0\.97\)/), '比例略拉长');
ok(has(/const cape = /) && has(/const scarf = /) && has(/const pauldron = /) && has(/const leg = /), '披风 / 围巾 / 肩甲 / 靴子层次');
ok(has(/GLOW_MAT = new THREE\.MeshBasicMaterial/), '自发光部件材质（发光刃口 / 元素点缀）');
ok(has(/const HQ = SEG >= 1\.2, LQ = SEG <= 0\.85/), '画质分档：ultra 细节件 / smooth 简化');
ok(has(/group\.scale\.setScalar\(1\.35\)/) && has(/选角：正面柔光补亮/), '选角 showcase 放大 + 柔光');

/* 2. 职业元素氛围 */
ok(has(/aura\(o, P, dt/), '氛围函数 aura 接入 updatePlayers');
ok(has(/case 0: \{[\s\S]{0,400}剑气/) && has(/环绕火星/) && has(/风叶/) && has(/圣光光尘/) && has(/电弧/) && has(/毒雾/) && has(/暗影残影/) && has(/齿轮火花/), '8 种职业氛围');
ok(has(/this\.q\.tier === 'ultra' \? 1 : this\.q\.tier === 'balanced' \? 0\.5 : 0\.22/), '氛围按画质档位减量');

/* 3. 攻击特效 */
ok(has(/this\.charge\(f\[1\], f\[2\], r \* 1\.2, c, 0\.1\)/), '前摇收缩光圈（爆发类）');
ok(has(/命中爆点/) && has(/this\.hitFxT = this\.rt/), '命中爆点节流');
ok(has(/this\.hitstop = 0\.04/) && has(/暴击顿帧/), '暴击 40ms 顿帧');
ok(has(/剑光拖尾：沿轨道弧线的三段渐细光带/), '挥砍轨迹光带加强');

/* 4. 道具模型 */
const ITEMS = [['-1', '回血'], ['-2', '宝箱'], ['-10', '磁铁'], ['-11', '炸弹'], ['-12', '双倍经验'], ['-13', '无敌星'], ['-14', '加速']];
for (const [code, name] of ITEMS) ok(has(new RegExp('v === ' + code + ' \\? \\d+ : ')) || (code === '-2' && has(/未知负数一律兜底成宝箱/)), '道具 code ' + code + ' ' + name);
ok(has(/this\.pMagnet = rg\(/) && has(/this\.pBomb = g\(/) && has(/this\.pXp2 = rg\(/) && has(/this\.pStar = rg\(/) && has(/this\.pSpeed = g\(/), '5 个新道具模型');
ok(has(/new THREE\.Sprite\(/) && has(/new THREE\.TextureLoader\(\)\.load\('icons\/pickup-' \+ name \+ '\.webp'/) && has(/for \(let i = 0; i < 24; i\+\+\)/), '头顶 Sprite 图标池（上限 24，TextureLoader 加载 webp）');
ok(has(/it\.ok = false/) && has(/else s\.visible = false/), '图标加载失败隐藏不崩');
ok(has(/this\.hideIcons\(ni\)/), '未用到的 Sprite 隐藏');

/* 5. FX 17 / 18 */
ok(has(/else if \(k === 17\)/) && has(/ev\('pickup' \+ ci\)/) && has(/const PICKUP = \[/), 'FX 17 拾取飘字 + 光圈 + ev(pickup+codeIndex)');
ok(has(/else if \(k === 18\)/) && has(/ev\('reaction' \+ ri\)/) && has(/const REACTION = \[/), 'FX 18 反应飘字 + 元素爆点 + ev(reaction+ri)');
ok(has(/扩散爆炸/) && has(/感电连锁/) && has(/剧毒爆燃/) && has(/超导破防/), '4 种反应文案');

console.log(fail ? '\nFAIL  共 ' + fail + ' 项未通过' : '\nPASS  全部通过');
process.exit(fail ? 1 : 0);
