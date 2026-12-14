#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VERSION="$(node -e "console.log(JSON.parse(require('fs').readFileSync('$ROOT_DIR/version.json','utf8')).version)")"
BUILD_NUM="$(node -e "console.log(JSON.parse(require('fs').readFileSync('$ROOT_DIR/version.json','utf8')).build)")"
APP_NAME="OER Temizlik Robotu"
DIST_DIR="$ROOT_DIR/dist"
APP_BUNDLE="$DIST_DIR/${APP_NAME}.app"
ASSETS_DIR="$ROOT_DIR/assets"

echo "==> OER Temizlik Robotu v${VERSION} (Build ${BUILD_NUM}) macOS Native Derleme Başlıyor..."
mkdir -p "$DIST_DIR" "$ASSETS_DIR"

# 1. İkonları saf Swift ile doğrudan üret (AppIcon.icns + AppIcon.ico + icon_1024.png)
swift "$ROOT_DIR/macos/generate_icons.swift" "$ASSETS_DIR"

# 2. .app paket iskeletini oluştur
rm -rf "$APP_BUNDLE"
mkdir -p "$APP_BUNDLE/Contents/MacOS"
mkdir -p "$APP_BUNDLE/Contents/Resources/app"

# 3. Native Swift/WKWebView Universal ikilisini derle (Apple Silicon + Intel)
TMP_BIN_DIR="$DIST_DIR/_bin_tmp"
rm -rf "$TMP_BIN_DIR"
mkdir -p "$TMP_BIN_DIR"

swiftc -O -target arm64-apple-macos14.0 \
  -framework Cocoa \
  -framework WebKit \
  "$ROOT_DIR/macos/OERTemizlikRobotu.swift" \
  -o "$TMP_BIN_DIR/OERTemizlikRobotu-arm64"

swiftc -O -target x86_64-apple-macos14.0 \
  -framework Cocoa \
  -framework WebKit \
  "$ROOT_DIR/macos/OERTemizlikRobotu.swift" \
  -o "$TMP_BIN_DIR/OERTemizlikRobotu-x86_64"

lipo -create -output "$APP_BUNDLE/Contents/MacOS/OERTemizlikRobotu" \
  "$TMP_BIN_DIR/OERTemizlikRobotu-arm64" \
  "$TMP_BIN_DIR/OERTemizlikRobotu-x86_64"
rm -rf "$TMP_BIN_DIR"

# 4. Çekirdek ve arayüz dosyalarını .app içine kopyala (özel not yok, sadece çalışma dosyaları)
cp -R "$ROOT_DIR/core" "$APP_BUNDLE/Contents/Resources/app/core"
cp -R "$ROOT_DIR/ui" "$APP_BUNDLE/Contents/Resources/app/ui"
cp "$ROOT_DIR/version.json" "$APP_BUNDLE/Contents/Resources/app/version.json"
cp "$ASSETS_DIR/AppIcon.icns" "$APP_BUNDLE/Contents/Resources/AppIcon.icns"

# 5. Info.plist (dinamik sürüm, doğru ikon, Retina desteği)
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
  <string>com.oer.temizlikrobotu</string>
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
  <key>LSMinimumSystemVersion</key>
  <string>14.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
</dict>
</plist>
EOF

# 6. Ad-hoc derin kod imzalama ve doğrulama
codesign --force --deep --sign - "$APP_BUNDLE"
codesign --verify --deep --strict --verbose=2 "$APP_BUNDLE"

# 7. .zip ve .dmg paketlerini üret (Universal)
ZIP_OUT="$DIST_DIR/OER-Temizlik-Robotu-${VERSION}-macOS-Universal.zip"
DMG_OUT="$DIST_DIR/OER-Temizlik-Robotu-${VERSION}-macOS-Universal.dmg"
rm -f "$ZIP_OUT" "$DMG_OUT"

ditto -c -k --sequesterRsrc --keepParent "$APP_BUNDLE" "$ZIP_OUT"

DMG_STAGE="$DIST_DIR/_dmg_stage"
rm -rf "$DMG_STAGE"
mkdir -p "$DMG_STAGE"
cp -R "$APP_BUNDLE" "$DMG_STAGE/"
ln -s /Applications "$DMG_STAGE/Applications"
for attempt in 1 2 3; do
  if hdiutil create -fs HFS+ -volname "${APP_NAME} ${VERSION}" -srcfolder "$DMG_STAGE" -ov -format UDZO "$DMG_OUT"; then
    break
  fi
  [ "$attempt" -eq 3 ] && exit 1
  sleep 3
done
rm -rf "$DMG_STAGE"

echo "==> TAMAMLANDI:"
echo "    APP: $APP_BUNDLE"
echo "    DMG: $DMG_OUT"
echo "    ZIP: $ZIP_OUT"
