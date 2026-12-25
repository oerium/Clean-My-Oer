<p align="right">
  <a href="README.md">🇬🇧 English</a> | <strong>🇹🇷 Türkçe</strong>
</p>

# Clean My OER

> Eski adı: *OER Temizlik Robotu*. Kurulu sürümler kendiliğinden yeni ada geçer.

**macOS (Apple Silicon & Intel)** ve **Windows 10/11 (64-bit)** için sıfırdan yeniden tasarlanmış, %100 yerel, açık kaynaklı ve yüksek güvenlikli sistem temizleme, **Alan Merceği (Space Lens)** ve bakım uygulaması (`oerium/Clean-My-Oer`).

> **%100 Ücretsiz ($0) · Reklamsız · Telemetrisiz · MIT Lisanslı · Sürüm `v3.2.1`**

![Clean My OER Alan Merceği — Organik Cam Küre Balonlar (Koyu ve Açık Tema)](docs/kurulum/alan-mercegi-balonlar.png)

---

## `v3.2.1` Yenilikleri

- **Yeniden Tasarlanan Organik Alan Merceği (Balonlar & Liste):** Boyuta orantılı çakışmasız mor/indigo/petrol/okyanus yarı saydam cam küreler, net SVG vektör ikonlar (0 emoji), tek tıkla klasör içine girme, tıklanabilir breadcrumb, küçük öğeler için `Diğer` grubu, dosyalarda kompakt aksiyon menüsü (`Finder'da Göster` + Sepet) ve Başlangıç Diski kapsamı ile **Ölçülmeyen / Sistem** alanının ayrı gösterimi.
- **Kompakt Açılır Asistan Sayacı:** Ana ekrandaki büyük kart kaldırılarak üst çubukta yer kaplamayan açılır öneri/bildirim sayacına dönüştürüldü.
- **Sınırsız Benzer Fotoğraflar & Benzer Videolar:** Tüm yerel disk ve harici SSD'lerde (yeni takılan SSD algılama, ilerleme/iptal ve bulut dosyalarını indirmeme korumasıyla) **macOS ImageIO/AVFoundation** (`MediaFingerprint` Universal) ve **Windows yerleşik `System.Drawing`** dHash taraması.
- **Diskler Arası Birebir Kopyalar (3 Aşamalı SHA-256) & Onaylı SSD Hız Testi:** Farklı diskler arasında en az bir kopyayı koruyarak birebir kopya temizliği ve açık onaylı SSD okuma/yazma hız testi.
- **Kurguya Hazırlan & Stüdyo Araçları:** RAM, yoğun açık uygulamalar (macOS ve Windows), Adobe önbellek yaşı, render kilidi, kaynak/cache/çıktı disk eşlemesi, eski render adayları ve doğrulanmış Çöp Kutusu geri alma.
- **Sistem / Açık / Koyu Tema & 5 Bölümlü Arayüz:** Otomatik sistem teması uyumu, koşullu Güncelleme düğmesi ve **81 otomatik test** (42 birim/regresyon + 39 güvenlik/entegrasyon).

## Öne Çıkan Özellikler

- **Akıllı Bakım (Smart Care):** Tek tıkla **0–100 Sağlık Skoru**, tıklanabilir Başlangıç Diski halkası/Kullanılan satırı → Alan Merceği, canlı Disk/RAM/Güvenlik Kalkanı özeti ve güvenli önbellek temizliği.
- **İnteraktif Alan Merceği (Organik Balonlar + Liste) + Toplama Sepeti:** Diski görsel olarak inceleyin, klasörlere tek tıkla girin, **+ Sepet** ile toplayın ve silmeden önce her yolu kontrol edin.
- **Kurgu & Render Kalıntı Temizliği:** Adobe Media Cache, Peak Files, After Effects disk önbelleği, CapCut ve DaVinci önbelleklerini temizlerken orijinal **`.prproj`, `.aep`, `.drp`, `.psd`, `.ai` ve `.fcpxml` proje dosyalarını çekirdek düzeyinde kilitli tutar**.
- **6 Tasarım Teması + Sistem/Açık/Koyu + Canlı Renk Stüdyosu:** *Obsidyen Zümrüt*, *Kuzey Aydınlık*, *Gece Okyanusu*, *Kurgu Stüdyosu*, *Ametist Kadife* ve *Minimal Kağıt* temalarına ek olarak otomatik **WCAG AA kontrast korumalı** özel renk seçici.
- **Derin Uygulama Kaldırıcı & Sistem Bakımı:** Her programın uygulama paketi, önbellek (cache) ve destek alanını ayrı gösterir; güvenli temizlenebilir önbellekler ile korunan eklenti/ayarları ayırır.
- **Büyük & SHA-256 Kopya Dosya Bulucu (Bulut Korumalı):** SHA-256 parmak iziyle birebir kopyaları bulur; APFS `SF_DATALESS` ve Windows `FILE_ATTR_UNPINNED` korumasıyla **iCloud Drive, Google Drive ve OneDrive çevrimdışı dosyalarını asla indirtmez**.
- **Güvenlik Öncelikli Mimari:** Varsayılan geri alınabilir **Çöp Kutusu** kipi, **Simülasyon (Dry-Run)** modu, **Korunan Klasörler (Whitelist)**, tam yol + boyut önizleme modalı (`Escape` ile iptal), 256-bit CSPRNG + sabit zamanlı doğrulama, DNS Rebinding ve CSRF koruması, sıfır kabuk enjeksiyonu (`execFile`) ve Ayarlar içinden canlı TR ↔ EN dil geçişi.

## Görsel Özellik ve Kullanım Rehberi

### Animasyonlu Genel Bakış
![Clean My OER Animasyonlu Tanıtım](docs/kurulum/clean-my-oer-demo.gif)

### Akıllı Bakım (Smart Care) & Video Kurgu Koruması
![Akıllı Bakım ve Video Kurgu Koruması](docs/kurulum/ozellikler-akilli-bakim.svg)

### 6 Tasarım Teması & Canlı Renk Stüdyosu
![6 Tema ve Canlı Renk Stüdyosu](docs/kurulum/renk-studyosu-ve-guvenlik.svg)

## Rakiplerle Karşılaştırma

| Özellik | Clean My OER v3.2.1 | CleanMyMac 5 | BleachBit | Pearcleaner / DaisyDisk |
| :--- | :--- | :--- | :--- | :--- |
| Fiyat / Lisans | %100 Ücretsiz (MIT) | Abonelik (~$40+/yıl) | Ücretsiz (GPLv3) | Ücretsiz / $9.99 tek sefer |
| Platform | macOS + Windows (Tek Repo) | Sadece macOS | Windows / Linux | Sadece macOS |
| Görsel Alan Merceği | Organik Cam Balonlar + Liste + Sepet | Space Lens | Yok | Sadece DaisyDisk |
| Benzer Medya & Kurgu | Benzer Foto/Video + SSD Testi + Kurguya Hazırlan | Sınırlı | Yok | Yok |
| Video Kurgu Koruması | `.prproj`/`.aep`/`.drp`/`.psd` kilitli | Genel tarama | Yok | Yok |
| Tema & Renk Stüdyosu | 6 Tema + Sistem/Açık/Koyu + Özel Renk | Sabit | Klasik sistem UI | Sabit |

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
