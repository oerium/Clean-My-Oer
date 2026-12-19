export async function studio(root, {api, nativeBridge, escapeHtml:esc, showToast, formatBytes:fmt, openConfirmModal}, historyOnly) {
  if (historyOnly) {
    const h=await api('GET /api/cleanup-history');
    root.innerHTML=`<div class="card"><h2>Temizlik geçmişi</h2>
      <div class="metric-big">${fmt(h.bytes)}</div>
      <p>${h.runs} işlem · ${h.items} öğe</p>
      <p class="item-path">Bu sürümden itibaren son 100 işlem. Çöp Kutusu boşaltılana kadar taşınan dosyalar diskte yer kaplar. Simülasyonlar sayılmaz.</p></div>
      <div class="card">${h.recent.map(r=>`<div class="item-row"><div>
        <div class="item-name">${new Date(r.time).toLocaleString()} · ${r.mode==='trash'?'Çöp Kutusu':'Kalıcı'}</div>
        <div class="item-path">${r.items} öğe · ${r.skipped} atlandı</div></div>
        <span class="item-size">${fmt(r.bytes)}</span></div>`).join('')||'İlk temizlikten sonra burada görünecek.'}</div>`;
    return;
  }
  root.innerHTML=`<div class="card"><h2>Proje temizliği ve arşiv</h2>
    <p>Kurgu önbelleklerini inceleyin ve uzun süredir değişmeyen dosyaları ayrı diske kopyalayın.</p>
    <div class="studio-tools"><input aria-label="Kaynak klasör" placeholder="Proje veya medya klasörü">
    <button class="btn" data-pick>Klasör seç</button>
    <select aria-label="En az kaç gündür değişmedi">${[30,90,180,365].map(d=>`<option ${d===90?'selected':''} value="${d}">${d} gün</option>`).join('')}</select>
    <button class="btn btn-primary" data-scan>Tara</button></div>
    <p class="item-path" role="status"></p></div><div data-results></div>`;
  const q=s=>root.querySelector(s);
  const out=q('[data-results]'), status=q('[role=status]');
  const choose=async()=>nativeBridge()?.pickDirectory ? await nativeBridge().pickDirectory() : window.prompt('Klasörün tam yolu');
  q('[data-pick]').onclick=async()=>{ const dir=await choose(); if(dir) q('input').value=dir; };
  q('[data-scan]').onclick=async()=>{
    out.replaceChildren();
    status.textContent='Dosyalar inceleniyor…';
    q('[data-scan]').disabled=true;
    try {
      const data=await api('POST /api/studio/scan',{dir:q('input').value.trim(),days:+q('select').value});
      status.textContent=data.root+' · '+data.files.length+' aday · '+data.skipped+' atlandı'+(data.limited?' · Tarama sınırına ulaşıldı. Alt klasör seçin.':'');
      for (const cache of [true,false]) {
        const list=data.files.map((f,i)=>({...f,i})).filter(f=>f.cache===cache);
        const box=document.createElement('section');
        box.className='card';
        out.append(box);
        box.innerHTML=`<div class="card-title">${cache?'Proje önbellekleri':'Unutulmuş dosyalar'} · ${list.length} · ${fmt(list.reduce((sum,f)=>sum+f.bytes,0))}</div>
          <p class="item-path">${cache?'En az 7 günlük tanınan önbellekler. Önce kurgu uygulamasını kapatın.':'Son değişiklik tarihi esas alınır. Yalnızca seçilen dosyalar kopyalanır. Bağlı medya otomatik eklenmez.'}</p>
          <div class="studio-list"></div><div class="studio-tools"><button class="btn" data-more>Daha fazla</button>
          <button class="btn btn-primary" disabled data-run>${cache?'Çöp Kutusuna taşı':'Arşiv kopyası oluştur'}</button><span data-size></span></div>`;
        const chosen=new Set(), run=box.querySelector('[data-run]'), more=box.querySelector('[data-more]');
        let index=0;
        function renderMore() {
          for(const f of list.slice(index,index+50)) {
            const row=document.createElement('label');
            row.className='item-row';
            row.innerHTML=`<input type="checkbox"><div style="min-width:0;flex:1"><div class="item-name">${esc(f.path.split(/[\\\\/]/).pop())} · ${f.age} gün</div><div class="item-path" title="${esc(f.path)}">${esc(f.path)}</div></div><span class="item-size">${fmt(f.bytes)}</span>`;
            row.querySelector('input').onchange=e=>{
              if(e.target.checked) chosen.add(f); else chosen.delete(f);
              run.disabled=!chosen.size;
              box.querySelector('[data-size]').textContent=chosen.size+' öğe · '+fmt([...chosen].reduce((n,x)=>n+x.bytes,0));
            };
            box.querySelector('.studio-list').append(row);
          }
          index+=50;
          more.hidden=index>=list.length;
        }
        renderMore();
        more.onclick=renderMore;
        run.onclick=async()=>{
          const selected=[...chosen];
          const destination=cache?undefined:await choose();
          if(!cache&&!destination) return;
          openConfirmModal({title:run.textContent,items:selected,confirmLabel:run.textContent,
            description:cache?'Yalnızca seçili önbellekler Çöp Kutusuna taşınacak.':'Asıllar korunacak. SHA-256 doğrulamalı kopya hedefi '+destination,
            onConfirm:async()=>{
              out.inert=true;
              q('[data-scan]').disabled=true;
              status.textContent='İşleniyor…';
              try {
                const result=await api('POST /api/studio/action',{id:data.id,indices:selected.map(f=>f.i),action:cache?'trash':'archive',destination});
                status.textContent=result.dryRun?'Simülasyon tamamlandı. Dosyalar değişmedi.':cache?
                  result.cleanedCount+' taşındı, '+result.skippedCount+' atlandı.':result.count+' dosya doğrulandı · '+result.target;
                showToast(status.textContent);
              } catch(e) { status.textContent=e.message; }
              finally { out.replaceChildren(); out.inert=false; q('[data-scan]').disabled=false; }
            }});
        };
      }
    } catch(e){ status.textContent=e.message; }
    finally { q('[data-scan]').disabled=false; }
  };
}
