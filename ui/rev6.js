/**
 * Clean My OER — Mac25 Rev6 Arayüz Modülleri
 * 1. Sınırsız Benzer Fotoğraflar (çoklu disk/SSD + yeni SSD sorusu + ilerleme/iptal + bulut koruması) & Benzer Video Bulucu (yan yana oynatma + teknik bilgi + Finder)
 * 2. Diskler Arası Birebir Kopyalar (3 aşamalı doğrulama + en az 1 kopya koruma)
 * 3. SSD Hız Testi (açık onay + boş alan koruması + güvenli kaldırma) & Kurguya Hazırlan (tek düğme analiz)
 * 4. Yerel Clean My OER Asistanı & Eski Render Adayları (proje/kaynak korumalı, otomatik silme yok)
 * 5. Sadeleştirilmiş Canlı Önizlemeli Renk Stüdyosu (Sistem / Açık / Koyu + kalıcı vurgu)
 */

import { evaluateRamOutcome, evaluateCacheResetOutcome } from './rev4.js';

function txt(en, trStr, enStr) {
  return en ? enStr : trStr;
}

export function evaluatePrepareExecutionResults(outcomes = [], en = false) {
  const applied = outcomes.filter((o) => o.ok && o.tone === 'ok');
  const blockedOrFailed = outcomes.filter((o) => !o.ok || o.tone !== 'ok');
  if (applied.length === 0 && blockedOrFailed.length > 0) {
    return {
      ok: false,
      tone: 'warn',
      appliedCount: 0,
      blockedCount: blockedOrFailed.length,
      summary: txt(
        en,
        `Hiçbir işlem uygulanmadı (${blockedOrFailed.length} işlem izole mod, yetki veya güvenlik nedeniyle engellendi).`,
        `No action applied (${blockedOrFailed.length} blocked by isolated mode, privilege, or safety guard).`
      ),
    };
  }
  if (blockedOrFailed.length > 0) {
    return {
      ok: true,
      partial: true,
      tone: 'warn',
      appliedCount: applied.length,
      blockedCount: blockedOrFailed.length,
      summary: txt(
        en,
        `${applied.length} işlem uygulandı, ${blockedOrFailed.length} işlem engellendi/uygulanmadı.`,
        `${applied.length} applied, ${blockedOrFailed.length} blocked/not applied.`
      ),
    };
  }
  return {
    ok: true,
    tone: 'ok',
    appliedCount: applied.length,
    blockedCount: 0,
    summary: txt(en, `${applied.length} izinli işlem güvenli akışla tamamlandı.`, `${applied.length} permitted actions completed safely.`),
  };
}

async function revealSafe(api, targetPath, en, showToast) {
  try {
    const res = await api('POST /api/reveal', { path: targetPath });
    if (res && res.ok === false) {
      showToast(res.error || txt(en, 'Dosya bu konumda bulunamadı.', 'File not found at this location.'), 'warn');
    }
  } catch (err) {
    showToast(err.message, 'error');
  }
}

/* ======================== 1 & 4. BENZER FOTOĞRAFLAR (SINIRSIZ + SSD) & BENZER VİDEO BULUCU ======================== */
export async function loadPhotosAndVideosRev6View(root, ctx) {
  const { api, nativeBridge, en, escapeHtml: esc, formatBytes: fmt, showToast, renderLoading, renderLoadError } = ctx;
  renderLoading(root, txt(en, 'Erişilebilir yerel diskler ve SSD’ler okunuyor…', 'Loading accessible local disks and SSDs…'));

  try {
    let volData = await api('GET /api/rev6/volumes');
    let volumes = volData.volumes || [];
    let newlyMounted = volData.newlyMounted || [];
    let capabilities = volData.capabilities || {};
    let activeTab = 'photos';
    let photoResult = null;
    let videoResult = null;
    let scanning = false;
    let currentJobId = null;

    const getTabCap = () => (activeTab === 'photos'
      ? (capabilities.photoVisual || { supported: true })
      : (capabilities.videoVisual || { supported: true }));

    const render = () => {
      const tabCap = getTabCap();
      const tabUnsupported = tabCap && tabCap.supported === false;
      const capNotice = tabUnsupported
        ? (en ? (tabCap.reasonEn || tabCap.reason) : (tabCap.reason || tabCap.reasonEn))
        : (tabCap?.note ? (en ? (tabCap.noteEn || tabCap.note) : tabCap.note) : '');
      root.innerHTML = `
        <div class="card rev4-header-card">
          <div>
            <h2>${txt(en, 'Benzer Fotoğraflar & Video Bulucu', 'Similar Photos & Video Finder')}</h2>
            <p class="rev4-sub">${txt(en, 'İlk 120 ve tek klasör sınırı kaldırıldı. Tüm erişilebilir yerel disklerde ve alt dizinlerde bulut indirmeden tarar; otomatik silme yapmaz.', 'First-120 and single-folder limits removed. Scans all accessible local disks and subfolders without downloading cloud files; no auto-delete.')}</p>
          </div>
          <div class="rev6-seg" role="tablist">
            <button role="tab" aria-selected="${activeTab === 'photos'}" class="rev6-seg-btn ${activeTab === 'photos' ? 'active' : ''}" id="r6-tab-photos">${txt(en, 'Benzer Fotoğraflar', 'Similar Photos')}</button>
            <button role="tab" aria-selected="${activeTab === 'videos'}" class="rev6-seg-btn ${activeTab === 'videos' ? 'active' : ''}" id="r6-tab-videos">${txt(en, 'Benzer Videolar', 'Similar Videos')}</button>
          </div>
        </div>

        ${newlyMounted.length > 0 ? `
          <div class="ssd-warning-banner" id="r6-new-ssd-banner" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:14px;">
            <span><strong>${txt(en, 'Yeni SSD takıldı:', 'New SSD mounted:')}</strong> ${newlyMounted.map((v) => esc(v.name)).join(', ')} — ${txt(en, 'taramaya dahil etmek ister misin?', 'include it in the scan?')}</span>
            <div style="display:flex;gap:8px;">
              <button class="btn btn-sm btn-primary" id="r6-new-ssd-yes">${txt(en, 'Evet, Dahil Et', 'Yes, Include')}</button>
              <button class="btn btn-sm" id="r6-new-ssd-no">${txt(en, 'Şimdilik Hayır', 'Not Now')}</button>
            </div>
          </div>
        ` : ''}

        <div class="card" style="margin-bottom:16px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
            <div class="card-title" style="margin:0;">${txt(en, 'Hedef Yerel Diskler / SSD’ler (Alt Dizinler Dahil)', 'Target Local Disks / SSDs (Subfolders Included)')}</div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button class="btn btn-sm" id="r6-vol-refresh">↻ ${txt(en, 'Diskleri Yenile', 'Refresh Disks')}</button>
              <button class="btn btn-sm" id="r6-vol-pick">${txt(en, 'Özel Klasör Ekle', 'Add Custom Folder')}</button>
            </div>
          </div>
          <div class="item-list" id="r6-vol-list">
            ${volumes.map((v, i) => `
              <label class="item-row" style="cursor:pointer;">
                <div class="item-left">
                  <input type="checkbox" class="r6-vol-chk" data-path="${esc(v.path)}" ${i === 0 ? 'checked' : ''} />
                  <div>
                    <div class="item-name">${esc(v.name)} ${v.external ? `<span class="rev4-badge rev4-badge-ok">SSD / ${txt(en, 'Harici', 'External')}</span>` : `<span class="rev4-badge">${txt(en, 'Dahili', 'Internal')}</span>`}</div>
                    <div class="item-path">${esc(v.path)}</div>
                  </div>
                </div>
                <span class="item-size">${v.freeBytes != null ? `${txt(en, 'Boş:', 'Free:')} ${fmt(v.freeBytes)}` : ''}</span>
              </label>
            `).join('')}
          </div>
          <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:12px;">
            <button class="btn btn-primary" id="r6-run-scan" ${(scanning || tabUnsupported) ? 'disabled' : ''}>
              ${activeTab === 'photos' ? txt(en, 'Seçili Disklerde Fotoğrafları Tara', 'Scan Photos on Selected Disks') : txt(en, 'Seçili Disklerde Benzer Videoları Tara', 'Scan Similar Videos on Selected Disks')}
            </button>
            ${scanning && activeTab === 'photos' ? `<button class="btn btn-danger" id="r6-cancel-scan">${txt(en, 'Taramayı İptal Et', 'Cancel Scan')}</button>` : ''}
            <span id="r6-scan-progress" style="font-size:12.5px;color:var(--muted);"></span>
          </div>
          ${capNotice ? `<div class="${tabUnsupported ? 'ssd-warning-banner' : 'rev4-note-box'}" id="r6-cap-notice" style="margin-top:10px;">${esc(capNotice)}</div>` : ''}
        </div>

        <div id="r6-media-results">
          ${activeTab === 'photos' ? renderPhotoResults() : renderVideoResults()}
        </div>
      `;

      root.querySelector('#r6-tab-photos')?.addEventListener('click', () => { activeTab = 'photos'; render(); });
      root.querySelector('#r6-tab-videos')?.addEventListener('click', () => { activeTab = 'videos'; render(); });

      root.querySelector('#r6-new-ssd-yes')?.addEventListener('click', () => {
        newlyMounted.forEach((v) => {
          const chk = root.querySelector(`.r6-vol-chk[data-path="${CSS.escape(v.path)}"]`);
          if (chk) chk.checked = true;
        });
        newlyMounted = [];
        render();
      });
      root.querySelector('#r6-new-ssd-no')?.addEventListener('click', () => { newlyMounted = []; render(); });

      root.querySelector('#r6-vol-refresh')?.addEventListener('click', async () => {
        volData = await api('GET /api/rev6/volumes');
        volumes = volData.volumes || [];
        newlyMounted = volData.newlyMounted || [];
        render();
      });

      root.querySelector('#r6-vol-pick')?.addEventListener('click', async () => {
        const dir = nativeBridge()?.pickDirectory ? await nativeBridge().pickDirectory() : window.prompt(txt(en, 'Klasörün tam yolu:', 'Full folder path:'));
        if (dir && !volumes.some((v) => v.path === dir)) {
          volumes.push({ id: `custom_${Date.now()}`, name: dir.split('/').pop() || dir, path: dir, external: false, freeBytes: null });
          render();
          const chk = root.querySelector(`.r6-vol-chk[data-path="${CSS.escape(dir)}"]`);
          if (chk) chk.checked = true;
        }
      });

      root.querySelector('#r6-cancel-scan')?.addEventListener('click', async () => {
        await api('POST /api/rev6/photos/cancel', { jobId: currentJobId || 'latest' });
        showToast(txt(en, 'Tarama iptal isteği gönderildi.', 'Scan cancellation requested.'), 'warn');
      });

      root.querySelector('#r6-run-scan')?.addEventListener('click', async () => {
        const selectedRoots = Array.from(root.querySelectorAll('.r6-vol-chk:checked')).map((el) => el.dataset.path);
        if (!selectedRoots.length) {
          showToast(txt(en, 'En az bir yerel disk veya klasör seçin.', 'Select at least one local disk or folder.'), 'warn');
          return;
        }
        scanning = true;
        currentJobId = `job_${Date.now()}`;
        render();
        const progEl = root.querySelector('#r6-scan-progress');
        if (progEl) progEl.textContent = txt(en, 'Taranıyor (bulut dosyaları indirilmez)…', 'Scanning (cloud files skipped)…');

        let pollTimer = null;
        if (activeTab === 'photos') {
          pollTimer = setInterval(async () => {
            try {
              const p = await api(`GET /api/rev6/photos/progress?jobId=${encodeURIComponent(currentJobId)}`);
              const el = root.querySelector('#r6-scan-progress');
              if (el && p.status === 'running') {
                el.textContent = txt(en, `${p.scannedFiles} fotoğraf · ${p.scannedDirs} klasör · ${p.cloudSkippedCount} bulut atlandı`, `${p.scannedFiles} photos · ${p.scannedDirs} dirs · ${p.cloudSkippedCount} cloud skipped`);
              }
            } catch { /* ignore */ }
          }, 600);
        }

        try {
          if (activeTab === 'photos') {
            photoResult = await api('POST /api/rev6/photos/scan', { roots: selectedRoots, jobId: currentJobId });
          } else {
            videoResult = await api('POST /api/rev6/videos/scan', { roots: selectedRoots });
          }
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          if (pollTimer) clearInterval(pollTimer);
          scanning = false;
          render();
        }
      });

      root.querySelectorAll('.r6-reveal-btn').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          revealSafe(api, btn.dataset.path, en, showToast);
        });
      });
    };

    const renderPhotoResults = () => {
      if (!photoResult) return `<div class="rev4-note-box">${txt(en, 'Yerel disk veya SSD seçip taramayı başlatın. Bulut dosyaları indirilmez, hiçbir fotoğraf otomatik seçilmez.', 'Select local disks or SSDs and start scanning. Cloud files are never downloaded and no photo is auto-selected.')}</div>`;
      const groups = photoResult.groups || [];
      return `
        <div class="rev4-grid-3" style="margin-bottom:14px;">
          <div class="rev4-stat-card"><div class="rev4-stat-label">${txt(en, 'Taranan Fotoğraf', 'Scanned Photos')}</div><div class="rev4-stat-val">${photoResult.scannedFiles}</div><div class="rev4-stat-sub">${photoResult.scannedDirs} ${txt(en, 'klasör (sınırsız)', 'folders (unlimited)')}</div></div>
          <div class="rev4-stat-card"><div class="rev4-stat-label">${txt(en, 'Benzer / Kopya Grubu', 'Similar Groups')}</div><div class="rev4-stat-val" style="color:var(--accent);">${groups.length}</div><div class="rev4-stat-sub">${photoResult.cancelled ? txt(en, 'Kullanıcı iptal etti', 'Cancelled by user') : txt(en, 'Ön seçimsiz inceleme', 'No pre-selection')}</div></div>
          <div class="rev4-stat-card"><div class="rev4-stat-label">${txt(en, 'Erişilemeyen / Bulut', 'Inaccessible / Cloud')}</div><div class="rev4-stat-val">${photoResult.inaccessibleCount} / ${photoResult.cloudSkippedCount}</div><div class="rev4-stat-sub">${txt(en, 'Bulut dosyaları indirilmedi', 'Cloud files not downloaded')}</div></div>
        </div>
        ${groups.length === 0 ? `<div class="card" style="text-align:center;color:var(--muted);">${txt(en, 'Benzer veya kopya fotoğraf grubu bulunamadı.', 'No similar photo groups found.')}</div>` : groups.slice(0, 40).map((g) => `
          <div class="card" style="margin-bottom:12px;">
            <div class="card-title">${esc(g.reason)} (${g.items.length})</div>
            <div class="item-list">
              ${g.items.map((it) => `
                <div class="item-row">
                  <div style="min-width:0;flex:1;">
                    <div class="item-name">${esc(it.name)} ${it.width && it.height ? `<span class="rev4-badge">${it.width}×${it.height}</span>` : ''}</div>
                    <div class="item-path">${esc(it.path)}</div>
                  </div>
                  <div style="display:flex;align-items:center;gap:8px;">
                    <span class="item-size">${fmt(it.bytes)}</span>
                    <button class="btn btn-sm r6-reveal-btn" data-path="${esc(it.path)}">${txt(en, 'Finder’da Göster', 'Show in Finder')}</button>
                  </div>
                </div>
              `).join('')}
            </div>
          </div>
        `).join('')}
      `;
    };

    const renderVideoResults = () => {
      if (!videoResult) return `<div class="rev4-note-box">${txt(en, 'Benzer Video Bulucu: kare/örnek karşılaştırma, yan yana oynatma, teknik bilgi (süre/çözünürlük/codec/fps) ve Finder’da Göster. Otomatik silme yok.', 'Similar Video Finder: frame/sample comparison, side-by-side playback, technical specs, and Show in Finder. No auto-delete.')}</div>`;
      if (videoResult.unsupported || videoResult.supported === false) {
        return `<div class="ssd-warning-banner">${esc(en ? (videoResult.reasonEn || videoResult.reason) : (videoResult.reason || videoResult.reasonEn))}</div>`;
      }
      const groups = videoResult.groups || [];
      const isFileOrigin = typeof window !== 'undefined' && window.location?.protocol === 'file:';
      return `
        <div class="rev4-note-box" style="margin-bottom:12px;">${videoResult.scannedVideos} ${txt(en, 'video tarandı', 'videos scanned')} · <strong>${groups.length}</strong> ${txt(en, 'benzer grup', 'similar groups')}</div>
        ${groups.length === 0 ? `<div class="card" style="text-align:center;color:var(--muted);">${txt(en, 'Benzer video grubu bulunamadı.', 'No similar video groups found.')}</div>` : groups.slice(0, 20).map((g) => `
          <div class="card" style="margin-bottom:14px;">
            <div class="card-title">${esc(g.reason)} (${g.items.length})</div>
            <div class="rev6-video-compare">
              ${g.items.slice(0, 2).map((v) => `
                <div class="rev6-video-card">
                  ${(v.streamUrl && !isFileOrigin)
                    ? `<video controls preload="metadata" src="${esc(v.streamUrl)}" style="width:100%;border-radius:10px;background:#000;max-height:200px;"></video>`
                    : `<div class="rev4-note-box" style="min-height:92px;display:flex;align-items:center;justify-content:center;text-align:center;">${esc(v.streamUnavailableReason || txt(en, 'Electron yerel dosya güvenlik kipinde dahili HTTP video akışı kapalıdır; videoyu Dosya Yöneticisinde açabilirsiniz.', 'Embedded HTTP video streaming is disabled in Electron local-file security mode; open the video in File Explorer.'))}</div>`}
                  <div class="item-name" style="margin-top:8px;">${esc(v.name)}</div>
                  <div class="item-path" title="${esc(v.path)}">${esc(v.path)}</div>
                  <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;">
                    <span class="rev4-badge">${fmt(v.bytes)}</span>
                    ${v.durationSec != null ? `<span class="rev4-badge">${v.durationSec}s</span>` : ''}
                    ${v.width && v.height ? `<span class="rev4-badge">${v.width}×${v.height}</span>` : ''}
                    ${v.codec ? `<span class="rev4-badge">${esc(v.codec)}</span>` : ''}
                    ${v.fps ? `<span class="rev4-badge">${v.fps} fps</span>` : ''}
                  </div>
                  <div style="margin-top:8px;">
                    <button class="btn btn-sm r6-reveal-btn" data-path="${esc(v.path)}">${txt(en, 'Finder’da Göster', 'Show in Finder')}</button>
                  </div>
                </div>
              `).join('')}
            </div>
          </div>
        `).join('')}
      `;
    };

    render();
  } catch (err) {
    renderLoadError(root, err.message, () => loadPhotosAndVideosRev6View(root, ctx));
  }
}

/* ======================== 5. DİSKLER ARASI BİREBİR KOPYALAR PANELİ ======================== */
export function mountCrossDiskDuplicatesPanel(container, ctx) {
  const { api, nativeBridge, en, escapeHtml: esc, formatBytes: fmt, showToast } = ctx;
  const box = document.createElement('div');
  box.className = 'card';
  box.style.marginTop = '16px';
  box.innerHTML = `
    <div class="card-title">${txt(en, 'Diskler Arası Birebir Kopyalar (3 Aşamalı SHA-256)', 'Cross-Disk Exact Duplicates (3-Stage SHA-256)')}</div>
    <p class="rev4-sub">${txt(en, 'İki farklı disk/SSD veya klasör arasında birebir kopyaları doğrular; her grupta en az bir kopya mutlaka korunur.', 'Verifies exact duplicates across two disks/SSDs or folders; at least one copy is always protected.')}</p>
    <div class="rev4-form-grid" style="grid-template-columns:1fr 1fr;">
      <div class="rev4-field">
        <label for="r6-xd-1">${txt(en, '1. Disk / Klasör', '1st Disk / Folder')}</label>
        <div class="rev4-field-row">
          <input id="r6-xd-1" placeholder="/Volumes/SSD_A" />
          <button class="btn btn-sm r6-xd-pick" data-target="r6-xd-1">${txt(en, 'Seç', 'Pick')}</button>
        </div>
      </div>
      <div class="rev4-field">
        <label for="r6-xd-2">${txt(en, '2. Disk / Klasör', '2nd Disk / Folder')}</label>
        <div class="rev4-field-row">
          <input id="r6-xd-2" placeholder="/Volumes/SSD_B" />
          <button class="btn btn-sm r6-xd-pick" data-target="r6-xd-2">${txt(en, 'Seç', 'Pick')}</button>
        </div>
      </div>
    </div>
    <div style="margin-top:10px;">
      <button class="btn btn-primary btn-sm" id="r6-xd-run">${txt(en, 'Diskler Arası Kopyaları Tara', 'Scan Cross-Disk Duplicates')}</button>
    </div>
    <div id="r6-xd-out" style="margin-top:12px;"></div>
  `;
  container.appendChild(box);

  box.querySelectorAll('.r6-xd-pick').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const dir = nativeBridge()?.pickDirectory ? await nativeBridge().pickDirectory() : window.prompt(txt(en, 'Klasör yolu:', 'Folder path:'));
      if (dir) box.querySelector(`#${btn.dataset.target}`).value = dir;
    });
  });

  box.querySelector('#r6-xd-run')?.addEventListener('click', async () => {
    const r1 = box.querySelector('#r6-xd-1').value.trim();
    const r2 = box.querySelector('#r6-xd-2').value.trim();
    const out = box.querySelector('#r6-xd-out');
    if (!r1 || !r2) {
      showToast(txt(en, 'İki disk veya klasör yolu seçin.', 'Select two disk or folder paths.'), 'warn');
      return;
    }
    out.innerHTML = `<div class="rev4-note-box">${txt(en, '3 aşamalı içerik doğrulama çalışıyor…', 'Running 3-stage content verification…')}</div>`;
    try {
      const res = await api('POST /api/rev6/cross-disk-duplicates', { roots: [r1, r2] });
      const groups = res.groups || [];
      if (!groups.length) {
        out.innerHTML = `<div class="rev4-note-box">${txt(en, 'İki disk arasında birebir kopya bulunamadı.', 'No exact cross-disk duplicates found.')}</div>`;
        return;
      }
      out.innerHTML = `
        <div class="rev4-note-box" style="margin-bottom:10px;"><strong>${groups.length}</strong> ${txt(en, 'doğrulanmış diskler arası kopya grubu', 'verified cross-disk duplicate groups')} · ${fmt(res.wastedBytes || 0)}</div>
        <div class="item-list">
          ${groups.slice(0, 20).map((g) => `
            <div class="item-row" style="flex-direction:column;align-items:stretch;gap:6px;">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <strong>SHA-256: ${esc(g.sha256.slice(0, 12))}</strong>
                <span class="rev4-badge rev4-badge-ok">${fmt(g.bytes)} · ${txt(en, 'En az 1 kopya korunur', 'Keep at least 1')}</span>
              </div>
              ${g.files.map((f, idx) => `
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                  <div class="item-path">${idx === 0 ? `<span class="rev4-badge rev4-badge-ok">${txt(en, 'Korunan', 'Keep')}</span> ` : ''}[${esc(f.volumeName)}] ${esc(f.path)}</div>
                  <button class="btn btn-sm r6-xd-reveal" data-path="${esc(f.path)}">${txt(en, 'Finder’da Göster', 'Show in Finder')}</button>
                </div>
              `).join('')}
            </div>
          `).join('')}
        </div>
      `;
      out.querySelectorAll('.r6-xd-reveal').forEach((b) => {
        b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); revealSafe(api, b.dataset.path, en, showToast); });
      });
    } catch (err) {
      out.innerHTML = `<div class="error-state-box">${esc(err.message)}</div>`;
    }
  });
}

/* ======================== 6, 7 & 8. KURGUYA HAZIRLAN, SSD HIZ TESTİ & ESKİ RENDER ADAYLARI ======================== */
export function mountStudioRev6Extras(container, ctx) {
  const { api, nativeBridge, en, escapeHtml: esc, formatBytes: fmt, showToast, openConfirmModal } = ctx;

  // A. Kurguya Hazırlan (Tek Düğme Salt-Okunur Analiz)
  const prepCard = document.createElement('div');
  prepCard.className = 'card';
  prepCard.style.marginTop = '16px';
  prepCard.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
      <div>
        <h3 style="margin:0 0 4px;">${txt(en, 'Kurguya Hazırlan (Tek Düğme Analiz)', 'Prepare for Editing (One-Click Check)')}</h3>
        <p class="rev4-sub">${txt(en, 'RAM baskısı, açık uygulama önerileri, Adobe önbelleği, disk eşlemesi ve render alanını tek seferde inceler. Seçim + onay olmadan hiçbir işlem yapmaz.', 'Inspects RAM pressure, open app suggestions, Adobe cache, disk layout, and render space in one click. No action without selection + confirmation.')}</p>
      </div>
      <button class="btn btn-primary" id="r6-prep-run">${txt(en, 'Kurguya Hazırlan', 'Prepare for Editing')}</button>
    </div>
    <div id="r6-prep-out" style="margin-top:12px;"></div>
  `;
  container.appendChild(prepCard);

  prepCard.querySelector('#r6-prep-run')?.addEventListener('click', async () => {
    const out = prepCard.querySelector('#r6-prep-out');
    out.innerHTML = `<div class="rev4-note-box">${txt(en, 'Kurgu ortamı analiz ediliyor (salt-okunur)…', 'Analyzing editing environment (read-only)…')}</div>`;
    try {
      const sourcePath = container.querySelector('#r4-src-path')?.value?.trim() || undefined;
      const cachePath = container.querySelector('#r4-cache-path')?.value?.trim() || undefined;
      const outputPath = container.querySelector('#r4-out-path')?.value?.trim() || undefined;
      const res = await api('POST /api/rev6/kurgu/prepare', { sourcePath, cachePath, outputPath });
      const heavyApps = res.heavyApps || [];
      const recs = res.recommendations || [];
      const selectableRecs = recs.filter((r) => r.selectable);
      const ssd = res.ssdPerformance || { measured: false };
      const rDisk = res.renderDisk || {};

      out.innerHTML = `
        ${res.isolated ? `<div class="rev4-note-box" style="margin-bottom:10px;border-color:var(--warn);"><strong>${txt(en, 'İzole Mac25 Modu:', 'Isolated Mac25 Mode:')}</strong> ${txt(en, 'Gerçek RAM boşaltma ve Çöp Kutusu taşıması bu kipte engellenir; işlem yapılmış gibi gösterilmez.', 'Real RAM free and Trash moves are blocked in this mode and will never report fake success.')}</div>` : ''}
        <div class="rev4-grid-3" style="margin-bottom:12px;">
          <div class="rev4-stat-card">
            <div class="rev4-stat-label">RAM / ${txt(en, 'Baskı', 'Pressure')}</div>
            <div class="rev4-stat-val" style="font-size:17px;">${esc(String(res.ram?.memoryPressure || 'normal').toUpperCase())}</div>
            <div class="rev4-stat-sub">${txt(en, 'Boş:', 'Free:')} ${res.ram?.freeBytes != null ? fmt(res.ram.freeBytes) : '—'} · Swap: ${res.ram?.swapUsedBytes != null ? fmt(res.ram.swapUsedBytes) : '—'}</div>
          </div>
          <div class="rev4-stat-card">
            <div class="rev4-stat-label">${txt(en, 'SSD Performansı', 'SSD Performance')}</div>
            <div class="rev4-stat-val" style="font-size:15.5px;">${ssd.measured ? `${ssd.writeMBps} / ${ssd.readMBps} MB/s` : txt(en, 'Ölçüm yok', 'Not measured')}</div>
            <div class="rev4-stat-sub">${esc(ssd.measured ? `${txt(en, 'Yazma / Okuma ·', 'Write / Read ·')} ${ssd.targetDir || ''}` : (ssd.note || txt(en, 'SSD hız ölçümü yapılmadı', 'SSD benchmark not run')))}</div>
          </div>
          <div class="rev4-stat-card">
            <div class="rev4-stat-label">${txt(en, 'Render Diski Boş Alan', 'Render Disk Free Space')}</div>
            <div class="rev4-stat-val" style="font-size:17px;">${res.renderSpaceFreeBytes != null ? fmt(res.renderSpaceFreeBytes) : '—'}</div>
            <div class="rev4-stat-sub">${esc(rDisk.path || txt(en, 'Varsayılan çıktı diski', 'Default output disk'))}${rDisk.totalBytes ? ` / ${fmt(rDisk.totalBytes)}` : ''}</div>
          </div>
        </div>

        <div class="card" style="margin-bottom:12px;padding:12px 14px;">
          <div class="card-title" style="margin-bottom:6px;">${txt(en, 'Açık Yoğun Uygulamalar (Zorla Kapatılmaz)', 'Open Heavy Applications (Never Force-Closed)')} (${heavyApps.length})</div>
          ${heavyApps.length === 0
            ? `<div style="font-size:12.5px;color:var(--muted);">${txt(en, '150 MB üzerinde bellek kullanan kullanıcı uygulaması tespit edilmedi.', 'No user apps above 150 MB detected.')}</div>`
            : `<div class="item-list">${heavyApps.map((app) => `
                <div class="item-row" style="padding:7px 10px;">
                  <span class="item-name">${esc(app.name)}</span>
                  <span class="item-size">${fmt(app.memBytes || 0)}</span>
                </div>
              `).join('')}</div>`}
        </div>

        <div class="card" style="padding:12px 14px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px;">
            <div class="card-title" style="margin:0;">${txt(en, 'Önerilen Adımlar (Seçim & Onay Gerekli)', 'Recommended Steps (Selection & Confirmation Required)')}</div>
            ${selectableRecs.length > 0 ? `<button class="btn btn-primary btn-sm" id="r6-prep-apply">${txt(en, 'Seçili İzinli İşlemleri Onayla', 'Confirm Selected Permitted Actions')}</button>` : ''}
          </div>
          ${recs.length === 0
            ? `<div class="rev4-note-box" style="margin:0;">${txt(en, '✓ Kurgu ortamı dengeli görünüyor.', '✓ Editing environment looks balanced.')}</div>`
            : `<div class="item-list">${recs.map((r) => `
                <label class="item-row" style="cursor:${r.selectable ? 'pointer' : 'default'};">
                  <div class="item-left">
                    ${r.selectable ? `<input type="checkbox" class="r6-prep-chk" data-action="${esc(r.actionType)}" data-title="${esc(r.title)}" />` : `<span class="rev4-badge">${txt(en, 'İnceleme', 'Inspect')}</span>`}
                    <div>
                      <div class="item-name">${esc(r.title)} ${r.isolatedBlocked ? `<span class="rev4-badge rev4-badge-warn">${txt(en, 'İzole/Yetki Engelli', 'Blocked in Isolated/Privilege')}</span>` : ''}</div>
                      <div class="item-path">${esc(r.detail)}</div>
                    </div>
                  </div>
                  <button type="button" class="btn btn-sm" data-goto="${esc(r.actionView)}">${txt(en, 'Ekranı Aç', 'Open View')}</button>
                </label>
              `).join('')}</div>`}
          <div id="r6-prep-exec-out" style="margin-top:10px;"></div>
        </div>
      `;

      out.querySelector('#r6-prep-apply')?.addEventListener('click', () => {
        const chosen = Array.from(out.querySelectorAll('.r6-prep-chk:checked')).map((el) => ({
          actionType: el.dataset.action,
          title: el.dataset.title,
        }));
        if (!chosen.length) {
          showToast(txt(en, 'Önce en az bir izinli öneri seçin.', 'Select at least one permitted recommendation first.'), 'warn');
          return;
        }
        openConfirmModal({
          title: txt(en, 'Kurguya Hazırlan — Seçili İşlemleri Onayla', 'Prepare for Editing — Confirm Selected Actions'),
          description: txt(en, 'Yalnızca seçtiğiniz izinli işlemler kendi güvenli akışlarıyla (RAM / Çöp Kutusu) çalıştırılır. İzole veya yetki engelli işlemler uygulanmaz.', 'Only selected permitted actions run through their safe flows (RAM / Trash). Blocked actions are not applied.'),
          summary: {
            scope: txt(en, 'Kurguya Hazırlan Seçili Eylemler', 'Prepare for Editing Selected Actions'),
            count: `${chosen.length} ${txt(en, 'seçili işlem', 'selected actions')}`,
            size: `${txt(en, 'Adobe Önbellek:', 'Adobe Cache:')} ${fmt(res.adobeCache?.totalBytes || 0)}`,
            protectedCount: txt(en, 'Açık uygulamalar, projeler ve kaynak medya korunur', 'Open apps, projects, and raw media protected'),
            note: res.isolated ? txt(en, 'İzole Mac25 modunda sistem/dosya değişiklikleri engellenir.', 'System/file changes are blocked in isolated Mac25 mode.') : txt(en, 'Kalıcı silme ve zorla kapatma yapılmaz.', 'No permanent delete or force-quit.'),
          },
          items: chosen.map((c) => ({ path: c.title, bytes: 0 })),
          confirmLabel: txt(en, 'Onayla ve Çalıştır', 'Confirm & Run'),
          onConfirm: async () => {
            const outcomes = [];
            for (const c of chosen) {
              if (c.actionType === 'ram_free') {
                const r = await api('POST /api/rev4/ram/free', { confirmed: true });
                outcomes.push({ title: c.title, ...evaluateRamOutcome(r, en, fmt) });
              } else if (c.actionType === 'caches_reset') {
                const r = await api('POST /api/rev4/caches/reset', { confirmed: true });
                outcomes.push({ title: c.title, ...evaluateCacheResetOutcome(r, en, fmt) });
              }
            }
            const agg = evaluatePrepareExecutionResults(outcomes, en);
            showToast(agg.summary, agg.tone === 'ok' ? 'ok' : agg.tone);
            const execOut = out.querySelector('#r6-prep-exec-out');
            if (execOut) {
              execOut.innerHTML = `
                <div class="rev4-note-box" style="border-color:${agg.tone === 'ok' ? 'var(--accent)' : 'var(--warn)'};">
                  <strong>${esc(agg.summary)}</strong>
                  ${outcomes.map((o) => `<div class="item-path" style="margin-top:4px;">• ${esc(o.title)}: ${esc(o.message)}</div>`).join('')}
                </div>
              `;
            }
          },
        });
      });
    } catch (err) {
      out.innerHTML = `<div class="error-state-box">${esc(err.message)}</div>`;
    }
  });

  // B. SSD Hız Testi (Açık Onay + Boş Alan Koruması + Güvenli Kaldırma)
  const ssdCard = document.createElement('div');
  ssdCard.className = 'card';
  ssdCard.style.marginTop = '16px';
  ssdCard.innerHTML = `
    <div class="card-title">${txt(en, 'SSD Hız Testi (Onaylı & Boş Alan Korumalı)', 'SSD Speed Test (Confirmed & Free-Space Protected)')}</div>
    <p class="rev4-sub">${txt(en, 'Yalnızca açık onayınızla sınırlı benzersiz geçici dosya yazar, hızı ölçer ve anında kaldırır. İzole Mac25 kipinde gerçek diskte test başlatılmaz.', 'Writes a small unique temp file only after explicit confirmation, measures speed, and removes it safely. Blocked on real disks in isolated Mac25 mode.')}</p>
    <div class="rev4-form-grid" style="grid-template-columns:2fr 1fr;">
      <div class="rev4-field">
        <label for="r6-ssd-dir">${txt(en, 'Hedef SSD / Klasör', 'Target SSD / Folder')}</label>
        <div class="rev4-field-row">
          <input id="r6-ssd-dir" placeholder="/Volumes/FastSSD" />
          <button class="btn btn-sm" id="r6-ssd-pick">${txt(en, 'Seç', 'Pick')}</button>
        </div>
      </div>
      <div class="rev4-field">
        <label for="r6-ssd-size">${txt(en, 'Test Boyutu', 'Test Size')}</label>
        <select id="r6-ssd-size" class="rev6-select">
          <option value="16">16 MB</option>
          <option value="32" selected>32 MB</option>
          <option value="64">64 MB</option>
          <option value="128">128 MB</option>
        </select>
      </div>
    </div>
    <div style="margin-top:10px;">
      <button class="btn btn-primary btn-sm" id="r6-ssd-run">${txt(en, 'SSD Hız Testini Başlat', 'Run SSD Speed Test')}</button>
    </div>
    <div id="r6-ssd-out" style="margin-top:12px;"></div>
  `;
  container.appendChild(ssdCard);

  ssdCard.querySelector('#r6-ssd-pick')?.addEventListener('click', async () => {
    const dir = nativeBridge()?.pickDirectory ? await nativeBridge().pickDirectory() : window.prompt(txt(en, 'SSD / Klasör yolu:', 'SSD / Folder path:'));
    if (dir) ssdCard.querySelector('#r6-ssd-dir').value = dir;
  });

  ssdCard.querySelector('#r6-ssd-run')?.addEventListener('click', () => {
    const targetDir = ssdCard.querySelector('#r6-ssd-dir').value.trim();
    const sizeMb = Number(ssdCard.querySelector('#r6-ssd-size').value || 32);
    if (!targetDir) {
      showToast(txt(en, 'Önce hedef SSD veya klasör seçin.', 'Select a target SSD or folder first.'), 'warn');
      return;
    }
    openConfirmModal({
      title: txt(en, 'SSD Hız Testi Onayı', 'Confirm SSD Speed Test'),
      description: txt(en, `Seçilen klasörde ${sizeMb} MB benzersiz geçici dosya oluşturulup okunacak ve işlem sonunda güvenle silinecektir.`, `A unique ${sizeMb} MB temporary file will be written, read, and safely removed.`),
      summary: {
        scope: targetDir,
        count: '1 geçici test dosyası',
        size: `${sizeMb} MB`,
        protectedCount: txt(en, 'Mevcut dosyalara dokunulmaz; boş alan koruması aktif', 'Existing files untouched; free-space guard active'),
        note: txt(en, 'İzole Mac25 kipinde gerçek diskte test başlatılmaz.', 'Blocked on real disks in isolated Mac25 mode.'),
      },
      items: [{ path: targetDir, bytes: sizeMb * 1024 * 1024 }],
      confirmLabel: txt(en, 'Testi Başlat', 'Start Test'),
      onConfirm: async () => {
        const out = ssdCard.querySelector('#r6-ssd-out');
        try {
          const res = await api('POST /api/rev6/ssd/benchmark', { targetDir, sizeMb, confirmed: true });
          if (!res.ok) {
            showToast(res.reason || txt(en, 'SSD testi başlatılmadı.', 'SSD test not started.'), 'warn');
            out.innerHTML = `<div class="rev4-note-box">${esc(res.reason || '')}</div>`;
            return;
          }
          out.innerHTML = `<div class="rev4-note-box" style="border-color:var(--accent);">${txt(en, 'Yazma:', 'Write:')} <strong>${res.writeMBps} MB/s</strong> · ${txt(en, 'Okuma:', 'Read:')} <strong>${res.readMBps} MB/s</strong> · ${txt(en, 'Geçici dosya kaldırıldı:', 'Temp file removed:')} ${res.cleanedUp ? '✓' : '—'}</div>`;
        } catch (err) {
          showToast(err.message, 'error');
        }
      },
    });
  });

  // C. Eski Render Adayları (Proje & Kaynak Korumalı, Otomatik Silme Yok)
  const renderCard = document.createElement('div');
  renderCard.className = 'card';
  renderCard.style.marginTop = '16px';
  renderCard.innerHTML = `
    <div class="card-title">${txt(en, 'Eski Render Adayları (Proje & Kaynak Korumalı)', 'Old Render Candidates (Project & Source Protected)')}</div>
    <p class="rev4-sub">${txt(en, 'Render/export/preview klasörlerindeki eski çıktıları yaş ve boyuta göre listeler. Proje (.prproj/.aep/.drp), kaynak medya, proxy ve LUT dosyaları korunur; otomatik silme yok.', 'Lists old outputs in render/export/preview folders by age and size. Projects, raw media, proxies, and LUTs are protected; no auto-delete.')}</p>
    <div class="rev4-form-grid" style="grid-template-columns:2fr 1fr;">
      <div class="rev4-field">
        <label for="r6-ren-dir">${txt(en, 'Proje / Render Klasörü', 'Project / Render Folder')}</label>
        <div class="rev4-field-row">
          <input id="r6-ren-dir" placeholder="/Volumes/Projects" />
          <button class="btn btn-sm" id="r6-ren-pick">${txt(en, 'Seç', 'Pick')}</button>
        </div>
      </div>
      <div class="rev4-field">
        <label for="r6-ren-age">${txt(en, 'En Az Yaş', 'Minimum Age')}</label>
        <select id="r6-ren-age" class="rev6-select">
          <option value="7">7+ ${txt(en, 'gün', 'days')}</option>
          <option value="14" selected>14+ ${txt(en, 'gün', 'days')}</option>
          <option value="30">30+ ${txt(en, 'gün', 'days')}</option>
          <option value="60">60+ ${txt(en, 'gün', 'days')}</option>
        </select>
      </div>
    </div>
    <div style="margin-top:10px;">
      <button class="btn btn-primary btn-sm" id="r6-ren-run">${txt(en, 'Eski Render Adaylarını Tara', 'Scan Old Render Candidates')}</button>
    </div>
    <div id="r6-ren-out" style="margin-top:12px;"></div>
  `;
  container.appendChild(renderCard);

  renderCard.querySelector('#r6-ren-pick')?.addEventListener('click', async () => {
    const dir = nativeBridge()?.pickDirectory ? await nativeBridge().pickDirectory() : window.prompt(txt(en, 'Klasör yolu:', 'Folder path:'));
    if (dir) renderCard.querySelector('#r6-ren-dir').value = dir;
  });

  renderCard.querySelector('#r6-ren-run')?.addEventListener('click', async () => {
    const dir = renderCard.querySelector('#r6-ren-dir').value.trim();
    const minAgeDays = Number(renderCard.querySelector('#r6-ren-age').value || 14);
    const out = renderCard.querySelector('#r6-ren-out');
    if (!dir) {
      showToast(txt(en, 'Önce bir proje veya render klasörü seçin.', 'Select a project or render folder first.'), 'warn');
      return;
    }
    try {
      const res = await api('POST /api/rev6/renders/scan', { dir, minAgeDays });
      const list = res.candidates || [];
      out.innerHTML = `
        <div class="rev4-note-box" style="margin-bottom:10px;"><strong>${list.length}</strong> ${txt(en, 'eski render adayı', 'old render candidates')} (${fmt(res.totalCandidateBytes || 0)}) · <strong>${res.protectedCount || 0}</strong> ${txt(en, 'proje/kaynak öğe korundu · otomatik silme kapalı', 'project/source items protected · auto-delete off')}</div>
        <div class="item-list">
          ${list.length === 0 ? `<div style="color:var(--muted);text-align:center;padding:12px;">${txt(en, 'Belirtilen yaştan eski render adayı bulunamadı.', 'No render candidates older than threshold.')}</div>` : list.slice(0, 25).map((c) => `
            <div class="item-row">
              <div style="min-width:0;flex:1;">
                <div class="item-name">${esc(c.name)} <span class="rev4-badge">${c.ageDays} ${txt(en, 'gün', 'days')}</span></div>
                <div class="item-path">${esc(c.path)} · ${esc(c.reason)}</div>
              </div>
              <div style="display:flex;align-items:center;gap:8px;">
                <span class="item-size">${fmt(c.bytes)}</span>
                <button class="btn btn-sm r6-ren-reveal" data-path="${esc(c.path)}">${txt(en, 'Finder’da Göster', 'Show in Finder')}</button>
              </div>
            </div>
          `).join('')}
        </div>
      `;
      out.querySelectorAll('.r6-ren-reveal').forEach((b) => {
        b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); revealSafe(api, b.dataset.path, en, showToast); });
      });
    } catch (err) {
      out.innerHTML = `<div class="error-state-box">${esc(err.message)}</div>`;
    }
  });
}

/* ======================== 8. YEREL CLEAN MY OER ASİSTANI (KÜÇÜK AÇILIR BİLDİRİM/ÖNERİ SAYACI) ======================== */
export async function mountLocalAssistantPanel(container, ctx) {
  const { api, en, escapeHtml: esc } = ctx;
  try {
    const data = await api('GET /api/rev6/assistant/insights');
    const findings = data?.findings || [];
    if (!findings.length || !container.isConnected) return;

    // Eski büyük Asistan kartı yerine üst çubukta (veya ana ekran üst köşesinde) küçük açılır öneri sayacı
    const topbarRight = document.querySelector('.topbar-right');
    document.getElementById('r7-assistant-wrap')?.remove();

    const wrap = document.createElement('div');
    wrap.id = 'r7-assistant-wrap';
    wrap.className = 'r7-assistant-wrap';
    wrap.innerHTML = `
      <button type="button" class="btn btn-sm topbar-chip r7-assistant-trigger" id="r7-assistant-trigger" aria-expanded="false" aria-controls="r7-assistant-popover" title="${txt(en, 'Yerel öneri ve bildirimler', 'Local tips & notifications')}">
        <span aria-hidden="true">✦</span>
        <span class="r7-assistant-count">${findings.length}</span>
      </button>
      <div class="r7-assistant-popover" id="r7-assistant-popover" role="region" aria-label="${txt(en, 'Yerel Öneriler', 'Local Suggestions')}" hidden>
        <div class="r7-assistant-pop-head">
          <strong>✦ ${txt(en, 'Yerel Öneriler', 'Local Suggestions')}</strong>
          <span class="rev4-badge rev4-badge-protected">${txt(en, '100% Yerel', '100% Local')}</span>
        </div>
        <div class="r7-assistant-list">
          ${findings.map((f) => `
            <div class="r7-assistant-item">
              <div style="min-width:0;flex:1;">
                <div class="item-name" style="font-size:12.5px;">${esc(f.title)}</div>
                <div class="item-path" style="font-size:11.5px;">${esc(f.explanation)}</div>
              </div>
              <button type="button" class="btn btn-sm" data-goto="${esc(f.actionView)}">${esc(f.actionLabel)}</button>
            </div>
          `).join('')}
        </div>
      </div>
    `;

    if (topbarRight) {
      topbarRight.insertBefore(wrap, topbarRight.firstChild);
    } else {
      container.prepend(wrap);
    }

    const trigger = wrap.querySelector('#r7-assistant-trigger');
    const pop = wrap.querySelector('#r7-assistant-popover');
    const closePop = () => {
      if (!pop) return;
      pop.hidden = true;
      trigger?.setAttribute('aria-expanded', 'false');
    };
    trigger?.addEventListener('click', (e) => {
      e.stopPropagation();
      const next = pop.hidden;
      pop.hidden = !next;
      trigger.setAttribute('aria-expanded', next ? 'true' : 'false');
    });
    pop?.addEventListener('click', (e) => {
      if (e.target.closest('[data-goto]')) closePop();
    });
    document.addEventListener('click', (e) => {
      if (!wrap.contains(e.target)) closePop();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closePop();
    });
  } catch {
    // sessiz geç
  }
}
