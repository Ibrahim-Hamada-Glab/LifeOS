import { z } from "zod";
import { DEFAULT_LIST_LIMIT, MAX_ICON, MAX_LIST_LIMIT, MAX_TAG, MAX_TITLE } from "@/lib/limits";

export const titleSchema = z.string().trim().min(1).max(MAX_TITLE);
export const tagNameSchema = z.string().trim().min(1).max(MAX_TAG);
export const tagsSchema = z.array(tagNameSchema).transform((names) => [...new Set(names)]);
export const dateSchema = z.iso.date();
export const colorSchema = z.string().regex(/^#[0-9a-f]{6}$/i, "Use a hex color such as #6366F1");
export const iconSchema = z.string().max(MAX_ICON).nullable();
export const idSchema = z.string().min(1);

export const pagingSchema = z.object({
  limit: z.coerce.number().int().min(1).max(MAX_LIST_LIMIT).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});
export type Paging = z.infer<typeof pagingSchema>;

/** Fills in the default page of a list. */
export const pageOf = ({ limit = DEFAULT_LIST_LIMIT, offset = 0 }: Paging) => ({ limit, offset });

/** Every field optional, but at least one required. */
export function patchOf<T extends z.ZodRawShape>(schema: z.ZodObject<T>) {
  return schema.partial().refine((patch) => Object.keys(patch).length > 0, "Send at least one field to update");
}
