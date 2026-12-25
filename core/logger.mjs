/**
 * Clean My OER — Standart Rotasyonlu Loglayıcı
 * macOS: ~/Library/Logs/OERTemizlikRobotu/app.log
 * Windows: %LocalAppData%\OERTemizlikRobotu\Logs\app.log
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const MAX_LOG_BYTES = 2 * 1024 * 1024; // 2 MB rotasyon sınırı

export function getLogDir() {
  if (process.env.OER_LOG_DIR) return process.env.OER_LOG_DIR;
  const appDirName = process.env.OER_MAC25_ISOLATED === '1' ? 'CleanMyOER-Mac25' : 'OERTemizlikRobotu';
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Logs', appDirName);
  }
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(localAppData, appDirName, 'Logs');
  }
  return path.join(os.homedir(), '.local', 'share', appDirName, 'logs');
}

export function getLogFilePath() {
  return path.join(getLogDir(), 'app.log');
}

export function writeLog(level, message, meta = null) {
  try {
    const dir = getLogDir();
    fs.mkdirSync(dir, { recursive: true });
    const file = getLogFilePath();
    if (fs.existsSync(file)) {
      const st = fs.statSync(file);
      if (st.size > MAX_LOG_BYTES) {
        try {
          fs.renameSync(file, `${file}.1`);
        } catch {
          // Rotasyon başarısız olursa mevcut dosyaya devam et
        }
      }
    }
    const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);
    const metaStr = meta ? ` ${JSON.stringify(meta)}` : '';
    fs.appendFileSync(file, `[${ts}] [${String(level).toUpperCase()}] ${message}${metaStr}\n`, 'utf8');
  } catch {
    // Loglama hatası uygulamayı asla çökertmemeli
  }
}

export function readRecentLogs(maxLines = 300) {
  const file = getLogFilePath();
  try {
    if (!fs.existsSync(file)) {
      return { logPath: file, lineCount: 0, content: '' };
    }
    const raw = fs.readFileSync(file, 'utf8');
    const lines = raw.split(/\r?\n/).filter(Boolean);
    const tail = lines.slice(-maxLines);
    return {
      logPath: file,
      lineCount: tail.length,
      content: tail.join('\n'),
    };
  } catch (err) {
    return { logPath: file, lineCount: 0, content: `Log okunamadı: ${err.message}` };
  }
}
