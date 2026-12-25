import { z } from "zod";

const MAX_TITLE = 300;
const MAX_TAG = 50;

export const titleSchema = z.string().trim().min(1).max(MAX_TITLE);
export const tagNameSchema = z.string().trim().min(1).max(MAX_TAG);
export const tagsSchema = z.array(tagNameSchema).transform((names) => [...new Set(names)]);
export const dateSchema = z.iso.date();
export const colorSchema = z.string().regex(/^#[0-9a-f]{6}$/i, "Use a hex color such as #6366F1");
export const iconSchema = z.string().max(32).nullable();
export const idSchema = z.string().min(1);

export const dateRangeSchema = z.object({ from: dateSchema.optional(), to: dateSchema.optional() });
export type DateRange = z.infer<typeof dateRangeSchema>;

/** Every field optional, but at least one required. */
export function patchOf<T extends z.ZodRawShape>(schema: z.ZodObject<T>) {
  return schema.partial().refine((patch) => Object.keys(patch).length > 0, "Send at least one field to update");
}
