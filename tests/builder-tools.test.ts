import { describe, expect, it } from "vitest";
import { createTracer } from "@/generators/graph/trace";
import { checkpoint, commit, createHistory, HISTORY_LIMIT, redo, replace, undo } from "@/lib/history";
import { graphTemplates } from "@/lib/graph";
import { planJourney, totalsUntil } from "@/lib/journey";
import { boardFromHash, decodeBoard, encodeBoard, shareUrl } from "@/lib/share";
import { board, filesOf } from "./helpers";

describe("share links", () => {
  it("round-trips every template", () => {
    for (const t of graphTemplates) {
      const g = t.graph();
      const back = decodeBoard(encodeBoard(g));
      expect(back.nodes.map((n) => [n.kind, n.name, n.x, n.y])).toEqual(g.nodes.map((n) => [n.kind, n.name, n.x, n.y]));
      expect(back.edges).toEqual(g.edges);
      expect(filesOf(back).files).toEqual(filesOf(g).files);
    }
  });

  it("is URL-safe and lives in the fragment", () => {
    const url = shareUrl(graphTemplates[0].graph(), "https://configcraft.dev/generator");
    expect(url.startsWith("https://configcraft.dev/generator#board=")).toBe(true);
    expect(url.split("#board=")[1]).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("survives non-ASCII project data", () => {
    const g = board([["user", "you", { domain: "café.example" }]]);
    expect(decodeBoard(encodeBoard(g)).nodes[0].props.domain).toBe("café.example");
  });

  it("rejects damaged links and ignores unrelated hashes", () => {
    expect(() => decodeBoard("%%%")).toThrow();
    expect(() => decodeBoard(encodeBoard(graphTemplates[0].graph()).slice(0, 40))).toThrow("valid board");
    expect(boardFromHash("#section-2")).toBeNull();
    expect(boardFromHash("")).toBeNull();
  });
});

describe("request replay", () => {
  it("walks you → proxy → app → stores and back, in order", () => {
    const plan = planJourney(graphTemplates[0].graph())!;
    const kinds = plan.steps.map((s) => s.kind);
    expect(kinds[0]).toBe("dns");
    expect(kinds[1]).toBe("connect");
    expect(kinds.at(-1)).toBe("download");
    // Every forward hop has a matching return hop on the same edge.
    const forward = plan.steps.filter((s) => s.kind === "request" || s.kind === "query").map((s) => s.edgeId);
    const back = plan.steps.filter((s) => s.reverse).map((s) => s.edgeId);
    expect(new Set(back)).toEqual(new Set(forward));
    expect(plan.steps.some((s) => s.kind === "query" && s.label.includes("db"))).toBe(true);
  });

  it("follows one upstream per proxy and never revisits a tile", () => {
    const plan = planJourney(graphTemplates[0].graph())!;
    const arrivals = plan.steps.filter((s) => !s.reverse && s.edgeId && s.kind !== "connect").map((s) => s.nodeId);
    expect(new Set(arrivals).size).toBe(arrivals.length);
  });

  it("adds up phase totals", () => {
    const plan = planJourney(graphTemplates[0].graph())!;
    const { dns, connect, server, download, total } = plan.totals;
    expect(dns + connect + server + download).toBe(total);
    expect(totalsUntil(plan, plan.steps.length - 1)).toEqual(plan.totals);
    expect(totalsUntil(plan, 0)).toMatchObject({ dns: plan.totals.dns, connect: 0, server: 0 });
  });

  it("has no route without a visitor or an entry point", () => {
    expect(planJourney(board([["app"]]))).toBeNull();
    expect(planJourney(board([["user"], ["app"]]))).toBeNull();
    expect(planJourney(board([["user"], ["app"]], [[0, 1]]))).not.toBeNull();
  });

  it("visits a shared dependency once in a diamond", () => {
    // you → a; a → b; a → c; b → c: c is reachable twice but handled once.
    const plan = planJourney(board([["user"], ["app", "a"], ["app", "b"], ["app", "c"]], [[0, 1], [1, 2], [1, 3], [2, 3]]))!;
    expect(plan.steps.filter((s) => s.kind === "request" && s.nodeId === "n3")).toHaveLength(1);
  });

  it("does not loop on app-to-app chains", () => {
    const plan = planJourney(board([["user"], ["app", "a"], ["app", "b"], ["app", "c"]], [[0, 1], [1, 2], [2, 3]]))!;
    expect(plan.steps.filter((s) => s.kind === "request").map((s) => s.label)).toEqual(["GET / → a", "a → b", "b → c"]);
  });
});

describe("undo history", () => {
  it("commits, undoes and redoes", () => {
    let h = createHistory(1);
    h = commit(h, 2);
    h = commit(h, (n) => n + 1);
    expect(h.present).toBe(3);
    h = undo(h); expect(h.present).toBe(2);
    h = undo(h); expect(h.present).toBe(1);
    expect(undo(h)).toBe(h);
    h = redo(h); expect(h.present).toBe(2);
    h = commit(h, 9);
    expect(h.future).toEqual([]);
    expect(redo(h)).toBe(h);
  });

  it("ignores no-op commits", () => {
    const h = createHistory({ a: 1 });
    expect(commit(h, (v) => v)).toBe(h);
  });

  it("groups a drag into one undo step", () => {
    let h = checkpoint(createHistory(0));
    for (let i = 1; i <= 5; i++) h = replace(h, () => i);
    expect(h.present).toBe(5);
    expect(undo(h).present).toBe(0);
  });

  it("caps the number of snapshots", () => {
    let h = createHistory(0);
    for (let i = 1; i <= HISTORY_LIMIT + 20; i++) h = commit(h, i);
    expect(h.past.length).toBeLessThanOrEqual(HISTORY_LIMIT + 1);
  });
});

describe("tracing new tiles", () => {
  it("maps the cluster tile to its manifests and the rollout job", () => {
    const g = graphTemplates.find((t) => t.id === "k8s-gitlab")!.graph();
    const tracer = createTracer(g, filesOf(g).files);
    const cluster = tracer.node(g.nodes.find((n) => n.kind === "kubernetes")!.id).map((t) => t.path);
    expect(cluster).toContain("k8s/kustomization.yaml");
    expect(cluster).toContain(".gitlab-ci.yml");
  });

  it("narrows an app → MySQL connection to its env and dependency lines", () => {
    const g = graphTemplates.find((t) => t.id === "k8s-gitlab")!.graph();
    const { files } = filesOf(g);
    const tracer = createTracer(g, files);
    const id = (name: string) => g.nodes.find((n) => n.name === name)!.id;
    const trace = tracer.edge(id("api"), id("mysql"));
    const compose = files.find((f) => f.path === "docker-compose.yml")!.content.split("\n");
    const lines = trace.find((t) => t.path === "docker-compose.yml")!.lines.map((i) => compose[i].trim());
    expect(lines).toEqual(expect.arrayContaining(["SPRING_DATASOURCE_URL: jdbc:mysql://mysql:3306/${MYSQL_DB}", "mysql:", "condition: service_healthy"]));
    expect(trace.some((t) => t.path === "k8s/api.yaml")).toBe(true);
  });
});
