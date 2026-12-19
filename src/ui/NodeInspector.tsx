import { ArrowRight, RotateCcw, Shield, Sparkles, X } from 'lucide-react';
import type { PolicyGraphNode } from '../solver/policyGraphExtractor';

interface NodeInspectorProps {
  node: PolicyGraphNode;
  onClose: () => void;
}

export function NodeInspector({ node, onClose }: NodeInspectorProps) {
  return (
    <aside className="inspector" aria-label="節點詳細分析">
      <div className="inspector-header">
        <div>
          <span
            className={`badge ${
              node.kind === 'goal'
                ? 'badge-emerald'
                : node.kind === 'restart'
                ? 'badge-crimson'
                : node.kind === 'recovery'
                ? 'badge-cyan'
                : 'badge-gold'
            }`}
          >
            {node.stepIndex !== null ? `步驟 ${node.stepIndex}` : node.rarityLabel}
          </span>
          <h2 className="inspector-title">{node.action.labelZh}</h2>
          <div className="brand-sub">{node.action.labelEn}</div>
        </div>
        <button type="button" className="btn btn-ghost" aria-label="關閉詳細面板" onClick={onClose}>
          <X size={16} aria-hidden="true" />
        </button>
      </div>

      <div className="section-block">
        <h3 className="section-heading">當前裝備狀態</h3>
        <div className="tag-row">
          <span className="badge badge-gold">{node.rarityLabel}</span>
          <span className="tag-chip">{node.modSummary}</span>
          {node.fracturedLabel && (
            <span className="badge badge-violet">
              <Shield size={11} aria-hidden="true" />
              已破裂：{node.fracturedLabel}
            </span>
          )}
          {node.desecratedLabel && (
            <span className="badge badge-cyan">
              <Sparkles size={11} aria-hidden="true" />
              {node.desecratedLabel}
            </span>
          )}
        </div>
        {node.heldLabels.length > 0 ? (
          <div className="tag-row">
            {node.heldLabels.map((lbl) => (
              <span key={lbl} className="badge badge-emerald">
                {lbl}
              </span>
            ))}
          </div>
        ) : (
          <div className="brand-sub">尚未持有目標詞綴</div>
        )}
        <div className="metric-sub" style={{ marginTop: 4 }}>
          剩餘期望步數 E[V] = {node.expectedRemainingSteps.toFixed(2)} ｜ 狀態鍵 {node.stateKey}
        </div>
      </div>

      <div className="section-block">
        <h3 className="section-heading">動作機制說明</h3>
        <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
          {node.action.ruleSummary}
        </p>
      </div>

      {node.branches.length > 0 && (
        <div className="section-block">
          <h3 className="section-heading">單步結果與補救分支</h3>
          <table className="inspector-table">
            <thead>
              <tr>
                <th>結果</th>
                <th>機率</th>
                <th>後續動作</th>
              </tr>
            </thead>
            <tbody>
              {node.branches.map((br) => (
                <tr key={br.id}>
                  <td>
                    <span
                      className={`badge ${
                        br.kind === 'mainline'
                          ? 'badge-gold'
                          : br.kind === 'restart'
                          ? 'badge-crimson'
                          : br.kind === 'retry'
                          ? 'badge-amber'
                          : 'badge-cyan'
                      }`}
                    >
                      {br.kind === 'mainline' ? (
                        <ArrowRight size={10} aria-hidden="true" />
                      ) : br.kind === 'restart' ? (
                        <RotateCcw size={10} aria-hidden="true" />
                      ) : null}
                      {br.kind === 'mainline'
                        ? '推進'
                        : br.kind === 'restart'
                        ? '重開'
                        : br.kind === 'retry'
                        ? '重試'
                        : '補救'}
                    </span>
                  </td>
                  <td className="mono">{(br.prob * 100).toFixed(br.prob < 0.01 ? 3 : 1)}%</td>
                  <td>
                    <div>{br.nextAction.labelZh}</div>
                    <div className="brand-sub">剩餘 {br.remainingSteps.toFixed(1)} 步</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {node.alternatives.length > 0 && (
        <div className="section-block">
          <h3 className="section-heading">為何優於其他動作 (Q 值比較)</h3>
          <table className="inspector-table">
            <thead>
              <tr>
                <th>次佳動作</th>
                <th>E[步數]</th>
                <th>多出步數</th>
              </tr>
            </thead>
            <tbody>
              {node.alternatives.map((alt) => (
                <tr key={alt.meta.key}>
                  <td>{alt.meta.labelZh}</td>
                  <td className="mono">{alt.qValue.toFixed(1)}</td>
                  <td className="mono" style={{ color: 'var(--amber)' }}>
                    +{alt.deltaQ.toFixed(1)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </aside>
  );
}
