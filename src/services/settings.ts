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
export function parseSettings(rows: { key: string; value: string }[]): AppSettings {
  const saved = rows.filter((row) => KEYS.includes(row.key)).map((row) => [row.key, JSON.parse(row.value)]);
  return settingsSchema.parse({ ...DEFAULTS, ...Object.fromEntries(saved) });
}

export async function getSettings(): Promise<AppSettings> {
  const db = await getDb();
  return parseSettings(await db.select().from(settings).where(inArray(settings.key, KEYS)).all());
}

export async function updateSettings(patch: z.infer<typeof updateSettingsSchema>): Promise<AppSettings> {
  const rows = Object.entries(patch).map(([key, value]) => ({ key, value: JSON.stringify(value) }));
  const db = await getDb();
  await db
    .insert(settings)
    .values(rows)
    .onConflictDoUpdate({ target: settings.key, set: { value: sql`excluded.value` } })
    .run();
  return getSettings();
}
