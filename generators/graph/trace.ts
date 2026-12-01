import type { GeneratedFile } from "@/types/generator";
import type { GraphNode, InfraGraph } from "@/types/graph";
import { nginxConfPath } from "./compose";
import { K8S_DIR } from "./kubernetes";
import { buildModel, envKey, imageRef, type StackModel } from "./model";

/** Zero-based line numbers in one generated file. */
export interface FileTrace { path: string; lines: number[] }

type Lines = Map<string, string[]>;
type Hits = Map<string, Set<number>>;

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const indentOf = (s: string) => s.length - s.trimStart().length;

/** A line plus everything nested under it (YAML indentation or a brace-closed block). */
function blockAt(lines: string[], i: number): number[] {
  const indent = indentOf(lines[i]);
  let last = i;
  for (let j = i + 1; j < lines.length; j++) {
    const t = lines[j];
    if (!t.trim()) continue;
    if (indentOf(t) <= indent) { if (/^[}\]]/.test(t.trim())) last = j; break; }
    last = j;
  }
  return Array.from({ length: last - i + 1 }, (_, k) => i + k);
}

class Collector {
  hits: Hits = new Map();
  constructor(private files: Lines) {}
  private add(path: string, nums: Iterable<number>) {
    const set = this.hits.get(path) ?? new Set<number>();
    for (const n of nums) set.add(n);
    if (set.size) this.hits.set(path, set);
  }
  all(path: string) { const l = this.files.get(path); if (l) this.add(path, l.keys()); }
  allUnder(prefix: string) { for (const path of this.files.keys()) if (path.startsWith(prefix)) this.all(path); }
  lines(path: string, re: RegExp) { const l = this.files.get(path); if (l) this.add(path, l.flatMap((t, i) => (re.test(t) ? [i] : []))); }
  blocks(path: string, re: RegExp, keep?: (block: string) => boolean) {
    const l = this.files.get(path);
    if (!l) return;
    l.forEach((t, i) => {
      if (!re.test(t)) return;
      const b = blockAt(l, i);
      if (!keep || keep(b.map((n) => l[n]).join("\n"))) this.add(path, b);
    });
  }
}

const COMPOSE = "docker-compose.yml", ENV = ".env.example", CI = ".github/workflows/ci.yml", JENKINS = "Jenkinsfile", GITLAB = ".gitlab-ci.yml";
const TF = "infra/terraform/", ANSIBLE = "infra/ansible/", K8S = `${K8S_DIR}/`;

function traceNode(model: StackModel, node: GraphNode, c: Collector) {
  const n = esc(node.name), K = esc(envKey(node.name));
  const service = new RegExp(`^ {2}${n}:$`);
  const dependency = new RegExp(`^ {6}${n}:$`);
  switch (node.kind) {
    case "app": {
      const app = model.apps.find((a) => a.node.id === node.id);
      if (!app) return;
      const at = (p: string) => (app.dir === "." ? p : `${app.dir}/${p}`);
      const image = esc(imageRef(model, app));
      const rollout = new RegExp(`deployment/${n} `);
      c.all(at("Dockerfile")); c.all(at(".dockerignore"));
      c.blocks(COMPOSE, service); c.blocks(COMPOSE, dependency); c.lines(COMPOSE, new RegExp(`http://${n}:`));
      c.lines(ENV, new RegExp(`^${K}_PORT=`));
      const id = esc(node.name.replace(/-/g, "_"));
      for (const { node: proxy } of model.proxies) {
        const conf = nginxConfPath(model, proxy.name);
        c.blocks(conf, new RegExp(`^upstream ${id} \\{`));
        c.blocks(conf, /^ {2}location /, (b) => b.includes(`http://${node.name.replace(/-/g, "_")}`));
      }
      c.blocks(CI, new RegExp(`^ {2}test-${n}:$`)); c.blocks(CI, new RegExp(`^ {10}- service: ${n}$`)); c.lines(CI, rollout);
      c.blocks(JENKINS, new RegExp(`stage\\('${n}'\\)`)); c.lines(JENKINS, new RegExp(`${image}:|deployment/${n} `));
      c.blocks(GITLAB, new RegExp(`^test:${n}:$`)); c.lines(GITLAB, new RegExp(`${image}:|deployment/${n} `));
      c.all(`${K8S}${node.name}.yaml`);
      c.lines(`${K8S}ingress.yaml`, new RegExp(`^ +name: ${n}$`));
      c.blocks(`${K8S}kustomization.yaml`, new RegExp(`^ {2}- name: ${image}$`));
      return;
    }
    case "postgres":
    case "mysql":
    case "mongodb":
    case "redis":
    case "rabbitmq": {
      const uses = new RegExp(`(@|//)${n}:|_HOST: ${n}$|\\$[({]${K}_[A-Z_]+[)}]|key: ${K}_`);
      c.blocks(COMPOSE, service); c.blocks(COMPOSE, dependency);
      c.lines(COMPOSE, new RegExp(`${uses.source}|^ {2}${n}-data:$`));
      c.lines(ENV, new RegExp(`^${K}_|^# ${n} \\(`));
      c.all(`${K8S}${node.name}.yaml`);
      c.lines(`${K8S}secrets.env.example`, new RegExp(`^${K}_`));
      for (const app of model.apps) c.blocks(`${K8S}${app.name}.yaml`, /^ {12}- name: /, (b) => uses.test(b));
      return;
    }
    case "nginx":
      c.all(nginxConfPath(model, node.name)); c.blocks(COMPOSE, service); c.lines(ENV, new RegExp(`^${K}_PORT=`));
      c.blocks(`${TF}main.tf`, /^ {2}(ingress|inbound_rule) \{/, (b) => /"HTTPS?"|"80"|"443"/.test(b));
      c.lines(`${K8S}ingress.yaml`, /^# Replaces the Nginx tile/);
      return;
    case "user":
      for (const { node: proxy } of model.proxies) c.lines(nginxConfPath(model, proxy.name), /^\s*server_name /);
      c.lines(COMPOSE, /^\s+- "\$\{[A-Z0-9_]+_PORT:-\d+\}:\d+"$/);
      c.blocks(`${TF}main.tf`, /^ {2}(ingress|inbound_rule) \{/, (b) => !/"SSH"|"22"/.test(b));
      c.blocks(`${TF}main.tf`, /^resource "google_compute_firewall" "web"/);
      c.all(`${K8S}ingress.yaml`);
      return;
    case "github":
      c.blocks(CI, /^on:$/); c.lines(JENKINS, /checkout scm|when \{ branch/);
      return;
    case "actions": c.all(CI); return;
    case "jenkins": c.all(JENKINS); return;
    case "gitlab": c.all(GITLAB); return;
    case "registry": {
      const ns = esc(`${(node.props.namespace || "").trim()}/`);
      c.lines(COMPOSE, new RegExp(`^ {4}image: .*${ns}`)); c.lines(ENV, /^IMAGE_TAG=/);
      c.blocks(CI, /^ {2}images:$/); c.blocks(JENKINS, /stage\('Images'\)/); c.blocks(GITLAB, /^images:$/);
      c.blocks(`${K8S}kustomization.yaml`, /^images:$/);
      return;
    }
    case "server": {
      const id = esc(node.name.replace(/-/g, "_"));
      c.blocks(`${TF}main.tf`, new RegExp(`^resource "(aws_instance|aws_eip|digitalocean_droplet|google_compute_instance)" "${id}"`));
      c.blocks(`${TF}variables.tf`, new RegExp(`^variable "${id}_instance_type"`));
      c.blocks(`${TF}outputs.tf`, new RegExp(`^output "${id}_public_ip"`));
      c.lines(`${TF}outputs.tf`, new RegExp(`^\\s+${n} ansible_host=`));
      c.lines(`${ANSIBLE}inventory.ini`, new RegExp(`^${n} ansible_host=`));
      c.blocks(CI, /^ {2}deploy:$/); c.blocks(JENKINS, /stage\('Deploy'\)/); c.blocks(GITLAB, /^deploy:vm:$/);
      return;
    }
    case "kubernetes":
      c.allUnder(K8S);
      c.blocks(CI, /^ {2}deploy-kubernetes:$/); c.blocks(JENKINS, /stage\('Deploy to Kubernetes'\)/); c.blocks(GITLAB, /^deploy:kubernetes:$/);
      return;
    case "terraform": c.allUnder(TF); return;
    case "ansible": c.allUnder(ANSIBLE); return;
  }
}

function toTraces(hits: Hits, files: GeneratedFile[]): FileTrace[] {
  return files.filter((f) => hits.get(f.path)?.size).map((f) => ({ path: f.path, lines: [...hits.get(f.path)!].sort((a, b) => a - b) }));
}

export interface Tracer {
  node: (id: string) => FileTrace[];
  edge: (from: string, to: string) => FileTrace[];
  /** For each file, which node owns each line (the most specific match wins). */
  owners: Map<string, (string | undefined)[]>;
}

export function createTracer(graph: InfraGraph, files: GeneratedFile[]): Tracer {
  const model = buildModel(graph);
  const lines: Lines = new Map(files.map((f) => [f.path, f.content.split("\n")]));
  const cache = new Map<string, Hits>();
  const hitsFor = (id: string) => {
    let hits = cache.get(id);
    if (!hits) {
      const node = graph.nodes.find((x) => x.id === id);
      const c = new Collector(lines);
      if (node) traceNode(model, node, c);
      hits = c.hits;
      cache.set(id, hits);
    }
    return hits;
  };

  const owners = new Map<string, (string | undefined)[]>();
  for (const f of files) {
    const count = lines.get(f.path)!.length;
    const owner: (string | undefined)[] = new Array(count).fill(undefined);
    const size: number[] = new Array(count).fill(Infinity);
    for (const node of graph.nodes) {
      const set = hitsFor(node.id).get(f.path);
      if (!set) continue;
      for (const i of set) if (set.size < size[i]) { size[i] = set.size; owner[i] = node.id; }
    }
    owners.set(f.path, owner);
  }

  return {
    owners,
    node: (id) => toTraces(hitsFor(id), files),
    edge: (from, to) => {
      const a = hitsFor(from), b = hitsFor(to);
      const both: Hits = new Map();
      for (const [path, set] of a) {
        const other = b.get(path);
        if (!other) continue;
        const shared = new Set([...set].filter((i) => other.has(i)));
        if (shared.size) both.set(path, shared);
      }
      if (both.size) return toTraces(both, files);
      // Nothing shared (e.g. registry → server): show both ends.
      const union: Hits = new Map(a);
      for (const [path, set] of b) union.set(path, new Set([...(union.get(path) ?? []), ...set]));
      return toTraces(union, files);
    },
  };
}
