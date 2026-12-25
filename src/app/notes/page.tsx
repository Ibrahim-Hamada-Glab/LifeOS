import type { Metadata } from "next";
import { NotesWorkspace, type FullNote } from "@/components/notes/notes-workspace";
import { NotFoundError } from "@/services/errors";
import { getPage, listPages } from "@/services/pages";
import { listProjects } from "@/services/projects";
import { listTags } from "@/services/tags";

export const metadata: Metadata = { title: "Notes" };

type NotesPageProps = {
  searchParams: Promise<{ id?: string; tag?: string }>;
};

export default async function NotesPage({ searchParams }: NotesPageProps) {
  const params = await searchParams;
  const [pages, allProjects, tags] = await Promise.all([listPages(), listProjects(), listTags()]);
  const projects = allProjects.map(({ id, title, color }) => ({ id, title, color }));
  const activeTag = params.tag?.trim() || null;

  const candidateId = params.id ?? (activeTag ? pages.find((p) => p.tags.includes(activeTag))?.id : pages[0]?.id);
  let initialSelected: FullNote | null = null;
  if (candidateId) {
    try {
      initialSelected = await getPage(candidateId);
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error;
      if (pages[0]) {
        initialSelected = await getPage(pages[0].id);
      }
    }
  }

  return (
    <NotesWorkspace
      initialPages={pages}
      initialSelected={initialSelected}
      initialProjects={projects}
      initialTags={tags}
      initialTagFilter={activeTag}
    />
  );
}
