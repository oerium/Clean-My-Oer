/**
 * Clean My OER — Güvenli Temizleme, Öğütücü (Shredder) ve Güncelleme Kontrolü
 * - Her silme işleminden önce isPathProtectedForDeletion (sistem kökleri + whitelist + kurgu projeleri) denetlenir.
 * - Önbellek/log ana klasörlerinin kendisi ASLA silinmez; içindeki alt öğeler tek tek güvenle temizlenir.
 * - Varsayılan silme kipi: Çöp Kutusu (geri alınabilir). Önbellek/log öğelerinde macOS TCC engeli çıkarsa güvenli doğrudan silme yedeği devreye girer.
 * - Simülasyon (Dry-Run) modu açıksa hiçbir dosya silinmez; önizleme raporu döner.
 */

import {recordCleanup} from './history.mjs';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import https from 'node:https';
import platform from './platform/index.mjs';
import { isPathProtectedForDeletion, findProtectedInside, isProtectedExtension } from './security.mjs';
import { loadSettings } from './settings.mjs';
import { writeLog } from './logger.mjs';
import { measurePath, isAdobeProtectedEntry } from './scanners.mjs';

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
    // F-04: Çöp Kutusu kipinde taşıma başarısız olursa kalıcı silmeye ASLA düşülmez
    const tr = await platform.moveToTrash(abs, { allowAdminPrompt });
    if (tr.ok) return { ok: true, method: tr.method };
    return { ok: false, error: tr.error || 'Çöp kutusuna taşınamadı (kalıcı silme yapılmadı)' };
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

/**
 * F-01 / F-02: Bir öğeyi silmeden önce içini denetler.
 * - Buluttaki (indirilmemiş) dosya/klasör asla silinmez.
 * - Klasörün içinde beyaz liste, korunan kök veya .prproj/.aep/.drp/.kdbx varsa silinmez.
 * - Önbellek/log ağaçlarında derin uzantı taraması atlanır (yalnızca yol çapaları denetlenir).
 * - Alt ağaç çok büyükse ve işlem kalıcıysa (geri alınamaz) güvenli tarafta kalınıp atlanır.
 * Engelleme gerekçesini (string) veya null döner.
 */
async function guardTreeForDeletion(abs, lst, settings, { permanent }) {
  if (!lst.isSymbolicLink() && !lst.isDirectory()) {
    if (await safeIsCloudPlaceholder(abs, lst)) {
      return 'Bulutta duran (indirilmemiş) dosya korunuyor; silmek tüm cihazlardan kaldırır';
    }
    return null;
  }
  if (lst.isSymbolicLink()) return null;

  const cacheTree = isSafeCacheOrLogDescendant(abs);
  const res = await findProtectedInside(abs, settings.whitelist, {
    maxEntries: cacheTree ? 0 : 50000,
    isCloudPlaceholder: cacheTree ? null : (p) => safeIsCloudPlaceholder(p),
  });
  if (res.protected) return res.reason;
  if (res.incomplete && !cacheTree && permanent) {
    return 'Klasör çok büyük olduğu için içi tam denetlenemedi; kalıcı silme yerine Çöp Kutusu kipini kullanın';
  }
  return null;
}

async function safeIsCloudPlaceholder(p, st = null) {
  try {
    const arg = process.platform === 'win32' ? { forceAttrCheck: true } : st;
    return Boolean(await platform.isCloudPlaceholder(p, arg));
  } catch {
    return false;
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

    let lst = null;
    try {
      lst = await fsp.lstat(abs); // kırık symlink'ler de görülür (F-06)
    } catch {
      results.skippedCount++;
      results.skipped.push({ path: abs, reason: 'Dosya veya klasör bulunamadı' });
      continue;
    }

    const inner = await guardTreeForDeletion(abs, lst, settings, { permanent: mode !== 'trash' });
    if (inner) {
      results.skippedCount++;
      results.skipped.push({ path: abs, reason: inner });
      writeLog('WARN', 'Korunan içerik nedeniyle silme engellendi', { path: abs, reason: inner });
      continue;
    }

    const m = await measurePath(abs, { maxDepth: 6, maxEntries: 5000 });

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

  try { recordCleanup(results); } catch(e) { writeLog('WARN','Geçmiş yazılamadı',{error:e.message}); }
  return results;
}

/** Tek bir dosyanın üzerine sıfır yazıp kalıcı olarak yok eder (Shredder). Boyut sınırı yoktur (F-06). */
async function overwriteAndUnlinkFile(filePath) {
  const st = await fsp.lstat(filePath);
  if (st.isSymbolicLink()) {
    await fsp.unlink(filePath); // bağ kaldırılır, hedefe asla yazılmaz
    return 0;
  }
  // F-02: Bulut yer tutucusunu açmak dosyayı buluttan indirir; ezmek tüm cihazlarda bozar.
  if (await safeIsCloudPlaceholder(filePath, st)) {
    const err = new Error('Bulutta duran (indirilmemiş) dosya öğütülmez');
    err.code = 'OER_CLOUD';
    throw err;
  }
  const size = st.size || 0;
  if (size > 0) {
    const fh = await fsp.open(filePath, 'r+');
    try {
      const chunk = Buffer.alloc(Math.min(4 * 1024 * 1024, size), 0);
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
    let lst0 = null;
    try {
      lst0 = await fsp.lstat(abs);
    } catch {
      results.skippedCount++;
      results.skipped.push({ path: abs, reason: 'Bulunamadı' });
      continue;
    }
    // Öğütme geri alınamaz: klasör içi tam denetlenmeli (F-01)
    const innerBlock = await guardTreeForDeletion(abs, lst0, settings, { permanent: true });
    if (innerBlock) {
      results.skippedCount++;
      results.skipped.push({ path: abs, reason: innerBlock });
      writeLog('WARN', 'Shredder korunan içerik nedeniyle durdu', { path: abs, reason: innerBlock });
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
        // Her alt öğe tek tek denetlenir; korunan öğe kalırsa üst klasörler silinmez (F-01)
        let keptAny = false;
        const walkAndShred = async (dir) => {
          let keptHere = false;
          const list = await fsp.readdir(dir, { withFileTypes: true });
          for (const e of list) {
            const p = path.join(dir, e.name);
            const g = isPathProtectedForDeletion(p, settings.whitelist);
            if (g.protected || isProtectedExtension(p)) {
              keptHere = true;
              results.skipped.push({ path: p, reason: g.reason || 'Korunan dosya türü' });
              continue;
            }
            if (e.isDirectory() && !e.isSymbolicLink()) {
              const childKept = await walkAndShred(p);
              if (childKept) { keptHere = true; continue; }
              await fsp.rmdir(p);
            } else {
              try {
                await overwriteAndUnlinkFile(p);
              } catch (err) {
                if (err.code !== 'OER_CLOUD') throw err;
                keptHere = true;
                results.skipped.push({ path: p, reason: err.message });
              }
            }
          }
          if (keptHere) keptAny = true;
          return keptHere;
        };
        const keptRoot = await walkAndShred(abs);
        if (!keptRoot) await fsp.rmdir(abs);
        if (keptAny) writeLog('WARN', 'Shredder bazı korunan öğeleri atladı', { path: abs });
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

/**
 * Madde 8: Adobe önbelleklerini temizler; bir klasör içinde .prproj/.aep/.psd/.ai/preset/medya
 * bulunursa klasörün kendisi asla silinmez, yalnızca güvenli önbellek dosyaları temizlenir.
 */
export async function cleanAdobeCaches(paths = [], options = {}) {
  const settings = loadSettings();
  const safeFiles = [];
  const skipped = [];

  async function collectSafe(targetPath, depth = 0) {
    if (depth > 16) return;
    const abs = path.resolve(targetPath);
    const guard = isPathProtectedForDeletion(abs, settings.whitelist);
    if (guard.protected) {
      skipped.push({ path: abs, reason: guard.reason });
      return;
    }
    let st;
    try {
      st = await fsp.lstat(abs);
    } catch {
      skipped.push({ path: abs, reason: 'Dosya veya klasör bulunamadı' });
      return;
    }
    if (st.isSymbolicLink()) return;
    if (st.isDirectory()) {
      if (isAdobeProtectedEntry(abs, true)) {
        skipped.push({ path: abs, reason: `Korunan Adobe klasörü (${path.basename(abs)})` });
        return;
      }
      let entries;
      try {
        entries = await fsp.readdir(abs, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        await collectSafe(path.join(abs, e.name), depth + 1);
      }
      return;
    }
    if (st.isFile()) {
      if (isAdobeProtectedEntry(abs, false)) {
        skipped.push({ path: abs, reason: `Korunan Adobe proje/medya dosyası (${path.extname(abs)})` });
        return;
      }
      safeFiles.push(abs);
    }
  }

  for (const p of paths || []) {
    if (typeof p === 'string' && p.trim()) {
      await collectSafe(p, 0);
    }
  }

  const res = await cleanPaths(safeFiles, options);
  res.skipped.push(...skipped);
  res.skippedCount = res.skipped.length;
  return res;
}

/** GitHub Releases API (/releases/latest) üzerinden sürüm ve platform paketini kontrol eder. */
export async function checkGitHubUpdate(currentVersion, githubRepo = 'oerium/Clean-My-Oer') {
  if (process.env.OER_MAC25_ISOLATED === '1') {
    return {
      currentVersion,
      latestVersion: currentVersion,
      hasUpdate: false,
      updateAvailable: false,
      isolated: true,
      releaseUrl: `https://github.com/${githubRepo}/releases`,
      status: 'İzole Mac25 test kipi (canlı OTA kapalı)',
    };
  }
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
      updateAvailable: hasUpdate,
      isolated: false,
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
      updateAvailable: false,
      isolated: false,
      releaseUrl: `https://github.com/${githubRepo}/releases`,
      status: err.message === 'HTTP 404' ? 'İlk GitHub yayını bekleniyor' : 'Çevrimdışı (yerel mod)',
    };
  }
}

/**
 * Güncellemeler artık yalnızca uygulama kabuğu tarafından yapılır (tek güncelleme hattı, F-14):
 * - macOS: Swift kabuğu (arka planda indirir, SHA-256 zorunlu, çıkışta/boşta yedekli kurulum)
 * - Windows: Electron ana süreci (arka planda indirir, SHA-256 zorunlu, çıkışta/boşta sessiz kurulum)
 * Arayüzden kurulum isteği gelirse kabuğa bırakılır.
 */
export async function installGitHubUpdate(currentVersion, githubRepo = 'oerium/Clean-My-Oer') {
  if (process.env.OER_MAC25_ISOLATED === '1') {
    return { ok: false, isolated: true, message: 'İzole Mac25 test kipinde canlı OTA güncelleme devre dışıdır.' };
  }
  const info = await checkGitHubUpdate(currentVersion, githubRepo);
  if (!info.hasUpdate) return { ok: false, message: 'Uygulama zaten en güncel sürümde.' };
  return {
    ok: true,
    managed: true,
    installed: false,
    version: info.latestVersion,
    message: `v${info.latestVersion} arka planda indirilip doğrulanıyor; uygulama boştayken veya kapanırken otomatik kurulacak.`,
  };
}

/** SHA256SUMS.txt içinden bir dosyanın beklenen özetini bulur (tam ad eşleşmesi, fail-closed). */
export function findExpectedSha256(sumsText, assetName) {
  const want = String(assetName || '').trim();
  const alt = want.replace(/\s+/g, '.');
  for (const line of String(sumsText || '').split(/\r?\n/)) {
    const m = line.trim().match(/^([a-f0-9]{64})\s+\*?(.+)$/i);
    if (!m) continue;
    const name = m[2].trim();
    if (name === want || name === alt || name.replace(/\s+/g, '.') === alt) return m[1].toLowerCase();
  }
  return null;
}
