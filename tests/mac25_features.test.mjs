/**
 * Clean My OER — Mac25 6 Madde (Madde 2, 6, 7, 8, 9, 10) Birim & Entegrasyon Test Paketi
 * Tüm test verileri yalnızca izole Mac25/TestData/CleanMyOer/ altında oluşturulur.
 * Gerçek kullanıcı dosyalarına ASLA dokunmaz.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { scanSpaceLens, scanAdobeCaches, scanApps, isAdobeProtectedEntry } from '../core/scanners.mjs';
import { cleanAdobeCaches, checkGitHubUpdate, installGitHubUpdate } from '../core/cleaner.mjs';
import { safeMovePath } from '../core/file-ops.mjs';
import { dispatchApi } from '../core/server.mjs';
import { getConfigDir } from '../core/settings.mjs';
import { getLogDir } from '../core/logger.mjs';
import { THEME_PRESETS, ACCENT_SWATCHES } from '../ui/themes.js';
import { I18N } from '../ui/i18n.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const TEST_DATA_ROOT = path.resolve(ROOT_DIR, '..', 'TestData', 'CleanMyOer');

await fsp.mkdir(TEST_DATA_ROOT, { recursive: true });

// ---------------------------------------------------------------------------
// MADDE 2: Üst Çubuk Koşullu Güncelle Butonu & İzole Mac25 OTA Koruması
// ---------------------------------------------------------------------------
test('Madde 2: Üst çubuk Güncelle butonu başlangıçta gizli ve Mac25 izole kipinde canlı OTA kapalı', async () => {
  const html = fs.readFileSync(path.join(ROOT_DIR, 'ui/index.html'), 'utf8');
  const topbar = html.match(/<header class="topbar">[\s\S]*?<\/header>/)?.[0] || '';
  assert.match(topbar, /id="quick-update"[^>]*\bhidden\b/, '#quick-update başlangıçta hidden olmalı');
  assert.equal(topbar.includes('id="mode-badge"'), true);
  assert.equal(topbar.includes('id="btn-quick-theme"'), true);

  const appJs = fs.readFileSync(path.join(ROOT_DIR, 'ui/app.js'), 'utf8');
  assert.equal(appJs.includes('function syncQuickUpdateButton'), true);
  assert.equal(appJs.includes('checkAndSyncTopbarUpdate()'), true);

  const prevIso = process.env.OER_MAC25_ISOLATED;
  const prevCfg = process.env.OER_CONFIG_DIR;
  const prevLog = process.env.OER_LOG_DIR;
  try {
    process.env.OER_MAC25_ISOLATED = '1';
    delete process.env.OER_CONFIG_DIR;
    delete process.env.OER_LOG_DIR;

    assert.equal(getConfigDir().includes('CleanMyOER-Mac25'), true, 'Mac25 config dizini izole olmalı');
    assert.equal(getLogDir().includes('CleanMyOER-Mac25'), true, 'Mac25 log dizini izole olmalı');

    const upd = await checkGitHubUpdate('3.2.0');
    assert.equal(upd.hasUpdate, false);
    assert.equal(upd.updateAvailable, false);
    assert.equal(upd.isolated, true);

    const inst = await installGitHubUpdate('3.2.0');
    assert.equal(inst.ok, false);
    assert.equal(inst.isolated, true);

    const meta = await dispatchApi('GET /api/meta');
    assert.equal(meta.isolated, true);
  } finally {
    if (prevIso === undefined) delete process.env.OER_MAC25_ISOLATED; else process.env.OER_MAC25_ISOLATED = prevIso;
    if (prevCfg === undefined) delete process.env.OER_CONFIG_DIR; else process.env.OER_CONFIG_DIR = prevCfg;
    if (prevLog === undefined) delete process.env.OER_LOG_DIR; else process.env.OER_LOG_DIR = prevLog;
  }
});

// ---------------------------------------------------------------------------
// MADDE 6: Alan Merceği (Space Lens) Kesin Bayt/Boyut Eşleşmesi
// ---------------------------------------------------------------------------
test('Madde 6: Space Lens 7+ katman, 70+ öğe, gizli dosya, symlink ve hardlink ile kesin bayt eşleşmesi sağlar', async () => {
  const fixture = path.join(TEST_DATA_ROOT, 'space-lens-fixture');
  await fsp.rm(fixture, { recursive: true, force: true });
  await fsp.mkdir(fixture, { recursive: true });

  let expectedTotal = 0;

  // 1) 7 katman derinliğinde iç içe klasör (eski maxDepth:4 bunu kesiyordu)
  const deepDir = path.join(fixture, 'deep', 'l2', 'l3', 'l4', 'l5', 'l6', 'l7');
  await fsp.mkdir(deepDir, { recursive: true });
  await fsp.writeFile(path.join(deepDir, 'deep_payload.bin'), Buffer.alloc(12345, 7));
  expectedTotal += 12345;

  // 2) 65 adet üst seviye dosya (eski slice(0, 60) ilk 60'tan sonrasını atlıyordu)
  for (let i = 1; i <= 65; i++) {
    const name = `item_${String(i).padStart(3, '0')}.dat`;
    await fsp.writeFile(path.join(fixture, name), Buffer.alloc(1024, i % 255));
    expectedTotal += 1024;
  }

  // 3) Alfabetik sonda büyük klasör (eski slice(0, 60) yüzünden hiç görülmüyordu!)
  const zBigDir = path.join(fixture, 'zzz_big_folder');
  await fsp.mkdir(zBigDir, { recursive: true });
  await fsp.writeFile(path.join(zBigDir, 'video.bin'), Buffer.alloc(50000, 9));
  expectedTotal += 50000;

  // 4) Gizli dosya
  await fsp.writeFile(path.join(fixture, '.hidden_cache.bin'), Buffer.alloc(4096, 3));
  expectedTotal += 4096;

  // 5) Hardlink (tek kez sayılmalı!)
  const hlDir = path.join(fixture, 'hardlinks');
  await fsp.mkdir(hlDir, { recursive: true });
  const hlOriginal = path.join(hlDir, 'orig.bin');
  const hlCopy = path.join(hlDir, 'link.bin');
  await fsp.writeFile(hlOriginal, Buffer.alloc(8192, 5));
  await fsp.link(hlOriginal, hlCopy);
  expectedTotal += 8192;

  // 6) Döngüsel symlink (takip edilmemeli, sıfır bayt sayılmalı)
  await fsp.symlink(zBigDir, path.join(fixture, 'loop_link'));

  const result = await scanSpaceLens(fixture, { limit: 30 });
  assert.equal(result.truncated, false, 'Sentetik testte kırpma olmamalı');
  assert.equal(result.totalBytes, expectedTotal, `Toplam bayt birebir eşleşmeli (${result.totalBytes} !== ${expectedTotal})`);

  const zEntry = result.entries.find((e) => e.name === 'zzz_big_folder');
  assert.ok(zEntry, '60 öğeden sonraki zzz_big_folder listede yer almalı');
  assert.equal(zEntry.bytes, 50000);

  const deepEntry = result.entries.find((e) => e.name === 'deep');
  assert.ok(deepEntry, '7 katman derinliğindeki deep klasörü ölçülmeli');
  assert.equal(deepEntry.bytes, 12345);

  const hlEntry = result.entries.find((e) => e.name === 'hardlinks');
  assert.ok(hlEntry, 'hardlinks klasörü ölçülmeli');
  assert.equal(hlEntry.bytes, 8192, 'Hardlink çift sayılmamalı');

  const visibleSum = result.entries.reduce((s, e) => s + e.bytes, 0);
  assert.equal(visibleSum + result.otherBytes, result.totalBytes, 'Görünür öğeler + diğer öğeler toplam bayta eşit olmalı');

  await fsp.rm(fixture, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// MADDE 7: Cleaner Arayüz İyileştirmeleri (8 Vurgu Rengi, Tema, TR/EN, Filtre)
// ---------------------------------------------------------------------------
test('Madde 7: 6 tema, 8 vurgu rengi, TR/EN sözlüğü ve efektif arayüz bileşenleri eksiksiz', () => {
  assert.equal(Object.keys(THEME_PRESETS).length, 6);
  assert.equal(ACCENT_SWATCHES.length, 8, '8 hızlı vurgu rengi paleti olmalı');
  const modes = new Set(Object.values(THEME_PRESETS).map((t) => t.mode));
  assert.equal(modes.has('dark') && modes.has('light'), true, 'Açık ve koyu temalar korunmalı');
  assert.ok(I18N.tr.nav.apps && I18N.en.nav.apps);

  const appJs = fs.readFileSync(path.join(ROOT_DIR, 'ui/app.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT_DIR, 'ui/styles.css'), 'utf8');
  assert.equal(appJs.includes('cat-search'), true, 'Kategori arama kutusu mevcut olmalı');
  assert.equal(appJs.includes('cat-sel-summary'), true, 'Canlı seçim özeti mevcut olmalı');
  assert.equal(appJs.includes('apps-sort'), true, 'Uygulama sıralama seçici mevcut olmalı');
  assert.equal(css.includes('.card-interactive'), true, 'Etkileşimli KPI kart stili mevcut olmalı');
});

// ---------------------------------------------------------------------------
// MADDE 8: Adobe Önbelleklerinin Güvenli Silinmesi (.prproj/.aep/.psd/.ai Korunur)
// ---------------------------------------------------------------------------
test('Madde 8: Adobe önbellekleri silinir, aktif proje (.prproj/.aep/.psd/.ai), preset ve medya korunur', async () => {
  const fixture = path.join(TEST_DATA_ROOT, 'adobe-cache-fixture');
  await fsp.rm(fixture, { recursive: true, force: true });

  const mediaCache = path.join(fixture, 'Common', 'Media Cache Files');
  const aeCache = path.join(fixture, 'Caches', 'Adobe', 'After Effects', '24.0');
  const presetsDir = path.join(aeCache, 'Presets');
  await fsp.mkdir(mediaCache, { recursive: true });
  await fsp.mkdir(presetsDir, { recursive: true });

  // Silinebilir önbellek dosyaları
  const c1 = path.join(mediaCache, 'clip_01.cfa');
  const c2 = path.join(mediaCache, 'clip_01.pek');
  const c3 = path.join(aeCache, 'frame_001.aecache');
  await fsp.writeFile(c1, Buffer.alloc(16384, 1));
  await fsp.writeFile(c2, Buffer.alloc(8192, 2));
  await fsp.writeFile(c3, Buffer.alloc(32768, 3));

  // Korunması ZORUNLU dosyalar (yanlışlıkla aynı ağaçta olsalar bile!)
  const p1 = path.join(mediaCache, 'Reklam_Final.prproj');
  const p2 = path.join(aeCache, 'Intro_Anim.aep');
  const p3 = path.join(aeCache, 'Poster.psd');
  const p4 = path.join(aeCache, 'Logo.ai');
  const p5 = path.join(mediaCache, 'Ham_Cekim.mp4');
  const p6 = path.join(presetsDir, 'Ozel_Efekt.ffx');
  for (const pf of [p1, p2, p3, p4, p5, p6]) {
    await fsp.writeFile(pf, 'KORUNAN_PROJE_VERISI');
  }

  assert.equal(isAdobeProtectedEntry(p1, false), true);
  assert.equal(isAdobeProtectedEntry(presetsDir, true), true);
  assert.equal(isAdobeProtectedEntry(c1, false), false);

  const targets = [
    { id: 'test_adobe_media', name: 'Adobe Media Cache Files', path: mediaCache, safe: true, vendor: 'adobe' },
    { id: 'test_ae_cache', name: 'After Effects Disk Önbelleği', path: aeCache, safe: true, vendor: 'adobe' },
  ];

  const scan = await scanAdobeCaches({ targets });
  assert.equal(scan.totalBytes, 16384 + 8192 + 32768);
  assert.equal(scan.protectedSkippedCount >= 5, true, 'Korunan proje/preset/medya dosyaları tespit edilmeli');

  const prevCfg = process.env.OER_CONFIG_DIR;
  process.env.OER_CONFIG_DIR = path.join(fixture, '_cfg');
  try {
    const cleanRes = await cleanAdobeCaches([mediaCache, aeCache], { dryRun: false, mode: 'permanent' });
    assert.equal(cleanRes.cleanedCount, 3, '3 önbellek dosyası silinmeli');
    assert.equal(fs.existsSync(c1), false);
    assert.equal(fs.existsSync(c2), false);
    assert.equal(fs.existsSync(c3), false);

    // Tüm proje, medya ve preset dosyaları %100 yerinde kalmalı!
    for (const pf of [p1, p2, p3, p4, p5, p6]) {
      assert.equal(fs.existsSync(pf), true, `Korunan dosya silinmemeliydi: ${pf}`);
    }
  } finally {
    if (prevCfg === undefined) delete process.env.OER_CONFIG_DIR; else process.env.OER_CONFIG_DIR = prevCfg;
  }

  await fsp.rm(fixture, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// MADDE 9: Güvenli Atomik Taşıma (EXDEV Fallback + SHA-256 Doğrulama + Rollback)
// ---------------------------------------------------------------------------
test('Madde 9: safeMovePath aynı disk, EXDEV kopyala+doğrula+sil, boşluklu yol ve hata anında rollback sağlar', async () => {
  const fixture = path.join(TEST_DATA_ROOT, 'move-fixture');
  await fsp.rm(fixture, { recursive: true, force: true });

  // 1) Boşluklu ve Türkçe karakterli klasör ağacını EXDEV fallback ile taşıma
  const srcFolder = path.join(fixture, 'Kaynak Klasör ŞĞÜ');
  const nestedDir = path.join(srcFolder, 'Alt Klasör 01');
  await fsp.mkdir(nestedDir, { recursive: true });
  const payload = Buffer.from('Clean My OER güvenli atomik taşıma doğrulama içeriği 2026');
  await fsp.writeFile(path.join(nestedDir, 'veri dosyası.txt'), payload);
  await fsp.symlink('veri dosyası.txt', path.join(nestedDir, 'bag.txt'));

  const destFolder = path.join(fixture, 'Yeni Hedef', 'Taşınan Klasör ŞĞÜ');
  const res = await safeMovePath(srcFolder, destFolder, { forceCrossDevice: true });
  assert.equal(res.ok, true);
  assert.equal(res.method, 'cross-device-verified');
  assert.equal(res.verifiedFiles, 1);
  assert.equal(res.verifiedBytes, payload.length);
  assert.equal(fs.existsSync(srcFolder), false, 'Doğrulama sonrası kaynak temizlenmeli');
  assert.deepEqual(await fsp.readFile(path.join(destFolder, 'Alt Klasör 01', 'veri dosyası.txt')), payload);
  const linkStat = await fsp.lstat(path.join(destFolder, 'Alt Klasör 01', 'bag.txt'));
  assert.equal(linkStat.isSymbolicLink(), true, 'Symlink hedefe çözülmeden korunmalı');

  // 2) Rollback testi: commit öncesi hata olursa kaynak dosya ASLA silinmez ve kısmi staging temizlenir
  const rbSrc = path.join(fixture, 'rollback_src.dat');
  const rbDest = path.join(fixture, 'rollback_dst.dat');
  await fsp.writeFile(rbSrc, Buffer.alloc(4096, 88));
  await assert.rejects(
    () => safeMovePath(rbSrc, rbDest, {
      forceCrossDevice: true,
      beforeCommit: () => { throw new Error('Simüle edilen disk kesintisi'); },
    }),
    /Simüle edilen disk kesintisi/
  );
  assert.equal(fs.existsSync(rbSrc), true, 'Hata anında kaynak dosya korunmalı');
  assert.equal(fs.existsSync(rbDest), false, 'Hata anında hedef oluşmamalı');
  const leftovers = (await fsp.readdir(fixture)).filter((n) => n.includes('.oer-move-'));
  assert.equal(leftovers.length, 0, 'Kısmi staging dosyası rollback ile temizlenmeli');

  // 3) Hedef çakışmasında uniqueOnConflict benzersiz isim üretir
  const cSrc = path.join(fixture, 'dup.txt');
  const cDest = path.join(fixture, 'existing.txt');
  await fsp.writeFile(cSrc, 'yeni');
  await fsp.writeFile(cDest, 'eski');
  const uniqRes = await safeMovePath(cSrc, cDest, { uniqueOnConflict: true });
  assert.equal(uniqRes.ok, true);
  assert.notEqual(uniqRes.dest, cDest);
  assert.equal(await fsp.readFile(cDest, 'utf8'), 'eski');
  assert.equal(await fsp.readFile(uniqRes.dest, 'utf8'), 'yeni');

  // 4) Klasör kendi alt klasörüne taşınamaz
  await assert.rejects(
    () => safeMovePath(destFolder, path.join(destFolder, 'ic_hedef')),
    /kendi alt klasörüne taşınamaz/
  );

  await fsp.rm(fixture, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// MADDE 10: Her Programın Kapladığı Alan ve Cache Belleğini Ayrı Hesaplama
// ---------------------------------------------------------------------------
test('Madde 10: scanApps her program için uygulama paketi, cache belleği, destek ve toplam alanı kesin hesaplar', async () => {
  const fixture = path.join(TEST_DATA_ROOT, 'apps-fixture');
  await fsp.rm(fixture, { recursive: true, force: true });

  const appDirs = path.join(fixture, 'Applications');
  const cacheDirs = path.join(fixture, 'Library', 'Caches');
  const supportDirs = path.join(fixture, 'Library', 'Application Support');
  await fsp.mkdir(appDirs, { recursive: true });
  await fsp.mkdir(cacheDirs, { recursive: true });
  await fsp.mkdir(supportDirs, { recursive: true });

  // Uygulama 1: VideoStudio.app (Info.plist Bundle ID + Caches + Support + Support/Cache)
  const app1 = path.join(appDirs, 'VideoStudio.app', 'Contents');
  await fsp.mkdir(path.join(app1, 'MacOS'), { recursive: true });
  const plist1 = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.test.videostudio</string></dict></plist>`;
  await fsp.writeFile(path.join(app1, 'Info.plist'), plist1, 'utf8');
  const plist1Bytes = Buffer.byteLength(plist1, 'utf8');
  await fsp.writeFile(path.join(app1, 'MacOS', 'VideoStudio'), Buffer.alloc(40000, 1));
  const expectedApp1Bytes = plist1Bytes + 40000;

  // VideoStudio Cache (Caches/com.test.videostudio + Application Support/VideoStudio/Cache)
  const app1CacheDir = path.join(cacheDirs, 'com.test.videostudio');
  await fsp.mkdir(app1CacheDir, { recursive: true });
  await fsp.writeFile(path.join(app1CacheDir, 'render.cache'), Buffer.alloc(25000, 2));

  const app1SupDir = path.join(supportDirs, 'VideoStudio');
  await fsp.mkdir(path.join(app1SupDir, 'Cache'), { recursive: true });
  await fsp.writeFile(path.join(app1SupDir, 'Cache', 'thumbs.bin'), Buffer.alloc(10000, 3));
  await fsp.writeFile(path.join(app1SupDir, 'settings.db'), Buffer.alloc(5000, 4));
  const expectedApp1Cache = 25000 + 10000;
  const expectedApp1Support = 5000;

  // Uygulama 2: PhotoMaker.app (sadece uygulama paketi, cache yok)
  const app2 = path.join(appDirs, 'PhotoMaker.app', 'Contents', 'MacOS');
  await fsp.mkdir(app2, { recursive: true });
  await fsp.writeFile(path.join(app2, 'PhotoMaker'), Buffer.alloc(15000, 5));

  const res = await scanApps({
    appDirs: [appDirs],
    cacheDirs: [cacheDirs],
    supportDirs: [supportDirs],
    containersDir: null,
  });

  assert.equal(res.apps.length, 2);
  // Toplam alana göre sıralı (VideoStudio > PhotoMaker)
  assert.equal(res.apps[0].name, 'VideoStudio');
  assert.equal(res.apps[0].appBytes, expectedApp1Bytes);
  assert.equal(res.apps[0].cacheBytes, expectedApp1Cache);
  assert.equal(res.apps[0].supportBytes, expectedApp1Support);
  assert.equal(res.apps[0].totalBytes, expectedApp1Bytes + expectedApp1Cache + expectedApp1Support);
  assert.equal(res.apps[0].cachePaths.length, 2);

  assert.equal(res.apps[1].name, 'PhotoMaker');
  assert.equal(res.apps[1].appBytes, 15000);
  assert.equal(res.apps[1].cacheBytes, 0);
  assert.equal(res.apps[1].totalBytes, 15000);

  assert.equal(res.totalAppBytes, expectedApp1Bytes + 15000);
  assert.equal(res.totalCacheBytes, expectedApp1Cache);
  assert.equal(res.totalBytes, expectedApp1Bytes + expectedApp1Cache + expectedApp1Support + 15000);

  await fsp.rm(fixture, { recursive: true, force: true });
});
