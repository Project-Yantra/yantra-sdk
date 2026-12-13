export type StickyTextAlign = 'left' | 'center' | 'right' | 'justify';
export type StickyVerticalAlign = 'top' | 'middle' | 'bottom';

export interface StickyBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface YantraStickyNote {
  id: string;
  text: string;
  x: number;
  y: number;
  accent: string;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  textAlign: StickyTextAlign;
  verticalAlign: StickyVerticalAlign;
  wrap: boolean;
  maxWidth: number;
  _bounds?: StickyBounds;
}

export interface StickyWrappedLine {
  text: string;
  width: number;
  words: string[];
}

export interface StickyLayoutMetrics {
  w: number;
  h: number;
  lines: StickyWrappedLine[];
  lineHeight: number;
  totalTextH: number;
  maxLineW: number;
}

export interface StickyRenderOptions {
  isSelected?: boolean;
  isDarkTheme?: boolean;
  selectionColor?: string;
  inkColor?: string;
  mutedColor?: string;
  updateBounds?: boolean;
}
