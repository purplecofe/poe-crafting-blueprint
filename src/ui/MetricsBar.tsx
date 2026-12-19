import { AlertTriangle, CheckCircle2, Database, Gauge, RefreshCw, ShieldCheck, Sparkles } from 'lucide-react';
import type { SpawnWeightOverlay } from '../data/types';
import type { MonteCarloReport } from '../solver/monteCarlo';
import type { PolicyGraphModel } from '../solver/policyGraphExtractor';

interface MetricsBarProps {
  model: PolicyGraphModel | null;
  mcReport: MonteCarloReport | null;
  mcProgress: { done: number; total: number } | null;
  overlay: SpawnWeightOverlay;
  onOpenWeights: () => void;
}

export function MetricsBar({ model, mcReport, mcProgress, overlay, onOpenWeights }: MetricsBarProps) {
  const savingsPct =
    model && model.heuristicExpectedSteps && model.heuristicExpectedSteps > model.expectedSteps
      ? ((1 - model.expectedSteps / model.heuristicExpectedSteps) * 100).toFixed(0)
      : null;

  const mcGood = mcReport ? mcReport.timeoutCount === 0 && Math.abs(mcReport.gapPct) < 5 : false;

  return (
    <section className="metrics-bar" aria-label="求解與驗證摘要">
      <div className="metrics-grid">
        <div className="metric-card">
          <span className="metric-label">
            <Gauge size={12} aria-hidden="true" />
            期望總步數 E[步數]
          </span>
          <span className="metric-value metric-value-gold">
            {model ? model.expectedSteps.toFixed(1) : '—'}
          </span>
          {model && savingsPct && (
            <span className="metric-sub">
              較啟發式省 {savingsPct}% ({model.heuristicExpectedSteps?.toFixed(0)} 步)
            </span>
          )}
        </div>

        <div className="metric-card">
          <span className="metric-label">
            <RefreshCw size={12} aria-hidden="true" />
            期望重開基底
          </span>
          <span className="metric-value">{model ? model.expectedRestarts.toFixed(2) : '—'}</span>
          <span className="metric-sub">
            {model ? (model.restartPenalty > 0 ? `λ=${model.restartPenalty} 降重開` : 'λ=0 最少步數') : ''}
          </span>
        </div>

        <div className="metric-card">
          <span className="metric-label">
            <Sparkles size={12} aria-hidden="true" />
            MDP 規模與耗時
          </span>
          <span className="metric-value">
            {model ? `${(model.buildMs + model.solveMs).toFixed(0)} ms` : '—'}
          </span>
          <span className="metric-sub">
            {model ? `${model.numStates.toLocaleString()} 狀態 · ${model.numTransitions.toLocaleString()} 轉移` : ''}
          </span>
        </div>

        <div className="metric-card metric-card-wide">
          <span className="metric-label">
            <ShieldCheck size={12} aria-hidden="true" />
            獨立具體詞綴 Monte Carlo 驗證
          </span>
          {mcProgress ? (
            <>
              <span className="metric-value">
                模擬中 {Math.round((mcProgress.done / mcProgress.total) * 100)}%
              </span>
              <span className="metric-sub">
                {mcProgress.done.toLocaleString()} / {mcProgress.total.toLocaleString()} 次
              </span>
            </>
          ) : mcReport ? (
            <>
              <span className={`metric-value ${mcGood ? 'metric-value-emerald' : ''}`}>
                {mcReport.meanSteps.toFixed(1)} ± {mcReport.ci95HalfWidth.toFixed(1)}
              </span>
              <span className="metric-sub">
                {mcGood ? (
                  <CheckCircle2 size={11} aria-hidden="true" style={{ verticalAlign: '-1px', marginRight: 3 }} />
                ) : (
                  <AlertTriangle size={11} aria-hidden="true" style={{ verticalAlign: '-1px', marginRight: 3 }} />
                )}
                誤差 {mcReport.gapPct >= 0 ? '+' : ''}
                {mcReport.gapPct.toFixed(2)}% · p50={mcReport.p50} · p90={mcReport.p90} · 超時 {mcReport.timeoutCount}
              </span>
            </>
          ) : (
            <>
              <span className="metric-value" style={{ color: 'var(--text-muted)' }}>
                尚未驗證
              </span>
              <span className="metric-sub">點擊左側「執行 50,000 次 MC 驗證」</span>
            </>
          )}
        </div>
      </div>

      <div className="provenance-strip">
        <span className="badge badge-emerald">
          <Database size={11} aria-hidden="true" />
          詞綴規則：RePoE PoE2
        </span>
        <button type="button" className="btn" onClick={onOpenWeights}>
          權重來源：{overlay.mode === 'repoe_uniform' ? 'RePoE 1:1' : '社群估算'}
        </button>
      </div>
    </section>
  );
}
