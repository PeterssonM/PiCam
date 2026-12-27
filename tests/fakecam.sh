#!/bin/bash
prev=; out=; still=
for a in "$@"; do
  [ "$prev" = -o ] && out=$a; [ "$prev" = -q ] && still=1
  [ "$prev" = --post-process-libs ] && libs=$a; prev=$a
done
[ -e "$PICAM_RUN/broken" ] && { echo "ERROR: *** no cameras available ***" >&2; exit 255; }
[ -n "$FAKE_BAD_PRESET" ] && [[ " $* " == *" --width $FAKE_BAD_PRESET "* ]] && { echo "ERROR: *** mode failed ***" >&2; exit 255; }
echo "${still:+still }${libs:-no text}${TZ:+ }$TZ" >> "$PICAM_RUN/text.log"
[ -n "$libs" ] && [ -e "$PICAM_RUN/bad-text" ] && { echo "ERROR: *** symbol lookup error ***" >&2; exit 127; }
if [ -n "$still" ]; then sleep 1; cp "$FAKE_DIR/still.jpg" "$out"; exit; fi
exec node "$(dirname "$0")/fakecam.mjs"
