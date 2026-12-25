/**
 * Clean My OER — Sertleştirilmiş Yerel 127.0.0.1 HTTP Köprüsü
 *
 * Yalnızca Native macOS Swift/WKWebView kabuğu ve otomatik entegrasyon testleri için kullanılır
 * (Windows/macOS Electron kabuğunda doğrudan IPC kullanılır, HTTP portu bile açılmaz).
 *
 * Güvenlik Katmanları:
 * - Yalnızca 127.0.0.1 (loopback) arayüzüne bağlanır (0.0.0.0 YASAK).
 * - 256-bit CSPRNG oturum anahtarı + constant-time doğrulama.
 * - Host (DNS Rebinding), Origin & Sec-Fetch-Site (CSRF) doğrulaması.
 * - GET / yalnızca geçerli ?token= ile index.html servis eder (tokensiz 403).
 * - 2 MB istek gövdesi üst sınırı (413 Payload Too Large).
 * - Sıkı statik yol çözümleme (path traversal / prefix-bypass engelli).
 */

import {review,requireIdleEditor} from './review.mjs';
import {processLoad} from './load.mjs';
import {studioScan, studioAction} from './studio.mjs';
import {history} from './history.mjs';
import {
  getRamStatus,
  freeRam,
  listRev4StartupItems,
  batchDisableStartup,
  restoreStartupSnapshot,
  scanAllCaches,
  resetAllCaches,
  recordPerformance,
  getLatestPerformance,
  mapKurguDisks,
  scanAdobeCacheAge,
  getRenderLockStatus,
  analyzeProjectMap,
  measureAiCaches,
  scanKurguPlugins,
  savePluginSnapshot,
  comparePluginSnapshots,
  getVerifiedTrashHistory,
  restoreTrashItem,
} from './rev4.mjs';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  generateSessionToken,
  constantTimeTokenEqual,
  validateHttpSecurityHeaders,
  resolveSafeStaticPath,
  MAX_REQUEST_BODY_BYTES,
} from './security.mjs';
import { readRecentLogs, writeLog } from './logger.mjs';
import { loadSettings, saveSettings } from './settings.mjs';
import platform from './platform/index.mjs';
import {
  scanSmartCare,
  scanCategory,
  scanAdobeCaches,
  scanClutter,
  scanTrash,
  scanSecurity,
  scanApps,
  scanOrphanedLeftovers,
  scanExtensions,
  scanSpaceLens,
  scanLargeAndDuplicates,
} from './scanners.mjs';
import {
  getRev6Capabilities,
  listAccessibleVolumes,
  scanSimilarPhotosRev6,
  getPhotoScanProgress,
  cancelPhotoScan,
  scanSimilarVideos,
  scanCrossDiskDuplicates,
  runSsdBenchmark,
  prepareForEditing,
  scanOldRenderCandidates,
  getAssistantInsights,
  resolveVerifiedMediaStream,
} from './rev6.mjs';
import { cleanPaths, cleanAdobeCaches, cleanDuplicateSelection, checkGitHubUpdate, installGitHubUpdate } from './cleaner.mjs';
import { safeMovePath } from './file-ops.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const UI_DIR = path.join(ROOT_DIR, 'ui');

function loadVersionManifest() {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'version.json'), 'utf8'));
  } catch {
    return { name: 'Clean My OER', version: '3.0.0', build: 300, githubRepo: 'oerium/Clean-My-Oer' };
  }
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_REQUEST_BODY_BYTES) {
        reject(Object.assign(new Error('Payload too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('Geçersiz JSON gövdesi'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

// Meşguliyet sayacı: tarama/temizlik sürerken kabuk güncelleyicisi uygulamayı kapatmaz (F-14)
let busyCount = 0;
let lastActivityAt = Date.now();
const NON_BUSY_ROUTES = new Set([
  'GET /api/busy', 'GET /api/meta', 'GET /api/stats', 'GET /api/settings', 'GET /api/logs', 'GET /api/update/check',
  'GET /api/rev4/ram/status', 'GET /api/rev4/kurgu/render-lock', 'GET /api/rev4/perf/latest', 'GET /api/rev4/trash/history',
  'GET /api/rev6/volumes', 'GET /api/rev6/photos/progress', 'GET /api/rev6/assistant/insights',
]);

export function getBusyState() {
  const busy = busyCount > 0;
  return { busy, active: busyCount, idleMs: busy ? 0 : Date.now() - lastActivityAt };
}


/** API yönlendirici — hem HTTP sunucusu hem Electron IPC aynı çekirdek fonksiyonları kullanır. */
export async function dispatchApi(route, payload = {}, query = {}) {
  if (route === 'GET /api/busy') return getBusyState();
  // Passive CPU polling must never postpone idle updates.
  if (route === 'GET /api/process-load') return processLoad();
  const tracked = !NON_BUSY_ROUTES.has(route);
  if (tracked) busyCount += 1;
  try {
    return await dispatchApiInner(route, payload, query);
  } finally {
    if (tracked) busyCount = Math.max(0, busyCount - 1);
    lastActivityAt = Date.now();
  }
}

async function dispatchApiInner(route, payload = {}, query = {}) {
  const manifest = loadVersionManifest();
  if (loadSettings().dryRunMode && [
    'POST /api/move',
    'POST /api/maintenance/run',
    'POST /api/startup/toggle',
    'POST /api/rev4/startup/batch-disable',
    'POST /api/rev4/startup/restore',
    'POST /api/rev4/trash/restore',
  ].includes(route)) throw Error('Simülasyonda bu işlem kapalı.');
  if ([
    'POST /api/clean',
    'POST /api/clean/adobe',
    'POST /api/studio/action',
    'POST /api/rev4/caches/reset',
  ].includes(route) && !loadSettings().dryRunMode && (route.endsWith("/action") || !payload.dryRun)) await requireIdleEditor();
  switch (route) {
    case 'POST /api/review': return review(payload);
    case 'GET /api/meta':
      return {
        name: manifest.name,
        version: manifest.version,
        build: manifest.build,
        githubRepo: manifest.githubRepo,
        platform: process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux',
        arch: process.arch,
        isolated: process.env.OER_MAC25_ISOLATED === '1',
      };
    case 'GET /api/cleanup-history': return history();
    case 'POST /api/studio/scan': return studioScan(payload);
    case 'POST /api/studio/action': return studioAction(payload);
    case 'GET /api/stats':
      return platform.getSystemStats();
    case 'GET /api/settings':
      return loadSettings();
    case 'POST /api/settings':
      return saveSettings(payload);
    case 'GET /api/logs':
      return readRecentLogs(300);
    case 'POST /api/logs/export': {
      const logData = readRecentLogs(500);
      const outDir = fs.existsSync(path.join(os.homedir(), 'Downloads'))
        ? path.join(os.homedir(), 'Downloads')
        : os.tmpdir();
      const stamp = new Date().toISOString().slice(0, 10);
      const filePath = path.join(outDir, `oer-temizlik-robotu-logs-${stamp}.txt`);
      fs.writeFileSync(filePath, logData.content || 'Henüz log kaydı yok.\n', 'utf8');
      return { ok: true, filePath, lineCount: logData.lineCount };
    }
    case 'GET /api/scan/smart':
      return scanSmartCare();
    case 'GET /api/scan/junk':
      return scanCategory('junk');
    case 'GET /api/scan/creative':
      return scanCategory('creative');
    case 'GET /api/scan/adobe':
      return scanAdobeCaches();
    case 'POST /api/clean/adobe':
      return cleanAdobeCaches(payload.paths || [], {
        dryRun: payload.dryRun,
        mode: 'trash',
      });
    case 'POST /api/move':
      return safeMovePath(payload.src, payload.dest, {
        overwrite: Boolean(payload.overwrite),
        uniqueOnConflict: Boolean(payload.uniqueOnConflict),
      });
    case 'GET /api/scan/privacy':
      return scanCategory('privacy');
    case 'GET /api/scan/clutter':
      return scanClutter();
    case 'GET /api/scan/trash':
      return scanTrash();
    case 'GET /api/scan/security':
      return scanSecurity();
    case 'GET /api/scan/apps':
      return scanApps();
    case 'GET /api/scan/leftovers':
      return scanOrphanedLeftovers();
    case 'GET /api/scan/extensions':
      return scanExtensions();
    case 'GET /api/drives':
      return platform.listDrivesAndCloud();
    case 'GET /api/spacelens':
      return scanSpaceLens(query.path || payload.path || null);
    case 'GET /api/scan/large':
      return scanLargeAndDuplicates({ path: query.path || payload.path, minMb: query.min_mb || payload.minMb || 50 });
    case 'GET /api/startup':
      return { items: await platform.listStartupItems() };
    case 'POST /api/startup/toggle':
      return platform.toggleStartupItem(payload.path, Boolean(payload.enable), payload.id || payload.name || null);
    case 'POST /api/maintenance/run':
      return platform.runMaintenanceTask(payload.taskId);
    case 'POST /api/clean':
      return cleanPaths(payload.paths || [], {
        dryRun: payload.dryRun,
        mode: 'trash',
        allowAdminPrompt: false,
      });
    case 'POST /api/permissions/fda':
      return platform.openFullDiskAccessSettings();
    case 'POST /api/reveal':
      return platform.revealInFileManager(payload?.path);
    case 'POST /api/rev5/duplicates/clean':
      return cleanDuplicateSelection(payload);
    case 'GET /api/update/check':
      return checkGitHubUpdate(manifest.version, manifest.githubRepo);
    case 'POST /api/update/install':
      return installGitHubUpdate(manifest.version, manifest.githubRepo);
    // Mac25 Rev4 API rotaları
    case 'GET /api/rev4/ram/status':
      return getRamStatus();
    case 'POST /api/rev4/ram/free':
      return freeRam(payload);
    case 'GET /api/rev4/startup/list':
      return listRev4StartupItems();
    case 'POST /api/rev4/startup/batch-disable':
      return batchDisableStartup(payload);
    case 'POST /api/rev4/startup/restore':
      return restoreStartupSnapshot(payload);
    case 'GET /api/rev4/caches/scan':
      return scanAllCaches(query);
    case 'POST /api/rev4/caches/reset':
      return resetAllCaches(payload);
    case 'POST /api/rev4/perf/record':
      return recordPerformance(payload);
    case 'GET /api/rev4/perf/latest':
      return getLatestPerformance();
    case 'POST /api/rev4/kurgu/disk-map':
      return mapKurguDisks(payload);
    case 'GET /api/rev4/kurgu/adobe-age':
      return scanAdobeCacheAge(query);
    case 'GET /api/rev4/kurgu/render-lock':
      return getRenderLockStatus();
    case 'POST /api/rev4/kurgu/project-map':
      return analyzeProjectMap(payload);
    case 'GET /api/rev4/kurgu/ai-caches':
      return measureAiCaches();
    case 'GET /api/rev4/kurgu/plugins':
      return scanKurguPlugins(query);
    case 'POST /api/rev4/kurgu/plugins/snapshot':
      return savePluginSnapshot(payload);
    case 'POST /api/rev4/kurgu/plugins/compare':
      return comparePluginSnapshots(payload);
    case 'GET /api/rev4/trash/history':
      return getVerifiedTrashHistory();
    case 'POST /api/rev4/trash/restore':
      return restoreTrashItem(payload);
    // Mac25 Rev6 API rotaları
    case 'GET /api/rev6/capabilities':
      return getRev6Capabilities(query);
    case 'GET /api/rev6/volumes':
      return listAccessibleVolumes(query);
    case 'POST /api/rev6/photos/scan':
      return scanSimilarPhotosRev6(payload);
    case 'GET /api/rev6/photos/progress':
      return getPhotoScanProgress(query.jobId || 'latest');
    case 'POST /api/rev6/photos/cancel':
      return cancelPhotoScan(payload.jobId || 'latest');
    case 'POST /api/rev6/videos/scan':
      return scanSimilarVideos(payload);
    case 'POST /api/rev6/cross-disk-duplicates':
      return scanCrossDiskDuplicates(payload);
    case 'POST /api/rev6/ssd/benchmark':
      return runSsdBenchmark({
        targetDir: payload?.targetDir,
        sizeMb: payload?.sizeMb,
        confirmed: payload?.confirmed === true,
      });
    case 'POST /api/rev6/kurgu/prepare':
      return prepareForEditing(payload);
    case 'GET /api/rev6/assistant/insights':
      return getAssistantInsights(query);
    case 'POST /api/rev6/renders/scan':
      return scanOldRenderCandidates(payload);
    default:
      throw Object.assign(new Error(`Bilinmeyen API rotası: ${route}`), { status: 404 });
  }
}

export function createRequestHandler({ token, getPort }) {
  return async (req, res) => {
    const activePort = getPort();
    try {
      const sec = validateHttpSecurityHeaders(req.headers, activePort);
      if (!sec.ok) {
        sendJson(res, sec.status, { error: sec.error });
        return;
      }

      const urlObj = new URL(req.url || '/', `http://127.0.0.1:${activePort}`);
      const pathname = urlObj.pathname;
      const query = Object.fromEntries(urlObj.searchParams.entries());

      if (pathname === '/api/rev6/media/stream' && req.method === 'GET') {
        const mediaPath = resolveVerifiedMediaStream(query.id);
        if (!mediaPath) {
          sendJson(res, 404, { error: 'Doğrulanmış medya önizlemesi bulunamadı' });
          return;
        }
        const st = fs.statSync(mediaPath);
        const ext = path.extname(mediaPath).toLowerCase();
        const mime = ext === '.mov' ? 'video/quicktime' : ext === '.webm' ? 'video/webm' : ext === '.mkv' ? 'video/x-matroska' : 'video/mp4';
        const range = req.headers.range;
        if (range) {
          const m = /^bytes=(\d+)-(\d*)$/.exec(range);
          if (!m) {
            res.writeHead(416, { 'Content-Range': `bytes */${st.size}` });
            res.end();
            return;
          }
          const start = Number(m[1]);
          const end = m[2] ? Math.min(Number(m[2]), st.size - 1) : st.size - 1;
          if (start > end || start >= st.size) {
            res.writeHead(416, { 'Content-Range': `bytes */${st.size}` });
            res.end();
            return;
          }
          res.writeHead(206, {
            'Content-Range': `bytes ${start}-${end}/${st.size}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': end - start + 1,
            'Content-Type': mime,
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
          });
          fs.createReadStream(mediaPath, { start, end }).pipe(res);
          return;
        }
        res.writeHead(200, {
          'Accept-Ranges': 'bytes',
          'Content-Length': st.size,
          'Content-Type': mime,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        fs.createReadStream(mediaPath).pipe(res);
        return;
      }

      if (pathname.startsWith('/api/')) {
        // F-09: API anahtarı yalnızca başlıktan kabul edilir (URL/log/Referer sızıntısı yok)
        const reqToken =
          req.headers['x-auth-token'] ||
          req.headers['x-session-token'] ||
          '';
        if (!constantTimeTokenEqual(String(reqToken), token)) {
          sendJson(res, 403, { error: 'Yetkisiz API isteği' });
          return;
        }

        let body = {};
        if (req.method === 'POST' || req.method === 'PUT') {
          body = await readJsonBody(req);
        }

        const routeKey = `${req.method} ${pathname}`;
        const result = await dispatchApi(routeKey, body, query);
        sendJson(res, 200, result);
        return;
      }

      const rel = pathname === '/' ? 'index.html' : pathname;
      const safePath = resolveSafeStaticPath(UI_DIR, rel);
      if (!safePath || !fs.existsSync(safePath) || fs.statSync(safePath).isDirectory()) {
        sendJson(res, 404, { error: 'Dosya bulunamadı' });
        return;
      }

      const ext = path.extname(safePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';

      if (path.basename(safePath) === 'index.html') {
        if (!constantTimeTokenEqual(String(query.token || ''), token)) {
          res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('403 Forbidden: Geçerli oturum anahtarı gerekli.');
          return;
        }
        // F-09: satır içi betik yalnızca her yanıtta değişen nonce ile çalışır ('unsafe-inline' yok)
        const nonce = crypto.randomBytes(16).toString('base64');
        const html = fs.readFileSync(safePath, 'utf8')
          .replaceAll('__SESSION_TOKEN__', token)
          .replaceAll('__CSP_NONCE__', nonce);
        res.writeHead(200, {
          'Content-Type': contentType,
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
          'Content-Security-Policy': `default-src 'self'; script-src 'self' 'nonce-${nonce}'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none';`,
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(html);
        return;
      }

      const content = fs.readFileSync(safePath);
      res.writeHead(200, {
        'Content-Type': contentType,
        'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(content);
    } catch (err) {
      const status = err.status || 500;
      writeLog('ERROR', 'HTTP sunucu hatası', { url: req.url, status, error: err.message });
      sendJson(res, status, { error: err.message || 'Sunucu hatası' });
    }
  };
}

export function startLocalServer(opts = {}) {
  const token = opts.token || generateSessionToken();
  const requestedPort = opts.port ?? 0;

  return new Promise((resolve, reject) => {
    let activePort = 0;
    const handler = createRequestHandler({ token, getPort: () => activePort });
    const server = http.createServer(handler);

    server.on('error', reject);
    server.listen(requestedPort, '127.0.0.1', () => {
      const addr = server.address();
      activePort = typeof addr === 'object' && addr ? addr.port : requestedPort;
      writeLog('INFO', 'Yerel güvenlik köprüsü başlatıldı', { port: activePort });
      resolve({ server, port: activePort, token });
    });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  startLocalServer().then(({ port, token }) => {
    process.stdout.write(`${JSON.stringify({ ready: true, port, token })}\n`);
  }).catch((err) => {
    process.stderr.write(`Sunucu başlatılamadı: ${err.message}\n`);
    process.exit(1);
  });
}
