/** The tick, drawn as one stroke when `done` turns true. It takes the color of the text around it. */
export function Tick({ done, className = "size-4" }: { done: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 100 100" className={className} aria-hidden="true">
      <path
        className="tick"
        data-done={done || undefined}
        fill="none"
        stroke="currentColor"
        strokeWidth="22"
        d="M10 50V58A20 20 0 0 0 30 78H34L92 20"
      />
    </svg>
  );
}

/** A task's checkbox. The button around it carries the label and `aria-pressed`. */
export function TaskCheck({ done, className = "size-5" }: { done: boolean; className?: string }) {
  return (
    <span
      className={`grid place-items-center rounded-md border-2 border-current ${done ? "text-fg" : ""} ${className}`}
      aria-hidden="true"
    >
      <Tick done={done} className="size-3/4" />
    </span>
  );
}
