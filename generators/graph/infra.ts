import type { GeneratedFile } from "@/types/generator";
import type { GraphNode } from "@/types/graph";
import { hostPort, type StackModel } from "./model";

const tfId = (name: string) => name.replace(/-/g, "_");

/** Ports the outside world needs on the VM: SSH plus whatever is published. */
export function publicPorts(model: StackModel): number[] {
  const ports = new Set<number>([22]);
  for (const { node } of model.proxies) { ports.add(hostPort(node, 80)); ports.add(443); }
  for (const app of model.apps) if (app.published) ports.add(app.port);
  return [...ports].sort((a, b) => a - b);
}

export function generateTerraform(model: StackModel): GeneratedFile[] {
  const tf = model.terraform!;
  const servers = model.provisioned.length ? model.provisioned : model.servers;
  const region = servers[0]?.props.region?.trim() || "us-east-1";
  const ports = publicPorts(model);
  const dir = "infra/terraform";

  const versions = `terraform {
  required_version = ">= ${tf.props.version?.trim() || "1.9"}"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }

  # Uncomment to keep state in S3.
  # backend "s3" {
  #   bucket = "my-terraform-state"
  #   key    = "${model.project}/terraform.tfstate"
  #   region = "${region}"
  # }
}

provider "aws" {
  region = var.region

  default_tags {
    tags = {
      Project   = "${model.project}"
      ManagedBy = "terraform"
    }
  }
}
`;

  const variables = `variable "region" {
  description = "AWS region to deploy into."
  type        = string
  default     = "${region}"
}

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
  description = "Instance size for ${s.name}."
  type        = string
  default     = "${s.props.instanceType || "t3.small"}"
}
`).join("")}`;

  const ingress = ports.map((p) => `  ingress {
    description = "${p === 22 ? "SSH" : p === 443 ? "HTTPS" : p === 80 ? "HTTP" : `App ${p}`}"
    from_port   = ${p}
    to_port     = ${p}
    protocol    = "tcp"
    cidr_blocks = [${p === 22 ? "var.ssh_allowed_cidr" : "\"0.0.0.0/0\""}]
  }`).join("\n\n");

  const instance = (s: GraphNode) => `resource "aws_instance" "${tfId(s.name)}" {
  ami                    = data.aws_ami.ubuntu.id
  instance_type          = var.${tfId(s.name)}_instance_type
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
    #!/bin/bash
    set -euo pipefail
    apt-get update
    apt-get install -y docker.io docker-compose-v2
    usermod -aG docker ${s.props.user || "ubuntu"}
    mkdir -p /opt/${model.project}
    chown ${s.props.user || "ubuntu"}: /opt/${model.project}
  EOF
`}
  tags = {
    Name = "${model.project}-${s.name}"
  }
}

resource "aws_eip" "${tfId(s.name)}" {
  instance = aws_instance.${tfId(s.name)}.id
  domain   = "vpc"
}`;

  const main = `data "aws_ami" "ubuntu" {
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

${ingress}

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

${servers.map(instance).join("\n\n") || "# Connect Terraform to a Cloud VM on the board to create instances."}
`;

  const outputs = `${servers.map((s) => `output "${tfId(s.name)}_public_ip" {
  description = "Public IP of ${s.name}."
  value       = aws_eip.${tfId(s.name)}.public_ip
}
`).join("\n")}${model.ansible ? `
output "ansible_inventory" {
  description = "Paste into infra/ansible/inventory.ini"
  value = <<-EOT
    [app]
${servers.map((s) => `    ${s.name} ansible_host=\${aws_eip.${tfId(s.name)}.public_ip} ansible_user=${s.props.user || "ubuntu"}`).join("\n")}
  EOT
}
` : ""}`;

  const tfvars = `# Copy to terraform.tfvars
region           = "${region}"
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

export function generateAnsible(model: StackModel): GeneratedFile[] {
  const servers = model.configured.length ? model.configured : model.servers;
  const dir = "infra/ansible";
  const appDir = `/opt/${model.project}`;
  const inventory = `# ${model.terraform ? "Fill from `terraform output ansible_inventory`." : "Replace the addresses with your servers."}
[app]
${servers.map((s, i) => `${s.name} ansible_host=203.0.113.${10 + i} ansible_user=${s.props.user || "ubuntu"}`).join("\n") || "# Connect Ansible to a Cloud VM on the board."}

[app:vars]
ansible_python_interpreter=/usr/bin/python3
`;

  const cfg = `[defaults]
inventory = inventory.ini
host_key_checking = True
retry_files_enabled = False
interpreter_python = auto_silent

[ssh_connection]
pipelining = True
`;

  const requirements = `collections:
  - name: community.docker
    version: ">=4.0.0"
`;

  const playbook = `# Usage: ansible-galaxy collection install -r requirements.yml && ansible-playbook site.yml
- name: Prepare Docker hosts for ${model.project}
  hosts: app
  become: true
  vars:
    app_dir: ${appDir}
    deploy_user: "{{ ansible_user }}"
  tasks:
    - name: Install Docker Engine and the Compose plugin
      ansible.builtin.apt:
        name: [docker.io, docker-compose-v2, python3-docker]
        state: present
        update_cache: true
        cache_valid_time: 3600

    - name: Enable Docker
      ansible.builtin.systemd_service:
        name: docker
        enabled: true
        state: started

    - name: Let the deploy user run Docker
      ansible.builtin.user:
        name: "{{ deploy_user }}"
        groups: docker
        append: true

    - name: Enable unattended security upgrades
      ansible.builtin.apt:
        name: unattended-upgrades
        state: present

    - name: Create the application directory
      ansible.builtin.file:
        path: "{{ app_dir }}"
        state: directory
        owner: "{{ deploy_user }}"
        mode: "0755"

- name: Deploy the ${model.project} stack
  hosts: app
  become: true
  vars:
    app_dir: ${appDir}
    project_root: "{{ playbook_dir }}/../.."
  tasks:
    - name: Copy Compose file
      ansible.builtin.copy:
        src: "{{ project_root }}/docker-compose.yml"
        dest: "{{ app_dir }}/docker-compose.yml"
        mode: "0644"
${model.proxies.length ? `
    - name: Copy Nginx configuration
      ansible.builtin.copy:
        src: "{{ project_root }}/nginx/"
        dest: "{{ app_dir }}/nginx/"
        mode: "0644"
` : ""}
    - name: Copy environment file (create .env from .env.example first)
      ansible.builtin.copy:
        src: "{{ project_root }}/.env"
        dest: "{{ app_dir }}/.env"
        mode: "0600"

    - name: Start the stack
      community.docker.docker_compose_v2:
        project_src: "{{ app_dir }}"
        pull: ${model.registry ? "always" : "missing"}
        build: ${model.registry ? "never" : "always"}
        remove_orphans: true
        state: present
`;

  return [
    { path: `${dir}/ansible.cfg`, language: "ini", content: cfg },
    { path: `${dir}/inventory.ini`, language: "ini", content: inventory },
    { path: `${dir}/requirements.yml`, language: "yaml", content: requirements },
    { path: `${dir}/site.yml`, language: "yaml", content: playbook },
  ];
}
