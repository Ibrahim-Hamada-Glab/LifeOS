import type { Metadata } from "next";
import { cache } from "react";
import { LessonMissing, LessonView } from "@/components/lessons/lesson-view";
import { getServerT } from "@/i18n/server";
import { findLessonSummary } from "@/services/lessons";

type LessonPageProps = { params: Promise<{ slug: string }> };

/** Read once per request, for the title and the page. The HTML is left to the iframe. */
const findLesson = cache(findLessonSummary);

export async function generateMetadata({ params }: LessonPageProps): Promise<Metadata> {
  const [lesson, t] = await Promise.all([findLesson((await params).slug), getServerT("shell")]);
  return { title: lesson?.title ?? t("nav.lessons") };
}

export default async function LessonPage({ params }: LessonPageProps) {
  const lesson = await findLesson((await params).slug);
  return lesson ? <LessonView lesson={lesson} /> : <LessonMissing />;
}
