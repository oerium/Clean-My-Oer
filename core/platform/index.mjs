/**
 * OER Temizlik Robotu v3 — Birleşik Platform Seçici
 * macOS, Windows ve Linux (CI testleri) için tek arayüz sunar.
 */

import * as macos from './macos.mjs';
import * as windows from './windows.mjs';

const adapter = process.platform === 'win32' ? windows : macos;

export default adapter;
export const {
  isCloudPlaceholder,
  getActualDiskBytes,
  getSystemStats,
  getSecurityShields,
  moveToTrash,
  emptyTrash,
  listTrashFallback,
  openFullDiskAccessSettings,
  revealInFileManager,
  listStartupItems,
  toggleStartupItem,
  runMaintenanceTask,
  listDrivesAndCloud,
  getScanTargets,
} = adapter;
