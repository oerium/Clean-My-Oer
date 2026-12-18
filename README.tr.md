<p align="right">
  <a href="README.md">🇬🇧 English</a> | <strong>🇹🇷 Türkçe</strong>
</p>

# Clean My OER

> Eski adı: *OER Temizlik Robotu*. Kurulu sürümler kendiliğinden yeni ada geçer.

**macOS (Apple Silicon & Intel)** ve **Windows 10/11 (64-bit)** için sıfırdan yeniden tasarlanmış, %100 yerel, açık kaynaklı ve yüksek güvenlikli sistem temizleme, **Alan Merceği (Space Lens)** ve bakım uygulaması (`oerium/Clean-My-Oer`).

> **%100 Ücretsiz ($0) · Reklamsız · Telemetrisiz · MIT Lisanslı**

![Clean My OER v3.0 Animasyonlu Tanıtım](docs/kurulum/clean-my-oer-demo.gif)

---

## Öne Çıkan Özellikler

- **Akıllı Bakım (Smart Care):** Tek tıkla **0–100 Sağlık Skoru**, canlı Disk/RAM/Güvenlik Kalkanı özeti ve güvenli önbellek temizliği.
- **İnteraktif Alan Merceği (Space Lens) + Toplama Sepeti:** Tıklanabilir SVG Sunburst halka haritasıyla diski görsel olarak inceleyin, alt klasörlere inin, **+ Sepet** ile toplayın ve silmeden önce her yolu kontrol edin.
- **Kurgu & Render Kalıntı Temizliği:** Adobe Media Cache, Peak Files, After Effects disk önbelleği, CapCut ve DaVinci önbelleklerini temizlerken orijinal **`.prproj`, `.aep`, `.drp` ve `.fcpxml` proje dosyalarını çekirdek düzeyinde kilitli tutar**.
- **6 Tasarım Teması + Canlı Renk Stüdyosu:** *Obsidyen Zümrüt*, *Kuzey Aydınlık*, *Gece Okyanusu*, *Kurgu Stüdyosu*, *Ametist Kadife* ve *Minimal Kağıt* temalarına ek olarak otomatik **WCAG AA kontrast korumalı** özel renk seçici.
- **Derin Uygulama Kaldırıcı & Sistem Bakımı:** Uygulamaların `Caches`, `Preferences` ve `Application Support` kalıntılarını birlikte listeler; DNS sıfırlama, QuickLook/Font önbelleği, Birlikte Aç (`lsregister`) onarımı ve başlangıç öğesi aç/kapa araçları sunar.
- **Büyük & SHA-256 Kopya Dosya Bulucu (Bulut Korumalı):** SHA-256 parmak iziyle birebir kopyaları bulur; APFS `SF_DATALESS` ve Windows `FILE_ATTR_UNPINNED` korumasıyla **iCloud Drive, Google Drive ve OneDrive çevrimdışı dosyalarını asla indirtmez**.
- **Güvenlik Öncelikli Mimari:** Varsayılan geri alınabilir **Çöp Kutusu** kipi, **Simülasyon (Dry-Run)** modu, **Korunan Klasörler (Whitelist)**, tam yol + boyut önizleme modalı (`Escape` ile iptal), 256-bit CSPRNG + sabit zamanlı doğrulama, DNS Rebinding ve CSRF koruması, sıfır kabuk enjeksiyonu (`execFile`) ve Ayarlar içinden canlı TR ↔ EN dil geçişi.

## Görsel Özellik ve Kullanım Rehberi

### Akıllı Bakım (Smart Care) & Video Kurgu Koruması
![Akıllı Bakım ve Video Kurgu Koruması](docs/kurulum/ozellikler-akilli-bakim.svg)

### İnteraktif Alan Merceği (Space Lens) & Bulut Koruması
![Alan Merceği Sunburst ve Bulut Koruması](docs/kurulum/alan-mercegi-sunburst.svg)

### 6 Tasarım Teması & Canlı Renk Stüdyosu
![6 Tema ve Canlı Renk Stüdyosu](docs/kurulum/renk-studyosu-ve-guvenlik.svg)

## Rakiplerle Karşılaştırma

| Özellik | Clean My OER v3.0 | CleanMyMac 5 | BleachBit | Pearcleaner / DaisyDisk |
| :--- | :--- | :--- | :--- | :--- |
| Fiyat / Lisans | %100 Ücretsiz (MIT) | Abonelik (~$40+/yıl) | Ücretsiz (GPLv3) | Ücretsiz / $9.99 tek sefer |
| Platform | macOS + Windows (Tek Repo) | Sadece macOS | Windows / Linux | Sadece macOS |
| Görsel Alan Merceği | İnteraktif Sunburst + Sepet | Space Lens | Yok | Sadece DaisyDisk |
| Video Kurgu Koruması | `.prproj`/`.aep`/`.drp` kilitli | Genel tarama | Yok | Yok |
| Tema & Renk Stüdyosu | 6 Tema + Canlı Renk Seçici | Sabit | Klasik sistem UI | Sabit |

## İndirme ve Kurulum

> **`.dmg` ve `.exe` dosyaları nerede?** Kuruluma hazır dosyalar sağ sütundaki **[Releases → Latest → Assets](../../releases/latest)** bölümündedir — yeşil `<> Code → Download ZIP` butonunda **değildir** (orası sadece kaynak kodu indirir).

![Clean My OER .dmg ve .exe Dosyaları Nerede](docs/kurulum/indir-nerede-tr.svg)

### macOS (`.dmg` / `.zip`)
![macOS Kurulum Rehberi](docs/kurulum/macos-kurulum.svg)

### Windows 10 / 11 (`Setup.exe` / `Portable.exe`)
![Windows Kurulum Rehberi](docs/kurulum/windows-kurulum.svg)

## Geliştirici & Derleme Komutları

```bash
# Tüm 21 güvenlik, çökme ve çekirdek testini çalıştır (bağımlılık gerektirmez)
node tests/run_all_tests.mjs

# Native macOS .app, .dmg ve .zip derle (Apple Swift)
bash macos/build_macos_app.sh

# Windows Setup.exe + Portable.exe derle (Electron)
npm install
npm run build:win
```

## Lisans

[MIT](LICENSE) — OER Studio
