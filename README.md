# ConfigCraft

ConfigCraft is an open-source, browser-only generator for production-ready DevOps configuration. Select a Next.js or Spring Boot stack, database, and deployment features; preview every result and download files individually or as a ZIP. Configuration and generated content never leave your device.

> Screenshot placeholder: add the main generator view to `docs/configcraft.png`.

## Features

- **Visual builder**: drag components onto an isometric board, connect them, and watch the files regenerate live (undo/redo, templates, board import/export, animated request/response/delivery flow)
- Versioned, strongly typed configuration with runtime validation, presets, JSON import/export, and local persistence
- A line-by-line view of the latest configuration change
- Next.js, React (Vite), and Spring Boot (Gradle or Maven) production Docker images
- PostgreSQL-aware Compose, safe environment examples, Nginx, CI, and Kubernetes resources
- Per-file preview, copy, download, and path-safe ZIP download
- Responsive accessible UI with no account, backend, telemetry, or external service

## Supported generators

| Area | Output |
| --- | --- |
| Containers | `Dockerfile`, `.dockerignore`, `docker-compose.yml` |
| Environment | `.env.example` |
| Proxy and CI | `nginx/default.conf`, `.github/workflows/ci.yml` |
| Kubernetes | Namespace, app Deployment/Service, ConfigMap, Secret template, optional PostgreSQL/PVC |
| Pipelines (visual builder) | `.github/workflows/ci.yml` (test, build & push images, SSH deploy), `Jenkinsfile` |
| Infrastructure (visual builder) | `infra/terraform/*.tf` (AWS VM, Elastic IP, firewall from published ports), `infra/ansible/*` (Docker install + Compose rollout) |

### How connections become config

| Connect | Result |
| --- | --- |
| You → Nginx / App | Service is published on the host and its port opened in Terraform |
| Nginx → App | Reverse-proxy upstream; the app is only exposed inside the Compose network |
| App → PostgreSQL / Redis / App | Connection env vars and `depends_on` with health conditions |
| GitHub repo → Actions / Jenkins | Pipeline triggers on the repo branch |
| CI → Docker Hub → Cloud VM | Images are pushed, then pulled and rolled out over SSH |
| Terraform / Ansible → Cloud VM | VM is provisioned / configured and the stack started |

Next.js containers require `output: "standalone"` in `next.config.ts`. Spring Boot builds use the checked-in Gradle or Maven wrapper.

## Development and build

Requires Node.js 20.9+ and npm.

```bash
npm install
npm run dev
```

Open <http://localhost:3000>. Run all checks with:

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

The production build is a static export in `out/`.

## Deployment

**Vercel:** import the repository and keep the detected Next.js settings. No environment variables or server functions are required.

**Cloudflare Pages:** use build command `npm run build` and output directory `out`. Choose a current Node.js compatibility version. No Workers runtime is needed.

## Add a generator

1. Add a serializable option to `types/generator.ts`, its default, and Zod validation.
2. Add a pure function under `generators/<feature>/` accepting `GeneratorConfig` and returning `GeneratedFile`.
3. Register it in `generators/generate-files.ts`, expose the UI option, and add tests.
4. Validate interpolated values, never emit real secrets, and use archive-safe relative paths.

## Security limitations

ConfigCraft provides secure baselines, not a substitute for a platform security review. Generated secrets are placeholders; use a secret manager and never commit real values. Review TLS, digest pinning, policies, probes, resources, and availability for your environment. See [SECURITY.md](SECURITY.md).

## Contributing and roadmap

Read [CONTRIBUTING.md](CONTRIBUTING.md) and our [Code of Conduct](CODE_OF_CONDUCT.md). The roadmap includes more runtimes and databases, parser validation, template snapshots, private shareable configurations, and community generator packs. Licensed under Apache-2.0.
