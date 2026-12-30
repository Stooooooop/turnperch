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
cp docs/{index.html,logo.svg} "$RES/docs/"
cp src/*.cjs "$RES/src/"
cp LICENSE "$RES/TurnPerch-LICENSE.txt"
xcrun swiftc -O -swift-version 5 -target "$(uname -m)-apple-macos14.0" mac/TurnPerch.swift -o "$APP/Contents/MacOS/TurnPerch"
codesign --force --sign - "$RES/node"
codesign --force --sign - "$APP"
codesign --verify --strict --deep "$APP"
"$APP/Contents/MacOS/TurnPerch" --smoke
ditto -c -k --keepParent "$APP" "$stage/TurnPerch-macOS-$(uname -m).zip"
if [ -e dist/TurnPerch.app ]; then mv dist/TurnPerch.app "$stage/previous.app"; fi
mv "$APP" "$stage/TurnPerch-macOS-$(uname -m).zip" dist/
