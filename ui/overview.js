const shapes = [
  'M4 5a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5z M13 5a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1V5z M4 14a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-5z M13 12a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1v-7z',
  'M10 3Q10 12 2 12Q10 12 10 21Q10 12 18 12Q10 12 10 3Z M19 2v6m-3-3h6',
  'M3 7a2 2 0 0 1 2-2h4.5l2 2H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z M3 10h18',
  'M4 5a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5z M13 5a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1V5z M4 14a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-5z M13.5 17h6m-3-3v6',
  'M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5z M7 3v18m10-18v18M3 9h4m10 0h4M3 15h4m10 0h4M10.5 9.5l4 2.5-4 2.5z'
];

export function icon(i) {
  return '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path d="' + (shapes[i] || shapes[0]) + '"/></svg>';
}

function magnifierSvg() {
  return '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.35-4.35"/></svg>';
}

export function overview(stats, scan, en, fmt) {
  const t = (tr, eng) => (en ? eng : tr);
  const ok = stats?.diskTotal > 0;
  const pct = ok ? Math.min(100, Math.max(0, stats.diskPercent)) : 0;
  const used = t('Kullanılan', 'Used');
  const free = t('Boş alan', 'Free');
  const total = t('Toplam', 'Total');
  const size = (n) => (ok ? fmt(n) : '—');
  const rows = scan
    ? [
        ['junk', 1, t('Sistem önbelleği', 'System cache'), scan.pillars?.junk || { totalBytes: 0 }],
        ['creative', 4, t('Adobe ve video', 'Adobe and video'), scan.pillars?.creative || { totalBytes: 0 }],
        ['clutter', 2, t('İndirilenler ve arşivler', 'Downloads and archives'), scan.pillars?.clutter || { totalBytes: 0 }],
      ]
    : [];

  return `<div class="disk-page ${scan ? 'scanned' : ''}">
  <section class="disk-summary">
    <button type="button" class="disk-ring disk-ring-btn" data-open-spacelens="true" title="${t('Alan Merceğinde dosya ve klasörleri aç', 'Open files & folders in Space Lens')}" aria-label="${t('Başlangıç diski kullanımı — Alan Merceğini aç', 'Startup disk usage — Open Space Lens')}">
      <svg viewBox="0 0 200 200" aria-hidden="true">
        <defs>
          <linearGradient id="oerRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#c084fc"/>
            <stop offset="55%" stop-color="#818cf8"/>
            <stop offset="100%" stop-color="#2dd4bf"/>
          </linearGradient>
        </defs>
        <circle cx="100" cy="100" r="88"/>
        <circle class="arc" cx="100" cy="100" r="88" pathLength="100" stroke-dasharray="${pct} 100" transform="rotate(-90 100 100)"/>
      </svg>
      <div><b>${ok ? pct + '%' : '—'}</b><span>${t('dolu', 'used')}</span></div>
    </button>
    <div class="volume">
      <h1>${t('Başlangıç diski', 'Startup disk')}</h1>
      <dl>
        <div class="disk-metric-clickable" role="button" tabindex="0" data-open-spacelens="true" title="${t('Kullanılan alanı Alan Merceğinde incele', 'Inspect used space in Space Lens')}">
          <dt>${used}</dt><dd>${size(stats?.diskUsed)} <span class="disk-metric-arrow" aria-hidden="true">›</span></dd>
        </div>
        <div><dt>${free}</dt><dd>${size(stats?.diskFree)}</dd></div>
        <div><dt>${total}</dt><dd>${size(stats?.diskTotal)}</dd></div>
      </dl>
    </div>
  </section>
  ${
    scan
      ? `<section class="scan-list">
    <div class="scan-title">
      <h2>${t('Tarama sonuçları', 'Scan results')}</h2>
      <button class="btn btn-sm scan-again-btn" data-scan>${magnifierSvg()}<span>${t('Yeniden tara', 'Scan again')}</span></button>
    </div>
    <div class="scan-cards">
      ${rows
        .map(
          ([id, i, label, metric]) =>
            '<button class="scan-row" data-goto="' +
            id +
            '"><span class="scan-row-icon scan-row-icon-' + i + '">' +
            icon(i) +
            '</span><span class="scan-row-label">' +
            label +
            '</span><b>' +
            fmt(metric.totalBytes) +
            '</b><span class="scan-row-chevron" aria-hidden="true">›</span></button>'
        )
        .join('')}
    </div>
    <p>${t('Boyutlar taranan dosyaları gösterir. İncelemek için bir kategori seç.', 'Sizes include all scanned files. Choose a category to review.')}</p>
  </section>`
      : `<div class="scan-action">
    <button class="btn scan-hero-btn" data-scan>
      <span class="scan-hero-icon">${magnifierSvg()}</span>
      <span class="scan-hero-label">${t('Mac’i Tara', 'Scan Mac')}</span>
    </button>
    <p>${t('Tarama sırasında hiçbir dosya silinmez.', 'Scanning does not delete files.')}</p>
  </div>`
  }
</div>`;
}
