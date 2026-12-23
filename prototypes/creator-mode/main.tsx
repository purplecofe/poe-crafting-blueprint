import {
  addEdge, Background, Controls, MarkerType, ReactFlow, ReactFlowProvider, useReactFlow,
  type Edge, type EdgeChangeset, type NodeChange, type NodeChangeset, type XYPosition,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LocaleProvider } from '../../src/i18n';
import { useNarrow } from '../../src/ui/canvas';
import '../../src/styles/app.css';
import { emptyBoard, MAX_FILE, newPart, PART_TYPES, parseBoard, type Board, type Part, type PartType } from './board';
import './creator.css';
import { EdgePanel, PartPanel } from './panel';
import { PART_NAMES, PartView, ResizeStart, type PartNode } from './parts';
import { createBoard, deleteBoard, listBoards, loadBoard, saveBoard, type Listed } from './store';

type Wire = Edge<{ jump: boolean }>;
interface Scene {
  readonly nodes: PartNode[];
  readonly edges: Wire[];
}
const nodeTypes = { part: PartView };
const DRAG_TYPE = 'application/x-board-part';
const HISTORY = 100;
const MAC = navigator.platform.startsWith('Mac');

const nodeOf = (id: string, { x, y }: XYPosition, part: Part): PartNode => ({
  id, type: 'part', position: { x, y }, data: { part }, ariaLabel: PART_NAMES[part.type],
  ...(part.type === 'frame' ? { width: part.w, height: part.h, zIndex: -1 } : {}),
});
const wireOf = (id: string, source: string, target: string, label: string, jump: boolean): Wire => ({ id, source, target, label, data: { jump } });
const sceneOf = (b: Board): Scene => ({
  nodes: b.nodes.map((n) => nodeOf(n.id, n, n.part)),
  edges: b.edges.map((e) => wireOf(e.id, e.from, e.to, e.label, e.jump)),
});
const sizeOf = (n: PartNode) => ({ w: n.width ?? n.measured?.width ?? 0, h: n.height ?? n.measured?.height ?? 0 });
const boardOf = (title: string, { nodes, edges }: Scene): Board => ({
  v: 2, title,
  nodes: nodes.map((n) => ({
    id: n.id, x: Math.round(n.position.x), y: Math.round(n.position.y),
    part: n.data.part.type === 'frame' ? { ...n.data.part, w: Math.round(sizeOf(n).w), h: Math.round(sizeOf(n).h) } : n.data.part,
  })),
  edges: edges.map((e) => ({ id: e.id, from: e.source, to: e.target, label: String(e.label ?? ''), jump: e.data?.jump ?? false })),
});

/** What lies wholly inside a frame moves with it. */
function inside(frame: PartNode, nodes: readonly PartNode[]): string[] {
  const { x, y } = frame.position;
  const { w, h } = sizeOf(frame);
  return nodes.filter((n) => {
    const s = sizeOf(n);
    return n !== frame && n.position.x >= x && n.position.y >= y && n.position.x + s.w <= x + w && n.position.y + s.h <= y + h;
  }).map((n) => n.id);
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: `${name.replace(/[\\/:*?"<>|]/g, '_') || 'board'}.json` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
const goTo = (id: string) => {
  history.replaceState(null, '', `${location.pathname}#${id}`);
  location.reload();
};
const failed = (what: string) => (e: unknown) => alert(`${what}：${String(e)}`);

type SaveState = 'saved' | 'waiting' | 'conflict' | { readonly error: string };

function Editor({ id, first, rev: firstRev, boards, left }: { id: string; first: Board; rev: number; boards: readonly Listed[]; left: number }) {
  const narrow = useNarrow();
  const flow = useReactFlow<PartNode, Wire>();
  const [title, setTitle] = useState(first.title);
  const [scene, setSceneState] = useState(() => sceneOf(first));
  const [save, setSave] = useState<SaveState>('saved');
  const [boxMode, setBoxMode] = useState(false);
  const [showJumps, setShowJumps] = useState(false);
  const [depth, setDepth] = useState({ past: 0, future: 0 });

  /* React Flow reports several changes before React renders again, so the newest scene is kept in a ref. */
  const now = useRef(scene);
  const setScene = useCallback((next: Scene) => {
    now.current = next;
    setSceneState(next);
  }, []);

  /* ---------- undo ---------- */
  const past = useRef<Scene[]>([]);
  const future = useRef<Scene[]>([]);
  const lastKey = useRef<string | null>(null);
  const counted = () => setDepth({ past: past.current.length, future: future.current.length });
  /** Call before a change. Changes with the same key in a row, such as typing in one field, are undone together. */
  const record = useCallback((key: string | null = null) => {
    if (key !== null && key === lastKey.current) return;
    lastKey.current = key;
    past.current = [...past.current.slice(1 - HISTORY), now.current];
    future.current = [];
    counted();
  }, []);
  const travel = useCallback((from: typeof past, to: typeof past) => {
    const scene = from.current.pop();
    if (!scene) return;
    to.current.push(now.current);
    lastKey.current = null;
    setScene(scene);
    counted();
  }, [setScene]);

  /* ---------- saving ---------- */
  const rev = useRef(firstRev);
  const stored = useRef(JSON.stringify(first));
  const titleNow = useRef(title);
  titleNow.current = title;
  const queue = useRef(Promise.resolve());
  const stopped = useRef(false);
  const persist = useCallback(() => {
    queue.current = queue.current.then(async () => {
      if (stopped.current) return;
      const board = boardOf(titleNow.current, now.current);
      const text = JSON.stringify(board);
      if (text === stored.current) return setSave('saved');
      setSave('waiting');
      try {
        const next = await saveBoard(id, board, rev.current);
        if (next === null) {
          stopped.current = true;
          return setSave('conflict');
        }
        rev.current = next;
        stored.current = text;
        setSave('saved');
      } catch (e) {
        setSave({ error: String(e) });
      }
    });
    return queue.current;
  }, [id]);
  useEffect(() => {
    if (narrow) return;
    const t = setTimeout(persist, 400);
    return () => clearTimeout(t);
  }, [scene, title, narrow, persist]);
  useEffect(() => {
    const hide = () => void (document.visibilityState === 'hidden' && persist());
    const leave = (e: BeforeUnloadEvent) => {
      if (JSON.stringify(boardOf(titleNow.current, now.current)) === stored.current) return;
      void persist();
      e.preventDefault();
    };
    document.addEventListener('visibilitychange', hide);
    addEventListener('beforeunload', leave);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      removeEventListener('beforeunload', leave);
    };
  }, [persist]);

  /* ---------- moving ---------- */
  const dragging = useRef(false);
  /** Contents of the dragged frames as they were when the drag began: a frame does not pick up what it passes over. */
  const carried = useRef(new Map<string, string[]>());
  const startDrag = (nodes: readonly PartNode[]) => {
    record();
    dragging.current = true;
    carried.current = new Map(nodes.filter((n) => n.data.part.type === 'frame').map((n) => [n.id, inside(now.current.nodes.find((x) => x.id === n.id)!, now.current.nodes)]));
  };
  const stopDrag = () => {
    dragging.current = false;
    carried.current.clear();
  };
  const onNodesChange = useCallback((changeset: NodeChangeset<PartNode>) => {
    const { nodes, edges } = now.current;
    const changes = changeset.toArray();
    const moved = new Set(changes.flatMap((c) => (c.type === 'position' ? [c.id] : [])));
    const extra: NodeChange<PartNode>[] = [];
    let keys = false;
    for (const c of changes) {
      if (c.type !== 'position' || !c.position) continue;
      const node = nodes.find((n) => n.id === c.id);
      if (!node) continue;
      const [dx, dy] = [c.position.x - node.position.x, c.position.y - node.position.y];
      if (dx === 0 && dy === 0) continue;
      // Resizing from the top or left moves a frame too, but not its contents.
      if (changes.some((d) => d.type === 'dimensions' && d.id === c.id)) continue;
      keys ||= !dragging.current;
      if (node.data.part.type !== 'frame') continue;
      const held = new Set(carried.current.get(c.id) ?? inside(node, nodes));
      for (const n of nodes) {
        if (!held.has(n.id) || moved.has(n.id)) continue;
        moved.add(n.id);
        extra.push({ type: 'position', id: n.id, position: { x: n.position.x + dx, y: n.position.y + dy } });
      }
    }
    if (keys) record('keys');
    changeset.add(extra);
    setScene({ nodes: changeset.applyTo(nodes), edges });
  }, [record, setScene]);
  const onEdgesChange = useCallback((changes: EdgeChangeset<Wire>) => {
    setScene({ nodes: now.current.nodes, edges: changes.applyTo(now.current.edges) });
  }, [setScene]);

  /* ---------- editing ---------- */
  const unselect = <T extends { selected?: boolean }>(xs: readonly T[]) => xs.map((x) => (x.selected ? { ...x, selected: false } : x));
  const add = (type: PartType, at?: XYPosition) => {
    record();
    const spot = flow.screenToFlowPosition({ x: innerWidth / 2 - 120, y: innerHeight / 3 });
    // Several in a row go below each other. A frame is meant to have cards on it.
    const taken = now.current.nodes.filter((n) => n.data.part.type !== 'frame');
    const covered = () => taken.find((n) => Math.abs(n.position.x - spot.x) < 430 && n.position.y < spot.y + 130 && spot.y < n.position.y + sizeOf(n).h + 20);
    if (type !== 'frame') for (let n = covered(); n; n = covered()) spot.y = n.position.y + sizeOf(n).h + 20;
    const node = nodeOf(crypto.randomUUID(), at ?? spot, newPart(type));
    setScene({ nodes: [...unselect(now.current.nodes), { ...node, selected: true }], edges: unselect(now.current.edges) });
  };
  const connect = (source: string, target: string) => {
    if (now.current.edges.some((e) => e.source === source && e.target === target)) return;
    record();
    setScene({ nodes: now.current.nodes, edges: addEdge(wireOf(crypto.randomUUID(), source, target, '', false), now.current.edges) });
  };
  const duplicate = useCallback(() => {
    const { nodes, edges } = now.current;
    const picked = nodes.filter((n) => n.selected);
    if (picked.length === 0) return;
    record();
    const ids = new Map(picked.map((n) => [n.id, crypto.randomUUID()]));
    const copies = picked.map((n) => ({ ...nodeOf(ids.get(n.id)!, { x: n.position.x + 40, y: n.position.y + 40 }, n.data.part), ...(n.width ? { width: n.width, height: n.height } : {}), selected: true }));
    const wires = edges.filter((e) => ids.has(e.source) && ids.has(e.target)).map((e) => ({ ...e, id: crypto.randomUUID(), source: ids.get(e.source)!, target: ids.get(e.target)!, selected: false }));
    setScene({ nodes: [...unselect(nodes), ...copies], edges: [...unselect(edges), ...wires] });
  }, [record, setScene]);

  useEffect(() => {
    if (narrow) return;
    const key = (e: KeyboardEvent) => {
      if (!(MAC ? e.metaKey : e.ctrlKey) || (e.target as Element).closest('input, textarea, select')) return;
      const k = e.key.toLowerCase();
      if (k === 'z') travel(...(e.shiftKey ? [future, past] as const : [past, future] as const));
      else if (k === 'd') duplicate();
      else return;
      e.preventDefault();
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [narrow, travel, duplicate]);

  /* ---------- drawing ---------- */
  const picked = scene.nodes.filter((n) => n.selected);
  const pickedWires = scene.edges.filter((e) => e.selected);
  const pickedKey = picked.map((n) => n.id).join(' ');
  const wires = useMemo(() => {
    const on = new Set(pickedKey.split(' '));
    return scene.edges.map((e): Wire => {
      const near = on.has(e.source) || on.has(e.target);
      return {
        ...e, type: 'smoothstep', markerEnd: { type: MarkerType.ArrowClosed },
        className: `${e.data?.jump ? 'jump' : ''} ${near ? 'near' : ''}`,
        hidden: !!e.data?.jump && !showJumps && !near && !e.selected,
      };
    });
  }, [scene.edges, pickedKey, showJumps]);

  const only = picked.length === 1 && pickedWires.length === 0 ? picked[0] : null;
  const wire = pickedWires.length === 1 && picked.length === 0 ? pickedWires[0] : null;
  const count = picked.length + pickedWires.length;
  const pair = picked.length === 2 && picked.every((n) => n.data.part.type !== 'frame') ? [...picked].sort((a, b) => a.position.x - b.position.x) : null;

  const openFile = async (file: File) => {
    const board = file.size <= MAX_FILE ? parseBoard(await file.text()) : null;
    if (!board) return alert('這不是可用的畫板檔案，目前的畫板沒有變動。');
    await persist();
    goTo(await createBoard(board));
  };

  return (
    <ResizeStart.Provider value={record}>
      <div className="b-canvas"
        onDragOver={(e) => e.dataTransfer.types.includes(DRAG_TYPE) && e.preventDefault()}
        onDrop={(e) => {
          const type = PART_TYPES.find((t) => t === e.dataTransfer.getData(DRAG_TYPE));
          if (!type) return;
          e.preventDefault();
          add(type, flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }));
        }}
      >
        <ReactFlow
          nodes={scene.nodes} edges={wires} nodeTypes={nodeTypes} className="dark"
          onNodesChange={onNodesChange} onEdgesChange={onEdgesChange}
          onConnect={(c) => connect(c.source, c.target)}
          onNodeDragStart={(_, node, nodes) => startDrag(nodes.length ? nodes : [node])} onNodeDragStop={stopDrag}
          onSelectionDragStart={(_, nodes) => startDrag(nodes)} onSelectionDragStop={stopDrag}
          onBeforeDelete={async () => (record(), true)}
          deleteKeyCode={narrow ? null : ['Backspace', 'Delete']}
          nodesDraggable={!narrow} nodesConnectable={!narrow} elementsSelectable={!narrow} nodesFocusable={!narrow} edgesFocusable={!narrow}
          selectionOnDrag={boxMode} panOnDrag={boxMode ? [1, 2] : true}
          elevateNodesOnSelect={false}
          onlyRenderVisibleElements
          minZoom={0.03} maxZoom={2} attributionPosition="bottom-left"
          defaultViewport={narrow ? { x: 20, y: 110, zoom: 0.45 } : { x: 230, y: 130, zoom: 0.7 }}
          ariaLabelConfig={{
            'node.a11yDescription.default': '按 Enter 選取，選取後用方向鍵移動，按 Delete 刪除。',
            'edge.a11yDescription.default': '按 Enter 選取，按 Delete 刪除。',
            'controls.zoomIn.ariaLabel': '放大', 'controls.zoomOut.ariaLabel': '縮小', 'controls.fitView.ariaLabel': '看全部', 'controls.ariaLabel': '縮放', 'handle.ariaLabel': '連接點',
          }}
        >
          <Background />
          <Controls showInteractive={false} position="bottom-right" />
        </ReactFlow>
      </div>

      <header id="b-top">
        {narrow ? <b>{title}</b> : <input aria-label="畫板名稱" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />}
        <span role="status" className={save === 'saved' || save === 'waiting' ? '' : 'bad'}>
          {save === 'saved' ? '已存在這個瀏覽器' : save === 'waiting' ? '儲存中…'
            : save === 'conflict' ? '另一個分頁改過這張畫板，這裡的修改沒有存。請先匯出，再重新整理。'
            : `沒有存成功，請先匯出檔案。${save.error}`}
        </span>
        <span className="acts">
          {boards.length > 1 && (
            <select aria-label="開啟其他畫板" value={id} onChange={(e) => {
              const to = e.target.value;
              void persist().then(() => goTo(to));
            }}>
              {boards.map((b) => <option key={b.id} value={b.id}>{b.id === id ? title : b.title}</option>)}
            </select>
          )}
          <button className="chip" onClick={() => download(title, JSON.stringify(boardOf(title, now.current)))}>匯出</button>
          {!narrow && (
            <>
              <label className="chip file">匯入<input type="file" accept=".json,application/json" onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) openFile(file).catch(failed('匯入失敗'));
              }} /></label>
              <button className="chip" onClick={() => void persist().then(() => createBoard(emptyBoard('新畫板'))).then(goTo).catch(failed('建立失敗'))}>新畫板</button>
              <button className="chip" onClick={() => {
                if (!confirm(`刪除「${title}」？刪除後無法復原。`)) return;
                stopped.current = true;
                stored.current = JSON.stringify(boardOf(title, now.current));
                void queue.current.then(() => deleteBoard(id)).then(() => goTo('')).catch(failed('刪除失敗'));
              }}>刪除畫板</button>
              <button className="chip" disabled={depth.past === 0} onClick={() => travel(past, future)}>復原</button>
              <button className="chip" disabled={depth.future === 0} onClick={() => travel(future, past)}>重做</button>
            </>
          )}
        </span>
        {left > 0 && <p>帶入了最常遇到的情況，另外 {left} 種少見情況沒有帶入。</p>}
      </header>

      {!narrow && (
        <nav id="b-tools" aria-label="元件">
          {PART_TYPES.map((t) => (
            <button key={t} draggable data-add={t} onDragStart={(e) => e.dataTransfer.setData(DRAG_TYPE, t)} onClick={() => add(t)}>{PART_NAMES[t]}</button>
          ))}
          <small>點一下或拖到畫板上。從卡片右側的圓點拉到另一張卡片，就能畫出路徑。</small>
          <button className="chip" aria-pressed={boxMode} onClick={() => setBoxMode(!boxMode)}>框選</button>
          {scene.edges.some((e) => e.data?.jump) && <button className="chip" aria-pressed={showJumps} onClick={() => setShowJumps(!showJumps)}>顯示跳接線</button>}
        </nav>
      )}

      {!narrow && count > 0 && (
        <aside id="b-panel" aria-label="編輯" onBlur={() => (lastKey.current = null)}>
          <h2>{only ? PART_NAMES[only.data.part.type] : wire ? '路徑' : `選了 ${count} 個`}</h2>
          {only && (
            <PartPanel key={`${only.id} ${depth.future}`} part={only.data.part} onChange={(part) => {
              record(`edit ${only.id}`);
              setScene({ nodes: now.current.nodes.map((n) => (n.id === only.id ? { ...n, data: { part } } : n)), edges: now.current.edges });
            }} />
          )}
          {wire && (
            <EdgePanel edge={{ label: String(wire.label ?? ''), jump: wire.data?.jump ?? false }} onChange={({ label, jump }) => {
              record(`edit ${wire.id}`);
              setScene({ nodes: now.current.nodes, edges: now.current.edges.map((e) => (e.id === wire.id ? { ...e, label, data: { jump } } : e)) });
            }} />
          )}
          <div className="acts">
            {pair && <button className="chip" onClick={() => connect(pair[0].id, pair[1].id)}>由左連到右</button>}
            {picked.length > 0 && <button className="chip" onClick={duplicate}>複製</button>}
            <button className="chip" onClick={() => void flow.deleteElements({ nodes: picked, edges: pickedWires })}>刪除</button>
          </div>
        </aside>
      )}
    </ResizeStart.Provider>
  );
}

function Broken({ raw }: { raw: unknown }) {
  return (
    <main className="b-broken">
      <h1>這張畫板讀不出來</h1>
      <p>原始資料還在，沒有被覆寫。</p>
      <button className="chip" onClick={() => download('board-raw', JSON.stringify(raw))}>下載原始資料</button>
      <button className="chip" onClick={() => void createBoard(emptyBoard('新畫板')).then(goTo).catch(failed('建立失敗'))}>開新畫板</button>
    </main>
  );
}

async function start() {
  const root = createRoot(document.getElementById('root')!);
  try {
    const boards = await listBoards();
    const wanted = location.hash.slice(1);
    const id = boards.some((b) => b.id === wanted) ? wanted : boards[0]?.id ?? await createBoard(emptyBoard('新畫板'));
    if (id !== wanted) history.replaceState(null, '', `${location.pathname}#${id}`);
    const found = await loadBoard(id);
    if (!found) throw new Error('Board disappeared while opening');
    root.render(
      <LocaleProvider value="zh">
        {'raw' in found
          ? <Broken raw={found.raw} />
          : <ReactFlowProvider><Editor id={id} first={found.board} rev={found.rev} boards={boards} left={Number(new URLSearchParams(location.search).get('left')) || 0} /></ReactFlowProvider>}
      </LocaleProvider>
    );
  } catch (e) {
    root.render(<main className="b-broken"><h1>畫板打不開</h1><p>這個瀏覽器可能停用了網站儲存空間。{String(e)}</p></main>);
  }
}
addEventListener('hashchange', () => location.reload());
void start();
