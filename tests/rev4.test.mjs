import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const TMP_ROOT = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'clean-rev4-')));
process.env.OER_CONFIG_DIR = path.join(TMP_ROOT, 'config');
process.env.OER_LOG_DIR = path.join(TMP_ROOT, 'logs');
process.env.OER_MAC25_ISOLATED = '1';

const {
  getRamStatus,
  freeRam,
  classifyStartupItem,
  listRev4StartupItems,
  batchDisableStartup,
  restoreStartupSnapshot,
  scanAllCaches,
  resetAllCaches,
  recordPerformance,
  getLatestPerformance,
  mapKurguDisks,
  scanAdobeCacheAge,
  getRenderLockStatus,
  analyzeProjectMap,
  measureAiCaches,
  scanKurguPlugins,
  savePluginSnapshot,
  comparePluginSnapshots,
  getVerifiedTrashHistory,
  restoreTrashItem,
} = await import('../core/rev4.mjs');
const { recordCleanup, history } = await import('../core/history.mjs');
const { saveSettings, loadSettings } = await import('../core/settings.mjs');
const { dispatchApi } = await import('../core/server.mjs');

test.after(async () => {
  await fsp.rm(TMP_ROOT, { recursive: true, force: true });
});

// 1. RAM Boşaltma
test('1. RAM boşaltma: öncesi/sonrası, sahte kazanım yok, yetki/destek yok ve onaysız ret', async () => {
  saveSettings({ dryRunMode: false });

  // Onaysız çağrı reddedilir
  const noConfirm = await freeRam({ confirmed: false });
  assert.equal(noConfirm.ok, false);
  assert.equal(noConfirm.requiresConfirmation, true);
  assert.equal(noConfirm.freedBytes, 0);

  // Desteklenen mock adaptör: öncesi/sonrası baskı + takas + gerçek kazanım
  let phase = 0;
  const okAdapter = {
    async readRamSnapshot() {
      if (phase === 0) {
        return {
          memoryPressure: 'warn',
          swapUsedBytes: 2 * 1024 * 1024 * 1024,
          swapTotalBytes: 4 * 1024 * 1024 * 1024,
          totalBytes: 16 * 1024 * 1024 * 1024,
          usedBytes: 14 * 1024 * 1024 * 1024,
          freeBytes: 2 * 1024 * 1024 * 1024,
          purgeSupported: true,
          requiresPrivilege: false,
        };
      }
      return {
        memoryPressure: 'normal',
        swapUsedBytes: 1 * 1024 * 1024 * 1024,
        swapTotalBytes: 4 * 1024 * 1024 * 1024,
        totalBytes: 16 * 1024 * 1024 * 1024,
        usedBytes: 12 * 1024 * 1024 * 1024,
        freeBytes: 4 * 1024 * 1024 * 1024,
        purgeSupported: true,
        requiresPrivilege: false,
      };
    },
    async purge() {
      phase = 1;
      return { ok: true, supported: true };
    },
  };

  const res = await freeRam({ confirmed: true }, okAdapter);
  assert.equal(res.ok, true);
  assert.equal(res.before.memoryPressure, 'warn');
  assert.equal(res.after.memoryPressure, 'normal');
  assert.equal(res.freedBytes, 2 * 1024 * 1024 * 1024);
  assert.equal(res.swapDeltaBytes, 1 * 1024 * 1024 * 1024);

  // Sahte kazanım yok: boş RAM azalsa bile freedBytes negatif olmaz (0)
  let shrinkPhase = 0;
  const shrinkAdapter = {
    async readRamSnapshot() {
      return {
        memoryPressure: null,
        swapUsedBytes: null,
        swapTotalBytes: null,
        totalBytes: 8000,
        usedBytes: shrinkPhase === 0 ? 5000 : 6000,
        freeBytes: shrinkPhase === 0 ? 3000 : 2000,
        purgeSupported: true,
        requiresPrivilege: false,
      };
    },
    async purge() {
      shrinkPhase = 1;
      return { ok: true, supported: true };
    },
  };
  const shrinkRes = await freeRam({ confirmed: true }, shrinkAdapter);
  assert.equal(shrinkRes.ok, true);
  assert.equal(shrinkRes.freedBytes, 0);
  assert.equal(shrinkRes.before.memoryPressure, null);
  assert.equal(shrinkRes.before.swapUsedBytes, null);

  // Yetki gerektiren / desteklenmeyen ortamda güvenli ret
  const privAdapter = {
    async readRamSnapshot() {
      return {
        memoryPressure: 'critical',
        swapUsedBytes: 512,
        swapTotalBytes: 1024,
        totalBytes: 4096,
        usedBytes: 3500,
        freeBytes: 596,
        purgeSupported: true,
        requiresPrivilege: true,
      };
    },
  };
  const privRes = await freeRam({ confirmed: true }, privAdapter);
  assert.equal(privRes.ok, false);
  assert.equal(privRes.supported, false);
  assert.equal(privRes.freedBytes, 0);
  assert.deepEqual(privRes.after, privRes.before);

  // Status okuma
  const st = await getRamStatus(privAdapter);
  assert.equal(st.memoryPressure, 'critical');
  assert.equal(st.requiresPrivilege, true);
});

// 2. Başlangıç Öğeleri Toplu Devre Dışı Bırakma & Geri Yükleme
test('2. Başlangıç öğeleri: koruma sınıflandırması, toplu devre dışı bırakma, silmeden snapshot geri yükleme', async () => {
  const launchDir = path.join(TMP_ROOT, 'LaunchAgents');
  await fsp.mkdir(launchDir, { recursive: true });

  const userPlist = path.join(launchDir, 'com.example.helper.plist');
  const adobeLicPlist = path.join(launchDir, 'com.adobe.AdobeGCInvoker.plist');
  const wacomPlist = path.join(launchDir, 'com.wacom.DataStoreMgr.plist');
  const vpnPlist = path.join(launchDir, 'com.tailscale.vpn.plist');
  const bmdPlist = path.join(launchDir, 'com.blackmagicdesign.resolve.helper.plist');

  for (const p of [userPlist, adobeLicPlist, wacomPlist, vpnPlist, bmdPlist]) {
    await fsp.writeFile(p, '<plist>synthetic</plist>', 'utf8');
  }

  let state = [
    { id: 'sys-1', name: 'com.apple.Finder.helper', path: '/System/Library/LaunchAgents/com.apple.Finder.plist', enabled: true },
    { id: 'sec-1', name: 'com.tailscale.vpn', path: vpnPlist, enabled: true },
    { id: 'lic-1', name: 'com.adobe.AdobeGCInvoker', path: adobeLicPlist, enabled: true },
    { id: 'drv-1', name: 'com.wacom.DataStoreMgr', path: wacomPlist, enabled: true },
    { id: 'cre-1', name: 'com.blackmagicdesign.resolve.helper', path: bmdPlist, enabled: true },
    { id: 'usr-1', name: 'com.example.helper', path: userPlist, enabled: true },
  ];

  const startupAdapter = {
    async listStartupItems() {
      return state.map((x) => ({ ...x }));
    },
    async toggleStartupItem(itemPath, enable, id) {
      const target = state.find((x) => x.path === itemPath || x.id === id);
      if (!target) return { ok: false, error: 'Bulunamadı' };
      const nextPath = enable
        ? target.path.replace(/\.disabled$/, '')
        : `${target.path}.disabled`;
      await fsp.rename(target.path, nextPath);
      target.path = nextPath;
      target.enabled = enable;
      return { ok: true, path: nextPath, enabled: enable };
    },
  };

  // Sınıflandırma kontrolü
  assert.equal(classifyStartupItem(state[0]).protectionReason, 'system');
  assert.equal(classifyStartupItem(state[1]).protectionReason, 'security');
  assert.equal(classifyStartupItem(state[2]).protectionReason, 'license');
  assert.equal(classifyStartupItem(state[3]).protectionReason, 'driver');
  assert.equal(classifyStartupItem(state[4]).protectionReason, 'creative_editing');
  assert.equal(classifyStartupItem(state[5]).protected, false);

  const list = await listRev4StartupItems(startupAdapter);
  assert.equal(list.protectedCount, 5);
  assert.equal(list.actionableCount, 1);

  // Onaysız ret
  const unconfirmed = await batchDisableStartup({ ids: ['usr-1'], confirmed: false }, startupAdapter);
  assert.equal(unconfirmed.ok, false);
  assert.equal(unconfirmed.requiresConfirmation, true);

  // Toplu devre dışı bırakma: korunanlar atlanır, yalnız kullanıcı öğesi devre dışı kalır ve dosya silinmez
  const batch = await batchDisableStartup(
    { ids: ['sys-1', 'sec-1', 'lic-1', 'drv-1', 'cre-1', 'usr-1'], confirmed: true },
    startupAdapter
  );
  assert.equal(batch.ok, true);
  assert.equal(batch.disabledCount, 1);
  assert.equal(batch.skippedCount, 5);
  assert.ok(batch.snapshotId);
  assert.equal(fs.existsSync(userPlist), false);
  assert.equal(fs.existsSync(`${userPlist}.disabled`), true); // Servis dosyası silinmedi!

  // Snapshot geri yükleme
  const restored = await restoreStartupSnapshot({ snapshotId: batch.snapshotId }, startupAdapter);
  assert.equal(restored.ok, true);
  assert.equal(restored.restoredCount, 1);
  assert.equal(fs.existsSync(userPlist), true);
  assert.equal(fs.existsSync(`${userPlist}.disabled`), false);
});

// 3. Tüm Önbellekleri Sıfırlama
test('3. Tüm önbellekleri sıfırlama: koruma kuralları, aktif uygulama, render kilidi, yalnız Çöp Kutusu', async () => {
  saveSettings({ dryRunMode: false });

  const cacheBase = path.join(TMP_ROOT, 'caches');
  const chromeCache = path.join(cacheBase, 'Google Chrome');
  const appCache = path.join(cacheBase, 'AppCache');
  const trashBin = path.join(TMP_ROOT, 'SyntheticTrash');
  await fsp.mkdir(chromeCache, { recursive: true });
  await fsp.mkdir(appCache, { recursive: true });
  await fsp.mkdir(trashBin, { recursive: true });

  // Güvenli önbellek dosyası
  const safeFile = path.join(appCache, 'thumb-01.cache');
  await fsp.writeFile(safeFile, 'x'.repeat(2048));

  // Korunması gereken dosyalar/klasörler
  const projFile = path.join(appCache, 'film.prproj');
  const modelFile = path.join(appCache, 'flux.safetensors');
  const lutFile = path.join(appCache, 'rec709.cube');
  const cookieFile = path.join(appCache, 'session_token.dat');
  const plistFile = path.join(appCache, 'prefs.plist');
  const proxyDir = path.join(appCache, 'Proxies');
  const autoSaveDir = path.join(appCache, 'Auto-Save');
  const pluginDir = path.join(appCache, 'CEP');

  await fsp.writeFile(projFile, 'project');
  await fsp.writeFile(modelFile, 'weights');
  await fsp.writeFile(lutFile, 'lut');
  await fsp.writeFile(cookieFile, 'secret');
  await fsp.writeFile(plistFile, 'plist');
  await fsp.mkdir(proxyDir, { recursive: true });
  await fsp.writeFile(path.join(proxyDir, 'p1.mov'), 'proxy');
  await fsp.mkdir(autoSaveDir, { recursive: true });
  await fsp.writeFile(path.join(autoSaveDir, 'auto.prproj'), 'auto');
  await fsp.mkdir(pluginDir, { recursive: true });
  await fsp.writeFile(path.join(pluginDir, 'ext.js'), 'cep');
  await fsp.writeFile(path.join(chromeCache, 'c1.dat'), 'chrome-cache');

  const cacheRoots = [
    { id: 'chrome', name: 'Google Chrome', category: 'browser', path: chromeCache },
    { id: 'app', name: 'Test App', category: 'app', path: appCache },
  ];

  // Tarama: Chrome aktif olduğu için atlanmalı, korunan öğeler skipped olmalı
  const scan = await scanAllCaches({}, {
    cacheRoots,
    runningProcesses: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'],
  });
  assert.equal(scan.items.length, 1);
  assert.equal(scan.items[0].path, safeFile);
  assert.ok(scan.skipped.length >= 9);
  assert.ok(scan.protectedSummary.skippedCount >= 9);

  // Render kilidi aktifken reset reddedilmeli
  const renderBlocked = await resetAllCaches(
    { paths: [safeFile], confirmed: true },
    {
      cacheRoots,
      runningProcesses: ['/Applications/Adobe Premiere Pro 2025/Adobe Premiere Pro 2025.app/Contents/MacOS/Adobe Premiere Pro'],
    }
  );
  assert.equal(renderBlocked.ok, false);
  assert.equal(renderBlocked.blockedByRenderLock, true);
  assert.equal(fs.existsSync(safeFile), true);

  // Çöp Kutusu hatasında ASLA kalıcı silme (rm) yapılmamalı
  const trashFailRes = await resetAllCaches(
    { paths: [safeFile], confirmed: true },
    {
      cacheRoots,
      runningProcesses: [],
      async moveToTrash() {
        return { ok: false, error: 'Sentetik çöp kutusu hatası' };
      },
    }
  );
  assert.equal(trashFailRes.ok, false);
  assert.equal(trashFailRes.trashedCount, 0);
  assert.equal(trashFailRes.failedCount, 1);
  assert.equal(fs.existsSync(safeFile), true); // Dosya silinmeden korundu!

  // Başarılı Çöp Kutusu taşıması + korunanların yerli yerinde kalması
  const resetOk = await resetAllCaches(
    { paths: [safeFile, projFile, modelFile, lutFile, cookieFile, plistFile, proxyDir, autoSaveDir, pluginDir], confirmed: true },
    {
      cacheRoots,
      runningProcesses: [],
      async moveToTrash(p) {
        const dest = path.join(trashBin, `${Date.now()}_${path.basename(p)}`);
        await fsp.rename(p, dest);
        return { ok: true, method: 'mock-trash', trashPath: dest };
      },
    }
  );
  assert.equal(resetOk.ok, true);
  assert.equal(resetOk.mode, 'trash');
  assert.equal(resetOk.trashedCount, 1);
  assert.equal(resetOk.trashedBytes, 2048);
  assert.equal(resetOk.freedBytes, 0);
  assert.equal(fs.existsSync(safeFile), false);
  for (const kept of [projFile, modelFile, lutFile, cookieFile, plistFile, proxyDir, autoSaveDir, pluginDir]) {
    assert.equal(fs.existsSync(kept), true, `Korunan öğe silinmemeli: ${kept}`);
  }
});

// 4. 60 sn Performans Kaydı
test('4. 60 sn performans kaydı: mock sampler ve ölçülemez GPU için dürüst available:false', async () => {
  const rec = await recordPerformance(
    { durationSec: 60, intervalMs: 10, sampleCount: 3, skipDelay: true },
    {
      async sample(i) {
        return {
          ts: 1700000000000 + i * 1000,
          cpuPercent: 20 + i * 10,
          memoryPressure: 'normal',
          swapUsedBytes: 1024 * 1024 * (i + 1),
          diskReadBytesPerSec: 50000,
          diskWriteBytesPerSec: 25000,
          topProcesses: [{ name: 'ffmpeg', cpu: 18 }],
          gpu: null,
        };
      },
    }
  );
  assert.equal(rec.ok, true);
  assert.equal(rec.sampleCount, 3);
  assert.equal(rec.samples[0].gpu.available, false);
  assert.equal(rec.samples[0].gpu.reason, 'Ölçülemeyen sensör');
  assert.equal(rec.summary.gpuAvailable, false);
  assert.equal(rec.summary.avgCpuPercent, 30);

  const latest = getLatestPerformance();
  assert.equal(latest.available, true);
  assert.equal(latest.sampleCount, 3);
});

// 5. Kaynak / Cache / Çıktı Disk Eşlemesi
test('5. Kaynak/Cache/Çıktı disk eşlemesi: aynı disk uyarısı ve hız uydurmama', async () => {
  const sameDisk = await mapKurguDisks(
    { sourcePath: '/Volumes/Media/src', cachePath: '/Volumes/Media/cache', outputPath: '/Volumes/Export/out' },
    {
      async inspectPath(p) {
        if (p.includes('/Volumes/Media')) {
          return { exists: true, dev: 101, totalBytes: 1000000, freeBytes: 400000 };
        }
        return { exists: true, dev: 202, totalBytes: 2000000, freeBytes: 1500000 };
      },
    }
  );
  assert.equal(sameDisk.sameDeviceAsSource, true);
  assert.equal(sameDisk.roles.cache.sameDeviceAsSource, true);
  assert.equal(sameDisk.roles.source.speedMbps, null);
  assert.equal(sameDisk.roles.cache.speedMbps, null);
  assert.equal(sameDisk.roles.output.speedMbps, null);
  assert.ok(sameDisk.recommendations.length >= 1);

  const diffDisk = await mapKurguDisks(
    { sourcePath: '/Volumes/A', cachePath: '/Volumes/B', outputPath: '/Volumes/C' },
    {
      async inspectPath(p) {
        const dev = p.endsWith('A') ? 1 : p.endsWith('B') ? 2 : 3;
        return { exists: true, dev, totalBytes: 1000, freeBytes: 500 };
      },
    }
  );
  assert.equal(diffDisk.sameDeviceAsSource, false);
  assert.equal(diffDisk.recommendations.length, 0);
});

// 6. Adobe Önbellek Yaşı + Proje/Proxy/LUT/Auto-Save Koruması + Render Kilidi
test('6. Adobe önbellek yaşı, korunan öğeler ve render kilidi', async () => {
  const adobeDir = path.join(TMP_ROOT, 'AdobeMediaCache');
  await fsp.mkdir(path.join(adobeDir, 'Proxies'), { recursive: true });
  await fsp.mkdir(path.join(adobeDir, 'Auto-Save'), { recursive: true });

  const oldCache = path.join(adobeDir, 'clip_01.cfa');
  const recentCache = path.join(adobeDir, 'clip_02.pek');
  const lut = path.join(adobeDir, 'film.3dl');
  const proj = path.join(adobeDir, 'edit.aep');
  await fsp.writeFile(oldCache, 'a'.repeat(512));
  await fsp.writeFile(recentCache, 'b'.repeat(256));
  await fsp.writeFile(lut, 'lut');
  await fsp.writeFile(proj, 'aep');
  await fsp.writeFile(path.join(adobeDir, 'Proxies', 'p.mov'), 'proxy');
  await fsp.writeFile(path.join(adobeDir, 'Auto-Save', 's.prproj'), 'save');

  const now = Date.now();
  const fortyDaysAgo = new Date(now - 40 * 86400000);
  await fsp.utimes(oldCache, fortyDaysAgo, fortyDaysAgo);

  const ageReport = await scanAdobeCacheAge({ now }, { roots: [{ name: 'Synthetic Adobe Cache', path: adobeDir }] });
  assert.equal(ageReport.projectLinkUncertain, true);
  assert.match(ageReport.premiereGuidance, /Premiere Pro/i);
  assert.equal(ageReport.itemCount, 2);
  assert.equal(ageReport.items[0].name, 'clip_01.cfa');
  assert.ok(ageReport.items[0].ageDays >= 39);
  assert.equal(ageReport.items[0].projectLinkUncertain, true);
  assert.ok(ageReport.skipped.length >= 4);

  const locked = await getRenderLockStatus({ getProcessList: () => ['/usr/local/bin/ffmpeg', '/bin/zsh'] });
  assert.equal(locked.locked, true);
  assert.ok(locked.activeEditors.includes('ffmpeg'));

  const idle = await getRenderLockStatus({ getProcessList: () => ['/bin/zsh', '/usr/sbin/cfprefsd'] });
  assert.equal(idle.locked, false);
  assert.equal(idle.activeEditors.length, 0);
});

// 7. Proje Alan Haritası + Erişilemeyen Klasör + 3 Aşamalı Kopya Doğrulama
test('7. Proje alan haritası, erişilemeyen klasör raporlama ve 3 aşamalı kopya doğrulama', async () => {
  const projRoot = path.join(TMP_ROOT, 'ProjectMap');
  const mediaDir = path.join(projRoot, 'Media');
  const lockedDir = path.join(projRoot, 'Restricted');
  await fsp.mkdir(mediaDir, { recursive: true });
  await fsp.mkdir(lockedDir, { recursive: true });

  // 16 KB dosyalar:
  // dupA & dupB: birebir aynı (Aşama 3'ten geçer)
  // sameHeadTail: aynı boyut + aynı ilk/son 4KB, farklı orta 8KB (Aşama 2'de aday, Aşama 3'te elenir!)
  // sameSizeDiffHead: aynı boyut, farklı ilk 4KB (Aşama 1'de aday, Aşama 2'de elenir!)
  const head = Buffer.alloc(4096, 0x41);
  const mid1 = Buffer.alloc(8192, 0x42);
  const mid2 = Buffer.alloc(8192, 0x43);
  const tail = Buffer.alloc(4096, 0x44);
  const diffHead = Buffer.alloc(4096, 0x5a);

  const dupA = path.join(mediaDir, 'dupA.dat');
  const dupB = path.join(mediaDir, 'dupB.dat');
  const sameHeadTail = path.join(mediaDir, 'sameHeadTail.dat');
  const sameSizeDiffHead = path.join(mediaDir, 'sameSizeDiffHead.dat');

  await fsp.writeFile(dupA, Buffer.concat([head, mid1, tail]));
  await fsp.writeFile(dupB, Buffer.concat([head, mid1, tail]));
  await fsp.writeFile(sameHeadTail, Buffer.concat([head, mid2, tail]));
  await fsp.writeFile(sameSizeDiffHead, Buffer.concat([diffHead, mid1, tail]));

  const report = await analyzeProjectMap(
    { dir: projRoot },
    {
      async readdir(p) {
        if (path.resolve(p) === path.resolve(lockedDir)) {
          const err = new Error('Permission denied');
          err.code = 'EACCES';
          throw err;
        }
        return fsp.readdir(p, { withFileTypes: true });
      },
    }
  );

  assert.equal(report.autoDeleteDisabled, true);
  assert.equal(report.hasInaccessibleDirs, true);
  assert.equal(report.inaccessibleDirs.length, 1);
  assert.equal(report.inaccessibleDirs[0].path, lockedDir);

  assert.equal(report.duplicateStats.stage1SizeCandidates, 4);
  assert.equal(report.duplicateStats.stage2PartialCandidates, 3);
  assert.equal(report.duplicateStats.stage3VerifiedGroups, 1);
  assert.equal(report.duplicateGroups.length, 1);
  assert.equal(report.duplicateGroups[0].count, 2);
  assert.equal(report.duplicateGroups[0].size, 16384);
  // Hiçbir dosya silinmedi
  assert.equal(fs.existsSync(dupA), true);
  assert.equal(fs.existsSync(dupB), true);
});

// 8. Eklenti Envanteri Snapshot & Karşılaştırma
test('8. Eklenti envanteri, snapshot kaydı ve sürüm/konum karşılaştırması', async () => {
  const plgRootA = path.join(TMP_ROOT, 'PluginsA');
  const plgRootB = path.join(TMP_ROOT, 'PluginsB');
  const fxDir = path.join(plgRootA, 'UmutcanFX.plugin', 'Contents');
  const cepDir = path.join(plgRootA, 'com.oer.panel', 'CSXS');
  await fsp.mkdir(fxDir, { recursive: true });
  await fsp.mkdir(cepDir, { recursive: true });
  await fsp.mkdir(plgRootB, { recursive: true });

  await fsp.writeFile(
    path.join(fxDir, 'Info.plist'),
    '<plist><dict><key>CFBundleShortVersionString</key><string>1.2.0</string><key>CFBundleIdentifier</key><string>com.umutcanfx.suite</string></dict></plist>'
  );
  await fsp.writeFile(
    path.join(cepDir, 'manifest.xml'),
    '<ExtensionManifest ExtensionBundleId="com.oer.panel" ExtensionBundleVersion="2.0.1" />'
  );

  const scan1 = await scanKurguPlugins({}, { pluginDirs: [{ location: 'Kullanıcı', path: plgRootA }] });
  assert.equal(scan1.count, 2);
  assert.equal(scan1.autoDisableDisabled, true);
  const fx1 = scan1.plugins.find((p) => p.name === 'UmutcanFX.plugin');
  assert.equal(fx1.version, '1.2.0');

  const snap1 = await savePluginSnapshot({ name: 'Önce', plugins: scan1.plugins });
  assert.equal(snap1.ok, true);

  // İkinci snapshot: bir sürüm/konum değişti, biri kaldırıldı, biri eklendi
  const snap2 = await savePluginSnapshot({
    name: 'Sonra',
    plugins: [
      { name: 'UmutcanFX.plugin', version: '1.3.0', vendor: 'umutcanfx', location: 'Sistem', path: path.join(plgRootB, 'UmutcanFX.plugin') },
      { name: 'NewColor.vst3', version: '1.0.0', vendor: 'oer', location: 'Kullanıcı', path: path.join(plgRootA, 'NewColor.vst3') },
    ],
  });

  const diff = comparePluginSnapshots({ baseSnapshotId: snap1.snapshotId, targetSnapshotId: snap2.snapshotId });
  assert.equal(diff.ok, true);
  assert.equal(diff.added.length, 1);
  assert.equal(diff.added[0].name, 'NewColor.vst3');
  assert.equal(diff.removed.length, 1);
  assert.equal(diff.removed[0].name, 'com.oer.panel');
  assert.equal(diff.changed.length, 1);
  assert.equal(diff.changed[0].name, 'UmutcanFX.plugin');
  assert.ok(diff.changed[0].changes.includes('version'));
  assert.ok(diff.changed[0].changes.includes('location'));
});

// 9. Doğrulanmış Çöp Kutusu Geri Alma
test('9. Doğrulanmış Çöp Kutusu geri alma: trashedBytes ayrımı, çakışmada üzerine yazmama, kalıcı işlem reddi', async () => {
  const origFile = path.join(TMP_ROOT, 'restore-test', 'cache-item.bin');
  const trashFile = path.join(TMP_ROOT, 'restore-trash', 'cache-item.bin');
  await fsp.mkdir(path.dirname(origFile), { recursive: true });
  await fsp.mkdir(path.dirname(trashFile), { recursive: true });
  await fsp.writeFile(trashFile, 'TRASHED-PAYLOAD');

  const trashId = 'trash_item_001';
  const permId = 'perm_item_001';

  recordCleanup({
    dryRun: false,
    mode: 'trash',
    trashedBytes: 15,
    freedBytes: 0,
    cleanedCount: 1,
    skippedCount: 0,
    cleaned: [{ id: trashId, originalPath: origFile, trashPath: trashFile, bytes: 15, status: 'trashed' }],
  });

  recordCleanup({
    dryRun: false,
    mode: 'permanent',
    freedBytes: 100,
    cleanedCount: 1,
    skippedCount: 0,
    cleaned: [{ id: permId, originalPath: '/tmp/gone', bytes: 100, status: 'deleted' }],
  });

  const hist = getVerifiedTrashHistory();
  assert.ok(hist.trashedBytes >= 15);
  assert.equal(hist.freedBytes, 100);

  const permEntry = hist.items.find((i) => i.id === permId);
  assert.equal(permEntry.restorable, false);
  const permRestore = await restoreTrashItem({ id: permId });
  assert.equal(permRestore.ok, false);
  assert.equal(permRestore.restorable, false);

  // Hedef doluysa ASLA üzerine yazmaz (conflict: true)
  await fsp.writeFile(origFile, 'EXISTING-CONTENT');
  const conflictRes = await restoreTrashItem({ id: trashId });
  assert.equal(conflictRes.ok, false);
  assert.equal(conflictRes.conflict, true);
  assert.equal(await fsp.readFile(origFile, 'utf8'), 'EXISTING-CONTENT');

  // Hedef boşaltıldığında güvenle geri alır
  await fsp.rm(origFile);
  const restoreOk = await restoreTrashItem({ id: trashId });
  assert.equal(restoreOk.ok, true);
  assert.equal(restoreOk.restored, true);
  assert.equal(await fsp.readFile(origFile, 'utf8'), 'TRASHED-PAYLOAD');
  assert.equal(fs.existsSync(trashFile), false);
});

// 10. Elenen Araçların Kapalı Kalması & Rev4 API Rota Duman Testi
test('10. Elenen araçlar kapalı kalır ve Rev4 API rotaları çalışır', async () => {
  for (const removedRoute of ['POST /api/shred', 'GET /api/scan/mail', 'POST /api/trash/empty']) {
    await assert.rejects(dispatchApi(removedRoute));
  }
  saveSettings({ scheduler: { enabled: true }, dryRunMode: false });
  assert.equal(loadSettings().scheduler, undefined);

  const ram = await dispatchApi('GET /api/rev4/ram/status');
  assert.ok('memoryPressure' in ram && 'purgeSupported' in ram);

  const lock = await dispatchApi('GET /api/rev4/kurgu/render-lock');
  assert.equal(typeof lock.locked, 'boolean');

  const perf = await dispatchApi('GET /api/rev4/perf/latest');
  assert.equal(perf.ok, true);

  const trashHist = await dispatchApi('GET /api/rev4/trash/history');
  assert.ok(Array.isArray(trashHist.items));

  const ai = await measureAiCaches({ reviewAi: async () => ({ rows: [], note: 'Yalnızca ölçüm' }) });
  assert.equal(ai.deleteDisabled, true);
  assert.equal(ai.readOnly, true);

  // Simülasyon kipinde mutasyon rotaları engellenir
  saveSettings({ dryRunMode: true });
  await assert.rejects(dispatchApi('POST /api/rev4/startup/batch-disable', { ids: [], confirmed: true }));
  await assert.rejects(dispatchApi('POST /api/rev4/trash/restore', { id: 'x' }));
  saveSettings({ dryRunMode: false });
});


// 11. 19 Rev4 Rotası UI ↔ Çekirdek Sözleşme Doğrulaması
test('11. 19 Rev4 rotasının tamamı server.mjs ve ui/rev4.js içinde birebir eşleşir', async () => {
  const serverSrc = fs.readFileSync(path.resolve('core/server.mjs'), 'utf8');
  const uiSrc = fs.readFileSync(path.resolve('ui/rev4.js'), 'utf8');
  const expectedRoutes = [
    'GET /api/rev4/ram/status',
    'POST /api/rev4/ram/free',
    'GET /api/rev4/startup/list',
    'POST /api/rev4/startup/batch-disable',
    'POST /api/rev4/startup/restore',
    'GET /api/rev4/caches/scan',
    'POST /api/rev4/caches/reset',
    'POST /api/rev4/perf/record',
    'GET /api/rev4/perf/latest',
    'POST /api/rev4/kurgu/disk-map',
    'GET /api/rev4/kurgu/adobe-age',
    'GET /api/rev4/kurgu/render-lock',
    'POST /api/rev4/kurgu/project-map',
    'GET /api/rev4/kurgu/ai-caches',
    'GET /api/rev4/kurgu/plugins',
    'POST /api/rev4/kurgu/plugins/snapshot',
    'POST /api/rev4/kurgu/plugins/compare',
    'GET /api/rev4/trash/history',
    'POST /api/rev4/trash/restore',
  ];
  assert.equal(expectedRoutes.length, 19);
  for (const route of expectedRoutes) {
    assert.equal(serverSrc.includes(`case '${route}':`), true, `server.mjs eksik rota: ${route}`);
    assert.equal(uiSrc.includes(`'${route}'`), true, `ui/rev4.js eksik rota çağrısı: ${route}`);
  }
  // Kritik alan eşleşmeleri: eski hatalı alan adları geri gelmemeli
  assert.equal(uiSrc.includes('res.roles.map'), false, 'roles objesi üzerinde .map çağrısı olmamalı');
  assert.equal(uiSrc.includes('currentRam?.requiresAdmin'), false, 'requiresPrivilege yerine requiresAdmin kullanılmamalı');
  assert.equal(uiSrc.includes('lastRamResult.before?.pressure'), false, 'before.memoryPressure kullanılmalı');
  assert.equal(uiSrc.includes('res.movedBytes ?? res.freedBytes ?? selBytes'), false, 'sahte selBytes fallback olmamalı');
  assert.equal(uiSrc.includes('data-rev4-limits="true"'), true, 'tıklama öncesi yerel sınır bannerı olmalı');
});

// 12. Sahte Başarı Engelleme, Simülasyon, Yetki ve Kısmi Başarısızlık Mesajları
test('12. Sahte başarı engelleme: RAM yetki/izole, başlangıç kısmi hata, önbellek simülasyon/hata, çöp geri alma ve eklenti karşılaştırma', async () => {
  const {
    evaluateRamOutcome,
    evaluateStartupBatchOutcome,
    evaluateStartupRestoreOutcome,
    evaluateCacheResetOutcome,
    evaluateTrashRestoreOutcome,
    buildLocalLimitBanner,
  } = await import('../ui/rev4.js');

  // 12a. İzole veya yetki gerektiren RAM boşaltma asla ok:true / başarı tonu dönmez
  const prevIso = process.env.OER_MAC25_ISOLATED;
  process.env.OER_MAC25_ISOLATED = '1';
  const isoRamRes = await freeRam({ confirmed: true }, {
    getMemorySnapshot: async () => ({
      memoryPressure: 'normal', swapUsedBytes: 0, swapTotalBytes: 1024,
      usedBytes: 4096, freeBytes: 2048, totalBytes: 6144,
      purgeSupported: true, requiresPrivilege: true,
    }),
  });
  process.env.OER_MAC25_ISOLATED = prevIso || '';
  assert.equal(isoRamRes.ok, false);
  assert.equal(isoRamRes.supported, false);
  const ramOut = evaluateRamOutcome(isoRamRes, false, String);
  assert.equal(ramOut.ok, false);
  assert.notEqual(ramOut.tone, 'ok');
  assert.match(ramOut.message, /İzole|yetki|desteklenmiyor/i);

  // 12b. Yetki gerektiren RAM (izole değilken) -> ok:false ve warn tonu
  process.env.OER_MAC25_ISOLATED = '0';
  const privRamRes = await freeRam({ confirmed: true }, {
    getMemorySnapshot: async () => ({
      memoryPressure: 'warn', swapUsedBytes: 512, swapTotalBytes: 1024,
      usedBytes: 4096, freeBytes: 1024, totalBytes: 5120,
      purgeSupported: true, requiresPrivilege: true,
    }),
  });
  process.env.OER_MAC25_ISOLATED = prevIso || '1';
  assert.equal(privRamRes.ok, false);
  const privOut = evaluateRamOutcome(privRamRes, false, String);
  assert.equal(privOut.ok, false);
  assert.equal(privOut.tone, 'warn');
  assert.match(privOut.message, /yetki/i);

  // 12c. Başlangıç öğeleri: tümü başarısız -> ok:false; kısmi başarısızlık -> partial:true & warn
  const partialStartup = await batchDisableStartup(
    { ids: ['user.ok', 'user.fail', 'com.apple.sys'], confirmed: true },
    {
      listStartupItems: async () => [
        { id: 'user.ok', name: 'HelperOK', path: '/tmp/ok.plist', enabled: true },
        { id: 'user.fail', name: 'HelperFail', path: '/tmp/fail.plist', enabled: true },
        { id: 'com.apple.sys', name: 'AppleSys', path: '/System/Library/x.plist', enabled: true },
      ],
      toggleStartupItem: async (p) => (p.includes('ok.plist') ? { ok: true, path: `${p}.disabled` } : { ok: false, error: 'İzin reddedildi' }),
    }
  );
  assert.equal(partialStartup.ok, true);
  assert.equal(partialStartup.partial, true);
  assert.equal(partialStartup.disabledCount, 1);
  assert.equal(partialStartup.failedCount, 1);
  assert.equal(partialStartup.skippedCount, 1);
  const stOut = evaluateStartupBatchOutcome(partialStartup, false);
  assert.equal(stOut.tone, 'warn');
  assert.match(stOut.message, /başarısız/i);

  const allFailStartup = await batchDisableStartup(
    { ids: ['user.fail'], confirmed: true },
    {
      listStartupItems: async () => [{ id: 'user.fail', name: 'HelperFail', path: '/tmp/fail.plist', enabled: true }],
      toggleStartupItem: async () => ({ ok: false, error: 'İzole kip' }),
    }
  );
  assert.equal(allFailStartup.ok, false);
  assert.equal(allFailStartup.snapshotId, null);
  assert.equal(evaluateStartupBatchOutcome(allFailStartup, false).tone, 'error');

  // 12d. Başlangıç geri yükleme kısmi başarısızlık -> ok:false & warn
  const partialRestore = evaluateStartupRestoreOutcome({ ok: false, restoredCount: 1, failedCount: 1, reason: '1 başarısız' }, false);
  assert.equal(partialRestore.ok, false);
  assert.equal(partialRestore.tone, 'warn');

  // 12e. Önbellek sıfırlama: simülasyon -> warn; tümü başarısız -> ok:false & error; kısmi -> warn
  const simCache = evaluateCacheResetOutcome({ ok: true, dryRun: true, trashedCount: 2, trashedBytes: 500, skippedCount: 1, failedCount: 0 }, false, String);
  assert.equal(simCache.tone, 'warn');
  assert.match(simCache.message, /Simülasyon/i);

  const failCache = evaluateCacheResetOutcome({ ok: false, trashedCount: 0, trashedBytes: 0, failedCount: 2, reason: 'İzole Mac25 kipinde kapalı' }, false, String);
  assert.equal(failCache.ok, false);
  assert.equal(failCache.tone, 'error');

  const partialCache = evaluateCacheResetOutcome({ ok: true, partial: true, trashedCount: 1, trashedBytes: 120, failedCount: 1, skippedCount: 1 }, false, String);
  assert.equal(partialCache.tone, 'warn');

  // 12f. Çöp Kutusu geri alma: çakışma -> warn, bulunamadı/kalıcı -> error (asla ok değil!)
  assert.equal(evaluateTrashRestoreOutcome({ ok: false, conflict: true, error: 'Çakışma' }, false).tone, 'warn');
  assert.equal(evaluateTrashRestoreOutcome({ ok: false, restorable: false, error: 'Çöp Kutusunda bulunamadı' }, false).tone, 'error');
  assert.equal(evaluateTrashRestoreOutcome({ ok: true, restored: true }, false).tone, 'ok');

  // 12g. Tıklama öncesi yerel sınır bannerları üç eylem için de dolu olmalı
  assert.ok(buildLocalLimitBanner('ram', { isolated: true, requiresPrivilege: true }, false).length >= 3);
  assert.ok(buildLocalLimitBanner('startup', { isolated: true, dryRun: true }, false).length >= 3);
  assert.ok(buildLocalLimitBanner('caches', { isolated: true, dryRun: true }, false).length >= 3);

  // 12h. comparePluginSnapshots parametresiz çağrıda tek/sıfır snapshot varken ok:false döner
  const cmpNoSnap = comparePluginSnapshots({ baseSnapshotId: 'missing', targetSnapshotId: 'missing2' });
  assert.equal(cmpNoSnap.ok, false);
  assert.ok(cmpNoSnap.reason);
});
