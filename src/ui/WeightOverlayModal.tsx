import { useEffect, useRef, useState } from 'react';
import { Download, RotateCcw, Upload, X } from 'lucide-react';
import type { SpawnWeightOverlay } from '../data/types';
import {
  DEFAULT_COMMUNITY_OVERLAY,
  parseWeightOverlayJson,
  REPOE_UNIFORM_OVERLAY,
  withGroupWeightOverride,
} from '../data/weightOverlay';

interface WeightOverlayModalProps {
  open: boolean;
  overlay: SpawnWeightOverlay;
  activeGroups: readonly string[];
  onClose: () => void;
  onApply: (next: SpawnWeightOverlay) => void;
}

export function WeightOverlayModal({
  open,
  overlay,
  activeGroups,
  onClose,
  onApply,
}: WeightOverlayModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState<SpawnWeightOverlay>(overlay);
  const [jsonText, setJsonText] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open) {
      setDraft(overlay);
      setJsonText(JSON.stringify(overlay, null, 2));
      setError(null);
      if (!dlg.open) dlg.showModal();
    } else if (dlg.open) {
      dlg.close();
    }
  }, [open, overlay]);

  const editableGroups = [...new Set([...activeGroups, 'IncreaseSocketedGemLevel', 'AdditionalArrows', 'LocalPhysicalDamagePercent', 'PhysicalDamage', 'IncreasedAttackSpeed', 'IncreasedMana', 'IncreasedCastSpeed'])];

  const handleGroupChange = (group: string, rawVal: string) => {
    const num = Number(rawVal);
    if (!Number.isFinite(num) || num <= 0) return;
    const next = withGroupWeightOverride(draft, group, num);
    setDraft(next);
    setJsonText(JSON.stringify(next, null, 2));
  };

  const handleImportJson = () => {
    try {
      const parsed = parseWeightOverlayJson(jsonText);
      setDraft(parsed);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDownloadJson = () => {
    const blob = new Blob([JSON.stringify(draft, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${draft.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <dialog
      ref={dialogRef}
      className="overlay-dialog"
      aria-labelledby="weight-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="dialog-inner">
        <div className="dialog-header">
          <div>
            <h2 id="weight-dialog-title" style={{ margin: 0, fontSize: 16 }}>
              詞綴權重覆蓋層（Pluggable Spawn Weights）
            </h2>
            <div className="brand-sub">
              RePoE PoE2 匯出僅含 0/1 二元權重，可在此切換社群估算值或自訂覆寫。
            </div>
          </div>
          <button type="button" className="btn btn-ghost" aria-label="關閉視窗" onClick={onClose}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="dialog-body">
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setDraft(DEFAULT_COMMUNITY_OVERLAY);
                setJsonText(JSON.stringify(DEFAULT_COMMUNITY_OVERLAY, null, 2));
                setError(null);
              }}
            >
              <RotateCcw size={14} aria-hidden="true" />
              載入社群估算預設
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setDraft(REPOE_UNIFORM_OVERLAY);
                setJsonText(JSON.stringify(REPOE_UNIFORM_OVERLAY, null, 2));
                setError(null);
              }}
            >
              切換為 RePoE 1:1 等權重
            </button>
            <button type="button" className="btn" onClick={handleDownloadJson}>
              <Download size={14} aria-hidden="true" />
              匯出 JSON
            </button>
          </div>

          <div className="tag-row">
            <span className={`badge ${draft.mode === 'repoe_uniform' ? 'badge-emerald' : 'badge-amber'}`}>
              預設來源：{draft.mode === 'repoe_uniform' ? 'RePoE 確定二元值' : '社群估算'}
            </span>
            <span className="badge badge-violet">
              手動覆寫筆數：{Object.keys(draft.overrides).length}
            </span>
          </div>

          <div className="weight-grid">
            {editableGroups.map((group) => {
              const over = draft.overrides[`group:${group}`];
              const current = over?.weight ?? draft.groupWeights[group] ?? (draft.mode === 'repoe_uniform' ? 1 : 400);
              return (
                <div key={group} className="weight-item">
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, fontSize: 11 }}>
                    <strong style={{ wordBreak: 'break-all' }}>{group}</strong>
                    <span className={`badge ${over ? 'badge-violet' : draft.mode === 'repoe_uniform' ? 'badge-emerald' : 'badge-amber'}`}>
                      {over ? '手動' : draft.mode === 'repoe_uniform' ? 'RePoE' : '估算'}
                    </span>
                  </div>
                  <input
                    className="input"
                    type="number"
                    min={1}
                    max={10000}
                    value={current}
                    onChange={(e) => handleGroupChange(group, e.target.value)}
                  />
                </div>
              );
            })}
          </div>

          <div className="field">
            <label htmlFor="overlay-json-area">進階 JSON 匯入 / 預覽</label>
            <textarea
              id="overlay-json-area"
              className="textarea"
              rows={6}
              style={{ fontFamily: 'var(--font-mono)', fontSize: 11 }}
              value={jsonText}
              onChange={(e) => setJsonText(e.target.value)}
            />
            <div>
              <button type="button" className="btn" onClick={handleImportJson}>
                <Upload size={14} aria-hidden="true" />
                套用上方 JSON 內容
              </button>
            </div>
          </div>

          {error && <div className="error-banner">{error}</div>}
        </div>

        <div className="dialog-footer">
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              onApply(draft);
              onClose();
            }}
          >
            套用並重新推導路線
          </button>
        </div>
      </div>
    </dialog>
  );
}
