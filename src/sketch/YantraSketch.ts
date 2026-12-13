import type {
  SketchPoint,
  SketchRenderOptions,
  SketchStroke,
  SketchPadControllerOptions,
  YantraSketchCard,
} from './types.js';

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

export function normalizeSketch(
  input: Partial<YantraSketchCard>,
  idx = 0
): YantraSketchCard {
  return {
    id: input.id || `sketch_${Date.now()}_${idx}`,
    caption: input.caption || '',
    x: typeof input.x === 'number' ? input.x : -200,
    y: typeof input.y === 'number' ? input.y : 140,
    w: Number(input.w) || 240,
    h: Number(input.h) || 150,
    accent: input.accent || '#1C1E21',
    strokes: Array.isArray(input.strokes) ? input.strokes : [],
  };
}

export function measureSketchCard(sk: YantraSketchCard): {
  w: number;
  h: number;
  capH: number;
} {
  const capH = sk.caption ? 22 : 0;
  return {
    w: sk.w || 240,
    h: (sk.h || 150) + capH,
    capH,
  };
}

export function renderSketchCard(
  ctx: CanvasRenderingContext2D,
  sk: YantraSketchCard,
  options: SketchRenderOptions = {}
): { x: number; y: number; w: number; h: number } {
  const {
    isSelected = false,
    selectionColor = '#C84B31',
    defaultAccent = '#1C1E21',
    updateBounds = true,
  } = options;

  const { w, h } = measureSketchCard(sk);
  const rx = sk.x - w / 2;
  const ry = sk.y - h / 2;
  const bounds = { x: rx, y: ry, w, h };

  if (updateBounds) {
    sk._bounds = bounds;
  }

  if (isSelected) {
    drawRoundedRect(ctx, rx - 4, ry - 4, w + 8, h + 8, 6);
    ctx.fillStyle = 'rgba(200, 75, 49, 0.18)';
    ctx.fill();
  }

  drawRoundedRect(ctx, rx, ry, w, h, 4);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.lineWidth = isSelected ? 2 : 1.3;
  ctx.strokeStyle = isSelected ? selectionColor : sk.accent || defaultAccent;
  ctx.stroke();

  ctx.fillStyle = sk.accent || defaultAccent;
  ctx.fillRect(rx, ry, w, 5);

  ctx.font = '700 8px "Space Mono", monospace';
  ctx.fillStyle = '#5C4033';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('SKETCH', rx + 8, ry + 8);

  const drawW = w - 16;
  const drawH = (sk.h || 150) - 24;
  const drawX = rx + 8;
  const drawY = ry + 18;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const st of sk.strokes || []) {
    if (!st.pts || st.pts.length < 2) continue;
    ctx.beginPath();
    ctx.strokeStyle = st.color || defaultAccent;
    ctx.lineWidth = st.width || 2.2;
    ctx.moveTo(drawX + st.pts[0][0] * drawW, drawY + st.pts[0][1] * drawH);
    for (let i = 1; i < st.pts.length; i++) {
      ctx.lineTo(drawX + st.pts[i][0] * drawW, drawY + st.pts[i][1] * drawH);
    }
    ctx.stroke();
  }
  ctx.restore();

  if (sk.caption) {
    ctx.font = '700 11px "EB Garamond", Georgia, serif';
    ctx.fillStyle = '#1C1E21';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(sk.caption, sk.x, ry + h - 6);
  }

  return bounds;
}

export function serializeSketchStrokes(strokes: SketchStroke[]): string {
  return JSON.stringify(strokes || []);
}

export function parseSketchStrokes(raw: string | null | undefined): SketchStroke[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SketchStroke[]) : [];
  } catch {
    return [];
  }
}

export interface SketchPadController {
  getStrokes: () => SketchStroke[];
  setStrokes: (next: SketchStroke[]) => void;
  setColor: (hex: string) => void;
  setWidth: (width: number) => void;
  undo: () => void;
  clear: () => void;
  redraw: () => void;
  destroy: () => void;
}

export function createSketchPadController(
  canvas: HTMLCanvasElement,
  options: SketchPadControllerOptions = {}
): SketchPadController {
  const ctx = canvas.getContext('2d');
  let strokes: SketchStroke[] = options.initialStrokes
    ? JSON.parse(JSON.stringify(options.initialStrokes))
    : [];
  let activeStroke: SketchStroke | null = null;
  let penColor = options.initialColor || '#1C1E21';
  let penWidth = options.initialWidth || 2.2;
  const bg = options.backgroundColor || '#FFFFFF';
  const grid = options.gridColor || '#E5DFD3';

  function redraw(): void {
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = grid;
    for (let gx = 20; gx < canvas.width; gx += 24) {
      for (let gy = 20; gy < canvas.height; gy += 24) {
        ctx.fillRect(gx, gy, 1.5, 1.5);
      }
    }

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const st of strokes) {
      if (!st.pts || st.pts.length < 2) continue;
      ctx.beginPath();
      ctx.strokeStyle = st.color;
      ctx.lineWidth = st.width;
      ctx.moveTo(st.pts[0][0] * canvas.width, st.pts[0][1] * canvas.height);
      for (let i = 1; i < st.pts.length; i++) {
        ctx.lineTo(st.pts[i][0] * canvas.width, st.pts[i][1] * canvas.height);
      }
      ctx.stroke();
    }
  }

  function getNormalizedPoint(e: PointerEvent): SketchPoint {
    const rect = canvas.getBoundingClientRect();
    const nx = Math.min(Math.max((e.clientX - rect.left) / (rect.width || 1), 0), 1);
    const ny = Math.min(Math.max((e.clientY - rect.top) / (rect.height || 1), 0), 1);
    return [Number(nx.toFixed(4)), Number(ny.toFixed(4))];
  }

  function onPointerDown(e: PointerEvent): void {
    e.preventDefault();
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // ignore on unsupported environments
    }
    const pt = getNormalizedPoint(e);
    activeStroke = { color: penColor, width: penWidth, pts: [pt, pt] };
    strokes.push(activeStroke);
    redraw();
    options.onChange?.(strokes);
  }

  function onPointerMove(e: PointerEvent): void {
    if (!activeStroke) return;
    e.preventDefault();
    activeStroke.pts.push(getNormalizedPoint(e));
    redraw();
  }

  function onPointerUp(e: PointerEvent): void {
    if (!activeStroke) return;
    try {
      canvas.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    activeStroke = null;
    options.onChange?.(strokes);
  }

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);

  redraw();

  return {
    getStrokes: () => JSON.parse(JSON.stringify(strokes)) as SketchStroke[],
    setStrokes: (next: SketchStroke[]) => {
      strokes = JSON.parse(JSON.stringify(next || [])) as SketchStroke[];
      redraw();
    },
    setColor: (hex: string) => {
      penColor = hex;
    },
    setWidth: (width: number) => {
      penWidth = width;
    },
    undo: () => {
      strokes.pop();
      redraw();
      options.onChange?.(strokes);
    },
    clear: () => {
      strokes = [];
      redraw();
      options.onChange?.(strokes);
    },
    redraw,
    destroy: () => {
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
    },
  };
}
