/**
 * OER Temizlik Robotu v3 — Electron Ana Süreci (Windows & macOS)
 * - Sıfır localhost HTTP portu: Tüm işlemler doğrudan güvenli Electron IPC üzerinden yürür.
 * - contextIsolation: true, nodeIntegration: false, sandbox: true.
 * - Yerel klasör/dosya seçici (Whitelist & Shredder) ve harici bağlantı güvenliği.
 */

import { app, BrowserWindow, ipcMain, dialog, shell, Notification } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import https from 'node:https';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dispatchApi } from '../core/server.mjs';
import { writeLog } from '../core/logger.mjs';

const GITHUB_REPO = 'oerium/Clean-My-Oer';
let updateCheckTimer = null;
let isUpdating = false;
let lastNotifiedUpdateVersion = '';

function getUpdateAttemptFile() {
  return path.join(app.getPath('userData'), 'update-attempt.json');
}

function readUpdateAttempt() {
  try { return JSON.parse(fs.readFileSync(getUpdateAttemptFile(), 'utf8')); } catch { return { version: '', attempts: 0, timestamp: 0 }; }
}

function recordUpdateAttempt(version) {
  const prev = readUpdateAttempt();
  const recent = prev.version === version && (Date.now() - (prev.timestamp || 0)) < 10 * 60 * 1000;
  const next = { version, attempts: recent ? (prev.attempts || 0) + 1 : 1, timestamp: Date.now() };
  try { fs.writeFileSync(getUpdateAttemptFile(), JSON.stringify(next), 'utf8'); } catch {}
}

function shouldSkipAutoInstallLoop(version) {
  const prev = readUpdateAttempt();
  return prev.version === version && (prev.attempts || 0) >= 2 && (Date.now() - (prev.timestamp || 0)) < 10 * 60 * 1000;
}

function buildWindowsUpdaterScript({ isPortable }) {
  if (isPortable) {
    return [
      '$ErrorActionPreference = "SilentlyContinue"',
      '$waitPid = [int]$env:OER_WAIT_PID',
      '$installer = $env:OER_INSTALLER',
      '$appExe = $env:OER_APP_EXE',
      'for ($i = 0; $i -lt 50; $i++) { if (-not (Get-Process -Id $waitPid -ErrorAction SilentlyContinue)) { break }; Start-Sleep -Milliseconds 300 }',
      'Start-Sleep -Milliseconds 600',
      'for ($j = 0; $j -lt 12; $j++) { try { Copy-Item -LiteralPath $installer -Destination $appExe -Force -ErrorAction Stop; break } catch { Start-Sleep -Milliseconds 500 } }',
      'if (Test-Path -LiteralPath $appExe) { Start-Process -FilePath $appExe }',
      'Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue'
    ].join('\r\n');
  }
  return [
    '$ErrorActionPreference = "SilentlyContinue"',
    '$waitPid = [int]$env:OER_WAIT_PID',
    '$procName = $env:OER_PROC_NAME',
    '$installer = $env:OER_INSTALLER',
    '$appExe = $env:OER_APP_EXE',
    '$installDir = $env:OER_INSTALL_DIR',
    'for ($i = 0; $i -lt 50; $i++) { if (-not (Get-Process -Id $waitPid -ErrorAction SilentlyContinue)) { break }; Start-Sleep -Milliseconds 300 }',
    'Get-Process -Name $procName -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue',
    'Start-Sleep -Milliseconds 700',
    '$needsAdmin = $false',
    'try { $probe = Join-Path $installDir ".oer-write-test"; [IO.File]::WriteAllText($probe, "ok"); Remove-Item -LiteralPath $probe -Force -ErrorAction SilentlyContinue } catch { $needsAdmin = $true }',
    'if ($needsAdmin) {',
    '  Start-Process -FilePath $installer -ArgumentList "/S" -Verb RunAs -Wait',
    '} else {',
    '  $p = Start-Process -FilePath $installer -ArgumentList "/S" -Wait -PassThru',
    '  if ($null -eq $p -or $p.ExitCode -ne 0) { Start-Process -FilePath $installer -ArgumentList "/S" -Verb RunAs -Wait }',
    '}',
    'Start-Sleep -Milliseconds 800',
    'if (-not (Get-Process -Name $procName -ErrorAction SilentlyContinue)) { if (Test-Path -LiteralPath $appExe) { Start-Process -FilePath $appExe } }',
    'Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue'
  ].join('\r\n');
}

function isNewerVersion(remote, current) {
  const pa = String(remote || '').replace(/^[vV]/, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(current || '').replace(/^[vV]/, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  }
  return false;
}

function fetchHttpsFollow(url, options = {}, depth = 0) {
  return new Promise((resolve, reject) => {
    if (depth > 8) return reject(new Error('Too many redirects'));
    const headers = { 'User-Agent': `Clean-My-OER/${app.getVersion()}`, ...(options.headers || {}) };
    const req = https.request(url, { method: options.method || 'GET', headers, timeout: 25000 }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        return resolve(fetchHttpsFollow(new URL(res.headers.location, url).toString(), options, depth + 1));
      }
      resolve({ res, finalUrl: url });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('Timeout')));
    req.end();
  });
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    const s = fs.createReadStream(filePath);
    s.on('data', (d) => h.update(d));
    s.on('error', reject);
    s.on('end', () => resolve(h.digest('hex')));
  });
}

async function checkAndAutoDownloadUpdate() {
  if (process.platform !== 'win32' || isUpdating) return;
  isUpdating = true;
  try {
    // Rate-limit-free github.com/releases/latest redirect + SHA256SUMS.txt
    const { res, finalUrl } = await fetchHttpsFollow(`https://github.com/${GITHUB_REPO}/releases/latest`, { method: 'HEAD' });
    res.resume();
    const tagMatch = String(finalUrl || '').match(/\/releases\/tag\/([^/?#]+)/i);
    if (!tagMatch) { isUpdating = false; return; }
    const rawTag = decodeURIComponent(tagMatch[1]);
    const latest = rawTag.replace(/^[vV]/, '').trim();
    if (!latest || !isNewerVersion(latest, app.getVersion()) || shouldSkipAutoInstallLoop(latest)) {
      isUpdating = false;
      return;
    }

    const isPortable = Boolean(process.env.PORTABLE_EXECUTABLE_FILE);
    const assetRegex = isPortable ? /portable.*\.exe$/i : /setup.*\.exe$/i;
    let setupName = isPortable ? `Clean-My-OER-Portable-${latest}.exe` : `Clean-My-OER-Setup-${latest}.exe`;
    let expectedSha = '';
    try {
      const { res: sr } = await fetchHttpsFollow(`https://github.com/${GITHUB_REPO}/releases/download/${rawTag}/SHA256SUMS.txt`);
      let st = '';
      for await (const c of sr) st += c;
      for (const line of st.split(/\r?\n/)) {
        const m = line.trim().match(/^([a-f0-9]{64})\s+\*?(.+)$/i);
        if (m && assetRegex.test(m[2].trim())) { expectedSha = m[1]; setupName = m[2].trim(); break; }
      }
    } catch {}

    const ghName = setupName.replace(/\s+/g, '.');
    const setupUrl = `https://github.com/${GITHUB_REPO}/releases/download/${rawTag}/${encodeURIComponent(ghName)}`;
    const dir = path.join(app.getPath('userData'), 'updates');
    fs.mkdirSync(dir, { recursive: true });
    const dest = path.join(dir, ghName);
    const verified = fs.existsSync(dest) && (!expectedSha || (await sha256File(dest)).toLowerCase() === expectedSha.toLowerCase());

    if (!verified) {
      const tmp = `${dest}.part`;
      const { res: dr } = await fetchHttpsFollow(setupUrl);
      if (dr.statusCode >= 400) { dr.resume(); isUpdating = false; return; }
      await new Promise((resolve, reject) => {
        const out = fs.createWriteStream(tmp);
        dr.on('error', reject);
        out.on('error', reject);
        out.on('finish', resolve);
        dr.pipe(out);
      });
      if (expectedSha && (await sha256File(tmp)).toLowerCase() !== expectedSha.toLowerCase()) {
        try { fs.unlinkSync(tmp); } catch {}
        isUpdating = false;
        return;
      }
      if (fs.existsSync(dest)) fs.unlinkSync(dest);
      fs.renameSync(tmp, dest);
    }

    if (lastNotifiedUpdateVersion !== latest) {
      lastNotifiedUpdateVersion = latest;
      try {
        if (Notification.isSupported()) {
          new Notification({
            title: `OER Temizlik Robotu v${latest} Kuruluyor`,
            body: 'Güncelleme doğrulandı; uygulama kapatılıp yeni sürümle açılacak.'
          }).show();
        }
      } catch {}
    }

    recordUpdateAttempt(latest);

    setTimeout(() => {
      try {
        const portableTarget = process.env.PORTABLE_EXECUTABLE_FILE || '';
        const exePath = portableTarget || process.execPath;
        const installDir = path.dirname(exePath);
        const procName = path.basename(exePath, '.exe');
        const scriptPath = path.join(os.tmpdir(), `clean-my-oer-update-${Date.now()}.ps1`);
        fs.writeFileSync(scriptPath, buildWindowsUpdaterScript({ isPortable: Boolean(portableTarget) }), 'utf8');

        const child = spawn('powershell.exe', [
          '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', scriptPath
        ], {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
          env: {
            ...process.env,
            OER_WAIT_PID: String(process.pid),
            OER_PROC_NAME: procName,
            OER_INSTALLER: dest,
            OER_APP_EXE: exePath,
            OER_INSTALL_DIR: installDir
          }
        });
        child.unref();
        if (updateCheckTimer) clearInterval(updateCheckTimer);
        for (const w of BrowserWindow.getAllWindows()) {
          try { w.destroy(); } catch {}
        }
        setTimeout(() => app.exit(0), 150);
      } catch (err) {
        isUpdating = false;
        writeLog('WARN', 'Sessiz güncelleme başlatılamadı', { error: err.message });
      }
    }, 1200);
  } catch (err) {
    isUpdating = false;
    writeLog('WARN', 'Otomatik güncelleme kontrolü başarısız', { error: err.message });
  }
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

let mainWindow = null;

function createWindow() {
  const iconFile = process.platform === 'win32' ? 'AppIcon.ico' : 'icon_1024.png';
  mainWindow = new BrowserWindow({
    width: 1220,
    height: 780,
    minWidth: 920,
    minHeight: 620,
    title: 'OER Temizlik Robotu',
    icon: path.join(ROOT_DIR, 'assets', iconFile),
    backgroundColor: '#0B1117',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  mainWindow.loadFile(path.join(ROOT_DIR, 'ui', 'index.html'));

  // Harici bağlantıları uygulama içinde değil sistem tarayıcısında aç
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// IPC Köprüsü: Tek güvenli kanal üzerinden core/server.mjs dispatchApi'yi çağırır
ipcMain.handle('oer:api', async (_event, { route, payload, query }) => {
  try {
    return { ok: true, data: await dispatchApi(route, payload || {}, query || {}) };
  } catch (err) {
    writeLog('ERROR', 'IPC API hatası', { route, error: err.message });
    return { ok: false, error: err.message || 'İşlem başarısız oldu' };
  }
});

// Whitelist veya Space Lens için yerel klasör seçici
ipcMain.handle('oer:pick-directory', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory'],
  });
  if (res.canceled || res.filePaths.length === 0) return null;
  return res.filePaths[0];
});

// Shredder için yerel dosya/klasör seçici
ipcMain.handle('oer:pick-files', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile', 'openDirectory', 'multiSelections'],
  });
  if (res.canceled) return [];
  return res.filePaths;
});

ipcMain.handle('oer:open-external', async (_event, url) => {
  if (typeof url === 'string' && (url.startsWith('https://') || url.startsWith('http://'))) {
    await shell.openExternal(url);
    return true;
  }
  return false;
});

app.whenReady().then(() => {
  if (process.platform === 'win32') {
    app.setAppUserModelId('com.oer.temizlikrobotu');
  }
  writeLog('INFO', 'OER Temizlik Robotu Electron başlatıldı', { version: app.getVersion(), platform: process.platform });
  createWindow();
  setTimeout(() => { checkAndAutoDownloadUpdate(); }, 5000);
  updateCheckTimer = setInterval(() => { checkAndAutoDownloadUpdate(); }, 4 * 60 * 60 * 1000);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (updateCheckTimer) clearInterval(updateCheckTimer);
  if (process.platform !== 'darwin') app.quit();
});
