import { clearStoredFocusSession } from "@/components/focus/focus-context";
import { ApiError, apiFetch } from "@/lib/client-api";

export async function logOut(onError: (message: string) => void, errorMessage: string) {
  try {
    await apiFetch("/api/auth/logout", { method: "POST" });
  } catch (error) {
    // An expired session is already logged out.
    if (!(error instanceof ApiError && error.status === 401)) return onError(errorMessage);
  }
  // Clear client-side session cache and do a full page load, so no data stays in memory.
  clearStoredFocusSession();
  window.location.assign("/login");
}
