/**
 * Clean My OER — Mac25 Rev4 Arayüz Modülleri
 * Tüm toplu işlemler önizleme & güvenlik onay modalı ile korunur;
 * yıkıcı otomatik eylem veya sahte metrik üretilmez.
 */

function txt(en, trStr, enStr) {
  return en ? enStr : trStr;
}

function pressureTone(level) {
  const s = String(level || '').toLowerCase();
  if (s.includes('crit') || s.includes('red') || s.includes('high') || s.includes('yüksek') || s.includes('kritik')) return 'rev4-badge-danger';
  if (s.includes('warn') || s.includes('yellow') || s.includes('mod') || s.includes('orta') || s.includes('uyarı')) return 'rev4-badge-warn';
  return 'rev4-badge-ok';
}

function protectedBadgeLabel(en, reason) {
  const r = String(reason || 'system').toLowerCase();
  if (r.includes('sec') || r.includes('güv')) return txt(en, 'Korunan · Güvenlik', 'Protected · Security');
  if (r.includes('lic') || r.includes('lis')) return txt(en, 'Korunan · Lisans', 'Protected · License');
  if (r.includes('drv') || r.includes('driv') || r.includes('sür')) return txt(en, 'Korunan · Sürücü', 'Protected · Driver');
  if (r.includes('edit') || r.includes('kurgu') || r.includes('adobe') || r.includes('audio')) return txt(en, 'Korunan · Kurgu', 'Protected · Editing');
  return txt(en, 'Korunan · Sistem', 'Protected · System');
}

/* ======================== 1. TÜM ÖNBELLEKLERİ SIFIRLA ======================== */
export async function loadCachesResetView(root, ctx) {
  const { api, en, escapeHtml: esc, formatBytes: fmt, showToast, openConfirmModal, renderLoading, renderLoadError } = ctx;
  renderLoading(root, txt(en, 'Sistem ve uygulama önbellekleri taranıyor…', 'Scanning system and app caches…'));

  try {
    const data = await api('GET /api/rev4/caches/scan');
    const items = data.items || data.caches || [];
    const protectedItems = data.protected || data.skipped || [];
    const totalBytes = data.totalBytes ?? items.reduce((s, it) => s + Number(it.bytes || 0), 0);

    root.innerHTML = `
      <div class="card rev4-header-card">
        <div>
          <h2>${txt(en, 'Tüm Önbellekleri Sıfırla', 'Reset All Caches')}</h2>
          <p class="rev4-sub">${txt(en, 'İşlem öncesi kapsam, boyut ve korunan öğeler listelenir. Yalnızca onayınızla Çöp Kutusuna taşınır.', 'Scope, size, and protected items are shown beforehand. Moves to Trash only after confirmation.')}</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn btn-sm" id="r4-cache-rescan">↻ ${txt(en, 'Yeniden Tara', 'Rescan')}</button>
          <button class="btn btn-primary" id="r4-cache-reset" ${items.length === 0 ? 'disabled' : ''}>${txt(en, 'Seçilenleri Sıfırla', 'Reset Selected')}</button>
        </div>
      </div>

      <div class="rev4-grid-3">
        <div class="rev4-stat-card">
          <div class="rev4-stat-label">${txt(en, 'Sıfırlanabilir Önbellek', 'Resettable Cache')}</div>
          <div class="rev4-stat-val" style="color:var(--accent);">${fmt(totalBytes)}</div>
          <div class="rev4-stat-sub">${items.length} ${txt(en, 'hedef klasör', 'target folders')}</div>
        </div>
        <div class="rev4-stat-card">
          <div class="rev4-stat-label">${txt(en, 'Korunan / Atlanan', 'Protected / Skipped')}</div>
          <div class="rev4-stat-val">${protectedItems.length}</div>
          <div class="rev4-stat-sub">${txt(en, 'Oturum, şifre ve aktif kurgu korunur', 'Sessions, passwords & active edits protected')}</div>
        </div>
        <div class="rev4-stat-card">
          <div class="rev4-stat-label">${txt(en, 'Silme Kipi', 'Delete Mode')}</div>
          <div class="rev4-stat-val" style="font-size:17px;">${txt(en, 'Yalnızca Çöp Kutusu', 'Trash Only')}</div>
          <div class="rev4-stat-sub">${txt(en, 'Çöp Kutusu Geçmişi ile geri alınabilir', 'Restorable via Trash History')}</div>
        </div>
      </div>

      <div class="card" style="margin-bottom:16px;">
        <div class="toolbar-row" style="margin-bottom:12px;padding:8px 12px;">
          <div class="toolbar-group">
            <button class="btn btn-sm" id="r4-cache-all">${txt(en, 'Tümünü Seç', 'Select All')}</button>
            <button class="btn btn-sm" id="r4-cache-none">${txt(en, 'Seçimi Kaldır', 'Clear Selection')}</button>
          </div>
          <span class="selection-summary" id="r4-cache-sel-summary"></span>
        </div>
        <div class="item-list">
          ${items.length === 0
            ? `<div style="color:var(--muted);text-align:center;padding:24px;">${txt(en, 'Sıfırlanacak önbellek bulunamadı.', 'No resettable caches found.')}</div>`
            : items.map((it, idx) => `
              <label class="item-row" style="cursor:pointer;">
                <div class="item-left">
                  <input type="checkbox" class="r4-cache-chk" data-idx="${idx}" checked />
                  <div style="min-width:0;">
                    <div class="item-name">${esc(it.name || it.label || it.path)} ${it.category ? `<span class="rev4-badge">${esc(it.category)}</span>` : ''}</div>
                    <div class="item-path" title="${esc(it.path)}">${esc(it.path)}</div>
                  </div>
                </div>
                <span class="item-size">${fmt(it.bytes)}</span>
              </label>
            `).join('')}
        </div>
      </div>

      ${protectedItems.length > 0 ? `
        <div class="card">
          <div class="card-title">${txt(en, 'Korunan & Atlanan Öğeler (Dokunulmaz)', 'Protected & Skipped Items (Untouched)')} (${protectedItems.length})</div>
          <div class="item-list">
            ${protectedItems.map((p) => `
              <div class="item-row">
                <div style="min-width:0;">
                  <div class="item-name">${esc(p.name || p.path)} <span class="rev4-badge rev4-badge-protected">${esc(p.reason || txt(en, 'Korunan', 'Protected'))}</span></div>
                  <div class="item-path">${esc(p.path || '')}</div>
                </div>
                ${p.bytes ? `<span class="item-size" style="color:var(--muted);">${fmt(p.bytes)}</span>` : ''}
              </div>
            `).join('')}
          </div>
        </div>
      ` : ''}
    `;

    const updateSummary = () => {
      const checked = Array.from(root.querySelectorAll('.r4-cache-chk:checked')).map((el) => items[Number(el.dataset.idx)]);
      const sum = checked.reduce((s, it) => s + Number(it?.bytes || 0), 0);
      const sumEl = root.querySelector('#r4-cache-sel-summary');
      if (sumEl) {
        sumEl.innerHTML = `${txt(en, 'Seçili:', 'Selected:')} <strong>${checked.length}</strong> ${txt(en, 'öğe', 'items')} · <strong>${fmt(sum)}</strong>`;
      }
      const btn = root.querySelector('#r4-cache-reset');
      if (btn) btn.disabled = checked.length === 0;
    };
    updateSummary();

    root.querySelectorAll('.r4-cache-chk').forEach((c) => c.addEventListener('change', updateSummary));
    root.querySelector('#r4-cache-all')?.addEventListener('click', () => {
      root.querySelectorAll('.r4-cache-chk').forEach((c) => { c.checked = true; });
      updateSummary();
    });
    root.querySelector('#r4-cache-none')?.addEventListener('click', () => {
      root.querySelectorAll('.r4-cache-chk').forEach((c) => { c.checked = false; });
      updateSummary();
    });
    root.querySelector('#r4-cache-rescan')?.addEventListener('click', () => loadCachesResetView(root, ctx));

    root.querySelector('#r4-cache-reset')?.addEventListener('click', () => {
      const selected = Array.from(root.querySelectorAll('.r4-cache-chk:checked')).map((el) => items[Number(el.dataset.idx)]);
      if (!selected.length) return;
      const selBytes = selected.reduce((s, it) => s + Number(it.bytes || 0), 0);
      openConfirmModal({
        title: txt(en, 'Tüm Önbellekleri Sıfırlama Onayı', 'Confirm Reset All Caches'),
        description: txt(en, 'Seçili önbellekler yalnızca Çöp Kutusuna taşınacaktır. Korunan öğelere dokunulmaz.', 'Selected caches will be moved to Trash only. Protected items remain untouched.'),
        summary: {
          scope: txt(en, 'Sistem & Uygulama Önbellekleri', 'System & App Caches'),
          count: `${selected.length} ${txt(en, 'klasör', 'folders')}`,
          size: fmt(selBytes),
          protectedCount: `${protectedItems.length} ${txt(en, 'korunan / atlanan', 'protected / skipped')}`,
          note: txt(en, 'Güvenli Kip: Dosyalar kalıcı silinmez, Çöp Kutusuna taşınır.', 'Safe Mode: Files are moved to Trash, not permanently deleted.'),
        },
        items: selected.map((it) => ({ path: it.path, bytes: it.bytes || 0 })),
        confirmLabel: txt(en, 'Çöp Kutusuna Taşı', 'Move to Trash'),
        onConfirm: async () => {
          try {
            const res = await api('POST /api/rev4/caches/reset', {
              paths: selected.map((it) => it.path),
              confirmed: true,
            });
            const moved = res.movedBytes ?? res.freedBytes ?? selBytes;
            const count = res.movedCount ?? res.cleanedCount ?? selected.length;
            const skipped = res.skippedCount ?? 0;
            showToast(
              txt(
                en,
                `${count} önbellek Çöp Kutusuna taşındı (${fmt(moved)})${skipped ? ` · ${skipped} atlandı` : ''}.`,
                `${count} caches moved to Trash (${fmt(moved)})${skipped ? ` · ${skipped} skipped` : ''}.`
              )
            );
            await loadCachesResetView(root, ctx);
          } catch (err) {
            showToast(err.message, 'error');
          }
        },
      });
    });
  } catch (err) {
    renderLoadError(root, err.message, () => loadCachesResetView(root, ctx));
  }
}

/* ======================== 2. ÇÖP KUTUSU GEÇMİŞİ & GERİ ALMA ======================== */
export async function loadTrashHistoryView(root, ctx) {
  const { api, en, escapeHtml: esc, formatBytes: fmt, showToast, renderLoading, renderLoadError } = ctx;
  renderLoading(root, txt(en, 'Çöp Kutusu geçmişi yükleniyor…', 'Loading Trash history…'));

  try {
    let data;
    try {
      data = await api('GET /api/rev4/trash/history');
    } catch {
      const legacy = await api('GET /api/cleanup-history');
      data = { items: legacy.recent || [], movedToTrashBytes: legacy.bytes || 0, restoredBytes: 0 };
    }
    const entries = data.items || data.entries || data.history || [];
    const movedBytes = data.movedToTrashBytes ?? data.totalMovedBytes ?? entries.filter((e) => !e.restored).reduce((s, e) => s + Number(e.bytes || 0), 0);
    const restoredBytes = data.restoredBytes ?? entries.filter((e) => e.restored).reduce((s, e) => s + Number(e.bytes || 0), 0);

    root.innerHTML = `
      <div class="card rev4-header-card">
        <div>
          <h2>${txt(en, 'Çöp Kutusu Geçmişi & Geri Alma', 'Trash History & Restore')}</h2>
          <p class="rev4-sub">${txt(en, 'Çöpe taşınan dosyalar Çöp Kutusu boşaltılana kadar diskte yer kaplar. Geri alma hedef çakışmasını kontrol eder.', 'Files moved to Trash still occupy disk space until emptied. Restore checks for destination conflicts.')}</p>
        </div>
        <button class="btn btn-sm" id="r4-trash-refresh">↻ ${txt(en, 'Yenile', 'Refresh')}</button>
      </div>

      <div class="rev4-grid-3">
        <div class="rev4-stat-card">
          <div class="rev4-stat-label">${txt(en, 'Çöpe Taşınan Boyut', 'Moved to Trash Size')}</div>
          <div class="rev4-stat-val" style="color:var(--warn);">${fmt(movedBytes)}</div>
          <div class="rev4-stat-sub">${txt(en, 'Diskten henüz kalıcı silinmedi', 'Not yet permanently removed from disk')}</div>
        </div>
        <div class="rev4-stat-card">
          <div class="rev4-stat-label">${txt(en, 'Geri Alınan Boyut', 'Restored Size')}</div>
          <div class="rev4-stat-val" style="color:var(--accent);">${fmt(restoredBytes)}</div>
          <div class="rev4-stat-sub">${txt(en, 'Özgün konumuna döndürülenler', 'Returned to original locations')}</div>
        </div>
        <div class="rev4-stat-card">
          <div class="rev4-stat-label">${txt(en, 'Kayıtlı İşlem', 'Recorded Entries')}</div>
          <div class="rev4-stat-val">${entries.length}</div>
          <div class="rev4-stat-sub">${txt(en, 'Hedef çakışma korumalı geri alma', 'Conflict-protected restore')}</div>
        </div>
      </div>

      <div class="card">
        <div class="card-title">${txt(en, 'Taşınan Öğeler', 'Moved Items')}</div>
        <div class="item-list">
          ${entries.length === 0
            ? `<div style="color:var(--muted);text-align:center;padding:24px;">${txt(en, 'Henüz Çöp Kutusu geçmişi kaydı yok.', 'No Trash history entries yet.')}</div>`
            : entries.map((e) => {
                const when = e.timestamp || e.time ? new Date(e.timestamp || e.time).toLocaleString() : '—';
                const canRestore = e.id && !e.restored && e.restorable !== false;
                return `
                  <div class="item-row">
                    <div style="min-width:0;flex:1;">
                      <div class="item-name">
                        ${esc(e.name || e.originalPath?.split(/[\\/]/).pop() || txt(en, 'Temizlik kaydı', 'Cleanup entry'))}
                        ${e.restored
                          ? `<span class="rev4-badge rev4-badge-ok">${txt(en, 'Geri Alındı', 'Restored')}</span>`
                          : `<span class="rev4-badge rev4-badge-warn">${txt(en, 'Çöp Kutusunda', 'In Trash')}</span>`}
                      </div>
                      <div class="item-path">${esc(e.originalPath || e.path || when)} · ${esc(when)}</div>
                    </div>
                    <div style="display:flex;align-items:center;gap:10px;">
                      <span class="item-size">${fmt(e.bytes || 0)}</span>
                      ${canRestore ? `<button class="btn btn-sm r4-trash-restore" data-id="${esc(e.id)}">${txt(en, 'Geri Al', 'Restore')}</button>` : ''}
                    </div>
                  </div>
                `;
              }).join('')}
        </div>
      </div>
    `;

    root.querySelector('#r4-trash-refresh')?.addEventListener('click', () => loadTrashHistoryView(root, ctx));
    root.querySelectorAll('.r4-trash-restore').forEach((btn) => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          const res = await api('POST /api/rev4/trash/restore', { id: btn.dataset.id });
          if (res.conflict) {
            showToast(res.message || txt(en, 'Hedef konumda aynı adlı dosya zaten var; üzerine yazılmadı.', 'Target already exists; file was not overwritten.'), 'warn');
          } else {
            showToast(res.message || txt(en, 'Öğe özgün konumuna geri alındı.', 'Item restored to original location.'));
          }
          await loadTrashHistoryView(root, ctx);
        } catch (err) {
          showToast(err.message, 'error');
          btn.disabled = false;
        }
      });
    });
  } catch (err) {
    renderLoadError(root, err.message, () => loadTrashHistoryView(root, ctx));
  }
}

/* ======================== 3. BAŞLANGIÇ ÖĞELERİ TOPLU YÖNETİM & GERİ YÜKLEME ======================== */
export async function loadStartupRev4View(root, ctx) {
  const { api, en, escapeHtml: esc, showToast, openConfirmModal, renderLoading, renderLoadError } = ctx;
  renderLoading(root, txt(en, 'Başlangıç öğeleri ve koruma sınıfları inceleniyor…', 'Inspecting startup items and protection classes…'));

  try {
    let data;
    try {
      data = await api('GET /api/rev4/startup/list');
    } catch {
      const legacy = await api('GET /api/startup');
      data = { items: legacy.items || [], snapshots: [] };
    }
    const items = data.items || [];
    const snapshots = data.snapshots || (data.lastSnapshot ? [data.lastSnapshot] : []);
    const protectedItems = items.filter((it) => it.protected);
    const activeSafe = items.filter((it) => !it.protected && it.enabled);

    root.innerHTML = `
      <div class="card rev4-header-card">
        <div>
          <h2>${txt(en, 'Başlangıç Öğeleri — Toplu Devre Dışı & Geri Yükleme', 'Startup Items — Batch Disable & Restore')}</h2>
          <p class="rev4-sub">${txt(en, 'Sistem, güvenlik, lisans, sürücü ve kurgu servisleri otomatik korunur. Önceki duruma tek tıkla dönebilirsiniz.', 'System, security, license, driver, and editing services are protected. Restore previous state in one click.')}</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${snapshots.length > 0 ? `<button class="btn btn-sm" id="r4-startup-restore">↺ ${txt(en, 'Önceki Durumu Geri Yükle', 'Restore Previous State')}</button>` : ''}
          <button class="btn btn-primary" id="r4-startup-batch" ${activeSafe.length === 0 ? 'disabled' : ''}>${txt(en, 'Seçilenleri Devre Dışı Bırak', 'Disable Selected')}</button>
        </div>
      </div>

      <div class="rev4-grid-3">
        <div class="rev4-stat-card">
          <div class="rev4-stat-label">${txt(en, 'Toplam Öğe', 'Total Items')}</div>
          <div class="rev4-stat-val">${items.length}</div>
          <div class="rev4-stat-sub">${activeSafe.length} ${txt(en, 'güvenle kapatılabilir aktif öğe', 'safely disableable active items')}</div>
        </div>
        <div class="rev4-stat-card">
          <div class="rev4-stat-label">${txt(en, 'Korunan Servisler', 'Protected Services')}</div>
          <div class="rev4-stat-val" style="color:var(--accent-2);">${protectedItems.length}</div>
          <div class="rev4-stat-sub">${txt(en, 'Sistem / Güvenlik / Lisans / Sürücü / Kurgu', 'System / Security / License / Driver / Editing')}</div>
        </div>
        <div class="rev4-stat-card">
          <div class="rev4-stat-label">${txt(en, 'Geri Yükleme Noktası', 'Restore Points')}</div>
          <div class="rev4-stat-val">${snapshots.length}</div>
          <div class="rev4-stat-sub">${snapshots[0]?.createdAt ? new Date(snapshots[0].createdAt).toLocaleString() : txt(en, 'Henüz kayıt yok', 'No snapshot yet')}</div>
        </div>
      </div>

      <div class="card">
        <div class="item-list">
          ${items.length === 0
            ? `<div style="color:var(--muted);text-align:center;padding:24px;">${txt(en, 'Başlangıç öğesi bulunamadı.', 'No startup items found.')}</div>`
            : items.map((it) => {
                const isProt = Boolean(it.protected);
                const canSelect = !isProt && it.enabled;
                return `
                  <label class="item-row" style="${isProt ? 'opacity:0.86;' : 'cursor:pointer;'}">
                    <div class="item-left">
                      <input type="checkbox" class="r4-startup-chk" data-id="${esc(it.id || it.name)}" data-name="${esc(it.name)}" data-path="${esc(it.path || '')}" ${canSelect ? '' : 'disabled'} />
                      <div style="min-width:0;">
                        <div class="item-name">
                          ${esc(it.name)}
                          ${isProt ? `<span class="rev4-badge rev4-badge-protected">${protectedBadgeLabel(en, it.protectionCategory || it.reason)}</span>` : ''}
                          <span class="rev4-badge ${it.enabled ? 'rev4-badge-ok' : ''}">${it.enabled ? txt(en, 'Aktif', 'Active') : txt(en, 'Devre Dışı', 'Disabled')}</span>
                        </div>
                        <div class="item-path">${esc(it.path || it.label || '')}</div>
                      </div>
                    </div>
                  </label>
                `;
              }).join('')}
        </div>
      </div>
    `;

    root.querySelector('#r4-startup-batch')?.addEventListener('click', () => {
      const checked = Array.from(root.querySelectorAll('.r4-startup-chk:checked')).map((el) => ({
        id: el.dataset.id,
        name: el.dataset.name,
        path: el.dataset.path || el.dataset.name,
      }));
      if (!checked.length) {
        showToast(txt(en, 'Önce devre dışı bırakılacak aktif öğeleri seçin.', 'Select active items to disable first.'), 'warn');
        return;
      }
      openConfirmModal({
        title: txt(en, 'Başlangıç Öğelerini Toplu Devre Dışı Bırak', 'Batch Disable Startup Items'),
        description: txt(en, 'Seçili başlangıç öğeleri silinmez, yalnızca devre dışı bırakılır. Önceki durum otomatik yedeklenir.', 'Selected items are disabled, not deleted. Previous state is saved automatically.'),
        summary: {
          scope: txt(en, 'Kullanıcı Başlangıç Öğeleri', 'User Startup Items'),
          count: `${checked.length} ${txt(en, 'öğe', 'items')}`,
          size: txt(en, 'Dosya silinmez', 'No files deleted'),
          protectedCount: `${protectedItems.length} ${txt(en, 'korunan servis atlandı', 'protected services skipped')}`,
          note: txt(en, 'Geri Yükle butonu ile tek tıkla eski haline dönebilirsiniz.', 'You can revert anytime with the Restore button.'),
        },
        items: checked.map((c) => ({ path: c.path, bytes: 0 })),
        confirmLabel: txt(en, 'Devre Dışı Bırak', 'Disable Selected'),
        onConfirm: async () => {
          try {
            const res = await api('POST /api/rev4/startup/batch-disable', {
              ids: checked.map((c) => c.id),
              confirmed: true,
            });
            showToast(res.message || txt(en, `${checked.length} başlangıç öğesi devre dışı bırakıldı.`, `${checked.length} startup items disabled.`));
            await loadStartupRev4View(root, ctx);
          } catch (err) {
            showToast(err.message, 'error');
          }
        },
      });
    });

    root.querySelector('#r4-startup-restore')?.addEventListener('click', async () => {
      const snapId = snapshots[0]?.id || snapshots[0]?.snapshotId;
      try {
        const res = await api('POST /api/rev4/startup/restore', { snapshotId: snapId });
        showToast(res.message || txt(en, 'Başlangıç öğeleri önceki durumuna geri yüklendi.', 'Startup items restored to previous state.'));
        await loadStartupRev4View(root, ctx);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  } catch (err) {
    renderLoadError(root, err.message, () => loadStartupRev4View(root, ctx));
  }
}

/* ======================== 4. KURGU & PERFORMANS — RAM + 60 SN KAYIT ======================== */
export async function loadStudioRamPerfView(root, ctx) {
  const { api, en, escapeHtml: esc, formatBytes: fmt, showToast, openConfirmModal, renderLoading, renderLoadError } = ctx;
  renderLoading(root, txt(en, 'Bellek durumu ve son performans kaydı okunuyor…', 'Reading memory status and latest performance log…'));

  try {
    const [ramStatus, latestPerf] = await Promise.all([
      api('GET /api/rev4/ram/status'),
      api('GET /api/rev4/perf/latest').catch(() => null),
    ]);

    let lastRamResult = null;
    let currentRam = ramStatus;
    let perfData = latestPerf;

    const render = () => {
      const pressure = currentRam?.pressure || currentRam?.memoryPressure || 'normal';
      const usedBytes = currentRam?.usedBytes ?? 0;
      const freeBytes = currentRam?.freeBytes ?? 0;
      const swapBytes = currentRam?.swapUsedBytes ?? currentRam?.swapBytes ?? 0;
      const supportNote = currentRam?.supportNote || currentRam?.note || txt(en, 'macOS bellek yönetimi yalnızca desteklenen sistem önbelleğini serbest bırakır; sahte kazanım gösterilmez ve otomatik çalışmaz.', 'macOS memory management only releases supported purgeable cache; no fake gains and never auto-runs.');

      const samples = perfData?.samples || [];
      const heavyProcs = perfData?.topProcesses || perfData?.heavyProcesses || [];

      root.innerHTML = `
        <div class="card rev4-header-card">
          <div>
            <h2>${txt(en, 'Tek Tık RAM Boşaltma', 'One-Click RAM Free')}</h2>
            <p class="rev4-sub">${esc(supportNote)}</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn btn-sm" id="r4-ram-refresh">↻ ${txt(en, 'Durumu Yenile', 'Refresh')}</button>
            <button class="btn btn-primary" id="r4-ram-free">${txt(en, 'RAM’i Boşalt', 'Free RAM')}</button>
          </div>
        </div>

        <div class="rev4-grid-3">
          <div class="rev4-stat-card">
            <div class="rev4-stat-label">${txt(en, 'Bellek Baskısı', 'Memory Pressure')}</div>
            <div class="rev4-stat-val"><span class="rev4-badge ${pressureTone(pressure)}" style="font-size:14px;padding:5px 12px;">${esc(String(pressure).toUpperCase())}</span></div>
            <div class="rev4-stat-sub">${txt(en, 'Anlık çekirdek ölçümü', 'Live kernel measurement')}</div>
          </div>
          <div class="rev4-stat-card">
            <div class="rev4-stat-label">${txt(en, 'Kullanılan / Boş RAM', 'Used / Free RAM')}</div>
            <div class="rev4-stat-val">${fmt(usedBytes)}</div>
            <div class="rev4-stat-sub">${txt(en, 'Boş:', 'Free:')} ${fmt(freeBytes)}</div>
          </div>
          <div class="rev4-stat-card">
            <div class="rev4-stat-label">${txt(en, 'Takas (Swap) Kullanımı', 'Swap Usage')}</div>
            <div class="rev4-stat-val" style="color:${swapBytes > 2 * 1024 * 1024 * 1024 ? 'var(--warn)' : 'var(--text)'};">${fmt(swapBytes)}</div>
            <div class="rev4-stat-sub">${currentRam?.requiresAdmin ? txt(en, 'Not: purge yönetici yetkisi gerektirebilir', 'Note: purge may require admin permission') : txt(en, 'Yerel bellek baskı göstergesi', 'Local swap indicator')}</div>
          </div>
        </div>

        ${lastRamResult ? `
          <div class="card" style="margin-bottom:16px;">
            <div class="card-title">${txt(en, 'Öncesi / Sonrası Karşılaştırması', 'Before / After Comparison')}</div>
            <div class="rev4-compare-row">
              <div class="rev4-compare-box">
                <div class="rev4-stat-label">${txt(en, 'Öncesi', 'Before')}</div>
                <div><strong>${fmt(lastRamResult.before?.freeBytes ?? 0)}</strong> ${txt(en, 'boş', 'free')} · Swap: ${fmt(lastRamResult.before?.swapUsedBytes ?? 0)}</div>
                <div class="rev4-stat-sub">${txt(en, 'Baskı:', 'Pressure:')} ${esc(lastRamResult.before?.pressure || '—')}</div>
              </div>
              <div style="font-size:18px;color:var(--accent);text-align:center;">→</div>
              <div class="rev4-compare-box">
                <div class="rev4-stat-label">${txt(en, 'Sonrası', 'After')}</div>
                <div><strong>${fmt(lastRamResult.after?.freeBytes ?? 0)}</strong> ${txt(en, 'boş', 'free')} · Swap: ${fmt(lastRamResult.after?.swapUsedBytes ?? 0)}</div>
                <div class="rev4-stat-sub">${txt(en, 'Baskı:', 'Pressure:')} ${esc(lastRamResult.after?.pressure || '—')}</div>
              </div>
            </div>
            ${lastRamResult.note ? `<p class="rev4-sub" style="margin-top:10px;">${esc(lastRamResult.note)}</p>` : ''}
          </div>
        ` : ''}

        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:12px;">
            <div>
              <h3 style="margin:0 0 4px;font-size:16.5px;">${txt(en, '60 sn Yerel Performans Kaydı', '60s Local Performance Recording')}</h3>
              <p class="rev4-sub">${txt(en, 'CPU, RAM baskısı, swap, disk trafiği, yoğun işlemler ve varsa GPU verisini yerel olarak kaydeder.', 'Locally records CPU, RAM pressure, swap, disk I/O, heavy processes, and GPU if available.')}</p>
            </div>
            <button class="btn btn-primary" id="r4-perf-record">${txt(en, '60 sn Kayıt Başlat', 'Start 60s Recording')}</button>
          </div>

          ${perfData && (samples.length > 0 || perfData.summary) ? `
            <div class="rev4-grid-3" style="margin-top:10px;">
              <div class="rev4-stat-card">
                <div class="rev4-stat-label">${txt(en, 'Ort. / Tepe CPU', 'Avg / Peak CPU')}</div>
                <div class="rev4-stat-val">${Number(perfData.summary?.avgCpu ?? perfData.avgCpu ?? 0).toFixed(1)}%</div>
                <div class="rev4-stat-sub">${txt(en, 'Tepe:', 'Peak:')} ${Number(perfData.summary?.peakCpu ?? perfData.peakCpu ?? 0).toFixed(1)}%</div>
              </div>
              <div class="rev4-stat-card">
                <div class="rev4-stat-label">${txt(en, 'Disk Trafiği (Oku / Yaz)', 'Disk I/O (Read / Write)')}</div>
                <div class="rev4-stat-val" style="font-size:17px;">${esc(perfData.summary?.diskTraffic || perfData.diskTraffic || `${fmt(perfData.summary?.diskReadBytes || 0)} / ${fmt(perfData.summary?.diskWriteBytes || 0)}`)}</div>
                <div class="rev4-stat-sub">${txt(en, 'Kayıt süresi:', 'Duration:')} ${perfData.durationSec || 60}s</div>
              </div>
              <div class="rev4-stat-card">
                <div class="rev4-stat-label">${txt(en, 'GPU / Takas', 'GPU / Swap')}</div>
                <div class="rev4-stat-val" style="font-size:17px;">${perfData.summary?.gpuPercent != null ? `${perfData.summary.gpuPercent}% GPU` : txt(en, 'GPU verisi yok', 'GPU N/A')}</div>
                <div class="rev4-stat-sub">Swap: ${fmt(perfData.summary?.swapUsedBytes ?? swapBytes)}</div>
              </div>
            </div>

            ${samples.length > 0 ? `
              <div class="rev4-timeline" title="${txt(en, 'CPU zaman çizelgesi', 'CPU timeline')}">
                ${samples.slice(-60).map((s) => `<div class="rev4-timeline-bar" style="height:${Math.max(8, Math.min(100, Number(s.cpu || s.cpuPercent || 0)))}%"></div>`).join('')}
              </div>
            ` : ''}

            ${heavyProcs.length > 0 ? `
              <div style="margin-top:14px;">
                <div class="card-title">${txt(en, 'Yoğun İşlemler', 'Heavy Processes')}</div>
                <div class="item-list">
                  ${heavyProcs.slice(0, 8).map((p) => `
                    <div class="item-row">
                      <span class="item-name">${esc(p.name || p.command || 'Process')}</span>
                      <span class="item-size">${Number(p.cpu || p.cpuPercent || 0).toFixed(1)}% CPU ${p.memBytes ? `· ${fmt(p.memBytes)}` : ''}</span>
                    </div>
                  `).join('')}
                </div>
              </div>
            ` : ''}
          ` : `<div class="rev4-note-box" style="margin-top:10px;margin-bottom:0;">${txt(en, 'Henüz performans kaydı alınmadı. Kurgu veya render sırasında 60 saniyelik yerel ölçüm başlatabilirsiniz.', 'No performance recording yet. Start a 60-second local capture during editing or rendering.')}</div>`}
        </div>
      `;

      root.querySelector('#r4-ram-refresh')?.addEventListener('click', async () => {
        try {
          currentRam = await api('GET /api/rev4/ram/status');
          render();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });

      root.querySelector('#r4-ram-free')?.addEventListener('click', () => {
        openConfirmModal({
          title: txt(en, 'RAM Boşaltma Onayı', 'Confirm Free RAM'),
          description: txt(en, 'Yalnızca macOS tarafından izin verilen dosya/disk önbellek belleği temizlenir. Açık uygulamalar kapatılmaz.', 'Only purgeable system cache memory is released. Running apps are not closed.'),
          summary: {
            scope: txt(en, 'Sistem Bellek Önbelleği', 'System Memory Cache'),
            count: txt(en, '1 bellek isteği', '1 memory request'),
            size: `${txt(en, 'Mevcut Boş:', 'Current Free:')} ${fmt(freeBytes)}`,
            protectedCount: txt(en, 'Aktif uygulamalar korunur', 'Active apps protected'),
            note: txt(en, 'Gerçek öncesi/sonrası bellek baskısı ve swap değeri raporlanır.', 'Real before/after memory pressure and swap values are reported.'),
          },
          items: [{ path: txt(en, 'macOS Bellek Baskısı & Önbellek Havuzu', 'macOS Memory Pressure & Cache Pool'), bytes: usedBytes }],
          confirmLabel: txt(en, 'RAM’i Boşalt', 'Free RAM'),
          onConfirm: async () => {
            try {
              const res = await api('POST /api/rev4/ram/free', { confirmed: true });
              lastRamResult = res;
              if (res.after) currentRam = { ...currentRam, ...res.after };
              showToast(res.note || txt(en, 'RAM boşaltma işlemi tamamlandı.', 'RAM free operation completed.'));
              render();
            } catch (err) {
              showToast(err.message, 'error');
            }
          },
        });
      });

      root.querySelector('#r4-perf-record')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        btn.textContent = txt(en, 'Kaydediliyor…', 'Recording…');
        try {
          perfData = await api('POST /api/rev4/perf/record', { durationSec: 60 });
          showToast(txt(en, 'Yerel performans kaydı tamamlandı.', 'Local performance recording completed.'));
          render();
        } catch (err) {
          showToast(err.message, 'error');
          btn.disabled = false;
          btn.textContent = txt(en, '60 sn Kayıt Başlat', 'Start 60s Recording');
        }
      });
    };

    render();
  } catch (err) {
    renderLoadError(root, err.message, () => loadStudioRamPerfView(root, ctx));
  }
}

/* ======================== 5. KURGU & PERFORMANS — DİSK EŞLEME, ADOBE YAŞI & RENDER KİLİDİ ======================== */
export async function loadStudioDisksRenderView(root, ctx) {
  const { api, nativeBridge, en, escapeHtml: esc, formatBytes: fmt, showToast, renderLoading, renderLoadError } = ctx;
  renderLoading(root, txt(en, 'Render kilidi ve Adobe önbellek yaşı kontrol ediliyor…', 'Checking render lock and Adobe cache age…'));

  try {
    const [renderLock, adobeAge] = await Promise.all([
      api('GET /api/rev4/kurgu/render-lock').catch(() => ({ locked: false, activeApps: [] })),
      api('GET /api/rev4/kurgu/adobe-age').catch(() => ({ items: [] })),
    ]);

    const locked = Boolean(renderLock?.locked || renderLock?.isLocked || (renderLock?.activeApps || []).length > 0);
    const activeApps = renderLock?.activeApps || renderLock?.processes || [];
    const adobeItems = adobeAge?.items || adobeAge?.caches || [];

    root.innerHTML = `
      <div class="card rev4-header-card">
        <div>
          <h2>${txt(en, 'Render Kilidi & Kurgu Disk Eşlemesi', 'Render Lock & Editing Disk Mapping')}</h2>
          <p class="rev4-sub">${txt(en, 'Aktif kurgu/render sırasında önbellek temizliği otomatik kilitlenir; kaynak, cache ve çıktı disk çakışmaları denetlenir.', 'Cache cleanup locks during active editing/rendering; checks physical disk collisions across source, cache, and output.')}</p>
        </div>
        <span class="rev4-badge ${locked ? 'rev4-badge-danger' : 'rev4-badge-ok'}" style="font-size:13px;padding:6px 13px;">
          ${locked ? `🔒 ${txt(en, 'Render Kilidi Aktif', 'Render Lock Active')}` : `✓ ${txt(en, 'Render Kilidi Serbest', 'Render Lock Clear')}`}
        </span>
      </div>

      ${locked ? `
        <div class="ssd-warning-banner">
          <strong>${txt(en, 'Aktif Kurgu / Render Tespit Edildi:', 'Active Editing / Render Detected:')}</strong>
          ${esc(activeApps.map((a) => (typeof a === 'string' ? a : a.name)).join(', ') || txt(en, 'Kurgu uygulaması açık', 'Editing app running'))}.
          ${txt(en, 'Veri güvenliği için önbellek silme işlemleri bu süreçler kapanana kadar kilitlidir.', 'Cache deletion is locked until these processes close.')}
        </div>
      ` : ''}

      <div class="card" style="margin-bottom:16px;">
        <div class="card-title">${txt(en, 'Kaynak / Cache / Çıktı Disk Eşlemesi', 'Source / Cache / Output Disk Mapping')}</div>
        <p class="rev4-sub">${txt(en, 'Üç yolun fiziksel disklerini ve boş alanlarını karşılaştırır; aynı fiziksel diske düşen rolleri uyarır.', 'Compares physical volumes and free space for all three paths; warns on physical disk collisions.')}</p>
        <div class="rev4-form-grid">
          <div class="rev4-field">
            <label for="r4-src-path">${txt(en, 'Kaynak (Ham Medya)', 'Source (Raw Media)')}</label>
            <div class="rev4-field-row">
              <input id="r4-src-path" placeholder="/Volumes/Media/Raw" />
              <button class="btn btn-sm r4-pick" data-target="r4-src-path">${txt(en, 'Seç', 'Pick')}</button>
            </div>
          </div>
          <div class="rev4-field">
            <label for="r4-cache-path">${txt(en, 'Önbellek (Media Cache)', 'Cache (Media Cache)')}</label>
            <div class="rev4-field-row">
              <input id="r4-cache-path" placeholder="~/Library/Application Support/Adobe/Common" />
              <button class="btn btn-sm r4-pick" data-target="r4-cache-path">${txt(en, 'Seç', 'Pick')}</button>
            </div>
          </div>
          <div class="rev4-field">
            <label for="r4-out-path">${txt(en, 'Çıktı (Export / Render)', 'Output (Export / Render)')}</label>
            <div class="rev4-field-row">
              <input id="r4-out-path" placeholder="/Volumes/Export" />
              <button class="btn btn-sm r4-pick" data-target="r4-out-path">${txt(en, 'Seç', 'Pick')}</button>
            </div>
          </div>
        </div>
        <div style="margin-top:12px;">
          <button class="btn btn-primary btn-sm" id="r4-disk-map-run">${txt(en, 'Disk Eşlemesini Analiz Et', 'Analyze Disk Mapping')}</button>
        </div>
        <div id="r4-disk-map-out" style="margin-top:14px;"></div>
      </div>

      <div class="card">
        <div class="card-title">${txt(en, 'Adobe Önbellek Yaşı & Proje Koruması', 'Adobe Cache Age & Project Protection')} (${adobeItems.length})</div>
        <p class="rev4-sub" style="margin-bottom:12px;">${txt(en, 'Proje dosyaları (.prproj, .aep, .drp) her zaman korunur; yalnızca önbellek yaşı ve boyutu raporlanır.', 'Project files (.prproj, .aep, .drp) are always protected; only cache age and size are reported.')}</p>
        <div class="item-list">
          ${adobeItems.length === 0
            ? `<div style="color:var(--muted);text-align:center;padding:18px;">${txt(en, 'Adobe önbellek klasörü tespit edilmedi.', 'No Adobe cache folders detected.')}</div>`
            : adobeItems.map((it) => `
              <div class="item-row">
                <div style="min-width:0;flex:1;">
                  <div class="item-name">
                    ${esc(it.name || it.path)}
                    <span class="rev4-badge">${it.ageDays ?? it.age ?? 0} ${txt(en, 'gün', 'days')}</span>
                    ${it.protected ? `<span class="rev4-badge rev4-badge-protected">${txt(en, 'Proje Korumalı', 'Project Protected')}</span>` : ''}
                  </div>
                  <div class="item-path">${esc(it.path || '')}</div>
                </div>
                <span class="item-size">${fmt(it.bytes || 0)}</span>
              </div>
            `).join('')}
        </div>
      </div>
    `;

    root.querySelectorAll('.r4-pick').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const dir = nativeBridge()?.pickDirectory ? await nativeBridge().pickDirectory() : window.prompt(txt(en, 'Klasörün tam yolu:', 'Full folder path:'));
        if (dir) root.querySelector(`#${btn.dataset.target}`).value = dir;
      });
    });

    root.querySelector('#r4-disk-map-run')?.addEventListener('click', async () => {
      const sourcePath = root.querySelector('#r4-src-path').value.trim();
      const cachePath = root.querySelector('#r4-cache-path').value.trim();
      const outputPath = root.querySelector('#r4-out-path').value.trim();
      const out = root.querySelector('#r4-disk-map-out');
      if (!sourcePath && !cachePath && !outputPath) {
        showToast(txt(en, 'En az bir klasör yolu girin.', 'Enter at least one folder path.'), 'warn');
        return;
      }
      out.innerHTML = `<div class="rev4-note-box">${txt(en, 'Fiziksel diskler eşleniyor…', 'Mapping physical disks…')}</div>`;
      try {
        const res = await api('POST /api/rev4/kurgu/disk-map', { sourcePath, cachePath, outputPath });
        const conflicts = res.conflicts || res.warnings || [];
        const roles = res.roles || res.mappings || [];
        out.innerHTML = `
          ${conflicts.length > 0 ? `
            <div class="ssd-warning-banner" style="margin-bottom:12px;">
              <strong>⚠ ${txt(en, 'Fiziksel Disk Çakışması:', 'Physical Disk Conflict:')}</strong>
              ${conflicts.map((c) => esc(typeof c === 'string' ? c : c.message || JSON.stringify(c))).join(' · ')}
            </div>
          ` : `<div class="rev4-note-box" style="border-color:var(--accent);color:var(--accent);">${txt(en, '✓ Fiziksel disk çakışması tespit edilmedi.', '✓ No physical disk collision detected.')}</div>`}
          <div class="rev4-grid-3">
            ${roles.map((r) => `
              <div class="rev4-stat-card">
                <div class="rev4-stat-label">${esc(r.role || r.name)}</div>
                <div class="rev4-stat-val" style="font-size:17px;">${esc(r.volume || r.device || '—')}</div>
                <div class="rev4-stat-sub">${txt(en, 'Boş:', 'Free:')} ${fmt(r.freeBytes || 0)}</div>
              </div>
            `).join('')}
          </div>
        `;
      } catch (err) {
        out.innerHTML = `<div class="error-state-box">${esc(err.message)}</div>`;
      }
    });
  } catch (err) {
    renderLoadError(root, err.message, () => loadStudioDisksRenderView(root, ctx));
  }
}

/* ======================== 6. PROJE ALAN HARİTASI, KOPYA İNCELEME & AI ÖNBELLEK ÖLÇÜMÜ ======================== */
export async function loadStudioProjectsAiView(root, ctx) {
  const { api, nativeBridge, en, escapeHtml: esc, formatBytes: fmt, showToast, renderLoading, renderLoadError } = ctx;
  renderLoading(root, txt(en, 'AI önbellek ölçümleri yükleniyor…', 'Loading AI cache measurements…'));

  try {
    const aiData = await api('GET /api/rev4/kurgu/ai-caches').catch(() => ({ items: [], totalBytes: 0 }));
    const aiItems = aiData.items || aiData.caches || [];
    const aiTotal = aiData.totalBytes ?? aiItems.reduce((s, it) => s + Number(it.bytes || 0), 0);

    root.innerHTML = `
      <div class="card" style="margin-bottom:16px;">
        <h2 style="margin:0 0 4px;font-size:18px;">${txt(en, 'Proje Alan Haritası & 3 Aşamalı Kopya İnceleme', 'Project Space Map & 3-Stage Duplicate Inspection')}</h2>
        <p class="rev4-sub">${txt(en, 'Bir proje klasörünü analiz eder. Kopyalar 3 aşamada doğrulanır (Boyut → Kısmi Hash → Tam SHA-256). Otomatik birleştirme veya silme yapılmaz.', 'Analyzes a project folder. Duplicates are verified in 3 stages (Size → Partial Hash → Full SHA-256). No auto-merge or auto-delete.')}</p>
        <div class="rev4-stages">
          <span class="rev4-badge rev4-badge-ok">1 · ${txt(en, 'Boyut Eşleşmesi', 'Size Match')}</span>
          <span class="rev4-badge rev4-badge-ok">2 · ${txt(en, 'Kısmi Hash', 'Partial Hash')}</span>
          <span class="rev4-badge rev4-badge-ok">3 · ${txt(en, 'Tam SHA-256', 'Full SHA-256')}</span>
          <span class="rev4-badge rev4-badge-protected">${txt(en, 'Otomatik Birleştirme Kapalı', 'Auto-Merge Disabled')}</span>
        </div>
        <div class="studio-tools">
          <input id="r4-proj-dir" placeholder="${txt(en, 'Proje klasörü yolu…', 'Project folder path…')}" />
          <button class="btn btn-sm" id="r4-proj-pick">${txt(en, 'Klasör Seç', 'Pick Folder')}</button>
          <button class="btn btn-primary btn-sm" id="r4-proj-run">${txt(en, 'Haritayı Çıkar', 'Map Project')}</button>
        </div>
        <div id="r4-proj-out" style="margin-top:14px;"></div>
      </div>

      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:12px;">
          <div>
            <h3 style="margin:0 0 4px;font-size:16.5px;">${txt(en, 'AI Önbellek Ölçümü', 'AI Cache Measurement')}</h3>
            <p class="rev4-sub">${txt(en, 'Yalnızca yerel model/önbellek boyutları ölçülür. Silme işlemi güvenlik gereği kapalıdır.', 'Measures local model/cache sizes only. Deletion is disabled by design.')}</p>
          </div>
          <span class="rev4-badge rev4-badge-protected">${txt(en, 'Yalnızca Ölçüm · Silme Kapalı', 'Read-Only · Deletion Disabled')} · ${fmt(aiTotal)}</span>
        </div>
        <div class="item-list">
          ${aiItems.length === 0
            ? `<div style="color:var(--muted);text-align:center;padding:18px;">${txt(en, 'Yerel AI önbelleği bulunamadı.', 'No local AI caches found.')}</div>`
            : aiItems.map((it) => `
              <div class="item-row">
                <div style="min-width:0;flex:1;">
                  <div class="item-name">${esc(it.name || it.tool || it.path)}</div>
                  <div class="item-path">${esc(it.path || '')}</div>
                </div>
                <span class="item-size">${fmt(it.bytes || 0)}</span>
              </div>
            `).join('')}
        </div>
      </div>
    `;

    root.querySelector('#r4-proj-pick')?.addEventListener('click', async () => {
      const dir = nativeBridge()?.pickDirectory ? await nativeBridge().pickDirectory() : window.prompt(txt(en, 'Proje klasör yolu:', 'Project folder path:'));
      if (dir) root.querySelector('#r4-proj-dir').value = dir;
    });

    root.querySelector('#r4-proj-run')?.addEventListener('click', async () => {
      const dir = root.querySelector('#r4-proj-dir').value.trim();
      const out = root.querySelector('#r4-proj-out');
      if (!dir) {
        showToast(txt(en, 'Önce bir proje klasörü seçin.', 'Choose a project folder first.'), 'warn');
        return;
      }
      out.innerHTML = `<div class="rev4-note-box">${txt(en, 'Proje haritası ve 3 aşamalı kopya analizi çalışıyor…', 'Running project map and 3-stage duplicate verification…')}</div>`;
      try {
        const res = await api('POST /api/rev4/kurgu/project-map', { dir });
        const groups = res.categories || res.breakdown || [];
        const dupes = res.duplicates || [];
        out.innerHTML = `
          <div class="rev4-grid-3">
            <div class="rev4-stat-card">
              <div class="rev4-stat-label">${txt(en, 'Toplam Proje Alanı', 'Total Project Size')}</div>
              <div class="rev4-stat-val">${fmt(res.totalBytes || 0)}</div>
              <div class="rev4-stat-sub">${res.fileCount || 0} ${txt(en, 'dosya', 'files')}</div>
            </div>
            <div class="rev4-stat-card">
              <div class="rev4-stat-label">${txt(en, 'Doğrulanan Kopya Grubu', 'Verified Duplicate Groups')}</div>
              <div class="rev4-stat-val" style="color:var(--warn);">${dupes.length}</div>
              <div class="rev4-stat-sub">${txt(en, 'Tam SHA-256 doğrulamalı', 'Full SHA-256 verified')}</div>
            </div>
            <div class="rev4-stat-card">
              <div class="rev4-stat-label">${txt(en, 'Kopya Alanı', 'Duplicate Space')}</div>
              <div class="rev4-stat-val">${fmt(res.duplicateBytes || 0)}</div>
              <div class="rev4-stat-sub">${txt(en, 'Yalnızca inceleme — otomatik birleştirme yok', 'Review only — no auto-merge')}</div>
            </div>
          </div>
          ${groups.length > 0 ? `
            <div class="item-list" style="margin-bottom:12px;">
              ${groups.map((g) => `
                <div class="item-row">
                  <span class="item-name">${esc(g.name || g.category)}</span>
                  <span class="item-size">${fmt(g.bytes || 0)}</span>
                </div>
              `).join('')}
            </div>
          ` : ''}
          ${dupes.length > 0 ? `
            <div class="item-list">
              ${dupes.slice(0, 20).map((d) => `
                <div class="item-row" style="flex-direction:column;align-items:stretch;gap:6px;">
                  <div style="display:flex;justify-content:space-between;align-items:center;">
                    <strong>${esc(d.name || d.hash?.slice(0, 12) || 'Duplicate')}</strong>
                    <span class="rev4-badge rev4-badge-ok">SHA-256 · ${fmt(d.bytes || 0)}</span>
                  </div>
                  ${(d.paths || d.files || []).map((p) => `<div class="item-path">${esc(typeof p === 'string' ? p : p.path)}</div>`).join('')}
                </div>
              `).join('')}
            </div>
          ` : ''}
        `;
      } catch (err) {
        out.innerHTML = `<div class="error-state-box">${esc(err.message)}</div>`;
      }
    });
  } catch (err) {
    renderLoadError(root, err.message, () => loadStudioProjectsAiView(root, ctx));
  }
}

/* ======================== 7. EKLENTİ SÜRÜM & KONUM KARŞILAŞTIRMASI ======================== */
export async function loadStudioPluginsView(root, ctx) {
  const { api, en, escapeHtml: esc, showToast, renderLoading, renderLoadError } = ctx;
  renderLoading(root, txt(en, 'Kurulu kurgu ve ses eklentileri listeleniyor…', 'Listing installed editing and audio plugins…'));

  try {
    const data = await api('GET /api/rev4/kurgu/plugins');
    const plugins = data.items || data.plugins || [];

    root.innerHTML = `
      <div class="card rev4-header-card">
        <div>
          <h2>${txt(en, 'Eklenti Sürüm & Konum Karşılaştırması', 'Plugin Version & Location Comparison')}</h2>
          <p class="rev4-sub">${txt(en, 'Kurulu Adobe, VST3, AU ve video eklentilerinin anlık görüntüsünü alın, güncelleme veya taşıma sonrası farkları görün.', 'Take a snapshot of Adobe, VST3, AU, and video plugins to compare changes after updates or migrations.')}</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn btn-sm" id="r4-plug-snap">${txt(en, 'Anlık Görüntü Al', 'Take Snapshot')}</button>
          <button class="btn btn-primary btn-sm" id="r4-plug-cmp">${txt(en, 'Son Görüntüyle Karşılaştır', 'Compare with Snapshot')}</button>
        </div>
      </div>

      <div id="r4-plug-diff"></div>

      <div class="card">
        <div class="card-title">${txt(en, 'Kurulu Eklentiler', 'Installed Plugins')} (${plugins.length})</div>
        <div class="item-list">
          ${plugins.length === 0
            ? `<div style="color:var(--muted);text-align:center;padding:20px;">${txt(en, 'Eklenti bulunamadı.', 'No plugins found.')}</div>`
            : plugins.map((p) => `
              <div class="item-row">
                <div style="min-width:0;flex:1;">
                  <div class="item-name">
                    ${esc(p.name)}
                    ${p.version ? `<span class="rev4-badge">v${esc(p.version)}</span>` : ''}
                    ${p.type || p.kind ? `<span class="rev4-badge rev4-badge-protected">${esc(p.type || p.kind)}</span>` : ''}
                  </div>
                  <div class="item-path">${esc(p.path || p.location || '')}</div>
                </div>
              </div>
            `).join('')}
        </div>
      </div>
    `;

    root.querySelector('#r4-plug-snap')?.addEventListener('click', async () => {
      try {
        const res = await api('POST /api/rev4/kurgu/plugins/snapshot', {});
        showToast(res.message || txt(en, 'Eklenti anlık görüntüsü kaydedildi.', 'Plugin snapshot saved.'));
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    root.querySelector('#r4-plug-cmp')?.addEventListener('click', async () => {
      const diffEl = root.querySelector('#r4-plug-diff');
      try {
        const res = await api('POST /api/rev4/kurgu/plugins/compare', {});
        const added = res.added || [];
        const removed = res.removed || [];
        const changed = res.changed || res.updated || [];
        const totalDiff = added.length + removed.length + changed.length;
        diffEl.innerHTML = `
          <div class="card" style="margin-bottom:16px;">
            <div class="card-title">${txt(en, 'Karşılaştırma Sonucu', 'Comparison Result')}</div>
            ${totalDiff === 0
              ? `<div style="color:var(--accent);font-weight:600;">✓ ${txt(en, 'Son anlık görüntüden bu yana eklenti sürüm veya konum değişikliği yok.', 'No plugin version or location changes since last snapshot.')}</div>`
              : `
                <div class="rev4-grid-3">
                  <div class="rev4-stat-card"><div class="rev4-stat-label">${txt(en, 'Eklenen', 'Added')}</div><div class="rev4-stat-val" style="color:var(--accent);">${added.length}</div></div>
                  <div class="rev4-stat-card"><div class="rev4-stat-label">${txt(en, 'Sürüm / Konum Değişen', 'Changed')}</div><div class="rev4-stat-val" style="color:var(--warn);">${changed.length}</div></div>
                  <div class="rev4-stat-card"><div class="rev4-stat-label">${txt(en, 'Kaldırılan', 'Removed')}</div><div class="rev4-stat-val" style="color:var(--danger);">${removed.length}</div></div>
                </div>
                <div class="item-list">
                  ${[...added.map((x) => ({ ...x, _tag: txt(en, 'Eklendi', 'Added'), _cls: 'rev4-badge-ok' })),
                     ...changed.map((x) => ({ ...x, _tag: txt(en, 'Değişti', 'Changed'), _cls: 'rev4-badge-warn' })),
                     ...removed.map((x) => ({ ...x, _tag: txt(en, 'Kaldırıldı', 'Removed'), _cls: 'rev4-badge-danger' }))]
                    .map((x) => `
                      <div class="item-row">
                        <div>
                          <div class="item-name">${esc(x.name || '')} <span class="rev4-badge ${x._cls}">${x._tag}</span></div>
                          <div class="item-path">${esc(x.detail || x.path || '')}</div>
                        </div>
                      </div>
                    `).join('')}
                </div>
              `}
          </div>
        `;
      } catch (err) {
        showToast(err.message, 'warn');
      }
    });
  } catch (err) {
    renderLoadError(root, err.message, () => loadStudioPluginsView(root, ctx));
  }
}
