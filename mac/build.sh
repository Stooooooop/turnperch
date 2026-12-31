#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
mkdir -p dist
stage=$(mktemp -d "dist/build.XXXXXX")
trap 'rm -rf "$stage"' EXIT
APP="$stage/TurnPerch.app"
RES="$APP/Contents/Resources"
mkdir -p "$APP/Contents/MacOS" "$RES/src" "$RES/docs"
node -e 'if(!require("node:zlib").zstdDecompressSync)throw Error("Use Node.js 22.16 or newer")'
nodepath=$(node -p 'process.execPath')
nodelicense="${NODE_LICENSE:-$(dirname "$(dirname "$nodepath")")/LICENSE}"
if [ ! -f "$nodelicense" ]; then echo 'Set NODE_LICENSE to the LICENSE file from your Node.js distribution.'; exit 1; fi
cp "$nodelicense" "$RES/Node-LICENSE.txt"
cp "$nodepath" "$RES/node"
cp mac/Info.plist "$APP/Contents/Info.plist"
cp mac/TurnPerch.icns "$RES"
cp docs/{index.html,logo.svg,flock.js,flock.css,perch.html} "$RES/docs/"
cp src/*.cjs "$RES/src/"
# Keep Node's package search inside the bundle even when someone launches
# an unzipped build directly from a protected Desktop or Downloads folder.
printf '%s\n' '{"private":true,"type":"commonjs"}' > "$RES/package.json"
cp LICENSE "$RES/TurnPerch-LICENSE.txt"
xcrun swiftc -O -swift-version 5 -target "$(uname -m)-apple-macos14.0" mac/*.swift -o "$APP/Contents/MacOS/TurnPerch"
codesign --force --sign - "$RES/node"
codesign --force --sign - "$APP"
codesign --verify --strict --deep "$APP"
"$APP/Contents/MacOS/TurnPerch" --smoke
# Keep executable modes and symlinks, but exclude AppleDouble sidecars.
# Generic unzip otherwise leaves extra files inside the signed bundle.
(cd "$stage" && /usr/bin/zip -qryX "TurnPerch-macOS-$(uname -m).zip" TurnPerch.app)
if [ -e dist/TurnPerch.app ]; then mv dist/TurnPerch.app "$stage/previous.app"; fi
mv "$APP" "$stage/TurnPerch-macOS-$(uname -m).zip" dist/
