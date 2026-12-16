#!/usr/bin/env bash
# 在甲骨文 (Oracle Cloud) 的 Ubuntu 实例上部署 冰火双子。
# 用法：
#   sudo ./deploy/setup.sh --domain game.example.com --src /opt/emberfrost-src
#   --src 指向你 clone 下来并已经 npm run build 过的仓库目录（需要里面的 dist/ 与 dist-server/）。
set -euo pipefail

DOMAIN=""
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_DIR="/opt/emberfrost"
SERVICE_USER="emberfrost"
SWAP_MB="2048"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --domain) DOMAIN="$2"; shift 2 ;;
    --src) SRC="$2"; shift 2 ;;
    --dir) APP_DIR="$2"; shift 2 ;;
    --swap) SWAP_MB="$2"; shift 2 ;;
    *) echo "unknown flag: $1"; exit 1 ;;
  esac
done

if [[ $EUID -ne 0 ]]; then
  echo "需要 root：sudo $0 $*"
  exit 1
fi

if [[ ! -f "$SRC/dist/index.html" || ! -f "$SRC/dist-server/relay.mjs" ]]; then
  echo "在 $SRC 里找不到构建产物。先在仓库目录执行：npm ci && npm run build"
  exit 1
fi

echo "==> 1/7 安装运行依赖"
if ! command -v node >/dev/null 2>&1; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
apt-get install -y --no-install-recommends caddy iptables-persistent ca-certificates curl

echo "==> 2/7 创建运行用户与服务目录"
id -u "$SERVICE_USER" >/dev/null 2>&1 || useradd --system --home "$APP_DIR" --shell /usr/sbin/nologin "$SERVICE_USER"
mkdir -p "$APP_DIR"
rsync -a --delete "$SRC/dist/" "$APP_DIR/dist/"
install -m 0644 "$SRC/dist-server/relay.mjs" "$APP_DIR/dist-server/relay.mjs"
chown -R root:root "$APP_DIR"
chmod -R a+rX "$APP_DIR"

echo "==> 3/7 配置 swap（1G 内存必须有）"
if ! swapon --show | grep -q '/swapfile'; then
  if [[ ! -f /swapfile ]]; then
    fallocate -l "${SWAP_MB}M" /swapfile || dd if=/dev/zero of=/swapfile bs=1M count="$SWAP_MB"
    chmod 600 /swapfile
    mkswap /swapfile >/dev/null
  fi
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
sysctl -w vm.swappiness=20 >/dev/null
grep -q '^vm.swappiness' /etc/sysctl.conf || echo 'vm.swappiness=20' >> /etc/sysctl.conf

echo "==> 4/7 放行 80/443（甲骨文镜像自带 REJECT 规则，必须插到它前面）"
for port in 80 443; do
  if ! iptables -C INPUT -p tcp --dport "$port" -j ACCEPT 2>/dev/null; then
    iptables -I INPUT 1 -p tcp --dport "$port" -j ACCEPT
  fi
done
netfilter-persistent save >/dev/null 2>&1 || true

echo "==> 5/7 安装 systemd 服务"
install -m 0644 "$SRC/deploy/emberfrost.service" /etc/systemd/system/emberfrost.service
systemctl daemon-reload
systemctl enable emberfrost >/dev/null
systemctl restart emberfrost

echo "==> 6/7 配置 Caddy"
mkdir -p /var/log/caddy
if [[ -n "$DOMAIN" ]]; then
  if [[ ! -f /etc/caddy/origin.pem ]]; then
    echo "!! 缺少 /etc/caddy/origin.pem 与 origin-key.pem"
    echo "   去 Cloudflare 面板 SSL/TLS → Origin Server 生成证书，放到上面两个路径后重跑本脚本"
  fi
  sed "s/game\.example\.com/$DOMAIN/" "$SRC/deploy/Caddyfile" > /etc/caddy/Caddyfile
  systemctl restart caddy
else
  echo "!! 没有传 --domain，Caddy 配置没有改，先手动把 deploy/Caddyfile 里的域名改掉"
fi

echo "==> 7/7 自检"
sleep 1
systemctl --no-pager --lines=5 status emberfrost || true
echo
echo "本机健康检查："
curl -fsS http://127.0.0.1:8787/healthz && echo
echo
echo "完成。接下来："
echo "  1. Cloudflare DNS 把 ${DOMAIN:-<你的域名>} 指到本机公网 IP，打开小云朵（Proxied）"
echo "  2. Cloudflare SSL/TLS 设为 Full (strict)，并关掉 Rocket Loader（会破坏 ES module）"
echo "  3. 甲骨文控制台 → 实例 → 子网安全列表，放行 0.0.0.0/0 的 80 与 443（这是和 iptables 并列的第二道门）"
echo "  4. 浏览器打开 https://${DOMAIN:-<你的域名>}/ 试玩"
echo
echo "更新版本：rsync 新的 dist/ 过去后 systemctl restart emberfrost"
