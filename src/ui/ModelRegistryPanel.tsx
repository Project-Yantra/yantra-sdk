import React, { useEffect, useState } from 'react';
import { VaultManager } from '../vault/VaultManager.js';
import { ApiProtocol, GlobalModelCatalog, ModelTier } from '../types.js';
import { YANTRA_THEME, YantraSealMark } from './YantraBrand.js';

export interface ModelRegistryPanelProps {
  vaultManager: VaultManager;
  /** Optional override to expose manual custom model form (locked to false by default — use Yantra Kosh Admin) */
  allowCustomModels?: boolean;
  onRegistryChange?: () => void;
}

export const ModelRegistryPanel: React.FC<ModelRegistryPanelProps> = ({
  vaultManager,
  allowCustomModels = false,
  onRegistryChange,
}) => {
  const [catalog, setCatalog] = useState<GlobalModelCatalog | null>(() =>
    vaultManager.getCachedCatalog()
  );
  const [isLoading, setIsLoading] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [tick, setTick] = useState(0);

  // Custom model form (only shown when allowCustomModels={true})
  const [customLabId] = useState('custom');
  const [customLabName, setCustomLabName] = useState('Custom Endpoint');
  const [customBaseUrl, setCustomBaseUrl] = useState('');
  const [customProtocol, setCustomProtocol] = useState<ApiProtocol>('openai-compatible');
  const [customModelId, setCustomModelId] = useState('');
  const [customModelLabel, setCustomModelLabel] = useState('');
  const [customTier, setCustomTier] = useState<ModelTier>('standard');

  const refreshCatalog = async (force = false) => {
    setIsLoading(true);
    try {
      const loaded = await vaultManager.fetchGlobalCatalog(force);
      setCatalog(loaded);
      setTick((t) => t + 1);
      onRegistryChange?.();
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (!catalog) {
      void refreshCatalog(false);
    }
  }, []);

  const selectedSet = new Set(vaultManager.getSelectedModelIds());
  const overrides = vaultManager.getModelOverrides();
  const configuredLabs = new Set(vaultManager.getConfiguredLabIds());

  const handleToggle = (modelId: string, currentlySelected: boolean) => {
    vaultManager.toggleModelEnabled(modelId, !currentlySelected);
    setTick((t) => t + 1);
    onRegistryChange?.();
  };

  const handleAddCustom = () => {
    if (!customModelId.trim() || !customModelLabel.trim()) return;
    vaultManager.addCustomModel({
      labId: customLabId.trim() || 'custom',
      labName: customLabName.trim() || 'Custom',
      baseUrl: customBaseUrl.trim(),
      protocol: customProtocol,
      model: {
        id: customModelId.trim(),
        label: customModelLabel.trim(),
        tier: customTier,
        capabilities: ['chat', 'reasoning', 'audio', 'transcription'],
        enabled: true,
      },
    });
    setCustomModelId('');
    setCustomModelLabel('');
    setShowAddForm(false);
    setTick((t) => t + 1);
    onRegistryChange?.();
  };

  const btnStyle: React.CSSProperties = {
    padding: '7px 12px',
    borderRadius: '7px',
    border: `1px solid ${YANTRA_THEME.borderStrong}`,
    background: YANTRA_THEME.shweta,
    color: YANTRA_THEME.masi,
    fontFamily: YANTRA_THEME.serifFont,
    fontSize: '14px',
    fontWeight: 600,
    cursor: 'pointer',
  };

  const primaryBtnStyle: React.CSSProperties = {
    ...btnStyle,
    background: `linear-gradient(180deg, ${YANTRA_THEME.kesari} 0%, ${YANTRA_THEME.agni} 100%)`,
    borderColor: YANTRA_THEME.agniDark,
    color: YANTRA_THEME.shweta,
  };

  const inputStyle: React.CSSProperties = {
    padding: '8px 10px',
    borderRadius: '7px',
    border: `1px solid ${YANTRA_THEME.borderStrong}`,
    background: YANTRA_THEME.shweta,
    color: YANTRA_THEME.masi,
    fontFamily: YANTRA_THEME.serifFont,
    fontSize: '14.5px',
  };

  return (
    <section
      key={tick}
      style={{
        padding: '18px',
        borderRadius: '10px',
        border: `1px solid ${YANTRA_THEME.border}`,
        borderTop: `3px solid ${YANTRA_THEME.agni}`,
        background: YANTRA_THEME.shweta,
        color: YANTRA_THEME.masi,
        fontFamily: YANTRA_THEME.serifFont,
        display: 'grid',
        gap: '14px',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '11px' }}>
          <YantraSealMark size={30} />
          <div>
            <div
              style={{
                fontFamily: YANTRA_THEME.monoFont,
                fontSize: '10px',
                letterSpacing: '0.1em',
                color: YANTRA_THEME.rudraksha,
              }}
            >
              YANTRA KOSH · CURATED REGISTRY
            </div>
            <h3
              style={{
                margin: 0,
                fontFamily: YANTRA_THEME.serifFont,
                fontSize: '21px',
                fontWeight: 700,
                color: YANTRA_THEME.masi,
              }}
            >
              Model Registry
            </h3>
            <div style={{ fontSize: '13.5px', color: YANTRA_THEME.rudraksha }}>
              Live catalog synced from Yantra Kosh · Toggle models on/off for your workspace.
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button type="button" style={btnStyle} onClick={() => void refreshCatalog(true)} disabled={isLoading}>
            {isLoading ? 'Syncing...' : '↻ Refresh Catalog'}
          </button>
          {allowCustomModels && (
            <button
              type="button"
              style={primaryBtnStyle}
              onClick={() => setShowAddForm((s) => !s)}
            >
              {showAddForm ? 'Cancel' : '+ Add Custom Model'}
            </button>
          )}
        </div>
      </div>

      {allowCustomModels && showAddForm && (
        <div
          style={{
            padding: '12px',
            borderRadius: '8px',
            border: `1px solid ${YANTRA_THEME.border}`,
            background: YANTRA_THEME.vibhuti,
            display: 'grid',
            gap: '8px',
          }}
        >
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
            <input
              type="text"
              value={customLabName}
              onChange={(e) => setCustomLabName(e.target.value)}
              placeholder="Provider Name (e.g. Local Ollama)"
              style={inputStyle}
            />
            <select
              value={customProtocol}
              onChange={(e) => setCustomProtocol(e.target.value as ApiProtocol)}
              style={inputStyle}
            >
              <option value="openai-compatible">OpenAI-Compatible</option>
              <option value="google-gemini">Google Gemini</option>
              <option value="anthropic">Anthropic</option>
              <option value="sarvam">Sarvam</option>
              <option value="local">Local / On-Device</option>
            </select>
          </div>
          <input
            type="text"
            value={customBaseUrl}
            onChange={(e) => setCustomBaseUrl(e.target.value)}
            placeholder="Base URL (optional for local)"
            style={{ ...inputStyle, fontFamily: YANTRA_THEME.monoFont, fontSize: '12px' }}
          />
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: '8px' }}>
            <input
              type="text"
              value={customModelId}
              onChange={(e) => setCustomModelId(e.target.value)}
              placeholder="Model ID (e.g. gemma-4-26b)"
              style={{ ...inputStyle, fontFamily: YANTRA_THEME.monoFont, fontSize: '12px' }}
            />
            <input
              type="text"
              value={customModelLabel}
              onChange={(e) => setCustomModelLabel(e.target.value)}
              placeholder="Display Label"
              style={inputStyle}
            />
            <select
              value={customTier}
              onChange={(e) => setCustomTier(e.target.value as ModelTier)}
              style={inputStyle}
            >
              <option value="flagship">Flagship</option>
              <option value="standard">Standard</option>
              <option value="fast">Fast</option>
            </select>
          </div>
          <button
            type="button"
            onClick={handleAddCustom}
            style={primaryBtnStyle}
          >
            Save Custom Model
          </button>
        </div>
      )}

      <div style={{ display: 'grid', gap: '10px' }}>
        {(catalog?.labs || []).map((lab) => {
          const hasKey =
            lab.protocol === 'local' ||
            configuredLabs.has(lab.id) ||
            vaultManager.hasProviderKey(lab.id);
          return (
            <div
              key={lab.id}
              style={{
                padding: '12px 14px',
                borderRadius: '8px',
                border: `1px solid ${YANTRA_THEME.border}`,
                background: YANTRA_THEME.vibhuti,
                display: 'grid',
                gap: '8px',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                <strong style={{ fontSize: '16px', color: YANTRA_THEME.masi }}>{lab.name}</strong>
                <span
                  style={{
                    fontFamily: YANTRA_THEME.monoFont,
                    fontSize: '10px',
                    letterSpacing: '0.05em',
                    color: hasKey ? YANTRA_THEME.sage : YANTRA_THEME.mutedText,
                  }}
                >
                  {lab.protocol === 'local'
                    ? '● LOCAL'
                    : hasKey
                    ? '● KEY ACTIVE'
                    : '○ NO KEY IN VAULT'}
                </span>
              </div>

              <div style={{ display: 'grid', gap: '6px' }}>
                {lab.models.filter((m) => m.enabled).map((m) => {
                  const isSelected = selectedSet.has(m.id);
                  return (
                    <div
                      key={m.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '10px',
                        padding: '8px 10px',
                        borderRadius: '7px',
                        background: YANTRA_THEME.shweta,
                        border: `1px solid ${isSelected ? YANTRA_THEME.chandan : YANTRA_THEME.borderSubtle}`,
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: '15px', fontWeight: 600, color: YANTRA_THEME.masi }}>
                          {m.label}
                        </div>
                        <div
                          style={{
                            fontFamily: YANTRA_THEME.monoFont,
                            fontSize: '10px',
                            color: YANTRA_THEME.rudraksha,
                            marginTop: '2px',
                          }}
                        >
                          {m.id} · {String(m.tier).toUpperCase()} · {m.capabilities.join(', ')}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleToggle(m.id, isSelected)}
                        style={{
                          padding: '4px 11px',
                          borderRadius: '999px',
                          border: isSelected
                            ? `1px solid ${YANTRA_THEME.sage}`
                            : `1px solid ${YANTRA_THEME.borderStrong}`,
                          background: isSelected ? '#EEF5EF' : YANTRA_THEME.vibhuti,
                          color: isSelected ? YANTRA_THEME.sage : YANTRA_THEME.mutedText,
                          fontFamily: YANTRA_THEME.monoFont,
                          fontSize: '10.5px',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        {isSelected ? 'ON' : 'OFF'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}

        {overrides.customModels.length > 0 && (
          <div
            style={{
              padding: '12px 14px',
              borderRadius: '8px',
              border: `1px solid ${YANTRA_THEME.border}`,
              background: YANTRA_THEME.vibhuti,
              display: 'grid',
              gap: '6px',
            }}
          >
            <strong style={{ fontSize: '16px', color: YANTRA_THEME.masi }}>Custom Models</strong>
            {overrides.customModels.map((c) => {
              const isSelected = selectedSet.has(c.model.id);
              return (
                <div
                  key={c.model.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '8px 10px',
                    borderRadius: '7px',
                    background: YANTRA_THEME.shweta,
                    border: `1px solid ${YANTRA_THEME.borderSubtle}`,
                  }}
                >
                  <div>
                    <div style={{ fontSize: '15px', fontWeight: 600, color: YANTRA_THEME.masi }}>
                      {c.labName} — {c.model.label}
                    </div>
                    <div style={{ fontFamily: YANTRA_THEME.monoFont, fontSize: '10px', color: YANTRA_THEME.rudraksha }}>
                      {c.model.id} · {c.protocol}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleToggle(c.model.id, isSelected)}
                    style={{
                      padding: '4px 11px',
                      borderRadius: '999px',
                      border: isSelected
                        ? `1px solid ${YANTRA_THEME.sage}`
                        : `1px solid ${YANTRA_THEME.borderStrong}`,
                      background: isSelected ? '#EEF5EF' : YANTRA_THEME.vibhuti,
                      color: isSelected ? YANTRA_THEME.sage : YANTRA_THEME.mutedText,
                      fontFamily: YANTRA_THEME.monoFont,
                      fontSize: '10.5px',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    {isSelected ? 'ON' : 'OFF'}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};
