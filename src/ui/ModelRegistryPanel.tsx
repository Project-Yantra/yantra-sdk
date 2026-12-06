import React, { useEffect, useState } from 'react';
import { VaultManager } from '../vault/VaultManager.js';
import { ApiProtocol, GlobalModelCatalog, ModelTier } from '../types.js';

export interface ModelRegistryPanelProps {
  vaultManager: VaultManager;
  onRegistryChange?: () => void;
}

export const ModelRegistryPanel: React.FC<ModelRegistryPanelProps> = ({
  vaultManager,
  onRegistryChange,
}) => {
  const [catalog, setCatalog] = useState<GlobalModelCatalog | null>(() =>
    vaultManager.getCachedCatalog()
  );
  const [isLoading, setIsLoading] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [tick, setTick] = useState(0);

  // Custom model form
  const [customLabId, setCustomLabId] = useState('custom');
  const [customLabName, setCustomLabName] = useState('Custom Endpoint');
  const [customBaseUrl, setCustomBaseUrl] = useState('');
  const [customProtocol, setCustomProtocol] = useState<ApiProtocol>('openai-compatible');
  const [customModelId, setCustomModelId] = useState('');
  const [customModelLabel, setCustomModelLabel] = useState('');
  const [customTier, setCustomTier] = useState<ModelTier>('medium');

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

  const overrides = vaultManager.getModelOverrides();
  const disabledSet = new Set(overrides.disabledModelIds);
  const configuredLabs = new Set(vaultManager.getConfiguredLabIds());

  const handleToggle = (modelId: string, currentlyEnabled: boolean) => {
    vaultManager.toggleModelEnabled(modelId, !currentlyEnabled);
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
    padding: '7px 11px',
    borderRadius: '6px',
    border: '1px solid #C8BFB2',
    background: '#FAF7F0',
    color: '#2B2622',
    fontSize: '12px',
    fontWeight: 600,
    cursor: 'pointer',
  };

  const inputStyle: React.CSSProperties = {
    padding: '8px 10px',
    borderRadius: '6px',
    border: '1px solid #C8BFB2',
    background: '#FBF8F1',
    color: '#2B2622',
    fontSize: '12.5px',
  };

  return (
    <section
      key={tick}
      style={{
        padding: '16px',
        borderRadius: '10px',
        border: '1px solid #D6CFC4',
        background: '#FAF7F0',
        display: 'grid',
        gap: '14px',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
        <div>
          <h3
            style={{
              margin: 0,
              fontFamily: 'Garamond, "EB Garamond", Georgia, serif',
              fontSize: '20px',
            }}
          >
            Model Registry
          </h3>
          <div style={{ fontSize: '12px', color: '#756C62' }}>
            Live catalog synced from global registry · Toggle models on/off for your workspace.
          </div>
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button type="button" style={btnStyle} onClick={() => void refreshCatalog(true)} disabled={isLoading}>
            {isLoading ? 'Syncing...' : '↻ Refresh Catalog'}
          </button>
          <button
            type="button"
            style={{ ...btnStyle, background: '#B85D3B', borderColor: '#B85D3B', color: '#FAF7F0' }}
            onClick={() => setShowAddForm((s) => !s)}
          >
            {showAddForm ? 'Cancel' : '+ Add Custom Model'}
          </button>
        </div>
      </div>

      {showAddForm && (
        <div
          style={{
            padding: '12px',
            borderRadius: '8px',
            border: '1px solid #D6CFC4',
            background: '#F3EFE6',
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
            style={inputStyle}
          />
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: '8px' }}>
            <input
              type="text"
              value={customModelId}
              onChange={(e) => setCustomModelId(e.target.value)}
              placeholder="Model ID (e.g. gemma-4-26b)"
              style={inputStyle}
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
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
          </div>
          <button
            type="button"
            onClick={handleAddCustom}
            style={{ ...btnStyle, background: '#B85D3B', borderColor: '#B85D3B', color: '#FAF7F0' }}
          >
            Save Custom Model
          </button>
        </div>
      )}

      <div style={{ display: 'grid', gap: '10px' }}>
        {(catalog?.labs || []).map((lab) => {
          const hasKey = lab.protocol === 'local' || configuredLabs.has(lab.id);
          return (
            <div
              key={lab.id}
              style={{
                padding: '12px',
                borderRadius: '8px',
                border: '1px solid #E5DED2',
                background: '#FBF8F1',
                display: 'grid',
                gap: '8px',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: '13.5px' }}>{lab.name}</strong>
                <span
                  style={{
                    fontFamily: 'ui-monospace, monospace',
                    fontSize: '10.5px',
                    color: hasKey ? '#2E6B3E' : '#8A7F73',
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
                {lab.models.map((m) => {
                  const isEnabled = m.enabled && !disabledSet.has(m.id);
                  return (
                    <div
                      key={m.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '10px',
                        padding: '6px 8px',
                        borderRadius: '6px',
                        background: '#FAF7F0',
                        border: '1px solid #ECE6DC',
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: '13px', fontWeight: 500 }}>{m.label}</div>
                        <div
                          style={{
                            fontFamily: 'ui-monospace, monospace',
                            fontSize: '10px',
                            color: '#7A7065',
                          }}
                        >
                          {m.id} · {m.tier.toUpperCase()} · {m.capabilities.join(', ')}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleToggle(m.id, isEnabled)}
                        style={{
                          padding: '4px 10px',
                          borderRadius: '999px',
                          border: isEnabled ? '1px solid #2E6B3E' : '1px solid #C8BFB2',
                          background: isEnabled ? 'rgba(46, 107, 62, 0.12)' : '#F3EFE6',
                          color: isEnabled ? '#2E6B3E' : '#7A7065',
                          fontFamily: 'ui-monospace, monospace',
                          fontSize: '10.5px',
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        {isEnabled ? 'ON' : 'OFF'}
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
              padding: '12px',
              borderRadius: '8px',
              border: '1px solid #E5DED2',
              background: '#FBF8F1',
              display: 'grid',
              gap: '6px',
            }}
          >
            <strong style={{ fontSize: '13.5px' }}>Custom Models</strong>
            {overrides.customModels.map((c) => {
              const isEnabled = !disabledSet.has(c.model.id);
              return (
                <div
                  key={c.model.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '6px 8px',
                    borderRadius: '6px',
                    background: '#FAF7F0',
                    border: '1px solid #ECE6DC',
                  }}
                >
                  <div>
                    <div style={{ fontSize: '13px', fontWeight: 500 }}>
                      {c.labName} — {c.model.label}
                    </div>
                    <div style={{ fontFamily: 'ui-monospace, monospace', fontSize: '10px', color: '#7A7065' }}>
                      {c.model.id} · {c.protocol}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleToggle(c.model.id, isEnabled)}
                    style={{
                      padding: '4px 10px',
                      borderRadius: '999px',
                      border: isEnabled ? '1px solid #2E6B3E' : '1px solid #C8BFB2',
                      background: isEnabled ? 'rgba(46, 107, 62, 0.12)' : '#F3EFE6',
                      color: isEnabled ? '#2E6B3E' : '#7A7065',
                      fontFamily: 'ui-monospace, monospace',
                      fontSize: '10.5px',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    {isEnabled ? 'ON' : 'OFF'}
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
