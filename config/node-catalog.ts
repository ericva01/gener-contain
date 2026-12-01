import type { NodeKind } from "@/types/graph";

export type NodeShape = "laptop" | "box" | "cylinder" | "tower" | "pipe" | "stack";
export type NodeGroup = "Traffic" | "Services" | "Data" | "Delivery" | "Infrastructure";

export interface NodeField {
  key: string;
  label: string;
  type: "text" | "number" | "select";
  options?: { value: string; label: string }[];
  /** Only show the field when another prop has this value. */
  when?: { key: string; value: string | string[] };
}

export interface NodeSpec {
  kind: NodeKind;
  label: string;
  group: NodeGroup;
  description: string;
  shape: NodeShape;
  /** Accent used for the object sitting on the tile. */
  color: string;
  defaultName: string;
  defaults: Record<string, string>;
  fields: NodeField[];
  /** At most this many on the board. */
  max?: number;
}

const frameworkOptions = [
  { value: "nextjs", label: "Next.js" },
  { value: "react", label: "React (Vite)" },
  { value: "spring-boot", label: "Spring Boot" },
];

export const nodeCatalog: Record<NodeKind, NodeSpec> = {
  user: {
    kind: "user", label: "You", group: "Traffic", description: "Public visitors hitting your stack", shape: "laptop", color: "#5b6b9a",
    defaultName: "you", defaults: { domain: "example.com" }, max: 1,
    fields: [{ key: "domain", label: "Public domain", type: "text" }],
  },
  nginx: {
    kind: "nginx", label: "Nginx", group: "Traffic", description: "Reverse proxy in front of services", shape: "box", color: "#2f9a57",
    defaultName: "proxy", defaults: { port: "80" },
    fields: [{ key: "port", label: "Public port", type: "number" }],
  },
  app: {
    kind: "app", label: "App service", group: "Services", description: "Containerised Next.js, React or Spring Boot", shape: "box", color: "#e08a4f",
    defaultName: "web", defaults: { framework: "nextjs", port: "3000", nodeVersion: "22", javaVersion: "21", buildTool: "gradle" },
    fields: [
      { key: "framework", label: "Framework", type: "select", options: frameworkOptions },
      { key: "port", label: "Container port", type: "number" },
      { key: "nodeVersion", label: "Node.js", type: "select", options: ["20", "22", "24"].map((v) => ({ value: v, label: v })), when: { key: "framework", value: ["nextjs", "react"] } },
      { key: "javaVersion", label: "Java", type: "select", options: ["17", "21", "25"].map((v) => ({ value: v, label: v })), when: { key: "framework", value: "spring-boot" } },
      { key: "buildTool", label: "Build tool", type: "select", options: [{ value: "gradle", label: "Gradle" }, { value: "maven", label: "Maven" }], when: { key: "framework", value: "spring-boot" } },
    ],
  },
  postgres: {
    kind: "postgres", label: "PostgreSQL", group: "Data", description: "Relational database with a volume", shape: "cylinder", color: "#4f74c8",
    defaultName: "db", defaults: { version: "17", port: "5432", database: "app_db" },
    fields: [
      { key: "version", label: "Version", type: "select", options: ["16", "17", "18"].map((v) => ({ value: v, label: v })) },
      { key: "database", label: "Database name", type: "text" },
      { key: "port", label: "Host port", type: "number" },
    ],
  },
  redis: {
    kind: "redis", label: "Redis", group: "Data", description: "In-memory cache / queue", shape: "cylinder", color: "#d0473c",
    defaultName: "cache", defaults: { version: "8", port: "6379" },
    fields: [
      { key: "version", label: "Version", type: "select", options: ["7", "8"].map((v) => ({ value: v, label: v })) },
      { key: "port", label: "Host port", type: "number" },
    ],
  },
  github: {
    kind: "github", label: "GitHub repo", group: "Delivery", description: "Source of every build", shape: "stack", color: "#3b3f46",
    defaultName: "repo", defaults: { repository: "your-org/your-repo", branch: "main" }, max: 1,
    fields: [
      { key: "repository", label: "Repository", type: "text" },
      { key: "branch", label: "Branch", type: "text" },
    ],
  },
  actions: {
    kind: "actions", label: "GitHub Actions", group: "Delivery", description: "CI: test, build, push, deploy", shape: "pipe", color: "#3a7bd5",
    defaultName: "actions", defaults: { runner: "ubuntu-latest" }, max: 1,
    fields: [{ key: "runner", label: "Runner", type: "select", options: ["ubuntu-latest", "ubuntu-24.04", "self-hosted"].map((v) => ({ value: v, label: v })) }],
  },
  jenkins: {
    kind: "jenkins", label: "Jenkins", group: "Delivery", description: "Declarative Jenkinsfile pipeline", shape: "pipe", color: "#c0563f",
    defaultName: "jenkins", defaults: { agent: "any", credentials: "dockerhub" }, max: 1,
    fields: [
      { key: "agent", label: "Agent label", type: "text" },
      { key: "credentials", label: "Registry credentials ID", type: "text" },
    ],
  },
  registry: {
    kind: "registry", label: "Docker Hub", group: "Delivery", description: "Image registry for releases", shape: "cylinder", color: "#2496ed",
    defaultName: "registry", defaults: { namespace: "your-dockerhub-user", host: "docker.io" }, max: 1,
    fields: [
      { key: "host", label: "Registry host", type: "text" },
      { key: "namespace", label: "Namespace", type: "text" },
    ],
  },
  server: {
    kind: "server", label: "Cloud VM", group: "Infrastructure", description: "Ubuntu host running Docker Compose", shape: "tower", color: "#7a6fb0",
    defaultName: "server", defaults: { instanceType: "t3.small", region: "us-east-1", user: "ubuntu" },
    fields: [
      { key: "instanceType", label: "Instance type", type: "select", options: ["t3.micro", "t3.small", "t3.medium", "t3.large"].map((v) => ({ value: v, label: v })) },
      { key: "region", label: "AWS region", type: "text" },
      { key: "user", label: "SSH user", type: "text" },
    ],
  },
  terraform: {
    kind: "terraform", label: "Terraform", group: "Infrastructure", description: "Provision VMs and firewalls on AWS", shape: "stack", color: "#7b42bc",
    defaultName: "terraform", defaults: { version: "1.9" }, max: 1,
    fields: [{ key: "version", label: "Min. Terraform", type: "text" }],
  },
  ansible: {
    kind: "ansible", label: "Ansible", group: "Infrastructure", description: "Install Docker and roll out the stack", shape: "stack", color: "#1a1918",
    defaultName: "ansible", defaults: {}, max: 1,
    fields: [],
  },
};

export const nodeGroups: NodeGroup[] = ["Traffic", "Services", "Data", "Delivery", "Infrastructure"];
export const catalogList = Object.values(nodeCatalog);
