/**
 * Clean My OER — macOS Platform Adaptörü
 * - Tüm sistem çağrıları argüman dizisiyle (execFile) yapılır; kabuk enjeksiyonu sıfırdır.
 * - APFS SF_DATALESS (0x40000000) & blocks==0 kontrolü ile bulut dosyalarını ASLA indirtmez.
 * - Çöp Kutusu taşıma AppleScript Finder köprüsüyle güvenli ve geri alınabilir yapılır.
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { writeLog } from '../logger.mjs';
import { safeMovePath } from '../file-ops.mjs';

const execFileAsync = promisify(execFile);
const SF_DATALESS = 0x40000000;

async function safeExec(cmd, args = [], timeout = 12000) {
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

/** APFS bulut placeholder kontrolü (iCloud Drive, Google Drive, OneDrive). */
export async function isCloudPlaceholder(filePath, lstatObj = null) {
  try {
    const st = lstatObj || await fsp.lstat(filePath);
    if (st.isDirectory()) return false;
    // Dosya mantıksal boyutu > 0 ama diskte 0 blok kaplıyorsa çevrimdışı (dataless) dosyadır
    if (st.size > 0 && st.blocks === 0) return true;
    // Bulut klasörleri içindeyse APFS SF_DATALESS bayrağını doğrula
    if (
      filePath.includes('CloudStorage') ||
      filePath.includes('Mobile Documents') ||
      filePath.includes('OneDrive') ||
      filePath.includes('Dropbox')
    ) {
      const res = await safeExec('/usr/bin/stat', ['-f', '%f', filePath], 3000);
      if (res.ok) {
        const flags = Number.parseInt(res.stdout.trim(), 10);
        if (Number.isFinite(flags) && (flags & SF_DATALESS) !== 0) return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

/** Disk üzerinde gerçekten kaplanan bayt boyutunu (bulut indirmeden) döndürür. */
export function getActualDiskBytes(st) {
  if (!st || st.isDirectory()) return 0;
  if (typeof st.blocks === 'number') {
    if (st.size > 0 && st.blocks === 0) return 0;
    return Math.min(st.size, st.blocks * 512);
  }
  return st.size || 0;
}

/** Sistem donanım ve kaynak istatistikleri (CPU, RAM, Disk, OS). */
export async function getSystemStats() {
  const totalMem = os.totalmem();
  let usedMem = totalMem - os.freemem();

  // macOS vm_stat ile daha gerçekçi aktif + wired + sıkıştırılmış bellek ölçümü
  const vmRes = await safeExec('/usr/bin/vm_stat', [], 4000);
  if (vmRes.ok) {
    const pageMatch = vmRes.stdout.match(/page size of (\d+) bytes/);
    const pageSize = pageMatch ? Number(pageMatch[1]) : 16384;
    const grab = (key) => {
      const m = vmRes.stdout.match(new RegExp(`${key}:\\s+(\\d+)\\.`));
      return m ? Number(m[1]) * pageSize : 0;
    };
    const active = grab('Pages active');
    const wired = grab('Pages wired down');
    const compressed = grab('Pages occupied by compressor');
    if (active + wired > 0) {
      usedMem = Math.min(totalMem, active + wired + compressed);
    }
  }

  let diskTotal = 0;
  let diskUsed = 0;
  let diskFree = 0;
  const dfRes = await safeExec('/bin/df', ['-k', '/'], 4000);
  if (dfRes.ok) {
    const lines = dfRes.stdout.trim().split('\n');
    if (lines.length >= 2) {
      const cols = lines[1].trim().split(/\s+/);
      diskTotal = Number(cols[1] || 0) * 1024;
      diskFree = Number(cols[3] || 0) * 1024;
      // APFS'te cols[2] yalnızca salt-okunur sistem anlık görüntüsünü gösterir; gerçek kullanım total - free'dir
      diskUsed = Math.max(0, diskTotal - diskFree);
    }
  }

  const swRes = await safeExec('/usr/bin/sw_vers', ['-productVersion'], 3000);
  const osVersion = swRes.ok ? `macOS ${swRes.stdout.trim()}` : `macOS ${os.release()}`;

  // Restricted environments may deny the boot-time query while other metrics work.
  let uptimeSec = null;
  try {
    uptimeSec = Math.round(os.uptime());
  } catch (error) {
    if (!['EPERM', 'EACCES'].includes(error.info?.code ?? error.code)) throw error;
  }
  const cpus = os.cpus() || [];
  const loadAvg = os.loadavg()[0] || 0;
  const cpuPercent = Math.min(100, Math.round((loadAvg / Math.max(1, cpus.length)) * 100));

  return {
    platform: 'macos',
    osName: osVersion,
    arch: process.arch,
    hostname: os.hostname(),
    uptimeSec,
    cpuModel: cpus[0]?.model || 'Apple Silicon',
    cpuCores: cpus.length,
    cpuPercent,
    memTotal: totalMem,
    memUsed: usedMem,
    memFree: Math.max(0, totalMem - usedMem),
    memPercent: Math.round((usedMem / Math.max(1, totalMem)) * 100),
    diskTotal,
    diskUsed,
    diskFree,
    diskPercent: diskTotal > 0 ? Math.round((diskUsed / diskTotal) * 100) : 0,
  };
}

/** macOS Güvenlik Kalkanları (SIP, Gatekeeper, FileVault, Firewall). */
export async function getSecurityShields() {
  const [sip, spctl, fv, fw] = await Promise.all([
    safeExec('/usr/bin/csrutil', ['status'], 4000),
    safeExec('/usr/sbin/spctl', ['--status'], 4000),
    safeExec('/usr/bin/fdesetup', ['status'], 4000),
    safeExec('/usr/libexec/ApplicationFirewall/socketfilterfw', ['--getglobalstate'], 4000),
  ]);

  return [
    {
      id: 'sip',
      name: 'System Integrity Protection (SIP)',
      enabled: sip.stdout.toLowerCase().includes('enabled'),
      detail: sip.stdout.trim() || 'Durum okunamadı',
    },
    {
      id: 'gatekeeper',
      name: 'Gatekeeper Uygulama Koruması',
      enabled: spctl.stdout.toLowerCase().includes('assessments enabled'),
      detail: spctl.stdout.trim() || 'Durum okunamadı',
    },
    {
      id: 'filevault',
      name: 'FileVault Disk Şifreleme',
      enabled: fv.stdout.toLowerCase().includes('filevault is on'),
      detail: fv.stdout.trim() || 'Durum okunamadı',
    },
    {
      id: 'firewall',
      name: 'macOS Güvenlik Duvarı',
      enabled: fw.stdout.toLowerCase().includes('enabled'),
      detail: fw.stdout.trim() || 'Durum okunamadı',
    },
  ];
}

/** Dosyayı güvenli şekilde macOS Çöp Kutusu'na taşır (NSFileManager -> Finder -> ~/.Trash -> /Applications Yönetici Onayı). */
export async function moveToTrash(targetPath, opts = {}) {
  const abs = path.resolve(targetPath);

  // /Applications/*.app kaldırılıyorsa önce çalışan uygulamayı nazikçe kapat
  if (abs.startsWith('/Applications/') && abs.endsWith('.app')) {
    const appName = path.basename(abs, '.app');
    await safeExec('/usr/bin/osascript', ['-e', 'on run argv', '-e', 'tell application (item 1 of argv) to quit', '-e', 'end run', appName], 4000);
  }

  // 1. Apple yerel NSFileManager.trashItemAtURL (Finder TCC gerektirmez)
  const jxaRes = await safeExec(
    '/usr/bin/osascript',
    [
      '-l', 'JavaScript', '-e',
      'ObjC.import("Foundation"); function run(argv) { var u = $.NSURL.fileURLWithPath(argv[0]); var ok = $.NSFileManager.defaultManager.trashItemAtURLResultingItemURLError(u, null, null); return ok ? "OK" : "FAIL"; }',
      abs,
    ],
    8000
  );
  if (jxaRes.ok && jxaRes.stdout.trim() === 'OK' && !fs.existsSync(abs)) {
    return { ok: true, method: 'nsfilemanager-trash' };
  }

  // 2. Finder AppleScript (POSIX file -> alias zorlaması Finder bloğu dışında yapılır)
  const res = await safeExec(
    '/usr/bin/osascript',
    [
      '-e', 'on run argv',
      '-e', 'set targetAlias to (POSIX file (item 1 of argv)) as alias',
      '-e', 'tell application "Finder" to delete targetAlias',
      '-e', 'end run',
      abs,
    ],
    10000
  );
  if (res.ok && !fs.existsSync(abs)) return { ok: true, method: 'finder-trash' };

  // 3. Doğrudan ~/.Trash taşıma yedeği (EXDEV / harici disk uyumlu atomik taşıma)
  const trashDir = path.join(os.homedir(), '.Trash');
  const base = path.basename(abs);
  const dest = path.join(trashDir, base);
  try {
    const moved = await safeMovePath(abs, dest, { uniqueOnConflict: true });
    if (moved.ok && !fs.existsSync(abs)) return { ok: true, method: moved.method === 'cross-device-verified' ? 'local-trash-crossdev' : 'local-trash' };
  } catch (err) {
    // 4. App Store / root sahipli /Applications/*.app için yerel macOS Touch ID / Yönetici Parolası onayı
    if (opts.allowAdminPrompt && abs.startsWith('/Applications/') && abs.endsWith('.app')) {
      const adminRes = await safeExec(
        '/usr/bin/osascript',
        [
          '-e', 'on run argv',
          '-e', 'set srcPath to item 1 of argv',
          '-e', 'set dstPath to item 2 of argv',
          // F-04: Çöp Kutusu seçildiyse taşıma başarısız olsa bile ASLA kalıcı silme (rm -rf) yapılmaz
          '-e', 'do shell script "/bin/mv -f " & quoted form of srcPath & " " & quoted form of dstPath with administrator privileges',
          '-e', 'end run',
          abs,
          dest,
        ],
        45000
      );
      if (adminRes.ok && !fs.existsSync(abs)) {
        return { ok: true, method: 'admin-uninstall' };
      }
      const msg = adminRes.stderr?.includes('-128')
        ? 'Yönetici onayı iptal edildi.'
        : (adminRes.stderr || err.message);
      writeLog('WARN', 'Uygulama yönetici onayıyla da kaldırılamadı', { path: abs, error: msg });
      return { ok: false, error: msg };
    }
    writeLog('WARN', 'Çöp kutusuna taşınamadı', { path: abs, error: err.message });
    return { ok: false, error: err.message };
  }
  return { ok: false, error: 'Öğe taşınamadı.' };
}

/** Çöp Kutusu boşaltma (Finder üzerinden). */
export async function emptyTrash() {
  const res = await safeExec('/usr/bin/osascript', ['-e', 'tell application "Finder" to empty trash'], 20000);
  if (res.ok) return { ok: true, message: 'Çöp Kutusu boşaltıldı.' };
  return { ok: false, error: res.stderr || 'Çöp Kutusu boşaltılamadı (Finder izni gerekebilir).' };
}

/** ~/.Trash TCC (Tam Disk Erişimi) engeline takılırsa Finder üzerinden yedek listeleme yapar. */
export async function listTrashFallback() {
  const script = [
    'tell application "Finder"',
    '  set outLines to {}',
    '  set idx to 0',
    '  repeat with itm in (items of trash)',
    '    set idx to idx + 1',
    '    if idx > 80 then exit repeat',
    '    try',
    '      set n to name of itm as text',
    '      set s to 0',
    '      try',
    '        set s to size of itm',
    '        if s is missing value then set s to 0',
    '      end try',
    '      set p to POSIX path of (itm as alias)',
    '      set end of outLines to (n & "\t" & (s as text) & "\t" & p)',
    '    end try',
    '  end repeat',
    '  set AppleScript\'s text item delimiters to linefeed',
    '  return outLines as text',
    'end tell',
  ].join('\n');
  const res = await safeExec('/usr/bin/osascript', ['-e', script], 12000);
  if (!res.ok) return { ok: false, items: [], totalBytes: 0, fileCount: 0 };
  const lines = res.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const items = [];
  let totalBytes = 0;
  for (const line of lines) {
    const [name, sizeStr, fullPath] = line.split('\t');
    if (!name) continue;
    const bytes = Math.max(0, Number(sizeStr) || 0);
    totalBytes += bytes;
    items.push({ name, path: fullPath || path.join(os.homedir(), '.Trash', name), bytes, isDir: false });
  }
  return { ok: true, items, totalBytes, fileCount: items.length };
}

/** macOS Sistem Ayarları > Gizlilik ve Güvenlik > Tam Disk Erişimi penceresini açar. */
export async function openFullDiskAccessSettings() {
  const res = await safeExec('/usr/bin/open', ['x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles'], 5000);
  return { ok: res.ok, message: res.ok ? 'Tam Disk Erişimi ayar penceresi açıldı.' : res.stderr };
}

/** Dosya veya klasörü Finder'da gösterir. */
export async function revealInFileManager(targetPath, opts = {}) {
  const raw = typeof targetPath === 'string' ? targetPath.trim() : '';
  if (!raw) {
    return {
      ok: false,
      missing: true,
      path: '',
      error: 'Dosya veya klasör bu konumda bulunamadı (silinmiş veya taşınmış olabilir).',
    };
  }
  const abs = path.resolve(raw);
  if (!fs.existsSync(abs)) {
    return {
      ok: false,
      missing: true,
      path: abs,
      error: 'Dosya veya klasör bu konumda bulunamadı (silinmiş veya taşınmış olabilir).',
    };
  }
  const execFn = typeof opts?.execFn === 'function' ? opts.execFn : safeExec;
  const res = await execFn('/usr/bin/open', ['-R', abs], 5000);
  return {
    ok: Boolean(res?.ok),
    missing: false,
    path: abs,
    error: res?.ok ? null : (res?.stderr || res?.error || 'Finder açılamadı.'),
  };
}

/** macOS başlangıç ajanları (~/Library/LaunchAgents). */
export async function listStartupItems() {
  const dir = path.join(os.homedir(), 'Library', 'LaunchAgents');
  const items = [];
  try {
    const entries = await fsp.readdir(dir);
    for (const name of entries) {
      if (!name.endsWith('.plist') && !name.endsWith('.plist.disabled')) continue;
      const fullPath = path.join(dir, name);
      const enabled = name.endsWith('.plist');
      items.push({
        id: fullPath,
        name: name.replace(/\.plist(\.disabled)?$/, ''),
        path: fullPath,
        enabled,
        scope: 'Kullanıcı Başlangıç Ajanı',
      });
    }
  } catch {
    // Klasör yoksa boş döner
  }
  return items;
}

/** Başlangıç ajanını silmeden etkinleştirir veya devre dışı bırakır. */
export async function toggleStartupItem(itemPath, enable) {
  const abs = path.resolve(itemPath);
  const allowedDir = path.join(os.homedir(), 'Library', 'LaunchAgents') + path.sep;
  if (!abs.startsWith(allowedDir)) {
    return { ok: false, error: 'Yalnızca kullanıcı LaunchAgents öğeleri değiştirilebilir.' };
  }
  if (!fs.existsSync(abs)) return { ok: false, error: 'Başlangıç öğesi bulunamadı.' };

  const uid = typeof process.getuid === 'function' ? process.getuid() : null;
  if (enable && abs.endsWith('.plist.disabled')) {
    const nextPath = abs.slice(0, -'.disabled'.length);
    await fsp.rename(abs, nextPath);
    if (uid !== null) await safeExec('/bin/launchctl', ['bootstrap', `gui/${uid}`, nextPath], 5000);
    return { ok: true, path: nextPath, enabled: true };
  }
  if (!enable && abs.endsWith('.plist')) {
    if (uid !== null) await safeExec('/bin/launchctl', ['bootout', `gui/${uid}`, abs], 5000);
    const nextPath = `${abs}.disabled`;
    await fsp.rename(abs, nextPath);
    return { ok: true, path: nextPath, enabled: false };
  }
  return { ok: true, path: abs, enabled: enable };
}

/** macOS Sistem Bakım görevleri (OnyX ilhamlı güvenli bakım). */
export async function runMaintenanceTask(taskId) {
  switch (taskId) {
    case 'dns': {
      const r = await safeExec('/usr/bin/dscacheutil', ['-flushcache'], 8000);
      return { ok: r.ok, message: r.ok ? 'DNS önbelleği temizlendi.' : r.stderr };
    }
    case 'quicklook': {
      const r = await safeExec('/usr/bin/qlmanage', ['-r', 'cache'], 8000);
      return { ok: r.ok, message: r.ok ? 'QuickLook önizleme önbelleği sıfırlandı.' : r.stderr };
    }
    case 'lsregister': {
      const lsBin = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';
      const r = await safeExec(lsBin, ['-kill', '-r', '-domain', 'local', '-domain', 'user'], 25000);
      return { ok: r.ok, message: r.ok ? 'Birlikte Aç (LaunchServices) veritabanı yenilendi.' : r.stderr };
    }
    case 'fontcache': {
      const r = await safeExec('/usr/bin/atsutil', ['databases', '-removeUser'], 10000);
      return { ok: r.ok, message: r.ok ? 'Kullanıcı yazı tipi (Font) önbelleği temizlendi.' : r.stderr };
    }
    case 'clipboard': {
      const pbOk = await new Promise((resolve) => {
        try {
          const p = spawn('/usr/bin/pbcopy', [], { stdio: ['pipe', 'ignore', 'ignore'] });
          const timer = setTimeout(() => { try { p.kill(); } catch {} resolve(false); }, 3000);
          p.on('error', () => { clearTimeout(timer); resolve(false); });
          p.on('close', (code) => { clearTimeout(timer); resolve(code === 0); });
          p.stdin.end('');
        } catch {
          resolve(false);
        }
      });
      if (pbOk) return { ok: true, message: 'Sistem panosu temizlendi.' };
      const r = await safeExec('/usr/bin/osascript', ['-e', 'set the clipboard to ""'], 4000);
      return { ok: r.ok, message: r.ok ? 'Sistem panosu temizlendi.' : 'Pano temizlenemedi (macOS gizlilik izni gerekli).' };
    }
    case 'spotlight_status': {
      const r = await safeExec('/usr/bin/mdutil', ['-s', '/'], 5000);
      return { ok: r.ok, message: r.stdout.trim() || 'Spotlight durumu okundu.' };
    }
    default:
      return { ok: false, message: `Bilinmeyen bakım görevi: ${taskId}` };
  }
}

/** Harici diskleri (/Volumes/*) ve Bulut klasörlerini listeler. */
export async function listDrivesAndCloud() {
  const home = os.homedir();
  const drives = [];
  const clouds = [];

  try {
    const vols = await fsp.readdir('/Volumes');
    for (const v of vols) {
      const fullPath = path.join('/Volumes', v);
      try {
        const st = await fsp.lstat(fullPath);
        if (st.isSymbolicLink()) continue; // Macintosh HD root symlink'ini atla
        const df = await safeExec('/bin/df', ['-k', fullPath], 4000);
        let total = 0; let used = 0; let free = 0;
        if (df.ok) {
          const lines = df.stdout.trim().split('\n');
          if (lines.length >= 2) {
            const cols = lines[1].trim().split(/\s+/);
            total = Number(cols[1] || 0) * 1024;
            free = Number(cols[3] || 0) * 1024;
            used = Math.max(0, total - free);
          }
        }
        drives.push({ name: v, path: fullPath, total, used, free, percent: total > 0 ? Math.round((used / total) * 100) : 0 });
      } catch {
        // Erişilemeyen birim atlanır
      }
    }
  } catch {
    // /Volumes okunamadı
  }

  const cloudCandidates = [
    { name: 'iCloud Drive', path: path.join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs') },
    { name: 'Dropbox', path: path.join(home, 'Dropbox') },
    { name: 'OneDrive', path: path.join(home, 'OneDrive') },
    { name: 'Creative Cloud Files', path: path.join(home, 'Creative Cloud Files') },
  ];

  // ~/Library/CloudStorage/* altındaki Google Drive / OneDrive vb.
  const csDir = path.join(home, 'Library', 'CloudStorage');
  try {
    const csEntries = await fsp.readdir(csDir);
    for (const e of csEntries) {
      cloudCandidates.push({ name: e.replace(/-/g, ' '), path: path.join(csDir, e) });
    }
  } catch {
    // CloudStorage yoksa sorun değil
  }

  for (const c of cloudCandidates) {
    if (fs.existsSync(c.path)) {
      clouds.push(c);
    }
  }

  return { drives, clouds };
}

/** Platforma özgü tarama kök yolları (macOS). */
export function getScanTargets() {
  const home = os.homedir();
  return {
    junk: [
      { id: 'chrome_cache', name: 'Google Chrome Önbelleği', path: path.join(home, 'Library', 'Caches', 'Google', 'Chrome'), safe: true },
      { id: 'safari_cache', name: 'Safari Web Önbelleği', path: path.join(home, 'Library', 'Caches', 'com.apple.Safari'), safe: true },
      { id: 'npm_cache', name: 'npm Paket Önbelleği', path: path.join(home, '.npm', '_cacache'), safe: true },
      { id: 'pip_cache', name: 'Python pip Önbelleği', path: path.join(home, 'Library', 'Caches', 'pip'), safe: true },
      { id: 'brew_cache', name: 'Homebrew İndirme Önbelleği', path: path.join(home, 'Library', 'Caches', 'Homebrew'), safe: true },
    ],
    creative: [
      { id: 'adobe_media', name: 'Adobe Media Cache', path: path.join(home, 'Library', 'Application Support', 'Adobe', 'Common', 'Media Cache'), safe: true, vendor: 'adobe' },
      { id: 'adobe_cache_files', name: 'Adobe Media Cache Files', path: path.join(home, 'Library', 'Application Support', 'Adobe', 'Common', 'Media Cache Files'), safe: true, vendor: 'adobe' },
      { id: 'adobe_peaks', name: 'Adobe Ses Dalga (Peak) Dosyaları', path: path.join(home, 'Library', 'Application Support', 'Adobe', 'Common', 'Peak Files'), safe: true, vendor: 'adobe' },
      { id: 'adobe_team_cache', name: 'Adobe Team Projects Önbelleği', path: path.join(home, 'Library', 'Application Support', 'Adobe', 'Common', 'Team Projects Cache'), safe: true, vendor: 'adobe' },
      { id: 'adobe_analyzer_cache', name: 'Adobe Analyzer Önbelleği', path: path.join(home, 'Library', 'Application Support', 'Adobe', 'Common', 'Analyzer Cache Files'), safe: true, vendor: 'adobe' },
      { id: 'ae_disk_cache', name: 'After Effects Disk Önbelleği', path: path.join(home, 'Library', 'Caches', 'Adobe', 'After Effects'), safe: true, vendor: 'adobe' },
      { id: 'premiere_cache', name: 'Premiere Pro Önbelleği', path: path.join(home, 'Library', 'Caches', 'Adobe', 'Premiere Pro'), safe: true, vendor: 'adobe' },
      { id: 'ame_cache', name: 'Adobe Media Encoder Önbelleği', path: path.join(home, 'Library', 'Caches', 'Adobe', 'Adobe Media Encoder'), safe: true, vendor: 'adobe' },
      { id: 'photoshop_cache', name: 'Adobe Photoshop Önbelleği', path: path.join(home, 'Library', 'Caches', 'Adobe', 'Photoshop'), safe: true, vendor: 'adobe' },
      { id: 'cameraraw_cache', name: 'Adobe Camera Raw Önbelleği', path: path.join(home, 'Library', 'Caches', 'Adobe', 'CameraRaw'), safe: true, vendor: 'adobe' },
      { id: 'cameraraw2_cache', name: 'Adobe Camera Raw 2 Önbelleği', path: path.join(home, 'Library', 'Caches', 'Adobe', 'CameraRaw2'), safe: true, vendor: 'adobe' },
      { id: 'illustrator_cache', name: 'Adobe Illustrator Önbelleği', path: path.join(home, 'Library', 'Caches', 'Adobe', 'Illustrator'), safe: true, vendor: 'adobe' },
      { id: 'lightroom_cache', name: 'Adobe Lightroom Önbelleği', path: path.join(home, 'Library', 'Caches', 'Adobe', 'Lightroom'), safe: true, vendor: 'adobe' },
      { id: 'bridge_cache', name: 'Adobe Bridge Önbelleği', path: path.join(home, 'Library', 'Caches', 'Adobe', 'Bridge'), safe: true, vendor: 'adobe' },
      { id: 'capcut_cache', name: 'CapCut Önbellek & Render', path: path.join(home, 'Movies', 'CapCut', 'User Data', 'Cache'), safe: true },
      { id: 'davinci_cache', name: 'DaVinci Resolve Önbellek', path: path.join(home, 'Movies', 'CacheClip'), safe: true },
    ],
    privacy: [
      { id: 'recent_items', name: 'Son Kullanılan Belgeler', path: path.join(home, 'Library', 'Application Support', 'com.apple.sharedfilelist'), safe: false },
      { id: 'zsh_history', name: 'Terminal Geçmişi (.zsh_history)', path: path.join(home, '.zsh_history'), safe: false },
      { id: 'bash_history', name: 'Bash Geçmişi (.bash_history)', path: path.join(home, '.bash_history'), safe: false },
    ],
    trashPaths: [path.join(home, '.Trash')],
    appsDir: '/Applications',
    appSupportDirs: [
      path.join(home, 'Library', 'Application Support'),
      path.join(home, 'Library', 'Caches'),
      path.join(home, 'Library', 'Preferences'),
      path.join(home, 'Library', 'Containers'),
    ],
    extensionsDirs: [
      { name: 'Adobe CEP Eklentileri', path: path.join(home, 'Library', 'Application Support', 'Adobe', 'CEP', 'extensions') },
      { name: 'Audio VST3 Eklentileri', path: path.join(home, 'Library', 'Audio', 'Plug-Ins', 'VST3') },
      { name: 'Audio Components (AU)', path: path.join(home, 'Library', 'Audio', 'Plug-Ins', 'Components') },
      { name: 'QuickLook Eklentileri', path: path.join(home, 'Library', 'QuickLook') },
    ],
    downloadsDir: path.join(home, 'Downloads'),
  };
}
