# Picam

An offline security camera on one Raspberry Pi. High school project, revisited.

[User guide](GUIDE.md)

No internet, no app, no cloud. The Pi makes its own Wi-Fi, and you use it from a web page on your phone.

![The page: Live, a recording, Library and Monitor](assets/mockup.png)

*Mockup with test pictures.*

## What it does

- Records video when something moves, starting a few seconds before the movement
- Live view, photos and manual recording
- Library by day, week and month, with favourites and trash
- Saves one or many recordings to the phone
- Night mode: slows from 30 to 10 fps in steps to catch more light
- Writes date, time, resolution, fps, movement and night mode into the picture
- Shows temperature, storage and power over time
- Deletes the oldest recordings when the card is nearly full
- Made to be switched off by pulling the plug

## Then and now

The original was built in 2020 and last used in 2024. The facts about it come from its code, its SD card and its 1,900 recordings.

### Performance

| | High school | Now |
|---|---|---|
| Finding movement | Python started the camera twice, took two small photos and compared them, for every single check | Reads a small picture that the running camera already makes |
| Checks | At best about two a second | Six a second |
| Start of a clip | After the movement was seen | 5 seconds before it |
| Between two clips | Blind for at least 2 seconds | Never blind |
| Length of a clip | Always 12 seconds | Until it has been still for 10 seconds |
| Video | 1296×730, 49 fps | 1640×1232, 30 fps |
| System | Raspbian with a full desktop: 1966 packages, 5.7 GB | DietPi without a desktop: 438 packages, 1.2 GB |
| Program | Python scripts | One 3 MB Rust program |
| Full card | Handled by hand. In the end 35 MB of 32 GB was free | Deletes the oldest by itself |
| After a crash | Stopped until the next restart | Starts again by itself, clip repaired |

Measured on the Pi now, always filming at 30 fps: about 12 % of the processor, and at most 40 MB of memory for the recorder and the camera program. The whole system uses about 130 MB. The original was never measured.

### Security

| | High school | Now |
|---|---|---|
| Network | Needed the internet, to send email | Its own Wi-Fi with WPA2, no internet |
| Firewall | None | On the Wi-Fi only the page is open. SSH there opens for three hours at a time |
| Remote access | SSH with a password, and VNC | SSH with a key. Password login is turned off in one of the steps under Install |
| Rights | Everything ran as root | The recorder and the page have their own users without root |
| Passwords | Email login in plain text in a script | Page login stored as an Argon2 hash, guessing is slowed down |
| Watching | No page | Page with login and https |

What the original had and this one does not: email alerts, and more fps.

## Hardware

| Part | Model |
|---|---|
| Computer | Raspberry Pi 3 Model B Rev 1.2, 1 GB RAM |
| Camera | Raspberry Pi Camera Module v2 (Sony IMX219, 8 MP) |
| Storage | SanDisk 32 GB microSD |
| Phone | iPhone |

Video is 1640×1232 at 30 fps by default.

## How it is built

- **Rust:** one program, run as separate services, so a web problem cannot stop a recording
- **C++:** a small `rpicam-apps` add-on that writes the text into the picture
- **Plain JavaScript and CSS:** the page, built into the program
- **DietPi** (Debian 13, 64-bit) with `rpicam-apps`, `hostapd`, `dnsmasq` and `nftables`

| Folder | Content |
|---|---|
| `src/` | Recorder, web server, Wi-Fi |
| `ui/` | The page |
| `camera/` | Text in the picture |
| `deploy/` | Services and installer |
| `tests/` | Tests with a fake and a real camera |

## Install

Everything is compiled on a PC with Debian 13, never on the Pi.

**On the Pi**

1. Install 64-bit DietPi and set up SSH with a key.
2. `apt install rpicam-apps-lite ffmpeg hostapd dnsmasq-base nftables iw`
3. In `/boot/firmware/config.txt`: set `gpu_mem_1024=128` and `camera_auto_detect=1`, and remove `dtoverlay=disable-wifi`.
4. DietPi blocks the camera, video and Wi-Fi drivers: move `dietpi-disable_rpi_camera.conf`, `dietpi-disable_rpi_codec.conf` and `dietpi-disable_wifi.conf` out of `/etc/modprobe.d`, then restart.

**On the PC**

1. `apt install build-essential curl ffmpeg`, then install Rust with the target `aarch64-unknown-linux-musl`, and [Zig](https://ziglang.org), which is used as the C compiler for the Pi.
2. Run `camera/get-tools.sh` once.
3. Run `deploy/install.sh root@<address of the Pi>`. It ends with an error if the Pi has no Wi-Fi yet.

The version before is kept. To go back, on the Pi: `cp /usr/local/bin/picam.previous /usr/local/bin/picam.new && mv /usr/local/bin/picam.new /usr/local/bin/picam`, the same with `/usr/local/lib/picam-text.previous` to `/usr/local/lib/picam/picam-text.so`, then restart the Pi.

The installer also limits the processor to 900 MHz (less heat), turns on the hardware watchdog and turns off DietPi's update checks.

The text in the picture is made for `rpicam-apps` 1.15.0 and `libcamera` 0.8.0. With other versions the camera works, but without the text.

**On the Pi, once**

Choose a name and a password for the page. This line asks for the password without showing it. It is also the way to a new password when the old one is forgotten:

```sh
read -rsp 'Password: ' P; printf '%s\n' "$P" | runuser -u picam-web -- env PICAM_AUTH=/var/lib/picam-web/auth.json picam set-login yourname; unset P
```

Then restart the page and look up the name and password of the Wi-Fi:

```sh
systemctl restart picam-web
cat /var/lib/picam-net/wifi.json
```

Join the Wi-Fi and open `http://10.42.0.1`.

Turn off SSH login with a password. The installer does not do this. First check that the key works: `ssh -o PasswordAuthentication=no root@<address of the Pi>` must log you in. Then, with DietPi's own SSH server Dropbear, add `-s` to `DROPBEAR_EXTRA_ARGS` in `/etc/default/dropbear`, run `systemctl restart dropbear`, and try the key in a second window before you close the first. If you lose the key after this, you need a screen and a keyboard.

The Wi-Fi country (`SE`) is set in `src/network.rs`, the time zone (`Europe/Stockholm`) in `src/recorder.rs`.

## Test

```sh
cargo test
camera/build.sh test
cargo build
node tests/e2e.mjs
node tests/web.mjs
node tests/faults.mjs
npm install && npx playwright install --with-deps chromium
node tests/ui-live.mjs shots
```

The tests need Node.js 20.15 or newer (`apt install nodejs npm`) and 2 GB of free space in the temporary folder. Those named `pi` use a real camera. They read `secrets/login.txt`: three lines, `Page: http://...`, `Name: ...` and `Password: ...`.

## Licence

[MIT](LICENSE). The fonts Host Grotesk and Atkinson Hyperlegible Mono, and `camera/letters.bin` made from the second, are under the licences in `ui/fonts/`.
