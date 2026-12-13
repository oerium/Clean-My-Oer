/**
 * OER Temizlik Robotu v3 — Electron Ana Süreci (Windows & macOS)
 * - Sıfır localhost HTTP portu: Tüm işlemler doğrudan güvenli Electron IPC üzerinden yürür.
 * - contextIsolation: true, nodeIntegration: false, sandbox: true.
 * - Yerel klasör/dosya seçici (Whitelist & Shredder) ve harici bağlantı güvenliği.
 */

import { app, BrowserWindow, ipcMain, dialog, shell } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dispatchApi } from '../core/server.mjs';
import { writeLog } from '../core/logger.mjs';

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

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
