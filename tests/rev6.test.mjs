import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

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
} = await import('../core/rev6.mjs');
const { saveSettings, loadSettings } = await import('../core/settings.mjs');
const { dispatchApi } = await import('../core/server.mjs');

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

// 4. Benzer Video Bulucu (kare/örnek karşılaştırma + teknik bilgi)
test('4. Benzer Video Bulucu: kare parmak izi + teknik bilgi eşleşmesi ve otomatik silme kapalı', async () => {
  const vDir = path.join(TMP, 'videos');
  await fsp.mkdir(vDir, { recursive: true });
  const v1 = path.join(vDir, 'clip_A.mp4');
  const v2 = path.join(vDir, 'clip_A_reencode.mp4');
  const v3 = path.join(vDir, 'different.mov');
  await fsp.writeFile(v1, Buffer.alloc(2048, 0x11));
  await fsp.writeFile(v2, Buffer.alloc(1800, 0x22));
  await fsp.writeFile(v3, Buffer.alloc(3000, 0x33));

  const res = await scanSimilarVideos({ roots: [vDir] }, {
    computeFrameHash: async (p) => (p.includes('clip_A') ? 'frame_hash_abc' : 'frame_hash_xyz'),
    probeVideo: async () => ({ probeAvailable: true, durationSec: 12.5, width: 1920, height: 1080, codec: 'h264', fps: 30, bitrate: 8000000 }),
  });
  assert.equal(res.ok, true);
  assert.equal(res.scannedVideos, 3);
  assert.equal(res.groupCount, 1);
  assert.equal(res.groups[0].items.length, 2);
  assert.equal(res.groups[0].items[0].codec, 'h264');
  assert.equal(res.autoDeleteDisabled, true);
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

  // İzole kipte gerçek disk reddi
  const isoBlocked = await runSsdBenchmark({ targetDir: benchDir, sizeMb: 1, confirmed: true });
  assert.equal(isoBlocked.ok, false);
  assert.equal(isoBlocked.isolated, true);

  // Boş alan koruması reddi
  const lowSpace = await runSsdBenchmark(
    { targetDir: benchDir, sizeMb: 1, confirmed: true, allowSyntheticDir: true },
    { getFreeBytes: async () => 10 * 1024 * 1024 }
  );
  assert.equal(lowSpace.ok, false);
  assert.equal(lowSpace.insufficientSpace, true);

  // Sentetik dizinde 1 MB güvenli test + otomatik kaldırma
  const okBench = await runSsdBenchmark(
    { targetDir: benchDir, sizeMb: 1, confirmed: true, allowSyntheticDir: true },
    { getFreeBytes: async () => 10 * 1024 * 1024 * 1024 }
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
      getMemorySnapshot: async () => ({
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
  assert.equal(res.recommendations.length >= 2, true);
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

  // Rev6 API rotaları duman testi
  const apiIns = await dispatchApi('GET /api/rev6/assistant/insights');
  assert.equal(apiIns.ok, true);
  const apiProg = await dispatchApi('GET /api/rev6/photos/progress');
  assert.ok(apiProg && typeof apiProg.status === 'string');
});
