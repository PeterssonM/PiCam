#!/bin/sh
D=${PICAM_HEALTH_DIR:-/var/lib/picam-health}; F=$D/health.csv; mkdir -p $D
[ -s $F ] && [ "$(stat -c %s $F)" -gt 2000000 ] && sync $F && mv $F $F.old
[ -s $F ] || echo "time,boot,up_s,temp,throttled,free_mb,recorder_kb,camera_kb,recorder_restarts,web_restarts,wifi_restarts,clips,disk_free_mb,failed_units" > $F
[ -n "$(tail -c 1 $F)" ] && echo >> $F
r() { systemctl show "$1" -p NRestarts --value; }
m() { ps -o rss= -C "$1" | sort -n | tail -1 | tr -d ' '; }
U=$(systemctl --failed --no-legend --plain | awk '{printf "%s ", $1}'); O=${PICAM_HEALTH_RUN:-/run}/picam-health.failed
if [ "$U" != "$(cat $O 2>/dev/null)" ]; then
  echo "$U" > $O; E=$D/errors.log
  [ -s $E ] && [ "$(stat -c %s $E)" -gt 300000 ] && mv $E $E.old
  { echo "== $(date -u +%FT%TZ), up $(cut -d. -f1 /proc/uptime) s, failed: ${U:-none}"; for u in $U; do journalctl -b -u "$u" -n 15 --no-pager -o short-iso; done; } >> $E 2>&1
fi
echo "$(date -u +%FT%TZ),$(cut -c1-8 /proc/sys/kernel/random/boot_id),$(cut -d. -f1 /proc/uptime),$(vcgencmd measure_temp | tr -dc '0-9.'),$(vcgencmd get_throttled | cut -d= -f2),$(awk '/MemAvailable/{print int($2/1024)}' /proc/meminfo),$(m picam),$(m rpicam-vid),$(r picam-recorder),$(r picam-web),$(r picam-wifi),$(ls /var/lib/picam/media | grep -c mp4),$(df -m --output=avail /var/lib/picam | tail -1 | tr -d ' '),$(systemctl --failed --no-legend | wc -l)" >> $F
