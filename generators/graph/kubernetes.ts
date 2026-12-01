import type { GeneratedFile } from "@/types/generator";
import type { GraphNode } from "@/types/graph";
import { appEnvPairs, imageRef, type AppModel, type StackModel } from "./model";
import { storeSpecs, type StoreKind } from "./stores";

export const K8S_DIR = "k8s";
export const k8sNamespace = (model: StackModel) => (model.cluster?.props.namespace?.trim() || model.project).toLowerCase().replace(/[^a-z0-9-]/g, "-");
const secretName = (model: StackModel) => `${model.project}-secrets`;

const quote = (v: string) => JSON.stringify(v);
const refs = (value: string) => [...value.matchAll(/\$\{([A-Z0-9_]+)\}/g)].map((m) => m[1]);
/** Compose-style ${VAR} becomes Kubernetes dependent-variable syntax $(VAR). */
const k8sValue = (value: string) => value.replace(/\$\{([A-Z0-9_]+)\}/g, "$($1)");

/** Container env: secret-backed variables first so later values can reference them. */
function envBlock(model: StackModel, pairs: [string, string][], indent: number): string[] {
  const pad = " ".repeat(indent);
  // Only secrets embedded inside a larger value need declaring first, so $(VAR) can expand.
  const secretKeys = [...new Set(pairs.filter(([, v]) => !/^\$\{[A-Z0-9_]+\}$/.test(v)).flatMap(([, v]) => refs(v)))];
  const direct = new Set(pairs.map(([k]) => k));
  const lines: string[] = [];
  for (const key of secretKeys) if (!direct.has(key)) lines.push(`${pad}- name: ${key}`, `${pad}  valueFrom:`, `${pad}    secretKeyRef:`, `${pad}      name: ${secretName(model)}`, `${pad}      key: ${key}`);
  for (const [k, v] of pairs) {
    const pure = /^\$\{([A-Z0-9_]+)\}$/.exec(v);
    if (pure) lines.push(`${pad}- name: ${k}`, `${pad}  valueFrom:`, `${pad}    secretKeyRef:`, `${pad}      name: ${secretName(model)}`, `${pad}      key: ${pure[1]}`);
    else lines.push(`${pad}- name: ${k}`, `${pad}  value: ${quote(k8sValue(v.replace(/^"|"$/g, "")))}`);
  }
  return lines;
}

function appManifest(model: StackModel, app: AppModel, replicas: number): string {
  const ns = k8sNamespace(model);
  const env = envBlock(model, appEnvPairs(app), 12);
  return `apiVersion: apps/v1
kind: Deployment
metadata:
  name: ${app.name}
  namespace: ${ns}
  labels:
    app.kubernetes.io/name: ${app.name}
    app.kubernetes.io/part-of: ${model.project}
spec:
  replicas: ${replicas}
  revisionHistoryLimit: 5
  selector:
    matchLabels:
      app.kubernetes.io/name: ${app.name}
  strategy:
    type: RollingUpdate
    rollingUpdate:
      maxUnavailable: 0
      maxSurge: 1
  template:
    metadata:
      labels:
        app.kubernetes.io/name: ${app.name}
        app.kubernetes.io/part-of: ${model.project}
    spec:
      containers:
        - name: ${app.name}
          image: ${imageRef(model, app)}:latest
          imagePullPolicy: IfNotPresent
          ports:
            - name: http
              containerPort: ${app.port}
${env.length ? `          env:\n${env.join("\n")}\n` : ""}          readinessProbe:
            tcpSocket:
              port: http
            initialDelaySeconds: 5
            periodSeconds: 10
          livenessProbe:
            tcpSocket:
              port: http
            initialDelaySeconds: 20
            periodSeconds: 20
          resources:
            requests:
              cpu: ${app.framework === "spring-boot" ? "250m" : "100m"}
              memory: ${app.framework === "spring-boot" ? "512Mi" : "256Mi"}
            limits:
              memory: ${app.framework === "spring-boot" ? "1Gi" : "512Mi"}
          securityContext:
            allowPrivilegeEscalation: false
---
apiVersion: v1
kind: Service
metadata:
  name: ${app.name}
  namespace: ${ns}
  labels:
    app.kubernetes.io/name: ${app.name}
spec:
  selector:
    app.kubernetes.io/name: ${app.name}
  ports:
    - name: http
      port: ${app.port}
      targetPort: http
`;
}

function storeManifest(model: StackModel, store: GraphNode): string {
  const spec = storeSpecs[store.kind as StoreKind];
  const ns = k8sNamespace(model);
  const version = store.props.version || spec.defaultVersion;
  const env = envBlock(model, spec.serviceEnv(store), 12);
  const storageClass = model.cluster?.props.storageClass?.trim();
  return `apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: ${store.name}
  namespace: ${ns}
  labels:
    app.kubernetes.io/name: ${store.name}
    app.kubernetes.io/part-of: ${model.project}
spec:
  serviceName: ${store.name}
  replicas: 1
  selector:
    matchLabels:
      app.kubernetes.io/name: ${store.name}
  template:
    metadata:
      labels:
        app.kubernetes.io/name: ${store.name}
        app.kubernetes.io/part-of: ${model.project}
    spec:
      containers:
        - name: ${store.kind}
          image: ${spec.image(version)}
${spec.command ? `          args: [${spec.command.slice(1).map(quote).join(", ")}]\n` : ""}          ports:
            - name: main
              containerPort: ${spec.port}
${env.length ? `          env:\n${env.join("\n")}\n` : ""}          readinessProbe:
            tcpSocket:
              port: main
            initialDelaySeconds: 10
            periodSeconds: 10
          volumeMounts:
            - name: data
              mountPath: ${spec.dataPath}
  volumeClaimTemplates:
    - metadata:
        name: data
      spec:
        accessModes: ["ReadWriteOnce"]
${storageClass ? `        storageClassName: ${storageClass}\n` : ""}        resources:
          requests:
            storage: ${store.kind === "redis" || store.kind === "rabbitmq" ? "2Gi" : "10Gi"}
---
apiVersion: v1
kind: Service
metadata:
  name: ${store.name}
  namespace: ${ns}
spec:
  clusterIP: None
  selector:
    app.kubernetes.io/name: ${store.name}
  ports:
    - name: main
      port: ${spec.port}
      targetPort: main
`;
}

/** Ingress routes: through Nginx's upstreams when present, otherwise the apps visitors reach directly. */
export function ingressRoutes(model: StackModel): { path: string; app: AppModel }[] {
  if (!model.user) return [];
  const proxied = model.proxies.flatMap((p) => p.upstreams);
  const direct = model.apps.filter((a) => a.published && !proxied.includes(a));
  const apps = [...new Set([...proxied, ...direct])];
  return apps.map((app, i) => ({ path: i === 0 ? "/" : `/${app.name}`, app }));
}

export function generateKubernetes(model: StackModel): GeneratedFile[] {
  const cluster = model.cluster!;
  const ns = k8sNamespace(model);
  const replicas = Math.min(Math.max(Number(cluster.props.replicas) || 2, 1), 20);
  const files: GeneratedFile[] = [];
  const at = (name: string) => `${K8S_DIR}/${name}`;

  files.push({ path: at("namespace.yaml"), language: "yaml", content: `apiVersion: v1
kind: Namespace
metadata:
  name: ${ns}
  labels:
    app.kubernetes.io/part-of: ${model.project}
` });
  for (const app of model.apps) files.push({ path: at(`${app.name}.yaml`), language: "yaml", content: appManifest(model, app, replicas) });
  for (const store of model.stores) files.push({ path: at(`${store.name}.yaml`), language: "yaml", content: storeManifest(model, store) });

  const routes = ingressRoutes(model);
  if (routes.length) {
    const host = model.user?.props.domain?.trim() || "example.com";
    files.push({ path: at("ingress.yaml"), language: "yaml", content: `${model.proxies.length ? "# Replaces the Nginx tile on Kubernetes: the ingress controller does the proxying.\n" : ""}apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: ${model.project}
  namespace: ${ns}
  annotations:
    # Uncomment with cert-manager installed to issue a TLS certificate.
    # cert-manager.io/cluster-issuer: letsencrypt
spec:
  ingressClassName: ${cluster.props.ingressClass?.trim() || "nginx"}
  # tls:
  #   - hosts: [${host}]
  #     secretName: ${model.project}-tls
  rules:
    - host: ${host}
      http:
        paths:
${routes.map(({ path, app }) => `          - path: ${path}
            pathType: Prefix
            backend:
              service:
                name: ${app.name}
                port:
                  name: http`).join("\n")}
` });
  }

  const secrets = model.stores.flatMap((s) => storeSpecs[s.kind as StoreKind].example(s));
  if (secrets.length) files.push({ path: at("secrets.env.example"), language: "dotenv", content: `# Copy to secrets.env (git-ignored) and set real values before deploying.
${secrets.map(([k, v]) => `${k}=${v}`).join("\n")}
` });

  const resources = files.filter((f) => f.path.endsWith(".yaml")).map((f) => f.path.slice(K8S_DIR.length + 1));
  files.push({ path: at("kustomization.yaml"), language: "yaml", content: `# Deploy with: kubectl apply -k ${K8S_DIR}/
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
namespace: ${ns}
resources:
${resources.map((r) => `  - ${r}`).join("\n")}
${secrets.length ? `
secretGenerator:
  - name: ${secretName(model)}
    envs: [secrets.env]
generatorOptions:
  disableNameSuffixHash: true
` : ""}${model.apps.length ? `
images:
${model.apps.map((a) => `  - name: ${imageRef(model, a)}\n    newTag: latest`).join("\n")}
` : ""}` });
  return files;
}
