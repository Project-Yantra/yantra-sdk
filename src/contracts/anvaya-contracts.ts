/**
 * Yantra Anvaya — Public Interface Contracts (v2.0.0)
 * Tracked by Yantra Setu for cross-repo AST refactoring & compatibility checks.
 */

export type PortfolioPillar = 'sutra' | 'vega' | 'medhava' | 'atlas' | 'yantra' | 'akriti';

export type CanvasThemeId = 'sutra' | 'corporate' | 'studio';

export type AuthProviderId = 'google' | 'microsoft';

export type VaultProviderId = 'google-drive' | 'onedrive' | 'local';

export type LogoSlotKind = 'tool' | 'corporate' | 'client';

export interface AnvayaOriginConfig {
  /** Base path on GitHub Pages, e.g. '/sutramandal/' or '/' for custom domains */
  basePath: string;
  /** Capacitor custom URL scheme for iPadOS / Android OAuth callbacks, e.g. 'com.projectsutra.sutramandal' */
  capacitorScheme?: string;
  /** Optional explicit web origin override for staging */
  webOriginOverride?: string;
}

export interface AnvayaAuthSession {
  provider: AuthProviderId;
  accountEmail: string;
  displayName?: string;
  accessToken: string;
  expiresAt: number;
  scopes: string[];
}

export interface AnvayaVaultManifest {
  appId: string;
  pillar: PortfolioPillar;
  provider: VaultProviderId;
  rootFolderName: '.yantra-vault';
  lastSyncedAt: string | null;
  pendingMutations: number;
}

export interface CanvasPaletteTokens {
  id: CanvasThemeId;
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
    signal: string;
  };
  typography: {
    display: string;
    body: string;
    mono: string;
  };
}

export interface CanvasPolicyConfig {
  appId: string;
  pillar: PortfolioPillar;
  defaultCanvas: CanvasThemeId;
  /** Strict brand isolation guard: restricts which canvases this app may activate */
  allowedCanvases: CanvasThemeId[];
  /** Optional DOM root element selector (defaults to document.documentElement) */
  targetSelector?: string;
}

export interface StoredLogoAsset {
  slot: LogoSlotKind;
  name: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/svg+xml' | 'image/webp';
  dataUrl: string;
  width?: number;
  height?: number;
  updatedAt: string;
}

export interface ExportBrandingBundle {
  canvas: CanvasThemeId;
  tokens: CanvasPaletteTokens;
  logos: Partial<Record<LogoSlotKind, StoredLogoAsset>>;
}

/**
 * Reserved Slice C & D Contracts (Stubbed here so Setu tracks the stable surface)
 */
export interface YantraSketchStroke {
  id: string;
  points: Array<{ x: number; y: number; pressure: number; timestamp: number }>;
  color: string;
  width: number;
  tool: 'pen' | 'highlighter' | 'eraser';
}

export type UniversalExportFormat = 'pdf' | 'docx' | 'pptx' | 'md' | 'json' | 'png' | 'svg';
