import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_VERSION } from "@/config/version";
import { setLocalRuns } from "@/autopilot/localRuns";
import { checkUpdateAttempt, healStalePage, markUpdateAttempt, reinstallAppFiles } from "@/lib/staleHeal";
import { applyUpdateNow } from "@/pwa";
import { useSaveStore } from "@/store/saveStore";
import { useAppUpdateStore } from "@/store/appUpdateStore";

// A page that could not load a part of itself, because the site moved on and the files of its version are gone, is not mended by a reload: the service worker serves it its old pages again.
// What mends it is to take the app files away and load the new ones, once the site is known to serve a newer version.

const reload = vi.fn();
const originalLocation = window.location;
const NEWER = "999.0.0";
let unregistered: number;
let deleted: string[];
let site: "newer" | "same" | "error" | "down";

beforeEach(() => {
  reload.mockReset();
  unregistered = 0;
  deleted = [];
  site = "newer";
  localStorage.clear();
  sessionStorage.clear();
  Object.defineProperty(window, "location", { configurable: true, value: { ...originalLocation, reload } });
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { getRegistrations: async () => [{ unregister: async () => { unregistered += 1; return true; } }] } });
  vi.stubGlobal("caches", { keys: async () => ["narrarium-precache-1", "narrarium-runtime-1", "somebody-else"], delete: async (name: string) => { deleted.push(name); return true; } });
  vi.stubGlobal("fetch", vi.fn(async () => {
    if (site === "down") throw new TypeError("Failed to fetch");
    return { ok: site !== "error", json: async () => ({ version: site === "same" ? APP_VERSION : NEWER }) };
  }));
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  useSaveStore.getState().setCurrent(null);
  useAppUpdateStore.setState({ worker: null, version: null, stale: false, staleReason: undefined, blocked: null, promptOpen: false });
});

afterEach(() => {
  Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
  setLocalRuns([]);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("healing a page whose files are gone", () => {
  it("takes away the app files and no other, and reloads, when the site serves a newer version", async () => {
    expect(await healStalePage(false)).toBe(true);
    expect(unregistered).toBe(1);
    expect(deleted).toEqual(["narrarium-precache-1", "narrarium-runtime-1"]);
    expect(reload).toHaveBeenCalledTimes(1);
    expect((fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]).toMatch(/^\/version\.json\?_=\d+$/);
  });

  it("leaves the page as it is when the site does not serve a newer version, does not answer, or the device is offline: a network that fails must not leave it with no files", async () => {
    for (const state of ["same", "error", "down"] as const) {
      site = state;
      expect(await healStalePage(false), state).toBe(false);
    }
    site = "newer";
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    expect(await healStalePage(false)).toBe(false);
    expect(unregistered + deleted.length + reload.mock.calls.length).toBe(0);
  });

  it("on its own never goes over an autopilot that runs here, or what is being edited", async () => {
    setLocalRuns(["glass"]);
    expect(await healStalePage(true)).toBe(false);
    setLocalRuns([]);
    useSaveStore.getState().setCurrent({ dirty: true, save: () => true });
    expect(await healStalePage(true)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    expect(await healStalePage(false), "the author may ask for it all the same").toBe(true);
  });

  it("on its own does it once in ten minutes: if the same thing happens again the author is asked", async () => {
    expect(await healStalePage(true)).toBe(true);
    expect(await healStalePage(true)).toBe(false);
    localStorage.setItem("narrarium-stale-healed-at", String(Date.now() - 11 * 60_000));
    expect(await healStalePage(true)).toBe(true);
  });

  it("is what the stale dialog's button does for a page that could not load a part of itself, and a plain reload for a page that another tab updated", async () => {
    useAppUpdateStore.setState({ stale: true, staleReason: "chunk" });
    expect(await applyUpdateNow(false)).toBe(true);
    expect(deleted.length, "the app files were taken away").toBe(2);
    expect(reload).toHaveBeenCalledTimes(1);
    deleted = [];
    useAppUpdateStore.setState({ stale: true, staleReason: "took-over" });
    expect(await applyUpdateNow(false)).toBe(true);
    expect(deleted, "the new version already controls the app: a reload is enough").toEqual([]);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("falls back to a plain reload when the site cannot confirm a newer version", async () => {
    site = "down";
    useAppUpdateStore.setState({ stale: true, staleReason: "chunk" });
    expect(await applyUpdateNow(false)).toBe(true);
    expect(deleted).toEqual([]);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("reinstalling reloads even when a step fails", async () => {
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { getRegistrations: async () => { throw new Error("denied"); } } });
    await expect(reinstallAppFiles()).rejects.toThrow("denied");
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe("a loop that survives a reload", () => {
  it("is not there when no update was asked for in this tab", async () => {
    checkUpdateAttempt();
    await Promise.resolve();
    expect(useAppUpdateStore.getState().stale).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it("is not there when the page that opened after the press runs another release", async () => {
    sessionStorage.setItem("narrarium-update-attempt", "0.0.1");
    checkUpdateAttempt();
    await Promise.resolve();
    expect(useAppUpdateStore.getState().stale).toBe(false);
    expect(sessionStorage.getItem("narrarium-update-attempt"), "asked once, not for good").toBeNull();
  });

  it("is detected when the page that opened after the press runs the release it was pressed on: the app files are replaced", async () => {
    markUpdateAttempt();
    checkUpdateAttempt();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(deleted).toEqual(["narrarium-precache-1", "narrarium-runtime-1"]);
    expect(useAppUpdateStore.getState()).toMatchObject({ updating: "reinstalling", staleReason: "chunk" });
  });

  it("asks the author when it is not safe to replace the files by itself", async () => {
    useSaveStore.getState().setCurrent({ dirty: true, save: () => true });
    markUpdateAttempt();
    checkUpdateAttempt();
    await vi.waitFor(() => expect(useAppUpdateStore.getState().promptOpen).toBe(true));
    expect(reload).not.toHaveBeenCalled();
    expect(deleted).toEqual([]);
  });
});
