import { memo } from "react";
import { nodeCatalog, type NodeShape } from "@/config/node-catalog";
import type { GraphNode } from "@/types/graph";
import { glyphs, nodeCaption, nodeGlyph, type Glyph } from "./icons";
import { HALF_H, HALF_W, diamond, f, pts, roundedPath, shade, toScreen, type Pt } from "./iso";

export const INK = "#2b2622";
const SLAB_W = HALF_W * 0.84, SLAB_H = HALF_H * 0.84, SLAB_T = 16;

export function Slab({ c, tone = "#f4efe6", ring }: { c: Pt; tone?: string; ring?: string }) {
  const l = { x: c.x - SLAB_W, y: c.y }, b = { x: c.x, y: c.y + SLAB_H }, r = { x: c.x + SLAB_W, y: c.y };
  const side = [l, b, r, { x: r.x, y: r.y + SLAB_T }, { x: b.x, y: b.y + SLAB_T }, { x: l.x, y: l.y + SLAB_T }];
  return <g>
    <path d={roundedPath(diamond({ x: c.x, y: c.y + SLAB_T + 10 }, SLAB_W + 6, SLAB_H + 3), 18)} fill="#1d2a33" opacity=".09" filter="url(#soft)"/>
    <path d={roundedPath(side, 12)} fill={shade(tone, -0.1)} stroke={INK} strokeWidth="2.4" strokeLinejoin="round"/>
    <path d={roundedPath(diamond(c, SLAB_W, SLAB_H), 15)} fill={tone} stroke={INK} strokeWidth="2.4" strokeLinejoin="round"/>
    <path d={roundedPath(diamond({ x: c.x, y: c.y + 2 }, SLAB_W - 10, SLAB_H - 5), 12)} fill="none" stroke="#fff" strokeOpacity=".55" strokeWidth="1.5"/>
    {ring && <path d={roundedPath(diamond(c, SLAB_W + 7, SLAB_H + 4), 17)} fill="none" stroke={ring} strokeWidth="3" strokeDasharray="7 6" className="slab-ring"/>}
  </g>;
}

function GlyphPath({ glyph, transform, color, size = 1 }: { glyph: Glyph; transform: string; color: string; size?: number }) {
  return glyph.mode === "fill"
    ? <path d={glyph.path} transform={transform} fill={color}/>
    : <path d={glyph.path} transform={transform} fill="none" stroke={color} strokeWidth={1.8 / size} strokeLinecap="round" strokeLinejoin="round"/>;
}

/** Glyph lying flat on an isometric top face centred at t with half-width w. */
function topFaceLogo(glyph: Glyph, t: Pt, w: number, color: string) {
  const k = (w * 0.62) / 24;
  return <GlyphPath glyph={glyph} color={color} size={k} transform={`matrix(${f(k)},${f(k / 2)},${f(-k)},${f(k / 2)},${f(t.x)},${f(t.y - 12 * k)})`}/>;
}

function Box({ c, w, h, color, glyph }: { c: Pt; w: number; h: number; color: string; glyph?: Glyph }) {
  const t = { x: c.x, y: c.y - h };
  const top = diamond(t, w, w / 2);
  const left = [{ x: c.x - w, y: c.y - h }, { x: c.x, y: c.y - h + w / 2 }, { x: c.x, y: c.y + w / 2 }, { x: c.x - w, y: c.y }];
  const right = [{ x: c.x, y: c.y - h + w / 2 }, { x: c.x + w, y: c.y - h }, { x: c.x + w, y: c.y }, { x: c.x, y: c.y + w / 2 }];
  return <g strokeLinejoin="round">
    <path d={roundedPath(left, 3)} fill={color} stroke={INK} strokeWidth="2"/>
    <path d={roundedPath(right, 3)} fill={shade(color, -0.22)} stroke={INK} strokeWidth="2"/>
    <path d={roundedPath(top, 4)} fill={shade(color, 0.28)} stroke={INK} strokeWidth="2"/>
    {glyph && topFaceLogo(glyph, t, w, "#fff")}
  </g>;
}

function Cylinder({ c, rx, h, color, glyph, id }: { c: Pt; rx: number; h: number; color: string; glyph?: Glyph; id: string }) {
  const ry = rx / 2, top = c.y - h;
  const body = `M${c.x - rx},${top} L${c.x - rx},${c.y} A${rx},${ry} 0 0 0 ${c.x + rx},${c.y} L${c.x + rx},${top} Z`;
  const k = (rx * 0.95) / 24;
  return <g>
    <defs><linearGradient id={`cyl-${id}`} x1="0" x2="1"><stop offset="0" stopColor={shade(color, 0.1)}/><stop offset=".55" stopColor={color}/><stop offset="1" stopColor={shade(color, -0.3)}/></linearGradient></defs>
    <path d={body} fill={`url(#cyl-${id})`} stroke={INK} strokeWidth="2" strokeLinejoin="round"/>
    <path d={`M${c.x - rx},${top + h * 0.5} A${rx},${ry} 0 0 0 ${c.x + rx},${top + h * 0.5}`} fill="none" stroke="#fff" strokeOpacity=".45" strokeWidth="2"/>
    <ellipse cx={c.x} cy={top} rx={rx} ry={ry} fill={shade(color, 0.3)} stroke={INK} strokeWidth="2"/>
    {glyph && <GlyphPath glyph={glyph} color="#fff" size={k} transform={`matrix(${f(k)},0,0,${f(k / 2)},${f(c.x - 12 * k)},${f(top - 6 * k)})`}/>}
  </g>;
}

function Laptop({ c }: { c: Pt }) {
  const base = { x: c.x - 4, y: c.y + 4 }, w = 40, h = 7;
  const tt = { x: base.x, y: base.y - h - w / 2 }, tr = { x: base.x + w, y: base.y - h };
  const lift = { x: 10, y: -52 };
  const screen = [tt, tr, { x: tr.x + lift.x, y: tr.y + lift.y }, { x: tt.x + lift.x, y: tt.y + lift.y }];
  const inset = (p: Pt[], d: number) => { const cx = p.reduce((s, q) => s + q.x, 0) / 4, cy = p.reduce((s, q) => s + q.y, 0) / 4; return p.map((q) => ({ x: q.x + (cx - q.x) * d, y: q.y + (cy - q.y) * d })); };
  const kb = diamond({ x: base.x - 4, y: base.y - h + 1 }, 24, 12);
  return <g strokeLinejoin="round">
    <Box c={base} w={w} h={h} color="#c3c7d3"/>
    <path d={roundedPath(kb, 3)} fill="#5967a8" stroke={INK} strokeWidth="1.4"/>
    {[-1, 0, 1].map((i) => <line key={i} x1={f(kb[3].x + 8 + i * 6)} y1={f(kb[3].y - 4 + i * 3 + 6)} x2={f(kb[1].x - 16 + i * 6)} y2={f(kb[1].y - 16 + i * 3 + 6)} stroke="#c5cdf3" strokeWidth="1.2" strokeDasharray="2.5 2"/>)}
    <path d={roundedPath(diamond({ x: base.x + 10, y: base.y - h + 9 }, 7, 3.5), 2)} fill="#8fe0c0" stroke={INK} strokeWidth="1.2"/>
    <path d={roundedPath(screen, 5)} fill="#d7dae3" stroke={INK} strokeWidth="2.2"/>
    <path d={roundedPath(inset(screen, 0.16), 3)} fill="#26346b"/>
    <path d={roundedPath(inset(screen, 0.16), 3)} fill="url(#screen-glare)"/>
    <line x1={tt.x} y1={tt.y} x2={tr.x} y2={tr.y} stroke="#e9b04f" strokeWidth="3" strokeLinecap="round"/>
  </g>;
}

function Tower({ c, color, glyph }: { c: Pt; color: string; glyph: Glyph }) {
  const w = 27, h = 66;
  return <g>
    <Box c={c} w={w} h={h} color={color} glyph={glyph}/>
    {[0.3, 0.5, 0.7].map((k) => { const y = c.y - h * (1 - k); return <line key={k} x1={f(c.x - w + 6)} y1={f(y + 3)} x2={f(c.x - 6)} y2={f(y + w / 2 - 3)} stroke="#fff" strokeOpacity=".55" strokeWidth="2.2" strokeLinecap="round"/>; })}
    <circle cx={f(c.x - 9)} cy={f(c.y - 8)} r="2.4" fill="#8fe0a4" stroke={INK} strokeWidth="1"/>
  </g>;
}

function Stack({ c, color, glyph }: { c: Pt; color: string; glyph: Glyph }) {
  return <g>
    {[0, 1, 2].map((i) => <Box key={i} c={{ x: c.x, y: c.y - i * 13 }} w={34 - i * 2} h={8} color={i === 2 ? color : shade(color, 0.35 - i * 0.1)} glyph={i === 2 ? glyph : undefined}/>)}
  </g>;
}

export function objectTop(shape: NodeShape) {
  return { laptop: 74, box: 66, cylinder: 66, tower: 96, pipe: 60, stack: 56 }[shape];
}

function NodeObject({ node }: { node: GraphNode }) {
  const spec = nodeCatalog[node.kind];
  const c = toScreen(node.x, node.y);
  const glyph = nodeGlyph(node);
  switch (spec.shape) {
    case "laptop": return <Laptop c={c}/>;
    case "cylinder": return <Cylinder c={{ x: c.x, y: c.y + 4 }} rx={30} h={40} color={spec.color} glyph={glyph} id={node.id}/>;
    case "tower": return <Tower c={{ x: c.x, y: c.y + 2 }} color={spec.color} glyph={glyph}/>;
    case "stack": return <Stack c={{ x: c.x, y: c.y + 2 }} color={spec.color} glyph={glyph}/>;
    case "pipe": return <g><Box c={{ x: c.x, y: c.y + 2 }} w={36} h={30} color={spec.color} glyph={glyph}/></g>;
    default: return <Box c={{ x: c.x, y: c.y + 2 }} w={36} h={42} color={spec.color} glyph={glyph}/>;
  }
}

export function Pill({ x, y, text, glyph, tone = "#fffdf7", size = 15 }: { x: number; y: number; text: string; glyph?: Glyph; tone?: string; size?: number }) {
  const charW = size * 0.61, iconW = glyph ? size + 7 : 0;
  const w = text.length * charW + iconW + 26, h = size + 17;
  const left = x - w / 2;
  return <g className="pill">
    <rect x={f(left)} y={f(y - h / 2 + 3)} width={f(w)} height={h} rx={h / 2} fill={INK}/>
    <rect x={f(left)} y={f(y - h / 2)} width={f(w)} height={h} rx={h / 2} fill={tone} stroke={INK} strokeWidth="2.2"/>
    {glyph && <GlyphPath glyph={glyph} color={INK} size={size / 24} transform={`translate(${f(left + 13)},${f(y - size / 2)}) scale(${f(size / 24)})`}/>}
    <text x={f(left + 13 + iconW + (w - 26 - iconW) / 2)} y={f(y + size * 0.36)} textAnchor="middle" fontSize={size} fontWeight="700" fill={INK}>{text}</text>
  </g>;
}

export interface NodeViewProps {
  node: GraphNode;
  selected: boolean;
  target: "valid" | "invalid" | null;
  dragging: boolean;
  dim: boolean;
}

export const NodeView = memo(function NodeView({ node, selected, target, dragging, dim }: NodeViewProps) {
  const spec = nodeCatalog[node.kind];
  const c = toScreen(node.x, node.y);
  const ring = target === "valid" ? "#2f9a57" : target === "invalid" ? "#c2453a" : selected ? "#e0893f" : undefined;
  const handle = { x: c.x + SLAB_W - 6, y: c.y + 10 };
  return <g data-node={node.id} role="button" tabIndex={0} aria-label={`${spec.label} ${node.name}`} aria-pressed={selected}
    className={`iso-node${dragging ? " is-dragging" : ""}${dim ? " is-dim" : ""}`}>
    <Slab c={c} ring={ring}/>
    <NodeObject node={node}/>
    <Pill x={c.x} y={c.y - objectTop(spec.shape) - 22} text={nodeCaption(node)} glyph={nodeGlyph(node)} size={14}/>
    <Pill x={c.x} y={c.y + SLAB_H + SLAB_T + 24} text={node.name} glyph={node.kind === "user" ? glyphs.person : undefined} size={15}/>
    <g data-handle={node.id} className="iso-handle" transform={`translate(${f(handle.x)},${f(handle.y)})`}>
      <circle r="15" fill="transparent"/>
      <circle r="10" fill="#fffdf7" stroke={INK} strokeWidth="2"/>
      <path d="M-4.5 0h9M0 -4.5v9" stroke={INK} strokeWidth="2" strokeLinecap="round"/>
    </g>
  </g>;
});

export function CellHighlight({ x, y, ok }: { x: number; y: number; ok: boolean }) {
  const c = toScreen(x, y);
  return <polygon points={pts(diamond(c, HALF_W - 2, HALF_H - 1))} fill={ok ? "#2f9a57" : "#c2453a"} fillOpacity=".12" stroke={ok ? "#2f9a57" : "#c2453a"} strokeWidth="2" strokeDasharray="6 5"/>;
}
