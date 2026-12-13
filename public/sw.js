// 草原怪潮 — Service Worker（优化轮 C 线，2026-12-13）
//
// 策略总览（与现有 no-store + 版本握手兼容，不卡旧缓存）：
//   1) install 时预缓存整套离线资源（页面 + 全部 JS + three + 图标），
//      首访装完即可断网单人玩，不必等第二次访问逐个运行时缓存。
//   2) 代码类（导航 / .html / .js / manifest）网络优先、缓存兜底：
//      在线永远拿最新版，配合 server.js 的 no-store 与 hello 版本握手
//      （net.js ver 必须等于 server.js CLIENT_VER，否则服务端拒进房），
//      不会把旧客户端喂给新服务器；断网才用缓存版本单人玩。
//   3) 静态类（icons/*.webp、icon-*.png/svg、vendor/three.module.js）
//      缓存优先：内容随版本走，升版换缓存名即整体刷新，不逐次回源
//      （three 未压缩 1.27MB，逐次回源纯浪费流量）。
//   4) 动态接口（/health、/healthz、/diag）、非 GET、跨域请求不拦截、
//      不缓存；WebSocket / WebRTC 本就不走 fetch，不受影响，联机与语音
//      断网不可用属预期，单人模拟全本地运行。
//
// 升版规矩（协调员统一升版时照此改）：
//   - 只改下面 VERSION 一处，它必须与 index.html 的 game.js?v=、
//     game.js 各 import 的 ?v=、net.js hello 的 ver、server.js 的
//     CLIENT_VER 五处保持一致；缓存名由 VERSION 派生，自动换新，
//     旧缓存 activate 时整体删除。
//   - 改了图标 / vendor/three.module.js 也必须升 VERSION，
//     否则缓存优先会继续发旧文件（这是拿新鲜度换流量的既定取舍）。
//   - 新增 JS 模块或 icons/*.webp 时，把文件名补进下面两张清单；
//     漏补不会崩（运行时缓存会补齐），只是首访离线时少那一份。

const VERSION = '20261213-9';
// 与现网缓存名保持一致（grassland-v6-20261213-9），本次上线不无谓清缓存。
const CACHE = 'grassland-v6-' + VERSION;

// 核心资源：缺一不可的那套。注意 data.js / sim.js 有两个 URL 形态——
// game.js 用 ?v=VERSION 导入，render.js / sim.js 内部用无版本路径导入，
// 浏览器按 URL 区分模块，离线时两个形态都要命中缓存，故都预缓存。
const CORE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon.svg',
  './icon-192.png',
  './icon-512.png',
  './vendor/three.module.js',
  ...['game', 'data', 'sim', 'render', 'audio', 'net', 'netcode']
    .map((n) => './' + n + '.js?v=' + VERSION),
  './data.js',
  './sim.js',
];

// 卡牌 / 武器 / 拾取图标（public/icons/*.webp，2026-12-13 实查 57 个，
// 合计约 142KB）。逐个 allSettled 预缓存：单个 404 不拖垮整次安装。
const ICONS = [
  'aegis', 'area', 'axe', 'blink', 'bolt', 'book', 'boom', 'boot', 'cloud',
  'clover', 'coil', 'coin', 'contract', 'cross', 'crown', 'dagger', 'dash',
  'dice', 'drone', 'drop', 'ember', 'eye', 'feast', 'fist', 'flame',
  'frostheart', 'gland', 'halo', 'haste', 'heart', 'hive', 'hourglass',
  'laser', 'leaf', 'lens', 'magnet', 'missile', 'multi', 'overclock',
  'pickup-bomb', 'pickup-chest', 'pickup-heal', 'pickup-magnet',
  'pickup-speed', 'pickup-star', 'pickup-xp2', 'pierce', 'shield', 'snow',
  'spirit', 'stormcell', 'sword', 'thorn', 'tide', 'turret', 'up',
  'windblade',
].map((n) => './icons/' + n + '.webp');

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // 核心资源 cache:'reload' 绕过 HTTP 缓存拿最新字节：服务端对
    // .js/.html 发 no-store、其余 no-cache 且无校验器，本就会全量回源，
    // reload 只是把「预缓存必须是当前版本」写死，不依赖服务端头。
    // Cache Storage 本身不看 Cache-Control，no-store 响应照样能 put。
    const core = await Promise.allSettled(
      CORE.map((u) => cache.add(new Request(u, { cache: 'reload' })))
    );
    const icons = await Promise.allSettled(ICONS.map((u) => cache.add(u)));
    const failed = CORE.filter((_, i) => core[i].status === 'rejected')
      .concat(ICONS.filter((_, i) => icons[i].status === 'rejected'));
    // 预缓存个别失败不阻断安装：在线时运行时缓存补齐，旧 SW 也不会
    // 因一张清单写错就永远升不了级。失败清单留 console 供排查。
    if (failed.length) console.warn('[sw] 预缓存失败（将靠运行时补齐）:', failed);
    // 立即接管：新版本不卡在 waiting 等所有页面关闭。正在玩的旧页面
    // JS 已在内存里，不受影响；懒加载的只有图标，混版本无害。
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

// 预留给未来客户端代码的更新通道（当前 game.js 未发此消息，纯预留）。
self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});

const DYNAMIC = /(^|\/)(health|healthz|diag)$/;
const STATIC_EXT = /\.(webp|png|svg|ico|woff2?)$/i;

function putCache(e, req, res) {
  // 只存同源 200 完整响应：206 分段、opaque、错误页一律不进缓存。
  if (!res || res.status !== 200 || res.type !== 'basic') return;
  const copy = res.clone();
  e.waitUntil(caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {}));
}

// 网络优先：在线拿最新并刷新缓存；网络失败或服务端报错时用缓存兜底。
// 缓存按完整 URL 精确匹配（含 ?v=），绝不 ignoreSearch——新旧版本
// 模块混搭会让模拟脱节，宁可加载失败也不能拼一版四不像。
async function networkFirst(e, req, isNav) {
  try {
    const res = await fetch(req);
    if (res.ok) {
      putCache(e, req, res);
      return res;
    }
    const hit = await matchFallback(req, isNav);
    return hit || res;
  } catch (err) {
    const hit = await matchFallback(req, isNav);
    if (hit) return hit;
    if (isNav) {
      return new Response(
        '<!doctype html><meta charset="utf-8"><title>草原怪潮</title>' +
        '<p style="font-family:system-ui;padding:2em;line-height:1.8">' +
        '当前离线，且本机还没有缓存过游戏。联网打开一次后，单人模式即可离线玩。</p>',
        { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
      );
    }
    throw err;
  }
}

async function matchFallback(req, isNav) {
  const exact = await caches.match(req);
  if (exact) return exact;
  if (isNav) {
    // 导航 URL 可能是 /、/index.html 或带任意查询串，统一兜到预缓存首页。
    return (await caches.match('./index.html')) || caches.match('./');
  }
  return undefined;
}

// 缓存优先：命中直接发；未命中回源并存入（新图标漏进清单时靠这条补齐）。
async function cacheFirst(e, req) {
  const hit = await caches.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  putCache(e, req, res);
  return res;
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // 跨域不碰
  if (DYNAMIC.test(url.pathname)) return; // 探活/诊断接口永远直连
  if (req.headers.has('range')) return; // 分段请求不拦截、不缓存

  const isNav = req.mode === 'navigate';
  const isVendor = url.pathname.endsWith('/vendor/three.module.js');
  if (!isNav && (isVendor || STATIC_EXT.test(url.pathname))) {
    e.respondWith(cacheFirst(e, req));
    return;
  }
  // 导航、.html、.js、.webmanifest 及其余同源 GET：网络优先。
  e.respondWith(networkFirst(e, req, isNav));
});
