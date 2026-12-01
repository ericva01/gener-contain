import { describe, expect, it } from "vitest";
import { nodeGlyph, nodeCaption } from "@/components/studio/icons";
import { catalogList, nodeCatalog, providerDefaults } from "@/config/node-catalog";
import { generateGraphFiles } from "@/generators/graph";
import { isSafeArchivePath } from "@/lib/configuration";
import { connectionRules, edgeFlow, graphTemplates, lintGraph, parseGraph } from "@/lib/graph";
import type { NodeKind } from "@/types/graph";
import { board } from "./helpers";

const kinds = Object.keys(nodeCatalog) as NodeKind[];

describe("component catalog", () => {
  it("defines rules, an icon and a caption for every kind", () => {
    for (const kind of kinds) {
      expect(connectionRules[kind], kind).toBeDefined();
      const node = board([[kind]]).nodes[0];
      expect(nodeGlyph(node).path.length, kind).toBeGreaterThan(10);
      expect(nodeCaption(node).length, kind).toBeGreaterThan(0);
      expect(nodeCaption(node).length, kind).toBeLessThanOrEqual(24);
    }
  });

  it("gives every inspector field a default value", () => {
    for (const spec of catalogList) for (const field of spec.fields) expect(spec.defaults[field.key], `${spec.kind}.${field.key}`).toBeDefined();
  });

  it("offers each provider's default size as an option", () => {
    const server = nodeCatalog.server;
    for (const [provider, d] of Object.entries(providerDefaults)) {
      const field = server.fields.find((f) => f.key === "instanceType" && ([] as string[]).concat(f.when?.value ?? []).includes(provider));
      expect(field?.options?.map((o) => o.value), provider).toContain(d.instanceType);
    }
  });

  it("only allows rules between known kinds and classifies each one", () => {
    for (const [from, targets] of Object.entries(connectionRules) as [NodeKind, NodeKind[]][]) {
      for (const to of targets) {
        expect(kinds).toContain(to);
        expect(["request", "data", "delivery"]).toContain(edgeFlow(from, to));
      }
    }
  });

  it("builds every template into valid, safe, deterministic files", () => {
    for (const t of graphTemplates) {
      const g = t.graph();
      expect(parseGraph(JSON.stringify(g))).toEqual(g);
      const files = generateGraphFiles(g);
      expect(files.length, t.id).toBeGreaterThan(0);
      expect(files.every((f) => isSafeArchivePath(f.path)), t.id).toBe(true);
      expect(new Set(files.map((f) => f.path)).size, t.id).toBe(files.length);
      expect(generateGraphFiles(g)).toEqual(files);
      // No template ships with a warning.
      expect(lintGraph(g).filter((w) => w.level === "warn"), t.id).toEqual([]);
    }
  });

  it("never emits an unresolved template placeholder", () => {
    for (const t of graphTemplates) for (const f of generateGraphFiles(t.graph())) {
      expect(f.content, `${t.id}:${f.path}`).not.toContain("undefined");
      expect(f.content, `${t.id}:${f.path}`).not.toContain("[object Object]");
      expect(f.content, `${t.id}:${f.path}`).not.toContain("NaN");
    }
  });

  it("generates something for a board that uses every kind at once", () => {
    const all = board(kinds.filter((k) => k !== "user").map((k) => [k] as [NodeKind]).concat([["user"]]));
    const paths = generateGraphFiles(all).map((f) => f.path);
    for (const p of ["Dockerfile", "docker-compose.yml", ".github/workflows/ci.yml", "Jenkinsfile", ".gitlab-ci.yml", "k8s/kustomization.yaml", "infra/terraform/main.tf", "infra/ansible/site.yml"]) expect(paths).toContain(p);
  });
});
