/**
 * Clean My OER — Tasarım Temaları & Canlı Renk Stüdyosu
 * 6 özenle seçilmiş tema + kullanıcıya özel renk seçici + otomatik WCAG kontrast koruması.
 */

export const THEME_PRESETS = {
  'obsidian-emerald': {
    id: 'obsidian-emerald',
    nameTr: 'Obsidyen Zümrüt',
    nameEn: 'Obsidian Emerald',
    mode: 'dark',
    bg: '#0B1117',
    surface: '#121A23',
    surface2: '#182330',
    sidebar: '#0D151F',
    border: 'rgba(148, 163, 184, 0.14)',
    text: '#ECF2F8',
    muted: '#8FA3B8',
    accent: '#10B981',
    accent2: '#06B6D4',
    danger: '#EF4444',
    warn: '#F59E0B',
  },
  'nordic-frost': {
    id: 'nordic-frost',
    nameTr: 'Kuzey Aydınlık',
    nameEn: 'Nordic Frost',
    mode: 'light',
    bg: '#F4F6FA',
    surface: '#FFFFFF',
    surface2: '#EDF2F7',
    sidebar: '#EAEFF6',
    border: 'rgba(15, 23, 42, 0.10)',
    text: '#0F172A',
    muted: '#52627A',
    accent: '#2563EB',
    accent2: '#0D9488',
    danger: '#DC2626',
    warn: '#D97706',
  },
  'midnight-ocean': {
    id: 'midnight-ocean',
    nameTr: 'Gece Okyanusu',
    nameEn: 'Midnight Ocean',
    mode: 'dark',
    bg: '#071120',
    surface: '#0E1C33',
    surface2: '#152745',
    sidebar: '#0A1527',
    border: 'rgba(148, 163, 184, 0.16)',
    text: '#EFF6FF',
    muted: '#93AED0',
    accent: '#3B82F6',
    accent2: '#38BDF8',
    danger: '#F87171',
    warn: '#FBBF24',
  },
  'warm-graphite': {
    id: 'warm-graphite',
    nameTr: 'Kurgu Stüdyosu',
    nameEn: 'Warm Graphite Studio',
    mode: 'dark',
    bg: '#131316',
    surface: '#1B1B20',
    surface2: '#25252C',
    sidebar: '#16161A',
    border: 'rgba(255, 255, 255, 0.10)',
    text: '#F5F5F4',
    muted: '#A1A1AA',
    accent: '#F59E0B',
    accent2: '#EA580C',
    danger: '#EF4444',
    warn: '#FBBF24',
  },
  'amethyst-velvet': {
    id: 'amethyst-velvet',
    nameTr: 'Ametist Kadife',
    nameEn: 'Amethyst Velvet',
    mode: 'dark',
    bg: '#100C1A',
    surface: '#191329',
    surface2: '#231B38',
    sidebar: '#130E20',
    border: 'rgba(196, 181, 253, 0.15)',
    text: '#F5F3FF',
    muted: '#A79EC4',
    accent: '#8B5CF6',
    accent2: '#EC4899',
    danger: '#F43F5E',
    warn: '#F59E0B',
  },
  'minimal-paper': {
    id: 'minimal-paper',
    nameTr: 'Minimal Kağıt',
    nameEn: 'Minimal Paper',
    mode: 'light',
    bg: '#FAF9F6',
    surface: '#FFFFFF',
    surface2: '#F1EFEA',
    sidebar: '#F3F1EC',
    border: 'rgba(28, 25, 23, 0.10)',
    text: '#1C1917',
    muted: '#57534E',
    accent: '#15803D',
    accent2: '#0F766E',
    danger: '#B91C1C',
    warn: '#B45309',
  },
};

/** 8 hızlı vurgu rengi paleti (Açık ve Koyu tüm temalarla uyumlu, otomatik WCAG kontrastlı). */
export const ACCENT_SWATCHES = [
  { id: 'emerald', nameTr: 'Zümrüt', nameEn: 'Emerald', primary: '#10B981', secondary: '#06B6D4' },
  { id: 'ocean', nameTr: 'Okyanus', nameEn: 'Ocean', primary: '#2563EB', secondary: '#38BDF8' },
  { id: 'teal', nameTr: 'Turkuaz', nameEn: 'Teal', primary: '#0D9488', secondary: '#2DD4BF' },
  { id: 'amethyst', nameTr: 'Ametist', nameEn: 'Amethyst', primary: '#8B5CF6', secondary: '#EC4899' },
  { id: 'amber', nameTr: 'Kehribar', nameEn: 'Amber', primary: '#F59E0B', secondary: '#EA580C' },
  { id: 'coral', nameTr: 'Mercan', nameEn: 'Coral', primary: '#F43F5E', secondary: '#FB7185' },
  { id: 'indigo', nameTr: 'Çivit', nameEn: 'Indigo', primary: '#6366F1', secondary: '#818CF8' },
  { id: 'forest', nameTr: 'Orman', nameEn: 'Forest', primary: '#15803D', secondary: '#10B981' },
];

/** Seçilen vurgu rengi için WCAG AA kontrastına göre siyah/beyaz yazı rengi hesaplar. */
export function getContrastTextColor(hex) {
  const clean = String(hex || '#10B981').replace('#', '');
  if (clean.length !== 6) return '#FFFFFF';
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.54 ? '#0B1117' : '#FFFFFF';
}

export function resolveEffectiveSurfaceMode(settings) {
  const mode = settings?.surfaceMode;
  if (mode === 'light' || mode === 'dark') return mode;
  if (mode === 'system' && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  const preset = THEME_PRESETS[settings?.themePreset] || THEME_PRESETS['obsidian-emerald'];
  return preset.mode || 'dark';
}

let systemThemeMedia = null;
let systemThemeHandler = null;

export function bindSystemThemeWatcher(getSettings, onApplied) {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
  if (systemThemeMedia && systemThemeHandler) {
    systemThemeMedia.removeEventListener('change', systemThemeHandler);
  }
  systemThemeMedia = window.matchMedia('(prefers-color-scheme: dark)');
  systemThemeHandler = () => {
    const cur = typeof getSettings === 'function' ? getSettings() : null;
    if (cur?.surfaceMode === 'system') {
      applyThemeToDocument(cur);
      if (typeof onApplied === 'function') onApplied(resolveEffectiveSurfaceMode(cur));
    }
  };
  systemThemeMedia.addEventListener('change', systemThemeHandler);
}

export function applyThemeToDocument(settings) {
  const preset = THEME_PRESETS[settings?.themePreset] || THEME_PRESETS['obsidian-emerald'];
  const effectiveMode = resolveEffectiveSurfaceMode(settings);
  const surfaceSource = preset.mode === effectiveMode
    ? preset
    : (effectiveMode === 'light' ? THEME_PRESETS['nordic-frost'] : THEME_PRESETS['obsidian-emerald']);
  const custom = settings?.customColors || {};
  const root = document.documentElement;

  const accent = custom.enabled && custom.accentPrimary ? custom.accentPrimary : preset.accent;
  const accent2 = custom.enabled && custom.accentSecondary ? custom.accentSecondary : preset.accent2;
  const sidebar = custom.enabled && custom.sidebarTint ? custom.sidebarTint : surfaceSource.sidebar;

  root.dataset.themeMode = effectiveMode;
  root.dataset.surfacePreference = settings?.surfaceMode || effectiveMode;
  root.style.setProperty('--bg', surfaceSource.bg);
  root.style.setProperty('--surface', surfaceSource.surface);
  root.style.setProperty('--surface-2', surfaceSource.surface2);
  root.style.setProperty('--sidebar', sidebar);
  root.style.setProperty('--border', surfaceSource.border);
  root.style.setProperty('--text', surfaceSource.text);
  root.style.setProperty('--muted', surfaceSource.muted);
  root.style.setProperty('--accent', accent);
  root.style.setProperty('--accent-2', accent2);
  root.style.setProperty('--accent-contrast', getContrastTextColor(accent));
  root.style.setProperty('--danger', surfaceSource.danger);
  root.style.setProperty('--warn', surfaceSource.warn);
  // F-19: Özel yan menü rengi açık/koyu olsa da yan menü yazıları okunur kalır
  const sidebarText = getContrastTextColor(sidebar);
  root.style.setProperty('--sidebar-text', sidebarText);
  root.style.setProperty('--sidebar-muted', sidebarText === '#FFFFFF' ? 'rgba(255,255,255,0.68)' : 'rgba(11,17,23,0.62)');
}
