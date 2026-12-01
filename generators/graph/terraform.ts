import type { CloudProvider } from "@/config/node-catalog";
import type { GeneratedFile } from "@/types/generator";
import type { GraphNode } from "@/types/graph";
import type { StackModel } from "./model";
import { publicPorts } from "./infra";

export const tfId = (name: string) => name.replace(/-/g, "_");
export const providerOf = (server: GraphNode): CloudProvider =>
  server.props.provider === "digitalocean" || server.props.provider === "gcp" ? server.props.provider : "aws";

/** Terraform resource that holds each server's public address, used by outputs and tracing. */
export function serverAddress(server: GraphNode): string {
  const id = tfId(server.name);
  switch (providerOf(server)) {
    case "digitalocean": return `digitalocean_droplet.${id}.ipv4_address`;
    case "gcp": return `google_compute_instance.${id}.network_interface[0].access_config[0].nat_ip`;
    default: return `aws_eip.${id}.public_ip`;
  }
}

const portLabel = (p: number) => (p === 22 ? "SSH" : p === 443 ? "HTTPS" : p === 80 ? "HTTP" : `App ${p}`);

function cloudInit(model: StackModel, s: GraphNode) {
  const user = s.props.user || "ubuntu";
  return `#!/bin/bash
    set -euo pipefail
    apt-get update
    apt-get install -y docker.io docker-compose-v2
    usermod -aG docker ${user}
    mkdir -p /opt/${model.project}
    chown ${user}: /opt/${model.project}`;
}

const awsServer = (model: StackModel, s: GraphNode) => {
  const id = tfId(s.name);
  return `resource "aws_instance" "${id}" {
  ami                    = data.aws_ami.ubuntu.id
  instance_type          = var.${id}_instance_type
  key_name               = aws_key_pair.deploy.key_name
  vpc_security_group_ids = [aws_security_group.web.id]

  root_block_device {
    volume_size = 30
    volume_type = "gp3"
    encrypted   = true
  }

  metadata_options {
    http_tokens = "required"
  }
${model.ansible ? "" : `
  user_data = <<-EOF
    ${cloudInit(model, s)}
  EOF
`}
  tags = {
    Name = "${model.project}-${s.name}"
  }
}

resource "aws_eip" "${id}" {
  instance = aws_instance.${id}.id
  domain   = "vpc"
}`;
};

const doServer = (model: StackModel, s: GraphNode) => {
  const id = tfId(s.name);
  return `resource "digitalocean_droplet" "${id}" {
  name       = "${model.project}-${s.name}"
  image      = "ubuntu-24-04-x64"
  size       = var.${id}_instance_type
  region     = "${s.props.region || "nyc3"}"
  ssh_keys   = [digitalocean_ssh_key.deploy.fingerprint]
  monitoring = true
  tags       = ["${model.project}"]
${model.ansible ? "" : `
  user_data = <<-EOF
    ${cloudInit(model, s)}
  EOF
`}}`;
};

const gcpServer = (model: StackModel, s: GraphNode) => {
  const id = tfId(s.name);
  return `resource "google_compute_instance" "${id}" {
  name         = "${model.project}-${s.name}"
  machine_type = var.${id}_instance_type
  zone         = "${s.props.region || "us-central1-a"}"
  tags         = ["${model.project}-web"]

  boot_disk {
    initialize_params {
      image = "ubuntu-os-cloud/ubuntu-2404-lts-amd64"
      size  = 30
    }
  }

  network_interface {
    network = "default"
    access_config {}
  }

  metadata = {
    ssh-keys = "${s.props.user || "ubuntu"}:\${var.ssh_public_key}"
  }
${model.ansible ? "" : `
  metadata_startup_script = <<-EOF
    ${cloudInit(model, s)}
  EOF
`}}`;
};

function sharedResources(model: StackModel, provider: CloudProvider, ports: number[]): string {
  const cidr = (p: number) => (p === 22 ? "var.ssh_allowed_cidr" : "\"0.0.0.0/0\"");
  if (provider === "aws") return `data "aws_ami" "ubuntu" {
  most_recent = true
  owners      = ["099720109477"] # Canonical

  filter {
    name   = "name"
    values = ["ubuntu/images/hvm-ssd-gp3/ubuntu-noble-24.04-amd64-server-*"]
  }
}

resource "aws_key_pair" "deploy" {
  key_name   = "${model.project}-deploy"
  public_key = var.ssh_public_key
}

resource "aws_security_group" "web" {
  name        = "${model.project}-web"
  description = "Ingress for ${model.project}"

${ports.map((p) => `  ingress {
    description = "${portLabel(p)}"
    from_port   = ${p}
    to_port     = ${p}
    protocol    = "tcp"
    cidr_blocks = [${cidr(p)}]
  }`).join("\n\n")}

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}`;
  if (provider === "digitalocean") return `resource "digitalocean_ssh_key" "deploy" {
  name       = "${model.project}-deploy"
  public_key = var.ssh_public_key
}

resource "digitalocean_firewall" "web" {
  name = "${model.project}-web"
  tags = ["${model.project}"]

${ports.map((p) => `  inbound_rule {
    protocol         = "tcp"
    port_range       = "${p}"
    source_addresses = [${p === 22 ? "var.ssh_allowed_cidr" : "\"0.0.0.0/0\", \"::/0\""}]
  }`).join("\n\n")}

  outbound_rule {
    protocol              = "tcp"
    port_range            = "1-65535"
    destination_addresses = ["0.0.0.0/0", "::/0"]
  }

  outbound_rule {
    protocol              = "udp"
    port_range            = "53"
    destination_addresses = ["0.0.0.0/0", "::/0"]
  }
}`;
  const web = ports.filter((p) => p !== 22);
  return `resource "google_compute_firewall" "ssh" {
  name          = "${model.project}-ssh"
  network       = "default"
  target_tags   = ["${model.project}-web"]
  source_ranges = [var.ssh_allowed_cidr]

  allow {
    protocol = "tcp"
    ports    = ["22"]
  }
}
${web.length ? `
resource "google_compute_firewall" "web" {
  name          = "${model.project}-web"
  network       = "default"
  target_tags   = ["${model.project}-web"]
  source_ranges = ["0.0.0.0/0"]

  allow {
    protocol = "tcp"
    ports    = [${web.map((p) => `"${p}"`).join(", ")}]
  }
}` : ""}`;
}

export function generateTerraform(model: StackModel): GeneratedFile[] {
  const tf = model.terraform!;
  const servers = model.provisioned.length ? model.provisioned : model.servers;
  const providers = ([...new Set(servers.map(providerOf))] as CloudProvider[]).sort();
  if (!providers.length) providers.push("aws");
  const ports = publicPorts(model);
  const dir = "infra/terraform";
  const awsRegion = servers.find((s) => providerOf(s) === "aws")?.props.region?.trim() || "us-east-1";
  const gcpZone = servers.find((s) => providerOf(s) === "gcp")?.props.region?.trim() || "us-central1-a";

  const required = {
    aws: `    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }`,
    digitalocean: `    digitalocean = {
      source  = "digitalocean/digitalocean"
      version = "~> 2.0"
    }`,
    gcp: `    google = {
      source  = "hashicorp/google"
      version = "~> 6.0"
    }`,
  };
  const providerBlocks = {
    aws: `provider "aws" {
  region = var.aws_region

  default_tags {
    tags = {
      Project   = "${model.project}"
      ManagedBy = "terraform"
    }
  }
}`,
    digitalocean: `provider "digitalocean" {
  token = var.do_token
}`,
    gcp: `provider "google" {
  project = var.gcp_project
  region  = "${gcpZone.replace(/-[a-z]$/, "")}"
}`,
  };

  const versions = `terraform {
  required_version = ">= ${tf.props.version?.trim() || "1.9"}"

  required_providers {
${providers.map((p) => required[p]).join("\n")}
  }

  # Uncomment and configure to keep state remotely.
  # backend "s3" {
  #   bucket = "my-terraform-state"
  #   key    = "${model.project}/terraform.tfstate"
  #   region = "${awsRegion}"
  # }
}

${providers.map((p) => providerBlocks[p]).join("\n\n")}
`;

  const providerVars = {
    aws: `variable "aws_region" {
  description = "AWS region to deploy into."
  type        = string
  default     = "${awsRegion}"
}`,
    digitalocean: `variable "do_token" {
  description = "DigitalOcean API token."
  type        = string
  sensitive   = true
}`,
    gcp: `variable "gcp_project" {
  description = "Google Cloud project ID."
  type        = string
}`,
  };
  const variables = `${providers.map((p) => providerVars[p]).join("\n\n")}

variable "ssh_public_key" {
  description = "Public key installed for the deploy user."
  type        = string
}

variable "ssh_allowed_cidr" {
  description = "CIDR allowed to reach SSH. Lock this to your IP."
  type        = string
  default     = "0.0.0.0/0"
}
${servers.map((s) => `
variable "${tfId(s.name)}_instance_type" {
  description = "Size for ${s.name}."
  type        = string
  default     = "${s.props.instanceType || "t3.small"}"
}
`).join("")}`;

  const builders = { aws: awsServer, digitalocean: doServer, gcp: gcpServer };
  const main = `${providers.map((p) => sharedResources(model, p, ports)).join("\n\n")}

${servers.map((s) => builders[providerOf(s)](model, s)).join("\n\n") || "# Connect Terraform to a Cloud VM on the board to create servers."}
`;

  const outputs = `${servers.map((s) => `output "${tfId(s.name)}_public_ip" {
  description = "Public IP of ${s.name}."
  value       = ${serverAddress(s)}
}
`).join("\n")}${model.ansible ? `
output "ansible_inventory" {
  description = "Paste into infra/ansible/inventory.ini"
  value = <<-EOT
    [app]
${servers.map((s) => `    ${s.name} ansible_host=\${${serverAddress(s)}} ansible_user=${s.props.user || "ubuntu"}`).join("\n")}
  EOT
}
` : ""}`;

  const tfvars = `# Copy to terraform.tfvars
${[
    providers.includes("aws") && `aws_region       = "${awsRegion}"`,
    providers.includes("digitalocean") && `do_token         = "dop_v1_REPLACE_ME"`,
    providers.includes("gcp") && `gcp_project      = "my-gcp-project"`,
  ].filter(Boolean).join("\n")}
ssh_public_key   = "ssh-ed25519 AAAA... you@example.com"
ssh_allowed_cidr = "203.0.113.10/32"
`;

  return [
    { path: `${dir}/versions.tf`, language: "hcl", content: versions },
    { path: `${dir}/variables.tf`, language: "hcl", content: variables },
    { path: `${dir}/main.tf`, language: "hcl", content: main },
    { path: `${dir}/outputs.tf`, language: "hcl", content: outputs || "# Add a Cloud VM to expose outputs.\n" },
    { path: `${dir}/terraform.tfvars.example`, language: "hcl", content: tfvars },
  ];
}
