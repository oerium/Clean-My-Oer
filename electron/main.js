/**
 * Clean My OER — Electron Ana Süreci (Windows)
 * - Sıfır localhost HTTP portu: Tüm işlemler doğrudan güvenli Electron IPC üzerinden yürür.
 * - contextIsolation: true, nodeIntegration: false, sandbox: true.
 * - Yerel klasör/dosya seçici (Whitelist & Shredder) ve harici bağlantı güvenliği.
 */

import { app, BrowserWindow, ipcMain, dialog, shell } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import https from 'node:https';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dispatchApi, getBusyState, startScheduler } from '../core/server.mjs';
import { writeLog } from '../core/logger.mjs';


import updateWorker from './update-worker.cjs';
const GITHUB_REPO = 'oerium/Clean-My-Oer';
const APP_DISPLAY_NAME = 'Clean My OER';
process.env.OER_SHELL = 'electron';

// ─── Tek güncelleme hattı (F-14): arka planda indir → SHA-256 ZORUNLU doğrula → boştayken veya kapanırken sessiz kur ───
let updateCheckTimer = null;
let idleApplyTimer = null;
let updateWorking = false;
let applyingUpdate = false;
let stagedUpdate = null; // { version, file, sha }

function getUpdateAttemptFile() {
  return path.join(app.getPath('userData'), 'update-attempt.json');
}

function readUpdateAttempt() {
  try { return JSON.parse(fs.readFileSync(getUpdateAttemptFile(), 'utf8')); } catch { return { version: '', attempts: 0, timestamp: 0 }; }
}

function recordUpdateAttempt(version) {
  const prev = readUpdateAttempt();
  const recent = prev.version === version && (Date.now() - (prev.timestamp || 0)) < 6 * 60 * 60 * 1000;
  const next = { version, attempts: recent ? (prev.attempts || 0) + 1 : 1, timestamp: Date.now() };
  try { fs.writeFileSync(getUpdateAttemptFile(), JSON.stringify(next), 'utf8'); } catch {}
}

/** Aynı sürüm 6 saat içinde 3 kez kurulamadıysa döngüye girmemek için bekle. */
function shouldSkipAutoInstallLoop(version) {
  const prev = readUpdateAttempt();
  return prev.version === version && (prev.attempts || 0) >= 3 && (Date.now() - (prev.timestamp || 0)) < 6 * 60 * 60 * 1000;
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
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return reject(new Error('Yalnızca HTTPS'));
    const headers = { 'User-Agent': `Clean-My-OER/${app.getVersion()}`, ...(options.headers || {}) };
    const req = https.request(url, { method: options.method || 'GET', headers, timeout: 30000 }, (res) => {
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

async function fetchText(url) {
  const { res } = await fetchHttpsFollow(url);
  if (res.statusCode !== 200) { res.resume(); throw new Error(`HTTP ${res.statusCode}`); }
  let text = '';
  res.setEncoding('utf8');
  for await (const c of res) { text += c; if (text.length > 256 * 1024) throw new Error('SHA256SUMS çok büyük'); }
  return text;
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

/** SHA256SUMS.txt içinden TEK eşleşen Windows paketini seçer (64 hex zorunlu). */
function pickWindowsAsset(sumsText, isPortable, version) {
  const expected = `Clean-My-OER-${isPortable ? 'Portable' : 'Setup'}-${version}.exe`;
  const found = [];
  for (const line of String(sumsText || '').split(/\r?\n/)) {
    const m = line.trim().match(/^([a-f0-9]{64})\s+\*?(.+)$/i);
    if (m && m[2].trim() === expected) found.push({ sha: m[1].toLowerCase(), name: expected });
  }
  return found.length === 1 ? found[0] : null;
}

async function checkAndStageUpdate({ interactive = false } = {}) {
  if (process.platform !== 'win32' || updateWorking || applyingUpdate) return { ok: false, message: 'Güncelleme işlemi zaten sürüyor.' };
  if (stagedUpdate) { scheduleIdleApply(); return { ok: true, staged: true, version: stagedUpdate.version }; }
  updateWorking = true;
  try {
    const { res, finalUrl } = await fetchHttpsFollow(`https://github.com/${GITHUB_REPO}/releases/latest`, { method: 'HEAD' });
    res.resume();
    const tagMatch = String(finalUrl || '').match(/\/releases\/tag\/([^/?#]+)/i);
    if (!tagMatch) return { ok: false, message: 'Sürüm bilgisi alınamadı.' };
    const rawTag = decodeURIComponent(tagMatch[1]);
    const latest = rawTag.replace(/^[vV]/, '').trim();
    if (!/^\d+\.\d+\.\d+$/.test(latest)) throw new Error('Invalid version');
    if (!latest || !isNewerVersion(latest, app.getVersion())) return { ok: true, upToDate: true };
    if (!interactive && shouldSkipAutoInstallLoop(latest)) return { ok: false, message: 'Bu sürüm daha önce kurulamadı; daha sonra yeniden denenecek.' };

    const isPortable = Boolean(process.env.PORTABLE_EXECUTABLE_FILE);
    // Fail-closed: SHA256SUMS.txt alınamazsa veya paket listede yoksa HİÇBİR ŞEY kurulmaz
    const sums = await fetchText(`https://github.com/${GITHUB_REPO}/releases/download/${rawTag}/SHA256SUMS.txt`);
    const asset = pickWindowsAsset(sums, isPortable, latest);
    if (!asset) {
      writeLog('WARN', 'Güncelleme atlandı: SHA256SUMS içinde uygun Windows paketi yok', { version: latest });
      return { ok: false, message: 'Güncelleme doğrulanamadı; güvenlik nedeniyle kurulmadı.' };
    }

    const ghName = asset.name.replace(/\s+/g, '.');
    if (!/^[\w.-]+$/.test(ghName)) return { ok: false, message: 'Geçersiz paket adı.' };
    const dir = path.join(app.getPath('userData'), 'updates');
    fs.mkdirSync(dir, { recursive: true });
    const dest = path.join(dir, ghName);
    const alreadyOk = fs.existsSync(dest) && (await sha256File(dest)) === asset.sha;
    if (!alreadyOk) {
      const tmp = `${dest}.part`;
      const { res: dr } = await fetchHttpsFollow(`https://github.com/${GITHUB_REPO}/releases/download/${rawTag}/${encodeURIComponent(ghName)}`);
      if (dr.statusCode !== 200) { dr.resume(); return { ok: false, message: `İndirme hatası (HTTP ${dr.statusCode})` }; }
      await new Promise((resolve, reject) => {
        const out = fs.createWriteStream(tmp);
        dr.on('error', reject);
        out.on('error', reject);
        out.on('finish', resolve);
        dr.pipe(out);
      });
      if ((await sha256File(tmp)) !== asset.sha) {
        try { fs.unlinkSync(tmp); } catch {}
        writeLog('ERROR', 'Güncelleme SHA-256 doğrulamasından geçemedi', { version: latest });
        return { ok: false, message: 'Güncelleme SHA-256 doğrulamasından geçemedi.' };
      }
      try { fs.unlinkSync(dest); } catch {}
      fs.renameSync(tmp, dest);
    }
    // Eski indirmeleri temizle
    for (const f of fs.readdirSync(dir)) {
      if (f !== ghName && /^Clean-My-OER-.*\.exe(\.part)?$/i.test(f)) { try { fs.rmSync(path.join(dir, f), { force: true, recursive: true }); } catch {} }
    }
    stagedUpdate = { version: latest, file: dest, sha: asset.sha };
    writeLog('INFO', 'Güncelleme indirildi ve doğrulandı', { version: latest });
    scheduleIdleApply();
    return { ok: true, staged: true, version: latest };
  } catch (err) {
    writeLog('WARN', 'Otomatik güncelleme kontrolü başarısız', { error: err.message });
    return { ok: false, message: `Güncelleme kontrolü başarısız: ${err.message}` };
  } finally {
    updateWorking = false;
  }
}

/** Uygulama kullanılmıyorken (pencere odakta değil) ve çekirdek ≥60 sn boştayken hazır güncellemeyi uygula. */
function scheduleIdleApply() {
  if (idleApplyTimer) return;
  idleApplyTimer = setInterval(() => {
    if (!stagedUpdate || applyingUpdate) return;
    const focused = BrowserWindow.getAllWindows().some((w) => !w.isDestroyed() && w.isVisible() && w.isFocused());
    const busy = getBusyState();
    if (!focused && !busy.busy && busy.idleMs >= 60000) applyStagedUpdate({ relaunch: true });
  }, 30000);
}

async function applyStagedUpdate({ relaunch }) {
  if (!stagedUpdate || applyingUpdate || shouldSkipAutoInstallLoop(stagedUpdate.version)) return false;
  applyingUpdate = true;
  const { version } = stagedUpdate;
  try {
    recordUpdateAttempt(version);
    await updateWorker.prepare(app.getPath('userData'), {
      ...stagedUpdate, relaunch, canProceed: () => !getBusyState().busy
    }, 'clean-my-oer|Clean My OER', 'OER Temizlik Robotu.exe', '--updated');
    writeLog('INFO', 'Güncelleme uygulanıyor', { version, relaunch });
    stagedUpdate = null;
    if (updateCheckTimer) clearInterval(updateCheckTimer);
    if (idleApplyTimer) clearInterval(idleApplyTimer);
    if (relaunch) {
      for (const w of BrowserWindow.getAllWindows()) { try { w.destroy(); } catch {} }
      setTimeout(() => app.exit(0), 150);
    }
    return true;
  } catch (err) {
    applyingUpdate = false;
    writeLog('WARN', 'Sessiz güncelleme başlatılamadı', { error: err.message });
    return false;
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
    title: APP_DISPLAY_NAME,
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

// Arayüzden "Güncellemeleri Kontrol Et": kabuk güncelleyicisi çalışır (tek hat)
ipcMain.handle('oer:update-check', async () => checkAndStageUpdate({ interactive: true }));

// Tek örnek: ikinci açılış mevcut pencereyi öne getirir (güncelleme sonrası çift pencere olmaz)
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const w = BrowserWindow.getAllWindows()[0];
    if (w) { if (w.isMinimized()) w.restore(); w.show(); w.focus(); }
  });

  app.whenReady().then(() => {
    updateWorker.confirmStartup(app, app.getPath('userData'));
    if (process.platform === 'win32') {
      app.setAppUserModelId('com.oer.temizlikrobotu');
    }
    writeLog('INFO', 'Clean My OER Electron başlatıldı', { version: app.getVersion(), platform: process.platform });
    createWindow();
    startScheduler({ isBusy: () => getBusyState().busy });
    setTimeout(() => { checkAndStageUpdate(); }, 20000);
    updateCheckTimer = setInterval(() => { checkAndStageUpdate(); }, 3 * 60 * 60 * 1000);

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
}

// Hazır güncelleme varsa uygulama kapanırken sessizce kurulur (yeniden açılmaz)
let quitPrepared = false;
app.on('before-quit', event => {
  if (quitPrepared || !stagedUpdate) return;
  event.preventDefault();
  if (applyingUpdate) return;
  quitPrepared = true;
  applyStagedUpdate({ relaunch: false }).finally(() => app.quit());
});

app.on('window-all-closed', () => {
  if (updateCheckTimer) clearInterval(updateCheckTimer);
  if (process.platform !== 'darwin') app.quit();
});
