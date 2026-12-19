import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { parseWeaponDataset, resolveWeaponPool } from './data/loader';
import { CLASSIC_PRESETS } from './data/presets';
import {
  ALL_MECHANISMS_ENABLED,
  type CraftingGoal,
  type CraftingTargetSpec,
  type MechanismId,
  type SpawnWeightOverlay,
  type WeaponDataset,
} from './data/types';
import { DEFAULT_COMMUNITY_OVERLAY } from './data/weightOverlay';
import type { MonteCarloReport } from './solver/monteCarlo';
import type { PolicyGraphModel } from './solver/policyGraphExtractor';
import type { WorkerRequest, WorkerResponse } from './solver/solver.worker';
import { ConfigSidebar } from './ui/ConfigSidebar';
import { MetricsBar } from './ui/MetricsBar';
import { NodeInspector } from './ui/NodeInspector';
import { PolicyNodeGraph } from './ui/PolicyNodeGraph';
import { StepCardsView } from './ui/StepCardsView';
import { TopBar, type ViewMode } from './ui/TopBar';
import { WeightOverlayModal } from './ui/WeightOverlayModal';

export function App() {
  const [dataset, setDataset] = useState<WeaponDataset | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const initialPreset = CLASSIC_PRESETS[0];
  const [activePresetId, setActivePresetId] = useState<string | null>(initialPreset.id);
  const [title, setTitle] = useState(initialPreset.title);
  const [description, setDescription] = useState(initialPreset.description);
  const [baseId, setBaseId] = useState(initialPreset.baseId);
  const [ilvl, setIlvl] = useState(initialPreset.ilvl);
  const [targets, setTargets] = useState<readonly CraftingTargetSpec[]>(initialPreset.targets);
  const [enabledMechanisms, setEnabledMechanisms] = useState<Record<MechanismId, boolean>>({
    ...ALL_MECHANISMS_ENABLED,
  });
  const [restartPenalty, setRestartPenalty] = useState(0);
  const [overlay, setOverlay] = useState<SpawnWeightOverlay>(DEFAULT_COMMUNITY_OVERLAY);

  const [viewMode, setViewMode] = useState<ViewMode>('graph');
  const [weightsModalOpen, setWeightsModalOpen] = useState(false);

  const [model, setModel] = useState<PolicyGraphModel | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [solving, setSolving] = useState(false);
  const [solveError, setSolveError] = useState<string | null>(null);

  const [mcReport, setMcReport] = useState<MonteCarloReport | null>(null);
  const [mcProgress, setMcProgress] = useState<{ done: number; total: number } | null>(null);

  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef(0);

  // Initialize Web Worker
  useEffect(() => {
    const worker = new Worker(new URL('./solver/solver.worker.ts', import.meta.url), {
      type: 'module',
    });
    workerRef.current = worker;

    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const msg = event.data;
      if (msg.requestId !== reqIdRef.current && msg.type !== 'MC_PROGRESS') {
        return;
      }
      if (msg.type === 'SOLVED') {
        setSolving(false);
        setSolveError(null);
        setModel(msg.model);
        setSelectedNodeId(msg.model.mainlineNodeIds[0] ?? null);
        setMcReport(null);
        setMcProgress(null);
      } else if (msg.type === 'MC_PROGRESS') {
        if (msg.requestId === reqIdRef.current) {
          setMcProgress({ done: msg.done, total: msg.total });
        }
      } else if (msg.type === 'MC_RESULT') {
        setMcProgress(null);
        setMcReport(msg.report);
      } else if (msg.type === 'ERROR') {
        setSolving(false);
        setMcProgress(null);
        setSolveError(msg.message);
      }
    };

    worker.onerror = (err) => {
      setSolving(false);
      setMcProgress(null);
      setSolveError(err.message || '求解背景執行緒發生錯誤。');
    };

    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  // Load RePoE PoE2 weapon dataset once
  useEffect(() => {
    let active = true;
    fetch('/data/poe2-weapons.json')
      .then((res) => {
        if (!res.ok) throw new Error(`無法讀取武器資料 (${res.status})`);
        return res.json();
      })
      .then((raw) => {
        if (!active) return;
        setDataset(parseWeaponDataset(raw));
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      active = false;
    };
  }, []);

  const pool = useMemo(() => {
    if (!dataset) return null;
    try {
      return resolveWeaponPool(dataset, baseId, ilvl, overlay);
    } catch {
      return null;
    }
  }, [dataset, baseId, ilvl, overlay]);

  const dispatchSolve = useCallback(
    (ds: WeaponDataset, goal: CraftingGoal, ov: SpawnWeightOverlay) => {
      const worker = workerRef.current;
      if (!worker) return;
      const id = ++reqIdRef.current;
      setSolving(true);
      setSolveError(null);
      setMcProgress(null);
      setMcReport(null);
      const req: WorkerRequest = { type: 'SOLVE', requestId: id, dataset: ds, goal, overlay: ov };
      worker.postMessage(req);
    },
    []
  );

  // Auto-solve Case 1 immediately after dataset loads so default Node Graph paints live
  const didInitialSolveRef = useRef(false);
  useEffect(() => {
    if (dataset && !didInitialSolveRef.current) {
      didInitialSolveRef.current = true;
      dispatchSolve(
        dataset,
        {
          id: initialPreset.id,
          title: initialPreset.title,
          description: initialPreset.description,
          baseId: initialPreset.baseId,
          ilvl: initialPreset.ilvl,
          targets: initialPreset.targets,
          enabledMechanisms: ALL_MECHANISMS_ENABLED,
          restartPenalty: 0,
        },
        overlay
      );
    }
  }, [dataset, dispatchSolve, initialPreset, overlay]);

  const handleSelectPreset = (presetId: string) => {
    const preset = CLASSIC_PRESETS.find((p) => p.id === presetId);
    if (!preset || !dataset) return;
    setActivePresetId(preset.id);
    setTitle(preset.title);
    setDescription(preset.description);
    setBaseId(preset.baseId);
    setIlvl(preset.ilvl);
    setTargets(preset.targets);
    setEnabledMechanisms({ ...ALL_MECHANISMS_ENABLED });
    dispatchSolve(
      dataset,
      {
        id: preset.id,
        title: preset.title,
        description: preset.description,
        baseId: preset.baseId,
        ilvl: preset.ilvl,
        targets: preset.targets,
        enabledMechanisms: ALL_MECHANISMS_ENABLED,
        restartPenalty,
      },
      overlay
    );
  };

  const handleSolveCurrent = () => {
    if (!dataset) return;
    dispatchSolve(
      dataset,
      {
        id: activePresetId ?? 'custom',
        title,
        description,
        baseId,
        ilvl,
        targets,
        enabledMechanisms,
        restartPenalty,
      },
      overlay
    );
  };

  const handleRunMc = () => {
    const worker = workerRef.current;
    if (!worker || !model) return;
    const id = ++reqIdRef.current;
    setMcProgress({ done: 0, total: 50000 });
    setSolveError(null);
    const req: WorkerRequest = { type: 'RUN_MC', requestId: id, trials: 50000, seed: 20261220 };
    worker.postMessage(req);
  };

  const handleApplyOverlay = (nextOverlay: SpawnWeightOverlay) => {
    setOverlay(nextOverlay);
    if (dataset && targets.length > 0) {
      dispatchSolve(
        dataset,
        {
          id: activePresetId ?? 'custom',
          title,
          description,
          baseId,
          ilvl,
          targets,
          enabledMechanisms,
          restartPenalty,
        },
        nextOverlay
      );
    }
  };

  const selectedNode = useMemo(
    () => model?.nodes.find((n) => n.id === selectedNodeId) ?? null,
    [model, selectedNodeId]
  );

  if (loadError) {
    return (
      <div className="stage-status">
        <div className="stage-status-card">
          <AlertCircle size={28} color="#ef6a6a" aria-hidden="true" />
          <h2>載入 RePoE PoE2 武器資料失敗</h2>
          <p>{loadError}</p>
        </div>
      </div>
    );
  }

  if (!dataset) {
    return (
      <div className="stage-status">
        <div className="stage-status-card">
          <h2 style={{ margin: '0 0 8px' }}>載入 RePoE PoE2 武器資料中...</h2>
          <div className="brand-sub">解析武器基底、詞綴群組與深淵詞綴池</div>
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <TopBar
        activePresetId={activePresetId}
        viewMode={viewMode}
        solving={solving}
        onSelectPreset={handleSelectPreset}
        onChangeViewMode={setViewMode}
      />

      <MetricsBar
        model={model}
        mcReport={mcReport}
        mcProgress={mcProgress}
        overlay={overlay}
        onOpenWeights={() => setWeightsModalOpen(true)}
      />

      <main className={`workspace ${selectedNode ? '' : 'no-inspector'}`}>
        <ConfigSidebar
          dataset={dataset}
          pool={pool}
          baseId={baseId}
          ilvl={ilvl}
          targets={targets}
          enabledMechanisms={enabledMechanisms}
          restartPenalty={restartPenalty}
          solving={solving}
          mcRunning={Boolean(mcProgress)}
          canRunMc={Boolean(model)}
          onChangeBase={(nextId) => {
            setActivePresetId(null);
            setTitle('自訂武器路線');
            setBaseId(nextId);
          }}
          onChangeIlvl={(next) => {
            setActivePresetId(null);
            setIlvl(next);
          }}
          onAddTarget={(spec) => {
            setActivePresetId(null);
            setTitle('自訂武器路線');
            setTargets((prev) => [...prev, spec]);
          }}
          onRemoveTarget={(id) => {
            setActivePresetId(null);
            setTargets((prev) => prev.filter((t) => t.id !== id));
          }}
          onUpdateTargetMinReq={(id, minReq) => {
            setActivePresetId(null);
            setTargets((prev) => prev.map((t) => (t.id === id ? { ...t, minReq } : t)));
          }}
          onToggleMechanism={(id) => {
            setActivePresetId(null);
            setEnabledMechanisms((prev) => ({ ...prev, [id]: !prev[id] }));
          }}
          onChangeRestartPenalty={(val) => setRestartPenalty(val)}
          onOpenWeights={() => setWeightsModalOpen(true)}
          onSolve={handleSolveCurrent}
          onRunMc={handleRunMc}
        />

        <div className="main-stage">
          {solveError && (
            <div style={{ padding: '10px 16px' }}>
              <div className="error-banner" role="alert">
                <AlertCircle size={16} aria-hidden="true" style={{ flexShrink: 0, marginTop: 1 }} />
                <span>{solveError}</span>
              </div>
            </div>
          )}

          {solving && (
            <div className="stage-status" aria-live="polite">
              <div className="stage-status-card">
                <h2 style={{ margin: '0 0 6px', fontSize: 16 }}>正在求解最佳條件策略圖...</h2>
                <div className="brand-sub">Web Worker 執行 Howard Policy Iteration 中</div>
              </div>
            </div>
          )}

          {model ? (
            viewMode === 'graph' ? (
              <PolicyNodeGraph
                model={model}
                selectedNodeId={selectedNodeId}
                onSelectNode={setSelectedNodeId}
              />
            ) : (
              <StepCardsView
                model={model}
                selectedNodeId={selectedNodeId}
                onSelectNode={setSelectedNodeId}
              />
            )
          ) : (
            !solving && (
              <div className="stage-status">
                <div className="stage-status-card">
                  <h2 style={{ margin: '0 0 6px' }}>選擇基底與目標詞綴</h2>
                  <div className="brand-sub">點擊左側「推導最佳路線」開始計算</div>
                </div>
              </div>
            )
          )}
        </div>

        {selectedNode && (
          <NodeInspector node={selectedNode} onClose={() => setSelectedNodeId(null)} />
        )}
      </main>

      <WeightOverlayModal
        open={weightsModalOpen}
        overlay={overlay}
        activeGroups={targets.map((t) => t.group)}
        onClose={() => setWeightsModalOpen(false)}
        onApply={handleApplyOverlay}
      />
    </div>
  );
}
