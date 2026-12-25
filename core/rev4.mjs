/**
 * Clean My OER — Mac25 Rev4 Çekirdek & Güvenlik Modülü
 *
 * Kapsam:
 * 1. Tek Tık Güvenli RAM Boşaltma (ölçülemeyen alanlar null, sahte kazanım yok, sudo/prompt yok)
 * 2. Başlangıç Öğelerini Topluca Devre Dışı Bırakma & Snapshot Geri Yükleme (koruma sınıflandırmalı, silme yok)
 * 3. Tüm Önbellekleri Sıfırlama (yalnız Çöp Kutusu, aktif uygulama/render/proje/proxy/LUT/AI/auto-save korumalı)
 * 4. Kurgu & Performans (8 bileşen: 60 sn performans kaydı, disk eşleme, Adobe önbellek yaşı, render kilidi,
 *    proje alan haritası + 3 aşamalı kopya doğrulama, AI önbellek ölçümü, eklenti snapshot/karşılaştırma,
 *    doğrulanmış Çöp Kutusu geri alma).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import platform from './platform/index.mjs';
import { getConfigDir, loadSettings } from './settings.mjs';
import { isPathProtectedForDeletion, findProtectedInside, computeFileSha256 } from './security.mjs';
import { measurePath } from './scanners.mjs';
import { review } from './review.mjs';
import { safeMovePath } from './file-ops.mjs';
import { recordCleanup, getTrashHistory, findHistoryEntry, markTrashItemRestored } from './history.mjs';
import { writeLog } from './logger.mjs';

const execFileAsync = promisify(execFile);

async function safeExec(cmd, args = [], timeout = 6000) {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, {
      timeout,
      maxBuffer: 8 * 1024 * 1024,
    });
    return { ok: true, stdout: String(stdout || ''), stderr: String(stderr || '') };
  } catch (err) {
    return {
      ok: false,
      stdout: String(err.stdout || ''),
      stderr: String(err.stderr || err.message || ''),
      code: err.code,
    };
  }
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, filePath);
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

// ============================================================================
// 1. TEK TIK GÜVENLİ RAM BOŞALTMA
// ============================================================================

function parseSizeToBytes(numStr, unit) {
  const n = Number(numStr);
  if (!Number.isFinite(n)) return null;
  const u = String(unit || 'B').toUpperCase();
  if (u === 'G' || u === 'GB') return Math.round(n * 1024 * 1024 * 1024);
  if (u === 'M' || u === 'MB') return Math.round(n * 1024 * 1024);
  if (u === 'K' || u === 'KB') return Math.round(n * 1024);
  return Math.round(n);
}

function normalizePressure(raw) {
  if (raw === 'normal' || raw === 'warn' || raw === 'critical') return raw;
  const s = String(raw || '').toLowerCase();
  if (s.includes('critical') || s === '4') return 'critical';
  if (s.includes('warn') || s === '2') return 'warn';
  if (s.includes('normal') || s === '1') return 'normal';
  return null;
}

export async function getRamStatus(adapter = null) {
  if (adapter && typeof adapter.readRamSnapshot === 'function') {
    const snap = await adapter.readRamSnapshot();
    const totalBytes = typeof snap?.totalBytes === 'number' ? snap.totalBytes : null;
    const usedBytes = typeof snap?.usedBytes === 'number' ? snap.usedBytes : null;
    const freeBytes = typeof snap?.freeBytes === 'number'
      ? snap.freeBytes
      : (totalBytes !== null && usedBytes !== null ? Math.max(0, totalBytes - usedBytes) : null);
    return {
      memoryPressure: normalizePressure(snap?.memoryPressure),
      swapUsedBytes: typeof snap?.swapUsedBytes === 'number' ? snap.swapUsedBytes : null,
      swapTotalBytes: typeof snap?.swapTotalBytes === 'number' ? snap.swapTotalBytes : null,
      usedBytes,
      freeBytes,
      totalBytes,
      purgeSupported: Boolean(snap?.purgeSupported),
      requiresPrivilege: Boolean(snap?.requiresPrivilege),
      isolated: process.env.OER_MAC25_ISOLATED === '1',
      dryRun: Boolean(loadSettings().dryRunMode),
      measuredAt: Date.now(),
    };
  }

  const execFn = adapter?.execFile || safeExec;
  const totalBytes = typeof os.totalmem === 'function' ? os.totalmem() : null;
  let usedBytes = null;
  let freeBytes = null;
  let swapUsedBytes = null;
  let swapTotalBytes = null;
  let memoryPressure = null;

  if (process.platform === 'darwin') {
    const [vmRes, swapRes, pressRes] = await Promise.all([
      execFn('/usr/bin/vm_stat', [], 4000),
      execFn('/usr/sbin/sysctl', ['vm.swapusage'], 4000),
      execFn('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_vm_pressure_level'], 4000),
    ]);

    if (vmRes?.ok && vmRes.stdout) {
      const pageMatch = vmRes.stdout.match(/page size of (\d+) bytes/);
      const pageSize = pageMatch ? Number(pageMatch[1]) : 16384;
      const grab = (key) => {
        const m = vmRes.stdout.match(new RegExp(`${key}:\\s+(\\d+)\\.`));
        return m ? Number(m[1]) * pageSize : 0;
      };
      const active = grab('Pages active');
      const wired = grab('Pages wired down');
      const compressed = grab('Pages occupied by compressor');
      if (active + wired > 0 && totalBytes !== null) {
        usedBytes = Math.min(totalBytes, active + wired + compressed);
        freeBytes = Math.max(0, totalBytes - usedBytes);
      }
    }

    if (swapRes?.ok && swapRes.stdout) {
      const totalM = swapRes.stdout.match(/total\s*=\s*([0-9.]+)([KMG]?)/i);
      const usedM = swapRes.stdout.match(/used\s*=\s*([0-9.]+)([KMG]?)/i);
      if (totalM) swapTotalBytes = parseSizeToBytes(totalM[1], totalM[2]);
      if (usedM) swapUsedBytes = parseSizeToBytes(usedM[1], usedM[2]);
    }

    if (pressRes?.ok && pressRes.stdout) {
      memoryPressure = normalizePressure(pressRes.stdout.trim());
    }
  } else {
    const f = typeof os.freemem === 'function' ? os.freemem() : null;
    if (totalBytes !== null && f !== null) {
      freeBytes = f;
      usedBytes = Math.max(0, totalBytes - f);
    }
  }

  const purgeBinExists = process.platform === 'darwin' && fs.existsSync('/usr/sbin/purge');
  return {
    memoryPressure,
    swapUsedBytes,
    swapTotalBytes,
    usedBytes,
    freeBytes,
    totalBytes,
    purgeSupported: purgeBinExists,
    requiresPrivilege: purgeBinExists, // macOS /usr/sbin/purge root yetkisi gerektirir; sudo/prompt yasak
    isolated: process.env.OER_MAC25_ISOLATED === '1',
    dryRun: Boolean(loadSettings().dryRunMode),
    measuredAt: Date.now(),
  };
}

export async function freeRam(options = {}, adapter = null) {
  if (options?.confirmed !== true) {
    return {
      ok: false,
      supported: false,
      requiresConfirmation: true,
      reason: 'RAM boşaltma otomatik çalışmaz; açık kullanıcı onayı (confirmed: true) gerekli.',
      before: null,
      after: null,
      freedBytes: 0,
    };
  }

  const before = await getRamStatus(adapter);
  const dryRun = Boolean(options?.dryRun) || loadSettings().dryRunMode;
  const isolated = process.env.OER_MAC25_ISOLATED === '1';

  if (dryRun) {
    return {
      ok: false,
      supported: Boolean(before.purgeSupported && !before.requiresPrivilege),
      dryRun: true,
      reason: 'Simülasyon (dryRun) kipinde gerçek RAM boşaltma çalıştırılmaz.',
      before,
      after: before,
      freedBytes: 0,
    };
  }

  if (isolated && !(adapter && typeof adapter.purge === 'function')) {
    return {
      ok: false,
      supported: false,
      isolated: true,
      reason: 'İzole Mac25 kipinde gerçek sistem RAM boşaltma komutu çalıştırılmaz.',
      before,
      after: before,
      freedBytes: 0,
    };
  }

  if (!before.purgeSupported || before.requiresPrivilege) {
    return {
      ok: false,
      supported: false,
      requiresPrivilege: Boolean(before.requiresPrivilege),
      reason: before.requiresPrivilege
        ? 'Bu sistemde RAM boşaltma yükseltilmiş yetki gerektirir; yetki yükseltme kapalı olduğundan işlem uygulanmadı.'
        : 'Bu ortamda uygulamaları kapatmadan desteklenen güvenli RAM boşaltma yöntemi bulunmuyor.',
      before,
      after: before,
      freedBytes: 0,
    };
  }

  if (adapter && typeof adapter.purge === 'function') {
    const res = await adapter.purge();
    if (!res?.ok) {
      return {
        ok: false,
        supported: Boolean(res?.supported),
        reason: res?.reason || 'RAM boşaltma yöntemi başarısız oldu.',
        before,
        after: before,
        freedBytes: 0,
      };
    }
    const after = await getRamStatus(adapter);
    const freedBytes =
      typeof before.freeBytes === 'number' && typeof after.freeBytes === 'number'
        ? Math.max(0, after.freeBytes - before.freeBytes)
        : 0;
    const swapDeltaBytes =
      typeof before.swapUsedBytes === 'number' && typeof after.swapUsedBytes === 'number'
        ? before.swapUsedBytes - after.swapUsedBytes
        : null;

    writeLog('INFO', 'Rev4 güvenli RAM boşaltma tamamlandı', { freedBytes, swapDeltaBytes });
    return {
      ok: true,
      supported: true,
      before,
      after,
      freedBytes,
      swapDeltaBytes,
    };
  }

  return {
    ok: false,
    supported: false,
    reason: 'Güvenli ve yetkisiz RAM boşaltma yöntemi bu ortamda kullanılamıyor.',
    before,
    after: before,
    freedBytes: 0,
  };
}

// ============================================================================
// 2. BAŞLANGIÇ ÖĞELERİNİ TOPLUCA DEVRE DIŞI BIRAKMA & GERİ YÜKLEME
// ============================================================================

const STARTUP_PROTECTION_RULES = [
  {
    reason: 'system',
    patterns: [
      /^com\.apple\./i,
      /^\/System\//i,
      /^\/Library\/LaunchDaemons\//i,
      /^\/Library\/LaunchAgents\//i,
      /\bapple\.launchd\b/i,
    ],
  },
  {
    reason: 'security',
    patterns: [
      /\bvpn\b/i, /\bfirewall\b/i, /\bantivirus\b/i, /\bkeychain\b/i,
      /\blittlesnitch\b/i, /\blulu\b/i, /\bblockblock\b/i, /\boversight\b/i,
      /\bmalwarebytes\b/i, /\bbitdefender\b/i, /\bavast\b/i, /\bcrowdstrike\b/i,
      /\btailscale\b/i, /\bwireguard\b/i, /\bopenvpn\b/i, /\bmullvad\b/i,
      /\bnordvpn\b/i, /\bexpressvpn\b/i, /\bprotonvpn\b/i, /\bcloudflare.*warp\b/i,
      /\b1password\b/i, /\bbitwarden\b/i, /\bkeepass\b/i, /\bxprotect\b/i,
    ],
  },
  {
    reason: 'license',
    patterns: [
      /adobegc/i, /creativecloud/i, /adobe.*genuine/i, /adobe.*licens/i,
      /\bilok\b/i, /\bpace\b/i, /elicenser/i, /codemeter/i, /\bwibu\b/i,
      /flexlm/i, /flexnet/i, /sentinel.*ldk/i, /native.*access/i, /waves.*central/i,
    ],
  },
  {
    reason: 'driver',
    patterns: [
      /\bwacom\b/i, /\blogi(tech)?\b/i, /\bdisplaylink\b/i, /\bdisplay\b/i,
      /\baudio\b/i, /\bcoreaudio\b/i, /\bblackhole\b/i, /\bfocusrite\b/i,
      /\buad\b/i, /\bsteinberg\b/i, /\bmotu\b/i, /\busb\b/i, /\btablet\b/i,
      /\bhuion\b/i, /\bxp-?pen\b/i, /\belgato\b/i, /\bstreamdeck\b/i, /\bcaldigit\b/i,
    ],
  },
  {
    reason: 'creative_editing',
    patterns: [
      /\badobe\b/i, /\bpremiere\b/i, /after\s*effects/i, /\bblackmagic\b/i,
      /\bdavinci\b/i, /\bresolve\b/i, /\bavid\b/i, /\bmaxon\b/i, /\bcinema4d\b/i,
      /\bred\s*giant\b/i, /\bfinal\s*cut\b/i, /\bmotion\b/i, /\bumutcanfx\b/i,
      /\bborisfx\b/i, /\bsapphire\b/i, /\bmocha\b/i, /\bfoundry\b/i, /\bframeio\b/i,
    ],
  },
];

export function classifyStartupItem(item = {}) {
  const haystack = [item.id, item.name, item.path, item.label, item.program]
    .filter(Boolean)
    .join(' ');
  const rawPath = String(item.path || '');
  const rawName = String(item.name || '');

  for (const rule of STARTUP_PROTECTION_RULES) {
    if (
      rule.patterns.some((re) => re.test(rawName) || re.test(rawPath) || re.test(haystack))
    ) {
      return {
        ...item,
        protected: true,
        protectionReason: rule.reason,
      };
    }
  }
  return {
    ...item,
    protected: false,
    protectionReason: null,
  };
}

function startupSnapshotsPath() {
  return path.join(getConfigDir(), 'rev4-startup-snapshots.json');
}

export async function listRev4StartupItems(adapter = null) {
  const raw = adapter && typeof adapter.listStartupItems === 'function'
    ? await adapter.listStartupItems()
    : await platform.listStartupItems();
  const items = (Array.isArray(raw) ? raw : []).map(classifyStartupItem);
  const store = readJsonSafe(startupSnapshotsPath(), { snapshots: [] });
  const snapshots = Array.isArray(store.snapshots) ? store.snapshots : [];
  return {
    items,
    snapshots,
    totalCount: items.length,
    protectedCount: items.filter((i) => i.protected).length,
    actionableCount: items.filter((i) => !i.protected && i.enabled).length,
    isolated: process.env.OER_MAC25_ISOLATED === '1',
    dryRun: Boolean(loadSettings().dryRunMode),
  };
}

export async function batchDisableStartup(options = {}, adapter = null) {
  if (options?.confirmed !== true) {
    return {
      ok: false,
      requiresConfirmation: true,
      reason: 'Toplu devre dışı bırakma için açık kullanıcı onayı (confirmed: true) gerekli.',
      error: 'Toplu devre dışı bırakma için açık kullanıcı onayı (confirmed: true) gerekli.',
      disabled: [],
      skipped: [],
      failed: [],
      disabledCount: 0,
      skippedCount: 0,
      failedCount: 0,
    };
  }

  const ids = Array.isArray(options?.ids) ? options.ids : [];
  const { items } = await listRev4StartupItems(adapter);
  const toggleFn = adapter && typeof adapter.toggleStartupItem === 'function'
    ? adapter.toggleStartupItem
    : (process.env.OER_MAC25_ISOLATED === '1'
        ? async () => ({ ok: false, error: 'İzole Mac25 kipinde gerçek başlangıç öğesi değiştirilmez.' })
        : platform.toggleStartupItem);

  const disabled = [];
  const skipped = [];
  const failed = [];
  const snapshotItems = [];

  for (const reqId of ids) {
    const found = items.find((i) => i.id === reqId || i.name === reqId || i.path === reqId);
    if (!found) {
      skipped.push({ id: reqId, reason: 'Başlangıç öğesi bulunamadı' });
      continue;
    }
    if (found.protected) {
      skipped.push({
        id: found.id,
        name: found.name,
        path: found.path,
        protected: true,
        protectionReason: found.protectionReason,
        reason: `Korunan başlangıç öğesi atlandı (${found.protectionReason})`,
      });
      continue;
    }
    if (!found.enabled) {
      skipped.push({
        id: found.id,
        name: found.name,
        path: found.path,
        reason: 'Öğe zaten devre dışı',
      });
      continue;
    }

    const res = await toggleFn(found.path, false, found.id);
    if (!res?.ok) {
      failed.push({
        id: found.id,
        name: found.name,
        path: found.path,
        reason: res?.error || 'Devre dışı bırakılamadı',
      });
      continue;
    }

    const entry = {
      id: found.id,
      name: found.name,
      previousPath: found.path,
      newPath: res.path || `${found.path}.disabled`,
      previousEnabled: true,
      newEnabled: false,
    };
    disabled.push(entry);
    snapshotItems.push(entry);
  }

  let snapshotId = null;
  if (snapshotItems.length > 0) {
    snapshotId = `snap_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const store = readJsonSafe(startupSnapshotsPath(), { snapshots: [] });
    const snapshotRecord = {
      snapshotId,
      createdAt: Date.now(),
      restoredAt: null,
      items: snapshotItems,
    };
    store.snapshots = [snapshotRecord, ...(Array.isArray(store.snapshots) ? store.snapshots : [])].slice(0, 50);
    writeJsonAtomic(startupSnapshotsPath(), store);
  }

  const allFailed = disabled.length === 0 && failed.length > 0;
  const partial = disabled.length > 0 && failed.length > 0;
  const reason = allFailed
    ? failed[0].reason
    : partial
      ? `${disabled.length} öğe devre dışı bırakıldı, ${failed.length} öğe başarısız oldu.`
      : (disabled.length === 0 && skipped.length > 0 ? skipped[0].reason : null);

  writeLog(allFailed ? 'WARN' : 'INFO', 'Rev4 başlangıç öğeleri toplu devre dışı bırakma sonucu', {
    snapshotId,
    disabledCount: disabled.length,
    skippedCount: skipped.length,
    failedCount: failed.length,
  });

  return {
    ok: !allFailed,
    partial,
    reason,
    error: allFailed ? reason : null,
    snapshotId,
    disabled,
    skipped,
    failed,
    disabledCount: disabled.length,
    skippedCount: skipped.length,
    failedCount: failed.length,
  };
}

export async function restoreStartupSnapshot(options = {}, adapter = null) {
  const store = readJsonSafe(startupSnapshotsPath(), { snapshots: [] });
  const snapshots = Array.isArray(store.snapshots) ? store.snapshots : [];
  const snapshotId = options?.snapshotId;
  const snap = snapshotId === 'latest'
    ? snapshots[0]
    : snapshots.find((s) => s.snapshotId === snapshotId);

  if (!snap) {
    return {
      ok: false,
      error: 'Geri yüklenecek başlangıç snapshot kaydı bulunamadı.',
      restored: [],
      failed: [],
    };
  }

  const toggleFn = adapter && typeof adapter.toggleStartupItem === 'function'
    ? adapter.toggleStartupItem
    : (process.env.OER_MAC25_ISOLATED === '1'
        ? async () => ({ ok: false, error: 'İzole Mac25 kipinde gerçek başlangıç öğesi değiştirilmez.' })
        : platform.toggleStartupItem);

  const restored = [];
  const failed = [];

  for (const item of snap.items || []) {
    const res = await toggleFn(item.newPath, Boolean(item.previousEnabled), item.id);
    if (res?.ok) {
      restored.push({
        id: item.id,
        name: item.name,
        restoredPath: res.path || item.previousPath,
        enabled: Boolean(item.previousEnabled),
      });
    } else {
      failed.push({
        id: item.id,
        name: item.name,
        reason: res?.error || 'Geri yüklenemedi',
      });
    }
  }

  if (failed.length === 0) {
    snap.restoredAt = Date.now();
    writeJsonAtomic(startupSnapshotsPath(), store);
  }

  const partial = restored.length > 0 && failed.length > 0;
  const reason = failed.length > 0
    ? (partial
        ? `${restored.length} öğe geri yüklendi, ${failed.length} öğe başarısız oldu.`
        : failed[0].reason)
    : null;

  return {
    ok: failed.length === 0,
    partial,
    reason,
    error: failed.length > 0 ? reason : null,
    snapshotId: snap.snapshotId,
    restored,
    failed,
    restoredCount: restored.length,
    failedCount: failed.length,
  };
}

// ============================================================================
// 3. TÜM ÖNBELLEKLERİ SIFIRLAMA & GÜVENLİK KORUMALARI
// ============================================================================

const REV4_PROTECTED_EXTS = new Set([
  // Projeler
  '.prproj', '.aep', '.aepx', '.drp', '.psd', '.psb', '.ai', '.indd', '.fcpxml', '.fcpbundle',
  // AI Modelleri
  '.safetensors', '.gguf', '.bin', '.onnx', '.ckpt', '.pt', '.pth', '.model',
  // LUT & Preset
  '.cube', '.3dl', '.look', '.ffx', '.prfpset', '.mogrt',
  // Kaynak Medya
  '.mov', '.mp4', '.mxf', '.avi', '.mkv', '.braw', '.r3d', '.wav', '.aif', '.aiff',
  '.raw', '.dng', '.cr2', '.cr3', '.arw', '.nef',
  // Ayar / Eklenti / Oturum / Kasa
  '.plist', '.aex', '.plugin', '.vst3', '.component', '.kdbx', '.keychain', '.keychain-db', '.pem', '.p12',
]);

const REV4_PROTECTED_DIR_PATTERNS = [
  { re: /(^|[\\/])(Auto-Save|Adobe Premiere Pro Auto-Save|Adobe After Effects Auto-Save)([\\/]|$)/i, reason: 'Otomatik kayıt (Auto-Save) klasörü korunuyor' },
  { re: /(^|[\\/])(Proxy|Proxies)([\\/]|$)/i, reason: 'Proxy medya klasörü korunuyor' },
  { re: /(^|[\\/])(Plug-ins|Plugins|CEP)([\\/]|$)/i, reason: 'Eklenti (Plug-ins / CEP) klasörü korunuyor' },
  { re: /(^|[\\/])(LUTs?)([\\/]|$)/i, reason: 'LUT klasörü korunuyor' },
  { re: /(^|[\\/])(Models?)([\\/]|$)/i, reason: 'AI model klasörü korunuyor' },
  { re: /(^|[\\/])(Cookies?|Sessions?|Tokens?|Local Storage|IndexedDB|Keychains?|Preferences|Auth|Login Data)([\\/]|$)/i, reason: 'Oturum, çerez, token veya ayar verisi korunuyor' },
];

const REV4_PROTECTED_NAME_RE = /(cookie|session|token|auth|login|keychain|credential|secret)/i;

function classifyCachePathProtection(targetPath, whitelist = []) {
  const abs = path.resolve(targetPath);
  const baseGuard = isPathProtectedForDeletion(abs, whitelist);
  if (baseGuard.protected) {
    return { protected: true, reason: baseGuard.reason };
  }
  for (const rule of REV4_PROTECTED_DIR_PATTERNS) {
    if (rule.re.test(abs)) {
      return { protected: true, reason: rule.reason };
    }
  }
  const base = path.basename(abs);
  const ext = path.extname(base).toLowerCase();
  if (REV4_PROTECTED_EXTS.has(ext)) {
    return { protected: true, reason: `Korunan dosya türü (${ext}) önbellek temizliğinden hariç tutuldu` };
  }
  if (REV4_PROTECTED_NAME_RE.test(base)) {
    return { protected: true, reason: 'Oturum/çerez/token olası dosya adı korunuyor' };
  }
  return { protected: false, reason: null };
}

async function getRunningProcessLines(adapter = null) {
  if (adapter && typeof adapter.getProcessList === 'function') {
    const res = await adapter.getProcessList();
    return Array.isArray(res) ? res.map(String) : String(res || '').split(/\r?\n/).filter(Boolean);
  }
  if (adapter && Array.isArray(adapter.runningProcesses)) {
    return adapter.runningProcesses.map(String);
  }
  if (process.platform === 'darwin') {
    const res = await safeExec('/bin/ps', ['-axo', 'comm='], 4000);
    if (res.ok) return res.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  }
  return [];
}

function matchRunningApp(targetPath, appProcessPattern, processLines) {
  if (!processLines.length) return null;
  if (appProcessPattern) {
    const re = appProcessPattern instanceof RegExp ? appProcessPattern : new RegExp(appProcessPattern, 'i');
    const hit = processLines.find((p) => re.test(p));
    if (hit) return path.basename(hit);
  }
  const known = [
    { pathRe: /Google[\\/ ]Chrome/i, procRe: /Google Chrome/i, label: 'Google Chrome' },
    { pathRe: /com\.apple\.Safari|Safari/i, procRe: /\bSafari\b/i, label: 'Safari' },
    { pathRe: /Firefox/i, procRe: /\bfirefox\b/i, label: 'Firefox' },
    { pathRe: /Premiere Pro/i, procRe: /Premiere Pro/i, label: 'Adobe Premiere Pro' },
    { pathRe: /After Effects/i, procRe: /After Effects|aerender/i, label: 'Adobe After Effects' },
    { pathRe: /Photoshop/i, procRe: /Photoshop/i, label: 'Adobe Photoshop' },
    { pathRe: /Media Encoder/i, procRe: /Media Encoder/i, label: 'Adobe Media Encoder' },
    { pathRe: /DaVinci|CacheClip/i, procRe: /DaVinci Resolve|\/Resolve$/i, label: 'DaVinci Resolve' },
    { pathRe: /CapCut/i, procRe: /CapCut/i, label: 'CapCut' },
  ];
  for (const k of known) {
    if (k.pathRe.test(targetPath) && processLines.some((p) => k.procRe.test(p))) {
      return k.label;
    }
  }
  return null;
}

function getDefaultRev4CacheRoots() {
  const home = os.homedir();
  const targets = platform.getScanTargets();
  const roots = [];

  for (const j of targets.junk || []) {
    const isBrowser = /chrome|safari|firefox|edge|brave|arc/i.test(j.id || j.name);
    roots.push({
      id: j.id,
      name: j.name,
      category: isBrowser ? 'browser' : 'app',
      path: j.path,
    });
  }
  for (const c of targets.creative || []) {
    roots.push({
      id: c.id,
      name: c.name,
      category: c.vendor === 'adobe' ? 'adobe' : 'app',
      path: c.path,
    });
  }
  if (process.platform === 'darwin') {
    roots.push(
      { id: 'system_quicklook_cache', name: 'Sistem QuickLook Önbelleği', category: 'system', path: path.join(home, 'Library', 'Caches', 'com.apple.QuickLook.thumbnailcache') },
      { id: 'plugin_cep_cache', name: 'Adobe CEP Eklenti Önbelleği', category: 'plugin', path: path.join(home, 'Library', 'Caches', 'CSXS') }
    );
  }
  return roots;
}

export async function scanAllCaches(options = {}, adapter = null) {
  const settings = loadSettings();
  const roots = Array.isArray(adapter?.cacheRoots) ? adapter.cacheRoots : getDefaultRev4CacheRoots();
  const processLines = await getRunningProcessLines(adapter);

  const items = [];
  const skipped = [];
  const categoryTotals = new Map();
  let totalBytes = 0;

  async function collectFromRoot(root) {
    const absRoot = path.resolve(root.path);
    if (!fs.existsSync(absRoot)) return;

    const runningApp = matchRunningApp(absRoot, root.appProcessPattern, processLines);
    if (runningApp) {
      skipped.push({
        path: absRoot,
        category: root.category || 'app',
        reason: `Aktif çalışan uygulama (${runningApp}) önbelleği atlandı`,
      });
      return;
    }

    let entries;
    try {
      entries = await fsp.readdir(absRoot, { withFileTypes: true });
    } catch (err) {
      skipped.push({
        path: absRoot,
        category: root.category || 'app',
        reason: `Klasör okunamadı (${err.code || err.message})`,
      });
      return;
    }

    for (const entry of entries) {
      const childPath = path.join(absRoot, entry.name);
      if (entry.isSymbolicLink()) {
        skipped.push({ path: childPath, category: root.category, reason: 'Sembolik bağ (belirsiz içerik) atlandı' });
        continue;
      }

      const guard = classifyCachePathProtection(childPath, settings.whitelist);
      if (guard.protected) {
        skipped.push({ path: childPath, category: root.category, reason: guard.reason });
        continue;
      }

      const childRunning = matchRunningApp(childPath, root.appProcessPattern, processLines);
      if (childRunning) {
        skipped.push({
          path: childPath,
          category: root.category,
          reason: `Aktif çalışan uygulama (${childRunning}) önbelleği atlandı`,
        });
        continue;
      }

      if (entry.isDirectory()) {
        const inner = await findProtectedInside(childPath, settings.whitelist, { maxEntries: 10000 });
        if (inner.protected || inner.incomplete) {
          skipped.push({
            path: childPath,
            category: root.category,
            reason: inner.protected ? inner.reason : 'Klasör içeriği tam doğrulanamadı (belirsiz içerik atlandı)',
          });
          continue;
        }
        // Ek Rev4 koruma taraması (Proxy, Auto-Save, LUT, Models, .plist, cookie/token, .bin)
        const deepProtected = await findRev4ProtectedInside(childPath, settings.whitelist);
        if (deepProtected) {
          skipped.push({ path: childPath, category: root.category, reason: deepProtected });
          continue;
        }
      }

      const stat = await measurePath(childPath, { maxDepth: 5, maxEntries: 3000 });
      const bytes = stat.logicalBytes || stat.bytes || 0;
      totalBytes += bytes;

      const catId = root.category || 'app';
      const cur = categoryTotals.get(catId) || { id: catId, bytes: 0, itemCount: 0 };
      cur.bytes += bytes;
      cur.itemCount += 1;
      categoryTotals.set(catId, cur);

      items.push({
        id: `${root.id || catId}:${entry.name}`,
        name: entry.name,
        rootName: root.name || catId,
        category: catId,
        path: childPath,
        bytes,
        isDir: entry.isDirectory(),
      });
    }
  }

  for (const root of roots) {
    if (root && root.path) {
      await collectFromRoot(root);
    }
  }

  const reasons = {};
  for (const s of skipped) {
    reasons[s.reason] = (reasons[s.reason] || 0) + 1;
  }

  return {
    totalBytes,
    categories: Array.from(categoryTotals.values()),
    items,
    skipped,
    protectedSummary: {
      skippedCount: skipped.length,
      reasons,
    },
    isolated: process.env.OER_MAC25_ISOLATED === '1',
    dryRun: Boolean(loadSettings().dryRunMode),
  };
}

async function findRev4ProtectedInside(dirPath, whitelist = [], maxEntries = 5000) {
  let seen = 0;
  const stack = [path.resolve(dirPath)];
  while (stack.length) {
    const cur = stack.pop();
    let entries;
    try {
      entries = await fsp.readdir(cur, { withFileTypes: true });
    } catch {
      return 'Alt klasör okunamadığı için belirsiz içerik olarak korundu';
    }
    for (const e of entries) {
      seen += 1;
      if (seen > maxEntries) return 'İçerik sınırı aşıldığı için belirsiz içerik olarak korundu';
      const full = path.join(cur, e.name);
      if (e.isSymbolicLink()) continue;
      const g = classifyCachePathProtection(full, whitelist);
      if (g.protected) return g.reason;
      if (e.isDirectory()) stack.push(full);
    }
  }
  return null;
}

export async function resetAllCaches(options = {}, adapter = null) {
  if (options?.confirmed !== true) {
    return {
      ok: false,
      requiresConfirmation: true,
      reason: 'Tüm önbellekleri sıfırlama için açık kullanıcı onayı (confirmed: true) gerekli.',
      error: 'Tüm önbellekleri sıfırlama için açık kullanıcı onayı (confirmed: true) gerekli.',
      trashed: [],
      skipped: [],
      failed: [],
      trashedBytes: 0,
      trashedCount: 0,
      skippedCount: 0,
      failedCount: 0,
    };
  }

  const settings = loadSettings();
  const dryRun = Boolean(options?.dryRun) || settings.dryRunMode;

  // Render kilidi: aktif kurgu/render uygulaması varsa reddet
  if (!dryRun) {
    const lock = await getRenderLockStatus(adapter);
    if (lock.locked) {
      return {
        ok: false,
        blockedByRenderLock: true,
        activeEditors: lock.activeEditors,
        reason: 'Kurgu veya render uygulaması açık. Önbellek sıfırlama güvenlik nedeniyle reddedildi.',
        error: 'Kurgu veya render uygulaması açık. Önbellek sıfırlama güvenlik nedeniyle reddedildi.',
        trashed: [],
        skipped: [],
        failed: [],
        trashedBytes: 0,
        trashedCount: 0,
        skippedCount: 0,
        failedCount: 0,
      };
    }
  }

  const processLines = await getRunningProcessLines(adapter);
  let targetPaths = Array.isArray(options?.paths) ? options.paths : null;
  const preSkipped = [];

  if (!targetPaths) {
    const scan = await scanAllCaches({}, adapter);
    targetPaths = scan.items.map((i) => i.path);
    preSkipped.push(...scan.skipped);
  }

  const moveToTrashFn = adapter && typeof adapter.moveToTrash === 'function'
    ? adapter.moveToTrash
    : (process.env.OER_MAC25_ISOLATED === '1'
        ? async () => ({ ok: false, error: 'İzole Mac25 kipinde gerçek Çöp Kutusu taşıması çalıştırılmaz.' })
        : (p) => platform.moveToTrash(p, { allowAdminPrompt: false }));

  const trashed = [];
  const skipped = [...preSkipped];
  const failed = [];
  let trashedBytes = 0;

  for (const rawPath of targetPaths) {
    if (typeof rawPath !== 'string' || !rawPath.trim()) continue;
    const abs = path.resolve(rawPath);

    const guard = classifyCachePathProtection(abs, settings.whitelist);
    if (guard.protected) {
      skipped.push({ path: abs, reason: guard.reason });
      continue;
    }

    const runningApp = matchRunningApp(abs, null, processLines);
    if (runningApp) {
      skipped.push({ path: abs, reason: `Aktif çalışan uygulama (${runningApp}) önbelleği atlandı` });
      continue;
    }

    let st;
    try {
      st = await fsp.lstat(abs);
    } catch {
      skipped.push({ path: abs, reason: 'Dosya veya klasör bulunamadı' });
      continue;
    }

    if (st.isDirectory()) {
      const inner = await findProtectedInside(abs, settings.whitelist, { maxEntries: 10000 });
      if (inner.protected || inner.incomplete) {
        skipped.push({ path: abs, reason: inner.protected ? inner.reason : 'Klasör içeriği tam doğrulanamadı' });
        continue;
      }
      const deepProt = await findRev4ProtectedInside(abs, settings.whitelist);
      if (deepProt) {
        skipped.push({ path: abs, reason: deepProt });
        continue;
      }
    }

    const m = await measurePath(abs, { maxDepth: 6, maxEntries: 5000 });
    const bytes = m.logicalBytes || m.bytes || 0;

    if (dryRun) {
      trashedBytes += bytes;
      trashed.push({
        id: `sim_${crypto.randomBytes(4).toString('hex')}`,
        originalPath: abs,
        trashPath: null,
        bytes,
        mode: 'trash',
        status: 'simulated',
        simulated: true,
      });
      continue;
    }

    // Yalnızca Çöp Kutusu'na taşınır; hata olursa kalıcı silme (rm) ASLA yapılmaz!
    let tr;
    try {
      tr = await moveToTrashFn(abs);
    } catch (err) {
      tr = { ok: false, error: err.message };
    }

    if (!tr?.ok) {
      failed.push({
        path: abs,
        reason: tr?.error || 'Çöp kutusuna taşınamadı (kalıcı silme yapılmadı)',
      });
      continue;
    }

    const itemRecord = {
      id: `trash_${crypto.randomBytes(6).toString('hex')}`,
      originalPath: abs,
      trashPath: tr.trashPath || null,
      bytes,
      time: Date.now(),
      mode: 'trash',
      status: 'trashed',
      simulated: false,
    };
    trashedBytes += bytes;
    trashed.push(itemRecord);
  }

  const allFailed = trashed.length === 0 && failed.length > 0;
  const partial = trashed.length > 0 && failed.length > 0;
  const reason = allFailed
    ? failed[0].reason
    : partial
      ? `${trashed.length} önbellek Çöp Kutusuna taşındı, ${failed.length} öğe taşınamadı (kalıcı silme yapılmadı).`
      : (dryRun ? 'Simülasyon (dryRun) kipinde dosya taşınmadı.' : null);

  const result = {
    ok: !allFailed,
    partial,
    reason,
    error: allFailed ? reason : null,
    dryRun,
    mode: 'trash',
    trashedBytes,
    freedBytes: 0, // Çöp Kutusu'na taşıma kalıcı boşaltma değildir
    trashedCount: trashed.length,
    skippedCount: skipped.length,
    failedCount: failed.length,
    trashed,
    skipped,
    failed,
  };

  if (!dryRun && (trashed.length > 0 || skipped.length > 0)) {
    try {
      recordCleanup({
        dryRun: false,
        mode: 'trash',
        trashedBytes,
        freedBytes: 0,
        cleanedCount: trashed.length,
        skippedCount: skipped.length,
        cleaned: trashed,
        skipped,
      });
    } catch (err) {
      writeLog('WARN', 'Rev4 önbellek geçmişi yazılamadı', { error: err.message });
    }
  }

  return result;
}

// ============================================================================
// 4. KURGU & PERFORMANS (8 BİLEŞEN)
// ============================================================================

// --- 4.1: 60 sn Yerel Performans Kaydı ---

function perfLatestPath() {
  return path.join(getConfigDir(), 'rev4-perf-latest.json');
}

async function defaultPerfSampler() {
  const [ram, stats] = await Promise.all([
    getRamStatus(),
    platform.getSystemStats(),
  ]);
  return {
    ts: Date.now(),
    cpuPercent: typeof stats?.cpuPercent === 'number' ? stats.cpuPercent : null,
    memoryPressure: ram.memoryPressure,
    swapUsedBytes: ram.swapUsedBytes,
    diskReadBytesPerSec: null,
    diskWriteBytesPerSec: null,
    topProcesses: [],
    gpu: { available: false, reason: 'Ölçülemeyen sensör' },
  };
}

function normalizePerfSample(raw) {
  const gpu = raw?.gpu && raw.gpu.available === true
    ? raw.gpu
    : { available: false, reason: raw?.gpu?.reason || 'Ölçülemeyen sensör' };
  return {
    ts: typeof raw?.ts === 'number' ? raw.ts : Date.now(),
    cpuPercent: typeof raw?.cpuPercent === 'number' ? raw.cpuPercent : null,
    memoryPressure: normalizePressure(raw?.memoryPressure),
    swapUsedBytes: typeof raw?.swapUsedBytes === 'number' ? raw.swapUsedBytes : null,
    diskReadBytesPerSec: typeof raw?.diskReadBytesPerSec === 'number' ? raw.diskReadBytesPerSec : null,
    diskWriteBytesPerSec: typeof raw?.diskWriteBytesPerSec === 'number' ? raw.diskWriteBytesPerSec : null,
    topProcesses: Array.isArray(raw?.topProcesses) ? raw.topProcesses : [],
    gpu,
  };
}

export async function recordPerformance(options = {}, adapter = null) {
  const durationSec = Math.max(1, Math.min(300, Number(options?.durationSec ?? 60)));
  const intervalMs = Math.max(5, Math.min(10000, Number(options?.intervalMs ?? 1000)));
  const targetSamples = Math.max(
    1,
    Math.min(300, Number(options?.sampleCount ?? Math.round((durationSec * 1000) / intervalMs)))
  );
  const sampler = adapter && typeof adapter.sample === 'function' ? adapter.sample : defaultPerfSampler;

  const startedAt = Date.now();
  const samples = [];

  for (let i = 0; i < targetSamples; i++) {
    const raw = await sampler(i);
    samples.push(normalizePerfSample(raw));
    if (i < targetSamples - 1 && !options?.skipDelay) {
      await new Promise((r) => setTimeout(r, intervalMs));
    }
  }

  const finishedAt = Date.now();
  const cpuVals = samples.map((s) => s.cpuPercent).filter((v) => typeof v === 'number');
  const swapVals = samples.map((s) => s.swapUsedBytes).filter((v) => typeof v === 'number');
  const gpuAvailableCount = samples.filter((s) => s.gpu?.available === true).length;

  const payload = {
    ok: true,
    available: true,
    startedAt,
    finishedAt,
    durationSec,
    intervalMs,
    sampleCount: samples.length,
    samples,
    summary: {
      avgCpuPercent: cpuVals.length ? Math.round((cpuVals.reduce((a, b) => a + b, 0) / cpuVals.length) * 10) / 10 : null,
      maxCpuPercent: cpuVals.length ? Math.max(...cpuVals) : null,
      maxSwapUsedBytes: swapVals.length ? Math.max(...swapVals) : null,
      gpuAvailable: gpuAvailableCount > 0,
      gpuNote: gpuAvailableCount > 0 ? 'GPU sensörü okundu' : 'Ölçülemeyen sensör',
    },
  };

  const outFile = perfLatestPath();
  writeJsonAtomic(outFile, payload);
  return { ...payload, savedPath: outFile };
}

export function getLatestPerformance() {
  const data = readJsonSafe(perfLatestPath(), null);
  if (!data) {
    return {
      ok: true,
      available: false,
      samples: [],
      message: 'Henüz 60 sn performans kaydı oluşturulmadı.',
    };
  }
  return data;
}

// --- 4.2: Kaynak / Cache / Çıktı Disk Eşlemesi ---

async function inspectDiskPath(targetPath, adapter = null) {
  if (!targetPath || typeof targetPath !== 'string') {
    return {
      path: null,
      exists: false,
      dev: null,
      freeBytes: null,
      totalBytes: null,
      usedBytes: null,
      speedMbps: null,
      speedMeasured: false,
    };
  }
  const abs = path.resolve(targetPath);
  if (adapter && typeof adapter.inspectPath === 'function') {
    const info = await adapter.inspectPath(abs);
    const totalBytes = typeof info?.totalBytes === 'number' ? info.totalBytes : null;
    const freeBytes = typeof info?.freeBytes === 'number' ? info.freeBytes : null;
    return {
      path: abs,
      exists: Boolean(info?.exists ?? true),
      dev: info?.dev ?? null,
      freeBytes,
      totalBytes,
      usedBytes: totalBytes !== null && freeBytes !== null ? Math.max(0, totalBytes - freeBytes) : null,
      speedMbps: null, // Yazma hızı ölçülmeden asla uydurulmaz
      speedMeasured: false,
    };
  }

  try {
    const [st, sfs] = await Promise.all([fsp.stat(abs), fsp.statfs(abs)]);
    const totalBytes = Number(sfs.blocks) * Number(sfs.bsize);
    const freeBytes = Number(sfs.bavail) * Number(sfs.bsize);
    return {
      path: abs,
      exists: true,
      dev: st.dev,
      freeBytes,
      totalBytes,
      usedBytes: Math.max(0, totalBytes - freeBytes),
      speedMbps: null,
      speedMeasured: false,
    };
  } catch (err) {
    return {
      path: abs,
      exists: false,
      dev: null,
      freeBytes: null,
      totalBytes: null,
      usedBytes: null,
      speedMbps: null,
      speedMeasured: false,
      error: err.code || err.message,
    };
  }
}

export async function mapKurguDisks({ sourcePath, cachePath, outputPath } = {}, adapter = null) {
  const [source, cache, output] = await Promise.all([
    inspectDiskPath(sourcePath, adapter),
    inspectDiskPath(cachePath, adapter),
    inspectDiskPath(outputPath, adapter),
  ]);

  const sameDeviceAsSource = Boolean(
    source.exists && cache.exists && source.dev !== null && cache.dev !== null && source.dev === cache.dev
  );
  const outputSameDeviceAsSource = Boolean(
    source.exists && output.exists && source.dev !== null && output.dev !== null && source.dev === output.dev
  );
  const outputSameDeviceAsCache = Boolean(
    cache.exists && output.exists && cache.dev !== null && output.dev !== null && cache.dev === output.dev
  );

  const recommendations = [];
  if (sameDeviceAsSource) {
    recommendations.push(
      'Kaynak medya ve önbellek aynı fiziksel diskte (sameDeviceAsSource: true). Kurgu sırasında okuma/yazma çakışmasını azaltmak için önbelleği ayrı bir diske taşımanız önerilir.'
    );
  }
  if (outputSameDeviceAsSource) {
    recommendations.push(
      'Çıktı (export) ve kaynak medya aynı fiziksel diskte. Uzun renderlarda ayrı hedef disk kullanmak dar boğazı azaltır.'
    );
  }
  if (outputSameDeviceAsCache) {
    recommendations.push(
      'Çıktı ve önbellek aynı fiziksel diskte; mümkünse farklı fiziksel birim seçin.'
    );
  }

  return {
    roles: {
      source,
      cache: { ...cache, sameDeviceAsSource },
      output: { ...output, sameDeviceAsSource: outputSameDeviceAsSource, sameDeviceAsCache: outputSameDeviceAsCache },
    },
    sameDeviceAsSource,
    recommendations,
    note: 'Disk yazma hızı ölçülmediği için speedMbps değeri null bırakılır; hız tahmini üretilmez.',
  };
}

// --- 4.3: Adobe Önbellek Yaşı & Proje Koruması ---

export async function scanAdobeCacheAge(options = {}, adapter = null) {
  const settings = loadSettings();
  const now = typeof options?.now === 'number' ? options.now : Date.now();
  const roots = Array.isArray(adapter?.roots)
    ? adapter.roots
    : (platform.getScanTargets().creative || []).filter((t) => t.vendor === 'adobe');

  const items = [];
  const skipped = [];
  let totalBytes = 0;

  async function walk(curPath, rootName, depth = 0) {
    if (depth > 8) return;
    let entries;
    try {
      entries = await fsp.readdir(curPath, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(curPath, e.name);
      if (e.isSymbolicLink()) continue;

      const guard = classifyCachePathProtection(full, settings.whitelist);
      if (guard.protected) {
        skipped.push({ path: full, reason: guard.reason });
        continue;
      }

      if (e.isDirectory()) {
        await walk(full, rootName, depth + 1);
      } else if (e.isFile()) {
        try {
          const st = await fsp.lstat(full);
          const lastTouch = Math.max(st.mtimeMs || 0, st.atimeMs || 0);
          const ageDays = Math.max(0, Math.floor((now - lastTouch) / 86400000));
          const bytes = st.size || 0;
          totalBytes += bytes;
          items.push({
            name: e.name,
            rootName,
            path: full,
            bytes,
            ageDays,
            modifiedAt: new Date(st.mtimeMs).toISOString(),
            projectLinkUncertain: true,
          });
        } catch {
          // Okunamayan dosya atlanır
        }
      }
    }
  }

  for (const r of roots) {
    const p = typeof r === 'string' ? r : r.path;
    const name = typeof r === 'string' ? path.basename(r) : (r.name || path.basename(r.path));
    if (p && fs.existsSync(p)) {
      await walk(path.resolve(p), name, 0);
    }
  }

  items.sort((a, b) => b.ageDays - a.ageDays || b.bytes - a.bytes);

  return {
    totalBytes,
    itemCount: items.length,
    items,
    skipped,
    projectLinkUncertain: true,
    premiereGuidance:
      'Adobe önbellek dosyalarının aktif bir projeye bağlı olup olmadığı diskten kesin doğrulanamaz (projectLinkUncertain: true). Premiere Pro > Ayarlar > Medya Önbelleği içinden "Kullanılmayan Medya Önbelleği Dosyalarını Sil" seçeneğini kullanmanız önerilir.',
  };
}

// --- 4.4: Render Kilidi ---

const RENDER_PROCESS_RE = /Premiere Pro|After Effects|Media Encoder|aerender|DaVinci Resolve|\/Resolve$|^Resolve$|Final Cut Pro|\/ffmpeg$|^ffmpeg$|CapCut|Compressor|HandBrake/i;

export async function getRenderLockStatus(adapter = null) {
  const lines = await getRunningProcessLines(adapter);
  const activeSet = new Set();
  for (const line of lines) {
    if (RENDER_PROCESS_RE.test(line)) {
      activeSet.add(path.basename(line.trim()));
    }
  }
  const activeEditors = Array.from(activeSet);
  return {
    locked: activeEditors.length > 0,
    activeEditors,
    checkedAt: Date.now(),
  };
}

// --- 4.5: Proje Alan Haritası & 3 Aşamalı Kopya İnceleme ---

async function computePartialHash4KB(filePath, size) {
  const chunkSize = 4096;
  const fh = await fsp.open(filePath, 'r');
  try {
    const hash = crypto.createHash('sha256');
    const headLen = Math.min(chunkSize, size);
    const headBuf = Buffer.alloc(headLen);
    await fh.read(headBuf, 0, headLen, 0);
    hash.update(headBuf);

    if (size > chunkSize) {
      const tailLen = Math.min(chunkSize, size - headLen);
      const tailBuf = Buffer.alloc(tailLen);
      await fh.read(tailBuf, 0, tailLen, size - tailLen);
      hash.update(tailBuf);
    }
    return hash.digest('hex');
  } finally {
    await fh.close();
  }
}

export async function analyzeProjectMap(options = {}, adapter = null) {
  const dir = options?.dir;
  if (!dir || typeof dir !== 'string' || !path.isAbsolute(dir)) {
    throw Object.assign(new Error('Geçerli mutlak bir proje klasörü seçin.'), { status: 400 });
  }
  const rootDir = path.resolve(dir);
  const rootStat = await fsp.lstat(rootDir).catch(() => null);
  if (!rootStat || !rootStat.isDirectory()) {
    throw Object.assign(new Error('Belirtilen proje klasörü bulunamadı.'), { status: 404 });
  }

  const maxDepth = options?.maxDepth ?? 12;
  const maxEntries = options?.maxEntries ?? 25000;
  const readdirFn = adapter?.readdir || ((p) => fsp.readdir(p, { withFileTypes: true }));

  let totalBytes = 0;
  let fileCount = 0;
  let seen = 0;
  let truncated = false;
  const inaccessibleDirs = [];
  const folderBytes = new Map();
  const allFiles = [];

  async function walk(curPath, depth, topFolder) {
    if (depth > maxDepth || seen >= maxEntries) {
      truncated = true;
      return;
    }
    let entries;
    try {
      entries = await readdirFn(curPath);
    } catch (err) {
      inaccessibleDirs.push({
        path: curPath,
        code: err.code || 'EACCES',
        reason: 'Erişim izni yok veya klasör okunamadı (sıfır bayt gibi sayılmadı)',
      });
      return;
    }

    for (const e of entries) {
      if (seen >= maxEntries) {
        truncated = true;
        break;
      }
      seen += 1;
      const full = path.join(curPath, e.name);
      if (e.isSymbolicLink && e.isSymbolicLink()) continue;
      const bucket = depth === 0 ? (e.isDirectory() ? e.name : '(Kök Dosyalar)') : topFolder;

      if (e.isDirectory()) {
        await walk(full, depth + 1, bucket);
      } else if (e.isFile()) {
        try {
          const st = await fsp.lstat(full);
          const bytes = st.size || 0;
          totalBytes += bytes;
          fileCount += 1;
          folderBytes.set(bucket, (folderBytes.get(bucket) || 0) + bytes);
          if (bytes > 0) {
            allFiles.push({ path: full, size: bytes });
          }
        } catch (err) {
          inaccessibleDirs.push({
            path: full,
            code: err.code || 'EACCES',
            reason: 'Dosya bilgisi okunamadı',
          });
        }
      }
    }
  }

  await walk(rootDir, 0, '(Kök Dosyalar)');

  // Aşama 1: Aynı boyut gruplama
  const bySize = new Map();
  for (const f of allFiles) {
    const arr = bySize.get(f.size) || [];
    arr.push(f);
    bySize.set(f.size, arr);
  }
  const sizeCandidateGroups = Array.from(bySize.values()).filter((g) => g.length >= 2);
  const stage1SizeCandidates = sizeCandidateGroups.reduce((s, g) => s + g.length, 0);

  // Aşama 2: İlk 4 KB + Son 4 KB kısmi örnek hash
  const partialGroups = [];
  for (const group of sizeCandidateGroups) {
    const byPartial = new Map();
    for (const f of group) {
      try {
        const ph = await computePartialHash4KB(f.path, f.size);
        const key = `${f.size}:${ph}`;
        const arr = byPartial.get(key) || [];
        arr.push(f);
        byPartial.set(key, arr);
      } catch {
        // Okunamayan dosya atlanır
      }
    }
    for (const pg of byPartial.values()) {
      if (pg.length >= 2) partialGroups.push(pg);
    }
  }
  const stage2PartialCandidates = partialGroups.reduce((s, g) => s + g.length, 0);

  // Aşama 3: Tam SHA-256 doğrulama
  const duplicateGroups = [];
  for (const pg of partialGroups) {
    const byFull = new Map();
    for (const f of pg) {
      try {
        const sha256 = await computeFileSha256(f.path);
        const arr = byFull.get(sha256) || [];
        arr.push(f);
        byFull.set(sha256, arr);
      } catch {
        // Okunamayan dosya atlanır
      }
    }
    for (const [sha256, files] of byFull.entries()) {
      if (files.length >= 2) {
        const size = files[0].size;
        duplicateGroups.push({
          size,
          sha256,
          count: files.length,
          wastedBytes: size * (files.length - 1),
          files: files.map((x) => x.path),
        });
      }
    }
  }
  duplicateGroups.sort((a, b) => b.wastedBytes - a.wastedBytes);

  const folders = Array.from(folderBytes.entries())
    .map(([name, bytes]) => ({
      name,
      bytes,
      sharePercent: totalBytes > 0 ? Math.round((bytes / totalBytes) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.bytes - a.bytes);

  return {
    dir: rootDir,
    totalBytes,
    fileCount,
    truncated,
    folders,
    inaccessibleDirs,
    hasInaccessibleDirs: inaccessibleDirs.length > 0,
    duplicateGroups,
    duplicateStats: {
      stage1SizeCandidates,
      stage2PartialCandidates,
      stage3VerifiedGroups: duplicateGroups.length,
    },
    autoDeleteDisabled: true,
    note: 'Kopya adayları yalnızca inceleme amaçlıdır; otomatik silme veya birleştirme yapılmaz.',
  };
}

// --- 4.6: AI Önbellek Ölçümü ---

export async function measureAiCaches(adapter = null) {
  const res = adapter && typeof adapter.reviewAi === 'function'
    ? await adapter.reviewAi()
    : await review({ view: 'ai' });
  return {
    ...res,
    deleteDisabled: true,
    readOnly: true,
  };
}

// --- 4.7: Eklenti Sürüm & Konum Karşılaştırması ---

function pluginSnapshotsPath() {
  return path.join(getConfigDir(), 'rev4-plugin-snapshots.json');
}

async function readPluginMetadata(entryPath, fallbackName) {
  let version = null;
  let vendor = 'Bilinmiyor';

  // 1. macOS bundle Contents/Info.plist
  const infoPlist = path.join(entryPath, 'Contents', 'Info.plist');
  if (fs.existsSync(infoPlist)) {
    try {
      const txt = await fsp.readFile(infoPlist, 'utf8');
      const vMatch =
        txt.match(/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/i) ||
        txt.match(/<key>CFBundleVersion<\/key>\s*<string>([^<]+)<\/string>/i);
      if (vMatch) version = vMatch[1].trim();
      const idMatch = txt.match(/<key>CFBundleIdentifier<\/key>\s*<string>([^<]+)<\/string>/i);
      if (idMatch) {
        const parts = idMatch[1].trim().split('.');
        if (parts.length >= 2) vendor = parts[1];
      }
    } catch {
      // Binary plist olabilir
    }
  }

  // 2. Adobe CEP CSXS/manifest.xml
  const cepManifest = path.join(entryPath, 'CSXS', 'manifest.xml');
  if (!version && fs.existsSync(cepManifest)) {
    try {
      const txt = await fsp.readFile(cepManifest, 'utf8');
      const vMatch = txt.match(/ExtensionBundleVersion\s*=\s*"([^"]+)"/i);
      if (vMatch) version = vMatch[1].trim();
      const idMatch = txt.match(/ExtensionBundleId\s*=\s*"([^"]+)"/i);
      if (idMatch) {
        const parts = idMatch[1].trim().split('.');
        if (parts.length >= 2) vendor = parts[1];
      }
    } catch {
      // Atla
    }
  }

  // 3. package.json
  const pkgJson = path.join(entryPath, 'package.json');
  if (!version && fs.existsSync(pkgJson)) {
    try {
      const pkg = JSON.parse(await fsp.readFile(pkgJson, 'utf8'));
      if (pkg.version) version = String(pkg.version);
      if (pkg.author) vendor = typeof pkg.author === 'string' ? pkg.author : (pkg.author.name || vendor);
    } catch {
      // Atla
    }
  }

  return { name: fallbackName, version, vendor };
}

function getDefaultPluginDirs() {
  const home = os.homedir();
  if (process.platform === 'darwin') {
    return [
      { location: 'Kullanıcı Adobe CEP', path: path.join(home, 'Library', 'Application Support', 'Adobe', 'CEP', 'extensions') },
      { location: 'Sistem Adobe CEP', path: '/Library/Application Support/Adobe/CEP/extensions' },
      { location: 'Adobe Ortak Medya Eklentileri', path: '/Library/Application Support/Adobe/Common/Plug-ins/7.0/MediaCore' },
      { location: 'Kullanıcı VST3', path: path.join(home, 'Library', 'Audio', 'Plug-Ins', 'VST3') },
      { location: 'Sistem VST3', path: '/Library/Audio/Plug-Ins/VST3' },
      { location: 'Kullanıcı AU Components', path: path.join(home, 'Library', 'Audio', 'Plug-Ins', 'Components') },
      { location: 'Sistem AU Components', path: '/Library/Audio/Plug-Ins/Components' },
    ];
  }
  return [];
}

export async function scanKurguPlugins(options = {}, adapter = null) {
  if (adapter && typeof adapter.listPlugins === 'function') {
    const plugins = await adapter.listPlugins();
    return { plugins, count: plugins.length, autoDisableDisabled: true };
  }

  const dirs = Array.isArray(adapter?.pluginDirs) ? adapter.pluginDirs : getDefaultPluginDirs();
  const plugins = [];

  for (const d of dirs) {
    if (!d?.path || !fs.existsSync(d.path)) continue;
    let entries;
    try {
      entries = await fsp.readdir(d.path, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const full = path.join(d.path, e.name);
      const meta = await readPluginMetadata(full, e.name);
      plugins.push({
        name: meta.name,
        version: meta.version,
        vendor: meta.vendor,
        location: d.location || path.dirname(full),
        path: full,
      });
    }
  }

  plugins.sort((a, b) => a.name.localeCompare(b.name));
  return { plugins, count: plugins.length, autoDisableDisabled: true };
}

export async function savePluginSnapshot(options = {}, adapter = null) {
  const plugins = Array.isArray(options?.plugins)
    ? options.plugins
    : (await scanKurguPlugins({}, adapter)).plugins;

  const snapshotId = `plg_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const createdAt = Date.now();
  const record = {
    snapshotId,
    name: options?.name || `Snapshot ${new Date(createdAt).toISOString()}`,
    createdAt,
    plugins,
  };

  const store = readJsonSafe(pluginSnapshotsPath(), { snapshots: [] });
  store.snapshots = [record, ...(Array.isArray(store.snapshots) ? store.snapshots : [])].slice(0, 50);
  writeJsonAtomic(pluginSnapshotsPath(), store);

  return {
    ok: true,
    snapshotId,
    name: record.name,
    createdAt,
    count: plugins.length,
    autoDisableDisabled: true,
  };
}

export function comparePluginSnapshots(options = {}) {
  const store = readJsonSafe(pluginSnapshotsPath(), { snapshots: [] });
  const snapshots = Array.isArray(store.snapshots) ? store.snapshots : [];

  const hasExplicit = Boolean(
    Array.isArray(options?.basePlugins) || Array.isArray(options?.targetPlugins) ||
    options?.baseSnapshotId || options?.targetSnapshotId
  );

  const basePlugins = Array.isArray(options?.basePlugins)
    ? options.basePlugins
    : (options?.baseSnapshotId
        ? snapshots.find((s) => s.snapshotId === options.baseSnapshotId)?.plugins
        : (!hasExplicit && snapshots.length >= 2 ? snapshots[1].plugins : undefined));
  const targetPlugins = Array.isArray(options?.targetPlugins)
    ? options.targetPlugins
    : (options?.targetSnapshotId
        ? snapshots.find((s) => s.snapshotId === options.targetSnapshotId)?.plugins
        : (!hasExplicit && snapshots.length >= 2 ? snapshots[0].plugins : undefined));

  if (!Array.isArray(basePlugins) || !Array.isArray(targetPlugins)) {
    return {
      ok: false,
      reason: 'Karşılaştırma için en az iki geçerli eklenti snapshot kaydı gerekli.',
      error: 'Karşılaştırma için en az iki geçerli eklenti snapshot kaydı gerekli.',
      added: [],
      removed: [],
      changed: [],
    };
  }

  const baseMap = new Map(basePlugins.map((p) => [String(p.name || p.path).toLowerCase(), p]));
  const targetMap = new Map(targetPlugins.map((p) => [String(p.name || p.path).toLowerCase(), p]));

  const added = [];
  const removed = [];
  const changed = [];
  let unchangedCount = 0;

  for (const [key, tp] of targetMap.entries()) {
    const bp = baseMap.get(key);
    if (!bp) {
      added.push(tp);
      continue;
    }
    const diffs = [];
    if ((bp.version ?? null) !== (tp.version ?? null)) diffs.push('version');
    if ((bp.location ?? null) !== (tp.location ?? null)) diffs.push('location');
    if ((bp.path ?? null) !== (tp.path ?? null)) diffs.push('path');
    if ((bp.vendor ?? null) !== (tp.vendor ?? null)) diffs.push('vendor');

    if (diffs.length > 0) {
      changed.push({
        name: tp.name || bp.name,
        changes: diffs,
        before: { version: bp.version ?? null, vendor: bp.vendor ?? null, location: bp.location ?? null, path: bp.path ?? null },
        after: { version: tp.version ?? null, vendor: tp.vendor ?? null, location: tp.location ?? null, path: tp.path ?? null },
      });
    } else {
      unchangedCount += 1;
    }
  }

  for (const [key, bp] of baseMap.entries()) {
    if (!targetMap.has(key)) {
      removed.push(bp);
    }
  }

  return {
    ok: true,
    added,
    removed,
    changed,
    unchangedCount,
    autoDisableDisabled: true,
  };
}

// --- 4.8: Doğrulanmış Çöp Kutusu Geri Alma ---

export function getVerifiedTrashHistory() {
  return getTrashHistory();
}

export async function restoreTrashItem({ id, originalPath, trashPath } = {}) {
  const entry = id ? findHistoryEntry(id) : null;

  if (entry && entry.mode !== 'trash') {
    return {
      ok: false,
      restorable: false,
      error: 'Kalıcı olarak silinen işlemlere geri alma sunulamaz.',
    };
  }
  if (entry && entry.status === 'restored') {
    return {
      ok: false,
      restorable: false,
      error: 'Bu öğe daha önce geri yüklendi.',
    };
  }

  const resolvedTrash = entry?.trashPath || trashPath || null;
  const resolvedOrig = entry?.originalPath || originalPath || null;

  if (!resolvedTrash || !resolvedOrig) {
    return {
      ok: false,
      restorable: false,
      error: 'Geri alma için geçerli Çöp Kutusu yolu ve özgün yol doğrulanamadı.',
    };
  }

  const absTrash = path.resolve(resolvedTrash);
  const absOrig = path.resolve(resolvedOrig);

  if (!fs.existsSync(absTrash)) {
    return {
      ok: false,
      restorable: false,
      error: 'Öğe artık Çöp Kutusu konumunda bulunamadı; geri alma yapılamıyor.',
      trashPath: absTrash,
      originalPath: absOrig,
    };
  }

  // Hedef konum doluysa ASLA üzerine yazmaz!
  if (fs.existsSync(absOrig)) {
    return {
      ok: false,
      conflict: true,
      restorable: true,
      error: 'Özgün konumda zaten bir dosya veya klasör mevcut; üzerine yazılmadı.',
      originalPath: absOrig,
      trashPath: absTrash,
    };
  }

  await fsp.mkdir(path.dirname(absOrig), { recursive: true });
  const moved = await safeMovePath(absTrash, absOrig, { overwrite: false, uniqueOnConflict: false });
  if (!moved?.ok) {
    return {
      ok: false,
      restorable: true,
      error: moved?.error || 'Öğe Çöp Kutusu konumundan geri taşınamadı.',
    };
  }

  if (entry?.id) {
    markTrashItemRestored(entry.id);
  }

  writeLog('INFO', 'Rev4 Çöp Kutusu öğesi geri yüklendi', { id: entry?.id || null, originalPath: absOrig });
  return {
    ok: true,
    restored: true,
    id: entry?.id || null,
    originalPath: absOrig,
    trashPath: absTrash,
  };
}
