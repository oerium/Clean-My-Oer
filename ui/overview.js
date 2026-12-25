const shapes = [
 'M3 4h7v7H3z M14 4h7v4h-7z M3 15h7v5H3z M14 12h7v8h-7z',
 'M10 3Q10 12 2 12Q10 12 10 21Q10 12 18 12Q10 12 10 3Z M19 2v6m-3-3h6',
 'M2 6q0-2 2-2h5l3 3h8q2 0 2 2v9q0 2-2 2H4q-2 0-2-2Z M3 10h18',
 'M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 17h6m-3-3v6',
 'M3 4h18v16H3z M7 4v16m10-16v16M3 9h4m10 0h4M3 15h4m10 0h4M11 10l3 2-3 2z'
];
export function icon(i) {
 return '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round" stroke-linecap="round"><path d="'+shapes[i]+'"/></svg>';
}
export function overview(stats,scan,en,fmt) {
 const t=(tr,eng)=>en?eng:tr;
 const ok=stats?.diskTotal>0;
 const pct=ok?Math.min(100,Math.max(0,stats.diskPercent)):0;
 const used=t('Kullanılan','Used'),free=t('Boş alan','Free'), total=t('Toplam','Total');
 const size=n=>ok?fmt(n):'—';
 const rows=scan?[
  ['junk',1,t('Sistem önbelleği','System cache'),scan.pillars.junk],
  ['creative',4,t('Adobe ve video','Adobe and video'),scan.pillars.creative],
  ['clutter',2,t('İndirilenler ve arşivler','Downloads and archives'),scan.pillars.clutter]
 ]:[];
 return `<div class="disk-page ${scan?'scanned':''}">
 <section class="disk-summary">
 <div class="disk-ring">
 <svg viewBox="0 0 200 200" aria-hidden="true"><circle cx="100" cy="100" r="89"/><circle class="arc" cx="100" cy="100" r="89" pathLength="100" stroke-dasharray="${pct} 100" transform="rotate(-90 100 100)"/></svg>
 <div><b>${ok?pct+'%':'—'}</b><span>${t('dolu','used')}</span></div>
 </div>
 <div class="volume"><h1>${t('Başlangıç diski','Startup disk')}</h1>
 <dl>${[[used,stats?.diskUsed],[free,stats?.diskFree],[total,stats?.diskTotal]].map(([label,value])=>'<div><dt>'+label+'</dt><dd>'+size(value)+'</dd></div>').join('')}</dl>
 </div></section>
 ${scan?`<section class="scan-list"><div class="scan-title"><h2>${t('Tarama sonuçları','Scan results')}</h2><button class="btn btn-sm" data-scan>${t('Yeniden tara','Scan again')}</button></div>
 ${rows.map(([id,i,label,metric])=>'<button class="scan-row" data-goto="'+id+'">'+icon(i)+'<span>'+label+'</span><b>'+fmt(metric.totalBytes)+'</b><span aria-hidden="true">›</span></button>').join('')}
 <p>${t('Boyutlar taranan dosyaları gösterir. İşlem için bir kategori seç.','Sizes include all scanned files. Choose a category to review.')}</p></section>`:
 `<div class="scan-action"><button class="btn btn-primary" data-scan>${t('Mac’i Tara','Scan Mac')}</button><p>${t('Tarama sırasında hiçbir dosya silinmez.','Scanning does not delete files.')}</p></div>`}
 </div>`;
}
