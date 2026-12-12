import type { CanvasPaletteTokens, CanvasThemeId } from '../contracts/anvaya-contracts';

/**
 * Locked Multi-Canvas Palette Tokens (Blueprint v2.0)
 * Strict separation between Sutra (Indic Dhyan) and Corporate (Enterprise) identities.
 */
export const ANVAYA_CANVAS_PALETTES: Record<CanvasThemeId, CanvasPaletteTokens> = {
  sutra: {
    id: 'sutra',
    label: 'Sutra Canvas',
    description: 'Warm Indic-inspired parchment palette with EB Garamond & Space Mono.',
    colors: {
      bg: '#F3EFE6',             // Parchment Ivory
      surface: '#FAF8F4',        // Shweta White
      surfaceMuted: '#E7E1D5',   // Vibhuti Ash
      border: '#D5CBB8',         // Soft Chandan Border
      ink: '#1C1E21',            // Masi Charcoal
      inkMuted: '#5C4033',       // Rudraksha Brown
      accent: '#4A6B5D',         // Prana Sage Green
      accentSecondary: '#D49B35',// Assay Gold
      signal: '#C84B31',         // Agni Vermilion
    },
    typography: {
      display: "'EB Garamond', Georgia, serif",
      body: "'EB Garamond', Georgia, serif",
      mono: "'Space Mono', ui-monospace, monospace",
    },
  },

  corporate: {
    id: 'corporate',
    label: 'Corporate Canvas',
    description: 'Pure white enterprise surface with Deep Navy & Coral-Orange accents.',
    colors: {
      bg: '#FFFFFF',             // Pure White Canvas
      surface: '#F8FAFC',        // Enterprise Card Surface
      surfaceMuted: '#F1F5F9',   // Muted Panel
      border: '#CBD5E1',         // Crisp Neutral Border
      ink: '#002870',            // Deep Navy
      inkMuted: '#334155',       // Slate Secondary
      accent: '#FF5539',         // Coral-Orange
      accentSecondary: '#1E40AF',// Royal Enterprise Blue
      signal: '#DC2626',         // Alert Red
    },
    typography: {
      display: "'Roboto', system-ui, -apple-system, sans-serif",
      body: "'Roboto', system-ui, -apple-system, sans-serif",
      mono: "'Space Mono', ui-monospace, monospace",
    },
  },

  studio: {
    id: 'studio',
    label: 'Studio Workbench',
    description: 'Neutral high-contrast technical chrome for Yantra & Akriti internal tooling.',
    colors: {
      bg: '#0F1115',
      surface: '#181B22',
      surfaceMuted: '#232833',
      border: '#323949',
      ink: '#F3F4F6',
      inkMuted: '#9CA3AF',
      accent: '#60A5FA',
      accentSecondary: '#A78BFA',
      signal: '#F59E0B',
    },
    typography: {
      display: "'Inter', system-ui, sans-serif",
      body: "'Inter', system-ui, sans-serif",
      mono: "'Space Mono', ui-monospace, monospace",
    },
  },
};
