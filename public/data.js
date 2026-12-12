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

// 同流派集齐 3 / 5 张不同卡时的加成
export const SYNERGY = {
  fire: ['3：燃烧伤害 +30%', '5：燃烧中的敌人死亡时爆炸'],
  frost: ['3：减速效果 +25%', '5：对被减速或冰冻的敌人伤害 +20%'],
  lightning: ['3：雷系伤害 +15%', '5：暴击时 20% 几率落雷'],
  poison: ['3：中毒伤害 +30%', '5：中毒敌人死亡时毒爆'],
  phys: ['3：物理伤害 +12%', '5：暴击伤害 +40%'],
  summon: ['3：召唤物伤害 +25%', '5：召唤物数量 +1'],
};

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
  boomerang: { name: '回旋镖', icon: 'boom', tags: ['phys'], rarity: 'common', desc: '掷出回旋镖，穿透敌人后飞回。', base: { dmg: 14, n: 1, area: 1, cd: 1.9, speed: 1, dur: 0.75, pierce: 0 } },
  dagger: { name: '飞刀', icon: 'dagger', tags: ['phys'], rarity: 'common', desc: '朝移动方向快速投掷飞刀。', base: { dmg: 9, n: 1, area: 1, cd: 0.6, speed: 1, dur: 0.9, pierce: 1 } },
  axe: { name: '飞斧', icon: 'axe', tags: ['phys'], rarity: 'rare', desc: '抛出高伤害飞斧，落地震击敌人。', base: { dmg: 26, n: 1, area: 1, cd: 2.4, speed: 1, dur: 1.1, pierce: 3 } },
  ward: { name: '圣盾', icon: 'shield', tags: ['phys'], rarity: 'common', desc: '环绕的圣盾，挡下敌方弹幕并撞伤敌人。', base: { dmg: 10, n: 1, area: 1, cd: 0.5, speed: 1, dur: 1, pierce: 0 } },
  drone: { name: '无人机', icon: 'drone', tags: ['summon'], rarity: 'epic', desc: '无人机绕身飞行，自动射击。', base: { dmg: 7, n: 1, area: 1, cd: 0.7, speed: 1, dur: 0.7, pierce: 0 } },
  turret: { name: '炮塔', icon: 'turret', tags: ['summon'], rarity: 'rare', desc: '部署炮塔，自动炮击附近的敌人。', base: { dmg: 14, n: 1, area: 1, cd: 1.1, speed: 1, dur: 0.7, pierce: 0 } },
  spirit: { name: '元素灵', icon: 'spirit', tags: ['summon'], rarity: 'rare', desc: '召唤元素灵近战追击敌人。', base: { dmg: 12, n: 1, area: 1, cd: 0.6, speed: 1, dur: 1, pierce: 0 } },
};

/* ------------------------------------------------------------------ 进化（武器满级 + 指定被动满级） */
export const EVOS = {
  v_sword: { name: '剑阵·万剑归宗', weapon: 'sword', need: 'p_crit', desc: '双层剑阵反向旋转，暴击率额外 +15%。' },
  v_nova: { name: '炎爆·日冕', weapon: 'nova', need: 'p_area', desc: '双重火环，并留下燃烧地面。' },
  v_lightning: { name: '天罚·雷暴', weapon: 'lightning', need: 'p_haste', desc: '双链齐发并麻痹敌人，冷却大幅缩短。' },
  v_boom: { name: '飓风回旋', weapon: 'boomerang', need: 'p_swift', desc: '巨型回旋镖环绕飞行后返回，体积翻倍。' },
  v_poison: { name: '瘟疫蔓延', weapon: 'poison', need: 'p_duration', desc: '毒雾跟随玩家并大幅扩大。' },
  v_frost: { name: '绝对零度', weapon: 'frost', need: 'p_shield', desc: '冰域扩大，周期性冻结敌人。' },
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
card('passive', 'p_magnet', '磁吸', '拾取范围 +35% / 级', 'common', [], 'magnet', (s, l) => { s.magnet *= 1 + 0.35 * l; });
card('passive', 'p_shield', '护盾', '每 12 秒获得 12×等级 的护盾', 'rare', ['frost'], 'shield', (s, l) => { s.shieldAmt += 12 * l; });
card('passive', 'p_revive', '复苏', '倒下时原地复活并回满生命（每级 +1 次）', 'legend', [], 'cross', (s, l) => { s.revive += l; }, 2);
card('passive', 'p_swift', '疾步', '移速 +6% / 级', 'common', [], 'boot', (s, l) => { s.speed *= 1 + 0.06 * l; });
card('passive', 'p_vital', '体魄', '最大生命 +15% / 级', 'common', [], 'heart', (s, l) => { s.maxHp *= 1 + 0.15 * l; });
card('passive', 'p_duration', '持久', '技能持续时间 +10% / 级', 'common', ['poison'], 'hourglass', (s, l) => { s.dur += 0.1 * l; });
card('passive', 'p_amount', '多重', '武器数量 +1（1 / 3 / 5 级各 +1）', 'epic', [], 'multi', (s, l) => { s.amount += Math.ceil(l / 2); });
card('passive', 'p_regen', '再生', '每秒回复 0.25×等级 生命', 'common', ['frost'], 'leaf', (s, l) => { s.regen += 0.25 * l; });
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
card('defense', 'f_bulwark', '坚壁', '受到的伤害 -6% / 级', 'common', [], 'shield', (s, l) => { s.dmgTaken *= 1 - 0.06 * l; });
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
card('economy', 'c_xp', '博学', '经验获取 +8% / 级', 'common', [], 'book', (s, l) => { s.xpMul += 0.08 * l; });
card('economy', 'c_gold', '点金术', '敌人掉落金币几率 +4% / 级，金币经验 +20% / 级', 'common', [], 'coin', (s, l) => { s.gold = l; });
card('economy', 'c_reroll', '命运骰', '刷新次数 +1 / 级', 'common', [], 'dice', null);
card('economy', 'c_luck', '幸运星', '稀有及以上卡牌出现率 +20% / 级', 'rare', [], 'clover', (s, l) => { s.luck += 0.2 * l; });
card('economy', 'c_feast', '丰盛宴', '立即回复 35% 生命', 'common', [], 'feast', null, 3);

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
  const t = { fire: 0, frost: 0, lightning: 0, poison: 0, phys: 0, summon: 0 };
  const inc = (tags) => { for (const k of tags) if (t[k] != null) t[k]++; };
  if (weapons) for (const w of weapons) inc(WEAPONS[w.id].tags);
  for (const id in cards) { const c = CARD[id]; if (c && c.tags.length) inc(c.tags); }
  return t;
}

export function computeStats(ch, cards, weapons) {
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
  const tc = tagCounts(cards, weapons);
  if (tc.fire >= 3) st.elemMul.fire += 0.3;
  if (tc.fire >= 5) st.burnBoom = true;
  if (tc.frost >= 3) st.slowMul += 0.25;
  if (tc.frost >= 5) st.brittle = true;
  if (tc.lightning >= 3) st.elemMul.lightning += 0.15;
  if (tc.lightning >= 5) st.critZap = true;
  if (tc.poison >= 3) st.elemMul.poison += 0.3;
  if (tc.poison >= 5) st.poisonBoom = true;
  if (tc.phys >= 3) st.physMul += 0.12;
  if (tc.phys >= 5) st.critDmg += 0.4;
  if (tc.summon >= 3) st.summonMul += 0.25;
  if (tc.summon >= 5) st.summonN += 1;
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
