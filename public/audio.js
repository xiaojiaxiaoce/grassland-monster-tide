// 草原怪潮 — WebAudio 合成音效 + 程序化背景音乐（无任何外部素材；首次触摸后解锁）
const GAP = { hit: 70, crit: 90, kill: 90, gem: 45, zap: 90, boom: 90, hurt: 160, block: 90, freeze: 200, heal: 150, coin: 80, dash: 120, warn: 300,
  // 元素反应（扩散/感电/爆燃/超导）：同类最小间隔 300ms。旧版没登记 → 默认 40ms，
  // 密集反应时双音方波 25 次/秒 = 频繁滴滴滴。另有全局上限见 play()。
  reaction: 300, reaction0: 300, reaction1: 300, reaction2: 300, reaction3: 300, reaction4: 300, reaction5: 300, reaction6: 300, reaction7: 300 };
for (const k of ['shoot0', 'shoot2', 'shoot4', 'shoot6', 'shoot7', 'shoot8', 'shoot9', 'shoot11']) GAP[k] = 75;
for (let i = 0; i < 6; i++) { GAP['hit' + i] = 65; GAP['crit' + i] = 110; } GAP.slash = 90;

const arp = (a, fs, type = 'triangle', step = 0.06, dur = 0.12, vol = 0.07) => fs.forEach((f, i) => a.tone(type, f, f, dur, vol, i * step));

const SOUNDS = {
  shoot0: (a) => a.tone('triangle', 560, 320, 0.08, 0.05),
  shoot2: (a) => { a.noise(0.3, 0.12, 'lowpass', 400, 2400); a.tone('sawtooth', 120, 60, 0.25, 0.06); },
  shoot4: (a) => { a.noise(0.25, 0.08, 'bandpass', 800, 300); a.tone('square', 300, 120, 0.2, 0.03); },
  shoot6: (a) => a.noise(0.3, 0.06, 'bandpass', 500, 200),
  shoot7: (a) => a.tone('sine', 400, 700, 0.12, 0.05),
  shoot8: (a) => a.noise(0.05, 0.05, 'highpass', 3000, 3000),
  shoot9: (a) => a.tone('triangle', 200, 90, 0.15, 0.07),
  shoot11: (a) => { a.tone('square', 180, 70, 0.1, 0.05); a.noise(0.08, 0.06, 'lowpass', 1200, 400); },
  zap: (a) => { a.noise(0.12, 0.1, 'highpass', 2500, 5000); a.tone('sawtooth', 900, 200, 0.12, 0.04); },
  boom: (a) => { a.noise(0.35, 0.2, 'lowpass', 900, 80); a.tone('sine', 110, 40, 0.3, 0.12); },
  // 命中分层：普通命中短促低音量 + 随机音高（密集时靠 play() 命中族节流衰减）；暴击独立金属高音 + 双击，与普通命中明显区分
  // 分层打击音：命中闷响层（低频体感）+ 元素音色层 + 破空/爆裂层，程序合成零素材
  hit: (a) => { const f = 900 + Math.random() * 500; a.tone('square', f, f * 0.55, 0.045, 0.022); a.noise(0.03, 0.02, 'highpass', 3500, 3500); },
  hit0: (a) => { a.tone('sine', 175, 68, 0.09, 0.075); a.noise(0.05, 0.05, 'lowpass', 900, 300); a.tone('triangle', 720 + Math.random() * 260, 420, 0.04, 0.02); },        // 物理：闷响+斩切
  hit1: (a) => { a.noise(0.16, 0.085, 'lowpass', 1100, 160); a.tone('sawtooth', 130, 55, 0.14, 0.05); a.noise(0.05, 0.03, 'bandpass', 2400, 900, 0.02); },              // 火：轰燃
  hit2: (a) => { a.tone('sine', 2350 + Math.random() * 700, 1500, 0.09, 0.04); a.noise(0.07, 0.045, 'highpass', 5200, 7000); a.tone('triangle', 3400, 2600, 0.05, 0.02, 0.025); }, // 冰：脆裂
  hit3: (a) => { a.noise(0.06, 0.07, 'highpass', 3800, 6500); a.tone('square', 1500, 320, 0.07, 0.035); a.tone('sawtooth', 260, 90, 0.06, 0.03, 0.015); },               // 雷：噼啪
  hit4: (a) => { a.noise(0.2, 0.045, 'bandpass', 1600, 700); a.tone('sine', 420, 190, 0.13, 0.03); a.noise(0.1, 0.025, 'highpass', 4200, 3000, 0.05); },                    // 毒：滋滋腐蚀
  hit5: (a) => { a.tone('triangle', 880, 1320, 0.11, 0.04); a.tone('sine', 1760, 2200, 0.09, 0.025, 0.03); a.noise(0.05, 0.02, 'highpass', 6000, 8000); },                  // 召唤：灵光铃
  crit: (a) => { a.tone('square', 2100, 1400, 0.07, 0.045); a.tone('triangle', 2800, 2100, 0.09, 0.04, 0.03); a.noise(0.06, 0.045, 'highpass', 5000, 5000); },
  crit0: (a) => { a.tone('sine', 220, 45, 0.2, 0.14); a.noise(0.14, 0.1, 'lowpass', 1600, 200); a.tone('square', 2400, 1500, 0.08, 0.045); a.noise(0.07, 0.05, 'highpass', 5500, 5500, 0.02); },
  crit1: (a) => { a.noise(0.34, 0.17, 'lowpass', 1300, 70); a.tone('sine', 150, 38, 0.3, 0.13); a.tone('sawtooth', 320, 80, 0.18, 0.05, 0.02); },
  crit2: (a) => { a.tone('sine', 2900, 1700, 0.16, 0.06); a.noise(0.16, 0.08, 'highpass', 4800, 8000); a.tone('triangle', 3900, 2900, 0.1, 0.04, 0.04); a.tone('sine', 190, 80, 0.14, 0.07); },
  crit3: (a) => { a.noise(0.13, 0.12, 'highpass', 3200, 7000); a.tone('square', 1900, 240, 0.13, 0.055); a.tone('sine', 240, 55, 0.18, 0.11, 0.02); },
  crit4: (a) => { a.noise(0.36, 0.09, 'bandpass', 1900, 500); a.tone('sine', 520, 120, 0.24, 0.06); a.noise(0.2, 0.05, 'lowpass', 900, 150, 0.04); },
  crit5: (a) => { a.tone('triangle', 1047, 2093, 0.18, 0.06); a.tone('sine', 2093, 3136, 0.14, 0.04, 0.05); a.noise(0.12, 0.04, 'highpass', 6500, 9000); a.tone('sine', 200, 70, 0.16, 0.08); },
  slash: (a) => { a.noise(0.13, 0.055, 'bandpass', 700, 3400); a.noise(0.09, 0.03, 'highpass', 3000, 6000, 0.03); },   // 刀光破空：带通扫频上扬
  kill: (a) => { a.noise(0.22, 0.055, 'bandpass', 2200, 320); a.tone('triangle', 520, 110, 0.18, 0.045); a.tone('sine', 150, 55, 0.14, 0.05); },   // 击杀消散：下扫+闷响
  hurt: (a) => { a.tone('sawtooth', 180, 60, 0.22, 0.14); a.noise(0.12, 0.1, 'lowpass', 600, 200); },
  block: (a) => a.tone('triangle', 900, 1300, 0.06, 0.07),
  level: (a) => { [523, 659, 784, 1047].forEach((f, i) => a.tone('triangle', f, f, 0.14, 0.1, i * 0.08)); },
  warn: (a) => { a.tone('sawtooth', 220, 110, 0.3, 0.1); a.tone('sawtooth', 220, 110, 0.3, 0.1, 0.35); },
  gem: (a) => a.tone('sine', 1200 + Math.random() * 300, 1800, 0.06, 0.035),
  heal: (a) => a.tone('sine', 500, 900, 0.2, 0.08),
  coin: (a) => { a.tone('square', 1300, 1300, 0.05, 0.04); a.tone('square', 1750, 1750, 0.1, 0.04, 0.05); },
  chest: (a) => { [659, 784, 988, 1319].forEach((f, i) => a.tone('triangle', f, f, 0.2, 0.1, i * 0.1)); },
  freeze: (a) => { a.noise(0.3, 0.08, 'highpass', 4000, 1500); a.tone('sine', 1500, 700, 0.25, 0.05); },
  dash: (a) => a.noise(0.18, 0.1, 'bandpass', 600, 2400),
  banner1: (a) => a.tone('sawtooth', 110, 165, 0.6, 0.1),
  banner2: (a) => { for (let i = 0; i < 3; i++) a.tone('sawtooth', 80, 55, 0.4, 0.16, i * 0.45); },
  banner3: (a) => { [523, 659, 784, 1047, 1319, 1568].forEach((f, i) => a.tone('triangle', f, f, 0.3, 0.1, i * 0.12)); },
  banner4: (a) => a.tone('triangle', 392, 784, 0.5, 0.1),
  banner5: (a) => { [392, 330, 262, 196].forEach((f, i) => a.tone('sawtooth', f, f * 0.97, 0.35, 0.09, i * 0.22)); },
  click: (a) => a.tone('square', 660, 660, 0.03, 0.03),
  card: (a) => a.tone('triangle', 700, 1050, 0.1, 0.07),
  legend: (a) => { [1047, 1319, 1568, 2093].forEach((f, i) => a.tone('sine', f, f, 0.22, 0.08, i * 0.06)); a.noise(0.4, 0.04, 'highpass', 6000, 3000); },
  reroll: (a) => { a.tone('square', 500, 250, 0.06, 0.04); a.tone('square', 400, 600, 0.06, 0.04, 0.06); },
  // 掉落物（按 codeIndex）：各不相同的音高小琶音
  pickup0: (a) => arp(a, [523, 659, 784]),
  pickup1: (a) => arp(a, [587, 740, 880]),
  pickup2: (a) => { a.noise(0.4, 0.2, 'lowpass', 700, 60); a.tone('sine', 130, 38, 0.4, 0.16); a.tone('triangle', 262, 131, 0.2, 0.06); },   // 炸弹：低频轰
  pickup3: (a) => arp(a, [659, 784, 988]),
  pickup4: (a) => { arp(a, [784, 988, 1175, 1568, 1976, 2349], 'sine', 0.05, 0.2, 0.07); a.noise(0.3, 0.03, 'highpass', 6000, 9000); },   // 星星：上行闪亮
  pickup5: (a) => arp(a, [880, 1047, 1319]),
  pickup6: (a) => { arp(a, [1047, 1319, 1568, 2093], 'triangle', 0.07, 0.22, 0.08); a.tone('sine', 2093, 2093, 0.3, 0.05, 0.3); },
  reaction: (a) => { a.tone('triangle', 660, 660, 0.08, 0.04); a.tone('triangle', 990, 990, 0.12, 0.04, 0.08); },   // 元素反应：双音（三角波，不刺耳）
  reaction0: (a) => { a.noise(0.14, 0.05, 'bandpass', 900, 300); a.tone('triangle', 520, 780, 0.12, 0.04); },          // 扩散爆炸
  reaction1: (a) => { a.noise(0.08, 0.04, 'highpass', 3500, 6000); a.tone('triangle', 1175, 1568, 0.1, 0.035); },     // 感电连锁
  reaction2: (a) => { a.noise(0.18, 0.06, 'lowpass', 1200, 200); a.tone('triangle', 392, 587, 0.14, 0.04); },         // 剧毒爆燃
  reaction3: (a) => { a.tone('sine', 1319, 1976, 0.14, 0.04); a.tone('sine', 1976, 2637, 0.1, 0.025, 0.06); },       // 超导破防：清脆冰晶，不滴滴
  reaction4: (a) => { a.noise(0.16, 0.06, 'lowpass', 900, 160); a.tone('sine', 196, 392, 0.16, 0.045); },                 // 湮灭/爆发：低轰
  reaction5: (a) => { a.tone('triangle', 784, 1175, 0.13, 0.04); a.tone('sine', 1568, 2093, 0.1, 0.025, 0.05); },          // 圣光系：明亮双音
  reaction6: (a) => { a.noise(0.12, 0.045, 'bandpass', 1400, 500); a.tone('triangle', 440, 330, 0.12, 0.035); },           // 影/毒系：暗哑腐蚀
  reaction7: (a) => { a.noise(0.1, 0.05, 'highpass', 2600, 4200); a.tone('square', 880, 1320, 0.08, 0.025); },             // 工程/过载：电火花
};

// ───────── 背景音乐：C 大调五声田园动机（8 小节 × 16 分音符步，MIDI 音高写死，0 = 休止）─────────
const MEL = [
  76, 0, 79, 0, 81, 0, 79, 76, 0, 74, 72, 0, 74, 0, 0, 0,     // E G A G E D C D
  76, 0, 79, 0, 81, 0, 84, 81, 0, 79, 0, 76, 0, 0, 0, 0,      // E G A C' A G E
  74, 0, 76, 0, 79, 0, 76, 74, 0, 72, 74, 0, 0, 0, 0, 0,      // D E G E D C D
  72, 0, 0, 0, 74, 0, 76, 0, 79, 0, 0, 0, 81, 0, 0, 0,        // C . D E G . A
  81, 0, 84, 0, 81, 0, 79, 76, 0, 79, 0, 81, 0, 0, 0, 0,      // A C' A G E G A
  79, 0, 81, 0, 84, 0, 86, 84, 0, 81, 0, 79, 0, 0, 0, 0,      // G A C' D' C' A G
  76, 0, 79, 0, 76, 0, 74, 72, 0, 74, 0, 76, 0, 74, 0, 0,     // E G E D C D E D
  72, 0, 0, 0, 0, 0, 67, 0, 72, 0, 0, 0, 0, 0, 0, 0,          // C . . G, C
];
// 动机变形（boss 用）：C→A、D→C，其余保留，落进 A 小调五声
const BOSS_MEL = MEL.map((m) => (!m ? 0 : m % 12 === 0 ? m - 3 : m % 12 === 2 ? m - 2 : m));
// boss 低音 ostinato（A 小调，16 分音符）
const BOSS_OST = [45, 45, 57, 45, 48, 45, 52, 45, 45, 45, 57, 45, 43, 45, 52, 43];
// 和声：C Am F Gsus Am F Gsus C（全部落在五声内）
const ROOT = [48, 45, 41, 43, 45, 41, 43, 48];
const CHORD = [[60, 64, 67], [57, 60, 64], [53, 57, 60], [55, 60, 62], [57, 60, 64], [53, 57, 60], [55, 60, 62], [60, 64, 67]];
const SCENES = { menu: { bpm: 92, bars: 8 }, battle: { bpm: 120, bars: 8 }, boss: { bpm: 132, bars: 8 }, over: { bpm: 66, bars: 16 } };
const TICK_MS = 30, LOOKAHEAD = 0.12, MUSIC_TRIM = 0.6;
const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
const clamp01 = (v) => Math.min(1, Math.max(0, +v || 0));
const span = (pos) => { for (let k = 1; k <= 6; k++) if (MEL[(pos + k) % 128]) return k; return 6; };   // 到下一个音的步数
const now = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

export class Sfx {
  constructor() {
    this.ctx = null; this.on = true; this.vol = 0.6; this.last = {}; this.buf = null; this.master = null; this.comp = null;
    this._rxAt = []; this._hitAt = []; this._volScale = 1;   // 反应/命中音效全局节流窗口 + 频率衰减音量
    this.stats = { played: {}, dropped: {} };   // 音效触发计数（验收/调试：单位时间触发次数有上限）
    // 背景音乐状态（unlock 前只记状态）
    this.music = null; this.musicOn = true; this.musicVol = 0.35;
    this.mScene = 'off'; this.mWant = 'off'; this.mInt = 0; this.mWantInt = 0;
    this.mPos = 0; this.mNext = 0; this.mCarry = 0; this.mSuspended = false; this._mTimer = null;
  }

  // 浏览器要求首次用户手势后才能出声
  unlock() {
    if (!this.ctx) {
      const W = typeof window !== 'undefined' ? window : typeof globalThis !== 'undefined' ? globalThis : {};
      const AC = W.AudioContext || W.webkitAudioContext;
      if (!AC) return;
      try { this.ctx = new AC(); } catch (e) { return; }
      const c = this.ctx;
      this.master = c.createGain(); this.master.gain.value = this.on ? this.vol : 0;
      const comp = c.createDynamicsCompressor();
      this.master.connect(comp); comp.connect(c.destination);
      this.comp = comp;
      this.music = c.createGain(); this.music.gain.value = this._mGain(); this.music.connect(comp);   // 音乐独立增益，与音效互不影响
      const b = c.createBuffer(1, c.sampleRate, c.sampleRate), d = b.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      this.buf = b;
    }
    if (this.ctx.state === 'suspended') this._ctxCall('resume');
    this._mSync();
  }

  _ctxCall(fn) { try { const p = this.ctx[fn](); if (p && p.catch) p.catch(() => {}); } catch (e) { /* 忽略 */ } }

  setOn(v) { this.on = !!v; if (this.master) this.master.gain.value = this.on ? this.vol : 0; }
  setVol(v) { this.vol = v; if (this.master && this.on) this.master.gain.value = v; }
  suspend() { this.mSuspended = true; this._mStop(); if (this.ctx && this.ctx.state === 'running') this._ctxCall('suspend'); }
  resume() { this.mSuspended = false; if (this.ctx && this.ctx.state === 'suspended') this._ctxCall('resume'); this._mSync(); }

  // ───────── 背景音乐 API ─────────
  setMusicOn(v) { this.musicOn = !!v; if (this.music) this.music.gain.value = this._mGain(); this._mSync(); }
  setMusicVol(v) { this.musicVol = clamp01(v); if (this.music) this.music.gain.value = this._mGain(); }
  setScene(scene, opt) {
    if (scene !== 'off' && !SCENES[scene]) return;
    this.mWant = scene;
    if (opt && opt.intensity !== undefined) this.mWantInt = clamp01(opt.intensity);
    this._mSync();
  }
  _mGain() { return this.musicOn ? this.musicVol * MUSIC_TRIM : 0; }

  // 调度器：全局只有一份；场景/强度层只在停转时或小节边界切换
  _mSync() {
    const run = !!this.ctx && this.musicOn && this.mWant !== 'off' && !this.mSuspended;
    if (!run) { this._mStop(); return; }
    if (this._mTimer == null) {
      if (this.mWant !== this.mScene) { this.mScene = this.mWant; this.mInt = this.mWantInt; this.mPos = 0; }
      this.mNext = this.ctx.currentTime + 0.05;
      this._mTimer = setInterval(() => this._mTick(), TICK_MS);
    }
  }
  _mStop() { if (this._mTimer != null) { clearInterval(this._mTimer); this._mTimer = null; } }
  _mTick() {
    const c = this.ctx;
    if (!c || this._mTimer == null || c.state !== 'running') return;
    if (this.mNext < c.currentTime) this.mNext = c.currentTime + 0.02;   // 掉帧后不补排过期音符
    let guard = 0;
    while (this.mNext < c.currentTime + LOOKAHEAD && guard++ < 16) {
      if (this.mPos % 16 === 0) {   // 小节边界：切场景 / 切强度层
        if (this.mWant !== this.mScene) { this.mScene = this.mWant; this.mPos = 0; }
        this.mInt = this.mWantInt;
      }
      this._mStepAt(this.mPos, this.mNext);
      this.mPos = (this.mPos + 1) % (SCENES[this.mScene].bars * 16);
      this.mNext += 60 / SCENES[this.mScene].bpm / 4;
    }
  }

  // 排一个 16 分音符步上的所有声部
  _mStepAt(pos, t) {
    const sc = this.mScene, cfg = SCENES[sc];
    if (!cfg) return;
    const sd = 60 / cfg.bpm / 4, s = pos % 16, bar = Math.floor(pos / 16) % cfg.bars, I = this.mInt;
    const root = ROOT[bar % 8], ch = CHORD[bar % 8];
    if (sc === 'menu') {            // 92BPM：三角波拨弦主旋律 + 轻低音 + 稀疏和弦垫
      const p = MEL[pos % 128];
      if (p) this._mNote('triangle', p, t, sd * span(pos) * 0.95, 0.16, { a: 0.005, d: 0.12, s: 0.3, r: 0.2, cut: 3200, cut1: 1200 });
      if (s === 0 || s === 8) this._mNote('sine', root - 12, t, sd * 6, 0.2, { a: 0.01, d: 0.2, s: 0.5, r: 0.2, cut: 700 });
      if (s === 0 && bar % 2 === 0) for (const n of ch) this._mNote('triangle', n, t, sd * 15, 0.035, { a: 0.3, d: 0.4, s: 0.8, r: 0.7, cut: 1500 });
    } else if (sc === 'battle') {   // 120BPM：同动机节奏化，intensity 分 4 层
      const L = I < 0.25 ? 1 : I < 0.5 ? 2 : I < 0.75 ? 3 : 4;
      if (s % 4 === 0) this._mKick(t, 0.42);
      if (s % 4 === 0 || s % 8 === 6) this._mNote('sawtooth', root - 12, t, sd * 1.7, 0.15, { a: 0.005, d: 0.08, s: 0.5, r: 0.06, cut: 520, cut1: 170 });
      if (L >= 2 && s % 2 === 0) this._mHat(t, s % 4 === 2 ? 0.07 : 0.04);                                  // + 踩镲
      if (L >= 3) this._mNote('square', [ch[0], ch[2], ch[1] + 12, ch[2]][s % 4] + 12, t, sd * 0.9, 0.045, { a: 0.004, d: 0.05, s: 0.4, r: 0.05, cut: 2600 });   // + 琶音
      if (L >= 4) {                                                                                          // + 主旋律八度
        const p = MEL[pos % 128];
        if (p) {
          this.mCarry = p;
          this._mNote('square', p, t, sd * 1.5, 0.09, { a: 0.004, d: 0.07, s: 0.45, r: 0.06, cut: 2400 });
          this._mNote('triangle', p + 12, t, sd * 1.5, 0.06, { a: 0.004, d: 0.07, s: 0.45, r: 0.06, cut: 3200 });
        } else if (s % 2 === 0 && this.mCarry) this._mNote('triangle', this.mCarry, t, sd * 0.8, 0.045, { a: 0.004, d: 0.05, s: 0.4, r: 0.05, cut: 2200 });
      }
    } else if (sc === 'boss') {     // 132BPM：小调紧张：低音 ostinato + 密鼓 + 动机变形
      this._mNote('sawtooth', BOSS_OST[s], t, sd * 0.85, 0.15, { a: 0.004, d: 0.06, s: 0.45, r: 0.05, cut: 800, cut1: 240 });
      if (s % 4 === 0 || s === 10 || (I > 0.6 && s === 14)) this._mKick(t, 0.42);
      if (s === 4 || s === 12) this._mSnare(t, 0.11);
      if (s % 2 === 0 || I > 0.5) this._mHat(t, s % 4 === 2 ? 0.06 : 0.035);
      const p = BOSS_MEL[pos % 128];
      if (p) {
        this._mNote('sawtooth', p, t, sd * 1.8, 0.085, { a: 0.004, d: 0.08, s: 0.5, r: 0.07, cut: 2000 });
        if (I > 0.75) this._mNote('triangle', p + 12, t, sd * 1.8, 0.05, { a: 0.004, d: 0.08, s: 0.5, r: 0.07, cut: 3000 });
      }
      if (s === 0 && bar % 2 === 0) this._mNote('sawtooth', 45, t, sd * 30, 0.035, { a: 0.2, d: 0.5, s: 0.8, r: 0.4, cut: 600 });
    } else if (sc === 'over') {     // 66BPM：主旋律放慢一倍 + 长音垫渐弱循环
      const fade = 1 - 0.8 * (bar / (cfg.bars - 1)), p = pos % 2 === 0 ? MEL[(pos >> 1) % 128] : 0;
      if (p) this._mNote('triangle', p, t, sd * 5, 0.15 * (0.5 + 0.5 * fade), { a: 0.02, d: 0.5, s: 0.4, r: 0.6, cut: 2200, cut1: 900 });
      if (s === 0) {
        const c2 = CHORD[(bar >> 1) % 8];
        for (const n of c2) this._mNote('sine', n, t, sd * 15, 0.05 * fade, { a: 0.6, d: 1.2, s: 0.6, r: 1.2, cut: 1200 });
        this._mNote('sine', ROOT[(bar >> 1) % 8] - 12, t, sd * 14, 0.16 * fade, { a: 0.05, d: 0.6, s: 0.6, r: 0.6, cut: 500 });
      }
    }
  }

  // 乐音音色：振荡器 → 低通 → ADSR 包络 → musicGain
  _mNote(type, midi, t, dur, vol, o = {}) {
    const c = this.ctx, osc = c.createOscillator(), f = c.createBiquadFilter(), g = c.createGain();
    const a = o.a === undefined ? 0.008 : o.a, d = o.d === undefined ? 0.08 : o.d, s = o.s === undefined ? 0.5 : o.s, r = o.r === undefined ? 0.08 : o.r;
    const hold = Math.max(dur, a + d), sus = Math.max(0.0001, vol * s);
    osc.type = type; osc.frequency.setValueAtTime(hz(midi), t);
    f.type = 'lowpass'; f.frequency.setValueAtTime(o.cut || 2400, t);
    if (o.cut1) f.frequency.exponentialRampToValueAtTime(o.cut1, t + hold);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + a);
    g.gain.linearRampToValueAtTime(sus, t + a + d);
    g.gain.setValueAtTime(sus, t + hold);
    g.gain.linearRampToValueAtTime(0.0001, t + hold + r);
    osc.connect(f); f.connect(g); g.connect(this.music);
    osc.start(t); osc.stop(t + hold + r + 0.02);
  }
  // 底鼓：正弦扫频
  _mKick(t, vol) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.16);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    o.connect(g); g.connect(this.music); o.start(t); o.stop(t + 0.24);
  }
  // 踩镲 / 军鼓：噪声 + 滤波
  _mNoise(t, vol, dur, ftype, freq) {
    const c = this.ctx, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = this.buf; s.loop = true; f.type = ftype; f.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(this.music); s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.02);
  }
  _mHat(t, vol) { this._mNoise(t, vol, 0.045, 'highpass', 7000); }
  _mSnare(t, vol) { this._mNoise(t, vol, 0.13, 'bandpass', 1800); }

  tone(type, f0, f1, dur, vol, delay = 0) {
    vol *= this._volScale;
    const c = this.ctx, t = c.currentTime + delay, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + 0.02);
  }

  noise(dur, vol, ftype, f0, f1, delay = 0) {
    vol *= this._volScale;
    const c = this.ctx, t = c.currentTime + delay, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = this.buf; s.loop = true; f.type = ftype; f.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(this.master); s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.02);
  }

  play(name, dist) {   // dist：距镜头中心米数，音量随距离衰减
    if (!this.on || !this.ctx || this.ctx.state !== 'running') return;
    const t = now();
    if (t - (this.last[name] || 0) < (GAP[name] || 40)) { this.stats.dropped[name] = (this.stats.dropped[name] || 0) + 1; return; }
    // 反应类全局上限：任意反应间隔 ≥150ms 且 1 秒内最多 3 次（四类轮着触发也不刷屏滴滴）
    const isRx = name.startsWith('reaction');
    if (isRx) {
      this._rxAt = this._rxAt.filter((x) => t - x < 1000);
      if (this._rxAt.length >= 3 || (this._rxAt.length && t - this._rxAt[this._rxAt.length - 1] < 150)) {
        this.stats.dropped[name] = (this.stats.dropped[name] || 0) + 1; return;
      }
      this._rxAt.push(t);
      this._volScale = Math.max(0.35, 1 / (1 + 0.45 * (this._rxAt.length - 1)));   // 触发越密音量越衰减
    }
    // 命中族（hit/crit/kill）全局节流：1 秒最多 16 次，越密音量越衰减；暴击优先，满窗时只放暴击
    const isCrit = name.startsWith('crit');
    if (name.startsWith('hit') || isCrit || name === 'kill' || name === 'slash') {
      this._hitAt = this._hitAt.filter((x) => t - x < 1000);
      if (this._hitAt.length >= 16 && !isCrit) { this.stats.dropped[name] = (this.stats.dropped[name] || 0) + 1; return; }
      this._hitAt.push(t);
      this._volScale = Math.max(0.3, 1 / (1 + 0.14 * Math.max(0, this._hitAt.length - 4)));
    }
    if (Number.isFinite(dist)) this._volScale *= Math.min(1, Math.max(0.16, 1.18 - dist / 26));   // 距离衰减：近处满音量，26 米外剩 16%
    this.last[name] = t;
    this.stats.played[name] = (this.stats.played[name] || 0) + 1;
    const f = SOUNDS[name];
    if (f) { try { f(this); } catch (e) { /* 忽略单次合成失败 */ } }
    this._volScale = 1;
  }
}
