import { describe, expect, it } from "vitest";
import { STORE_KINDS, storeSpecs } from "@/generators/graph/stores";
import { canConnect, lintGraph } from "@/lib/graph";
import { board, filesOf } from "./helpers";

// Written out by hand rather than read from the spec table, so a wrong spec fails the test.
const expected = {
  postgres: { image: "postgres:17-alpine", data: "/var/lib/postgresql/data", port: 5432 },
  mysql: { image: "mysql:8.4", data: "/var/lib/mysql", port: 3306 },
  mongodb: { image: "mongo:8", data: "/data/db", port: 27017 },
  redis: { image: "redis:8-alpine", data: "/data", port: 6379 },
  rabbitmq: { image: "rabbitmq:4-management-alpine", data: "/var/lib/rabbitmq", port: 5672 },
} as const;

describe("data store tiles", () => {
  it.each(STORE_KINDS)("%s gets a healthy, persistent Compose service and app wiring", (kind) => {
    const g = board([["app", "web"], [kind]], [[0, 1]]);
    const { get } = filesOf(g);
    const compose = get("docker-compose.yml");
    const spec = storeSpecs[kind];
    const want = expected[kind];
    const name = g.nodes[1].name;
    expect(compose).toContain(`  ${name}:\n    image: ${want.image}`);
    expect(compose).toContain(`${name}-data:${want.data}`);
    expect(compose).toContain("healthcheck:");
    expect(compose).toMatch(new RegExp(`depends_on:\\n {6}${name}:\\n {8}condition: service_healthy`));
    // Store ports are bound to localhost only.
    expect(compose).toContain(`"127.0.0.1:\${${name.toUpperCase()}_PORT:-${want.port}}:${want.port}"`);
    // The app receives a connection variable that points at the service name.
    const [key, value] = spec.appEnv(g.nodes[1], false, false)[0];
    expect(compose).toContain(`      ${key}: ${value}`);
    expect(value).toContain(name);
  });

  it("uses Spring property names for Spring Boot apps", () => {
    const { get } = filesOf(board([["app", "api", { framework: "spring-boot", port: "8080" }], ["mysql"], ["mongodb"], ["rabbitmq"]], [[0, 1], [0, 2], [0, 3]]));
    const compose = get("docker-compose.yml");
    expect(compose).toContain("SPRING_DATASOURCE_URL: jdbc:mysql://mysql:3306/${MYSQL_DB}");
    expect(compose).toContain("SPRING_DATA_MONGODB_URI: mongodb://");
    expect(compose).toContain("SPRING_RABBITMQ_HOST: queue");
  });

  it("prefixes variables only when two stores of one family would collide", () => {
    const { get } = filesOf(board([["app", "web"], ["postgres", "main"], ["mysql", "legacy"], ["redis"]], [[0, 1], [0, 2], [0, 3]]));
    const compose = get("docker-compose.yml");
    expect(compose).toContain("MAIN_DATABASE_URL: postgresql://");
    expect(compose).toContain("LEGACY_DATABASE_URL: mysql://");
    expect(compose).toContain("      REDIS_URL: redis://cache:6379");
  });

  it("documents every credential in .env.example with placeholders", () => {
    const { get } = filesOf(board([["mysql"], ["mongodb"], ["rabbitmq"]]));
    const env = get(".env.example");
    for (const key of ["MYSQL_ROOT_PASSWORD=change-me-too", "MONGO_PASSWORD=change-me", "QUEUE_PASSWORD=change-me", "# queue (RabbitMQ)"]) expect(env).toContain(key);
  });

  it("publishes the RabbitMQ management UI locally", () => {
    expect(filesOf(board([["rabbitmq"]])).get("docker-compose.yml")).toContain('"127.0.0.1:15672:15672"');
  });

  it("only lets apps connect to stores", () => {
    const g = board([["app"], ["mongodb"], ["nginx"]]);
    expect(canConnect(g, "n0", "n1").ok).toBe(true);
    expect(canConnect(g, "n2", "n1").ok).toBe(false);
  });

  it("warns when a Spring app has two SQL databases", () => {
    const g = board([["app", "api", { framework: "spring-boot" }], ["postgres"], ["mysql"]], [[0, 1], [0, 2]]);
    expect(lintGraph(g).some((w) => w.text.includes("one datasource"))).toBe(true);
  });

  it("flags two stores publishing the same host port", () => {
    const g = board([["postgres", "a"], ["postgres", "b"]]);
    expect(lintGraph(g).some((w) => w.text.includes("host port 5432"))).toBe(true);
  });
});
