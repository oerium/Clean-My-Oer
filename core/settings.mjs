/**
 * Clean My OER — Kalıcı Ayarlar, Tema Stüdyosu & İstisna Listesi (Whitelist)
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { writeLog } from './logger.mjs';

export const DEFAULT_SETTINGS = {
  language: 'tr',
  themePreset: 'obsidian-emerald',
  surfaceMode: 'dark',
  customColors: {
    enabled: false,
    accentPrimary: '#10B981',
    accentSecondary: '#06B6D4',
    sidebarTint: '#0D1520',
  },
  deleteMode: 'trash', // 'trash' (güvenli çöp kutusu) | 'permanent'
  dryRunMode: false,
  whitelist: [],
  scheduler: {
    enabled: false,
    hour: 3,
    minute: 0,
    safeOnly: true,
  },
};

export function getConfigDir() {
  if (process.env.OER_CONFIG_DIR) return process.env.OER_CONFIG_DIR;
  const appDirName = process.env.OER_MAC25_ISOLATED === '1' ? 'CleanMyOER-Mac25' : 'OERTemizlikRobotu';
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', appDirName);
  }
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, appDirName);
  }
  return path.join(os.homedir(), '.config', appDirName);
}

export function getSettingsPath() {
  return path.join(getConfigDir(), 'settings.json');
}

function isHexColor(v) {
  return typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);
}

export function loadSettings() {
  try {
    const file = getSettingsPath();
    if (!fs.existsSync(file)) return structuredClone(DEFAULT_SETTINGS);
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return sanitizeSettings(parsed);
  } catch (err) {
    writeLog('WARN', 'Ayarlar okunamadı, varsayılanlara dönüldü', { error: err.message });
    return structuredClone(DEFAULT_SETTINGS);
  }
}

export function sanitizeSettings(input = {}) {
  const current = structuredClone(DEFAULT_SETTINGS);
  if (input.language === 'tr' || input.language === 'en') current.language = input.language;
  const allowedPresets = new Set([
    'obsidian-emerald',
    'nordic-frost',
    'midnight-ocean',
    'warm-graphite',
    'amethyst-velvet',
    'minimal-paper',
  ]);
  if (allowedPresets.has(input.themePreset)) current.themePreset = input.themePreset;
  if (input.surfaceMode === 'dark' || input.surfaceMode === 'light') {
    current.surfaceMode = input.surfaceMode;
  }
  if (input.customColors && typeof input.customColors === 'object') {
    current.customColors.enabled = Boolean(input.customColors.enabled);
    if (isHexColor(input.customColors.accentPrimary)) {
      current.customColors.accentPrimary = input.customColors.accentPrimary;
    }
    if (isHexColor(input.customColors.accentSecondary)) {
      current.customColors.accentSecondary = input.customColors.accentSecondary;
    }
    if (isHexColor(input.customColors.sidebarTint)) {
      current.customColors.sidebarTint = input.customColors.sidebarTint;
    }
  }
  if (input.deleteMode === 'trash' || input.deleteMode === 'permanent') {
    current.deleteMode = input.deleteMode;
  }
  current.dryRunMode = Boolean(input.dryRunMode);

  if (Array.isArray(input.whitelist)) {
    const uniq = new Set();
    for (const item of input.whitelist) {
      if (typeof item === 'string' && item.trim() && !item.includes('\0')) {
        uniq.add(path.resolve(item.trim()));
      }
    }
    current.whitelist = Array.from(uniq).slice(0, 100);
  }

  if (input.scheduler && typeof input.scheduler === 'object') {
    current.scheduler.enabled = Boolean(input.scheduler.enabled);
    const h = Number(input.scheduler.hour);
    const m = Number(input.scheduler.minute);
    current.scheduler.hour = Number.isInteger(h) && h >= 0 && h <= 23 ? h : 3;
    current.scheduler.minute = Number.isInteger(m) && m >= 0 && m <= 59 ? m : 0;
    current.scheduler.safeOnly = input.scheduler.safeOnly !== false;
  }

  return current;
}

export function saveSettings(partial) {
  const existing = loadSettings();
  const merged = sanitizeSettings({
    ...existing,
    ...partial,
    customColors: {
      ...existing.customColors,
      ...(partial?.customColors || {}),
    },
    scheduler: {
      ...existing.scheduler,
      ...(partial?.scheduler || {}),
    },
  });
  const dir = getConfigDir();
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(getSettingsPath(), JSON.stringify(merged, null, 2), 'utf8');
  writeLog('INFO', 'Ayarlar güncellendi', { theme: merged.themePreset, language: merged.language, dryRun: merged.dryRunMode });
  return merged;
}
