import { describe, expect, it } from "vitest";
import { board, filesOf } from "./helpers";

const vmBoard = (provider: string, extra: [number, number][] = []) =>
  board([["user"], ["nginx"], ["app"], ["server", "web-1", { provider }], ["terraform"], ["ansible"]], [[0, 1], [1, 2], [4, 3], [5, 3], ...extra]);

describe("terraform providers", () => {
  it("AWS: instance, elastic IP and a security group with only the needed ports", () => {
    const { get } = filesOf(vmBoard("aws"));
    const main = get("infra/terraform/main.tf");
    expect(main).toContain('resource "aws_instance" "web_1"');
    expect(main).toContain('resource "aws_eip" "web_1"');
    expect(main).toMatch(/description = "SSH"[\s\S]*?cidr_blocks = \[var.ssh_allowed_cidr\]/);
    expect(main).toMatch(/from_port\s+= 80/);
    expect(main).toMatch(/from_port\s+= 443/);
    expect(main).not.toMatch(/from_port\s+= 3000/);
    expect(get("infra/terraform/versions.tf")).toContain('source  = "hashicorp/aws"');
    expect(get("infra/terraform/outputs.tf")).toContain("aws_eip.web_1.public_ip");
  });

  it("DigitalOcean: droplet, ssh key and tag-based firewall", () => {
    const { get } = filesOf(vmBoard("digitalocean"));
    const main = get("infra/terraform/main.tf");
    expect(main).toContain('resource "digitalocean_droplet" "web_1"');
    expect(main).toContain('image      = "ubuntu-24-04-x64"');
    expect(main).toContain('resource "digitalocean_firewall" "web"');
    expect(main).toMatch(/port_range\s+= "443"/);
    expect(main).not.toContain("aws_");
    expect(get("infra/terraform/variables.tf")).toContain('variable "do_token"');
    expect(get("infra/terraform/terraform.tfvars.example")).toContain("do_token");
    expect(get("infra/terraform/outputs.tf")).toContain("digitalocean_droplet.web_1.ipv4_address");
  });

  it("Google Cloud: compute instance, ssh metadata and firewalls", () => {
    const { get } = filesOf(vmBoard("gcp"));
    const main = get("infra/terraform/main.tf");
    expect(main).toContain('resource "google_compute_instance" "web_1"');
    expect(main).toContain('ssh-keys = "ubuntu:${var.ssh_public_key}"');
    expect(main).toContain('resource "google_compute_firewall" "ssh"');
    expect(main).toContain('ports    = ["80", "443"]');
    expect(get("infra/terraform/versions.tf")).toContain('provider "google"');
    expect(get("infra/terraform/variables.tf")).toContain('variable "gcp_project"');
  });

  it("supports mixed providers in one configuration", () => {
    const g = board([["server", "a", { provider: "aws" }], ["server", "b", { provider: "gcp" }], ["terraform"]], [[2, 0], [2, 1]]);
    const versions = filesOf(g).get("infra/terraform/versions.tf");
    expect(versions).toContain("hashicorp/aws");
    expect(versions).toContain("hashicorp/google");
    expect(versions).not.toContain("digitalocean");
  });

  it("installs Docker with cloud-init only when Ansible isn't on the board", () => {
    const without = board([["server"], ["terraform"]], [[1, 0]]);
    expect(filesOf(without).get("infra/terraform/main.tf")).toContain("apt-get install -y docker.io docker-compose-v2");
    expect(filesOf(vmBoard("aws")).get("infra/terraform/main.tf")).not.toContain("apt-get install");
  });

  it("hands Ansible an inventory built from Terraform outputs", () => {
    const { get } = filesOf(vmBoard("digitalocean"));
    expect(get("infra/terraform/outputs.tf")).toContain("web-1 ansible_host=${digitalocean_droplet.web_1.ipv4_address}");
    expect(get("infra/ansible/inventory.ini")).toContain("web-1 ansible_host=");
    expect(get("infra/ansible/site.yml")).toContain("community.docker.docker_compose_v2");
  });
});

describe("gitlab ci", () => {
  it("tests each app with the right toolchain and caches", () => {
    const g = board([["app", "web"], ["app", "api", { framework: "spring-boot", buildTool: "maven" }], ["gitlab"]]);
    const ci = filesOf(g).get(".gitlab-ci.yml");
    expect(ci).toContain("stages: [test, build, deploy]");
    expect(ci).toMatch(/test:web:\n {2}stage: test\n {2}image: node:22-alpine/);
    expect(ci).toMatch(/test:api:\n {2}stage: test\n {2}image: eclipse-temurin:21-jdk/);
    expect(ci).toContain("./mvnw verify -B");
    expect(ci).toContain("cd apps/api");
    expect(ci).not.toContain("images:");
  });

  it("pushes images and deploys to a VM only when connected", () => {
    const g = board([["app"], ["gitlab", "gitlab", { branch: "release" }], ["registry"], ["server"]], [[1, 2], [2, 3]]);
    const ci = filesOf(g).get(".gitlab-ci.yml");
    expect(ci).toContain("images:");
    expect(ci).toContain("docker push your-dockerhub-user/demo-web:$CI_COMMIT_SHORT_SHA");
    expect(ci).toContain("deploy:vm:");
    expect(ci).toContain('if: $CI_COMMIT_BRANCH == "release"');
    expect(ci).toContain("docker compose pull");
  });
});
