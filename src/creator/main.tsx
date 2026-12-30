import {
  addEdge, Background, Controls, MarkerType, ReactFlow, ReactFlowProvider, useReactFlow,
  type Edge, type EdgeChangeset, type NodeChange, type NodeChangeset, type XYPosition,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { StrictMode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LocaleProvider, WORDS } from '../i18n';
import { creatorPathFor, HTML_LANG, initialLocale, pathFor, saveLocale } from '../i18n/locale';
import { useNarrow } from '../ui/canvas';
import { CrashScreen } from '../ui/crash';
import { StatusScreen } from '../ui/status';
import '../styles/app.css';
import { emptyBoard, MAX_FILE, newPart, PART_TYPES, parseBoard, type Board, type Part, type PartType } from './board';
import './creator.css';
import { DRAG_TYPE, Palette } from './palette';
import { EdgePanel, Panel, PartPanel } from './panel';
import { PartView, ResizeStart, type PartNode } from './parts';
import { createBoard, deleteBoard, listBoards, loadBoard, saveBoard, type Listed } from './store';
import { TopBar, type SaveState } from './topbar';

type Wire = Edge<{ jump: boolean }>;
interface Scene {
  readonly nodes: PartNode[];
  readonly edges: Wire[];
}
/** Fixed until the page reloads; switching the language reloads it. */
const locale = initialLocale();
const { m } = WORDS[locale];
const { creator } = m;

const nodeTypes = { part: PartView };
const HISTORY = 100;
const MAC = navigator.platform.startsWith('Mac');

const nodeOf = (id: string, { x, y }: XYPosition, part: Part): PartNode => ({
  id, type: 'part', position: { x, y }, data: { part }, ariaLabel: creator.parts[part.type],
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
const failed = (message: (reason: string) => string) => (e: unknown) => alert(message(String(e)));

function Editor({ id, first, rev: firstRev, boards }: { id: string; first: Board; rev: number; boards: readonly Listed[] }) {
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
    const node = nodeOf(crypto.randomUUID(), at ?? spot, newPart(type, creator.fresh));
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
    if (!board) return alert(creator.badFile);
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
            'node.a11yDescription.default': creator.a11y.node,
            'edge.a11yDescription.default': creator.a11y.edge,
            'controls.zoomIn.ariaLabel': m.zoomIn, 'controls.zoomOut.ariaLabel': m.zoomOut, 'controls.fitView.ariaLabel': m.fitAll, 'controls.ariaLabel': creator.a11y.zoom, 'handle.ariaLabel': creator.a11y.handle,
          }}
        >
          <Background />
          <Controls showInteractive={false} position="bottom-right" />
        </ReactFlow>
      </div>

      <TopBar
        id={id} title={title} boards={boards} save={save} narrow={narrow} canUndo={depth.past > 0} canRedo={depth.future > 0}
        onTitle={setTitle}
        onOpen={(to) => void persist().then(() => goTo(to))}
        onNew={() => void persist().then(() => createBoard(emptyBoard(creator.newBoard))).then(goTo).catch(failed(creator.createFailed))}
        onImport={(file) => void openFile(file).catch(failed(creator.importFailed))}
        onExport={() => download(title, JSON.stringify(boardOf(title, now.current)))}
        onDelete={() => {
          if (!confirm(creator.askDelete(title))) return;
          stopped.current = true;
          stored.current = JSON.stringify(boardOf(title, now.current));
          void queue.current.then(() => deleteBoard(id)).then(() => goTo('')).catch(failed(creator.deleteFailed));
        }}
        onUndo={() => travel(past, future)} onRedo={() => travel(future, past)}
        onLocale={(next) => void persist().then(() => {
          saveLocale(next);
          location.assign(creatorPathFor(next) + location.hash);
        })}
      />

      {!narrow && (
        <Palette onAdd={add}>
          <button className="chip" aria-pressed={boxMode} onClick={() => setBoxMode(!boxMode)}>{creator.boxSelect}</button>
          {scene.edges.some((e) => e.data?.jump) && <button className="chip" aria-pressed={showJumps} onClick={() => setShowJumps(!showJumps)}>{creator.showJumps}</button>}
        </Palette>
      )}

      {!narrow && count > 0 && (
        <Panel
          type={only?.data.part.type ?? null} title={wire ? creator.path : creator.picked(count)} onBlur={() => (lastKey.current = null)}
          onClose={() => setScene({ nodes: unselect(now.current.nodes), edges: unselect(now.current.edges) })}
          actions={
            <>
              {pair && <button className="chip" onClick={() => connect(pair[0].id, pair[1].id)}>{creator.connect}</button>}
              {picked.length > 0 && <button className="chip" onClick={duplicate}>{creator.duplicate}</button>}
              <button className="chip danger" onClick={() => void flow.deleteElements({ nodes: picked, edges: pickedWires })}>{creator.remove}</button>
            </>
          }
        >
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
        </Panel>
      )}
    </ResizeStart.Provider>
  );
}

function Broken({ raw }: { raw: unknown }) {
  return (
    <StatusScreen state="failed" title={creator.unreadable} note={creator.unreadableNote}>
      <button onClick={() => download('board-raw', JSON.stringify(raw))}>{creator.downloadRaw}</button>
      <button onClick={() => void createBoard(emptyBoard(creator.newBoard)).then(goTo).catch(failed(creator.createFailed))}>{creator.openNew}</button>
    </StatusScreen>
  );
}

async function open() {
  try {
    const boards = await listBoards();
    const wanted = location.hash.slice(1);
    const id = boards.some((b) => b.id === wanted) ? wanted : boards[0]?.id ?? await createBoard(emptyBoard(creator.newBoard));
    history.replaceState(null, '', `${creatorPathFor(locale)}${location.search}#${id}`);
    const found = await loadBoard(id);
    if (!found) throw new Error('Board disappeared while opening');
    return 'raw' in found
      ? <Broken raw={found.raw} />
      : <ReactFlowProvider><Editor id={id} first={found.board} rev={found.rev} boards={boards} /></ReactFlowProvider>;
  } catch (e) {
    return (
      <StatusScreen state="failed" title={creator.unavailable} note={creator.unavailableNote(String(e))}>
        <button onClick={() => location.reload()}>{m.reload}</button>
        <a href={pathFor(locale)}>{creator.toPlanner}</a>
      </StatusScreen>
    );
  }
}

document.documentElement.lang = HTML_LANG[locale];
document.title = creator.title;
addEventListener('hashchange', () => location.reload());
// The loading screen in the page stays until the board is read.
void open().then((page) =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <LocaleProvider value={locale}>
        <CrashScreen>{page}</CrashScreen>
      </LocaleProvider>
    </StrictMode>
  )
);
