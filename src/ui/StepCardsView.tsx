import { ArrowRight, CheckCircle2, ChevronDown, RotateCcw, Shield, Sparkles } from 'lucide-react';
import type { PolicyGraphModel } from '../solver/policyGraphExtractor';

interface StepCardsViewProps {
  model: PolicyGraphModel;
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string) => void;
}

export function StepCardsView({ model, selectedNodeId, onSelectNode }: StepCardsViewProps) {
  const mainlineNodes = model.mainlineNodeIds
    .map((id) => model.nodes.find((n) => n.id === id))
    .filter((n): n is NonNullable<typeof n> => Boolean(n));

  return (
    <section className="cards-view" aria-label="主幹步驟卡片清單">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 17 }}>{model.title}</h2>
          <div className="brand-sub">
            {model.baseName} (ilvl {model.ilvl}) · 點擊任一卡片右側檢視完整 Q 值比較與詞綴規則
          </div>
        </div>
        <span className="badge badge-gold">共 {mainlineNodes.length} 步主幹</span>
      </div>

      {mainlineNodes.map((node) => {
        const failBranches = node.branches.filter((b) => b.kind !== 'mainline');
        return (
          <article
            key={node.id}
            className={`step-card kind-${node.kind}`}
            data-selected={selectedNodeId === node.id}
            onClick={() => onSelectNode(node.id)}
          >
            <div className="step-card-header">
              <div>
                <div className="tag-row">
                  {node.kind === 'goal' ? (
                    <span className="badge badge-emerald">
                      <CheckCircle2 size={11} aria-hidden="true" />
                      完成目標
                    </span>
                  ) : (
                    <span className="badge badge-gold">步驟 {node.stepIndex}</span>
                  )}
                  <span className="tag-chip">{node.rarityLabel}</span>
                  <span className="tag-chip">{node.modSummary}</span>
                  {node.fracturedLabel && (
                    <span className="badge badge-violet">
                      <Shield size={11} aria-hidden="true" />
                      鎖定 {node.fracturedLabel}
                    </span>
                  )}
                  {node.desecratedLabel && (
                    <span className="badge badge-cyan">
                      <Sparkles size={11} aria-hidden="true" />
                      {node.desecratedLabel}
                    </span>
                  )}
                </div>
                <h3 className="step-card-title">{node.action.labelZh}</h3>
                <div className="brand-sub">{node.action.labelEn}</div>
              </div>
              <button
                type="button"
                className="btn"
                style={{ padding: '4px 10px', fontSize: 12 }}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectNode(node.id);
                }}
              >
                詳細分析
              </button>
            </div>

            <p className="step-card-rule">{node.action.ruleSummary}</p>

            <div className="step-card-metrics">
              <span>
                推進成功率：
                <strong style={{ color: 'var(--gold)' }}>
                  {node.kind === 'goal' ? '100%' : `${(node.forwardProb * 100).toFixed(node.forwardProb < 0.01 ? 2 : 1)}%`}
                </strong>
              </span>
              <span>剩餘期望步數：{node.expectedRemainingSteps.toFixed(1)} 步</span>
              <span>持有目標：{node.heldLabels.length > 0 ? node.heldLabels.join('、') : '尚無'}</span>
            </div>

            {failBranches.length > 0 && (
              <details
                className="branch-details"
                onClick={(e) => e.stopPropagation()}
              >
                <summary>
                  <span className="chevron" aria-hidden="true">
                    <ChevronDown size={14} />
                  </span>
                  展開骰歪補救與重開分支（{failBranches.length} 種情形）
                </summary>
                <div className="branch-list">
                  {failBranches.map((br) => (
                    <div key={br.id} className="branch-row">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span
                          className={`badge ${
                            br.kind === 'restart'
                              ? 'badge-crimson'
                              : br.kind === 'retry'
                              ? 'badge-amber'
                              : 'badge-cyan'
                          }`}
                        >
                          {br.kind === 'restart' ? (
                            <RotateCcw size={10} aria-hidden="true" />
                          ) : (
                            <ArrowRight size={10} aria-hidden="true" />
                          )}
                          {br.kind === 'restart' ? '重開' : br.kind === 'retry' ? '重試' : '補救'}
                        </span>
                        <span>{br.nextAction.labelZh}</span>
                      </div>
                      <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--text-secondary)' }}>
                        {(br.prob * 100).toFixed(br.prob < 0.01 ? 3 : 1)}% · 剩 {br.remainingSteps.toFixed(0)} 步
                      </span>
                    </div>
                  ))}
                </div>
              </details>
            )}
          </article>
        );
      })}
    </section>
  );
}
