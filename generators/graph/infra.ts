import type { GeneratedFile } from "@/types/generator";
import { hostPort, type StackModel } from "./model";

/** Ports the outside world needs on the VM: SSH plus whatever is published. */
export function publicPorts(model: StackModel): number[] {
  const ports = new Set<number>([22]);
  for (const { node } of model.proxies) { ports.add(hostPort(node, 80)); ports.add(443); }
  for (const app of model.apps) if (app.published) ports.add(app.port);
  return [...ports].sort((a, b) => a - b);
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
