import type { Metadata } from "next";
import GeneratorWorkspace from "@/components/generator/generator-workspace";

export const metadata: Metadata = {
  title: "Generator | ConfigCraft",
  description: "Drag, drop and connect your stack to generate Docker, Compose, GitHub Actions, Jenkins, Terraform and Ansible files in your browser.",
};

export default function GeneratorPage() {
  return <main className="generator-page"><section className="generator-page-hero"><p className="eyebrow">ConfigCraft workspace</p><h1>Draw the stack.<br/><em>Ship every file.</em></h1><p>Drop services onto the board, wire them together, and watch Dockerfiles, Compose, GitHub Actions, Jenkins, Terraform and Ansible appear—all generated privately in your browser.</p></section><GeneratorWorkspace /></main>;
}
