#!/usr/bin/env bash
# Build the query-only mobile web bundle and wrap it in a minimal WKWebView iOS app.
# Produces mobile/build/SilverMoonTerminal-unsigned.ipa (ad-hoc signed).
#
# Optional environment variables:
#   DEVELOPER_DIR        Xcode developer dir (default /Applications/Xcode.app/Contents/Developer)
#   CODESIGN_IDENTITY    signing identity (default "-" = ad-hoc)
#   MOBILE_REBUILD_DATA  set to 1 to force rebuilding DB / images even when up to date
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"
BUILD="$ROOT/mobile/build"
WORK="$(mktemp -d "$ROOT/.build/mobile-ios.XXXXXX")"
APP="$WORK/Payload/SilverMoonTerminal.app"
CACHE="$ROOT/.build"
SDK="$(xcrun --sdk iphoneos --show-sdk-path)"
TARGET="arm64-apple-ios17.0"

echo "==> SilverMoon mobile · iOS build"
echo "    Xcode: $DEVELOPER_DIR"
echo "    SDK:   $SDK"

echo "==> Preparing mobile data / web bundle…"
bash "$ROOT/scripts/mobile/prepare-ios-web.sh"

echo "==> Compiling Swift shell…"
cleanup() {
  find "$WORK" -name .DS_Store -delete 2>/dev/null || true
  rm -rf "$WORK" 2>/dev/null || true
}
trap cleanup EXIT
mkdir -p "$APP" "$CACHE/swift-module-cache" "$CACHE/clang-module-cache"
CLANG_MODULE_CACHE_PATH="$CACHE/clang-module-cache" \
  xcrun --sdk iphoneos swiftc \
    -target "$TARGET" \
    -sdk "$SDK" \
    -module-cache-path "$CACHE/swift-module-cache" \
    -Xcc "-fmodules-cache-path=$CACHE/clang-module-cache" \
    -module-name SilverMoonTerminal \
    -O -whole-module-optimization \
    -o "$APP/SilverMoonTerminal" \
    "$ROOT/mobile/ios/App/AppDelegate.swift" \
    "$ROOT/mobile/ios/App/SceneDelegate.swift" \
    "$ROOT/mobile/ios/App/WebViewController.swift" \
    -framework UIKit -framework WebKit

echo "==> Assembling app bundle…"
cp "$ROOT/mobile/ios/App/Info.plist" "$APP/Info.plist"
cp -R "$ROOT/mobile/dist/." "$APP/web/"
find "$APP" -name .DS_Store -delete
printf 'APPL????' > "$APP/PkgInfo"

# Keep the bundled version in sync with package.json.
VERSION="$(node -p "require('./package.json').version")"
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $VERSION" "$APP/Info.plist"

echo "==> Compiling asset catalog…"
xcrun --sdk iphoneos actool "$ROOT/mobile/ios/Assets.xcassets" \
  --compile "$APP" \
  --platform iphoneos \
  --minimum-deployment-target 17.0 \
  --app-icon AppIcon \
  --output-partial-info-plist "$WORK/asset-info.plist" \
  --target-device iphone --target-device ipad >/dev/null

/usr/bin/python3 - "$APP/Info.plist" "$WORK/asset-info.plist" <<'PY'
import plistlib, sys
info_path, extra_path = sys.argv[1], sys.argv[2]
with open(info_path, 'rb') as fh:
    info = plistlib.load(fh)
with open(extra_path, 'rb') as fh:
    extra = plistlib.load(fh)
info.update({k: v for k, v in extra.items() if k.startswith('CFBundleIcons')})
with open(info_path, 'wb') as fh:
    plistlib.dump(info, fh)
PY

IDENTITY="${CODESIGN_IDENTITY:--}"
if [[ -f "$ROOT/mobile/ios/embedded.mobileprovision" ]]; then
  cp "$ROOT/mobile/ios/embedded.mobileprovision" "$APP/embedded.mobileprovision"
fi
echo "==> Signing with: $IDENTITY"
codesign --force --sign "$IDENTITY" --timestamp=none "$APP" >/dev/null

echo "==> Packaging IPA…"
mkdir -p "$BUILD"
rm -f "$BUILD/SilverMoonTerminal-unsigned.ipa"
(cd "$WORK" && zip -qry "$BUILD/SilverMoonTerminal-unsigned.ipa" Payload -x "*.DS_Store")
echo "==> Done"
echo "    App: $APP"
echo "    IPA: $BUILD/SilverMoonTerminal-unsigned.ipa ($(du -h "$BUILD/SilverMoonTerminal-unsigned.ipa" | cut -f1))"
