import { nodeCatalog } from "@/config/node-catalog";
import { STORE_KINDS, isStore } from "@/generators/graph/stores";
import type { EdgeFlow, GraphEdge, GraphNode, InfraGraph, NodeKind } from "@/types/graph";

export const GRID_SIZE = 12;
export const GRAPH_STORAGE_KEY = "configcraft:graph";

/** Allowed connections: source kind → target kinds. */
export const connectionRules: Record<NodeKind, NodeKind[]> = {
  user: ["nginx", "app"],
  nginx: ["app"],
  app: [...STORE_KINDS, "app"],
  postgres: [], mysql: [], mongodb: [], redis: [], rabbitmq: [],
  github: ["actions", "jenkins"],
  actions: ["registry", "server", "kubernetes"],
  jenkins: ["registry", "server", "kubernetes"],
  gitlab: ["registry", "server", "kubernetes"],
  registry: ["server", "kubernetes"],
  server: [],
  kubernetes: [],
  terraform: ["server"],
  ansible: ["server"],
};

const connectionHints: Partial<Record<NodeKind, string>> = {
  user: "Visitors can reach Nginx or an app.",
  nginx: "Nginx proxies to app services.",
  app: "Apps can use a database, cache or queue, or call another app.",
  github: "A repository triggers GitHub Actions or Jenkins.",
  actions: "CI pushes to a registry or deploys to a VM or cluster.",
  jenkins: "CI pushes to a registry or deploys to a VM or cluster.",
  gitlab: "CI pushes to a registry or deploys to a VM or cluster.",
  registry: "The registry ships images to a VM or Kubernetes.",
  terraform: "Terraform provisions Cloud VMs.",
  ansible: "Ansible configures Cloud VMs.",
};

export function edgeFlow(from: NodeKind, to: NodeKind): EdgeFlow {
  if (isStore(to)) return "data";
  if (from === "user" || from === "nginx" || (from === "app" && to === "app")) return "request";
  return "delivery";
}

export type ConnectResult = { ok: true; edge: GraphEdge } | { ok: false; reason: string };

export function canConnect(graph: InfraGraph, fromId: string, toId: string): ConnectResult {
  const from = graph.nodes.find((n) => n.id === fromId);
  const to = graph.nodes.find((n) => n.id === toId);
  if (!from || !to) return { ok: false, reason: "Both ends must be on the board." };
  if (from.id === to.id) return { ok: false, reason: "A node cannot connect to itself." };
  if (graph.edges.some((e) => (e.from === fromId && e.to === toId) || (e.from === toId && e.to === fromId))) return { ok: false, reason: "These are already connected." };
  if (!connectionRules[from.kind].includes(to.kind)) {
    // Be forgiving: if the reverse direction is valid, flip it.
    if (connectionRules[to.kind].includes(from.kind)) return canConnect(graph, toId, fromId);
    const hint = connectionHints[from.kind];
    return { ok: false, reason: `${nodeCatalog[from.kind].label} can't connect to ${nodeCatalog[to.kind].label}.${hint ? ` ${hint}` : ""}` };
  }
  if (from.kind === "app" && to.kind === "app" && reaches(graph, to.id, from.id)) return { ok: false, reason: "That would create a dependency cycle." };
  return { ok: true, edge: { id: `e-${from.id}-${to.id}`, from: from.id, to: to.id } };
}

function reaches(graph: InfraGraph, start: string, target: string): boolean {
  const seen = new Set<string>();
  const stack = [start];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === target) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const e of graph.edges) if (e.from === id) stack.push(e.to);
  }
  return false;
}

export function serviceName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "service";
}

export function uniqueName(graph: InfraGraph, base: string, exceptId?: string): string {
  const taken = new Set(graph.nodes.filter((n) => n.id !== exceptId).map((n) => n.name));
  const clean = serviceName(base);
  if (!taken.has(clean)) return clean;
  for (let i = 2; ; i++) if (!taken.has(`${clean}-${i}`)) return `${clean}-${i}`;
}

export function cellTaken(graph: InfraGraph, x: number, y: number, exceptId?: string) {
  return graph.nodes.some((n) => n.id !== exceptId && n.x === x && n.y === y);
}

export function inBounds(x: number, y: number) {
  return x >= 0 && y >= 0 && x < GRID_SIZE && y < GRID_SIZE;
}

/** Nearest free cell to (x, y), spiralling outward. `roomy` prefers cells with no direct neighbours. */
export function nearestFreeCell(graph: InfraGraph, x: number, y: number, exceptId?: string, roomy = false): { x: number; y: number } | null {
  const crowded = (cx: number, cy: number) => graph.nodes.some((n) => n.id !== exceptId && Math.abs(n.x - cx) <= 1 && Math.abs(n.y - cy) <= 1);
  for (let r = 0; r < GRID_SIZE * 2; r++) {
    for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      const cx = x + dx, cy = y + dy;
      if (inBounds(cx, cy) && !cellTaken(graph, cx, cy, exceptId) && !(roomy && crowded(cx, cy))) return { x: cx, y: cy };
    }
  }
  return roomy ? nearestFreeCell(graph, x, y, exceptId, false) : null;
}

let counter = 0;
export function newId(kind: string) {
  counter += 1;
  return `${kind}-${Date.now().toString(36)}-${counter}`;
}

export type AddResult = { ok: true; graph: InfraGraph; node: GraphNode } | { ok: false; reason: string };

export function addNode(graph: InfraGraph, kind: NodeKind, x: number, y: number, roomy = false): AddResult {
  const spec = nodeCatalog[kind];
  if (spec.max && graph.nodes.filter((n) => n.kind === kind).length >= spec.max) return { ok: false, reason: `Only ${spec.max} ${spec.label} node is supported.` };
  const cell = nearestFreeCell(graph, Math.round(x), Math.round(y), undefined, roomy);
  if (!cell) return { ok: false, reason: "The board is full." };
  const node: GraphNode = { id: newId(kind), kind, name: uniqueName(graph, spec.defaultName), x: cell.x, y: cell.y, props: { ...spec.defaults } };
  return { ok: true, graph: { ...graph, nodes: [...graph.nodes, node] }, node };
}

export function removeNode(graph: InfraGraph, id: string): InfraGraph {
  return { ...graph, nodes: graph.nodes.filter((n) => n.id !== id), edges: graph.edges.filter((e) => e.from !== id && e.to !== id) };
}

export function updateNode(graph: InfraGraph, id: string, patch: Partial<Pick<GraphNode, "name" | "x" | "y" | "props">>): InfraGraph {
  return { ...graph, nodes: graph.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) };
}

export interface GraphWarning { nodeId?: string; level: "warn" | "info"; text: string }

export function lintGraph(graph: InfraGraph): GraphWarning[] {
  const out: GraphWarning[] = [];
  const incoming = (id: string) => graph.edges.filter((e) => e.to === id).map((e) => graph.nodes.find((n) => n.id === e.from)!).filter(Boolean);
  const outgoing = (id: string) => graph.edges.filter((e) => e.from === id).map((e) => graph.nodes.find((n) => n.id === e.to)!).filter(Boolean);
  const apps = graph.nodes.filter((n) => n.kind === "app");
  if (!apps.length) out.push({ level: "info", text: "Drop an App service to generate a Dockerfile." });
  const ports = new Map<string, string>();
  for (const n of graph.nodes) {
    const port = n.props.port;
    if (n.kind === "app") {
      if (!/^\d+$/.test(port ?? "") || Number(port) < 1 || Number(port) > 65535) out.push({ nodeId: n.id, level: "warn", text: `${n.name}: port must be 1–65535.` });
      if (!incoming(n.id).length && graph.nodes.some((x) => x.kind === "user" || x.kind === "nginx")) out.push({ nodeId: n.id, level: "info", text: `${n.name} has no inbound traffic; it is internal only.` });
    }
    if (n.kind === "nginx" && !outgoing(n.id).length) out.push({ nodeId: n.id, level: "warn", text: `${n.name}: connect Nginx to an app to proxy it.` });
    if (isStore(n.kind) && !incoming(n.id).length) out.push({ nodeId: n.id, level: "info", text: `${n.name} isn't used by any app yet.` });
    if (n.kind === "app" && n.props.framework === "spring-boot" && outgoing(n.id).filter((x) => x.kind === "postgres" || x.kind === "mysql").length > 1) out.push({ nodeId: n.id, level: "warn", text: `${n.name}: Spring Boot gets one datasource; only the last SQL database wins.` });
    if ((n.kind === "actions" || n.kind === "jenkins") && !incoming(n.id).some((x) => x.kind === "github")) out.push({ nodeId: n.id, level: "info", text: `${n.name}: connect a GitHub repo to trigger it.` });
    if (n.kind === "registry" && !incoming(n.id).length) out.push({ nodeId: n.id, level: "warn", text: "Docker Hub: connect a CI tile (Actions, Jenkins or GitLab) to push images." });
    if (n.kind === "kubernetes" && !graph.nodes.some((x) => x.kind === "app")) out.push({ nodeId: n.id, level: "info", text: "Kubernetes: add an App service to generate Deployments." });
    if (n.kind === "kubernetes" && !graph.nodes.some((x) => x.kind === "registry")) out.push({ nodeId: n.id, level: "info", text: "Kubernetes pulls images: add Docker Hub so manifests point at real image names." });
    if ((n.kind === "terraform" || n.kind === "ansible") && !outgoing(n.id).length) out.push({ nodeId: n.id, level: "warn", text: `${nodeCatalog[n.kind].label}: connect it to a Cloud VM.` });
    // Host port collisions for things published on the same Docker host.
    const published = n.kind === "nginx" || isStore(n.kind) ? port : undefined;
    if (published) { const other = ports.get(published); if (other) out.push({ nodeId: n.id, level: "warn", text: `${n.name} and ${other} both publish host port ${published}.` }); else ports.set(published, n.name); }
  }
  return out;
}

export function emptyGraph(projectName = "my-stack"): InfraGraph {
  return { version: 1, projectName, nodes: [], edges: [] };
}

type Blueprint = { kind: NodeKind; name?: string; x: number; y: number; props?: Record<string, string> };
function build(projectName: string, nodes: Blueprint[], links: [number, number][]): InfraGraph {
  const made: GraphNode[] = nodes.map((b, i) => ({ id: `${b.kind}-${i}`, kind: b.kind, name: b.name ?? nodeCatalog[b.kind].defaultName, x: b.x, y: b.y, props: { ...nodeCatalog[b.kind].defaults, ...b.props } }));
  return { version: 1, projectName, nodes: made, edges: links.map(([a, b]) => ({ id: `e-${made[a].id}-${made[b].id}`, from: made[a].id, to: made[b].id })) };
}

export interface GraphTemplate { id: string; name: string; description: string; graph: () => InfraGraph }
export const graphTemplates: GraphTemplate[] = [
  {
    id: "full", name: "Full production stack", description: "Proxy, app, data, CI/CD, Terraform + Ansible",
    graph: () => build("shop", [
      { kind: "user", x: 0, y: 6 }, { kind: "nginx", x: 3, y: 6 }, { kind: "app", name: "web", x: 6, y: 4 }, { kind: "app", name: "api", x: 6, y: 7, props: { framework: "spring-boot", port: "8080" } },
      { kind: "postgres", x: 9, y: 7 }, { kind: "redis", x: 9, y: 4 },
      { kind: "github", x: 3, y: 0 }, { kind: "actions", x: 6, y: 0 }, { kind: "registry", x: 9, y: 0 }, { kind: "server", x: 10, y: 3 },
      { kind: "terraform", x: 11, y: 6 }, { kind: "ansible", x: 11, y: 10 },
    ], [[0, 1], [1, 2], [1, 3], [2, 3], [3, 4], [3, 5], [6, 7], [7, 8], [8, 9], [10, 9], [11, 9]]),
  },
  {
    id: "next-postgres", name: "Next.js + PostgreSQL", description: "Compose stack with GitHub Actions",
    graph: () => build("next-postgres", [
      { kind: "user", x: 2, y: 6 }, { kind: "app", name: "web", x: 5, y: 6 }, { kind: "postgres", x: 8, y: 6 }, { kind: "github", x: 5, y: 2 }, { kind: "actions", x: 8, y: 2 },
    ], [[0, 1], [1, 2], [3, 4]]),
  },
  {
    id: "spring-jenkins", name: "Spring Boot + Jenkins", description: "Jenkins builds, pushes and deploys to a VM",
    graph: () => build("spring-api", [
      { kind: "user", x: 0, y: 7 }, { kind: "nginx", x: 3, y: 7 }, { kind: "app", name: "api", x: 6, y: 7, props: { framework: "spring-boot", port: "8080" } }, { kind: "postgres", x: 9, y: 7 },
      { kind: "github", x: 3, y: 1 }, { kind: "jenkins", x: 6, y: 1 }, { kind: "registry", x: 9, y: 1 }, { kind: "server", x: 11, y: 4 }, { kind: "ansible", x: 11, y: 8 },
    ], [[0, 1], [1, 2], [2, 3], [4, 5], [5, 6], [6, 7], [8, 7]]),
  },
  {
    id: "k8s-gitlab", name: "Kubernetes + GitLab", description: "Microservices with MySQL and RabbitMQ on a cluster",
    graph: () => build("orders", [
      { kind: "user", x: 0, y: 6 }, { kind: "nginx", x: 3, y: 6 }, { kind: "app", name: "web", x: 6, y: 4 }, { kind: "app", name: "api", x: 6, y: 8, props: { framework: "spring-boot", port: "8080" } },
      { kind: "mysql", x: 9, y: 9 }, { kind: "rabbitmq", x: 9, y: 6 },
      { kind: "gitlab", x: 3, y: 1 }, { kind: "registry", x: 6, y: 0 }, { kind: "kubernetes", x: 10, y: 2 },
    ], [[0, 1], [1, 2], [1, 3], [2, 3], [3, 4], [3, 5], [6, 7], [7, 8]]),
  },
  {
    id: "react-static", name: "React SPA", description: "Single container served by Nginx",
    graph: () => build("react-app", [{ kind: "user", x: 4, y: 6 }, { kind: "app", name: "web", x: 7, y: 6, props: { framework: "react", port: "8080" } }], [[0, 1]]),
  },
];

/** Parse persisted/imported JSON into a safe graph, dropping anything malformed. */
export function parseGraph(json: string): InfraGraph {
  let raw: unknown;
  try { raw = JSON.parse(json); } catch { throw new Error("The selected file is not valid JSON."); }
  if (!raw || typeof raw !== "object") throw new Error("Graph must be a JSON object.");
  const value = raw as Partial<InfraGraph>;
  if (value.version !== 1 || !Array.isArray(value.nodes) || !Array.isArray(value.edges)) throw new Error("Unsupported graph file.");
  const nodes: GraphNode[] = [];
  for (const n of value.nodes) {
    if (!n || typeof n !== "object" || !(n.kind in nodeCatalog) || typeof n.id !== "string") continue;
    const x = Number(n.x), y = Number(n.y);
    if (!Number.isInteger(x) || !Number.isInteger(y) || !inBounds(x, y)) continue;
    const props: Record<string, string> = { ...nodeCatalog[n.kind].defaults };
    if (n.props && typeof n.props === "object") for (const [k, v] of Object.entries(n.props)) if (typeof v === "string") props[k] = v;
    nodes.push({ id: n.id, kind: n.kind, name: serviceName(String(n.name ?? nodeCatalog[n.kind].defaultName)), x, y, props });
  }
  const ids = new Set(nodes.map((n) => n.id));
  const edges = value.edges.filter((e): e is GraphEdge => !!e && typeof e.id === "string" && ids.has(e.from) && ids.has(e.to));
  return { version: 1, projectName: serviceName(String(value.projectName ?? "my-stack")), nodes, edges };
}
