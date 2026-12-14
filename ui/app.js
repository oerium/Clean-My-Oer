/**
 * OER Temizlik Robotu v3 — Arayüz Denetleyicisi
 * - Hem Electron IPC (Windows/macOS) hem 127.0.0.1 HTTP köprüsüyle (Native Swift) uyumludur.
 * - Açılışta URL'deki ?token= parametresini history.replaceState ile temizler.
 * - 6 tasarım teması + Canlı Renk Stüdyosu + Sunburst Alan Merceği + Collector Sepeti.
 */

import { THEME_PRESETS, applyThemeToDocument } from './themes.js';
import { I18N } from './i18n.js';

const state = {
  meta: { name: 'OER Temizlik Robotu', version: '...', build: 0, platform: 'macos' },
  settings: null,
  currentView: 'smart',
  collector: [],
  shredQueue: [],
  smartData: null,
};

// Sayfa açılışında URL'deki ?token= parametresini adres çubuğundan temizle
(function stripTokenFromUrl() {
  try {
    const u = new URL(window.location.href);
    if (u.searchParams.has('token')) {
      u.searchParams.delete('token');
      window.history.replaceState({}, document.title, u.pathname + u.search + u.hash);
    }
  } catch {
    // file:// veya özel protokolde yoksay
  }
})();

function getSessionToken() {
  const t = window.__OER_SESSION_TOKEN__;
  return t && t !== '__SESSION_TOKEN__' ? t : '';
}

function t(keyPath) {
  const lang = state.settings?.language === 'en' ? 'en' : 'tr';
  const parts = keyPath.split('.');
  let cur = I18N[lang];
  for (const p of parts) cur = cur?.[p];
  return cur || keyPath;
}

function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / Math.pow(1024, i)).toFixed(i >= 2 ? 2 : 0)} ${units[i]}`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function showToast(msg, type = 'info') {
  const box = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${type === 'warn' ? 'toast-warn' : type === 'error' ? 'toast-error' : ''}`;
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => el.remove(), 3800);
}

/** Hem Electron IPC hem yerel HTTP köprüsü üzerinden tek tip API çağrısı. */
async function api(route, payload = {}, query = {}) {
  if (window.OERBridge && typeof window.OERBridge.callApi === 'function') {
    const res = await window.OERBridge.callApi(route, payload, query);
    if (!res?.ok) throw new Error(res?.error || 'IPC hatası');
    return res.data;
  }

  const [method, endpoint] = route.split(' ');
  const qs = new URLSearchParams(query).toString();
  const url = qs ? `${endpoint}?${qs}` : endpoint;
  const token = getSessionToken();
  const headers = {
    'X-Auth-Token': token,
    'X-Session-Token': token,
  };
  const opts = { method, headers };
  if (method === 'POST' || method === 'PUT') {
    headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(payload);
  }
  const resp = await fetch(url, opts);
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
  return data;
}

/** Tam Yol + Boyut Önizlemeli Erişilebilir Onay Modalı (Escape iptal, varsayılan odak İptal). */
function openConfirmModal({ title, description, items = [], confirmLabel, onConfirm }) {
  const modal = document.getElementById('confirm-modal');
  const titleEl = document.getElementById('modal-title');
  const descEl = document.getElementById('modal-desc');
  const listEl = document.getElementById('modal-path-list');
  const btnCancel = document.getElementById('modal-cancel');
  const btnConfirm = document.getElementById('modal-confirm');

  titleEl.textContent = title;
  descEl.textContent = description;
  btnConfirm.textContent = confirmLabel || t('actions.confirm');

  const preview = items.slice(0, 50);
  listEl.innerHTML = preview.length
    ? preview.map((it) => `
        <div class="modal-path-item">
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(it.path)}">${escapeHtml(it.path)}</span>
          <span style="color:var(--accent);flex-shrink:0;">${formatBytes(it.bytes || 0)}</span>
        </div>
      `).join('') + (items.length > 50 ? `<div style="padding-top:6px;color:var(--muted);">+${items.length - 50} öğe daha...</div>` : '')
    : '<div style="color:var(--muted);">Seçili öğe listelenmedi.</div>';

  const close = () => {
    modal.classList.remove('open');
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };

  btnCancel.onclick = close;
  modal.onclick = (e) => { if (e.target === modal) close(); };
  btnConfirm.onclick = async () => {
    close();
    await onConfirm();
  };

  document.addEventListener('keydown', onKey);
  modal.classList.add('open');
  btnCancel.focus();
}

function renderLoading(root, message = 'Taranıyor...') {
  root.innerHTML = `<div class="card" style="text-align:center;padding:42px;color:var(--muted);">${escapeHtml(message)}</div>`;
}

function renderLoadError(root, errorMsg, retryFn) {
  root.innerHTML = `
    <div class="error-state-box">
      <div style="font-weight:700;font-size:15px;margin-bottom:6px;">Veri Yüklenemedi</div>
      <div style="color:var(--muted);font-size:13px;margin-bottom:14px;">${escapeHtml(errorMsg)}</div>
      <button class="btn btn-primary" id="btn-retry-load">${escapeHtml(t('actions.retry'))}</button>
    </div>
  `;
  root.querySelector('#btn-retry-load')?.addEventListener('click', retryFn);
}

function applyI18nLabels() {
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = t(el.dataset.i18n);
  });
  const dryBadge = document.getElementById('dryrun-badge');
  const modeBadge = document.getElementById('mode-badge');
  if (dryBadge) {
    dryBadge.style.display = state.settings?.dryRunMode ? 'inline-flex' : 'none';
    dryBadge.textContent = t('badges.dryRun');
  }
  if (modeBadge) {
    modeBadge.textContent = state.settings?.deleteMode === 'permanent' ? t('badges.permMode') : t('badges.trashMode');
  }
}

/* ======================== MODÜL GÖRÜNÜMLERİ ======================== */

async function loadSmartCare() {
  const root = document.getElementById('view-root');
  renderLoading(root, 'Sistem sağlığı ve temizlenebilir alanlar analiz ediliyor...');
  try {
    const data = await api('GET /api/scan/smart');
    state.smartData = data;
    const score = data.healthScore || 80;
    const circ = 2 * Math.PI * 56;
    const dashOffset = circ * (1 - score / 100);

    root.innerHTML = `
      <div class="hero-card">
        <div class="score-ring-wrap">
          <svg width="138" height="138" viewBox="0 0 138 138">
            <circle cx="69" cy="69" r="56" fill="none" stroke="var(--surface-2)" stroke-width="11"/>
            <circle cx="69" cy="69" r="56" fill="none" stroke="var(--accent)" stroke-width="11"
              stroke-linecap="round" stroke-dasharray="${circ}" stroke-dashoffset="${dashOffset}"
              transform="rotate(-90 69 69)"/>
          </svg>
          <div class="score-ring-label">
            <span class="score-num">${score}</span>
            <span class="score-cap">Sağlık Skoru</span>
          </div>
        </div>
        <div>
          <h2 style="margin:0 0 6px 0;font-size:21px;">Akıllı Bakım Özeti</h2>
          <p style="margin:0;color:var(--muted);">
            <strong>${formatBytes(data.cleanableBytes)}</strong> güvenli temizlenebilir alan tespit edildi.
            ${state.settings?.dryRunMode ? 'Simülasyon Modu açık olduğu için hiçbir dosya silinmez.' : 'Varsayılan olarak öğeler geri alınabilir Çöp Kutusuna taşınır.'}
          </p>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;">
          <button class="btn btn-primary" id="btn-smart-clean" ${data.safeCandidatePaths.length === 0 ? 'disabled' : ''}>
            ✦ ${escapeHtml(t('actions.smartClean'))}
          </button>
          <button class="btn" id="btn-smart-rescan">↻ ${escapeHtml(t('actions.rescan'))}</button>
        </div>
      </div>

      <div class="grid-4">
        <div class="card">
          <div class="card-title">Disk Kullanımı</div>
          <div class="metric-big">${data.stats.diskPercent}%</div>
          <div class="metric-sub">${formatBytes(data.stats.diskFree)} boş alan</div>
          <div class="progress-track"><div class="progress-fill" style="width:${data.stats.diskPercent}%"></div></div>
        </div>
        <div class="card">
          <div class="card-title">Bellek (RAM)</div>
          <div class="metric-big">${data.stats.memPercent}%</div>
          <div class="metric-sub">${formatBytes(data.stats.memUsed)} / ${formatBytes(data.stats.memTotal)}</div>
          <div class="progress-track"><div class="progress-fill" style="width:${data.stats.memPercent}%"></div></div>
        </div>
        <div class="card">
          <div class="card-title">Sistem &amp; Kurgu Önbelleği</div>
          <div class="metric-big">${formatBytes(data.pillars.junk.totalBytes + data.pillars.creative.totalBytes)}</div>
          <div class="metric-sub">${data.pillars.junk.count + data.pillars.creative.count} aktif önbellek grubu</div>
        </div>
        <div class="card">
          <div class="card-title">Güvenlik Kalkanı</div>
          <div class="metric-big">${data.pillars.security.score}/100</div>
          <div class="metric-sub">${data.pillars.security.threatCount === 0 ? 'Şüpheli tehdit yok' : `${data.pillars.security.threatCount} şüpheli öğe`}</div>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-title">Hızlı Modüller</div>
          <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;">
            <button class="btn btn-sm" data-goto="creative">▶ Kurgu &amp; Render (${formatBytes(data.pillars.creative.totalBytes)})</button>
            <button class="btn btn-sm" data-goto="clutter">◫ İndirme &amp; Arşiv (${formatBytes(data.pillars.clutter.totalBytes)})</button>
            <button class="btn btn-sm" data-goto="spacelens">◎ Alan Merceği (Sunburst)</button>
            <button class="btn btn-sm" data-goto="large">❐ Büyük &amp; Kopya Dosyalar</button>
            <button class="btn btn-sm" data-goto="settings">◐ Renk Stüdyosu</button>
          </div>
        </div>
        <div class="card">
          <div class="card-title">Sistem Bilgisi</div>
          <div style="font-size:13px;color:var(--muted);line-height:1.8;">
            İşletim Sistemi: <strong style="color:var(--text);">${escapeHtml(data.stats.osName)}</strong> (${escapeHtml(data.stats.arch)})<br/>
            İşlemci: <strong style="color:var(--text);">${escapeHtml(data.stats.cpuModel)}</strong> (${data.stats.cpuCores} çekirdek)<br/>
            Korunan Klasör (Whitelist): <strong style="color:var(--text);">${state.settings?.whitelist?.length || 0}</strong> kayıt
          </div>
        </div>
      </div>
    `;

    root.querySelector('#btn-smart-rescan')?.addEventListener('click', loadSmartCare);
    root.querySelector('#btn-smart-clean')?.addEventListener('click', () => {
      openConfirmModal({
        title: 'Akıllı Temizlik Onayı',
        description: `${data.safeCandidatePaths.length} güvenli önbellek ve yarım indirme öğesi işlenecek.`,
        items: data.safeCandidatePaths,
        onConfirm: async () => {
          const res = await api('POST /api/clean', { paths: data.safeCandidatePaths.map((x) => x.path) });
          if (!res.dryRun && res.cleanedCount === 0 && res.skippedCount > 0) {
            showToast(`Temizlenemedi (${res.skippedCount} atlandı): ${res.skipped?.[0]?.reason || 'Dosya kullanımda'}`, 'warn');
          } else {
            const skipNote = res.skippedCount > 0 ? ` (${res.skippedCount} kilitli öğe atlandı)` : '';
            showToast(
              res.dryRun
                ? `Simülasyon: ${res.cleanedCount} öğe (${formatBytes(res.freedBytes)}) temizlenebilirdi.`
                : `${res.cleanedCount} öğe temizlendi (${formatBytes(res.freedBytes)} açıldı)${skipNote}.`
            );
          }
          await loadSmartCare();
        },
      });
    });
  } catch (err) {
    renderLoadError(root, err.message, loadSmartCare);
  }
}

async function loadCategoryView(category, title, desc) {
  const root = document.getElementById('view-root');
  renderLoading(root, `${title} taranıyor...`);
  try {
    const data = await api(`GET /api/scan/${category}`);
    const items = data.items || [];

    root.innerHTML = `
      <div class="card" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;gap:12px;">
        <div>
          <h2 style="margin:0 0 4px 0;font-size:18px;">${escapeHtml(title)}</h2>
          <div style="color:var(--muted);font-size:13px;">${escapeHtml(desc)} — Toplam: <strong style="color:var(--accent);">${formatBytes(data.totalBytes)}</strong></div>
        </div>
        <div style="display:flex;gap:8px;">
          <button class="btn" id="btn-cat-rescan">↻ Yenile</button>
          <button class="btn btn-primary" id="btn-cat-clean" ${items.length === 0 ? 'disabled' : ''}>Seçilenleri Temizle</button>
        </div>
      </div>
      <div class="item-list" id="cat-list">
        ${items.length === 0
          ? '<div class="card" style="color:var(--muted);text-align:center;">Temizlenecek kalıntı bulunamadı. Sistem tertemiz!</div>'
          : items.map((it) => `
              <label class="item-row">
                <div class="item-left">
                  <input type="checkbox" class="cat-check" data-path="${escapeHtml(it.path)}" data-bytes="${it.bytes}" ${it.safe && !it.protected ? 'checked' : ''} ${it.protected ? 'disabled' : ''} />
                  <div style="min-width:0;">
                    <div class="item-name">${escapeHtml(it.name)} ${it.protected ? '<span class="pill">Korunuyor</span>' : ''}</div>
                    <div class="item-path">${escapeHtml(it.path)} (${it.fileCount} dosya)</div>
                  </div>
                </div>
                <div class="item-size">${formatBytes(it.bytes)}</div>
              </label>
            `).join('')}
      </div>
    `;

    root.querySelector('#btn-cat-rescan')?.addEventListener('click', () => loadCategoryView(category, title, desc));
    root.querySelector('#btn-cat-clean')?.addEventListener('click', () => {
      const checked = Array.from(root.querySelectorAll('.cat-check:checked')).map((el) => ({
        path: el.dataset.path,
        bytes: Number(el.dataset.bytes || 0),
      }));
      if (checked.length === 0) {
        showToast('Önce en az bir öğe seçin.', 'warn');
        return;
      }
      openConfirmModal({
        title: `${title} — Temizleme Onayı`,
        description: `Seçili ${checked.length} klasör/öğe işlenecek.`,
        items: checked,
        onConfirm: async () => {
          const res = await api('POST /api/clean', { paths: checked.map((c) => c.path) });
          if (!res.dryRun && res.cleanedCount === 0 && res.skippedCount > 0) {
            showToast(`Temizlenemedi (${res.skippedCount} atlandı): ${res.skipped?.[0]?.reason || 'Dosya kullanımda'}`, 'warn');
          } else {
            const skipNote = res.skippedCount > 0 ? ` (${res.skippedCount} kilitli öğe atlandı)` : '';
            showToast(res.dryRun
              ? `Simülasyon: ${res.cleanedCount} öğe (${formatBytes(res.freedBytes)})`
              : `${res.cleanedCount} öğe temizlendi (${formatBytes(res.freedBytes)})${skipNote}.`);
          }
          await loadCategoryView(category, title, desc);
        },
      });
    });
  } catch (err) {
    renderLoadError(root, err.message, () => loadCategoryView(category, title, desc));
  }
}

async function loadClutter() {
  const root = document.getElementById('view-root');
  renderLoading(root, 'İndirilenler klasörü taranıyor...');
  try {
    const data = await api('GET /api/scan/clutter');
    const items = data.items || [];
    root.innerHTML = `
      <div class="card" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;">
        <div>
          <h2 style="margin:0 0 4px 0;font-size:18px;">İndirme &amp; Çıkarılmış Arşivler</h2>
          <div style="color:var(--muted);font-size:13px;">Kurulum paketleri (.dmg/.pkg/.msi), yarım indirmeler ve klasöre açılmış arşivler — Toplam: <strong style="color:var(--accent);">${formatBytes(data.totalBytes)}</strong></div>
        </div>
        <button class="btn btn-primary" id="btn-clutter-clean" ${items.length === 0 ? 'disabled' : ''}>Seçilenleri Temizle</button>
      </div>
      <div class="item-list">
        ${items.length === 0
          ? '<div class="card" style="color:var(--muted);text-align:center;">Gereksiz indirme veya kurulum paketi bulunamadı.</div>'
          : items.map((it) => `
              <label class="item-row">
                <div class="item-left">
                  <input type="checkbox" class="clutter-check" data-path="${escapeHtml(it.path)}" data-bytes="${it.bytes}" />
                  <div style="min-width:0;">
                    <div class="item-name">${escapeHtml(it.name)} <span class="pill">${escapeHtml(it.reason)}</span></div>
                    <div class="item-path">${escapeHtml(it.path)}</div>
                  </div>
                </div>
                <div class="item-size">${formatBytes(it.bytes)}</div>
              </label>
            `).join('')}
      </div>
    `;
    root.querySelector('#btn-clutter-clean')?.addEventListener('click', () => {
      const checked = Array.from(root.querySelectorAll('.clutter-check:checked')).map((el) => ({
        path: el.dataset.path,
        bytes: Number(el.dataset.bytes || 0),
      }));
      if (!checked.length) return showToast('Önce silinecek dosyaları seçin.', 'warn');
      openConfirmModal({
        title: 'İndirme Temizliği Onayı',
        description: `${checked.length} dosya temizlenecek.`,
        items: checked,
        onConfirm: async () => {
          const res = await api('POST /api/clean', { paths: checked.map((c) => c.path) });
          showToast(`${res.cleanedCount} dosya işlendi (${formatBytes(res.freedBytes)}).`);
          await loadClutter();
        },
      });
    });
  } catch (err) {
    renderLoadError(root, err.message, loadClutter);
  }
}

async function loadTrash() {
  const root = document.getElementById('view-root');
  renderLoading(root, 'Çöp Kutusu kontrol ediliyor...');
  try {
    const data = await api('GET /api/scan/trash');
    const needsFda = Boolean(data.permissionDenied && state.meta.platform === 'macos');
    root.innerHTML = `
      <div class="card" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;gap:12px;flex-wrap:wrap;">
        <div>
          <h2 style="margin:0 0 4px 0;font-size:18px;">Çöp Kutusu</h2>
          <div style="color:var(--muted);font-size:13px;">Tespit edilen boyut: <strong style="color:var(--accent);">${formatBytes(data.totalBytes)}</strong> (${data.fileCount} öğe${data.source === 'system' ? ' · Finder' : ''})</div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${needsFda ? '<button class="btn" id="btn-open-fda">Tam Disk Erişimi Ver</button>' : ''}
          <button class="btn" id="btn-trash-rescan">↻ Yenile</button>
          <button class="btn btn-danger" id="btn-empty-trash">⌫ ${escapeHtml(t('actions.emptyTrash'))}</button>
        </div>
      </div>
      ${needsFda && (data.items || []).length === 0
        ? '<div class="card" style="margin-bottom:12px;border-color:var(--accent);font-size:13px;color:var(--muted);">macOS gizlilik koruması nedeniyle ~/.Trash doğrudan okunamadı. <strong>Tam Disk Erişimi Ver</strong> butonuna tıklayıp uygulamayı etkinleştirin veya doğrudan <strong>Çöp Kutusunu Boşalt</strong> butonunu kullanın.</div>'
        : ''}
      <div class="item-list">
        ${(data.items || []).length === 0
          ? '<div class="card" style="color:var(--muted);text-align:center;">Çöp Kutusu boş.</div>'
          : data.items.map((it) => `
              <div class="item-row">
                <div class="item-left">
                  <div style="min-width:0;">
                    <div class="item-name">${escapeHtml(it.name)}</div>
                    <div class="item-path">${escapeHtml(it.path)}</div>
                  </div>
                </div>
                <div class="item-size">${formatBytes(it.bytes)}</div>
              </div>
            `).join('')}
      </div>
    `;
    root.querySelector('#btn-trash-rescan')?.addEventListener('click', loadTrash);
    root.querySelector('#btn-open-fda')?.addEventListener('click', async () => {
      const res = await api('POST /api/permissions/fda');
      showToast(res.message || 'Sistem Ayarları açıldı.');
    });
    root.querySelector('#btn-empty-trash')?.addEventListener('click', () => {
      openConfirmModal({
        title: 'Çöp Kutusunu Boşalt',
        description: 'Çöp Kutusundaki tüm öğeler kalıcı olarak silinecek.',
        items: data.items || [],
        confirmLabel: 'Çöp Kutusunu Boşalt',
        onConfirm: async () => {
          const res = await api('POST /api/trash/empty');
          showToast(res.message || res.error || 'İşlem tamamlandı', res.ok ? 'info' : 'warn');
          await loadTrash();
        },
      });
    });
  } catch (err) {
    renderLoadError(root, err.message, loadTrash);
  }
}

async function loadSecurity() {
  const root = document.getElementById('view-root');
  renderLoading(root, 'Sistem güvenlik kalkanları ve başlangıç ajanları denetleniyor...');
  try {
    const data = await api('GET /api/scan/security');
    root.innerHTML = `
      <div class="card" style="margin-bottom:16px;">
        <h2 style="margin:0 0 6px 0;font-size:18px;">Güvenlik Kalkanı — Skor: <span style="color:var(--accent);">${data.securityScore}/100</span></h2>
        <div style="color:var(--muted);font-size:13px;">İşletim sistemi koruma katmanları ve bilinen adware imzalarının canlı durumu.</div>
      </div>
      <div class="grid-2">
        ${(data.shields || []).map((s) => `
          <div class="card">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <strong>${escapeHtml(s.name)}</strong>
              <span class="pill" style="color:${s.enabled ? 'var(--accent)' : 'var(--danger)'};">${s.enabled ? '● Aktif' : '○ Kapalı'}</span>
            </div>
            <div style="margin-top:8px;font-size:12px;color:var(--muted);">${escapeHtml(s.detail)}</div>
          </div>
        `).join('')}
      </div>
      <div class="card">
        <div class="card-title">Adware / Şüpheli Başlangıç Taraması</div>
        ${data.threats.length === 0
          ? '<div style="color:var(--accent);font-weight:600;">✓ Bilinen şüpheli reklam yazılımı veya zararlı başlangıç ajanı bulunamadı.</div>'
          : data.threats.map((th) => `<div class="item-row"><div><strong>${escapeHtml(th.name)}</strong><div class="item-path">${escapeHtml(th.path)}</div></div><span class="pill pill-warn">${escapeHtml(th.reason)}</span></div>`).join('')}
      </div>
    `;
  } catch (err) {
    renderLoadError(root, err.message, loadSecurity);
  }
}

async function loadStartup() {
  const root = document.getElementById('view-root');
  renderLoading(root, 'Başlangıç öğeleri listeleniyor...');
  try {
    const data = await api('GET /api/startup');
    const items = data.items || [];
    root.innerHTML = `
      <div class="card" style="margin-bottom:16px;">
        <h2 style="margin:0 0 4px 0;font-size:18px;">Başlangıç Öğeleri (Oturum Açılışı)</h2>
        <div style="color:var(--muted);font-size:13px;">Arka plan servislerini silmeden güvenle açıp kapatabilirsiniz.</div>
      </div>
      <div class="item-list">
        ${items.length === 0
          ? '<div class="card" style="color:var(--muted);text-align:center;">Kullanıcı başlangıç öğesi bulunamadı.</div>'
          : items.map((it) => `
              <div class="item-row">
                <div style="min-width:0;">
                  <div class="item-name">${escapeHtml(it.name)} <span class="pill" style="color:${it.enabled ? 'var(--accent)' : 'var(--muted)'};">${it.enabled ? '● Aktif' : '○ Duraklatıldı'}</span></div>
                  <div class="item-path">${escapeHtml(it.path)}</div>
                </div>
                <button class="btn btn-sm startup-toggle" data-id="${escapeHtml(it.id || it.name)}" data-path="${escapeHtml(it.path)}" data-next="${it.enabled ? '0' : '1'}">
                  ${it.enabled ? 'Duraklat' : 'Etkinleştir'}
                </button>
              </div>
            `).join('')}
      </div>
    `;
    root.querySelectorAll('.startup-toggle').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const res = await api('POST /api/startup/toggle', {
          id: btn.dataset.id,
          path: btn.dataset.path,
          enable: btn.dataset.next === '1',
        });
        showToast(res.ok ? 'Başlangıç öğesi güncellendi.' : (res.error || 'Güncellenemedi'), res.ok ? 'info' : 'warn');
        await loadStartup();
      });
    });
  } catch (err) {
    renderLoadError(root, err.message, loadStartup);
  }
}

async function loadMaintenance() {
  const root = document.getElementById('view-root');
  const tasks = [
    { id: 'dns', name: 'DNS Önbelleğini Sıfırla', desc: 'Ağ bağlantı ve sayfa açılış gecikmelerini giderir.' },
    { id: 'quicklook', name: 'Önizleme (QuickLook) Önbelleği', desc: 'Bozuk dosya küçük resimlerini yeniler.' },
    { id: 'lsregister', name: 'Birlikte Aç Listesini Onar', desc: 'Mükerrer "Birlikte Aç" menü girdilerini temizler.' },
    { id: 'fontcache', name: 'Yazı Tipi (Font) Önbelleği', desc: 'Tasarım/kurgu uygulamalarındaki font takılmalarını çözer.' },
    { id: 'clipboard', name: 'Sistem Panosunu Temizle', desc: 'Kopyalanmış hassas metin ve görselleri bellekten siler.' },
    { id: 'spotlight_status', name: 'Arama İndeks Durumu', desc: 'Sistem arama indeksinin aktifliğini doğrular.' },
  ];

  root.innerHTML = `
    <div class="card" style="margin-bottom:16px;">
      <h2 style="margin:0 0 4px 0;font-size:18px;">Sistem Bakımı</h2>
      <div style="color:var(--muted);font-size:13px;">OnyX ve Microsoft PC Manager ilhamlı, tek tıkla güvenli sistem bakım görevleri.</div>
    </div>
    <div class="grid-2">
      ${tasks.map((tk) => `
        <div class="card" style="display:flex;justify-content:space-between;align-items:center;gap:12px;">
          <div>
            <div style="font-weight:700;margin-bottom:4px;">${escapeHtml(tk.name)}</div>
            <div style="font-size:12.5px;color:var(--muted);">${escapeHtml(tk.desc)}</div>
          </div>
          <button class="btn btn-primary btn-sm maint-run" data-task="${tk.id}">Çalıştır</button>
        </div>
      `).join('')}
    </div>
  `;

  root.querySelectorAll('.maint-run').forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const res = await api('POST /api/maintenance/run', { taskId: btn.dataset.task });
        showToast(res.message || 'Bakım tamamlandı', res.ok ? 'info' : 'warn');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    });
  });
}

async function loadApps(tab = 'installed') {
  const root = document.getElementById('view-root');
  renderLoading(
    root,
    tab === 'leftovers'
      ? 'Daha önce silinmiş uygulamaların geride bıraktığı yetim atıklar taranıyor...'
      : 'Uygulamalar ve ilişkili kalıntı klasörleri taranıyor...'
  );
  try {
    if (tab === 'leftovers') {
      const data = await api('GET /api/scan/leftovers');
      const items = data.items || [];
      root.innerHTML = `
        <div class="card" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;gap:12px;flex-wrap:wrap;">
          <div>
            <h2 style="margin:0 0 4px 0;font-size:18px;">Uygulama Kaldırıcı &amp; Silinmiş Uygulama Atıkları</h2>
            <div style="color:var(--muted);font-size:13px;">Sistem ve kurulu uygulamalar korunarak tespit edilen yetim atık: <strong style="color:var(--accent);">${formatBytes(data.totalBytes)}</strong> (${items.length} öğe)</div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn btn-sm" id="tab-installed">Kurulu Uygulamalar</button>
            <button class="btn btn-sm btn-primary" id="tab-leftovers">Silinmiş Uygulama Atıkları</button>
            <button class="btn btn-sm btn-danger" id="btn-clean-leftovers" ${items.length === 0 ? 'disabled' : ''}>Seçilen Atıkları Temizle</button>
          </div>
        </div>
        <div class="item-list">
          ${items.length === 0
            ? '<div class="card" style="color:var(--muted);text-align:center;">Silinmiş uygulamalardan kalan yetim atık tespit edilmedi.</div>'
            : items.map((it) => `
                <label class="item-row">
                  <div class="item-left">
                    <input type="checkbox" class="leftover-check" data-path="${escapeHtml(it.path)}" data-bytes="${it.bytes}" />
                    <div style="min-width:0;">
                      <div class="item-name">${escapeHtml(it.name)} <span class="pill">${escapeHtml(it.location)}</span></div>
                      <div class="item-path">${escapeHtml(it.path)}</div>
                    </div>
                  </div>
                  <div class="item-size">${formatBytes(it.bytes)}</div>
                </label>
              `).join('')}
        </div>
      `;
      root.querySelector('#tab-installed')?.addEventListener('click', () => loadApps('installed'));
      root.querySelector('#tab-leftovers')?.addEventListener('click', () => loadApps('leftovers'));
      root.querySelector('#btn-clean-leftovers')?.addEventListener('click', () => {
        const checked = Array.from(root.querySelectorAll('.leftover-check:checked')).map((el) => ({
          path: el.dataset.path,
          bytes: Number(el.dataset.bytes || 0),
        }));
        if (!checked.length) return showToast('Önce temizlenecek atıkları seçin.', 'warn');
        openConfirmModal({
          title: 'Silinmiş Uygulama Atıklarını Temizle',
          description: `Seçili ${checked.length} yetim kalıntı öğesi işlenecek.`,
          items: checked,
          confirmLabel: 'Atıkları Temizle',
          onConfirm: async () => {
            const res = await api('POST /api/clean', { paths: checked.map((c) => c.path) });
            const skipMsg = res.skippedCount > 0 ? ` (${res.skippedCount} kilitli öğe atlandı)` : '';
            showToast(`${res.cleanedCount} atık temizlendi — ${formatBytes(res.freedBytes)} açıldı${skipMsg}.`);
            await loadApps('leftovers');
          },
        });
      });
      return;
    }

    const data = await api('GET /api/scan/apps');
    const apps = data.apps || [];
    root.innerHTML = `
      <div class="card" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;gap:12px;flex-wrap:wrap;">
        <div>
          <h2 style="margin:0 0 4px 0;font-size:18px;">Uygulama Kaldırıcı (Derin Kalıntı Avcısı)</h2>
          <div style="color:var(--muted);font-size:13px;">Kurulu uygulamaları kalıntılarıyla kaldırın veya daha önce silinen uygulamaların bıraktığı yetim atıkları tarayın.</div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn btn-sm btn-primary" id="tab-installed">Kurulu Uygulamalar</button>
          <button class="btn btn-sm" id="tab-leftovers">Silinmiş Uygulama Atıkları</button>
        </div>
      </div>
      <div class="item-list">
        ${apps.length === 0
          ? '<div class="card" style="color:var(--muted);text-align:center;">Uygulama listelenemedi.</div>'
          : apps.map((a, idx) => `
              <div class="item-row">
                <div style="min-width:0;">
                  <div class="item-name">${escapeHtml(a.name)} <span class="pill">${a.leftovers.length} kalıntı</span></div>
                  <div class="item-path">${escapeHtml(a.path)}</div>
                </div>
                <div style="display:flex;align-items:center;gap:10px;">
                  <div class="item-size">${formatBytes(a.bytes + a.leftoverBytes)}</div>
                  <button class="btn btn-sm btn-danger app-uninst" data-idx="${idx}">Kaldır</button>
                </div>
              </div>
            `).join('')}
      </div>
    `;
    root.querySelector('#tab-installed')?.addEventListener('click', () => loadApps('installed'));
    root.querySelector('#tab-leftovers')?.addEventListener('click', () => loadApps('leftovers'));
    root.querySelectorAll('.app-uninst').forEach((btn) => {
      btn.addEventListener('click', () => {
        const app = apps[Number(btn.dataset.idx)];
        if (!app) return;
        const targets = [{ path: app.path, bytes: app.bytes }, ...app.leftovers];
        openConfirmModal({
          title: `${app.name} — Uygulama ve Kalıntıları Kaldır`,
          description: `Uygulama paketi ve ilişkili ${app.leftovers.length} kalıntı klasörü Çöp Kutusuna taşınacak.`,
          items: targets,
          confirmLabel: 'Uygulamayı Kaldır',
          onConfirm: async () => {
            const res = await api('POST /api/clean', {
              paths: targets.map((x) => x.path),
              mode: 'trash',
              allowAdminPrompt: true,
            });
            if (!res.dryRun && res.cleanedCount === 0 && res.skippedCount > 0) {
              showToast(`${app.name} kaldırılamadı: ${res.skipped?.[0]?.reason || 'Yönetici izni gerekli'}`, 'warn');
            } else {
              showToast(`${app.name}: ${res.cleanedCount} öğe kaldırıldı (${formatBytes(res.freedBytes)}).`);
            }
            await loadApps('installed');
          },
        });
      });
    });
  } catch (err) {
    renderLoadError(root, err.message, () => loadApps(tab));
  }
}

async function loadExtensions() {
  const root = document.getElementById('view-root');
  renderLoading(root, 'Sistem ve kurgu eklentileri taranıyor...');
  try {
    const data = await api('GET /api/scan/extensions');
    const groups = data.groups || [];
    root.innerHTML = `
      <div class="card" style="margin-bottom:16px;">
        <h2 style="margin:0 0 4px 0;font-size:18px;">Eklentiler (Adobe CEP, VST3, AU, QuickLook)</h2>
        <div style="color:var(--muted);font-size:13px;">Kurulu eklentileri görüntüleyip klasörüne ulaşabilirsiniz.</div>
      </div>
      ${groups.length === 0
        ? '<div class="card" style="color:var(--muted);text-align:center;">Eklenti klasörlerinde öğe bulunamadı.</div>'
        : groups.map((g) => `
            <div class="card" style="margin-bottom:14px;">
              <div class="card-title">${escapeHtml(g.groupName)} (${g.items.length})</div>
              <div class="item-list">
                ${g.items.map((it) => `
                  <div class="item-row">
                    <div>
                      <div class="item-name">${escapeHtml(it.name)}</div>
                      <div class="item-path">${escapeHtml(it.path)}</div>
                    </div>
                    <div style="display:flex;align-items:center;gap:8px;">
                      <span class="item-size">${formatBytes(it.bytes)}</span>
                      <button class="btn btn-sm reveal-btn" data-path="${escapeHtml(it.path)}">Göster</button>
                    </div>
                  </div>
                `).join('')}
              </div>
            </div>
          `).join('')}
    `;
    bindRevealButtons(root);
  } catch (err) {
    renderLoadError(root, err.message, loadExtensions);
  }
}

/** İnteraktif SVG Sunburst + Klasör Barları + Collector Sepeti (Space Lens). */
async function loadSpaceLens(dirPath = null) {
  const root = document.getElementById('view-root');
  renderLoading(root, 'Alan Merceği disk haritası hesaplanıyor...');
  try {
    const data = await api('GET /api/spacelens', {}, dirPath ? { path: dirPath } : {});
    const entries = data.entries || [];
    const palette = ['#10B981', '#06B6D4', '#3B82F6', '#8B5CF6', '#F59E0B', '#EC4899', '#14B8A6', '#6366F1'];

    // Sunburst halka dilimleri (top 8)
    const topSlices = entries.slice(0, 8);
    const totalTop = topSlices.reduce((a, b) => a + b.bytes, 0) || 1;
    let angle = -Math.PI / 2;
    const svgPaths = topSlices.map((e, i) => {
      const frac = Math.max(0.02, e.bytes / totalTop);
      const nextAngle = angle + frac * Math.PI * 2;
      const rOut = 112; const rIn = 62;
      const cx = 130; const cy = 130;
      const x1 = cx + rOut * Math.cos(angle); const y1 = cy + rOut * Math.sin(angle);
      const x2 = cx + rOut * Math.cos(nextAngle); const y2 = cy + rOut * Math.sin(nextAngle);
      const x3 = cx + rIn * Math.cos(nextAngle); const y3 = cy + rIn * Math.sin(nextAngle);
      const x4 = cx + rIn * Math.cos(angle); const y4 = cy + rIn * Math.sin(angle);
      const largeArc = frac > 0.5 ? 1 : 0;
      const d = `M ${x1} ${y1} A ${rOut} ${rOut} 0 ${largeArc} 1 ${x2} ${y2} L ${x3} ${y3} A ${rIn} ${rIn} 0 ${largeArc} 0 ${x4} ${y4} Z`;
      angle = nextAngle;
      return `<path d="${d}" fill="${palette[i % palette.length]}" stroke="var(--bg)" stroke-width="2" class="sun-slice" data-path="${escapeHtml(e.path)}" data-isdir="${e.isDir ? '1' : '0'}"><title>${escapeHtml(e.name)} (${formatBytes(e.bytes)})</title></path>`;
    }).join('');

    root.innerHTML = `
      <div class="card" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;gap:12px;">
        <div style="min-width:0;">
          <h2 style="margin:0 0 4px 0;font-size:18px;">Alan Merceği (Space Lens)</h2>
          <div class="item-path" style="max-width:600px;">${escapeHtml(data.path)}</div>
        </div>
        <div style="display:flex;gap:8px;">
          ${data.parent ? `<button class="btn btn-sm" id="btn-sl-up">↑ Üst Klasör</button>` : ''}
          <button class="btn btn-sm btn-primary" id="btn-sl-clean-collector" ${state.collector.length === 0 ? 'disabled' : ''}>
            Sepeti Temizle (${state.collector.length})
          </button>
        </div>
      </div>

      <div class="spacelens-layout">
        <div class="sunburst-box">
          <svg width="260" height="260" viewBox="0 0 260 260">
            ${svgPaths}
            <text x="130" y="126" text-anchor="middle" fill="var(--text)" font-size="18" font-weight="800">${formatBytes(data.totalBytes)}</text>
            <text x="130" y="146" text-anchor="middle" fill="var(--muted)" font-size="11">Yerel Disk Kullanımı</text>
          </svg>
          <div style="font-size:12px;color:var(--muted);margin-top:8px;">Klasörlere tıklayarak derinlemesine inebilir veya Sepete ekleyebilirsiniz.</div>
        </div>

        <div class="item-list">
          ${entries.map((e, i) => `
            <div class="item-row">
              <div style="min-width:0;flex:1;">
                <div style="display:flex;align-items:center;gap:8px;">
                  <span style="width:10px;height:10px;border-radius:99px;background:${palette[i % palette.length]};flex-shrink:0;"></span>
                  <span class="item-name">${e.isDir ? '📁' : '📄'} ${escapeHtml(e.name)}</span>
                  ${e.cloudBytes > 0 ? `<span class="pill">Bulut: ${formatBytes(e.cloudBytes)}</span>` : ''}
                </div>
                <div class="progress-track" style="margin-top:6px;"><div class="progress-fill" style="width:${Math.max(2, e.percent)}%"></div></div>
              </div>
              <div style="display:flex;align-items:center;gap:8px;">
                <span class="item-size">${formatBytes(e.bytes)}</span>
                ${e.isDir ? `<button class="btn btn-sm sl-open" data-path="${escapeHtml(e.path)}">Aç</button>` : ''}
                <button class="btn btn-sm sl-collect" data-path="${escapeHtml(e.path)}" data-bytes="${e.bytes}">+ Sepet</button>
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    `;

    root.querySelector('#btn-sl-up')?.addEventListener('click', () => loadSpaceLens(data.parent));
    root.querySelectorAll('.sl-open').forEach((b) => b.addEventListener('click', () => loadSpaceLens(b.dataset.path)));
    root.querySelectorAll('.sun-slice').forEach((s) => {
      s.style.cursor = 'pointer';
      s.addEventListener('click', () => {
        if (s.dataset.isdir === '1') loadSpaceLens(s.dataset.path);
      });
    });
    root.querySelectorAll('.sl-collect').forEach((b) => {
      b.addEventListener('click', () => {
        const p = b.dataset.path;
        if (!state.collector.some((x) => x.path === p)) {
          state.collector.push({ path: p, bytes: Number(b.dataset.bytes || 0) });
          showToast('Sepete eklendi.');
          loadSpaceLens(data.path);
        }
      });
    });
    root.querySelector('#btn-sl-clean-collector')?.addEventListener('click', () => {
      openConfirmModal({
        title: 'Alan Merceği Sepet Temizliği',
        description: `Sepetteki ${state.collector.length} öğe işlenecek.`,
        items: state.collector,
        onConfirm: async () => {
          const res = await api('POST /api/clean', { paths: state.collector.map((x) => x.path) });
          state.collector = [];
          showToast(`${res.cleanedCount} öğe işlendi (${formatBytes(res.freedBytes)}).`);
          await loadSpaceLens(data.path);
        },
      });
    });
  } catch (err) {
    renderLoadError(root, err.message, () => loadSpaceLens(dirPath));
  }
}

async function loadLargeAndDuplicates() {
  const root = document.getElementById('view-root');
  renderLoading(root, 'Büyük dosyalar ve SHA-256 birebir kopyalar taranıyor...');
  try {
    const data = await api('GET /api/scan/large', {}, { min_mb: '50' });
    root.innerHTML = `
      <div class="card" style="margin-bottom:16px;">
        <h2 style="margin:0 0 4px 0;font-size:18px;">Büyük &amp; Kopya (Duplicate) Dosyalar</h2>
        <div style="color:var(--muted);font-size:13px;">Taranan klasör: ${escapeHtml(data.root)} — SHA-256 ile doğrulanan kopya israfı: <strong style="color:var(--accent);">${formatBytes(data.totalWastedBytes)}</strong></div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-title">50 MB+ Büyük Dosyalar (${data.largeFiles.length})</div>
          <div class="item-list" style="margin-top:10px;">
            ${data.largeFiles.length === 0
              ? '<div style="color:var(--muted);">50 MB üzeri dosya bulunamadı.</div>'
              : data.largeFiles.slice(0, 20).map((f) => `
                  <div class="item-row">
                    <div style="min-width:0;">
                      <div class="item-name">${escapeHtml(f.name)}</div>
                      <div class="item-path">${escapeHtml(f.path)}</div>
                    </div>
                    <div style="display:flex;align-items:center;gap:8px;">
                      <span class="item-size">${formatBytes(f.bytes)}</span>
                      <button class="btn btn-sm reveal-btn" data-path="${escapeHtml(f.path)}">Göster</button>
                    </div>
                  </div>
                `).join('')}
          </div>
        </div>

        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <div class="card-title" style="margin:0;">Birebir Kopyalar (SHA-256) (${data.duplicates.length} grup)</div>
            ${data.duplicates.length > 0 ? '<button class="btn btn-sm btn-primary" id="btn-clean-dups">Fazla Kopyaları Temizle</button>' : ''}
          </div>
          <div class="item-list" style="margin-top:10px;">
            ${data.duplicates.length === 0
              ? '<div style="color:var(--muted);">Birebir kopya dosya tespit edilmedi.</div>'
              : data.duplicates.slice(0, 15).map((g) => `
                  <div class="item-row" style="flex-direction:column;align-items:stretch;">
                    <div style="display:flex;justify-content:space-between;">
                      <strong>SHA-256: ${escapeHtml(g.sha256)}... (${g.files.length} kopya)</strong>
                      <span class="item-size">Tasarruf: ${formatBytes(g.wastedBytes)}</span>
                    </div>
                    <div style="margin-top:6px;font-size:11.5px;color:var(--muted);">
                      ${g.files.map((fp, i) => `<div>${i === 0 ? '✓ Orijinal: ' : '• Kopya: '}${escapeHtml(fp)}</div>`).join('')}
                    </div>
                  </div>
                `).join('')}
          </div>
        </div>
      </div>
    `;
    bindRevealButtons(root);
    root.querySelector('#btn-clean-dups')?.addEventListener('click', () => {
      const redundant = [];
      for (const g of data.duplicates) {
        for (const fp of g.files.slice(1)) redundant.push({ path: fp, bytes: g.bytes });
      }
      openConfirmModal({
        title: 'Fazla Kopyaları Temizle',
        description: `Orijinal dosyalar korunarak ${redundant.length} adet birebir kopya işlenecek.`,
        items: redundant,
        onConfirm: async () => {
          const res = await api('POST /api/clean', { paths: redundant.map((x) => x.path) });
          showToast(`${res.cleanedCount} kopya temizlendi (${formatBytes(res.freedBytes)}).`);
          await loadLargeAndDuplicates();
        },
      });
    });
  } catch (err) {
    renderLoadError(root, err.message, loadLargeAndDuplicates);
  }
}

async function loadDrives() {
  const root = document.getElementById('view-root');
  renderLoading(root, 'Harici sürücüler ve bulut klasörleri algılanıyor...');
  try {
    const data = await api('GET /api/drives');
    root.innerHTML = `
      <div class="grid-2">
        <div class="card">
          <div class="card-title">Takılı Diskler ve Harici Sürücüler (${data.drives.length})</div>
          <div class="item-list" style="margin-top:10px;">
            ${data.drives.length === 0
              ? '<div style="color:var(--muted);">Harici sürücü algılanmadı.</div>'
              : data.drives.map((d) => `
                  <div class="item-row">
                    <div style="min-width:0;flex:1;">
                      <div class="item-name">${escapeHtml(d.name)}</div>
                      <div class="item-path">${escapeHtml(d.path)} — ${formatBytes(d.free)} boş</div>
                      <div class="progress-track"><div class="progress-fill" style="width:${d.percent}%"></div></div>
                    </div>
                    <button class="btn btn-sm sl-jump" data-path="${escapeHtml(d.path)}">Alan Merceği</button>
                  </div>
                `).join('')}
          </div>
        </div>

        <div class="card">
          <div class="card-title">Bulut Alanları (Çevrimdışı Dosyalar İndirilmez) (${data.clouds.length})</div>
          <div class="item-list" style="margin-top:10px;">
            ${data.clouds.length === 0
              ? '<div style="color:var(--muted);">Yerel bulut klasörü bulunamadı.</div>'
              : data.clouds.map((c) => `
                  <div class="item-row">
                    <div style="min-width:0;">
                      <div class="item-name">${escapeHtml(c.name)}</div>
                      <div class="item-path">${escapeHtml(c.path)}</div>
                    </div>
                    <button class="btn btn-sm sl-jump" data-path="${escapeHtml(c.path)}">İncele</button>
                  </div>
                `).join('')}
          </div>
        </div>
      </div>
    `;
    root.querySelectorAll('.sl-jump').forEach((b) => {
      b.addEventListener('click', () => {
        setActiveNav('spacelens');
        loadSpaceLens(b.dataset.path);
      });
    });
  } catch (err) {
    renderLoadError(root, err.message, loadDrives);
  }
}

function loadShredder() {
  const root = document.getElementById('view-root');
  root.innerHTML = `
    <div class="ssd-warning-banner" id="shred-ssd-warning">
      <strong>⚠ ${escapeHtml(t('shredWarning'))}</strong>
    </div>
    <div class="card">
      <h2 style="margin:0 0 8px 0;font-size:18px;">Dosya Öğütücü (Shredder)</h2>
      <p style="color:var(--muted);font-size:13px;margin:0 0 14px 0;">
        Öğütülecek dosya veya klasör yolunu ekleyin. İşlem öncesi tam yol önizleme onayı istenir.
      </p>
      <div style="display:flex;gap:8px;margin-bottom:14px;">
        <input id="shred-path-input" type="text" placeholder="Tam dosya/klasör yolu yapıştırın..." style="flex:1;padding:9px 12px;border-radius:9px;border:1px solid var(--border);background:var(--bg);color:var(--text);" />
        <button class="btn" id="btn-shred-add">Listeye Ekle</button>
        ${window.OERBridge?.pickFiles ? '<button class="btn" id="btn-shred-pick">Dosya Seç</button>' : ''}
      </div>
      <div class="item-list" id="shred-list">
        ${state.shredQueue.length === 0
          ? '<div style="color:var(--muted);font-size:13px;">Henüz dosya eklenmedi.</div>'
          : state.shredQueue.map((p, i) => `
              <div class="item-row">
                <div class="item-path">${escapeHtml(p)}</div>
                <button class="btn btn-sm shred-rm" data-idx="${i}">Çıkar</button>
              </div>
            `).join('')}
      </div>
      <div style="margin-top:16px;display:flex;justify-content:flex-end;">
        <button class="btn btn-danger" id="btn-exec-shred" ${state.shredQueue.length === 0 ? 'disabled' : ''}>⊘ ${escapeHtml(t('actions.shredNow'))}</button>
      </div>
    </div>
  `;

  root.querySelector('#btn-shred-add')?.addEventListener('click', () => {
    const inp = root.querySelector('#shred-path-input');
    const val = inp.value.trim();
    if (val && !state.shredQueue.includes(val)) {
      state.shredQueue.push(val);
      loadShredder();
    }
  });
  root.querySelector('#btn-shred-pick')?.addEventListener('click', async () => {
    const picked = await window.OERBridge.pickFiles();
    for (const p of picked || []) {
      if (!state.shredQueue.includes(p)) state.shredQueue.push(p);
    }
    loadShredder();
  });
  root.querySelectorAll('.shred-rm').forEach((b) => {
    b.addEventListener('click', () => {
      state.shredQueue.splice(Number(b.dataset.idx), 1);
      loadShredder();
    });
  });
  root.querySelector('#btn-exec-shred')?.addEventListener('click', () => {
    openConfirmModal({
      title: 'Kalıcı Dosya Öğütme Onayı',
      description: 'Seçili öğelerin üzerine sıfır yazılıp kalıcı olarak silinecektir. Bu işlem geri alınamaz.',
      items: state.shredQueue.map((p) => ({ path: p, bytes: 0 })),
      confirmLabel: 'Kalıcı Olarak Öğüt',
      onConfirm: async () => {
        const res = await api('POST /api/shred', { paths: state.shredQueue });
        state.shredQueue = [];
        showToast(`${res.shreddedCount} öğe öğütüldü, ${res.skippedCount} atlandı.`);
        loadShredder();
      },
    });
  });
}

async function loadSettingsView() {
  const root = document.getElementById('view-root');
  const s = state.settings;

  root.innerHTML = `
    <div class="card" style="margin-bottom:16px;">
      <h2 style="margin:0 0 6px 0;font-size:18px;">Renk Stüdyosu &amp; Tema Seçimi</h2>
      <div style="color:var(--muted);font-size:13px;">6 tasarım temasından birini seçin veya kendi vurgu renklerinizi canlı olarak özelleştirin (otomatik kontrast korumalı).</div>
      <div class="theme-grid">
        ${Object.values(THEME_PRESETS).map((p) => `
          <button class="theme-card ${s.themePreset === p.id && !s.customColors.enabled ? 'selected' : ''}" data-preset="${p.id}">
            <div class="theme-dots">
              <span class="theme-dot" style="background:${p.bg}"></span>
              <span class="theme-dot" style="background:${p.accent}"></span>
              <span class="theme-dot" style="background:${p.accent2}"></span>
            </div>
            <div style="font-weight:700;font-size:13px;">${escapeHtml(s.language === 'en' ? p.nameEn : p.nameTr)}</div>
            <div style="font-size:11px;color:var(--muted);">${p.mode === 'light' ? 'Aydınlık' : 'Koyu'}</div>
          </button>
        `).join('')}
      </div>

      <div style="margin-top:16px;padding-top:14px;border-top:1px solid var(--border);display:flex;flex-wrap:wrap;align-items:center;gap:16px;">
        <label style="display:flex;align-items:center;gap:8px;font-weight:600;">
          <input type="checkbox" id="chk-custom-colors" ${s.customColors.enabled ? 'checked' : ''} /> Özel Renkler Aktif
        </label>
        <label style="display:flex;align-items:center;gap:6px;font-size:12.5px;">Ana Vurgu <input type="color" id="col-accent1" value="${escapeHtml(s.customColors.accentPrimary)}" /></label>
        <label style="display:flex;align-items:center;gap:6px;font-size:12.5px;">İkincil Vurgu <input type="color" id="col-accent2" value="${escapeHtml(s.customColors.accentSecondary)}" /></label>
        <label style="display:flex;align-items:center;gap:6px;font-size:12.5px;">Yan Menü <input type="color" id="col-sidebar" value="${escapeHtml(s.customColors.sidebarTint)}" /></label>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-title">Güvenlik, Dil ve Temizlik Kipi</div>
        <div style="display:flex;flex-direction:column;gap:12px;margin-top:10px;">
          <label style="display:flex;justify-content:space-between;align-items:center;">
            <span>Arayüz Dili</span>
            <select id="sel-lang" style="padding:6px 10px;border-radius:8px;background:var(--bg);color:var(--text);border:1px solid var(--border);">
              <option value="tr" ${s.language === 'tr' ? 'selected' : ''}>Türkçe</option>
              <option value="en" ${s.language === 'en' ? 'selected' : ''}>English</option>
            </select>
          </label>
          <label style="display:flex;justify-content:space-between;align-items:center;">
            <span>Silme Yöntemi</span>
            <select id="sel-delmode" style="padding:6px 10px;border-radius:8px;background:var(--bg);color:var(--text);border:1px solid var(--border);">
              <option value="trash" ${s.deleteMode === 'trash' ? 'selected' : ''}>Çöp Kutusuna Taşı (Önerilen)</option>
              <option value="permanent" ${s.deleteMode === 'permanent' ? 'selected' : ''}>Doğrudan Kalıcı Sil</option>
            </select>
          </label>
          <label style="display:flex;align-items:center;gap:8px;">
            <input type="checkbox" id="chk-dryrun" ${s.dryRunMode ? 'checked' : ''} />
            <span><strong>Simülasyon (Dry-Run) Modu</strong> — Test amaçlı hiçbir dosyayı silmez</span>
          </label>
        </div>
      </div>

      <div class="card">
        <div class="card-title">Korunan Klasörler (İstisna Listesi / Whitelist)</div>
        <div style="display:flex;gap:8px;margin-top:10px;">
          <input id="wl-input" type="text" placeholder="Korunacak klasör yolu..." style="flex:1;padding:7px 10px;border-radius:8px;border:1px solid var(--border);background:var(--bg);color:var(--text);" />
          <button class="btn btn-sm btn-primary" id="btn-wl-add">Ekle</button>
        </div>
        <div class="item-list" style="margin-top:10px;">
          ${(s.whitelist || []).length === 0
            ? '<div style="color:var(--muted);font-size:12.5px;">Henüz özel korunan klasör eklenmedi. (.prproj, .aep, .drp ve sistem kökleri otomatik korunur.)</div>'
            : s.whitelist.map((w, i) => `
                <div class="item-row" style="padding:7px 10px;">
                  <span class="item-path">${escapeHtml(w)}</span>
                  <button class="btn btn-sm wl-rm" data-idx="${i}">Sil</button>
                </div>
              `).join('')}
        </div>
      </div>
    </div>

    <div class="card" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;">
      <div>
        <div style="font-weight:700;">OER Temizlik Robotu v${escapeHtml(state.meta.version)} (Build ${escapeHtml(state.meta.build)})</div>
        <div style="font-size:12.5px;color:var(--muted);" id="update-status-text">GitHub Releases üzerinden ücretsiz güncelleme kontrolü</div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        ${state.meta.platform === 'macos' ? '<button class="btn" id="btn-settings-fda">Tam Disk Erişimi</button>' : ''}
        <button class="btn" id="btn-export-logs">↓ ${escapeHtml(t('actions.exportLogs'))}</button>
        <button class="btn btn-primary" id="btn-check-update">↻ ${escapeHtml(t('actions.checkUpdates'))}</button>
      </div>
    </div>
  `;

  // Tema kartları
  root.querySelectorAll('.theme-card').forEach((card) => {
    card.addEventListener('click', async () => {
      state.settings = await api('POST /api/settings', {
        themePreset: card.dataset.preset,
        customColors: { enabled: false },
      });
      applyThemeToDocument(state.settings);
      loadSettingsView();
    });
  });

  const saveCustomColors = async () => {
    state.settings = await api('POST /api/settings', {
      customColors: {
        enabled: root.querySelector('#chk-custom-colors').checked,
        accentPrimary: root.querySelector('#col-accent1').value,
        accentSecondary: root.querySelector('#col-accent2').value,
        sidebarTint: root.querySelector('#col-sidebar').value,
      },
    });
    applyThemeToDocument(state.settings);
  };
  ['#chk-custom-colors', '#col-accent1', '#col-accent2', '#col-sidebar'].forEach((sel) => {
    root.querySelector(sel)?.addEventListener('change', saveCustomColors);
  });

  root.querySelector('#sel-lang')?.addEventListener('change', async (e) => {
    state.settings = await api('POST /api/settings', { language: e.target.value });
    applyI18nLabels();
    loadSettingsView();
  });

  root.querySelector('#sel-delmode')?.addEventListener('change', async (e) => {
    state.settings = await api('POST /api/settings', { deleteMode: e.target.value });
    applyI18nLabels();
  });

  root.querySelector('#chk-dryrun')?.addEventListener('change', async (e) => {
    state.settings = await api('POST /api/settings', { dryRunMode: e.target.checked });
    applyI18nLabels();
  });

  root.querySelector('#btn-wl-add')?.addEventListener('click', async () => {
    const val = root.querySelector('#wl-input').value.trim();
    if (!val) return;
    const next = [...(state.settings.whitelist || []), val];
    state.settings = await api('POST /api/settings', { whitelist: next });
    loadSettingsView();
  });

  root.querySelectorAll('.wl-rm').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const next = [...(state.settings.whitelist || [])];
      next.splice(Number(btn.dataset.idx), 1);
      state.settings = await api('POST /api/settings', { whitelist: next });
      loadSettingsView();
    });
  });

  root.querySelector('#btn-settings-fda')?.addEventListener('click', async () => {
    const res = await api('POST /api/permissions/fda');
    showToast(res.message || 'Tam Disk Erişimi penceresi açıldı.');
  });

  root.querySelector('#btn-export-logs')?.addEventListener('click', async () => {
    try {
      const res = await api('POST /api/logs/export');
      showToast(`${res.lineCount} satır log kaydedildi: ${res.filePath}`);
      if (res.filePath) {
        await api('POST /api/reveal', { path: res.filePath }).catch(() => {});
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  root.querySelector('#btn-check-update')?.addEventListener('click', async () => {
    const statusEl = root.querySelector('#update-status-text');
    statusEl.textContent = 'GitHub Releases kontrol ediliyor...';
    const info = await api('GET /api/update/check');
    statusEl.textContent = `Durum: ${info.status} (Mevcut: v${info.currentVersion}, Son: v${info.latestVersion})`;
    if (info.hasUpdate) {
      showToast(`Yeni sürüm bulundu (v${info.latestVersion}), otomatik indiriliyor...`);
      const inst = await api('POST /api/update/install');
      statusEl.textContent = inst.message || info.status;
      showToast(inst.message || 'Güncelleme tamamlandı', inst.ok ? 'info' : 'warn');
    } else {
      showToast(info.status);
    }
  });
}

function bindRevealButtons(root) {
  root.querySelectorAll('.reveal-btn').forEach((b) => {
    b.addEventListener('click', () => api('POST /api/reveal', { path: b.dataset.path }));
  });
}

/* ======================== NAVİGASYON & BAŞLATMA ======================== */

function setActiveNav(view) {
  state.currentView = view;
  document.querySelectorAll('.nav-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === view);
  });
  document.getElementById('topbar-title').textContent = t(`nav.${view}`);
}

async function switchView(view) {
  setActiveNav(view);
  switch (view) {
    case 'smart': return loadSmartCare();
    case 'junk': return loadCategoryView('junk', 'Sistem Önbellekleri', 'Tarayıcı, geliştirici ve uygulama önbellekleri (şifreler ve oturumlar korunur)');
    case 'creative': return loadCategoryView('creative', 'Kurgu & Render Kalıntıları', 'Adobe Media Cache, Peak Files, After Effects, CapCut ve DaVinci önbellekleri (.prproj/.aep korunur)');
    case 'mail': return loadCategoryView('mail', 'E-Posta Ekleri', 'Yerel e-posta istemcilerinde biriken geçici ek kopyaları');
    case 'privacy': return loadCategoryView('privacy', 'Gizlilik İzleri', 'Son kullanılan belge listeleri ve komut satırı geçmişi');
    case 'clutter': return loadClutter();
    case 'trash': return loadTrash();
    case 'security': return loadSecurity();
    case 'startup': return loadStartup();
    case 'maintenance': return loadMaintenance();
    case 'apps': return loadApps('installed');
    case 'leftovers': return loadApps('leftovers');
    case 'extensions': return loadExtensions();
    case 'spacelens': return loadSpaceLens();
    case 'large': return loadLargeAndDuplicates();
    case 'drives': return loadDrives();
    case 'shredder': return loadShredder();
    case 'settings': return loadSettingsView();
    default: return loadSmartCare();
  }
}

document.addEventListener('click', (e) => {
  const navBtn = e.target.closest('.nav-btn[data-view]');
  if (navBtn) {
    switchView(navBtn.dataset.view);
    return;
  }
  const gotoBtn = e.target.closest('[data-goto]');
  if (gotoBtn) {
    switchView(gotoBtn.dataset.goto);
  }
});

async function boot() {
  try {
    const [meta, settings] = await Promise.all([
      api('GET /api/meta'),
      api('GET /api/settings'),
    ]);
    state.meta = meta;
    state.settings = settings;
    document.getElementById('brand-version').textContent = `v${meta.version} · Build ${meta.build}`;
    document.getElementById('sidebar-platform-info').textContent = `${meta.platform.toUpperCase()} (${meta.arch}) · Yerel Çekirdek`;
    applyThemeToDocument(settings);
    applyI18nLabels();
    await switchView('smart');
    // Açılışta arka planda sessiz güncelleme kontrolü (yeni sürüm varsa tek tıkla güncelleme butonu çıkar)
    setTimeout(async () => {
      try {
        const info = await api('GET /api/update/check');
        if (info?.hasUpdate) {
          const topRight = document.querySelector('.topbar-right');
          if (topRight && !document.getElementById('btn-auto-update')) {
            const btn = document.createElement('button');
            btn.id = 'btn-auto-update';
            btn.className = 'btn btn-sm btn-primary';
            btn.textContent = `⬇ v${info.latestVersion} Güncelle`;
            btn.addEventListener('click', async () => {
              btn.disabled = true;
              btn.textContent = 'İndiriliyor...';
              const inst = await api('POST /api/update/install');
              showToast(inst.message || 'Güncelleme başlatıldı', inst.ok ? 'info' : 'warn');
              if (!inst.ok) { btn.disabled = false; btn.textContent = `⬇ v${info.latestVersion} Güncelle`; }
            });
            topRight.prepend(btn);
            showToast(`Yeni sürüm hazır: v${info.latestVersion} — Üst çubuktan tek tıkla güncelleyebilirsiniz.`);
          }
        }
      } catch {
        // Çevrimdışıysa sessizce geç
      }
    }, 1800);
  } catch (err) {
    renderLoadError(document.getElementById('view-root'), `Uygulama başlatılamadı: ${err.message}`, boot);
  }
}

boot();
