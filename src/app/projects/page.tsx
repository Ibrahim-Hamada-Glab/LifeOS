import type { Metadata } from "next";
import { Card, ItemList, PageHeader } from "@/components/section";
import { listProjects } from "@/services/projects";

export const metadata: Metadata = { title: "Projects" };

export default function ProjectsPage() {
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Projects" description="Your saved projects. Project pages arrive in a later phase." />
      <Card>
        <ItemList items={listProjects().map((project) => ({ ...project, detail: project.targetDate }))} empty="No projects yet." />
      </Card>
    </div>
  );
}
