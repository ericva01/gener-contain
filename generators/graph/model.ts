import { defaultConfig } from "@/config/defaults";
import type { GeneratorConfig, ProjectFramework } from "@/types/generator";
import type { GraphNode, InfraGraph, NodeKind } from "@/types/graph";

/** A resolved view of the board that every generator reads from. */
export interface StackModel {
  project: string;
  apps: AppModel[];
  databases: GraphNode[];
  caches: GraphNode[];
  proxies: { node: GraphNode; upstreams: AppModel[] }[];
  user?: GraphNode;
  repo?: GraphNode;
  actions?: GraphNode;
  jenkins?: GraphNode;
  registry?: GraphNode;
  servers: GraphNode[];
  terraform?: GraphNode;
  ansible?: GraphNode;
  /** True when more than one app exists, so each lives in apps/<name>. */
  monorepo: boolean;
  /** CI node → does it push to the registry / deploy to a server? */
  ciPushes: (ci: GraphNode) => boolean;
  ciDeploys: (ci: GraphNode) => boolean;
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
  databases: GraphNode[];
  caches: GraphNode[];
  calls: GraphNode[];
  /** Reachable from the internet directly (not only through a proxy). */
  published: boolean;
}

export const envKey = (name: string) => name.toUpperCase().replace(/-/g, "_");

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
    const databases = targets(node.id, "postgres");
    const fromUser = sources(node.id, "user").length > 0;
    const behindProxy = sources(node.id, "nginx").length > 0;
    return {
      node, name: node.name, framework, port, dir: monorepo ? `apps/${node.name}` : ".",
      config: {
        ...defaultConfig, projectName: node.name, framework, applicationPort: port,
        nodeVersion: node.props.nodeVersion || "22", javaVersion: node.props.javaVersion || "21",
        buildTool: node.props.buildTool === "maven" ? "maven" : "gradle",
        database: databases.length ? "postgres" : "none", includeNginx: behindProxy,
      },
      databases, caches: targets(node.id, "redis"), calls: targets(node.id, "app"),
      published: fromUser || !behindProxy,
    };
  });
  const appById = new Map(apps.map((a) => [a.node.id, a]));
  const registry = ofKind("registry")[0];
  const servers = ofKind("server");
  const terraform = ofKind("terraform")[0];
  const ansible = ofKind("ansible")[0];

  return {
    project: graph.projectName,
    apps, monorepo,
    databases: ofKind("postgres"), caches: ofKind("redis"),
    proxies: ofKind("nginx").map((node) => ({ node, upstreams: targets(node.id, "app").map((n) => appById.get(n.id)!).filter(Boolean) })),
    user: ofKind("user")[0], repo: ofKind("github")[0], actions: ofKind("actions")[0], jenkins: ofKind("jenkins")[0],
    registry, servers, terraform, ansible,
    ciPushes: (ci) => !!registry && targets(ci.id, "registry").length > 0,
    ciDeploys: (ci) => servers.length > 0 && (targets(ci.id, "server").length > 0 || (!!registry && targets(ci.id, "registry").length > 0 && targets(registry.id, "server").length > 0)),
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

export function appEnv(app: AppModel): string[] {
  const lines: string[] = [];
  const spring = app.framework === "spring-boot";
  if (!spring) lines.push("NODE_ENV: production");
  for (const db of app.databases) {
    const k = envKey(db.name);
    if (spring) lines.push(`SPRING_DATASOURCE_URL: jdbc:postgresql://${db.name}:5432/\${${k}_DB}`, `SPRING_DATASOURCE_USERNAME: \${${k}_USER}`, `SPRING_DATASOURCE_PASSWORD: \${${k}_PASSWORD}`);
    else lines.push(`${app.databases.length > 1 ? `${k}_` : ""}DATABASE_URL: postgresql://\${${k}_USER}:\${${k}_PASSWORD}@${db.name}:5432/\${${k}_DB}`);
  }
  for (const cache of app.caches) {
    if (spring) lines.push(`SPRING_DATA_REDIS_HOST: ${cache.name}`, "SPRING_DATA_REDIS_PORT: \"6379\"");
    else lines.push(`${app.caches.length > 1 ? `${envKey(cache.name)}_` : ""}REDIS_URL: redis://${cache.name}:6379`);
  }
  for (const target of app.calls) lines.push(`${envKey(target.name)}_URL: http://${target.name}:${clampPort(target.props.port, 3000)}`);
  return lines;
}
