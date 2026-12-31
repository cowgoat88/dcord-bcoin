#!/bin/bash
# Runs on the server as root: installs or updates Dune Bastion from the folder this file is in.
# Usage: setup.sh DOMAIN BUCKET    (BUCKET may be "-": no backup)
set -euo pipefail
DOMAIN=$1 BUCKET=$2
SRC=$(cd "$(dirname "$0")/.." && pwd)
NODE=22.24.0 CADDY=2.11.9
case $(uname -m) in
  aarch64) NARCH=arm64 CARCH=arm64
    NSUM=2c80687029b236cb3db838be270e061391b6cee0bf32ac9aa303a3f15c405152
    CSUM=9e5e76d7888542924de2c25353ae87c5f77e2a22c5b1198633cae13688922282e05383d142599205c88d8d80eee5e967d291214d7abce4835329a191b20dd6e0 ;;
  x86_64) NARCH=x64 CARCH=amd64
    NSUM=d97f6cf3dcda8aac8401ffc168b0e6b6debb387a10816752e40e4bc88de33fa2
    CSUM=0e85544340290a16ce4bfb76fe7d65e9de1bf3a6e67f5ccfff30b30d27ea4c73e078077b7bf3e58ae60b6b12e44327705287059c775bca5782e8ee85ea7edd75 ;;
  *) echo "Unknown processor" >&2; exit 1 ;;
esac
BASE=/opt/dune DATA=/var/lib/dune
WORK=$(mktemp -d); trap 'rm -rf "$WORK"' EXIT
fetch() { curl -fsSL --retry 8 --retry-delay 3 --retry-all-errors -o "$2" "$1"; }

for tool in tar xz; do command -v $tool >/dev/null || dnf -q -y install $tool; done
id dune >/dev/null 2>&1 || useradd --system --home-dir $DATA --shell /sbin/nologin dune
install -d -m 755 $BASE; install -d -o dune -g dune -m 750 $DATA /var/lib/caddy

if [ "$(cat $BASE/node/version 2>/dev/null)" != $NODE ]; then
  fetch https://nodejs.org/dist/v$NODE/node-v$NODE-linux-$NARCH.tar.xz "$WORK/node.txz"
  echo "$NSUM  $WORK/node.txz" | sha256sum -c --quiet
  rm -rf $BASE/node; mkdir $BASE/node; tar -xJf "$WORK/node.txz" -C $BASE/node --strip-components=1 --no-same-owner; echo $NODE > $BASE/node/version
fi
if [ "$(cat $BASE/caddy.version 2>/dev/null)" != $CADDY ]; then
  fetch https://github.com/caddyserver/caddy/releases/download/v$CADDY/caddy_${CADDY}_linux_$CARCH.tar.gz "$WORK/caddy.tgz"
  echo "$CSUM  $WORK/caddy.tgz" | sha512sum -c --quiet
  tar -xzf "$WORK/caddy.tgz" -C "$WORK" caddy; install -m 755 "$WORK/caddy" $BASE/caddy.new; mv -f $BASE/caddy.new $BASE/caddy; echo $CADDY > $BASE/caddy.version
fi

# The new version is made ready beside the old one, then swapped in.
rm -rf $BASE/app.new; mkdir -p $BASE/app.new
cp -R "$SRC/index.html" "$SRC/js" "$SRC/server" "$SRC/deploy" $BASE/app.new/
rm -rf $BASE/app.new/server/node_modules $BASE/app.new/server/data
(cd $BASE/app.new/server && PATH=$BASE/node/bin:$PATH npm_config_update_notifier=false npm ci --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error)
chmod -R a+rX $BASE/app.new
rm -rf $BASE/app.old; if [ -d $BASE/app ]; then mv $BASE/app $BASE/app.old; fi; mv $BASE/app.new $BASE/app

cat > $BASE/Caddyfile <<CONF
$DOMAIN {
	encode gzip
	reverse_proxy 127.0.0.1:8080
}
CONF

cat > /etc/systemd/system/dune.service <<CONF
[Unit]
Description=Dune Bastion game server
After=network.target
[Service]
User=dune
Environment=HOST=127.0.0.1 PORT=8080 DATA=$DATA NODE_ENV=production
ExecStart=$BASE/node/bin/node $BASE/app/server/server.js
Restart=always
RestartSec=2
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
ReadWritePaths=$DATA
[Install]
WantedBy=multi-user.target
CONF

cat > /etc/systemd/system/caddy.service <<CONF
[Unit]
Description=HTTPS for Dune Bastion
After=network.target
[Service]
User=dune
Environment=XDG_DATA_HOME=/var/lib/caddy XDG_CONFIG_HOME=/var/lib/caddy
ExecStart=$BASE/caddy run --config $BASE/Caddyfile --adapter caddyfile
Restart=always
RestartSec=5
AmbientCapabilities=CAP_NET_BIND_SERVICE
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
ReadWritePaths=/var/lib/caddy
[Install]
WantedBy=multi-user.target
CONF

if [ "$BUCKET" != - ]; then
  # Results are copied to S3 every five minutes, and fetched once if this server is new.
  if [ ! -e $DATA/matches.jsonl ]; then
    if aws s3 ls "s3://$BUCKET/results/matches.jsonl" >/dev/null 2>&1; then aws s3 cp --only-show-errors "s3://$BUCKET/results/matches.jsonl" $DATA/matches.jsonl; chown dune:dune $DATA/matches.jsonl; fi
  fi
  cat > /etc/systemd/system/dune-backup.service <<CONF
[Unit]
Description=Copy Dune Bastion results to S3
ConditionPathExists=$DATA/matches.jsonl
[Service]
Type=oneshot
ExecStart=/usr/bin/aws s3 sync --only-show-errors $DATA s3://$BUCKET/results --exclude "*" --include matches.jsonl
CONF
  cat > /etc/systemd/system/dune-backup.timer <<CONF
[Unit]
Description=Copy Dune Bastion results to S3 every five minutes
[Timer]
OnBootSec=5min
OnUnitActiveSec=5min
[Install]
WantedBy=timers.target
CONF
fi

systemctl daemon-reload
systemctl enable --quiet dune caddy
systemctl restart dune
systemctl restart caddy
if [ "$BUCKET" != - ]; then systemctl enable --quiet --now dune-backup.timer; fi
for _ in $(seq 30); do if curl -fsS http://127.0.0.1:8080/health; then echo; echo "Dune Bastion is running"; exit 0; fi; sleep 1; done
journalctl -u dune -n 30 --no-pager >&2; exit 1
