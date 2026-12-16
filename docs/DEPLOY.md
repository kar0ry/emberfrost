# 部署到甲骨文 1 核 1G + Cloudflare

目标拓扑：

```
浏览器 ──HTTPS/WSS──> Cloudflare ──HTTPS──> Caddy :443 ──http──> relay :8787 (127.0.0.1)
```

- 一个 Node 进程同时**发静态文件**和**转发房间消息**，常驻约 60–90MB。
- Caddy 负责证书和 80→443 跳转，监听 443，反代到 127.0.0.1:8787。
- relay 只监听回环地址，外网唯一入口是 Caddy。

## 0. 先算一下容量

| 项目 | 实测 |
| --- | --- |
| 客户端产物 | `dist/` 共 80KB（JS 56KB + CSS 5.7KB + html），CF 缓存后源站几乎不承载 |
| 中继进程 RSS | 约 60–90MB（零依赖，无 `node_modules`） |
| 单房间状态广播 | 20 次/秒 × 约 300 字节 ≈ 6KB/s 出站，两个人一片 |
| 1C1G 能扛 | 数百个并发房间只受带宽限制；CPU 基本空闲 |

真正的瓶颈是 **Node 进程内存**和 **Cloudflare 免费版没有中国大陆节点**，不是 CPU。

## 1. 构建（在你本地或服务器上都行）

```bash
git clone https://github.com/kar0ry/emberfrost.git
cd emberfrost
npm ci
npm run check      # 类型检查 + 单测 + 构建 + 联机集成测试
```

产物只有两个目录：`dist/`（静态站点）和 `dist-server/relay.mjs`（8KB 单文件）。
**服务器上不需要 `node_modules`**，只要有 node 就能跑。

## 2. 上传并安装

```bash
# 本地
rsync -av --delete dist/ ubuntu@<你的服务器IP>:/tmp/emberfrost/dist/
scp dist-server/relay.mjs ubuntu@<IP>:/tmp/emberfrost/dist-server/

# 服务器（先 clone 仓库拿到 deploy/ 脚本）
sudo apt-get install -y rsync
git clone https://github.com/kar0ry/emberfrost.git /tmp/emberfrost-src
sudo /tmp/emberfrost-src/deploy/setup.sh --domain game.example.com --src /tmp/emberfrost
```

`setup.sh` 会做七件事：装 node/caddy、建 `emberfrost` 系统用户、`rsync` 产物到 `/opt/emberfrost`、
建 2G swap、把 80/443 插到 iptables 的 REJECT 规则前面、装 systemd 单元、配 Caddy 并自检。

## 3. 甲骨文的两道门（最容易卡住的地方）

1. **实例内的 iptables**：Oracle 的 Ubuntu 镜像预置了 `REJECT all` 规则。`setup.sh` 用 `iptables -I INPUT 1` 插到最前面并 `netfilter-persistent save` 持久化。
2. **云控制台的安全列表**：实例 → 子网 → 安全列表 → 入站规则，放行 `0.0.0.0/0` 的 80 与 443。这一步脚本改不了。

排障顺序：`curl http://127.0.0.1:8787/healthz`（进程活没活）→ `curl -I http://127.0.0.1/`（Caddy 通不通）→ 公网 IP 直连（安全列表）→ 域名（DNS/CF）。

## 4. Cloudflare 设置清单

| 设置 | 值 | 原因 |
| --- | --- | --- |
| DNS | A 记录指向实例公网 IP，**Proxied（小云朵打开）** | 隐藏源站、免费缓存 |
| SSL/TLS 模式 | **Full (strict)** | 源站用 CF Origin Certificate，端到端加密 |
| 源站证书 | SSL/TLS → Origin Server → Create Certificate，15 年，贴到 `/etc/caddy/origin.pem` 和 `origin-key.pem` | CF 代理时 Caddy 无法做 HTTP-01 |
| Always Use HTTPS | 开 | |
| Brotli | 开 | JS 从 56KB 压到约 16KB |
| **Rocket Loader** | **关** | 它会重排脚本执行时机，直接搞坏 ES module |
| WebSocket | 默认支持，无需开关 | CF 免费版支持 WSS，但**不支持 UDP** |
| 速率限制 | 对 `/ws` 加一条：同一 IP 每分钟 60 次连接 | 免费版有 5 条规则额度，够用 |
| 缓存规则 | `/assets/*` → Edge TTL 1 年 | 文件名带内容哈希，可以永久缓存 |

`relay` 用 `CF-Connecting-IP` 头做每 IP 连接数限制（默认 8 个），所以在 CF 后面也不会把所有人当成同一个 IP。

## 4.5 可调环境变量

| 变量 | 默认 | 作用 |
| --- | --- | --- |
| `PORT` / `HOST` | `8787` / `127.0.0.1` | 监听地址，保持回环，外网走 Caddy |
| `STATIC_DIR` | `./dist` | 静态目录 |
| `MAX_ROOMS` | `400` | 房间上限 |
| `ROOM_IDLE_MS` | 20 分钟 | 完全无活动的房间回收时间 |
| `HOST_GRACE_MS` | 60 秒 | 房主掉线后房间保留多久等它回来 |
| `MAX_WATCHERS` | `4` | 单个房间的观战位上限 |
| `MAX_CONN_PER_IP` | `8` | 每 IP 并发连接上限 |
| `SWEEP_MS` | 25 秒 | 清扫任务间隔 |
| `TURN_HOST` / `TURN_PORT` | 空 / `3478` | 北京 coturn 公网 IP 与端口，配置 `TURN_SECRET` 后向玩家下发 TURN 凭据 |
| `TURN_SECRET` | 空 | 与 coturn `static-auth-secret` 一致的 HMAC 共享密钥（严禁写入前端） |
| `TURN_TTL_SEC` | `3600` | TURN 短期凭据有效期（秒） |

> 联机传输层已升级为 **WebRTC 直连 → 北京 TURN 转发 → WebSocket 保底** 三级结构，coturn 部署、安全组端口与实测验证请看 [docs/TURN.md](TURN.md)。

## 5. 1G 内存的几条硬要求

- **swap 必须有**：2G swap + `vm.swappiness=20`（`setup.sh` 已做）。
- **systemd 内存围栏**：`MemoryHigh=200M` / `MemoryMax=320M`。真被撑爆时 systemd 只杀这个服务并自动重启，其他服务不受影响。
- **journald 限额**：`/etc/systemd/journald.conf` 里 `SystemMaxUse=100M`，否则日志能吃掉几百 MB。
- **别在服务器上 `npm ci`**：`node_modules` 的 3 个 dev 包会占 80MB+，服务器只需要 `dist/` 和 `dist-server/relay.mjs`。

## 6. 运维

```bash
systemctl status emberfrost
journalctl -u emberfrost -f
curl -s http://127.0.0.1:8787/healthz   # {"ok":true,"rooms":0,"clients":0,"uptime":...}
curl -s http://127.0.0.1:8787/metrics   # rooms / clients / memoryMb
```

更新流程：

```bash
# 本地
npm run check && rsync -av --delete dist/ ubuntu@<IP>:/opt/emberfrost/dist/
scp dist-server/relay.mjs ubuntu@<IP>:/opt/emberfrost/dist-server/relay.mjs
# 服务器
sudo systemctl restart emberfrost
```

静态资源带内容哈希（`app.js?v=<sha1 前 10 位>` + `immutable` 缓存头），所以更新后老标签页不会拿到半新半旧的代码。

## 7. 关于"国内直连"

Cloudflare 免费版**没有中国大陆节点**（大陆线路需要企业版 + 京东云合作）。实际链路是：

- 华南/华东 → 通常落到香港/新加坡节点，往返 **40–90ms**
- 北方 → 大概率美西，往返 **150–250ms**

对本项目影响很小：物理在各自客户端跑，只有位置同步过网络，协作解谜对延迟不敏感。但不要对外宣传成"大陆直连"。

如果以后真想压低延迟，可选：换香港/东京的轻量云做源站（CF 回源更近）、或者上企业版中国网络。境外服务器 + 自有域名不需要备案；一旦改用国内 CDN/大陆节点就必须备案。

## 8. 安全面的现状

- relay 只监听 `127.0.0.1`，外网必须过 Caddy。
- 每 IP 最多 8 条连接、单帧上限 16KB、每房间最多 2 人、房间 20 分钟无活动自动销毁、状态包 40/s 与输入包 60/s 限速。
- 没有账号系统，房间码 4 位（32 个字符集 = 约 100 万种），只用于配对，不承载隐私数据。
- 静态服务做了路径穿越检查（`normalize` 后必须仍在 `STATIC_DIR` 内）。
- 没有 TLS 自签、没有把任何端口暴露到公网的必要。
