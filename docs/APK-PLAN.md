# 《草原怪潮》PWA / APK 准备方案（优化轮 C 线，2026-12-13）

范围：本轮只改 `public/manifest.webmanifest`、`public/sw.js`，新增本文件。
未部署、未改版本号（现网版本 `20261213-6`，由协调员统一升）。
备份：`backup-pre-opt7-20261213/public/`（含改前的 manifest 与 sw.js）。

## 结论先行

1. **PWA 本轮已补齐到可安装 + 首访后离线单人可玩**（预缓存整套资源，
   见下）。剩两个外观短板不在本轮权限内：图标还是旧《夜潮》深蓝月亮图，
   与明亮草原风 + 天蓝主题色不搭；manifest 无截图字段（public 下没有
   可引用的截图文件，硬写会 404）。两项都需另开一轮补素材。
2. **真要出 APK，推荐 Capacitor 壳**：离线单人、震动、全屏、横竖屏控制
   都能做实，且不依赖手机上有没有 Chrome（国内安卓机型 Chrome 缺失或
   版本老是常态）。代价是要先做三处代码前置改造（联机地址、SW 在壳内
   禁用、语音权限），且每次发版要重新打包。
3. **TWA 只适合「上 Google Play」这一个目标**：包最小、网页更新即时生效，
   但本质是 Chrome 全屏打开网页，首开必须联网、无原生插件、国内分发
   基本用不上。若只是给朋友装，PWA 添加到主屏幕或 Capacitor 直发 APK
   都比 TWA 合适。
4. **构建机用 InstaBox 可行但要先装工具链**：现为 Node v22、无 Java、
   无 Android SDK、4 核 / 7.8GB 内存 / /data 可用约 9.9GB（2026-12-13
   实测）。无头装 JDK 21 + Android cmdline-tools + 平台包约占 2–4GB
   （估算），Gradle 限内存后能跑；不必装 Android Studio 图形界面。

## 现状盘点（2026-12-13 实测）

| 项 | 实测值 |
|---|---|
| public 总体积 | 约 2.0MB（未压缩） |
| vendor/three.module.js | 1,272,972 B，gzip 约 258KB |
| 业务 JS（game/render/sim/data/net/netcode/audio） | 合计约 465KB，gzip 合计约 157KB |
| index.html | 49,997 B，gzip 约 13KB |
| icons/*.webp | 57 个，合计 142,494 B |
| icon-192 / icon-512 | 192×192 / 512×512 PNG，实测尺寸相符；图面为旧夜潮深蓝月亮 |
| 服务端缓存头 | .js/.html `no-store`，其余 `no-cache`（无 ETag/Last-Modified 校验器） |
| 版本握手 | index/game import `?v=20261213-6`、net.js hello `ver`、server.js `CLIENT_VER`、sw 缓存名，五处同值；不符服务端回 err 并断开（4001 stale-client） |
| 方向适配 | README 明示「竖屏、横屏都适配」，index.html 有横屏媒体查询，game.js 监听 orientationchange |
| 震动/全屏现状 | 代码无 navigator.vibrate；有 requestFullscreen 按钮（bFull） |

## 一、PWA 清单（manifest.webmanifest）核查与改动

| 字段 | 改前 | 改后 / 结论 |
|---|---|---|
| name / short_name | 草原怪潮 | 不变，四字短名在桌面图标下不截断 |
| description | 有 | 补「单人可离线玩」（与新 SW 预缓存事实一致） |
| id | 缺 | 新增 `"./"`，固定应用身份，防 start_url 变动时重复安装 |
| lang / dir | zh-CN / 缺 | 补 `"dir": "ltr"` |
| start_url / scope | `./` / `./` | 不变，相对路径在子域根与子路径部署都成立 |
| display | fullscreen | 保留，并加 `display_override: [fullscreen, standalone, minimal-ui]` 写明不支持全屏时的降级链 |
| orientation | any | **保留 any，不锁定**。游戏横竖屏都适配，锁死任一方向都是退步；玩家转屏由现有媒体查询 + resize 处理 |
| theme_color / background_color | #62baf6 | 保留，与 index.html 的 meta theme-color 及 CSS `--sky` 三处一致；启动画面为天蓝底 |
| categories | [games] | 不变，合法类目 |
| icons | 192 any、512 any+maskable 合并一条、svg any | 512 拆成 any 与 maskable 两条独立声明（Chrome 更认这种写法）；尺寸与文件实测相符 |
| shortcuts | 缺 | 新增「开始游戏」一条（长按图标菜单），指向 `./` |
| screenshots | 缺 | **仍缺，原因见下**，未硬凑 |

### 图标 maskable 核查

icon-512 全幅不透明、内容铺满，形式上可作 maskable。但按 maskable
安全区（中央直径 80% 的圆）量：月亮圆心约在 (330,170)、半径 96，
圆心距画布中心约 113px，加半径约 209px，略超出安全圆半径 204.8px，
圆形裁切时月亮边缘会被削掉一点——不致命，但不理想。且图面是旧夜潮
深蓝，与草原风和天蓝启动画面完全两张皮。**建议另开一轮重绘图标**：
草原绿/天蓝底、主体收进中央 80% 安全区，出 192/512 PNG + SVG，
顺带补一张 180×180 给 iOS apple-touch-icon（现 index.html 引 192，
能用但非标准尺寸；改 index.html 不在本轮范围）。

### screenshots 字段核查

public 下没有任何截图文件，仓库根 shots/ 里的图不在静态根目录
（server.js 的 ROOT 是 public/），manifest 引用不到。写不存在的 URL
只会让安装弹窗破图，故本轮不加。补素材时把图放 `public/screenshots/`
并在 manifest 加（尺寸以实际文件为准，下为模板）：

```json
"screenshots": [
  { "src": "screenshots/narrow-1.png", "sizes": "1080x1920",
    "type": "image/png", "form_factor": "narrow", "label": "单人战斗" },
  { "src": "screenshots/wide-1.png", "sizes": "1920x1080",
    "type": "image/png", "form_factor": "wide", "label": "四人联机" }
]
```

有截图后 Chrome 安卓安装弹窗会走「富安装」样式（带图预览），转化率
明显好于无图版；这也是 TWA/Bubblewrap 打包时商店素材的现成来源。

### iOS 说明

iOS Safari 基本不读 manifest，靠 index.html 已有的
apple-mobile-web-app-capable / status-bar-style / apple-touch-icon，
现状够用；iOS 上 SW 与离线缓存可用但存储可能被系统回收，离线单人
在 iOS 上不保证长期有效（未真机验证）。

## 二、Service Worker（sw.js）离线策略

改前的问题：无预缓存，纯运行时网络优先。首访时页面资源在 SW 注册前
就加载完了，什么都没进缓存；要第二次访问才逐个缓存，期间断网直接
打不开。且导航 `/` 与缓存键对不上时无兜底。

改后策略：

| 请求类型 | 策略 | 理由 |
|---|---|---|
| install | 预缓存 73 项：`./`、index、manifest、图标、three、7 个带 `?v=` 的 JS、data/sim 无版本形态、57 个 webp | 首访装完即离线可玩；data/sim 双形态是因为 game.js 带版本导入、render/sim 内部无版本导入，浏览器按 URL 区分模块 |
| 导航 / .html / .js / manifest | 网络优先，失败用缓存兜底（精确 URL 匹配，导航兜 index） | 在线永远最新，与 no-store + 版本握手同向，不喂旧客户端给新服务器；不用 ignoreSearch，杜绝新旧模块混搭 |
| icons/*.webp、icon-*.png/svg、three | 缓存优先，未命中回源补存 | 内容随版本走；three 1.27MB 逐次回源纯浪费 |
| /health、/healthz、/diag、非 GET、跨域、Range | 不拦截 | 探活诊断永远直连；分段请求不进缓存 |
| activate | 删旧缓存 + clients.claim | 升版整体换新，不留残骸 |
| install 完成 | skipWaiting 立即接管 | 不卡 waiting；旧页面 JS 已在内存，懒加载只有图标，混版本无害 |

与版本更新的配合：缓存名由 `VERSION` 常量派生
（`grassland-v6-` + VERSION，本轮值不变、缓存名与现网一致，不无谓
清缓存）。协调员升版时 sw.js 只改 VERSION 一处，且必须与 index.html
的 `game.js?v=`、game.js 各 import 的 `?v=`、net.js hello 的 `ver`、
server.js 的 `CLIENT_VER` 保持五处一致——sw.js 头部注释已写明。
改图标或 three 也必须升 VERSION，否则缓存优先继续发旧文件。

取舍与代价：

- 首访流量约翻倍：页面加载一份，预缓存再拉一份（服务端 no-store/
  no-cache 且无校验器，HTTP 缓存帮不上忙）。未压缩约 2MB，
  若 Cloudflare 边缘开了 gzip/brotli，实际传输约 0.6MB 量级
  （边缘压缩是否开启未验证）。换来的是首访后真离线，值。
- 弱网不设导航超时：网络优先会等到请求失败才兜缓存。真离线时失败
  很快；信号极差时打开偏慢。设超时抢先发缓存版会与版本握手打架
  （旧版进房被拒），本轮不做，留作可选优化。
- 预缓存个别失败不阻断安装（allSettled + console.warn 清单）：
  一张清单写错不至于让 SW 永远升不了级；在线运行时缓存会补齐。
- 离线边界：单人模拟、音频合成、图标全本地，可玩；联机（WebSocket）、
  开麦（WebRTC）断网不可用，属预期。存档在 localStorage，不受 SW 影响。

验证：manifest JSON 解析通过；sw.js `node --check` 通过；另用 Node
mock（假 caches/fetch）跑通 install 预缓存 73 项、activate 清旧缓存、
静态缓存优先不回源、动态接口/跨域/POST/Range 不拦截、离线导航兜
index、离线未知版本模块拒绝拼凑、无缓存离线导航回 503 说明页。
**未验证**：真实 Chrome 安卓安装弹窗、真机断网冷启动、iOS 行为、
Cloudflare 边缘对 sw.js/manifest 的实际响应头——需部署后真机测。

## 三、Capacitor 壳可行性

### 包体估算（未实测，标注依据）

| 组成 | 估算 |
|---|---|
| 游戏资源（public 全量，APK 内压缩后） | 约 0.6–0.8MB（three gzip 258KB + 业务 JS gzip 157KB + 图标 142KB + 其余） |
| Capacitor 运行时 + AndroidX 依赖（release、开 R8 压缩） | 约 4–8MB（经验量级，随插件数浮动） |
| **release APK 合计** | **约 6–12MB**；上 Play 用 AAB，用户实际下载更小 |
| 对比 TWA APK | 约 1–3MB（只有启动器+图标），但首开要联网拉约 0.6MB 资源进 SW 缓存 |

### 需要的插件

| 需求 | 方案 | 说明 |
|---|---|---|
| 全屏沉浸 | 无官方「全屏插件」：`@capacitor/status-bar` hide() + 原生侧 WindowInsetsController 隐藏导航栏（MainActivity 几行 Kotlin/Java 或社区插件） | 现有 requestFullscreen 按钮在 WebView 里需 WebChromeClient 支持，未必生效；壳内应走原生沉浸，按钮可隐藏 |
| 横竖屏 | `@capacitor/screen-orientation`（官方） | 游戏双向适配，建议默认不锁、或只在战斗中按玩家设置锁；AndroidManifest 的 screenOrientation 也可写死，二选一 |
| 震动 | `@capacitor/haptics`（官方）impact/vibrate | 需 VIBRATE 权限（插件清单合并）；网页版可先加 navigator.vibrate 做同等反馈，壳内再切 Haptics |
| 启动画面 | `@capacitor/splash-screen`（官方） | 背景色用 #62baf6 与 PWA 一致；等游戏 boot 完成再 hide，避免白屏/蓝屏闪 |
| 返回键 | `@capacitor/app` backButton 监听 | 不处理的话安卓返回键直接退应用，战斗中误触很伤；应先关面板/暂停，再二次确认退出 |
| 常亮（可选） | 社区 keep-awake 插件，或网页 WakeLock API | 30 分钟一局防息屏；WakeLock 在 WebView 支持度需实测 |
| 存储 | 不需要插件 | localStorage 在 WebView 持久化，现有存档逻辑可直接用 |

### 代码前置改造（不做壳就跑不通联机，均为后续轮次）

1. **联机地址写死回正式服**：net.js 现在用 `location.host` 拼
   WebSocket 地址；Capacitor 壳内 origin 是 `https://localhost`，
   会去连 wss://localhost。需改为可配置：网页版用 location.host，
   壳内（检测 Capacitor 环境）用 `wss://game.jaycee.kz.ci`。
   语音信令同理；WebRTC 的 STUN 配置本身与 origin 无关。
2. **壳内禁用 SW 注册**：资源已打包进 APK，再让 SW 预缓存一份纯属
   浪费，且 WebView 数据跨应用更新保留，旧 SW 缓存可能盖住新包资源。
   game.js 注册前加环境判断（Capacitor.isNativePlatform 时跳过）。
   版本握手照常：壳内 net.js 的 ver 必须与服务器 CLIENT_VER 一致，
   意味着**服务器升版后旧 APK 将被拒进房**——发版节奏要么壳与服同步，
   要么给握手加宽限（服务端接受上一版），此决策需协调员拍板。
3. **开麦权限**：WebView 里 getUserMedia 需要原生侧
   WebChromeClient.onPermissionRequest 放行 + RECORD_AUDIO 运行时
   权限，Capacitor 默认不全包，大概率要写少量原生代码并真机验证。
   这是整个壳方案风险最高的一块；若开麦在壳内搞不定，退路是壳内
   禁用语音、引导网页版开麦。
4. **WebView 版本下限**：importmap + ES module 需要较新 Chromium
   内核（importmap 约 Chrome 89+）。Capacitor 8 最低 Android 7
   （API 24），但老机型 WebView 若长期不更新可能白屏；真机矩阵
   至少测一台低端/旧系统机。

### 构建环境（InstaBox 4C8G 可行性）

现状实测（2026-12-13）：Node v22.23.3、npm 10.9.9、无 Java、
无 Android SDK、4 核、内存 7.8GB（可用约 3.4GB）、/data 可用
约 9.9GB。

版本选型（2026-12-13 联网核查）：Capacitor 9 已于 2026-11-30 发布，
要求 Node 24、Android Studio 2026.1.4、最低 API 26、target API 37。
Capacitor 8 处于维护期（至 2027-05-30），要求 Node 22、JDK 21、
最低 API 24、target API 36——正好满足 Google Play 自 2026-08-31 起
target API 36 的要求，且与 InstaBox 现有 Node 22 吻合。

**建议 pin Capacitor 8** 先跑通，理由：不用先升级 Node、维护期还长。
想上 9 需在 InstaBox 另装 Node 24（nvm 或独立目录，不动系统 Node）。

无头工具链（不装 Android Studio 图形界面，InstaBox 无桌面也用不上）：

- JDK 21（约 200MB）、Android cmdline-tools（约 130MB），
  sdkmanager 装 platform-tools + platforms;android-36 +
  build-tools（合计约 0.5–1GB）；Gradle 发行包由 wrapper 自动下
  （约 130–200MB）；npm 依赖与构建中间产物另计。
  **工具链 + 缓存总占用估算 2–4GB**，/data 可用 9.9GB 够用，
  但要留意与其它任务抢盘，构建目录建议放 /data/home 下单独目录。
- 内存：Gradle daemon 默认堆对 8GB 机器偏大，须在 gradle.properties
  限 `org.gradle.jvmargs=-Xmx2g`、`org.gradle.workers.max=2`，
  并避开与 dsh 等大内存任务同时构建。4 核冷构建（首次下载+编译）
  粗估 5–15 分钟、热构建 1–3 分钟，**均未实测**，首次真构建后回填。
- 许可证接受：`sdkmanager --licenses` 需交互确认，脚本里用
  `yes |` 管道处理；此为常规构建步骤。
- 签名密钥与构建机分离：keystore 不放 InstaBox 明文长期存放，
  构建时临时注入、用完删除（见下）。

### 签名与分发

- 生成一把 release keystore（keytool），**密码进保险库、keystore 文件
  本体多处备份**：直发 APK 丢了钥匙就无法给已装用户发覆盖更新；
  上 Play 走 Play App Signing 后 upload key 可申请重置，但仍别丢。
- 包名建议 `ci.kz.jaycee.grassland`（域名反写 + 应用名），定版后
  不可更改，协调员拍板。
- versionCode 单调递增、与网页 VERSION 建映射表记录（如网页
  20261213-6 ↔ versionCode 6），避免握手版本对不上时查无头绪。
- 分发三条路：
  1. **直发 APK 链接**（给朋友试玩最快）：用户需允许「未知来源安装」，
     可能被 Play Protect / 国产 ROM 安全中心拦截提示，需附安装说明。
  2. **Google Play**：一次性 $25 开发者费、交 AAB、target API 36
     （Capacitor 8 已满足）；2023-11-13 后注册的个人账号需 12 名
     测试者连续 14 天封闭测试才能转正式版，周期要提前算。
  3. **国内安卓商店**：游戏类通常涉及版号/软著等资质（免费无内购
     也不必然豁免，各商店口径不一），未核查前不要承诺能上；
     当前阶段不建议投入。

## 四、TWA 方案对比

TWA（Trusted Web Activity）+ Bubblewrap：把现有 PWA 打成一个
全屏打开正式服的薄壳 APK，内容全靠 Chrome 渲染与 SW 缓存。

| 维度 | Capacitor 壳 | TWA（Bubblewrap） | 纯 PWA（现状+本轮） |
|---|---|---|---|
| 包体 | 约 6–12MB（估算） | 约 1–3MB | 无包，主屏幕图标 |
| 首开离线 | 可（资源在包内） | 不可，必须联网首开并等 SW 预缓存完 | 不可，同 TWA |
| 后续离线单人 | 可 | 可（靠本轮 SW 预缓存） | 可 |
| 内容更新 | 重新打包发版；旧包可能被版本握手拒 | 网页部署即生效，APK 几乎不用更新 | 部署即生效 |
| 震动/全屏/方向 | 原生插件，做实 | 靠 Web API（vibrate/fullscreen/manifest），受 Chrome 实现限制 | 同 TWA |
| 开麦语音 | 需原生权限改造，风险最高 | Chrome 内 getUserMedia，基本同网页版 | 网页版现状 |
| 设备依赖 | Android 7+（Cap8），WebView 需够新 | 依赖 Chrome（或支持 TWA 的浏览器）；无 Chrome 时降级为带地址栏的 Custom Tab 甚至打不开全屏 | 依赖浏览器「添加到主屏幕」支持 |
| 国内分发 | 直发 APK 可行 | 直发也行但 Chrome 依赖在国内是硬伤；assetlinks 验证还要求正式服可达 | 发链接即可 |
| 上 Play | AAB + 常规审核 | 官方支持路线，AAB + assetlinks | 不适用 |
| 额外前置 | 三处代码改造 + 工具链 | 正式服加 `/.well-known/assetlinks.json`（包名+签名 SHA-256，须用 Play App Signing 指纹而非 upload key）、Bubblewrap 构建（Node+JDK，自动拉 SDK） | 无 |
| 维护成本 | 每版打包、签名、测真机 | 极低，年更 target API 时重打 | 无 |

TWA 前置细节：assetlinks.json 要放在 public/.well-known/ 下由正式服
直出（200、application/json、无跳转；server.js 静态服务与 MIME
现成，但文件不在本轮权限内）；指纹写错/写成 upload key 是 TWA
「全屏变带地址栏」的头号原因。Bubblewrap 当前版 target API 36，
满足 Play 要求（2026-12-13 核查）。

## 五、推荐路线（按投入从小到大）

1. **先部署本轮 PWA 改动并真机验**：安卓 Chrome 安装弹窗、断网冷
   启动单人开局、升版后旧缓存是否被换掉。这是后面所有方案的地基。
2. **补素材轮**：重绘草原风图标（maskable 安全区）+ 两张截图进
   manifest，PWA 富安装与商店素材一次到位。
3. **要 APK 就走 Capacitor 8**：先做三处代码前置改造（联机地址、
   壳内禁 SW、语音权限），InstaBox 装无头工具链，产出签名 APK
   直发朋友试玩；粗估投入：工具链+首包 0.5–1 天，语音权限与真机
   适配另算 0.5–2 天（未实测，语音是最大变量）。
4. **决定上 Play 再考虑 TWA 或 Capacitor AAB**：算上 $25 与
   12 人×14 天封闭测试周期；若已走 Capacitor，直交 AAB 即可，
   不必为 Play 再养一套 TWA。

## 未验证清单

- 真机：Chrome 安卓安装/富安装弹窗、断网冷启动、iOS 添加到主屏幕
  与离线、国产 ROM 对 PWA/APK 的拦截表现。
- 部署后：Cloudflare 边缘对 sw.js、manifest 的缓存头与压缩是否
  符合预期（sw.js 必须能被浏览器及时发现更新；服务端 no-store
  已保证源站侧，边缘侧未查）。
- Capacitor：包体、构建时长、工具链实际占用、WebView 内
  importmap/语音/全屏的真实表现，全部待首包实测回填。
- 国内商店资质口径未核查。

## 参考（2026-12-13 联网核查）

- Capacitor 支持策略与版本要求：https://capacitorjs.com/docs/main/reference/support-policy
- Capacitor 环境搭建：https://capacitorjs.com/docs/getting-started/environment-setup
- Capacitor 官方插件（含 screen-orientation、status-bar、haptics、splash-screen）：https://github.com/ionic-team/capacitor-plugins
- TWA / Bubblewrap 与 Play 要求：https://progressivewebapps.com/installation/trusted-web-activity/
- PWA 上架各商店对比：https://progressivewebapps.com/installation/app-stores/
- Cache Storage 与 no-store 的关系（SW 可 put no-store 响应）：https://progressivewebapps.com/caching/http-caching/
