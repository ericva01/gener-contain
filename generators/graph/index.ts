import { generateDockerfile, generateDockerIgnore } from "@/generators/docker/dockerfile";
import type { GeneratedFile } from "@/types/generator";
import type { InfraGraph } from "@/types/graph";
import { generateGraphCompose, generateGraphEnv, generateGraphNginx } from "./compose";
import { generateAnsible } from "./infra";
import { generateTerraform } from "./terraform";
import { buildModel } from "./model";
import { generateKubernetes } from "./kubernetes";
import { generateGitLabCi, generateGraphActions, generateJenkinsfile } from "./pipelines";

export { buildModel } from "./model";
export { publicPorts } from "./infra";

/** Turn the board into a deterministic, sorted list of files. */
export function generateGraphFiles(graph: InfraGraph): GeneratedFile[] {
  const model = buildModel(graph);
  const files: GeneratedFile[] = [];
  const at = (dir: string, path: string) => (dir === "." ? path : `${dir}/${path}`);

  for (const app of model.apps) {
    files.push({ ...generateDockerfile(app.config), path: at(app.dir, "Dockerfile") });
    files.push({ ...generateDockerIgnore(), path: at(app.dir, ".dockerignore") });
  }
  const hasRuntime = model.apps.length || model.stores.length || model.proxies.length;
  if (hasRuntime) {
    files.push(generateGraphCompose(model), generateGraphEnv(model));
    files.push(...generateGraphNginx(model));
  }
  if (model.actions) files.push(generateGraphActions(model));
  if (model.jenkins) files.push(generateJenkinsfile(model));
  if (model.gitlab) files.push(generateGitLabCi(model));
  if (model.cluster) files.push(...generateKubernetes(model));
  if (model.terraform) files.push(...generateTerraform(model));
  if (model.ansible) files.push(...generateAnsible(model));
  return files.sort((a, b) => a.path.localeCompare(b.path));
}
