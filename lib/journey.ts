import { nodeCatalog } from "@/config/node-catalog";
import { isStore } from "@/generators/graph/stores";
import type { GraphEdge, GraphNode, InfraGraph } from "@/types/graph";

export type Phase = "dns" | "connect" | "server" | "download";
export type StepKind = "dns" | "connect" | "request" | "query" | "result" | "response" | "download";

export interface JourneyStep {
  kind: StepKind;
  phase: Phase;
  /** Tile the step happens at (where the packet arrives). */
  nodeId: string;
  edgeId?: string;
  /** Packet travels against the edge direction (responses). */
  reverse?: boolean;
  label: string;
  ms: number;
}

export interface Journey {
  steps: JourneyStep[];
  totals: Record<Phase, number> & { total: number };
}

/** Simulated processing time at each kind of tile, in milliseconds. */
function work(node: GraphNode): number {
  switch (node.kind) {
    case "nginx": return 2;
    case "app": return node.props.framework === "spring-boot" ? 36 : node.props.framework === "react" ? 4 : 28;
    case "postgres": case "mysql": return 9;
    case "mongodb": return 7;
    case "redis": return 1;
    case "rabbitmq": return 3;
    default: return 1;
  }
}

const HOP = 1;

/**
 * Walk a request from the "You" tile through proxies and apps to their data stores and back.
 * Returns null when the board has no reachable entry point.
 */
export function planJourney(graph: InfraGraph): Journey | null {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const user = graph.nodes.find((n) => n.kind === "user");
  if (!user) return null;
  const pos = (n: GraphNode) => n.x + n.y;
  const out = (id: string) => graph.edges.filter((e) => e.from === id).map((e) => ({ edge: e, to: byId.get(e.to)! })).filter((x) => x.to).sort((a, b) => pos(a.to) - pos(b.to) || a.to.x - b.to.x);
  const entries = out(user.id).filter((x) => x.to.kind === "nginx" || x.to.kind === "app");
  const entry = entries.find((x) => x.to.kind === "nginx") ?? entries[0];
  if (!entry) return null;

  const domain = user.props.domain || "example.com";
  const steps: JourneyStep[] = [
    { kind: "dns", phase: "dns", nodeId: user.id, label: `Resolve ${domain}`, ms: 18 },
    { kind: "connect", phase: "connect", nodeId: entry.to.id, edgeId: entry.edge.id, label: `TCP + TLS handshake with ${entry.to.name}`, ms: 42 },
    { kind: "request", phase: "server", nodeId: entry.to.id, edgeId: entry.edge.id, label: `GET / → ${entry.to.name}`, ms: HOP + work(entry.to) },
  ];
  const seen = new Set<string>([user.id, entry.to.id]);

  const visit = (node: GraphNode) => {
    let next = out(node.id);
    // A proxy forwards each request to one upstream: follow the first.
    if (node.kind === "nginx") next = next.filter((x) => x.to.kind === "app").slice(0, 1);
    if (node.kind === "app") next = next.filter((x) => x.to.kind === "app" || isStore(x.to.kind));
    for (const { edge, to } of next) {
      if (seen.has(to.id)) continue;
      seen.add(to.id);
      const store = isStore(to.kind);
      steps.push({ kind: store ? "query" : "request", phase: "server", nodeId: to.id, edgeId: edge.id, label: store ? `${node.name} queries ${to.name} (${nodeCatalog[to.kind].label})` : `${node.name} → ${to.name}`, ms: HOP + work(to) });
      if (!store) visit(to);
      steps.push(back(edge, node, to, store ? "result" : "response"));
    }
  };
  const back = (edge: GraphEdge, from: GraphNode, to: GraphNode, kind: "result" | "response"): JourneyStep =>
    ({ kind, phase: "server", nodeId: from.id, edgeId: edge.id, reverse: true, label: kind === "result" ? `${to.name} ${to.kind === "postgres" || to.kind === "mysql" ? "returns rows" : "replies"} to ${from.name}` : `${to.name} responds to ${from.name}`, ms: HOP });

  visit(entry.to);
  steps.push({ kind: "download", phase: "download", nodeId: user.id, edgeId: entry.edge.id, reverse: true, label: `${entry.to.name} streams the response to you`, ms: 14 });

  const totals = { dns: 0, connect: 0, server: 0, download: 0, total: 0 };
  for (const s of steps) { totals[s.phase] += s.ms; totals.total += s.ms; }
  return { steps, totals };
}

/** Phase totals counting only steps up to and including `index` (for the live HUD). */
export function totalsUntil(journey: Journey, index: number) {
  const t = { dns: 0, connect: 0, server: 0, download: 0, total: 0 };
  journey.steps.slice(0, index + 1).forEach((s) => { t[s.phase] += s.ms; t.total += s.ms; });
  return t;
}
