/**
 * Clean My OER — Zamanlanmış Güvenli Temizlik (F-17: settings.scheduler artık gerçekten çalışır)
 * Ayarlarda açıksa her gün belirtilen saatte yalnızca "güvenli" işaretli önbellekler Çöp Kutusuna taşınır.
 * Uygulama o saatte kapalıysa, aynı gün içinde ilk açılışta bir kez telafi edilir.
 */

import fs from 'node:fs';
import path from 'node:path';
import { loadSettings, getConfigDir } from './settings.mjs';
import { scanCategory } from './scanners.mjs';
import { cleanPaths } from './cleaner.mjs';
import { writeLog } from './logger.mjs';

let timer = null;
let running = false;

function stampFile() {
  return path.join(getConfigDir(), 'scheduler-last-run.txt');
}

function todayKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function lastRunKey() {
  try { return fs.readFileSync(stampFile(), 'utf8').trim(); } catch { return ''; }
}

export function isSchedulerRunning() {
  return running;
}

export async function runScheduledCleanNow({ isBusy = () => false } = {}) {
  if (running || isBusy()) return { ok: false, skipped: true };
  running = true;
  try {
    const paths = [];
    for (const cat of ['junk', 'creative']) {
      const res = await scanCategory(cat);
      for (const it of res.items || []) {
        if (it.safe && !it.protected) paths.push(it.path);
      }
    }
    const result = await cleanPaths(paths, { mode: 'trash', dryRun: false });
    fs.mkdirSync(getConfigDir(), { recursive: true });
    fs.writeFileSync(stampFile(), todayKey(), 'utf8');
    writeLog('INFO', 'Zamanlanmış güvenli temizlik tamamlandı', { cleaned: result.cleanedCount, bytes: result.freedBytes });
    return { ok: true, ...result };
  } catch (err) {
    writeLog('WARN', 'Zamanlanmış temizlik başarısız', { error: err.message });
    return { ok: false, error: err.message };
  } finally {
    running = false;
  }
}

export function startScheduler(opts = {}) {
  if (timer) return;
  const tick = () => {
    const s = loadSettings().scheduler || {};
    if (!s.enabled) return;
    const now = new Date();
    const due = now.getHours() > s.hour || (now.getHours() === s.hour && now.getMinutes() >= s.minute);
    if (due && lastRunKey() !== todayKey(now)) runScheduledCleanNow(opts);
  };
  timer = setInterval(tick, 60 * 1000);
  if (typeof timer.unref === 'function') timer.unref();
  setTimeout(tick, 90 * 1000);
}
