import { afterEach, describe, expect, it, vi } from "vitest";
import { apiFetch, fetchAll } from "@/lib/client-api";
import { isLocalHost } from "@/lib/host";
import { MAX_LIST_LIMIT } from "@/lib/limits";
import {
  consumeRouterCacheStale,
  markRouterCacheStale,
  onImmediateRouterRefresh,
  resetRouterCacheStateForTests,
  setActivePathname,
} from "@/lib/router-cache";
import { createSaveQueue, revertPatch } from "@/lib/settings-patch";

afterEach(() => {
  vi.unstubAllGlobals();
  resetRouterCacheStateForTests();
});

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

  it("marks the router cache stale after a successful mutation, but not after reads, auth or failures", async () => {
    setActivePathname("/notes");
    vi.stubGlobal("fetch", async () => Response.json({ ok: true }));
    await apiFetch("/api/pages/1", { method: "PATCH", body: { title: "Updated" } });
    expect(consumeRouterCacheStale()).toBe(true);

    await apiFetch("/api/pages");
    expect(consumeRouterCacheStale()).toBe(false);
    await apiFetch("/api/auth/logout", { method: "POST" });
    expect(consumeRouterCacheStale()).toBe(false);

    vi.stubGlobal("fetch", async () => Response.json({ error: "Nope" }, { status: 500 }));
    await expect(apiFetch("/api/pages", { method: "POST", body: {} })).rejects.toThrow("Nope");
    expect(consumeRouterCacheStale()).toBe(false);
  });

  it("refreshes immediately when a forced mutation finishes", async () => {
    setActivePathname("/notes");
    const refresh = vi.fn();
    const unsubscribe = onImmediateRouterRefresh(refresh);
    vi.stubGlobal("fetch", async () => Response.json({ ok: true }));
    await apiFetch("/api/pages", { method: "POST", body: {}, forceRefresh: true });
    expect(refresh).toHaveBeenCalledOnce();
    expect(consumeRouterCacheStale()).toBe(false);
    unsubscribe();
  });

  it("refreshes immediately when a pending save finishes after navigating away", () => {
    setActivePathname("/tasks");
    const refresh = vi.fn();
    const unsubscribe = onImmediateRouterRefresh(refresh);
    markRouterCacheStale("/notes");
    expect(refresh).toHaveBeenCalledOnce();
    expect(consumeRouterCacheStale()).toBe(false);
    unsubscribe();
  });

  it("defers refresh on the active route until the stale flag is consumed once", () => {
    setActivePathname("/notes");
    const refresh = vi.fn();
    const unsubscribe = onImmediateRouterRefresh(refresh);
    markRouterCacheStale("/notes");
    expect(refresh).not.toHaveBeenCalled();
    expect(consumeRouterCacheStale()).toBe(true);
    expect(consumeRouterCacheStale()).toBe(false);
    unsubscribe();
  });
});

describe("fetchAll", () => {
  it("reads past the largest page and keeps the filter", async () => {
    const rows = Array.from({ length: MAX_LIST_LIMIT + 1 }, (_, index) => ({ id: String(index) }));
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      urls.push(url);
      const query = new URL(url, "http://localhost").searchParams;
      const offset = Number(query.get("offset"));
      return Response.json(rows.slice(offset, offset + Number(query.get("limit"))));
    });
    await expect(fetchAll("/api/tasks", { dueFrom: "2026-01-01" })).resolves.toEqual(rows);
    expect(urls).toHaveLength(2);
    expect(urls.every((url) => url.includes("dueFrom=2026-01-01"))).toBe(true);
  });

  it("returns a row that moved to a later page once, with its newest values", async () => {
    const first = Array.from({ length: MAX_LIST_LIMIT }, (_, index) => ({ id: String(index), order: index }));
    const moved = { id: "0", order: 9999 };
    const pages = [first, [moved]];
    vi.stubGlobal("fetch", async () => Response.json(pages.shift()));
    await expect(fetchAll("/api/tasks")).resolves.toEqual([...first.slice(1), moved]);
  });
});
