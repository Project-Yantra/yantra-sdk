import type {
  CanvasPaletteTokens,
  CanvasPolicyConfig,
  CanvasThemeId,
} from '../contracts/anvaya-contracts';
import { ANVAYA_CANVAS_PALETTES } from './paletteTokens';

type ThemeListener = (themeId: CanvasThemeId, tokens: CanvasPaletteTokens) => void;

export class CanvasThemeManager {
  private readonly policy: CanvasPolicyConfig;
  private readonly storageKey: string;
  private activeTheme: CanvasThemeId;
  private listeners: Set<ThemeListener> = new Set();

  constructor(policy: CanvasPolicyConfig) {
    if (!policy.allowedCanvases.includes(policy.defaultCanvas)) {
      throw new Error(
        `[Anvaya Canvas] defaultCanvas "${policy.defaultCanvas}" must be included in allowedCanvases for app "${policy.appId}".`
      );
    }
    this.policy = policy;
    this.storageKey = `anvaya.canvas.${policy.appId}`;
    this.activeTheme = this.loadInitialTheme();
    this.applyToDom(this.activeTheme);
  }

  private loadInitialTheme(): CanvasThemeId {
    if (typeof window === 'undefined') return this.policy.defaultCanvas;
    try {
      const saved = window.localStorage.getItem(this.storageKey) as CanvasThemeId | null;
      if (saved && this.policy.allowedCanvases.includes(saved)) {
        return saved;
      }
    } catch {
      // Ignore storage access restrictions in private browsing
    }
    return this.policy.defaultCanvas;
  }

  public getActiveTheme(): CanvasThemeId {
    return this.activeTheme;
  }

  public getActiveTokens(): CanvasPaletteTokens {
    return ANVAYA_CANVAS_PALETTES[this.activeTheme];
  }

  public getAllowedThemes(): CanvasPaletteTokens[] {
    return this.policy.allowedCanvases.map((id) => ANVAYA_CANVAS_PALETTES[id]);
  }

  public canSwitch(): boolean {
    return this.policy.allowedCanvases.length > 1;
  }

  public setTheme(themeId: CanvasThemeId): CanvasPaletteTokens {
    if (!this.policy.allowedCanvases.includes(themeId)) {
      throw new Error(
        `[Anvaya Canvas] Brand isolation guard blocked switching "${this.policy.appId}" to disallowed canvas "${themeId}".`
      );
    }
    this.activeTheme = themeId;
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(this.storageKey, themeId);
      } catch {
        // Ignore storage write errors
      }
    }
    this.applyToDom(themeId);
    const tokens = ANVAYA_CANVAS_PALETTES[themeId];
    this.listeners.forEach((fn) => fn(themeId, tokens));
    return tokens;
  }

  public subscribe(listener: ThemeListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private applyToDom(themeId: CanvasThemeId): void {
    if (typeof document === 'undefined') return;
    const root = this.policy.targetSelector
      ? (document.querySelector(this.policy.targetSelector) as HTMLElement | null)
      : document.documentElement;
    if (!root) return;

    const tokens = ANVAYA_CANVAS_PALETTES[themeId];
    root.setAttribute('data-anvaya-canvas', themeId);
    root.style.setProperty('--anvaya-bg', tokens.colors.bg);
    root.style.setProperty('--anvaya-surface', tokens.colors.surface);
    root.style.setProperty('--anvaya-surface-muted', tokens.colors.surfaceMuted);
    root.style.setProperty('--anvaya-border', tokens.colors.border);
    root.style.setProperty('--anvaya-ink', tokens.colors.ink);
    root.style.setProperty('--anvaya-ink-muted', tokens.colors.inkMuted);
    root.style.setProperty('--anvaya-accent', tokens.colors.accent);
    root.style.setProperty('--anvaya-accent-secondary', tokens.colors.accentSecondary);
    root.style.setProperty('--anvaya-signal', tokens.colors.signal);
    root.style.setProperty('--anvaya-font-display', tokens.typography.display);
    root.style.setProperty('--anvaya-font-body', tokens.typography.body);
    root.style.setProperty('--anvaya-font-mono', tokens.typography.mono);
  }
}
