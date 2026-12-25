import { afterEach, describe, expect, it, vi } from "vitest";
import { apiFetch } from "@/lib/client-api";
import { isLocalHost } from "@/lib/host";
import { createSaveQueue, revertPatch } from "@/lib/settings-patch";

afterEach(() => vi.unstubAllGlobals());

describe("isLocalHost", () => {
  it.each(["localhost:3000", "LOCALHOST", "127.0.0.1:3000", "[::1]:3000"])("accepts %s", (host) => {
    expect(isLocalHost(host)).toBe(true);
  });

  it.each([null, "", "evil.com:3000", "localhost.evil.com", "192.168.1.5:3000", "a b"])("rejects %s", (host) => {
    expect(isLocalHost(host)).toBe(false);
  });
});

describe("revertPatch", () => {
  const before = { theme: "dark", direction: "ltr" };

  it("keeps a different setting changed since", () => {
    const current = { theme: "light", direction: "rtl" };
    expect(revertPatch(current, { theme: "light" }, before)).toEqual({ theme: "dark", direction: "rtl" });
  });

  it("keeps a newer value of the same setting", () => {
    const current = { theme: "sepia", direction: "ltr" };
    expect(revertPatch(current, { theme: "light" }, before)).toEqual(current);
  });
});

describe("createSaveQueue", () => {
  type Theme = { theme: string };

  /** Applies theme changes at once, as the UI does, with each save succeeding or failing in turn. */
  async function run(changes: string[], outcomes: boolean[]) {
    let shown: Theme = { theme: "dark" };
    const sent: string[] = [];
    const save = createSaveQueue(shown, async (patch) => {
      sent.push(patch.theme!);
      if (!outcomes[sent.length - 1]) throw new Error("not saved");
    });
    const saves = changes.map((theme) => {
      shown = { theme };
      return save({ theme }, (undo) => (shown = undo(shown)));
    });
    await Promise.all(saves);
    return { shown: shown.theme, sent };
  }

  it("returns to the saved value when overlapping saves all fail", async () => {
    expect(await run(["light", "dark"], [false, false])).toEqual({ shown: "dark", sent: ["light", "dark"] });
  });

  it("returns to an earlier change that was saved", async () => {
    expect((await run(["light", "dark"], [true, false])).shown).toBe("light");
  });

  it("keeps a later change that was saved", async () => {
    expect((await run(["light", "sepia"], [false, true])).shown).toBe("sepia");
  });
});

describe("apiFetch", () => {
  it("accepts the empty response of a delete", async () => {
    vi.stubGlobal("fetch", async () => new Response(null, { status: 204 }));
    await expect(apiFetch("/api/tasks/1", { method: "DELETE" })).resolves.toBeUndefined();
  });

  it("throws the server's message", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ error: "Task not found" }, { status: 404 }));
    await expect(apiFetch("/api/tasks/1")).rejects.toThrow("Task not found");
  });
});
