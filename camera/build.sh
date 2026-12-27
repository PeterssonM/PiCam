#!/bin/bash
set -euo pipefail; cd "$(dirname "$0")"; mkdir -p ../target
if [ "${1:-}" = test ]; then g++ -std=c++20 -O1 -g -Wall -Wextra -fsanitize=address,undefined test.cpp letters.S -o ../target/text-test; exec ../target/text-test "${@:2}"; fi
R=${PICAM_CPP:-$HOME/.local/share/picam-tools/pi-cpp/root}; [ -d "$R" ] || ./get-tools.sh
PATH=$R/usr/bin:$PATH LD_LIBRARY_PATH=$R/usr/lib/x86_64-linux-gnu aarch64-linux-gnu-g++-14 -std=c++20 -O3 -mcpu=cortex-a53 -Wall -Wno-psabi -faligned-new -D_FILE_OFFSET_BITS=64 -fPIC -shared \
  --sysroot="$R" -isystem "$R/usr/include/libcamera" -isystem "$R/usr/include/rpicam-apps" -idirafter "$R/usr/aarch64-linux-gnu/include" -idirafter "$R/usr/include" \
  -Wl,--build-id=none -s -o ../target/picam-text.so text.cpp letters.S
