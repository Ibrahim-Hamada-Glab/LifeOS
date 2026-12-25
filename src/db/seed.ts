import { eq } from "drizzle-orm";
import { addDays, todayLocal } from "@/lib/date";
import type { Db } from "./client";
import { habits, pages, projects, settings, tasks } from "./schema";

const SEEDED_KEY = "seededAt";

const WELCOME_CONTENT = `# Welcome to LifeOS

LifeOS keeps your notes, tasks, habits, journal and projects in one place, stored on this computer.

- Press **Ctrl/Cmd + K** to search or run a command
- Press **Alt + N** for a new note and **Alt + T** for a quick task
- Press **?** to see every shortcut
`;

/** Adds starter data once. The marker keeps deleted starter items from coming back. */
export function seedOnce(db: Db) {
  db.transaction(
    (tx) => {
      if (tx.select().from(settings).where(eq(settings.key, SEEDED_KEY)).get()) return;

      const today = todayLocal();
      const project = tx
        .insert(projects)
        .values({
          title: "Set up LifeOS",
          description: "Get your personal workspace ready to use.",
          targetDate: addDays(today, 14),
        })
        .returning()
        .get();

      tx.insert(pages)
        .values({ title: "Welcome to LifeOS", icon: "👋", content: WELCOME_CONTENT, isFavorite: true })
        .run();
      tx.insert(tasks)
        .values([
          { title: "Explore LifeOS", priority: "high", dueDate: today, projectId: project.id, order: 0 },
          { title: "Write your first note", dueDate: addDays(today, 1), projectId: project.id, order: 1 },
          { title: "Plan your week", priority: "low", dueDate: addDays(today, 3), order: 2 },
        ])
        .run();
      tx.insert(habits)
        .values([
          { title: "Drink water", icon: "💧", color: "#0EA5E9" },
          { title: "Read for 20 minutes", icon: "📖" },
        ])
        .run();
      tx.insert(settings).values({ key: SEEDED_KEY, value: new Date().toISOString() }).run();
    },
    { behavior: "immediate" },
  );
}
