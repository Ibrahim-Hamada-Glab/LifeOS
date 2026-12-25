export type ShortcutAction = "palette" | "sidebar" | "note" | "task" | "help";

export const SHORTCUTS: { action: ShortcutAction; keys: string[]; label: string }[] = [
  { action: "palette", keys: ["Ctrl/Cmd", "K"], label: "Open the command palette" },
  { action: "sidebar", keys: ["Ctrl/Cmd", "\\"], label: "Show or hide the sidebar" },
  { action: "note", keys: ["Alt", "N"], label: "New note" },
  { action: "task", keys: ["Alt", "T"], label: "Quick task" },
  { action: "help", keys: ["?"], label: "Show keyboard shortcuts" },
];

const LATIN_LETTER = /^[a-z]$/i;

/** Matches the typed letter, or the physical key on non-Latin layouts such as Arabic. */
function isLetter(event: KeyboardEvent, letter: string): boolean {
  return LATIN_LETTER.test(event.key)
    ? event.key.toLowerCase() === letter
    : event.code === `Key${letter.toUpperCase()}`;
}

function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || target.matches("input, textarea, select"));
}

export function matchShortcut(event: KeyboardEvent): ShortcutAction | null {
  const command = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey;
  if (command && isLetter(event, "k")) return "palette";
  if (command && (event.key === "\\" || event.code === "Backslash")) return "sidebar";

  // AltGr reports Ctrl + Alt on Windows, so plain Alt must exclude Ctrl.
  const alt = event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
  if (alt && isLetter(event, "n")) return "note";
  if (alt && isLetter(event, "t")) return "task";

  if ((event.key === "?" || event.key === "؟") && !isTyping(event.target)) return "help";
  return null;
}
