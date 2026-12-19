import { GitFork, Hammer, ListOrdered } from 'lucide-react';
import { CLASSIC_PRESETS } from '../data/presets';

export type ViewMode = 'graph' | 'cards';

interface TopBarProps {
  activePresetId: string | null;
  viewMode: ViewMode;
  solving: boolean;
  onSelectPreset: (presetId: string) => void;
  onChangeViewMode: (mode: ViewMode) => void;
}

export function TopBar({
  activePresetId,
  viewMode,
  solving,
  onSelectPreset,
  onChangeViewMode,
}: TopBarProps) {
  return (
    <header className="topbar">
      <div className="topbar-brand">
        <div className="brand-mark" aria-hidden="true">
          <Hammer size={18} />
        </div>
        <div>
          <h1 className="brand-title">PoE2 武器做裝路線規劃器</h1>
          <div className="brand-sub">Determinism-First MDP 策略圖與獨立 50,000 次模擬驗證</div>
        </div>
      </div>

      <div className="topbar-presets" aria-label="經典做裝範例">
        <span className="preset-label">經典案例：</span>
        {CLASSIC_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className="btn btn-preset"
            data-active={activePresetId === preset.id}
            disabled={solving}
            onClick={() => onSelectPreset(preset.id)}
          >
            {preset.shortLabel}
          </button>
        ))}
      </div>

      <div className="view-switcher" role="group" aria-label="檢視模式切換">
        <button
          type="button"
          className="view-switch-btn"
          aria-pressed={viewMode === 'graph'}
          onClick={() => onChangeViewMode('graph')}
        >
          <GitFork size={14} aria-hidden="true" />
          完整節點分支圖
        </button>
        <button
          type="button"
          className="view-switch-btn"
          aria-pressed={viewMode === 'cards'}
          onClick={() => onChangeViewMode('cards')}
        >
          <ListOrdered size={14} aria-hidden="true" />
          主幹步驟卡片
        </button>
      </div>
    </header>
  );
}
