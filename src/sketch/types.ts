export type SketchPoint = [number, number];

export interface SketchStroke {
  color: string;
  width: number;
  pts: SketchPoint[];
}

export interface SketchCardBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface YantraSketchCard {
  id: string;
  caption: string;
  x: number;
  y: number;
  w: number;
  h: number;
  accent: string;
  strokes: SketchStroke[];
  _bounds?: SketchCardBounds;
}

export interface SketchRenderOptions {
  isSelected?: boolean;
  selectionColor?: string;
  defaultAccent?: string;
  updateBounds?: boolean;
}

export interface SketchPadControllerOptions {
  initialStrokes?: SketchStroke[];
  initialColor?: string;
  initialWidth?: number;
  backgroundColor?: string;
  gridColor?: string;
  onChange?: (strokes: SketchStroke[]) => void;
}
