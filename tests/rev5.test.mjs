import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const TMP_ROOT = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'clean-rev5-')));
process.env.OER_CONFIG_DIR = path.join(TMP_ROOT, 'config');
process.env.OER_LOG_DIR = path.join(TMP_ROOT, 'logs');
process.env.OER_MAC25_ISOLATED = '1';

const { revealInFileManager } = await import('../core/platform/macos.mjs');
const { scanLargeAndDuplicates, scanOrphanedLeftovers } = await import('../core/scanners.mjs');
const { cleanDuplicateSelection } = await import('../core/cleaner.mjs');
const { saveSettings } = await import('../core/settings.mjs');
const { dispatchApi } = await import('../core/server.mjs');

test.after(async () => {
  await fsp.rm(TMP_ROOT, { recursive: true, force: true });
});

// Test 1: revealInFileManager — mevcut dosyada open -R çağrısı + kayıp dosyada missing: true
test('1. revealInFileManager: mevcut dosyada open -R çağrısı, kayıp/boş yolda missing: true uyarısı ve /api/reveal', async () => {
  const existingFile = path.join(TMP_ROOT, 'sample_reveal.txt');
  await fsp.writeFile(existingFile, 'merhaba rev5', 'utf8');

  const calls = [];
  const mockExec = async (cmd, args) => {
    calls.push({ cmd, args });
    return { ok: true, stdout: '', stderr: '' };
  };

  const okRes = await revealInFileManager(existingFile, { execFn: mockExec });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.missing, false);
  assert.equal(okRes.path, path.resolve(existingFile));
  assert.equal(okRes.error, null);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, '/usr/bin/open');
  assert.deepEqual(calls[0].args, ['-R', path.resolve(existingFile)]);

  // Kayıp dosya: open çağrılmamalı
  const missingFile = path.join(TMP_ROOT, 'does_not_exist_999.mov');
  const missRes = await revealInFileManager(missingFile, { execFn: mockExec });
  assert.equal(missRes.ok, false);
  assert.equal(missRes.missing, true);
  assert.equal(missRes.path, path.resolve(missingFile));
  assert.match(missRes.error, /bulunamadı/i);
  assert.equal(calls.length, 1);

  // Boş yol: open çağrılmamalı
  const emptyRes = await revealInFileManager('   ', { execFn: mockExec });
  assert.equal(emptyRes.ok, false);
  assert.equal(emptyRes.missing, true);
  assert.equal(calls.length, 1);

  // POST /api/reveal HTTP/IPC rotası kayıp dosyada hata fırlatmadan missing: true dönmeli
  const apiMiss = await dispatchApi('POST /api/reveal', { path: missingFile });
  assert.equal(apiMiss.ok, false);
  assert.equal(apiMiss.missing, true);
  assert.match(apiMiss.error, /bulunamadı/i);
});

// Test 2: Büyük & Kopya Güvenli Temizleme
test('2. cleanDuplicateSelection: korunan kopya değiştirme, en az 1 kopya kuralı, değişen dosya atlama, onaysız ret ve sahte başarı yok', async () => {
  saveSettings({ dryRunMode: false });

  const dupDir = path.join(TMP_ROOT, 'duplicates_case');
  await fsp.mkdir(dupDir, { recursive: true });
  const payload = Buffer.alloc(140 * 1024, 77);
  const copyA = path.join(dupDir, 'clip_copy_a.bin');
  const copyB = path.join(dupDir, 'clip_copy_b.bin');
  const copyC = path.join(dupDir, 'clip_copy_c.bin');
  await fsp.writeFile(copyA, payload);
  await fsp.writeFile(copyB, payload);
  await fsp.writeFile(copyC, payload);

  // Tarama zengin files nesnesi ve sha256/hash döndürmeli
  const scan = await scanLargeAndDuplicates({ path: dupDir, minMb: 1 });
  assert.equal(scan.duplicates.length, 1);
  const grp = scan.duplicates[0];
  assert.equal(typeof grp.sha256, 'string');
  assert.equal(grp.sha256.length, 64);
  assert.equal(grp.hash, grp.sha256);
  assert.equal(grp.files.length, 3);
  for (const f of grp.files) {
    assert.equal(typeof f.path, 'string');
    assert.equal(typeof f.name, 'string');
    assert.equal(typeof f.bytes, 'number');
    assert.equal(typeof f.mtimeMs, 'number');
  }

  const snapshots = {};
  for (const f of grp.files) {
    snapshots[f.path] = { bytes: f.bytes, mtimeMs: f.mtimeMs, sha256: grp.sha256 };
  }

  // 2a. Onaysız çağrı reddedilmeli
  const noConfirm = await cleanDuplicateSelection({
    confirmed: false,
    groups: [{ groupId: grp.groupId, keepPath: copyB, removePaths: [copyA], snapshots }],
  });
  assert.equal(noConfirm.ok, false);
  assert.equal(noConfirm.requiresConfirmation, true);
  assert.equal(fs.existsSync(copyA), true);

  // 2b. En az 1 kopya kuralı: keepPath boşsa, removePaths içindeyse veya diskte yoksa reddedilmeli
  const noKeep = await cleanDuplicateSelection({
    confirmed: true,
    groups: [{ groupId: grp.groupId, keepPath: '', removePaths: [copyA, copyB], snapshots }],
  });
  assert.equal(noKeep.ok, false);
  assert.equal(noKeep.trashedCount, 0);
  assert.equal(noKeep.skippedCount, 2);
  assert.match(noKeep.skipped[0].reason, /En az bir kopya korunmalıdır/);

  const keepInRemove = await cleanDuplicateSelection({
    confirmed: true,
    groups: [{ groupId: grp.groupId, keepPath: copyA, removePaths: [copyA, copyB], snapshots }],
  });
  assert.equal(keepInRemove.ok, false);
  assert.equal(keepInRemove.trashedCount, 0);
  assert.equal(keepInRemove.skippedCount, 2);
  assert.match(keepInRemove.skipped[0].reason, /En az bir kopya korunmalıdır/);

  const missingKeep = await cleanDuplicateSelection({
    confirmed: true,
    groups: [{ groupId: grp.groupId, keepPath: path.join(dupDir, 'missing_keep.bin'), removePaths: [copyA], snapshots }],
  });
  assert.equal(missingKeep.ok, false);
  assert.equal(missingKeep.trashedCount, 0);
  assert.equal(missingKeep.skippedCount, 1);
  assert.match(missingKeep.skipped[0].reason, /En az bir kopya korunmalıdır/);

  // 2c. dryRun kipinde dosya taşınmamalı
  const dryRes = await cleanDuplicateSelection({
    confirmed: true,
    dryRun: true,
    groups: [{ groupId: grp.groupId, keepPath: copyB, removePaths: [copyA], snapshots }],
  });
  assert.equal(dryRes.ok, true);
  assert.equal(dryRes.dryRun, true);
  assert.equal(dryRes.trashedCount, 1);
  assert.equal(dryRes.trashed[0].simulated, true);
  assert.equal(fs.existsSync(copyA), true);

  // 2d. İzole Mac25 kipinde adapter olmadan gerçek silme yapılmamalı, sahte başarı dönmemeli
  const isoRes = await dispatchApi('POST /api/rev5/duplicates/clean', {
    confirmed: true,
    dryRun: false,
    groups: [{ groupId: grp.groupId, keepPath: copyB, removePaths: [copyA], snapshots }],
  });
  assert.equal(isoRes.ok, false);
  assert.equal(isoRes.trashedCount, 0);
  assert.equal(isoRes.failedCount, 1);
  assert.equal(fs.existsSync(copyA), true);

  // 2e. İşlem öncesi değişen dosya atlanmalı
  await fsp.writeFile(copyC, Buffer.alloc(140 * 1024, 99)); // içerik değişti
  const changedRes = await cleanDuplicateSelection(
    {
      confirmed: true,
      groups: [{ groupId: grp.groupId, keepPath: copyB, removePaths: [copyC], snapshots }],
    },
    {
      async moveToTrash() {
        throw new Error('Değişen dosya için moveToTrash çağrılmamalıydı');
      },
    }
  );
  assert.equal(changedRes.ok, false);
  assert.equal(changedRes.trashedCount, 0);
  assert.equal(changedRes.skippedCount, 1);
  assert.match(changedRes.skipped[0].reason, /İşlem öncesi dosya değişti/);
  assert.equal(fs.existsSync(copyC), true);

  // 2f. Korunan kopyayı değiştirme (copyB korunur, copyA sahte çöp kutusuna taşınır) + kısmi hata kontrolü
  const mockTrashDir = path.join(TMP_ROOT, 'mock_trash');
  await fsp.mkdir(mockTrashDir, { recursive: true });
  const copyD = path.join(dupDir, 'clip_copy_d.bin');
  await fsp.writeFile(copyD, payload);
  const stD = await fsp.lstat(copyD);
  snapshots[copyD] = { bytes: stD.size, mtimeMs: stD.mtimeMs, sha256: grp.sha256 };

  const partialRes = await cleanDuplicateSelection(
    {
      confirmed: true,
      groups: [{ groupId: grp.groupId, keepPath: copyB, removePaths: [copyA, copyD], snapshots }],
    },
    {
      async moveToTrash(p) {
        if (p === copyD) return { ok: false, error: 'Sentetik çöp kutusu hatası' };
        const dest = path.join(mockTrashDir, path.basename(p));
        await fsp.rename(p, dest);
        return { ok: true, trashPath: dest };
      },
    }
  );
  assert.equal(partialRes.ok, true);
  assert.equal(partialRes.partial, true);
  assert.equal(partialRes.trashedCount, 1);
  assert.equal(partialRes.failedCount, 1);
  assert.equal(partialRes.trashedBytes, payload.length);
  assert.equal(fs.existsSync(copyA), false);
  assert.equal(fs.existsSync(copyB), true); // korunan kopya sağlam
  assert.equal(fs.existsSync(copyD), true); // hata anında kalıcı silme YOK!
});

// Test 3: Silinmiş Uygulama Atıkları Sıkı Koruması
test('3. scanOrphanedLeftovers: UmutcanFX, GeoServices, velopack, CSXS, AIRobin kesin korumalı; yalnız doğrulanmış Caches temizlenebilir', async () => {
  const synthLib = path.join(TMP_ROOT, 'synth_library');
  const appSupport = path.join(synthLib, 'Application Support');
  const caches = path.join(synthLib, 'Caches');
  const prefs = path.join(synthLib, 'Preferences');
  await fsp.mkdir(appSupport, { recursive: true });
  await fsp.mkdir(caches, { recursive: true });
  await fsp.mkdir(prefs, { recursive: true });

  const mkEntry = async (root, name, content = 'synthetic-payload-data') => {
    const dir = path.join(root, name);
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(path.join(dir, 'data.bin'), content, 'utf8');
    return dir;
  };

  await mkEntry(appSupport, 'UmutcanFX');
  await mkEntry(caches, 'GeoServices');
  await mkEntry(caches, 'velopack');
  await mkEntry(appSupport, 'CSXS');
  await mkEntry(caches, 'CSXS');
  await mkEntry(appSupport, 'AIRobin');
  await mkEntry(caches, 'com.oldstudio.RemovedApp');
  await mkEntry(caches, 'InstalledActiveApp');
  await fsp.writeFile(path.join(prefs, 'com.oldstudio.RemovedApp.plist'), '<plist/>', 'utf8');

  const res = await scanOrphanedLeftovers({
    roots: [
      { label: 'Application Support', path: appSupport },
      { label: 'Caches', path: caches },
      { label: 'Preferences', path: prefs },
    ],
    installedApps: ['InstalledActiveApp'],
  });

  assert.equal(Array.isArray(res.items), true);
  assert.equal(Array.isArray(res.cleanableItems), true);
  assert.equal(Array.isArray(res.protectedItems), true);
  assert.equal(typeof res.totalBytes, 'number');
  assert.equal(typeof res.cleanableBytes, 'number');

  // Kurulu uygulama hiç listelenmemeli
  assert.equal(res.items.some((i) => i.name === 'InstalledActiveApp'), false);

  // Kritik öğelerin tamamı protected: true, cleanable: false + açık Türkçe neden
  for (const mustProtect of ['UmutcanFX', 'GeoServices', 'velopack', 'CSXS', 'AIRobin']) {
    const matches = res.items.filter((i) => i.name === mustProtect);
    assert.ok(matches.length >= 1, `${mustProtect} bulunamadı`);
    for (const item of matches) {
      assert.equal(item.protected, true, `${mustProtect} korunmalı`);
      assert.equal(item.cleanable, false, `${mustProtect} temizlenebilir olmamalı`);
      assert.equal(typeof item.protectionReason, 'string');
      assert.ok(item.protectionReason.length > 10, `${mustProtect} için açık Türkçe neden olmalı`);
    }
  }

  // Preferences kesinlikle korumalı
  const prefItem = res.items.find((i) => i.name === 'com.oldstudio.RemovedApp.plist');
  assert.ok(prefItem);
  assert.equal(prefItem.protected, true);
  assert.equal(prefItem.cleanable, false);

  // Doğrulanmış eski uygulama Caches klasörü cleanable: true
  const cleanItem = res.cleanableItems.find((i) => i.name === 'com.oldstudio.RemovedApp');
  assert.ok(cleanItem, 'Doğrulanmış eski uygulama önbelleği cleanableItems içinde olmalı');
  assert.equal(cleanItem.cleanable, true);
  assert.equal(cleanItem.protected, false);
  assert.equal(res.cleanableCount, 1);
  assert.ok(res.cleanableBytes > 0);
  assert.ok(res.protectedCount >= 6);

  // Sıfır uygun öğe durumu: yalnız korumalı klasörler varsa cleanableCount === 0
  const onlyProtectedDir = path.join(TMP_ROOT, 'only_protected_caches');
  await fsp.mkdir(onlyProtectedDir, { recursive: true });
  await mkEntry(onlyProtectedDir, 'GeoServices');
  await mkEntry(onlyProtectedDir, 'velopack');

  const zeroRes = await scanOrphanedLeftovers({
    roots: [{ label: 'Caches', path: onlyProtectedDir }],
    installedApps: [],
  });
  assert.equal(zeroRes.cleanableCount, 0);
  assert.equal(zeroRes.cleanableItems.length, 0);
  assert.equal(zeroRes.cleanableBytes, 0);
  assert.equal(zeroRes.protectedCount, 2);
});

// Test 4: POST /api/move ve POST /api/rev4/kurgu/disk-map sürekliliği
test('4. POST /api/move ve POST /api/rev4/kurgu/disk-map rotaları çalışmaya devam eder', async () => {
  saveSettings({ dryRunMode: false });

  const moveSrc = path.join(TMP_ROOT, 'move_src.txt');
  const moveDest = path.join(TMP_ROOT, 'move_dest.txt');
  await fsp.writeFile(moveSrc, 'rev5-move-check', 'utf8');

  const moveRes = await dispatchApi('POST /api/move', { src: moveSrc, dest: moveDest });
  assert.equal(moveRes.ok, true);
  assert.equal(fs.existsSync(moveSrc), false);
  assert.equal(fs.existsSync(moveDest), true);
  assert.equal(await fsp.readFile(moveDest, 'utf8'), 'rev5-move-check');

  const diskMapRes = await dispatchApi('POST /api/rev4/kurgu/disk-map', {
    sourcePath: TMP_ROOT,
    cachePath: TMP_ROOT,
    outputPath: TMP_ROOT,
  });
  assert.equal(typeof diskMapRes, 'object');
  assert.equal(diskMapRes.roles.source.exists, true);
  assert.equal(diskMapRes.roles.cache.exists, true);
  assert.equal(diskMapRes.roles.output.exists, true);
  assert.equal(diskMapRes.sameDeviceAsSource, true);
  assert.equal(diskMapRes.roles.source.speedMbps, null);
  assert.ok(Array.isArray(diskMapRes.recommendations) && diskMapRes.recommendations.length >= 1);
});
