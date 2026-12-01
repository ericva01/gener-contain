import { nodeCatalog } from "@/config/node-catalog";
import { generateGraphFiles } from "@/generators/graph";
import type { GraphNode, InfraGraph, NodeKind } from "@/types/graph";

type Spec = [kind: NodeKind, name?: string, props?: Record<string, string>];

/** Build a board from tiles (placed on a diagonal) and index pairs for edges. */
export function board(specs: Spec[], links: [number, number][] = [], projectName = "demo"): InfraGraph {
  const nodes: GraphNode[] = specs.map(([kind, name, props], i) => ({
    id: `n${i}`, kind, name: name ?? nodeCatalog[kind].defaultName, x: i % 12, y: Math.floor(i / 12) * 2, props: { ...nodeCatalog[kind].defaults, ...props },
  }));
  return { version: 1, projectName, nodes, edges: links.map(([a, b]) => ({ id: `e${a}-${b}`, from: nodes[a].id, to: nodes[b].id })) };
}

export function filesOf(graph: InfraGraph) {
  const files = generateGraphFiles(graph);
  const get = (path: string) => {
    const f = files.find((x) => x.path === path);
    if (!f) throw new Error(`Missing ${path}. Have: ${files.map((x) => x.path).join(", ")}`);
    return f.content;
  };
  return { files, paths: files.map((f) => f.path), get };
}
