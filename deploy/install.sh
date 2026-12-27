#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."; H=$1; O="-o BatchMode=yes -o ConnectTimeout=8"
WIFI=$(cat src/network.rs deploy/picam-wifi.service deploy/picam-dhcp.service | sha256sum | cut -c1-64)
camera/build.sh
export CC_aarch64_unknown_linux_musl="${CC_aarch64_unknown_linux_musl:-$PWD/deploy/pi-cc}" AR_aarch64_unknown_linux_musl="${AR_aarch64_unknown_linux_musl:-$PWD/deploy/pi-ar}"
cargo build --release --target aarch64-unknown-linux-musl
tar -cf - -C target/aarch64-unknown-linux-musl/release picam -C "$PWD/target" picam-text.so -C "$PWD/deploy" picam-recorder.service picam-web.service picam-helper.service picam-wifi.service picam-dhcp.service picam-calm.service picam-health.service picam-health.timer picam-health.sh dietpi-preboot-calm.conf watchdog.conf | ssh $O "$H" "WIFI=$WIFI"'
set -e
D=$(mktemp -d); tar -xf - -C "$D"; cd "$D"
getent group picam >/dev/null || groupadd --system picam
id picam >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin -g picam -G video picam
id picam-web >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin -g picam picam-web
put() {
  if [ -e "$2" ] && ! cmp -s "$1" "$2"; then cp -p "$2" "$3.new"; mv "$3.new" "$3"; fi
  install -m "$4" "$1" "$2.new"; sync; mv "$2.new" "$2"
}
mkdir -p /usr/local/lib/picam
put picam /usr/local/bin/picam /usr/local/bin/picam.previous 755
put picam-text.so /usr/local/lib/picam/picam-text.so /usr/local/lib/picam-text.previous 644
ln -sfn /usr/lib/aarch64-linux-gnu/rpicam-apps-postproc/core-postproc.so /usr/local/lib/picam/core-postproc.so
install -m 644 picam-*.service picam-health.timer /etc/systemd/system/
install -m 755 picam-health.sh /usr/local/bin/picam-health
install -D -m 644 dietpi-preboot-calm.conf /etc/systemd/system/dietpi-preboot.service.d/picam-calm.conf
install -D -m 644 watchdog.conf /etc/systemd/system.conf.d/picam-watchdog.conf
cd /; rm -r "$D"; systemctl daemon-reload
systemctl enable -q picam-recorder picam-web picam-helper picam-calm
systemctl enable -q --now picam-health.timer; systemctl start picam-calm
systemctl restart picam-helper picam-recorder picam-web
systemctl disable -q --now dietpi-motd.timer dietpi-motd.service 2>/dev/null || true
sed -i "s/^CONFIG_CHECK_DIETPI_UPDATES=1/CONFIG_CHECK_DIETPI_UPDATES=0/; s/^CONFIG_CHECK_APT_UPDATES=[12]/CONFIG_CHECK_APT_UPDATES=0/" /boot/dietpi.txt
if [ -e /sys/class/net/wlan0 ] && { [ "$(cat /root/picam-wifi.sum 2>/dev/null)" != "$WIFI" ] || ! systemctl is-active -q picam-wifi; }; then
  systemctl enable -q picam-wifi; systemctl restart picam-wifi; echo "$WIFI" > /root/picam-wifi.sum
fi; sync
systemctl --no-pager --no-legend list-units "picam-*"
if [ ! -e /sys/class/net/wlan0 ]; then
  echo "The Wi-Fi is NOT set up: this Pi has no wlan0. Look at the Wi-Fi steps under Install in README.md, restart the Pi and run this again. The rest is installed." >&2; exit 1
fi'
