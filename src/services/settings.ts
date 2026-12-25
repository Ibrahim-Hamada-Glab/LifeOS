import { inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db/client";
import { settings } from "@/db/schema";
import { patchOf } from "./validation";

const settingsSchema = z.strictObject({
  theme: z.enum(["dark", "light"]),
  direction: z.enum(["ltr", "rtl"]),
  sidebarCollapsed: z.boolean(),
});
export const updateSettingsSchema = patchOf(settingsSchema);
export type AppSettings = z.infer<typeof settingsSchema>;

const DEFAULTS: AppSettings = { theme: "dark", direction: "ltr", sidebarCollapsed: false };
const KEYS = Object.keys(DEFAULTS);

/** Values are stored as JSON; only the known app settings are returned. */
export function getSettings(): AppSettings {
  const rows = getDb().select().from(settings).where(inArray(settings.key, KEYS)).all();
  const saved = Object.fromEntries(rows.map((row) => [row.key, JSON.parse(row.value)]));
  return settingsSchema.parse({ ...DEFAULTS, ...saved });
}

export function updateSettings(patch: z.infer<typeof updateSettingsSchema>): AppSettings {
  const rows = Object.entries(patch).map(([key, value]) => ({ key, value: JSON.stringify(value) }));
  getDb()
    .insert(settings)
    .values(rows)
    .onConflictDoUpdate({ target: settings.key, set: { value: sql`excluded.value` } })
    .run();
  return getSettings();
}
