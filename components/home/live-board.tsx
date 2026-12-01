"use client";

import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import { IsoCanvas, type CanvasStat, type Selection } from "@/components/studio/iso-canvas";
import { nodeCatalog } from "@/config/node-catalog";
import { generateGraphFiles } from "@/generators/graph";
import { canConnect, cellTaken, inBounds, updateNode } from "@/lib/graph";
import { encodeBoard } from "@/lib/share";
import type { GraphNode, InfraGraph, NodeKind } from "@/types/graph";

const node = (i: number, kind: NodeKind, x: number, y: number, name?: string, props: Record<string, string> = {}): GraphNode =>
  ({ id: `demo-${i}`, kind, name: name ?? nodeCatalog[kind].defaultName, x, y, props: { ...nodeCatalog[kind].defaults, ...props } });

/** A small, readable stack: traffic on the left, delivery on top. */
export function demoBoard(): InfraGraph {
  const nodes = [
    node(0, "user", 0, 5), node(1, "nginx", 3, 5), node(2, "app", 6, 4, "web"), node(3, "postgres", 9, 5),
    node(4, "redis", 8, 2), node(5, "github", 3, 1), node(6, "actions", 6, 0),
  ];
  const link = (a: number, b: number) => ({ id: `e-${a}-${b}`, from: nodes[a].id, to: nodes[b].id });
  return { version: 1, projectName: "demo-shop", nodes, edges: [link(0, 1), link(1, 2), link(2, 3), link(2, 4), link(5, 6)] };
}

const noop = () => {};

export default function LiveBoard() {
  const [graph, setGraph] = useState(demoBoard);
  const [selection, setSelection] = useState<Selection>(null);
  const files = useMemo(() => generateGraphFiles(graph), [graph]);
  const href = useMemo(() => `/generator#board=${encodeBoard(graph)}`, [graph]);
  const stats: CanvasStat[] = [
    { label: "Tiles", value: String(graph.nodes.length), icon: null },
    { label: "Files", value: String(files.length), icon: null },
  ];
  const onMove = useCallback((id: string, x: number, y: number) => setGraph((g) => (inBounds(x, y) && !cellTaken(g, x, y, id) ? updateNode(g, id, { x, y }) : g)), []);
  const onConnect = useCallback((from: string, to: string) => setGraph((g) => { const r = canConnect(g, from, to); return r.ok ? { ...g, edges: [...g.edges, r.edge] } : g; }), []);

  return <div className="live-board" aria-label="Live demo board">
    <div className="live-board-bar">
      <strong><i aria-hidden="true"/>Live board · drag a tile</strong>
      <Link href={href}>Open in builder →</Link>
    </div>
    <IsoCanvas graph={graph} selection={selection} stats={stats} fitKey={0} compact autoPlay
      onSelect={setSelection} onMoveStart={noop} onMove={onMove} onConnect={onConnect} onDropKind={noop}/>
    <div className="live-board-foot" aria-label="Files generated from this board">
      {files.slice(0, 6).map((f) => <span key={f.path}>{f.path}</span>)}
      {files.length > 6 && <span>+{files.length - 6} more</span>}
    </div>
  </div>;
}
