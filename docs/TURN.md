# WebRTC 直连 + 北京 TURN 转发 + WebSocket 保底架构与部署手册

## 1. 传输层架构与设计理由

```
                   ┌──────────────────────────────┐
                   │ 甲骨文圣何塞 Relay (WSS)      │
                   │ · 房间管理 / SDP & ICE 信令   │
                   │ · 动态签发 TURN 短期凭据      │
                   │ · 观战快照 + 弹幕             │
                   │ · WebRTC 失败时的保底转发      │
                   └──────────────┬───────────────┘
                                  │ 信令 & 保底
            ┌─────────────────────┴─────────────────────┐
            ▼                                           ▼
     房主 (Host 权威模拟)  ◄══ WebRTC DataChannel ══►  客机 (Guest 本地预测)
                            ① STUN P2P 直连优先 (10–40ms)
                            ② 北京 coturn 转发兜底 (30–80ms, 114.116.226.176)
                            ③ WebSocket 中继保底 (~200ms)
```

### 双 DataChannel 分离策略

| 通道名 | 参数 | 承载消息 | 设计理由 |
| :--- | :--- | :--- | :--- |
| `fast` | `ordered: false, maxRetransmits: 0` | `state`（20Hz 状态快照）、`input`（客机按键）、`ping`/`pong` | 状态快照和瞬时输入具有“只认最新、旧包作废”的特征。若开启有序重传，单次丢包会导致队头阻塞（HOL Blocking），引起画面卡死后瞬移；关闭重传并配合递增 `seq` 丢弃乱序旧包，可把抖动压到最低。 |
| `ctrl` | `ordered: true` | `restart`（重开本关）、`level`（切换关卡） | 关卡切换与重开属于低频关键事件，绝对不能丢失，也不对微秒级队头延迟敏感，因此使用可靠有序通道。 |

* **观战者与弹幕隔离**：观战者不建立 `RTCPeerConnection`，继续通过圣何塞 WebSocket 接收快照和发送弹幕。房主在 DataChannel 连通期间仅当房间存在观战者（`watcherCount > 0`）时，才向中继额外发送带 `watchersOnly: true` 的快照，中继仅转发给观战者而不重复发给客机，房主始终只模拟一遍。

---

## 2. 降级触发条件与可调超时参数

参数定义在 [`src/net/rtc.ts`](../src/net/rtc.ts) 的 `DEFAULT_RTC_TIMINGS`：

| 参数 | 默认值 | 触发条件与行为 |
| :--- | :--- | :--- |
| `connectTimeoutMs` | `5000` ms | Peer 加入或 Resume 后，若 5 秒内 `fast` + `ctrl` 双通道未能同时打开，主动关闭 `RTCPeerConnection` 并发送 `hangup`，锁定本局回退到 `中继`（WS），保证不断线。 |
| `disconnectGraceMs` | `1500` ms | 局中 `iceConnectionState` 变为 `disconnected`（如手机切后台、Wi-Fi 瞬断），先等待 1.5 秒宽限；若仍未自动恢复，触发一次 ICE restart。 |
| `restartTimeoutMs` | `4000` ms | 触发 ICE restart（或 `iceConnectionState === 'failed'` / DataChannel 意外关闭）期间，游戏数据立即临时切回 WS 保证不断线；同时通过 `iceReq` 刷新 TURN 凭据并重协商。若 4 秒内未能恢复，锁定回退至 WS 中继。 |
| `statsPollMs` | `2500` ms | 已连接状态下定时调用 `pc.getStats()` 检查 `selectedCandidatePair`，实时更新连接类型（`直连` vs `TURN转发`）。 |
| `pingIntervalMs` | `2000` ms | 在 `fast` DataChannel 上每 2 秒发送一次端到端 `ping`/`pong`，测量真实 P2P/TURN 往返延迟（毫秒）。 |

---

## 3. 北京华为云 coturn 部署（Ubuntu 24.04 · 2核2G · 与宝塔/容器共存）

* 服务器公网 IP：`114.116.226.176`
* 原则：**不动现有宝塔面板、Nginx/Caddy 及已有 Docker 容器**；coturn 仅监听 UDP/TCP `3478` 与中继 UDP `50000-50100`，禁用 CLI 管理端口与 TLS，只消耗极少量内存。

### 3.1 检查端口占用与获取内网 IP

```bash
# 1. 确认 3478 和 50000-50100 没有被现有容器或宝塔服务占用
sudo ss -tulnp | grep -E ':3478\b|:500[0-9]{2}\b'

# 2. 查看本机内网 IP（华为云 ECS 通常有私网网卡，如 192.168.0.x 或 10.x.x.x）
hostname -I
```

记下第一个私网 IPv4 地址（下文假设为 `<PRIVATE_IP>`）。

### 3.2 安装 coturn 与生成共享密钥

```bash
sudo apt-get update
sudo apt-get install -y coturn

# 启用系统守护开关
sudo sed -i 's/^#*TURNSERVER_ENABLED=.*/TURNSERVER_ENABLED=1/' /etc/default/coturn

# 生成 64 位随机共享密钥（复制保存好，下一步要填到 turnserver.conf 和圣何塞 relay 环境变量里）
openssl rand -hex 32
```

### 3.3 完整配置文件 `/etc/turnserver.conf`

将 `<PRIVATE_IP>` 替换为 `hostname -I` 查到的内网 IP，将 `<YOUR_TURN_SECRET>` 替换为上一步生成的 64 位随机串：

```ini
# /etc/turnserver.conf - Emberfrost Beijing TURN (Ubuntu 24.04)

listening-port=3478
listening-ip=0.0.0.0

# 华为云公网 EIP 映射私网网卡：格式为 公网IP/内网IP
external-ip=114.116.226.176/<PRIVATE_IP>

# 关闭不需要的端口/协议，减少攻击面并避免与宝塔 443/80/5349 冲突
no-tls
no-dtls
no-cli

# 短期动态凭据（与圣何塞 relay 的 HMAC-SHA1 对应）
lt-cred-mech
use-auth-secret
static-auth-secret=<YOUR_TURN_SECRET>
realm=turn.karory.xyz
server-name=turn.karory.xyz

# 限制 TURN 中继转发端口范围（必须与安全组放行范围一致）
min-port=50000
max-port=50100

# 安全加固：禁止通过 TURN 探测或转发至本机/内网/云元数据地址
fingerprint
no-multicast-peers
no-loopback-peers
denied-peer-ip=0.0.0.0-0.255.255.255
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=100.64.0.0-100.127.255.255
denied-peer-ip=127.0.0.0-127.255.255.255
denied-peer-ip=169.254.0.0-169.254.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.168.0.0-192.168.255.255
denied-peer-ip=::1
denied-peer-ip=fc00::-fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff
denied-peer-ip=fe80::-febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff

# 配额保护（防止单用户打满 2C2G 带宽）
total-quota=200
user-quota=12
max-bps=512000
stale-nonce=600

# 日志交给 journald，不额外写满系统盘
syslog
simple-log
```

保护配置文件权限（避免同机其他普通用户读取密钥）：

```bash
sudo chown root:turnserver /etc/turnserver.conf
sudo chmod 640 /etc/turnserver.conf
```

### 3.4 完整 systemd 服务文件（资源隔离保护现有服务）

Ubuntu 24.04 自带 `/lib/systemd/system/coturn.service`。建议使用独立的 `/etc/systemd/system/coturn.service` 覆盖或 drop-in 限制内存与权限，确保即使高负载也绝不抢占宝塔与容器资源：

```ini
# /etc/systemd/system/coturn.service
[Unit]
Description=Emberfrost coturn STUN/TURN Server
Documentation=man:coturn(1) man:turnserver(1)
After=network-online.target
Wants=network-online.target

[Service]
Type=notify
User=turnserver
Group=turnserver
EnvironmentFile=-/etc/default/coturn
ExecStart=/usr/bin/turnserver -c /etc/turnserver.conf --pidfile=/run/turnserver/turnserver.pid
Restart=on-failure
RestartSec=3
RuntimeDirectory=turnserver
RuntimeDirectoryMode=0755

# 2核2G 服务器安全围栏：限制内存与打开文件数，不动同机其他服务
MemoryHigh=128M
MemoryMax=256M
LimitNOFILE=16384
TasksMax=128

NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true

[Install]
WantedBy=multi-user.target
```

启动并确认状态：

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now coturn
sudo systemctl status coturn
sudo journalctl -u coturn -n 30 --no-pager
```

### 3.5 华为云安全组 + 宝塔防火墙放行清单

> ⚠️ 华为云和宝塔面板**两边都要放行**，漏掉任意一边 TURN 都无法转发！

| 协议 | 端口范围 | 方向 | 源地址 | 用途 |
| :--- | :--- | :--- | :--- | :--- |
| **UDP** | `3478` | 入站 (Inbound) | `0.0.0.0/0` | STUN/TURN 控制与默认传输端口 |
| **TCP** | `3478` | 入站 (Inbound) | `0.0.0.0/0` | 校园网/严格企业网封锁 UDP 时的 TURN TCP 兜底 |
| **UDP** | `50000-50100` | 入站 (Inbound) | `0.0.0.0/0` | coturn `min-port`~`max-port` 分配的媒体/数据中继端口 |

如果你服务器上启用了 `ufw`（通常宝塔自带防火墙管理；不要盲目开启未配置的 ufw 以免锁死 SSH）：

```bash
# 仅当 ufw 处于 active 状态时执行
sudo ufw status
sudo ufw allow 3478/udp
sudo ufw allow 3478/tcp
sudo ufw allow 50000:50100/udp
```

---

## 4. 甲骨文圣何塞 Relay 服务器改动与环境变量

中继服务器（`server/src/index.ts` + `server/src/ice.ts`）已新增：
1. 信令转发：`{ t: 'rtc', sig }`（严格限 host↔guest 互转，观战者不可发送或接收）和 `{ t: 'iceReq' }`（重新下发有时效的 ICE 列表）。
2. 动态 TURN 凭据签发：在 `room`、`joined`、`resumed`、`ice` 消息中下发 `{ urls, username, credential }`，其中 `username = "<过期Unix秒>:<房间码-角色>"`，`credential = HMAC-SHA1(TURN_SECRET, username)` 的 Base64。前端产物（`dist/assets/app.js`）**不包含任何密钥**。
3. 观战隔离：`state` / `level` 支持 `watchersOnly: true`，仅转发给观战者，不重复推给客机。

在圣何塞服务器的 `/etc/systemd/system/emberfrost.service` 中增加以下环境变量（把 `<YOUR_TURN_SECRET>` 换成与北京 coturn 完全一致的密钥）：

```ini
Environment=TURN_HOST=114.116.226.176
Environment=TURN_PORT=3478
Environment=TURN_SECRET=<YOUR_TURN_SECRET>
Environment=TURN_TTL_SEC=3600
```

| 环境变量 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `TURN_HOST` | 空（不启用 TURN） | TURN 服务器公网 IP 或域名（如 `114.116.226.176`），自动生成 UDP + TCP 两条 TURN 地址 |
| `TURN_PORT` | `3478` | coturn 监听端口 |
| `TURN_URLS` | 空 | 可选，显式覆盖多条 TURN URL（英文逗号分隔） |
| `TURN_SECRET` | 空 | 与北京 coturn `static-auth-secret` 一致的共享密钥（仅放服务端，严禁写入前端） |
| `TURN_TTL_SEC` | `3600` | 短期凭据有效期（秒，范围限制在 `60`–`86400`） |
| `STUN_URLS` | `stun:stun.cloudflare.com:3478,stun:stun.l.google.com:19302,stun1.l.google.com:19302` | 可选，自定义免费公共 STUN 列表（英文逗号分隔） |

重启圣何塞服务并验证配置是否生效（不会暴露密钥）：

```bash
sudo systemctl daemon-reload
sudo systemctl restart emberfrost
curl -s http://127.0.0.1:8787/healthz
# 预期返回中包含 "turnConfigured":true
```

---

## 5. 实测验证指南

### 5.1 游戏内右下角 HUD 观察法

开房进入游戏后，观察右下角圆点与文字：
* **绿色 `● 直连 XXms`**：P2P 打洞成功，数据直接走双方设备（无任何中转带宽成本）。
* **青色 `● TURN转发 XXms`**：遇到严格 NAT（对称 NAT / 4G/5G），已自动走北京 `114.116.226.176` coturn 中转。
* **黄色 `● 中继 XXms`**：WebRTC 超时或被防火墙拦截，已无感保底回退到圣何塞 WebSocket 中继。
* **观战视角**：固定显示 `● 观战中 · 中继 XXms`。

### 5.2 Chrome 底层连接核验（`chrome://webrtc-internals`）

1. 在电脑端 Chrome 打开 `https://game.karory.xyz/games/emberfrost/` 并建立联机。
2. 新建标签页访问 `chrome://webrtc-internals`，展开当前页面对应的 `RTCPeerConnection`。
3. 在下方统计卡片中找到 `Candidate Pair`（`succeeded` 且 `selected` / `nominated` 为 `true` 的那一对），查看其关联的 `local-candidate` 和 `remote-candidate` 的 `candidateType`：
   * **`host` ↔ `host`**：同一局域网（同 Wi-Fi）本地直连。
   * **`srflx` / `prflx` ↔ `srflx` / `prflx`**：跨网络公网穿透（P2P 直连）。
   * **任意一端为 `relay`（且 IP 为 `114.116.226.176`）**：走了北京 TURN 服务器转发。
   * 若页面中没有 `RTCPeerConnection` 或连接已关闭且右下角显示 `中继`：说明已触发三级保底，回退到圣何塞 WebSocket。

### 5.3 三种真实网络环境的预期结果

| 测试环境 | 预期连接方式 | 预期显示延迟 | 备注 |
| :--- | :--- | :--- | :--- |
| **家用宽带 ↔ 家用宽带**（同省或跨省普通光猫/路由器） | `直连`（`srflx` / 同 Wi-Fi 下 `host`） | **10–45ms** | 绝大多数家用宽带为锥形 NAT，STUN 即可打洞成功 |
| **手机 4G/5G 流量 ↔ 家用宽带 / 手机流量** | `直连` 或 `TURN转发`（`relay`） | **30–80ms** | 运营商移动网多为对称 NAT 或端口受限 NAT，通常由北京 TURN 接管 |
| **校园网 ↔ 外部宽带 / 校园网** | `TURN转发`（极严格校园网若封锁 UDP 3478 与 50000-50100，会走 `turn:...transport=tcp` 或 5 秒后保底切到 `中继`） | TURN **35–85ms**；极端封锁保底 **~200ms** | 如需模拟纯保底降级，可在圣何塞暂时移除 `TURN_SECRET` 并在客户端本地屏蔽 UDP，观察 5 秒后自动变为 `中继` 且角色不断线 |
