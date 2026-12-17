import React, { useMemo, useState } from 'react';
import {
  ANCHOR_GATE2_PRESET,
  createZipArchive,
  generateAppShellFiles,
  INDIC_PERSONA_PRESETS,
  PLATFORM_MODULES,
  resolveModuleDependencies,
  triggerZipDownload,
  YANTRA_THEME,
  type AppScaffoldManifest,
  type PersistenceDriverName,
  type PlatformModuleId,
} from '@yantra-sdk';
import { BrandMark } from '../components/BrandMark';

export const AppScaffolderPanel: React.FC = () => {
  const [manifest, setManifest] = useState<AppScaffoldManifest>(ANCHOR_GATE2_PRESET);
  const [safeOverlayMode, setSafeOverlayMode] = useState<boolean>(true);
  const [draggedModule, setDraggedModule] = useState<PlatformModuleId | null>(null);
  const [exportNotice, setExportNotice] = useState<string>('');

  const resolution = useMemo(
    () => resolveModuleDependencies(manifest.selectedModules),
    [manifest.selectedModules]
  );

  function toggleModule(modId: PlatformModuleId): void {
    setManifest((prev) => {
      const exists = prev.selectedModules.indexOf(modId) >= 0;
      const nextMods = exists
        ? prev.selectedModules.filter((m) => m !== modId)
        : prev.selectedModules.concat([modId]);
      return { ...prev, selectedModules: nextMods };
    });
  }

  function handleExportZip(): void {
    const files = generateAppShellFiles(manifest, {
      safeExistingRepoOverlay: safeOverlayMode,
    });
    const bytes = createZipArchive(files);
    const slug = manifest.repoSlug.trim().toLowerCase().replace(/[^a-z0-9-]/g, '-') || 'app';
    const zipName = `${slug}-gate2-shell-repo.zip`;
    triggerZipDownload(zipName, bytes);
    setExportNotice(
      `Downloaded ${zipName} (${files.length} files, ${(bytes.byteLength / 1024).toFixed(1)} KB). ${
        safeOverlayMode
          ? `Safe Existing-Repo Overlay ON: ${manifest.preserveConfigFileName} and .github/* left untouched.`
          : 'Full New-Repo Bootstrap included.'
      }`
    );
  }

  const cardStyle: React.CSSProperties = {
    padding: 16,
    borderRadius: 10,
    border: `1px solid ${YANTRA_THEME.border}`,
    borderTop: `3px solid ${YANTRA_THEME.agni}`,
    background: YANTRA_THEME.shweta,
    display: 'grid',
    gap: 10,
    alignContent: 'start',
  };

  const inputStyle: React.CSSProperties = {
    width: '100%',
    padding: '8px 10px',
    borderRadius: 7,
    border: `1px solid ${YANTRA_THEME.borderStrong}`,
    background: '#FFFFFF',
    color: YANTRA_THEME.masi,
    fontFamily: YANTRA_THEME.serifFont,
    fontSize: 14,
  };

  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(310px, 1fr))',
        gap: 16,
      }}
    >
      <section style={cardStyle}>
        <h3 style={{ margin: 0, fontSize: 20 }}>1. Reusable Module Palette</h3>
        <p style={{ margin: 0, fontSize: 13.5, color: YANTRA_THEME.mutedText }}>
          Drag onto the center Blueprint (or tap <strong>+</strong> on Pixel Fold). Transitive
          dependencies auto-wire automatically.
        </p>
        <div style={{ display: 'grid', gap: 8, maxHeight: 580, overflowY: 'auto' }}>
          {PLATFORM_MODULES.map((mod) => {
            const isExplicit = resolution.explicit.indexOf(mod.id) >= 0;
            const autoEntry = resolution.autoWired.find((a) => a.id === mod.id);
            return (
              <div
                key={mod.id}
                draggable
                onDragStart={() => setDraggedModule(mod.id)}
                onDragEnd={() => setDraggedModule(null)}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  gap: 8,
                  padding: '10px 11px',
                  borderRadius: 8,
                  border: `1px solid ${isExplicit || autoEntry ? YANTRA_THEME.rudraksha : YANTRA_THEME.border}`,
                  background: isExplicit || autoEntry ? YANTRA_THEME.vibhuti : '#FFFFFF',
                  cursor: 'grab',
                }}
              >
                <div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: 14.5 }}>{mod.title}</strong>
                    <span style={{ fontFamily: YANTRA_THEME.monoFont, fontSize: 10, color: YANTRA_THEME.rudraksha }}>
                      {mod.phase.replace('_last_leg', '')}
                    </span>
                  </div>
                  <div style={{ fontSize: 12.5, color: YANTRA_THEME.mutedText, marginTop: 3 }}>
                    {mod.summary}
                  </div>
                  {autoEntry && (
                    <div style={{ fontFamily: YANTRA_THEME.monoFont, fontSize: 10, color: YANTRA_THEME.agni, marginTop: 4 }}>
                      Auto-wired by: {autoEntry.requiredBy.join(', ')}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => toggleModule(mod.id)}
                  style={{
                    padding: '4px 9px',
                    borderRadius: 6,
                    border: `1px solid ${YANTRA_THEME.borderStrong}`,
                    background: isExplicit ? YANTRA_THEME.agni : YANTRA_THEME.shweta,
                    color: isExplicit ? '#FFFFFF' : YANTRA_THEME.masi,
                    fontFamily: YANTRA_THEME.monoFont,
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  {isExplicit ? '✕' : '+'}
                </button>
              </div>
            );
          })}
        </div>
      </section>

      <section
        style={{
          ...cardStyle,
          outline: draggedModule ? `2px dashed ${YANTRA_THEME.agni}` : 'none',
        }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (draggedModule && manifest.selectedModules.indexOf(draggedModule) < 0) {
            toggleModule(draggedModule);
          }
          setDraggedModule(null);
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <h3 style={{ margin: 0, fontSize: 20 }}>
            2. Wired Blueprint ({resolution.finalOrdered.length} Modules)
          </h3>
          <button
            type="button"
            onClick={() => setManifest(ANCHOR_GATE2_PRESET)}
            style={{
              padding: '5px 10px',
              borderRadius: 7,
              border: `1px solid ${YANTRA_THEME.borderStrong}`,
              background: '#FFFFFF',
              fontFamily: YANTRA_THEME.monoFont,
              fontSize: 11,
              cursor: 'pointer',
            }}
          >
            Reset Anchor Gate 2 Preset
          </button>
        </div>

        <div
          style={{
            padding: 16,
            borderRadius: 9,
            background: '#FAF8F3',
            border: `1px solid ${YANTRA_THEME.border}`,
          }}
        >
          <BrandMark title={manifest.appName || 'ANCHOR'} subtitle={manifest.tagline} size="lg" />
        </div>

        <div style={{ display: 'grid', gap: 7 }}>
          {resolution.finalOrdered.map((id) => {
            const spec = PLATFORM_MODULES.find((m) => m.id === id);
            const auto = resolution.autoWired.find((a) => a.id === id);
            if (!spec) return null;
            return (
              <div
                key={id}
                style={{
                  padding: '8px 11px',
                  borderRadius: 7,
                  background: YANTRA_THEME.vibhuti,
                  fontSize: 13.5,
                }}
              >
                <strong style={{ color: YANTRA_THEME.sage }}>✓</strong>{' '}
                <strong>{spec.title}</strong>
                {auto && (
                  <span style={{ fontFamily: YANTRA_THEME.monoFont, fontSize: 10.5, color: YANTRA_THEME.rudraksha }}>
                    {' '}
                    (auto-wired for {auto.requiredBy.join(', ')})
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <section style={cardStyle}>
        <h3 style={{ margin: 0, fontSize: 20 }}>3. Manifest &amp; Shell Deliverable</h3>

        <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
          <strong>Application Name (Typographic BrandMark)</strong>
          <input
            style={inputStyle}
            value={manifest.appName}
            onChange={(e) => setManifest({ ...manifest, appName: e.target.value })}
          />
        </label>

        <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
          <strong>GitHub Repo Slug</strong>
          <input
            style={inputStyle}
            value={manifest.repoSlug}
            onChange={(e) => setManifest({ ...manifest, repoSlug: e.target.value })}
          />
        </label>

        <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
          <strong>Subtitle / Mandate</strong>
          <input
            style={inputStyle}
            value={manifest.tagline}
            onChange={(e) => setManifest({ ...manifest, tagline: e.target.value })}
          />
        </label>

        <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
          <strong>Default Persistence Driver</strong>
          <select
            style={inputStyle}
            value={manifest.defaultDriver}
            onChange={(e) =>
              setManifest({ ...manifest, defaultDriver: e.target.value as PersistenceDriverName })
            }
          >
            <option value="drive_json">Google Drive JSON (Two-Gate Vault)</option>
            <option value="onedrive_json">Microsoft OneDrive Graph JSON</option>
            <option value="indexeddb">Browser IndexedDB</option>
            <option value="memory">Ephemeral In-Memory</option>
          </select>
        </label>

        <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
          <strong>Default Indic Persona</strong>
          <select
            style={inputStyle}
            value={manifest.defaultPersonaId}
            onChange={(e) => setManifest({ ...manifest, defaultPersonaId: e.target.value })}
          >
            {INDIC_PERSONA_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.gender}) — {p.inspiration}
              </option>
            ))}
          </select>
        </label>

        <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13 }}>
          <input
            type="checkbox"
            checked={safeOverlayMode}
            onChange={(e) => setSafeOverlayMode(e.target.checked)}
          />
          <span>
            Safe Existing-Repo Overlay (preserves live <code>{manifest.preserveConfigFileName}</code>{' '}
            &amp; <code>.github/*</code>)
          </span>
        </label>

        <button
          type="button"
          onClick={handleExportZip}
          style={{
            padding: '10px 14px',
            borderRadius: 8,
            border: `1px solid ${YANTRA_THEME.agniDark}`,
            background: YANTRA_THEME.agni,
            color: '#FFFFFF',
            fontFamily: YANTRA_THEME.serifFont,
            fontSize: 15,
            fontWeight: 700,
            cursor: 'pointer',
          }}
        >
          ↓ Generate &amp; Download {manifest.repoSlug.toLowerCase()}-gate2-shell-repo.zip
        </button>

        {exportNotice && (
          <div
            style={{
              padding: 10,
              borderRadius: 8,
              background: YANTRA_THEME.vibhuti,
              fontFamily: YANTRA_THEME.monoFont,
              fontSize: 11,
            }}
          >
            {exportNotice}
          </div>
        )}
      </section>
    </div>
  );
};
