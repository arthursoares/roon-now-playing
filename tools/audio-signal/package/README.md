# Roon Now Playing audio signal helper

This bundle contains the Linux ARM64 helper built for the matching Roon Now
Playing source revision recorded in `BUILD-INFO`. It reads USB audio packets
from one explicitly selected `usbmon` bus and sends derived meter data to the
configured server. It does not contain a token or host-specific configuration.

The binary requires AArch64 Linux with glibc and the system `libcurl.so.4`.

## Install on the playback device

Find the ALSA card ID and USB bus before installing. The commands below use
USB bus `1` as an example.

```sh
cat /proc/asound/cards
readlink -f /sys/class/sound/card1/device
```

Install the files and create the unprivileged service account.

```sh
sudo install -m 0755 roon-audio-signal /usr/local/bin/roon-audio-signal
sudo groupadd --system roon-audio-signal 2>/dev/null || true
sudo useradd --system --gid roon-audio-signal --no-create-home \
  --home-dir /nonexistent --shell /usr/sbin/nologin roon-audio-signal 2>/dev/null || true
sudo install -m 0644 roon-audio-signal@.service /etc/systemd/system/roon-audio-signal@.service
sudo install -m 0644 70-roon-audio-signal.rules /etc/udev/rules.d/70-roon-audio-signal.rules
sudo sed -i 's/usbmonBUS/usbmon1/' /etc/udev/rules.d/70-roon-audio-signal.rules
sudo install -m 0644 usbmon.conf /etc/modules-load.d/roon-audio-signal.conf
if ! sudo test -e /etc/roon-audio-signal.env; then
  sudo install -m 0600 collector.env.example /etc/roon-audio-signal.env
fi
```

Edit `/etc/roon-audio-signal.env` as root. Set the server URL, ALSA card ID,
and the same random token configured as `AUDIO_SIGNAL_TOKEN` on Roon Now
Playing. Keep the file owned by root with mode `0600`.

If the server advertises its HTTP receiver on the local network, run
`./roon-audio-signal --discover` with `avahi-browse` and a running Avahi daemon
to list candidates. Confirm the address belongs to your server before saving it
in `AUDIO_SIGNAL_SERVER`. You can also enter the server origin directly.

Load `usbmon`, apply the device permission rule, and enable the instance for
the selected USB bus. When the DAC is on another bus, replace `usbmon1` in the
earlier `sed` command and replace `@1` in the service commands below.

```sh
sudo modprobe usbmon
sudo udevadm control --reload-rules
sudo udevadm trigger --subsystem-match=usbmon --action=add
sudo systemctl daemon-reload
sudo systemctl enable --now roon-audio-signal@1.service
```

The unit's `DeviceAllow` grants the helper access only to `/dev/usbmon1` for
that instance, and the installed udev rule grants the service account access
only to the same bus. Verify the unit and recent messages with:

```sh
systemctl status roon-audio-signal@1.service
journalctl -u roon-audio-signal@1.service -n 50 --no-pager
```

Use the updated server and helper together. The server controls Running,
Paused, and Disabled modes. A Disabled helper exits cleanly and remains
stopped because the unit restarts only after failures. Select Allow helper in
Now Playing before starting the service again.

If an earlier pilot installed the non-instance `roon-audio-signal.service`,
disable that unit before enabling `roon-audio-signal@1.service`:

```sh
sudo systemctl disable --now roon-audio-signal.service
```

## Uninstall

Stop and remove the selected bus instance and installed program files:

```sh
sudo systemctl disable --now roon-audio-signal@1.service
sudo rm /usr/local/bin/roon-audio-signal
sudo rm /etc/systemd/system/roon-audio-signal@.service
sudo rm /etc/udev/rules.d/70-roon-audio-signal.rules
sudo rm /etc/modules-load.d/roon-audio-signal.conf
sudo systemctl daemon-reload
sudo udevadm control --reload-rules
```

These commands preserve `/etc/roon-audio-signal.env`, including its token, so
a later reinstall can reuse it. Remove that file separately when the helper
will not be reinstalled. The locked service account can also remain safely;
remove it with `userdel` and `groupdel` only after confirming that no other
helper instance uses it.

## Verify the download

GitHub Actions publishes the archive and a sibling `.sha256` file. From the
directory containing both files, run:

```sh
sha256sum --check roon-audio-signal-*-linux-arm64.tar.gz.sha256
```
