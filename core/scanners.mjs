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

/** Bir klasörün gerçek yerel disk boyutunu ve dosya sayısını asenkron hesaplar (bulut dosyalarını indirtmez). */
export async function measurePath(targetPath, opts = {}) {
  const maxDepth = opts.maxDepth ?? 6;
  const maxEntries = opts.maxEntries ?? 4000;
  const excludeSet = new Set((opts.excludePaths || []).map((p) => path.resolve(p)));
  let totalBytes = 0;
  let cloudBytes = 0;
  let fileCount = 0;
  let scannedEntries = 0;

  async function walk(curPath, depth) {
    if (depth > maxDepth || scannedEntries >= maxEntries) return;
    if (depth > 0 && excludeSet.has(path.resolve(curPath))) return;
    let st;
    try {
      st = await fsp.lstat(curPath);
    } catch {
      return;
    }
    if (st.isSymbolicLink()) return;
    if (st.isFile()) {
      scannedEntries++;
      const placeholder = await platform.isCloudPlaceholder(curPath, st);
      if (placeholder) {
        cloudBytes += st.size || 0;
      } else {
        totalBytes += platform.getActualDiskBytes(st);
        fileCount++;
      }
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
      if (scannedEntries >= maxEntries) break;
      if (entry.isSymbolicLink()) continue;
      const child = path.join(curPath, entry.name);
      if (entry.isDirectory()) {
        await walk(child, depth + 1);
      } else if (entry.isFile()) {
        scannedEntries++;
        try {
          const cst = await fsp.lstat(child);
          const placeholder = await platform.isCloudPlaceholder(child, cst);
          if (placeholder) {
            cloudBytes += cst.size || 0;
          } else {
            totalBytes += platform.getActualDiskBytes(cst);
            fileCount++;
          }
        } catch {
          // Erişim izni yok
        }
      }
    }
  }

  await walk(targetPath, 0);
  return { bytes: totalBytes, cloudBytes, fileCount, truncated: scannedEntries >= maxEntries };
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

/** Kurulu uygulamalar ve ilişkili kalıntı klasörleri (Pearcleaner / AppCleaner ilhamlı). */
export async function scanApps() {
  const targets = platform.getScanTargets();
  const appDirs = process.platform === 'win32'
    ? [
        targets.appsDir,
        path.join(process.env.ProgramFiles || 'C:\\Program Files'),
        path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'),
      ].filter((d) => d && fs.existsSync(d))
    : [targets.appsDir].filter((d) => d && fs.existsSync(d));

  const apps = [];
  const seenNames = new Set();

  for (const appsDir of appDirs) {
    try {
      const entries = await fsp.readdir(appsDir, { withFileTypes: true });
      for (const e of entries.slice(0, 120)) {
        if (process.platform === 'darwin' && !e.name.endsWith('.app')) continue;
        if (process.platform === 'win32' && !e.isDirectory()) continue;
        const appPath = path.join(appsDir, e.name);
        const baseName = e.name.replace(/\.app$/i, '');
        const key = baseName.toLowerCase();
        if (seenNames.has(key)) continue;
        seenNames.add(key);

        const m = await measurePath(appPath, { maxDepth: 2, maxEntries: 400 });

        // İlişkili kalıntı klasörlerini bul (Application Support / Caches / Preferences / AppData)
        const leftovers = [];
        const needle = baseName.toLowerCase().replace(/\s+/g, '');
        const bundleId = process.platform === 'darwin' ? await readBundleId(appPath) : null;
        if (needle.length >= 3) {
          for (const supDir of targets.appSupportDirs || []) {
            if (!fs.existsSync(supDir)) continue;
            try {
              const supEntries = await fsp.readdir(supDir);
              for (const se of supEntries) {
                if (se.startsWith('com.apple.')) continue;
                if (matchesAppLeftover(se, baseName, bundleId)) {
                  const lPath = path.join(supDir, se);
                  const lm = await measurePath(lPath, { maxDepth: 2, maxEntries: 200 });
                  leftovers.push({ name: se, path: lPath, bytes: lm.bytes });
                }
              }
            } catch {
              // Erişim yok
            }
          }
        }

        const leftoverBytes = leftovers.reduce((acc, x) => acc + x.bytes, 0);
        apps.push({
          name: baseName,
          path: appPath,
          bytes: m.bytes,
          leftoverBytes,
          leftovers: leftovers.slice(0, 12),
        });
      }
    } catch {
      // Uygulamalar okunamadı
    }
  }

  apps.sort((a, b) => (b.bytes + b.leftoverBytes) - (a.bytes + a.leftoverBytes));
  const totalBytes = apps.reduce((acc, a) => acc + a.bytes + a.leftoverBytes, 0);
  return { apps, totalBytes };
}

/** Daha önce silinmiş uygulamaların geride bıraktığı yetim atıkları (Orphaned Leftovers) tarar. */
export async function scanOrphanedLeftovers() {
  const settings = loadSettings();
  const targets = platform.getScanTargets();
  const home = os.homedir();

  const installedTokens = new Set();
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
      }
    } catch {
      // Erişim yok
    }
  }

  const systemSafeList = [
    'apple', 'comapple', 'icloud', 'clouddocs', 'crashreporter', 'mobilesync', 'syncservices',
    'dock', 'finder', 'knowledge', 'addressbook', 'callhistory', 'calendars', 'contacts',
    'mail', 'messages', 'safari', 'spotlight', 'terminal', 'xcode', 'google', 'adobe',
    'microsoft', 'mozilla', 'homebrew', 'node', 'npm', 'pip', 'python', 'swift', 'oer',
    'temizlikrobotu', 'cleanmyoer', 'gemini', 'antigravity', 'system', 'sharedfilelist',
    'cef', 'crashpad', 'metadata', 'fonts', 'audio', 'quicklook', 'windows', 'temp',
  ];

  const scanDirs = process.platform === 'darwin'
    ? [
        { label: 'Application Support', path: path.join(home, 'Library', 'Application Support') },
        { label: 'Caches', path: path.join(home, 'Library', 'Caches') },
        { label: 'Preferences', path: path.join(home, 'Library', 'Preferences') },
        { label: 'Containers', path: path.join(home, 'Library', 'Containers') },
      ]
    : (targets.appSupportDirs || []).map((p) => ({ label: path.basename(p), path: p }));

  const leftovers = [];
  let totalBytes = 0;

  for (const dirInfo of scanDirs) {
    if (!fs.existsSync(dirInfo.path)) continue;
    try {
      const entries = await fsp.readdir(dirInfo.path, { withFileTypes: true });
      for (const e of entries.slice(0, 180)) {
        if (e.name.startsWith('.')) continue;
        const lower = e.name.toLowerCase();
        if (lower.startsWith('com.apple.') || lower.startsWith('group.com.apple.')) continue;

        const norm = lower.replace(/\.plist$/i, '').replace(/[^a-z0-9]/g, '');
        if (norm.length < 4) continue;
        if (systemSafeList.some((s) => norm.includes(s))) continue;

        let isInstalled = false;
        for (const tok of installedTokens) {
          if (norm.includes(tok) || tok.includes(norm)) {
            isInstalled = true;
            break;
          }
        }
        if (isInstalled) continue;

        const fullPath = path.join(dirInfo.path, e.name);
        if (isPathProtectedForDeletion(fullPath, settings.whitelist).protected) continue;

        const m = await measurePath(fullPath, { maxDepth: 3, maxEntries: 300 });
        if (m.bytes <= 0) continue;

        totalBytes += m.bytes;
        leftovers.push({
          name: e.name,
          path: fullPath,
          location: dirInfo.label,
          modifiedAt: (await fsp.lstat(fullPath)).mtimeMs,
          bytes: m.bytes,
          isDir: e.isDirectory(),
        });
      }
    } catch {
      // Erişim yok
    }
  }

  leftovers.sort((a, b) => b.bytes - a.bytes);
  return { totalBytes, count: leftovers.length, items: leftovers.slice(0, 80) };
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

/** Space Lens (Alan Merceği) — DaisyDisk + CleanMyMac tarzı interaktif görsel harita verisi. */
export async function scanSpaceLens(targetDir = null) {
  const root = targetDir && fs.existsSync(targetDir) ? path.resolve(targetDir) : os.homedir();
  const entries = [];
  let totalBytes = 0;

  try {
    const list = await fsp.readdir(root, { withFileTypes: true });
    for (const e of list.slice(0, 60)) {
      if (e.isSymbolicLink()) continue;
      const fullPath = path.join(root, e.name);
      const m = await measurePath(fullPath, { maxDepth: 4, maxEntries: 1200 });
      if (m.bytes === 0 && m.cloudBytes === 0) continue;
      totalBytes += m.bytes;
      entries.push({
        name: e.name,
        path: fullPath,
        isDir: e.isDirectory(),
        bytes: m.bytes,
        cloudBytes: m.cloudBytes,
        cloudOnly: m.bytes === 0 && m.cloudBytes > 0, // F-02: buluttaki öğe sepete eklenemez
        fileCount: m.fileCount,
      });
    }
  } catch (err) {
    return { path: root, parent: path.dirname(root), totalBytes: 0, entries: [], error: err.message };
  }

  entries.sort((a, b) => b.bytes - a.bytes);
  const top = entries.slice(0, 30).map((item) => ({
    ...item,
    percent: totalBytes > 0 ? Number(((item.bytes / totalBytes) * 100).toFixed(1)) : 0,
  }));

  return {
    path: root,
    parent: path.dirname(root) !== root ? path.dirname(root) : null,
    totalBytes,
    entries: top,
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
            sizeBuckets.get(bytes).push(fullPath);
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
  for (const [bytes, paths] of sizeBuckets.entries()) {
    if (paths.length < 2 || dupChecked > 80) continue;
    const hashMap = new Map();
    for (const p of paths) {
      dupChecked++;
      try {
        const h = await computeFileSha256(p);
        if (!hashMap.has(h)) hashMap.set(h, []);
        hashMap.get(h).push(p);
      } catch {
        // Okunamayan dosya atlanır
      }
    }
    for (const [hash, matchedPaths] of hashMap.entries()) {
      if (matchedPaths.length >= 2) {
        duplicates.push({
          sha256: hash.slice(0, 16),
          bytes,
          wastedBytes: bytes * (matchedPaths.length - 1),
          files: matchedPaths,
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
