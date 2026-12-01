import { siAnsible, siDocker, siGithub, siGithubactions, siJenkins, siNextdotjs, siNginx, siPostgresql, siReact, siRedis, siSpringboot, siTerraform, siUbuntu } from "simple-icons";
import type { GraphNode } from "@/types/graph";

export interface Glyph { path: string; mode: "fill" | "stroke" }

export const glyphs = {
  globe: { mode: "stroke", path: "M12 2.5a9.5 9.5 0 1 0 0 19 9.5 9.5 0 0 0 0-19Zm0 0c2.6 2.6 3.8 5.8 3.8 9.5s-1.2 6.9-3.8 9.5m0-19C9.4 5.1 8.2 8.3 8.2 12s1.2 6.9 3.8 9.5M3 9h18M3 15h18" },
  person: { mode: "stroke", path: "M12 11.5a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7.5 9c0-4.1 3.4-7 7.5-7s7.5 2.9 7.5 7" },
  cube: { mode: "stroke", path: "m12 2.8 8 4.6v9.2l-8 4.6-8-4.6V7.4l8-4.6Zm0 9.2 8-4.6M12 12v9.2M12 12 4 7.4" },
} satisfies Record<string, Glyph>;

const si = (icon: { path: string }): Glyph => ({ path: icon.path, mode: "fill" });

export function nodeGlyph(node: GraphNode): Glyph {
  switch (node.kind) {
    case "user": return glyphs.globe;
    case "app": return node.props.framework === "react" ? si(siReact) : node.props.framework === "spring-boot" ? si(siSpringboot) : si(siNextdotjs);
    case "nginx": return si(siNginx);
    case "postgres": return si(siPostgresql);
    case "redis": return si(siRedis);
    case "github": return si(siGithub);
    case "actions": return si(siGithubactions);
    case "jenkins": return si(siJenkins);
    case "registry": return si(siDocker);
    case "server": return si(siUbuntu);
    case "terraform": return si(siTerraform);
    case "ansible": return si(siAnsible);
  }
}

const frameworkLabel: Record<string, string> = { nextjs: "next.js", react: "react", "spring-boot": "spring" };

/** Short technical caption shown in the pill above a node. */
export function nodeCaption(node: GraphNode): string {
  const p = node.props;
  const text = (() => {
    switch (node.kind) {
      case "user": return `https://${p.domain || "example.com"}`;
      case "app": return `${frameworkLabel[p.framework] ?? "app"} :${p.port}`;
      case "nginx": return `nginx :${p.port}`;
      case "postgres": return `postgres:${p.version}`;
      case "redis": return `redis:${p.version}`;
      case "github": return p.repository || "github";
      case "actions": return "github actions";
      case "jenkins": return "Jenkinsfile";
      case "registry": return `${p.host === "docker.io" ? "hub" : p.host}/${p.namespace}`;
      case "server": return `${p.instanceType} · ${p.region}`;
      case "terraform": return "terraform · aws";
      case "ansible": return "ansible playbook";
    }
  })();
  return text.length > 24 ? `${text.slice(0, 23)}…` : text;
}
