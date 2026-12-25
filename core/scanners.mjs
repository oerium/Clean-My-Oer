/**
 * Clean My OER — Çapraz Platform Asenkron Tarama Motoru
 * - Symlink döngü koruması, derinlik sınırı ve hızlı özetleme
 * - Bulut placeholder (iCloud / Google Drive / OneDrive) dosyalarını ASLA indirtmez
 * - Whitelist (Korunan Klasörler) filtresi her taramada otomatik uygulanır
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import platform from './platform/index.mjs';
import { computeFileSha256, isPathProtectedForDeletion } from './security.mjs';
import { loadSettings } from './settings.mjs';

/** Bir klasörün gerçek yerel disk boyutunu ve dosya sayısını asenkron hesaplar (bulut dosyalarını indirtmez, hardlinkleri tek sayar). */
export async function measurePath(targetPath, opts = {}) {
  const maxDepth = opts.maxDepth ?? 6;
  const maxEntries = opts.maxEntries ?? 4000;
  const excludeSet = new Set((opts.excludePaths || []).map((p) => path.resolve(p)));
  const seenInodes = opts.seenInodes instanceof Set ? opts.seenInodes : new Set();
  let totalBytes = 0;
  let logicalBytes = 0;
  let cloudBytes = 0;
  let fileCount = 0;
  let scannedEntries = 0;
  let truncated = false;

  async function recordFile(filePath, st) {
    scannedEntries++;
    if (st.nlink > 1 && st.ino) {
      const inodeKey = `${st.dev || 0}:${st.ino}`;
      if (seenInodes.has(inodeKey)) return;
      seenInodes.add(inodeKey);
    }
    const placeholder = await platform.isCloudPlaceholder(filePath, st);
    if (placeholder) {
      cloudBytes += st.size || 0;
    } else {
      totalBytes += platform.getActualDiskBytes(st);
      logicalBytes += st.size || 0;
      fileCount++;
    }
  }

  async function walk(curPath, depth) {
    if (depth > maxDepth) {
      truncated = true;
      return;
    }
    if (scannedEntries >= maxEntries) {
      truncated = true;
      return;
    }
    if (depth > 0 && excludeSet.has(path.resolve(curPath))) return;
    let st;
    try {
      st = await fsp.lstat(curPath);
    } catch {
      return;
    }
    if (st.isSymbolicLink()) return;
    if (st.isFile()) {
      await recordFile(curPath, st);
      return;
    }
    if (!st.isDirectory()) return;

    let entries;
    try {
      entries = await fsp.readdir(curPath, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (scannedEntries >= maxEntries) {
        truncated = true;
        break;
      }
      if (entry.isSymbolicLink()) continue;
      const child = path.join(curPath, entry.name);
      if (entry.isDirectory()) {
        await walk(child, depth + 1);
      } else if (entry.isFile()) {
        try {
          const cst = await fsp.lstat(child);
          await recordFile(child, cst);
        } catch {
          // Erişim izni yok
        }
      }
    }
  }

  await walk(targetPath, 0);
  return { bytes: totalBytes, logicalBytes, cloudBytes, fileCount, truncated };
}

/** Belirli bir kategori (junk, creative, mail, privacy) için tarama yapar. */
export async function scanCategory(categoryName) {
  const settings = loadSettings();
  const targets = platform.getScanTargets()[categoryName] || [];
  const items = [];
  let totalBytes = 0;

  const allTargetPaths = targets.map((x) => path.resolve(x.path));

  for (const t of targets) {
    if (!fs.existsSync(t.path)) continue;
    const resolvedT = path.resolve(t.path);
    // Aynı kategoride daha spesifik alt klasör hedefleri varsa çift sayımı önlemek için dışla
    const childExcludes = allTargetPaths.filter((p) => p !== resolvedT && p.startsWith(resolvedT + path.sep));
    const prot = isPathProtectedForDeletion(t.path, settings.whitelist);
    const stat = await measurePath(t.path, { maxDepth: 5, maxEntries: 3000, excludePaths: childExcludes });
    if (stat.bytes === 0 && stat.fileCount === 0) continue;

    // Alt öğeleri (ilk seviye) topla ki kullanıcı tek tek seçebilsin
    let children = [];
    try {
      const st = await fsp.lstat(t.path);
      if (st.isDirectory()) {
        const entries = await fsp.readdir(t.path, { withFileTypes: true });
        for (const e of entries.slice(0, 60)) {
          const childPath = path.join(t.path, e.name);
          const resolvedChild = path.resolve(childPath);
          if (childExcludes.some((ex) => ex === resolvedChild || ex.startsWith(resolvedChild + path.sep))) continue;
          const childProt = isPathProtectedForDeletion(childPath, settings.whitelist);
          if (childProt.protected) continue;
          const m = await measurePath(childPath, { maxDepth: 3, maxEntries: 500, excludePaths: childExcludes });
          if (m.bytes > 0) {
            children.push({
              name: e.name,
              path: childPath,
              bytes: m.bytes,
              fileCount: m.fileCount,
              isDir: e.isDirectory(),
            });
          }
        }
        children.sort((a, b) => b.bytes - a.bytes);
      }
    } catch {
      // Alt klasör okunamazsa ana öğe listelenir
    }

    totalBytes += stat.bytes;
    items.push({
      id: t.id,
      name: t.name,
      path: t.path,
      bytes: stat.bytes,
      fileCount: stat.fileCount,
      safe: Boolean(t.safe),
      protected: prot.protected,
      protectedReason: prot.reason || null,
      children: children.slice(0, 25),
    });
  }

  items.sort((a, b) => b.bytes - a.bytes);
  return { category: categoryName, totalBytes, itemCount: items.length, items };
}

/** İndirilenler klasöründeki eski kurulum (.dmg/.pkg/.msi), bozuk indirme (.crdownload/.part) ve çıkarılmış arşivleri bulur. */
export async function scanClutter() {
  const settings = loadSettings();
  const dlDir = platform.getScanTargets().downloadsDir;
  const items = [];
  let totalBytes = 0;

  if (!fs.existsSync(dlDir)) return { totalBytes: 0, items: [] };

  try {
    const entries = await fsp.readdir(dlDir, { withFileTypes: true });
    const dirNames = new Set(entries.filter((e) => e.isDirectory()).map((e) => e.name.toLowerCase()));

    for (const e of entries) {
      if (!e.isFile()) continue;
      const fullPath = path.join(dlDir, e.name);
      if (isPathProtectedForDeletion(fullPath, settings.whitelist).protected) continue;
      const ext = path.extname(e.name).toLowerCase();
      const baseNoExt = path.basename(e.name, ext).toLowerCase();

      let reason = null;
      if (['.crdownload', '.part', '.download', '.tmp'].includes(ext)) {
        reason = 'Yarım kalmış indirme';
      } else if (['.dmg', '.pkg', '.msi', '.exe', '.iso'].includes(ext)) {
        reason = 'Kurulum paketi';
      } else if (['.zip', '.rar', '.7z', '.tar', '.gz'].includes(ext) && dirNames.has(baseNoExt)) {
        reason = 'Klasöre çıkarılmış arşiv';
      }

      if (!reason) continue;
      try {
        const st = await fsp.lstat(fullPath);
        const placeholder = await platform.isCloudPlaceholder(fullPath, st);
        if (placeholder) continue;
        const bytes = platform.getActualDiskBytes(st);
        totalBytes += bytes;
        items.push({
          name: e.name,
          path: fullPath,
          bytes,
          reason,
          modifiedAt: st.mtime.toISOString(),
        });
      } catch {
        // Atla
      }
    }
  } catch {
    // İndirilenler okunamadı
  }

  items.sort((a, b) => b.bytes - a.bytes);
  return { totalBytes, itemCount: items.length, items };
}

/** Çöp Kutusu taraması (TCC izni yoksa Finder / Shell yedek listelemesine geçer). */
export async function scanTrash() {
  const trashPaths = platform.getScanTargets().trashPaths || [];
  let totalBytes = 0;
  let fileCount = 0;
  const items = [];
  let permissionDenied = false;
  let source = 'fs';

  for (const tp of trashPaths) {
    if (!fs.existsSync(tp)) continue;
    try {
      const entries = await fsp.readdir(tp, { withFileTypes: true });
      for (const e of entries.slice(0, 80)) {
        const fullPath = path.join(tp, e.name);
        const m = await measurePath(fullPath, { maxDepth: 3, maxEntries: 500 });
        totalBytes += m.bytes;
        fileCount += Math.max(1, m.fileCount);
        items.push({ name: e.name, path: fullPath, bytes: m.bytes, isDir: e.isDirectory() });
      }
    } catch (err) {
      if (err && (err.code === 'EPERM' || err.code === 'EACCES')) {
        permissionDenied = true;
      }
    }
  }

  if ((permissionDenied || trashPaths.length === 0) && typeof platform.listTrashFallback === 'function') {
    const fb = await platform.listTrashFallback();
    if (fb.ok) {
      source = 'system';
      items.push(...fb.items);
      totalBytes = fb.totalBytes;
      fileCount = fb.fileCount;
    }
  }

  items.sort((a, b) => b.bytes - a.bytes);
  return { totalBytes, fileCount, items, source, permissionDenied };
}

/** Güvenlik Kalkanları + Şüpheli Başlangıç / Adware kontrolü. */
export async function scanSecurity() {
  const [shields, startup] = await Promise.all([
    platform.getSecurityShields(),
    platform.listStartupItems(),
  ]);

  const suspiciousPatterns = [/mackeeper/i, /advancedmaccleaner/i, /genieo/i, /vsearch/i, /searchbaron/i, /conduit/i, /spigot/i];
  const threats = startup
    .filter((s) => suspiciousPatterns.some((re) => re.test(s.name) || re.test(s.path)))
    .map((s) => ({ name: s.name, path: s.path, severity: 'high', reason: 'Bilinen reklam/adware başlangıç imzası' }));

  const enabledCount = shields.filter((s) => s.enabled).length;
  const score = Math.round((enabledCount / Math.max(1, shields.length)) * 100) - threats.length * 25;

  return {
    shields,
    threats,
    startupCount: startup.length,
    securityScore: Math.max(0, Math.min(100, score)),
  };
}

const ADOBE_PROTECTED_EXTS = new Set([
  '.prproj', '.aep', '.aepx', '.psd', '.psb', '.ai', '.indd', '.lrcat', '.lrdata',
  '.mogrt', '.ffx', '.cube', '.look', '.xmp', '.ase', '.abr', '.asl', '.atn',
  '.mp4', '.mov', '.mxf', '.avi', '.mkv', '.wav', '.aif', '.aiff', '.mp3',
  '.raw', '.cr2', '.cr3', '.nef', '.arw', '.dng', '.braw', '.r3d',
  '.pem', '.p12', '.keychain', '.kdbx',
]);

const ADOBE_PROTECTED_DIR_NAMES = new Set([
  'presets', 'settings', 'workspaces', 'plug-ins', 'plugins', 'cep',
  'slstore', 'oobe', 'license', 'licensing', 'fonts', 'scripts', 'templates',
  'essential graphics', 'motion graphics templates', 'luts',
]);

export function isAdobeProtectedEntry(entryPath, isDir = false) {
  const base = path.basename(String(entryPath || '')).toLowerCase();
  if (isDir) {
    return ADOBE_PROTECTED_DIR_NAMES.has(base);
  }
  const ext = path.extname(base).toLowerCase();
  return ADOBE_PROTECTED_EXTS.has(ext);
}

/**
 * Madde 8: Adobe uygulamalarının (Premiere Pro, After Effects, Media Encoder, Photoshop,
 * Illustrator, Lightroom, CameraRaw, Common Media Cache / Peak Files) önbelleklerini
 * aktif proje, preset, lisans ve kaynak medyalara ASLA dokunmadan tarar.
 */
export async function scanAdobeCaches(opts = {}) {
  const settings = loadSettings();
  const customTargets = Array.isArray(opts.targets) ? opts.targets : null;
  const targets = customTargets || (platform.getScanTargets().creative || []).filter((t) => t.vendor === 'adobe');

  const items = [];
  let totalBytes = 0;
  let totalProtectedSkipped = 0;

  async function inspectAdobeTree(rootDir) {
    const cleanableFiles = [];
    const protectedFiles = [];
    let bytes = 0;
    let fileCount = 0;
    let visited = 0;
    const maxEntries = opts.maxEntries ?? 25000;

    async function walk(dir, depth) {
      if (depth > 16 || visited >= maxEntries) return;
      let entries;
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (visited >= maxEntries) break;
        if (e.isSymbolicLink()) continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (isAdobeProtectedEntry(full, true)) {
            protectedFiles.push({ path: full, reason: `Korunan Adobe klasörü (${e.name})` });
            continue;
          }
          const prot = isPathProtectedForDeletion(full, settings.whitelist);
          if (prot.protected) {
            protectedFiles.push({ path: full, reason: prot.reason });
            continue;
          }
          await walk(full, depth + 1);
        } else if (e.isFile()) {
          visited++;
          if (isAdobeProtectedEntry(full, false)) {
            protectedFiles.push({ path: full, reason: `Korunan Adobe proje/medya dosyası (${path.extname(e.name)})` });
            continue;
          }
          const prot = isPathProtectedForDeletion(full, settings.whitelist);
          if (prot.protected) {
            protectedFiles.push({ path: full, reason: prot.reason });
            continue;
          }
          try {
            const st = await fsp.lstat(full);
            const placeholder = await platform.isCloudPlaceholder(full, st);
            if (placeholder) continue;
            const fileBytes = platform.getActualDiskBytes(st);
            bytes += fileBytes;
            fileCount++;
            cleanableFiles.push({ name: e.name, path: full, bytes: fileBytes, isDir: false });
          } catch {
            // Okunamayan dosya atlanır
          }
        }
      }
    }

    await walk(rootDir, 0);
    cleanableFiles.sort((a, b) => b.bytes - a.bytes);
    return { bytes, fileCount, cleanableFiles, protectedFiles };
  }

  for (const t of targets) {
    if (!t?.path || !fs.existsSync(t.path)) continue;
    const res = await inspectAdobeTree(t.path);
    totalProtectedSkipped += res.protectedFiles.length;
    if (res.bytes === 0 && res.fileCount === 0 && res.protectedFiles.length === 0) continue;

    totalBytes += res.bytes;
    items.push({
      id: t.id || path.basename(t.path).toLowerCase().replace(/\s+/g, '_'),
      name: t.name || path.basename(t.path),
      path: path.resolve(t.path),
      bytes: res.bytes,
      fileCount: res.fileCount,
      safe: true,
      hasProtectedInside: res.protectedFiles.length > 0,
      protectedCount: res.protectedFiles.length,
      protectedFiles: res.protectedFiles.slice(0, 20),
      // Korunan dosya varsa klasörün kendisi değil, yalnızca güvenli alt önbellek dosyaları temizlenir
      cleanablePaths: res.cleanableFiles.map((f) => f.path),
      children: res.cleanableFiles.slice(0, 25),
    });
  }

  items.sort((a, b) => b.bytes - a.bytes);
  return {
    category: 'adobe',
    totalBytes,
    itemCount: items.length,
    protectedSkippedCount: totalProtectedSkipped,
    items,
  };
}

/**
 * Madde 10: Kurulu uygulamalar, paket boyutu, ilişkili Cache belleği ve toplam alan analizi.
 * opts.appDirs / opts.cacheDirs / opts.supportDirs sentetik testler için override edilebilir.
 */
export async function scanApps(opts = {}) {
  const targets = platform.getScanTargets();
  const home = os.homedir();
  const defaultAppDirs = process.platform === 'win32'
    ? [
        targets.appsDir,
        path.join(process.env.ProgramFiles || 'C:\\Program Files'),
        path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'),
      ].filter((d) => d && fs.existsSync(d))
    : [targets.appsDir].filter((d) => d && fs.existsSync(d));

  const appDirs = Array.isArray(opts.appDirs)
    ? opts.appDirs.filter((d) => d && fs.existsSync(d))
    : defaultAppDirs;

  const defaultCacheDirs = process.platform === 'darwin'
    ? [path.join(home, 'Library', 'Caches')]
    : [path.join(process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'))];

  const cacheDirs = Array.isArray(opts.cacheDirs)
    ? opts.cacheDirs.filter((d) => d && fs.existsSync(d))
    : defaultCacheDirs.filter((d) => d && fs.existsSync(d));

  const cacheDirSet = new Set(cacheDirs.map((d) => path.resolve(d)));

  const defaultSupportDirs = (targets.appSupportDirs || []).filter(
    (d) => d && fs.existsSync(d) && !cacheDirSet.has(path.resolve(d))
  );
  const supportDirs = Array.isArray(opts.supportDirs)
    ? opts.supportDirs.filter((d) => d && fs.existsSync(d) && !cacheDirSet.has(path.resolve(d)))
    : defaultSupportDirs;

  const containersDir = opts.containersDir !== undefined
    ? opts.containersDir
    : (process.platform === 'darwin' ? path.join(home, 'Library', 'Containers') : null);

  // Performans: cache ve support dizin listelerini bir kez oku
  const cacheDirEntries = [];
  for (const dir of cacheDirs) {
    try {
      cacheDirEntries.push({ dir, names: await fsp.readdir(dir) });
    } catch {
      // Erişim yok
    }
  }
  const supportDirEntries = [];
  for (const dir of supportDirs) {
    try {
      supportDirEntries.push({ dir, names: await fsp.readdir(dir) });
    } catch {
      // Erişim yok
    }
  }

  const apps = [];
  const seenNames = new Set();

  for (const appsDir of appDirs) {
    try {
      const entries = await fsp.readdir(appsDir, { withFileTypes: true });
      for (const e of entries.slice(0, 150)) {
        if (!opts.appDirs && process.platform === 'darwin' && !e.name.endsWith('.app')) continue;
        if (opts.appDirs && !e.name.endsWith('.app') && !e.isDirectory()) continue;
        if (!opts.appDirs && process.platform === 'win32' && !e.isDirectory()) continue;

        const appPath = path.join(appsDir, e.name);
        const baseName = e.name.replace(/\.app$/i, '');
        const key = baseName.toLowerCase();
        if (seenNames.has(key)) continue;
        seenNames.add(key);

        const m = await measurePath(appPath, {
          maxDepth: opts.appMaxDepth ?? 8,
          maxEntries: opts.appMaxEntries ?? 15000,
        });

        const cacheItems = [];
        const supportItems = [];
        const seenRelated = new Set();
        const needle = baseName.toLowerCase().replace(/\s+/g, '');
        const bundleId = (process.platform === 'darwin' && e.name.endsWith('.app'))
          ? await readBundleId(appPath)
          : null;

        if (needle.length >= 2 || bundleId) {
          // 1. Doğrudan Caches dizinlerinden eşleşen uygulama önbellekleri
          for (const { dir, names } of cacheDirEntries) {
            for (const se of names) {
              if (se.startsWith('com.apple.') && !(bundleId && bundleId.toLowerCase().startsWith('com.apple.'))) continue;
              if (matchesAppLeftover(se, baseName, bundleId)) {
                const cPath = path.resolve(dir, se);
                if (seenRelated.has(cPath)) continue;
                seenRelated.add(cPath);
                const cm = await measurePath(cPath, { maxDepth: 6, maxEntries: 5000 });
                cacheItems.push({ name: se, path: cPath, bytes: cm.bytes, kind: 'cache' });
              }
            }
          }

          // 2. macOS Sandbox Container önbelleği (~/Library/Containers/<bundleId>/Data/Library/Caches)
          if (containersDir && bundleId && fs.existsSync(containersDir)) {
            const containerCache = path.resolve(containersDir, bundleId, 'Data', 'Library', 'Caches');
            if (fs.existsSync(containerCache) && !seenRelated.has(containerCache)) {
              seenRelated.add(containerCache);
              const cm = await measurePath(containerCache, { maxDepth: 6, maxEntries: 5000 });
              if (cm.bytes > 0) {
                cacheItems.push({ name: `${bundleId} (Container Cache)`, path: containerCache, bytes: cm.bytes, kind: 'cache' });
              }
            }
          }

          // 3. Diğer destek/tercih/kalıntı klasörleri (içlerindeki Cache/Caches alt klasörleri cacheBytes'a ayrılır)
          for (const { dir, names } of supportDirEntries) {
            for (const se of names) {
              if (se.startsWith('com.apple.')) continue;
              if (matchesAppLeftover(se, baseName, bundleId)) {
                const lPath = path.resolve(dir, se);
                if (seenRelated.has(lPath)) continue;
                seenRelated.add(lPath);

                // Altında "Cache" / "Caches" / "Code Cache" / "GPUCache" klasörleri varsa cache olarak ayır
                const subCacheExcludes = [];
                try {
                  const lst = await fsp.lstat(lPath);
                  if (lst.isDirectory()) {
                    const subEntries = await fsp.readdir(lPath, { withFileTypes: true });
                    for (const sub of subEntries) {
                      if (sub.isDirectory() && /^(cache|caches|code cache|gpucache|dawncache|shader\s?cache)$/i.test(sub.name)) {
                        const subCachePath = path.resolve(lPath, sub.name);
                        if (!seenRelated.has(subCachePath)) {
                          seenRelated.add(subCachePath);
                          subCacheExcludes.push(subCachePath);
                          const scm = await measurePath(subCachePath, { maxDepth: 5, maxEntries: 3000 });
                          if (scm.bytes > 0) {
                            cacheItems.push({ name: `${se}/${sub.name}`, path: subCachePath, bytes: scm.bytes, kind: 'cache' });
                          }
                        }
                      }
                    }
                  }
                } catch {
                  // Alt klasör okunamadı
                }

                const lm = await measurePath(lPath, {
                  maxDepth: 5,
                  maxEntries: 3000,
                  excludePaths: subCacheExcludes,
                });
                supportItems.push({ name: se, path: lPath, bytes: lm.bytes, kind: 'support' });
              }
            }
          }
        }

        const appBytes = m.bytes;
        const cacheBytes = cacheItems.reduce((acc, x) => acc + x.bytes, 0);
        const supportBytes = supportItems.reduce((acc, x) => acc + x.bytes, 0);
        const leftoverBytes = cacheBytes + supportBytes;
        const totalBytes = appBytes + leftoverBytes;
        const leftovers = [...cacheItems, ...supportItems].sort((a, b) => b.bytes - a.bytes);

        apps.push({
          name: baseName,
          bundleId,
          path: appPath,
          bytes: appBytes,
          appBytes,
          cacheBytes,
          supportBytes,
          leftoverBytes,
          totalBytes,
          cachePaths: cacheItems.sort((a, b) => b.bytes - a.bytes).slice(0, 12),
          leftovers: leftovers.slice(0, 16),
        });
      }
    } catch {
      // Uygulamalar okunamadı
    }
  }

  apps.sort((a, b) => b.totalBytes - a.totalBytes);
  const totalAppBytes = apps.reduce((acc, a) => acc + a.appBytes, 0);
  const totalCacheBytes = apps.reduce((acc, a) => acc + a.cacheBytes, 0);
  const totalBytes = apps.reduce((acc, a) => acc + a.totalBytes, 0);
  return { apps, totalBytes, totalAppBytes, totalCacheBytes };
}

const LEFTOVER_NAMED_PROTECTIONS = [
  { re: /umutcanfx/i, reason: 'UmutcanFX eklenti ve araç verisi korunuyor (silinirse kurgu/otomasyon eklentileri bozulabilir).' },
  { re: /geoservices/i, reason: 'macOS GeoServices konum ve harita sistem verisi korunuyor.' },
  { re: /velopack/i, reason: 'Velopack uygulama güncelleyici/paketleyici verisi korunuyor.' },
  { re: /csxs/i, reason: 'Adobe CSXS / CEP eklenti altyapısı korunuyor.' },
  { re: /airobin/i, reason: 'AIRobin yapay zeka / araç uygulama verisi korunuyor.' },
];

const LEFTOVER_APPLE_SYSTEM_TOKENS = [
  'apple', 'comapple', 'icloud', 'clouddocs', 'crashreporter', 'mobilesync', 'syncservices',
  'dock', 'finder', 'knowledge', 'addressbook', 'callhistory', 'calendars', 'contacts',
  'mail', 'messages', 'safari', 'spotlight', 'terminal', 'xcode', 'system', 'sharedfilelist',
  'metadata', 'quicklook', 'cloudkit', 'coreservices', 'launchservices', 'keychain',
];

const LEFTOVER_VENDOR_RUNTIME_TOKENS = [
  'google', 'adobe', 'microsoft', 'mozilla', 'homebrew', 'node', 'npm', 'pip', 'python',
  'swift', 'oer', 'temizlikrobotu', 'cleanmyoer', 'gemini', 'antigravity', 'cef', 'crashpad',
  'electron', 'squirrel', 'sparkle', 'windows', 'temp',
];

const LEFTOVER_PLUGIN_RE = /(?:^|[^a-z0-9])(plug[-_ ]?ins?|cep|vst3?|components|audio|extensions|scripts|presets|luts|fonts)(?:$|[^a-z0-9])/i;
const LEFTOVER_SENSITIVE_RE = /(license|licence|pref|setting|config|auth|token|keychain|wallet|credential|database|backup)/i;

function classifyOrphanedLeftoverEntry({ name, fullPath, location, isDir, isSymlink, whitelist }) {
  const lower = String(name || '').toLowerCase();
  const norm = lower.replace(/\.plist$/i, '').replace(/[^a-z0-9]/g, '');

  if (isSymlink) {
    return { protected: true, cleanable: false, protectionReason: 'Sembolik bağ güvenlik nedeniyle korunuyor.' };
  }

  const prot = isPathProtectedForDeletion(fullPath, whitelist);
  if (prot.protected) {
    return { protected: true, cleanable: false, protectionReason: prot.reason || 'Korunan yol listesinde yer alıyor.' };
  }

  for (const rule of LEFTOVER_NAMED_PROTECTIONS) {
    if (rule.re.test(name) || rule.re.test(fullPath)) {
      return { protected: true, cleanable: false, protectionReason: rule.reason };
    }
  }

  if (lower.startsWith('com.apple.') || LEFTOVER_APPLE_SYSTEM_TOKENS.some((t) => norm.includes(t))) {
    return { protected: true, cleanable: false, protectionReason: 'Apple / macOS sistem bileşeni korunuyor.' };
  }

  if (lower.startsWith('group.') || lower.includes('shared') || lower.includes('common') || lower.includes('ortak')) {
    return { protected: true, cleanable: false, protectionReason: 'Paylaşılan / ortak uygulama klasörü korunuyor.' };
  }

  if (LEFTOVER_PLUGIN_RE.test(name) || LEFTOVER_PLUGIN_RE.test(fullPath)) {
    return { protected: true, cleanable: false, protectionReason: 'Eklenti, önayar veya bileşen klasörü (Plug-ins/CEP/VST/Components) korunuyor.' };
  }

  if (LEFTOVER_VENDOR_RUNTIME_TOKENS.some((t) => norm.includes(t))) {
    return { protected: true, cleanable: false, protectionReason: 'Sistem, geliştirici veya üretici ortak verisi korunuyor.' };
  }

  const locLower = String(location || '').toLowerCase();
  if (locLower === 'preferences' || lower.endsWith('.plist')) {
    return { protected: true, cleanable: false, protectionReason: 'Uygulama ayar ve tercih verisi (Preferences) güvenlik nedeniyle korunuyor.' };
  }

  if (locLower === 'application support') {
    return { protected: true, cleanable: false, protectionReason: 'Uygulama destek, lisans veya kullanıcı verisi (Application Support) güvenlik nedeniyle korunuyor.' };
  }

  if (locLower === 'containers') {
    return { protected: true, cleanable: false, protectionReason: 'Uygulama kapsayıcı verisi (Containers) ayar veya belge içerebileceğinden korunuyor.' };
  }

  if (locLower !== 'caches') {
    return { protected: true, cleanable: false, protectionReason: 'Yeniden üretilebilir önbellek dışında kalan belirsiz veri güvenlik nedeniyle korunuyor.' };
  }

  if (!isDir) {
    return { protected: true, cleanable: false, protectionReason: 'Önbellek kökündeki tekil/belirsiz dosya güvenlik nedeniyle korunuyor.' };
  }

  if (norm.length < 4) {
    return { protected: true, cleanable: false, protectionReason: 'Kısa ve belirsiz klasör adı güvenlik nedeniyle korunuyor.' };
  }

  if (LEFTOVER_SENSITIVE_RE.test(lower)) {
    return { protected: true, cleanable: false, protectionReason: 'Ayar, tercih veya lisans verisi olabileceği için korunuyor.' };
  }

  return { protected: false, cleanable: true, protectionReason: null };
}

/** Daha önce silinmiş uygulamaların geride bıraktığı yetim atıkları (Orphaned Leftovers) sıkı koruma kurallarıyla tarar. */
export async function scanOrphanedLeftovers(opts = {}) {
  const settings = loadSettings();
  const targets = platform.getScanTargets();
  const home = os.homedir();

  const installedTokens = new Set();
  if (Array.isArray(opts.installedApps)) {
    for (const appName of opts.installedApps) {
      if (typeof appName !== 'string' || !appName.trim()) continue;
      const clean = appName.replace(/\.app$/i, '').toLowerCase().replace(/[^a-z0-9]/g, '');
      if (clean.length >= 3) installedTokens.add(clean);
    }
  } else {
    const appRoots = process.platform === 'darwin'
      ? ['/Applications', '/System/Applications', path.join(home, 'Applications')]
      : [targets.appsDir, 'C:\\Program Files', 'C:\\Program Files (x86)'].filter(Boolean);

    for (const dir of appRoots) {
      if (!fs.existsSync(dir)) continue;
      try {
        const entries = await fsp.readdir(dir);
        for (const name of entries) {
          const clean = name.replace(/\.app$/i, '').toLowerCase().replace(/[^a-z0-9]/g, '');
          if (clean.length >= 3) installedTokens.add(clean);
          if (process.platform === 'darwin' && name.endsWith('.app')) {
            const id = await readBundleId(path.join(dir, name));
            if (id) installedTokens.add(id.toLowerCase().replace(/[^a-z0-9]/g, ''));
          }
        }
      } catch {
        // Erişim yok
      }
    }
  }

  const scanDirs = Array.isArray(opts.roots)
    ? opts.roots
        .map((r) => (typeof r === 'string' ? { label: path.basename(r), path: r } : r))
        .filter((r) => r && typeof r.path === 'string' && r.path.trim())
    : (process.platform === 'darwin'
        ? [
            { label: 'Application Support', path: path.join(home, 'Library', 'Application Support') },
            { label: 'Caches', path: path.join(home, 'Library', 'Caches') },
            { label: 'Preferences', path: path.join(home, 'Library', 'Preferences') },
            { label: 'Containers', path: path.join(home, 'Library', 'Containers') },
          ]
        : (targets.appSupportDirs || []).map((p) => ({ label: path.basename(p), path: p })));

  const cleanableItems = [];
  const protectedItems = [];
  let totalBytes = 0;
  let cleanableBytes = 0;

  for (const dirInfo of scanDirs) {
    if (!fs.existsSync(dirInfo.path)) continue;
    try {
      const entries = await fsp.readdir(dirInfo.path, { withFileTypes: true });
      for (const e of entries.slice(0, 220)) {
        if (e.name.startsWith('.')) continue;
        const lower = e.name.toLowerCase();
        const norm = lower.replace(/\.plist$/i, '').replace(/[^a-z0-9]/g, '');

        let isInstalled = false;
        if (norm.length >= 3) {
          for (const tok of installedTokens) {
            if (norm === tok || (norm.length >= 4 && tok.length >= 4 && (norm.includes(tok) || tok.includes(norm)))) {
              isInstalled = true;
              break;
            }
          }
        }
        if (isInstalled) continue;

        const fullPath = path.join(dirInfo.path, e.name);
        const isSymlink = e.isSymbolicLink();
        let modifiedAt = 0;
        try {
          modifiedAt = (await fsp.lstat(fullPath)).mtimeMs;
        } catch {
          continue;
        }

        const m = isSymlink
          ? { bytes: 0, logicalBytes: 0 }
          : await measurePath(fullPath, { maxDepth: 3, maxEntries: 300 });
        const bytes = m.bytes || m.logicalBytes || 0;
        if (bytes <= 0 && !isSymlink) continue;

        const cls = classifyOrphanedLeftoverEntry({
          name: e.name,
          fullPath,
          location: dirInfo.label,
          isDir: e.isDirectory(),
          isSymlink,
          whitelist: settings.whitelist,
        });

        const item = {
          name: e.name,
          path: fullPath,
          location: dirInfo.label,
          modifiedAt,
          bytes,
          isDir: e.isDirectory(),
          protected: cls.protected,
          cleanable: cls.cleanable,
          protectionReason: cls.protectionReason,
        };

        totalBytes += bytes;
        if (cls.cleanable) {
          cleanableBytes += bytes;
          cleanableItems.push(item);
        } else {
          protectedItems.push(item);
        }
      }
    } catch {
      // Erişim yok
    }
  }

  cleanableItems.sort((a, b) => b.bytes - a.bytes);
  protectedItems.sort((a, b) => b.bytes - a.bytes);

  const visibleCleanable = cleanableItems.slice(0, 80);
  const visibleProtected = protectedItems.slice(0, 80);
  const items = [...visibleCleanable, ...visibleProtected];

  return {
    totalBytes,
    cleanableBytes,
    count: items.length,
    cleanableCount: cleanableItems.length,
    protectedCount: protectedItems.length,
    items,
    cleanableItems: visibleCleanable,
    protectedItems: visibleProtected,
  };
}

/** Eklentiler (Adobe CEP, VST3, AU, QuickLook). */
export async function scanExtensions() {
  const dirs = platform.getScanTargets().extensionsDirs || [];
  const groups = [];

  for (const d of dirs) {
    if (!fs.existsSync(d.path)) continue;
    try {
      const entries = await fsp.readdir(d.path, { withFileTypes: true });
      const items = [];
      for (const e of entries.slice(0, 60)) {
        const fullPath = path.join(d.path, e.name);
        const m = await measurePath(fullPath, { maxDepth: 2, maxEntries: 200 });
        items.push({ name: e.name, path: fullPath, bytes: m.bytes });
      }
      if (items.length > 0) {
        groups.push({ groupName: d.name, path: d.path, items });
      }
    } catch {
      // Atla
    }
  }
  return { groups };
}

function tokenize(str) {
  return String(str || '').toLowerCase().split(/[^a-z0-9ğüşöçıİ]+/i).filter(Boolean);
}

/**
 * F-05: Kalıntı klasörü eşleşmesi alt-dize ile DEĞİL; tam ad, Bundle ID öneki veya kelime sınırıyla yapılır.
 * "Arc" -> "Search" veya "One" -> "OneDrive" gibi yanlış eşleşmeler engellenir.
 */
export function matchesAppLeftover(folderName, appName, bundleId = null) {
  const se = String(folderName || '');
  const seLower = se.toLowerCase();
  if (bundleId && (seLower === bundleId.toLowerCase() || seLower.startsWith(bundleId.toLowerCase() + '.'))) return true;
  const needle = String(appName || '').toLowerCase().replace(/[\s._-]+/g, '');
  if (!needle) return false;
  if (seLower.replace(/[\s._-]+/g, '') === needle) return true;
  if (needle.length < 5) return false; // kısa adlar yalnızca tam eşleşir
  const a = tokenize(appName);
  const b = tokenize(se);
  if (a.length === 0 || a.length > b.length) return false;
  for (let i = 0; i + a.length <= b.length; i++) {
    if (a.every((t, j) => b[i + j] === t)) return true;
  }
  return false;
}

async function readBundleId(appPath) {
  try {
    const { execFile } = await import('node:child_process');
    return await new Promise((resolve) => {
      execFile('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', path.join(appPath, 'Contents', 'Info.plist')],
        { timeout: 2000 }, (err, stdout) => resolve(err ? null : String(stdout || '').trim() || null));
    });
  } catch {
    return null;
  }
}

/**
 * Madde 6: Space Lens (Alan Merceği) — Kesin toplamlı, derinlik/öğe kırpmasız disk haritası.
 * - Önceki 60 öğe / maxDepth:4 / maxEntries:1200 erken kesme hataları giderildi.
 * - Hardlinkler paylaşılan seenInodes ile tek kez sayılır.
 * - Alt klasör ve gizli dosya toplamları üst klasöre eksiksiz yansır.
 */
export async function scanSpaceLens(targetDir = null, opts = {}) {
  const root = targetDir && fs.existsSync(targetDir) ? path.resolve(targetDir) : os.homedir();
  const maxDepth = opts.maxDepth ?? 64;
  const maxEntries = opts.maxEntries ?? 250000;
  const limit = opts.limit ?? 50;
  const seenInodes = new Set();

  const homeDir = os.homedir();
  const isHomeDir = root === homeDir;
  const isSystemRoot = root === '/' || /^[A-Za-z]:\\?$/.test(root);
  const scopeLabel = isSystemRoot
    ? 'Başlangıç Diski (/)'
    : isHomeDir
      ? `Kullanıcı Klasörü (${path.basename(homeDir)})`
      : path.basename(root) || root;

  let volumeTotalBytes = null;
  let volumeFreeBytes = null;
  let volumeUsedBytes = null;
  try {
    const sfs = await fsp.statfs(root);
    volumeTotalBytes = Number(sfs.blocks) * Number(sfs.bsize);
    volumeFreeBytes = Number(sfs.bavail) * Number(sfs.bsize);
    volumeUsedBytes = Math.max(0, volumeTotalBytes - volumeFreeBytes);
  } catch { /* ignore */ }

  const inaccessiblePaths = [];
  const entries = [];
  let totalBytes = 0;
  let totalLogicalBytes = 0;
  let totalCloudBytes = 0;
  let totalFileCount = 0;
  let anyTruncated = false;

  try {
    const list = await fsp.readdir(root, { withFileTypes: true });
    for (const e of list) {
      if (e.isSymbolicLink()) continue;
      const fullPath = path.join(root, e.name);
      let m;
      try {
        m = await measurePath(fullPath, { maxDepth, maxEntries, seenInodes });
      } catch (err) {
        if (err.code === 'EACCES' || err.code === 'EPERM') {
          inaccessiblePaths.push(fullPath);
        }
        continue;
      }
      if (m.truncated) anyTruncated = true;
      if (m.bytes === 0 && m.cloudBytes === 0 && !e.isDirectory()) continue;
      if (m.bytes === 0 && m.cloudBytes === 0 && m.fileCount === 0) continue;

      totalBytes += m.bytes;
      totalLogicalBytes += m.logicalBytes;
      totalCloudBytes += m.cloudBytes;
      totalFileCount += m.fileCount;
      entries.push({
        name: e.name,
        path: fullPath,
        isDir: e.isDirectory(),
        bytes: m.bytes,
        logicalBytes: m.logicalBytes,
        cloudBytes: m.cloudBytes,
        cloudOnly: m.bytes === 0 && m.cloudBytes > 0, // F-02: buluttaki öğe sepete eklenemez
        fileCount: m.fileCount,
        truncated: m.truncated,
      });
    }
  } catch (err) {
    return {
      path: root,
      parent: path.dirname(root) !== root ? path.dirname(root) : null,
      scopeLabel,
      isHomeDir,
      isSystemRoot,
      volumeTotalBytes,
      volumeFreeBytes,
      volumeUsedBytes,
      unmeasuredBytes: volumeUsedBytes,
      inaccessiblePaths: [root],
      inaccessibleCount: 1,
      totalBytes: 0,
      totalLogicalBytes: 0,
      totalCloudBytes: 0,
      totalFileCount: 0,
      otherBytes: 0,
      otherCount: 0,
      truncated: false,
      entries: [],
      error: err.message,
    };
  }

  entries.sort((a, b) => b.bytes - a.bytes || b.cloudBytes - a.cloudBytes || a.name.localeCompare(b.name));
  const visible = entries.slice(0, limit).map((item) => ({
    ...item,
    percent: totalBytes > 0 ? Number(((item.bytes / totalBytes) * 100).toFixed(1)) : 0,
  }));
  const rest = entries.slice(limit);
  const otherBytes = rest.reduce((acc, x) => acc + x.bytes, 0);
  const unmeasuredBytes = volumeUsedBytes !== null ? Math.max(0, volumeUsedBytes - totalBytes) : null;

  return {
    path: root,
    parent: path.dirname(root) !== root ? path.dirname(root) : null,
    scopeLabel,
    isHomeDir,
    isSystemRoot,
    volumeTotalBytes,
    volumeFreeBytes,
    volumeUsedBytes,
    unmeasuredBytes,
    inaccessiblePaths,
    inaccessibleCount: inaccessiblePaths.length,
    totalBytes,
    totalLogicalBytes,
    totalCloudBytes,
    totalFileCount,
    totalEntriesCount: entries.length,
    otherBytes,
    otherCount: rest.length,
    truncated: anyTruncated,
    entries: visible,
  };
}

/** Büyük dosyalar ve SHA-256 parmak iziyle birebir kopya (Duplicate) dosya bulucu. */
export async function scanLargeAndDuplicates(opts = {}) {
  const settings = loadSettings();
  const root = opts.path && fs.existsSync(opts.path) ? path.resolve(opts.path) : path.join(os.homedir(), 'Downloads');
  const minBytes = Math.max(1, Number(opts.minMb || 50)) * 1024 * 1024;
  const maxFiles = 3000;

  const largeFiles = [];
  const sizeBuckets = new Map();
  let scanned = 0;

  async function walk(dir, depth) {
    if (depth > 5 || scanned >= maxFiles) return;
    let list;
    try {
      list = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of list) {
      if (scanned >= maxFiles) break;
      if (e.isSymbolicLink()) continue;
      const fullPath = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name.startsWith('.') || e.name === 'node_modules') continue;
        await walk(fullPath, depth + 1);
      } else if (e.isFile()) {
        scanned++;
        if (isPathProtectedForDeletion(fullPath, settings.whitelist).protected) continue;
        try {
          const st = await fsp.lstat(fullPath);
          const placeholder = await platform.isCloudPlaceholder(fullPath, st);
          if (placeholder) continue;
          const bytes = platform.getActualDiskBytes(st);
          if (bytes >= minBytes) {
            largeFiles.push({
              name: e.name,
              path: fullPath,
              bytes,
              modifiedAt: st.mtime.toISOString(),
            });
          }
          // Duplicate tespiti için 100 KB üzeri dosyaları boyut kovasına koy
          if (bytes >= 100 * 1024 && bytes <= 500 * 1024 * 1024) {
            if (!sizeBuckets.has(bytes)) sizeBuckets.set(bytes, []);
            sizeBuckets.get(bytes).push({
              path: fullPath,
              name: e.name,
              bytes,
              mtimeMs: st.mtimeMs,
            });
          }
        } catch {
          // Atla
        }
      }
    }
  }

  await walk(root, 0);
  largeFiles.sort((a, b) => b.bytes - a.bytes);

  // Yalnızca aynı boyutta 2+ dosya olan kovaları SHA-256 ile doğrula (hızlı ve kesin)
  const duplicates = [];
  let dupChecked = 0;
  for (const [bytes, fileEntries] of sizeBuckets.entries()) {
    if (fileEntries.length < 2 || dupChecked > 80) continue;
    const hashMap = new Map();
    for (const fileInfo of fileEntries) {
      dupChecked++;
      try {
        const h = await computeFileSha256(fileInfo.path);
        if (!hashMap.has(h)) hashMap.set(h, []);
        hashMap.get(h).push(fileInfo);
      } catch {
        // Okunamayan dosya atlanır
      }
    }
    for (const [hash, matchedFiles] of hashMap.entries()) {
      if (matchedFiles.length >= 2) {
        matchedFiles.sort((a, b) => a.mtimeMs - b.mtimeMs || a.path.localeCompare(b.path));
        duplicates.push({
          groupId: `dup_${hash.slice(0, 16)}_${bytes}`,
          sha256: hash,
          hash,
          bytes,
          wastedBytes: bytes * (matchedFiles.length - 1),
          files: matchedFiles,
        });
      }
    }
  }

  duplicates.sort((a, b) => b.wastedBytes - a.wastedBytes);
  return {
    root,
    minMb: Math.round(minBytes / (1024 * 1024)),
    largeFiles: largeFiles.slice(0, 60),
    duplicates: duplicates.slice(0, 40),
    totalWastedBytes: duplicates.reduce((acc, d) => acc + d.wastedBytes, 0),
  };
}

/** Akıllı Bakım (Smart Care) — 5 sütunlu tek tık sistem taraması ve Sağlık Skoru (0–100). */
export async function scanSmartCare() {
  const [stats, junk, creative, clutter, security] = await Promise.all([
    platform.getSystemStats(),
    scanCategory('junk'),
    scanCategory('creative'),
    scanClutter(),
    scanSecurity(),
  ]);

  const cleanableBytes = junk.totalBytes + creative.totalBytes + clutter.totalBytes;

  // Sağlık skoru hesaplama (Disk doluluğu, güvenlik kalkanları ve biriken önbellek ağırlıklı)
  let healthScore = 100;
  if (stats.diskPercent > 85) healthScore -= 25;
  else if (stats.diskPercent > 70) healthScore -= 12;
  if (cleanableBytes > 5 * 1024 * 1024 * 1024) healthScore -= 18;
  else if (cleanableBytes > 1 * 1024 * 1024 * 1024) healthScore -= 9;
  if (security.securityScore < 100) {
    healthScore -= Math.round((100 - security.securityScore) * 0.35);
  }
  if (security.threats.length > 0) healthScore -= 25;
  healthScore = Math.max(15, Math.min(100, healthScore));

  // Akıllı temizlik için güvenli aday yollar
  const safeCandidatePaths = [];
  for (const item of [...junk.items, ...creative.items]) {
    if (!item.safe || item.protected) continue;
    if (item.children && item.children.length > 0) {
      for (const ch of item.children) {
        safeCandidatePaths.push({ path: ch.path, bytes: ch.bytes, category: item.name });
      }
    } else {
      safeCandidatePaths.push({ path: item.path, bytes: item.bytes, category: item.name });
    }
  }
  for (const cl of clutter.items) {
    if (cl.reason === 'Yarım kalmış indirme') {
      safeCandidatePaths.push({ path: cl.path, bytes: cl.bytes, category: 'Yarım İndirme' });
    }
  }

  return {
    scannedAt: new Date().toISOString(),
    healthScore,
    cleanableBytes,
    stats,
    pillars: {
      junk: { totalBytes: junk.totalBytes, count: junk.itemCount },
      creative: { totalBytes: creative.totalBytes, count: creative.itemCount },
      clutter: { totalBytes: clutter.totalBytes, count: clutter.itemCount },
      security: { score: security.securityScore, threatCount: security.threats.length },
    },
    safeCandidatePaths: safeCandidatePaths.slice(0, 120),
  };
}
