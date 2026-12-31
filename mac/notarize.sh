#!/bin/bash
# Sign only a cleanly built copy. The developer has to configure their own
# Developer ID Application certificate and notarytool keychain profile first.
# Run after bash mac/build.sh with DEVELOPER_ID and NOTARY_PROFILE set.
# No secrets belong in the repository or in arguments to the script.
set -euo pipefail
cd "$(dirname "$0")/.."
app=dist/TurnPerch.app
test "$(uname -sm)" = "Darwin arm64"
test -x "$app/Contents/MacOS/TurnPerch"
test -x "$app/Contents/Resources/node"
test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Contents/Info.plist")" = io.github.stooooooop.turnperch
version=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$app/Contents/Info.plist")
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
test "$version" = "$(node -p 'require("./package.json").version')"
codesign --verify --strict --deep "$app"
: "${DEVELOPER_ID:?Set DEVELOPER_ID to the full Developer ID Application identity}"
: "${NOTARY_PROFILE:?Set NOTARY_PROFILE to an existing notarytool keychain profile name}"
case "$DEVELOPER_ID" in
  'Developer ID Application: '*) ;;
  *) echo 'A Developer ID Application identity is required.' >&2; exit 1 ;;
esac
security find-identity -v -p codesigning | grep -Fq "\"$DEVELOPER_ID\"" || {
  echo 'The specified identity is unavailable.' >&2; exit 1
}
output="$PWD/dist/notarized-$version"
if [[ -e "$output" ]]; then
  echo "Existing signed output at $output. Keep it separate before rebuilding." >&2
  exit 1
fi
stage=$(mktemp -d "$PWD/dist/notary.XXXXXX")
trap 'rm -rf "$stage"' EXIT
ditto "$app" "$stage/TurnPerch.app"
cd "$stage"
app=TurnPerch.app
entitlement() {
  printf '%s\n' '<?xml version="1.0" encoding="UTF-8"?>' \
    "<plist version=\"1.0\"><dict><key>$1</key><true/></dict></plist>" > "$2"
  plutil -lint "$2"
}
entitlement com.apple.security.cs.allow-jit node.plist
entitlement com.apple.security.automation.apple-events app.plist
sign() {
  codesign --force --sign "$DEVELOPER_ID" --options runtime --timestamp --entitlements "$1" "$2"
  codesign --verify --strict "$2"
  codesign -dv --verbose=4 "$2" 2>&1 | grep -Fxq "Authority=$DEVELOPER_ID"
}
sign node.plist "$app/Contents/Resources/node"
sign app.plist "$app"
codesign --verify --deep --strict "$app"
"$app/Contents/MacOS/TurnPerch" --smoke
/usr/bin/zip -qryX submit.zip "$app"
xcrun notarytool submit submit.zip --keychain-profile "$NOTARY_PROFILE" --wait --output-format plist > result.plist
if [[ "$(/usr/libexec/PlistBuddy -c 'Print :status' result.plist)" != Accepted ]]; then
  echo 'Notarization failed. Check the notarytool log for this submission.' >&2
  /usr/libexec/PlistBuddy -c 'Print :id' result.plist >&2
  exit 1
fi
xcrun stapler staple "$app"
mkdir package
zipfile=TurnPerch-macOS-arm64.zip
/usr/bin/zip -qryX "package/$zipfile" "$app"
for method in ditto unzip; do
  mkdir -p "$method/home"
  if [[ "$method" == ditto ]]; then
    ditto -xk "package/$zipfile" "$method"
  else
    /usr/bin/unzip -qq "package/$zipfile" -d "$method"
  fi
  copy="$method/$app"
  codesign --verify --deep --strict "$copy"
  xcrun stapler validate "$copy"
  spctl --assess --type execute --verbose=2 "$copy"
  env -i HOME="$PWD/$method/home" PATH=/usr/bin:/bin "$copy/Contents/MacOS/TurnPerch" --smoke
done
(cd package && shasum -a 256 "$zipfile" > SHA256SUMS.txt)
mv package "$output"
echo "Verified package: $output/$zipfile"
