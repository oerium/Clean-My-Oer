#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NODE_BIN="${NODE_BIN:-$(command -v node || echo /usr/local/bin/node)}"
VERSION="$("$NODE_BIN" -e "console.log(JSON.parse(require('fs').readFileSync('$ROOT_DIR/version.json','utf8')).version)")"
BUILD_NUM="$("$NODE_BIN" -e "console.log(JSON.parse(require('fs').readFileSync('$ROOT_DIR/version.json','utf8')).build)")"
OUT_DIR="${1:-$(cd "$ROOT_DIR/.." && pwd)}"
APP_NAME="${OER_APP_NAME:-Clean My OER Mac25 Rev7}"
APP_BUNDLE="$OUT_DIR/Clean-My-OER-Mac25.app"
BUNDLE_ID="${OER_BUNDLE_ID:-com.oerium.cleanmyoer.mac25.rev7}"

echo "==> Clean My OER Mac25 Rev7 (v${VERSION} · Build ${BUILD_NUM}) İzole Test Paketi Derleniyor..."
mkdir -p "$OUT_DIR"
rm -rf "$APP_BUNDLE"
mkdir -p "$APP_BUNDLE/Contents/MacOS"
mkdir -p "$APP_BUNDLE/Contents/Resources/app"
mkdir -p "$APP_BUNDLE/Contents/Resources/bin"

# 1. Native Swift kabuğunu MAC25_ISOLATED + MAC25_REV7 bayrağıyla derle (canlı OTA kapalı, izole Rev7 veri/log dizini)
SWIFT_CACHE_DIR="/tmp/oer-mac25-rev7-swift-cache"
mkdir -p "$SWIFT_CACHE_DIR"
CLANG_MODULE_CACHE_PATH="$SWIFT_CACHE_DIR" swiftc -O -D MAC25_ISOLATED -D MAC25_REV7 -swift-version 5 \
  -module-cache-path "$SWIFT_CACHE_DIR" \
  -target arm64-apple-macos14.0 \
  -framework Cocoa \
  -framework WebKit \
  "$ROOT_DIR/macos/OERTemizlikRobotu.swift" \
  -o "$APP_BUNDLE/Contents/MacOS/OERTemizlikRobotu"

# 1b. Benzer Fotoğraflar & Video AVFoundation/ImageIO yerel Swift yardımcılarını derle
if [ -f "$ROOT_DIR/macos/PhotoReview.swift" ]; then
  CLANG_MODULE_CACHE_PATH="$SWIFT_CACHE_DIR" swiftc -O -swift-version 5 \
    -module-cache-path "$SWIFT_CACHE_DIR" \
    -target arm64-apple-macos14.0 \
    -framework Vision -framework ImageIO -framework Foundation \
    "$ROOT_DIR/macos/PhotoReview.swift" \
    -o "$APP_BUNDLE/Contents/Resources/bin/PhotoReview"
  chmod 755 "$APP_BUNDLE/Contents/Resources/bin/PhotoReview"
fi
if [ -f "$ROOT_DIR/macos/MediaFingerprint.swift" ]; then
  CLANG_MODULE_CACHE_PATH="$SWIFT_CACHE_DIR" swiftc -O -swift-version 5 \
    -module-cache-path "$SWIFT_CACHE_DIR" \
    -target arm64-apple-macos14.0 \
    -framework AVFoundation -framework CoreMedia -framework CoreVideo -framework ImageIO -framework CoreGraphics -framework Foundation \
    "$ROOT_DIR/macos/MediaFingerprint.swift" \
    -o "$APP_BUNDLE/Contents/Resources/bin/MediaFingerprint"
  chmod 755 "$APP_BUNDLE/Contents/Resources/bin/MediaFingerprint"
fi

# 2. Çekirdek, arayüz ve ikon dosyalarını kopyala
cp -R "$ROOT_DIR/core" "$APP_BUNDLE/Contents/Resources/app/core"
cp -R "$ROOT_DIR/ui" "$APP_BUNDLE/Contents/Resources/app/ui"
cp "$ROOT_DIR/version.json" "$APP_BUNDLE/Contents/Resources/app/version.json"
if [ -f "$ROOT_DIR/assets/AppIcon.icns" ]; then
  cp "$ROOT_DIR/assets/AppIcon.icns" "$APP_BUNDLE/Contents/Resources/AppIcon.icns"
fi

# 3. Yerel Node.js ikilisini göm (ağ bağımlılığı olmadan izole çalışma)
cp "$NODE_BIN" "$APP_BUNDLE/Contents/Resources/bin/node"
chmod 755 "$APP_BUNDLE/Contents/Resources/bin/node"
codesign --force --sign - "$APP_BUNDLE/Contents/Resources/bin/node"

# 4. İzole Mac25 Info.plist
cat > "$APP_BUNDLE/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>tr</string>
  <key>CFBundleExecutable</key>
  <string>OERTemizlikRobotu</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>${BUNDLE_ID}</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>${APP_NAME}</string>
  <key>CFBundleDisplayName</key>
  <string>${APP_NAME}</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>${VERSION}</string>
  <key>CFBundleVersion</key>
  <string>${BUILD_NUM}</string>
  <key>NSAppTransportSecurity</key>
  <dict><key>NSAllowsLocalNetworking</key><true/></dict>
  <key>LSMinimumSystemVersion</key>
  <string>14.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
</dict>
</plist>
EOF

# 5. Ad-hoc imzalama ve paket doğrulama
codesign --force --deep --sign - "$APP_BUNDLE"
codesign --verify --deep --strict "$APP_BUNDLE"
test -x "$APP_BUNDLE/Contents/Resources/bin/node"
test -f "$APP_BUNDLE/Contents/Resources/app/core/server.mjs"
"$APP_BUNDLE/Contents/Resources/bin/node" --check "$APP_BUNDLE/Contents/Resources/app/core/server.mjs"

echo "==> İZOLE MAC25 PAKETİ HAZIR: $APP_BUNDLE"
