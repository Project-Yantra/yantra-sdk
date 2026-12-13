import type {
  StickyBounds,
  StickyLayoutMetrics,
  StickyRenderOptions,
  StickyWrappedLine,
  YantraStickyNote,
} from './types.js';

const STICKY_PAD = 9.6;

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

export function normalizeSticky(
  input: Partial<YantraStickyNote>,
  idx = 0
): YantraStickyNote {
  return {
    id: input.id || `sticky_${Date.now()}_${idx}`,
    text: input.text || 'Floating Note',
    x: typeof input.x === 'number' ? input.x : -220,
    y: typeof input.y === 'number' ? input.y : -140,
    accent: input.accent || '#D49B35',
    fontSize: Number(input.fontSize) || 14,
    bold: Boolean(input.bold ?? false),
    italic: Boolean(input.italic ?? false),
    underline: Boolean(input.underline ?? false),
    textAlign: input.textAlign || 'left',
    verticalAlign: input.verticalAlign || 'top',
    wrap: input.wrap !== undefined ? Boolean(input.wrap) : true,
    maxWidth: Number(input.maxWidth) || 210,
  };
}

export function getStickyFontString(sticky: YantraStickyNote): string {
  const style = sticky.italic ? 'italic ' : '';
  const weight = sticky.bold ? '700 ' : '400 ';
  const size = `${sticky.fontSize || 14}px `;
  return `${style}${weight}${size}"EB Garamond", Georgia, serif`;
}

export function computeStickyLayout(
  ctx: CanvasRenderingContext2D,
  sticky: YantraStickyNote
): StickyLayoutMetrics {
  ctx.save();
  ctx.font = getStickyFontString(sticky);

  const rawText = (sticky.text || 'Untitled').trim();
  const paragraphs = rawText.split('\n');
  const maxTextWidth = sticky.maxWidth || 210;

  const lines: StickyWrappedLine[] = [];
  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) {
      lines.push({ text: '', width: 0, words: [] });
      continue;
    }
    let currentLine = words[0];
    let currentWords = [words[0]];

    for (let i = 1; i < words.length; i++) {
      const word = words[i];
      const candidate = `${currentLine} ${word}`;
      const m = ctx.measureText(candidate).width;
      if (sticky.wrap !== false && m > maxTextWidth) {
        lines.push({
          text: currentLine,
          width: ctx.measureText(currentLine).width,
          words: currentWords,
        });
        currentLine = word;
        currentWords = [word];
      } else {
        currentLine = candidate;
        currentWords.push(word);
      }
    }
    lines.push({
      text: currentLine,
      width: ctx.measureText(currentLine).width,
      words: currentWords,
    });
  }

  const lineHeight = Math.round((sticky.fontSize || 14) * 1.35);
  const maxLineW = lines.reduce((m, l) => Math.max(m, l.width), 0);
  const contentW = Math.max(maxLineW, 140);
  const totalTextH = lines.length * lineHeight;

  const w = Math.max(contentW + STICKY_PAD * 2, 165);
  const h = Math.max(totalTextH + STICKY_PAD * 2 + 16, 74);

  ctx.restore();
  return { w, h, lines, lineHeight, totalTextH, maxLineW };
}

export function measureSticky(
  ctx: CanvasRenderingContext2D,
  sticky: YantraStickyNote
): { w: number; h: number } {
  const { w, h } = computeStickyLayout(ctx, sticky);
  return { w, h };
}

export function renderStickyCard(
  ctx: CanvasRenderingContext2D,
  sticky: YantraStickyNote,
  options: StickyRenderOptions = {}
): StickyBounds {
  const {
    isSelected = false,
    isDarkTheme = false,
    selectionColor = '#C84B31',
    inkColor = '#1C1E21',
    mutedColor = '#5C4033',
    updateBounds = true,
  } = options;

  const layout = computeStickyLayout(ctx, sticky);
  const { w, h, lines, lineHeight, totalTextH } = layout;
  const rx = sticky.x - w / 2;
  const ry = sticky.y - h / 2;
  const bounds: StickyBounds = { x: rx, y: ry, w, h };

  if (updateBounds) {
    sticky._bounds = bounds;
  }

  if (isSelected) {
    drawRoundedRect(ctx, rx - 4, ry - 4, w + 8, h + 8, 6);
    ctx.fillStyle = 'rgba(200, 75, 49, 0.18)';
    ctx.fill();
  }

  drawRoundedRect(ctx, rx, ry, w, h, 4);
  ctx.fillStyle = isDarkTheme ? '#1E293B' : '#FFFBEB';
  ctx.fill();
  ctx.lineWidth = isSelected ? 2 : 1.2;
  ctx.strokeStyle = isSelected ? selectionColor : sticky.accent || '#D49B35';
  ctx.stroke();

  ctx.fillStyle = sticky.accent || '#D49B35';
  ctx.fillRect(rx, ry, w, 5);

  ctx.font = '700 8px "Space Mono", monospace';
  ctx.fillStyle = mutedColor;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('NOTE', rx + STICKY_PAD, ry + 8);

  const topOffset = 14;
  const textLeft = rx + STICKY_PAD;
  const textRight = rx + w - STICKY_PAD;
  const textAreaW = textRight - textLeft;

  let startY = sticky.y + topOffset / 2 - totalTextH / 2 + lineHeight / 2;
  if (sticky.verticalAlign === 'top') {
    startY = ry + STICKY_PAD + topOffset + lineHeight / 2;
  } else if (sticky.verticalAlign === 'bottom') {
    startY = ry + h - STICKY_PAD - totalTextH + lineHeight / 2;
  }

  ctx.font = getStickyFontString(sticky);
  ctx.fillStyle = inkColor;
  ctx.textBaseline = 'middle';

  lines.forEach((lineObj, idx) => {
    const ly = startY + idx * lineHeight;
    const isLastLine = idx === lines.length - 1;
    const align = sticky.textAlign || 'left';

    if (align === 'left' || (align === 'justify' && (isLastLine || lineObj.words.length <= 1))) {
      ctx.textAlign = 'left';
      ctx.fillText(lineObj.text, textLeft, ly);
    } else if (align === 'right') {
      ctx.textAlign = 'right';
      ctx.fillText(lineObj.text, textRight, ly);
    } else if (align === 'justify' && lineObj.words.length > 1 && !isLastLine) {
      ctx.textAlign = 'left';
      const totalWordsWidth = lineObj.words.reduce((acc, wStr) => acc + ctx.measureText(wStr).width, 0);
      const gap = (textAreaW - totalWordsWidth) / (lineObj.words.length - 1);
      let cursorX = textLeft;
      for (const wStr of lineObj.words) {
        ctx.fillText(wStr, cursorX, ly);
        cursorX += ctx.measureText(wStr).width + gap;
      }
    } else {
      ctx.textAlign = 'center';
      ctx.fillText(lineObj.text, textLeft + textAreaW / 2, ly);
    }

    if (sticky.underline && lineObj.width > 0) {
      let ulStart = textLeft;
      let ulWidth = lineObj.width;
      if (align === 'center') ulStart = textLeft + (textAreaW - lineObj.width) / 2;
      else if (align === 'right') ulStart = textRight - lineObj.width;
      else if (align === 'justify' && !isLastLine && lineObj.words.length > 1) ulWidth = textAreaW;

      ctx.beginPath();
      ctx.moveTo(ulStart, ly + (sticky.fontSize || 14) * 0.45);
      ctx.lineTo(ulStart + ulWidth, ly + (sticky.fontSize || 14) * 0.45);
      ctx.strokeStyle = inkColor;
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
  });

  return bounds;
}
