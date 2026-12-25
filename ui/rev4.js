/**
 * Clean My OER — Mac25 Rev4 Arayüz Modülleri
 * Tüm toplu işlemler önizleme & güvenlik onay modalı ile korunur;
 * yıkıcı otomatik eylem, sahte başarı veya sahte metrik üretilmez.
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
  if (r.includes('edit') || r.includes('kurgu') || r.includes('creative') || r.includes('adobe') || r.includes('audio')) return txt(en, 'Korunan · Kurgu', 'Protected · Editing');
  return txt(en, 'Korunan · Sistem', 'Protected · System');
}

/* ======================== SAF SONUÇ & SINIR YARDIMCILARI (TEST EDİLEBİLİR) ======================== */

export function evaluateRamOutcome(res, en = false, fmt = String) {
  if (!res || res.ok !== true || res.supported === false) {
    const tone = res?.dryRun || res?.isolated || res?.requiresPrivilege || res?.supported === false ? 'warn' : 'error';
    const message = res?.reason || res?.error || txt(
      en,
      'RAM boşaltma bu ortamda desteklenmiyor veya yetki/izolasyon nedeniyle çalıştırılmadı.',
      'RAM free is unsupported or blocked by privilege/isolation in this environment.'
    );
    return { ok: false, tone, message };
  }
  const freed = Number(res.freedBytes || 0);
  const message = freed > 0
    ? txt(en, `RAM boşaltma tamamlandı · kazanım: ${fmt(freed)}.`, `RAM free completed · gained: ${fmt(freed)}.`)
    : txt(en, 'RAM boşaltma tamamlandı · ek boş bellek kazanımı ölçülmedi (0 B).', 'RAM free completed · no additional free memory measured (0 B).');
  return { ok: true, tone: 'ok', message };
}

export function evaluateStartupBatchOutcome(res, en = false) {
  const disabledCount = Number(res?.disabledCount ?? res?.disabled?.length ?? 0);
  const failedCount = Number(res?.failedCount ?? res?.failed?.length ?? 0);
  const skippedCount = Number(res?.skippedCount ?? res?.skipped?.length ?? 0);

  if (!res || res.ok !== true) {
    return {
      ok: false,
      tone: 'error',
      message: res?.reason || res?.error || txt(en, 'Başlangıç öğeleri devre dışı bırakılamadı.', 'Could not disable startup items.'),
    };
  }
  if (failedCount > 0) {
    return {
      ok: true,
      partial: true,
      tone: 'warn',
      message: res.reason || txt(
        en,
        `${disabledCount} öğe devre dışı bırakıldı, ${failedCount} öğe başarısız oldu${skippedCount ? `, ${skippedCount} atlandı` : ''}.`,
        `${disabledCount} disabled, ${failedCount} failed${skippedCount ? `, ${skippedCount} skipped` : ''}.`
      ),
    };
  }
  if (disabledCount === 0) {
    return {
      ok: true,
      tone: 'warn',
      message: res.reason || txt(
        en,
        `Hiçbir başlangıç öğesi değiştirilmedi (${skippedCount} atlandı).`,
        `No startup items changed (${skippedCount} skipped).`
      ),
    };
  }
  return {
    ok: true,
    tone: 'ok',
    message: txt(
      en,
      `${disabledCount} başlangıç öğesi devre dışı bırakıldı${skippedCount ? ` · ${skippedCount} korunan/atlanan` : ''}.`,
      `${disabledCount} startup items disabled${skippedCount ? ` · ${skippedCount} protected/skipped` : ''}.`
    ),
  };
}

export function evaluateStartupRestoreOutcome(res, en = false) {
  const restoredCount = Number(res?.restoredCount ?? res?.restored?.length ?? 0);
  const failedCount = Number(res?.failedCount ?? res?.failed?.length ?? 0);

  if (!res || res.ok !== true) {
    return {
      ok: false,
      partial: restoredCount > 0 && failedCount > 0,
      tone: restoredCount > 0 ? 'warn' : 'error',
      message: res?.reason || res?.error || txt(en, 'Başlangıç öğeleri geri yüklenemedi.', 'Could not restore startup items.'),
    };
  }
  return {
    ok: true,
    tone: 'ok',
    message: txt(
      en,
      `${restoredCount} başlangıç öğesi önceki durumuna geri yüklendi.`,
      `${restoredCount} startup items restored to previous state.`
    ),
  };
}

export function evaluateCacheResetOutcome(res, en = false, fmt = String) {
  const trashedCount = Number(res?.trashedCount ?? res?.trashed?.length ?? 0);
  const trashedBytes = Number(res?.trashedBytes ?? 0);
  const failedCount = Number(res?.failedCount ?? res?.failed?.length ?? 0);
  const skippedCount = Number(res?.skippedCount ?? res?.skipped?.length ?? 0);

  if (!res || res.ok !== true) {
    const tone = res?.blockedByRenderLock || res?.requiresConfirmation ? 'warn' : 'error';
    return {
      ok: false,
      tone,
      message: res?.reason || res?.error || txt(en, 'Önbellek sıfırlama başarısız oldu (kalıcı silme yapılmadı).', 'Cache reset failed (no permanent deletion occurred).'),
    };
  }
  if (res.dryRun) {
    return {
      ok: true,
      dryRun: true,
      tone: 'warn',
      message: txt(
        en,
        `Simülasyon: ${trashedCount} önbellek (${fmt(trashedBytes)}) Çöp Kutusuna taşınacaktı${skippedCount ? ` · ${skippedCount} korunan/atlanan` : ''}. Hiçbir dosya değiştirilmedi.`,
        `Simulation: ${trashedCount} caches (${fmt(trashedBytes)}) would move to Trash${skippedCount ? ` · ${skippedCount} protected/skipped` : ''}. No files changed.`
      ),
    };
  }
  if (failedCount > 0) {
    return {
      ok: true,
      partial: true,
      tone: 'warn',
      message: res.reason || txt(
        en,
        `${trashedCount} önbellek Çöp Kutusuna taşındı (${fmt(trashedBytes)}), ${failedCount} öğe taşınamadı${skippedCount ? `, ${skippedCount} atlandı` : ''}. Kalıcı silme yapılmadı.`,
        `${trashedCount} caches moved to Trash (${fmt(trashedBytes)}), ${failedCount} failed${skippedCount ? `, ${skippedCount} skipped` : ''}. No permanent deletion.`
      ),
    };
  }
  if (trashedCount === 0) {
    return {
      ok: true,
      tone: 'warn',
      message: txt(
        en,
        `Hiçbir önbellek taşınmadı (${skippedCount} korunan/atlanan).`,
        `No caches moved (${skippedCount} protected/skipped).`
      ),
    };
  }
  return {
    ok: true,
    tone: 'ok',
    message: txt(
      en,
      `${trashedCount} önbellek Çöp Kutusuna taşındı (${fmt(trashedBytes)})${skippedCount ? ` · ${skippedCount} atlandı` : ''}.`,
      `${trashedCount} caches moved to Trash (${fmt(trashedBytes)})${skippedCount ? ` · ${skippedCount} skipped` : ''}.`
    ),
  };
}

export function evaluateTrashRestoreOutcome(res, en = false) {
  if (res?.conflict) {
    return {
      ok: false,
      conflict: true,
      tone: 'warn',
      message: res.error || res.reason || txt(en, 'Hedef konumda aynı adlı dosya zaten var; üzerine yazılmadı.', 'Target already exists; file was not overwritten.'),
    };
  }
  if (!res || res.ok !== true || res.restored !== true) {
    return {
      ok: false,
      tone: 'error',
      message: res?.error || res?.reason || txt(en, 'Öğe Çöp Kutusundan geri alınamadı.', 'Item could not be restored from Trash.'),
    };
  }
  return {
    ok: true,
    tone: 'ok',
    message: txt(en, 'Öğe özgün konumuna geri alındı.', 'Item restored to original location.'),
  };
}

export function buildLocalLimitBanner(kind, state = {}, en = false) {
  const notes = [];
  if (state.isolated) {
    notes.push(txt(en, 'İzole Mac25 deneme kipinde gerçek sistem/dosya değişikliği kapalıdır.', 'Real system/file changes are disabled in isolated Mac25 trial mode.'));
  }
  if (state.dryRun) {
    notes.push(txt(en, 'Simülasyon (Dry-Run) modu aktif; hiçbir sistem veya dosya değişikliği uygulanmaz.', 'Simulation (Dry-Run) mode is active; no real changes are applied.'));
  }
  if (kind === 'ram') {
    if (state.requiresPrivilege) {
      notes.push(txt(en, 'macOS purge komutu yönetici yetkisi gerektirir; yetki yükseltme kapalı olduğundan sistem komutu çalıştırılmaz.', 'macOS purge requires admin privilege; privilege elevation is disabled so the command will not run.'));
    } else if (state.purgeSupported === false) {
      notes.push(txt(en, 'Bu ortamda uygulamaları kapatmadan desteklenen güvenli RAM boşaltma yöntemi yok.', 'No supported safe RAM free method without closing apps is available here.'));
    }
    notes.push(txt(en, 'Açık uygulamalar asla zorla kapatılmaz, sahte kazanım gösterilmez ve otomatik çalışmaz.', 'Running apps are never force-closed, no fake gains are shown, and it never auto-runs.'));
  } else if (kind === 'startup') {
    notes.push(txt(en, 'Sistem, güvenlik, lisans, sürücü ve kurgu bileşenleri otomatik korunur; hiçbir servis silinmez.', 'System, security, license, driver, and editing components are protected; no services are deleted.'));
  } else if (kind === 'caches') {
    notes.push(txt(en, 'Yalnızca Çöp Kutusuna taşınır (hata halinde kalıcı silme yok). Aktif uygulama, render kilidi, proje, medya, proxy, LUT, eklenti, AI model, oturum ve otomatik kayıtlar korunur.', 'Moves to Trash only (no permanent delete on error). Active apps, render lock, projects, media, proxies, LUTs, plugins, AI models, sessions, and auto-saves are protected.'));
  }
  return notes;
}

function renderLimitBannerHtml(notes, en, esc) {
  if (!notes.length) return '';
  return `<div class="rev4-note-box" data-rev4-limits="true" style="margin-bottom:14px;"><strong>${txt(en, 'Yerel Sınırlar & Koruma:', 'Local Limits & Protection:')}</strong> ${notes.map((n) => esc(n)).join(' · ')}</div>`;
}

/* ======================== 1. TÜM ÖNBELLEKLERİ SIFIRLA ======================== */
export async function loadCachesResetView(root, ctx) {
  const { api, en, escapeHtml: esc, formatBytes: fmt, showToast, openConfirmModal, renderLoading, renderLoadError } = ctx;
  renderLoading(root, txt(en, 'Sistem ve uygulama önbellekleri taranıyor…', 'Scanning system and app caches…'));

  try {
    const data = await api('GET /api/rev4/caches/scan');
    const items = data.items || [];
    const skippedItems = data.skipped || [];
    const totalBytes = data.totalBytes ?? items.reduce((s, it) => s + Number(it.bytes || 0), 0);
    const limitNotes = buildLocalLimitBanner('caches', { isolated: data.isolated, dryRun: data.dryRun }, en);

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

      ${renderLimitBannerHtml(limitNotes, en, esc)}

      <div class="rev4-grid-3">
        <div class="rev4-stat-card">
          <div class="rev4-stat-label">${txt(en, 'Sıfırlanabilir Önbellek', 'Resettable Cache')}</div>
          <div class="rev4-stat-val" style="color:var(--accent);">${fmt(totalBytes)}</div>
          <div class="rev4-stat-sub">${items.length} ${txt(en, 'hedef klasör', 'target folders')}</div>
        </div>
        <div class="rev4-stat-card">
          <div class="rev4-stat-label">${txt(en, 'Korunan / Atlanan', 'Protected / Skipped')}</div>
          <div class="rev4-stat-val">${skippedItems.length}</div>
          <div class="rev4-stat-sub">${txt(en, 'Oturum, model, proje ve aktif kurgu korunur', 'Sessions, models, projects & active edits protected')}</div>
        </div>
        <div class="rev4-stat-card">
          <div class="rev4-stat-label">${txt(en, 'Silme Kipi', 'Delete Mode')}</div>
          <div class="rev4-stat-val" style="font-size:17px;">${txt(en, 'Yalnızca Çöp Kutusu', 'Trash Only')}</div>
          <div class="rev4-stat-sub">${txt(en, 'Hata olursa kalıcı silme yok', 'No permanent deletion on error')}</div>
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

      ${skippedItems.length > 0 ? `
        <div class="card">
          <div class="card-title">${txt(en, 'Korunan & Atlanan Öğeler (Dokunulmaz)', 'Protected & Skipped Items (Untouched)')} (${skippedItems.length})</div>
          <div class="item-list">
            ${skippedItems.map((p) => `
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
          protectedCount: `${skippedItems.length} ${txt(en, 'korunan / atlanan', 'protected / skipped')}`,
          note: limitNotes[0] || txt(en, 'Güvenli Kip: Dosyalar kalıcı silinmez, Çöp Kutusuna taşınır.', 'Safe Mode: Files are moved to Trash, not permanently deleted.'),
        },
        items: selected.map((it) => ({ path: it.path, bytes: it.bytes || 0 })),
        confirmLabel: txt(en, 'Çöp Kutusuna Taşı', 'Move to Trash'),
        onConfirm: async () => {
          try {
            const res = await api('POST /api/rev4/caches/reset', {
              paths: selected.map((it) => it.path),
              confirmed: true,
            });
            const outcome = evaluateCacheResetOutcome(res, en, fmt);
            showToast(outcome.message, outcome.tone === 'ok' ? 'ok' : outcome.tone);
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
    const data = await api('GET /api/rev4/trash/history');
    const entries = data.items || [];
    const trashedBytes = Number(data.trashedBytes ?? entries.filter((e) => e.mode === 'trash' && !e.restored).reduce((s, e) => s + Number(e.bytes || 0), 0));
    const restoredBytes = entries.filter((e) => e.restored).reduce((s, e) => s + Number(e.bytes || 0), 0);

    root.innerHTML = `
      <div class="card rev4-header-card">
        <div>
          <h2>${txt(en, 'Çöp Kutusu Geçmişi & Geri Alma', 'Trash History & Restore')}</h2>
          <p class="rev4-sub">${txt(en, 'Çöpe taşınan boyut kalıcı boşalan alan sayılmaz. Yalnızca Çöp Kutusunda doğrulanan öğeler hedef çakışması olmadan geri alınır.', 'Space moved to Trash is not counted as permanently freed. Only verified Trash items can be restored without overwriting.')}</p>
        </div>
        <button class="btn btn-sm" id="r4-trash-refresh">↻ ${txt(en, 'Yenile', 'Refresh')}</button>
      </div>

      <div class="rev4-grid-3">
        <div class="rev4-stat-card">
          <div class="rev4-stat-label">${txt(en, 'Çöpe Taşınan Boyut', 'Moved to Trash Size')}</div>
          <div class="rev4-stat-val" style="color:var(--warn);">${fmt(trashedBytes)}</div>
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
          <div class="rev4-stat-sub">${txt(en, 'Kalıcı işlemlere geri alma sunulmaz', 'Permanent actions are non-restorable')}</div>
        </div>
      </div>

      <div class="card">
        <div class="card-title">${txt(en, 'Taşınan Öğeler', 'Moved Items')}</div>
        <div class="item-list">
          ${entries.length === 0
            ? `<div style="color:var(--muted);text-align:center;padding:24px;">${txt(en, 'Henüz Çöp Kutusu geçmişi kaydı yok.', 'No Trash history entries yet.')}</div>`
            : entries.map((e) => {
                const when = e.time ? new Date(e.time).toLocaleString() : '—';
                const canRestore = Boolean(e.id && !e.restored && e.restorable === true && e.mode === 'trash');
                const badge = e.restored
                  ? `<span class="rev4-badge rev4-badge-ok">${txt(en, 'Geri Alındı', 'Restored')}</span>`
                  : e.mode !== 'trash'
                    ? `<span class="rev4-badge rev4-badge-danger">${txt(en, 'Kalıcı · Geri Alınamaz', 'Permanent · Non-restorable')}</span>`
                    : e.restorable === false
                      ? `<span class="rev4-badge">${txt(en, 'Çöp Kutusunda Yok', 'Not in Trash')}</span>`
                      : `<span class="rev4-badge rev4-badge-warn">${txt(en, 'Çöp Kutusunda', 'In Trash')}</span>`;
                return `
                  <div class="item-row">
                    <div style="min-width:0;flex:1;">
                      <div class="item-name">
                        ${esc(e.originalPath?.split(/[\\/]/).pop() || txt(en, 'Temizlik kaydı', 'Cleanup entry'))}
                        ${badge}
                      </div>
                      <div class="item-path">${esc(e.originalPath || when)} · ${esc(when)}${e.skipReason ? ` · ${esc(e.skipReason)}` : ''}</div>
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
          const outcome = evaluateTrashRestoreOutcome(res, en);
          showToast(outcome.message, outcome.tone === 'ok' ? 'ok' : outcome.tone);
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
    const data = await api('GET /api/rev4/startup/list');
    const items = data.items || [];
    const snapshots = data.snapshots || [];
    const protectedItems = items.filter((it) => it.protected);
    const activeSafe = items.filter((it) => !it.protected && it.enabled);
    const limitNotes = buildLocalLimitBanner('startup', { isolated: data.isolated, dryRun: data.dryRun }, en);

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

      ${renderLimitBannerHtml(limitNotes, en, esc)}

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
                          ${isProt ? `<span class="rev4-badge rev4-badge-protected">${protectedBadgeLabel(en, it.protectionReason)}</span>` : ''}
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
          note: limitNotes[0] || txt(en, 'Geri Yükle butonu ile tek tıkla eski haline dönebilirsiniz.', 'You can revert anytime with the Restore button.'),
        },
        items: checked.map((c) => ({ path: c.path, bytes: 0 })),
        confirmLabel: txt(en, 'Devre Dışı Bırak', 'Disable Selected'),
        onConfirm: async () => {
          try {
            const res = await api('POST /api/rev4/startup/batch-disable', {
              ids: checked.map((c) => c.id),
              confirmed: true,
            });
            const outcome = evaluateStartupBatchOutcome(res, en);
            showToast(outcome.message, outcome.tone === 'ok' ? 'ok' : outcome.tone);
            await loadStartupRev4View(root, ctx);
          } catch (err) {
            showToast(err.message, 'error');
          }
        },
      });
    });

    root.querySelector('#r4-startup-restore')?.addEventListener('click', async () => {
      const snapId = snapshots[0]?.snapshotId || 'latest';
      try {
        const res = await api('POST /api/rev4/startup/restore', { snapshotId: snapId });
        const outcome = evaluateStartupRestoreOutcome(res, en);
        showToast(outcome.message, outcome.tone === 'ok' ? 'ok' : outcome.tone);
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
      const pressure = currentRam?.memoryPressure || 'unknown';
      const usedBytes = currentRam?.usedBytes ?? null;
      const freeBytes = currentRam?.freeBytes ?? null;
      const swapBytes = currentRam?.swapUsedBytes ?? null;
      const ramLimitNotes = buildLocalLimitBanner('ram', {
        isolated: currentRam?.isolated,
        dryRun: currentRam?.dryRun,
        requiresPrivilege: currentRam?.requiresPrivilege,
        purgeSupported: currentRam?.purgeSupported,
      }, en);

      const samples = perfData?.samples || [];
      const lastSample = samples.length ? samples[samples.length - 1] : null;
      const heavyProcs = lastSample?.topProcesses || [];
      const diskRead = samples.reduce((s, x) => s + (typeof x.diskReadBytesPerSec === 'number' ? x.diskReadBytesPerSec : 0), 0);
      const diskWrite = samples.reduce((s, x) => s + (typeof x.diskWriteBytesPerSec === 'number' ? x.diskWriteBytesPerSec : 0), 0);
      const hasDiskSample = samples.some((x) => typeof x.diskReadBytesPerSec === 'number' || typeof x.diskWriteBytesPerSec === 'number');

      root.innerHTML = `
        <div class="card rev4-header-card">
          <div>
            <h2>${txt(en, 'Tek Tık RAM Boşaltma', 'One-Click RAM Free')}</h2>
            <p class="rev4-sub">${txt(en, 'Bellek baskısı ve takas öncesi/sonrası raporlanır. Yetki veya destek yoksa açıkça belirtilir.', 'Reports before/after memory pressure and swap. Clearly states if privilege or support is missing.')}</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn btn-sm" id="r4-ram-refresh">↻ ${txt(en, 'Durumu Yenile', 'Refresh')}</button>
            <button class="btn btn-primary" id="r4-ram-free">${txt(en, 'RAM’i Boşalt', 'Free RAM')}</button>
          </div>
        </div>

        ${renderLimitBannerHtml(ramLimitNotes, en, esc)}

        <div class="rev4-grid-3">
          <div class="rev4-stat-card">
            <div class="rev4-stat-label">${txt(en, 'Bellek Baskısı', 'Memory Pressure')}</div>
            <div class="rev4-stat-val"><span class="rev4-badge ${pressureTone(pressure)}" style="font-size:14px;padding:5px 12px;">${esc(String(pressure).toUpperCase())}</span></div>
            <div class="rev4-stat-sub">${txt(en, 'Anlık çekirdek ölçümü', 'Live kernel measurement')}</div>
          </div>
          <div class="rev4-stat-card">
            <div class="rev4-stat-label">${txt(en, 'Kullanılan / Boş RAM', 'Used / Free RAM')}</div>
            <div class="rev4-stat-val">${usedBytes != null ? fmt(usedBytes) : '—'}</div>
            <div class="rev4-stat-sub">${txt(en, 'Boş:', 'Free:')} ${freeBytes != null ? fmt(freeBytes) : '—'}</div>
          </div>
          <div class="rev4-stat-card">
            <div class="rev4-stat-label">${txt(en, 'Takas (Swap) Kullanımı', 'Swap Usage')}</div>
            <div class="rev4-stat-val" style="color:${swapBytes != null && swapBytes > 2 * 1024 * 1024 * 1024 ? 'var(--warn)' : 'var(--text)'};">${swapBytes != null ? fmt(swapBytes) : '—'}</div>
            <div class="rev4-stat-sub">${currentRam?.requiresPrivilege ? txt(en, 'purge yönetici yetkisi gerektirir (kapalı)', 'purge requires admin privilege (disabled)') : txt(en, 'Yerel takas göstergesi', 'Local swap indicator')}</div>
          </div>
        </div>

        ${lastRamResult ? `
          <div class="card" style="margin-bottom:16px;">
            <div class="card-title">
              ${txt(en, 'Öncesi / Sonrası Karşılaştırması', 'Before / After Comparison')}
              <span class="rev4-badge ${lastRamResult.ok ? 'rev4-badge-ok' : 'rev4-badge-warn'}" style="margin-left:8px;">
                ${lastRamResult.ok ? txt(en, 'Uygulandı', 'Applied') : txt(en, 'Uygulanmadı', 'Not Applied')}
              </span>
            </div>
            <div class="rev4-compare-row">
              <div class="rev4-compare-box">
                <div class="rev4-stat-label">${txt(en, 'Öncesi', 'Before')}</div>
                <div><strong>${lastRamResult.before?.freeBytes != null ? fmt(lastRamResult.before.freeBytes) : '—'}</strong> ${txt(en, 'boş', 'free')} · Swap: ${lastRamResult.before?.swapUsedBytes != null ? fmt(lastRamResult.before.swapUsedBytes) : '—'}</div>
                <div class="rev4-stat-sub">${txt(en, 'Baskı:', 'Pressure:')} ${esc(lastRamResult.before?.memoryPressure || '—')}</div>
              </div>
              <div style="font-size:18px;color:var(--accent);text-align:center;">→</div>
              <div class="rev4-compare-box">
                <div class="rev4-stat-label">${txt(en, 'Sonrası', 'After')}</div>
                <div><strong>${lastRamResult.after?.freeBytes != null ? fmt(lastRamResult.after.freeBytes) : '—'}</strong> ${txt(en, 'boş', 'free')} · Swap: ${lastRamResult.after?.swapUsedBytes != null ? fmt(lastRamResult.after.swapUsedBytes) : '—'}</div>
                <div class="rev4-stat-sub">${txt(en, 'Baskı:', 'Pressure:')} ${esc(lastRamResult.after?.memoryPressure || '—')}</div>
              </div>
            </div>
            ${(lastRamResult.reason || lastRamResult.error) ? `<p class="rev4-sub" style="margin-top:10px;color:var(--warn);">${esc(lastRamResult.reason || lastRamResult.error)}</p>` : ''}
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

          ${perfData && perfData.available !== false && (samples.length > 0 || perfData.summary) ? `
            <div class="rev4-grid-3" style="margin-top:10px;">
              <div class="rev4-stat-card">
                <div class="rev4-stat-label">${txt(en, 'Ort. / Tepe CPU', 'Avg / Peak CPU')}</div>
                <div class="rev4-stat-val">${perfData.summary?.avgCpuPercent != null ? `${Number(perfData.summary.avgCpuPercent).toFixed(1)}%` : '—'}</div>
                <div class="rev4-stat-sub">${txt(en, 'Tepe:', 'Peak:')} ${perfData.summary?.maxCpuPercent != null ? `${Number(perfData.summary.maxCpuPercent).toFixed(1)}%` : '—'}</div>
              </div>
              <div class="rev4-stat-card">
                <div class="rev4-stat-label">${txt(en, 'Disk Trafiği (Oku / Yaz)', 'Disk I/O (Read / Write)')}</div>
                <div class="rev4-stat-val" style="font-size:17px;">${hasDiskSample ? `${fmt(diskRead)} / ${fmt(diskWrite)}` : txt(en, 'Ölçülemedi', 'Unavailable')}</div>
                <div class="rev4-stat-sub">${txt(en, 'Kayıt süresi:', 'Duration:')} ${perfData.durationSec || 60}s (${perfData.sampleCount || samples.length} ${txt(en, 'örnek', 'samples')})</div>
              </div>
              <div class="rev4-stat-card">
                <div class="rev4-stat-label">${txt(en, 'GPU / Tepe Takas', 'GPU / Peak Swap')}</div>
                <div class="rev4-stat-val" style="font-size:17px;">${perfData.summary?.gpuAvailable ? txt(en, 'GPU Okundu', 'GPU Measured') : esc(perfData.summary?.gpuNote || txt(en, 'Ölçülemeyen sensör', 'Sensor unavailable'))}</div>
                <div class="rev4-stat-sub">Swap: ${perfData.summary?.maxSwapUsedBytes != null ? fmt(perfData.summary.maxSwapUsedBytes) : (swapBytes != null ? fmt(swapBytes) : '—')}</div>
              </div>
            </div>

            ${samples.length > 0 ? `
              <div class="rev4-timeline" title="${txt(en, 'CPU zaman çizelgesi', 'CPU timeline')}">
                ${samples.slice(-60).map((s) => `<div class="rev4-timeline-bar" style="height:${Math.max(8, Math.min(100, Number(s.cpuPercent || 0)))}%"></div>`).join('')}
              </div>
            ` : ''}

            ${heavyProcs.length > 0 ? `
              <div style="margin-top:14px;">
                <div class="card-title">${txt(en, 'Yoğun İşlemler', 'Heavy Processes')}</div>
                <div class="item-list">
                  ${heavyProcs.slice(0, 8).map((p) => `
                    <div class="item-row">
                      <span class="item-name">${esc(p.name || p.command || 'Process')}</span>
                      <span class="item-size">${p.cpuPercent != null ? `${Number(p.cpuPercent).toFixed(1)}% CPU` : '—'}${p.memBytes ? ` · ${fmt(p.memBytes)}` : ''}</span>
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
          description: txt(en, 'Yalnızca desteklenen güvenli sistem önbelleği serbest bırakılır. Açık uygulamalar kapatılmaz.', 'Only supported safe system cache is released. Running apps are not closed.'),
          summary: {
            scope: txt(en, 'Sistem Bellek Önbelleği', 'System Memory Cache'),
            count: txt(en, '1 bellek isteği', '1 memory request'),
            size: `${txt(en, 'Mevcut Boş:', 'Current Free:')} ${freeBytes != null ? fmt(freeBytes) : '—'}`,
            protectedCount: txt(en, 'Aktif uygulamalar korunur', 'Active apps protected'),
            note: ramLimitNotes[0] || txt(en, 'Gerçek öncesi/sonrası bellek baskısı ve swap değeri raporlanır.', 'Real before/after memory pressure and swap values are reported.'),
          },
          items: [{ path: txt(en, 'macOS Bellek Baskısı & Önbellek Havuzu', 'macOS Memory Pressure & Cache Pool'), bytes: usedBytes || 0 }],
          confirmLabel: txt(en, 'RAM’i Boşalt', 'Free RAM'),
          onConfirm: async () => {
            try {
              const res = await api('POST /api/rev4/ram/free', { confirmed: true });
              lastRamResult = res;
              if (res.after) currentRam = { ...currentRam, ...res.after };
              const outcome = evaluateRamOutcome(res, en, fmt);
              showToast(outcome.message, outcome.tone === 'ok' ? 'ok' : outcome.tone);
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
      api('GET /api/rev4/kurgu/render-lock').catch(() => ({ locked: false, activeEditors: [] })),
      api('GET /api/rev4/kurgu/adobe-age').catch(() => ({ items: [], skipped: [] })),
    ]);

    const activeEditors = renderLock?.activeEditors || [];
    const locked = Boolean(renderLock?.locked || activeEditors.length > 0);
    const adobeItems = adobeAge?.items || [];
    const adobeSkipped = adobeAge?.skipped || [];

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
          ${esc(activeEditors.join(', ') || txt(en, 'Kurgu uygulaması açık', 'Editing app running'))}.
          ${txt(en, 'Veri güvenliği için önbellek silme işlemleri bu süreçler kapanana kadar kilitlidir.', 'Cache deletion is locked until these processes close.')}
        </div>
      ` : ''}

      <div class="card" style="margin-bottom:16px;">
        <div class="card-title">${txt(en, 'Kaynak / Cache / Çıktı Disk Eşlemesi', 'Source / Cache / Output Disk Mapping')}</div>
        <p class="rev4-sub">${txt(en, 'Üç yolun fiziksel aygıt kimliklerini ve boş alanlarını karşılaştırır; yazma hızı ölçülmediyse hız tahmini uydurmaz.', 'Compares physical device IDs and free space for all three paths; never fabricates write speed estimates.')}</p>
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
        <p class="rev4-sub" style="margin-bottom:12px;">${esc(adobeAge?.premiereGuidance || txt(en, 'Proje dosyaları (.prproj, .aep, .drp), proxy, LUT ve otomatik kayıtlar korunur.', 'Project files (.prproj, .aep, .drp), proxies, LUTs, and auto-saves are protected.'))}</p>
        <div class="item-list">
          ${adobeItems.length === 0
            ? `<div style="color:var(--muted);text-align:center;padding:18px;">${txt(en, 'Adobe önbellek klasörü tespit edilmedi.', 'No Adobe cache folders detected.')}</div>`
            : adobeItems.map((it) => `
              <div class="item-row">
                <div style="min-width:0;flex:1;">
                  <div class="item-name">
                    ${esc(it.name || it.path)}
                    <span class="rev4-badge">${it.ageDays ?? 0} ${txt(en, 'gün', 'days')}</span>
                    <span class="rev4-badge rev4-badge-warn">${txt(en, 'Proje Bağı Belirsiz', 'Project Link Uncertain')}</span>
                  </div>
                  <div class="item-path">${esc(it.path || '')}</div>
                </div>
                <span class="item-size">${fmt(it.bytes || 0)}</span>
              </div>
            `).join('')}
        </div>
        ${adobeSkipped.length > 0 ? `<div class="rev4-note-box" style="margin-top:12px;margin-bottom:0;">${adobeSkipped.length} ${txt(en, 'korunan öğe (proje/proxy/LUT/otomatik kayıt) dışarıda bırakıldı.', 'protected items (project/proxy/LUT/auto-save) excluded.')}</div>` : ''}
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
        const recommendations = res.recommendations || [];
        const roleEntries = [
          { label: txt(en, 'Kaynak', 'Source'), info: res.roles?.source },
          { label: txt(en, 'Önbellek', 'Cache'), info: res.roles?.cache },
          { label: txt(en, 'Çıktı', 'Output'), info: res.roles?.output },
        ].filter((r) => r.info);
        out.innerHTML = `
          ${res.sameDeviceAsSource || recommendations.length > 0 ? `
            <div class="ssd-warning-banner" style="margin-bottom:12px;">
              <strong>⚠ ${txt(en, 'Disk Yerleşimi Önerisi:', 'Disk Layout Advisory:')}</strong>
              ${recommendations.map((c) => esc(c)).join(' · ') || txt(en, 'Kaynak ve önbellek aynı fiziksel diskte.', 'Source and cache share the same physical disk.')}
            </div>
          ` : `<div class="rev4-note-box" style="border-color:var(--accent);color:var(--accent);">${txt(en, '✓ Kaynak ve önbellek farklı fiziksel disklerde.', '✓ Source and cache are on separate physical disks.')}</div>`}
          <div class="rev4-grid-3">
            ${roleEntries.map(({ label, info }) => `
              <div class="rev4-stat-card">
                <div class="rev4-stat-label">${esc(label)}</div>
                <div class="rev4-stat-val" style="font-size:17px;">${info.dev != null ? `Disk #${esc(String(info.dev))}` : (info.exists ? '—' : txt(en, 'Yol yok', 'Missing'))}</div>
                <div class="rev4-stat-sub">${txt(en, 'Boş:', 'Free:')} ${info.freeBytes != null ? fmt(info.freeBytes) : '—'}${info.sameDeviceAsSource ? ` · ${txt(en, 'Kaynak ile aynı disk', 'Same disk as source')}` : ''}</div>
              </div>
            `).join('')}
          </div>
          ${res.note ? `<p class="rev4-sub" style="margin-top:8px;">${esc(res.note)}</p>` : ''}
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
    const aiData = await api('GET /api/rev4/kurgu/ai-caches').catch(() => ({ rows: [], inaccessible: [], note: '' }));
    const aiItems = (aiData.rows || []).flat().filter(Boolean);
    const aiInaccessible = aiData.inaccessible || [];
    const aiTotal = aiItems.reduce((s, it) => s + Number(it.bytes || 0), 0);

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
            <p class="rev4-sub">${esc(aiData.note || txt(en, 'Yalnızca yerel önbellek boyutları ölçülür. Silme işlemi güvenlik gereği kapalıdır.', 'Measures local cache sizes only. Deletion is disabled by design.'))}</p>
          </div>
          <span class="rev4-badge rev4-badge-protected">${txt(en, 'Yalnızca Ölçüm · Silme Kapalı', 'Read-Only · Deletion Disabled')} · ${fmt(aiTotal)}</span>
        </div>
        <div class="item-list">
          ${aiItems.length === 0
            ? `<div style="color:var(--muted);text-align:center;padding:18px;">${txt(en, 'Ölçülebilen yerel AI önbelleği bulunamadı.', 'No readable local AI caches found.')}</div>`
            : aiItems.map((it) => `
              <div class="item-row">
                <div style="min-width:0;flex:1;">
                  <div class="item-name">${esc(it.name || it.path)}</div>
                </div>
                <span class="item-size">${fmt(it.bytes || 0)}</span>
              </div>
            `).join('')}
        </div>
        ${aiInaccessible.length > 0 ? `<div class="rev4-note-box" style="margin-top:12px;margin-bottom:0;">${aiInaccessible.length} ${txt(en, 'AI önbellek klasörüne erişim izni yok (sıfır olarak sayılmadı).', 'AI cache folders inaccessible (not counted as zero).')}</div>` : ''}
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
        const folders = res.folders || [];
        const dupes = res.duplicateGroups || [];
        const inaccessible = res.inaccessibleDirs || [];
        const duplicateBytes = dupes.reduce((s, d) => s + Number(d.wastedBytes || 0), 0);
        out.innerHTML = `
          <div class="rev4-grid-3">
            <div class="rev4-stat-card">
              <div class="rev4-stat-label">${txt(en, 'Toplam Proje Alanı', 'Total Project Size')}</div>
              <div class="rev4-stat-val">${fmt(res.totalBytes || 0)}</div>
              <div class="rev4-stat-sub">${res.fileCount || 0} ${txt(en, 'dosya', 'files')}${inaccessible.length ? ` · ${inaccessible.length} ${txt(en, 'erişilemeyen klasör', 'inaccessible dirs')}` : ''}</div>
            </div>
            <div class="rev4-stat-card">
              <div class="rev4-stat-label">${txt(en, 'Doğrulanan Kopya Grubu', 'Verified Duplicate Groups')}</div>
              <div class="rev4-stat-val" style="color:var(--warn);">${dupes.length}</div>
              <div class="rev4-stat-sub">${txt(en, 'Tam SHA-256 doğrulamalı', 'Full SHA-256 verified')}</div>
            </div>
            <div class="rev4-stat-card">
              <div class="rev4-stat-label">${txt(en, 'Tekrarlanan Kopya Alanı', 'Duplicate Space')}</div>
              <div class="rev4-stat-val">${fmt(duplicateBytes)}</div>
              <div class="rev4-stat-sub">${txt(en, 'Yalnızca inceleme — otomatik birleştirme yok', 'Review only — no auto-merge')}</div>
            </div>
          </div>
          ${inaccessible.length > 0 ? `<div class="rev4-note-box" style="margin-bottom:12px;">⚠ ${inaccessible.length} ${txt(en, 'klasöre erişim izni olmadığı için toplam kısmi olabilir:', 'folders inaccessible (total may be partial):')} ${inaccessible.map((d) => esc(d.path)).join(', ')}</div>` : ''}
          ${folders.length > 0 ? `
            <div class="item-list" style="margin-bottom:12px;">
              ${folders.slice(0, 20).map((f) => `
                <div class="item-row">
                  <span class="item-name">${esc(f.name || f.path)}</span>
                  <span class="item-size">${fmt(f.bytes || 0)}</span>
                </div>
              `).join('')}
            </div>
          ` : ''}
          ${dupes.length > 0 ? `
            <div class="item-list">
              ${dupes.slice(0, 20).map((d) => `
                <div class="item-row" style="flex-direction:column;align-items:stretch;gap:6px;">
                  <div style="display:flex;justify-content:space-between;align-items:center;">
                    <strong>${esc(d.sha256?.slice(0, 12) || 'Duplicate')}</strong>
                    <span class="rev4-badge rev4-badge-ok">SHA-256 · ${fmt(d.bytes || 0)}</span>
                  </div>
                  ${(d.files || []).map((p) => `<div class="item-path">${esc(typeof p === 'string' ? p : p.path)}</div>`).join('')}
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
    const plugins = data.plugins || [];

    root.innerHTML = `
      <div class="card rev4-header-card">
        <div>
          <h2>${txt(en, 'Eklenti Sürüm & Konum Karşılaştırması', 'Plugin Version & Location Comparison')}</h2>
          <p class="rev4-sub">${txt(en, 'Kurulu Adobe, VST3, AU ve video eklentilerinin anlık görüntüsünü alın, güncelleme sonrası farkları görün. Otomatik devre dışı bırakma yapılmaz.', 'Take a snapshot of Adobe, VST3, AU, and video plugins to compare changes after updates. Auto-disable is off.')}</p>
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
                    ${p.vendor ? `<span class="rev4-badge rev4-badge-protected">${esc(p.vendor)}</span>` : ''}
                    ${p.location ? `<span class="rev4-badge">${esc(p.location)}</span>` : ''}
                  </div>
                  <div class="item-path">${esc(p.path || '')}</div>
                </div>
              </div>
            `).join('')}
        </div>
      </div>
    `;

    root.querySelector('#r4-plug-snap')?.addEventListener('click', async () => {
      try {
        const res = await api('POST /api/rev4/kurgu/plugins/snapshot', {});
        if (!res?.ok) {
          showToast(res?.error || res?.reason || txt(en, 'Eklenti anlık görüntüsü kaydedilemedi.', 'Failed to save plugin snapshot.'), 'error');
          return;
        }
        showToast(txt(en, `Eklenti anlık görüntüsü kaydedildi (${res.count || 0} eklenti).`, `Plugin snapshot saved (${res.count || 0} plugins).`));
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    root.querySelector('#r4-plug-cmp')?.addEventListener('click', async () => {
      const diffEl = root.querySelector('#r4-plug-diff');
      try {
        const res = await api('POST /api/rev4/kurgu/plugins/compare', {});
        if (!res?.ok) {
          const msg = res?.error || res?.reason || txt(en, 'Karşılaştırma için en az iki eklenti anlık görüntüsü gerekli.', 'At least two plugin snapshots are required to compare.');
          showToast(msg, 'warn');
          diffEl.innerHTML = `<div class="rev4-note-box" style="margin-bottom:16px;">${esc(msg)}</div>`;
          return;
        }
        const added = res.added || [];
        const removed = res.removed || [];
        const changed = res.changed || [];
        const totalDiff = added.length + removed.length + changed.length;
        diffEl.innerHTML = `
          <div class="card" style="margin-bottom:16px;">
            <div class="card-title">${txt(en, 'Karşılaştırma Sonucu', 'Comparison Result')}</div>
            ${totalDiff === 0
              ? `<div style="color:var(--accent);font-weight:600;">✓ ${txt(en, 'Son iki anlık görüntü arasında eklenti sürüm veya konum değişikliği yok.', 'No plugin version or location changes between snapshots.')}</div>`
              : `
                <div class="rev4-grid-3">
                  <div class="rev4-stat-card"><div class="rev4-stat-label">${txt(en, 'Eklenen', 'Added')}</div><div class="rev4-stat-val" style="color:var(--accent);">${added.length}</div></div>
                  <div class="rev4-stat-card"><div class="rev4-stat-label">${txt(en, 'Sürüm / Konum Değişen', 'Changed')}</div><div class="rev4-stat-val" style="color:var(--warn);">${changed.length}</div></div>
                  <div class="rev4-stat-card"><div class="rev4-stat-label">${txt(en, 'Kaldırılan', 'Removed')}</div><div class="rev4-stat-val" style="color:var(--danger);">${removed.length}</div></div>
                </div>
                <div class="item-list">
                  ${[...added.map((x) => ({ name: x.name, detail: `${x.version || '—'} · ${x.location || x.path || ''}`, _tag: txt(en, 'Eklendi', 'Added'), _cls: 'rev4-badge-ok' })),
                     ...changed.map((x) => ({ name: x.name, detail: `${x.before?.version || '—'} → ${x.after?.version || '—'} · ${x.after?.location || x.after?.path || ''}`, _tag: txt(en, 'Değişti', 'Changed'), _cls: 'rev4-badge-warn' })),
                     ...removed.map((x) => ({ name: x.name, detail: `${x.version || '—'} · ${x.location || x.path || ''}`, _tag: txt(en, 'Kaldırıldı', 'Removed'), _cls: 'rev4-badge-danger' }))]
                    .map((x) => `
                      <div class="item-row">
                        <div>
                          <div class="item-name">${esc(x.name || '')} <span class="rev4-badge ${x._cls}">${x._tag}</span></div>
                          <div class="item-path">${esc(x.detail || '')}</div>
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
