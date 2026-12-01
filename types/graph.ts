export type NodeKind =
  | "user"
  | "app"
  | "postgres"
  | "mysql"
  | "mongodb"
  | "redis"
  | "rabbitmq"
  | "nginx"
  | "github"
  | "actions"
  | "jenkins"
  | "gitlab"
  | "registry"
  | "server"
  | "kubernetes"
  | "terraform"
  | "ansible";

/** Which kind of traffic an edge carries; drives packet animation and the legend. */
export type EdgeFlow = "request" | "data" | "delivery";

export interface GraphNode {
  id: string;
  kind: NodeKind;
  /** Service-safe name: lowercase letters, numbers, hyphens. */
  name: string;
  /** Grid cell on the isometric board. */
  x: number;
  y: number;
  props: Record<string, string>;
}

export interface GraphEdge {
  id: string;
  from: string;
  to: string;
}

export interface InfraGraph {
  version: 1;
  projectName: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
}
