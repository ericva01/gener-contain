import { describe, expect, it } from "vitest";
import { generateGraphFiles } from "@/generators/graph";
import { addNode, canConnect, emptyGraph, graphTemplates, lintGraph, parseGraph, removeNode } from "@/lib/graph";
import { isSafeArchivePath } from "@/lib/configuration";
import type { InfraGraph } from "@/types/graph";

const full = () => graphTemplates.find((t) => t.id === "full")!.graph();
const content = (graph: InfraGraph, path: string) => generateGraphFiles(graph).find((f) => f.path === path)?.content ?? "";

describe("graph editing", () => {
  it("places nodes on the nearest free cell and enforces limits", () => {
    let g = emptyGraph();
    const a = addNode(g, "app", 2, 2); expect(a.ok).toBe(true); if (!a.ok) return; g = a.graph;
    const b = addNode(g, "app", 2, 2); expect(b.ok).toBe(true); if (!b.ok) return; g = b.graph;
    expect(b.node.name).toBe("web-2");
    expect([b.node.x, b.node.y]).not.toEqual([2, 2]);
    const u1 = addNode(g, "user", 0, 0); if (!u1.ok) throw new Error(); g = u1.graph;
    expect(addNode(g, "user", 5, 5).ok).toBe(false);
  });

  it("validates, flips and rejects connections", () => {
    const g = graphTemplates.find((t) => t.id === "next-postgres")!.graph();
    const [user, web, db] = g.nodes;
    const bare = { ...g, edges: [] };
    expect(canConnect(bare, db.id, web.id)).toMatchObject({ ok: true, edge: { from: web.id, to: db.id } });
    expect(canConnect(bare, user.id, db.id).ok).toBe(false);
    expect(canConnect(g, web.id, db.id).ok).toBe(false); // duplicate
  });

  it("blocks app dependency cycles", () => {
    let g = emptyGraph();
    for (const x of [0, 2]) { const r = addNode(g, "app", x, 0); if (!r.ok) throw new Error(); g = r.graph; }
    const [a, b] = g.nodes;
    const ab = canConnect(g, a.id, b.id); if (!ab.ok) throw new Error();
    g = { ...g, edges: [ab.edge] };
    expect(canConnect(g, b.id, a.id).ok).toBe(false);
  });

  it("drops edges when a node is removed", () => {
    const g = full();
    const nginx = g.nodes.find((n) => n.kind === "nginx")!;
    expect(removeNode(g, nginx.id).edges.some((e) => e.from === nginx.id || e.to === nginx.id)).toBe(false);
  });

  it("round-trips and sanitises imported boards", () => {
    const g = full();
    expect(parseGraph(JSON.stringify(g))).toEqual(g);
    const dirty = parseGraph(JSON.stringify({ ...g, nodes: [...g.nodes, { id: "x", kind: "nope", x: 0, y: 0 }], edges: [...g.edges, { id: "bad", from: "x", to: "y" }] }));
    expect(dirty.nodes).toHaveLength(g.nodes.length);
    expect(dirty.edges).toHaveLength(g.edges.length);
    expect(() => parseGraph("{")).toThrow("not valid JSON");
  });

  it("lints unconnected pieces", () => {
    let g = emptyGraph();
    const r = addNode(g, "terraform", 0, 0); if (!r.ok) throw new Error(); g = r.graph;
    expect(lintGraph(g).some((w) => w.text.includes("Cloud VM"))).toBe(true);
  });
});

describe("graph generators", () => {
  it("generates every file type for the full template with safe paths", () => {
    const paths = generateGraphFiles(full()).map((f) => f.path);
    for (const p of ["apps/web/Dockerfile", "apps/api/Dockerfile", "docker-compose.yml", ".env.example", "nginx/default.conf", ".github/workflows/ci.yml", "infra/terraform/main.tf", "infra/ansible/site.yml"]) expect(paths).toContain(p);
    expect(paths.every(isSafeArchivePath)).toBe(true);
    expect(generateGraphFiles(full())).toEqual(generateGraphFiles(full()));
  });

  it("wires Compose services from connections", () => {
    const compose = content(full(), "docker-compose.yml");
    expect(compose).toContain("image: postgres:17-alpine");
    expect(compose).toContain("image: redis:8-alpine");
    expect(compose).toContain("SPRING_DATASOURCE_URL: jdbc:postgresql://db:5432/${DB_DB}");
    expect(compose).toMatch(/\n {6}NODE_ENV: production\n {6}API_URL: http:\/\/api:8080\n/);
    // Every line under a service is indented deeper than the service key.
    for (const block of compose.split("\nservices:\n")[1].split("\nnetworks:")[0].split(/\n\n/)) {
      const [head, ...rest] = block.split("\n");
      expect(head).toMatch(/^ {2}[a-z0-9-]+:$/);
      for (const line of rest.filter(Boolean)) expect(line).toMatch(/^ {4,}\S/);
    }
    expect(compose).toMatch(/ {4}depends_on:\n {6}db:\n {8}condition: service_healthy/);
    // Apps behind the proxy are not published directly.
    expect(compose).toMatch(/ {2}web:[\s\S]*?expose:\n {6}- "3000"/);
    expect(compose).toContain("./nginx/default.conf:/etc/nginx/conf.d/default.conf:ro");
  });

  it("routes Nginx to each upstream", () => {
    const conf = content(full(), "nginx/default.conf");
    expect(conf).toContain("server web:3000;");
    expect(conf).toContain("location /api/");
    expect(conf).toContain("server_name example.com;");
  });

  it("builds, pushes and deploys from GitHub Actions", () => {
    const ci = content(full(), ".github/workflows/ci.yml");
    expect(ci).toContain("test-web:");
    expect(ci).toContain("./gradlew check build");
    expect(ci).toContain("docker/build-push-action");
    expect(ci).toContain("image: your-dockerhub-user/shop-api");
    expect(ci).toContain("docker compose pull");
  });

  it("generates a Jenkinsfile with credentials and deploy", () => {
    const jf = content(graphTemplates.find((t) => t.id === "spring-jenkins")!.graph(), "Jenkinsfile");
    expect(jf).toContain("pipeline {");
    expect(jf).toContain("usernamePassword(credentialsId: 'dockerhub'");
    expect(jf).toContain("stage('Deploy')");
    expect(jf).toContain("sh './gradlew check build --no-daemon'");
  });

  it("opens only needed ports in Terraform and hands an inventory to Ansible", () => {
    const g = full();
    const main = content(g, "infra/terraform/main.tf");
    expect(main).toContain('resource "aws_instance" "server"');
    expect(main).toMatch(/from_port\s+= 80/);
    expect(main).toMatch(/from_port\s+= 443/);
    expect(main).not.toMatch(/from_port\s+= 3000/);
    expect(content(g, "infra/terraform/outputs.tf")).toContain("ansible_inventory");
    expect(content(g, "infra/ansible/site.yml")).toContain("community.docker.docker_compose_v2");
    expect(content(g, "infra/ansible/inventory.ini")).toContain("server ansible_host=");
  });

  it("keeps a single-app board at the repository root", () => {
    const paths = generateGraphFiles(graphTemplates.find((t) => t.id === "react-static")!.graph()).map((f) => f.path);
    expect([...paths].sort()).toEqual([".dockerignore", ".env.example", "Dockerfile", "docker-compose.yml"].sort());
  });
});
