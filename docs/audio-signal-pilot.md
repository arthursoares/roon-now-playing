# Experimental audio meters

Add stereo VU meters or a 24-band spectrum to a Now Playing display. The helper runs on the Linux device connected to the USB DAC. It reads the PCM already going to the DAC and sends only derived measurements and DAC format information to the Now Playing server. Roon keeps its existing playback path.

## What you need

- A Linux playback device with USB monitoring (`usbmon`) and a USB DAC receiving stereo `S32_LE` PCM. Live pilot testing covered a DietPi Raspberry Pi with a Topping D10s at 44.1 and 192 kHz. Native DSD is outside the pilot.
- A Now Playing server and helper built from the same revision. The helper uses the system `libcurl.so.4` runtime. The bundle targets AArch64 Linux with glibc.
- A server address the playback device can reach. Enter the HTTP or HTTPS origin in `AUDIO_SIGNAL_SERVER`, or pass it as `--server` when running the helper directly. With Docker, use the host's LAN address and the port reachable from the playback device.

## Enable the receiver

Set `AUDIO_SIGNAL_ENABLED=true` on a server build that supports helper registration. With Docker Compose, add the variable to the existing service environment and recreate the container.

```yaml
services:
  roon-now-playing:
    environment:
      - AUDIO_SIGNAL_ENABLED=true
```

Use `docker compose up -d` to apply the environment change. Keep the existing `/app/config` and `/app/cache` mounts so the server keeps its Roon authorization, helper pairings, and artwork cache. [Choose a server image](../README.md#choosing-an-image-tag)

With `network_mode: host` on Linux, remove `ports` and connect to the Docker host's `PORT`. A server with `PORT=3999` is reachable at `http://docker-host:3999`. In bridge mode, a mapping of `18831:3999` makes the server reachable at `http://docker-host:18831`.

To retain an existing helper credential, set the same `AUDIO_SIGNAL_TOKEN` in the server container. It appears as **Existing helper**, with its saved output and controls. `AUDIO_SIGNAL_ROON_OUTPUT_ID` is an optional initial fallback for that helper. `AUDIO_SIGNAL_EXTERNAL_ZONE_ID` is available for that helper when testing with an external playback fixture.

## Pair helpers to Roon areas

1. With Roon connected, open **Admin → Sources → Audio meter helpers** and choose **Add helper**. Give the device a name and select its Roon area, such as **HiFi** or **Office**. If the area contains several outputs, select the output connected to that helper's DAC.
2. Copy the generated token into `AUDIO_SIGNAL_TOKEN` on that helper's playback device. Admin shows the token after registration. Use a separate registration for each playback device.

Pairings are saved in `DATA_DIR`. The selection uses the Roon output's stable ID, so Now Playing can resolve the area containing that DAC when Roon regroups outputs. If the list is empty, confirm that Now Playing is connected and authorized in Roon, then refresh it.

## Find the server

If you already know the server's HTTP or HTTPS origin, use it directly. For local discovery of an HTTP receiver, Now Playing can advertise `_roon-nowplay._tcp.local` using DNS-SD over mDNS. The server and playback device need to share a network link that carries multicast. [DNS-SD specification](https://www.rfc-editor.org/rfc/rfc6763.html) · [Multicast DNS specification](https://www.rfc-editor.org/rfc/rfc6762.html)

Set `AUDIO_SIGNAL_MDNS=true` alongside `AUDIO_SIGNAL_ENABLED=true` when running Now Playing directly on a LAN-facing host. On Linux, this uses `avahi-publish-service` from `avahi-utils` and a running Avahi daemon. On macOS, it uses the built-in `dns-sd` command. It advertises the server's HTTP listening port. Set `AUDIO_SIGNAL_MDNS_PORT` if a different port on that host is reachable from the playback device.

For a Docker deployment, leave the container's `AUDIO_SIGNAL_MDNS` setting at its default and publish from the Docker host's responder. Use the published host port in bridge mode or the listening `PORT` in host mode. For a foreground test with port `3999`, use the command for your host.

```sh
# Linux with Avahi
avahi-publish-service --domain=local 'Roon Now Playing' _roon-nowplay._tcp 3999 v=1 scheme=http

# macOS with Bonjour
dns-sd -R 'Roon Now Playing' _roon-nowplay._tcp local. 3999 v=1 scheme=http
```

On the playback device, use the helper's discovery command with `avahi-browse` from `avahi-utils` and a running Avahi daemon.

```sh
./roon-audio-signal --discover
```

Confirm the listed address belongs to your server before using it as `AUDIO_SIGNAL_SERVER` or `--server`. Discovery lists candidates without contacting their HTTP endpoints. Enter each helper’s token after choosing the server. If multicast is unavailable or the receiver uses HTTPS, enter the origin manually.

## Install the helper

1. Download the `roon-audio-signal-linux-arm64-<commit>` artifact from the [Quality workflow](https://github.com/arthursoares/roon-now-playing/actions/workflows/quality.yml) for your server revision. The container registry serves the Now Playing app. Get the helper archive from the workflow run and check it against the included SHA-256 file. Quality artifacts are retained for 14 days. After expiry, [build the bundle from source](#build-from-source) at the same revision. `BUILD-INFO` records the helper version, app version, and source revision. The archive uses Debian Bookworm's glibc baseline.
2. On the playback device, follow the [bundle installation instructions](../tools/audio-signal/package/README.md) to select the DAC's USB bus and set up its systemd unit. In `/etc/roon-audio-signal.env`, set the reachable server origin, ALSA card ID, and the token issued for that helper.
3. Start the helper and play a stereo PCM track in the paired Roon zone. Use an SSH tunnel or a trusted local network when the endpoint uses plain HTTP.

If you put a proxy in front of the receiver, forward authenticated `POST /api/experimental/audio-signal` and `GET /api/experimental/audio-signal/control` on the same origin. The helper waits for permission from the control endpoint before opening USB capture.

## Choose a display

Select the Roon area as usual on each screen. Every meter-enabled screen in **Office** can use the Office helper, and each **HiFi** screen can use the HiFi helper. When Roon groups outputs into one zone, displays for that group use one live meter source.

Choose VU or Spectrum in Screen Settings or use the layout URL directly. Add them to Layouts for Cycling to include them in the screen's tap cycle.

- `/?layout=vu`
- `/?layout=spectrum`

For compact meters, opt in with `signal=stereo` or `signal=spectrum`.

- `/?layout=detailed&signal=stereo`
- `/?layout=ambient&signal=spectrum`

Stereo mode shows RMS and peak in dBFS. Spectrum mode needs `--spectrum`, which the bundled service enables. Both modes show the DAC's current output format, including the USB sample width when available. A 24-bit track can travel over a 32-bit USB stream. The compact panel disappears after a pause, zone change, or loss of the readings.

## Identify a helper

Each helper card in **Admin → Sources → Audio meter helpers** shows its latest contact, reported machine name, IP address as seen by the server, and last measured DAC format. The address can be the proxy's address when you route helper traffic through a proxy. Older helpers still provide the server-observed address and DAC readings. Updated helpers also report their machine name.

The DAC name, rate, and bit depth come from the last valid measurement, so they can stay visible while the helper is idle. Now Playing keeps these details in memory and refreshes them as each helper checks in.

## Control a helper from Now Playing

Use the controls on that helper’s card in **Admin → Sources → Audio meter helpers**.

- **Pause helper** stops USB capture, level calculation, and FFT. The process keeps checking the server, so **Resume helper** can start capture again when compatible PCM is playing.
- **Disable helper** tells the helper to exit on its next control check, ending server polling as well. Now Playing keeps this setting across restarts. A systemd unit with `Restart=on-failure` stays stopped after the clean exit. If the unit starts at boot, it checks the saved setting and exits again while disabled.

Roon playback continues in either case. To return after disabling, select **Allow helper** in Admin and start it on the playback device. For the systemd installation, run:

```sh
sudo systemctl start roon-audio-signal@1.service
```

Replace `1` with the USB bus selected during bundle installation. The original
pilot used the non-instance `roon-audio-signal.service`; the bundled helper uses
the bus-scoped `roon-audio-signal@BUS.service` unit.

## Disable the helper on the playback device

If you installed the bundled helper for USB bus `1`, run this on the playback device to stop it now and keep it off after a reboot.

```sh
sudo systemctl disable --now roon-audio-signal@1.service
```

The local switch works independently of Now Playing. With the service stopped, USB monitoring, analysis, and server polling all stop. Roon playback continues.

To opt back in, select **Resume helper** or **Allow helper** in Admin if needed, then start the service and enable it at boot.

```sh
sudo systemctl enable --now roon-audio-signal@1.service
```

## When the meters stay idle

| What you see | What to check |
| --- | --- |
| Audio meter helpers is missing in Admin | Check that the image supports helper registration. Set `AUDIO_SIGNAL_ENABLED=true` and recreate the container to apply it. |
| The helper gets HTTP 401 or fails to read control | Check the server origin, the token issued for that helper, and the proxy routes. Use a matching server and helper. |
| The service exits cleanly on startup | Check whether the helper is disabled in Admin. Select **Allow helper** before starting the service again. |
| Roon is playing and meters stay idle | Select the zone that contains the configured Roon output. Confirm the DAC is receiving stereo PCM and that the configured systemd instance can read the DAC's USB monitor. |
| Stereo levels work and spectrum is empty | Enable `--spectrum` on the helper. |

Use `systemctl status roon-audio-signal@1.service` and `journalctl -u roon-audio-signal@1.service -n 50` on the playback device to inspect the helper. Replace `1` with the selected USB bus.

## Build from source

Use Rust 1.85 or newer to build for the playback device's Linux architecture. To reproduce the bundle on an ARM64 Debian Bookworm build host, run the following from the repository root.

```sh
cargo test --locked --manifest-path tools/audio-signal/Cargo.toml
cargo build --release --locked --manifest-path tools/audio-signal/Cargo.toml
app_version=$(sed -n 's/.*"version": "\([^"]*\)".*/\1/p' package.json | head -n 1)
SOURCE_DATE_EPOCH=$(git show -s --format=%ct HEAD) \
  tools/audio-signal/package-linux-arm64.sh \
  tools/audio-signal/target/release/roon-audio-signal \
  dist/audio-signal \
  "$app_version" \
  "$(git rev-parse HEAD)"
```

For a foreground test, use `cat /proc/asound/cards` to find the ALSA card ID in brackets. On the playback device, run the built binary while a stereo PCM track is playing. Replace the sample card and server address with your own.

```bash
sudo modprobe usbmon
read -r -s AUDIO_SIGNAL_TOKEN
export AUDIO_SIGNAL_TOKEN
sudo --preserve-env=AUDIO_SIGNAL_TOKEN ./roon-audio-signal \
  --card D10s --server https://now-playing.example --spectrum --duration 60
```

Omit `--duration` to run until Ctrl-C.
