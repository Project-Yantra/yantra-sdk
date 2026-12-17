import React, { useState } from 'react';
import {
  INDIC_PERSONA_PRESETS,
  YANTRA_THEME,
  type AgentPersonaConfig,
  type ShellBrandSkin,
} from '@yantra-sdk';
import { BrandMark } from './BrandMark';

type ViewportMode = 'desktop' | 'fold_unfolded' | 'fold_folded';

const PILLARS = [
  { id: 'brief', label: '1. Vision & Brief', state: 'locked' },
  { id: 'compute', label: '2. Compute', state: 'locked' },
  { id: 'network', label: '3. Fabric', state: 'active' },
  { id: 'mdc', label: '4. Thermal & MDC', state: 'ripple' },
  { id: 'storage', label: '5. Storage', state: 'locked' },
  { id: 'opt', label: '6. Perf & Opt', state: 'pending' },
  { id: 'comm', label: '7. Commercials', state: 'pending' },
] as const;

export const SpatialShellPreview: React.FC<{ persona: AgentPersonaConfig }> = ({ persona }) => {
  const [viewport, setViewport] = useState<ViewportMode>('fold_unfolded');
  const [skin, setSkin] = useState<ShellBrandSkin>('corporate');
  const [stageIdx, setStageIdx] = useState<number>(1);
  const [canvasTab, setCanvasTab] = useState<'Baseline' | 'Meeting 3 Delta'>('Baseline');
  const [focusedPillar, setFocusedPillar] = useState<string>('network');
  const [drawer, setDrawer] = useState<'none' | 'params' | 'bom' | 'memory'>('none');
  const [mobileVoiceOpen, setMobileVoiceOpen] = useState<boolean>(false);
  const [roomMode, setRoomMode] = useState<'hands_free' | 'push_to_talk'>('hands_free');

  const maxWidthMap: Record<ViewportMode, string> = {
    desktop: '100%',
    fold_unfolded: '880px',
    fold_folded: '410px',
  };

  const stages = ['1. Brief', '2. Shape', '3. Blueprints', '4. Commercials', '5. Freeze'];
  const accentColor = skin === 'corporate' ? YANTRA_THEME.agni : YANTRA_THEME.rudraksha;

  const chipBtn = (active: boolean): React.CSSProperties => ({
    padding: '6px 11px',
    borderRadius: 8,
    border: `1px solid ${active ? accentColor : YANTRA_THEME.borderStrong}`,
    background: active ? accentColor : YANTRA_THEME.shweta,
    color: active ? '#FFFFFF' : YANTRA_THEME.masi,
    fontFamily: YANTRA_THEME.monoFont,
    fontSize: 11,
    fontWeight: 700,
    cursor: 'pointer',
  });

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 10,
          flexWrap: 'wrap',
          padding: '10px 12px',
          borderRadius: 8,
          background: YANTRA_THEME.vibhuti,
          border: `1px solid ${YANTRA_THEME.border}`,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <span style={{ fontFamily: YANTRA_THEME.monoFont, fontSize: 11, fontWeight: 700 }}>
            VIEWPORT SIMULATOR:
          </span>
          <button type="button" style={chipBtn(viewport === 'desktop')} onClick={() => setViewport('desktop')}>
            Desktop Wide
          </button>
          <button type="button" style={chipBtn(viewport === 'fold_unfolded')} onClick={() => setViewport('fold_unfolded')}>
            Pixel Fold Unfolded
          </button>
          <button type="button" style={chipBtn(viewport === 'fold_folded')} onClick={() => setViewport('fold_folded')}>
            Pixel Fold Folded
          </button>
        </div>

        <button
          type="button"
          style={chipBtn(false)}
          onClick={() => setSkin(skin === 'corporate' ? 'client_white_label' : 'corporate')}
        >
          Skin: {skin === 'corporate' ? 'Corporate' : 'Client White-Label'}
        </button>
      </div>

      <div
        style={{
          width: '100%',
          maxWidth: maxWidthMap[viewport],
          margin: '0 auto',
          border: `2px solid ${YANTRA_THEME.masi}`,
          borderRadius: 12,
          overflow: 'hidden',
          background: YANTRA_THEME.shweta,
        }}
      >
        <div
          style={{
            background: YANTRA_THEME.masi,
            color: YANTRA_THEME.shweta,
            padding: '10px 14px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 10,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <BrandMark title="ANCHOR" size="sm" inverted />
            <span
              style={{
                fontFamily: YANTRA_THEME.monoFont,
                fontSize: 10.5,
                padding: '3px 8px',
                borderRadius: 999,
                background: 'rgba(250,248,243,0.12)',
              }}
            >
              Case: DoNER Regional AI
            </span>
            {(['Baseline', 'Meeting 3 Delta'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setCanvasTab(tab)}
                style={{
                  fontFamily: YANTRA_THEME.monoFont,
                  fontSize: 10.5,
                  padding: '4px 9px',
                  borderRadius: 999,
                  border: '1px solid rgba(250,248,243,0.25)',
                  background: canvasTab === tab ? YANTRA_THEME.rudraksha : 'transparent',
                  color: YANTRA_THEME.shweta,
                  cursor: 'pointer',
                }}
              >
                {tab}
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
            {stages.map((st, idx) => (
              <button
                key={st}
                type="button"
                onClick={() => setStageIdx(idx)}
                style={{
                  fontFamily: YANTRA_THEME.monoFont,
                  fontSize: 10.5,
                  padding: '4px 8px',
                  borderRadius: 999,
                  border: `1px solid ${stageIdx === idx ? accentColor : 'rgba(250,248,243,0.22)'}`,
                  background: stageIdx === idx ? accentColor : 'transparent',
                  color: '#FFFFFF',
                  cursor: 'pointer',
                }}
              >
                {st}
              </button>
            ))}
          </div>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: viewport === 'fold_folded' ? '1fr' : '305px 1fr',
            gap: 12,
            padding: 12,
          }}
        >
          {(viewport !== 'fold_folded' || mobileVoiceOpen) && (
            <div
              style={{
                background: '#FFFFFF',
                border: `1px solid ${YANTRA_THEME.border}`,
                borderRadius: 10,
                padding: 14,
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: 12,
              }}
            >
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                  <strong style={{ fontSize: 16 }}>{persona.name}</strong>
                  <span style={{ fontFamily: YANTRA_THEME.monoFont, fontSize: 10.5 }}>
                    {persona.gender} &middot; Live 1
                  </span>
                </div>

                <div
                  style={{
                    background: YANTRA_THEME.shweta,
                    border: `1px solid ${YANTRA_THEME.border}`,
                    borderRadius: 8,
                    padding: 10,
                    marginBottom: 10,
                    fontSize: 13.5,
                  }}
                >
                  <div style={{ fontFamily: YANTRA_THEME.monoFont, fontSize: 10, color: YANTRA_THEME.rudraksha }}>
                    VISION THESIS (SPREAD 1)
                  </div>
                  <p style={{ margin: '6px 0 0', lineHeight: 1.45 }}>
                    Regional AI Economy anchored on Citizen Language Portals + Startup Compute
                    Commons + Applied University Fellowships.
                  </p>
                </div>

                <div
                  style={{
                    background: YANTRA_THEME.shweta,
                    border: `1px solid ${YANTRA_THEME.border}`,
                    borderRadius: 8,
                    padding: 10,
                    fontSize: 13.5,
                  }}
                >
                  <div style={{ fontFamily: YANTRA_THEME.monoFont, fontSize: 10, color: YANTRA_THEME.rudraksha }}>
                    ACTIVE TRADE-OFF &middot; FABRIC
                  </div>
                  <p style={{ margin: '6px 0 8px', lineHeight: 1.45 }}>
                    <strong>4-Rail Balanced RoCEv2</strong> protects disaggregated Prefill-Decode
                    latency at lower CapEx than 8-Rail IB.
                  </p>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button type="button" style={chipBtn(true)}>
                      Accept 4-Rail
                    </button>
                    <button type="button" style={chipBtn(false)} onClick={() => setCanvasTab('Meeting 3 Delta')}>
                      Branch Option
                    </button>
                  </div>
                </div>
              </div>

              <div>
                <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
                  <button type="button" style={chipBtn(roomMode === 'hands_free')} onClick={() => setRoomMode('hands_free')}>
                    Hands-Free
                  </button>
                  <button type="button" style={chipBtn(roomMode === 'push_to_talk')} onClick={() => setRoomMode('push_to_talk')}>
                    Push-to-Talk
                  </button>
                </div>
                <div
                  style={{
                    background: YANTRA_THEME.masi,
                    color: YANTRA_THEME.shweta,
                    padding: '9px 10px',
                    borderRadius: 8,
                    textAlign: 'center',
                    fontSize: 12.5,
                  }}
                >
                  Speak freely with {persona.name} ({INDIC_PERSONA_PRESETS.length} Indic presets)
                </div>
              </div>
            </div>
          )}

          <div
            style={{
              background: '#FFFFFF',
              border: `1px solid ${YANTRA_THEME.border}`,
              borderRadius: 10,
              padding: 14,
            }}
          >
            {viewport === 'fold_folded' && (
              <button
                type="button"
                style={{ ...chipBtn(true), marginBottom: 10 }}
                onClick={() => setMobileVoiceOpen(!mobileVoiceOpen)}
              >
                {mobileVoiceOpen ? 'Hide Voice Dock' : `Open Voice Dock (${persona.name})`}
              </button>
            )}

            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
              {PILLARS.map((p) => {
                const bg =
                  p.state === 'locked'
                    ? '#EBF5EE'
                    : p.state === 'ripple'
                      ? '#FDF1E8'
                      : YANTRA_THEME.shweta;
                const fg =
                  p.state === 'locked'
                    ? YANTRA_THEME.sage
                    : p.state === 'ripple'
                      ? accentColor
                      : YANTRA_THEME.masi;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setFocusedPillar(p.id)}
                    style={{
                      fontFamily: YANTRA_THEME.monoFont,
                      fontSize: 10.5,
                      padding: '4px 8px',
                      borderRadius: 999,
                      border: `1px solid ${focusedPillar === p.id ? YANTRA_THEME.masi : YANTRA_THEME.border}`,
                      background: bg,
                      color: fg,
                      fontWeight: focusedPillar === p.id ? 700 : 400,
                      cursor: 'pointer',
                    }}
                  >
                    {p.label}{' '}
                    {p.state === 'locked' ? '✓' : p.state === 'ripple' ? '⚠' : p.state === 'active' ? '●' : '○'}
                  </button>
                );
              })}
            </div>

            <div
              style={{
                background: YANTRA_THEME.shweta,
                border: `1px solid ${YANTRA_THEME.border}`,
                borderRadius: 10,
                padding: 14,
              }}
            >
              <div style={{ fontFamily: YANTRA_THEME.monoFont, fontSize: 10.5, color: YANTRA_THEME.rudraksha }}>
                CANVAS: {canvasTab.toUpperCase()} &middot; FOCUS: {focusedPillar.toUpperCase()}
              </div>
              <h3 style={{ margin: '4px 0 10px', fontSize: 21, fontWeight: 600 }}>
                32-GPU Sovereign Cluster &middot; 4-Rail Balanced RoCEv2
              </h3>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
                {[
                  { label: 'IT Envelope', value: '51.4 kW' },
                  { label: 'Seismic Stance', value: 'IS 1893 Zone V' },
                  { label: 'Serving Uplift', value: '2.15x (FP8)' },
                ].map((m) => (
                  <div
                    key={m.label}
                    style={{
                      background: '#FFFFFF',
                      border: `1px solid ${YANTRA_THEME.border}`,
                      borderRadius: 8,
                      padding: 9,
                    }}
                  >
                    <div style={{ fontSize: 12, color: YANTRA_THEME.mutedText }}>{m.label}</div>
                    <strong style={{ fontFamily: YANTRA_THEME.monoFont, fontSize: 13.5 }}>{m.value}</strong>
                  </div>
                ))}
              </div>

              <svg
                viewBox="0 0 460 106"
                style={{
                  width: '100%',
                  height: 'auto',
                  background: '#FAF8F3',
                  border: `1px solid ${YANTRA_THEME.border}`,
                  borderRadius: 8,
                  marginTop: 12,
                }}
              >
                <rect x="16" y="16" width="120" height="74" rx="6" fill="#EFECE4" stroke="#5C4033" />
                <text x="76" y="46" textAnchor="middle" fontSize="11" fill="#1C1E21" fontWeight="bold">
                  4x 8-GPU Nodes
                </text>
                <text x="76" y="64" textAnchor="middle" fontSize="9" fill="#5C4033">
                  32 GPUs · 42 kW Air
                </text>
                <line x1="136" y1="53" x2="180" y2="53" stroke={accentColor} strokeWidth="2" />
                <rect x="180" y="16" width="115" height="74" rx="6" fill="#FFFFFF" stroke={accentColor} strokeWidth="1.6" />
                <text x="237" y="46" textAnchor="middle" fontSize="11" fill="#1C1E21" fontWeight="bold">
                  4-Rail RoCEv2
                </text>
                <text x="237" y="64" textAnchor="middle" fontSize="9" fill={accentColor}>
                  Leaf/Spine · 5.8 kW
                </text>
                <line x1="295" y1="53" x2="336" y2="53" stroke="#5C4033" strokeWidth="2" />
                <rect x="336" y="16" width="108" height="74" rx="6" fill="#EFECE4" stroke="#5C4033" />
                <text x="390" y="46" textAnchor="middle" fontSize="11" fill="#1C1E21" fontWeight="bold">
                  G3.5 + G4 RDMA
                </text>
                <text x="390" y="64" textAnchor="middle" fontSize="9" fill="#5C4033">
                  370 TB · 3.6 kW
                </text>
              </svg>

              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 12 }}>
                <button type="button" style={chipBtn(drawer === 'params')} onClick={() => setDrawer('params')}>
                  Parameters Drawer
                </button>
                <button type="button" style={chipBtn(drawer === 'bom')} onClick={() => setDrawer('bom')}>
                  Inspect BOM (Layer 2)
                </button>
                <button type="button" style={chipBtn(drawer === 'memory')} onClick={() => setDrawer('memory')}>
                  Meeting 1-3 Ledger
                </button>
              </div>
            </div>

            {drawer !== 'none' && (
              <div
                style={{
                  marginTop: 12,
                  padding: 12,
                  borderRadius: 8,
                  background: YANTRA_THEME.vibhuti,
                  borderLeft: `3px solid ${accentColor}`,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong>
                    Layer-2 On-Demand Drawer:{' '}
                    {drawer === 'params'
                      ? 'Engineering Parameters'
                      : drawer === 'bom'
                        ? 'Sourcing Tier BOM'
                        : 'Scoped Deal Memory'}
                  </strong>
                  <button type="button" style={chipBtn(false)} onClick={() => setDrawer('none')}>
                    Collapse
                  </button>
                </div>
                <p style={{ margin: '6px 0 0', fontSize: 13.5, lineHeight: 1.5 }}>
                  Raw overrides, multi-line BOMs, and 12-month cash-trough tables stay tucked inside
                  this on-demand drawer so the main executive conversation surface stays calm and focused.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
