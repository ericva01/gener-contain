import type { GeneratedFile } from "@/types/generator";
import { K8S_DIR, k8sNamespace } from "./kubernetes";
import { imageRef, type AppModel, type StackModel } from "./model";

function buildCommands(app: AppModel): string[] {
  if (app.framework !== "spring-boot") return ["npm ci", "npm run lint --if-present", "npm test --if-present", "npm run build"];
  return app.config.buildTool === "gradle" ? ["chmod +x gradlew", "./gradlew check build --no-daemon"] : ["chmod +x mvnw", "./mvnw verify -B"];
}

const deployDir = (model: StackModel) => `/opt/${model.project}`;

/** Shell lines that apply the manifests and roll every app to the new tag. */
export function kubeRollout(model: StackModel, tag: string): string[] {
  const ns = k8sNamespace(model);
  return [
    `kubectl apply -k ${K8S_DIR}/`,
    ...model.apps.map((a) => `kubectl -n ${ns} set image deployment/${a.name} ${a.name}=${imageRef(model, a)}:${tag}`),
    ...model.apps.map((a) => `kubectl -n ${ns} rollout status deployment/${a.name} --timeout=180s`),
  ];
}

export function generateGraphActions(model: StackModel): GeneratedFile {
  const ci = model.actions!;
  const runner = ci.props.runner || "ubuntu-latest";
  const branch = model.repo?.props.branch?.trim() || "main";
  const pushes = model.ciPushes(ci);
  const deploys = model.ciDeploys(ci);
  const toCluster = model.ciDeploysCluster(ci);

  const testJobs = model.apps.map((app) => {
    const setup = app.framework !== "spring-boot"
      ? `      - uses: actions/setup-node@v7
        with:
          node-version: ${app.config.nodeVersion}
          cache: npm
          cache-dependency-path: ${app.dir === "." ? "" : `${app.dir}/`}package-lock.json`
      : `      - uses: actions/setup-java@v5
        with:
          distribution: temurin
          java-version: '${app.config.javaVersion}'
          cache: ${app.config.buildTool}`;
    return `  test-${app.name}:
    name: Test ${app.name}
    runs-on: ${runner}
    defaults:
      run:
        working-directory: ${app.dir}
    steps:
      - uses: actions/checkout@v7
${setup}
${buildCommands(app).map((c) => `      - run: ${c}`).join("\n")}`;
  });

  const needsTests = model.apps.map((a) => `test-${a.name}`);
  const imageJob = pushes && model.apps.length ? `  images:
    name: Build & push images
    needs: [${needsTests.join(", ")}]
    if: github.event_name == 'push' && github.ref == 'refs/heads/${branch}'
    runs-on: ${runner}
    strategy:
      matrix:
        include:
${model.apps.map((a) => `          - service: ${a.name}\n            context: ${a.dir}\n            image: ${imageRef(model, a)}`).join("\n")}
    steps:
      - uses: actions/checkout@v7
      - uses: docker/setup-buildx-action@v3
      - uses: docker/login-action@v3
        with:
          registry: ${model.registry!.props.host || "docker.io"}
          username: \${{ secrets.REGISTRY_USERNAME }}
          password: \${{ secrets.REGISTRY_TOKEN }}
      - uses: docker/build-push-action@v6
        with:
          context: \${{ matrix.context }}
          push: true
          tags: |
            \${{ matrix.image }}:latest
            \${{ matrix.image }}:\${{ github.sha }}
          cache-from: type=gha,scope=\${{ matrix.service }}
          cache-to: type=gha,mode=max,scope=\${{ matrix.service }}` : "";

  const deployJob = deploys ? `  deploy:
    name: Deploy to ${model.servers.map((s) => s.name).join(", ")}
    needs: [${pushes && model.apps.length ? "images" : needsTests.join(", ")}]
    if: github.event_name == 'push' && github.ref == 'refs/heads/${branch}'
    runs-on: ${runner}
    environment: production
    steps:
      - uses: actions/checkout@v7
      - name: Configure SSH
        run: |
          install -m 700 -d ~/.ssh
          echo "\${{ secrets.DEPLOY_SSH_KEY }}" > ~/.ssh/id_ed25519
          chmod 600 ~/.ssh/id_ed25519
          ssh-keyscan -H "\${{ secrets.DEPLOY_HOST }}" >> ~/.ssh/known_hosts
      - name: Ship compose files
        run: scp docker-compose.yml${model.proxies.length ? " -r nginx" : ""} "\${{ secrets.DEPLOY_USER }}@\${{ secrets.DEPLOY_HOST }}:${deployDir(model)}/"
      - name: Roll out
        run: |
          ssh "\${{ secrets.DEPLOY_USER }}@\${{ secrets.DEPLOY_HOST }}" \\
            "cd ${deployDir(model)} && IMAGE_TAG=\${{ github.sha }} docker compose pull && IMAGE_TAG=\${{ github.sha }} docker compose up -d --remove-orphans && docker image prune -f"` : "";

  const clusterJob = toCluster ? `  deploy-kubernetes:
    name: Deploy to Kubernetes
    needs: [${pushes && model.apps.length ? "images" : needsTests.join(", ")}]
    if: github.event_name == 'push' && github.ref == 'refs/heads/${branch}'
    runs-on: ${runner}
    environment: production
    steps:
      - uses: actions/checkout@v7
      - uses: azure/setup-kubectl@v4
      - name: Configure cluster access
        run: |
          mkdir -p ~/.kube
          echo "\${{ secrets.KUBE_CONFIG }}" | base64 -d > ~/.kube/config
          chmod 600 ~/.kube/config
      - name: Create secrets file
        run: echo "\${{ secrets.K8S_SECRETS_ENV }}" > ${K8S_DIR}/secrets.env
      - name: Apply and roll out
        run: |
${kubeRollout(model, "\${{ github.sha }}").map((l) => `          ${l}`).join("\n")}` : "";

  const content = `# Generated by ConfigCraft.
# Secrets: ${[pushes && "REGISTRY_USERNAME, REGISTRY_TOKEN", deploys && "DEPLOY_HOST, DEPLOY_USER, DEPLOY_SSH_KEY", toCluster && "KUBE_CONFIG (base64), K8S_SECRETS_ENV"].filter(Boolean).join("; ") || "none required"}
name: CI

on:
  push:
    branches: [${branch}]
  pull_request:
  workflow_dispatch:

permissions:
  contents: read

concurrency:
  group: \${{ github.workflow }}-\${{ github.ref }}
  cancel-in-progress: true

jobs:
${[...testJobs, imageJob, deployJob, clusterJob].filter(Boolean).join("\n\n") || "  noop:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo \"Add an App service to the board\""}
`;
  return { path: ".github/workflows/ci.yml", language: "yaml", content };
}

export function generateJenkinsfile(model: StackModel): GeneratedFile {
  const ci = model.jenkins!;
  const pushes = model.ciPushes(ci);
  const deploys = model.ciDeploys(ci);
  const toCluster = model.ciDeploysCluster(ci);
  const creds = ci.props.credentials?.trim() || "dockerhub";
  const agent = ci.props.agent?.trim() || "any";
  const branch = model.repo?.props.branch?.trim() || "main";
  const registryHost = model.registry?.props.host || "docker.io";

  const testStages = model.apps.map((app) => `        stage('${app.name}') {
          steps {
            dir('${app.dir}') {
${buildCommands(app).map((c) => `              sh '${c}'`).join("\n")}
            }
          }
        }`).join("\n");

  const imageStage = pushes ? `
    stage('Images') {
      when { branch '${branch}' }
      steps {
        withCredentials([usernamePassword(credentialsId: '${creds}', usernameVariable: 'REG_USER', passwordVariable: 'REG_TOKEN')]) {
          sh 'echo "$REG_TOKEN" | docker login ${registryHost} -u "$REG_USER" --password-stdin'
${model.apps.map((a) => `          sh "docker build -t ${imageRef(model, a)}:\${IMAGE_TAG} -t ${imageRef(model, a)}:latest ${a.dir}"
          sh "docker push ${imageRef(model, a)}:\${IMAGE_TAG}"
          sh "docker push ${imageRef(model, a)}:latest"`).join("\n")}
        }
      }
      post { always { sh 'docker logout ${registryHost} || true' } }
    }` : "";

  const deployStage = deploys ? `
    stage('Deploy') {
      when { branch '${branch}' }
      steps {
        sshagent(credentials: ['deploy-ssh']) {
          sh 'scp -o StrictHostKeyChecking=accept-new docker-compose.yml${model.proxies.length ? " -r nginx" : ""} "$DEPLOY_USER@$DEPLOY_HOST:${deployDir(model)}/"'
          sh 'ssh "$DEPLOY_USER@$DEPLOY_HOST" "cd ${deployDir(model)} && IMAGE_TAG=$IMAGE_TAG docker compose pull && IMAGE_TAG=$IMAGE_TAG docker compose up -d --remove-orphans"'
        }
      }
    }` : "";

  const clusterStage = toCluster ? `
    stage('Deploy to Kubernetes') {
      when { branch '${branch}' }
      steps {
        withCredentials([file(credentialsId: 'kubeconfig', variable: 'KUBECONFIG'), file(credentialsId: 'k8s-secrets-env', variable: 'SECRETS_ENV')]) {
          sh 'cp "$SECRETS_ENV" ${K8S_DIR}/secrets.env'
${kubeRollout(model, "\${IMAGE_TAG}").map((l) => `          sh "${l}"`).join("\n")}
        }
      }
    }` : "";

  const content = `// Generated by ConfigCraft.
// Credentials: ${[pushes && `'${creds}' (username/password)`, deploys && "'deploy-ssh' (SSH key)", toCluster && "'kubeconfig' and 'k8s-secrets-env' (secret files)"].filter(Boolean).join(", ") || "none required"}
pipeline {
  agent ${agent === "any" ? "any" : `{ label '${agent}' }`}

  options {
    timestamps()
    disableConcurrentBuilds()
    buildDiscarder(logRotator(numToKeepStr: '20'))
  }

  environment {
    IMAGE_TAG = "\${env.GIT_COMMIT?.take(12) ?: env.BUILD_NUMBER}"${deploys ? `
    DEPLOY_HOST = credentials('deploy-host')
    DEPLOY_USER = '${model.servers[0]?.props.user || "ubuntu"}'` : ""}
  }

  stages {
    stage('Checkout') {
      steps { checkout scm }
    }

    stage('Test & build') {
${model.apps.length ? `      parallel {
${testStages}
      }` : "      steps { echo 'Add an App service to the board' }"}
    }${imageStage}${deployStage}${clusterStage}
  }

  post {
    always { cleanWs() }
  }
}
`;
  return { path: "Jenkinsfile", language: "groovy", content };
}

export function generateGitLabCi(model: StackModel): GeneratedFile {
  const ci = model.gitlab!;
  const branch = ci.props.branch?.trim() || "main";
  const dockerImage = ci.props.image?.trim() || "docker:27";
  const pushes = model.ciPushes(ci);
  const deploys = model.ciDeploys(ci);
  const toCluster = model.ciDeploysCluster(ci);
  const onRelease = `  rules:\n    - if: $CI_COMMIT_BRANCH == "${branch}"`;
  const registryHost = model.registry?.props.host || "docker.io";
  const inDir = (app: AppModel, path: string) => (app.dir === "." ? path : `${app.dir}/${path}`);

  const tests = model.apps.map((app) => {
    const spring = app.framework === "spring-boot";
    const image = spring ? `eclipse-temurin:${app.config.javaVersion}-jdk` : `node:${app.config.nodeVersion}-alpine`;
    const cacheDir = spring ? (app.config.buildTool === "gradle" ? ".gradle" : ".m2") : ".npm";
    const pre = spring
      ? (app.config.buildTool === "gradle" ? ["export GRADLE_USER_HOME=$PWD/.gradle"] : ["export MAVEN_OPTS=-Dmaven.repo.local=$PWD/.m2"])
      : ["npm config set cache $PWD/.npm"];
    return `test:${app.name}:
  stage: test
  image: ${image}
  cache:
    key: ${app.name}-${cacheDir.slice(1)}
    paths: [${inDir(app, `${cacheDir}/`)}]
  script:
${[`cd ${app.dir}`, ...pre, ...buildCommands(app)].map((c) => `    - ${c}`).join("\n")}`;
  });

  const images = pushes && model.apps.length ? `images:
  stage: build
  image: ${dockerImage}
  services:
    - ${dockerImage}-dind
  variables:
    DOCKER_TLS_CERTDIR: "/certs"
${onRelease}
  script:
    - echo "$REGISTRY_TOKEN" | docker login ${registryHost} -u "$REGISTRY_USERNAME" --password-stdin
${model.apps.map((a) => `    - docker build -t ${imageRef(model, a)}:$CI_COMMIT_SHORT_SHA -t ${imageRef(model, a)}:latest ${a.dir}
    - docker push ${imageRef(model, a)}:$CI_COMMIT_SHORT_SHA
    - docker push ${imageRef(model, a)}:latest`).join("\n")}` : "";

  const vm = deploys ? `deploy:vm:
  stage: deploy
  image: alpine:3.20
  environment: production
${onRelease}
  before_script:
    - apk add --no-cache openssh-client
    - install -m 700 -d ~/.ssh
    - echo "$DEPLOY_SSH_KEY" > ~/.ssh/id_ed25519 && chmod 600 ~/.ssh/id_ed25519
    - ssh-keyscan -H "$DEPLOY_HOST" >> ~/.ssh/known_hosts
  script:
    - scp ${model.proxies.length ? "-r docker-compose.yml nginx" : "docker-compose.yml"} "$DEPLOY_USER@$DEPLOY_HOST:${deployDir(model)}/"
    - ssh "$DEPLOY_USER@$DEPLOY_HOST" "cd ${deployDir(model)} && IMAGE_TAG=$CI_COMMIT_SHORT_SHA docker compose pull && IMAGE_TAG=$CI_COMMIT_SHORT_SHA docker compose up -d --remove-orphans"` : "";

  const k8s = toCluster ? `deploy:kubernetes:
  stage: deploy
  image:
    name: bitnami/kubectl:latest
    entrypoint: [""]
  environment: production
${onRelease}
  script:
    - echo "$KUBE_CONFIG" | base64 -d > /tmp/kubeconfig && export KUBECONFIG=/tmp/kubeconfig
    - cp "$K8S_SECRETS_ENV" ${K8S_DIR}/secrets.env
${kubeRollout(model, "$CI_COMMIT_SHORT_SHA").map((l) => `    - ${l}`).join("\n")}` : "";

  const content = `# Generated by ConfigCraft.
# CI/CD variables: ${[pushes && "REGISTRY_USERNAME, REGISTRY_TOKEN (masked)", deploys && "DEPLOY_HOST, DEPLOY_USER, DEPLOY_SSH_KEY", toCluster && "KUBE_CONFIG (base64), K8S_SECRETS_ENV (file)"].filter(Boolean).join("; ") || "none required"}
stages: [test, build, deploy]

workflow:
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
    - if: $CI_COMMIT_BRANCH

${[...tests, images, vm, k8s].filter(Boolean).join("\n\n") || "noop:\n  stage: test\n  script:\n    - echo \"Add an App service to the board\""}
`;
  return { path: ".gitlab-ci.yml", language: "yaml", content };
}
