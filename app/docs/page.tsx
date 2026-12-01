import type { Metadata } from "next";
import Link from "next/link";
import TilePreview from "@/components/studio/tile-preview";
import { catalogList, nodeGroups } from "@/config/node-catalog";
import type { NodeKind } from "@/types/graph";

export const metadata: Metadata = { title: "Documentation | ConfigCraft", description: "How to draw a stack in the ConfigCraft visual builder and what every tile and connection generates." };

const generates: Record<NodeKind, string> = {
  user: "Public ports, Nginx server_name, firewall rules, Ingress host",
  nginx: "nginx/*.conf and a Compose proxy service",
  app: "Dockerfile, .dockerignore, Compose service, CI test job, k8s Deployment",
  postgres: "Compose service + volume, .env values, app variables, k8s StatefulSet",
  mysql: "Compose service + volume, .env values, app variables, k8s StatefulSet",
  mongodb: "Compose service + volume, .env values, app variables, k8s StatefulSet",
  redis: "Compose service + volume, app variables, k8s StatefulSet",
  rabbitmq: "Compose service with management UI, app variables, k8s StatefulSet",
  github: "CI triggers for the release branch",
  actions: ".github/workflows/ci.yml",
  jenkins: "Jenkinsfile",
  gitlab: ".gitlab-ci.yml",
  registry: "Image names, build & push jobs, kustomize image list",
  server: "Terraform instance, SSH deploy job, Ansible inventory entry",
  kubernetes: "k8s/ manifests, kustomization and rollout jobs",
  terraform: "infra/terraform/*.tf for AWS, DigitalOcean or Google Cloud",
  ansible: "infra/ansible playbook, inventory and config",
};

type Flow = "request" | "data" | "delivery";
const connections: [string, string, Flow, string][] = [
  ["You", "Nginx / App", "request", "Publishes the port on the host, opens it in the cloud firewall and adds an Ingress route."],
  ["Nginx", "App", "request", "Adds an upstream and location; the app is only exposed inside the Compose network."],
  ["App", "PostgreSQL / MySQL", "data", "DATABASE_URL (or SPRING_DATASOURCE_*) plus a healthy-start dependency."],
  ["App", "MongoDB", "data", "MONGODB_URI (or SPRING_DATA_MONGODB_URI)."],
  ["App", "Redis", "data", "REDIS_URL (or SPRING_DATA_REDIS_*)."],
  ["App", "RabbitMQ", "data", "AMQP_URL (or SPRING_RABBITMQ_*)."],
  ["App", "App", "request", "<NAME>_URL pointing at the other service, started after it. Cycles are blocked."],
  ["GitHub repo", "Actions / Jenkins", "delivery", "Pipelines run on pushes and pull requests for the repo branch."],
  ["CI", "Docker Hub", "delivery", "Builds every app image and pushes :latest and the commit tag."],
  ["CI or Docker Hub", "Cloud VM", "delivery", "Copies Compose files over SSH and runs docker compose pull && up -d."],
  ["CI or Docker Hub", "Kubernetes", "delivery", "kubectl apply -k k8s/, sets each image to the commit tag and waits for rollout."],
  ["Terraform", "Cloud VM", "delivery", "Creates the server, firewall and public IP for its provider."],
  ["Ansible", "Cloud VM", "delivery", "Installs Docker, copies the stack and starts it with Compose."],
];
const flowColor: Record<Flow, string> = { request: "#f0a96b", data: "#8fb0ea", delivery: "#fffdf7" };

const outputs = [
  ["Dockerfile", "Multi-stage, non-root image for Next.js, React (Vite) or Spring Boot. One per app, under apps/<name>/ when there are several."],
  ["docker-compose.yml", "Every app, proxy and data store with health checks, volumes and a private network."],
  [".env.example", "Placeholder ports and credentials only, never real secrets."],
  ["nginx/*.conf", "Reverse proxy with an upstream per connected app."],
  ["CI pipelines", "GitHub Actions, Jenkinsfile or .gitlab-ci.yml: test, build & push images, deploy to a VM or cluster."],
  ["k8s/", "Namespace, Deployments, Services, StatefulSets, Ingress, secret template and kustomization."],
  ["infra/terraform", "Servers, firewalls and outputs for AWS, DigitalOcean or Google Cloud."],
  ["infra/ansible", "Playbook that installs Docker and starts the stack, with inventory and config."],
];

const nav = [["quick-start", "Quick start"], ["components", "Components"], ["connections", "Connections"], ["tools", "Builder tools"], ["outputs", "Generated files"], ["kubernetes", "Deploying to Kubernetes"], ["publish", "Classic form: publish script"], ["security", "Security"]];

export default function DocsPage() {
  return <main>
    <section className="docs-hero">
      <div><p className="eyebrow">Documentation</p><h1>Draw the stack.<br/><em>Ship with context.</em></h1><p>How the visual builder works, what every tile and connection generates, and how to take the files to production.</p></div>
      <nav aria-label="On this page"><span>On this page</span>{nav.slice(0, 6).map(([id, label]) => <a key={id} href={`#${id}`}>{label}</a>)}</nav>
    </section>
    <div className="docs-layout">
      <aside><span>Documentation</span>{nav.map(([id, label]) => <a key={id} href={`#${id}`}>{label}</a>)}<Link href="/generator">Open the builder →</Link></aside>
      <article className="docs-content">
        <section id="quick-start">
          <p className="eyebrow">01 · Quick start</p>
          <h2>Build a stack in four moves</h2>
          <ol>
            <li><b>Start from a template</b> or an empty board in the <Link href="/generator">generator</Link>.</li>
            <li><b>Drag components</b> from the palette onto a tile (or click one to add it).</li>
            <li><b>Connect them</b> by dragging a tile&apos;s <kbd>+</kbd> handle onto another. Invalid pairs are refused with a reason.</li>
            <li><b>Review and download.</b> Files update live; click a tile to see its lines, then download the ZIP.</li>
          </ol>
          <div className="docs-note"><b>Private by default</b><span>Everything runs in your browser. Boards are saved to local storage; share links carry the board in the URL fragment, which is never sent to a server.</span></div>
        </section>

        <section id="components">
          <p className="eyebrow">02 · Components</p>
          <h2>Every tile on the board</h2>
          <p>Tiles are grouped as in the palette. Select a tile on the board to edit its settings in the inspector.</p>
          {nodeGroups.map((group) => <div key={group}>
            <h3 className="mt-8 text-lg font-bold">{group}</h3>
            <div className="tile-grid">
              {catalogList.filter((s) => s.group === group).map((spec) => <div key={spec.kind} className="tile-card">
                <TilePreview kind={spec.kind}/>
                <div><h3>{spec.label}</h3><p>{spec.description}</p><small><b>Generates:</b> {generates[spec.kind]}</small></div>
              </div>)}
            </div>
          </div>)}
        </section>

        <section id="connections">
          <p className="eyebrow">03 · Connections</p>
          <h2>What each connection does</h2>
          <p>A connection is the instruction. Dots on the board show its kind: orange for requests, blue for data, hollow for delivery.</p>
          <table className="guide-table">
            <thead><tr><th>From</th><th>To</th><th>Kind</th><th>Generates</th></tr></thead>
            <tbody>{connections.map(([from, to, flow, text]) => <tr key={`${from}-${to}`}>
              <td>{from}</td><td>{to}</td><td><span className="flow-chip"><i style={{ background: flowColor[flow], borderColor: flow === "delivery" ? "#3e8f5a" : undefined }}/>{flow}</span></td><td>{text}</td>
            </tr>)}</tbody>
          </table>
        </section>

        <section id="tools">
          <p className="eyebrow">04 · Builder tools</p>
          <h2>Beyond drag and drop</h2>
          <div className="guide-cards">
            <div className="guide-card"><h3>Tile → code</h3><p>Select a tile or connection to highlight exactly the lines it produced and jump the code pane to them. Click any code line to select the tile that made it.</p></div>
            <div className="guide-card"><h3>Replay request</h3><p>Steps one request from You through the proxy, apps and data stores and back, with DNS, connect, server and download timings. Pause or advance one hop with <b>Step</b>.</p></div>
            <div className="guide-card"><h3>Share link</h3><p>Copies a link that reopens this exact board. The board lives in the URL fragment, so it isn&apos;t uploaded anywhere.</p></div>
            <div className="guide-card"><h3>PNG export</h3><p>Downloads the board, cropped to its tiles and labels, for docs, tickets or slides.</p></div>
            <div className="guide-card"><h3>Keyboard <kbd>Ctrl Z</kbd></h3><p>Undo and redo with Ctrl+Z / Ctrl+Shift+Z, move the selected tile with arrow keys, delete with Del, deselect with Esc.</p></div>
            <div className="guide-card"><h3>Checks</h3><p>The inspector lists problems as you build: unused databases, port clashes, CI with nothing to trigger it, Terraform without a server.</p></div>
          </div>
        </section>

        <section id="outputs">
          <p className="eyebrow">05 · Outputs</p>
          <h2>Generated files</h2>
          <div className="docs-output-grid">{outputs.map(([title, text]) => <div key={title}><h3>{title}</h3><p>{text}</p></div>)}</div>
        </section>

        <section id="kubernetes">
          <p className="eyebrow">06 · Kubernetes</p>
          <h2>Deploying the k8s/ folder</h2>
          <p>Add a <b>Kubernetes</b> tile and a <b>Docker Hub</b> tile so manifests reference real image names. Secrets come from a git-ignored env file:</p>
          <pre><code>{`cp k8s/secrets.env.example k8s/secrets.env   # set real values
kubectl apply -k k8s/`}</code></pre>
          <p>Connect a CI tile (or Docker Hub) to the cluster to add a rollout job. It needs <code>KUBE_CONFIG</code> (base64 kubeconfig) and <code>K8S_SECRETS_ENV</code> as CI secrets; Jenkins uses the <code>kubeconfig</code> and <code>k8s-secrets-env</code> file credentials.</p>
          <div className="docs-warning"><b>Nginx on Kubernetes</b><span>The Ingress replaces the Nginx tile: routes follow the proxy&apos;s upstreams, so the first app serves <code>/</code> and others serve <code>/&lt;name&gt;</code>.</span></div>
        </section>

        <section id="publish">
          <p className="eyebrow">07 · Classic form</p>
          <h2>Publish to Docker Hub and Git</h2>
          <p>In <b>Classic form</b>, select <b>Dockerfile</b> and <b>Publish shell script</b>. After downloading, run it from the project root:</p>
          <pre><code>{`chmod +x scripts/publish.sh\nDOCKERHUB_USERNAME=your-user \\\nDOCKERHUB_TOKEN=your-token \\\n./scripts/publish.sh v1.0.0`}</code></pre>
          <p>The tag defaults to <code>latest</code> and the image name to your project name. Override them with <code>IMAGE_NAME</code> or <code>GIT_BRANCH</code>.</p>
          <div className="docs-warning"><b>Before running it</b><span>The script stages all current Git changes with <code>git add --all</code>. Review <code>git status</code> first, and use a Docker Hub access token rather than your password.</span></div>
        </section>

        <section id="security">
          <p className="eyebrow">08 · Security</p>
          <h2>Keep secrets out of Git</h2>
          <p>Generated <code>.env.example</code>, <code>terraform.tfvars.example</code> and <code>secrets.env.example</code> contain placeholders only. Set real values through your CI secret store or secret manager. Lock <code>ssh_allowed_cidr</code> to your own IP, and review TLS, image tags, probes and resource limits before production.</p>
        </section>
      </article>
    </div>
  </main>;
}
