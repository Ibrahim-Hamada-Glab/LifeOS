import { Lock } from "lucide-react";

/** Shown in place of a feature that only the owner can use. */
export function GuestPlaceholder({ feature }: { feature: string }) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
      <Lock className="size-6 text-muted" aria-hidden="true" />
      <p className="text-sm font-medium">{feature} is not available for guest users</p>
      <p className="text-sm text-muted">You can still use notes, tasks, habits, projects and the calendar.</p>
    </div>
  );
}
