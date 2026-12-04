#!/bin/sh
set -eu

if [ "$#" -ne 4 ]; then
  echo "usage: $0 <binary> <output-directory> <app-version> <source-revision>" >&2
  exit 2
fi

binary=$1
output_directory=$2
app_version=$3
source_revision=$4
helper_version=$(sed -n 's/^version = "\([^"]*\)"/\1/p' tools/audio-signal/Cargo.toml | head -n 1)

case "$(uname -m)" in
  aarch64|arm64) ;;
  *) echo "package-linux-arm64.sh must run on an ARM64 host" >&2; exit 1 ;;
esac

test -n "$helper_version"
test -x "$binary"
if ! readelf -h "$binary" | grep -Eq 'Machine:[[:space:]]+AArch64'; then
  echo "helper binary is not an ARM64 ELF executable" >&2
  exit 1
fi

bundle_name="roon-audio-signal-${helper_version}-linux-arm64"
archive="$output_directory/$bundle_name.tar.gz"

mkdir -p "$output_directory"
staging_parent=$(mktemp -d "$output_directory/.audio-signal-package.XXXXXXXX")
trap 'rm -rf "$staging_parent"' EXIT HUP INT TERM
staging_directory="$staging_parent/$bundle_name"
mkdir -p "$staging_directory"
install -m 0755 "$binary" "$staging_directory/roon-audio-signal"
install -m 0644 tools/audio-signal/package/README.md "$staging_directory/README.md"
install -m 0644 tools/audio-signal/package/roon-audio-signal@.service "$staging_directory/roon-audio-signal@.service"
install -m 0644 tools/audio-signal/package/70-roon-audio-signal.rules "$staging_directory/70-roon-audio-signal.rules"
install -m 0644 tools/audio-signal/package/usbmon.conf "$staging_directory/usbmon.conf"
install -m 0644 tools/audio-signal/package/collector.env.example "$staging_directory/collector.env.example"

{
  printf 'helper_version=%s\n' "$helper_version"
  printf 'roon_now_playing_version=%s\n' "$app_version"
  printf 'source_revision=%s\n' "$source_revision"
  printf 'target=aarch64-unknown-linux-gnu\n'
  printf 'rustc=%s\n' "$(rustc --version)"
} > "$staging_directory/BUILD-INFO"

(
  cd "$staging_directory"
  sha256sum roon-audio-signal > SHA256SUMS
)

epoch=${SOURCE_DATE_EPOCH:-0}
tar --sort=name --mtime="@$epoch" --owner=0 --group=0 --numeric-owner \
  -C "$staging_parent" -czf "$archive" "$bundle_name"
(
  cd "$output_directory"
  sha256sum "$(basename "$archive")" > "$(basename "$archive").sha256"
)

printf '%s\n' "$archive"
