// 草原怪潮 — WebSocket 客户端（房间、断线重连）+ WebRTC 语音/DataChannel 直连。
// 房间模式：'auto' = 开局前按房主↔客人打洞结果判定（通→房主模拟+DC 直连，不通→服务器权威）；
// 'host' = 强制房主模拟（DC 通走直连、不通走服务器中转）；'server' = 强制服务器权威。
const store = {
  get(k) { try { return sessionStorage.getItem(k) || ''; } catch (e) { return ''; } },
  set(k, v) { try { sessionStorage.setItem(k, v); } catch (e) { /* 隐私模式 */ } },
};

/* ------------------------------------------------------------------ 语音（WebRTC 网状 P2P） */
// 只有 STUN、没有 TURN：双方都在对称 NAT 后时语音可能不通，游戏本身不受影响。
// STUN 国内优先（小米 / QQ），Google 垫底：国内网络下 Google STUN 常不可达，会拖慢/拖死打洞
const RTC_CFG = { iceServers: [{ urls: 'stun:stun.miwifi.com:3478' }, { urls: 'stun:stun.qq.com:3478' }, { urls: 'stun:stun1.l.google.com:19302' }] };
const DC_MAX_BUF = 262144;   // DataChannel 背压上限：积压超过就跳帧（增量快照靠关键帧兜底），不让旧包堵住新包
const MIC_OPTS = { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false };
const SPK_MIN = 0.1;      // 判定「正在说话」的音量阈值（0–1）
const SPK_HOLD = 320;     // 说话指示的保持时长（毫秒）

function candTypeOf(candStr) { const m = / typ (host|srflx|prflx|relay)\b/.exec(String(candStr || '')); return m ? m[1] : ''; }

export class Voice {
  constructor(net) {
    this.net = net;
    this.on = false;            // 默认静音：只有用户点了「开麦」才申请麦克风
    this.busy = false;
    this.stream = null; this.ctx = null; this.local = null;
    this.peers = new Map();     // 队友 id -> { pc, gen, polite, makingOffer, ignore, needOffer, pending, cands, an, src, audio, lv, until, chain }
    this.levels = new Map();    // 玩家 id -> 是否正在说话（1 / 0）
    this.seq = 0; this.buf = null; this.retryAt = 0; this.retries = 0;
    this.onDcMessage = null;    // (fromId, obj) 游戏消息经 DataChannel 到达（快照/小包/构筑/选卡/act）
    this.onDcState = null;      // (id, open) DataChannel 开/关通知（房主端据此重置瘦身缓存发关键帧）
    if (typeof document !== 'undefined') {
      const wake = () => this.wake();
      for (const ev of ['pointerdown', 'keydown', 'touchend']) document.addEventListener(ev, wake, { capture: true, passive: true });
    }
  }

  ctxOf() {
    if (!this.ctx) {
      const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
      if (!AC) return null;
      try { this.ctx = new AC(); } catch (e) { return null; }
    }
    if (this.ctx.state === 'suspended') { const p = this.ctx.resume(); if (p && p.catch) p.catch(() => {}); }
    return this.ctx;
  }

  wake() {   // 浏览器自动播放策略：任何一次点击 / 按键后恢复音频上下文与远端音频
    if (this.ctx && this.ctx.state === 'suspended') { const p = this.ctx.resume(); if (p && p.catch) p.catch(() => {}); }
    for (const p of this.peers.values()) if (p.audio && p.audio.paused) { const pr = p.audio.play(); if (pr && pr.catch) pr.catch(() => {}); }
  }

  async unmute() {
    if (this.on || this.busy) return;
    this.busy = true;
    try {
      if (typeof RTCPeerConnection === 'undefined') throw new Error('当前浏览器不支持 WebRTC 语音');
      const md = navigator.mediaDevices;
      if (!md || !md.getUserMedia) throw new Error('无法使用麦克风（需要 HTTPS 或 localhost）');
      const stream = await md.getUserMedia(MIC_OPTS);   // 只有用户点了开麦才申请麦克风
      this.stream = stream; this.on = true;
      const ac = this.ctxOf();
      if (ac) {
        const src = ac.createMediaStreamSource(stream), an = ac.createAnalyser();
        an.fftSize = 512; an.smoothingTimeConstant = 0.4; src.connect(an);
        this.local = { src, an, lv: 0, until: 0 };
      }
      for (const p of this.peers.values()) for (const t of stream.getAudioTracks()) p.pc.addTrack(t, stream);   // 已有连接：加轨后自动重新协商
      this.sync();
    } finally { this.busy = false; }
  }

  mute() {
    this.on = false;
    const s = this.stream; this.stream = null;
    if (s) for (const t of s.getTracks()) { try { t.stop(); } catch (e) { /* ignore */ } }
    if (this.local) { try { this.local.src.disconnect(); } catch (e) { /* ignore */ } this.local = null; }
    for (const p of this.peers.values()) for (const sn of p.pc.getSenders()) if (sn.track) { try { p.pc.removeTrack(sn); } catch (e) { /* ignore */ } }
    this.levels.delete(this.net.id);
  }

  stop() {   // 离开房间：关掉全部对等连接并释放麦克风
    for (const id of Array.from(this.peers.keys())) this.drop(id);
    this.mute(); this.levels.clear(); this.retryAt = 0; this.retries = 0;
  }

  rebuild() { for (const id of Array.from(this.peers.keys())) this.drop(id); this.sync(); }   // 断线重连 / 重新入房后：全部重建

  sync() {   // 按房间成员表补齐 / 清理对等连接
    const net = this.net;
    if (!net || !net.room || !net.id || typeof RTCPeerConnection === 'undefined') return;
    const ids = net.players.map((p) => p.id).filter((id) => id && id !== net.id);
    for (const id of Array.from(this.peers.keys())) if (ids.indexOf(id) < 0) this.drop(id);
    for (const id of ids) if (net.id < id && !this.peers.has(id)) this.make(id, 0);   // 只有 id 较小的一方主动发起，避免双方同时发 offer
  }

  make(id, gen) {   // gen 为 0 表示自己发起（分配新代号）；否则是应答对方的 offer（沿用对方代号）
    let pc;
    try { pc = new RTCPeerConnection(RTC_CFG); } catch (e) { return null; }
    const p = { pc, gen: gen || ++this.seq, polite: this.net.id > id, makingOffer: false, ignore: false, needOffer: !gen, pending: false, cands: [], an: null, src: null, audio: null, lv: 0, until: 0, chain: Promise.resolve(),
      dc: null, dcOpen: false, dcRtt: 0, dcPingAt: 0, candLocal: new Set(), candRemote: new Set(), selType: '', selRemote: '', statsAt: 0 };
    this.peers.set(id, p);
    // 游戏 DataChannel 只建在「涉及房主」的配对上（客人之间只有语音）：发起方（id 小者）创建，可靠有序——增量快照不能丢
    const involvesHost = this.net.host && (this.net.id === this.net.host || id === this.net.host);
    if (involvesHost && !gen) { try { this.bindDc(id, p, pc.createDataChannel('game', { ordered: true })); } catch (e) { /* 老浏览器不支持 DC：走 WS 中转 */ } }
    pc.ondatachannel = (e) => { if (e.channel && e.channel.label === 'game') this.bindDc(id, p, e.channel); };
    if (this.stream) for (const t of this.stream.getAudioTracks()) pc.addTrack(t, this.stream);
    else if (!gen) pc.addTransceiver('audio', { direction: 'recvonly' });   // 自己静音时也要能听到队友
    pc.onnegotiationneeded = () => { p.chain = p.chain.then(() => this.negotiate(id, p)).catch(() => {}); };
    pc.onicecandidate = (e) => {
      if (!e.candidate) return;
      const ty = candTypeOf(e.candidate.candidate); if (ty) p.candLocal.add(ty);   // 诊断：本地候选类型 host/srflx/relay
      this.sig(id, { k: 'c', gen: p.gen, cand: e.candidate.toJSON() });
    };
    pc.ontrack = (e) => this.attach(id, e.streams[0] || new MediaStream([e.track]));
    pc.onconnectionstatechange = () => {
      if (this.peers.get(id) !== p) return;
      const st = pc.connectionState;
      if (st === 'connected') { this.retries = 0; this.retryAt = 0; this.refreshStats(id, p); }
      else if (st === 'failed') { this.drop(id); this.retryAt = performance.now() + 2000 * Math.min(4, ++this.retries); }   // 失败后稍后自动重建
    };
    return p;
  }

  drop(id) {
    const p = this.peers.get(id);
    if (!p) return;
    this.peers.delete(id); this.levels.delete(id);
    if (p.dc) { p.dc.onopen = p.dc.onclose = p.dc.onmessage = p.dc.onerror = null; try { p.dc.close(); } catch (e) { /* ignore */ } p.dc = null; }
    if (p.dcOpen) { p.dcOpen = false; if (this.onDcState) this.onDcState(id, false); }
    p.pc.onnegotiationneeded = p.pc.onicecandidate = p.pc.ontrack = p.pc.onconnectionstatechange = p.pc.ondatachannel = null;
    try { p.pc.close(); } catch (e) { /* ignore */ }
    if (p.src) { try { p.src.disconnect(); } catch (e) { /* ignore */ } }
    if (p.audio) { try { p.audio.pause(); p.audio.srcObject = null; p.audio.remove(); } catch (e) { /* ignore */ } }
  }

  attach(id, stream) {
    const p = this.peers.get(id);
    if (!p) return;
    const ac = this.ctxOf();
    if (ac) {
      try {
        if (p.src) p.src.disconnect();
        p.src = ac.createMediaStreamSource(stream);
        p.an = ac.createAnalyser(); p.an.fftSize = 512; p.an.smoothingTimeConstant = 0.4;
        p.src.connect(p.an);   // 只进分析器，不接扬声器（播放走下面的 <audio>）
      } catch (e) { p.an = null; }
    }
    if (!p.audio) { const a = document.createElement('audio'); a.autoplay = true; a.setAttribute('playsinline', ''); a.style.display = 'none'; document.body.appendChild(a); p.audio = a; }
    p.audio.srcObject = stream;
    const pr = p.audio.play(); if (pr && pr.catch) pr.catch(() => {});
  }

  sig(id, data) { this.net.send({ t: 'rtc', to: id, data }); }

  async negotiate(id, p) {
    if (!p.needOffer) return;                          // 应答方的首次协商由对方的 offer 覆盖
    if (p.pc.signalingState !== 'stable') { p.pending = true; return; }
    try { p.makingOffer = true; await p.pc.setLocalDescription({ type: 'offer' }); this.sig(id, { k: 'o', gen: p.gen, sdp: p.pc.localDescription }); }
    finally { p.makingOffer = false; }
  }

  async onDesc(id, p, d) {
    const pc = p.pc;
    if (d.k === 'c') {
      if (p.ignore || !d.cand) return;
      const rty = candTypeOf(d.cand.candidate); if (rty) p.candRemote.add(rty);
      if (pc.remoteDescription && pc.remoteDescription.type) { try { await pc.addIceCandidate(d.cand); } catch (e) { /* 过期候选 */ } }
      else p.cands.push(d.cand);                        // 远端描述还没到：先排队
      return;
    }
    const desc = d.sdp;
    if (!desc || !desc.type) return;
    const collision = desc.type === 'offer' && (p.makingOffer || pc.signalingState !== 'stable');
    p.ignore = !p.polite && collision;                  // 完美协商：同时发 offer 时，强势方忽略对方的，礼貌方回滚自己的
    if (p.ignore) return;
    if (collision) { try { await pc.setLocalDescription({ type: 'rollback' }); } catch (e) { return; } }
    await pc.setRemoteDescription(desc);
    for (const c of p.cands.splice(0)) { try { await pc.addIceCandidate(c); } catch (e) { /* ignore */ } }
    if (desc.type === 'offer') {
      await pc.setLocalDescription({ type: 'answer' });
      this.sig(id, { k: 'a', gen: p.gen, sdp: pc.localDescription });
      p.needOffer = true;
    }
    if (p.pending) { p.pending = false; await this.negotiate(id, p); }
  }

  onSignal(from, d) {   // 服务器转来的队友信令
    if (!d || !from || from === this.net.id || !this.net.room) return;
    let p = this.peers.get(from);
    if (d.k === 'o') {
      if (!p) { p = this.make(from, d.gen); if (!p) return; }
      else if (p.gen < d.gen) { this.drop(from); p = this.make(from, d.gen); if (!p) return; }   // 对方重建了连接：跟着换新
      else if (p.gen > d.gen) return;                                                              // 旧连接的 offer：丢弃
    } else if (d.k !== 'a' && d.k !== 'c') return;
    else if (!p || p.gen !== d.gen) return;                                                        // 过期连接的 answer / candidate：丢弃
    p.chain = p.chain.then(() => this.onDesc(from, p, d)).catch(() => {});
  }

  /* ---- 游戏 DataChannel（搭在语音同一条 PeerConnection 上，信令零新增） ---- */
  bindDc(id, p, dc) {
    if (p.dc && p.dc !== dc) { try { p.dc.close(); } catch (e) { /* ignore */ } }
    p.dc = dc; p.dcOpen = dc.readyState === 'open';
    dc.onopen = () => {
      if (this.peers.get(id) !== p) return;
      p.dcOpen = true; p.dcPingAt = 0; this.refreshStats(id, p);
      if (this.onDcState) this.onDcState(id, true);
    };
    dc.onclose = () => {
      if (this.peers.get(id) !== p) return;
      const was = p.dcOpen; p.dcOpen = false; p.dcRtt = 0;
      if (was && this.onDcState) this.onDcState(id, false);   // 局中 DC 断：上层切 WS 中转 + 关键帧
    };
    dc.onerror = () => {};
    dc.onmessage = (e) => {
      if (this.peers.get(id) !== p) return;
      let m; try { m = JSON.parse(e.data); } catch (err) { return; }
      if (!m || typeof m.t !== 'string') return;
      if (m.t === 'dcPing') { try { dc.send(JSON.stringify({ t: 'dcPong', ts: m.ts })); } catch (err) { /* ignore */ } return; }
      if (m.t === 'dcPong') { const rtt = performance.now() - (+m.ts || 0); if (rtt >= 0 && rtt < 10000) p.dcRtt = p.dcRtt ? p.dcRtt * 0.6 + rtt * 0.4 : rtt; return; }
      if (this.onDcMessage) this.onDcMessage(id, m);
    };
  }

  /* 打洞状态探针：大厅显示 + 开局判定 + HUD ping 共用 */
  dcState(id) {
    const p = this.peers.get(id);
    if (!p) return { exists: false, open: false, conn: 'none', ice: 'none', rtt: 0, cand: '', candLocal: [], candRemote: [], buffered: 0 };
    return {
      exists: true, open: !!(p.dc && p.dcOpen && p.dc.readyState === 'open'),
      conn: p.pc.connectionState || '', ice: p.pc.iceConnectionState || '',
      rtt: Math.round(p.dcRtt || 0), cand: p.selType || '', candRemote: p.selRemote || '',
      candLocal: Array.from(p.candLocal), candRemoteTypes: Array.from(p.candRemote),
      buffered: p.dc ? p.dc.bufferedAmount : 0,
    };
  }

  /* 经 DC 发游戏消息；未通/背压超限返回 false，调用方走 WS 中转或跳帧 */
  sendDc(id, obj) {
    const p = this.peers.get(id);
    if (!p || !p.dc || !p.dcOpen || p.dc.readyState !== 'open') return false;
    if (p.dc.bufferedAmount > DC_MAX_BUF) return false;
    try { p.dc.send(JSON.stringify(obj)); return true; } catch (e) { return false; }
  }
  dcBuffered(id) { const p = this.peers.get(id); return p && p.dc ? p.dc.bufferedAmount : 0; }

  /* 选定候选对类型（host/srflx/prflx = 直连，relay = 中转）：getStats 异步刷新，节流 2 秒 */
  refreshStats(id, p) {
    const now = performance.now();
    if (now - p.statsAt < 2000 || !p.pc.getStats) return;
    p.statsAt = now;
    p.pc.getStats().then((rep) => {
      if (this.peers.get(id) !== p) return;
      let pair = null; const byId = new Map();
      rep.forEach((r) => { byId.set(r.id, r); if (r.type === 'candidate-pair' && r.nominated && (r.state === 'succeeded' || r.selected)) pair = r; });
      if (!pair) rep.forEach((r) => { if (!pair && r.type === 'candidate-pair' && r.state === 'succeeded') pair = r; });
      if (pair) {
        const l = byId.get(pair.localCandidateId), r = byId.get(pair.remoteCandidateId);
        if (l && l.candidateType) p.selType = l.candidateType;
        if (r && r.candidateType) p.selRemote = r.candidateType;
        if (!p.dcRtt && pair.currentRoundTripTime != null) p.dcRtt = pair.currentRoundTripTime * 1000;
      }
    }).catch(() => {});
  }

  tick() {   // 每帧调用：刷新「正在说话」状态，并在连接失败后自动重建
    const now = performance.now();
    if (!this.buf) this.buf = new Float32Array(512);
    const buf = this.buf;
    const read = (an, st) => {
      an.getFloatTimeDomainData(buf);
      let s = 0;
      for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
      const v = Math.min(1, Math.max(0, (Math.sqrt(s / buf.length) - 0.012) / 0.18));
      st.lv = v > st.lv ? v : st.lv * 0.85;
      if (v > SPK_MIN) st.until = now + SPK_HOLD;
      return st.until > now;
    };
    if (this.on && this.local) this.levels.set(this.net.id, read(this.local.an, this.local) ? 1 : 0);
    else this.levels.delete(this.net.id);
    for (const [id, p] of this.peers) this.levels.set(id, p.an && read(p.an, p) ? 1 : 0);
    for (const [id, p] of this.peers) {   // DC ping 测直连 RTT（HUD/大厅显示）；顺带刷新选定候选类型
      if (p.dc && p.dcOpen && p.dc.readyState === 'open' && now - p.dcPingAt >= 1000) {
        p.dcPingAt = now;
        try { p.dc.send(JSON.stringify({ t: 'dcPing', ts: now })); } catch (e) { /* ignore */ }
        this.refreshStats(id, p);
      }
    }
    if (this.retryAt && now >= this.retryAt) { this.retryAt = 0; this.sync(); }
  }

  speaking(id) { return this.levels.get(id) === 1; }
}

export class Net {
  constructor(h) {
    this.h = h;
    this.ws = null; this.id = 0; this.room = null; this.players = []; this.host = 0; this.started = false;
    this.roomMode = '';       // 本房间模式：'auto'（开局判定）| 'host'（房主模拟）| 'server'（服务器权威）；空 = 未知（老服务器）
    this.reqMode = '';        // 建房时选的模式（auto/host/server），again 回大厅后 room 消息会恢复
    this.closeCode = 0; this.closeReason = '';   // 最近一次 ws close 的 code / reason（重连 toast 用）
    this.connected = false; this.manual = false; this.want = null; this.retry = 0; this.timer = 0;
    this.tk = store.get('nt_token') || (Math.random().toString(36).slice(2) + Date.now().toString(36));
    store.set('nt_token', this.tk);
    this.voice = new Voice(this);   // 语音 + 游戏 DataChannel：信令走本连接的房间通道
    this.voice.onDcMessage = (from, d) => { if (h.dc) h.dc(from, d); };
    this.voice.onDcState = (id, open) => { if (h.dcState) h.dcState(id, open); };
  }

  connect() {
    return new Promise((res, rej) => {
      if (this.ws && this.ws.readyState === 1 && this.id) return res(this.id);
      this.manual = false;
      let ws;
      try { ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host); } catch (e) { return rej(new Error('无法建立 WebSocket 连接')); }
      this.ws = ws; this.onOpen = res; this.onFail = rej;
      ws.onopen = () => this.send({ t: 'hello', token: this.tk, ver: '20261213-9' });
      ws.onmessage = (e) => this.onMsg(e.data);
      ws.onclose = (e) => this.onClose(e);
      ws.onerror = () => {};
    });
  }

  send(o) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(o)); }

  /* 前台恢复 / 重连成功后立即测一次 RTT（重连 toast 与插值缓冲都会用到最新 ping） */
  ping() { this.send({ t: 'ping', ts: performance.now() }); }

  /* 回前台立即重连：取消退避计时器马上连；ws 卡在 CLOSING/CLOSED 但 onClose 未触发时强制走重连路径 */
  wake() {
    if (this.manual || !this.want) return;
    if (this.connected && this.ws && this.ws.readyState === 1) { this.ping(); return; }
    clearTimeout(this.timer); this.retry = 0;
    if (this.ws && this.ws.readyState === 0) return;   // 正在连接中，别重复建连
    if (this.ws && this.ws.readyState !== 1) {
      const old = this.ws; this.ws = null; this.connected = false;
      old.onopen = old.onmessage = old.onclose = old.onerror = null;
      try { old.close(); } catch (e) { /* ignore */ }
      this.onFail = null;
    }
    this.connect().catch(() => { if (!this.connected && this.want && !this.manual) this.onClose({ code: this.closeCode, reason: this.closeReason }); });
  }

  onMsg(text) {
    let m;
    try { m = JSON.parse(text); } catch (e) { return; }
    const h = this.h;
    switch (m.t) {
      case 'welcome':
        this.id = m.id; this.tk = m.token; store.set('nt_token', m.token); this.connected = true; this.retry = 0;
        this.closeCode = 0; this.closeReason = '';   // 连上了：清掉上一轮的断线原因
        this.voice.rebuild();   // 新连接（含断线重连）：旧的对等连接全部作废，收到房间信息后重建
        if (this.onOpen) { const f = this.onOpen; this.onOpen = this.onFail = null; f(this.id); }
        if (this.want) this.send({ t: 'join', code: this.want, name: h.name() });
        break;
      case 'room':
        this.room = m.code; this.want = m.code; this.players = m.players; this.host = m.host; this.started = m.started; store.set('nt_room', m.code);
        if (m.mode === 'host' || m.mode === 'server' || m.mode === 'auto') this.roomMode = m.mode;   // 老服务器不带 mode：保持空，按旧行为处理
        if (m.reqMode) this.reqMode = m.reqMode;
        if (m.you) this.id = m.you;
        this.voice.sync();
        h.room(m);
        break;
      case 'start':
        this.started = true;
        if (m.mode === 'host' || m.mode === 'server') this.roomMode = m.mode;   // auto 房间的最终判定（host/server）
        h.start(m);
        break;
      case 'hb': this.send({ t: 'hb', ts: m.ts }); break;   // 服务器心跳：立即原样回执（保活判定靠任意入站 + 这条回执）
      case 'againReq': if (h.againReq) h.againReq(m.from, m.name); break;   // 队友想再来一局（服务器只转给房主）
      case 'relay': h.relay(m.d); break;
      case 'act': h.act(m.from, m.d); break;
      case 'rtc': this.voice.onSignal(m.from, m.data); break;
      case 'gone': this.voice.drop(m.id); h.gone(m.id, m.host); break;
      case 'back': this.voice.drop(m.id); this.voice.sync(); h.back(m.id); break;   // 队友重连：重新协商语音
      case 'left': this.voice.drop(m.id); h.left(m.id); break;
      case 'hostgone': this.voice.stop(); this.room = null; this.want = null; this.started = false; this.roomMode = ''; store.set('nt_room', ''); h.hostgone(m.reason); break;
      case 'err':
        if (!this.room) { store.set('nt_room', ''); this.want = null; }   // 房间已不存在：清掉保存的房间码
        if (this.onFail) { const f = this.onFail; this.onOpen = this.onFail = null; f(new Error(m.m)); } else h.err(m.m);
        break;
      case 'pong': h.latency && h.latency(performance.now() - m.ts); break;
      default: break;
    }
  }

  onClose(e) {
    const was = this.connected;
    // 记录 close code / reason（1006 = 异常断开，浏览器不给原因；服务器主动断开时带 4000 hb-timeout 等）
    this.closeCode = (e && e.code) || 0;
    this.closeReason = (e && e.reason) || '';
    this.connected = false; this.ws = null;
    console.log(JSON.stringify({ ev: 'ws-close', code: this.closeCode, reason: this.closeReason || '（无原因）', hadRoom: !!this.want }));
    if (this.onFail) { const f = this.onFail; this.onOpen = this.onFail = null; return f(new Error('连接失败，请确认是通过 node server.js 启动后访问')); }
    if (!this.manual && this.want) {
      // 断线重连：退避重试，30 秒内回到房间；toast 带上 close code（如「连接中断（1006），正在重连」）
      this.h.status('reconnecting', this.closeCode, this.closeReason);
      this.timer = setTimeout(() => { this.retry++; this.connect().catch(() => { if (!this.connected) this.onClose({ code: this.closeCode, reason: this.closeReason }); }); }, Math.min(6000, 800 * Math.pow(1.6, this.retry)));
    } else if (was) this.h.status('closed', this.closeCode, this.closeReason);
  }

  create(name, mode) { this.want = null; this.roomMode = ''; this.reqMode = mode === 'host' || mode === 'server' ? mode : 'auto'; this.send({ t: 'create', name, mode: this.reqMode }); }
  join(code, name) { this.send({ t: 'join', code, name }); }
  lobby(patch) { this.send(Object.assign({ t: 'lobby' }, patch)); }
  start(mode) { this.send(mode === 'host' || mode === 'server' ? { t: 'start', mode } : { t: 'start' }); }   // auto 房间带最终判定 mode，服务器校验后广播
  relay(d) { this.send({ t: 'relay', d }); }
  relayTo(id, d) { this.send({ t: 'relay', to: id, d }); }   // 定向中转：逐客人瘦身快照 / 选卡只发本人
  act(d) { this.send({ t: 'act', d }); }
  leave() {
    this.manual = true; this.want = null; this.room = null; this.started = false; this.players = []; this.roomMode = ''; store.set('nt_room', '');
    clearTimeout(this.timer);
    this.voice.stop();   // 离开房间：释放麦克风与全部对等连接
    this.send({ t: 'leave' });
  }
}
