import { useMemo, useState } from 'react';
import dagre from '@dagrejs/dagre';
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { CheckCircle2, Eye, EyeOff, RotateCcw, Shield, Sparkles } from 'lucide-react';
import type { PolicyGraphModel, PolicyGraphNode } from '../solver/policyGraphExtractor';

interface PolicyFlowNodeData extends Record<string, unknown> {
  modelNode: PolicyGraphNode;
  isSelected: boolean;
}

function PolicyCardNode({ data }: NodeProps<Node<PolicyFlowNodeData>>) {
  const n = data.modelNode;
  const stageBadge =
    n.kind === 'goal' ? (
      <span className="badge badge-emerald">
        <CheckCircle2 size={11} aria-hidden="true" />
        完成
      </span>
    ) : n.kind === 'restart' ? (
      <span className="badge badge-crimson">
        <RotateCcw size={11} aria-hidden="true" />
        重開
      </span>
    ) : n.kind === 'recovery' ? (
      <span className="badge badge-cyan">
        <Sparkles size={11} aria-hidden="true" />
        補救
      </span>
    ) : (
      <span className="badge badge-gold">
        {n.stepIndex !== null ? `步驟 ${n.stepIndex}` : '主幹'}
      </span>
    );

  return (
    <div className={`policy-node kind-${n.kind}`} data-selected={data.isSelected}>
      <Handle type="target" position={Position.Top} style={{ background: '#dfb35c', width: 8, height: 8 }} />
      <div className="node-top">
        {stageBadge}
        <span className="tag-chip">{n.modSummary}</span>
      </div>
      <div className="node-action-zh">{n.action.labelZh}</div>
      <div className="node-action-en">{n.action.labelEn}</div>
      {n.heldLabels.length > 0 && n.kind !== 'restart' && (
        <div className="node-held">
          {n.heldLabels.slice(0, 4).map((lbl) => (
            <span key={lbl} className="node-held-pill">
              {lbl}
            </span>
          ))}
          {n.heldLabels.length > 4 && (
            <span className="node-held-pill">+{n.heldLabels.length - 4}</span>
          )}
          {n.fracturedLabel && (
            <span className="badge badge-violet" style={{ padding: '0 5px', fontSize: 10 }}>
              <Shield size={9} aria-hidden="true" />
              鎖
            </span>
          )}
        </div>
      )}
      <div className="node-stats">
        <span>
          {n.kind === 'goal'
            ? '成功率 100%'
            : n.kind === 'restart'
            ? '換新白底'
            : n.kind === 'recovery'
            ? '分支補救'
            : `推進 ${(n.forwardProb * 100).toFixed(n.forwardProb < 0.01 ? 2 : 1)}%`}
        </span>
        <span>E[剩] {n.expectedRemainingSteps.toFixed(0)}</span>
      </div>
      <Handle type="source" position={Position.Bottom} style={{ background: '#dfb35c', width: 8, height: 8 }} />
    </div>
  );
}

const nodeTypes = { policyNode: PolicyCardNode };

interface PolicyNodeGraphProps {
  model: PolicyGraphModel;
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string) => void;
}

export function PolicyNodeGraph({ model, selectedNodeId, onSelectNode }: PolicyNodeGraphProps) {
  const [showBranches, setShowBranches] = useState(true);

  const { flowNodes, flowEdges } = useMemo(() => {
    const visibleEdges = showBranches
      ? model.edges
      : model.edges.filter((e) => e.kind === 'mainline');
    const visibleNodeIds = new Set<string>(model.mainlineNodeIds);
    if (showBranches) {
      for (const n of model.nodes) visibleNodeIds.add(n.id);
    }

    const g = new dagre.graphlib.Graph();
    g.setDefaultEdgeLabel(() => ({}));
    g.setGraph({ rankdir: 'TB', ranksep: 72, nodesep: 42, marginx: 40, marginy: 60 });

    const visibleNodes = model.nodes.filter((n) => visibleNodeIds.has(n.id));
    for (const n of visibleNodes) {
      g.setNode(n.id, {
        width: n.kind === 'restart' ? 200 : 252,
        height: n.kind === 'restart' ? 120 : 152,
      });
    }
    for (const e of visibleEdges) {
      if (e.source !== e.target && visibleNodeIds.has(e.source) && visibleNodeIds.has(e.target)) {
        g.setEdge(e.source, e.target);
      }
    }
    dagre.layout(g);

    const nodes: Node<PolicyFlowNodeData>[] = visibleNodes.map((n) => {
      const pos = g.node(n.id);
      const w = n.kind === 'restart' ? 200 : 252;
      const h = n.kind === 'restart' ? 120 : 152;
      return {
        id: n.id,
        type: 'policyNode',
        position: { x: pos.x - w / 2, y: pos.y - h / 2 },
        data: { modelNode: n, isSelected: n.id === selectedNodeId },
      };
    });

    const edges: Edge[] = visibleEdges.map((e) => {
      const stroke =
        e.kind === 'mainline'
          ? '#dfb35c'
          : e.kind === 'recovery'
          ? '#58c4dd'
          : e.kind === 'retry'
          ? '#f0a84b'
          : '#ef6a6a';
      return {
        id: e.id,
        source: e.source,
        target: e.target,
        label: e.label,
        type: e.source === e.target ? 'default' : 'smoothstep',
        animated: e.kind === 'mainline',
        style: {
          stroke,
          strokeWidth: e.kind === 'mainline' ? 2.4 : 1.7,
          strokeDasharray:
            e.kind === 'restart' ? '4 4' : e.kind === 'recovery' || e.kind === 'retry' ? '6 4' : undefined,
        },
        labelStyle: { fill: stroke, fontSize: 11, fontWeight: 700, fontFamily: 'var(--font-mono)' },
        labelBgStyle: { fill: '#12161f', fillOpacity: 0.92 },
        labelBgPadding: [6, 3],
        labelBgBorderRadius: 4,
        markerEnd: { type: MarkerType.ArrowClosed, color: stroke, width: 16, height: 16 },
      };
    });

    return { flowNodes: nodes, flowEdges: edges };
  }, [model, showBranches, selectedNodeId]);

  return (
    <div className="graph-wrapper" role="region" aria-label="互動式條件策略分支圖">
      <div className="graph-overlay-toolbar">
        <button
          type="button"
          className="btn"
          style={{ padding: '4px 9px', fontSize: 12 }}
          onClick={() => setShowBranches((v) => !v)}
        >
          {showBranches ? <EyeOff size={13} aria-hidden="true" /> : <Eye size={13} aria-hidden="true" />}
          {showBranches ? '隱藏補救/重開分支' : '顯示補救/重開分支'}
        </button>
        <div className="graph-legend" aria-label="連線圖例">
          <span className="legend-item" style={{ color: 'var(--gold)' }}>
            <span className="legend-swatch" />
            成功推進
          </span>
          <span className="legend-item" style={{ color: 'var(--cyan)' }}>
            <span className="legend-swatch dashed" />
            補救路線
          </span>
          <span className="legend-item" style={{ color: 'var(--amber)' }}>
            <span className="legend-swatch dashed" />
            同階重試
          </span>
          <span className="legend-item" style={{ color: 'var(--crimson)' }}>
            <span className="legend-swatch dotted" />
            換新重開
          </span>
        </div>
      </div>

      <div className="graph-flow-canvas">
        <ReactFlow
          nodes={flowNodes}
          edges={flowEdges}
          nodeTypes={nodeTypes}
          fitView
          fitViewOptions={{ padding: 0.2 }}
          minZoom={0.25}
          maxZoom={1.6}
          onNodeClick={(_, node) => onSelectNode(node.id)}
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} color="#242c3d" gap={22} size={1.2} />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
    </div>
  );
}
