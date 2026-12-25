/**
 * Clean My OER — Mac25 Rev6 Çekirdek Modülleri
 * 1. Sınırsız (ilk 120 ve tek klasör sınırı kaldırılmış) yerel disk/SSD Benzer Fotoğraflar + ilerleme/iptal + bulut koruması
 * 2. Benzer Video Bulucu (kare/örnek karşılaştırma, teknik bilgi, Finder)
 * 3. Diskler Arası Birebir Kopyalar (3 aşamalı doğrulama, en az 1 kopya koruma)
 * 4. SSD Hız Testi (açık onay, sınırlı benzersiz geçici dosya, boş alan koruması, güvenli kaldırma)
 * 5. Kurguya Hazırlan (tek düğmede salt-okunur analiz — seçim + onay olmadan işlem yok)
 * 6. Yerel Clean My OER Asistanı + Eski Render Adayları (proje/kaynak korumalı, otomatik silme yok)
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { loadSettings } from './settings.mjs';
import { getRamStatus, scanAdobeCacheAge, mapKurguDisks, getRenderLockStatus } from './rev4.mjs';
import platform from './platform/index.mjs';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Doğrulanmış yerel medya önizleme akış izin listesi (256-bit CSPRNG ID -> mutlak video yolu)
const verifiedMediaStreams = new Map();

export function registerVerifiedMediaStream(filePath) {
  const abs = path.resolve(filePath);
  for (const [id, p] of verifiedMediaStreams.entries()) {
    if (p === abs) return id;
  }
  const id = crypto.randomBytes(32).toString('hex');
  verifiedMediaStreams.set(id, abs);
  if (verifiedMediaStreams.size > 500) {
    const oldest = verifiedMediaStreams.keys().next().value;
    if (oldest) verifiedMediaStreams.delete(oldest);
  }
  return id;
}

export function resolveVerifiedMediaStream(id) {
  if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) return null;
  const abs = verifiedMediaStreams.get(id) || null;
  if (!abs || !fs.existsSync(abs)) return null;
  return abs;
}

export function findMediaFingerprintHelper() {
  const candidates = [
    path.resolve(__dirname, '..', 'bin', 'MediaFingerprint'),
    path.resolve(__dirname, '..', '..', 'bin', 'MediaFingerprint'),
  ];
  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) {
        fs.accessSync(c, fs.constants.X_OK);
        return c;
      }
    } catch { /* next */ }
  }
  return null;
}

export function hammingDistanceHex64(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== 16 || b.length !== 16) return 64;
  let x = BigInt('0x' + a) ^ BigInt('0x' + b);
  let dist = 0;
  while (x > 0n) {
    dist += Number(x & 1n);
    x >>= 1n;
  }
  return dist;
}

async function runWindowsPhotoDHashBatch(paths) {
  if (process.platform !== 'win32' || !paths.length) return new Map();
  const out = new Map();
  const WIN_DRAWING_EXTS = new Set(['.jpg', '.jpeg', '.png', '.bmp', '.tif', '.tiff']);
  const supported = paths.filter((p) => WIN_DRAWING_EXTS.has(path.extname(p).toLowerCase()));
  if (!supported.length) return out;
  const CHUNK = 30;
  const psScript = [
    'Add-Type -AssemblyName System.Drawing;',
    '$paths = $env:OER_PHOTO_PATHS | ConvertFrom-Json;',
    '$res = @();',
    'foreach ($p in $paths) {',
    '  try {',
    '    $img = [System.Drawing.Image]::FromFile($p);',
    '    $w = $img.Width; $h = $img.Height;',
    '    $bmp = New-Object System.Drawing.Bitmap(9, 8);',
    '    $g = [System.Drawing.Graphics]::FromImage($bmp);',
    '    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBilinear;',
    '    $g.DrawImage($img, 0, 0, 9, 8);',
    '    [uint64]$bits = 0;',
    '    for ($y = 0; $y -lt 8; $y++) {',
    '      for ($x = 0; $x -lt 8; $x++) {',
    '        $c1 = $bmp.GetPixel($x, $y); $c2 = $bmp.GetPixel($x + 1, $y);',
    '        $l1 = 0.299*$c1.R + 0.587*$c1.G + 0.114*$c1.B;',
    '        $l2 = 0.299*$c2.R + 0.587*$c2.G + 0.114*$c2.B;',
    '        $bits = ($bits -shl 1) -bor ([uint64]($l1 -gt $l2 ? 1 : 0));',
    '      }',
    '    }',
    '    $g.Dispose(); $bmp.Dispose(); $img.Dispose();',
    '    $res += [PSCustomObject]@{ path = $p; ok = $true; width = $w; height = $h; dhash = $bits.ToString("x16") };',
    '  } catch {',
    '    $res += [PSCustomObject]@{ path = $p; ok = $false };',
    '  }',
    '}',
    'ConvertTo-Json -InputObject $res -Compress',
  ].join(' ');
  for (let i = 0; i < supported.length; i += CHUNK) {
    const slice = supported.slice(i, i + CHUNK);
    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', psScript],
        {
          timeout: 60000,
          maxBuffer: 16 * 1024 * 1024,
          env: { ...process.env, OER_PHOTO_PATHS: JSON.stringify(slice) },
        }
      );
      const parsed = JSON.parse(stdout || '[]');
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of arr) {
        if (item?.path) out.set(item.path, item);
      }
    } catch {
      // Yardımcı hatasında sessizce boş bırak (sahte eşleme yapılmaz)
    }
  }
  return out;
}

export function getRev6Capabilities(options = {}, adapter = null) {
  const plat = options?.platform || process.platform;
  const shell = options?.shell || process.env.OER_SHELL || 'http';
  const hasNativeHelper = adapter && typeof adapter.hasMediaFingerprint === 'function'
    ? Boolean(adapter.hasMediaFingerprint())
    : Boolean(findMediaFingerprintHelper());

  const photoVisual = plat === 'darwin'
    ? (hasNativeHelper
      ? { supported: true, engine: 'macos-imageio-dhash', note: null, noteEn: null }
      : {
          supported: false,
          engine: 'unavailable',
          reason: 'Görsel fotoğraf parmak izi yardımcısı (MediaFingerprint) bu pakette bulunamadı; yanlış/boş sonuç üretmemek için tarama kapalıdır.',
          reasonEn: 'Visual photo fingerprint helper (MediaFingerprint) is missing in this build; scanning is disabled to avoid empty or misleading results.',
        })
    : plat === 'win32'
      ? {
          supported: true,
          engine: 'windows-system-drawing-dhash',
          note: 'Windows yerleşik System.Drawing (JPEG/PNG/BMP/TIFF) görsel dHash motoru kullanılır; HEIC/WebP için yalnızca birebir dosya eşleşmesi yapılır.',
          noteEn: 'Uses built-in Windows System.Drawing visual dHash (JPEG/PNG/BMP/TIFF); HEIC/WebP falls back to exact content matching.',
        }
      : {
          supported: false,
          engine: 'unavailable',
          reason: 'Görsel fotoğraf benzerlik motoru bu işletim sisteminde desteklenmiyor.',
          reasonEn: 'Visual photo similarity engine is not supported on this OS.',
        };

  const videoVisual = (plat === 'darwin' && hasNativeHelper)
    ? { supported: true, engine: 'macos-avfoundation-dhash', note: null, noteEn: null }
    : {
        supported: false,
        engine: 'unavailable',
        reason: plat === 'win32'
          ? 'Benzer Video görsel kare karşılaştırması şu an yalnızca macOS (AVFoundation) üzerinde desteklenir. Windows’ta boş/yanıltıcı sonuç göstermemek için tarama kapalıdır.'
          : 'Benzer Video görsel kare karşılaştırması için MediaFingerprint (AVFoundation) yardımcısı gereklidir.',
        reasonEn: plat === 'win32'
          ? 'Visual video frame similarity currently requires macOS (AVFoundation). Scanning is disabled on Windows to avoid empty or misleading results.'
          : 'Visual video frame similarity requires the MediaFingerprint (AVFoundation) helper.',
      };

  const mediaStream = shell === 'electron'
    ? {
        supported: false,
        mode: 'electron-file-restricted',
        reason: 'Electron (file://) güvenlik kipinde dahili HTTP video akışı kapalıdır; videoları Dosya Yöneticisinde açarak inceleyebilirsiniz.',
        reasonEn: 'Embedded HTTP video streaming is disabled in Electron (file://) security mode; open videos in File Explorer to inspect.',
      }
    : { supported: true, mode: 'local-http-verified-id', reason: null, reasonEn: null };

  return {
    platform: plat,
    shell,
    photoVisual,
    videoVisual,
    mediaStream,
    heavyAppsSupported: plat === 'darwin' || plat === 'win32',
    volumesSupported: plat === 'darwin' || plat === 'win32',
  };
}

async function runMediaFingerprintBatch(modeFlag, paths) {
  const helper = findMediaFingerprintHelper();
  if (!helper || !paths.length) return new Map();
  const out = new Map();
  const CHUNK = 40;
  for (let i = 0; i < paths.length; i += CHUNK) {
    const slice = paths.slice(i, i + CHUNK);
    try {
      const { stdout } = await execFileAsync(helper, [modeFlag, ...slice], {
        timeout: 60000,
        maxBuffer: 16 * 1024 * 1024,
      });
      const parsed = JSON.parse(stdout || '[]');
      for (const item of parsed) {
        if (item?.path) out.set(item.path, item);
      }
    } catch {
      // Yardımcı hatasında sessizce boş bırak (sahte eşleme yapılmaz)
    }
  }
  return out;
}

const PHOTO_EXTS = new Set(['.jpg', '.jpeg', '.png', '.heic', '.heif', '.webp', '.tif', '.tiff', '.bmp']);
const VIDEO_EXTS = new Set(['.mp4', '.mov', '.mkv', '.m4v', '.mxf', '.avi', '.webm', '.mts', '.m2ts']);
const RENDER_PROTECTED_EXTS = new Set([
  '.prproj', '.aep', '.aepx', '.drp', '.fcpxml', '.fcpbundle', '.psd', '.psb', '.ai', '.indd',
  '.cube', '.3dl', '.look', '.mogrt', '.ffx', '.prfpset', '.raw', '.r3d', '.braw', '.dng', '.arw', '.cr3',
]);
const RENDER_PROTECTED_DIR_RE = /(?:^|\/)(?:raw|originals?|camera|footage|source|kaynak|proxy|proxies|lut|luts|auto[-_\s]?save|presets?|plug-?ins?)(?:\/|$)/i;
const RENDER_CANDIDATE_DIR_RE = /(?:^|\/)(?:render|renders|export|exports|preview|previews|adobe premiere pro video previews|adobe premiere pro audio previews|cacheclip|optimized media|çıktı|ciktilar|deliveries)(?:\/|$)/i;
const RENDER_CANDIDATE_NAME_RE = /(?:^|[-_\s.])(?:render|export|preview|final[-_]?v\d+|draft[-_]?v\d+|test[-_]?export|temp[-_]?render)(?:[-_\s.]|$)/i;

const SKIP_SYSTEM_DIRS = new Set([
  '/System', '/Library', '/private', '/usr', '/bin', '/sbin', '/dev', '/cores', '/opt',
  'node_modules', '.git', '.Trash', '.Spotlight-V100', '.fseventsd', '.DocumentRevisions-V100',
  'Photos Library.photoslibrary',
]);

/* ======================== YEREL DİSK / SSD LİSTELEME & YENİ SSD ALGILAMA ======================== */

let lastKnownVolumePaths = null;

export async function listAccessibleVolumes(options = {}, adapter = null) {
  if (adapter && typeof adapter.listVolumes === 'function') {
    const vols = await adapter.listVolumes();
    const known = Array.isArray(options?.knownPaths) ? new Set(options.knownPaths) : lastKnownVolumePaths;
    const newlyMounted = known ? vols.filter((v) => v.external && !known.has(v.path)) : [];
    lastKnownVolumePaths = new Set(vols.map((v) => v.path));
    return { volumes: vols, newlyMounted };
  }

  const volumes = [];
  const home = os.homedir();
  const tryStatFs = async (p) => {
    try {
      const st = await fsp.stat(p);
      const sfs = await fsp.statfs(p);
      const totalBytes = Number(sfs.blocks) * Number(sfs.bsize);
      const freeBytes = Number(sfs.bavail) * Number(sfs.bsize);
      return { exists: true, dev: st.dev, totalBytes, freeBytes };
    } catch {
      return { exists: false, dev: null, totalBytes: null, freeBytes: null };
    }
  };

  const homeInfo = await tryStatFs(home);
  if (homeInfo.exists) {
    volumes.push({
      id: 'home',
      name: 'Kullanıcı Klasörü (Dahili)',
      path: home,
      dev: homeInfo.dev,
      external: false,
      totalBytes: homeInfo.totalBytes,
      freeBytes: homeInfo.freeBytes,
    });
  }

  const targetPlat = options?.platform || process.platform;

  if (targetPlat === 'darwin' && fs.existsSync('/Volumes')) {
    try {
      const entries = await fsp.readdir('/Volumes', { withFileTypes: true });
      for (const e of entries) {
        if (e.name.startsWith('.')) continue;
        const volPath = path.join('/Volumes', e.name);
        try {
          const lst = await fsp.lstat(volPath);
          if (lst.isSymbolicLink()) continue; // Macintosh HD root symlink'ini atla
          if (!lst.isDirectory()) continue;
          const info = await tryStatFs(volPath);
          if (!info.exists) continue;
          volumes.push({
            id: `vol_${e.name}`,
            name: e.name,
            path: volPath,
            dev: info.dev,
            external: true,
            totalBytes: info.totalBytes,
            freeBytes: info.freeBytes,
          });
        } catch {
          // Erişilemeyen disk birimi atlanır
        }
      }
    } catch {
      // /Volumes okunamazsa sessiz geç
    }
  } else if (targetPlat === 'win32') {
    const seenPaths = new Set(volumes.map((v) => v.path.toLowerCase()));
    const sysDrive = (process.env.SystemDrive || 'C:').replace(/\\+$/, '').toLowerCase();
    try {
      const driveData = adapter && typeof adapter.listDrivesAndCloud === 'function'
        ? await adapter.listDrivesAndCloud()
        : (typeof platform.listDrivesAndCloud === 'function' ? await platform.listDrivesAndCloud() : null);
      const drives = Array.isArray(driveData?.drives) ? driveData.drives : [];
      for (const d of drives) {
        const rawMount = d.mount || d.path || '';
        if (!rawMount) continue;
        const normMount = /^[A-Za-z]:$/.test(rawMount) ? `${rawMount}\\` : rawMount;
        const key = normMount.toLowerCase();
        if (seenPaths.has(key)) continue;
        seenPaths.add(key);
        const driveRoot = normMount.replace(/\\+$/, '').toLowerCase();
        const isExternal = Boolean(d.isRemovable || d.external || (driveRoot && driveRoot !== sysDrive));
        volumes.push({
          id: `win_${driveRoot.replace(/[^a-z0-9]/gi, '') || volumes.length}`,
          name: d.name ? `${d.name} (${normMount.replace(/\\+$/, '')})` : normMount,
          path: normMount,
          dev: null,
          external: isExternal,
          totalBytes: d.totalBytes ?? null,
          freeBytes: d.freeBytes ?? null,
        });
      }
    } catch {
      // Sürücü listesi okunamazsa mevcut kullanıcı klasörü korunur
    }
  }

  const known = Array.isArray(options?.knownPaths) ? new Set(options.knownPaths) : lastKnownVolumePaths;
  const newlyMounted = known ? volumes.filter((v) => v.external && !known.has(v.path)) : [];
  lastKnownVolumePaths = new Set(volumes.map((v) => v.path));
  const capabilities = getRev6Capabilities(options, adapter);
  return { volumes, newlyMounted, capabilities };
}

/* ======================== YARDIMCI: BULUT KONTROLÜ & KISMİ/TAM HASH ======================== */

async function isCloudEntry(filePath, name) {
  if (name.endsWith('.icloud')) return true;
  try {
    if (typeof platform.isCloudPlaceholder === 'function') {
      const res = await platform.isCloudPlaceholder(filePath);
      if (res === true || res?.isPlaceholder === true) return true;
    }
  } catch {
    // ignore
  }
  return false;
}

async function computeSampleSignature(filePath, size) {
  const fh = await fsp.open(filePath, 'r');
  try {
    const chunkSize = Math.min(4096, size);
    const head = Buffer.alloc(chunkSize);
    await fh.read(head, 0, chunkSize, 0);
    const h = crypto.createHash('sha256');
    h.update(head);
    if (size > chunkSize * 2) {
      const mid = Buffer.alloc(chunkSize);
      await fh.read(mid, 0, chunkSize, Math.floor(size / 2));
      h.update(mid);
    }
    if (size > chunkSize) {
      const tail = Buffer.alloc(chunkSize);
      await fh.read(tail, 0, chunkSize, Math.max(0, size - chunkSize));
      h.update(tail);
    }
    return h.digest('hex');
  } finally {
    await fh.close();
  }
}

async function computeFullSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const rs = fs.createReadStream(filePath);
    rs.on('data', (c) => hash.update(c));
    rs.on('error', reject);
    rs.on('end', () => resolve(hash.digest('hex')));
  });
}

/* ======================== 1. BENZER FOTOĞRAFLAR (SINIRSIZ + ALT DİZİNLER + İPTAL/İLERLEME) ======================== */

const activePhotoJobs = new Map();

export function getPhotoScanProgress(jobId = 'latest') {
  if (jobId === 'latest') {
    const all = Array.from(activePhotoJobs.values());
    return all.length ? all[all.length - 1] : { status: 'idle', scannedFiles: 0, scannedDirs: 0, groupsFound: 0, inaccessibleCount: 0, cloudSkippedCount: 0 };
  }
  return activePhotoJobs.get(jobId) || { status: 'not_found', jobId };
}

export function cancelPhotoScan(jobId = 'latest') {
  const target = jobId === 'latest'
    ? Array.from(activePhotoJobs.values()).find((j) => j.status === 'running')
    : activePhotoJobs.get(jobId);
  if (!target) return { ok: false, reason: 'Aktif fotoğraf taraması bulunamadı.' };
  target.cancelRequested = true;
  return { ok: true, jobId: target.jobId, cancelling: true };
}

function normalizePhotoBaseName(name) {
  return path.basename(name, path.extname(name))
    .toLowerCase()
    .replace(/[\s_-]*(copy|kopya|edit|edited|small|resized|thumb|v\d+|\(\d+\))$/g, '')
    .replace(/[^a-z0-9çğıöşü]/gi, '');
}

function parseImageDimensions(buf, ext) {
  try {
    // PNG: width @ 16, height @ 20 (big-endian uint32)
    if (ext === '.png' && buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50) {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    // JPEG SOF0/SOF2 marker scan
    if ((ext === '.jpg' || ext === '.jpeg') && buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) break;
        const marker = buf[i + 1];
        const len = buf.readUInt16BE(i + 2);
        if (marker === 0xc0 || marker === 0xc2) {
          return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
        }
        if (len < 2) break;
        i += 2 + len;
      }
    }
  } catch {
    // ignore
  }
  return { width: null, height: null };
}

export async function scanSimilarPhotosRev6(options = {}, adapter = null) {
  const jobId = options?.jobId || `photo_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const state = {
    jobId,
    status: 'running',
    cancelRequested: false,
    cancelled: false,
    scannedFiles: 0,
    scannedDirs: 0,
    groupsFound: 0,
    inaccessibleCount: 0,
    cloudSkippedCount: 0,
    startedAt: Date.now(),
    finishedAt: null,
  };
  activePhotoJobs.set(jobId, state);

  let roots = Array.isArray(options?.roots) ? options.roots.filter(Boolean).map((p) => path.resolve(p)) : [];
  if (roots.length === 0) {
    const { volumes } = await listAccessibleVolumes({}, adapter);
    roots = volumes.map((v) => v.path);
  }

  const photos = [];
  const inaccessibleDirs = [];
  const cloudSkipped = [];
  const seenInodes = new Set();

  async function walk(dir) {
    if (state.cancelRequested) {
      state.cancelled = true;
      return;
    }
    const base = path.basename(dir);
    if (SKIP_SYSTEM_DIRS.has(dir) || SKIP_SYSTEM_DIRS.has(base)) return;

    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch (err) {
      if (err.code === 'EACCES' || err.code === 'EPERM') {
        inaccessibleDirs.push({ path: dir, code: err.code });
        state.inaccessibleCount = inaccessibleDirs.length;
      }
      return;
    }
    state.scannedDirs += 1;

    for (const entry of entries) {
      if (state.cancelRequested) {
        state.cancelled = true;
        return;
      }
      if (entry.name.startsWith('.') && !entry.name.endsWith('.icloud')) continue;
      const full = path.join(dir, entry.name);

      if (await isCloudEntry(full, entry.name)) {
        cloudSkipped.push({ path: full, reason: 'Bulut yer tutucusu (indirilmedi)' });
        state.cloudSkippedCount = cloudSkipped.length;
        continue;
      }

      if (entry.isSymbolicLink()) continue;

      if (entry.isDirectory()) {
        await walk(full);
        continue;
      }
      if (!entry.isFile()) continue;

      const ext = path.extname(entry.name).toLowerCase();
      if (!PHOTO_EXTS.has(ext)) continue;

      try {
        const st = await fsp.lstat(full);
        // macOS dataless iCloud dosyası kontrolü (blocks === 0 && size > 0)
        if (st.size > 0 && st.blocks === 0 && process.platform === 'darwin' && !options?.allowZeroBlockSynthetic) {
          cloudSkipped.push({ path: full, reason: 'iCloud dataless dosya (indirilmedi)' });
          state.cloudSkippedCount = cloudSkipped.length;
          continue;
        }
        const inodeKey = `${st.dev}:${st.ino}`;
        if (seenInodes.has(inodeKey)) continue;
        seenInodes.add(inodeKey);

        const headBuf = Buffer.alloc(Math.min(4096, st.size));
        if (st.size > 0) {
          const fh = await fsp.open(full, 'r');
          try {
            await fh.read(headBuf, 0, headBuf.length, 0);
          } finally {
            await fh.close();
          }
        }
        const dims = parseImageDimensions(headBuf, ext);
        const sig = st.size > 0 ? await computeSampleSignature(full, st.size) : 'empty';
        const visualKey = adapter && typeof adapter.computePhotoFingerprint === 'function'
          ? await adapter.computePhotoFingerprint(full)
          : null;

        photos.push({
          path: full,
          name: entry.name,
          ext,
          bytes: st.size,
          mtimeMs: st.mtimeMs,
          dev: st.dev,
          width: dims.width,
          height: dims.height,
          sampleSig: sig,
          visualKey,
          normName: normalizePhotoBaseName(entry.name),
        });
        state.scannedFiles = photos.length;
      } catch (err) {
        if (err.code === 'EACCES' || err.code === 'EPERM') {
          inaccessibleDirs.push({ path: full, code: err.code });
          state.inaccessibleCount = inaccessibleDirs.length;
        }
      }
    }
  }

  for (const r of roots) {
    if (state.cancelRequested) {
      state.cancelled = true;
      break;
    }
    await walk(r);
  }

  // Gerçek görsel 64-bit dHash piksel parmak izi çıkarma (macOS ImageIO veya Windows System.Drawing; isimle yanlış eşleme YOK!)
  const fpMap = adapter && typeof adapter.computePhotoFingerprint === 'function'
    ? null
    : (process.platform === 'win32'
      ? await runWindowsPhotoDHashBatch(photos.map((p) => p.path))
      : await runMediaFingerprintBatch('--photo', photos.map((p) => p.path)));

  for (const p of photos) {
    if (fpMap && fpMap.has(p.path)) {
      const fp = fpMap.get(p.path);
      if (fp?.ok && fp.dhash) {
        p.dhash = fp.dhash;
        if (fp.width) p.width = fp.width;
        if (fp.height) p.height = fp.height;
      }
    }
  }

  // Gruplama: Yalnızca gerçek görsel piksel dHash benzerliği (Hamming <= 8) veya birebir dosya içeriği (SHA-256).
  // Dosya adı, boyut veya klasör adıyla ASLA yanlış eşleme yapılmaz!
  const groups = [];
  const visited = new Set();

  // 1) Birebir aynı dosya içeriği (sampleSig + bytes -> tam SHA-256 doğrulama)
  const exactCandidates = new Map();
  for (const p of photos) {
    const key = `${p.sampleSig}:${p.bytes}`;
    if (!exactCandidates.has(key)) exactCandidates.set(key, []);
    exactCandidates.get(key).push(p);
  }
  for (const list of exactCandidates.values()) {
    if (list.length < 2) continue;
    const bySha = new Map();
    for (const p of list) {
      try {
        const sha = await computeFullSha256(p.path);
        if (!bySha.has(sha)) bySha.set(sha, []);
        bySha.get(sha).push(p);
      } catch { /* skip */ }
    }
    for (const [sha, same] of bySha.entries()) {
      if (same.length < 2) continue;
      for (const p of same) visited.add(p.path);
      groups.push({
        groupId: `ph_exact_${sha.slice(0, 8)}`,
        matchType: 'exact_content',
        reason: 'Birebir aynı içerik (SHA-256)',
        items: same.map((p) => ({
          path: p.path, name: p.name, bytes: p.bytes, width: p.width, height: p.height, mtimeMs: p.mtimeMs, dhash: p.dhash || null,
        })),
      });
    }
  }

  // 2) Gerçek görsel piksel dHash benzerliği (yeniden boyutlandırılmış / farklı sıkıştırma aynı kare)
  const withDhash = photos.filter((p) => !visited.has(p.path) && (p.dhash || p.visualKey));
  const usedVisual = new Set();
  for (let i = 0; i < withDhash.length; i++) {
    const a = withDhash[i];
    if (usedVisual.has(a.path)) continue;
    const cluster = [a];
    for (let j = i + 1; j < withDhash.length; j++) {
      const b = withDhash[j];
      if (usedVisual.has(b.path)) continue;
      const match = a.visualKey && b.visualKey
        ? a.visualKey === b.visualKey
        : (a.dhash && b.dhash && hammingDistanceHex64(a.dhash, b.dhash) <= 8);
      if (match) {
        cluster.push(b);
      }
    }
    if (cluster.length >= 2) {
      for (const c of cluster) usedVisual.add(c.path);
      groups.push({
        groupId: `ph_vis_${crypto.createHash('md5').update(a.dhash || a.visualKey).digest('hex').slice(0, 8)}`,
        matchType: 'visual_dhash',
        reason: 'Görsel piksel benzerliği (ImageIO dHash)',
        items: cluster.map((p) => ({
          path: p.path, name: p.name, bytes: p.bytes, width: p.width, height: p.height, mtimeMs: p.mtimeMs, dhash: p.dhash || null,
        })),
      });
    }
  }

  state.groupsFound = groups.length;
  state.status = state.cancelled ? 'cancelled' : 'completed';
  state.finishedAt = Date.now();

  return {
    ok: true,
    jobId,
    status: state.status,
    cancelled: state.cancelled,
    limitRemoved: true,
    roots,
    scannedFiles: state.scannedFiles,
    scannedDirs: state.scannedDirs,
    groups,
    groupCount: groups.length,
    inaccessibleDirs,
    inaccessibleCount: inaccessibleDirs.length,
    cloudSkipped,
    cloudSkippedCount: cloudSkipped.length,
    autoSelectDisabled: true,
    autoDeleteDisabled: true,
  };
}

/* ======================== 4. BENZER VİDEO BULUCU (KARE/ÖRNEK KARŞILAŞTIRMA + TEKNİK BİLGİ) ======================== */

async function probeVideoMeta(filePath, adapter = null) {
  if (adapter && typeof adapter.probeVideo === 'function') {
    return adapter.probeVideo(filePath);
  }
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'error',
      '-select_streams', 'v:0',
      '-show_entries', 'stream=width,height,codec_name,r_frame_rate:format=duration,bit_rate',
      '-of', 'json',
      filePath,
    ], { timeout: 5000 });
    const parsed = JSON.parse(stdout || '{}');
    const stream = parsed.streams?.[0] || {};
    const fmt = parsed.format || {};
    let fps = null;
    if (typeof stream.r_frame_rate === 'string' && stream.r_frame_rate.includes('/')) {
      const [num, den] = stream.r_frame_rate.split('/').map(Number);
      if (den > 0 && num > 0) fps = Math.round((num / den) * 100) / 100;
    }
    return {
      probeAvailable: true,
      durationSec: fmt.duration ? Math.round(Number(fmt.duration) * 10) / 10 : null,
      width: stream.width ? Number(stream.width) : null,
      height: stream.height ? Number(stream.height) : null,
      codec: stream.codec_name || null,
      fps,
      bitrate: fmt.bit_rate ? Number(fmt.bit_rate) : null,
    };
  } catch {
    return {
      probeAvailable: false,
      durationSec: null,
      width: null,
      height: null,
      codec: null,
      fps: null,
      bitrate: null,
    };
  }
}

export async function scanSimilarVideos(options = {}, adapter = null) {
  let roots = Array.isArray(options?.roots) ? options.roots.filter(Boolean).map((p) => path.resolve(p)) : [];
  if (roots.length === 0 && options?.dir) roots = [path.resolve(options.dir)];
  if (roots.length === 0) {
    return { ok: false, error: 'Video taraması için en az bir klasör veya disk seçin.', groups: [] };
  }

  const videos = [];
  const inaccessibleDirs = [];

  async function walk(dir) {
    const base = path.basename(dir);
    if (SKIP_SYSTEM_DIRS.has(dir) || SKIP_SYSTEM_DIRS.has(base)) return;
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch (err) {
      if (err.code === 'EACCES' || err.code === 'EPERM') inaccessibleDirs.push({ path: dir, code: err.code });
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (await isCloudEntry(full, entry.name) || entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        await walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!VIDEO_EXTS.has(ext)) continue;

      try {
        const st = await fsp.lstat(full);
        const sampleSig = st.size > 0 ? await computeSampleSignature(full, st.size) : 'empty';
        const frameHash = adapter && typeof adapter.computeFrameHash === 'function'
          ? await adapter.computeFrameHash(full)
          : null;
        const meta = await probeVideoMeta(full, adapter);
        videos.push({
          path: full,
          name: entry.name,
          ext,
          bytes: st.size,
          mtimeMs: st.mtimeMs,
          sampleSig,
          frameHash,
          normName: normalizePhotoBaseName(entry.name),
          ...meta,
        });
      } catch {
        // skip unreadable file
      }
    }
  }

  for (const r of roots) await walk(r);

  // Desteklenmeyen platformda / yardımcı yoksa boş başarılı sonuç dönme — açıkça unsupported bildir!
  const caps = getRev6Capabilities(options, adapter);
  if ((!adapter || typeof adapter.computeFrameHash !== 'function') && !caps.videoVisual.supported) {
    return {
      ok: false,
      supported: false,
      unsupported: true,
      reason: caps.videoVisual.reason,
      reasonEn: caps.videoVisual.reasonEn,
      roots: [],
      scannedVideos: 0,
      groups: [],
      groupCount: 0,
      inaccessibleDirs: [],
      inaccessibleCount: 0,
      cloudSkipped: [],
      cloudSkippedCount: 0,
    };
  }

  // Gerçek AVFoundation 3-kare dHash + teknik bilgi çıkarma (süre/çözünürlükle yanlış eşleme YOK!)
  const videoFpMap = adapter && typeof adapter.computeFrameHash === 'function'
    ? null
    : await runMediaFingerprintBatch('--video', videos.map((v) => v.path));

  for (const v of videos) {
    if (videoFpMap && videoFpMap.has(v.path)) {
      const fp = videoFpMap.get(v.path);
      if (fp?.ok && Array.isArray(fp.frameHashes) && fp.frameHashes.length > 0) {
        v.frameHashes = fp.frameHashes;
        v.probeAvailable = true;
        if (fp.durationSec != null) v.durationSec = fp.durationSec;
        if (fp.width != null) v.width = fp.width;
        if (fp.height != null) v.height = fp.height;
        if (fp.codec) v.codec = fp.codec;
        if (fp.fps != null) v.fps = fp.fps;
      }
    }
    if (!Array.isArray(v.frameHashes)) v.frameHashes = v.frameHash ? [v.frameHash] : [];
  }

  function videosVisuallyMatch(a, b) {
    if (a.frameHash && b.frameHash) return a.frameHash === b.frameHash;
    if (!a.frameHashes.length || !b.frameHashes.length) return false;
    const pairs = Math.min(a.frameHashes.length, b.frameHashes.length);
    let totalDist = 0;
    for (let k = 0; k < pairs; k++) {
      totalDist += hammingDistanceHex64(a.frameHashes[k], b.frameHashes[k]);
    }
    return (totalDist / pairs) <= 10;
  }

  const groups = [];
  const used = new Set();
  for (let i = 0; i < videos.length; i++) {
    const a = videos[i];
    if (used.has(a.path) || !a.frameHashes.length) continue;
    const cluster = [a];
    for (let j = i + 1; j < videos.length; j++) {
      const b = videos[j];
      if (used.has(b.path) || !b.frameHashes.length) continue;
      if (videosVisuallyMatch(a, b)) cluster.push(b);
    }
    if (cluster.length >= 2) {
      for (const c of cluster) used.add(c.path);
      groups.push({
        groupId: `vid_${crypto.createHash('md5').update(a.frameHashes.join(':')).digest('hex').slice(0, 8)}`,
        reason: 'Görsel kare benzerliği (AVFoundation 3-kare dHash)',
        items: cluster.map((v) => {
          const streamAllowed = caps.mediaStream.supported;
          const streamId = streamAllowed ? registerVerifiedMediaStream(v.path) : null;
          return {
            path: v.path,
            name: v.name,
            bytes: v.bytes,
            durationSec: v.durationSec,
            width: v.width,
            height: v.height,
            codec: v.codec,
            fps: v.fps,
            bitrate: v.bitrate,
            probeAvailable: v.probeAvailable,
            frameCount: v.frameHashes.length,
            streamUrl: streamId ? `/api/rev6/media/stream?id=${streamId}` : null,
            streamUnavailableReason: streamAllowed ? null : caps.mediaStream.reason,
          };
        }),
      });
    }
  }

  return {
    ok: true,
    roots,
    scannedVideos: videos.length,
    groups,
    groupCount: groups.length,
    inaccessibleDirs,
    autoSelectDisabled: true,
    autoDeleteDisabled: true,
  };
}

/* ======================== 5. DİSKLER ARASI BİREBİR KOPYALAR (3 AŞAMALI + 1 KOPYA KORUMA) ======================== */

export async function scanCrossDiskDuplicates(options = {}, adapter = null) {
  const roots = Array.isArray(options?.roots) ? options.roots.filter(Boolean).map((p) => path.resolve(p)) : [];
  if (roots.length < 2) {
    return {
      ok: false,
      error: 'Diskler arası kopya taraması için en az iki klasör veya disk seçilmelidir.',
      groups: [],
    };
  }
  const minBytes = Math.max(1, Number(options?.minBytes ?? 1));
  const files = [];
  const inaccessibleDirs = [];

  async function walk(dir, rootLabel, rootIndex) {
    const base = path.basename(dir);
    if (SKIP_SYSTEM_DIRS.has(dir) || SKIP_SYSTEM_DIRS.has(base)) return;
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch (err) {
      if (err.code === 'EACCES' || err.code === 'EPERM') inaccessibleDirs.push({ path: dir, code: err.code });
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (await isCloudEntry(full, entry.name) || entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        await walk(full, rootLabel, rootIndex);
        continue;
      }
      if (!entry.isFile()) continue;
      try {
        const st = await fsp.lstat(full);
        if (st.size < minBytes) continue;
        files.push({
          path: full,
          name: entry.name,
          bytes: st.size,
          mtimeMs: st.mtimeMs,
          dev: st.dev,
          volumeName: rootLabel,
          rootIndex,
        });
      } catch {
        // skip
      }
    }
  }

  for (let i = 0; i < roots.length; i++) {
    const label = path.basename(roots[i]) || roots[i];
    await walk(roots[i], label, i);
  }

  // Aşama 1: Boyut
  const bySize = new Map();
  for (const f of files) {
    if (!bySize.has(f.bytes)) bySize.set(f.bytes, []);
    bySize.get(f.bytes).push(f);
  }

  // Aşama 2: Kısmi hash
  const byPartial = new Map();
  let stage1Candidates = 0;
  for (const list of bySize.values()) {
    if (list.length < 2) continue;
    const distinctRoots = new Set(list.map((x) => x.rootIndex));
    if (distinctRoots.size < 2) continue;
    stage1Candidates += list.length;
    for (const f of list) {
      try {
        const psig = await computeSampleSignature(f.path, f.bytes);
        const key = `${f.bytes}:${psig}`;
        if (!byPartial.has(key)) byPartial.set(key, []);
        byPartial.get(key).push(f);
      } catch {
        // skip
      }
    }
  }

  // Aşama 3: Tam SHA-256
  const bySha = new Map();
  let stage2Candidates = 0;
  for (const list of byPartial.values()) {
    if (list.length < 2) continue;
    const distinctRoots = new Set(list.map((x) => x.rootIndex));
    if (distinctRoots.size < 2) continue;
    stage2Candidates += list.length;
    for (const f of list) {
      try {
        const sha256 = await computeFullSha256(f.path);
        if (!bySha.has(sha256)) bySha.set(sha256, []);
        bySha.get(sha256).push(f);
      } catch {
        // skip
      }
    }
  }

  const groups = [];
  let wastedBytes = 0;
  for (const [sha256, list] of bySha.entries()) {
    const distinctRoots = new Set(list.map((x) => x.rootIndex));
    if (distinctRoots.size < 2) continue;
    const groupWasted = list[0].bytes * (list.length - 1);
    wastedBytes += groupWasted;
    groups.push({
      groupId: `xd_${sha256.slice(0, 10)}`,
      sha256,
      bytes: list[0].bytes,
      wastedBytes: groupWasted,
      mustKeepAtLeastOne: true,
      defaultKeepPath: list[0].path,
      files: list,
    });
  }

  return {
    ok: true,
    roots,
    scannedFiles: files.length,
    groups,
    groupCount: groups.length,
    wastedBytes,
    inaccessibleDirs,
    stages: {
      stage1SizeCandidates: stage1Candidates,
      stage2PartialCandidates: stage2Candidates,
      stage3VerifiedGroups: groups.length,
    },
    mustKeepAtLeastOne: true,
  };
}

let lastSsdBenchmarkResult = null;

export async function runSsdBenchmark(options = {}, adapter = null) {
  if (options?.confirmed !== true) {
    return {
      ok: false,
      requiresConfirmation: true,
      reason: 'SSD hız testi yalnızca açık kullanıcı onayı (confirmed: true) ile başlatılır.',
    };
  }

  const targetDir = options?.targetDir ? path.resolve(options.targetDir) : null;
  if (!targetDir || !fs.existsSync(targetDir)) {
    return { ok: false, reason: 'Geçerli bir hedef klasör veya SSD seçilmelidir.' };
  }

  const settings = loadSettings();
  const isIsolated = process.env.OER_MAC25_ISOLATED === '1';
  // Güvenlik: istemciden gelen options.allowSyntheticDir asla izole korumayı aşamaz; yalnızca dahili test adaptörü izin verebilir
  const internalTestBypass = Boolean(adapter && adapter.__internalAllowSyntheticTest === true);
  if ((isIsolated || settings.dryRunMode) && !internalTestBypass) {
    return {
      ok: false,
      isolated: isIsolated,
      dryRun: Boolean(settings.dryRunMode),
      reason: 'İzole Mac25 veya Simülasyon kipinde gerçek disk üzerinde SSD hız testi başlatılmaz.',
    };
  }

  // Sınırlı dosya boyutu: 1 MB – 256 MB (varsayılan 32 MB)
  const sizeMb = Math.max(1, Math.min(256, Number(options?.sizeMb ?? 32)));
  const testBytes = sizeMb * 1024 * 1024;
  const minRequiredFreeBytes = Math.max(512 * 1024 * 1024, testBytes * 4);

  let freeBytes;
  if (adapter && typeof adapter.getFreeBytes === 'function') {
    freeBytes = await adapter.getFreeBytes(targetDir);
  } else {
    const sfs = await fsp.statfs(targetDir);
    freeBytes = Number(sfs.bavail) * Number(sfs.bsize);
  }

  if (freeBytes < minRequiredFreeBytes) {
    return {
      ok: false,
      insufficientSpace: true,
      freeBytes,
      minRequiredFreeBytes,
      reason: `Boş alan koruması: SSD testi için en az ${Math.round(minRequiredFreeBytes / (1024 * 1024))} MB boş alan gerekir.`,
    };
  }

  const tempFile = path.join(targetDir, `.oer-ssd-bench-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.tmp`);
  let cleanedUp = false;

  try {
    const chunk = crypto.randomBytes(1024 * 1024); // 1 MB tek parça (düşük RAM)
    const writeStart = process.hrtime.bigint();
    const fh = await fsp.open(tempFile, 'w');
    try {
      for (let i = 0; i < sizeMb; i++) {
        await fh.write(chunk, 0, chunk.length, null);
      }
      await fh.sync();
    } finally {
      await fh.close();
    }
    const writeSec = Math.max(0.001, Number(process.hrtime.bigint() - writeStart) / 1e9);

    const readStart = process.hrtime.bigint();
    const rf = await fsp.open(tempFile, 'r');
    try {
      const readBuf = Buffer.allocUnsafe(1024 * 1024);
      for (let i = 0; i < sizeMb; i++) {
        await rf.read(readBuf, 0, readBuf.length, null);
      }
    } finally {
      await rf.close();
    }
    const readSec = Math.max(0.001, Number(process.hrtime.bigint() - readStart) / 1e9);

    const result = {
      ok: true,
      targetDir,
      sizeMb,
      writeMBps: Math.round((sizeMb / writeSec) * 10) / 10,
      readMBps: Math.round((sizeMb / readSec) * 10) / 10,
      freeBytesBefore: freeBytes,
      tempFile,
      cleanedUp: true,
      measuredAt: Date.now(),
    };
    lastSsdBenchmarkResult = {
      measured: true,
      targetDir: result.targetDir,
      writeMBps: result.writeMBps,
      readMBps: result.readMBps,
      measuredAt: result.measuredAt,
    };
    return result;
  } catch (err) {
    return {
      ok: false,
      targetDir,
      reason: `SSD hız testi başarısız oldu: ${err.message}`,
      cleanedUp: false,
    };
  } finally {
    try {
      if (fs.existsSync(tempFile)) {
        await fsp.unlink(tempFile);
      }
      cleanedUp = !fs.existsSync(tempFile);
    } catch {
      cleanedUp = false;
    }
  }
}

/* ======================== 7. KURGUYA HAZIRLAN (TEK DÜĞME SALT-OKUNUR ANALİZ) ======================== */

async function listHeavyUserApps(adapter = null, options = {}) {
  if (adapter && typeof adapter.listRunningApps === 'function') {
    return adapter.listRunningApps();
  }
  const targetPlat = options?.platform || process.platform;
  if (targetPlat === 'win32') {
    try {
      const psCmd = 'Get-Process | Group-Object ProcessName | ForEach-Object { [PSCustomObject]@{ name = $_.Name; memBytes = ($_.Group | Measure-Object WorkingSet64 -Sum).Sum } } | Where-Object { $_.memBytes -ge 157286400 } | Sort-Object memBytes -Descending | Select-Object -First 12 | ConvertTo-Json -Compress';
      const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psCmd], { timeout: 6000 });
      const parsed = JSON.parse(stdout || '[]');
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      return arr
        .filter((x) => x && x.name && Number(x.memBytes) >= 150 * 1024 * 1024)
        .filter((x) => !/^(System|Idle|Memory Compression|svchost|explorer|dwm|csrss|OER Temizlik Robotu|electron|node)$/i.test(x.name))
        .map((x) => ({ name: String(x.name), memBytes: Number(x.memBytes) }))
        .slice(0, 8);
    } catch {
      return [];
    }
  }
  if (targetPlat !== 'darwin') return [];
  try {
    const { stdout } = await execFileAsync('/bin/ps', ['-axo', 'rss=,comm='], { timeout: 4000 });
    const map = new Map();
    for (const line of stdout.split(/\r?\n/)) {
      const m = line.trim().match(/^(\d+)\s+(.+)$/);
      if (!m) continue;
      const rssBytes = Number(m[1]) * 1024;
      const name = path.basename(m[2]);
      if (/^(kernel_task|WindowServer|launchd|Finder|Dock|loginwindow|SystemUIServer|OERTemizlikRobotu|node)$/i.test(name)) continue;
      map.set(name, (map.get(name) || 0) + rssBytes);
    }
    return Array.from(map.entries())
      .map(([name, memBytes]) => ({ name, memBytes }))
      .filter((x) => x.memBytes >= 150 * 1024 * 1024)
      .sort((a, b) => b.memBytes - a.memBytes)
      .slice(0, 8);
  } catch {
    return [];
  }
}

export async function prepareForEditing(options = {}, adapter = null) {
  const [ram, adobeAge, renderLock, runningApps, diskMap] = await Promise.all([
    getRamStatus(adapter),
    scanAdobeCacheAge({}, adapter),
    getRenderLockStatus(adapter),
    listHeavyUserApps(adapter, options),
    mapKurguDisks({
      sourcePath: options?.sourcePath || os.homedir(),
      cachePath: options?.cachePath || os.homedir(),
      outputPath: options?.outputPath || os.homedir(),
    }, adapter),
  ]);

  const renderDisk = diskMap?.roles?.output || null;
  const renderSpaceFreeBytes = renderDisk?.freeBytes ?? null;
  const ssdPerformance = lastSsdBenchmarkResult
    ? { ...lastSsdBenchmarkResult }
    : { measured: false, writeMBps: null, readMBps: null, note: 'SSD hız ölçümü yapılmadı — hız tahmini üretilmez.' };
  const recommendations = [];

  if (ram.memoryPressure !== 'normal') {
    recommendations.push({
      id: 'ram_pressure',
      severity: 'warn',
      title: 'Bellek baskısı yüksek',
      detail: 'Gereksiz açık uygulamaları kapatmanız veya izinli RAM boşaltma akışını çalıştırmanız önerilir.',
      actionView: 'rev4-ram',
      actionType: 'ram_free',
      selectable: true,
      isolatedBlocked: process.env.OER_MAC25_ISOLATED === '1' || ram.requiresPrivilege,
    });
  }
  if (runningApps.length > 0) {
    recommendations.push({
      id: 'heavy_apps',
      severity: 'info',
      title: `${runningApps.length} yoğun bellek kullanan uygulama açık`,
      detail: 'Uygulamalar asla zorla kapatılmaz; listeden inceleyip elle kapatabilirsiniz.',
      actionView: 'apps',
      actionType: 'inspect',
      selectable: false,
    });
  }
  if ((adobeAge.totalBytes || 0) > 1024 * 1024 * 1024) {
    recommendations.push({
      id: 'adobe_cache',
      severity: 'info',
      title: 'Adobe medya önbelleği incelenebilir',
      detail: 'Aktif projeler korunur; yalnızca onayınızla kullanılmayan önbellekleri Çöp Kutusuna taşıyabilirsiniz.',
      actionView: 'caches-reset',
      actionType: 'caches_reset',
      selectable: true,
      isolatedBlocked: process.env.OER_MAC25_ISOLATED === '1',
    });
  }
  if (diskMap.sameDeviceAsSource) {
    recommendations.push({
      id: 'disk_collision',
      severity: 'warn',
      title: 'Kaynak ve önbellek aynı fiziksel diskte',
      detail: 'Önbelleği ayrı bir hızlı SSD’ye taşımak kurgu akıcılığını artırabilir.',
      actionView: 'rev4-disks',
      actionType: 'inspect',
      selectable: false,
    });
  }
  if (renderSpaceFreeBytes !== null && renderSpaceFreeBytes < 20 * 1024 * 1024 * 1024) {
    recommendations.push({
      id: 'low_render_space',
      severity: 'danger',
      title: 'Render çıkış diskinde boş alan 20 GB altında',
      detail: 'Export öncesi çıktı diskinde yer açmanız önerilir.',
      actionView: 'spacelens',
      actionType: 'inspect',
      selectable: false,
    });
  }

  return {
    ok: true,
    readOnly: true,
    noAutoActions: true,
    isolated: process.env.OER_MAC25_ISOLATED === '1',
    ram,
    heavyApps: runningApps,
    adobeCache: {
      totalBytes: adobeAge.totalBytes || 0,
      itemCount: adobeAge.itemCount || 0,
      projectLinkUncertain: true,
    },
    renderLock,
    diskMap,
    renderDisk: renderDisk ? {
      path: renderDisk.path,
      dev: renderDisk.dev,
      freeBytes: renderDisk.freeBytes,
      totalBytes: renderDisk.totalBytes,
    } : null,
    renderSpaceFreeBytes,
    ssdPerformance,
    recommendations,
  };
}

/* ======================== 8. ESKİ RENDER ADAYLARI + YEREL ASİSTAN ======================== */

export async function scanOldRenderCandidates(options = {}, adapter = null) {
  const dir = options?.dir ? path.resolve(options.dir) : null;
  if (!dir || !fs.existsSync(dir)) {
    return { ok: false, error: 'Eski render taraması için geçerli bir klasör seçin.', candidates: [], protectedItems: [] };
  }
  const minAgeDays = Math.max(0, Number(options?.minAgeDays ?? 14));
  const now = Number(options?.nowMs ?? Date.now());
  const candidates = [];
  const protectedItems = [];
  const inaccessibleDirs = [];

  async function walk(cur) {
    let entries;
    try {
      entries = await fsp.readdir(cur, { withFileTypes: true });
    } catch (err) {
      if (err.code === 'EACCES' || err.code === 'EPERM') inaccessibleDirs.push({ path: cur, code: err.code });
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(cur, entry.name);
      if (await isCloudEntry(full, entry.name) || entry.isSymbolicLink()) continue;

      if (entry.isDirectory()) {
        if (RENDER_PROTECTED_DIR_RE.test(full)) {
          protectedItems.push({ path: full, name: entry.name, reason: 'Kaynak medya / proxy / LUT / otomatik kayıt klasörü korunuyor' });
          continue;
        }
        await walk(full);
        continue;
      }
      if (!entry.isFile()) continue;

      const ext = path.extname(entry.name).toLowerCase();
      if (RENDER_PROTECTED_EXTS.has(ext)) {
        protectedItems.push({ path: full, name: entry.name, reason: `Proje veya kaynak dosya (${ext}) korunuyor` });
        continue;
      }
      if (!VIDEO_EXTS.has(ext)) continue;

      const inRenderDir = RENDER_CANDIDATE_DIR_RE.test(full);
      const hasRenderName = RENDER_CANDIDATE_NAME_RE.test(entry.name);
      if (!inRenderDir && !hasRenderName) {
        protectedItems.push({ path: full, name: entry.name, reason: 'Render/çıktı klasörü dışında — kaynak video olabileceği için korundu' });
        continue;
      }

      try {
        const st = await fsp.lstat(full);
        const ageDays = Math.floor(Math.max(0, now - st.mtimeMs) / (24 * 60 * 60 * 1000));
        if (ageDays < minAgeDays) continue;
        candidates.push({
          path: full,
          name: entry.name,
          bytes: st.size,
          ageDays,
          mtimeMs: st.mtimeMs,
          reason: inRenderDir ? 'Render/çıktı klasöründe eski dosya' : 'Render/taslak adlandırmalı eski dosya',
        });
      } catch {
        // skip
      }
    }
  }

  await walk(dir);
  candidates.sort((a, b) => b.bytes - a.bytes);

  return {
    ok: true,
    dir,
    minAgeDays,
    candidates,
    candidateCount: candidates.length,
    totalCandidateBytes: candidates.reduce((s, c) => s + c.bytes, 0),
    protectedItems,
    protectedCount: protectedItems.length,
    inaccessibleDirs,
    autoDeleteDisabled: true,
  };
}

export async function getAssistantInsights(options = {}, adapter = null) {
  const [stats, ram, renderLock, adobeAge] = await Promise.all([
    adapter?.getSystemStats ? adapter.getSystemStats() : platform.getSystemStats(),
    getRamStatus(adapter),
    getRenderLockStatus(adapter),
    scanAdobeCacheAge({}, adapter),
  ]);

  const findings = [];

  if (typeof stats?.diskPercent === 'number' && stats.diskPercent >= 80) {
    findings.push({
      id: 'disk_high',
      severity: stats.diskPercent >= 90 ? 'danger' : 'warn',
      title: `Başlangıç diski %${stats.diskPercent} dolu`,
      explanation: 'Disk doluluğu %80 üzerinde. Büyük dosyaları ve klasör dağılımını Alan Merceği ile inceleyebilirsiniz.',
      actionLabel: 'Alan Merceğini Aç',
      actionView: 'spacelens',
    });
  } else if (typeof stats?.diskPercent === 'number') {
    findings.push({
      id: 'disk_ok',
      severity: 'ok',
      title: `Başlangıç diski dengeli (%${stats.diskPercent} dolu)`,
      explanation: 'Acil disk baskısı yok; yalnızca ihtiyaç varsa kategorileri tek tek inceleyin.',
      actionLabel: 'Genel Bakış',
      actionView: 'smart',
    });
  }

  if (ram.memoryPressure !== 'normal') {
    findings.push({
      id: 'ram_warn',
      severity: 'warn',
      title: `Bellek baskısı: ${String(ram.memoryPressure).toUpperCase()}`,
      explanation: 'Takas kullanımı artmış olabilir. 60 sn yerel performans kaydı ile hangi uygulamanın bellek tuttuğunu görün.',
      actionLabel: 'RAM & 60 sn Performans',
      actionView: 'rev4-ram',
    });
  }

  if (renderLock.locked) {
    findings.push({
      id: 'render_lock',
      severity: 'warn',
      title: 'Kurgu / Render uygulaması açık (Temizlik Kilitli)',
      explanation: `Aktif süreçler: ${(renderLock.activeEditors || []).join(', ')}. Veri güvenliği için önbellek silme kilitlidir.`,
      actionLabel: 'Disk & Render Kilidi',
      actionView: 'rev4-disks',
    });
  }

  if ((adobeAge.totalBytes || 0) > 0) {
    findings.push({
      id: 'adobe_age',
      severity: 'info',
      title: `${adobeAge.itemCount} Adobe önbellek öğesi ölçüldü`,
      explanation: 'Proje bağı belirsiz olduğundan otomatik silme yapılmaz; yaş ve boyutları inceleyebilirsiniz.',
      actionLabel: 'Adobe Önbellek Yaşı',
      actionView: 'rev4-disks',
    });
  }

  findings.push({
    id: 'duplicates_tip',
    severity: 'info',
    title: 'Benzer Fotoğraf, Video ve Diskler Arası Kopyalar',
    explanation: 'Yerel taramalar hiçbir dosyayı otomatik silmez; her grupta en az bir kopya korunur.',
    actionLabel: 'Büyük & Kopyalar',
    actionView: 'large',
  });

  return {
    ok: true,
    localOnly: true,
    noAutoActions: true,
    generatedAt: Date.now(),
    findings,
  };
}
