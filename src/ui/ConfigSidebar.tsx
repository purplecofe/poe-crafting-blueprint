import { useMemo, useState } from 'react';
import { FlaskConical, Play, Plus, Search, ShieldCheck, Sliders, Trash2 } from 'lucide-react';
import type {
  CraftingTargetSpec,
  MechanismId,
  ResolvedWeaponPool,
  WeaponDataset,
} from '../data/types';
import { findEssenceForTarget, MECHANISM_LABELS } from '../rules/mechanicsRegistry';

interface ConfigSidebarProps {
  dataset: WeaponDataset;
  pool: ResolvedWeaponPool | null;
  baseId: string;
  ilvl: number;
  targets: readonly CraftingTargetSpec[];
  enabledMechanisms: Readonly<Record<MechanismId, boolean>>;
  restartPenalty: number;
  solving: boolean;
  mcRunning: boolean;
  canRunMc: boolean;
  onChangeBase: (baseId: string) => void;
  onChangeIlvl: (ilvl: number) => void;
  onAddTarget: (spec: CraftingTargetSpec) => void;
  onRemoveTarget: (id: string) => void;
  onUpdateTargetMinReq: (id: string, minReq: number) => void;
  onToggleMechanism: (id: MechanismId) => void;
  onChangeRestartPenalty: (val: number) => void;
  onOpenWeights: () => void;
  onSolve: () => void;
  onRunMc: () => void;
}

type PickerTab = 'P' | 'S' | 'DES';

export function ConfigSidebar({
  dataset,
  pool,
  baseId,
  ilvl,
  targets,
  enabledMechanisms,
  restartPenalty,
  solving,
  mcRunning,
  canRunMc,
  onChangeBase,
  onChangeIlvl,
  onAddTarget,
  onRemoveTarget,
  onUpdateTargetMinReq,
  onToggleMechanism,
  onChangeRestartPenalty,
  onOpenWeights,
  onSolve,
  onRunMc,
}: ConfigSidebarProps) {
  const currentBase = dataset.bases.find((b) => b.id === baseId) ?? dataset.bases[0];
  const [selectedClass, setSelectedClass] = useState<string>(currentBase?.itemClass ?? 'Bow');
  const [pickerTab, setPickerTab] = useState<PickerTab>('P');
  const [search, setSearch] = useState('');

  // Keep class filter synced when preset changes base externally
  const activeClass = currentBase?.itemClass ?? selectedClass;
  const basesInClass = useMemo(
    () => dataset.bases.filter((b) => b.itemClass === activeClass),
    [dataset.bases, activeClass]
  );

  const pCount = targets.filter((t) => t.side === 'P').length;
  const sCount = targets.filter((t) => t.side === 'S').length;

  const groupChoices = useMemo(() => {
    if (!pool) return [];
    const list =
      pickerTab === 'P'
        ? pool.prefixes
        : pickerTab === 'S'
        ? pool.suffixes
        : [...pool.desecratedPrefixes, ...pool.desecratedSuffixes];
    const sideTotalP = pool.prefixes.reduce((s, m) => s + m.weight, 0);
    const sideTotalS = pool.suffixes.reduce((s, m) => s + m.weight, 0);
    const desTotalP = pool.desecratedPrefixes.reduce((s, m) => s + m.weight, 0);
    const desTotalS = pool.desecratedSuffixes.reduce((s, m) => s + m.weight, 0);

    const byGroup = new Map<
      string,
      {
        key: string;
        group: string;
        side: 'P' | 'S';
        isDesecrated: boolean;
        topName: string;
        topText: string;
        topReq: number;
        minReq: number;
        totalW: number;
        tiers: number[];
        singleModId?: string;
        probPct: number;
        hasEssence: boolean;
      }
    >();

    for (const m of list) {
      const key = pickerTab === 'DES' ? `des:${m.id}` : `${m.side}:${m.primaryGroup}`;
      const existing = byGroup.get(key);
      const denom =
        pickerTab === 'DES'
          ? m.side === 'P'
            ? desTotalP
            : desTotalS
          : m.side === 'P'
          ? sideTotalP
          : sideTotalS;

      if (!existing) {
        byGroup.set(key, {
          key,
          group: m.primaryGroup,
          side: m.side,
          isDesecrated: m.domain === 'desecrated',
          topName: m.name,
          topText: m.text,
          topReq: m.requiredLevel,
          minReq: m.requiredLevel,
          totalW: m.weight,
          tiers: [m.requiredLevel],
          singleModId: m.domain === 'desecrated' ? m.id : undefined,
          probPct: denom > 0 ? (m.weight / denom) * 100 : 0,
          hasEssence: m.domain === 'item' && Boolean(findEssenceForTarget(m.primaryGroup, m.side)),
        });
      } else {
        existing.totalW += m.weight;
        if (!existing.tiers.includes(m.requiredLevel)) existing.tiers.push(m.requiredLevel);
        if (m.requiredLevel >= existing.topReq) {
          existing.topReq = m.requiredLevel;
          existing.topName = m.name;
          existing.topText = m.text;
        }
        if (m.requiredLevel < existing.minReq) existing.minReq = m.requiredLevel;
        existing.probPct = denom > 0 ? (existing.totalW / denom) * 100 : 0;
      }
    }

    const q = search.trim().toLowerCase();
    return [...byGroup.values()]
      .filter(
        (g) =>
          !q ||
          g.group.toLowerCase().includes(q) ||
          g.topName.toLowerCase().includes(q) ||
          g.topText.toLowerCase().includes(q)
      )
      .sort((a, b) => a.group.localeCompare(b.group));
  }, [pool, pickerTab, search]);

  const getTierOptions = (spec: CraftingTargetSpec): number[] => {
    if (!pool || spec.isDesecrated) return [spec.minReq];
    const src = spec.side === 'P' ? pool.prefixes : pool.suffixes;
    return [...new Set(src.filter((m) => m.primaryGroup === spec.group).map((m) => m.requiredLevel))].sort(
      (a, b) => b - a
    );
  };

  return (
    <aside className="sidebar" aria-label="裝備基底與做裝條件設定">
      <section className="section-block">
        <h2 className="section-heading">1. 武器基底與等級</h2>
        <div className="field-row">
          <div className="field">
            <label htmlFor="weapon-class-select">武器分類</label>
            <select
              id="weapon-class-select"
              className="select"
              value={activeClass}
              onChange={(e) => {
                const cls = e.target.value;
                setSelectedClass(cls);
                const first = dataset.bases.find((b) => b.itemClass === cls);
                if (first) onChangeBase(first.id);
              }}
            >
              {dataset.weaponClasses.map((cls) => (
                <option key={cls} value={cls}>
                  {cls}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="ilvl-input">物品等級 (ilvl {ilvl})</label>
            <input
              id="ilvl-input"
              type="range"
              min={1}
              max={86}
              value={ilvl}
              onChange={(e) => onChangeIlvl(Number(e.target.value))}
            />
          </div>
        </div>
        <div className="field">
          <label htmlFor="weapon-base-select">基底裝備（共 {basesInClass.length} 款）</label>
          <select
            id="weapon-base-select"
            className="select"
            value={baseId}
            onChange={(e) => onChangeBase(e.target.value)}
          >
            {basesInClass.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} (drop {b.dropLevel})
              </option>
            ))}
          </select>
        </div>
        {currentBase && (
          <div className="tag-row" aria-label="基底標籤">
            {currentBase.tags.slice(0, 8).map((tag) => (
              <span key={tag} className="tag-chip">
                {tag}
              </span>
            ))}
          </div>
        )}
      </section>

      <section className="section-block">
        <div className="section-heading">
          <span>2. 目標詞綴 ({pCount}P / {sCount}S)</span>
          <span className="brand-sub">上限 3P + 3S</span>
        </div>

        <div className="selected-targets">
          {targets.map((t) => {
            const tierOpts = getTierOptions(t);
            const ess = !t.isDesecrated ? findEssenceForTarget(t.group, t.side, t.essenceName) : null;
            return (
              <div key={t.id} className="target-chip-row">
                <div className="target-chip-info">
                  <div className="target-chip-title">
                    <span className={`badge ${t.side === 'P' ? 'badge-gold' : 'badge-cyan'}`}>
                      {t.side}
                    </span>
                    <span>{t.label}</span>
                    {t.isDesecrated && <span className="badge badge-violet">深淵</span>}
                    {ess && <span className="badge badge-emerald">精髓</span>}
                  </div>
                  <div className="target-chip-meta">
                    {t.group} · min req {t.minReq}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  {!t.isDesecrated && !t.modId && tierOpts.length > 1 && (
                    <select
                      className="select"
                      style={{ width: 68, padding: '2px 4px', fontSize: 11 }}
                      aria-label={`${t.label} 最低需求等級`}
                      value={t.minReq}
                      onChange={(e) => onUpdateTargetMinReq(t.id, Number(e.target.value))}
                    >
                      {tierOpts.map((lv) => (
                        <option key={lv} value={lv}>
                          ≥{lv}
                        </option>
                      ))}
                    </select>
                  )}
                  <button
                    type="button"
                    className="btn btn-ghost"
                    aria-label={`移除目標 ${t.label}`}
                    onClick={() => onRemoveTarget(t.id)}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })}
          {targets.length === 0 && (
            <div className="brand-sub">尚未選擇目標詞綴，請從下方加入。</div>
          )}
        </div>

        <div className="side-tabs" role="group" aria-label="詞綴分類">
          <button
            type="button"
            className="side-tab"
            aria-pressed={pickerTab === 'P'}
            onClick={() => setPickerTab('P')}
          >
            前綴 P ({pCount}/3)
          </button>
          <button
            type="button"
            className="side-tab"
            aria-pressed={pickerTab === 'S'}
            onClick={() => setPickerTab('S')}
          >
            後綴 S ({sCount}/3)
          </button>
          <button
            type="button"
            className="side-tab"
            aria-pressed={pickerTab === 'DES'}
            onClick={() => setPickerTab('DES')}
          >
            深淵詞綴
          </button>
        </div>

        <div style={{ position: 'relative' }}>
          <Search
            size={13}
            aria-hidden="true"
            style={{ position: 'absolute', left: 9, top: 9, color: 'var(--text-muted)' }}
          />
          <input
            type="search"
            className="input"
            style={{ paddingLeft: 28 }}
            placeholder="搜尋詞綴名稱、群組或效果..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="affix-picker-list">
          {groupChoices.map((g) => {
            const sideFull = g.side === 'P' ? pCount >= 3 : sCount >= 3;
            const already = targets.some((t) =>
              g.isDesecrated ? t.modId === g.singleModId : t.group === g.group && t.side === g.side && !t.isDesecrated
            );
            const disabled = sideFull || already;
            return (
              <button
                key={g.key}
                type="button"
                className="affix-picker-item"
                disabled={disabled}
                onClick={() => {
                  const id = `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
                  onAddTarget({
                    id,
                    label: g.isDesecrated ? g.topName : g.group.replace(/^(Local|Increased)/, ''),
                    side: g.side,
                    isDesecrated: g.isDesecrated,
                    group: g.group,
                    modId: g.singleModId,
                    minReq: g.topReq,
                  });
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div className="affix-item-name">
                    {g.isDesecrated ? `${g.topName} (${g.side})` : g.group}
                    {g.hasEssence && (
                      <span className="badge badge-emerald" style={{ marginLeft: 5 }}>
                        精髓
                      </span>
                    )}
                  </div>
                  <div className="affix-item-text">
                    {g.topText.slice(0, 56)}
                    {g.topText.length > 56 ? '…' : ''}
                  </div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2, flexShrink: 0 }}>
                  <span className="tag-chip">{g.probPct.toFixed(g.probPct < 1 ? 2 : 1)}%</span>
                  <Plus size={12} aria-hidden="true" style={{ color: 'var(--gold)' }} />
                </div>
              </button>
            );
          })}
        </div>
      </section>

      <section className="section-block">
        <h2 className="section-heading">3. 啟用機制與求解目標</h2>
        <div className="mech-list">
          {(Object.keys(MECHANISM_LABELS) as MechanismId[]).map((id) => (
            <label key={id} className="mech-item">
              <input
                type="checkbox"
                checked={enabledMechanisms[id]}
                onChange={() => onToggleMechanism(id)}
              />
              <span>
                <strong>{MECHANISM_LABELS[id].label}</strong>
                {MECHANISM_LABELS[id].desc}
              </span>
            </label>
          ))}
        </div>

        <div className="field">
          <label htmlFor="restart-penalty-select">求解偏好</label>
          <select
            id="restart-penalty-select"
            className="select"
            value={restartPenalty}
            onChange={(e) => onChangeRestartPenalty(Number(e.target.value))}
          >
            <option value={0}>純最少期望步數 (λ = 0，推薦)</option>
            <option value={5}>略降重開偏好 (λ = 5，平手偏向保留)</option>
          </select>
        </div>

        <button type="button" className="btn" onClick={onOpenWeights}>
          <Sliders size={14} aria-hidden="true" />
          管理詞綴權重覆蓋層
        </button>
      </section>

      <div className="sidebar-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={solving || targets.length === 0}
          onClick={onSolve}
        >
          <Play size={14} aria-hidden="true" />
          {solving ? '正在求解 MDP 策略...' : '推導最佳路線'}
        </button>
        <button
          type="button"
          className="btn"
          disabled={!canRunMc || mcRunning || solving}
          onClick={onRunMc}
        >
          {mcRunning ? (
            <FlaskConical size={14} aria-hidden="true" />
          ) : (
            <ShieldCheck size={14} aria-hidden="true" />
          )}
          {mcRunning ? '模擬驗證進行中...' : '執行 50,000 次 MC 驗證'}
        </button>
      </div>
    </aside>
  );
}
