/**
 * OER Temizlik Robotu v3 — Güvenli Temizleme, Öğütücü (Shredder) ve Güncelleme Kontrolü
 * - Her silme işleminden önce isPathProtectedForDeletion (sistem kökleri + whitelist + kurgu projeleri) denetlenir.
 * - Önbellek/log ana klasörlerinin kendisi ASLA silinmez; içindeki alt öğeler tek tek güvenle temizlenir.
 * - Varsayılan silme kipi: Çöp Kutusu (geri alınabilir). Önbellek/log öğelerinde macOS TCC engeli çıkarsa güvenli doğrudan silme yedeği devreye girer.
 * - Simülasyon (Dry-Run) modu açıksa hiçbir dosya silinmez; önizleme raporu döner.
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import https from 'node:https';
import platform from './platform/index.mjs';
import { isPathProtectedForDeletion } from './security.mjs';
import { loadSettings } from './settings.mjs';
import { writeLog } from './logger.mjs';
import { measurePath } from './scanners.mjs';

/** Verilen yolun kendisi değil içeriği temizlenmesi gereken bir önbellek/log ana klasörü olup olmadığını kontrol eder. */
function isContainerTargetDir(absPath) {
  const targets = platform.getScanTargets();
  const containerLists = [
    ...(targets.junk || []),
    ...(targets.creative || []),
    ...(targets.mail || []),
  ];
  const norm = process.platform === 'win32' ? absPath.toLowerCase() : absPath;
  return containerLists.some((t) => {
    const tp = path.resolve(t.path);
    return (process.platform === 'win32' ? tp.toLowerCase() : tp) === norm;
  });
}

/** Verilen yolun önbellek/log/temp ağacı içinde olup olmadığını döner (TCC yedeği yalnızca bunlar için kullanılır). */
function isSafeCacheOrLogDescendant(absPath) {
  const targets = platform.getScanTargets();
  const safeRoots = [
    ...(targets.junk || []),
    ...(targets.creative || []),
    ...(targets.mail || []),
  ].filter((t) => t.safe).map((t) => path.resolve(t.path));

  const norm = process.platform === 'win32' ? absPath.toLowerCase() : absPath;
  return safeRoots.some((r) => {
    const nr = process.platform === 'win32' ? r.toLowerCase() : r;
    return norm === nr || norm.startsWith(nr + path.sep);
  });
}

/** Kilitli (EBUSY/EPERM) tek bir dosya yüzünden tüm önbellek klasörünün iptal olmasını önler. */
async function bestEffortRemoveSafeCache(targetPath) {
  let removedAny = false;
  try {
    const st = await fsp.lstat(targetPath);
    if (!st.isDirectory() || st.isSymbolicLink()) {
      await fsp.rm(targetPath, { force: true });
      return true;
    }
    const entries = await fsp.readdir(targetPath, { withFileTypes: true });
    for (const e of entries) {
      const child = path.join(targetPath, e.name);
      try {
        if (e.isDirectory() && !e.isSymbolicLink()) {
          const sub = await bestEffortRemoveSafeCache(child);
          if (sub) removedAny = true;
        } else {
          await fsp.rm(child, { force: true });
          removedAny = true;
        }
      } catch {
        // Windows/macOS üzerinde o an başka bir uygulama tarafından kilitli dosya atlanır
      }
    }
    try {
      await fsp.rmdir(targetPath);
      removedAny = true;
    } catch {
      // Kilitli alt dosya kaldıysa klasör bırakılır
    }
  } catch {
    // Erişim yok
  }
  return removedAny;
}

/** Tek bir dosya veya alt klasörü siler (Çöp Kutusu veya kalıcı; güvenli önbelleklerde kilit/TCC yedeğiyle). */
async function deleteSingleItem(abs, { mode, allowCacheDirectFallback, allowAdminPrompt }) {
  if (mode === 'trash') {
    const tr = await platform.moveToTrash(abs, { allowAdminPrompt });
    if (tr.ok) return { ok: true, method: tr.method };
    if (!allowCacheDirectFallback) {
      return { ok: false, error: tr.error || 'Çöp kutusuna taşınamadı' };
    }
    // Önbellek/log alt öğesi macOS TCC veya Windows kilitli dosya engeline takıldıysa güvenli doğrudan silme yedeği
    try {
      await fsp.rm(abs, { recursive: true, force: true });
      return { ok: true, method: 'cache-direct-fallback' };
    } catch {
      const partial = await bestEffortRemoveSafeCache(abs);
      if (partial) return { ok: true, method: 'cache-partial-fallback' };
      return { ok: false, error: 'Dosya başka bir uygulama tarafından kullanılıyor' };
    }
  }
  try {
    await fsp.rm(abs, { recursive: true, force: true });
    return { ok: true, method: 'permanent' };
  } catch (err) {
    if (allowCacheDirectFallback) {
      const partial = await bestEffortRemoveSafeCache(abs);
      if (partial) return { ok: true, method: 'permanent-partial' };
    }
    return { ok: false, error: err.message };
  }
}

/** Seçilen yolları güvenli biçimde siler (veya Dry-Run simülasyonu yapar). */
export async function cleanPaths(paths = [], options = {}) {
  const settings = loadSettings();
  const dryRun = options.dryRun !== undefined ? Boolean(options.dryRun) : settings.dryRunMode;
  const mode = options.mode || settings.deleteMode || 'trash'; // 'trash' | 'permanent'
  const allowAdminPrompt = Boolean(options.allowAdminPrompt);

  const results = {
    dryRun,
    mode,
    cleanedCount: 0,
    skippedCount: 0,
    freedBytes: 0,
    cleaned: [],
    skipped: [],
  };

  if (!Array.isArray(paths) || paths.length === 0) return results;

  // Önbellek ana klasörü seçildiyse kendisini değil içindeki alt öğeleri genişlet
  const expandedTargets = [];
  const seen = new Set();

  for (const rawPath of paths) {
    if (typeof rawPath !== 'string' || !rawPath.trim()) continue;
    const abs = path.resolve(rawPath);

    if (fs.existsSync(abs) && isContainerTargetDir(abs)) {
      try {
        const st = await fsp.lstat(abs);
        if (st.isDirectory()) {
          const entries = await fsp.readdir(abs);
          for (const name of entries) {
            const child = path.join(abs, name);
            if (!seen.has(child)) {
              seen.add(child);
              expandedTargets.push(child);
            }
          }
          continue;
        }
      } catch {
        // Alt öğeler okunamazsa normal akışa bırak
      }
    }

    if (!seen.has(abs)) {
      seen.add(abs);
      expandedTargets.push(abs);
    }
  }

  for (const abs of expandedTargets) {
    const guard = isPathProtectedForDeletion(abs, settings.whitelist);
    if (guard.protected) {
      results.skippedCount++;
      results.skipped.push({ path: abs, reason: guard.reason });
      writeLog('WARN', 'Korunan yol silme engellendi', { path: abs, reason: guard.reason });
      continue;
    }

    if (!fs.existsSync(abs)) {
      results.skippedCount++;
      results.skipped.push({ path: abs, reason: 'Dosya veya klasör bulunamadı' });
      continue;
    }

    const m = await measurePath(abs, { maxDepth: 4, maxEntries: 1500 });

    if (dryRun) {
      results.cleanedCount++;
      results.freedBytes += m.bytes;
      results.cleaned.push({ path: abs, bytes: m.bytes, simulated: true });
      continue;
    }

    try {
      const del = await deleteSingleItem(abs, {
        mode,
        allowCacheDirectFallback: isSafeCacheOrLogDescendant(abs),
        allowAdminPrompt,
      });
      if (!del.ok) {
        results.skippedCount++;
        results.skipped.push({ path: abs, reason: del.error });
        continue;
      }
      results.cleanedCount++;
      results.freedBytes += m.bytes;
      results.cleaned.push({ path: abs, bytes: m.bytes, simulated: false });
      writeLog('INFO', 'Öğe temizlendi', { path: abs, bytes: m.bytes, mode: del.method });
    } catch (err) {
      results.skippedCount++;
      results.skipped.push({ path: abs, reason: err.message });
      writeLog('ERROR', 'Silme hatası', { path: abs, error: err.message });
    }
  }

  return results;
}

/** Tek bir dosyanın üzerine sıfır yazıp kalıcı olarak yok eder (Shredder). */
async function overwriteAndUnlinkFile(filePath) {
  const st = await fsp.lstat(filePath);
  if (st.isSymbolicLink()) {
    await fsp.unlink(filePath);
    return 0;
  }
  const size = st.size || 0;
  if (size > 0 && size <= 512 * 1024 * 1024) {
    const fh = await fsp.open(filePath, 'r+');
    try {
      const chunk = Buffer.alloc(Math.min(64 * 1024, size), 0);
      let written = 0;
      while (written < size) {
        const len = Math.min(chunk.length, size - written);
        await fh.write(chunk, 0, len, written);
        written += len;
      }
      await fh.sync();
    } finally {
      await fh.close();
    }
  }
  await fsp.unlink(filePath);
  return size;
}

/** Dosya/klasör öğütücü (Shredder) — SSD/FileVault uyarısı UI'da zorunludur. */
export async function shredPaths(paths = [], options = {}) {
  const settings = loadSettings();
  const dryRun = options.dryRun !== undefined ? Boolean(options.dryRun) : settings.dryRunMode;
  const results = { dryRun, shreddedCount: 0, skippedCount: 0, freedBytes: 0, shredded: [], skipped: [] };

  for (const rawPath of paths || []) {
    if (typeof rawPath !== 'string' || !rawPath.trim()) continue;
    const abs = path.resolve(rawPath);
    const guard = isPathProtectedForDeletion(abs, settings.whitelist);
    if (guard.protected) {
      results.skippedCount++;
      results.skipped.push({ path: abs, reason: guard.reason });
      continue;
    }
    if (!fs.existsSync(abs)) {
      results.skippedCount++;
      results.skipped.push({ path: abs, reason: 'Bulunamadı' });
      continue;
    }

    const m = await measurePath(abs, { maxDepth: 5, maxEntries: 2000 });
    if (dryRun) {
      results.shreddedCount++;
      results.freedBytes += m.bytes;
      results.shredded.push({ path: abs, bytes: m.bytes, simulated: true });
      continue;
    }

    try {
      const st = await fsp.lstat(abs);
      if (st.isFile() || st.isSymbolicLink()) {
        await overwriteAndUnlinkFile(abs);
      } else if (st.isDirectory()) {
        const walkAndShred = async (dir) => {
          const list = await fsp.readdir(dir, { withFileTypes: true });
          for (const e of list) {
            const p = path.join(dir, e.name);
            if (e.isDirectory() && !e.isSymbolicLink()) {
              await walkAndShred(p);
              await fsp.rmdir(p);
            } else {
              await overwriteAndUnlinkFile(p);
            }
          }
        };
        await walkAndShred(abs);
        await fsp.rmdir(abs);
      }
      results.shreddedCount++;
      results.freedBytes += m.bytes;
      results.shredded.push({ path: abs, bytes: m.bytes, simulated: false });
      writeLog('INFO', 'Dosya kalıcı öğütüldü (Shredder)', { path: abs, bytes: m.bytes });
    } catch (err) {
      results.skippedCount++;
      results.skipped.push({ path: abs, reason: err.message });
      writeLog('ERROR', 'Shredder hatası', { path: abs, error: err.message });
    }
  }

  return results;
}

/** HTTPS yönlendirmelerini (GitHub Releases 302 CDN) takip ederek dosya veya metin indirir. */
function httpsFetch(url, destFile = null, maxRedirects = 5) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        headers: {
          'User-Agent': 'OER-Temizlik-Robotu-Updater/3',
          Accept: destFile ? 'application/octet-stream' : 'application/vnd.github+json',
        },
        timeout: 30000,
      },
      (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && maxRedirects > 0) {
          res.resume();
          const nextUrl = new URL(res.headers.location, url).toString();
          httpsFetch(nextUrl, destFile, maxRedirects - 1).then(resolve, reject);
          return;
        }
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error(`HTTP ${res.statusCode}`));
          return;
        }
        if (destFile) {
          const out = fs.createWriteStream(destFile);
          res.pipe(out);
          out.on('finish', () => out.close(() => resolve({ ok: true, filePath: destFile })));
          out.on('error', reject);
        } else {
          let data = '';
          res.on('data', (c) => { data += c; });
          res.on('end', () => resolve({ ok: true, text: data }));
        }
      }
    );
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Bağlantı zaman aşımı'));
    });
  });
}

function compareSemver(a, b) {
  const pa = String(a || '0.0.0').replace(/^v/i, '').split('.').map(Number);
  const pb = String(b || '0.0.0').replace(/^v/i, '').split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** GitHub Releases API (/releases/latest) üzerinden sürüm ve platform paketini kontrol eder. */
export async function checkGitHubUpdate(currentVersion, githubRepo = 'oerium/Clean-My-Oer') {
  try {
    const { text } = await httpsFetch(`https://api.github.com/repos/${githubRepo}/releases/latest`);
    const json = JSON.parse(text);
    const latest = String(json.tag_name || currentVersion).replace(/^v/i, '');
    const assets = Array.isArray(json.assets) ? json.assets : [];

    let picked = null;
    if (process.platform === 'darwin') {
      picked = assets.find((a) => /macOS.*\.zip$/i.test(a.name)) || assets.find((a) => /\.dmg$/i.test(a.name));
    } else if (process.platform === 'win32') {
      picked = assets.find((a) => /Setup.*\.exe$/i.test(a.name)) || assets.find((a) => /\.exe$/i.test(a.name));
    }
    const shaAsset = assets.find((a) => /^SHA256SUMS\.txt$/i.test(a.name));
    const hasUpdate = compareSemver(latest, currentVersion) > 0;

    return {
      currentVersion,
      latestVersion: latest,
      hasUpdate,
      releaseUrl: json.html_url || `https://github.com/${githubRepo}/releases`,
      assetName: picked?.name || null,
      assetUrl: picked?.browser_download_url || null,
      sha256Url: shaAsset?.browser_download_url || null,
      notes: json.body || '',
      status: hasUpdate ? `Yeni sürüm mevcut: v${latest}` : 'Uygulama güncel',
    };
  } catch (err) {
    return {
      currentVersion,
      latestVersion: currentVersion,
      hasUpdate: false,
      releaseUrl: `https://github.com/${githubRepo}/releases`,
      status: err.message === 'HTTP 404' ? 'İlk GitHub yayını bekleniyor' : 'Çevrimdışı (yerel mod)',
    };
  }
}

/** Tek tıkla yeni sürümü indirir, SHA-256 doğrulaması yapar ve macOS/Windows üzerinde kurulumu başlatır. */
export async function installGitHubUpdate(currentVersion, githubRepo = 'oerium/Clean-My-Oer') {
  const { execFile, spawn } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const os = await import('node:os');
  const { computeFileSha256 } = await import('./security.mjs');
  const execFileAsync = promisify(execFile);

  const info = await checkGitHubUpdate(currentVersion, githubRepo);
  if (!info.hasUpdate || !info.assetUrl || !info.assetName) {
    return { ok: false, message: info.hasUpdate ? 'Bu işletim sistemi için kurulum dosyası bulunamadı.' : 'Uygulama zaten en güncel sürümde.' };
  }

  const updateDir = await fsp.mkdtemp(path.join(os.default.tmpdir(), 'oer-update-'));
  const destPath = path.join(updateDir, path.basename(info.assetName));

  try {
    await httpsFetch(info.assetUrl, destPath);

    if (info.sha256Url) {
      try {
        const { text: sums } = await httpsFetch(info.sha256Url);
        const line = sums.split(/\r?\n/).find((l) => l.includes(info.assetName));
        if (line) {
          const expected = line.trim().split(/\s+/)[0].toLowerCase();
          const actual = (await computeFileSha256(destPath)).toLowerCase();
          if (expected.length === 64 && actual !== expected) {
            await fsp.rm(updateDir, { recursive: true, force: true });
            return { ok: false, message: 'Güncelleme SHA-256 güvenlik doğrulamasından geçemedi.' };
          }
        }
      } catch {
        // SHA256SUMS okunamazsa devam edilir
      }
    }

    if (process.platform === 'darwin') {
      if (destPath.endsWith('.zip')) {
        const extractDir = path.join(updateDir, 'extracted');
        await fsp.mkdir(extractDir, { recursive: true });
        await execFileAsync('/usr/bin/ditto', ['-xk', destPath, extractDir], { timeout: 60000 });
        const entries = await fsp.readdir(extractDir);
        const appName = entries.find((e) => e.endsWith('.app'));
        if (!appName) return { ok: false, message: 'İndirilen pakette .app bulunamadı.' };
        const newApp = path.join(extractDir, appName);
        const targetApp = path.join('/Applications', appName);
        try {
          if (fs.existsSync(targetApp)) await fsp.rm(targetApp, { recursive: true, force: true });
          await execFileAsync('/usr/bin/ditto', [newApp, targetApp], { timeout: 60000 });
          spawn('/usr/bin/open', ['-n', targetApp], { detached: true, stdio: 'ignore' }).unref();
          writeLog('INFO', 'macOS otomatik güncelleme kuruldu', { version: info.latestVersion });
          return { ok: true, installed: true, version: info.latestVersion, message: `v${info.latestVersion} kuruldu ve yeniden başlatılıyor.` };
        } catch {
          spawn('/usr/bin/open', ['-R', newApp], { detached: true, stdio: 'ignore' }).unref();
          return { ok: true, installed: false, version: info.latestVersion, message: `v${info.latestVersion} indirildi. Finder penceresinden Uygulamalar klasörüne sürükleyin.` };
        }
      } else {
        spawn('/usr/bin/open', [destPath], { detached: true, stdio: 'ignore' }).unref();
        return { ok: true, installed: false, version: info.latestVersion, message: `v${info.latestVersion} kurulum paketi açıldı.` };
      }
    }

    if (process.platform === 'win32') {
      const args = /Setup/i.test(info.assetName) ? ['/S'] : [];
      spawn(destPath, args, { detached: true, stdio: 'ignore', windowsHide: false }).unref();
      writeLog('INFO', 'Windows otomatik güncelleme başlatıldı', { version: info.latestVersion, file: destPath });
      return { ok: true, installed: true, version: info.latestVersion, message: `v${info.latestVersion} indirildi ve otomatik kurulum başlatıldı.` };
    }

    return { ok: false, message: 'Bu platformda otomatik kurulum desteklenmiyor.' };
  } catch (err) {
    writeLog('ERROR', 'Otomatik güncelleme hatası', { error: err.message });
    return { ok: false, message: `Güncelleme indirilemedi: ${err.message}` };
  }
}
