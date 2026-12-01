import { defaultConfig } from "@/config/defaults";
import type { GeneratorConfig, ProjectFramework } from "@/types/generator";
import type { GraphNode, InfraGraph, NodeKind } from "@/types/graph";
import { STORE_KINDS, isStore, storeSpecs, type StoreKind } from "./stores";

/** A resolved view of the board that every generator reads from. */
export interface StackModel {
  project: string;
  apps: AppModel[];
  /** Every data service (PostgreSQL, MySQL, MongoDB, Redis, RabbitMQ), in kind then board order. */
  stores: GraphNode[];
  proxies: { node: GraphNode; upstreams: AppModel[] }[];
  user?: GraphNode;
  repo?: GraphNode;
  actions?: GraphNode;
  jenkins?: GraphNode;
  gitlab?: GraphNode;
  registry?: GraphNode;
  servers: GraphNode[];
  cluster?: GraphNode;
  terraform?: GraphNode;
  ansible?: GraphNode;
  /** True when more than one app exists, so each lives in apps/<name>. */
  monorepo: boolean;
  /** CI node → does it push to the registry / deploy to servers / deploy to the cluster? */
  ciPushes: (ci: GraphNode) => boolean;
  ciDeploys: (ci: GraphNode) => boolean;
  ciDeploysCluster: (ci: GraphNode) => boolean;
  provisioned: GraphNode[];
  configured: GraphNode[];
}

export interface AppModel {
  node: GraphNode;
  name: string;
  framework: ProjectFramework;
  port: number;
  dir: string;
  config: GeneratorConfig;
  stores: GraphNode[];
  calls: GraphNode[];
  /** Reachable from the internet directly (not only through a proxy). */
  published: boolean;
}

export const envKey = (name: string) => name.toUpperCase().replace(/-/g, "_");
export const CI_KINDS: NodeKind[] = ["actions", "jenkins", "gitlab"];

/** Stores whose app variables would collide (e.g. two SQL databases both set DATABASE_URL). */
const family = (kind: StoreKind) => (kind === "postgres" || kind === "mysql" ? "sql" : kind);
const byStoreOrder = (a: GraphNode, b: GraphNode) => STORE_KINDS.indexOf(a.kind as StoreKind) - STORE_KINDS.indexOf(b.kind as StoreKind) || byPosition(a, b);

export function buildModel(graph: InfraGraph): StackModel {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const targets = (id: string, kind?: NodeKind) => graph.edges.filter((e) => e.from === id).map((e) => byId.get(e.to)!).filter((n) => n && (!kind || n.kind === kind));
  const sources = (id: string, kind?: NodeKind) => graph.edges.filter((e) => e.to === id).map((e) => byId.get(e.from)!).filter((n) => n && (!kind || n.kind === kind));
  const ofKind = (kind: NodeKind) => graph.nodes.filter((n) => n.kind === kind).sort(byPosition);
  const appNodes = ofKind("app");
  const monorepo = appNodes.length > 1;

  const apps: AppModel[] = appNodes.map((node) => {
    const framework = (["nextjs", "react", "spring-boot"].includes(node.props.framework) ? node.props.framework : "nextjs") as ProjectFramework;
    const port = clampPort(node.props.port, framework === "nextjs" ? 3000 : 8080);
    const stores = targets(node.id).filter((n) => isStore(n.kind)).sort(byStoreOrder);
    const fromUser = sources(node.id, "user").length > 0;
    const behindProxy = sources(node.id, "nginx").length > 0;
    return {
      node, name: node.name, framework, port, dir: monorepo ? `apps/${node.name}` : ".",
      config: {
        ...defaultConfig, projectName: node.name, framework, applicationPort: port,
        nodeVersion: node.props.nodeVersion || "22", javaVersion: node.props.javaVersion || "21",
        buildTool: node.props.buildTool === "maven" ? "maven" : "gradle",
        database: stores.some((s) => s.kind === "postgres") ? "postgres" : "none", includeNginx: behindProxy,
      },
      stores, calls: targets(node.id, "app"),
      published: fromUser || !behindProxy,
    };
  });
  const appById = new Map(apps.map((a) => [a.node.id, a]));
  const registry = ofKind("registry")[0];
  const servers = ofKind("server");
  const cluster = ofKind("kubernetes")[0];
  const terraform = ofKind("terraform")[0];
  const ansible = ofKind("ansible")[0];
  const pushes = (ci: GraphNode) => !!registry && targets(ci.id, "registry").length > 0;

  return {
    project: graph.projectName,
    apps, monorepo,
    stores: graph.nodes.filter((n) => isStore(n.kind)).sort(byStoreOrder),
    proxies: ofKind("nginx").map((node) => ({ node, upstreams: targets(node.id, "app").map((n) => appById.get(n.id)!).filter(Boolean) })),
    user: ofKind("user")[0], repo: ofKind("github")[0], actions: ofKind("actions")[0], jenkins: ofKind("jenkins")[0], gitlab: ofKind("gitlab")[0],
    registry, servers, cluster, terraform, ansible,
    ciPushes: pushes,
    ciDeploys: (ci) => servers.length > 0 && (targets(ci.id, "server").length > 0 || (pushes(ci) && targets(registry!.id, "server").length > 0)),
    ciDeploysCluster: (ci) => !!cluster && (targets(ci.id, "kubernetes").length > 0 || (pushes(ci) && targets(registry!.id, "kubernetes").length > 0)),
    provisioned: terraform ? targets(terraform.id, "server") : [],
    configured: ansible ? targets(ansible.id, "server") : [],
  };
}

function byPosition(a: GraphNode, b: GraphNode) { return a.x + a.y - (b.x + b.y) || a.x - b.x || a.name.localeCompare(b.name); }
function clampPort(value: string | undefined, fallback: number) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : fallback;
}
export const hostPort = (node: GraphNode, fallback: number) => clampPort(node.props.port, fallback);

/** Image reference used by Compose, CI and deploy steps. */
export function imageRef(model: StackModel, app: AppModel) {
  if (!model.registry) return `${model.project}-${app.name}`;
  const host = (model.registry.props.host || "docker.io").trim();
  const ns = (model.registry.props.namespace || "your-dockerhub-user").trim();
  return `${host === "docker.io" ? "" : `${host}/`}${ns}/${model.project}-${app.name}`;
}

/** Environment an app receives from what it is connected to, as key/value pairs. */
export function appEnvPairs(app: AppModel, includeRuntime = true): [string, string][] {
  const spring = app.framework === "spring-boot";
  const pairs: [string, string][] = includeRuntime && !spring ? [["NODE_ENV", "production"]] : [];
  for (const store of app.stores) {
    const kind = store.kind as StoreKind;
    const prefix = app.stores.filter((s) => family(s.kind as StoreKind) === family(kind)).length > 1;
    pairs.push(...storeSpecs[kind].appEnv(store, spring, prefix));
  }
  for (const target of app.calls) pairs.push([`${envKey(target.name)}_URL`, `http://${target.name}:${clampPort(target.props.port, 3000)}`]);
  return pairs;
}

export function appEnv(app: AppModel): string[] {
  return appEnvPairs(app).map(([k, v]) => `${k}: ${v}`);
}

export function storePort(store: GraphNode) {
  return storeSpecs[store.kind as StoreKind].port;
}
