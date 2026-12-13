/**
 * OER Temizlik Robotu v3 — Güvenli Temizleme, Öğütücü (Shredder) ve Güncelleme Kontrolü
 * - Her silme işleminden önce isPathProtectedForDeletion (sistem kökleri + whitelist + kurgu projeleri) denetlenir.
 * - Varsayılan silme kipi: Çöp Kutusu (geri alınabilir).
 * - Simülasyon (Dry-Run) modu açıksa hiçbir dosya silinmez; önizleme raporu döner.
 * - Shredder: Veri bloklarını sıfırlarla ezer, ardından dosyayı kaldırır.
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

/** Seçilen yolları güvenli biçimde siler (veya Dry-Run simülasyonu yapar). */
export async function cleanPaths(paths = [], options = {}) {
  const settings = loadSettings();
  const dryRun = options.dryRun !== undefined ? Boolean(options.dryRun) : settings.dryRunMode;
  const mode = options.mode || settings.deleteMode || 'trash'; // 'trash' | 'permanent'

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

  for (const rawPath of paths) {
    if (typeof rawPath !== 'string' || !rawPath.trim()) continue;
    const abs = path.resolve(rawPath);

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
      if (mode === 'trash') {
        const tr = await platform.moveToTrash(abs);
        if (!tr.ok) {
          results.skippedCount++;
          results.skipped.push({ path: abs, reason: tr.error || 'Çöp kutusuna taşınamadı' });
          continue;
        }
      } else {
        await fsp.rm(abs, { recursive: true, force: true });
      }
      results.cleanedCount++;
      results.freedBytes += m.bytes;
      results.cleaned.push({ path: abs, bytes: m.bytes, simulated: false });
      writeLog('INFO', 'Öğe temizlendi', { path: abs, bytes: m.bytes, mode });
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

/** GitHub Releases API (/releases/latest) üzerinden sürüm kontrolü yapar. */
export async function checkGitHubUpdate(currentVersion, githubRepo = 'oerium/Clean-My-Oer') {
  return new Promise((resolve) => {
    const req = https.get(
      `https://api.github.com/repos/${githubRepo}/releases/latest`,
      {
        headers: {
          'User-Agent': `OER-Temizlik-Robotu/${currentVersion}`,
          Accept: 'application/vnd.github+json',
        },
        timeout: 6000,
      },
      (res) => {
        let data = '';
        res.on('data', (c) => { data += c; });
        res.on('end', () => {
          if (res.statusCode !== 200) {
            resolve({
              currentVersion,
              latestVersion: currentVersion,
              hasUpdate: false,
              releaseUrl: `https://github.com/${githubRepo}/releases`,
              status: res.statusCode === 404 ? 'İlk GitHub yayını bekleniyor' : `HTTP ${res.statusCode}`,
            });
            return;
          }
          try {
            const json = JSON.parse(data);
            const latest = String(json.tag_name || currentVersion).replace(/^v/i, '');
            resolve({
              currentVersion,
              latestVersion: latest,
              hasUpdate: latest !== currentVersion,
              releaseUrl: json.html_url || `https://github.com/${githubRepo}/releases`,
              notes: json.body || '',
              status: latest !== currentVersion ? 'Yeni sürüm mevcut' : 'Güncel',
            });
          } catch {
            resolve({ currentVersion, latestVersion: currentVersion, hasUpdate: false, status: 'Yanıt ayrıştırılamadı' });
          }
        });
      }
    );
    req.on('error', () => {
      resolve({
        currentVersion,
        latestVersion: currentVersion,
        hasUpdate: false,
        releaseUrl: `https://github.com/${githubRepo}/releases`,
        status: 'Çevrimdışı (yerel mod)',
      });
    });
    req.on('timeout', () => {
      req.destroy();
      resolve({ currentVersion, latestVersion: currentVersion, hasUpdate: false, status: 'Zaman aşımı' });
    });
  });
}
