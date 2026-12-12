// 草原怪潮 — WebAudio 合成音效（无任何外部素材；首次触摸后解锁）
const GAP = { hit: 55, kill: 90, gem: 45, zap: 90, boom: 90, hurt: 160, block: 90, freeze: 200, heal: 150, coin: 80, dash: 120, warn: 300 };
for (const k of ['shoot0', 'shoot2', 'shoot4', 'shoot6', 'shoot7', 'shoot8', 'shoot9', 'shoot11']) GAP[k] = 75;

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
  hit: (a) => { a.tone('square', 1300, 700, 0.05, 0.03); a.noise(0.04, 0.03, 'highpass', 3500, 3500); },
  kill: (a) => a.tone('square', 300, 90, 0.07, 0.035),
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
};

export class Sfx {
  constructor() { this.ctx = null; this.on = true; this.vol = 0.6; this.last = {}; this.buf = null; this.master = null; }

  // 浏览器要求首次用户手势后才能出声
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try { this.ctx = new AC(); } catch (e) { return; }
      const c = this.ctx;
      this.master = c.createGain(); this.master.gain.value = this.on ? this.vol : 0;
      const comp = c.createDynamicsCompressor();
      this.master.connect(comp); comp.connect(c.destination);
      const b = c.createBuffer(1, c.sampleRate, c.sampleRate), d = b.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      this.buf = b;
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  setOn(v) { this.on = !!v; if (this.master) this.master.gain.value = this.on ? this.vol : 0; }
  setVol(v) { this.vol = v; if (this.master && this.on) this.master.gain.value = v; }
  suspend() { if (this.ctx && this.ctx.state === 'running') this.ctx.suspend().catch(() => {}); }
  resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {}); }

  tone(type, f0, f1, dur, vol, delay = 0) {
    const c = this.ctx, t = c.currentTime + delay, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + 0.02);
  }

  noise(dur, vol, ftype, f0, f1, delay = 0) {
    const c = this.ctx, t = c.currentTime + delay, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = this.buf; s.loop = true; f.type = ftype; f.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(this.master); s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.02);
  }

  play(name) {
    if (!this.on || !this.ctx || this.ctx.state !== 'running') return;
    const now = performance.now();
    if (now - (this.last[name] || 0) < (GAP[name] || 40)) return;
    this.last[name] = now;
    const f = SOUNDS[name];
    if (f) { try { f(this); } catch (e) { /* 忽略单次合成失败 */ } }
  }
}
