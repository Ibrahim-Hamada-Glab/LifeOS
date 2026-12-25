import type { Metadata } from "next";
import { NotesWorkspace, type FullNote } from "@/components/notes/notes-workspace";
import { getServerT } from "@/i18n/server";
import { NotFoundError } from "@/services/errors";
import { getDefaultPage, getPage, listPages } from "@/services/pages";
import { listProjects } from "@/services/projects";
import { listTags } from "@/services/tags";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT("shell");
  return { title: t("nav.notes") };
}

type NotesPageProps = {
  searchParams: Promise<{ id?: string; tag?: string }>;
};

type ExplicitPageResult = { page: FullNote | null; missing: boolean } | null;

export default async function NotesPage({ searchParams }: NotesPageProps) {
  const params = await searchParams;
  const activeTag = params.tag?.trim() || null;
  const explicitId = params.id;

  // Start the selected page lookup together with the list queries instead of waiting for pages first.
  const explicitPagePromise: Promise<ExplicitPageResult> = explicitId
    ? getPage(explicitId).then(
        (page): ExplicitPageResult => ({ page, missing: false }),
        (error) => {
          if (error instanceof NotFoundError) return { page: null, missing: true };
          throw error;
        },
      )
    : Promise.resolve(null);
  const defaultPagePromise = explicitId === undefined ? getDefaultPage(activeTag) : Promise.resolve(null);

  const [pages, allProjects, tags, explicitResult, defaultPage] = await Promise.all([
    listPages(),
    listProjects(),
    listTags(),
    explicitPagePromise,
    defaultPagePromise,
  ]);
  const projects = allProjects.map(({ id, title, color }) => ({ id, title, color }));

  let initialSelected: FullNote | null = defaultPage;
  if (explicitId !== undefined) {
    if (explicitId === "") {
      initialSelected = null;
    } else if (explicitResult?.page) {
      initialSelected = explicitResult.page;
    } else if (explicitResult?.missing && pages[0]) {
      initialSelected = await getPage(pages[0].id);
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
