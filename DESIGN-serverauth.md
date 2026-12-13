# 服务器权威改造 — 协议规格（协调员定稿，三方严格遵守）

背景：旧架构房主手机跑 sim，客人输入走 客人→服务器→房主→服务器→客人 两趟，客人延迟 500-1005ms。
新架构：服务器跑 sim（public/sim.js 纯逻辑 ESM，Node dynamic import），所有玩家只发输入收快照。
sim 步长 STEP=1/60（data.js）。服务器 tick：每 50ms 跑 3 步 sim.step(1/60)，随后发一份快照（20Hz）。

## 房间模式
- create 消息新增 mode 字段：{t:'create', name, mode:'server'|'host'}，缺省/非法一律 'server'。
- roomInfo 新增 mode 字段；start 消息新增 mode 字段。
- 'host' 模式 = 旧行为完全不变（relay/act 转发、房主掉线关房等），作 fallback。
- 环境变量 GAME_MODE=host 时，create 缺省模式为 host（紧急回退开关）；显式 mode 仍优先。

## server 模式行为（server.js）
- start（仅房主）：先 sendRoom start {t:'start', players, seed, diff, mode:'server'}，再创建
  Sim({players, hostId:room.host, seed, view:{hw:14,hd:26}, diff:room.diff})；
  sim.onBuild = P => 广播 {t:'relay', d: sim.buildOf(P)} 给全房（含房主）；
  sim.onOffer = P => 只发给该玩家 {t:'relay', d: sim.offerOf(P)}；
  建 sim 后广播全队 buildOf，再开始 tick。
- tick（setInterval 50ms/房间）：acc 累积真实时间，while acc>=1/60 且步数<6：sim.step(1/60)；然后快照：
  用 public/netcode.js 的 slimSnapshot(sim.snapshot(), room.slimSt) 瘦身（netcode.js 是 ESM，dynamic import；
  先读它确认导出名 newSlimState/slimSnapshot 与关键帧机制），广播 {t:'relay', d: slimmed} 给全房在线成员。
  sim.over 后继续发快照 5 秒（客户端靠 go 标记结算）然后停 tick，保留房间等 again。
- act 消息（server 模式）：任何成员（含房主）发 {t:'act', d:{t:'i'|'d'|'p'|'r'|'s', ...}}，
  服务器直接应用：i→sim.setInput(id,x,z)（钳制 [-1,1] 有限数），d→sim.dash(id,k|0)，
  p→sim.pick(id,i|0)，r→sim.reroll(id)，s→sim.skip(id)。不转发房主。
- relay 消息（server 模式）：忽略。
- again（房主）：停 tick、销毁 sim、started=false、广播 roomInfo。againReq 不变。
- 掉线（server 模式，含房主）：保留位置 30 秒，同时 sim.removePlayer(id)；房主掉线不关房、对局继续；
  房主 30 秒未回：房主身份转给在线成员 id 最小者（room.host 更新，广播 roomInfo），原房主重连后为普通成员。
  房主 explicit leave 且对局中（server 模式）：不关房，按掉线处理并立即转移房主；大厅阶段房主离开仍关房。
  清扫定时器：server 模式房主超时不 closeRoom，只删成员+转移房主；房间空删房停 tick。
- 重连（server 模式）：token 匹配保留；成功后 sim.addPlayer({id,name,char}) 恢复构筑，
  给重连者补发全队 buildOf + 完整关键帧快照，广播 {t:'back', id}。sim.over 也允许回来。
- 心跳保活：服务器每 10 秒发 {t:'hb', ts}；任意入站消息算活；超 35 秒无入站 close(4000,'hb-timeout') 记原因。
  现有 WS ping 改 10s。客户端 ping/pong 测 RTT 不变。
- 断线原因：console.log 一行 JSON {ev:'disc', code, reason, room, id, host, started}；
  Conn 记录 close code/reason（0x8 帧解析 code，socket error/end 记 sock-error/sock-end）。
- 性能：同时 tick 房间 >40 时新开局拒绝 err。GET /healthz 返回 {ok,rooms,playing,tickMsAvg,rssMB,uptime}。
- 输入校验：act.d 对象、t 白名单、数值钳制；令牌桶保留。

## 客户端（public/game.js + public/net.js，必要时 index.html）
- net.create(name, mode) 带 mode；Net 记录 roomMode（room/start 的 mode）。
- 大厅 fallback 开关「房主模拟（旧模式）」默认关、localStorage 记住，开启 create 带 mode:'host'；
  客人端显示当前模式小字。
- start：mode==='server' 全员走 startClient 路径（不建本地 sim，预测+插值），房主保留权限 UI。
  权限判断用 net.id===net.host，不要用 mode==='host'；逐个检查现有 mode==='host' 判断点修正语义。
  act()/triggerDash/选卡在 server 模式房主同样发 net.act。
- room（started 且 server）：重连/刷新直接 startClient 继续，房主不踢回大厅。
- gone/back/hostgone：server 模式房主掉线只 toast 不结束；hostgone 只在 host 模式/房间真关闭处理。
- 心跳：收 {t:'hb'} 立即回 {t:'hb', ts}；visibilitychange 回前台立即 ping + 重发当前输入；
  ws close code/reason 记 console，重连 toast 带原因（如「连接中断（1006），正在重连」）。
- 暂停：server 模式只停本地、世界继续（现有 client 文案），房主也不能暂停世界。
- 结算/再来一局：server 模式房主 again 带全房回大厅；客人 againReq 不变。

## 测试（test/ 新增，不改现有）
- test/server-auth-test.mjs：起 server.js 子进程随机端口，手写 WS 客户端（参考 test/selftest.js）：
  建房(server)→加入→难度→start→双方收 start+build+快照流→双方输入移动位置变化→
  房主断线客人继续收快照→房主 token 重连收 build+关键帧→again 回大厅→host 模式旧流程通。
- test/latency-sim-test.mjs：双客户端各加 100ms 单向延迟，量测客人输入→快照位置响应有效延迟，
  server vs host 对比，断言 server < host 的 65%；连续移动无大幅回跳（橡皮筋检查）。
- 性能输出：单房间 4 人 tick ms/步、快照平均字节、2 核并发房间估算。

## 通用约束
- 只改自己文件。A: server.js。B: public/game.js、public/net.js、public/index.html（如需）。
  C: test/server-auth-test.mjs、test/latency-sim-test.mjs。D: public/render.js。E: public/render.js（D 后）。
- 不改 sim.js/data.js/netcode.js。中文注释，零新依赖。
- 完成跑 node --check；汇报改动、测试数字、遗留问题。不要部署。
