#!/bin/bash
# Check a public Mac release like a fresh download, without a login or a
# system Node installation. A separate interactive Gatekeeper check is still
# needed from a clean Mac. This script never alters the installed app.
set -euo pipefail
version=${1:?Usage: bash tests/fresh-download.sh VERSION [--require-notarization]}
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || exit 2
[[ $# -eq 1 || ( $# -eq 2 && "$2" == --require-notarization ) ]] || exit 2
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
cd "$root"
base="https://github.com/Stooooooop/turnperch/releases/download/v$version"
archive=TurnPerch-macOS-arm64.zip
for file in SHA256SUMS.txt "$archive"; do
  /usr/bin/curl --proto '=https' --proto-redir '=https' -fsSL --retry 3 "$base/$file" -o "$file"
done
awk -v target="$archive" '$2 == target && $1 ~ /^[a-f0-9]+$/ && length($1)==64 {print $1 "  " target; count++} END {if (count!=1) exit 1}' SHA256SUMS.txt > mac.sha256
/usr/bin/shasum -a 256 -c mac.sha256
for method in ditto unzip; do
  dir="$root/new user $method"
  mkdir -p "$dir/home" "$dir/empty config"
  if [[ "$method" == ditto ]]; then
    /usr/bin/ditto -xk "$archive" "$dir"
  else
    /usr/bin/unzip -qq "$archive" -d "$dir"
  fi
  app="$dir/TurnPerch.app"
  plist="$app/Contents/Info.plist"
  test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$plist")" = "$version"
  test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$plist")" = io.github.stooooooop.turnperch
  /usr/bin/codesign --verify --deep --strict "$app"
  if [[ ${2:-} == --require-notarization ]]; then
    xcrun stapler validate "$app"
    /usr/sbin/spctl -a -t exec -vv "$app"
  fi
  /usr/bin/env -i HOME="$dir/home" TURNPERCH_HOME="$dir/empty config" PATH=/usr/bin:/bin \
    "$app/Contents/MacOS/TurnPerch" --smoke
done
echo "Downloaded v$version and checked both extracted copies with clean state."
