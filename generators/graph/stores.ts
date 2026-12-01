import type { GraphNode, NodeKind } from "@/types/graph";

export type StoreKind = "postgres" | "mysql" | "mongodb" | "redis" | "rabbitmq";
export const STORE_KINDS: StoreKind[] = ["postgres", "mysql", "mongodb", "redis", "rabbitmq"];
export const isStore = (kind: NodeKind): kind is StoreKind => (STORE_KINDS as NodeKind[]).includes(kind);

const K = (name: string) => name.toUpperCase().replace(/-/g, "_");

/** Everything the generators need to know to run one data service. */
export interface StoreSpec {
  label: string;
  image: (version: string) => string;
  port: number;
  defaultVersion: string;
  /** Extra container ports published locally (e.g. RabbitMQ management UI). */
  extraPorts?: number[];
  dataPath: string;
  command?: string[];
  /** Container environment for the service itself. */
  serviceEnv: (node: GraphNode) => [string, string][];
  healthcheck: (node: GraphNode) => string;
  /** Example values for .env.example. */
  example: (node: GraphNode) => [string, string][];
  /** Environment injected into an app that uses this store. */
  appEnv: (node: GraphNode, spring: boolean, prefix: boolean) => [string, string][];
}

const v = (key: string) => `\${${key}}`;

export const storeSpecs: Record<StoreKind, StoreSpec> = {
  postgres: {
    label: "PostgreSQL", image: (ver) => `postgres:${ver}-alpine`, port: 5432, defaultVersion: "17", dataPath: "/var/lib/postgresql/data",
    serviceEnv: (n) => [["POSTGRES_DB", v(`${K(n.name)}_DB`)], ["POSTGRES_USER", v(`${K(n.name)}_USER`)], ["POSTGRES_PASSWORD", v(`${K(n.name)}_PASSWORD`)]],
    healthcheck: (n) => `["CMD-SHELL", "pg_isready -U ${v(`${K(n.name)}_USER`)} -d ${v(`${K(n.name)}_DB`)}"]`,
    example: (n) => [[`${K(n.name)}_DB`, n.props.database || "app_db"], [`${K(n.name)}_USER`, "postgres"], [`${K(n.name)}_PASSWORD`, "change-me"]],
    appEnv: (n, spring, prefix) => {
      const k = K(n.name);
      return spring
        ? [["SPRING_DATASOURCE_URL", `jdbc:postgresql://${n.name}:5432/${v(`${k}_DB`)}`], ["SPRING_DATASOURCE_USERNAME", v(`${k}_USER`)], ["SPRING_DATASOURCE_PASSWORD", v(`${k}_PASSWORD`)]]
        : [[`${prefix ? `${k}_` : ""}DATABASE_URL`, `postgresql://${v(`${k}_USER`)}:${v(`${k}_PASSWORD`)}@${n.name}:5432/${v(`${k}_DB`)}`]];
    },
  },
  mysql: {
    label: "MySQL", image: (ver) => `mysql:${ver}`, port: 3306, defaultVersion: "8.4", dataPath: "/var/lib/mysql",
    serviceEnv: (n) => [["MYSQL_DATABASE", v(`${K(n.name)}_DB`)], ["MYSQL_USER", v(`${K(n.name)}_USER`)], ["MYSQL_PASSWORD", v(`${K(n.name)}_PASSWORD`)], ["MYSQL_ROOT_PASSWORD", v(`${K(n.name)}_ROOT_PASSWORD`)]],
    healthcheck: (n) => `["CMD-SHELL", "mysqladmin ping -h localhost -u ${v(`${K(n.name)}_USER`)} -p${v(`${K(n.name)}_PASSWORD`)}"]`,
    example: (n) => [[`${K(n.name)}_DB`, n.props.database || "app_db"], [`${K(n.name)}_USER`, "app"], [`${K(n.name)}_PASSWORD`, "change-me"], [`${K(n.name)}_ROOT_PASSWORD`, "change-me-too"]],
    appEnv: (n, spring, prefix) => {
      const k = K(n.name);
      return spring
        ? [["SPRING_DATASOURCE_URL", `jdbc:mysql://${n.name}:3306/${v(`${k}_DB`)}`], ["SPRING_DATASOURCE_USERNAME", v(`${k}_USER`)], ["SPRING_DATASOURCE_PASSWORD", v(`${k}_PASSWORD`)]]
        : [[`${prefix ? `${k}_` : ""}DATABASE_URL`, `mysql://${v(`${k}_USER`)}:${v(`${k}_PASSWORD`)}@${n.name}:3306/${v(`${k}_DB`)}`]];
    },
  },
  mongodb: {
    label: "MongoDB", image: (ver) => `mongo:${ver}`, port: 27017, defaultVersion: "8", dataPath: "/data/db",
    serviceEnv: (n) => [["MONGO_INITDB_ROOT_USERNAME", v(`${K(n.name)}_USER`)], ["MONGO_INITDB_ROOT_PASSWORD", v(`${K(n.name)}_PASSWORD`)], ["MONGO_INITDB_DATABASE", v(`${K(n.name)}_DB`)]],
    healthcheck: () => `["CMD", "mongosh", "--quiet", "--eval", "db.adminCommand('ping')"]`,
    example: (n) => [[`${K(n.name)}_DB`, n.props.database || "app_db"], [`${K(n.name)}_USER`, "root"], [`${K(n.name)}_PASSWORD`, "change-me"]],
    appEnv: (n, spring, prefix) => {
      const k = K(n.name);
      const uri = `mongodb://${v(`${k}_USER`)}:${v(`${k}_PASSWORD`)}@${n.name}:27017/${v(`${k}_DB`)}?authSource=admin`;
      return spring ? [["SPRING_DATA_MONGODB_URI", uri]] : [[`${prefix ? `${k}_` : ""}MONGODB_URI`, uri]];
    },
  },
  redis: {
    label: "Redis", image: (ver) => `redis:${ver}-alpine`, port: 6379, defaultVersion: "8", dataPath: "/data", command: ["redis-server", "--appendonly", "yes"],
    serviceEnv: () => [],
    healthcheck: () => `["CMD", "redis-cli", "ping"]`,
    example: () => [],
    appEnv: (n, spring, prefix) => spring
      ? [["SPRING_DATA_REDIS_HOST", n.name], ["SPRING_DATA_REDIS_PORT", "\"6379\""]]
      : [[`${prefix ? `${K(n.name)}_` : ""}REDIS_URL`, `redis://${n.name}:6379`]],
  },
  rabbitmq: {
    label: "RabbitMQ", image: (ver) => `rabbitmq:${ver}-management-alpine`, port: 5672, extraPorts: [15672], defaultVersion: "4", dataPath: "/var/lib/rabbitmq",
    serviceEnv: (n) => [["RABBITMQ_DEFAULT_USER", v(`${K(n.name)}_USER`)], ["RABBITMQ_DEFAULT_PASS", v(`${K(n.name)}_PASSWORD`)]],
    healthcheck: () => `["CMD", "rabbitmq-diagnostics", "-q", "ping"]`,
    example: (n) => [[`${K(n.name)}_USER`, "app"], [`${K(n.name)}_PASSWORD`, "change-me"]],
    appEnv: (n, spring, prefix) => {
      const k = K(n.name);
      return spring
        ? [["SPRING_RABBITMQ_HOST", n.name], ["SPRING_RABBITMQ_USERNAME", v(`${k}_USER`)], ["SPRING_RABBITMQ_PASSWORD", v(`${k}_PASSWORD`)]]
        : [[`${prefix ? `${k}_` : ""}AMQP_URL`, `amqp://${v(`${k}_USER`)}:${v(`${k}_PASSWORD`)}@${n.name}:5672`]];
    },
  },
};
