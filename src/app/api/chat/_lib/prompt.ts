import { todayLocal } from "@/lib/date";
import { NotFoundError } from "@/services/errors";
import { getPage, listPages } from "@/services/pages";
import { getProject } from "@/services/projects";
import { listTasks } from "@/services/tasks";
import type { ChatContext } from "./types";

const MAX_NOTE_CONTEXT_CHARS = 12_000;

export function buildSystemPrompt(context?: ChatContext | null): string {
  const now = new Date();
  const today = todayLocal();
  const weekday = now.toLocaleDateString("en-US", { weekday: "long" });

  const sections: string[] = [
    `You are the built-in AI assistant for LifeOS, a local personal workspace for notes, tasks, habits, daily journal entries, and projects.`,
    `Today is ${weekday}, ${today} (local time). Always use YYYY-MM-DD format when passing dates to tools.`,
    [
      "Guidelines:",
      "- Reply in the same language the user uses (for example Arabic or English). Keep responses clear, concise, and helpful.",
      "- Use your workspace tools to read real data before answering questions about the user's tasks, notes, projects, habits, or journal.",
      "- When the user asks to create, update, complete, or log items, call the appropriate write tool(s) directly rather than only describing what to do.",
      "- When calling update_task, complete_task, update_note, or log_habit, look up the exact item ID with a read tool first if you do not already have it.",
      "- Never fabricate note contents, task IDs, or completion states. If nothing matches, tell the user clearly.",
    ].join("\n"),
  ];

  if (context?.noteId) {
    try {
      const note = getPage(context.noteId);
      const truncated =
        note.content.length > MAX_NOTE_CONTEXT_CHARS
          ? `${note.content.slice(0, MAX_NOTE_CONTEXT_CHARS)}\n\n[Content truncated — use get_note("${note.id}") if you need full details]`
          : note.content;
      sections.push(
        [
          "## Active Note Context",
          `The user currently has this note open/selected in LifeOS. References like "this note" refer to it:`,
          `- Note ID: ${note.id}`,
          `- Title: ${note.title}`,
          note.projectId ? `- Linked Project ID: ${note.projectId}` : null,
          note.tags.length > 0 ? `- Tags: ${note.tags.join(", ")}` : null,
          "- Content:",
          truncated || "(Empty note)",
        ]
          .filter(Boolean)
          .join("\n"),
      );
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error;
    }
  }

  if (context?.projectId) {
    try {
      const project = getProject(context.projectId);
      const projectTasks = listTasks({ projectId: project.id });
      const projectNotes = listPages().filter((p) => p.projectId === project.id);

      const taskLines =
        projectTasks.length > 0
          ? projectTasks
              .slice(0, 25)
              .map((t) => `  - [${t.status}] (${t.priority}${t.dueDate ? `, due ${t.dueDate}` : ""}) ${t.title} (id: ${t.id})`)
              .join("\n")
          : "  (No tasks linked to this project yet)";
      const noteLines =
        projectNotes.length > 0
          ? projectNotes
              .slice(0, 15)
              .map((n) => `  - ${n.title} (id: ${n.id})`)
              .join("\n")
          : "  (No notes linked to this project yet)";

      sections.push(
        [
          "## Active Project Context",
          `The user currently has this project open/selected in LifeOS. References like "this project" refer to it:`,
          `- Project ID: ${project.id}`,
          `- Title: ${project.title}`,
          `- Status: ${project.status}`,
          project.targetDate ? `- Target Date: ${project.targetDate}` : null,
          project.description ? `- Description: ${project.description}` : null,
          `- Linked Tasks (${projectTasks.length}):\n${taskLines}`,
          `- Linked Notes (${projectNotes.length}):\n${noteLines}`,
        ]
          .filter(Boolean)
          .join("\n"),
      );
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error;
    }
  }

  return sections.join("\n\n");
}
