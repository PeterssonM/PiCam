#!/bin/bash
set -euo pipefail; D=$HOME/.local/share/picam-tools/pi-cpp; mkdir -p "$D/deb" "$D/new"; cd "$D/deb"
apt-get download {g++,gcc,cpp}-14-aarch64-linux-gnu gcc-14-aarch64-linux-gnu-base binutils-aarch64-linux-gnu {libc6-dev,linux-libc-dev,libstdc++-14-dev,libgcc-14-dev,libc6,libstdc++6,libgcc-s1}-arm64-cross libboost1.83-dev
P=https://archive.raspberrypi.com/debian/pool/main; curl -fsS -O "$P/libc/libcamera/libcamera-dev_0.8.0%2brpt20261104-1_arm64.deb" -O "$P/r/rpicam-apps/librpicam-app-dev_1.15.0-1_arm64.deb"
sha512sum -c - <<SUMS
c224cefd9ea7f2521f5fd8256d128e58b1aa500546ae91c40c796cfef976e6c608a87d7b41985da92c4598880a4f16f26697f6ae3cf8428f15dc172b31d0704e  libcamera-dev_0.8.0%2brpt20261104-1_arm64.deb
d5f5488beacfacb72a5def872796195f4cb122aaa9a2d7fef7ecf4504537186601e0ea82ff0580493cb5e93d556c049eeff2cee8009b661f574dccaf2a5349d8  librpicam-app-dev_1.15.0-1_arm64.deb
SUMS
for x in *.deb; do dpkg-deb -x "$x" ../new; done; mv ../new ../root
