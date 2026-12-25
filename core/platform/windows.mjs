/**
 * Clean My OER — Windows 10/11 Platform Adaptörü
 * - Tüm sistem çağrıları argüman dizisiyle (execFile) ve ortam değişkenleriyle ($env:OER_*) yapılır;
 *   komut enjeksiyonu ve PowerShell argüman bağlama hatası sıfırdır.
 * - Windows bulut placeholder koruması: OFFLINE | RECALL_ON_OPEN | RECALL_ON_DATA_ACCESS | UNPINNED (0x00100000).
 * - Gerçek HKCU Başlangıç Öğesi Duraklat / Etkinleştir, Geri Dönüşüm Kutusu ve 6/6 Sistem Bakım görevi.
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { writeLog } from '../logger.mjs';

const execFileAsync = promisify(execFile);

const FILE_ATTR_OFFLINE = 0x00001000;
const FILE_ATTR_UNPINNED = 0x00100000;
const FILE_ATTR_RECALL_ON_OPEN = 0x00040000;
const FILE_ATTR_RECALL_ON_DATA_ACCESS = 0x00400000;
const CLOUD_MASK = FILE_ATTR_OFFLINE | FILE_ATTR_UNPINNED | FILE_ATTR_RECALL_ON_OPEN | FILE_ATTR_RECALL_ON_DATA_ACCESS;

const RUN_REG_KEY = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const DISABLED_RUN_REG_KEY = 'HKCU:\\Software\\OER\\TemizlikRobotu\\DisabledRun';

async function safeExec(cmd, args = [], timeout = 12000, extraEnv = null) {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, {
      timeout,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
      env: extraEnv ? { ...process.env, ...extraEnv } : process.env,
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

/** Kullanıcının bulut senkron kökleri (klasör adı ne olursa olsun; ortam değişkenleri + bilinen adlar). */
function getCloudSyncRoots() {
  const home = os.homedir();
  const roots = [
    process.env.OneDrive, process.env.OneDriveConsumer, process.env.OneDriveCommercial,
    path.join(home, 'OneDrive'), path.join(home, 'Google Drive'), path.join(home, 'My Drive'),
    path.join(home, 'iCloudDrive'), path.join(home, 'iCloud Drive'), path.join(home, 'Dropbox'), path.join(home, 'Box'),
  ].filter(Boolean).map((p) => path.resolve(p).toLowerCase());
  return Array.from(new Set(roots));
}

const CLOUD_NAME_MARKERS = ['onedrive', 'google drive', 'my drive', 'icloud drive', 'iclouddrive', 'dropbox', '\\box\\'];

/** Yol bir bulut senkron klasörü içinde mi? (G:\\My Drive gibi sanal sürücüler dahil) */
export function isInsideCloudSync(filePath) {
  const lower = path.resolve(filePath).toLowerCase();
  if (getCloudSyncRoots().some((r) => lower === r || lower.startsWith(r + path.sep))) return true;
  return CLOUD_NAME_MARKERS.some((m) => lower.includes(m));
}

// Klasör başına TEK PowerShell çağrısı ile tüm dosya nitelikleri toplu okunur (F-12: dosya başına süreç yok)
const attrCache = new Map(); // dir -> { at, map: Map<lowerName, attrs> }
const ATTR_TTL_MS = 60 * 1000;

async function readDirAttributes(dir) {
  const key = dir.toLowerCase();
  const hit = attrCache.get(key);
  if (hit && Date.now() - hit.at < ATTR_TTL_MS) return hit.map;
  const res = await safeExec(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command',
      '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-ChildItem -LiteralPath $env:OER_TARGET_DIR -Force -ErrorAction SilentlyContinue | ForEach-Object { "$([int64]$_.Attributes)`t$($_.Name)" }'],
    20000,
    { OER_TARGET_DIR: dir }
  );
  const map = new Map();
  if (res.ok) {
    for (const line of res.stdout.split(/\r?\n/)) {
      const tab = line.indexOf('\t');
      if (tab <= 0) continue;
      const attrs = Number.parseInt(line.slice(0, tab), 10);
      if (Number.isFinite(attrs)) map.set(line.slice(tab + 1).trim().toLowerCase(), attrs);
    }
  }
  if (attrCache.size > 2000) attrCache.clear();
  attrCache.set(key, { at: Date.now(), map });
  return map;
}

/** OneDrive / Google Drive / iCloud / Dropbox Windows bulut yer tutucusu kontrolü (klasör adından bağımsız, nitelik bitleriyle). */
export async function isCloudPlaceholder(filePath, opts = null) {
  const abs = path.resolve(filePath);
  const forceAttrCheck = Boolean(opts && typeof opts === 'object' && opts.forceAttrCheck);
  if (!forceAttrCheck && !isInsideCloudSync(abs)) return false;
  const map = await readDirAttributes(path.dirname(abs));
  const attrs = map.get(path.basename(abs).toLowerCase());
  if (attrs === undefined) return false;
  return (attrs & CLOUD_MASK) !== 0;
}

export function getActualDiskBytes(st) {
  if (!st || st.isDirectory()) return 0;
  return st.size || 0;
}

/** os.cpus() iki örnek arasındaki fark ile gerçek CPU kullanım yüzdesi (F-19: sabit %0 yerine). */
async function sampleCpuPercent(ms = 300) {
  const snap = () => (os.cpus() || []).reduce((acc, c) => {
    const t = c.times;
    acc.idle += t.idle;
    acc.total += t.user + t.nice + t.sys + t.idle + t.irq;
    return acc;
  }, { idle: 0, total: 0 });
  const a = snap();
  await new Promise((r) => setTimeout(r, ms));
  const b = snap();
  const total = b.total - a.total;
  if (total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((1 - (b.idle - a.idle) / total) * 100)));
}

export async function getSystemStats() {
  const cpuPercentPromise = sampleCpuPercent();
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
      '$d = Get-CimInstance Win32_LogicalDisk -Filter ("DeviceID=\'" + $env:OER_SYS_DRIVE + "\'"); if ($d) { "$($d.Size)|$($d.FreeSpace)" }',
    ],
    6000,
    { OER_SYS_DRIVE: sysDrive }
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
    cpuPercent: await cpuPercentPromise,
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
      '$mp = Get-MpComputerStatus -ErrorAction SilentlyContinue; $fw = @(Get-NetFirewallProfile -ErrorAction SilentlyContinue | Where-Object {$_.Enabled}).Count; "$($mp.RealTimeProtectionEnabled)|$fw"',
    ],
    6000
  );
  const [defenderRaw = '', fwCountRaw = '0'] = (ps.stdout || '').trim().split('|');
  // F-19: UAC durumu kayıt defterinden okunur (sabit "açık" değil)
  const uacQuery = await safeExec('reg.exe', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System', '/v', 'EnableLUA'], 4000);
  const uacMatch = /EnableLUA\s+REG_DWORD\s+0x([0-9a-f]+)/i.exec(uacQuery.stdout || '');
  const uacOn = uacMatch ? Number.parseInt(uacMatch[1], 16) !== 0 : uacQuery.ok;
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
      enabled: uacOn,
      detail: uacOn ? 'Standart Windows güvenlik katmanı aktif' : 'UAC kapalı: yönetici işlemleri onaysız çalışabilir',
    },
  ];
}

/** Dosya/klasörü Windows Geri Dönüşüm Kutusuna taşır ($env:OER_TARGET_PATH ile %100 güvenli). */
export async function moveToTrash(targetPath, opts = {}) {
  const abs = path.resolve(targetPath);
  const lowerAbs = abs.toLowerCase();
  const isAppDir =
    lowerAbs.includes('\\program files\\') ||
    lowerAbs.includes('\\program files (x86)\\') ||
    lowerAbs.includes('\\appdata\\local\\programs\\');

  if (opts.allowAdminPrompt && isAppDir) {
    const stopPs = [
      '$p = $env:OER_TARGET_PATH',
      'if ($p) {',
      '  Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($p, [System.StringComparison]::OrdinalIgnoreCase) } | Stop-Process -Force -ErrorAction SilentlyContinue',
      '}',
    ].join('\n');
    await safeExec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', stopPs], 6000, { OER_TARGET_PATH: abs });
  }

  const psScript = [
    'Add-Type -AssemblyName Microsoft.VisualBasic',
    '$p = $env:OER_TARGET_PATH',
    'if (-not $p) { exit 2 }',
    'if (Test-Path -LiteralPath $p -PathType Container) {',
    "  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($p, 'OnlyErrorDialogs', 'SendToRecycleBin')",
    '} elseif (Test-Path -LiteralPath $p) {',
    "  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, 'OnlyErrorDialogs', 'SendToRecycleBin')",
    '} else { exit 3 }',
  ].join('\n');

  const res = await safeExec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], 15000, { OER_TARGET_PATH: abs });
  if (res.ok && !fs.existsSync(abs)) return { ok: true, method: 'recycle-bin' };

  if (opts.allowAdminPrompt && isAppDir) {
    // F-08: Tahmin edilemeyen özel klasör + rastgele ad; yol Base64 ile taşınır (Unicode ‘ ’ tırnak riski yok)
    const privDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'oer-uac-'));
    const tmpScript = path.join(privDir, `${crypto.randomBytes(16).toString('hex')}.ps1`);
    const b64Path = Buffer.from(abs, 'utf8').toString('base64');
    const elevatedBody = [
      'Add-Type -AssemblyName Microsoft.VisualBasic',
      `$p = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64Path}'))`,
      'Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($p, [System.StringComparison]::OrdinalIgnoreCase) } | Stop-Process -Force -ErrorAction SilentlyContinue',
      'if (Test-Path -LiteralPath $p -PathType Container) {',
      "  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($p, 'OnlyErrorDialogs', 'SendToRecycleBin')",
      '} elseif (Test-Path -LiteralPath $p) {',
      "  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, 'OnlyErrorDialogs', 'SendToRecycleBin')",
      '}',
    ].join('\r\n');
    try {
      await fsp.writeFile(tmpScript, elevatedBody, 'utf8');
      const uacRes = await safeExec(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', 'Start-Process powershell.exe -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList @("-NoProfile","-NonInteractive","-ExecutionPolicy","Bypass","-File",$env:OER_UAC_SCRIPT)'],
        45000,
        { OER_UAC_SCRIPT: tmpScript }
      );
      if (uacRes.ok && !fs.existsSync(abs)) return { ok: true, method: 'uac-recycle-bin' };
      const msg = /canceled|cancelled|iptal/i.test(uacRes.stderr)
        ? 'Yönetici (UAC) onayı iptal edildi.'
        : (uacRes.stderr || res.stderr || 'Uygulama kaldırılamadı (yönetici izni gerekli).');
      writeLog('WARN', 'Windows UAC uygulama kaldırma başarısız', { path: abs, error: msg });
      return { ok: false, error: msg };
    } finally {
      await fsp.rm(privDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  writeLog('WARN', 'Windows Geri Dönüşüm Kutusuna taşınamadı', { path: abs, error: res.stderr });
  return { ok: false, error: res.stderr || 'Geri Dönüşüm Kutusuna taşınamadı' };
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
  if (!res.ok || !res.stdout.trim()) return { ok: true, items: [], totalBytes: 0, fileCount: 0 };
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
  await execFn('explorer.exe', [`/select,${abs}`], 5000);
  return { ok: true, missing: false, path: abs, error: null };
}

/** Hem etkin (HKCU Run) hem duraklatılmış (OER DisabledRun) Windows başlangıç öğelerini listeler. */
export async function listStartupItems() {
  const ps = [
    '$out = @()',
    `$active = Get-ItemProperty -Path '${RUN_REG_KEY}' -ErrorAction SilentlyContinue`,
    'if ($active) {',
    '  foreach ($p in $active.PSObject.Properties) {',
    '    if ($p.Name -like "PS*") { continue }',
    '    $out += [PSCustomObject]@{ id = $p.Name; name = $p.Name; path = [string]$p.Value; enabled = $true; scope = "HKCU Run" }',
    '  }',
    '}',
    `$paused = Get-ItemProperty -Path '${DISABLED_RUN_REG_KEY}' -ErrorAction SilentlyContinue`,
    'if ($paused) {',
    '  foreach ($p in $paused.PSObject.Properties) {',
    '    if ($p.Name -like "PS*") { continue }',
    '    $out += [PSCustomObject]@{ id = $p.Name; name = $p.Name; path = [string]$p.Value; enabled = $false; scope = "Duraklatıldı" }',
    '  }',
    '}',
    '$out | ConvertTo-Json -Compress',
  ].join('\n');

  const res = await safeExec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], 8000);
  if (!res.ok || !res.stdout.trim()) return [];
  try {
    const parsed = JSON.parse(res.stdout.trim());
    const arr = Array.isArray(parsed) ? parsed : [parsed];
    return arr
      .filter((x) => x && x.name)
      .map((x) => ({
        id: String(x.id || x.name),
        name: String(x.name),
        path: String(x.path || ''),
        enabled: Boolean(x.enabled),
        scope: String(x.scope || 'HKCU Run'),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

/** Windows HKCU başlangıç öğesini yönetici izni gerektirmeden güvenle duraklatır veya etkinleştirir. */
export async function toggleStartupItem(targetPath, enable, itemId = null) {
  const regName = String(itemId || targetPath || '').trim();
  if (!regName) {
    return { ok: false, error: 'Başlangıç öğesi adı belirtilmedi.' };
  }

  const fromKey = enable ? DISABLED_RUN_REG_KEY : RUN_REG_KEY;
  const toKey = enable ? RUN_REG_KEY : DISABLED_RUN_REG_KEY;

  const ps = [
    '$name = $env:OER_REG_NAME',
    `$from = '${fromKey}'`,
    `$to = '${toKey}'`,
    '$props = Get-ItemProperty -Path $from -ErrorAction SilentlyContinue',
    'if (-not $props -or -not ($props.PSObject.Properties.Name -contains $name)) {',
    '  Write-Error "Başlangıç öğesi kayıt defterinde bulunamadı"',
    '  exit 2',
    '}',
    '$val = $props.$name',
    'if (-not (Test-Path -Path $to)) { New-Item -Path $to -Force | Out-Null }',
    'Set-ItemProperty -Path $to -Name $name -Value $val',
    'Remove-ItemProperty -Path $from -Name $name -ErrorAction Stop',
    'Write-Output "OK"',
  ].join('\n');

  const res = await safeExec(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', ps],
    8000,
    { OER_REG_NAME: regName }
  );

  if (res.ok) {
    writeLog('INFO', 'Windows başlangıç öğesi güncellendi', { name: regName, enabled: Boolean(enable) });
    return { ok: true, enabled: Boolean(enable) };
  }
  writeLog('WARN', 'Windows başlangıç öğesi güncellenemedi', { name: regName, error: res.stderr });
  return { ok: false, error: res.stderr || 'Başlangıç öğesi güncellenemedi.' };
}

/** Windows için 6/6 güvenli bakım görevi. */
export async function runMaintenanceTask(taskId) {
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');

  switch (taskId) {
    case 'dns': {
      const r = await safeExec('ipconfig.exe', ['/flushdns'], 8000);
      return { ok: r.ok, message: r.ok ? 'Windows DNS önbelleği temizlendi.' : r.stderr };
    }
    case 'quicklook': {
      const explorerDir = path.join(localAppData, 'Microsoft', 'Windows', 'Explorer');
      let cleaned = 0;
      if (fs.existsSync(explorerDir)) {
        try {
          const files = await fsp.readdir(explorerDir);
          for (const f of files) {
            if (/^thumbcache_.*\.db$/i.test(f)) {
              try {
                await fsp.rm(path.join(explorerDir, f), { force: true });
                cleaned++;
              } catch {
                // Kullanımda olan dosya atlanır
              }
            }
          }
        } catch {
          // Okunamadı
        }
      }
      return {
        ok: true,
        message: cleaned > 0
          ? `Windows küçük resim önbelleğinden ${cleaned} dosya temizlendi.`
          : 'Küçük resim önbelleği tarandı (aktif dosyalar Windows tarafından kullanımda).',
      };
    }
    case 'lsregister': {
      const explorerDir = path.join(localAppData, 'Microsoft', 'Windows', 'Explorer');
      let cleaned = 0;
      if (fs.existsSync(explorerDir)) {
        try {
          const files = await fsp.readdir(explorerDir);
          for (const f of files) {
            if (/^iconcache_.*\.db$/i.test(f)) {
              try {
                await fsp.rm(path.join(explorerDir, f), { force: true });
                cleaned++;
              } catch {
                // Atla
              }
            }
          }
        } catch {
          // Atla
        }
      }
      await safeExec('ie4uinit.exe', ['-show'], 5000);
      return {
        ok: true,
        message: `Windows simge ve kabuk önbelleği yenilendi (${cleaned} önbellek dosyası temizlendi).`,
      };
    }
    case 'fontcache': {
      const fontDir = path.join(localAppData, 'FontCache');
      let cleaned = 0;
      if (fs.existsSync(fontDir)) {
        try {
          const files = await fsp.readdir(fontDir);
          for (const f of files) {
            try {
              await fsp.rm(path.join(fontDir, f), { recursive: true, force: true });
              cleaned++;
            } catch {
              // Kullanımda olan font önbelleği atlanır
            }
          }
        } catch {
          // Atla
        }
      }
      return {
        ok: true,
        message: cleaned > 0
          ? `Windows yazı tipi önbelleğinden ${cleaned} öğe temizlendi.`
          : 'Yazı tipi önbelleği zaten temiz veya sistem tarafından kullanımda.',
      };
    }
    case 'clipboard': {
      const r = await safeExec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Set-Clipboard -Value $null'], 5000);
      return { ok: r.ok, message: r.ok ? 'Sistem panosu temizlendi.' : r.stderr };
    }
    case 'spotlight_status': {
      const r = await safeExec(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', '(Get-Service -Name WSearch -ErrorAction SilentlyContinue).Status'],
        5000
      );
      const status = (r.stdout || '').trim() || 'Bilinmiyor';
      return {
        ok: true,
        message: status === 'Running'
          ? 'Windows Search (Arama İndeksi) servisi aktif ve çalışıyor.'
          : `Windows Search servisi durumu: ${status}`,
      };
    }
    default:
      return { ok: false, message: `Bilinmeyen bakım görevi: ${taskId}` };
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
      { id: 'chrome_cache', name: 'Google Chrome Önbelleği', path: path.join(localAppData, 'Google', 'Chrome', 'User Data', 'Default', 'Cache', 'Cache_Data'), safe: true },
      { id: 'chrome_code_cache', name: 'Google Chrome Kod Önbelleği', path: path.join(localAppData, 'Google', 'Chrome', 'User Data', 'Default', 'Code Cache'), safe: true },
      { id: 'edge_cache', name: 'Microsoft Edge Önbelleği', path: path.join(localAppData, 'Microsoft', 'Edge', 'User Data', 'Default', 'Cache', 'Cache_Data'), safe: true },
      { id: 'edge_code_cache', name: 'Microsoft Edge Kod Önbelleği', path: path.join(localAppData, 'Microsoft', 'Edge', 'User Data', 'Default', 'Code Cache'), safe: true },
      { id: 'd3d_cache', name: 'DirectX Gölgelendirici Önbelleği', path: path.join(localAppData, 'D3DSCache'), safe: true },
      { id: 'crash_dumps', name: 'Uygulama Çökme Dökümleri (CrashDumps)', path: path.join(localAppData, 'CrashDumps'), safe: true },
      { id: 'npm_cache', name: 'npm Paket Önbelleği', path: path.join(localAppData, 'npm-cache'), safe: true },
      { id: 'pip_cache', name: 'Python pip Önbelleği', path: path.join(localAppData, 'pip', 'Cache'), safe: true },
    ],
    creative: [
      { id: 'adobe_media', name: 'Adobe Media Cache', path: path.join(appData, 'Adobe', 'Common', 'Media Cache'), safe: true, vendor: 'adobe' },
      { id: 'adobe_cache_files', name: 'Adobe Media Cache Files', path: path.join(appData, 'Adobe', 'Common', 'Media Cache Files'), safe: true, vendor: 'adobe' },
      { id: 'adobe_peaks', name: 'Adobe Ses Dalga (Peak) Dosyaları', path: path.join(appData, 'Adobe', 'Common', 'Peak Files'), safe: true, vendor: 'adobe' },
      { id: 'adobe_team_cache', name: 'Adobe Team Projects Önbelleği', path: path.join(appData, 'Adobe', 'Common', 'Team Projects Cache'), safe: true, vendor: 'adobe' },
      { id: 'adobe_analyzer_cache', name: 'Adobe Analyzer Önbelleği', path: path.join(appData, 'Adobe', 'Common', 'Analyzer Cache Files'), safe: true, vendor: 'adobe' },
      { id: 'ae_disk_cache', name: 'After Effects Disk Önbelleği', path: path.join(localAppData, 'Adobe', 'After Effects'), safe: true, vendor: 'adobe' },
      { id: 'premiere_cache', name: 'Premiere Pro Önbelleği', path: path.join(localAppData, 'Adobe', 'Premiere Pro'), safe: true, vendor: 'adobe' },
      { id: 'ame_cache', name: 'Adobe Media Encoder Önbelleği', path: path.join(localAppData, 'Adobe', 'Adobe Media Encoder'), safe: true, vendor: 'adobe' },
      { id: 'photoshop_cache', name: 'Adobe Photoshop Önbelleği', path: path.join(localAppData, 'Adobe', 'Photoshop'), safe: true, vendor: 'adobe' },
      { id: 'cameraraw_cache', name: 'Adobe Camera Raw Önbelleği', path: path.join(localAppData, 'Adobe', 'CameraRaw', 'Cache'), safe: true, vendor: 'adobe' },
      { id: 'cameraraw2_cache', name: 'Adobe Camera Raw 2 Önbelleği', path: path.join(localAppData, 'Adobe', 'CameraRaw', 'Cache2'), safe: true, vendor: 'adobe' },
      { id: 'illustrator_cache', name: 'Adobe Illustrator Önbelleği', path: path.join(localAppData, 'Adobe', 'Illustrator'), safe: true, vendor: 'adobe' },
      { id: 'lightroom_cache', name: 'Adobe Lightroom Önbelleği', path: path.join(localAppData, 'Adobe', 'Lightroom', 'Caches'), safe: true, vendor: 'adobe' },
      { id: 'capcut_cache', name: 'CapCut Önbellek', path: path.join(localAppData, 'CapCut', 'User Data', 'Cache'), safe: true },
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
