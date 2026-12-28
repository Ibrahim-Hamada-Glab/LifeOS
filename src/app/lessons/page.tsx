import type { Metadata } from "next";
import { LessonsList } from "@/components/lessons/lessons-list";
import { getServerT } from "@/i18n/server";
import { withRequestTimeZone } from "@/lib/timezone";
import { listLessons } from "@/services/lessons";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT("shell");
  return { title: t("nav.lessons") };
}

export default async function LessonsPage() {
  return withRequestTimeZone(async () => <LessonsList lessons={await listLessons()} />);
}
