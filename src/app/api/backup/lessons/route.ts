import { handle, readBody } from "@/lib/api";
import { lessonBackupBatchSchema, restoreBackupLessons, validateBackupLessons } from "../backup";

export const dynamic = "force-dynamic";

export const POST = handle(async (request) => {
  const { lessons } = await readBody(request, lessonBackupBatchSchema);
  if (new URL(request.url).searchParams.get("dryRun") === "1") {
    await validateBackupLessons(lessons);
  } else {
    await restoreBackupLessons(lessons);
  }
  return { ok: true };
});
