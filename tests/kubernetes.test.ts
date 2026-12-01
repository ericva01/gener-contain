import { describe, expect, it } from "vitest";
import { canConnect, graphTemplates, lintGraph } from "@/lib/graph";
import { board, filesOf } from "./helpers";

const k8sBoard = () => graphTemplates.find((t) => t.id === "k8s-gitlab")!.graph();

describe("kubernetes tile", () => {
  it("generates a manifest per app and store plus namespace, ingress and kustomization", () => {
    const { paths } = filesOf(k8sBoard());
    for (const p of ["k8s/namespace.yaml", "k8s/web.yaml", "k8s/api.yaml", "k8s/mysql.yaml", "k8s/queue.yaml", "k8s/ingress.yaml", "k8s/kustomization.yaml", "k8s/secrets.env.example"]) expect(paths).toContain(p);
  });

  it("lists every manifest in the kustomization and pins images", () => {
    const { get } = filesOf(k8sBoard());
    const k = get("k8s/kustomization.yaml");
    for (const r of ["namespace.yaml", "web.yaml", "api.yaml", "mysql.yaml", "queue.yaml", "ingress.yaml"]) expect(k).toContain(`  - ${r}`);
    expect(k).toContain("name: orders-secrets\n    envs: [secrets.env]");
    expect(k).toContain("  - name: your-dockerhub-user/orders-api\n    newTag: latest");
  });

  it("injects credentials from the secret and expands composite values", () => {
    const api = filesOf(k8sBoard()).get("k8s/api.yaml");
    expect(api).toContain("kind: Deployment");
    expect(api).toContain("replicas: 2");
    expect(api).toContain("image: your-dockerhub-user/orders-api:latest");
    // The JDBC URL embeds MYSQL_DB, so that secret is declared first and referenced with $(…)
    expect(api).toMatch(/- name: MYSQL_DB\n {14}valueFrom:\n {16}secretKeyRef:\n {18}name: orders-secrets\n {18}key: MYSQL_DB/);
    expect(api).toContain('value: "jdbc:mysql://mysql:3306/$(MYSQL_DB)"');
    // A value that is only a secret becomes a direct secretKeyRef, not a duplicate declaration.
    expect(api).toMatch(/- name: SPRING_DATASOURCE_PASSWORD\n {14}valueFrom:\n {16}secretKeyRef:\n {18}name: orders-secrets\n {18}key: MYSQL_PASSWORD/);
    expect(api).not.toMatch(/- name: MYSQL_PASSWORD\n/);
    expect(api).not.toContain("${");
  });

  it("runs stores as StatefulSets with storage and a headless service", () => {
    const mysql = filesOf(k8sBoard()).get("k8s/mysql.yaml");
    expect(mysql).toContain("kind: StatefulSet");
    expect(mysql).toContain("volumeClaimTemplates:");
    expect(mysql).toContain("storage: 10Gi");
    expect(mysql).toContain("clusterIP: None");
    expect(mysql).toContain("mountPath: /var/lib/mysql");
  });

  it("routes the ingress through the proxy's upstreams", () => {
    const ingress = filesOf(k8sBoard()).get("k8s/ingress.yaml");
    expect(ingress).toContain("host: example.com");
    expect(ingress).toMatch(/path: \/\n[\s\S]*?name: web/);
    expect(ingress).toMatch(/path: \/api\n[\s\S]*?name: api/);
    expect(ingress).toContain("ingressClassName: nginx");
  });

  it("skips the ingress when nobody reaches the stack", () => {
    const { paths } = filesOf(board([["app"], ["kubernetes"]]));
    expect(paths).not.toContain("k8s/ingress.yaml");
    expect(paths).toContain("k8s/web.yaml");
  });

  it("honours namespace, replicas and storage class settings", () => {
    const g = board([["app"], ["postgres"], ["kubernetes", "cluster", { namespace: "prod", replicas: "4", storageClass: "gp3" }]], [[0, 1]]);
    const { get } = filesOf(g);
    expect(get("k8s/web.yaml")).toContain("namespace: prod");
    expect(get("k8s/web.yaml")).toContain("replicas: 4");
    expect(get("k8s/db.yaml")).toContain("storageClassName: gp3");
  });

  it("adds a rollout to every CI that targets the cluster", () => {
    const g = board([["app"], ["registry"], ["kubernetes"], ["actions"], ["jenkins"], ["gitlab"]], [[3, 1], [4, 1], [5, 1], [1, 2]]);
    const { get } = filesOf(g);
    const rollout = "kubectl -n demo set image deployment/web web=your-dockerhub-user/demo-web:";
    expect(get(".github/workflows/ci.yml")).toContain("deploy-kubernetes:");
    expect(get(".github/workflows/ci.yml")).toContain(`${rollout}\${{ github.sha }}`);
    expect(get("Jenkinsfile")).toContain("stage('Deploy to Kubernetes')");
    expect(get("Jenkinsfile")).toContain("file(credentialsId: 'kubeconfig'");
    expect(get(".gitlab-ci.yml")).toContain("deploy:kubernetes:");
    expect(get(".gitlab-ci.yml")).toContain(`${rollout}$CI_COMMIT_SHORT_SHA`);
  });

  it("accepts CI and registry connections, rejects apps", () => {
    const g = board([["app"], ["kubernetes"], ["gitlab"], ["registry"]]);
    expect(canConnect(g, "n2", "n1").ok).toBe(true);
    expect(canConnect(g, "n3", "n1").ok).toBe(true);
    expect(canConnect(g, "n0", "n1").ok).toBe(false);
  });

  it("nudges you to add a registry", () => {
    expect(lintGraph(board([["app"], ["kubernetes"]])).some((w) => w.text.includes("add Docker Hub"))).toBe(true);
  });
});
