import type { Metadata } from "next";
import { NotesWorkspace, type FullNote } from "@/components/notes/notes-workspace";
import { getServerT } from "@/i18n/server";
import { isGuest } from "@/lib/tenant";
import { NotFoundError } from "@/services/errors";
import { listLessons } from "@/services/lessons";
import { getDefaultPage, getPage, listPages } from "@/services/pages";
import { listProjects } from "@/services/projects";
import { listTags } from "@/services/tags";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT("shell");
  return { title: t("nav.notes") };
}

/** Titles for the lesson links in notes. Lessons are closed to guests, so they get none. */
async function getLessonTitles(): Promise<Record<string, string>> {
  if (await isGuest()) return {};
  return Object.fromEntries((await listLessons()).map(({ slug, title }) => [slug, title]));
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

  const [pages, allProjects, tags, explicitResult, defaultPage, lessonTitles] = await Promise.all([
    listPages(),
    listProjects(),
    listTags(),
    explicitPagePromise,
    defaultPagePromise,
    getLessonTitles(),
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
      lessonTitles={lessonTitles}
    />
  );
}
