#!/bin/bash
# Clean My OER — macOS uçtan uca güncelleme testi (GitHub Actions macOS üzerinde)
# 1) Eski adla kurulu sürüm kendini "Clean My OER.app" olarak yeniden adlandırır
# 2) SHA-256 tutmayan güncelleme KURULMAZ (fail-closed)
# 3) Doğru güncelleme arka planda indirilir, doğrulanır ve kurulur
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
E="${RUNNER_TEMP:-/tmp}/oer-e2e"
APPS="$E/Apps"; FEED="$E/feed"; BID="com.oer.temizlikrobotu"
rm -rf "$E"; mkdir -p "$APPS" "$FEED"
LOG="$HOME/Library/Logs/OERTemizlikRobotu/shell.log"
rm -f "$LOG"

ver() { /usr/libexec/PlistBuddy -c "Print :CFBundleShortVersionString" "$1/Contents/Info.plist"; }
quit_app() {
  pkill -TERM -f "MacOS/OERTemizlikRobotu" >/dev/null 2>&1 || true
  for _ in $(seq 1 40); do pgrep -f "MacOS/OERTemizlikRobotu" >/dev/null || { sleep 2; return 0; }; sleep 0.5; done
  pkill -KILL -f "MacOS/OERTemizlikRobotu" || true; sleep 1
}

OLD_VER="$(python3 -c "import json;print(json.load(open('$ROOT/version.json'))['version'])")"
NEW_VER="$OLD_VER.99"; NEW_VER="$(echo "$OLD_VER" | awk -F. '{printf "%d.%d.%d", $1, $2, $3+99}')"
echo "==> Eski: $OLD_VER  Yeni: $NEW_VER"

# Eski sürüm (mevcut kod) ve yeni sürüm (yalnızca sürümü farklı) derlenir
OER_BUILD_MODE=OTA_TEST bash "$ROOT/macos/build_macos_app.sh" >/dev/null
cp -R "$ROOT/dist/Clean My OER.app" "$APPS/OER Temizlik Robotu.app"
cp "$ROOT/version.json" "$E/version.json.bak"
python3 - "$ROOT/version.json" "$NEW_VER" <<'PY'
import json, sys
p, v = sys.argv[1], sys.argv[2]
d = json.load(open(p)); d['version'] = v
open(p, 'w').write(json.dumps(d, ensure_ascii=False, indent=2) + '\n')
PY
OER_BUILD_MODE=OTA_TEST bash "$ROOT/macos/build_macos_app.sh" >/dev/null
cp "$E/version.json.bak" "$ROOT/version.json"
ZIP="Clean-My-OER-$NEW_VER-macOS-Universal.zip"
cp "$ROOT/dist/$ZIP" "$FEED/$ZIP"

echo "==> 1) Ad geçişi"
open "$APPS/OER Temizlik Robotu.app"
for _ in $(seq 1 60); do [ -d "$APPS/Clean My OER.app" ] && [ ! -d "$APPS/OER Temizlik Robotu.app" ] && break; sleep 0.5; done
[ -d "$APPS/Clean My OER.app" ] && [ ! -d "$APPS/OER Temizlik Robotu.app" ] || { echo "HATA: ad geçişi olmadı"; ls -la "$APPS"; exit 1; }
sleep 3; quit_app
echo "   OK: OER Temizlik Robotu.app -> Clean My OER.app"

APP="$APPS/Clean My OER.app"
python3 -u "$ROOT/scripts/e2e_feed_server.py" "$FEED" "v$NEW_VER" 8765 2>"$E/feed.log" &
SERVER=$!
trap 'kill $SERVER 2>/dev/null || true; quit_app' EXIT
for _ in $(seq 1 20); do curl -s -o /dev/null -m 2 "http://127.0.0.1:8765/releases/latest" && break; sleep 0.5; done
echo "   Besleme: $(curl -sI -m 5 http://127.0.0.1:8765/releases/latest | tr -d '\r' | grep -i '^location' || echo 'YANIT YOK')"

echo "==> 2) Bozuk SHA-256 reddedilmeli"
printf '%s  %s\n' "$(printf '0%.0s' $(seq 1 64))" "$ZIP" > "$FEED/SHA256SUMS.txt"
OER_UPDATE_FEED="http://127.0.0.1:8765" "$APP/Contents/MacOS/OERTemizlikRobotu" >"$E/app2.log" 2>&1 &
for _ in $(seq 1 60); do grep -q "Güncelleme reddedildi" "$LOG" 2>/dev/null && break; sleep 1; done
grep -q "Güncelleme reddedildi" "$LOG" || { echo "HATA: bozuk güncelleme reddedilmedi"; cat "$LOG" || true; cat "$E/feed.log" || true; cat "$E/app2.log" || true; exit 1; }
quit_app
[ "$(ver "$APP")" = "$OLD_VER" ] || { echo "HATA: bozuk güncelleme kuruldu!"; exit 1; }
echo "   OK: SHA-256 eşleşmeyen paket kurulmadı"

echo "==> 3) Doğru güncelleme arka planda kurulmalı"
(cd "$FEED" && shasum -a 256 "$ZIP" > SHA256SUMS.txt)
OER_UPDATE_FEED="http://127.0.0.1:8765" "$APP/Contents/MacOS/OERTemizlikRobotu" >/dev/null 2>&1 &
for _ in $(seq 1 90); do grep -q "Güncelleme hazır: v$NEW_VER" "$LOG" 2>/dev/null && break; sleep 1; done
grep -q "Güncelleme hazır: v$NEW_VER" "$LOG" || { echo "HATA: güncelleme hazırlanamadı"; cat "$LOG" || true; cat "$E/feed.log"; exit 1; }
quit_app
for _ in $(seq 1 60); do [ "$(ver "$APP" 2>/dev/null || echo x)" = "$NEW_VER" ] && break; sleep 0.5; done
[ "$(ver "$APP")" = "$NEW_VER" ] || { echo "HATA: güncelleme kurulmadı (sürüm: $(ver "$APP" || true))"; cat "$LOG"; exit 1; }
test -x "$APP/Contents/Resources/bin/node"
codesign --verify --deep --strict "$APP"
echo "   OK: v$OLD_VER -> v$NEW_VER kuruldu, imza ve gömülü Node.js sağlam"
echo "==> TÜM UÇTAN UCA GÜNCELLEME TESTLERİ GEÇTİ"
cat "$LOG"
