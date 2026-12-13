/**
 * OER Temizlik Robotu v3 — Güvenlik Çekirdeği (Security Core)
 *
 * Geçmiş tüm güvenlik denetimlerinden (v2.3 -> v2.4 -> v3.0) çıkarılan derslerle:
 * - 256-bit CSPRNG oturum anahtarı & sabit zamanlı (constant-time) karşılaştırma
 * - DNS Rebinding (Host), CSRF (Origin + Sec-Fetch-Site), 2 MB DoS gövde limiti
 * - Path Traversal + Symlink kaçış koruması
 * - Çekirdek düzeyinde Korunan Sistem Yolları & Yaratıcı Proje (.prproj/.aep/.drp) koruması
 * - Zip-Slip & SHA-256 OTA doğrulaması
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export const MAX_REQUEST_BODY_BYTES = 2 * 1024 * 1024; // 2 MB DoS limiti

/** 256-bit (64 hex karakter) kriptografik oturum anahtarı üretir. */
export function generateSessionToken() {
  return crypto.randomBytes(32).toString('hex');
}

/** Zamanlama saldırılarına (timing attack) karşı sabit zamanlı token karşılaştırması. */
export function constantTimeTokenEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/** DNS Rebinding ve CSRF kontrolleri (yalnızca yerel HTTP köprüsü modunda). */
export function validateHttpSecurityHeaders(headers, activePort) {
  const host = String(headers['host'] || '').toLowerCase().trim();
  const allowedHosts = new Set([
    `127.0.0.1:${activePort}`,
    `localhost:${activePort}`,
  ]);
  if (!allowedHosts.has(host)) {
    return { ok: false, status: 403, error: 'Geçersiz Host başlığı (DNS Rebinding engellendi)' };
  }

  if (headers['origin']) {
    const origin = String(headers['origin']).toLowerCase().trim();
    const allowedOrigins = new Set([
      `http://127.0.0.1:${activePort}`,
      `http://localhost:${activePort}`,
    ]);
    if (!allowedOrigins.has(origin)) {
      return { ok: false, status: 403, error: 'Geçersiz Origin başlığı (CSRF engellendi)' };
    }
  }

  if (headers['sec-fetch-site']) {
    const sfs = String(headers['sec-fetch-site']).toLowerCase().trim();
    if (sfs !== 'same-origin' && sfs !== 'none') {
      return { ok: false, status: 403, error: 'Çapraz site isteği engellendi (Sec-Fetch-Site)' };
    }
  }

  const contentLength = Number(headers['content-length'] || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BODY_BYTES) {
    return { ok: false, status: 413, error: 'İstek gövdesi 2 MB üst sınırını aşıyor' };
  }

  return { ok: true };
}

/** Statik dosya sunumu için sıkı dizin içi yol çözümlemesi (prefix-bypass engelli). */
export function resolveSafeStaticPath(baseDir, requestedRelPath) {
  const resolvedBase = path.resolve(baseDir);
  const baseWithSep = resolvedBase.endsWith(path.sep) ? resolvedBase : resolvedBase + path.sep;
  let decoded = '';
  try {
    decoded = decodeURIComponent(requestedRelPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const cleaned = decoded.replace(/^[/\\]+/, '');
  const candidate = path.resolve(resolvedBase, cleaned || 'index.html');
  if (candidate !== resolvedBase && !candidate.startsWith(baseWithSep)) {
    return null;
  }
  return candidate;
}

/** Dosya adından path traversal ve tehlikeli karakterleri temizler. */
export function sanitizeFileName(name) {
  return String(name || 'dosya')
    .replace(/[/\\:*?"<>|\0]/g, '_')
    .replace(/\.\.+/g, '_')
    .trim()
    .slice(0, 180) || 'dosya';
}

/**
 * Silme/Shredder işlemlerinde ASLA silinemeyecek sistem kökleri ve kritik kullanıcı klasörleri.
 * Ayrıca video kurgu proje dosyaları (.prproj, .aep, .drp, .fcpxml) koruma altındadır.
 */
const PROTECTED_EXTENSIONS = new Set([
  '.prproj', '.aep', '.aepx', '.drp', '.fcpxml', '.kdbx', '.keychain', '.keychain-db',
]);

export function getProtectedRoots() {
  const home = os.homedir();
  const common = [
    path.resolve('/'),
    path.resolve(home),
    path.resolve(home, '.ssh'),
    path.resolve(home, '.gnupg'),
    path.resolve(home, '.aws'),
    path.resolve(home, 'Documents'),
    path.resolve(home, 'Desktop'),
    path.resolve(home, 'Pictures'),
  ];

  if (process.platform === 'darwin') {
    common.push(
      '/System',
      '/usr',
      '/bin',
      '/sbin',
      '/private/var/db',
      '/Library',
      '/Applications',
      path.resolve(home, 'Library'),
      path.resolve(home, 'Library/Keychains'),
      path.resolve(home, 'Library/Mail'),
      path.resolve(home, 'Library/Messages')
    );
  } else if (process.platform === 'win32') {
    const sysDrive = process.env.SystemDrive || 'C:';
    common.push(
      path.resolve(`${sysDrive}\\`),
      path.resolve(`${sysDrive}\\Windows`),
      path.resolve(`${sysDrive}\\Program Files`),
      path.resolve(`${sysDrive}\\Program Files (x86)`),
      path.resolve(`${sysDrive}\\Users`),
      path.resolve(`${sysDrive}\\ProgramData`)
    );
  }
  return common;
}

/**
 * Verilen yolun silinmesinin güvenli olup olmadığını denetler.
 * Korunan kökler, kritik sistem klasörleri, kullanıcının Whitelist klasörleri ve
 * kurgu proje dosyaları asla silinmez.
 */
export function isPathProtectedForDeletion(targetPath, userWhitelist = []) {
  if (!targetPath || typeof targetPath !== 'string' || targetPath.includes('\0')) {
    return { protected: true, reason: 'Geçersiz veya boş dosya yolu' };
  }

  const resolved = path.resolve(targetPath);
  const normResolved = process.platform === 'win32' ? resolved.toLowerCase() : resolved;

  // 1. Kök dizin kontrolü
  if (resolved === path.parse(resolved).root) {
    return { protected: true, reason: 'Disk kök dizini silinemez' };
  }

  // 2. Korunan sistem/kullanıcı kökleri (tam eşleşme)
  const protectedRoots = getProtectedRoots();
  for (const root of protectedRoots) {
    const normRoot = process.platform === 'win32' ? root.toLowerCase() : root;
    if (normResolved === normRoot) {
      return { protected: true, reason: `Kritik sistem/kullanıcı klasörü korunuyor: ${root}` };
    }
  }

  // 3. Kritik OS alt ağaçları (alt klasör dahil silinemez)
  const hardLockedTrees = process.platform === 'darwin'
    ? ['/System', '/usr', '/bin', '/sbin', path.resolve(os.homedir(), 'Library/Keychains'), path.resolve(os.homedir(), '.ssh'), path.resolve(os.homedir(), '.gnupg')]
    : process.platform === 'win32'
      ? [path.resolve(`${process.env.SystemDrive || 'C:'}\\Windows\\System32`), path.resolve(os.homedir(), '.ssh')]
      : ['/usr', '/bin', '/sbin', '/etc', path.resolve(os.homedir(), '.ssh')];

  for (const tree of hardLockedTrees) {
    const normTree = process.platform === 'win32' ? tree.toLowerCase() : tree;
    const treePrefix = normTree.endsWith(path.sep) ? normTree : normTree + path.sep;
    if (normResolved === normTree || normResolved.startsWith(treePrefix)) {
      return { protected: true, reason: `Sistem koruma bölgesi: ${tree}` };
    }
  }

  // 4. Kritik kurgu proje & şifre kasası uzantıları
  const ext = path.extname(resolved).toLowerCase();
  if (PROTECTED_EXTENSIONS.has(ext)) {
    return { protected: true, reason: `Korunan proje/kasa dosya türü (${ext}) silinemez` };
  }

  // 5. Kullanıcının özel Whitelist (Korunan Klasörler) listesi
  for (const wl of userWhitelist || []) {
    if (!wl || typeof wl !== 'string') continue;
    const resolvedWl = path.resolve(wl);
    const normWl = process.platform === 'win32' ? resolvedWl.toLowerCase() : resolvedWl;
    const wlPrefix = normWl.endsWith(path.sep) ? normWl : normWl + path.sep;
    if (normResolved === normWl || normResolved.startsWith(wlPrefix)) {
      return { protected: true, reason: `Kullanıcı İstisna Listesi (Whitelist) koruması: ${resolvedWl}` };
    }
  }

  // 6. Symlink hedef kaçışı kontrolü
  try {
    const lst = fs.lstatSync(resolved);
    if (lst.isSymbolicLink()) {
      const real = fs.realpathSync(resolved);
      const normReal = process.platform === 'win32' ? real.toLowerCase() : real;
      for (const tree of hardLockedTrees) {
        const normTree = process.platform === 'win32' ? tree.toLowerCase() : tree;
        if (normReal === normTree || normReal.startsWith(normTree + path.sep)) {
          return { protected: true, reason: 'Sistem dizinine yönlenen sembolik bağ (symlink) engellendi' };
        }
      }
    }
  } catch {
    // Dosya yoksa zaten silinemez, üst katman işler
  }

  return { protected: false };
}

/** ZIP arşiv girdisinin Zip-Slip (hedef dizin dışına taşma) yapıp yapmadığını denetler. */
export function isZipEntrySafe(targetDir, entryName) {
  if (!entryName || entryName.includes('\0') || path.isAbsolute(entryName)) return false;
  const resolvedBase = path.resolve(targetDir);
  const baseWithSep = resolvedBase.endsWith(path.sep) ? resolvedBase : resolvedBase + path.sep;
  const resolvedDest = path.resolve(resolvedBase, entryName);
  return resolvedDest.startsWith(baseWithSep);
}

/** Verilen dosyanın SHA-256 özetini hesaplar. */
export async function computeFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}
