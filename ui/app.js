import {icon,overview} from './overview.js';
/**
 * Clean My OER — Arayüz Denetleyicisi
 * - Hem Electron IPC (Windows/macOS) hem 127.0.0.1 HTTP köprüsüyle (Native Swift) uyumludur.
 * - Açılışta URL'deki ?token= parametresini history.replaceState ile temizler.
 * - 6 tasarım teması + Canlı Renk Stüdyosu + Sunburst Alan Merceği + Collector Sepeti.
 */

import { THEME_PRESETS, ACCENT_SWATCHES, applyThemeToDocument, bindSystemThemeWatcher } from './themes.js';
import {studio} from './studio.js';
import {
  loadCachesResetView,
  loadTrashHistoryView,
  loadStartupRev4View,
  loadStudioRamPerfView,
  loadStudioDisksRenderView,
  loadStudioProjectsAiView,
  loadStudioPluginsView,
} from './rev4.js';
import {
  loadPhotosAndVideosRev6View,
  mountCrossDiskDuplicatesPanel,
  mountStudioRev6Extras,
  mountLocalAssistantPanel,
} from './rev6.js';
import { I18N } from './i18n.js';
import { TR_EN, TR_EN_PATTERNS } from './i18n-en.js';

const state = {
  meta: { name: 'Clean My OER', version: '...', build: 0, platform: 'macos', isolated: false },
  settings: null,
  currentView: 'smart',
  collector: [],
  smartData: null,
  updateInfo: { hasUpdate: false, updateAvailable: false },
};

/** Madde 2: Üst çubuktaki Güncelle butonunu yalnızca yeni sürüm varsa gösterir. */
function syncQuickUpdateButton(info) {
  state.updateInfo = info || { hasUpdate: false, updateAvailable: false };
  const btn = document.getElementById('quick-update');
  if (!btn) return;
  const available = Boolean(info && (info.updateAvailable === true || info.hasUpdate === true)) && !info?.isolated && !state.meta?.isolated;
  btn.hidden = !available;
  if (available) {
    const ver = info.latestVersion ? ` v${info.latestVersion}` : '';
    btn.textContent = `↻ Güncelle${ver}`;
    btn.title = info.status || `Yeni sürüm mevcut${ver}`;
  }
}

async function checkAndSyncTopbarUpdate() {
  if (state.meta?.isolated) {
    syncQuickUpdateButton({ hasUpdate: false, updateAvailable: false, isolated: true });
    return;
  }
  try {
    const info = await api('GET /api/update/check');
    syncQuickUpdateButton(info);
  } catch {
    syncQuickUpdateButton({ hasUpdate: false, updateAvailable: false });
  }
}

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

/** F-17: Electron (OERBridge) ve macOS native (OERNative) için ortak dosya/klasör seçici ve dış bağlantı köprüsü. */
function nativeBridge() {
  return window.OERBridge?.pickFiles ? window.OERBridge : (window.OERNative?.pickFiles ? window.OERNative : null);
}

async function openExternalUrl(url) {
  const b = window.OERBridge?.openExternal ? window.OERBridge : window.OERNative;
  if (b?.openExternal) return b.openExternal(url);
  window.open(url, '_blank', 'noopener');
  return true;
}

/** Tam Yol + Boyut + Kapsam Önizlemeli Erişilebilir Onay Modalı (Escape iptal, varsayılan odak İptal). */
function openConfirmModal({ title, description, summary = null, items = [], confirmLabel, onConfirm }) {
  const modal = document.getElementById('confirm-modal');
  const titleEl = document.getElementById('modal-title');
  const descEl = document.getElementById('modal-desc');
  const summaryEl = document.getElementById('modal-summary');
  const listEl = document.getElementById('modal-path-list');
  const btnCancel = document.getElementById('modal-cancel');
  const btnConfirm = document.getElementById('modal-confirm');

  const en = state.settings?.language === 'en';
  titleEl.textContent = title;
  descEl.textContent = description;
  btnConfirm.textContent = confirmLabel || t('actions.confirm');

  if (summaryEl) {
    if (summary) {
      summaryEl.hidden = false;
      summaryEl.innerHTML = `
        <div class="modal-summary-stat"><span>${en ? 'Scope' : 'Kapsam'}</span><strong>${escapeHtml(summary.scope || '—')}</strong></div>
        <div class="modal-summary-stat"><span>${en ? 'Count' : 'Adet'}</span><strong>${escapeHtml(summary.count || '—')}</strong></div>
        <div class="modal-summary-stat"><span>${en ? 'Size' : 'Boyut'}</span><strong>${escapeHtml(summary.size || '—')}</strong></div>
        <div class="modal-summary-stat"><span>${en ? 'Protected / Skipped' : 'Korunan / Atlanan'}</span><strong>${escapeHtml(summary.protectedCount || '0')}</strong></div>
        ${summary.note ? `<div class="modal-protected-note">${escapeHtml(summary.note)}</div>` : ''}
      `;
    } else {
      summaryEl.hidden = true;
      summaryEl.innerHTML = '';
    }
  }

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

/* ===== F-16: İngilizce modda ekrana çizilen tüm sabit Türkçe metinler çevrilir ===== */
const TR_EN_KEYS = Object.keys(TR_EN).filter((k) => k.length >= 6 && !k.includes('&amp;')).sort((a, b) => b.length - a.length);
const NO_TRANSLATE_SELECTOR = '.item-path, .modal-path-item, input, textarea, code, pre, [data-no-i18n]';
const EXACT_ONLY_SELECTOR = '.item-name';

function translateTrToEn(text, exactOnly = false) {
  const trimmed = text.trim();
  if (!trimmed || !/[A-Za-zÇĞİÖŞÜçğıöşü]/.test(trimmed)) return text;
  const lead = text.slice(0, text.indexOf(trimmed));
  const tail = text.slice(text.indexOf(trimmed) + trimmed.length);
  if (Object.prototype.hasOwnProperty.call(TR_EN, trimmed)) return lead + TR_EN[trimmed] + tail;
  for (const [re, rep] of TR_EN_PATTERNS) {
    if (re.test(trimmed)) return lead + trimmed.replace(re, rep) + tail;
  }
  if (exactOnly || !/[çğıöşüÇĞİÖŞÜ]|\b(ve|ile|için|öğe|dosya)\b/.test(trimmed)) return text;
  // Yalnızca tam kelime sınırında değiştir ("Çöp Kutusuna" gibi ekli kelimeler bozulmasın)
  let out = trimmed;
  const isLetter = (ch) => Boolean(ch) && /[A-Za-zÇĞİÖŞÜçğıöşü0-9]/.test(ch);
  for (const k of TR_EN_KEYS) {
    let idx = out.indexOf(k);
    while (idx !== -1) {
      const before = out[idx - 1];
      const after = out[idx + k.length];
      const kStartsWord = isLetter(k[0]);
      const kEndsWord = isLetter(k[k.length - 1]);
      if ((!kStartsWord || !isLetter(before)) && (!kEndsWord || !isLetter(after))) {
        out = out.slice(0, idx) + TR_EN[k] + out.slice(idx + k.length);
        idx = out.indexOf(k, idx + TR_EN[k].length);
      } else {
        idx = out.indexOf(k, idx + k.length);
      }
    }
  }
  return lead + out + tail;
}

function translateNodeTree(rootNode) {
  if (state.settings?.language !== 'en' || !rootNode) return;
  const walkerRoot = rootNode.nodeType === Node.TEXT_NODE ? rootNode.parentNode : rootNode;
  if (!walkerRoot || (walkerRoot.closest && walkerRoot.closest(NO_TRANSLATE_SELECTOR))) return;
  const tw = document.createTreeWalker(walkerRoot, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = tw.nextNode())) {
    const el = n.parentElement;
    if (!el || el.closest(NO_TRANSLATE_SELECTOR) || el.tagName === 'SCRIPT' || el.tagName === 'STYLE') continue;
    const next = translateTrToEn(n.nodeValue, Boolean(el.closest(EXACT_ONLY_SELECTOR)));
    if (next !== n.nodeValue) {
      if (!ORIGINAL_TEXT.has(n)) ORIGINAL_TEXT.set(n, n.nodeValue);
      n.nodeValue = next;
    }
  }
  if (walkerRoot.querySelectorAll) {
    for (const el of walkerRoot.querySelectorAll('[placeholder], [title]')) {
      for (const attr of ['placeholder', 'title']) {
        const v = el.getAttribute(attr);
        if (v) { const tv = translateTrToEn(v, true); if (tv !== v) el.setAttribute(attr, tv); }
      }
    }
  }
}

const ORIGINAL_TEXT = new WeakMap();
let i18nObserver = null;
function ensureI18nObserver() {
  if (state.settings?.language !== 'en') {
    if (i18nObserver) {
      i18nObserver.disconnect();
      i18nObserver = null;
      // Türkçeye dönüşte çevrilmiş sabit metinler geri yüklenir
      const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = tw.nextNode())) { if (ORIGINAL_TEXT.has(n)) n.nodeValue = ORIGINAL_TEXT.get(n); }
    }
    return;
  }
  translateNodeTree(document.body);
  if (i18nObserver) return;
  i18nObserver = new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === 'characterData') translateNodeTree(m.target);
      for (const added of m.addedNodes || []) translateNodeTree(added);
    }
  });
  i18nObserver.observe(document.body, { childList: true, subtree: true, characterData: true });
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
  document.documentElement.lang = state.settings?.language === 'en' ? 'en' : 'tr';
  const langBtn = document.getElementById('btn-quick-lang');
  if (langBtn) langBtn.textContent = state.settings?.language === 'en' ? 'EN' : 'TR';
  ensureI18nObserver();
}

/* ======================== MODÜL GÖRÜNÜMLERİ ======================== */

async function loadSmartCare(scan=false) {
  const root = document.getElementById('view-root');
  const en = state.settings?.language === 'en';
  const render = (stats,data) => {
    if (!root.isConnected) return;
    root.innerHTML = overview(stats,data,en,formatBytes);
    root.querySelector('[data-scan]').onclick = () => loadSmartCare(true);
    mountLocalAssistantPanel(root, { api, en, escapeHtml });
  };
  if (scan) {
    renderLoading(root,en?'Scanning your Mac…':'Mac taranıyor…');
    try {
      const result = await api('GET /api/scan/smart');
      if (!root.isConnected) return;
      state.smartData=result;
      render(result.stats,result);
    } catch (err) {renderLoadError(root,err.message,()=>loadSmartCare(true));}
  } else {
    try {render(await api('GET /api/stats'));}
    catch {render(null);}
  }
}

async function loadCategoryView(category, title, desc) {
  const root = document.getElementById('view-root');
  renderLoading(root, `${title} taranıyor...`);
  try {
    const [data, adobeData] = await Promise.all([
      api(`GET /api/scan/${category}`),
      category === 'creative' ? api('GET /api/scan/adobe').catch(() => null) : Promise.resolve(null),
    ]);
    const items = data.items || [];

    root.innerHTML = `
      <div class="card" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;gap:12px;flex-wrap:wrap;">
        <div>
          <h2 style="margin:0 0 4px 0;font-size:18px;">${escapeHtml(title)}</h2>
          <div style="color:var(--muted);font-size:13px;">${escapeHtml(desc)} — Toplam: <strong style="color:var(--accent);">${formatBytes(data.totalBytes)}</strong> (${items.length} grup)</div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${category === 'creative' && adobeData && adobeData.totalBytes > 0
            ? `<button class="btn btn-sm" id="btn-clean-adobe-safe">▶ Adobe Önbelleklerini Güvenle Temizle (${formatBytes(adobeData.totalBytes)})</button>`
            : ''}
          <button class="btn" id="btn-cat-rescan">↻ Yenile</button>
          <button class="btn btn-primary" id="btn-cat-clean" ${items.length === 0 ? 'disabled' : ''}>Seçilenleri Temizle</button>
        </div>
      </div>

      ${items.length > 0 ? `
        <div class="toolbar-row">
          <div class="toolbar-group">
            <input type="search" class="search-input" id="cat-search" placeholder="Önbellek veya yol ara..." />
            <button class="chip active" id="chip-all" data-filter="all">Tümü (${items.length})</button>
            <button class="chip" id="chip-safe" data-filter="safe">Yalnızca Güvenli</button>
            <button class="btn btn-sm" id="btn-select-all">Tümünü Seç</button>
            <button class="btn btn-sm" id="btn-select-none">Seçimi Temizle</button>
          </div>
          <div class="selection-summary" id="cat-sel-summary">Seçili: <strong>0 öğe · 0 B</strong></div>
        </div>
      ` : ''}

      <div class="item-list" id="cat-list">
        ${items.length === 0
          ? '<div class="card" style="color:var(--muted);text-align:center;">Temizlenecek kalıntı bulunamadı. Sistem tertemiz!</div>'
          : items.map((it) => `
              <div class="cat-entry" data-name="${escapeHtml((it.name + ' ' + it.path).toLowerCase())}" data-safe="${it.safe && !it.protected ? '1' : '0'}">
                <label class="item-row">
                  <div class="item-left">
                    <input type="checkbox" class="cat-check" data-path="${escapeHtml(it.path)}" data-bytes="${it.bytes}" ${it.protected ? 'disabled' : ''} />
                    <div style="min-width:0;">
                      <div class="item-name">${escapeHtml(it.name)} ${it.protected ? '<span class="pill">Korunuyor</span>' : ''}</div>
                      <div class="item-path">${escapeHtml(it.path)} (${it.fileCount} dosya)</div>
                    </div>
                  </div>
                  <div class="item-size">${formatBytes(it.bytes)}</div>
                </label>
                ${!it.protected && (it.children || []).length > 0 ? `
                  <details class="cat-children" style="margin:4px 0 8px 34px;">
                    <summary style="cursor:pointer;font-size:12px;color:var(--muted);">Alt öğeleri tek tek seç (${it.children.length})</summary>
                    ${it.children.map((ch) => `
                      <label class="item-row" style="padding:6px 10px;margin-top:4px;">
                        <div class="item-left">
                          <input type="checkbox" class="cat-child" data-parent="${escapeHtml(it.path)}" data-path="${escapeHtml(ch.path)}" data-bytes="${ch.bytes}" />
                          <div style="min-width:0;">
                            <div class="item-name" style="font-size:12.5px;">${ch.isDir ? '📁' : '📄'} ${escapeHtml(ch.name)}</div>
                          </div>
                        </div>
                        <div class="item-size" style="font-size:12px;">${formatBytes(ch.bytes)}</div>
                      </label>
                    `).join('')}
                  </details>` : ''}
              </div>
            `).join('')}
      </div>
    `;

    const collectSelected = () => {
      const checked = Array.from(root.querySelectorAll('.cat-check:checked')).map((el) => ({
        path: el.dataset.path,
        bytes: Number(el.dataset.bytes || 0),
      }));
      const parentSet = new Set(checked.map((c) => c.path));
      for (const el of root.querySelectorAll('.cat-child:checked')) {
        if (!parentSet.has(el.dataset.parent)) checked.push({ path: el.dataset.path, bytes: Number(el.dataset.bytes || 0) });
      }
      return checked;
    };

    const updateSelectionSummary = () => {
      const sel = collectSelected();
      const total = sel.reduce((acc, x) => acc + x.bytes, 0);
      const sumEl = root.querySelector('#cat-sel-summary');
      if (sumEl) sumEl.innerHTML = `Seçili: <strong>${sel.length} öğe · ${formatBytes(total)}</strong>`;
    };
    updateSelectionSummary();

    let activeFilter = 'all';
    const applyFilter = () => {
      const q = (root.querySelector('#cat-search')?.value || '').trim().toLowerCase();
      root.querySelectorAll('.cat-entry').forEach((row) => {
        const matchText = !q || row.dataset.name.includes(q);
        const matchSafe = activeFilter !== 'safe' || row.dataset.safe === '1';
        row.style.display = (matchText && matchSafe) ? '' : 'none';
      });
    };

    root.querySelector('#cat-search')?.addEventListener('input', applyFilter);
    root.querySelectorAll('.chip[data-filter]').forEach((chip) => {
      chip.addEventListener('click', () => {
        activeFilter = chip.dataset.filter;
        root.querySelectorAll('.chip[data-filter]').forEach((c) => c.classList.toggle('active', c === chip));
        applyFilter();
      });
    });
    root.querySelector('#btn-select-all')?.addEventListener('click', () => {
      root.querySelectorAll('.cat-entry').forEach((row) => {
        if (row.style.display === 'none') return;
        const chk = row.querySelector('.cat-check');
        if (chk && !chk.disabled) chk.checked = true;
      });
      updateSelectionSummary();
    });
    root.querySelector('#btn-select-none')?.addEventListener('click', () => {
      root.querySelectorAll('.cat-check, .cat-child').forEach((chk) => { chk.checked = false; });
      updateSelectionSummary();
    });
    root.querySelectorAll('.cat-check, .cat-child').forEach((chk) => {
      chk.addEventListener('change', updateSelectionSummary);
    });

    root.querySelector('#btn-clean-adobe-safe')?.addEventListener('click', () => {
      const adobeItems = (adobeData?.items || []).map((it) => ({ path: it.path, bytes: it.bytes }));
      if (!adobeItems.length) return;
      openConfirmModal({
        title: 'Adobe Önbelleklerini Güvenle Temizle',
        description: `${adobeItems.length} Adobe önbellek konumu taranarak yalnızca önbellek dosyaları temizlenecek; .prproj, .aep, .psd, .ai, preset ve kaynak medyalar korunacaktır.`,
        items: adobeItems,
        confirmLabel: 'Adobe Önbelleklerini Temizle',
        onConfirm: async () => {
          const res = await api('POST /api/clean/adobe', { paths: adobeItems.map((x) => x.path) });
          const skipNote = res.skippedCount > 0 ? ` (${res.skippedCount} korunan/kilitli öğe korundu)` : '';
          showToast(`${res.cleanedCount} Adobe önbellek öğesi temizlendi (${formatBytes(res.freedBytes)})${skipNote}.`);
          await loadCategoryView(category, title, desc);
        },
      });
    });

    root.querySelector('#btn-cat-rescan')?.addEventListener('click', () => loadCategoryView(category, title, desc));
    root.querySelector('#btn-cat-clean')?.addEventListener('click', () => {
      const checked = collectSelected();
      if (checked.length === 0) {
        showToast('Önce en az bir öğe seçin.', 'warn');
        return;
      }
      openConfirmModal({
        title: `${title} — Temizleme Onayı`,
        description: `Seçili ${checked.length} klasör/öğe işlenecek.`,
        items: checked,
        onConfirm: async () => {
          const endpoint = category === 'creative' ? 'POST /api/clean/adobe' : 'POST /api/clean';
          const res = await api(endpoint, { paths: checked.map((c) => c.path) });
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
        </div>
      </div>
      ${needsFda && (data.items || []).length === 0
        ? '<div class="card" style="margin-bottom:12px;border-color:var(--accent);font-size:13px;color:var(--muted);">macOS gizlilik koruması nedeniyle ~/.Trash doğrudan okunamadı. <strong>Tam Disk Erişimi Ver</strong> butonuna tıklayıp uygulamayı etkinleştirin.</div>'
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
      const en = state.settings?.language === 'en';
      const data = await api('GET /api/scan/leftovers');
      const items = (data.items || []).map((it, idx) => ({ ...it, _idx: idx }));

      const isCleanableLeftover = (it) => {
        if (it.protected === true) return false;
        if (typeof it.cleanable === 'boolean') return it.cleanable;
        return it.location === 'Caches' && String(it.name || '').split('.').length >= 3;
      };

      const getProtectReason = (it) => {
        if (it.protectReason || it.reason) return it.protectReason || it.reason;
        const lower = String(it.name || '').toLowerCase();
        if (lower.includes('umutcanfx')) return en ? 'Protected plugin/studio data (Application Support)' : 'Korunan kurgu/eklenti verisi (Application Support)';
        if (lower.includes('geoservices')) return en ? 'macOS location/maps system service cache' : 'macOS konum/harita sistem servisi verisi';
        if (lower.includes('velopack')) return en ? 'Desktop app updater framework data' : 'Masaüstü uygulama güncelleyici altyapısı';
        if (lower.includes('csxs')) return en ? 'Adobe CEP/CSXS extension runtime' : 'Adobe CEP/CSXS eklenti çalışma alanı';
        if (lower.includes('airobin')) return en ? 'Active helper/plugin support folder' : 'Aktif yardımcı/eklenti destek klasörü';
        if (it.location === 'Application Support') return en ? 'Application Support may hold user settings, presets, or licenses' : 'Application Support kullanıcı ayarları, preset veya lisans içerebilir';
        if (it.location === 'Preferences') return en ? 'Preferences (.plist) kept for safety — inspect in Finder' : 'Tercih dosyaları güvenlik için korunur — Finder’da inceleyin';
        if (it.location === 'Containers') return en ? 'Sandboxed app container — inspect before manual removal' : 'Korumalı uygulama konteyneri — manuel inceleme gerektirir';
        return en ? 'Protected for safety — inspect in Finder' : 'Güvenlik için korunuyor — Finder’da inceleyin';
      };

      const cleanableItems = items.filter((it) => isCleanableLeftover(it));
      const protectedItems = items.filter((it) => !isCleanableLeftover(it));
      const selectedIdx = new Set();

      const renderLeftoverRow = (it, cleanable) => {
        const dateStr = it.modifiedAt ? new Date(it.modifiedAt).toLocaleDateString() : '—';
        return `
          <div class="item-row r5-leftover-row" data-idx="${it._idx}" style="align-items:center;">
            <label class="item-left" style="cursor:pointer;">
              <input type="checkbox" class="leftover-check" data-idx="${it._idx}" data-path="${escapeHtml(it.path)}" data-bytes="${it.bytes || 0}" data-cleanable="${cleanable ? '1' : '0'}" ${selectedIdx.has(it._idx) ? 'checked' : ''} />
              <div style="min-width:0;">
                <div class="item-name">
                  ${escapeHtml(it.name)}
                  <span class="pill">${escapeHtml(it.location || 'Library')}</span>
                  ${cleanable
                    ? `<span class="rev4-badge rev4-badge-ok">${en ? 'Cleanable Cache' : 'Temizlenebilir'}</span>`
                    : `<span class="rev4-badge rev4-badge-protected">${en ? 'Protected / Inspect' : 'Korunan / İnceleme'}</span>`}
                  <span style="color:var(--muted);font-weight:400;font-size:12px;">· ${escapeHtml(dateStr)}</span>
                </div>
                <div class="item-path">${escapeHtml(it.path)}</div>
                ${!cleanable ? `<div class="r5-reason-tag">⚑ ${escapeHtml(getProtectReason(it))}</div>` : ''}
              </div>
            </label>
            <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
              <span class="item-size">${formatBytes(it.bytes)}</span>
              <button type="button" class="btn btn-sm r5-reveal-btn" data-path="${escapeHtml(it.path)}">${en ? 'Reveal in Finder' : 'Finder’da Göster'}</button>
            </div>
          </div>
        `;
      };

      root.innerHTML = `
        <div class="card" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;gap:12px;flex-wrap:wrap;">
          <div>
            <h2 style="margin:0 0 4px 0;font-size:18px;">${en ? 'App Uninstaller & App Leftovers' : 'Uygulama Kaldırıcı &amp; Silinmiş Uygulama Atıkları'}</h2>
            <div style="color:var(--muted);font-size:13px;">${en
              ? 'Every row can be selected to inspect in Finder. Only safe cleanable caches are eligible for cleanup.'
              : 'Her satır inceleme için seçilebilir ve Finder’da açılabilir. Yalnızca güvenli önbellekler temizlemeye gönderilir.'}
              <strong style="color:var(--accent);">${formatBytes(data.totalBytes)}</strong> (${items.length} ${en ? 'items' : 'öğe'})
            </div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
            <button class="btn btn-sm" id="tab-installed">${en ? 'Installed Apps' : 'Kurulu Uygulamalar'}</button>
            <button class="btn btn-sm btn-primary" id="tab-leftovers">${en ? 'App Leftovers' : 'Silinmiş Uygulama Atıkları'}</button>
          </div>
        </div>

        <div class="r5-summary-bar" id="leftovers-summary-bar">
          <div class="r5-summary-metrics">
            <span id="leftovers-inspect-stat"></span>
            <span class="r5-summary-sep"></span>
            <span id="leftovers-eligible-stat"></span>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
            <button type="button" class="btn btn-sm" id="btn-reveal-selected-leftovers">${en ? 'Reveal Selected in Finder' : 'Seçilenleri Finder’da Göster'}</button>
            <span id="leftovers-action-slot"></span>
          </div>
        </div>

        ${items.length === 0
          ? `<div class="card" style="color:var(--muted);text-align:center;">${en ? 'No orphaned app leftovers detected.' : 'Silinmiş uygulamalardan kalan yetim atık tespit edilmedi.'}</div>`
          : `
            <div class="r5-group-header">
              <h3>${en ? 'Safe Cleanable Caches' : 'Güvenli Temizlenebilir Önbellekler'} (${cleanableItems.length})</h3>
              ${cleanableItems.length > 0 ? `<button type="button" class="btn btn-sm" id="btn-select-cleanable-leftovers">${en ? 'Select Cleanable' : 'Temizlenebilirleri Seç'}</button>` : ''}
            </div>
            <div class="item-list">
              ${cleanableItems.length === 0
                ? `<div class="card" style="color:var(--muted);font-size:13px;">${en ? 'No safe cleanable caches found in this scan.' : 'Bu taramada güvenli temizlenebilir önbellek bulunmadı.'}</div>`
                : cleanableItems.map((it) => renderLeftoverRow(it, true)).join('')}
            </div>

            <div class="r5-group-header">
              <h3>${en ? 'Protected & Inspection Items' : 'Korunan &amp; İnceleme Öğeleri'} (${protectedItems.length})</h3>
              <span class="rev4-badge rev4-badge-protected">${en ? 'Never auto-deleted' : 'Otomatik silinmez'}</span>
            </div>
            <div class="item-list">
              ${protectedItems.length === 0
                ? `<div class="card" style="color:var(--muted);font-size:13px;">${en ? 'No protected leftover items.' : 'Korunan inceleme öğesi yok.'}</div>`
                : protectedItems.map((it) => renderLeftoverRow(it, false)).join('')}
            </div>
          `}
      `;

      const updateLeftoverSummary = () => {
        const checkedItems = items.filter((it) => selectedIdx.has(it._idx));
        const checkedBytes = checkedItems.reduce((s, it) => s + Number(it.bytes || 0), 0);
        const eligibleSelected = checkedItems.filter((it) => isCleanableLeftover(it));
        const eligibleBytes = eligibleSelected.reduce((s, it) => s + Number(it.bytes || 0), 0);

        const inspectEl = root.querySelector('#leftovers-inspect-stat');
        const eligibleEl = root.querySelector('#leftovers-eligible-stat');
        const actionSlot = root.querySelector('#leftovers-action-slot');
        const revealSelBtn = root.querySelector('#btn-reveal-selected-leftovers');

        if (inspectEl) {
          inspectEl.innerHTML = en
            ? `Selected (inspect): <strong>${checkedItems.length} items · ${formatBytes(checkedBytes)}</strong>`
            : `Seçilen (inceleme): <strong>${checkedItems.length} öğe · ${formatBytes(checkedBytes)}</strong>`;
        }
        if (eligibleEl) {
          eligibleEl.innerHTML = en
            ? `Eligible to clean: <strong style="color:${eligibleSelected.length > 0 ? 'var(--accent)' : 'var(--muted)'};">${eligibleSelected.length} items · ${formatBytes(eligibleBytes)}</strong>`
            : `Temizlenebilir uygun: <strong style="color:${eligibleSelected.length > 0 ? 'var(--accent)' : 'var(--muted)'};">${eligibleSelected.length} öğe · ${formatBytes(eligibleBytes)}</strong>`;
        }
        if (revealSelBtn) {
          revealSelBtn.disabled = checkedItems.length === 0;
        }
        if (actionSlot) {
          if (cleanableItems.length === 0) {
            actionSlot.innerHTML = `<span class="r5-info-badge">${en ? 'No eligible cleanable items — inspect in Finder only' : 'Temizlenebilir uygun öğe yok — yalnızca inceleme'}</span>`;
          } else if (eligibleSelected.length === 0) {
            actionSlot.innerHTML = `<span class="r5-info-badge">${en ? 'Select a safe cache to clean (protected items are skipped)' : 'Temizlemek için güvenli önbellek seçin (korunanlar silinmez)'}</span>`;
          } else {
            actionSlot.innerHTML = `<button type="button" class="btn btn-sm btn-danger" id="btn-clean-leftovers">${en
              ? `Clean ${eligibleSelected.length} Eligible (${formatBytes(eligibleBytes)})`
              : `Uygun ${eligibleSelected.length} Önbelleği Temizle (${formatBytes(eligibleBytes)})`}</button>`;
            actionSlot.querySelector('#btn-clean-leftovers')?.addEventListener('click', () => {
              const skippedProtectedCount = checkedItems.length - eligibleSelected.length;
              openConfirmModal({
                title: en ? 'Clean Eligible App Leftover Caches' : 'Uygun Uygulama Önbelleklerini Temizle',
                description: en
                  ? `Only ${eligibleSelected.length} eligible safe cache item(s) will be moved to Trash.`
                  : `Yalnızca uygun ${eligibleSelected.length} güvenli önbellek öğesi Çöp Kutusuna taşınacak.`,
                summary: {
                  scope: en ? 'Safe Cleanable Caches' : 'Güvenli Önbellekler',
                  count: `${eligibleSelected.length}`,
                  size: formatBytes(eligibleBytes),
                  protectedCount: `${skippedProtectedCount}`,
                  note: skippedProtectedCount > 0
                    ? (en ? `${skippedProtectedCount} selected protected item(s) are excluded from deletion.` : `Seçili ${skippedProtectedCount} korunan öğe silme listesine dahil edilmedi.`)
                    : '',
                },
                items: eligibleSelected.map((c) => ({ path: c.path, bytes: c.bytes })),
                confirmLabel: en ? 'Move Eligible to Trash' : 'Uygunları Çöp Kutusuna Taşı',
                onConfirm: async () => {
                  const res = await api('POST /api/clean', { paths: eligibleSelected.map((c) => c.path), mode: 'trash' });
                  const skipMsg = res.skippedCount > 0 ? ` (${res.skippedCount} ${en ? 'locked items skipped' : 'kilitli öğe atlandı'})` : '';
                  showToast(`${res.cleanedCount} ${en ? 'items cleaned' : 'atık temizlendi'} — ${formatBytes(res.freedBytes)} ${en ? 'moved to Trash' : 'Çöp Kutusuna taşındı'}${skipMsg}.`);
                  await loadApps('leftovers');
                },
              });
            });
          }
        }
      };

      root.querySelectorAll('.leftover-check').forEach((cb) => {
        cb.addEventListener('change', () => {
          const idx = Number(cb.dataset.idx);
          if (cb.checked) selectedIdx.add(idx);
          else selectedIdx.delete(idx);
          updateLeftoverSummary();
        });
      });

      root.querySelector('#btn-select-cleanable-leftovers')?.addEventListener('click', () => {
        for (const it of cleanableItems) selectedIdx.add(it._idx);
        root.querySelectorAll('.leftover-check[data-cleanable="1"]').forEach((cb) => { cb.checked = true; });
        updateLeftoverSummary();
      });

      root.querySelector('#btn-reveal-selected-leftovers')?.addEventListener('click', async () => {
        const checkedItems = items.filter((it) => selectedIdx.has(it._idx));
        if (!checkedItems.length) return showToast(en ? 'Select at least one item to reveal.' : 'Finder’da göstermek için en az bir öğe seçin.', 'warn');
        for (const it of checkedItems.slice(0, 5)) {
          await revealPathSafely(it.path);
        }
        if (checkedItems.length > 5) {
          showToast(en ? `Revealed first 5 of ${checkedItems.length} selected items in Finder.` : `Seçili ${checkedItems.length} öğeden ilk 5’i Finder’da gösterildi.`, 'info');
        }
      });

      bindRevealButtons(root);
      updateLeftoverSummary();
      root.querySelector('#tab-installed')?.addEventListener('click', () => loadApps('installed'));
      root.querySelector('#tab-leftovers')?.addEventListener('click', () => loadApps('leftovers'));
      return;
    }

    const data = await api('GET /api/scan/apps');
    const allApps = data.apps || [];
    const totalAppBytes = data.totalAppBytes ?? allApps.reduce((s, a) => s + (a.appBytes ?? a.bytes ?? 0), 0);
    const totalCacheBytes = data.totalCacheBytes ?? allApps.reduce((s, a) => s + (a.cacheBytes ?? 0), 0);
    const grandTotalBytes = data.totalBytes ?? allApps.reduce((s, a) => s + (a.totalBytes ?? (a.bytes + a.leftoverBytes)), 0);

    root.innerHTML = `
      <div class="card" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;gap:12px;flex-wrap:wrap;">
        <div>
          <h2 style="margin:0 0 4px 0;font-size:18px;">Uygulama Kaldırıcı &amp; Cache Analizi</h2>
          <div style="color:var(--muted);font-size:13px;">Her programın uygulama paketi, önbellek (cache) ve toplam disk alanını ayrı ayrı görün, sıralayın veya yalnızca önbelleğini temizleyin.</div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn btn-sm btn-primary" id="tab-installed">Kurulu Uygulamalar</button>
          <button class="btn btn-sm" id="tab-leftovers">Silinmiş Uygulama Atıkları</button>
        </div>
      </div>

      <div class="grid-4">
        <div class="card">
          <div class="card-title">Kurulu Program</div>
          <div class="metric-big">${allApps.length}</div>
          <div class="metric-sub">Tespit edilen uygulama</div>
        </div>
        <div class="card">
          <div class="card-title">Uygulama Paketleri</div>
          <div class="metric-big">${formatBytes(totalAppBytes)}</div>
          <div class="metric-sub">Ana kurulum boyutu</div>
        </div>
        <div class="card">
          <div class="card-title">Toplam Cache Belleği</div>
          <div class="metric-big" style="color:var(--warn);">${formatBytes(totalCacheBytes)}</div>
          <div class="metric-sub">İlişkili önbellek klasörleri</div>
        </div>
        <div class="card">
          <div class="card-title">Genel Toplam Alan</div>
          <div class="metric-big" style="color:var(--accent);">${formatBytes(grandTotalBytes)}</div>
          <div class="metric-sub">Paket + Cache + Destek</div>
        </div>
      </div>

      <div class="toolbar-row">
        <div class="toolbar-group">
          <input type="search" class="search-input" id="apps-search" placeholder="Program adı veya Bundle ID ara..." />
        </div>
        <div class="toolbar-group">
          <label style="font-size:12.5px;color:var(--muted);">Sırala:
            <select class="select-input" id="apps-sort">
              <option value="total">Toplam Alan (Büyükten Küçüğe)</option>
              <option value="cache">Cache Belleği (Büyükten Küçüğe)</option>
              <option value="app">Uygulama Boyutu (Büyükten Küçüğe)</option>
              <option value="name">Ada Göre (A–Z)</option>
            </select>
          </label>
        </div>
      </div>

      <div class="item-list" id="apps-list"></div>
    `;

    const listEl = root.querySelector('#apps-list');

    const renderAppsList = () => {
      const q = (root.querySelector('#apps-search')?.value || '').trim().toLowerCase();
      const sortBy = root.querySelector('#apps-sort')?.value || 'total';
      const filtered = allApps
        .map((a, origIdx) => ({ ...a, _origIdx: origIdx }))
        .filter((a) => !q || a.name.toLowerCase().includes(q) || (a.bundleId || '').toLowerCase().includes(q));

      filtered.sort((a, b) => {
        if (sortBy === 'cache') return (b.cacheBytes || 0) - (a.cacheBytes || 0);
        if (sortBy === 'app') return (b.appBytes ?? b.bytes ?? 0) - (a.appBytes ?? a.bytes ?? 0);
        if (sortBy === 'name') return a.name.localeCompare(b.name);
        return (b.totalBytes ?? (b.bytes + b.leftoverBytes)) - (a.totalBytes ?? (a.bytes + a.leftoverBytes));
      });

      if (filtered.length === 0) {
        listEl.innerHTML = '<div class="card" style="color:var(--muted);text-align:center;">Eşleşen uygulama bulunamadı.</div>';
        return;
      }

      listEl.innerHTML = filtered.map((a) => {
        const appBytes = a.appBytes ?? a.bytes ?? 0;
        const cacheBytes = a.cacheBytes ?? 0;
        const totalBytes = a.totalBytes ?? (appBytes + (a.leftoverBytes || 0));
        return `
          <div class="item-row" style="flex-wrap:wrap;">
            <div style="min-width:0;flex:1;">
              <div class="item-name">${escapeHtml(a.name)} <span class="pill">${a.leftovers.length} ilişkili öğe</span></div>
              <div class="item-path">${escapeHtml(a.path)}${a.bundleId ? ` · ${escapeHtml(a.bundleId)}` : ''}</div>
            </div>
            <div class="app-metrics">
              <span class="metric-badge" title="Uygulama paketi boyutu"><span class="metric-badge-label">Uygulama:</span> <span class="metric-badge-val">${formatBytes(appBytes)}</span></span>
              <span class="metric-badge metric-badge-cache" title="İlişkili cache/önbellek boyutu"><span class="metric-badge-label">Cache:</span> <span class="metric-badge-val">${formatBytes(cacheBytes)}</span></span>
              <span class="metric-badge metric-badge-total" title="Toplam kapladığı alan"><span class="metric-badge-label">Toplam:</span> <span class="metric-badge-val">${formatBytes(totalBytes)}</span></span>
              ${cacheBytes > 0 && (a.cachePaths || []).length > 0
                ? `<button class="btn btn-sm app-clean-cache" data-idx="${a._origIdx}">Cache Temizle</button>`
                : ''}
              <button class="btn btn-sm btn-danger app-uninst" data-idx="${a._origIdx}">Kaldır</button>
            </div>
          </div>
        `;
      }).join('');

      listEl.querySelectorAll('.app-clean-cache').forEach((btn) => {
        btn.addEventListener('click', () => {
          const app = allApps[Number(btn.dataset.idx)];
          if (!app || !(app.cachePaths || []).length) return;
          openConfirmModal({
            title: `${app.name} — Cache Belleğini Temizle`,
            description: `Uygulamanın kendisine dokunulmadan yalnızca ilişkili ${app.cachePaths.length} önbellek klasörü Çöp Kutusuna taşınacak.`,
            items: app.cachePaths,
            confirmLabel: 'Cache Temizle',
            onConfirm: async () => {
              const res = await api('POST /api/clean', {
                paths: app.cachePaths.map((x) => x.path),
                mode: 'trash',
              });
              showToast(`${app.name} cache temizlendi: ${res.cleanedCount} öğe (${formatBytes(res.freedBytes)}).`);
              await loadApps('installed');
            },
          });
        });
      });

      listEl.querySelectorAll('.app-uninst').forEach((btn) => {
        btn.addEventListener('click', () => {
          const app = allApps[Number(btn.dataset.idx)];
          if (!app) return;
          const targets = [{ path: app.path, bytes: app.appBytes ?? app.bytes }, ...app.leftovers];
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
    };

    renderAppsList();
    root.querySelector('#apps-search')?.addEventListener('input', renderAppsList);
    root.querySelector('#apps-sort')?.addEventListener('change', renderAppsList);
    root.querySelector('#tab-installed')?.addEventListener('click', () => loadApps('installed'));
    root.querySelector('#tab-leftovers')?.addEventListener('click', () => loadApps('leftovers'));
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

/** İnteraktif Baloncuk Görünümü + Sunburst Liste + Collector Sepeti (Space Lens Rev5). */
async function loadSpaceLens(dirPath = null) {
  const root = document.getElementById('view-root');
  const en = state.settings?.language === 'en';
  renderLoading(root, en ? 'Calculating Space Lens disk map...' : 'Alan Merceği disk haritası hesaplanıyor...');
  try {
    const data = await api('GET /api/spacelens', {}, dirPath ? { path: dirPath } : {});
    const entries = data.entries || [];
    const palette = [
      ['#7c3aed', '#a855f7'],
      ['#0284c7', '#38bdf8'],
      ['#059669', '#34d399'],
      ['#d97706', '#fbbf24'],
      ['#db2777', '#f472b6'],
      ['#4f46e5', '#818cf8'],
      ['#0d9488', '#2dd4bf'],
      ['#9333ea', '#c084fc'],
    ];
    const solidPalette = ['#a855f7', '#38bdf8', '#34d399', '#fbbf24', '#f472b6', '#818cf8', '#2dd4bf', '#c084fc'];

    if (!state.spaceLensViewMode) state.spaceLensViewMode = 'bubble';
    let selectedEntry = entries[0] || null;

    const inaccessibleCount = Number(data.inaccessibleCount ?? data.skippedDirs ?? (data.inaccessiblePaths || []).length ?? 0);
    const hasPartial = Boolean(data.truncated || data.partial || entries.some((e) => e.truncated) || inaccessibleCount > 0);

    // Sunburst halka dilimleri (top 8 — Liste Görünümü için)
    const topSlices = entries.slice(0, 8);
    const totalTop = topSlices.reduce((a, b) => a + b.bytes, 0) || 1;
    const rawFracs = topSlices.map((e) => Math.max(0.02, e.bytes / totalTop));
    const fracSum = rawFracs.reduce((a, b) => a + b, 0) || 1;
    let angle = -Math.PI / 2;
    const svgPaths = topSlices.length === 1
      ? `<circle cx="130" cy="130" r="87" fill="none" stroke="${solidPalette[0]}" stroke-width="50" class="sun-slice" data-path="${escapeHtml(topSlices[0].path)}" data-isdir="${topSlices[0].isDir ? '1' : '0'}"><title>${escapeHtml(topSlices[0].name)} (${formatBytes(topSlices[0].bytes)})</title></circle>`
      : topSlices.map((e, i) => {
          const frac = rawFracs[i] / fracSum;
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
          return `<path d="${d}" fill="${solidPalette[i % solidPalette.length]}" stroke="var(--bg)" stroke-width="2" class="sun-slice" data-path="${escapeHtml(e.path)}" data-isdir="${e.isDir ? '1' : '0'}"><title>${escapeHtml(e.name)} (${formatBytes(e.bytes)})</title></path>`;
        }).join('');

    const refreshCollectorButton = () => {
      const btn = root.querySelector('#btn-sl-clean-collector');
      if (!btn) return;
      btn.disabled = state.collector.length === 0;
      btn.textContent = `${en ? 'Clean Collector' : 'Sepeti Temizle'} (${state.collector.length})`;
    };

    const toggleCollectorPath = (p, bytes) => {
      const idx = state.collector.findIndex((x) => x.path === p);
      if (idx >= 0) {
        state.collector.splice(idx, 1);
        return false;
      }
      state.collector.push({ path: p, bytes: Number(bytes || 0) });
      return true;
    };

    const renderSpaceLensBody = () => {
      const mode = state.spaceLensViewMode;
      const bodyEl = root.querySelector('#sl-view-body');
      if (!bodyEl) return;

      root.querySelectorAll('.sl-mode-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.mode === mode);
      });

      if (mode === 'bubble') {
        const bubbleEntries = entries.slice(0, 18);
        const maxBytes = Math.max(1, ...bubbleEntries.map((e) => Number(e.bytes || 0)));

        const renderDetailPanel = (entry) => {
          if (!entry) {
            return `<div class="sl-bubble-detail"><div style="color:var(--muted);font-size:13px;">${en ? 'Select a bubble to inspect its path and size.' : 'Yolunu ve boyutunu incelemek için bir baloncuğa tıklayın.'}</div></div>`;
          }
          const inCol = state.collector.some((x) => x.path === entry.path);
          return `
            <div class="sl-bubble-detail" id="sl-bubble-detail">
              <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;">
                <div style="min-width:0;">
                  <div style="font-size:16px;font-weight:700;word-break:break-word;">${entry.isDir ? '📁' : '📄'} ${escapeHtml(entry.name)}</div>
                  <div style="font-size:12px;color:var(--muted);margin-top:2px;">${entry.isDir ? (en ? 'Folder' : 'Klasör') : (en ? 'File' : 'Dosya')} · ${entry.percent}% ${en ? 'of current view' : 'mevcut görünüm payı'}</div>
                </div>
                <strong style="font-size:17px;color:var(--accent);flex-shrink:0;">${formatBytes(entry.bytes)}</strong>
              </div>
              <div class="sl-detail-path">${escapeHtml(entry.path)}</div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                ${entry.isDir ? `<button type="button" class="btn btn-sm btn-primary" id="sl-detail-open">${en ? 'Open Folder' : 'İçine Gir'}</button>` : ''}
                <button type="button" class="btn btn-sm r5-reveal-btn" data-path="${escapeHtml(entry.path)}">${en ? 'Reveal in Finder' : 'Finder’da Göster'}</button>
                ${entry.cloudOnly
                  ? `<span class="pill">${en ? 'Cloud Only' : 'Bulutta'}</span>`
                  : `<button type="button" class="btn btn-sm" id="sl-detail-collect">${inCol ? (en ? '− Remove from Collector' : '− Sepetten Çıkar') : (en ? '+ Add to Collector' : '+ Sepet')}</button>`}
              </div>
              <div style="font-size:11.5px;color:var(--muted);">${en ? 'Tip: Click a bubble to inspect, double-click a folder bubble to drill in.' : 'İpucu: İncelemek için tıklayın, klasörün içine girmek için çift tıklayın.'}</div>
            </div>
          `;
        };

        bodyEl.innerHTML = `
          <div class="sl-bubble-layout">
            <div class="sl-bubble-stage">
              ${bubbleEntries.length === 0
                ? `<div style="color:var(--muted);font-size:13px;">${en ? 'This folder is empty.' : 'Bu klasör boş.'}</div>`
                : bubbleEntries.map((e, i) => {
                    const ratio = Math.sqrt(Math.max(0.03, Number(e.bytes || 0) / maxBytes));
                    const sizePx = Math.round(74 + ratio * 102);
                    const [c1, c2] = palette[i % palette.length];
                    const isSel = selectedEntry && selectedEntry.path === e.path;
                    return `
                      <button type="button" class="sl-bubble ${isSel ? 'selected' : ''}" data-idx="${i}" title="${escapeHtml(e.name)} — ${formatBytes(e.bytes)} (${e.percent}%)" style="width:${sizePx}px;height:${sizePx}px;background:radial-gradient(circle at 30% 25%, ${c2}, ${c1} 75%);">
                        <span class="sl-bubble-name">${e.isDir ? '📁 ' : ''}${escapeHtml(e.name)}</span>
                        <span class="sl-bubble-size">${formatBytes(e.bytes)}</span>
                        ${sizePx >= 104 ? `<span class="sl-bubble-pct">${e.percent}%</span>` : ''}
                      </button>
                    `;
                  }).join('')}
            </div>
            <div id="sl-detail-wrap">${renderDetailPanel(selectedEntry)}</div>
          </div>
        `;

        const bindDetailActions = () => {
          const detailWrap = bodyEl.querySelector('#sl-detail-wrap');
          if (!detailWrap || !selectedEntry) return;
          bindRevealButtons(detailWrap);
          detailWrap.querySelector('#sl-detail-open')?.addEventListener('click', () => {
            if (selectedEntry?.isDir) loadSpaceLens(selectedEntry.path);
          });
          detailWrap.querySelector('#sl-detail-collect')?.addEventListener('click', (ev) => {
            const added = toggleCollectorPath(selectedEntry.path, selectedEntry.bytes);
            ev.currentTarget.textContent = added
              ? (en ? '− Remove from Collector' : '− Sepetten Çıkar')
              : (en ? '+ Add to Collector' : '+ Sepet');
            refreshCollectorButton();
          });
        };

        bodyEl.querySelectorAll('.sl-bubble').forEach((btn) => {
          const entry = bubbleEntries[Number(btn.dataset.idx)];
          btn.addEventListener('click', () => {
            selectedEntry = entry;
            bodyEl.querySelectorAll('.sl-bubble').forEach((x) => x.classList.toggle('selected', x === btn));
            const detailWrap = bodyEl.querySelector('#sl-detail-wrap');
            if (detailWrap) {
              detailWrap.innerHTML = renderDetailPanel(selectedEntry);
              bindDetailActions();
            }
          });
          btn.addEventListener('dblclick', () => {
            if (entry?.isDir) loadSpaceLens(entry.path);
          });
        });

        bindDetailActions();
        return;
      }

      // Liste + Sunburst Görünümü
      bodyEl.innerHTML = `
        <div class="spacelens-layout">
          <div class="sunburst-box">
            <svg width="260" height="260" viewBox="0 0 260 260">
              ${svgPaths}
              <text x="130" y="126" text-anchor="middle" fill="var(--text)" font-size="18" font-weight="800">${formatBytes(data.totalBytes)}</text>
              <text x="130" y="146" text-anchor="middle" fill="var(--muted)" font-size="11">${en ? 'Local Disk Usage' : 'Yerel Disk Kullanımı'}</text>
            </svg>
            <div style="font-size:12px;color:var(--muted);margin-top:8px;">${en ? 'Click folders to drill in or add items to the Collector.' : 'Klasörlere tıklayarak derinlemesine inebilir veya Sepete ekleyebilirsiniz.'}</div>
          </div>

          <div class="item-list">
            ${entries.map((e, i) => `
              <div class="item-row">
                <div style="min-width:0;flex:1;">
                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                    <span style="width:10px;height:10px;border-radius:99px;background:${solidPalette[i % solidPalette.length]};flex-shrink:0;"></span>
                    <span class="item-name">${e.isDir ? '📁' : '📄'} ${escapeHtml(e.name)}</span>
                    <span class="pill">${e.percent}%</span>
                    ${e.cloudBytes > 0 ? `<span class="pill">${en ? 'Cloud:' : 'Bulut:'} ${formatBytes(e.cloudBytes)}</span>` : ''}
                    ${e.truncated ? `<span class="pill pill-warn" title="${en ? 'Large folder reached scan cap' : 'Çok büyük klasör tarama sınırına ulaştı'}">${en ? 'Partial' : 'Kısmi'}</span>` : ''}
                  </div>
                  <div class="progress-track" style="margin-top:6px;"><div class="progress-fill" style="width:${Math.max(2, e.percent)}%"></div></div>
                </div>
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                  <span class="item-size">${formatBytes(e.bytes)}</span>
                  ${e.isDir ? `<button type="button" class="btn btn-sm sl-open" data-path="${escapeHtml(e.path)}">${en ? 'Open' : 'Aç'}</button>` : ''}
                  <button type="button" class="btn btn-sm r5-reveal-btn" data-path="${escapeHtml(e.path)}">${en ? 'Finder' : 'Finder’da Göster'}</button>
                  ${e.cloudOnly
                    ? `<span class="pill" title="${en ? 'Cloud-only item cannot be deleted locally' : 'Bulutta duran öğe silinemez'}">${en ? 'Cloud' : 'Bulutta'}</span>`
                    : `<button type="button" class="btn btn-sm sl-collect" data-path="${escapeHtml(e.path)}" data-bytes="${e.bytes}">${state.collector.some((x) => x.path === e.path) ? (en ? '− Remove' : '− Sepetten Çıkar') : (en ? '+ Collector' : '+ Sepet')}</button>`}
                </div>
              </div>
            `).join('')}
            ${data.otherCount > 0 ? `
              <div class="item-row" style="opacity:0.85;">
                <div style="min-width:0;">
                  <div class="item-name">${en ? `Other ${data.otherCount} small items` : `Diğer ${data.otherCount} küçük öğe`}</div>
                  <div class="item-path">${en ? 'Included in total disk usage' : 'Toplam disk kullanımına dahildir'}</div>
                </div>
                <span class="item-size">${formatBytes(data.otherBytes)}</span>
              </div>
            ` : ''}
          </div>
        </div>
      `;

      bindRevealButtons(bodyEl);
      bodyEl.querySelectorAll('.sl-open').forEach((b) => b.addEventListener('click', () => loadSpaceLens(b.dataset.path)));
      bodyEl.querySelectorAll('.sun-slice').forEach((s) => {
        s.style.cursor = 'pointer';
        s.addEventListener('click', () => {
          if (s.dataset.isdir === '1') loadSpaceLens(s.dataset.path);
        });
      });
      bodyEl.querySelectorAll('.sl-collect').forEach((b) => {
        b.addEventListener('click', () => {
          const added = toggleCollectorPath(b.dataset.path, b.dataset.bytes);
          b.textContent = added
            ? (en ? '− Remove' : '− Sepetten Çıkar')
            : (en ? '+ Collector' : '+ Sepet');
          refreshCollectorButton();
        });
      });
    };

    root.innerHTML = `
      <div class="card" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;gap:12px;flex-wrap:wrap;">
        <div style="min-width:0;">
          <h2 style="margin:0 0 4px 0;font-size:18px;">${en ? 'Space Lens' : 'Alan Merceği (Space Lens)'}</h2>
          <div class="item-path" style="max-width:600px;">${escapeHtml(data.path)}</div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          <div class="sl-view-switch" role="group" aria-label="${en ? 'View mode' : 'Görünüm kipi'}">
            <button type="button" class="sl-mode-btn ${state.spaceLensViewMode === 'bubble' ? 'active' : ''}" data-mode="bubble">${en ? 'Bubble View' : 'Baloncuk Görünümü'}</button>
            <button type="button" class="sl-mode-btn ${state.spaceLensViewMode === 'list' ? 'active' : ''}" data-mode="list">${en ? 'List View' : 'Liste Görünümü'}</button>
          </div>
          ${data.parent ? `<button type="button" class="btn btn-sm" id="btn-sl-up">↑ ${en ? 'Parent Folder' : 'Üst Klasör'}</button>` : ''}
          <button type="button" class="btn btn-sm btn-primary" id="btn-sl-clean-collector" ${state.collector.length === 0 ? 'disabled' : ''}>
            ${en ? 'Clean Collector' : 'Sepeti Temizle'} (${state.collector.length})
          </button>
        </div>
      </div>

      <div class="rev4-grid-3" style="margin-bottom:16px;">
        <div class="rev4-stat-card">
          <div class="rev4-stat-label">${en ? 'Measured Local Total' : 'Ölçülen Yerel Toplam'}</div>
          <div class="rev4-stat-val" style="color:var(--accent);">${formatBytes(data.totalBytes)}</div>
          <div class="rev4-stat-sub">${hasPartial ? (en ? 'Estimated total (partial scan)' : 'Tahmini toplam (kısmi tarama)') : (en ? 'Complete folder measurement' : 'Tam klasör ölçümü')}</div>
        </div>
        <div class="rev4-stat-card">
          <div class="rev4-stat-label">${en ? 'Inaccessible Folders' : 'Erişilemeyen Klasörler'}</div>
          <div class="rev4-stat-val" style="color:${inaccessibleCount > 0 ? 'var(--warn)' : 'var(--text)'};">${inaccessibleCount}</div>
          <div class="rev4-stat-sub">${inaccessibleCount > 0 ? (en ? 'Excluded from measured total due to permissions' : 'İzin kısıtı nedeniyle ölçülen toplama dahil değil') : (en ? 'All scanned subfolders readable' : 'Taranan alt klasörlerin tümü okunabildi')}</div>
        </div>
        <div class="rev4-stat-card">
          <div class="rev4-stat-label">${en ? 'Estimate Status' : 'Tahmini Toplam Durumu'}</div>
          <div class="rev4-stat-val" style="font-size:16px;">${hasPartial ? (en ? 'Estimated' : 'Tahmini Toplam') : (en ? 'Exact' : 'Kesin Ölçüm')}</div>
          <div class="rev4-stat-sub">${data.estimatedTotalBytes ? `${en ? 'Est.:' : 'Tahmini:'} ${formatBytes(data.estimatedTotalBytes)}` : (en ? 'Cloud-only items excluded' : 'Yalnızca bulutta duranlar hariç')}</div>
        </div>
      </div>

      <div id="sl-view-body"></div>
    `;

    root.querySelector('#btn-sl-up')?.addEventListener('click', () => loadSpaceLens(data.parent));
    root.querySelectorAll('.sl-mode-btn').forEach((b) => {
      b.addEventListener('click', () => {
        state.spaceLensViewMode = b.dataset.mode;
        renderSpaceLensBody();
      });
    });
    root.querySelector('#btn-sl-clean-collector')?.addEventListener('click', () => {
      openConfirmModal({
        title: en ? 'Space Lens Collector Cleanup' : 'Alan Merceği Sepet Temizliği',
        description: en ? `${state.collector.length} collector item(s) will be processed.` : `Sepetteki ${state.collector.length} öğe işlenecek.`,
        items: state.collector,
        onConfirm: async () => {
          const res = await api('POST /api/clean', { paths: state.collector.map((x) => x.path) });
          state.collector = [];
          showToast(`${res.cleanedCount} ${en ? 'items processed' : 'öğe işlendi'} (${formatBytes(res.freedBytes)}).`);
          await loadSpaceLens(data.path);
        },
      });
    });

    renderSpaceLensBody();
  } catch (err) {
    renderLoadError(root, err.message, () => loadSpaceLens(dirPath));
  }
}

async function loadLargeAndDuplicates() {
  const root = document.getElementById('view-root');
  const en = state.settings?.language === 'en';
  renderLoading(root, en ? 'Scanning large files and SHA-256 exact duplicates...' : 'Büyük dosyalar ve SHA-256 birebir kopyalar taranıyor...');
  const minMb = String(state.largeMinMb || 50);
  try {
    const q = { min_mb: minMb };
    if (state.largeDir) q.path = state.largeDir;
    const data = await api('GET /api/scan/large', {}, q);
    const largeFiles = data.largeFiles || [];
    const rawGroups = data.duplicates || [];

    const pathOf = (f) => (typeof f === 'string' ? f : f.path);
    const nameOf = (f) => {
      const p = pathOf(f);
      return (typeof f === 'object' && f.name) ? f.name : p.split(/[\\/]/).pop() || p;
    };
    const bytesOf = (f, g) => (typeof f === 'object' && f.bytes != null ? Number(f.bytes) : Number(g.bytes || 0));

    // Her grup için korunan kopya ve seçili silinecek kopyalar durumu (en az bir kopya daima korunur)
    const groupsState = rawGroups.map((g, idx) => {
      const files = (g.files || []).map((f) => ({
        path: pathOf(f),
        name: nameOf(f),
        bytes: bytesOf(f, g),
      }));
      const initialKeep = g.keepPath && files.some((x) => x.path === g.keepPath)
        ? g.keepPath
        : (files[0]?.path || '');
      const selected = new Set(files.filter((x) => x.path !== initialKeep).map((x) => x.path));
      return {
        idx,
        sha256: g.sha256 || '',
        bytes: Number(g.bytes || files[0]?.bytes || 0),
        wastedBytes: Number(g.wastedBytes || 0),
        files,
        keepPath: initialKeep,
        selected,
      };
    });

    root.innerHTML = `
      <div class="card" style="margin-bottom:16px;">
        <h2 style="margin:0 0 4px 0;font-size:18px;">${en ? 'Large & Duplicate Files' : 'Büyük &amp; Kopya (Duplicate) Dosyalar'}</h2>
        <div style="color:var(--muted);font-size:13px;">${en ? 'Scanned folder:' : 'Taranan klasör:'} ${escapeHtml(data.root)} — ${en ? 'SHA-256 verified duplicate waste:' : 'SHA-256 ile doğrulanan kopya israfı:'} <strong style="color:var(--accent);">${formatBytes(data.totalWastedBytes)}</strong></div>
        <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap;align-items:center;">
          <input id="large-dir" type="text" value="${escapeHtml(state.largeDir || data.root)}" style="flex:1;min-width:220px;padding:7px 10px;border-radius:8px;border:1px solid var(--border);background:var(--bg);color:var(--text);" />
          ${nativeBridge() ? `<button type="button" class="btn btn-sm" id="large-pick">${en ? 'Choose Folder' : 'Klasör Seç'}</button>` : ''}
          <select id="large-min" style="padding:6px 10px;border-radius:8px;background:var(--bg);color:var(--text);border:1px solid var(--border);">
            ${[10, 50, 100, 500, 1024].map((v) => `<option value="${v}" ${String(v) === minMb ? 'selected' : ''}>${v >= 1024 ? '1 GB' : `${v} MB`}+</option>`).join('')}
          </select>
          <button type="button" class="btn btn-sm btn-primary" id="large-rescan">${en ? 'Scan' : 'Tara'}</button>
        </div>
      </div>

      <div class="card" style="margin-bottom:16px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px;">
          <div>
            <div class="card-title" style="margin:0;">${en ? 'Exact Duplicates (SHA-256)' : 'Birebir Kopyalar (SHA-256)'} (${groupsState.length} ${en ? 'groups' : 'grup'})</div>
            <div style="font-size:12px;color:var(--muted);margin-top:2px;">${en
              ? 'At least one copy is always protected. Switch the protected copy with "Keep This" or inspect any file in Finder without changing selection.'
              : 'Her grupta en az bir kopya mutlaka korunur. "Bunu Koru" ile korunan kopyayı değiştirebilir, Finder’da Göster ile seçimi bozmadan dosyayı açabilirsiniz.'}</div>
          </div>
          ${groupsState.length > 0 ? `
            <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
              <button type="button" class="btn btn-sm" id="btn-dup-select-extra">${en ? 'Select Extra Copies' : 'Fazla Kopyaları Seç'}</button>
              <button type="button" class="btn btn-sm" id="btn-dup-select-none">${en ? 'Clear Selection' : 'Seçimi Temizle'}</button>
              <button type="button" class="btn btn-sm btn-danger" id="btn-clean-dups">${en ? 'Clean Selected Copies' : 'Seçili Kopyaları Temizle'}</button>
            </div>
          ` : ''}
        </div>

        ${groupsState.length > 0 ? `
          <div class="r5-summary-bar" id="dup-summary-bar">
            <div class="r5-summary-metrics" id="dup-summary-text"></div>
            <span class="rev4-badge rev4-badge-ok">${en ? 'Protected copies: ' : 'Korunan kopyalar: '}${groupsState.length}</span>
          </div>
        ` : ''}

        <div id="dup-groups-list"></div>
      </div>

      <div class="card">
        <div class="card-title">${minMb} MB+ ${en ? 'Large Files' : 'Büyük Dosyalar'} (${largeFiles.length})</div>
        <div class="item-list" style="margin-top:10px;">
          ${largeFiles.length === 0
            ? `<div style="color:var(--muted);">${en ? `No files larger than ${minMb} MB found.` : `${minMb} MB üzeri dosya bulunamadı.`}</div>`
            : largeFiles.slice(0, 25).map((f) => `
                <div class="item-row">
                  <div style="min-width:0;flex:1;">
                    <div class="item-name">${escapeHtml(f.name)}</div>
                    <div class="item-path">${escapeHtml(f.path)}</div>
                  </div>
                  <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
                    <span class="item-size">${formatBytes(f.bytes)}</span>
                    <button type="button" class="btn btn-sm r5-reveal-btn" data-path="${escapeHtml(f.path)}">${en ? 'Reveal in Finder' : 'Finder’da Göster'}</button>
                  </div>
                </div>
              `).join('')}
        </div>
      </div>
    `;

    const computeDupSelection = () => {
      const items = [];
      let totalBytes = 0;
      const payloadGroups = [];
      for (const g of groupsState) {
        const deletePaths = g.files.filter((f) => f.path !== g.keepPath && g.selected.has(f.path)).map((f) => f.path);
        if (deletePaths.length > 0) {
          payloadGroups.push({
            sha256: g.sha256,
            keepPath: g.keepPath,
            deletePaths,
            files: g.files.map((f) => f.path),
          });
          for (const f of g.files) {
            if (deletePaths.includes(f.path)) {
              items.push({ path: f.path, bytes: f.bytes });
              totalBytes += f.bytes;
            }
          }
        }
      }
      return { items, totalBytes, payloadGroups };
    };

    const renderDupGroups = () => {
      const listEl = root.querySelector('#dup-groups-list');
      if (!listEl) return;

      if (groupsState.length === 0) {
        listEl.innerHTML = `<div style="color:var(--muted);">${en ? 'No exact duplicate files detected.' : 'Birebir kopya dosya tespit edilmedi.'}</div>`;
        return;
      }

      listEl.innerHTML = groupsState.map((g) => `
        <div class="r5-dup-group" data-gidx="${g.idx}">
          <div class="r5-dup-group-head">
            <div>
              <strong>SHA-256: ${escapeHtml(g.sha256)}…</strong>
              <span class="pill" style="margin-left:6px;">${g.files.length} ${en ? 'copies' : 'kopya'}</span>
            </div>
            <span class="item-size">${en ? 'Potential savings:' : 'Tasarruf:'} ${formatBytes(g.wastedBytes)}</span>
          </div>
          ${g.files.map((f) => {
            const isKept = f.path === g.keepPath;
            const isChecked = !isKept && g.selected.has(f.path);
            return `
              <div class="r5-dup-row ${isKept ? 'is-kept' : ''}">
                <label class="r5-dup-row-left" style="cursor:${isKept ? 'default' : 'pointer'};">
                  <input type="checkbox" class="dup-del-check" data-gidx="${g.idx}" data-path="${escapeHtml(f.path)}" ${isKept ? 'disabled' : ''} ${isChecked ? 'checked' : ''} />
                  <div style="min-width:0;">
                    <div class="item-name">${escapeHtml(f.name)} <span style="color:var(--muted);font-weight:500;font-size:12px;">· ${formatBytes(f.bytes)}</span></div>
                    <div class="item-path">${escapeHtml(f.path)}</div>
                  </div>
                </label>
                <div class="r5-dup-row-actions">
                  ${isKept
                    ? `<span class="r5-keep-pill">✓ ${en ? 'Protected / Keep' : 'Korunan / Kalsın'}</span>`
                    : `<button type="button" class="btn btn-sm r5-keep-btn" data-gidx="${g.idx}" data-path="${escapeHtml(f.path)}">${en ? 'Keep This' : 'Bunu Koru'}</button>`}
                  <button type="button" class="btn btn-sm r5-reveal-btn" data-path="${escapeHtml(f.path)}">${en ? 'Reveal in Finder' : 'Finder’da Göster'}</button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `).join('');

      listEl.querySelectorAll('.dup-del-check').forEach((cb) => {
        cb.addEventListener('change', () => {
          const g = groupsState[Number(cb.dataset.gidx)];
          if (!g || cb.dataset.path === g.keepPath) return;
          if (cb.checked) g.selected.add(cb.dataset.path);
          else g.selected.delete(cb.dataset.path);
          updateDupSummary();
        });
      });

      listEl.querySelectorAll('.r5-keep-btn').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const g = groupsState[Number(btn.dataset.gidx)];
          const nextKeep = btn.dataset.path;
          if (!g || !nextKeep || nextKeep === g.keepPath) return;
          // Eski korunan silinebilir adaya dönüşür (güvenlik için varsayılan işaretsiz kalır); yeni korunan silme seçiminden çıkar
          g.keepPath = nextKeep;
          g.selected.delete(nextKeep);
          renderDupGroups();
        });
      });

      bindRevealButtons(listEl);
      updateDupSummary();
    };

    const updateDupSummary = () => {
      const { items, totalBytes } = computeDupSelection();
      const summaryText = root.querySelector('#dup-summary-text');
      const cleanBtn = root.querySelector('#btn-clean-dups');
      if (summaryText) {
        summaryText.innerHTML = en
          ? `Selected duplicates: <strong>${items.length} copies · ${formatBytes(totalBytes)}</strong>`
          : `Seçili kopyalar: <strong>${items.length} kopya · ${formatBytes(totalBytes)}</strong>`;
      }
      if (cleanBtn) {
        cleanBtn.disabled = items.length === 0;
        cleanBtn.textContent = items.length > 0
          ? (en ? `Clean ${items.length} Selected (${formatBytes(totalBytes)})` : `Seçili ${items.length} Kopyayı Temizle (${formatBytes(totalBytes)})`)
          : (en ? 'Clean Selected Copies' : 'Seçili Kopyaları Temizle');
      }
    };

    bindRevealButtons(root);
    renderDupGroups();

    root.querySelector('#large-rescan')?.addEventListener('click', () => {
      state.largeDir = root.querySelector('#large-dir')?.value.trim() || '';
      state.largeMinMb = Number(root.querySelector('#large-min')?.value || 50);
      loadLargeAndDuplicates();
    });
    root.querySelector('#large-pick')?.addEventListener('click', async () => {
      const dir = await nativeBridge()?.pickDirectory();
      if (dir) { state.largeDir = dir; loadLargeAndDuplicates(); }
    });
    root.querySelector('#btn-dup-select-extra')?.addEventListener('click', () => {
      for (const g of groupsState) {
        g.selected = new Set(g.files.filter((f) => f.path !== g.keepPath).map((f) => f.path));
      }
      renderDupGroups();
    });
    root.querySelector('#btn-dup-select-none')?.addEventListener('click', () => {
      for (const g of groupsState) g.selected.clear();
      renderDupGroups();
    });
    root.querySelector('#btn-clean-dups')?.addEventListener('click', () => {
      const { items, totalBytes, payloadGroups } = computeDupSelection();
      if (!items.length) {
        return showToast(en ? 'Select at least one non-protected duplicate copy.' : 'Önce korunan dışındaki en az bir kopyayı seçin.', 'warn');
      }
      openConfirmModal({
        title: en ? 'Move Selected Duplicates to Trash' : 'Seçili Fazla Kopyaları Çöp Kutusuna Taşı',
        description: en
          ? `${items.length} duplicate copy/copies will be moved to Trash while ${groupsState.length} protected original(s) remain untouched.`
          : `Korunan ${groupsState.length} kopyaya dokunulmadan seçili ${items.length} birebir kopya Çöp Kutusuna taşınacak.`,
        summary: {
          scope: en ? 'SHA-256 Duplicates' : 'SHA-256 Birebir Kopyalar',
          count: `${items.length}`,
          size: formatBytes(totalBytes),
          protectedCount: `${groupsState.length}`,
          note: en ? 'At least one copy in every group is guaranteed to stay on disk.' : 'Her grupta en az bir kopyanın diskte kalması garanti edilir.',
        },
        items,
        confirmLabel: en ? 'Move Selected to Trash' : 'Seçili Kopyaları Taşı',
        onConfirm: async () => {
          try {
            const res = await api('POST /api/rev5/duplicates/clean', {
              confirmed: true,
              groups: payloadGroups,
            });
            const trashed = Number(res?.trashedCount ?? res?.cleanedCount ?? 0);
            const skipped = Number(res?.skippedCount ?? 0);
            const failed = Number(res?.failedCount ?? 0);
            const freed = Number(res?.freedBytes ?? 0);
            const reason = res?.reason ? ` — ${res.reason}` : '';

            if (res?.ok === false) {
              showToast(
                en
                  ? `Duplicate cleanup did not complete: ${res.reason || res.error || 'Unknown error'}`
                  : `Kopya temizliği tamamlanamadı: ${res.reason || res.error || 'Bilinmeyen hata'}`,
                'error'
              );
            } else if (res?.dryRun) {
              showToast(
                en
                  ? `Dry-run: ${trashed} copies simulated (${formatBytes(freed)}). No files were modified.`
                  : `Simülasyon: ${trashed} kopya simüle edildi (${formatBytes(freed)}). Hiçbir dosya silinmedi.`
              );
            } else if (res?.partial || failed > 0 || skipped > 0) {
              showToast(
                en
                  ? `Partial result: ${trashed} trashed, ${skipped} skipped, ${failed} failed${reason}`
                  : `Kısmi sonuç: ${trashed} çöp kutusuna taşındı, ${skipped} atlandı, ${failed} başarısız${reason}`,
                'warn'
              );
            } else if (trashed === 0) {
              showToast(
                en
                  ? `No duplicates were moved to Trash${reason || '.'}`
                  : `Hiçbir kopya Çöp Kutusuna taşınmadı${reason || '.'}`,
                'warn'
              );
            } else {
              showToast(
                en
                  ? `${trashed} duplicate copy/copies moved to Trash (${formatBytes(freed || totalBytes)}).`
                  : `${trashed} kopya Çöp Kutusuna taşındı (${formatBytes(freed || totalBytes)}).`
              );
            }
          } catch (err) {
            showToast(err.message || (en ? 'Duplicate cleanup failed.' : 'Kopya temizliği başarısız oldu.'), 'error');
          }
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
  const en = state.settings?.language === 'en';
  root.innerHTML = `
    <div class="card rev4-header-card">
      <div>
        <h2>${en ? 'Safe File Move' : 'Güvenli Dosya Taşıma'}</h2>
        <p class="rev4-sub">${en
          ? 'Atomic cross-drive file & folder move with SHA-256 verification, conflict protection, and automatic rollback on failure.'
          : 'Diskler arası SHA-256 doğrulamalı, çakışma korumalı ve hata anında otomatik geri almalı (rollback) güvenli dosya/klasör taşıma.'}</p>
      </div>
      <span class="rev4-badge rev4-badge-ok">${en ? 'SHA-256 Verified · EXDEV Safe' : 'SHA-256 Doğrulamalı · EXDEV Güvenli'}</span>
    </div>

    <div class="r5-move-grid">
      <div class="card">
        <div class="card-title">${en ? 'Move File or Folder' : 'Dosya veya Klasör Taşı'}</div>
        <div style="display:flex;flex-direction:column;gap:12px;margin-top:12px;">
          <div class="rev4-field">
            <label for="r5-move-src">${en ? 'Source Path (File or Folder)' : 'Kaynak Yol (Dosya veya Klasör)'}</label>
            <div class="rev4-field-row">
              <input id="r5-move-src" type="text" placeholder="${en ? '/Users/.../SourceFolder' : '/Users/.../KaynakKlasor'}" value="${escapeHtml(state.moveSrc || '')}" />
              ${nativeBridge() ? `<button type="button" class="btn btn-sm" id="btn-move-pick-src">${en ? 'Choose' : 'Seç'}</button>` : ''}
            </div>
          </div>

          <div class="rev4-field">
            <label for="r5-move-dest">${en ? 'Destination Path (Target Folder or Full Path)' : 'Hedef Yol (Hedef Klasör veya Tam Yol)'}</label>
            <div class="rev4-field-row">
              <input id="r5-move-dest" type="text" placeholder="${en ? '/Volumes/SSD/TargetFolder' : '/Volumes/SSD/HedefKlasor'}" value="${escapeHtml(state.moveDest || '')}" />
              ${nativeBridge() ? `<button type="button" class="btn btn-sm" id="btn-move-pick-dest">${en ? 'Choose' : 'Seç'}</button>` : ''}
            </div>
          </div>

          <label style="display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer;">
            <input type="checkbox" id="r5-move-unique" checked />
            <span>${en ? 'Auto-rename if a file with the same name already exists at destination (conflict protection)' : 'Hedefte aynı adda dosya varsa üzerine yazma — otomatik benzersiz ad üret (çakışma koruması)'}</span>
          </label>

          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:4px;">
            <button type="button" class="btn btn-primary" id="btn-r5-move-run">${en ? 'Move Safely' : 'Güvenle Taşı'}</button>
            <span style="font-size:12px;color:var(--muted);">${en ? 'Original is removed only after full destination verification.' : 'Kaynak yalnızca hedef tam doğrulandıktan sonra kaldırılır.'}</span>
          </div>
        </div>
        <div id="r5-move-result" style="margin-top:14px;"></div>
      </div>

      <div class="card">
        <div class="card-title">${en ? 'Editing Disk Mapping' : 'Kurgu Disk Eşlemesi'}</div>
        <p style="font-size:13px;color:var(--muted);margin:8px 0 14px;">${en
          ? 'Manage external editing drives, scratch/cache disk assignments, and render lock checks in the Editing & Performance studio.'
          : 'Harici kurgu diskleri, önbellek/render disk eşlemesi ve render kilidi denetimleri Kurgu & Performans bölümünde yönetilir.'}</p>
        <button type="button" class="btn btn-sm btn-primary" data-goto="rev4-disks">${en ? 'Open Disk Map & Render Lock →' : 'Kurgu Disk Eşlemesini Aç →'}</button>
      </div>
    </div>
  `;

  root.querySelector('#btn-move-pick-src')?.addEventListener('click', async () => {
    const picked = await nativeBridge()?.pickDirectory?.();
    if (picked) {
      state.moveSrc = picked;
      const inp = root.querySelector('#r5-move-src');
      if (inp) inp.value = picked;
    }
  });

  root.querySelector('#btn-move-pick-dest')?.addEventListener('click', async () => {
    const picked = await nativeBridge()?.pickDirectory?.();
    if (picked) {
      state.moveDest = picked;
      const inp = root.querySelector('#r5-move-dest');
      if (inp) inp.value = picked;
    }
  });

  root.querySelector('#btn-r5-move-run')?.addEventListener('click', () => {
    const src = (root.querySelector('#r5-move-src')?.value || '').trim();
    const dest = (root.querySelector('#r5-move-dest')?.value || '').trim();
    const uniqueOnConflict = Boolean(root.querySelector('#r5-move-unique')?.checked);
    state.moveSrc = src;
    state.moveDest = dest;

    if (!src || !dest) {
      return showToast(en ? 'Please enter both source and destination paths.' : 'Lütfen hem kaynak hem hedef yolunu girin.', 'warn');
    }

    openConfirmModal({
      title: en ? 'Confirm Safe File Move' : 'Güvenli Dosya Taşıma Onayı',
      description: en
        ? 'The source will be moved atomically with conflict protection and verification.'
        : 'Kaynak öğe çakışma koruması ve doğrulama ile güvenli biçimde taşınacak.',
      summary: {
        scope: en ? 'Atomic Safe Move' : 'Güvenli Atomik Taşıma',
        count: '1',
        size: en ? 'Verified on transfer' : 'Aktarımda doğrulanır',
        protectedCount: uniqueOnConflict ? (en ? 'Conflict-safe' : 'Çakışma korumalı') : '0',
      },
      items: [
        { path: `${en ? 'Source' : 'Kaynak'}: ${src}`, bytes: 0 },
        { path: `${en ? 'Destination' : 'Hedef'}: ${dest}`, bytes: 0 },
      ],
      confirmLabel: en ? 'Move Safely' : 'Güvenle Taşı',
      onConfirm: async () => {
        const resBox = root.querySelector('#r5-move-result');
        try {
          const res = await api('POST /api/move', {
            src,
            dest,
            overwrite: false,
            uniqueOnConflict,
          });
          if (!res?.ok) {
            throw new Error(res?.error || res?.reason || (en ? 'Move failed.' : 'Taşıma başarısız oldu.'));
          }
          const finalDest = res.dest || dest;
          showToast(en ? 'Move completed and verified.' : 'Taşıma başarıyla tamamlandı ve doğrulandı.');
          if (resBox) {
            resBox.innerHTML = `
              <div class="rev4-note-box" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:0;">
                <div style="min-width:0;">
                  <strong style="color:var(--accent);">${en ? 'Moved successfully' : 'Başarıyla taşındı'}</strong>
                  ${res.method ? `<span class="pill" style="margin-left:6px;">${escapeHtml(res.method)}</span>` : ''}
                  <div class="item-path" style="margin-top:4px;">${escapeHtml(finalDest)}</div>
                </div>
                <button type="button" class="btn btn-sm r5-reveal-btn" data-path="${escapeHtml(finalDest)}">${en ? 'Reveal in Finder' : 'Finder’da Göster'}</button>
              </div>
            `;
            bindRevealButtons(resBox);
          }
        } catch (err) {
          showToast(err.message || (en ? 'Move failed.' : 'Taşıma başarısız oldu.'), 'error');
        }
      },
    });
  });
}


async function loadSettingsView() {
  const root = document.getElementById('view-root');
  const s = state.settings;

  root.innerHTML = `
    <div class="card" style="margin-bottom:16px;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:12px;">
        <div>
          <h2 style="margin:0 0 4px 0;font-size:18px;">Renk Stüdyosu &amp; Tema Seçimi</h2>
          <div style="color:var(--muted);font-size:13px;">Sistem temasını takip edin veya Açık/Koyu + vurgu rengini canlı önizlemeyle kalıcı olarak seçin.</div>
        </div>
        <div class="rev6-seg" role="radiogroup" aria-label="Görünüm Kipi">
          <button type="button" class="rev6-seg-btn ${s.surfaceMode === 'system' ? 'active' : ''}" data-surface-mode="system">${s.language === 'en' ? 'System' : 'Sistem'}</button>
          <button type="button" class="rev6-seg-btn ${s.surfaceMode === 'light' ? 'active' : ''}" data-surface-mode="light">${s.language === 'en' ? 'Light' : 'Açık'}</button>
          <button type="button" class="rev6-seg-btn ${s.surfaceMode === 'dark' ? 'active' : ''}" data-surface-mode="dark">${s.language === 'en' ? 'Dark' : 'Koyu'}</button>
        </div>
      </div>

      <div class="rev6-live-preview" id="r6-color-preview">
        <div>
          <div style="font-weight:700;font-size:14px;">${s.language === 'en' ? 'Live Theme Preview' : 'Canlı Tema Önizlemesi'}</div>
          <div style="font-size:12px;color:var(--muted);">${s.language === 'en' ? 'Changes apply immediately and persist across restarts.' : 'Değişiklikler anında uygulanır ve açılışta korunur.'}</div>
        </div>
        <div style="display:flex;gap:8px;align-items:center;">
          <span class="rev4-badge rev4-badge-ok">${s.language === 'en' ? 'Active Accent' : 'Aktif Vurgu'}</span>
          <button type="button" class="btn btn-sm btn-primary" tabindex="-1">${s.language === 'en' ? 'Primary Action' : 'Ana Eylem'}</button>
        </div>
      </div>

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

      <div style="margin-top:16px;padding-top:14px;border-top:1px solid var(--border);">
        <div style="font-size:12.5px;font-weight:600;color:var(--muted);">Hızlı Vurgu Renkleri (8 Palet — Açık &amp; Koyu Tema Uyumlu)</div>
        <div class="accent-swatch-row">
          ${ACCENT_SWATCHES.map((sw) => `
            <button class="accent-swatch-btn ${s.customColors.enabled && s.customColors.accentPrimary.toLowerCase() === sw.primary.toLowerCase() ? 'selected' : ''}" data-sw-primary="${sw.primary}" data-sw-secondary="${sw.secondary}">
              <span class="accent-swatch-dot" style="background:${sw.primary};"></span>
              ${escapeHtml(s.language === 'en' ? sw.nameEn : sw.nameTr)}
            </button>
          `).join('')}
        </div>
      </div>

      <div style="margin-top:14px;padding-top:14px;border-top:1px solid var(--border);display:flex;flex-wrap:wrap;align-items:center;gap:16px;">
        <label style="display:flex;align-items:center;gap:10px;font-weight:600;cursor:pointer;">
          <span class="apple-switch"><input type="checkbox" id="chk-custom-colors" ${s.customColors.enabled ? 'checked' : ''} /><span class="apple-switch-track"></span></span>
          <span>Özel Renkler Aktif</span>
        </label>
        <label style="display:flex;align-items:center;gap:6px;font-size:12.5px;">Ana Vurgu <input type="color" id="col-accent1" value="${escapeHtml(s.customColors.accentPrimary)}" /></label>
        <label style="display:flex;align-items:center;gap:6px;font-size:12.5px;">İkincil Vurgu <input type="color" id="col-accent2" value="${escapeHtml(s.customColors.accentSecondary)}" /></label>
        <label style="display:flex;align-items:center;gap:6px;font-size:12.5px;">Yan Menü <input type="color" id="col-sidebar" value="${escapeHtml(s.customColors.sidebarTint)}" /></label>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-title">Güvenlik, Dil ve Temizlik Kipi</div>
        <div style="margin-top:6px;">
          <div class="rev6-setting-row">
            <span>Arayüz Dili</span>
            <select id="sel-lang" class="rev6-select">
              <option value="tr" ${s.language === 'tr' ? 'selected' : ''}>Türkçe</option>
              <option value="en" ${s.language === 'en' ? 'selected' : ''}>English</option>
            </select>
          </div>
          <div class="rev6-setting-row">
            <span>Silme Yöntemi</span>
            <select disabled id="sel-delmode" class="rev6-select">
              <option value="trash" ${s.deleteMode === 'trash' ? 'selected' : ''}>Çöp Kutusuna Taşı (Önerilen)</option>
            </select>
          </div>
          <label class="rev6-setting-row" style="cursor:pointer;">
            <span><strong>Simülasyon (Dry-Run) Modu</strong><br/><small style="color:var(--muted);">Test amaçlı hiçbir dosyayı silmez</small></span>
            <span class="apple-switch"><input type="checkbox" id="chk-dryrun" ${s.dryRunMode ? 'checked' : ''} /><span class="apple-switch-track"></span></span>
          </label>
        </div>
      </div>

      <div class="card">
        <div class="card-title">Korunan Klasörler (İstisna Listesi / Whitelist)</div>
        <div style="display:flex;gap:8px;margin-top:10px;">
          <input id="wl-input" type="text" placeholder="Korunacak klasör yolu..." style="flex:1;padding:7px 10px;border-radius:8px;border:1px solid var(--border);background:var(--bg);color:var(--text);" />
          ${nativeBridge() ? '<button class="btn btn-sm" id="btn-wl-pick">Klasör Seç</button>' : ''}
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
        <div style="font-weight:700;">Clean My OER v${escapeHtml(state.meta.version)} (Build ${escapeHtml(state.meta.build)})</div>
        <div style="font-size:12.5px;color:var(--muted);" id="update-status-text">${state.meta.isolated?'Mac25 denemesinde canlı güncelleme kapalı.':'Güncellemeler uygulama boştayken kurulur.'}</div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        ${state.meta.platform === 'macos' ? '<button class="btn" id="btn-settings-fda">Tam Disk Erişimi</button>' : ''}
        <button class="btn" id="btn-export-logs">↓ ${escapeHtml(t('actions.exportLogs'))}</button>
        <button class="btn btn-primary" id="btn-check-update">↻ ${escapeHtml(t('actions.checkUpdates'))}</button>
      </div>
    </div>

    <div class="card" style="margin-top:16px;">
      <div class="card-title">Geri Bildirim &amp; Çökme Raporu</div>
      <div style="font-size:12.5px;color:var(--muted);margin:6px 0 10px 0;">Hata, çökme veya öneri bildirin. Sürüm ve platform bilgisi otomatik eklenir; günlük dosyası bilgisayarınıza kaydedilir, siz eklemedikçe gönderilmez.</div>
      <div style="display:flex;gap:8px;margin-bottom:8px;">
        <select id="feedback-kind" style="padding:6px 10px;border-radius:8px;background:var(--bg);color:var(--text);border:1px solid var(--border);">
          <option value="Hata">Hata</option>
          <option value="Çökme">Çökme</option>
          <option value="Öneri">Öneri</option>
        </select>
      </div>
      <textarea id="feedback-text" rows="4" placeholder="Ne oldu? Hangi ekrandaydınız?" style="width:100%;box-sizing:border-box;padding:9px 12px;border-radius:9px;border:1px solid var(--border);background:var(--bg);color:var(--text);resize:vertical;"></textarea>
      <div style="display:flex;justify-content:flex-end;margin-top:8px;">
        <button class="btn btn-primary" id="btn-feedback-send">Gönder</button>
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

  // Sistem / Açık / Koyu görünüm kipi (sistem temasını takip eder ve kalıcı kaydeder)
  root.querySelectorAll('[data-surface-mode]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      state.settings = await api('POST /api/settings', { surfaceMode: btn.dataset.surfaceMode });
      applyThemeToDocument(state.settings);
      loadSettingsView();
    });
  });

  // 8 hızlı vurgu rengi paleti
  root.querySelectorAll('.accent-swatch-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      state.settings = await api('POST /api/settings', {
        customColors: {
          enabled: true,
          accentPrimary: btn.dataset.swPrimary,
          accentSecondary: btn.dataset.swSecondary,
          sidebarTint: state.settings.customColors?.sidebarTint || '#0D151F',
        },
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

  root.querySelector('#btn-wl-pick')?.addEventListener('click', async () => {
    const dir = await nativeBridge()?.pickDirectory();
    if (!dir) return;
    const next = Array.from(new Set([...(state.settings.whitelist || []), dir]));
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
    try {
      if (window.OERBridge?.checkUpdate) {
        const r = await window.OERBridge.checkUpdate();
        statusEl.textContent = r.upToDate ? 'Uygulama güncel.' : (r.staged ? `v${r.version} indirildi ve doğrulandı; uygulama boştayken veya kapanırken otomatik kurulacak.` : (r.message || 'Kontrol tamamlandı.'));
        return;
      }
      const info = await api('GET /api/update/check');
      syncQuickUpdateButton(info);
      statusEl.textContent = info.hasUpdate
        ? `v${info.latestVersion} mevcut; arka planda indirilip uygulama boştayken veya kapanırken otomatik kurulacak. (macOS menüsü: Güncellemeleri Kontrol Et)`
        : `Durum: ${info.status} (v${info.currentVersion})`;
    } catch (err) {
      statusEl.textContent = `Kontrol edilemedi: ${err.message}`;
    }
  });

  // F-17: Geri Bildirim & Çökme Raporu
  root.querySelector('#btn-feedback-send')?.addEventListener('click', async () => {
    const text = (root.querySelector('#feedback-text')?.value || '').trim();
    const kind = root.querySelector('#feedback-kind')?.value || 'Hata';
    if (!text) { showToast('Lütfen kısa bir açıklama yazın.', 'warn'); return; }
    let logInfo = '';
    try {
      const res = await api('POST /api/logs/export');
      logInfo = res.filePath ? `\n\nGünlük dosyası bilgisayarda kaydedildi (gerekirse ekleyin): ${res.filePath.split(/[\\/]/).pop()}` : '';
    } catch { /* günlük alınamadıysa yine de gönder */ }
    const meta = state.meta || {};
    const body = `**Tür:** ${kind}\n**Sürüm:** v${meta.version || '?'} (build ${meta.build || '?'})\n**Platform:** ${meta.platform || '?'} ${meta.arch || ''}\n\n${text}${logInfo}`;
    const url = `https://github.com/oerium/Clean-My-Oer/issues/new?title=${encodeURIComponent(`[${kind}] ${text.slice(0, 60)}`)}&body=${encodeURIComponent(body)}`;
    await openExternalUrl(url);
    showToast('Geri bildirim formu tarayıcıda açıldı. Teşekkürler!');
  });
}

async function revealPathSafely(targetPath) {
  const en = state.settings?.language === 'en';
  if (!targetPath) return;
  try {
    const res = await api('POST /api/reveal', { path: targetPath });
    if (res && res.ok === false) {
      if (res.missing) {
        showToast(
          en ? 'Item no longer exists on disk (it may have been moved or deleted).' : 'Dosya veya klasör diskte bulunamadı (taşınmış veya silinmiş olabilir).',
          'warn'
        );
      } else {
        showToast(res.reason || res.error || (en ? 'Could not reveal item in Finder.' : 'Öğe Finder’da gösterilemedi.'), 'warn');
      }
    }
  } catch (err) {
    showToast(err.message || (en ? 'Could not reveal item in Finder.' : 'Öğe Finder’da gösterilemedi.'), 'warn');
  }
}

function bindRevealButtons(root) {
  root.querySelectorAll('.reveal-btn, .r5-reveal-btn').forEach((b) => {
    if (b.dataset.revealBound === '1') return;
    b.dataset.revealBound = '1';
    b.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      revealPathSafely(b.dataset.path);
    });
  });
}

/* ======================== NAVİGASYON & BAŞLATMA ======================== */

const sections = [
  ['overview', 'Genel Bakış', 'Overview', ['smart']],
  ['cleanup', 'Temizlik', 'Cleanup', ['junk', 'creative', 'caches-reset', 'trash-history']],
  ['files', 'Dosyalar', 'Files', ['spacelens', 'large', 'photos', 'drives', 'clutter']],
  ['apps', 'Uygulamalar', 'Applications', ['apps', 'startup', 'leftovers']],
  ['studio', 'Kurgu & Performans', 'Editing & Performance', ['rev4-ram', 'rev4-disks', 'rev4-projects', 'rev4-plugins', 'studio']]
];

function setActiveNav(view) {
  state.currentView = view;
  document.querySelector('.main-area').classList.toggle('is-overview', view === 'smart');
  const en = state.settings?.language === 'en';
  const group = sections.find((x) => x[3].includes(view)) || (view === 'trash' ? sections[1] : null);
  const labels = en
    ? {
        smart: 'Overview',
        junk: 'System & App Cache',
        creative: 'Adobe Cache',
        'caches-reset': 'Reset All Caches',
        'trash-history': 'Trash History & Restore',
        spacelens: 'Space Lens',
        large: 'Large & Duplicates',
        photos: 'Similar Photos',
        drives: 'File Move',
        clutter: 'Downloads & Archives',
        apps: 'Installed Apps',
        startup: 'Startup Batch & Restore',
        leftovers: 'App Leftovers',
        'rev4-ram': 'RAM & 60s Perf',
        'rev4-disks': 'Disk Map & Render Lock',
        'rev4-projects': 'Project Map & AI Cache',
        'rev4-plugins': 'Plugin Compare',
        studio: 'Project Archive',
      }
    : {
        smart: 'Özet',
        junk: 'Sistem & Uygulama Önbelleği',
        creative: 'Adobe Önbelleği',
        'caches-reset': 'Tüm Önbellekleri Sıfırla',
        'trash-history': 'Çöp Kutusu & Geri Alma',
        spacelens: 'Alan Merceği',
        large: 'Büyük & Kopya',
        photos: 'Benzer Fotoğraflar',
        drives: 'Dosya Taşıma',
        clutter: 'İndirilenler',
        apps: 'Yüklü Uygulamalar',
        startup: 'Başlangıç Öğeleri',
        leftovers: 'Uygulama Atıkları',
        'rev4-ram': 'RAM & 60 sn Performans',
        'rev4-disks': 'Disk Eşleme & Render Kilidi',
        'rev4-projects': 'Proje Haritası & AI',
        'rev4-plugins': 'Eklenti Karşılaştırma',
        studio: 'Proje Arşivi',
      };

  document.getElementById('sections').innerHTML = sections
    .map(
      (row, i) =>
        '<button class="nav-btn ' +
        (row === group ? 'active' : '') +
        '" data-view="' +
        row[3][0] +
        '"><span class="nav-icon nav-icon-' +
        i +
        '">' +
        icon(i) +
        '</span>' +
        row[en ? 2 : 1] +
        '</button>'
    )
    .join('');
  document.querySelector('[data-view="settings"]')?.classList.toggle('active', view === 'settings');

  const subItems = group && group[3].length > 1 ? group[3] : [];
  document.getElementById('subnav').innerHTML = subItems
    .map(
      (key) =>
        '<button data-goto="' +
        key +
        '" aria-pressed="' +
        (view === key) +
        '">' +
        escapeHtml(labels[key] || t('nav.' + key)) +
        '</button>'
    )
    .join('');
  document.getElementById('topbar-title').textContent = group?.[en ? 2 : 1] || t('nav.settings');
}

async function inspectTools(view) {
  const root=document.getElementById('view-root');
  const titles={ai:'Yapay zekâ önbellekleri',preflight:'Kurgu öncesi disk kontrolü',photos:'Benzer fotoğraflar'};
  const notes={ai:'Yalnızca yerel geçici dosya boyutları ölçülür. Model ve üretim dosyaları seçilmez.',preflight:'Kaynak ve çıktı klasörlerini sırayla seçerek boş alanı karşılaştırın.',photos:'Bir klasördeki ilk 120 JPEG ve PNG karşılaştırılır. Birebir kopyalar ayrı tutulur. Dosyalar değişmez.'};
  root.innerHTML='<div class="card"><h2>'+titles[view]+'</h2><p>'+notes[view]+'</p><button class="btn btn-primary">'+(view==='ai'?'Analiz et':'Klasör seç')+'</button></div><div id="review"></div>';
  const button=root.querySelector('button'), out=root.querySelector('#review');
  button.onclick=async()=>{
    button.disabled=true;
    try {
      const dir=view==='ai'?'':await nativeBridge()?.pickDirectory();
      if(view!=='ai'&&!dir)return;
      button.textContent='İnceleniyor…';
      const result=await api('POST /api/review',{view,dir});
      if(view!=='preflight')out.replaceChildren();
      const item=x=>'<div style="min-width:0;overflow-wrap:anywhere">'+(x.image?'<img style="width:100%;height:190px;object-fit:contain" src="data:image/jpeg;base64,'+escapeHtml(x.image)+'">':'')+'<p>'+escapeHtml(x.name)+'</p><strong>'+formatBytes(x.bytes)+(view==='preflight'?' boş':'')+'</strong></div>';
      out.insertAdjacentHTML('afterbegin','<p>'+escapeHtml(result.note)+'</p>'+result.rows.map(row=>'<div class="card grid-2">'+row.map(item).join('')+'</div>').join(''));
    }catch(e){showToast(e.message,'warn')}
    finally{button.disabled=false;button.textContent=view==='ai'?'Analiz et':'Klasör seç'}
  };
}

/**
 * F-13: Her ekran geçişinde #view-root yenisiyle değiştirilir. Yavaş biten eski bir tarama
 * artık sayfadan ayrılmış eski kapsayıcıya yazar; yeni açılan ekranı ezemez.
 */
function resetViewRoot() {
  const old = document.getElementById('view-root');
  if (!old) return null;
  const fresh = old.cloneNode(false);
  old.replaceWith(fresh);
  return fresh;
}

async function switchView(view) {
  setActiveNav(view);
  const root = resetViewRoot();
  const rev4Ctx = {
    api,
    nativeBridge,
    en: state.settings?.language === 'en',
    escapeHtml,
    formatBytes,
    showToast,
    openConfirmModal,
    renderLoading,
    renderLoadError,
  };
  switch (view) {
    case 'photos': return loadPhotosAndVideosRev6View(root, rev4Ctx);
    case 'smart': return loadSmartCare();
    case 'junk': return loadCategoryView('junk', 'Sistem & Uygulama Önbelleği', 'Tarayıcı, geliştirici ve uygulama önbellekleri (şifreler ve oturumlar korunur)');
    case 'creative': return loadCategoryView('creative', 'Adobe Önbelleği', 'Adobe Media Cache, Peak Files, After Effects, CapCut ve DaVinci önbellekleri (.prproj/.aep korunur)');
    case 'caches-reset': return loadCachesResetView(root, rev4Ctx);
    case 'trash-history': return loadTrashHistoryView(root, rev4Ctx);
    case 'clutter': return loadClutter();
    case 'trash': return loadTrash();
    case 'startup': return loadStartupRev4View(root, rev4Ctx);
    case 'apps': return loadApps('installed');
    case 'leftovers': return loadApps('leftovers');
    case 'spacelens': return loadSpaceLens();
    case 'rev4-ram': return loadStudioRamPerfView(root, rev4Ctx);
    case 'rev4-disks': return loadStudioDisksRenderView(root, rev4Ctx).then(() => mountStudioRev6Extras(root, rev4Ctx));
    case 'rev4-projects': return loadStudioProjectsAiView(root, rev4Ctx);
    case 'rev4-plugins': return loadStudioPluginsView(root, rev4Ctx);
    case 'studio': {
      return studio(root, { api, nativeBridge, escapeHtml, showToast, formatBytes, openConfirmModal }, false)
        .catch((err) => renderLoadError(root, err.message, () => switchView(view)));
    }
    case 'large': return loadLargeAndDuplicates().then(() => mountCrossDiskDuplicatesPanel(root, rev4Ctx));
    case 'drives': return loadDrives();
    case 'settings': return loadSettingsView();
    default: return loadSmartCare();
  }
}

document.getElementById('btn-quick-lang')?.addEventListener('click', async () => {
  const nextLang = state.settings?.language === 'en' ? 'tr' : 'en';
  try {
    state.settings = await api('POST /api/settings', { language: nextLang });
  } catch {
    state.settings = { ...(state.settings || {}), language: nextLang };
  }
  applyI18nLabels();
  await switchView(state.currentView || 'smart');
});

document.getElementById('btn-quick-theme-mode')?.addEventListener('click', async () => {
  const curPreset = THEME_PRESETS[state.settings?.themePreset] || THEME_PRESETS['obsidian-emerald'];
  const nextPreset = curPreset.mode === 'dark' ? 'nordic-frost' : 'obsidian-emerald';
  try {
    state.settings = await api('POST /api/settings', { themePreset: nextPreset });
  } catch {
    state.settings = { ...(state.settings || {}), themePreset: nextPreset };
  }
  applyThemeToDocument(state.settings);
});

document.getElementById('quick-update')?.addEventListener('click', async e => {
  const btn = e.currentTarget;
  btn.disabled = true;
  const label = btn.textContent;
  btn.textContent = 'Kontrol ediliyor…';
  try {
    if (window.OERNative?.checkUpdate) return await window.OERNative.checkUpdate();
    if (!window.OERBridge?.checkUpdate) return await switchView('settings');
    const r = await window.OERBridge.checkUpdate();
    showToast(r.upToDate ? 'Uygulama güncel.' : r.staged ?
      'v'+r.version+' hazır. Boştayken veya kapanışta kurulacak.' : r.message || 'Kontrol tamamlandı.');
  } catch(err) { showToast(err.message,'warn'); }
  finally { btn.disabled=false; btn.textContent=label; }
});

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
    bindSystemThemeWatcher(() => state.settings);
    applyI18nLabels();
    await switchView('smart');
    // Madde 2: Açılışta otomatik güncelleme denetimi; yalnızca yeni sürüm varsa üst çubukta Güncelle görünür
    checkAndSyncTopbarUpdate();
    } catch (err) {
    renderLoadError(document.getElementById('view-root'), `Uygulama başlatılamadı: ${err.message}`, boot);
  }
}

boot();
