import { and, eq } from "drizzle-orm";
import { addDays, todayLocal } from "@/lib/date";
import type { Db } from "./client";
import { brokenConstraint } from "./errors";
import { OWNER_TENANT, habits, pages, projects, settings, tasks } from "./schema";

const SEEDED_KEY = "seededAt";

const WELCOME_CONTENT = `# Welcome to LifeOS

LifeOS keeps your notes, tasks, habits, journal and projects in one place.

- Press **Ctrl/Cmd + K** to search or run a command
- Press **Alt + N** for a new note and **Alt + T** for a quick task
- Press **?** to see every shortcut
`;

/** Adds the owner's starter data once. The marker keeps deleted starter items from coming back. */
export async function seedOnce(db: Db) {
  if (await db.select().from(settings).where(and(eq(settings.tenantId, OWNER_TENANT), eq(settings.key, SEEDED_KEY))).get()) return;

  const today = todayLocal();
  const projectId = crypto.randomUUID();
  try {
    await db.batch([
      // First, so that when two processes start together the second one fails here and adds nothing.
      db.insert(settings).values({ key: SEEDED_KEY, value: new Date().toISOString() }),
      db.insert(projects).values({
        id: projectId,
        title: "Set up LifeOS",
        description: "Get your personal workspace ready to use.",
        targetDate: addDays(today, 14),
      }),
      db.insert(pages).values({ title: "Welcome to LifeOS", icon: "👋", content: WELCOME_CONTENT, isFavorite: true }),
      db.insert(tasks).values([
        { title: "Explore LifeOS", priority: "high", dueDate: today, projectId, order: 0 },
        { title: "Write your first note", dueDate: addDays(today, 1), projectId, order: 1 },
        { title: "Plan your week", priority: "low", dueDate: addDays(today, 3), order: 2 },
      ]),
      db.insert(habits).values([
        { title: "Drink water", icon: "💧", color: "#0EA5E9" },
        { title: "Read for 20 minutes", icon: "📖" },
      ]),
    ]);
  } catch (error) {
    if (brokenConstraint(error) !== "unique") throw error;
  }
}
