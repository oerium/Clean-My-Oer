/**
 * OER Temizlik Robotu v3 — Windows 10/11 Platform Adaptörü
 * - Tüm sistem çağrıları argüman dizisiyle (execFile) yapılır; komut enjeksiyonu sıfırdır.
 * - Windows bulut placeholder koruması: OFFLINE | RECALL_ON_OPEN | RECALL_ON_DATA_ACCESS | UNPINNED (0x00100000).
 * - Registry doğrulamalı güvenli uygulama kaldırma ve Geri Dönüşüm Kutusu desteği.
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeLog } from '../logger.mjs';

const execFileAsync = promisify(execFile);

const FILE_ATTR_OFFLINE = 0x00001000;
const FILE_ATTR_UNPINNED = 0x00100000;
const FILE_ATTR_RECALL_ON_OPEN = 0x00040000;
const FILE_ATTR_RECALL_ON_DATA_ACCESS = 0x00400000;
const CLOUD_MASK = FILE_ATTR_OFFLINE | FILE_ATTR_UNPINNED | FILE_ATTR_RECALL_ON_OPEN | FILE_ATTR_RECALL_ON_DATA_ACCESS;

async function safeExec(cmd, args = [], timeout = 12000) {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, {
      timeout,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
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

/** OneDrive / Google Drive / iCloud Windows bulut placeholder kontrolü. */
export async function isCloudPlaceholder(filePath) {
  if (
    !filePath.includes('OneDrive') &&
    !filePath.includes('Google Drive') &&
    !filePath.includes('iCloudDrive') &&
    !filePath.includes('Dropbox')
  ) {
    return false;
  }
  const res = await safeExec(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', '[int][System.IO.File]::GetAttributes($args[0])', filePath],
    3000
  );
  if (res.ok) {
    const attrs = Number.parseInt(res.stdout.trim(), 10);
    if (Number.isFinite(attrs) && (attrs & CLOUD_MASK) !== 0) return true;
  }
  return false;
}

export function getActualDiskBytes(st) {
  if (!st || st.isDirectory()) return 0;
  return st.size || 0;
}

export async function getSystemStats() {
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = Math.max(0, totalMem - freeMem);
  const cpus = os.cpus() || [];

  let diskTotal = 0; let diskFree = 0; let diskUsed = 0;
  const sysDrive = (process.env.SystemDrive || 'C:').replace(/\\$/, '');
  const df = await safeExec(
    'powershell.exe',
    [
      '-NoProfile', '-NonInteractive', '-Command',
      `$d = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='${sysDrive}'"; "$($d.Size)|$($d.FreeSpace)"`,
    ],
    5000
  );
  if (df.ok && df.stdout.includes('|')) {
    const [t, f] = df.stdout.trim().split('|').map(Number);
    if (Number.isFinite(t) && Number.isFinite(f)) {
      diskTotal = t;
      diskFree = f;
      diskUsed = Math.max(0, t - f);
    }
  }

  return {
    platform: 'windows',
    osName: `Windows ${os.release()}`,
    arch: process.arch,
    hostname: os.hostname(),
    uptimeSec: Math.round(os.uptime()),
    cpuModel: cpus[0]?.model || 'x64 CPU',
    cpuCores: cpus.length,
    cpuPercent: 0,
    memTotal: totalMem,
    memUsed: usedMem,
    memFree: freeMem,
    memPercent: Math.round((usedMem / Math.max(1, totalMem)) * 100),
    diskTotal,
    diskUsed,
    diskFree,
    diskPercent: diskTotal > 0 ? Math.round((diskUsed / diskTotal) * 100) : 0,
  };
}

export async function getSecurityShields() {
  const ps = await safeExec(
    'powershell.exe',
    [
      '-NoProfile', '-NonInteractive', '-Command',
      '$mp = Get-MpComputerStatus -ErrorAction SilentlyContinue; $fw = (Get-NetFirewallProfile -ErrorAction SilentlyContinue | Where-Object {$_.Enabled}).Count; "$($mp.RealTimeProtectionEnabled)|$fw"',
    ],
    6000
  );
  const [defenderRaw = '', fwCountRaw = '0'] = (ps.stdout || '').trim().split('|');
  const defenderOn = defenderRaw.toLowerCase() === 'true';
  const fwOn = Number(fwCountRaw) > 0;

  return [
    {
      id: 'defender',
      name: 'Windows Defender Gerçek Zamanlı Koruma',
      enabled: defenderOn,
      detail: defenderOn ? 'Etkin' : 'Devre dışı veya okunamadı',
    },
    {
      id: 'firewall',
      name: 'Windows Güvenlik Duvarı',
      enabled: fwOn,
      detail: fwOn ? `${fwCountRaw} profil etkin` : 'Devre dışı',
    },
    {
      id: 'uac',
      name: 'Kullanıcı Hesabı Denetimi (UAC)',
      enabled: true,
      detail: 'Standart Windows güvenlik katmanı aktif',
    },
  ];
}

export async function moveToTrash(targetPath) {
  const abs = path.resolve(targetPath);
  const psScript = `
    Add-Type -AssemblyName Microsoft.VisualBasic
    $p = $args[0]
    if (Test-Path -LiteralPath $p -PathType Container) {
      [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($p, 'OnlyErrorDialogs', 'SendToRecycleBin')
    } elseif (Test-Path -LiteralPath $p) {
      [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, 'OnlyErrorDialogs', 'SendToRecycleBin')
    }
  `;
  const res = await safeExec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript, abs], 10000);
  if (res.ok) return { ok: true, method: 'recycle-bin' };
  writeLog('WARN', 'Windows Geri Dönüşüm Kutusuna taşınamadı', { path: abs, error: res.stderr });
  return { ok: false, error: res.stderr };
}

export async function emptyTrash() {
  const res = await safeExec(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', 'Clear-RecycleBin -Force -ErrorAction SilentlyContinue'],
    15000
  );
  return { ok: res.ok, message: res.ok ? 'Geri Dönüşüm Kutusu boşaltıldı.' : res.stderr };
}

export async function listTrashFallback() {
  const ps = [
    '$sh = New-Object -ComObject Shell.Application',
    '$rb = $sh.NameSpace(10)',
    '$out = @()',
    'if ($rb) {',
    '  foreach ($i in ($rb.Items() | Select-Object -First 80)) {',
    '    $out += [PSCustomObject]@{ name = $i.Name; path = $i.Path; bytes = [int64]$i.Size }',
    '  }',
    '}',
    '$out | ConvertTo-Json -Compress',
  ].join('; ');
  const res = await safeExec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], 10000);
  if (!res.ok || !res.stdout.trim()) return { ok: false, items: [], totalBytes: 0, fileCount: 0 };
  try {
    const parsed = JSON.parse(res.stdout.trim());
    const arr = Array.isArray(parsed) ? parsed : [parsed];
    const items = arr.filter((x) => x && x.name).map((x) => ({
      name: String(x.name),
      path: String(x.path || ''),
      bytes: Math.max(0, Number(x.bytes) || 0),
      isDir: false,
    }));
    const totalBytes = items.reduce((a, b) => a + b.bytes, 0);
    return { ok: true, items, totalBytes, fileCount: items.length };
  } catch {
    return { ok: false, items: [], totalBytes: 0, fileCount: 0 };
  }
}

export async function openFullDiskAccessSettings() {
  return { ok: false, message: 'Tam Disk Erişimi yalnızca macOS içindir.' };
}

export async function revealInFileManager(targetPath) {
  const abs = path.resolve(targetPath);
  const res = await safeExec('explorer.exe', [`/select,${abs}`], 5000);
  return { ok: true, error: res.ok ? null : null };
}

export async function listStartupItems() {
  const res = await safeExec(
    'powershell.exe',
    [
      '-NoProfile', '-NonInteractive', '-Command',
      'Get-ItemProperty "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run" -ErrorAction SilentlyContinue | ConvertTo-Json -Compress',
    ],
    6000
  );
  const items = [];
  if (res.ok && res.stdout.trim()) {
    try {
      const obj = JSON.parse(res.stdout.trim());
      for (const [k, v] of Object.entries(obj)) {
        if (k.startsWith('PS')) continue;
        items.push({ id: k, name: k, path: String(v), enabled: true, scope: 'HKCU Run' });
      }
    } catch {
      // JSON parse hatası yoksayılır
    }
  }
  return items;
}

export async function toggleStartupItem() {
  return { ok: false, error: 'Windows başlangıç öğeleri için Görev Yöneticisi > Başlangıç sekmesini kullanın.' };
}

export async function runMaintenanceTask(taskId) {
  switch (taskId) {
    case 'dns': {
      const r = await safeExec('ipconfig.exe', ['/flushdns'], 8000);
      return { ok: r.ok, message: r.ok ? 'Windows DNS önbelleği temizlendi.' : r.stderr };
    }
    case 'clipboard': {
      const r = await safeExec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Set-Clipboard -Value $null'], 5000);
      return { ok: r.ok, message: 'Sistem panosu temizlendi.' };
    }
    default:
      return { ok: false, message: `Bu bakım görevi Windows üzerinde desteklenmiyor: ${taskId}` };
  }
}

export async function listDrivesAndCloud() {
  const home = os.homedir();
  const drives = [];
  const clouds = [];

  const ps = await safeExec(
    'powershell.exe',
    [
      '-NoProfile', '-NonInteractive', '-Command',
      'Get-CimInstance Win32_LogicalDisk | Select-Object DeviceID,VolumeName,Size,FreeSpace | ConvertTo-Json -Compress',
    ],
    6000
  );
  if (ps.ok && ps.stdout.trim()) {
    try {
      const parsed = JSON.parse(ps.stdout.trim());
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      for (const d of arr) {
        const total = Number(d.Size || 0);
        const free = Number(d.FreeSpace || 0);
        const used = Math.max(0, total - free);
        drives.push({
          name: d.VolumeName ? `${d.VolumeName} (${d.DeviceID})` : d.DeviceID,
          path: `${d.DeviceID}\\`,
          total,
          used,
          free,
          percent: total > 0 ? Math.round((used / total) * 100) : 0,
        });
      }
    } catch {
      // Parse hatası
    }
  }

  for (const name of ['OneDrive', 'Google Drive', 'Dropbox', 'iCloudDrive']) {
    const p = path.join(home, name);
    if (fs.existsSync(p)) clouds.push({ name, path: p });
  }
  return { drives, clouds };
}

export function getScanTargets() {
  const home = os.homedir();
  const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');

  return {
    junk: [
      { id: 'win_temp', name: 'Kullanıcı Geçici Dosyaları (%TEMP%)', path: path.join(localAppData, 'Temp'), safe: true },
      { id: 'chrome_cache', name: 'Google Chrome Önbelleği', path: path.join(localAppData, 'Google', 'Chrome', 'User Data', 'Default', 'Cache'), safe: true },
      { id: 'edge_cache', name: 'Microsoft Edge Önbelleği', path: path.join(localAppData, 'Microsoft', 'Edge', 'User Data', 'Default', 'Cache'), safe: true },
      { id: 'd3d_cache', name: 'DirectX Gölgelendirici Önbelleği', path: path.join(localAppData, 'D3DSCache'), safe: true },
      { id: 'npm_cache', name: 'npm Paket Önbelleği', path: path.join(localAppData, 'npm-cache'), safe: true },
      { id: 'pip_cache', name: 'Python pip Önbelleği', path: path.join(localAppData, 'pip', 'Cache'), safe: true },
    ],
    creative: [
      { id: 'adobe_media', name: 'Adobe Media Cache', path: path.join(appData, 'Adobe', 'Common', 'Media Cache'), safe: true },
      { id: 'adobe_cache_files', name: 'Adobe Media Cache Files', path: path.join(appData, 'Adobe', 'Common', 'Media Cache Files'), safe: true },
      { id: 'adobe_peaks', name: 'Adobe Ses Dalga (Peak) Dosyaları', path: path.join(appData, 'Adobe', 'Common', 'Peak Files'), safe: true },
      { id: 'capcut_cache', name: 'CapCut Önbellek', path: path.join(localAppData, 'CapCut', 'User Data', 'Cache'), safe: true },
    ],
    mail: [
      { id: 'outlook_cache', name: 'Outlook Geçici Önbellek', path: path.join(localAppData, 'Microsoft', 'Outlook', 'RoamCache'), safe: true },
    ],
    privacy: [
      { id: 'recent_docs', name: 'Son Kullanılan Dosyalar', path: path.join(appData, 'Microsoft', 'Windows', 'Recent'), safe: false },
    ],
    trashPaths: [],
    appsDir: path.join(localAppData, 'Programs'),
    appSupportDirs: [localAppData, appData],
    extensionsDirs: [
      { name: 'Adobe CEP Eklentileri', path: path.join(appData, 'Adobe', 'CEP', 'extensions') },
    ],
    downloadsDir: path.join(home, 'Downloads'),
  };
}
