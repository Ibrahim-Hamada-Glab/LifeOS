import { and, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { settings } from "@/db/schema";
import { DEFAULT_LANGUAGE, LANGUAGES } from "@/i18n/languages";
import { getScope } from "./scope";
import { patchOf } from "./validation";

const settingsSchema = z.strictObject({
  theme: z.enum(["dark", "light"]),
  language: z.enum(LANGUAGES),
  /** No longer used since the tabs replaced the sidebar. Kept so that older backups still restore. */
  sidebarCollapsed: z.boolean(),
});
export const updateSettingsSchema = patchOf(settingsSchema);
export type AppSettings = z.infer<typeof settingsSchema>;

export const DEFAULT_SETTINGS: AppSettings = { theme: "dark", language: DEFAULT_LANGUAGE, sidebarCollapsed: false };
const KEYS = Object.keys(DEFAULT_SETTINGS);

/** Values are stored as JSON; only the known app settings are returned. */
export function parseSettings(rows: { key: string; value: string }[]): AppSettings {
  const saved = rows.filter((row) => KEYS.includes(row.key)).map((row) => [row.key, JSON.parse(row.value)]);
  return settingsSchema.parse({ ...DEFAULT_SETTINGS, ...Object.fromEntries(saved) });
}

export async function getSettings(): Promise<AppSettings> {
  const { db, own } = await getScope();
  return parseSettings(await db.select().from(settings).where(and(own(settings), inArray(settings.key, KEYS))).all());
}

export async function updateSettings(patch: z.infer<typeof updateSettingsSchema>): Promise<AppSettings> {
  const { db, tenantId } = await getScope();
  const rows = Object.entries(patch).map(([key, value]) => ({ tenantId, key, value: JSON.stringify(value) }));
  await db
    .insert(settings)
    .values(rows)
    .onConflictDoUpdate({ target: [settings.tenantId, settings.key], set: { value: sql`excluded.value` } })
    .run();
  return getSettings();
}
