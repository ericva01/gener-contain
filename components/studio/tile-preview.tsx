import { nodeCatalog } from "@/config/node-catalog";
import type { GraphNode, NodeKind } from "@/types/graph";
import { NodeView } from "./node-art";

/** A single board tile drawn exactly as on the canvas, for docs and marketing pages. */
export default function TilePreview({ kind, props, label }: { kind: NodeKind; props?: Record<string, string>; label?: string }) {
  const spec = nodeCatalog[kind];
  const node: GraphNode = { id: `preview-${kind}`, kind, name: spec.defaultName, x: 0, y: 0, props: { ...spec.defaults, ...props } };
  return <svg viewBox="-125 -150 250 240" role="img" aria-label={label ?? `${spec.label} tile`} style={{ fontFamily: "var(--font-geist-mono)" }}>
    <defs>
      <filter id="soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="7"/></filter>
      <linearGradient id="screen-glare" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#fff" stopOpacity=".28"/><stop offset=".45" stopColor="#fff" stopOpacity="0"/></linearGradient>
    </defs>
    <NodeView node={node} selected={false} target={null} dragging={false} dim={false}/>
  </svg>;
}
