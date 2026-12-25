/**
 * Clean My OER — Rev7 Organik Alan Merceği Balon Yerleşimi & Vektör İkonlar
 * Çakışmayan boyuta orantılı daire yerleşimi + mor/indigo/turkuaz derinlikli tonlar + 0 emoji.
 */

export const REV7_BUBBLE_TONES = [
  'rev7-tone-purple',
  'rev7-tone-indigo',
  'rev7-tone-teal',
  'rev7-tone-violet',
  'rev7-tone-cyan',
];

export function folderSvg(size = 18) {
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.2A2.2 2.2 0 0 1 5.2 5h4.1l2.1 2.2h7.4A2.2 2.2 0 0 1 21 9.4v8.4A2.2 2.2 0 0 1 18.8 20H5.2A2.2 2.2 0 0 1 3 17.8V7.2z" fill="currentColor" fill-opacity="0.24"/><path d="M3 9.5h18" stroke-opacity="0.55"/></svg>`;
}

export function fileSvg(size = 16) {
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" fill="currentColor" fill-opacity="0.2"/><path d="M14 3v5h5"/></svg>`;
}

export function otherSvg(size = 16) {
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" stroke="none"><circle cx="6" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="18" cy="12" r="2"/></svg>`;
}

export function buildBreadcrumbs(fullPath) {
  if (!fullPath || typeof fullPath !== 'string') return [];
  const clean = fullPath.replace(/\/+$/, '') || '/';
  if (clean === '/') return [{ label: '/', path: '/' }];
  const parts = clean.split('/').filter(Boolean);
  const crumbs = [{ label: '/', path: '/' }];
  let acc = '';
  for (const part of parts) {
    acc += '/' + part;
    crumbs.push({ label: part, path: acc });
  }
  return crumbs;
}

/**
 * Boyuta orantılı, çakışmasız organik daire yerleşimi.
 * İlk maxBubbles öğeyi yerleştirir; küçükleri tek "Diğer" balonunda toplar.
 */
export function layoutOrganicBubbles(entries = [], stageWidth = 780, stageHeight = 440, maxBubbles = 11) {
  const sorted = [...entries].sort((a, b) => Number(b.bytes || 0) - Number(a.bytes || 0));
  const primary = sorted.slice(0, maxBubbles);
  const tail = sorted.slice(maxBubbles);
  const items = primary.map((e, i) => ({
    ...e,
    isOther: false,
    tone: REV7_BUBBLE_TONES[i % REV7_BUBBLE_TONES.length],
  }));

  if (tail.length > 0) {
    const otherBytes = tail.reduce((s, x) => s + Number(x.bytes || 0), 0);
    const totalAll = sorted.reduce((s, x) => s + Number(x.bytes || 0), 0) || 1;
    items.push({
      name: `Diğer (${tail.length})`,
      nameEn: `Other (${tail.length})`,
      path: '__other__',
      isDir: false,
      isOther: true,
      otherItems: tail,
      bytes: otherBytes,
      percent: Number(((otherBytes / totalAll) * 100).toFixed(1)),
      tone: 'rev7-tone-indigo',
    });
  }

  if (!items.length) return { nodes: [], width: stageWidth, height: stageHeight };

  const maxBytes = Math.max(1, ...items.map((x) => Number(x.bytes || 0)));
  const minR = 36;
  const maxR = 84;
  const pad = 8;
  const margin = 12;

  // Alan yoğunluğuna göre yarıçapları orantılı ölçekle (tüm balonların çakışmadan sığması için)
  let rawRadii = items.map((it) => {
    const ratio = Math.sqrt(Math.max(0.04, Number(it.bytes || 0) / maxBytes));
    return minR + ratio * (maxR - minR);
  });
  const totalCircleArea = rawRadii.reduce((s, r) => s + Math.PI * (r + pad * 0.6) ** 2, 0);
  const targetArea = Math.max(1, stageWidth * stageHeight * 0.42);
  const areaScale = totalCircleArea > targetArea ? Math.sqrt(targetArea / totalCircleArea) : 1;
  const radii = rawRadii.map((r) => Math.max(26, Math.round(r * areaScale)));

  const placed = [];
  let curHeight = stageHeight;
  const cx = stageWidth / 2;
  const cy = curHeight / 2;

  const fitsAt = (tx, ty, r, h) => {
    if (tx - r < margin || tx + r > stageWidth - margin || ty - r < margin || ty + r > h - margin) {
      return false;
    }
    for (const p of placed) {
      if (Math.hypot(tx - p.x, ty - p.y) < r + p.r + pad) return false;
    }
    return true;
  };

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const r = radii[i];
    let x = Math.round(cx);
    let y = Math.round(cy);

    if (i > 0) {
      let found = false;
      for (let attempt = 0; attempt < 4 && !found; attempt++) {
        const searchCy = curHeight / 2;
        for (let step = 1; step < 2600; step++) {
          const angle = step * 0.23;
          const dist = 6 + step * 0.85;
          const tx = cx + Math.cos(angle) * dist * 1.25;
          const ty = searchCy + Math.sin(angle) * dist * 0.88;
          if (fitsAt(tx, ty, r, curHeight)) {
            x = Math.round(tx);
            y = Math.round(ty);
            found = true;
            break;
          }
        }
        if (!found) {
          // Sahne yüksekliğini kontrollü büyüt ve yeni alt alanda çakışmasız yer bul
          curHeight += Math.round(r * 2 + pad * 2);
          for (let gy = margin + r; gy <= curHeight - margin - r && !found; gy += 12) {
            for (let gx = margin + r; gx <= stageWidth - margin - r; gx += 12) {
              if (fitsAt(gx, gy, r, curHeight)) {
                x = Math.round(gx);
                y = Math.round(gy);
                found = true;
                break;
              }
            }
          }
        }
      }
    }
    placed.push({ ...it, x, y, r });
  }

  return { nodes: placed, width: stageWidth, height: curHeight };
}
