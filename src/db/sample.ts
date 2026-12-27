import type { BatchItem } from "drizzle-orm/batch";
import { addDays, todayLocal } from "@/lib/date";
import type { Db } from "./client";
import { habitLogs, habits, journalEntries, pages, projects, tags, tasks } from "./schema";

const WELCOME = `# Welcome, guest

This is a private copy of LifeOS with sample data. Change anything you like.

- Press **Ctrl/Cmd + K** to search or run a command
- Press **Alt + N** for a new note and **Alt + T** for a quick task

Everything here is removed after you close the tab.
`;

const PACKING = `# Packing list

- Passport and tickets
- Camera and charger
- Walking shoes
`;

/** Example items for a new guest. None of it comes from the owner's data. */
export function sampleContent(db: Db, tenantId: string): BatchItem<"sqlite">[] {
  const today = todayLocal();
  const trip = crypto.randomUUID();
  const website = crypto.randomUUID();
  const water = crypto.randomUUID();
  const reading = crypto.randomUUID();
  const log = (habitId: string, daysAgo: number) => ({ tenantId, habitId, date: addDays(today, -daysAgo) });

  return [
    db.insert(projects).values([
      {
        id: trip,
        tenantId,
        title: "Weekend in Lisbon",
        description: "Plan a short trip with friends.",
        color: "#0EA5E9",
        targetDate: addDays(today, 21),
      },
      { id: website, tenantId, title: "Portfolio website", description: "Design and publish a personal site." },
    ]),
    db.insert(tags).values([
      { tenantId, name: "travel", color: "#0EA5E9" },
      { tenantId, name: "design" },
    ]),
    db.insert(pages).values([
      { tenantId, title: "Welcome to LifeOS", icon: "👋", content: WELCOME, isFavorite: true },
      { tenantId, title: "Packing list", icon: "🧳", content: PACKING, projectId: trip, tags: ["travel"] },
    ]),
    db.insert(tasks).values([
      { tenantId, title: "Book the flights", priority: "high", dueDate: today, projectId: trip, tags: ["travel"], order: 0 },
      { tenantId, title: "Choose a hotel", status: "in_progress", dueDate: addDays(today, 2), projectId: trip, order: 1 },
      { tenantId, title: "Sketch the home page", dueDate: addDays(today, 4), projectId: website, tags: ["design"], order: 2 },
      { tenantId, title: "Pick a domain name", status: "done", completedAt: new Date().toISOString(), priority: "low", projectId: website, order: 3 },
    ]),
    db.insert(habits).values([
      { id: water, tenantId, title: "Drink water", icon: "💧", color: "#0EA5E9" },
      { id: reading, tenantId, title: "Read for 20 minutes", icon: "📖" },
    ]),
    db.insert(habitLogs).values([log(water, 1), log(water, 2), log(water, 3), log(reading, 1), log(reading, 3)]),
    db.insert(journalEntries).values({
      tenantId,
      date: addDays(today, -1),
      content: "Started planning the Lisbon trip. The old town looks great.",
    }),
  ];
}
