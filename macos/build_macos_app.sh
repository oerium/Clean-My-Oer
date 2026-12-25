#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NODE_BIN="${NODE_BIN:-$(command -v node || echo /usr/local/bin/node)}"
VERSION="$("$NODE_BIN" -e "console.log(JSON.parse(require('fs').readFileSync('$ROOT_DIR/version.json','utf8')).version)")"
BUILD_NUM="$("$NODE_BIN" -e "console.log(JSON.parse(require('fs').readFileSync('$ROOT_DIR/version.json','utf8')).build)")"
APP_NAME="Clean My OER"
DIST_DIR="$ROOT_DIR/dist"
APP_BUNDLE="$DIST_DIR/${APP_NAME}.app"
ASSETS_DIR="$ROOT_DIR/assets"

echo "==> Clean My OER v${VERSION} (Build ${BUILD_NUM}) macOS Native Derleme Başlıyor..."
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

swiftc -O -D "${OER_BUILD_MODE:-OTA_PRODUCTION}" -swift-version 5 -target arm64-apple-macos14.0 \
  -framework Cocoa \
  -framework WebKit \
  "$ROOT_DIR/macos/OERTemizlikRobotu.swift" \
  -o "$TMP_BIN_DIR/OERTemizlikRobotu-arm64"

swiftc -O -D "${OER_BUILD_MODE:-OTA_PRODUCTION}" -swift-version 5 -target x86_64-apple-macos14.0 \
  -framework Cocoa \
  -framework WebKit \
  "$ROOT_DIR/macos/OERTemizlikRobotu.swift" \
  -o "$TMP_BIN_DIR/OERTemizlikRobotu-x86_64"

lipo -create -output "$APP_BUNDLE/Contents/MacOS/OERTemizlikRobotu" \
  "$TMP_BIN_DIR/OERTemizlikRobotu-arm64" \
  "$TMP_BIN_DIR/OERTemizlikRobotu-x86_64"

# 3b. Native Swift medya yardımcıları Universal ikilileri (PhotoReview + MediaFingerprint)
mkdir -p "$APP_BUNDLE/Contents/Resources/bin"

if [ ! -f "$ROOT_DIR/macos/PhotoReview.swift" ] || [ ! -f "$ROOT_DIR/macos/MediaFingerprint.swift" ]; then
  echo "HATA: macos/PhotoReview.swift veya macos/MediaFingerprint.swift eksik!"
  exit 1
fi

swiftc -O -swift-version 5 -target arm64-apple-macos14.0 \
  -framework Vision -framework ImageIO -framework Foundation \
  "$ROOT_DIR/macos/PhotoReview.swift" \
  -o "$TMP_BIN_DIR/PhotoReview-arm64"
swiftc -O -swift-version 5 -target x86_64-apple-macos14.0 \
  -framework Vision -framework ImageIO -framework Foundation \
  "$ROOT_DIR/macos/PhotoReview.swift" \
  -o "$TMP_BIN_DIR/PhotoReview-x86_64"
lipo -create -output "$APP_BUNDLE/Contents/Resources/bin/PhotoReview" \
  "$TMP_BIN_DIR/PhotoReview-arm64" \
  "$TMP_BIN_DIR/PhotoReview-x86_64"
chmod 755 "$APP_BUNDLE/Contents/Resources/bin/PhotoReview"
codesign --force --sign - "$APP_BUNDLE/Contents/Resources/bin/PhotoReview"

swiftc -O -swift-version 5 -target arm64-apple-macos14.0 \
  -framework AVFoundation -framework CoreMedia -framework CoreVideo -framework ImageIO -framework CoreGraphics -framework Foundation \
  "$ROOT_DIR/macos/MediaFingerprint.swift" \
  -o "$TMP_BIN_DIR/MediaFingerprint-arm64"
swiftc -O -swift-version 5 -target x86_64-apple-macos14.0 \
  -framework AVFoundation -framework CoreMedia -framework CoreVideo -framework ImageIO -framework CoreGraphics -framework Foundation \
  "$ROOT_DIR/macos/MediaFingerprint.swift" \
  -o "$TMP_BIN_DIR/MediaFingerprint-x86_64"
lipo -create -output "$APP_BUNDLE/Contents/Resources/bin/MediaFingerprint" \
  "$TMP_BIN_DIR/MediaFingerprint-arm64" \
  "$TMP_BIN_DIR/MediaFingerprint-x86_64"
chmod 755 "$APP_BUNDLE/Contents/Resources/bin/MediaFingerprint"
codesign --force --sign - "$APP_BUNDLE/Contents/Resources/bin/MediaFingerprint"

rm -rf "$TMP_BIN_DIR"

# 4. Çekirdek ve arayüz dosyalarını .app içine kopyala (özel not yok, sadece çalışma dosyaları)
cp -R "$ROOT_DIR/core" "$APP_BUNDLE/Contents/Resources/app/core"
cp -R "$ROOT_DIR/ui" "$APP_BUNDLE/Contents/Resources/app/ui"
cp "$ROOT_DIR/version.json" "$APP_BUNDLE/Contents/Resources/app/version.json"
cp "$ASSETS_DIR/AppIcon.icns" "$APP_BUNDLE/Contents/Resources/AppIcon.icns"

# 4b. F-10: Gömülü Node.js (Universal: arm64 + x86_64) — Node kurulu olmayan Mac'lerde de çalışır
NODE_DIST="${NODE_DIST:-https://nodejs.org/dist/latest-v22.x}"
NODE_TMP="$DIST_DIR/_node_tmp"
rm -rf "$NODE_TMP"; mkdir -p "$NODE_TMP"
curl -fsSL --retry 3 "$NODE_DIST/SHASUMS256.txt" -o "$NODE_TMP/SHASUMS256.txt"
for arch in arm64 x64; do
  file="$(awk -v a="darwin-$arch.tar.gz" '$2 ~ a"$" {print $2; exit}' "$NODE_TMP/SHASUMS256.txt")"
  [ -n "$file" ] || { echo "Node.js $arch paketi bulunamadı"; exit 1; }
  curl -fsSL --retry 3 "$NODE_DIST/$file" -o "$NODE_TMP/$file"
  (cd "$NODE_TMP" && grep " $file\$" SHASUMS256.txt | shasum -a 256 -c -)
  tar -xzf "$NODE_TMP/$file" -C "$NODE_TMP"
  cp "$NODE_TMP/${file%.tar.gz}/bin/node" "$NODE_TMP/node-$arch"
done
mkdir -p "$APP_BUNDLE/Contents/Resources/bin"
lipo -create -output "$APP_BUNDLE/Contents/Resources/bin/node" "$NODE_TMP/node-arm64" "$NODE_TMP/node-x64"
chmod 755 "$APP_BUNDLE/Contents/Resources/bin/node"
codesign --force --sign - "$APP_BUNDLE/Contents/Resources/bin/node"
"$APP_BUNDLE/Contents/Resources/bin/node" -e "console.log('Gömülü Node.js', process.version, process.arch)"
rm -rf "$NODE_TMP"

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
  <key>NSAppTransportSecurity</key>
  <dict><key>NSAllowsLocalNetworking</key><true/></dict>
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

# 6b. Paket yapısı ve Universal ikili doğrulaması (güncelleyici ve medya modülleri bu dosyaları şart koşar)
test -x "$APP_BUNDLE/Contents/MacOS/OERTemizlikRobotu"
test -x "$APP_BUNDLE/Contents/Resources/bin/node"
test -x "$APP_BUNDLE/Contents/Resources/bin/PhotoReview"
test -x "$APP_BUNDLE/Contents/Resources/bin/MediaFingerprint"
for ubin in \
  "$APP_BUNDLE/Contents/MacOS/OERTemizlikRobotu" \
  "$APP_BUNDLE/Contents/Resources/bin/node" \
  "$APP_BUNDLE/Contents/Resources/bin/PhotoReview" \
  "$APP_BUNDLE/Contents/Resources/bin/MediaFingerprint"; do
  info="$(lipo -info "$ubin")"
  echo "    Universal kontrolü: $info"
  echo "$info" | grep -q "arm64" || { echo "HATA: arm64 eksik: $ubin"; exit 1; }
  echo "$info" | grep -q "x86_64" || { echo "HATA: x86_64 eksik: $ubin"; exit 1; }
done
test -f "$APP_BUNDLE/Contents/Resources/app/core/server.mjs"
test -f "$APP_BUNDLE/Contents/Resources/app/core/rev6.mjs"
test -f "$APP_BUNDLE/Contents/Resources/app/ui/rev7-bubbles.js"
"$APP_BUNDLE/Contents/Resources/bin/node" --check "$APP_BUNDLE/Contents/Resources/app/core/server.mjs"
"$APP_BUNDLE/Contents/Resources/bin/MediaFingerprint" --photo >/dev/null

# 7. .zip ve .dmg paketlerini üret (Universal)
ZIP_OUT="$DIST_DIR/Clean-My-OER-${VERSION}-macOS-Universal.zip"
DMG_OUT="$DIST_DIR/Clean-My-OER-${VERSION}-macOS-Universal.dmg"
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
