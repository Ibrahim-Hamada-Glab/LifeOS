import { z } from "zod";
import { LESSON_SLUG_RE } from "@/lib/lesson";
import { DEFAULT_LIST_LIMIT, MAX_ICON, MAX_LESSON_SLUG, MAX_LIST_LIMIT, MAX_TAG, MAX_TITLE } from "@/lib/limits";

export const titleSchema = z.string().trim().min(1).max(MAX_TITLE);
export const tagNameSchema = z.string().trim().min(1).max(MAX_TAG);
export const tagsSchema = z.array(tagNameSchema).transform((names) => [...new Set(names)]);
export const dateSchema = z.iso.date();
export const colorSchema = z.string().regex(/^#[0-9a-f]{6}$/i, "Use a hex color such as #6366F1");
export const iconSchema = z.string().max(MAX_ICON).nullable();
export const idSchema = z.string().min(1);
export const lessonSlugSchema = z.string().max(MAX_LESSON_SLUG).regex(LESSON_SLUG_RE, "Use lowercase letters, digits and single hyphens, such as how-llms-read-text");

/** Paging for API requests, which get a default limit. */
export const pagingSchema = z.object({
  limit: z.coerce.number().int().min(1).max(MAX_LIST_LIMIT).default(DEFAULT_LIST_LIMIT),
  offset: z.coerce.number().int().min(0).optional(),
});
export type Paging = Partial<z.infer<typeof pagingSchema>>;

/** SQLite reads a negative limit as "no limit". */
const NO_LIMIT = -1;

/** Calls from inside the app get the full list unless they ask for a page, so nothing is hidden. */
export const pageOf = ({ limit = NO_LIMIT, offset = 0 }: Paging) => ({ limit, offset });

/** Every field optional, but at least one required. */
export function patchOf<T extends z.ZodRawShape>(schema: z.ZodObject<T>) {
  return schema.partial().refine((patch) => Object.keys(patch).length > 0, "Send at least one field to update");
}

/** The task fields a sync keeps up to date, as it last saw them. */
export const syncedSnapshotSchema = z.strictObject({
  title: z.string(),
  status: z.enum(["todo", "in_progress", "done"]),
  priority: z.enum(["low", "medium", "high"]),
  dueDate: dateSchema.nullable(),
});
export type SyncedSnapshot = z.infer<typeof syncedSnapshotSchema>;

/** Optional work item details saved alongside a synced link. */
export const externalMetadataSchema = z.strictObject({
  workItemType: z.string().max(128).optional(),
  iterationPath: z.string().max(512).optional(),
  areaPath: z.string().max(512).optional(),
  tags: z.array(z.string().max(128)).max(100).optional(),
  stateColor: colorSchema.optional(),
  stateCategory: z.string().max(64).optional(),
  rev: z.number().int().min(0).optional(),
  finishedAt: z.iso.datetime().optional(),
});
export type ExternalMetadata = z.infer<typeof externalMetadataSchema>;
