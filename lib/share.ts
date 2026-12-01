import { parseGraph } from "@/lib/graph";
import type { InfraGraph } from "@/types/graph";

export const SHARE_PARAM = "board";

/** Compact JSON: drop props equal to "" and ids are kept so edges stay valid. */
function compact(graph: InfraGraph) {
  return {
    version: graph.version,
    projectName: graph.projectName,
    nodes: graph.nodes.map((n) => ({ id: n.id, kind: n.kind, name: n.name, x: n.x, y: n.y, props: Object.fromEntries(Object.entries(n.props).filter(([, v]) => v !== "")) })),
    edges: graph.edges.map((e) => ({ id: e.id, from: e.from, to: e.to })),
  };
}

function toBase64Url(text: string) {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string) {
  const normal = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normal.padEnd(Math.ceil(normal.length / 4) * 4, "="));
  return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
}

export function encodeBoard(graph: InfraGraph): string {
  return toBase64Url(JSON.stringify(compact(graph)));
}

/** Decode and fully re-validate; anything malformed throws a friendly error. */
export function decodeBoard(value: string): InfraGraph {
  let json: string;
  try { json = fromBase64Url(value); } catch { throw new Error("This share link is damaged."); }
  try { return parseGraph(json); } catch { throw new Error("This share link doesn't contain a valid board."); }
}

export function shareUrl(graph: InfraGraph, base: string): string {
  const url = new URL(base);
  url.hash = `${SHARE_PARAM}=${encodeBoard(graph)}`;
  return url.toString();
}

/** Reads `#board=...` from a location hash, or null when absent. */
export function boardFromHash(hash: string): InfraGraph | null {
  const value = new URLSearchParams(hash.replace(/^#/, "")).get(SHARE_PARAM);
  return value ? decodeBoard(value) : null;
}
