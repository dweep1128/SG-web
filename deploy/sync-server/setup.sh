#!/usr/bin/env bash
# Sets up the small fixed-IP server that syncs BUSY company 001 to the website. Ubuntu 24.04. Safe to run again.
#   curl -fsSL https://raw.githubusercontent.com/dweep1128/SG-web/main/deploy/sync-server/setup.sh | sudo bash
# Afterwards: sudo skt-sync keys | test | switch | sync | status | update   (HANDOVER.md §8)
set -euo pipefail

NODE_MAJOR=24
REPO=https://github.com/dweep1128/SG-web.git
BASE=/opt/skt
APP=$BASE/app
RUN_USER=sktsync

[ "$(id -u)" = 0 ] || { echo "Run this with sudo."; exit 1; }
say() { printf '\n==> %s\n' "$*"; }

say "Installing git"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq git curl ca-certificates xz-utils >/dev/null

if ! node --version 2>/dev/null | grep -q "^v$NODE_MAJOR\."; then
  say "Installing Node.js $NODE_MAJOR"
  case "$(uname -m)" in x86_64) arch=x64 ;; aarch64) arch=arm64 ;; *) echo "Unsupported CPU $(uname -m)"; exit 1 ;; esac
  tmp=$(mktemp -d)
  curl -fsSL "https://nodejs.org/dist/latest-v$NODE_MAJOR.x/SHASUMS256.txt" -o "$tmp/sums"
  file=$(grep -o "node-v[0-9.]*-linux-$arch\.tar\.xz" "$tmp/sums" | head -1)
  curl -fsSL "https://nodejs.org/dist/latest-v$NODE_MAJOR.x/$file" -o "$tmp/$file"
  (cd "$tmp" && grep " $file\$" sums | sha256sum -c --quiet -)
  tar -xJf "$tmp/$file" -C /usr/local --strip-components=1 --exclude='*/CHANGELOG.md' --exclude='*/README.md' --exclude='*/LICENSE'
  rm -rf "$tmp"
fi

say "Getting the sync program"
id "$RUN_USER" >/dev/null 2>&1 || useradd --system --home-dir "$BASE" --shell /usr/sbin/nologin "$RUN_USER"
mkdir -p "$BASE/data"
if [ -d "$APP/.git" ]; then git -C "$APP" pull -q --ff-only; else git clone -q --depth 1 "$REPO" "$APP"; fi
# Only the one library the sync needs, next to the app folder: the whole website doesn't fit on the smallest server.
version=$(node -p "require('$APP/package.json').dependencies['@supabase/supabase-js']")
cd "$BASE"
[ -f package.json ] || echo '{ "private": true }' > package.json
npm install --silent --no-audit --no-fund --save-exact "@supabase/supabase-js@$version"
touch "$APP/.env"
chown "$RUN_USER:$RUN_USER" "$BASE/data" "$APP/.env"
chmod 600 "$APP/.env"

say "Setting up the sync service"
cat > /usr/local/bin/skt-sync <<'CMD'
#!/usr/bin/env bash
# BUSY 001 -> website. sudo skt-sync keys | test | switch | sync | status | update
set -euo pipefail
APP=/opt/skt/app
[ "$(id -u)" = 0 ] || { echo "Run it with sudo: sudo skt-sync ${1:-}"; exit 1; }
# IPv4 only: the fixed address that BUSY allows is an IPv4 one.
run() { cd "$APP" && runuser -u sktsync -- env SYNC_DATA_DIR=/opt/skt/data node --dns-result-order=ipv4first --no-network-family-autoselection scripts/busy-care/sync.mjs "$1"; }
case "${1:-}" in
  keys)
    umask 077
    tmp=$(mktemp)
    echo "Paste each value and press Enter. Nothing is shown while you paste."
    for name in BUSYCARE_KEY_ID BUSYCARE_SECRET SUPABASE_URL SUPABASE_SERVICE_ROLE_KEY; do
      read -rsp "$name: " value </dev/tty
      value=$(printf %s "$value" | tr -d '[:space:]"')
      [ -n "$value" ] || { echo; echo "Empty. Nothing was changed."; rm -f "$tmp"; exit 1; }
      echo "ok (${#value} characters)"
      printf '%s=%s\n' "$name" "$value" >> "$tmp"
    done
    install -o sktsync -g sktsync -m 600 "$tmp" "$APP/.env"
    rm -f "$tmp"
    systemctl restart skt-sync.service
    echo "Saved. The sync is running: sudo skt-sync status" ;;
  test | switch | sync | watch) run "$1" ;;
  status) systemctl is-active skt-sync.service || true; journalctl -u skt-sync.service -n 40 --no-pager ;;
  update) git -C "$APP" pull --ff-only; systemctl restart skt-sync.service ;;
  *) echo "Use: sudo skt-sync keys | test | switch | sync | status | update"; exit 1 ;;
esac
CMD
chmod 755 /usr/local/bin/skt-sync

cat > /etc/systemd/system/skt-sync.service <<'UNIT'
[Unit]
Description=BUSY 001 to website sync (checks every minute)
Wants=network-online.target
After=network-online.target
StartLimitIntervalSec=0

[Service]
ExecStart=/usr/local/bin/skt-sync watch
Restart=always
RestartSec=60

[Install]
WantedBy=multi-user.target
UNIT
systemctl disable --now skt-sync.timer >/dev/null 2>&1 || true # earlier versions ran on a timer
rm -f /etc/systemd/system/skt-sync.timer
systemctl daemon-reload
systemctl enable skt-sync.service >/dev/null 2>&1
if [ -s "$APP/.env" ]; then systemctl restart skt-sync.service; fi # without keys it starts after "skt-sync keys"

say "Done"
echo "This server's address, to be allowed by Bharat Busy Care:"
curl -4 -fsS https://checkip.amazonaws.com || echo "(could not read it: use the static IP shown in Lightsail)"
echo "It must be the same as the static IP in Lightsail. Next: sudo skt-sync keys"
