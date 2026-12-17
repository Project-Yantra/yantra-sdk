export type CanvasSurfaceThemeId = 'manuscript' | 'corporate' | 'crucible';
export type FeedbackAuthorLayer = 'internal_review' | 'customer_feedback';
export type BrandLogoSlot = 'tool' | 'corporate' | 'client';

export interface CanvasSurfacePalette {
  id: CanvasSurfaceThemeId;
  label: string;
  description: string;
  colors: {
    bg: string;
    surface: string;
    surfaceMuted: string;
    border: string;
    ink: string;
    inkMuted: string;
    accent: string;
    accentSecondary: string;
    railBg: string;
    railInk: string;
  };
  fonts: {
    display: string;
    body: string;
    mono: string;
  };
}

export const MULTI_CANVAS_PALETTES: Record<CanvasSurfaceThemeId, CanvasSurfacePalette> = {
  manuscript: {
    id: 'manuscript',
    label: 'Manuscript Ivory',
    description: 'Warm editorial parchment surface with EB Garamond & Space Mono.',
    colors: {
      bg: '#FAF8F3',
      surface: '#FFFFFF',
      surfaceMuted: '#EFECE4',
      border: '#DFD9CE',
      ink: '#1C1E21',
      inkMuted: '#5C4033',
      accent: '#D8522B',
      accentSecondary: '#4A6B5D',
      railBg: '#1C1E21',
      railInk: '#FAF8F3',
    },
    fonts: {
      display: "'EB Garamond', Georgia, serif",
      body: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      mono: "'Space Mono', monospace",
    },
  },
  corporate: {
    id: 'corporate',
    label: 'Enterprise Pure White',
    description: 'Pure white corporate surface with Deep Navy (#002870) & Coral-Orange (#FF5539).',
    colors: {
      bg: '#FFFFFF',
      surface: '#F8FAFC',
      surfaceMuted: '#F1F5F9',
      border: '#CBD5E1',
      ink: '#002870',
      inkMuted: '#334155',
      accent: '#FF5539',
      accentSecondary: '#00B290',
      railBg: '#002870',
      railInk: '#FFFFFF',
    },
    fonts: {
      display: "'Roboto', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      body: "'Roboto', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      mono: "'Space Mono', monospace",
    },
  },
  crucible: {
    id: 'crucible',
    label: 'Studio Crucible Dark',
    description: 'High-contrast blueprint surface with Assay Gold & Blueprint Blue.',
    colors: {
      bg: '#0F1115',
      surface: '#181B22',
      surfaceMuted: '#222733',
      border: '#323949',
      ink: '#F3F4F6',
      inkMuted: '#9CA3AF',
      accent: '#D49B35',
      accentSecondary: '#60A5FA',
      railBg: '#090B0E',
      railInk: '#F3F4F6',
    },
    fonts: {
      display: "'EB Garamond', Georgia, serif",
      body: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      mono: "'Space Mono', monospace",
    },
  },
};

export function applyMultiCanvasThemeToDom(
  themeId: CanvasSurfaceThemeId,
  whiteLabelMode = false
): CanvasSurfacePalette {
  const palette = MULTI_CANVAS_PALETTES[themeId] || MULTI_CANVAS_PALETTES.manuscript;
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    const accent = whiteLabelMode ? palette.colors.inkMuted : palette.colors.accent;
    root.setAttribute('data-anvaya-canvas', themeId);
    root.setAttribute('data-skin', whiteLabelMode ? 'client_white_label' : 'corporate');

    root.style.setProperty('--anvaya-bg', palette.colors.bg);
    root.style.setProperty('--anvaya-surface', palette.colors.surface);
    root.style.setProperty('--anvaya-surface-muted', palette.colors.surfaceMuted);
    root.style.setProperty('--anvaya-border', palette.colors.border);
    root.style.setProperty('--anvaya-ink', palette.colors.ink);
    root.style.setProperty('--anvaya-ink-muted', palette.colors.inkMuted);
    root.style.setProperty('--anvaya-accent', accent);
    root.style.setProperty('--anvaya-accent-secondary', palette.colors.accentSecondary);
    root.style.setProperty('--anvaya-font-display', palette.fonts.display);
    root.style.setProperty('--anvaya-font-body', palette.fonts.body);
    root.style.setProperty('--anvaya-font-mono', palette.fonts.mono);

    root.style.setProperty('--canvas-bg', palette.colors.bg);
    root.style.setProperty('--surface-card', palette.colors.surface);
    root.style.setProperty('--surface-ash', palette.colors.surfaceMuted);
    root.style.setProperty('--border-subtle', palette.colors.border);
    root.style.setProperty('--ink-primary', palette.colors.ink);
    root.style.setProperty('--ink-earth', palette.colors.inkMuted);
    root.style.setProperty('--ink-muted', palette.colors.inkMuted);
    root.style.setProperty('--accent-focal', accent);
    root.style.setProperty('--rail-bg', palette.colors.railBg);
    root.style.setProperty('--rail-ink', palette.colors.railInk);
    root.style.setProperty('--font-editorial', palette.fonts.display);
    root.style.setProperty('--font-ui', palette.fonts.body);
    root.style.setProperty('--font-mono', palette.fonts.mono);
  }
  return palette;
}

export interface CanvasStickyCard {
  id: string;
  canvasId: string;
  pillarTag: string;
  text: string;
  x: number;
  y: number;
  accent: string;
  authorLayer: FeedbackAuthorLayer;
  collapsed?: boolean;
  createdAt: string;
}

export interface CanvasSketchStroke {
  id: string;
  canvasId: string;
  authorLayer: FeedbackAuthorLayer;
  color: string;
  width: number;
  points: Array<[number, number]>;
}

export interface SpatialBoardAnnotations {
  stickies: CanvasStickyCard[];
  strokes: CanvasSketchStroke[];
  zoomPct: number;
  foldedNodes: Record<string, boolean>;
}

export function createEmptyAnnotations(): SpatialBoardAnnotations {
  return {
    stickies: [],
    strokes: [],
    zoomPct: 100,
    foldedNodes: {},
  };
}

export interface WorkbookHistoryStack<T> {
  past: T[];
  future: T[];
}

export function pushHistorySnapshot<T>(
  stack: WorkbookHistoryStack<T> | undefined,
  snapshot: T,
  limit = 20
): WorkbookHistoryStack<T> {
  const cloned = JSON.parse(JSON.stringify(snapshot)) as T;
  const past = (stack?.past || []).concat([cloned]);
  if (past.length > limit) {
    past.splice(0, past.length - limit);
  }
  return { past, future: [] };
}

export interface SanitizedBoardFeedbackPacket {
  format: 'multi-canvas-feedback-packet';
  version: '2.0';
  dealId: string;
  canvasId: string;
  canvasLabel: string;
  exportedAt: string;
  stickies: CanvasStickyCard[];
  strokes: CanvasSketchStroke[];
}

export function exportSanitizedCustomerAnnotations(params: {
  dealId: string;
  canvasId: string;
  canvasLabel: string;
  annotations: SpatialBoardAnnotations;
}): SanitizedBoardFeedbackPacket {
  return {
    format: 'multi-canvas-feedback-packet',
    version: '2.0',
    dealId: params.dealId,
    canvasId: params.canvasId,
    canvasLabel: params.canvasLabel,
    exportedAt: new Date().toISOString(),
    stickies: params.annotations.stickies.filter((s) => s.authorLayer === 'customer_feedback'),
    strokes: params.annotations.strokes.filter((s) => s.authorLayer === 'customer_feedback'),
  };
}

export interface StoredBrandLogo {
  slot: BrandLogoSlot;
  name: string;
  dataUrl: string;
  updatedAt: string;
}

const LOGO_STORAGE_PREFIX = 'workspace_brand_logo_v2::';

export function saveBrandLogoDataUrl(
  appSlug: string,
  slot: BrandLogoSlot,
  name: string,
  dataUrl: string
): StoredBrandLogo {
  const rec: StoredBrandLogo = {
    slot,
    name,
    dataUrl,
    updatedAt: new Date().toISOString(),
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(`${LOGO_STORAGE_PREFIX}${appSlug}::${slot}`, JSON.stringify(rec));
    } catch {
      // ignore quota errors
    }
  }
  return rec;
}

export function loadBrandLogos(appSlug: string): Partial<Record<BrandLogoSlot, StoredBrandLogo>> {
  const out: Partial<Record<BrandLogoSlot, StoredBrandLogo>> = {};
  if (typeof window === 'undefined') return out;
  const slots: BrandLogoSlot[] = ['tool', 'corporate', 'client'];
  for (let i = 0; i < slots.length; i++) {
    try {
      const raw = window.localStorage.getItem(`${LOGO_STORAGE_PREFIX}${appSlug}::${slots[i]}`);
      if (raw) out[slots[i]] = JSON.parse(raw) as StoredBrandLogo;
    } catch {
      // ignore
    }
  }
  return out;
}

export function clearBrandLogo(appSlug: string, slot: BrandLogoSlot): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(`${LOGO_STORAGE_PREFIX}${appSlug}::${slot}`);
  } catch {
    // ignore
  }
}
