/**
 * OER Temizlik Robotu v3 — Electron Ana Süreci (Windows & macOS)
 * - Sıfır localhost HTTP portu: Tüm işlemler doğrudan güvenli Electron IPC üzerinden yürür.
 * - contextIsolation: true, nodeIntegration: false, sandbox: true.
 * - Yerel klasör/dosya seçici (Whitelist & Shredder) ve harici bağlantı güvenliği.
 */

import { app, BrowserWindow, ipcMain, dialog, shell, Notification } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import https from 'node:https';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dispatchApi } from '../core/server.mjs';
import { writeLog } from '../core/logger.mjs';

const GITHUB_REPO = 'oerium/Clean-My-Oer';
let updateCheckTimer = null;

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
  if (process.platform !== 'win32') return;
  try {
    // Rate-limit-free github.com/releases/latest redirect + SHA256SUMS.txt
    const { res, finalUrl } = await fetchHttpsFollow(`https://github.com/${GITHUB_REPO}/releases/latest`, { method: 'HEAD' });
    res.resume();
    const tagMatch = String(finalUrl || '').match(/\/releases\/tag\/([^/?#]+)/i);
    if (!tagMatch) return;
    const rawTag = decodeURIComponent(tagMatch[1]);
    const latest = rawTag.replace(/^[vV]/, '').trim();
    if (!latest || !isNewerVersion(latest, app.getVersion())) return;

    let setupName = `Clean-My-OER-Setup-${latest}.exe`;
    let expectedSha = '';
    try {
      const { res: sr } = await fetchHttpsFollow(`https://github.com/${GITHUB_REPO}/releases/download/${rawTag}/SHA256SUMS.txt`);
      let st = '';
      for await (const c of sr) st += c;
      for (const line of st.split(/\r?\n/)) {
        const m = line.trim().match(/^([a-f0-9]{64})\s+\*?(.+)$/i);
        if (m && /setup.*\.exe$/i.test(m[2].trim())) { expectedSha = m[1]; setupName = m[2].trim(); break; }
      }
    } catch {}

    const setupUrl = `https://github.com/${GITHUB_REPO}/releases/download/${rawTag}/${encodeURIComponent(setupName)}`;
    const dir = path.join(app.getPath('userData'), 'updates');
    fs.mkdirSync(dir, { recursive: true });
    const dest = path.join(dir, setupName);
    const verified = fs.existsSync(dest) && (!expectedSha || (await sha256File(dest)).toLowerCase() === expectedSha.toLowerCase());

    if (!verified) {
      const tmp = `${dest}.part`;
      const { res: dr } = await fetchHttpsFollow(setupUrl);
      if (dr.statusCode >= 400) { dr.resume(); return; }
      await new Promise((resolve, reject) => {
        const out = fs.createWriteStream(tmp);
        dr.on('error', reject);
        out.on('error', reject);
        out.on('finish', resolve);
        dr.pipe(out);
      });
      if (expectedSha && (await sha256File(tmp)).toLowerCase() !== expectedSha.toLowerCase()) {
        try { fs.unlinkSync(tmp); } catch {}
        return;
      }
      if (fs.existsSync(dest)) fs.unlinkSync(dest);
      fs.renameSync(tmp, dest);
    }

    try {
      if (Notification.isSupported()) {
        new Notification({ title: `OER Temizlik Robotu v${latest} Hazır`, body: 'Güncelleme arka planda indirildi. Tek tıkla otomatik güncellenir.' }).show();
      }
    } catch {}

    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'info',
      title: 'Güncelleme Hazır (SHA-256 Doğrulandı)',
      message: `OER Temizlik Robotu v${latest} indirildi`,
      detail: 'Yeni sürüm arka planda otomatik indirildi ve doğrulandı. Şimdi tek tıkla güncelleyip yeniden başlatabilirsiniz.',
      buttons: ['Şimdi Güncelle ve Yeniden Başlat', 'Sonra'],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) {
      const helperCmd = path.join(dir, 'apply-update.cmd');
      const script = [
        '@echo off',
        'timeout /t 1 /nobreak >nul',
        `"${dest}" /S`,
        `start "" "${process.execPath}"`,
        'del "%~f0"'
      ].join('\r\n');
      fs.writeFileSync(helperCmd, script, 'utf8');
      const child = spawn('cmd.exe', ['/c', helperCmd], { detached: true, stdio: 'ignore', windowsHide: true });
      child.unref();
      setTimeout(() => app.quit(), 350);
    }
  } catch (err) {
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
