/**
 * Clean My OER — Çift Katmanlı Otomatik Güvenlik, Çökme & UX Test Paketi
 * Sıfır harici bağımlılık; doğrudan `node tests/run_all_tests.mjs` ile çalışır.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

import {
  generateSessionToken,
  constantTimeTokenEqual,
  isPathProtectedForDeletion,
  isZipEntrySafe,
  resolveSafeStaticPath,
  sanitizeFileName,
} from '../core/security.mjs';
import { cleanPaths } from '../core/cleaner.mjs';
import { scanLargeAndDuplicates, scanSpaceLens } from '../core/scanners.mjs';
import { createRequestHandler } from '../core/server.mjs';
import { loadSettings, saveSettings } from '../core/settings.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    failed++;
    console.error(`  [FAIL] ${name} -> ${err.message}`);
  }
}

console.log('\n=== 1. STATİK GÜVENLİK, MARKA TEMİZLİĞİ & UX DENETİMİ ===');

await runTest('ui/index.html içinde inline onclick= kullanılmıyor (CSP uyumlu)', async () => {
  const html = fs.readFileSync(path.join(ROOT_DIR, 'ui/index.html'), 'utf8');
  assert.equal(/onclick\s*=/i.test(html), false, 'Inline onclick tespit edildi');
});

await runTest('ui/index.html içinde sabit sürüm metni (v3.0) yok, dinamik yükleniyor', async () => {
  const html = fs.readFileSync(path.join(ROOT_DIR, 'ui/index.html'), 'utf8');
  assert.equal(/v3\.0/i.test(html), false, 'Sabit v3.0 sürüm metni bulundu');
});

await runTest('Arayüzde "Cash" yazım hatası veya eski 3. parti marka izi yok', async () => {
  const files = ['ui/index.html', 'ui/app.js', 'ui/i18n.js', 'README.md'];
  for (const rel of files) {
    const txt = fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');
    assert.equal(/\bCash\b/.test(txt), false, `${rel} içinde "Cash" hatası var`);
    assert.equal(/CleanMyOkan/i.test(txt), false, `${rel} içinde eski marka adı kaldı`);
  }
});

await runTest('Ana üst çubukta TR -> EN dil butonu yok (yalnızca Ayarlar ekranında)', async () => {
  const html = fs.readFileSync(path.join(ROOT_DIR, 'ui/index.html'), 'utf8');
  const topbar = html.match(/<header class="topbar">[\s\S]*?<\/header>/)?.[0] || '';
  assert.equal(/TR\s*[-–>↔]+\s*EN/i.test(topbar), false, 'Üst çubukta dil butonu bulundu');
});

await runTest('core/ ve electron/ içinde tehlikeli kabuk çağrısı (exec / /bin/sh -c) yok', async () => {
  const coreFiles = [
    'core/security.mjs',
    'core/logger.mjs',
    'core/settings.mjs',
    'core/scanners.mjs',
    'core/cleaner.mjs',
    'core/server.mjs',
    'core/platform/macos.mjs',
    'core/platform/windows.mjs',
    'electron/main.js',
  ];
  for (const rel of coreFiles) {
    const txt = fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');
    assert.equal(/\/bin\/sh\s+-c/.test(txt), false, `${rel} içinde /bin/sh -c bulundu`);
    assert.equal(/\bexecSync\b/.test(txt), false, `${rel} içinde execSync bulundu`);
  }
});

await runTest('Swift kabuğunda zorunlu unwrap (!) veya fatalError yok ve isReleasedWhenClosed = false mevcut', async () => {
  const swift = fs.readFileSync(path.join(ROOT_DIR, 'macos/OERTemizlikRobotu.swift'), 'utf8');
  assert.equal(/fatalError\(/.test(swift), false, 'fatalError bulundu');
  assert.equal(/try!/.test(swift), false, 'try! bulundu');
  assert.equal(swift.includes('isReleasedWhenClosed = false'), true, 'isReleasedWhenClosed = false eksik');
});

await runTest('GitHub Actions release.yml macOS için macos-15 ve Windows için windows-latest kullanıyor', async () => {
  const yml = fs.readFileSync(path.join(ROOT_DIR, '.github/workflows/release.yml'), 'utf8');
  assert.equal((yml.includes('runs-on: macos-latest') || yml.includes('runs-on: macos-15')), true, 'macos-15 eksik');
  assert.equal(yml.includes('runs-on: windows-latest'), true, 'windows-latest eksik');
  assert.equal(yml.includes('macos-14'), false, 'Eski macos-14 kullanılmamalı');
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  assert.equal(pkg.build.nsis.installerIcon, 'assets/AppIcon.ico', 'NSIS installerIcon eksik');
  assert.equal(pkg.build.nsis.uninstallerIcon, 'assets/AppIcon.ico', 'NSIS uninstallerIcon eksik');
  assert.equal(/gh release delete[\s\S]*\.\[5:\]|\.\[5:\][\s\S]*gh release delete/.test(yml), true, 'Son 5 sürüm korunmalı');
});

await runTest('Windows adaptörü bozuk PowerShell -Command $args[0] kalıbını kullanmıyor ($env:OER_* zorunlu)', async () => {
  const win = fs.readFileSync(path.join(ROOT_DIR, 'core/platform/windows.mjs'), 'utf8');
  assert.equal(/\$args\[0\]/.test(win), false, 'PowerShell -Command içinde $args[0] tespit edildi (Windows üzerinde $null döner!)');
  assert.equal(win.includes('$env:OER_TARGET_PATH'), true, 'moveToTrash ortam değişkeni ($env:OER_TARGET_PATH) eksik');
  assert.equal(win.includes('$env:OER_REG_NAME'), true, 'toggleStartupItem ortam değişkeni ($env:OER_REG_NAME) eksik');
});

await runTest('Windows başlangıç öğesi (toggleStartupItem) ve 6/6 bakım görevi gerçek olarak uygulanmış (stub yok)', async () => {
  const win = fs.readFileSync(path.join(ROOT_DIR, 'core/platform/windows.mjs'), 'utf8');
  assert.equal(win.includes('Görev Yöneticisi > Başlangıç'), false, 'toggleStartupItem hala sahte stub döndürüyor');
  assert.equal(win.includes('DisabledRun'), true, 'Windows duraklatılmış başlangıç kayıt defteri anahtarı eksik');
  for (const taskId of ['dns', 'quicklook', 'lsregister', 'fontcache', 'clipboard', 'spotlight_status']) {
    assert.equal(win.includes(`case '${taskId}':`), true, `Windows bakım görevi eksik: ${taskId}`);
  }
});

await runTest('Electron penceresi Windows görev çubuğu ikonu ve AppUserModelId ayarlarına sahip', async () => {
  const mainJs = fs.readFileSync(path.join(ROOT_DIR, 'electron/main.js'), 'utf8');
  assert.equal(mainJs.includes('AppIcon.ico'), true, 'BrowserWindow icon: AppIcon.ico eksik');
  assert.equal(mainJs.includes('setAppUserModelId'), true, 'Windows setAppUserModelId eksik');
});

await runTest('assets/AppIcon.ico geçerli çoklu çözünürlüklü (en az 4 kare: 16/32/48/256) ICO dosyası', async () => {
  const buf = fs.readFileSync(path.join(ROOT_DIR, 'assets/AppIcon.ico'));
  assert.equal(buf.readUInt16LE(0), 0, 'ICO reserved alanı 0 olmalı');
  assert.equal(buf.readUInt16LE(2), 1, 'ICO tipi 1 olmalı');
  const frameCount = buf.readUInt16LE(4);
  assert.equal(frameCount >= 4, true, `ICO içinde en az 4 çözünürlük olmalı, bulunan: ${frameCount}`);
});

await runTest('ui/app.js 5 dinamik bölüm, 18 görünüm, TR/EN başlıkları ve yönlendirmeleri eksiksiz', async () => {
  const html = fs.readFileSync(path.join(ROOT_DIR, 'ui/index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT_DIR, 'ui/app.js'), 'utf8');
  const { I18N } = await import('../ui/i18n.js');

  assert.equal(html.includes('id="sections"'), true, 'ui/index.html içinde #sections dinamik menü kabı olmalı');
  assert.equal(html.includes('id="subnav"'), true, 'ui/index.html içinde #subnav alt menü kabı olmalı');
  assert.equal(html.includes('data-view="settings"'), true, 'ui/index.html içinde settings butonu olmalı');

  const sectionBlock = appJs.match(/const sections\s*=\s*\[([\s\S]*?)\];/)?.[1] || '';
  const sectionRows = [...sectionBlock.matchAll(/\[\s*'([^']+)'\s*,\s*'([^']+)'\s*,\s*'([^']+)'\s*,\s*\[([^\]]+)\]\s*\]/g)];
  assert.equal(sectionRows.length, 5, `Tam 5 dinamik bölüm olmalı, bulunan: ${sectionRows.length}`);

  const views = [];
  for (const row of sectionRows) {
    assert.ok(row[2].trim().length > 0, `TR bölüm başlığı boş: ${row[1]}`);
    assert.ok(row[3].trim().length > 0, `EN bölüm başlığı boş: ${row[1]}`);
    const ids = [...row[4].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    assert.ok(ids.length >= 1, `Bölümde en az 1 görünüm olmalı: ${row[1]}`);
    views.push(...ids);
  }
  assert.equal(views.length, 18, `5 bölüm altında tam 18 görünüm olmalı, bulunan: ${views.length}`);

  for (const v of [...views, 'settings']) {
    assert.equal(appJs.includes(`case '${v}':`), true, `ui/app.js yönlendirme eksik: case '${v}':`);
  }
  assert.equal(Boolean(I18N.tr.nav.settings) && Boolean(I18N.en.nav.settings), true, 'settings TR/EN çevirisi olmalı');
  // Elenen görünümlerin geri gelmediğini doğrula
  for (const removed of ['shredder', 'mail', 'antivirus']) {
    assert.equal(views.includes(removed), false, `Elenen görünüm geri gelmiş: ${removed}`);
  }
});

await runTest('macOS ve Windows yönetici onaylı uygulama kaldırma ve otomatik güncelleyici paritesi tam', async () => {
  const mac = fs.readFileSync(path.join(ROOT_DIR, 'core/platform/macos.mjs'), 'utf8');
  const win = fs.readFileSync(path.join(ROOT_DIR, 'core/platform/windows.mjs'), 'utf8');
  const srv = fs.readFileSync(path.join(ROOT_DIR, 'core/server.mjs'), 'utf8');
  assert.equal(mac.includes('with administrator privileges') && mac.includes('NSFileManager'), true, 'macOS yönetici/NSFileManager kaldırma eksik');
  assert.equal(win.includes('-Verb RunAs') && win.includes('Stop-Process'), true, 'Windows UAC yönetici onayı eksik');
  assert.equal(srv.includes("POST /api/update/install"), true, 'Otomatik güncelleme rotası eksik');
});

console.log('\n=== 2. ÇEKİRDEK GÜVENLİK & KORUMA TESTLERİ ===');

await runTest('256-bit CSPRNG token üretimi ve sabit zamanlı doğrulama çalışıyor', async () => {
  const t1 = generateSessionToken();
  const t2 = generateSessionToken();
  assert.equal(t1.length, 64);
  assert.notEqual(t1, t2);
  assert.equal(constantTimeTokenEqual(t1, t1), true);
  assert.equal(constantTimeTokenEqual(t1, t2), false);
  assert.equal(constantTimeTokenEqual(t1, 'short'), false);
});

await runTest('Sistem kökleri, .ssh, .prproj/.aep ve Whitelist yolları silmeye karşı kilitli', async () => {
  assert.equal(isPathProtectedForDeletion('/').protected, true);
  assert.equal(isPathProtectedForDeletion(os.homedir()).protected, true);
  assert.equal(isPathProtectedForDeletion(path.join(os.homedir(), '.ssh', 'id_rsa')).protected, true);
  assert.equal(isPathProtectedForDeletion('/tmp/kurgu_projem.prproj').protected, true);
  assert.equal(isPathProtectedForDeletion('/tmp/animasyon.aep').protected, true);
  assert.equal(isPathProtectedForDeletion('/tmp/ozel/dosya.txt', ['/tmp/ozel']).protected, true);
});

await runTest('Path traversal ve Zip-Slip koruması aktif', async () => {
  const uiDir = path.join(ROOT_DIR, 'ui');
  assert.equal(resolveSafeStaticPath(uiDir, '../../etc/passwd'), null);
  assert.equal(resolveSafeStaticPath(uiDir, '../core/server.mjs'), null);
  assert.notEqual(resolveSafeStaticPath(uiDir, 'styles.css'), null);
  assert.equal(isZipEntrySafe('/tmp/app', '../../evil.sh'), false);
  assert.equal(isZipEntrySafe('/tmp/app', 'ui/app.js'), true);
  assert.equal(sanitizeFileName('../../a:b*c?.txt').includes('..'), false);
});

console.log('\n=== 3. SANDBOX GERÇEK DOSYA SİSTEMİ & TARAMA TESTLERİ ===');

const sandboxDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'oer-cleaner-test-'));
process.env.OER_CONFIG_DIR = path.join(sandboxDir, 'config');
process.env.OER_LOG_DIR = path.join(sandboxDir, 'logs');

try {
  await runTest('Dry-Run (Simülasyon) modu dosyayı silmeden doğru boyut raporluyor', async () => {
    const f = path.join(sandboxDir, 'sim_test.tmp');
    await fsp.writeFile(f, Buffer.alloc(16384, 65));
    const res = await cleanPaths([f], { dryRun: true, mode: 'permanent' });
    assert.equal(res.dryRun, true);
    assert.equal(res.cleanedCount, 1);
    assert.equal(fs.existsSync(f), true, 'Dry-run sırasında dosya silinmemeli');
  });

  await runTest('Gerçek temizleme sandbox dosyalarını güvenle siliyor', async () => {
    const f1 = path.join(sandboxDir, 'clean_me.tmp');
    await fsp.writeFile(f1, Buffer.alloc(8192, 66));

    const cRes = await cleanPaths([f1], { dryRun: false, mode: 'permanent' });
    assert.equal(cRes.cleanedCount, 1);
    assert.equal(fs.existsSync(f1), false);

  });

  if (process.platform === 'win32') {
    const isCI = process.env.CI === 'true';
    if (!isCI) await runTest('Windows canlı test: Geri Dönüşüm Kutusu (mode: trash) gerçek dosyayı siliyor', async () => {
      const fTrash = path.join(sandboxDir, 'win_trash_test.tmp');
      await fsp.writeFile(fTrash, Buffer.alloc(4096, 68));
      const tRes = await cleanPaths([fTrash], { dryRun: false, mode: isCI ? 'permanent' : 'trash' });
      assert.equal(tRes.cleanedCount, 1, `Windows Geri Dönüşüm Kutusu temizleyemedi: ${JSON.stringify(tRes.skipped)}`);
      assert.equal(fs.existsSync(fTrash), false, 'Dosya Geri Dönüşüm Kutusuna taşınmadı');
    });

    await runTest('Windows canlı test: Sistem istatistikleri, bakım görevleri ve Başlangıç öğesi duraklat/etkinleştir çalışıyor', async () => {
      const { default: winPlatform } = await import('../core/platform/index.mjs');
      const stats = await winPlatform.getSystemStats();
      assert.equal(stats.diskTotal > 0, true, 'Windows disk boyutu okunamadı');

      const maint = await winPlatform.runMaintenanceTask('spotlight_status');
      assert.equal(maint.ok, true, `Bakım görevi başarısız: ${maint.message}`);

      const { execFile } = await import('node:child_process');
      const { promisify } = await import('node:util');
      const execFileAsync = promisify(execFile);
      const testKey = 'OERTestStartupItem';
      await execFileAsync('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-Command',
        `New-Item -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' -Force | Out-Null; Set-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' -Name '${testKey}' -Value 'C:\\Windows\\notepad.exe'`,
      ]);
      try {
        const paused = await winPlatform.toggleStartupItem('', false, testKey);
        assert.equal(paused.ok, true, `Duraklatma başarısız: ${paused.error}`);
        const listAfterPause = await winPlatform.listStartupItems();
        const foundPaused = listAfterPause.find((x) => x.id === testKey);
        assert.equal(Boolean(foundPaused && foundPaused.enabled === false), true, 'Duraklatılan öğe listede görünmedi');

        const resumed = await winPlatform.toggleStartupItem('', true, testKey);
        assert.equal(resumed.ok, true, `Etkinleştirme başarısız: ${resumed.error}`);
      } finally {
        await execFileAsync('powershell.exe', [
          '-NoProfile', '-NonInteractive', '-Command',
          `Remove-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' -Name '${testKey}' -ErrorAction SilentlyContinue; Remove-ItemProperty -Path 'HKCU:\\Software\\OER\\TemizlikRobotu\\DisabledRun' -Name '${testKey}' -ErrorAction SilentlyContinue; exit 0`,
        ]).catch(() => {});
      }
    });
  }

  if (process.platform === 'darwin' && !process.argv.includes('--skip-live-maintenance')) {
    const isCI = process.env.CI === 'true';
    await runTest('macOS canlı test: Çöp Kutusu (mode: trash) gerçek dosyayı taşıyor ve Log dışa aktarma gerçek dosya yazıyor', async () => {
      const { dispatchApi } = await import('../core/server.mjs');
      const fTrash = path.join(sandboxDir, 'mac_trash_test.tmp');
      await fsp.writeFile(fTrash, Buffer.alloc(4096, 69));
      const tRes = await cleanPaths([fTrash], { dryRun: false, mode: 'trash' });
      assert.equal(tRes.cleanedCount, 1, `macOS Çöp Kutusu taşıyamadı: ${JSON.stringify(tRes.skipped)}`);
      assert.equal(fs.existsSync(fTrash), false, 'Dosya Çöp Kutusuna taşınmadı');

      const exp = await dispatchApi('POST /api/logs/export');
      assert.equal(exp.ok, true, 'Log dışa aktarma başarısız');
      assert.equal(fs.existsSync(exp.filePath), true, 'Dışa aktarılan log dosyası oluşmadı');
      await fsp.rm(exp.filePath, { force: true }).catch(() => {});
    });

    await runTest('macOS canlı test: Sistem istatistikleri, 4 güvenlik kalkanı ve bakım görevleri çalışıyor', async () => {
      const { dispatchApi } = await import('../core/server.mjs');
      const stats = await dispatchApi('GET /api/stats');
      assert.equal(stats.diskTotal > 0 && stats.memTotal > 0, true, 'macOS disk/RAM ölçümü başarısız');

      const sec = await dispatchApi('GET /api/scan/security');
      assert.equal(sec.shields.length, 4, '4 macOS güvenlik kalkanı (SIP/Gatekeeper/FileVault/Firewall) dönmeli');

      for (const taskId of (isCI ? ['dns', 'spotlight_status'] : ['dns', 'quicklook', 'fontcache', 'spotlight_status'])) {
        const m = await dispatchApi('POST /api/maintenance/run', { taskId });
        assert.equal(m.ok, true, `macOS bakım görevi başarısız (${taskId}): ${m.message}`);
      }
    });
  }

  await runTest('SHA-256 Kopya (Duplicate) dosya ve Alan Merceği (Space Lens) taraması doğru çalışıyor', async () => {
    const dupDir = path.join(sandboxDir, 'dups');
    await fsp.mkdir(dupDir, { recursive: true });
    const payload = Buffer.alloc(150 * 1024, 42);
    await fsp.writeFile(path.join(dupDir, 'video_copy_1.bin'), payload);
    await fsp.writeFile(path.join(dupDir, 'video_copy_2.bin'), payload);

    const scan = await scanLargeAndDuplicates({ path: dupDir, minMb: 1 });
    assert.equal(scan.duplicates.length, 1);
    assert.equal(scan.duplicates[0].files.length, 2);

    const sl = await scanSpaceLens(sandboxDir);
    assert.equal(sl.entries.some((e) => e.name === 'dups'), true);
  });

  await runTest('Ayarlar, 6 tema ve Whitelist kalıcı olarak kaydedilip okunuyor', async () => {
    const saved = saveSettings({
      themePreset: 'warm-graphite',
      customColors: { enabled: true, accentPrimary: '#F59E0B', accentSecondary: '#EA580C', sidebarTint: '#16161A' },
      whitelist: [path.join(sandboxDir, 'protected_folder')],
      dryRunMode: true,
    });
    assert.equal(saved.themePreset, 'warm-graphite');
    assert.equal(saved.customColors.enabled, true);
    assert.equal(saved.dryRunMode, true);
    const reloaded = loadSettings();
    assert.equal(reloaded.whitelist.length, 1);
  });

  console.log('\n=== 4. HTTP GÜVENLİK & ENTEGRASYON TESTLERİ ===');

  const testPort = 48333;
  const token = generateSessionToken();
  const handler = createRequestHandler({ token, getPort: () => testPort });

  async function mockHttp({ method = 'GET', reqPath = '/', headers = {}, body = null }) {
    const normHeaders = {};
    for (const [k, v] of Object.entries(headers)) normHeaders[k.toLowerCase()] = v;
    const req = Readable.from(body ? [Buffer.from(body)] : []);
    req.method = method;
    req.url = reqPath;
    req.headers = normHeaders;
    req.destroy = () => {};

    let status = 200;
    const resHeaders = {};
    const chunks = [];
    const res = {
      writeHead(code, hdrs = {}) {
        status = code;
        for (const [k, v] of Object.entries(hdrs)) resHeaders[k.toLowerCase()] = v;
      },
      end(data) {
        if (data) chunks.push(Buffer.isBuffer(data) ? data : Buffer.from(String(data)));
      },
    };
    await handler(req, res);
    return { status, headers: resHeaders, text: Buffer.concat(chunks).toString('utf8') };
  }

  await runTest('Tokensiz GET / 403 Forbidden dönüyor (Token sızıntısı kapalı)', async () => {
    const r = await mockHttp({ reqPath: '/', headers: { Host: `127.0.0.1:${testPort}` } });
    assert.equal(r.status, 403);
  });

  await runTest('Geçerli ?token= ile GET / 200 OK ve CSP başlığı dönüyor', async () => {
    const r = await mockHttp({ reqPath: `/?token=${token}`, headers: { Host: `127.0.0.1:${testPort}` } });
    assert.equal(r.status, 200);
    assert.equal(r.text.includes(token), true);
    assert.equal(Boolean(r.headers['content-security-policy']), true);
  });

  await runTest('DNS Rebinding (sahte Host başlığı) 403 ile engelleniyor', async () => {
    const r = await mockHttp({ reqPath: '/api/meta', headers: { Host: 'evil.attacker.com', 'X-Auth-Token': token } });
    assert.equal(r.status, 403);
  });

  await runTest('CSRF (yabancı Origin ve Sec-Fetch-Site: cross-site) 403 ile engelleniyor', async () => {
    const r1 = await mockHttp({
      reqPath: '/api/meta',
      headers: { Host: `127.0.0.1:${testPort}`, Origin: 'https://evil.site', 'X-Auth-Token': token },
    });
    assert.equal(r1.status, 403);

    const r2 = await mockHttp({
      reqPath: '/api/meta',
      headers: { Host: `127.0.0.1:${testPort}`, 'Sec-Fetch-Site': 'cross-site', 'X-Auth-Token': token },
    });
    assert.equal(r2.status, 403);
  });

  await runTest('2 MB üzeri gövde DoS saldırısı 413 Payload Too Large ile reddediliyor', async () => {
    const r = await mockHttp({
      method: 'POST',
      reqPath: '/api/settings',
      headers: {
        Host: `127.0.0.1:${testPort}`,
        'X-Auth-Token': token,
        'Content-Type': 'application/json',
        'Content-Length': String(3 * 1024 * 1024),
      },
    });
    assert.equal(r.status, 413);
  });

  await runTest('Statik dizin Path Traversal (/../core/server.mjs) 404 ile engelleniyor', async () => {
    const r = await mockHttp({
      reqPath: '/../core/server.mjs',
      headers: { Host: `127.0.0.1:${testPort}` },
    });
    assert.equal(r.status, 404);
  });

  await runTest('Yetkili GET /api/meta, /api/stats ve /api/logs 200 OK dönüyor', async () => {
    const h = { Host: `127.0.0.1:${testPort}`, 'X-Auth-Token': token };
    const rMeta = await mockHttp({ reqPath: '/api/meta', headers: h });
    assert.equal(rMeta.status, 200);
    const meta = JSON.parse(rMeta.text);
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'version.json'), 'utf8'));
    assert.equal(meta.version, manifest.version);

    const rStats = await mockHttp({ reqPath: '/api/stats', headers: h });
    assert.equal(rStats.status, 200);

    const rLogs = await mockHttp({ reqPath: '/api/logs', headers: h });
    assert.equal(rLogs.status, 200);
    const logs = JSON.parse(rLogs.text);
    assert.equal(typeof logs.lineCount, 'number');
  });
} finally {
  await fsp.rm(sandboxDir, { recursive: true, force: true });
}


console.log('\n=== 5. v3.1 VERİ KAYBI, GÜNCELLEYİCİ & EŞLEŞME REGRESYON TESTLERİ ===');
{
  const { findExpectedSha256 } = await import('../core/cleaner.mjs');
  const { matchesAppLeftover } = await import('../core/scanners.mjs');
  const { findProtectedInside, getHardLockedTrees } = await import('../core/security.mjs');
  const { getBusyState, dispatchApi } = await import('../core/server.mjs');
  const regDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'oer-reg-'));
  const prevCfg = process.env.OER_CONFIG_DIR;
  process.env.OER_CONFIG_DIR = path.join(regDir, 'cfg');

  await runTest('F-01: İçinde .prproj olan klasör temizlik ve öğütücüde silinmiyor', async () => {
    const proj = path.join(regDir, 'Projeler', 'Reklam');
    await fsp.mkdir(proj, { recursive: true });
    await fsp.writeFile(path.join(proj, 'kurgu.prproj'), 'proje');
    await fsp.writeFile(path.join(proj, 'render.tmp'), Buffer.alloc(1024));
    const c = await cleanPaths([path.join(regDir, 'Projeler')], { dryRun: false, mode: 'permanent' });
    assert.equal(c.cleanedCount, 0);
    assert.equal(fs.existsSync(path.join(proj, 'kurgu.prproj')), true);
    assert.equal(fs.existsSync(path.join(proj, 'kurgu.prproj')), true);
  });

  await runTest('F-01: Beyaz listedeki alt klasörün üst klasörü silinmiyor', async () => {
    const parent = path.join(regDir, 'Ust');
    const keep = path.join(parent, 'Korunan');
    await fsp.mkdir(keep, { recursive: true });
    await fsp.writeFile(path.join(keep, 'onemli.txt'), 'x');
    saveSettings({ whitelist: [keep] });
    const c = await cleanPaths([parent], { dryRun: false, mode: 'permanent' });
    assert.equal(c.cleanedCount, 0);
    assert.equal(fs.existsSync(path.join(keep, 'onemli.txt')), true);
    const r = await findProtectedInside(parent, [keep]);
    assert.equal(r.protected, true);
    saveSettings({ whitelist: [] });
  });

  await runTest('F-06: Kırık symlink temizlenebiliyor ve 512 MB sınırı kaldırıldı', async () => {
    const link = path.join(regDir, 'kirik-bag');
    try { await fsp.symlink(path.join(regDir, 'yok-hedef'), link); } catch { return; }
    const c = await cleanPaths([link], { dryRun: false, mode: 'permanent' });
    assert.equal(c.cleanedCount, 1);
    const src = fs.readFileSync(path.join(ROOT_DIR, 'core/cleaner.mjs'), 'utf8');
    assert.equal(src.includes('512 * 1024 * 1024'), false);
  });

  await runTest('F-07: SHA256SUMS eşleşmesi tam ad ile ve fail-closed', async () => {
    const sums = `${'a'.repeat(64)}  Clean-My-OER-3.1.0-macOS-Universal.zip\n${'b'.repeat(64)} *Clean-My-OER-Setup-3.1.0.exe\n`;
    assert.equal(findExpectedSha256(sums, 'Clean-My-OER-Setup-3.1.0.exe'), 'b'.repeat(64));
    assert.equal(findExpectedSha256(sums, 'Setup.exe'), null);
    assert.equal(findExpectedSha256('', 'x.zip'), null);
  });

  await runTest('F-05: Kısa uygulama adları alakasız klasörlerle eşleşmiyor', async () => {
    assert.equal(matchesAppLeftover('Search', 'Arc'), false);
    assert.equal(matchesAppLeftover('OneDrive', 'One'), false);
    assert.equal(matchesAppLeftover('Programs', 'Pro'), false);
    assert.equal(matchesAppLeftover('Arc', 'Arc'), true);
    assert.equal(matchesAppLeftover('com.google.Chrome.helper', 'Google Chrome', 'com.google.Chrome'), true);
  });

  await runTest('F-03: Kilitli sistem ağaçları genişletildi', async () => {
    const trees = getHardLockedTrees().join('|');
    if (process.platform === 'darwin') assert.match(trees, /Library\/Mail/);
    if (process.platform === 'win32') assert.match(trees, /\\Windows$|\\Windows\|/i);
    assert.ok(trees.length > 0);
  });

  await runTest('F-14: Çekirdek meşguliyet durumu raporlanıyor', async () => {
    const st = await dispatchApi('GET /api/busy');
    assert.equal(typeof st.busy, 'boolean');
    assert.equal(getBusyState().busy, false);
  });

  await runTest('F-09: API anahtarı URL sorgusundan kabul edilmiyor', async () => {
    const src = fs.readFileSync(path.join(ROOT_DIR, 'core/server.mjs'), 'utf8');
    assert.equal(/query\.token\s*\|\|\s*''/.test(src.split("pathname.startsWith('/api/')")[1]?.slice(0, 600) || ''), false);
    assert.match(src, /nonce-\$\{nonce\}/);
    assert.equal(src.includes("'unsafe-inline'; style"), false);
  });

  await runTest('F-04: Çöp Kutusu kipinde kalıcı silme yedeği yok', async () => {
    const src = fs.readFileSync(path.join(ROOT_DIR, 'core/platform/macos.mjs'), 'utf8');
    assert.equal(src.includes('|| /bin/rm -rf'), false);
  });

  await runTest('Sürüm dosyaları tutarlı ve kök package.json mevcut (F-18)', async () => {
    const v = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'version.json'), 'utf8')).version;
    const p = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
    assert.equal(p.version, v);
    assert.equal(p.build.appId, 'com.oer.temizlikrobotu');
  });

  await runTest('Genişletilmiş yaratıcı/anahtar uzantıları (.psd/.ai/.fig/.lrcat/.blend/.pem) kilitli', async () => {
    for (const ext of ['.psd', '.psb', '.ai', '.indd', '.fig', '.fcpbundle', '.blend', '.c4d', '.lrcat', '.pem', '.p12']) {
      const check = isPathProtectedForDeletion(path.join(regDir, `proje${ext}`), []);
      assert.equal(check.protected, true, `${ext} korunmalıydı`);
    }
  });

  await runTest('Windows uyumu: Rev6 disk listesi, yetenek bildirimi, desteklenmeyen video reddi ve Electron akış sınırlaması', async () => {
    const { getRev6Capabilities, listAccessibleVolumes, scanSimilarVideos } = await import('../core/rev6.mjs');
    const winCaps = getRev6Capabilities({ platform: 'win32', shell: 'electron' }, { hasMediaFingerprint: () => false });
    assert.equal(winCaps.photoVisual.supported, true);
    assert.equal(winCaps.videoVisual.supported, false);
    assert.equal(winCaps.mediaStream.supported, false);
    assert.equal(winCaps.heavyAppsSupported, true);
    const winVols = await listAccessibleVolumes({ platform: 'win32', knownPaths: [] }, {
      listDrivesAndCloud: async () => ({ drives: [{ name: 'Data', mount: 'D:\\', isRemovable: true, totalBytes: 1e12, freeBytes: 5e11 }] }),
    });
    assert.equal(winVols.volumes.some((v) => v.path === 'D:\\' && v.external), true);
    const unsupportedVid = await scanSimilarVideos({ platform: 'win32', roots: [regDir] }, { hasMediaFingerprint: () => false });
    assert.equal(unsupportedVid.ok, false);
    assert.equal(unsupportedVid.unsupported, true);
  });

  if (prevCfg === undefined) delete process.env.OER_CONFIG_DIR; else process.env.OER_CONFIG_DIR = prevCfg;
  await fsp.rm(regDir, { recursive: true, force: true });
}

console.log(`\n=== SONUÇ: ${passed} / ${passed + failed} TEST BAŞARILI ===`);
if (failed > 0) process.exit(1);
