// 草原怪潮 — WebSocket 客户端（房间、断线重连）。服务器只中转，不做模拟。
const store = {
  get(k) { try { return sessionStorage.getItem(k) || ''; } catch (e) { return ''; } },
  set(k, v) { try { sessionStorage.setItem(k, v); } catch (e) { /* 隐私模式 */ } },
};

export class Net {
  constructor(h) {
    this.h = h;
    this.ws = null; this.id = 0; this.room = null; this.players = []; this.host = 0; this.started = false;
    this.connected = false; this.manual = false; this.want = null; this.retry = 0; this.timer = 0;
    this.tk = store.get('nt_token') || (Math.random().toString(36).slice(2) + Date.now().toString(36));
    store.set('nt_token', this.tk);
  }

  connect() {
    return new Promise((res, rej) => {
      if (this.ws && this.ws.readyState === 1 && this.id) return res(this.id);
      this.manual = false;
      let ws;
      try { ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host); } catch (e) { return rej(new Error('无法建立 WebSocket 连接')); }
      this.ws = ws; this.onOpen = res; this.onFail = rej;
      ws.onopen = () => this.send({ t: 'hello', token: this.tk });
      ws.onmessage = (e) => this.onMsg(e.data);
      ws.onclose = () => this.onClose();
      ws.onerror = () => {};
    });
  }

  send(o) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(o)); }

  onMsg(text) {
    let m;
    try { m = JSON.parse(text); } catch (e) { return; }
    const h = this.h;
    switch (m.t) {
      case 'welcome':
        this.id = m.id; this.tk = m.token; store.set('nt_token', m.token); this.connected = true; this.retry = 0;
        if (this.onOpen) { const f = this.onOpen; this.onOpen = this.onFail = null; f(this.id); }
        if (this.want) this.send({ t: 'join', code: this.want, name: h.name() });
        break;
      case 'room':
        this.room = m.code; this.want = m.code; this.players = m.players; this.host = m.host; this.started = m.started; store.set('nt_room', m.code);
        if (m.you) this.id = m.you;
        h.room(m);
        break;
      case 'start': this.started = true; h.start(m); break;
      case 'relay': h.relay(m.d); break;
      case 'act': h.act(m.from, m.d); break;
      case 'gone': h.gone(m.id, m.host); break;
      case 'back': h.back(m.id); break;
      case 'left': h.left(m.id); break;
      case 'hostgone': this.room = null; this.want = null; this.started = false; store.set('nt_room', ''); h.hostgone(m.reason); break;
      case 'err':
        if (!this.room) { store.set('nt_room', ''); this.want = null; }   // 房间已不存在：清掉保存的房间码
        if (this.onFail) { const f = this.onFail; this.onOpen = this.onFail = null; f(new Error(m.m)); } else h.err(m.m);
        break;
      case 'pong': h.latency && h.latency(performance.now() - m.ts); break;
      default: break;
    }
  }

  onClose() {
    const was = this.connected;
    this.connected = false; this.ws = null;
    if (this.onFail) { const f = this.onFail; this.onOpen = this.onFail = null; return f(new Error('连接失败，请确认是通过 node server.js 启动后访问')); }
    if (!this.manual && this.want) {
      // 断线重连：退避重试，30 秒内回到房间
      this.h.status('reconnecting');
      this.timer = setTimeout(() => { this.retry++; this.connect().catch(() => { if (!this.connected) this.onClose(); }); }, Math.min(6000, 800 * Math.pow(1.6, this.retry)));
    } else if (was) this.h.status('closed');
  }

  create(name) { this.want = null; this.send({ t: 'create', name }); }
  join(code, name) { this.send({ t: 'join', code, name }); }
  lobby(patch) { this.send(Object.assign({ t: 'lobby' }, patch)); }
  start() { this.send({ t: 'start' }); }
  relay(d) { this.send({ t: 'relay', d }); }
  act(d) { this.send({ t: 'act', d }); }
  leave() {
    this.manual = true; this.want = null; this.room = null; this.started = false; this.players = []; store.set('nt_room', '');
    clearTimeout(this.timer);
    this.send({ t: 'leave' });
  }
}
