import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const TMP = await fsp.mkdtemp(path.join(os.tmpdir(), 'clean-rev7-'));
process.env.OER_CONFIG_DIR = path.join(TMP, 'cfg');
process.env.OER_LOG_DIR = path.join(TMP, 'logs');
process.env.OER_MAC25_ISOLATED = '1';

const { scanSpaceLens } = await import('../core/scanners.mjs');
const { overview } = await import('../ui/overview.js');
const { layoutOrganicBubbles, buildBreadcrumbs, folderSvg, fileSvg } = await import('../ui/rev7-bubbles.js');

// 1. Ana ekran: büyük Asistan kartı yok, küçük açılır sayaç var; halka & Kullanılan tıklanabilir, nowrap korumalı
test('1. Ana ekran: tıklanabilir halka ve Kullanılan satırı, bölünmeyen etiketler, küçük açılır Asistan sayacı', () => {
  const html = overview({ diskTotal: 500, diskUsed: 310, diskFree: 190, diskPercent: 62 }, null, false, (n) => `${n} GB`);
  assert.match(html, /data-open-spacelens="true"/);
  assert.doesNotMatch(html, /data-goto/); // tests/rev3.test.mjs uyumu

  const rev6Ui = fs.readFileSync(path.resolve('ui/rev6.js'), 'utf8');
  assert.equal(rev6Ui.includes('r7-assistant-trigger'), true, 'Küçük açılır bildirim/öneri sayacı olmalı');
  assert.equal(rev6Ui.includes('rev6-assistant-card'), false, 'Kocaman Asistan kartı kaldırılmış olmalı');

  const css = fs.readFileSync(path.resolve('ui/compact.css'), 'utf8');
  assert.equal(css.includes('white-space: nowrap'), true);
});

// 2. Alan Merceği gerçek disk kapsamı: ev dizini tüm disk gibi sunulmaz, ölçülemeyen alan ayrı raporlanır
test('2. Alan Merceği: gerçek disk kapsamı, volumeUsedBytes ve unmeasuredBytes ayrı hesaplanır, Library görünür kalır', async () => {
  const synthHome = path.join(TMP, 'synth_home');
  const libDir = path.join(synthHome, 'Library', 'Caches');
  const movDir = path.join(synthHome, 'Movies');
  await fsp.mkdir(libDir, { recursive: true });
  await fsp.mkdir(movDir, { recursive: true });
  await fsp.writeFile(path.join(libDir, 'cache.bin'), Buffer.alloc(8192, 0x11));
  await fsp.writeFile(path.join(movDir, 'clip.mov'), Buffer.alloc(4096, 0x22));

  const res = await scanSpaceLens(synthHome);
  assert.equal(res.path, synthHome);
  assert.ok(res.scopeLabel && res.scopeLabel.length > 0);
  assert.equal(res.entries.some((e) => e.name === 'Library' && e.isDir), true, 'Library görünür kalmalı');
  assert.ok(res.volumeTotalBytes > 0 && res.volumeUsedBytes >= 0);
  assert.equal(typeof res.unmeasuredBytes, 'number');
  assert.equal(res.entries[0].bytes >= res.entries[1].bytes, true, 'Boyuta göre azalan sıralı olmalı');
});

// 3. Organik Balon Yerleşimi: çakışma yok, küçükler Diğer balonunda, 0 emoji, sabit sağ panel kaldırılmış
test('3. Organik balonlar: çakışmasız yerleşim, Diğer grubu, vektör ikonlar (0 emoji) ve sabit sağ panel yok', () => {
  const sample = Array.from({ length: 15 }, (_, i) => ({
    name: `Folder_${i}`,
    path: `/tmp/Folder_${i}`,
    isDir: i % 3 !== 0,
    bytes: (20 - i) * 1024 * 1024 * 50,
    percent: Number(((20 - i) / 2).toFixed(1)),
  }));
  const { nodes } = layoutOrganicBubbles(sample, 820, 460, 10);
  assert.equal(nodes.length, 11, '10 ana balon + 1 Diğer balonu olmalı');
  assert.equal(nodes[nodes.length - 1].isOther, true);
  assert.equal(nodes[nodes.length - 1].otherItems.length, 5);

  // Çakışma kontrolü (en azından ilk 10 ana balonun merkez mesafesi >= r1 + r2)
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const dist = Math.hypot(nodes[i].x - nodes[j].x, nodes[i].y - nodes[j].y);
      assert.ok(dist >= nodes[i].r + nodes[j].r, `Balon ${i} ve ${j} çakışmamalı (dist=${dist})`);
    }
  }

  // Breadcrumb gezinme
  const crumbs = buildBreadcrumbs('/Users/okan/Library/Caches');
  assert.equal(crumbs.length, 5);
  assert.equal(crumbs[3].label, 'Library');
  assert.equal(crumbs[3].path, '/Users/okan/Library');

  // Vektör ikonlar (emoji yok) ve sabit sağ ayrıntı paneli kaldırılmış
  assert.match(folderSvg(), /^<svg/);
  assert.match(fileSvg(), /^<svg/);
  const appJs = fs.readFileSync(path.resolve('ui/app.js'), 'utf8');
  assert.equal(appJs.includes('sl-bubble-detail'), false, 'Sabit sağ ayrıntı paneli tamamen kaldırılmalı');
  assert.equal(appJs.includes('r7-breadcrumbs'), true, 'Tıklanabilir breadcrumb olmalı');
  assert.equal(appJs.includes('r7-file-menu'), true, 'Dosyalar için küçük aksiyon menüsü olmalı');
});

// 4. Gerçek CSS Sınıf Eşleşmesi & WebKit Görünüm Sıfırlama Regresyon Testi
test('4. Balon CSS sınıf eşleşmesi: tüm rev7-tone-* sınıfları compact.css içinde tanımlı, -webkit-appearance:none ve renk yedeği var', async () => {
  const { REV7_BUBBLE_TONES } = await import('../ui/rev7-bubbles.js');
  const css = fs.readFileSync(path.resolve('ui/compact.css'), 'utf8');

  assert.equal(css.includes('.r7-tone-'), false, 'Eski uyumsuz .r7-tone-* seçicisi kalmamalı');
  assert.match(css, /\.r7-bubble\s*\{[^}]*-webkit-appearance:\s*none/s, '.r7-bubble içinde -webkit-appearance: none olmalı');
  assert.match(css, /\.r7-bubble\s*\{[^}]*appearance:\s*none/s, '.r7-bubble içinde appearance: none olmalı');
  assert.match(css, /\.r7-bubble\s*\{[^}]*background-color:\s*#[0-9a-fA-F]{6}/s, '.r7-bubble sağlam renk yedeğine sahip olmalı');
  assert.match(css, /\.r7-bubble-name\s*\{[^}]*color:\s*#ffffff/s, 'Balon adı net beyaz olmalı');
  assert.match(css, /\[data-theme-mode="light"\]\s*\.r7-bubble-stage-wrap/, 'Açık tema sahne stili olmalı');

  for (const tone of REV7_BUBBLE_TONES) {
    const re = new RegExp(`\\.${tone}\\s*\\{[^}]*radial-gradient[^}]*border-color:`, 's');
    assert.match(css, re, `${tone} için compact.css içinde gerçek gradyan ve kenarlık stili olmalı`);
  }
});
