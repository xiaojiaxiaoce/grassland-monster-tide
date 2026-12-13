// 草原怪潮 — 静态数据与纯规则（角色、武器、卡池、敌人、属性计算）
// 不依赖 DOM / Three.js，可直接在 Node 里跑（自测用）。

export const ARENA = 62;          // 竞技场半边长（世界单位）
export const STEP = 1 / 60;      // 模拟步长
export const TAU = Math.PI * 2;

export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ------------------------------------------------------------------ 流派 / 稀有度 / 分类 */
export const TAGS = {
  fire: { name: '火焰', color: '#ff7a3c' },
  frost: { name: '冰霜', color: '#7fd8ff' },
  lightning: { name: '雷电', color: '#ffe45c' },
  poison: { name: '毒', color: '#7be36a' },
  phys: { name: '物理', color: '#d9d2c5' },
  summon: { name: '召唤', color: '#c79bff' },
  wind: { name: '风', color: '#8fe388' },
  water: { name: '水', color: '#4ac8ff' },
  holy: { name: '圣光', color: '#ffd866' },
  tech: { name: '工程', color: '#ff9d4d' },
  shadow: { name: '影', color: '#ff5c7a' },
};

export const RARITY = {
  common: { name: '普通', w: 60, color: '#8fa3b8' },
  rare: { name: '稀有', w: 26, color: '#4aa8ff' },
  epic: { name: '史诗', w: 10, color: '#c56bff' },
  legend: { name: '传说', w: 3, color: '#ffb23c' },
};
export const RARITY_ORDER = ['common', 'rare', 'epic', 'legend'];

export const CATS = {
  weapon: '新武器', up: '武器强化', passive: '被动属性', enchant: '元素附魔', summon: '召唤',
  dash: '位移', defense: '防御', economy: '经济', curse: '诅咒交易', evo: '进化',
};
export const CAT_ORDER = ['weapon', 'up', 'passive', 'enchant', 'summon', 'dash', 'defense', 'economy', 'curse', 'evo'];

// 【已移除】旧共鸣凑数（2/4/6 同流派加成）取消：流派由开局角色决定，强度来自分支升级与核心件进化。
// 保留空表导出，避免旧引用报错；新 UI 请读 BUILDS / buildProgress。
export const SYNERGY = {};

export const RESONANCE = {};   // 同上：已移除，保留空表兼容

/* ------------------------------------------------------------------ 图标（24×24 线性图标） */
export const ICONS = {
  sword: 'M19 3L8 14M19 3v4M19 3h-4M8 14l2 2M6 16l2 2M4 20l4-4',
  bolt: 'M13 2L5 13h6l-1 9 8-12h-6z',
  flame: 'M12 3c1 3 4 5 4 9a4 4 0 0 1-8 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3-1-5 0-8z',
  snow: 'M12 2v20M3.3 7l17.4 10M20.7 7L3.3 17M12 6l-2-2M12 6l2-2M12 18l-2 2M12 18l2 2',
  skull: 'M12 3a7 7 0 0 0-4 12.7V19h8v-3.3A7 7 0 0 0 12 3zM9 19v2h6v-2M9.5 11.5v.5M14.5 11.5v.5',
  shield: 'M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6z',
  boom: 'M5 5c8 0 14 6 14 14l-4-3c0-4-3-7-7-7z',
  dagger: 'M12 2l3 10H9zM12 12v6M8 18h8M12 18v4',
  axe: 'M6 21L16 5M13 3c4 0 8 3 8 7-3 0-6-1-8-3z',
  missile: 'M4 20l4-1 11-11c1-2 1-4 1-5-1 0-3 0-5 1L4 15zM9 15H6M9 15v-3M5 19l-2 2',
  laser: 'M3 12h18M12 3v18M6 6l12 12M18 6L6 18',
  cloud: 'M7 18a4 4 0 0 1 0-8 5 5 0 0 1 9.6-1A4.5 4.5 0 0 1 17 18z',
  drone: 'M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6zM9 9L5 5M15 9l4-4M9 15l-4 4M15 15l4 4M3 5h4M17 5h4M3 19h4M17 19h4',
  turret: 'M6 21h12l-2-8H8zM12 13V9M9 6h8v3H9zM17 7.5h4',
  spirit: 'M12 3a6 6 0 0 0-6 6v9l3-2 3 2 3-2 3 2V9a6 6 0 0 0-6-6zM10 10v.5M14 10v.5',
  heart: 'M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.5A4 4 0 0 1 19 10c0 5.5-7 10-7 10z',
  boot: 'M8 3v10l-3 3v3h14v-3c0-2-2-3-5-3V3z',
  hourglass: 'M6 3h12M6 21h12M7 3v4c0 3 5 3 5 5s-5 2-5 5v4M17 3v4c0 3-5 3-5 5s5 2 5 5v4',
  target: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8zM12 11.5v1',
  magnet: 'M6 4v8a6 6 0 0 0 12 0V4h-4v8a2 2 0 0 1-4 0V4zM6 8h4M14 8h4',
  star: 'M12 3l2.8 5.8 6.2.8-4.5 4.4 1.1 6.2L12 17.2 6.4 20.2l1.1-6.2L3 9.6l6.2-.8z',
  coin: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM12 7v10M9.5 9c0-1 1-1.5 2.5-1.5s2.5.5 2.5 1.5-1 1.5-2.5 2-2.5.5-2.5 2 1 1.5 2.5 1.5 2.5-.5 2.5-1.5',
  dice: 'M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM9 9v.1M15 9v.1M12 12v.1M9 15v.1M15 15v.1',
  book: 'M5 4h10a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h10M9 8h5M9 11h5',
  drop: 'M12 3c3 4 6 7 6 11a6 6 0 0 1-12 0c0-4 3-7 6-11z',
  thorn: 'M4 20L20 4M8 16l-4-1M8 16l1 4M12 12l-4-1M12 12l1 4M16 8l-4-1M16 8l1 4',
  dash: 'M3 12h10M9 6l6 6-6 6M15 6l6 6-6 6',
  blink: 'M12 2l2 6 6-2-4 5 5 3-6 1 1 6-4-4-4 4 1-6-6-1 5-3-4-5 6 2z',
  fist: 'M6 10V7a1.5 1.5 0 0 1 3 0v2M9 8V6a1.5 1.5 0 0 1 3 0v3M12 8V7a1.5 1.5 0 0 1 3 0v3M15 9a1.5 1.5 0 0 1 3 0v5c0 4-3 7-7 7-3 0-5-2-6-4l-2-4a1.5 1.5 0 0 1 2.5-1.5L8 13',
  haste: 'M4 12a8 8 0 0 1 16 0M12 12l4-5M4 12h2M18 12h2',
  area: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM12 7v10M7 12h10M12 12m-5 0a5 5 0 1 0 10 0a5 5 0 1 0-10 0',
  pierce: 'M3 12h14M13 7l5 5-5 5M7 8v8M11 9v6',
  up: 'M12 20V6M6 11l6-6 6 6M5 20h14',
  leaf: 'M5 19c0-9 5-14 15-14 0 10-5 15-14 15M5 19c2-6 5-9 9-11',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6z',
  crown: 'M4 18h16l1-11-5 4-4-7-4 7-5-4z',
  cross: 'M12 3v18M5 10h14',
  clover: 'M12 10c-3-6-8-4-7 0-3 2 0 7 5 4M12 10c3-6 8-4 7 0 3 2 0 7-5 4M12 10v11M10 12a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
  feast: 'M5 3v8a3 3 0 0 0 6 0V3M8 3v18M17 3c-3 2-3 8 0 9v9',
  contract: 'M6 3h10a2 2 0 0 1 2 2v12a4 4 0 0 1-4 4H6zM9 8h6M9 12h6M9 16h3',
  multi: 'M4 6h10M4 12h16M4 18h10M17 9l3 3-3 3',
  evo: 'M12 2l3 6 6 1-4.5 4 1 6.5L12 16.5 6.5 19.5l1-6.5L3 9l6-1zM12 8v6M9.5 10.5L12 8l2.5 2.5',
  ember: 'M12 3c2 3 5 5 5 9a5 5 0 0 1-10 0c0-3 2-4 3-6 0 2 1 3 2 3 0-2-1-4 0-6zM12 14a2 2 0 0 0-2 2c0 1 1 2 2 2s2-1 2-2a2 2 0 0 0-2-2z',
  windblade: 'M3 8h10a3 3 0 1 0-3-3M3 12h15a3 3 0 1 1-3 3M3 16h8',
  tide: 'M3 9c2-2 4-2 6 0s4 2 6 0 4-2 6 0M3 15c2-2 4-2 6 0s4 2 6 0 4-2 6 0',
  halo: 'M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16zM12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8zM12 2v2M12 20v2',
  coil: 'M8 3h8M8 21h8M9 6h6M9 9h6M9 12h6M9 15h6M9 18h6M12 3v18',
  gland: 'M12 3c4 0 7 3 7 7s-3 9-7 9-7-5-7-9 3-7 7-7zM9 10v.5M15 10v.5M10 15c1 1 3 1 4 0',
  frostheart: 'M12 20s-6-4-6-9a3.5 3.5 0 0 1 6-2.4A3.5 3.5 0 0 1 18 11c0 5-6 9-6 9zM12 9v5M10 11h4',
  lens: 'M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14zM16 16l5 5M11 8v6M8 11h6',
  hive: 'M12 3l5 3v6l-5 3-5-3V6zM12 12l5 3v3l-5 3-5-3v-3zM12 7v.5M12 16v.5',
  stormcell: 'M7 4h10v14a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2zM7 8h10M13 11l-3 4h3l-2 4',
  aegis: 'M12 2l8 3v6c0 5-3 9-8 11-5-2-8-6-8-11V5zM12 7v8M8 11h8',
  overclock: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM12 12l4-5M12 7v5l3 2',
};

/* ------------------------------------------------------------------ 武器（11 种 + 3 种召唤） */
export const WEAPONS = {
  sword: { name: '环绕飞剑', icon: 'sword', tags: ['phys'], rarity: 'common', desc: '飞剑环绕自身旋转，切割靠近的敌人。', base: { dmg: 12, n: 2, area: 1, cd: 0.5, speed: 1, dur: 1, pierce: 0 } },
  lightning: { name: '闪电链', icon: 'bolt', tags: ['lightning'], rarity: 'rare', desc: '周期性降下闪电，在敌人之间弹跳。', base: { dmg: 16, n: 1, area: 1, cd: 1.5, speed: 1, dur: 1, pierce: 0 } },
  nova: { name: '火焰新星', icon: 'flame', tags: ['fire'], rarity: 'rare', desc: '向外扩散的火环，灼烧沿途的敌人。', base: { dmg: 18, n: 1, area: 1, cd: 2.6, speed: 1, dur: 0.55, pierce: 0 } },
  frost: { name: '冰霜领域', icon: 'snow', tags: ['frost'], rarity: 'common', desc: '身周持续的冰冻领域，减速并伤害敌人。', base: { dmg: 5, n: 1, area: 1, cd: 0.5, speed: 1, dur: 1, pierce: 0 } },
  missile: { name: '追踪导弹', icon: 'missile', tags: ['fire'], rarity: 'epic', desc: '发射追踪导弹，命中后爆炸。', base: { dmg: 22, n: 1, area: 1, cd: 2.2, speed: 1, dur: 1, pierce: 0 } },
  laser: { name: '旋转激光', icon: 'laser', tags: ['lightning'], rarity: 'epic', desc: '绕身旋转的光束，切割一条线上的敌人。', base: { dmg: 7, n: 1, area: 1, cd: 0.2, speed: 1, dur: 1, pierce: 0 } },
  poison: { name: '毒雾', icon: 'cloud', tags: ['poison'], rarity: 'common', desc: '投下毒雾，敌人中毒后持续掉血。', base: { dmg: 5, n: 1, area: 1, cd: 3.2, speed: 1, dur: 4, pierce: 0 } },
  boomerang: { name: '回旋镖', icon: 'boom', tags: ['wind'], rarity: 'common', desc: '掷出回旋镖，穿透敌人后飞回。', base: { dmg: 14, n: 1, area: 1, cd: 1.9, speed: 1, dur: 0.75, pierce: 0 } },
  dagger: { name: '飞刀', icon: 'dagger', tags: ['phys','wind'], rarity: 'common', desc: '朝移动方向快速投掷飞刀。', base: { dmg: 9, n: 1, area: 1, cd: 0.6, speed: 1, dur: 0.9, pierce: 1 } },
  axe: { name: '飞斧', icon: 'axe', tags: ['phys','fire'], rarity: 'rare', desc: '抛出高伤害飞斧，落地震击敌人。', base: { dmg: 26, n: 1, area: 1, cd: 2.4, speed: 1, dur: 1.1, pierce: 3 } },
  ward: { name: '圣盾', icon: 'shield', tags: ['holy'], rarity: 'common', desc: '环绕的圣盾，挡下敌方弹幕并撞伤敌人。', base: { dmg: 10, n: 1, area: 1, cd: 0.5, speed: 1, dur: 1, pierce: 0 } },
  drone: { name: '无人机', icon: 'drone', tags: ['summon','tech'], rarity: 'epic', desc: '无人机绕身飞行，自动射击。', base: { dmg: 7, n: 1, area: 1, cd: 0.7, speed: 1, dur: 0.7, pierce: 0 } },
  turret: { name: '炮塔', icon: 'turret', tags: ['summon','tech'], rarity: 'rare', desc: '部署炮塔，自动炮击附近的敌人。', base: { dmg: 14, n: 1, area: 1, cd: 1.1, speed: 1, dur: 0.7, pierce: 0 } },
  spirit: { name: '元素灵', icon: 'spirit', tags: ['summon','water'], rarity: 'rare', desc: '召唤元素灵近战追击敌人。', base: { dmg: 12, n: 1, area: 1, cd: 0.6, speed: 1, dur: 1, pierce: 0 } },
};

/* ------------------------------------------------------------------ 进化（武器满级 + 指定被动满级） */
export const EVOS = {
  v_sword: { name: '剑阵·万剑归宗', weapon: 'sword', build: 'sword', need: 'b_swordheart', core: ['w_sword', 'p_crit', 'b_swordheart'], desc: '双层剑阵反向旋转，暴击率额外 +15%。' },
  v_nova: { name: '炎爆·日冕', weapon: 'nova', build: 'mage', need: 'b_embercore', core: ['w_nova', 'e_fire', 'b_embercore'], desc: '双重火环，并留下燃烧地面。' },
  v_lightning: { name: '天罚·雷暴', weapon: 'lightning', build: 'storm', need: 'e_lightning', core: ['w_lightning', 'b_stormcell', 'e_lightning'], desc: '双链齐发并麻痹敌人，冷却大幅缩短。' },
  v_boom: { name: '飓风回旋', weapon: 'boomerang', build: 'ranger', need: 'b_hawkeye', core: ['w_boomerang', 'b_windblade', 'b_hawkeye'], desc: '巨型回旋镖环绕飞行后返回，体积翻倍。' },
  v_poison: { name: '瘟疫蔓延', weapon: 'poison', build: 'venom', need: 'e_poison', core: ['w_poison', 'b_venomgland', 'e_poison'], desc: '毒雾跟随玩家并大幅扩大。' },
  v_frost: { name: '绝对零度', weapon: 'frost', build: 'paladin', need: 'e_frost', core: ['w_frost', 'b_frostheart', 'e_frost'], desc: '冰域扩大，周期性冻结敌人。' },
  v_ward: { name: '圣盾·不落天壁', weapon: 'ward', build: 'paladin', need: 'p_shield', core: ['w_ward', 'b_halo', 'p_shield'], desc: '圣盾体积与伤害大幅提升，挡弹范围更宽。' },
  v_dagger: { name: '影刃·双生', weapon: 'dagger', build: 'shadow', need: 'b_shadowstep', core: ['w_dagger', 'b_critlens', 'b_shadowstep'], desc: '飞刀双向齐发，前后无死角。' },
  v_turret: { name: '重炮·天启炮塔', weapon: 'turret', build: 'engineer', need: 'b_overclock', core: ['w_turret', 'p_command', 'b_overclock'], desc: '炮塔炮弹爆炸范围翻倍。' },
};

/* ------------------------------------------------------------------ 角色（8 个） */
export const CHARS = [
  { id: 'sword', name: '剑客', title: '孤刃破潮', color: 0x4fd1ff, weapon: 'sword', passive: '剑心：暴击率 +12%，暴击伤害 +30%',
    base: { hp: 100, speed: 6.0, might: 1.0, cd: 1.0, area: 1.0, crit: 0.17, critDmg: 2.3, magnet: 3.2, dmgTaken: 1 },
    bars: { atk: 3, spd: 3, tank: 3, crit: 5, move: 3, range: 2 }, innate: (s) => {} },
  { id: 'mage', name: '法师', title: '烬火咏者', color: 0xb070ff, weapon: 'nova', passive: '奥术：技能范围 +20%，冷却 -5%',
    base: { hp: 85, speed: 5.7, might: 1.15, cd: 1.0, area: 1.1, crit: 0.05, critDmg: 2, magnet: 3.2, dmgTaken: 1.1 },
    bars: { atk: 5, spd: 2, tank: 2, crit: 2, move: 2, range: 5 }, innate: (s) => { s.area += 0.2; s.cd *= 0.95; } },
  { id: 'ranger', name: '游侠', title: '逐风猎手', color: 0x5fd67a, weapon: 'boomerang', passive: '轻足：移速 +15%，拾取范围 +40%',
    base: { hp: 90, speed: 6.6, might: 1.0, cd: 0.95, area: 1.0, crit: 0.1, critDmg: 2, magnet: 4.5, dmgTaken: 1 },
    bars: { atk: 3, spd: 4, tank: 2, crit: 3, move: 5, range: 3 }, innate: (s) => { s.speed *= 1.15; s.magnet *= 1.4; } },
  { id: 'paladin', name: '圣骑士', title: '不落壁垒', color: 0xffd866, weapon: 'ward', passive: '圣佑：最大生命 +25%，每 12 秒获得 20 点护盾',
    base: { hp: 125, speed: 5.4, might: 0.95, cd: 1.05, area: 1.0, crit: 0.05, critDmg: 2, magnet: 3.0, dmgTaken: 0.85 },
    bars: { atk: 2, spd: 2, tank: 5, crit: 1, move: 2, range: 2 }, innate: (s) => { s.maxHp *= 1.25; s.shieldAmt += 20; } },
  { id: 'storm', name: '雷电使', title: '引雷之人', color: 0xffe45c, weapon: 'lightning', passive: '雷感：冷却 -12%，雷系伤害 +20%',
    base: { hp: 90, speed: 5.9, might: 1.0, cd: 0.93, area: 1.0, crit: 0.08, critDmg: 2, magnet: 3.2, dmgTaken: 1 },
    bars: { atk: 4, spd: 5, tank: 2, crit: 2, move: 3, range: 3 }, innate: (s) => { s.cd *= 0.88; s.elemMul.lightning += 0.2; } },
  { id: 'venom', name: '毒术士', title: '腐潮调酒师', color: 0x7be36a, weapon: 'poison', passive: '剧毒：持续伤害 +30%，中毒敌人死亡时毒爆',
    base: { hp: 95, speed: 5.8, might: 0.95, cd: 1.0, area: 1.05, crit: 0.05, critDmg: 2, magnet: 3.2, dmgTaken: 1 },
    bars: { atk: 4, spd: 3, tank: 3, crit: 1, move: 3, range: 4 }, innate: (s) => { s.dotMul += 0.3; s.poisonBoom = true; } },
  { id: 'shadow', name: '影刃', title: '无声收割', color: 0xff5c7a, weapon: 'dagger', passive: '影袭：15% 几率闪避，暴击率 +8%',
    base: { hp: 80, speed: 6.4, might: 1.05, cd: 0.92, area: 1.0, crit: 0.13, critDmg: 2.2, magnet: 3.2, dmgTaken: 1.1 },
    bars: { atk: 4, spd: 5, tank: 1, crit: 4, move: 4, range: 1 }, innate: (s) => { s.dodge += 0.15; } },
  { id: 'engineer', name: '工程师', title: '战地匠师', color: 0xff9d4d, weapon: 'turret', passive: '机械大师：召唤物伤害 +35%，召唤物数量 +1',
    base: { hp: 105, speed: 5.7, might: 1.0, cd: 1.0, area: 1.0, crit: 0.05, critDmg: 2, magnet: 3.4, dmgTaken: 0.95 },
    bars: { atk: 3, spd: 3, tank: 4, crit: 1, move: 2, range: 3 }, innate: (s) => { s.summonMul += 0.35; s.summonN += 1; } },
];

/* ------------------------------------------------------------------ 敌人（下标即类型编号） */
export const ENEMIES = [
  { id: 'grunt', name: '腐尸', hp: 10, spd: 2.3, dmg: 6, r: 0.55, xp: 1 },
  { id: 'runner', name: '夜蝠', hp: 6, spd: 4.5, dmg: 4, r: 0.45, xp: 1 },
  { id: 'tank', name: '石魔', hp: 48, spd: 1.4, dmg: 11, r: 0.9, xp: 4 },
  { id: 'ranged', name: '吐息者', hp: 14, spd: 1.9, dmg: 5, r: 0.55, xp: 2, range: 11, shootCd: 2.6, bs: 7, bdmg: 6 },
  { id: 'splitter', name: '潮泥', hp: 24, spd: 2.0, dmg: 7, r: 0.75, xp: 2, split: 3 },
  { id: 'mini', name: '小潮泥', hp: 8, spd: 3.4, dmg: 4, r: 0.4, xp: 1 },
  { id: 'boss_charge', name: '裂潮巨兽', boss: 1, hp: 900, spd: 2.0, dmg: 20, r: 2.2, xp: 60, skill: 'charge' },
  { id: 'boss_summon', name: '唤潮祭司', boss: 1, hp: 750, spd: 1.6, dmg: 16, r: 2.0, xp: 60, skill: 'summon' },
  { id: 'boss_barrage', name: '千眼之潮', boss: 1, hp: 700, spd: 1.2, dmg: 16, r: 2.0, xp: 60, skill: 'barrage' },
  { id: 'boss_final', name: '夜潮之主', boss: 1, hp: 4200, spd: 1.8, dmg: 24, r: 2.8, xp: 300, skill: 'all' },
];
export const E_GRUNT = 0, E_RUNNER = 1, E_TANK = 2, E_RANGED = 3, E_SPLITTER = 4, E_MINI = 5, E_BOSS0 = 6;

/* ------------------------------------------------------------------ 难度（数值可调） */
// hp 敌人生命 · dmg 敌人伤害 · spawn 刷怪速率与同屏上限 · elite 精英 / Boss 强度 · xp 经验获取 · drop 掉落数量与金币掉率
export const DIFFS = {
  normal: { id: 'normal', name: '普通', hp: 1, dmg: 1, spawn: 1, elite: 1, xp: 1, drop: 1 },
  hard: { id: 'hard', name: '困难', hp: 1.6, dmg: 1.35, spawn: 1.3, elite: 1.5, xp: 1.5, drop: 1.4 },
  nightmare: { id: 'nightmare', name: '噩梦', hp: 2.6, dmg: 1.8, spawn: 1.7, elite: 2.2, xp: 2.2, drop: 2.0 },
};
export const DIFF_ORDER = ['normal', 'hard', 'nightmare'];
export function diffOf(k) { return DIFFS[k] || DIFFS.normal; }


/* ------------------------------------------------------------------ 敌人随时间变强（阶梯曲线，按分钟） */
/* m = 已进行分钟数。时间倍率与难度倍率叠加后封顶，避免后期数值爆炸：
   hpTotal = min(24, hpTime × diff.hp)，dmgTotal = min(5, dmgTime × diff.dmg)。
   eliteAffix = 精英词缀条数（10 分钟起 1 条，20 分钟起 2 条）；bossHp/bossDmg = Boss 轮次额外倍率。 */
export function enemyScale(m, diff) {
  const D = diff || DIFFS.normal;
  // 前 10 分钟沿用原二次曲线（手感已验证）；10 分钟后改指数收敛：斜率逐分钟变缓，
  // 30 分钟血 ×14.3 / 伤 ×3.25 且仍在缓涨，不再 18 分钟撞封顶后全平（旧版 16/3.2 平到 30 分钟）。
  // 渐近线血 16 / 伤 3.4；难度叠加封顶 24/5 不变，困难与噩梦 30 分钟仍拉开梯度（血 22.9 vs 24、伤 4.4 vs 5）。
  const hpTime = m <= 10 ? 1 + 0.34 * m + 0.026 * m * m : 7 + 9 * (1 - Math.exp(-(m - 10) / 12));
  const dmgTime = m <= 10 ? 1 + 0.11 * m + 0.002 * m * m : 2.3 + 1.1 * (1 - Math.exp(-(m - 10) / 10));
  const spawnRaw = 1.6 + 1.15 * m + 0.03 * m * m;
  const spawnTime = m <= 15 ? spawnRaw : 24.6 + 6 * (1 - Math.exp(-(m - 15) / 8));   // 刷怪后期收敛，30 分钟约 29.7/秒
  const round = Math.max(1, Math.floor(m / 5));   // Boss 轮次：5 分钟第 1 轮，每 5 分钟一轮
  return {
    m, hpTime, dmgTime,
    hp: Math.min(24, hpTime * D.hp),
    dmg: Math.min(5, dmgTime * D.dmg),
    spd: Math.min(1.55, 1 + 0.022 * m),
    spawnRate: Math.min(30, spawnTime) * D.spawn,
    cap: Math.min(300, (50 + 16 * m) * D.spawn),   // 同屏密度爬升放缓（10 分钟 210、约 15.6 分钟到 300）
    eliteChance: m < 1.5 ? 0 : Math.min(0.055, 0.003 * m + (m >= 15 ? 0.008 : 0) + (m >= 25 ? 0.007 : 0)),
    eliteAffix: m >= 20 ? 2 : m >= 10 ? 1 : 0,
    bossRound: round,
    bossHp: Math.min(3.2, 1 + 0.35 * (round - 1)),
    bossDmg: Math.min(1.9, 1 + 0.13 * (round - 1)),
  };
}
export const ELITE_AFFIXES = [
  { id: 'swift', name: '疾风', desc: '移速 +25%' },
  { id: 'armored', name: '重甲', desc: '生命 +60%' },
  { id: 'raging', name: '狂暴', desc: '伤害 +40%' },
  { id: 'giant', name: '巨化', desc: '体型 +30%，生命 +40%' },
];

/* ------------------------------------------------------------------ 卡池 */
export const CARDS = [];
const add = (c) => { CARDS.push(c); return c; };

for (const id in WEAPONS) {
  const w = WEAPONS[id];
  add({ id: 'w_' + id, cat: w.tags[0] === 'summon' ? 'summon' : 'weapon', weapon: id, name: w.name, desc: w.desc, rarity: w.rarity, max: 5, tags: w.tags, icon: w.icon });
}

const UPS = [
  ['dmg', '淬炼', '伤害 +25%', 'common', 'fist'],
  ['amount', '多重投射', '数量 +1', 'epic', 'multi'],
  ['area', '扩域改造', '范围 +15%', 'common', 'area'],
  ['dur', '延展', '持续时间 +20%', 'common', 'hourglass'],
  ['cd', '迅捷改造', '冷却 -10%', 'common', 'haste'],
  ['speed', '加速', '弹速 / 转速 +20%', 'common', 'dash'],
  ['pierce', '穿透', '穿透 +1', 'rare', 'pierce'],
  ['lv', '专精', '武器等级 +1', 'rare', 'up'],
];
for (const u of UPS) add({ id: 'u_' + u[0], cat: 'up', up: u[0], name: u[1], desc: u[2], rarity: u[3], max: u[0] === 'lv' ? 4 : 3, tags: [], icon: u[4] });

const card = (cat, id, name, desc, rarity, tags, icon, apply, max) => add({ id, cat, name, desc, rarity, max: max || 5, tags, icon, apply });

// 被动属性（14）
card('passive', 'p_might', '力量', '伤害 +8% / 级', 'common', ['phys'], 'fist', (s, l) => { s.might += 0.08 * l; });
card('passive', 'p_haste', '急速', '冷却 -5% / 级', 'common', ['lightning'], 'haste', (s, l) => { s.cd *= Math.pow(0.95, l); });
card('passive', 'p_area', '扩域', '技能范围 +8% / 级', 'common', ['fire'], 'area', (s, l) => { s.area += 0.08 * l; });
card('passive', 'p_crit', '锋锐', '暴击率 +6% / 级', 'common', ['phys'], 'eye', (s, l) => { s.crit += 0.06 * l; });
card('passive', 'p_leech', '蚀血', '造成伤害的 1% / 级 转化为生命', 'rare', ['poison'], 'drop', (s, l) => { s.leech += 0.01 * l; });
card('passive', 'p_magnet', '磁吸', '拾取范围 +35% / 级', 'common', ['tech'], 'magnet', (s, l) => { s.magnet *= 1 + 0.35 * l; });
card('passive', 'p_shield', '护盾', '每 12 秒获得 12×等级 的护盾', 'rare', ['holy'], 'shield', (s, l) => { s.shieldAmt += 12 * l; });
card('passive', 'p_revive', '复苏', '倒下时原地复活并回满生命（每级 +1 次）', 'legend', ['holy'], 'cross', (s, l) => { s.revive += l; }, 2);
card('passive', 'p_swift', '疾步', '移速 +6% / 级', 'common', ['wind'], 'boot', (s, l) => { s.speed *= 1 + 0.06 * l; });
card('passive', 'p_vital', '体魄', '最大生命 +15% / 级', 'common', ['holy'], 'heart', (s, l) => { s.maxHp *= 1 + 0.15 * l; });
card('passive', 'p_duration', '持久', '技能持续时间 +10% / 级', 'common', ['poison'], 'hourglass', (s, l) => { s.dur += 0.1 * l; });
card('passive', 'p_amount', '多重', '武器数量 +1（1 / 3 / 5 级各 +1）', 'epic', [], 'multi', (s, l) => { s.amount += Math.ceil(l / 2); });
card('passive', 'p_regen', '再生', '每秒回复 0.25×等级 生命', 'common', ['holy'], 'leaf', (s, l) => { s.regen += 0.25 * l; });
card('passive', 'p_command', '统御', '召唤物伤害 +15% / 级', 'rare', ['summon'], 'crown', (s, l) => { s.summonMul += 0.15 * l; });

// 元素附魔（4）
card('enchant', 'e_fire', '烈焰附魔', '武器命中附加燃烧（每秒 4×等级，3 秒）；火系伤害 +15% / 级', 'rare', ['fire'], 'flame', (s, l) => { s.ench.fire = l; s.elemMul.fire += 0.15 * l; }, 3);
card('enchant', 'e_frost', '寒霜附魔', '武器命中减速 20%+8%×等级；冰系伤害 +15% / 级', 'epic', ['frost'], 'snow', (s, l) => { s.ench.frost = l; s.elemMul.frost += 0.15 * l; }, 3);
card('enchant', 'e_lightning', '雷电附魔', '武器命中 6%×等级 几率放出电弧；雷系伤害 +15% / 级', 'epic', ['lightning'], 'bolt', (s, l) => { s.ench.lightning = l; s.elemMul.lightning += 0.15 * l; }, 3);
card('enchant', 'e_poison', '剧毒附魔', '武器命中附加中毒（每秒 3×等级，4 秒）；毒系伤害 +15% / 级', 'rare', ['poison'], 'drop', (s, l) => { s.ench.poison = l; s.elemMul.poison += 0.15 * l; }, 3);

// 位移（3）—— 双击屏幕 / 空格 / Shift 触发，见 README
card('dash', 'd_dash', '寒霜冲刺', '双击屏幕或按空格：向前冲刺，撞伤并冻结路径上的敌人（20×等级 伤害）', 'rare', ['frost'], 'dash', null);
card('dash', 'd_blink', '炎闪', '双击屏幕或按 Shift：瞬移 7 米，落点爆炸（30×等级 伤害）', 'epic', ['fire'], 'blink', null);
card('dash', 'd_shadow', '雷影步', '每隔数秒沿移动方向（无输入时沿朝向）自动冲刺，冲刺中无敌；前方近处有敌人时改为反向脱离。路径留下电痕，对穿过的敌人造成 25×等级 雷电伤害', 'rare', ['lightning'], 'bolt', null);

// 防御（5）
card('defense', 'f_thorns', '毒刺反伤', '受近战伤害时反弹 50%+30%×等级，并使攻击者中毒', 'rare', ['poison'], 'thorn', (s, l) => { s.thorns += 0.5 + 0.3 * l; });
card('defense', 'f_block', '铁腕格挡', '10% / 级 几率完全格挡一次伤害', 'rare', ['phys'], 'shield', (s, l) => { s.block += 0.1 * l; });
card('defense', 'f_bulwark', '坚壁', '受到的伤害 -6% / 级', 'common', ['holy'], 'shield', (s, l) => { s.dmgTaken *= 1 - 0.06 * l; });
card('defense', 'f_purify', '净化之火', '受伤时释放火环，清除附近敌弹并击退敌人（15×等级 伤害）', 'epic', ['fire'], 'flame', (s, l) => { s.purify = l; });
card('defense', 'f_frostarmor', '寒冰护甲', '被近战击中时冻结攻击者 1.5+0.3×等级 秒', 'common', ['frost'], 'snow', (s, l) => { s.frostArmor = l; });

// 复活队友（联机专属，单人不出）——参数表供模拟与卡面共用
export const REVIVE = {
  range: 2.6,                    // 引导距离（米）：离开即中断
  channel: (lv) => 3.0 - 0.3 * (lv - 1),   // 引导时长：1 级 3.0 秒 → 5 级 1.8 秒
  hpPct: (lv) => 0.3 + 0.1 * lv,            // 复活后恢复生命比例：1 级 40% → 5 级 80%
  inv: 2,                        // 复活后无敌秒数
  cooldown: (lv) => 45 - 6 * lv,            // 冷却：1 级 39 秒 → 5 级 15 秒
  bleed: 30,                     // 倒地后流血倒计时（秒），归零即死亡
};
card('defense', 'f_revive', '复活队友', '【联机专属，单人模式不会出现】靠近倒地队友自动引导 3 秒将其复活：队友恢复 40%+10%×等级 生命并无敌 2 秒；引导中自己受伤或离开范围会中断。等级越高：恢复生命更多、引导更短、冷却更短（39→15 秒）。', 'epic', ['frost'], 'cross', (s, l) => { s.reviveMate = l; }, 5);

// 经济（5）
card('economy', 'c_xp', '博学', '经验获取 +8% / 级', 'common', ['water'], 'book', (s, l) => { s.xpMul += 0.08 * l; });
card('economy', 'c_gold', '点金术', '敌人掉落金币几率 +4% / 级，金币经验 +20% / 级', 'common', [], 'coin', (s, l) => { s.gold = l; });
card('economy', 'c_reroll', '命运骰', '刷新次数 +1 / 级', 'common', [], 'dice', null);
card('economy', 'c_luck', '幸运星', '稀有及以上卡牌出现率 +20% / 级', 'rare', [], 'clover', (s, l) => { s.luck += 0.2 * l; });
card('economy', 'c_feast', '丰盛宴', '立即回复 35% 生命', 'common', [], 'feast', null, 3);

// 共鸣核心（12）—— 各流派专属强化
card('enchant', 'b_embercore', '余烬核心', '燃烧伤害 +30% / 级；火系伤害 +8% / 级', 'rare', ['fire'], 'ember', (s, l) => { s.dotMul += 0.3 * l; s.elemMul.fire += 0.08 * l; }, 3);
card('passive', 'b_windblade', '风刃', '移速 +4% / 级；冷却 -3% / 级', 'common', ['wind'], 'windblade', (s, l) => { s.speed *= 1 + 0.04 * l; s.cd *= Math.pow(0.97, l); }, 3);
card('economy', 'b_tide', '潮汐护符', '经验 +6% / 级；每秒回血 +0.2 / 级', 'common', ['water'], 'tide', (s, l) => { s.xpMul += 0.06 * l; s.regen += 0.2 * l; }, 3);
card('defense', 'b_halo', '圣环', '每秒回血 +0.3 / 级；护盾 +8 / 级', 'rare', ['holy'], 'halo', (s, l) => { s.regen += 0.3 * l; s.shieldAmt += 8 * l; }, 3);
card('passive', 'b_coil', '特斯拉线圈', '召唤物伤害 +10% / 级；冷却 -2% / 级', 'rare', ['tech'], 'coil', (s, l) => { s.summonMul += 0.1 * l; s.cd *= Math.pow(0.98, l); }, 3);
card('enchant', 'b_venomgland', '毒腺', '持续伤害 +15% / 级', 'common', ['poison'], 'gland', (s, l) => { s.dotMul += 0.15 * l; }, 3);
card('enchant', 'b_frostheart', '霜心', '减速效果 +12% / 级；冰系伤害 +8% / 级', 'rare', ['frost'], 'frostheart', (s, l) => { s.slowMul += 0.12 * l; s.elemMul.frost += 0.08 * l; }, 3);
card('passive', 'b_critlens', '弱点透镜', '暴击率 +4% / 级；暴击伤害 +15% / 级', 'rare', ['phys'], 'lens', (s, l) => { s.crit += 0.04 * l; s.critDmg += 0.15 * l; }, 3);
card('passive', 'b_swarmhive', '虫巢核心', '召唤物伤害 +12% / 级', 'common', ['summon'], 'hive', (s, l) => { s.summonMul += 0.12 * l; }, 3);
card('enchant', 'b_stormcell', '雷暴电池', '雷系伤害 +10% / 级；冷却 -3% / 级', 'rare', ['lightning'], 'stormcell', (s, l) => { s.elemMul.lightning += 0.1 * l; s.cd *= Math.pow(0.97, l); }, 3);
card('defense', 'b_aegis', '圣盾矩阵', '受到的伤害 -4% / 级；护盾 +10 / 级', 'epic', ['holy'], 'aegis', (s, l) => { s.dmgTaken *= 1 - 0.04 * l; s.shieldAmt += 10 * l; }, 3);
card('passive', 'b_overclock', '超频模块', '冷却 -4% / 级；召唤物伤害 +8% / 级', 'epic', ['tech'], 'overclock', (s, l) => { s.cd *= Math.pow(0.96, l); s.summonMul += 0.08 * l; }, 3);

// 流派补缺卡（6）—— 图标暂复用现有 ICONS，专属图标待补（见交付清单）
card('passive', 'b_swordheart', '剑心通明', '暴击伤害 +20% / 级；移速 +3% / 级', 'rare', ['phys'], 'lens', (s, l) => { s.critDmg += 0.2 * l; s.speed *= 1 + 0.03 * l; }, 3);
card('passive', 'b_hawkeye', '鹰眼', '暴击率 +4% / 级；暴击伤害 +12% / 级', 'rare', ['wind'], 'target', (s, l) => { s.crit += 0.04 * l; s.critDmg += 0.12 * l; }, 3);
card('passive', 'b_cyclone', '旋风之心', '技能范围 +6% / 级；移速 +3% / 级', 'common', ['wind'], 'windblade', (s, l) => { s.area += 0.06 * l; s.speed *= 1 + 0.03 * l; }, 3);
card('enchant', 'b_acid', '强酸腺体', '持续伤害 +20% / 级；伤害 +4% / 级', 'rare', ['poison'], 'gland', (s, l) => { s.dotMul += 0.2 * l; s.might += 0.04 * l; }, 3);
card('passive', 'b_shadowstep', '影步', '闪避 +4% / 级；移速 +3% / 级', 'rare', ['phys'], 'dash', (s, l) => { s.dodge += 0.04 * l; s.speed *= 1 + 0.03 * l; }, 3);
card('enchant', 'b_static', '静电场', '雷系伤害 +8% / 级；技能范围 +5% / 级', 'common', ['lightning'], 'coil', (s, l) => { s.elemMul.lightning += 0.08 * l; s.area += 0.05 * l; }, 3);

card('passive', 'b_execution', '处决', '暴击伤害 +25% / 级', 'epic', ['phys'], 'skull', (s, l) => { s.critDmg += 0.25 * l; }, 3);
card('defense', 'b_smoke', '烟幕', '闪避 +3% / 级；技能范围 +5% / 级', 'common', ['phys'], 'cloud', (s, l) => { s.dodge += 0.03 * l; s.area += 0.05 * l; }, 3);

// 诅咒交易（5，每张只能选一次）
card('curse', 'k_might', '狂战契约', '伤害 +60%，最大生命 -30%', 'epic', [], 'contract', (s) => { s.might += 0.6; s.maxHp *= 0.7; }, 1);
card('curse', 'k_haste', '血祭契约', '冷却 -25%，每秒流失 1% 生命', 'epic', [], 'contract', (s) => { s.cd *= 0.75; s.bleed = 0.01; }, 1);
card('curse', 'k_greed', '贪婪契约', '经验 +50%，敌人生命 +25%', 'epic', [], 'contract', (s) => { s.xpMul += 0.5; s.enemyHp = 1.25; }, 1);
card('curse', 'k_glass', '玻璃契约', '伤害 +100%，受到的伤害 +50%', 'legend', [], 'contract', (s) => { s.might += 1; s.dmgTaken *= 1.5; }, 1);
card('curse', 'k_swarm', '虫群契约', '敌人数量 +40%，经验 +25%', 'epic', [], 'contract', (s) => { s.xpMul += 0.25; s.enemyCount = 1.4; }, 1);

// 进化（6）
for (const id in EVOS) {
  const e = EVOS[id], w = WEAPONS[e.weapon];
  add({ id, cat: 'evo', evo: e.weapon, name: e.name, desc: e.desc, rarity: 'legend', max: 1, tags: w.tags, icon: 'evo' });
}

export const CARD = {};
for (const c of CARDS) CARD[c.id] = c;

export function cardOf(key) { const i = key.indexOf('@'); return i < 0 ? CARD[key] : CARD[key.slice(0, i)]; }
export function cardArg(key) { const i = key.indexOf('@'); return i < 0 ? null : key.slice(i + 1); }
export function cardTitle(key) { const c = cardOf(key), a = cardArg(key); return c.up ? c.name + '·' + WEAPONS[a].name : c.name; }
export function cardDesc(key) { const c = cardOf(key), a = cardArg(key); return c.up ? '强化【' + WEAPONS[a].name + '】：' + c.desc : c.desc; }
export function cardLevel(key, P) {
  const c = cardOf(key), a = cardArg(key);
  if (c.weapon) { const w = P.weapons.find((x) => x.id === c.weapon); return w ? w.lv : 0; }
  if (c.up) { const w = P.weapons.find((x) => x.id === a); return w ? (c.up === 'lv' ? w.lv : w.mods[c.up]) : 0; }
  return P.cards[c.id] || 0;
}

/* ------------------------------------------------------------------ 属性计算 */
export function tagCounts(cards, weapons) {
  const t = { fire: 0, frost: 0, lightning: 0, poison: 0, wind: 0, water: 0, holy: 0, phys: 0, summon: 0, tech: 0 };
  const inc = (tags) => { for (const k of tags) if (t[k] != null) t[k]++; };
  if (weapons) for (const w of weapons) inc(WEAPONS[w.id].tags);
  for (const id in cards) { const c = CARD[id]; if (c && c.tags.length) inc(c.tags); }
  return t;
}

export function computeStats(ch, cards, weapons, evo) {
  const b = ch.base;
  const st = {
    maxHp: b.hp, speed: b.speed, might: b.might, cd: b.cd, area: b.area, crit: b.crit, critDmg: b.critDmg, magnet: b.magnet, dmgTaken: b.dmgTaken,
    regen: 0, leech: 0, dur: 1, amount: 0, xpMul: 1, luck: 0, block: 0, thorns: 0, dodge: 0, revive: 0, shieldAmt: 0, shieldCd: 12,
    dotMul: 1, summonMul: 1, summonN: 0, ench: { fire: 0, frost: 0, lightning: 0, poison: 0 },
    elemMul: { fire: 1, frost: 1, lightning: 1, poison: 1 }, physMul: 1, slowMul: 1,
    brittle: false, burnBoom: false, poisonBoom: false, critZap: false,
    bleed: 0, enemyHp: 1, enemyCount: 1, gold: 0, purify: 0, frostArmor: 0,
  };
  ch.innate(st);
  for (const id in cards) { const c = CARD[id]; if (c && c.apply) c.apply(st, cards[id]); }
  // 流派内深化（取代旧共鸣凑数）：本流派附魔满 3 级解锁质变效果
  if (st.ench.fire >= 3) st.burnBoom = true;
  if (st.ench.poison >= 3) st.poisonBoom = true;
  if (st.ench.lightning >= 3) st.critZap = true;
  if (st.ench.frost >= 3) st.brittle = true;
  // 每 10 级进化（10/20/30 级各选一个方向，可同方向叠深）：阶位基础 + 方向数值，形态见 render.charRig
  const ev = evoNorm(evo); st.evoTier = ev.tier; st.evoPath = ev.path; st.evoCounts = ev.counts;
  if (ev.tier > 0) {
    st.might += 0.06 * ev.tier; st.maxHp *= 1 + 0.05 * ev.tier;
    const dirs = (EVOLUTIONS[ch.id] || {}).dirs || [];
    dirs.forEach((d, i) => { const n = ev.counts[i] || 0; if (!n) return; const m = d.mods || {};
      if (m.might) st.might += m.might * n;
      if (m.crit) st.crit += m.crit * n;
      if (m.critDmg) st.critDmg += m.critDmg * n;
      if (m.area) st.area += m.area * n;
      if (m.cd) st.cd *= Math.pow(m.cd, n);
      if (m.hp) st.maxHp *= Math.pow(m.hp, n);
      if (m.regen) st.regen += m.regen * n;
      if (m.dmgTaken) st.dmgTaken *= Math.pow(m.dmgTaken, n);
      if (m.shield) st.shieldAmt += m.shield * n;
      if (m.magnet) st.magnet *= Math.pow(m.magnet, n);
      if (m.dur) st.dur += m.dur * n;
      if (m.speed) st.speed *= Math.pow(m.speed, n);
      if (m.dot) st.dotMul += m.dot * n;
      if (m.summon) st.summonMul += m.summon * n;
      if (m.elem && st.elemMul[m.elem] != null) st.elemMul[m.elem] += 0.12 * n;
    });
  }
  st.cd = Math.max(0.35, st.cd);
  st.speed = Math.min(11, st.speed);
  st.dmgTaken = Math.max(0.2, st.dmgTaken);
  st.crit = Math.min(0.95, st.crit);
  st.block = Math.min(0.6, st.block);
  return st;
}

// 武器实例（lv 1–5，evo 进化后质变）叠加强化卡与角色属性后的最终数值
export function weaponStats(w, st) {
  const b = WEAPONS[w.id].base, m = w.mods, k = w.lv - 1, ev = !!w.evo;
  return {
    dmg: b.dmg * (1 + 0.22 * k) * (1 + 0.25 * m.dmg) * st.might * (ev ? 1.6 : 1),
    n: Math.max(1, (b.n || 1) + (w.lv >= 3 ? 1 : 0) + (w.lv >= 5 ? 1 : 0) + m.amount + st.amount + st.summonN * (WEAPONS[w.id].tags[0] === 'summon' ? 1 : 0)),
    area: (b.area || 1) * (1 + 0.07 * k) * (1 + 0.15 * m.area) * st.area * (ev ? 1.25 : 1),
    dur: (b.dur || 1) * (1 + 0.08 * k) * (1 + 0.2 * m.dur) * st.dur,
    cd: Math.max(0.12, (b.cd || 1) * (1 - 0.05 * k) * (1 - 0.1 * m.cd) * st.cd * (ev ? 0.75 : 1)),
    speed: (b.speed || 1) * (1 + 0.2 * m.speed),
    pierce: (b.pierce || 0) + m.pierce,
    ev,
  };
}

export function xpNeed(level) { return Math.round(5 + 3 * level + 0.5 * level * level); }

/* ------------------------------------------------------------------ 场景装饰（固定种子，主客一致；带碰撞半径） */
function genDecor() {
  const rnd = mulberry32(20240607);
  const out = [];
  const put = (k, n, r0, r1, smin, smax) => {
    let c = 0, tries = 0;
    while (c < n && tries++ < 600) {
      const a = rnd() * TAU, d = 11 + rnd() * (ARENA - 16);
      const x = Math.cos(a) * d, z = Math.sin(a) * d, s = smin + rnd() * (smax - smin);
      if (out.some((o) => Math.hypot(o.x - x, o.z - z) < o.r + r1 + 2)) continue;
      out.push({ k, x, z, s, r: r0 + (r1 - r0) * s, rot: rnd() * TAU });
      c++;
    }
  };
  put(0, 22, 0.8, 1.4, 0, 1);   // 石头
  put(1, 14, 0.5, 0.6, 0, 1);   // 枯树
  put(2, 12, 0.5, 0.5, 0, 1);   // 墓碑
  put(3, 10, 0.4, 0.4, 0, 1);   // 火把
  for (let i = 0; i < 4; i++) {  // 出生点周围的四支火把
    const a = Math.PI / 4 + i * Math.PI / 2;
    out.push({ k: 3, x: Math.cos(a) * 6.5, z: Math.sin(a) * 6.5, s: 0.5, r: 0.4, rot: a });
  }
  return out;
}
export const DECOR = genDecor();   // k: 0 石 1 树 2 碑 3 火把

/* ------------------------------------------------------------------ 流派（8 角色各一流派，开局定流派） */
/* branch 三分支：burst 爆发 / sustain 持续 / area 范围；core 核心件集齐 + 主武器满级 → 进化。
   每张卡带 build（所属流派 id 或 'common' 通用）、branch、tier（1–3 层级），供选卡过滤与 UI 显示。 */
export const BRANCHES = { burst: '爆发', sustain: '持续', area: '范围', core: '核心', common: '通用' };
export const BUILDS = [
  { id: 'sword', char: 0, name: '剑道流', elem: 'phys', color: TAGS.phys.color, desc: '飞剑环身，靠暴击把近身怪潮切碎。',
    branches: [{ id: 'burst', name: '爆发·裂空', desc: '暴击与飞斧，一击裂空。' }, { id: 'sustain', name: '持续·剑舞', desc: '剑心与格挡，越战越稳。' }, { id: 'area', name: '范围·剑阵', desc: '扩大剑阵覆盖。' }],
    core: ['w_sword', 'p_crit', 'b_swordheart'], links: ['w_axe', 'f_block'], evo: 'v_sword' },
  { id: 'mage', char: 1, name: '火焰流', elem: 'fire', color: TAGS.fire.color, desc: '火环与导弹清场，燃烧把怪潮烧成灰。',
    branches: [{ id: 'burst', name: '爆发·炎爆', desc: '导弹与炎闪，瞬间爆炸。' }, { id: 'sustain', name: '持续·灼烧', desc: '余烬核心叠满燃烧。' }, { id: 'area', name: '范围·火海', desc: '扩域让火环盖满屏幕。' }],
    core: ['w_nova', 'e_fire', 'b_embercore'], links: ['w_missile', 'p_area', 'd_blink', 'f_purify'], evo: 'v_nova' },
  { id: 'ranger', char: 2, name: '疾风流', elem: 'wind', color: TAGS.wind.color, desc: '回旋镖自动索敌，边跑边收割。',
    branches: [{ id: 'burst', name: '爆发·猎杀', desc: '鹰眼锁定弱点暴击。' }, { id: 'sustain', name: '持续·疾风', desc: '移速与冷却，永不停步。' }, { id: 'area', name: '范围·回旋', desc: '旋风之心放大回旋镖。' }],
    core: ['w_boomerang', 'b_windblade', 'b_hawkeye'], links: ['b_cyclone', 'b_tide'], evo: 'v_boom' },
  { id: 'paladin', char: 3, name: '圣光流', elem: 'holy', color: TAGS.holy.color, desc: '圣盾护体、冰封控场，站得住才有输出。',
    branches: [{ id: 'burst', name: '爆发·圣裁', desc: '寒霜冲刺撞开一条路。' }, { id: 'sustain', name: '持续·守护', desc: '护盾、回血、减伤叠满。' }, { id: 'area', name: '范围·冰封', desc: '冰霜领域冻结近身敌人。' }],
    core: ['w_ward', 'b_halo', 'p_shield'], links: ['w_frost', 'b_frostheart', 'e_frost', 'f_bulwark', 'p_revive'], evo: 'v_ward' },
  { id: 'storm', char: 4, name: '雷电流', elem: 'lightning', color: TAGS.lightning.color, desc: '闪电链高频弹跳，雷影步穿梭战场。',
    branches: [{ id: 'burst', name: '爆发·天罚', desc: '雷暴电池放大每道闪电。' }, { id: 'sustain', name: '持续·连锁', desc: '冷却与附魔让电弧不停。' }, { id: 'area', name: '范围·雷暴', desc: '静电场扩大雷区。' }],
    core: ['w_lightning', 'b_stormcell', 'e_lightning'], links: ['w_laser', 'p_haste', 'd_shadow', 'b_static'], evo: 'v_lightning' },
  { id: 'venom', char: 5, name: '剧毒流', elem: 'poison', color: TAGS.poison.color, desc: '毒雾铺场，敌人走着走着就融化了。',
    branches: [{ id: 'burst', name: '爆发·毒爆', desc: '强酸与毒刺，毒伤瞬间引爆。' }, { id: 'sustain', name: '持续·腐蚀', desc: '毒腺与附魔叠满持续伤害。' }, { id: 'area', name: '范围·瘟疫', desc: '持久让毒雾久久不散。' }],
    core: ['w_poison', 'b_venomgland', 'e_poison'], links: ['p_duration', 'p_leech', 'f_thorns', 'b_acid'], evo: 'v_poison' },
  { id: 'shadow', char: 6, name: '影刃流', elem: 'phys', color: '#ff5c7a', desc: '飞刀高射速叠暴击，影步闪避收割。',
    branches: [{ id: 'burst', name: '爆发·绝杀', desc: '弱点透镜放大暴伤。' }, { id: 'sustain', name: '持续·影袭', desc: '闪避与移速来去无踪。' }, { id: 'area', name: '范围·刃舞', desc: '多重投射覆盖全场。' }],
    core: ['w_dagger', 'b_critlens', 'b_shadowstep'], links: [], evo: 'v_dagger' },
  { id: 'engineer', char: 7, name: '工程流', elem: 'tech', color: TAGS.tech.color, desc: '炮塔无人机元素灵，自动火力军团。',
    branches: [{ id: 'burst', name: '爆发·重炮', desc: '炮塔重炮一发入魂。' }, { id: 'sustain', name: '持续·超频', desc: '超频缩短全军冷却。' }, { id: 'area', name: '范围·军团', desc: '统御与虫巢扩充军团。' }],
    core: ['w_turret', 'p_command', 'b_overclock'], links: ['w_drone', 'w_spirit', 'b_coil', 'b_swarmhive'], evo: 'v_turret' },
];
export const BUILD = {};
for (const b of BUILDS) BUILD[b.id] = b;
CHARS.forEach((c, i) => { const b = BUILDS.find((x) => x.char === i); c.build = b ? b.id : 'common'; });
export function buildOfChar(charIdx) { return BUILDS.find((b) => b.char === charIdx) || BUILDS[0]; }

/* 卡牌流派标注：[build, branch, tier]；未标注的默认通用（common）。
   通用卡（经济/诅咒/基础属性/武器强化）所有流派都能出，但权重更低（见 sim.makeOffer）。 */
const CARD_BUILD = {
  w_sword: ['sword', 'core', 1], w_axe: ['sword', 'burst', 2], p_crit: ['sword', 'burst', 1], b_swordheart: ['sword', 'sustain', 2], f_block: ['sword', 'sustain', 2],
  w_nova: ['mage', 'core', 1], w_missile: ['mage', 'burst', 2], e_fire: ['mage', 'sustain', 2], b_embercore: ['mage', 'sustain', 1], p_area: ['mage', 'area', 1], d_blink: ['mage', 'burst', 2], f_purify: ['mage', 'burst', 3],
  w_boomerang: ['ranger', 'core', 1], b_windblade: ['ranger', 'sustain', 1], b_hawkeye: ['ranger', 'burst', 1], b_cyclone: ['ranger', 'area', 2], b_tide: ['ranger', 'sustain', 2],
  w_ward: ['paladin', 'core', 1], w_frost: ['paladin', 'area', 2], b_halo: ['paladin', 'sustain', 2], p_shield: ['paladin', 'sustain', 1], p_revive: ['paladin', 'sustain', 3],
  p_regen: ['paladin', 'sustain', 2], f_bulwark: ['paladin', 'sustain', 1], b_aegis: ['paladin', 'sustain', 3], e_frost: ['paladin', 'area', 2], b_frostheart: ['paladin', 'area', 1],
  f_frostarmor: ['paladin', 'area', 3], d_dash: ['paladin', 'burst', 2],
  w_lightning: ['storm', 'core', 1], w_laser: ['storm', 'sustain', 2], b_stormcell: ['storm', 'burst', 1], e_lightning: ['storm', 'sustain', 2], p_haste: ['storm', 'sustain', 1], d_shadow: ['storm', 'burst', 2], b_static: ['storm', 'area', 2],
  w_poison: ['venom', 'core', 1], b_venomgland: ['venom', 'sustain', 1], e_poison: ['venom', 'sustain', 2], p_duration: ['venom', 'area', 1], p_leech: ['venom', 'sustain', 2], f_thorns: ['venom', 'burst', 2], b_acid: ['venom', 'burst', 2],
  w_dagger: ['shadow', 'core', 1], b_critlens: ['shadow', 'burst', 1], b_shadowstep: ['shadow', 'sustain', 2], b_execution: ['shadow', 'burst', 3], b_smoke: ['shadow', 'area', 2],
  w_turret: ['engineer', 'core', 1], w_drone: ['engineer', 'burst', 2], w_spirit: ['engineer', 'area', 2], p_command: ['engineer', 'area', 1], b_overclock: ['engineer', 'sustain', 2], b_coil: ['engineer', 'sustain', 1], b_swarmhive: ['engineer', 'area', 1],
  u_dmg: ['common', 'burst', 1], u_amount: ['common', 'burst', 3], u_pierce: ['common', 'burst', 2], u_cd: ['common', 'sustain', 1], u_speed: ['common', 'sustain', 2],
  u_dur: ['common', 'sustain', 2], u_area: ['common', 'area', 1], u_lv: ['common', 'core', 2],
  p_might: ['common', 'burst', 1], p_amount: ['common', 'burst', 3], p_vital: ['common', 'sustain', 1], p_swift: ['common', 'sustain', 1], p_magnet: ['common', 'sustain', 1],
  f_revive: ['common', 'sustain', 2],
};
for (const c of CARDS) {
  const m = CARD_BUILD[c.id];
  if (c.cat === 'evo') { const e = EVOS[c.id]; c.build = e.build; c.branch = 'core'; c.tier = 3; }
  else if (m) { c.build = m[0]; c.branch = m[1]; c.tier = m[2]; }
  else { c.build = 'common'; c.branch = c.cat === 'curse' ? 'burst' : 'sustain'; c.tier = c.cat === 'curse' ? 3 : 1; }
}
export function cardBuild(key) { const c = cardOf(key); return c ? { build: c.build, branch: c.branch, branchName: (BUILD[c.build] && BUILD[c.build].branches.find((x) => x.id === c.branch) || {}).name || BRANCHES[c.branch] || c.branch, tier: c.tier } : null; }

/* ------------------------------------------------------------------ 流派进度工具 */
export function elementCounts(cards, weapons) { return tagCounts(cards, weapons); }

export function cardElems(cardOrId) {
  const c = typeof cardOrId === 'string' ? CARD[cardOrId] : cardOrId;
  return c && c.tags ? c.tags.slice() : [];
}

export function coreOwnedOf(build, cards, weapons) {
  const owned = (id) => id.startsWith('w_') ? (weapons || []).some((w) => w.id === id.slice(2)) : !!(cards && cards[id]);
  return build.core.filter(owned).length;
}

export function buildProgress(cards, weapons) {
  cards = cards || {}; weapons = weapons || [];
  return BUILDS.map((b) => {
    const branchCounts = { burst: 0, sustain: 0, area: 0, core: 0 };
    let count = 0;
    const tally = (c) => { if (c && c.build === b.id) { count++; if (branchCounts[c.branch] != null) branchCounts[c.branch]++; } };
    for (const w of weapons) tally(CARD['w_' + w.id]);
    for (const id in cards) tally(CARD[id]);
    const coreOwned = coreOwnedOf(b, cards, weapons);
    return {
      id: b.id, char: b.char, name: b.name, elem: b.elem, color: b.color, desc: b.desc, branches: b.branches, branchCounts,
      count, tier: coreOwned, next: coreOwned >= b.core.length ? null : b.core.length - coreOwned,
      coreOwned, coreTotal: b.core.length, core: b.core.slice(),
      score: count * 2 + coreOwned * 3, evo: b.evo,
    };
  }).sort((a, b) => b.score - a.score);
}

/* ------------------------------------------------------------------ 掉落物 / 掉落表 / 元素反应 */
export const PICKUPS = [
  { id: 'heal', code: -1, name: '回血包', icon: 'pickup-heal', scope: 'picker', weight: 3 },
  { id: 'magnet', code: -10, name: '磁铁', icon: 'pickup-magnet', scope: 'world', weight: 2 },
  { id: 'bomb', code: -11, name: '炸弹', icon: 'pickup-bomb', scope: 'world', weight: 2 },
  { id: 'xp2', code: -12, name: '双倍经验', icon: 'pickup-xp2', scope: 'team', dur: 30, weight: 2 },
  { id: 'star', code: -13, name: '无敌星', icon: 'pickup-star', scope: 'picker', dur: 8, weight: 1.5 },
  { id: 'speed', code: -14, name: '加速鞋', icon: 'pickup-speed', scope: 'picker', dur: 12, weight: 2 },
  { id: 'chest', code: -2, name: '宝箱', icon: 'pickup-chest', scope: 'picker', weight: 1 },
];

export const DROP_TABLE = { killChance: 0.015, eliteChance: 0.6, bossChance: 1, sceneEvery: [40, 60], sceneCap: 2, life: 50, chestCap: 2, chestRandom: 0, eliteChest: 0.3 };   // 道具频率上调：击杀掉率 1.2%→1.5%、场景刷新 45–70s→40–60s、存活 45→50s；宝箱仍精英 30%   // 宝箱只来自精英30%/Boss必掉/连杀里程碑，随机池不再出宝箱；同屏宝箱上限 chestCap

/* ------------------------------------------------------------------ 每 10 级进化（阶位进化，区别于武器进化 EVOS）
   队伍等级到 10 / 20 / 30 时每人各选一个方向（共三阶，可同方向叠深，也可转方向）。
   一阶：铠甲升级 + 披风纹路；二阶：光翼 / 背饰展开；三阶：武器变大发光 + 披风纹路全开 + 环绕元素增多。
   数值：每阶基础 伤害 +6%、最大生命 +5%，再叠方向 mods（每选一次该方向叠一层）。 */
export const EVO_LEVELS = [10, 20, 30];
export const EVO_TIER_NAMES = ['未进化', '一阶', '二阶', '三阶'];
const BURST = { might: 0.16, crit: 0.04, critDmg: 0.15, area: 0.05 };
const SUSTAIN = { hp: 1.14, regen: 0.7, dmgTaken: 0.94, cd: 0.96, shield: 10 };
const AREA = { area: 0.15, cd: 0.95, might: 0.07, magnet: 1.2, dur: 0.08 };
const burstDesc = '伤害 +16%，暴击率 +4%，暴击伤害 +15%，范围 +5%';
const sustainDesc = '最大生命 +14%，每秒回血 +0.7，受伤 -6%，冷却 -4%，护盾 +10';
const areaDesc = '技能范围 +15%，冷却 -5%，伤害 +7%，拾取范围 +20%，持续 +8%';
export const EVOLUTIONS = {
  sword: { elem: 'phys', dirs: [
    { name: '裂空剑圣', title: '一剑裂空', icon: 'sword', color: '#4fd1ff', desc: burstDesc + '；剑光拉长，浮游剑增多。', mods: { ...BURST } },
    { name: '剑舞宗师', title: '越战越稳', icon: 'shield', color: '#bff6ff', desc: sustainDesc + '；铠甲与披风纹路加厚。', mods: { ...SUSTAIN, speed: 1.04 } },
    { name: '剑阵天尊', title: '万剑环身', icon: 'area', color: '#7fe8ff', desc: areaDesc + '；环绕剑阵扩大。', mods: { ...AREA } },
  ] },
  mage: { elem: 'fire', dirs: [
    { name: '爆炎法师', title: '瞬间爆燃', icon: 'flame', color: '#ff7a3c', desc: burstDesc + '，火系伤害再 +12%；法杖焰心暴涨。', mods: { ...BURST, elem: 'fire' } },
    { name: '熔火咏者', title: '熔火不熄', icon: 'ember', color: '#ffb23c', desc: sustainDesc + '，持续伤害 +15%；熔火披风纹路流淌。', mods: { ...SUSTAIN, dot: 0.15, elem: 'fire' } },
    { name: '炎龙术士', title: '炎龙环绕', icon: 'boom', color: '#b070ff', desc: areaDesc + '，火系伤害再 +12%；星环化作炎龙背饰。', mods: { ...AREA, elem: 'fire' } },
  ] },
  ranger: { elem: 'wind', dirs: [
    { name: '疾风猎王', title: '猎杀无形', icon: 'target', color: '#5fd67a', desc: burstDesc + '，移速 +4%；弓臂风刃拉长。', mods: { ...BURST, speed: 1.04 } },
    { name: '回旋宗师', title: '永不停步', icon: 'windblade', color: '#d8ffb0', desc: sustainDesc + '，移速 +6%；叶翼披风加厚。', mods: { ...SUSTAIN, speed: 1.06 } },
    { name: '天穹游侠', title: '风域覆盖', icon: 'area', color: '#8fe388', desc: areaDesc + '；回旋风域扩大，环绕风刃增多。', mods: { ...AREA } },
  ] },
  paladin: { elem: 'holy', dirs: [
    { name: '圣裁骑士', title: '圣光裁决', icon: 'cross', color: '#ffd866', desc: burstDesc + '；圣锤圣光暴涨。', mods: { ...BURST } },
    { name: '守护圣殿', title: '不落壁垒', icon: 'aegis', color: '#fff2a8', desc: sustainDesc + '，护盾再 +10；光翼与圣盾矩阵展开。', mods: { ...SUSTAIN, shield: 20 } },
    { name: '冰封王座', title: '圣冰封场', icon: 'snow', color: '#7fd8ff', desc: areaDesc + '，冰系伤害再 +12%；冰晶背饰与圣环扩大。', mods: { ...AREA, elem: 'frost' } },
  ] },
  storm: { elem: 'lightning', dirs: [
    { name: '天罚雷君', title: '引雷劈落', icon: 'bolt', color: '#ffe45c', desc: burstDesc + '，雷系伤害再 +12%；巨雷晶暴涨。', mods: { ...BURST, elem: 'lightning' } },
    { name: '连锁雷使', title: '电弧不停', icon: 'coil', color: '#7df9ff', desc: sustainDesc + '，雷系伤害再 +12%；雷环背饰常亮。', mods: { ...SUSTAIN, elem: 'lightning' } },
    { name: '雷暴君主', title: '雷域君临', icon: 'stormcell', color: '#fff27a', desc: areaDesc + '，雷系伤害再 +12%；双雷环与环绕雷晶全开。', mods: { ...AREA, elem: 'lightning' } },
  ] },
  venom: { elem: 'poison', dirs: [
    { name: '瘟疫使者', title: '毒爆引燃', icon: 'skull', color: '#7be36a', desc: burstDesc + '，持续伤害 +15%，毒系伤害再 +12%；毒瓶暴涨。', mods: { ...BURST, dot: 0.15, elem: 'poison' } },
    { name: '腐蚀君王', title: '腐蚀不止', icon: 'gland', color: '#d8ff9a', desc: sustainDesc + '，持续伤害 +20%；双毒罐背包加厚发光。', mods: { ...SUSTAIN, dot: 0.2, elem: 'poison' } },
    { name: '万毒母巢', title: '瘟疫铺场', icon: 'hive', color: '#5ae03a', desc: areaDesc + '，持续伤害 +15%；毒雾母巢背饰展开。', mods: { ...AREA, dot: 0.15, elem: 'poison' } },
  ] },
  shadow: { elem: 'shadow', dirs: [
    { name: '绝杀影主', title: '一击绝杀', icon: 'dagger', color: '#ff5c7a', desc: burstDesc + '，暴击率再 +3%；双匕光刃拉长。', mods: { ...BURST, crit: 0.07 } },
    { name: '影袭夜君', title: '来去无踪', icon: 'dash', color: '#b48cff', desc: sustainDesc + '，移速 +6%；长围巾双尾加厚。', mods: { ...SUSTAIN, speed: 1.06 } },
    { name: '刃舞修罗', title: '刃舞全场', icon: 'multi', color: '#ff3b5e', desc: areaDesc + '；背后双刃与环绕影刃全开。', mods: { ...AREA } },
  ] },
  engineer: { elem: 'tech', dirs: [
    { name: '重炮匠师', title: '一发入魂', icon: 'turret', color: '#ff9d4d', desc: burstDesc + '，召唤物伤害 +15%；巨扳手光环暴涨。', mods: { ...BURST, summon: 0.15 } },
    { name: '超频主宰', title: '全军超频', icon: 'overclock', color: '#7df9ff', desc: sustainDesc + '，召唤物伤害 +12%；背包双罐加厚发光。', mods: { ...SUSTAIN, summon: 0.12 } },
    { name: '军团元帅', title: '军团覆盖', icon: 'crown', color: '#ffb347', desc: areaDesc + '，召唤物伤害 +15%；齿轮环与环绕无人机全开。', mods: { ...AREA, summon: 0.15 } },
  ] },
};
export function evolutionOf(charIdx) { const ch = CHARS[charIdx]; return (ch && EVOLUTIONS[ch.id]) || EVOLUTIONS.sword; }
/* 进化状态归一：接受 {tier,path,counts} 或紧凑数组 [tier,path,c0,c1,c2]（build 通道用） */
export function evoNorm(evo) {
  if (!evo) return { tier: 0, path: -1, counts: [0, 0, 0] };
  if (Array.isArray(evo)) return { tier: Math.min(3, Math.max(0, evo[0] | 0)), path: evo[1] == null ? -1 : evo[1] | 0, counts: [evo[2] | 0, evo[3] | 0, evo[4] | 0] };
  const c = evo.counts || [0, 0, 0];
  return { tier: Math.min(3, Math.max(0, evo.tier | 0)), path: evo.path == null ? -1 : evo.path | 0, counts: [c[0] | 0, c[1] | 0, c[2] | 0] };
}

/* ------------------------------------------------------------------ 队友配合元素反应（仅联机）
   敌人被一名玩家打上元素标记（4 秒），另一名玩家用不同元素命中即触发团队反应；同人自触发不算，单人不触发。
   kind: burst 范围爆发 / spread 扩散持续 / stun 麻痹+持续 / vuln 破防 / freeze 冻结 / chain 连锁 / dot 腐蚀持续 / heal 爆发+全队小回血
   dmg = 相对触发命中的倍率（再叠固定底数，见 sim.triggerReaction）；r = 作用半径。 */
const RX = (a, b, name, kind, dmg, r, css, rgb, c, desc) => ({ a, b, name, kind, dmg, r, css, rgb, c, desc });
export const REACTIONS = [
  RX('poison', 'lightning', '麻毒', 'stun', 1.6, 2.6, '#c8ff5a', '150,230,40', [0.7, 1.4, 0.25], '麻痹敌人并持续毒伤'),
  RX('fire', 'wind', '扩散燃烧', 'spread', 1.5, 4.2, '#ffb04a', '255,110,0', [1.5, 0.6, 0.12], '燃烧扩散到周围敌人'),
  RX('frost', 'lightning', '超导破防', 'vuln', 1.4, 3.0, '#7fe4ff', '0,170,255', [0.4, 1.05, 1.6], '破防：4 秒内受伤 +40%'),
  RX('fire', 'frost', '融化爆发', 'burst', 2.6, 3.2, '#ff9a5a', '255,130,40', [1.5, 0.7, 0.3], '冰火相融，范围大爆发'),
  RX('holy', 'shadow', '湮灭', 'burst', 3.2, 3.6, '#e8d8ff', '190,150,255', [1.2, 0.9, 1.6], '光影湮灭，巨额爆发（精英/Boss 有上限）'),
  RX('lightning', 'water', '感电', 'chain', 1.7, 4.5, '#fff04a', '255,210,0', [1.5, 1.25, 0.2], '电流连锁周围敌人'),
  RX('tech', 'lightning', '过载', 'burst', 2.0, 3.4, '#ffb347', '255,150,30', [1.5, 0.85, 0.25], '工程过载爆炸并短暂麻痹'),
  RX('holy', 'fire', '净化燃', 'heal', 1.8, 3.4, '#ffd866', '255,190,60', [1.5, 1.1, 0.35], '净化之火爆发并为全队小回血'),
  RX('shadow', 'poison', '蚀骨', 'dot', 2.0, 2.8, '#ff7a9a', '230,60,110', [1.3, 0.35, 0.6], '影毒蚀骨，强力持续伤害'),
  RX('fire', 'poison', '剧毒爆燃', 'burst', 2.2, 3.6, '#8dff5a', '30,220,30', [0.45, 1.45, 0.25], '毒雾被点燃爆燃'),
  RX('frost', 'wind', '冰风暴', 'freeze', 1.5, 4.0, '#aef2ff', '120,220,255', [0.55, 1.2, 1.5], '冰风扩散，冻结周围敌人'),
  RX('holy', 'frost', '圣冰封印', 'freeze', 1.7, 3.2, '#fff2a8', '255,230,140', [1.3, 1.15, 0.7], '圣光冰封，冻结并爆发'),
  RX('phys', 'fire', '烈刃', 'burst', 1.8, 2.8, '#ffb08a', '255,140,80', [1.4, 0.75, 0.4], '火焰附刃，斩击爆发'),
  RX('phys', 'lightning', '雷刃破甲', 'vuln', 1.6, 2.8, '#fff27a', '255,225,90', [1.5, 1.3, 0.4], '雷刃破甲，受伤 +35%'),
  RX('phys', 'frost', '碎冰', 'burst', 2.0, 2.8, '#bdf3ff', '150,230,255', [0.7, 1.25, 1.5], '击碎冰层，爆发伤害'),
  RX('phys', 'poison', '淬毒裂伤', 'dot', 1.7, 2.6, '#a8ff8a', '110,230,90', [0.6, 1.35, 0.4], '伤口淬毒，持续流血中毒'),
  RX('phys', 'wind', '风切', 'burst', 1.6, 3.4, '#c8ffb0', '160,255,150', [0.8, 1.4, 0.6], '风刃切割周围敌人'),
  RX('phys', 'holy', '圣裁', 'heal', 1.9, 3.0, '#ffe9a0', '255,220,130', [1.45, 1.2, 0.55], '圣光裁决并为全队小回血'),
  RX('phys', 'shadow', '影袭裂口', 'burst', 2.1, 2.6, '#ff8aa8', '255,100,140', [1.4, 0.45, 0.65], '影刃撕开裂口，暴击式爆发'),
  RX('phys', 'tech', '破甲爆破', 'vuln', 1.7, 3.2, '#ffc08a', '255,170,90', [1.45, 0.95, 0.45], '破甲爆破，受伤 +35%'),
  RX('fire', 'water', '蒸汽爆发', 'burst', 2.0, 3.6, '#ffd8b0', '255,200,150', [1.4, 1.0, 0.65], '水火蒸汽爆炸'),
  RX('fire', 'tech', '燃油爆轰', 'burst', 2.3, 3.8, '#ff9a3c', '255,130,30', [1.55, 0.65, 0.15], '燃油被点燃大爆轰'),
  RX('fire', 'shadow', '暗焰', 'dot', 2.0, 3.0, '#c88aff', '170,100,255', [1.0, 0.55, 1.45], '暗焰灼烧，持续伤害'),
  RX('frost', 'water', '冻结', 'freeze', 1.4, 3.4, ' #7fd8ff'.trim(), '90,200,255', [0.4, 1.1, 1.55], '水汽凝冰，冻结敌人'),
  RX('frost', 'poison', '毒冰', 'dot', 1.8, 3.0, '#9affd8', '110,255,200', [0.5, 1.4, 0.9], '毒冰侵蚀，减速并持续伤害'),
  RX('frost', 'shadow', '影冰', 'freeze', 1.8, 3.0, '#b8c8ff', '150,170,255', [0.75, 0.85, 1.5], '影冰冻结，爆发伤害'),
  RX('frost', 'tech', '冷冻过载', 'vuln', 1.6, 3.2, '#a8e8ff', '130,220,255', [0.6, 1.2, 1.5], '冷冻脆化装甲，受伤 +35%'),
  RX('lightning', 'wind', '雷暴扩散', 'chain', 1.7, 4.6, '#e8ff8a', '220,255,110', [1.25, 1.4, 0.45], '雷暴随风扩散连锁'),
  RX('lightning', 'holy', '天罚圣雷', 'burst', 2.2, 3.4, '#fff6b0', '255,240,150', [1.5, 1.35, 0.6], '圣雷天罚，范围爆发'),
  RX('lightning', 'shadow', '影雷', 'stun', 1.8, 3.0, '#d8a8ff', '200,140,255', [1.1, 0.7, 1.5], '影雷麻痹并爆发'),
  RX('poison', 'wind', '毒雾扩散', 'spread', 1.4, 4.4, '#a8ff7a', '140,255,100', [0.65, 1.4, 0.4], '毒雾随风扩散到周围'),
  RX('poison', 'water', '腐蚀潮', 'dot', 1.8, 3.6, '#7affc8', '90,255,190', [0.45, 1.4, 0.85], '腐蚀潮水持续侵蚀'),
  RX('poison', 'holy', '净化毒爆', 'heal', 1.7, 3.4, '#e8ffb0', '220,255,150', [1.15, 1.4, 0.6], '净化引爆毒素并为全队小回血'),
  RX('poison', 'tech', '酸蚀装甲', 'vuln', 1.6, 3.0, '#c8ff8a', '180,255,120', [0.9, 1.4, 0.5], '强酸蚀甲，受伤 +35%'),
  RX('wind', 'water', '潮汐风暴', 'burst', 1.7, 4.2, '#8affd8', '110,255,210', [0.5, 1.4, 1.0], '风浪席卷周围敌人'),
  RX('wind', 'holy', '圣风', 'heal', 1.5, 4.0, '#fff6c8', '255,245,190', [1.4, 1.3, 0.75], '圣风拂过，爆发并为全队小回血'),
  RX('wind', 'shadow', '无影风切', 'burst', 1.9, 3.4, '#ffb8d8', '255,170,210', [1.35, 0.75, 0.95], '无影风刃切割'),
  RX('wind', 'tech', '风力过载', 'chain', 1.6, 4.2, '#b8ffd8', '160,255,210', [0.7, 1.4, 0.95], '风力过载，电流连锁'),
  RX('water', 'holy', '圣水净化', 'heal', 1.6, 3.6, '#b8f2ff', '160,235,255', [0.7, 1.25, 1.45], '圣水净化，爆发并为全队小回血'),
  RX('water', 'shadow', '暗潮', 'dot', 1.8, 3.4, '#8ab8ff', '110,160,255', [0.55, 0.8, 1.5], '暗潮侵蚀，持续伤害'),
  RX('water', 'tech', '水电过载', 'chain', 1.8, 4.2, '#8ad8ff', '110,210,255', [0.5, 1.1, 1.5], '水电短路，连锁麻痹'),
  RX('holy', 'tech', '圣光矩阵', 'heal', 1.8, 3.6, '#ffe0a8', '255,215,150', [1.45, 1.15, 0.6], '圣光矩阵爆发并为全队小回血'),
  RX('phys', 'water', '激流斩', 'burst', 1.7, 3.2, '#a8e8ff', '150,225,255', [0.65, 1.2, 1.45], '激流附刃，斩击爆发'),
  RX('fire', 'lightning', '雷火爆轰', 'burst', 2.4, 3.8, '#ffc85a', '255,190,70', [1.55, 1.0, 0.3], '雷火相激，大范围爆轰'),
  RX('shadow', 'tech', '影械过载', 'burst', 2.0, 3.4, '#ff9ab8', '255,140,180', [1.4, 0.6, 0.8], '影械过载爆炸'),
];
const RX_MAP = new Map();
REACTIONS.forEach((r, i) => { r.idx = i; r.id = r.a + '+' + r.b; RX_MAP.set(r.a + '|' + r.b, r); RX_MAP.set(r.b + '|' + r.a, r); });
export function reactionOf(a, b) { if (!a || !b || a === b) return null; return RX_MAP.get(a + '|' + b) || null; }
export const ELEM_NAMES = { phys: '物理', fire: '火', frost: '冰', lightning: '雷', poison: '毒', wind: '风', water: '水', holy: '圣光', shadow: '影', tech: '工程', summon: '召唤' };
