"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { nodeCatalog } from "@/config/node-catalog";
import { GRID_SIZE, canConnect, cellTaken, edgeFlow, inBounds } from "@/lib/graph";
import type { EdgeFlow, InfraGraph, NodeKind } from "@/types/graph";
import { HALF_W, boardBounds, edgePath, f, pts, toGrid, toScreen, type Pt } from "./iso";
import { CellHighlight, INK, NodeView } from "./node-art";

export const DND_TYPE = "application/x-configcraft-node";

export type Selection = { type: "node" | "edge"; id: string } | null;

export interface CanvasStat { label: string; value: string; icon: ReactNode }

interface Props {
  graph: InfraGraph;
  selection: Selection;
  stats: CanvasStat[];
  fitKey: number;
  onSelect: (selection: Selection) => void;
  onMoveStart: () => void;
  onMove: (id: string, x: number, y: number) => void;
  onConnect: (from: string, to: string) => void;
  onDropKind: (kind: NodeKind, x: number, y: number) => void;
}

type Mode =
  | { type: "idle" }
  | { type: "move"; id: string; client: Pt; moved: boolean }
  | { type: "connect"; from: string; point: Pt; over: string | null }
  | { type: "pan"; client: Pt; vb: ViewBox; moved: boolean };

interface ViewBox { x: number; y: number; w: number; h: number }

const packetColors: Record<EdgeFlow | "response", { fill: string; stroke: string }> = {
  request: { fill: "#f0a96b", stroke: INK },
  data: { fill: "#f0a96b", stroke: INK },
  response: { fill: "#9fd08f", stroke: INK },
  delivery: { fill: "#fffdf7", stroke: "#3e8f5a" },
};

export function IsoCanvas({ graph, selection, stats, fitKey, onSelect, onMoveStart, onMove, onConnect, onDropKind }: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [vb, setVb] = useState<ViewBox>(boardBounds);
  const [mode, setMode] = useState<Mode>({ type: "idle" });
  const modeRef = useRef<Mode>(mode);
  const [dropCell, setDropCell] = useState<(Pt & { ok: boolean }) | null>(null);
  const [paused, setPaused] = useState(false);
  const setModeBoth = (m: Mode) => { modeRef.current = m; setMode(m); };

  const nodesById = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph.nodes]);
  const ordered = useMemo(() => [...graph.nodes].sort((a, b) => a.x + a.y - (b.x + b.y) || a.y - b.y), [graph.nodes]);

  const toSvg = useCallback((clientX: number, clientY: number): Pt => {
    const svg = svgRef.current;
    const ctm = svg?.getScreenCTM();
    if (!svg || !ctm) return { x: 0, y: 0 };
    const p = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
    return { x: p.x, y: p.y };
  }, []);
  const cellAt = useCallback((clientX: number, clientY: number) => {
    const g = toGrid(toSvg(clientX, clientY));
    return { x: Math.round(g.x), y: Math.round(g.y) };
  }, [toSvg]);
  const nodeAt = useCallback((clientX: number, clientY: number) => {
    const el = document.elementFromPoint(clientX, clientY)?.closest("[data-node]");
    if (el) return el.getAttribute("data-node");
    const cell = cellAt(clientX, clientY);
    return graph.nodes.find((n) => n.x === cell.x && n.y === cell.y)?.id ?? null;
  }, [cellAt, graph.nodes]);

  const fit = useCallback(() => {
    if (!graph.nodes.length) { setVb(boardBounds()); return; }
    const ps = graph.nodes.map((n) => toScreen(n.x, n.y));
    const minX = Math.min(...ps.map((p) => p.x)) - HALF_W - 90, maxX = Math.max(...ps.map((p) => p.x)) + HALF_W + 90;
    const minY = Math.min(...ps.map((p) => p.y)) - 150, maxY = Math.max(...ps.map((p) => p.y)) + 100;
    const w = Math.max(maxX - minX, 760), h = Math.max(maxY - minY, 440);
    setVb({ x: (minX + maxX) / 2 - w / 2, y: (minY + maxY) / 2 - h / 2, w, h });
  }, [graph.nodes]);

  // Re-fit when the parent asks (hydration, templates, clear).
  const fitRef = useRef(fit);
  useEffect(() => { fitRef.current = fit; }, [fit]);
  useEffect(() => { fitRef.current(); }, [fitKey]);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      // Plain wheel scrolls the page; Ctrl/⌘ + wheel (and trackpad pinch) zooms the board.
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const p = toSvg(e.clientX, e.clientY);
      const k = Math.exp(Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY), 60) * 0.004);
      setVb((v) => {
        const w = Math.min(Math.max(v.w * k, 420), 2600), real = w / v.w;
        return { x: p.x - (p.x - v.x) * real, y: p.y - (p.y - v.y) * real, w, h: v.h * real };
      });
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [toSvg]);

  const zoom = (k: number) => setVb((v) => { const w = Math.min(Math.max(v.w * k, 420), 2600), real = w / v.w; return { x: v.x + (v.w - w) / 2, y: v.y + (v.h - v.h * real) / 2, w, h: v.h * real }; });

  function onPointerDown(e: ReactPointerEvent<SVGSVGElement>) {
    if (e.button !== 0) return;
    const target = e.target as Element;
    const handle = target.closest("[data-handle]")?.getAttribute("data-handle");
    const node = target.closest("[data-node]")?.getAttribute("data-node");
    const edge = target.closest("[data-edge]")?.getAttribute("data-edge");
    e.currentTarget.setPointerCapture(e.pointerId);
    if (handle) { onSelect({ type: "node", id: handle }); setModeBoth({ type: "connect", from: handle, point: toSvg(e.clientX, e.clientY), over: null }); }
    else if (node) setModeBoth({ type: "move", id: node, client: { x: e.clientX, y: e.clientY }, moved: false });
    else if (edge) { onSelect({ type: "edge", id: edge }); setModeBoth({ type: "idle" }); }
    else setModeBoth({ type: "pan", client: { x: e.clientX, y: e.clientY }, vb, moved: false });
  }

  function onPointerMove(e: ReactPointerEvent<SVGSVGElement>) {
    const m = modeRef.current;
    if (m.type === "move") {
      if (!m.moved && Math.hypot(e.clientX - m.client.x, e.clientY - m.client.y) < 5) return;
      if (!m.moved) { onMoveStart(); onSelect({ type: "node", id: m.id }); setModeBoth({ ...m, moved: true }); }
      const cell = cellAt(e.clientX, e.clientY), node = nodesById.get(m.id);
      if (node && inBounds(cell.x, cell.y) && (cell.x !== node.x || cell.y !== node.y) && !cellTaken(graph, cell.x, cell.y, m.id)) onMove(m.id, cell.x, cell.y);
    } else if (m.type === "connect") {
      const over = nodeAt(e.clientX, e.clientY);
      setModeBoth({ ...m, point: toSvg(e.clientX, e.clientY), over: over && over !== m.from ? over : null });
    } else if (m.type === "pan") {
      const ctm = svgRef.current?.getScreenCTM();
      if (!ctm) return;
      const dx = (e.clientX - m.client.x) / ctm.a, dy = (e.clientY - m.client.y) / ctm.d;
      if (!m.moved && Math.hypot(dx, dy) < 3) return;
      if (!m.moved) setModeBoth({ ...m, moved: true });
      setVb({ ...m.vb, x: m.vb.x - dx, y: m.vb.y - dy });
    }
  }

  function onPointerUp(e: ReactPointerEvent<SVGSVGElement>) {
    const m = modeRef.current;
    if (m.type === "move" && !m.moved) onSelect({ type: "node", id: m.id });
    if (m.type === "connect") { const to = nodeAt(e.clientX, e.clientY); if (to && to !== m.from) onConnect(m.from, to); }
    if (m.type === "pan" && !m.moved) onSelect(null);
    setModeBoth({ type: "idle" });
  }

  function onDragOver(e: DragEvent<HTMLDivElement>) {
    if (!e.dataTransfer.types.includes(DND_TYPE)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    const cell = cellAt(e.clientX, e.clientY);
    if (!inBounds(cell.x, cell.y)) { setDropCell(null); return; }
    const ok = !cellTaken(graph, cell.x, cell.y);
    setDropCell((c) => (c && c.x === cell.x && c.y === cell.y && c.ok === ok ? c : { ...cell, ok }));
  }
  function onDrop(e: DragEvent<HTMLDivElement>) {
    const kind = e.dataTransfer.getData(DND_TYPE) as NodeKind;
    setDropCell(null);
    if (!(kind in nodeCatalog)) return;
    e.preventDefault();
    const cell = cellAt(e.clientX, e.clientY);
    onDropKind(kind, Math.min(Math.max(cell.x, 0), GRID_SIZE - 1), Math.min(Math.max(cell.y, 0), GRID_SIZE - 1));
  }

  function togglePause() {
    const svg = svgRef.current;
    if (!svg) return;
    if (paused) svg.unpauseAnimations(); else svg.pauseAnimations();
    setPaused(!paused);
  }
  function replay() { svgRef.current?.setCurrentTime(0); svgRef.current?.unpauseAnimations(); setPaused(false); }

  const connectFrom = mode.type === "connect" ? nodesById.get(mode.from) : undefined;
  const connectValid = mode.type === "connect" && mode.over ? canConnect(graph, mode.from, mode.over).ok : false;
  const draggingId = mode.type === "move" && mode.moved ? mode.id : null;

  const gridLines = useMemo(() => {
    const lines: string[] = [];
    for (let i = -24; i <= GRID_SIZE + 24; i++) {
      const a = toScreen(-24 - 0.5, i - 0.5), b = toScreen(GRID_SIZE + 24 - 0.5, i - 0.5);
      const c = toScreen(i - 0.5, -24 - 0.5), d = toScreen(i - 0.5, GRID_SIZE + 24 - 0.5);
      lines.push(`M${f(a.x)},${f(a.y)}L${f(b.x)},${f(b.y)}M${f(c.x)},${f(c.y)}L${f(d.x)},${f(d.y)}`);
    }
    return lines.join("");
  }, []);
  const board = [toScreen(-0.5, -0.5), toScreen(GRID_SIZE - 0.5, -0.5), toScreen(GRID_SIZE - 0.5, GRID_SIZE - 0.5), toScreen(-0.5, GRID_SIZE - 0.5)];

  return <div className="iso-stage" onDragOver={onDragOver} onDragLeave={() => setDropCell(null)} onDrop={onDrop}>
    <div className="iso-hud">
      {stats.map((s) => <div key={s.label} className="iso-stat"><span>{s.icon}{s.label}</span><b>{s.value}</b></div>)}
    </div>
    <div className="iso-controls">
      <button type="button" onClick={replay} title="Restart the packet animation"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4.5h4.5"/></svg>Replay flow</button>
      <button type="button" onClick={togglePause} aria-pressed={paused}>{paused ? <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5l12 7-12 7z"/></svg> : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14M16 5v14"/></svg>}{paused ? "Play" : "Pause"}</button>
      <div className="iso-zoom">
        <button type="button" onClick={() => zoom(1 / 1.2)} aria-label="Zoom in">+</button>
        <button type="button" onClick={() => zoom(1.2)} aria-label="Zoom out">−</button>
        <button type="button" onClick={fit} aria-label="Fit to content" title="Fit"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/></svg></button>
      </div>
    </div>

    <svg ref={svgRef} className={`iso-svg mode-${mode.type}`} viewBox={`${f(vb.x)} ${f(vb.y)} ${f(vb.w)} ${f(vb.h)}`} preserveAspectRatio="xMidYMid meet"
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={() => setModeBoth({ type: "idle" })}
      role="application" aria-label="Infrastructure board. Drag components from the palette, drag the plus handle to connect.">
      <defs>
        <filter id="soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="7"/></filter>
        <linearGradient id="screen-glare" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#fff" stopOpacity=".28"/><stop offset=".45" stopColor="#fff" stopOpacity="0"/></linearGradient>
      </defs>
      <path d={gridLines} className="iso-grid"/>
      <polygon points={pts(board)} className="iso-board"/>
      {dropCell && <CellHighlight x={dropCell.x} y={dropCell.y} ok={dropCell.ok}/>}

      <g className="iso-edges">
        {graph.edges.map((edge) => {
          const a = nodesById.get(edge.from), b = nodesById.get(edge.to);
          if (!a || !b) return null;
          const d = edgePath(a, b);
          const flow = edgeFlow(a.kind, b.kind);
          const selected = selection?.type === "edge" && selection.id === edge.id;
          const len = Math.hypot(toScreen(a.x, a.y).x - toScreen(b.x, b.y).x, toScreen(a.x, a.y).y - toScreen(b.x, b.y).y) * 1.2;
          const dur = Math.max(1.6, len / 170);
          const phase = (edge.id.length % 7) * 0.31;
          return <g key={edge.id} data-edge={edge.id} className={`iso-edge flow-${flow}${selected ? " is-selected" : ""}`}>
            <path d={d} className="edge-hit"/>
            <path d={d} className="edge-rail"/>
            <path d={d} className="edge-line"/>
            {flow === "delivery"
              ? <circle r="6.5" fill={packetColors.delivery.fill} stroke={packetColors.delivery.stroke} strokeWidth="2.6" className="packet"><animateMotion path={d} dur={`${dur}s`} begin={`-${phase}s`} repeatCount="indefinite"/></circle>
              : <>
                <circle r="6.5" fill={packetColors[flow].fill} stroke={packetColors[flow].stroke} strokeWidth="2" className="packet"><animateMotion path={d} dur={`${dur}s`} begin={`-${phase}s`} repeatCount="indefinite"/></circle>
                <circle r="6.5" fill={packetColors.response.fill} stroke={packetColors.response.stroke} strokeWidth="2" className="packet"><animateMotion path={d} dur={`${dur}s`} begin={`-${phase + dur / 2}s`} repeatCount="indefinite" keyPoints="1;0" keyTimes="0;1" calcMode="linear"/></circle>
              </>}
          </g>;
        })}
      </g>

      {connectFrom && mode.type === "connect" && (() => { const s = toScreen(connectFrom.x, connectFrom.y); return <g className={`connect-preview ${mode.over ? (connectValid ? "ok" : "bad") : ""}`} pointerEvents="none">
        <line x1={f(s.x)} y1={f(s.y)} x2={f(mode.point.x)} y2={f(mode.point.y)}/>
        <circle cx={f(mode.point.x)} cy={f(mode.point.y)} r="8"/>
      </g>; })()}

      {ordered.map((node) => <NodeView key={node.id} node={node}
        selected={selection?.type === "node" && selection.id === node.id}
        target={mode.type === "connect" && mode.over === node.id ? (connectValid ? "valid" : "invalid") : null}
        dragging={draggingId === node.id}
        dim={mode.type === "connect" && node.id !== mode.from && !canConnect(graph, mode.from, node.id).ok}/>)}

      {!graph.nodes.length && <g className="iso-empty" pointerEvents="none">
        <text x="0" y={f(toScreen(GRID_SIZE / 2, GRID_SIZE / 2).y - 10)} textAnchor="middle">Drag components here</text>
        <text x="0" y={f(toScreen(GRID_SIZE / 2, GRID_SIZE / 2).y + 22)} textAnchor="middle" className="sub">or pick a template above</text>
      </g>}
    </svg>

    <div className="iso-legend" aria-label="Legend">
      <span><i className="lg-request"/>request</span>
      <span><i className="lg-response"/>response</span>
      <span><i className="lg-delivery"/>delivery</span>
    </div>
    <div className="iso-tip">Drag <b>+</b> to connect · <kbd>Ctrl</kbd>+scroll to zoom · <kbd>Del</kbd> removes</div>
  </div>;
}
