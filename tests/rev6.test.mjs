import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { EventEmitter } from 'node:events';

const execFileAsync = promisify(execFile);

const TMP = await fsp.mkdtemp(path.join(os.tmpdir(), 'clean-rev6-'));
process.env.OER_CONFIG_DIR = path.join(TMP, 'cfg');
process.env.OER_LOG_DIR = path.join(TMP, 'logs');
process.env.OER_MAC25_ISOLATED = '1';

const {
  listAccessibleVolumes,
  scanSimilarPhotosRev6,
  cancelPhotoScan,
  scanSimilarVideos,
  scanCrossDiskDuplicates,
  runSsdBenchmark,
  prepareForEditing,
  scanOldRenderCandidates,
  getAssistantInsights,
  findMediaFingerprintHelper,
  resolveVerifiedMediaStream,
} = await import('../core/rev6.mjs');
const { saveSettings, loadSettings } = await import('../core/settings.mjs');
const { dispatchApi, createRequestHandler } = await import('../core/server.mjs');
const { resolveEffectiveSurfaceMode } = await import('../ui/themes.js');

// 1. Benzer Fotoğraflar: 120 sınırının kalkması, alt dizinler, yeni SSD algılama, bulut koruması, erişilemeyen raporlama, iptal
test('1. Benzer Fotoğraflar: >120 dosya + alt dizinler + bulut atlama + yeni SSD algılama + iptal', async () => {
  const diskA = path.join(TMP, 'diskA');
  const diskB = path.join(TMP, 'diskB');
  const nested = path.join(diskA, '2026', 'sub');
  const locked = path.join(diskA, 'locked_dir');
  await fsp.mkdir(nested, { recursive: true });
  await fsp.mkdir(diskB, { recursive: true });
  await fsp.mkdir(locked, { recursive: true });

  // 135 benzersiz sentetik PNG + 2 birebir kopya + 1 bulut placeholder
  const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0x07, 0x80, 0, 0, 0x04, 0x38]);
  for (let i = 0; i < 135; i++) {
    await fsp.writeFile(path.join(nested, `img_${String(i).padStart(3, '0')}.png`), Buffer.concat([pngHeader, Buffer.from(`unique-${i}`)]));
  }
  const dupPayload = Buffer.concat([pngHeader, Buffer.from('EXACT-PHOTO-PAYLOAD')]);
  await fsp.writeFile(path.join(diskA, 'shot_01.png'), dupPayload);
  await fsp.writeFile(path.join(diskB, 'shot_01_backup.png'), dupPayload);
  await fsp.writeFile(path.join(diskA, '.vacation.jpg.icloud'), 'cloud-stub');

  // Yeni SSD algılama
  const vol1 = await listAccessibleVolumes({ knownPaths: [diskA] }, {
    listVolumes: async () => [
      { id: 'a', name: 'DiskA', path: diskA, external: false, freeBytes: 1e11 },
      { id: 'b', name: 'FastSSD', path: diskB, external: true, freeBytes: 5e11 },
    ],
  });
  assert.equal(vol1.newlyMounted.length, 1);
  assert.equal(vol1.newlyMounted[0].name, 'FastSSD');

  const res = await scanSimilarPhotosRev6({ roots: [diskA, diskB], allowZeroBlockSynthetic: true });
  assert.equal(res.ok, true);
  assert.equal(res.limitRemoved, true);
  assert.equal(res.scannedFiles, 137, '120 dosya sınırı kaldırılmış olmalı (137 fotoğraf tarandı)');
  assert.equal(res.cloudSkippedCount >= 1, true, 'Bulut placeholder atlanmalı ve sayılmalı');
  assert.equal(res.groupCount >= 1, true, 'DiskA + DiskB birebir kopyası bulunmalı');
  assert.equal(res.autoSelectDisabled, true);
  assert.equal(res.autoDeleteDisabled, true);

  // İptal testi
  const cancelRes = cancelPhotoScan('nonexistent-job');
  assert.equal(cancelRes.ok, false);
});

// 2 & 3. Renk Stüdyosu, Sistem Teması Takibi ve Apple Anahtarları / Yuvarlak Menüler
test('2 & 3. Sistem teması (surfaceMode: system) kalıcı kaydedilir ve UI/CSS bileşenleri mevcuttur', () => {
  saveSettings({ surfaceMode: 'system', themePreset: 'amethyst-velvet', customColors: { enabled: true, accentPrimary: '#8B5CF6' } });
  const loaded = loadSettings();
  assert.equal(loaded.surfaceMode, 'system');
  assert.equal(loaded.themePreset, 'amethyst-velvet');
  assert.equal(loaded.customColors.accentPrimary, '#8B5CF6');

  const css = fs.readFileSync(path.resolve('ui/compact.css'), 'utf8');
  const themesJs = fs.readFileSync(path.resolve('ui/themes.js'), 'utf8');
  assert.equal(css.includes('.apple-switch'), true);
  assert.equal(css.includes('.rev6-select'), true);
  assert.equal(css.includes(':focus-visible'), true);
  assert.equal(themesJs.includes('prefers-color-scheme: dark'), true);
  assert.equal(themesJs.includes('bindSystemThemeWatcher'), true);
});

// 4. Benzer Video Bulucu: ADAPTERSIZ gerçek AVFoundation kare karşılaştırma (aynı süre/çözünürlük farklı sahne EŞLEŞMEZ, yeniden kodlanan aynı sahne EŞLEŞİR!)
test('4. Benzer Video Bulucu (adaptersız gerçek AVFoundation): aynı süre/çözünürlük farklı görüntü eşleşmez, yeniden kodlanan aynı içerik eşleşir', async () => {
  const helper = findMediaFingerprintHelper();
  assert.ok(helper, 'bin/MediaFingerprint ikilisi mevcut ve çalıştırılabilir olmalı');

  const vDir = path.join(TMP, 'videos_real');
  await fsp.mkdir(vDir, { recursive: true });
  const barsHigh = path.join(vDir, 'scene_bars_high.avi');
  const barsLow = path.join(vDir, 'reencoded_different_name.avi');
  const checkerSameSpec = path.join(vDir, 'scene_bars_fake_same_spec.avi');

  // Aynı süre (2.0s) ve aynı çözünürlük (160x120) ama:
  // barsHigh + barsLow = aynı görsel içerik (farklı sıkıştırma kalitesi %95 vs %35 -> farklı dosya boyutu/byte)
  // checkerSameSpec = tamamen farklı görsel içerik (aynı 2.0s, aynı 160x120, benzer ad!)
  await execFileAsync(helper, ['--gen-test-video', barsHigh, 'bars', '95']);
  await execFileAsync(helper, ['--gen-test-video', barsLow, 'bars', '35']);
  await execFileAsync(helper, ['--gen-test-video', checkerSameSpec, 'checker', '95']);

  // ADAPTERSIZ gerçek çağrı!
  const res = await scanSimilarVideos({ roots: [vDir] });
  assert.equal(res.ok, true);
  assert.equal(res.scannedVideos, 3);
  assert.equal(res.groupCount, 1, 'Yalnızca yeniden kodlanan aynı içerik (barsHigh + barsLow) eşleşmeli');
  const matchedNames = res.groups[0].items.map((x) => x.name).sort();
  assert.deepEqual(matchedNames, ['reencoded_different_name.avi', 'scene_bars_high.avi']);
  assert.equal(matchedNames.includes('scene_bars_fake_same_spec.avi'), false, 'Aynı süre/çözünürlük farklı görüntü ASLA eşleşmemeli');
  assert.equal(res.groups[0].items[0].width, 160);
  assert.equal(res.groups[0].items[0].height, 120);
  assert.match(res.groups[0].items[0].streamUrl, /^\/api\/rev6\/media\/stream\?id=[a-f0-9]{64}$/);
  assert.equal(res.autoDeleteDisabled, true);

  // HTTP Range (206 Partial Content) video akışı testi (WKWebView uyumu, file:// yok)
  const streamId = res.groups[0].items[0].streamUrl.split('id=')[1];
  assert.equal(Boolean(resolveVerifiedMediaStream(streamId)), true);
  const handler = createRequestHandler({ token: 'test-token', getPort: () => 48999 });
  const mockReq = Object.assign(new EventEmitter(), {
    method: 'GET',
    url: `/api/rev6/media/stream?id=${streamId}`,
    headers: { host: '127.0.0.1:48999', range: 'bytes=0-63' },
  });
  let statusCode = 0;
  let respHeaders = {};
  const chunks = [];
  await new Promise((resolve) => {
    const mockRes = Object.assign(new EventEmitter(), {
      writeHead(code, hdrs) { statusCode = code; respHeaders = hdrs || {}; },
      write(c) { chunks.push(Buffer.from(c)); return true; },
      end(c) { if (c) chunks.push(Buffer.from(c)); resolve(); },
    });
    handler(mockReq, mockRes);
  });
  assert.equal(statusCode, 206);
  assert.equal(respHeaders['Accept-Ranges'], 'bytes');
  assert.equal(Buffer.concat(chunks).length, 64);
});

// 4b. Adaptersız Gerçek ImageIO Fotoğraf dHash Testi (isimle yanlış eşleme yok, yeniden boyutlandırılmış aynı desen eşleşir)
test('4b. Benzer Fotoğraflar (adaptersız gerçek ImageIO dHash): aynı isimli farklı desen eşleşmez, farklı isimli yeniden boyutlandırılmış aynı desen eşleşir', async () => {
  const pDir = path.join(TMP, 'photos_real_bmp');
  await fsp.mkdir(pDir, { recursive: true });

  function makeBmp(w, h, fn) {
    const rowStride = Math.ceil((w * 3) / 4) * 4;
    const pixelBytes = rowStride * h;
    const buf = Buffer.alloc(54 + pixelBytes);
    buf.write('BM', 0);
    buf.writeUInt32LE(54 + pixelBytes, 2);
    buf.writeUInt32LE(54, 10);
    buf.writeUInt32LE(40, 14);
    buf.writeInt32LE(w, 18);
    buf.writeInt32LE(h, 22);
    buf.writeUInt16LE(1, 26);
    buf.writeUInt16LE(24, 28);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const [r, g, b] = fn(x, y, w, h);
        const off = 54 + y * rowStride + x * 3;
        buf[off] = b; buf[off + 1] = g; buf[off + 2] = r;
      }
    }
    return buf;
  }

  // Aynı yatay parlaklık gradyanı (soldan sağa) — biri 64x64, diğeri 32x32, tamamen farklı adlar
  const gradFn = (x, y, w) => { const v = Math.floor((x / w) * 255); return [v, v, v]; };
  // Ters gradyan (sağdan sola) — aynı isim kökü ("sunset_copy.bmp") ama farklı görüntü!
  const invFn = (x, y, w) => { const v = 255 - Math.floor((x / w) * 255); return [v, v, v]; };

  await fsp.writeFile(path.join(pDir, 'sunset.bmp'), makeBmp(64, 64, gradFn));
  await fsp.writeFile(path.join(pDir, 'totally_other_name.bmp'), makeBmp(32, 32, gradFn));
  await fsp.writeFile(path.join(pDir, 'sunset_copy.bmp'), makeBmp(64, 64, invFn));

  const res = await scanSimilarPhotosRev6({ roots: [pDir], allowZeroBlockSynthetic: true });
  assert.equal(res.ok, true);
  assert.equal(res.groupCount, 1, 'Yalnızca görsel pikselleri aynı olan (sunset + totally_other_name) eşleşmeli');
  const names = res.groups[0].items.map((x) => x.name).sort();
  assert.deepEqual(names, ['sunset.bmp', 'totally_other_name.bmp']);
  assert.equal(names.includes('sunset_copy.bmp'), false, 'Aynı isim köklü farklı görüntü ASLA eşleşmemeli');
});

// 5. Diskler Arası Birebir Kopyalar (3 aşamalı + en az 1 kopya koruma)
test('5. Diskler Arası Birebir Kopyalar: 3 aşamalı SHA-256 doğrulama ve mustKeepAtLeastOne', async () => {
  const d1 = path.join(TMP, 'xd1');
  const d2 = path.join(TMP, 'xd2');
  await fsp.mkdir(d1, { recursive: true });
  await fsp.mkdir(d2, { recursive: true });
  await fsp.writeFile(path.join(d1, 'master.mov'), 'SAME-MASTER-MEDIA-CONTENT-123456');
  await fsp.writeFile(path.join(d2, 'copy_master.mov'), 'SAME-MASTER-MEDIA-CONTENT-123456');
  await fsp.writeFile(path.join(d1, 'only_d1.mov'), 'UNIQUE-D1');

  const singleErr = await scanCrossDiskDuplicates({ roots: [d1] });
  assert.equal(singleErr.ok, false);

  const res = await scanCrossDiskDuplicates({ roots: [d1, d2] });
  assert.equal(res.ok, true);
  assert.equal(res.groupCount, 1);
  assert.equal(res.mustKeepAtLeastOne, true);
  assert.equal(res.groups[0].files.length, 2);
  assert.equal(res.groups[0].sha256.length, 64);
});

// 6. SSD Hız Testi: onaysız ret, izole ret, boş alan koruması, sentetik başarı + geçici dosya kaldırma
test('6. SSD Hız Testi: açık onay, izole koruma, boş alan koruması ve geçici dosyanın güvenle kaldırılması', async () => {
  const benchDir = path.join(TMP, 'ssd_bench');
  await fsp.mkdir(benchDir, { recursive: true });

  // Onaysız ret
  const noConf = await runSsdBenchmark({ targetDir: benchDir, sizeMb: 1 });
  assert.equal(noConf.ok, false);
  assert.equal(noConf.requiresConfirmation, true);

  // İzole kipte istemciden gelen allowSyntheticDir bayrağı ASLA korumayı aşamaz!
  const clientBypassAttempt = await dispatchApi('POST /api/rev6/ssd/benchmark', {
    targetDir: benchDir,
    sizeMb: 1,
    confirmed: true,
    allowSyntheticDir: true,
  });
  assert.equal(clientBypassAttempt.ok, false);
  assert.equal(clientBypassAttempt.isolated, true);

  // Boş alan koruması reddi
  const lowSpace = await runSsdBenchmark(
    { targetDir: benchDir, sizeMb: 1, confirmed: true },
    { __internalAllowSyntheticTest: true, getFreeBytes: async () => 10 * 1024 * 1024 }
  );
  assert.equal(lowSpace.ok, false);
  assert.equal(lowSpace.insufficientSpace, true);

  // Sentetik dizinde 1 MB güvenli test + otomatik kaldırma
  const okBench = await runSsdBenchmark(
    { targetDir: benchDir, sizeMb: 1, confirmed: true },
    { __internalAllowSyntheticTest: true, getFreeBytes: async () => 10 * 1024 * 1024 * 1024 }
  );
  assert.equal(okBench.ok, true);
  assert.equal(okBench.writeMBps > 0, true);
  assert.equal(okBench.readMBps > 0, true);
  assert.equal(okBench.cleanedUp, true);
  assert.equal(fs.existsSync(okBench.tempFile), false, 'Geçici test dosyası işlem sonunda kesinlikle kaldırılmalı');
});

// 7. Kurguya Hazırlan: tek düğme salt-okunur analiz, otomatik işlem yok
test('7. Kurguya Hazırlan: RAM, açık uygulamalar, Adobe önbelleği, disk eşlemesi ve render alanı', async () => {
  const res = await prepareForEditing(
    { sourcePath: TMP, cachePath: TMP, outputPath: TMP },
    {
      readRamSnapshot: async () => ({
        memoryPressure: 'warn', swapUsedBytes: 1e9, swapTotalBytes: 2e9,
        usedBytes: 12e9, freeBytes: 4e9, totalBytes: 16e9, purgeSupported: true, requiresPrivilege: true,
      }),
      listRunningApps: async () => [{ name: 'Chrome', memBytes: 2e9 }],
      adobeCacheRoots: [],
      getProcessList: async () => [],
    }
  );
  assert.equal(res.ok, true);
  assert.equal(res.readOnly, true);
  assert.equal(res.noAutoActions, true);
  assert.equal(res.heavyApps.length, 1);
  assert.equal(res.heavyApps[0].name, 'Chrome');
  assert.equal(res.heavyApps[0].memBytes, 2e9);
  assert.ok(res.renderDisk && res.renderDisk.path && res.renderDisk.freeBytes >= 0);
  assert.ok(res.ssdPerformance && typeof res.ssdPerformance.measured === 'boolean');
  assert.equal(res.recommendations.length >= 2, true);
  const ramRec = res.recommendations.find((r) => r.id === 'ram_pressure');
  assert.equal(ramRec.selectable, true);
  assert.equal(ramRec.isolatedBlocked, true);

  // İzole modda engellenen işlemler ASLA "tamamlandı" diye gösterilmemeli
  const { evaluatePrepareExecutionResults } = await import('../ui/rev6.js');
  const blockedAgg = evaluatePrepareExecutionResults([
    { title: 'RAM Boşaltma', ok: false, tone: 'warn', message: 'İzole Mac25 kipinde engellendi' },
  ], false);
  assert.equal(blockedAgg.ok, false);
  assert.equal(blockedAgg.tone, 'warn');
  assert.equal(blockedAgg.appliedCount, 0);
  assert.equal(blockedAgg.blockedCount, 1);
  assert.match(blockedAgg.summary, /Hiçbir işlem uygulanmadı|engellendi/i);
});

// 8. Yerel Asistan + Eski Render Adayları (proje & kaynak koruma, otomatik silme yok)
test('8. Yerel Asistan & Eski Render Adayları: proje/medya/proxy koruması ve gerçek bulgu yönlendirmesi', async () => {
  const proj = path.join(TMP, 'edit_proj');
  const renders = path.join(proj, 'Exports');
  const raw = path.join(proj, 'Raw');
  await fsp.mkdir(renders, { recursive: true });
  await fsp.mkdir(raw, { recursive: true });

  const oldRender = path.join(renders, 'client_v1_export.mp4');
  const projFile = path.join(proj, 'main.prproj');
  const rawClip = path.join(raw, 'A001_C002.mov');
  await fsp.writeFile(oldRender, Buffer.alloc(4096, 0xaa));
  await fsp.writeFile(projFile, 'PREMIERE-PROJECT');
  await fsp.writeFile(rawClip, 'RAW-CAMERA-CLIP');

  // oldRender'ın tarihini 30 gün geriye çek
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  await fsp.utimes(oldRender, thirtyDaysAgo, thirtyDaysAgo);

  const ren = await scanOldRenderCandidates({ dir: proj, minAgeDays: 14 });
  assert.equal(ren.ok, true);
  assert.equal(ren.autoDeleteDisabled, true);
  assert.equal(ren.candidateCount, 1);
  assert.equal(ren.candidates[0].name, 'client_v1_export.mp4');
  assert.equal(ren.candidates[0].ageDays >= 29, true);
  assert.equal(ren.protectedCount >= 2, true, 'Proje dosyası (.prproj) ve Raw klasörü korunmalı');

  const insights = await getAssistantInsights({}, {
    getSystemStats: async () => ({ diskPercent: 86, diskFree: 50e9, diskTotal: 500e9 }),
    getMemorySnapshot: async () => ({ memoryPressure: 'normal', swapUsedBytes: 0, swapTotalBytes: 1e9, usedBytes: 8e9, freeBytes: 8e9, totalBytes: 16e9, purgeSupported: true, requiresPrivilege: true }),
    getProcessList: async () => [],
    adobeCacheRoots: [],
  });
  assert.equal(insights.ok, true);
  assert.equal(insights.localOnly, true);
  assert.equal(insights.noAutoActions, true);
  assert.equal(insights.findings.some((f) => f.id === 'disk_high' && f.actionView === 'spacelens'), true);

  // Rev6 API rotaları duman testi & UI-çekirdek uyumu + tema geçişi
  const apiIns = await dispatchApi('GET /api/rev6/assistant/insights');
  assert.equal(apiIns.ok, true);
  const apiProg = await dispatchApi('GET /api/rev6/photos/progress');
  assert.ok(apiProg && typeof apiProg.status === 'string');

  const uiRev6 = fs.readFileSync(path.resolve('ui/rev6.js'), 'utf8');
  assert.equal(uiRev6.includes('file://'), false, 'WKWebView uyumsuz file:// video src kalmamalı');
  assert.equal(resolveEffectiveSurfaceMode({ surfaceMode: 'light', themePreset: 'obsidian-emerald' }), 'light');
  assert.equal(resolveEffectiveSurfaceMode({ surfaceMode: 'dark', themePreset: 'nordic-frost' }), 'dark');
});

// 9. Windows Uyumu: yerel disk listeleme, yoğun uygulamalar, yetenek bildirimi, desteklenmeyen video reddi ve Electron medya akışı sınırlaması
test('9. Windows uyumu: yerel diskler, yetenek bildirimi, desteklenmeyen video taraması reddi ve Electron akış sınırlaması', async () => {
  const { getRev6Capabilities } = await import('../core/rev6.mjs');

  // 9a. Windows disk listeleme (C:\ sistem + D:\ harici SSD)
  const winVols = await listAccessibleVolumes({ platform: 'win32', knownPaths: [] }, {
    listDrivesAndCloud: async () => ({
      drives: [
        { name: 'Windows', mount: 'C:\\', isRemovable: false, totalBytes: 500e9, freeBytes: 120e9 },
        { name: 'Kurgu SSD', mount: 'D:\\', isRemovable: true, totalBytes: 2000e9, freeBytes: 850e9 },
      ],
    }),
  });
  assert.equal(winVols.volumes.some((v) => v.path === 'C:\\'), true, 'Windows C:\\ diski listelenmeli');
  assert.equal(winVols.volumes.some((v) => v.path === 'D:\\' && v.external === true), true, 'Windows harici D:\\ SSD listelenmeli');
  assert.equal(winVols.capabilities.platform, 'win32');

  // 9b. Windows yetenek bildirimi: Fotoğraf System.Drawing dHash destekli, Video görsel desteklenmiyor, Electron akış kapalı
  const winCaps = getRev6Capabilities({ platform: 'win32', shell: 'electron' }, { hasMediaFingerprint: () => false });
  assert.equal(winCaps.photoVisual.supported, true);
  assert.equal(winCaps.photoVisual.engine, 'windows-system-drawing-dhash');
  assert.equal(winCaps.videoVisual.supported, false);
  assert.ok(winCaps.videoVisual.reason.length > 20, 'Desteklenmeyen video özelliği kullanıcıya açıkça açıklanmalı');
  assert.equal(winCaps.mediaStream.supported, false);
  assert.equal(winCaps.mediaStream.mode, 'electron-file-restricted');
  assert.equal(winCaps.heavyAppsSupported, true);

  // 9c. Windows'ta desteklenmeyen Benzer Video taraması boş başarılı sonuç (ok:true, groups:[]) DEĞİL, açıkça unsupported dönmeli
  const winVid = await scanSimilarVideos({ platform: 'win32', roots: [TMP] }, { hasMediaFingerprint: () => false });
  assert.equal(winVid.ok, false);
  assert.equal(winVid.supported, false);
  assert.equal(winVid.unsupported, true);
  assert.equal(winVid.scannedVideos, 0);

  // 9d. Electron kabuğunda video streamUrl üretilmez ve dosya yolu erişimi genişletilmez
  const eDir = path.join(TMP, 'electron_vid');
  await fsp.mkdir(eDir, { recursive: true });
  const ev1 = path.join(eDir, 'a.mp4');
  const ev2 = path.join(eDir, 'b.mp4');
  await fsp.writeFile(ev1, Buffer.alloc(1024, 1));
  await fsp.writeFile(ev2, Buffer.alloc(1024, 1));
  const electronVid = await scanSimilarVideos({ shell: 'electron', roots: [eDir] }, {
    computeFrameHash: async () => 'same_frame_hash',
  });
  assert.equal(electronVid.groups.length, 1);
  assert.equal(electronVid.groups[0].items[0].streamUrl, null, 'Electron kipinde kırık HTTP streamUrl verilmemeli');
  assert.ok(electronVid.groups[0].items[0].streamUnavailableReason, 'Electron akış sınırlaması açıkça belirtilmeli');

  // 9e. /api/rev6/capabilities rotası çalışır ve UI'da desteklenmeyen işlem düğmesi kapatılır
  const apiCaps = await dispatchApi('GET /api/rev6/capabilities', {}, { platform: 'win32', shell: 'electron' });
  assert.equal(apiCaps.videoVisual.supported, false);
  const uiSrc = fs.readFileSync(path.resolve('ui/rev6.js'), 'utf8');
  assert.equal(uiSrc.includes('tabUnsupported'), true, 'UI tarama öncesi desteklenmeyen sekmeyi kapatmalı');
  assert.equal(uiSrc.includes('r6-cap-notice'), true, 'UI tarama öncesi açık yetenek bildirimi göstermeli');
});
