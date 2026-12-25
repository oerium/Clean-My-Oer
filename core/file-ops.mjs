/**
 * Clean My OER — Güvenli Atomik Taşıma (EXDEV / Harici Disk Korumalı)
 *
 * Kök neden çözümü (Madde 9):
 * - Farklı diskler/bölümler arası (örn. /Volumes/... <-> Macintosh HD veya ~/.Trash) fs.rename()
 *   EXDEV (cross-device link not permitted) hatası verir.
 * - Bu modül önce hızlı atomik rename dener; EXDEV durumunda 3 aşamalı güvenli taşıma uygular:
 *   1. Hedefle aynı diskte benzersiz geçici staging yoluna kopyala (boşluk/Unicode/symlink korumalı)
 *   2. Her dosya için boyut + SHA-256 doğrulaması yap
 *   3. Aynı diskte atomik rename ile staging -> hedef geçişi yap ve YALNIZCA doğrulama tamamsa kaynağı sil
 *   4. Herhangi bir adımda hata oluşursa staging temizlenir (rollback), kaynak dosyaya ASLA dokunulmaz.
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { computeFileSha256, isSameOrInside } from './security.mjs';

function buildUniqueDestPath(destPath) {
  if (!fs.existsSync(destPath)) return destPath;
  const dir = path.dirname(destPath);
  const ext = path.extname(destPath);
  const base = path.basename(destPath, ext);
  for (let i = 1; i <= 9999; i++) {
    const candidate = path.join(dir, `${base}_${Date.now()}_${i}${ext}`);
    if (!fs.existsSync(candidate)) return candidate;
  }
  return path.join(dir, `${base}_${randomUUID().slice(0, 8)}${ext}`);
}

async function copyTreeToStaging(src, staging, fileRecords) {
  const st = await fsp.lstat(src);
  if (st.isSymbolicLink()) {
    const linkTarget = await fsp.readlink(src);
    await fsp.symlink(linkTarget, staging);
    return;
  }
  if (st.isFile()) {
    await fsp.copyFile(src, staging, fs.constants.COPYFILE_EXCL);
    fileRecords.push({ src, dest: staging, size: st.size });
    return;
  }
  if (st.isDirectory()) {
    await fsp.mkdir(staging, { recursive: true, mode: st.mode & 0o777 });
    const entries = await fsp.readdir(src, { withFileTypes: true });
    for (const entry of entries) {
      await copyTreeToStaging(
        path.join(src, entry.name),
        path.join(staging, entry.name),
        fileRecords
      );
    }
    return;
  }
  throw Object.assign(new Error(`Desteklenmeyen dosya türü: ${src}`), { code: 'OER_UNSUPPORTED_TYPE' });
}

async function verifyCopiedFiles(fileRecords) {
  let verifiedBytes = 0;
  for (const rec of fileRecords) {
    const dstStat = await fsp.lstat(rec.dest);
    if (!dstStat.isFile() || dstStat.size !== rec.size) {
      throw Object.assign(new Error(`Boyut doğrulaması başarısız: ${rec.src}`), { code: 'OER_VERIFY_SIZE' });
    }
    const [srcHash, dstHash] = await Promise.all([
      computeFileSha256(rec.src),
      computeFileSha256(rec.dest),
    ]);
    if (srcHash !== dstHash) {
      throw Object.assign(new Error(`SHA-256 doğrulaması başarısız: ${rec.src}`), { code: 'OER_VERIFY_HASH' });
    }
    verifiedBytes += rec.size;
  }
  return verifiedBytes;
}

/**
 * Bir dosya veya klasörü güvenle taşır.
 * @param {string} srcPath
 * @param {string} destPath
 * @param {object} [opts]
 * @param {boolean} [opts.overwrite=false] Hedef varsa üzerine yaz
 * @param {boolean} [opts.uniqueOnConflict=false] Hedef varsa benzersiz ad üret
 * @param {boolean} [opts.forceCrossDevice=false] Testler için EXDEV kopyala+doğrula+sil yolunu zorla
 * @param {function} [opts.beforeCommit] Testler için commit öncesi hata enjeksiyon kancası
 */
export async function safeMovePath(srcPath, destPath, opts = {}) {
  if (!srcPath || !destPath || typeof srcPath !== 'string' || typeof destPath !== 'string') {
    throw Object.assign(new Error('Kaynak ve hedef yolları zorunludur.'), { code: 'EINVAL' });
  }
  if (srcPath.includes('\0') || destPath.includes('\0')) {
    throw Object.assign(new Error('Geçersiz dosya yolu (null karakter).'), { code: 'EINVAL' });
  }

  const src = path.resolve(srcPath);
  let dest = path.resolve(destPath);

  // Kaynak varlık kontrolü (lstat: kırık symlink dahil)
  const srcStat = await fsp.lstat(src);

  if (src === dest) {
    return { ok: true, src, dest, method: 'noop', verifiedFiles: 0, verifiedBytes: 0 };
  }

  // Klasörün kendi alt klasörüne taşınmasını engelle
  if (srcStat.isDirectory() && isSameOrInside(dest, src)) {
    throw Object.assign(new Error('Klasör kendi alt klasörüne taşınamaz.'), { code: 'EINVAL' });
  }

  const destParent = path.dirname(dest);
  await fsp.mkdir(destParent, { recursive: true });

  if (fs.existsSync(dest)) {
    if (opts.uniqueOnConflict) {
      dest = buildUniqueDestPath(dest);
    } else if (!opts.overwrite) {
      throw Object.assign(new Error(`Hedef zaten mevcut: ${dest}`), { code: 'EEXIST' });
    }
  }

  // 1. Aynı diskte hızlı atomik rename dene
  if (!opts.forceCrossDevice) {
    try {
      if (opts.overwrite && fs.existsSync(dest)) {
        await fsp.rm(dest, { recursive: true, force: true });
      }
      await fsp.rename(src, dest);
      return {
        ok: true,
        src,
        dest,
        method: 'rename',
        verifiedFiles: srcStat.isFile() ? 1 : 0,
        verifiedBytes: srcStat.isFile() ? srcStat.size : 0,
      };
    } catch (err) {
      if (err?.code !== 'EXDEV') {
        throw err;
      }
    }
  }

  // 2. EXDEV fallback: Aynı hedef diskinde staging -> kopyala -> SHA-256 doğrula -> atomik rename -> kaynak sil
  const staging = path.join(destParent, `.oer-move-${randomUUID().slice(0, 12)}.partial`);
  const fileRecords = [];
  try {
    await copyTreeToStaging(src, staging, fileRecords);
    const verifiedBytes = await verifyCopiedFiles(fileRecords);

    if (typeof opts.beforeCommit === 'function') {
      await opts.beforeCommit({ src, dest, staging, fileRecords });
    }

    if (opts.overwrite && fs.existsSync(dest)) {
      await fsp.rm(dest, { recursive: true, force: true });
    }
    await fsp.rename(staging, dest);

    // Yalnızca hedef tam olarak yerine oturduktan ve doğrulandıktan sonra kaynağı sil
    await fsp.rm(src, { recursive: true, force: true });

    return {
      ok: true,
      src,
      dest,
      method: 'cross-device-verified',
      verifiedFiles: fileRecords.length,
      verifiedBytes,
    };
  } catch (err) {
    // Rollback: kısmi staging kalıntısını temizle, kaynak dosyaya DOKUNMA
    await fsp.rm(staging, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
}
