# Clean My OER — OER Temizlik Robotu

**macOS (Apple Silicon & Intel)** ve **Windows 10/11 (64-bit)** için sıfırdan yeniden tasarlanmış, %100 yerel, açık kaynaklı ve yüksek güvenlikli sistem temizleme, **Alan Merceği (Space Lens)** ve bakım uygulaması (`oerium/Clean-My-Oer`).

> **%100 Ücretsiz · Reklamsız · Telemetrisiz · MIT Lisanslı**

## Öne Çıkan Özellikler

- **Akıllı Bakım (Smart Care):** Tek tıkla sistem sağlığını (0–100 skor), disk/RAM kullanımını, sistem önbelleklerini, video kurgu kalıntılarını ve güvenlik kalkanlarını analiz eder.
- **İnteraktif Alan Merceği (Space Lens):** DaisyDisk ve CleanMyMac ilhamlı SVG Sunburst halka haritası, klasör içi gezinme ve **Toplama Sepeti (Collector)** ile büyük dosyaları görsel olarak avlayın.
- **Kurgu & Render Kalıntı Temizliği:** Orijinal `.prproj`, `.aep`, `.drp` proje dosyalarına çekirdek düzeyinde dokunmadan Adobe Media Cache, Peak Files, After Effects, CapCut ve DaVinci önbelleklerini temizler.
- **6 Tasarım Teması + Canlı Renk Stüdyosu:** *Obsidyen Zümrüt*, *Kuzey Aydınlık*, *Gece Okyanusu*, *Kurgu Stüdyosu*, *Ametist Kadife* ve *Minimal Kağıt* temalarına ek olarak otomatik WCAG kontrast korumalı özel renk seçici.
- **Büyük & Kopya Dosya Bulucu:** SHA-256 parmak iziyle birebir kopyaları tespit eder; iCloud Drive, Google Drive ve OneDrive çevrimdışı (bulut placeholder) dosyalarını **asla internetten indirtmez**.
- **Uygulama Kaldırıcı:** Kurulu uygulamaları geride bıraktıkları `Caches`, `Preferences` ve `Application Support` kalıntılarıyla birlikte gösterir.
- **Güvenlik Öncelikli Mimari:**
  - Varsayılan olarak geri alınabilir **Çöp Kutusu / Geri Dönüşüm Kutusu** kipi
  - Test için **Simülasyon (Dry-Run)** modu ve **Korunan Klasörler (Whitelist)**
  - Her silme öncesi tam yol ve boyut önizlemeli erişilebilir onay penceresi
  - Sıfır kabuk enjeksiyonu (`execFile`), 256-bit CSPRNG + sabit zamanlı oturum doğrulama, DNS Rebinding ve CSRF koruması

## Kurulum

### macOS (`.dmg` / `.zip`)
![macOS Kurulum Rehberi](docs/kurulum/macos-kurulum.svg)

### Windows 10 / 11 (`Setup.exe` / `Portable.exe`)
![Windows Kurulum Rehberi](docs/kurulum/windows-kurulum.svg)

## Geliştirici & Derleme Komutları

```bash
# Tüm güvenlik, çökme ve çekirdek testlerini çalıştır (bağımlılık gerektirmez)
node tests/run_all_tests.mjs

# Native macOS .app, .dmg ve .zip derle (Apple Swift)
bash macos/build_macos_app.sh

# Windows Setup.exe + Portable.exe derle (Electron)
npm install
npm run build:win
```

## Lisans

[MIT](LICENSE) — OER Studio
