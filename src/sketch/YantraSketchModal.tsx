import React, { useEffect, useRef, useState } from 'react';
import { createSketchPadController, type SketchPadController } from './YantraSketch.js';
import type { SketchStroke } from './types.js';

export interface YantraSketchModalProps {
  open: boolean;
  initialStrokes?: SketchStroke[];
  initialCaption?: string;
  penColors?: string[];
  onSave: (result: { strokes: SketchStroke[]; caption: string; accent: string }) => void;
  onCancel: () => void;
}

const DEFAULT_PEN_COLORS = ['#1C1E21', '#C84B31', '#4A6B5D', '#D49B35', '#002870'];

export const YantraSketchModal: React.FC<YantraSketchModalProps> = ({
  open,
  initialStrokes = [],
  initialCaption = '',
  penColors = DEFAULT_PEN_COLORS,
  onSave,
  onCancel,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const controllerRef = useRef<SketchPadController | null>(null);
  const [caption, setCaption] = useState(initialCaption);
  const [penColor, setPenColor] = useState(penColors[0] || '#1C1E21');
  const [penWidth, setPenWidth] = useState(2.2);

  useEffect(() => {
    if (!open) return;
    setCaption(initialCaption);
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctrl = createSketchPadController(canvas, {
      initialStrokes,
      initialColor: penColor,
      initialWidth: penWidth,
    });
    controllerRef.current = ctrl;
    return () => {
      ctrl.destroy();
      controllerRef.current = null;
    };
  }, [open, initialCaption, initialStrokes]);

  if (!open) return null;

  const handleColor = (hex: string) => {
    setPenColor(hex);
    controllerRef.current?.setColor(hex);
  };

  const handleWidth = (w: number) => {
    setPenWidth(w);
    controllerRef.current?.setWidth(w);
  };

  const handleCommit = () => {
    const strokes = controllerRef.current?.getStrokes() || [];
    onSave({ strokes, caption: caption.trim(), accent: penColor });
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9500,
        background: 'rgba(28, 30, 33, 0.55)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        style={{
          background: 'var(--surface-bg, #FAF8F4)',
          color: 'var(--graphite-ink, #1C1E21)',
          border: '1px solid var(--stone-border, #D5CBB8)',
          borderRadius: 10,
          width: '100%',
          maxWidth: 680,
          padding: 16,
          boxShadow: '0 20px 50px rgba(0,0,0,0.28)',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong style={{ fontSize: 16 }}>Freehand Sketch (Apple Pencil / Touch)</strong>
          <button type="button" onClick={onCancel} style={{ padding: '4px 10px', cursor: 'pointer' }}>
            ✕
          </button>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 8,
            padding: '8px 10px',
            borderRadius: 6,
            border: '1px solid var(--stone-border, #D5CBB8)',
            background: 'var(--canvas-bg, #F3EFE6)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {penColors.map((hex) => (
              <button
                key={hex}
                type="button"
                aria-label={`Ink ${hex}`}
                onClick={() => handleColor(hex)}
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: 4,
                  background: hex,
                  border: penColor === hex ? '2px solid #C84B31' : '1px solid rgba(0,0,0,0.25)',
                  cursor: 'pointer',
                }}
              />
            ))}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {[
              { label: 'Fine', w: 2.2 },
              { label: 'Med', w: 4.5 },
              { label: 'Bold', w: 8 },
            ].map((opt) => (
              <button
                key={opt.label}
                type="button"
                onClick={() => handleWidth(opt.w)}
                style={{
                  padding: '4px 8px',
                  borderRadius: 4,
                  border: '1px solid var(--stone-border, #D5CBB8)',
                  background: penWidth === opt.w ? '#1C1E21' : 'transparent',
                  color: penWidth === opt.w ? '#FFFFFF' : 'inherit',
                  cursor: 'pointer',
                  fontSize: 11,
                }}
              >
                {opt.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => controllerRef.current?.undo()}
              style={{ padding: '4px 8px', cursor: 'pointer', fontSize: 11 }}
            >
              ↶ Undo
            </button>
            <button
              type="button"
              onClick={() => controllerRef.current?.clear()}
              style={{ padding: '4px 8px', cursor: 'pointer', fontSize: 11 }}
            >
              Clear
            </button>
          </div>
        </div>

        <input
          type="text"
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
          placeholder="Optional sketch caption..."
          style={{
            width: '100%',
            padding: '8px 10px',
            borderRadius: 6,
            border: '1px solid var(--stone-border, #D5CBB8)',
            background: '#FFFFFF',
            color: '#1C1E21',
            fontSize: 13,
          }}
        />

        <canvas
          ref={canvasRef}
          width={640}
          height={360}
          style={{
            width: '100%',
            height: 340,
            borderRadius: 6,
            border: '1px solid var(--stone-border, #D5CBB8)',
            background: '#FFFFFF',
            touchAction: 'none',
            cursor: 'crosshair',
            display: 'block',
          }}
        />

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" onClick={onCancel} style={{ padding: '6px 12px', cursor: 'pointer' }}>
            Cancel
          </button>
          <button
            type="button"
            onClick={handleCommit}
            style={{
              padding: '6px 14px',
              background: '#C84B31',
              color: '#FFFFFF',
              border: 'none',
              borderRadius: 6,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Place Sketch
          </button>
        </div>
      </div>
    </div>
  );
};
