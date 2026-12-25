import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getConfigDir } from './settings.mjs';

const file = () => path.join(getConfigDir(), 'cleanup-history.json');

function defaultHistory() {
  return {
    bytes: 0,
    trashedBytes: 0,
    freedBytes: 0,
    items: 0,
    runs: 0,
    recent: [],
    entries: [],
  };
}

function writeAtomic(data) {
  fs.mkdirSync(getConfigDir(), { recursive: true });
  const target = file();
  const temp = `${target}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(temp, target);
}

export function history() {
  if (!fs.existsSync(file())) return defaultHistory();
  try {
    const parsed = JSON.parse(fs.readFileSync(file(), 'utf8'));
    return {
      bytes: Number(parsed.bytes) || 0,
      trashedBytes: Number(parsed.trashedBytes) || 0,
      freedBytes: Number(parsed.freedBytes) || 0,
      items: Number(parsed.items) || 0,
      runs: Number(parsed.runs) || 0,
      recent: Array.isArray(parsed.recent) ? parsed.recent : [],
      entries: Array.isArray(parsed.entries) ? parsed.entries : [],
    };
  } catch {
    return defaultHistory();
  }
}

export function recordCleanup(result) {
  if (!result || result.dryRun) return;
  const cleanedList = Array.isArray(result.cleaned) ? result.cleaned : (Array.isArray(result.trashed) ? result.trashed : []);
  const skippedList = Array.isArray(result.skipped) ? result.skipped : [];
  const count = Number(result.cleanedCount ?? result.trashedCount ?? cleanedList.length) || 0;
  if (!count && skippedList.length === 0) return;

  const mode = result.mode || 'trash';
  const isTrash = mode === 'trash';
  const rawBytes = Number(isTrash ? (result.trashedBytes ?? result.freedBytes ?? 0) : (result.freedBytes ?? 0)) || 0;
  const now = Date.now();

  const data = history();
  if (count > 0) {
    const entry = {
      time: now,
      bytes: rawBytes,
      trashedBytes: isTrash ? rawBytes : 0,
      freedBytes: isTrash ? 0 : rawBytes,
      items: count,
      skipped: Number(result.skippedCount ?? skippedList.length) || 0,
      mode,
    };
    data.bytes += rawBytes;
    if (isTrash) {
      data.trashedBytes += rawBytes;
    } else {
      data.freedBytes += rawBytes;
    }
    data.items += entry.items;
    data.runs += 1;
    data.recent = [entry, ...data.recent].slice(0, 100);
  }

  const newEntries = [];
  for (const item of cleanedList) {
    const originalPath = item.originalPath || item.path || null;
    const trashPath = isTrash ? (item.trashPath || null) : null;
    const status = item.status || (isTrash ? 'trashed' : 'deleted');
    newEntries.push({
      id: item.id || `hist_${crypto.randomBytes(6).toString('hex')}`,
      originalPath,
      trashPath,
      bytes: Number(item.bytes) || 0,
      time: item.time || now,
      mode,
      status,
      skipReason: null,
      restorable: isTrash && status === 'trashed' && Boolean(trashPath),
    });
  }

  for (const sk of skippedList) {
    newEntries.push({
      id: sk.id || `skip_${crypto.randomBytes(6).toString('hex')}`,
      originalPath: sk.originalPath || sk.path || null,
      trashPath: null,
      bytes: Number(sk.bytes) || 0,
      time: sk.time || now,
      mode,
      status: 'skipped',
      skipReason: sk.skipReason || sk.reason || 'Atlandı',
      restorable: false,
    });
  }

  if (newEntries.length > 0) {
    data.entries = [...newEntries, ...data.entries].slice(0, 500);
  }

  writeAtomic(data);
}

export function getTrashHistory() {
  const data = history();
  const items = data.entries.map((item) => {
    const trashExists = Boolean(item.trashPath && fs.existsSync(item.trashPath));
    const restorable = item.mode === 'trash' && item.status === 'trashed' && trashExists;
    return {
      ...item,
      trashExists,
      restorable,
    };
  });
  return {
    trashedBytes: data.trashedBytes,
    freedBytes: data.freedBytes,
    items,
  };
}

export function findHistoryEntry(id) {
  if (!id) return null;
  const data = history();
  return data.entries.find((e) => e.id === id) || null;
}

export function markTrashItemRestored(id) {
  if (!id) return false;
  const data = history();
  const idx = data.entries.findIndex((e) => e.id === id);
  if (idx === -1) return false;
  data.entries[idx] = {
    ...data.entries[idx],
    status: 'restored',
    restorable: false,
    restoredAt: Date.now(),
  };
  writeAtomic(data);
  return true;
}
