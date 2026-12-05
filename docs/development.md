# 夜班货场开发者接手指南

夜班货场是一款手机当手柄、电脑显示第一视角的网页游戏。现有玩法包括 60 秒单人清场和 1v1 至 5v5 的局域网断电争夺。每位玩家用一台电脑和一部手机，扫码后从手机完成校准、选择模式、移动、瞄准、开火和房间操作。规则和玩家操作见 [README](../README.md#用手机开玩)。

## 启动方式

使用 Node.js 22 或更新版本，在仓库根目录执行 `npm ci`。根据用途选一个入口，电脑打开终端打印的大厅地址，再用手机扫大屏上的二维码。

| 用途 | 命令 | 连接方式 |
| --- | --- | --- |
| 本地开发、局域网触屏测试 | `npm start` | 默认端口 8787，由 `/practice-signal` 的 WebSocket 交换信令 |
| Mac 临时 HTTPS 试玩 | `npm run preview:https` | 需要 `cloudflared`。Mac 运行 Node.js，Cloudflare Tunnel 提供临时域名 |
| Codespaces 或自有服务器的 HTTPS 试玩 | `npm run start:hosted` | 托管平台或反向代理提供 HTTPS。显式设置 `NIGHTSHIFT_ORIGIN`，Codespaces 可自动推导 |

两个 HTTPS 试玩入口的首页会跳转到 `/practice?preview=1`，通过 `/practice-mailbox` 用 HTTPS 请求交换信令。iPhone 体感需要设备信任的 HTTPS 证书和浏览器的动作权限。iOS App 是同一手柄网页的可选入口，并提供系统触感，见 [iOS 真机运行](../ios/README.md)。

## 联机数据路径

1. 网页服务提供大屏、手柄、配对二维码和房间服务。房间码、名单、准备状态，以及用于建立 WebRTC 的协商消息经这个服务交换。
2. 手机和对应大屏浏览器建立 WebRTC 数据通道。移动、瞄准、开火等操作从手机直达自己的电脑。
3. 房主的大屏浏览器和其他玩家的大屏浏览器建立 WebRTC 数据通道。房主计算命中、碰撞、掉芯和比分，再将对局状态发给各玩家。对局控制与状态在局域网中传输。

浏览器用 `iceServers: []` 建立直连，设备应在同一个可互访的局域网。公网 HTTPS 地址只改变网页和信令的入口。访客网络、热点或禁止设备互访的 Wi-Fi 可能在网页已打开的情况下仍卡在直连。房间和配对状态保存在 Node 进程内，重启后需要重建房间、重新扫码。托管时用单进程，多个没有共享状态的实例会把同房间玩家分开。

## 部署

### GitHub Codespaces 临时试玩

从包含 `start:hosted` 命令的分支创建 Codespace，在终端执行以下命令。`timeout` 从启动起最多保留游戏进程 45 分钟，Codespace 也可能因空闲提前休眠。

```sh
npm ci --no-audit --no-fund
timeout 45m npm run start:hosted
```

在编辑器底部 **Ports** 面板找到 **8787**，将可见性改成 **Public**，复制转发地址。如果端口尚未显示，手动添加 8787。用未登录状态打开网址，确认能进入大厅，再分享给玩家。重启后重新检查地址和端口可见性，结束时可在 Codespaces 管理页停止实例。 [Codespaces 管理页](https://github.com/codespaces) · [GitHub 端口转发说明](https://docs.github.com/en/codespaces/developing-in-a-codespace/forwarding-ports-in-your-codespace)

### 自有服务器和固定域名

将自己的域名解析到服务器。在项目目录安装依赖，用域名配置 `NIGHTSHIFT_ORIGIN`。这个地址会写入手机配对二维码，必须和设备打开的 HTTPS 地址一致。

```sh
npm ci --omit=dev
NIGHTSHIFT_HOST=127.0.0.1 NIGHTSHIFT_ORIGIN=https://yard.example.com npm run start:hosted
```

同一台机器上的反向代理接收 HTTPS，转发到 `127.0.0.1:8787`。如使用 Caddy，将示例域名替换成实际域名，并确保公网 TCP 80、443 能到达 Caddy。长期运行时交给服务管理器启动 Node 进程。 [Caddy HTTPS 配置](https://caddyserver.com/docs/quick-starts/https)

```caddyfile
yard.example.com {
    reverse_proxy 127.0.0.1:8787
}
```

如果部署的是 `npm start` 的标准模式，反向代理要允许 `/practice-signal` 的 WebSocket 升级。也可以通过 `NIGHTSHIFT_TLS_CERT` 和 `NIGHTSHIFT_TLS_KEY` 提供证书和私钥，由 Node 直接服务 HTTPS。`NIGHTSHIFT_PORT` 可改监听端口，普通 HTTP 模式可用 `NIGHTSHIFT_IP` 指定二维码使用的局域网地址。

### 容量基线

`npm run benchmark:signaling` 在本机回环地址启动单独的服务进程，模拟两间 5v5、20 名玩家的房间与手机配对，然后对 60 个信令会话发起共 840 次轮询。首次本机短测及交接时复跑均约为 142 请求/秒。Node 进程空闲常驻内存约 75 MiB，峰值约 90–91 MiB，轮询期间平均使用约单核的 2–3%。这个量级可从 2 核 2 GB 开始试玩，实际部署仍需在目标机器上复测。

测试范围是短时信令，完整浏览器对局、TLS 和多人同时下载素材需要分别测。当前静态文件使用 `Cache-Control: no-store`，如果开网页慢而进局后流畅，先检查公网带宽和素材缓存。HTTP 试玩代码设有 96 个信令会话、45 秒会话空闲有效期和 64 间房的限制。要引入跨网 TURN 中继或改成云端判定比赛，需要重新评估带宽和容量。

## 项目结构

| 目录 | 内容 |
| --- | --- |
| `game/` | Node.js 网页服务、临时 HTTPS 入口、房间管理、扫码信令和自动化测试 |
| `web/` | 电脑与手机网页、WebRTC 通道、游戏规则、操作、渲染和声音 |
| `ios/` | 可选的 iPhone 扫码手柄源码与 XcodeGen 配置 |
| `motion/` | Swift 体感算法参考 |
| `art/` | 可编辑 GLB、原始插画、实战录像和视觉说明 |
| `scripts/` | 可复跑的本地信令负载测试 |

| 要改的内容 | 从这里入手 |
| --- | --- |
| 房间码、选队、准备和开局条件 | [房间规则](../game/battle-rooms.js)、[联机客户端](../web/relay-session.js)、[房间名单](../web/room-view.js) |
| 电脑配对和手柄页面 | [大屏入口](../web/screen.js)、[手机入口](../web/phone.js)、[扫码直连](../web/practice-link.js) |
| 体感方向与换弹手势 | [陀螺仪](../web/gyro.js)、[换弹识别](../web/reload-gesture.js) |
| 碰撞、武器、计分与单人巡逻机 | [比赛规则](../web/simulation.js)、[武器表](../web/weapons.js)、[单人挑战](../web/yard-drill.js) |
| 第一视角和美术 | [渲染入口](../web/scene.js)、[场景](../web/wasteland-environment.js)、[角色与武器](../web/wasteland-characters.js)、[战斗特效](../web/wasteland-effects.js)、[声音](../web/audio.js) |

## 验收

`npm test` 覆盖 1v1 至 5v5 房间、满员与准备条件、不同比赛设备的信令交换、配对更换、掉芯、碰撞、体感角度和武器数值。

1. 先用未登录窗口打开部署网址，在大屏生成二维码。手机扫码后应进到正确的 HTTPS 手柄地址，再确认体感权限、校准和触屏备用控制。
2. 用两台电脑加两部手机打一局 1v1。在同一个可互访的 Wi-Fi 上打开同一个大厅地址，每部手机扫对应电脑的二维码。核对创建与加入房间、分队、等待直连、准备、开局、交火夺芯及赛后回房。
3. 分别在 Safari 和 iOS 手柄 App 验证体感与触感，在目标电脑记录多人交火帧率。若要发布 5v5，按十人满房再验一次直连、换人和掉线恢复。

此前临时 Codespaces 试玩已验证免登录打开、二维码生成、手柄配对信令和房间创建与加入。真机体感、完整对局和目标云机容量仍需按上面的步骤验收。临时地址无需写进仓库。
