import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_VERSION } from "@/config/version";
import { setLocalRuns } from "@/autopilot/localRuns";
import { checkUpdateAttempt, healStalePage, markUpdateAttempt, reinstallAppFiles, takeReinstalledMark } from "@/lib/staleHeal";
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
/** What the browser holds: the registrations of the service worker (taken away by `unregister`), and the caches. A fake that forgets nothing would loop `reinstallAppFiles` to its bound. */
let live: Array<{ unregister: () => Promise<boolean> }>;
let held: string[];
const registration = () => {
  const entry = { unregister: async () => { unregistered += 1; live = live.filter((other) => other !== entry); return true; } };
  return entry;
};

beforeEach(() => {
  reload.mockReset();
  unregistered = 0;
  deleted = [];
  site = "newer";
  live = [registration()];
  held = ["narrarium-precache-1", "narrarium-runtime-1", "somebody-else"];
  localStorage.clear();
  sessionStorage.clear();
  Object.defineProperty(window, "location", { configurable: true, value: { ...originalLocation, reload } });
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { getRegistrations: async () => [...live] } });
  vi.stubGlobal("caches", { keys: async () => [...held], delete: async (name: string) => { deleted.push(name); held = held.filter((other) => other !== name); return true; } });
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

  it("reinstalling looks again, a moment later, for what it took away: a registration brought back by a register already on its way and a cache the old worker opens again are taken away too, before the reload (#133)", async () => {
    // The interleaving seen on a slow machine: the update check of this very page found the new release and registered it while the files were being taken away. Registering a script on a
    // scope that is being unregistered revives that registration with the old worker still active, which answers the reload and opens its caches again.
    let seen: { registrations: number; caches: string[] } | null = null;
    reload.mockImplementation(() => { seen = { registrations: live.length, caches: held.filter((name) => name.startsWith("narrarium-")) }; });
    const first = live[0]!;
    const unregister = first.unregister;
    first.unregister = async () => {
      const result = await unregister();
      setTimeout(() => { live.push(registration()); held.push("narrarium-runtime-1"); }, 0);
      return result;
    };
    await reinstallAppFiles();
    expect(seen, "nothing of the app is left when the page reloads").toEqual({ registrations: 0, caches: [] });
    expect(unregistered).toBe(2);
    expect(held, "what is not the app's is not touched").toEqual(["somebody-else"]);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("is bounded: a registration that never stays away does not keep the page from reloading", async () => {
    const stubborn = (): { unregister: () => Promise<boolean> } => {
      const entry = { unregister: async () => { unregistered += 1; live = [...live.filter((other) => other !== entry), stubborn()]; return true; } };
      return entry;
    };
    live = [stubborn()];
    await reinstallAppFiles();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(unregistered).toBeLessThanOrEqual(12);
  });

  it("tells the update manager from the first step that the files are being taken away, and a page that has nothing to take away reloads after two quiet looks", async () => {
    // A module of its own: the flag is never set back (the page is going away), and the tests before this one have set it in theirs.
    vi.resetModules();
    const fresh = await import("@/lib/staleHeal");
    let flagged: boolean | undefined;
    live = [{ unregister: async () => { flagged = fresh.isReinstallingAppFiles(); live = []; return true; } }];
    expect(fresh.isReinstallingAppFiles()).toBe(false);
    await fresh.reinstallAppFiles();
    expect(flagged).toBe(true);
    live = [];
    held = ["somebody-else"];
    reload.mockClear();
    const started = Date.now();
    await fresh.reinstallAppFiles();
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(held).toEqual(["somebody-else"]);
  });

  it("tells the page that follows it, once, that it was opened by a reinstall: the registration of the old release may still be there for it to meet (#133)", async () => {
    expect(takeReinstalledMark()).toBe(false);
    await reinstallAppFiles();
    expect(takeReinstalledMark(), "the page after the reload").toBe(true);
    expect(takeReinstalledMark(), "once: the mark is gone").toBe(false);
    sessionStorage.setItem("narrarium-reinstalled-at", String(Date.now() - 3 * 60_000));
    expect(takeReinstalledMark(), "a mark that old is the leftover of something else").toBe(false);
    sessionStorage.setItem("narrarium-reinstalled-at", String(Date.now() + 60_000));
    expect(takeReinstalledMark(), "and one from the future is not believed").toBe(false);
  });

  it("tells every worker of the registration to retire before anything is taken away: what it has under way would put the caches back (#133)", async () => {
    const posted: string[] = [];
    let deletedAtFirst: string[] | null = null;
    const worker = (name: string) => ({ postMessage: (message: { type: string }) => { deletedAtFirst ??= [...deleted]; posted.push(`${name}:${message.type}`); } });
    const entry: { unregister: () => Promise<boolean>; installing: unknown; waiting: unknown; active: unknown } = { unregister: async () => { live = []; return true; }, installing: worker("installing"), waiting: worker("waiting"), active: worker("active") };
    live = [entry];
    await reinstallAppFiles();
    expect([...new Set(posted)].sort()).toEqual(["active:RETIRE", "installing:RETIRE", "waiting:RETIRE"]);
    expect(deletedAtFirst, "before any cache is deleted").toEqual([]);
  });

  it("takes away the registrations of this app only: another app on the same origin keeps its worker", async () => {
    const other = { scope: "http://localhost/other-app/", unregister: vi.fn(async () => true) };
    const ours = { scope: new URL("/", window.location.href).href, unregister: vi.fn(async () => { live = live.filter((r) => r !== (ours as never)); return true; }) };
    live = [other as never, ours as never];
    await reinstallAppFiles();
    expect(ours.unregister).toHaveBeenCalled();
    expect(other.unregister).not.toHaveBeenCalled();
  });

  it("is one reinstall when it is asked twice at once, and the mark is set when the reload is at hand, after the clean-up", async () => {
    let markDuringCleanUp: string | null = "unset";
    vi.stubGlobal("caches", { keys: async () => { markDuringCleanUp = sessionStorage.getItem("narrarium-reinstalled-at"); return [...held]; }, delete: async (name: string) => { deleted.push(name); held = held.filter((other) => other !== name); return true; } });
    await Promise.all([reinstallAppFiles(), reinstallAppFiles()]);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(unregistered).toBe(1);
    expect(markDuringCleanUp).toBeNull();
    expect(takeReinstalledMark()).toBe(true);
  });

  it("waits for a worker that installs to settle before the caches are taken away, and gives up after twenty seconds", async () => {
    vi.useFakeTimers();
    try {
      const worker = Object.assign(new EventTarget(), { state: "installing", postMessage: vi.fn() });
      const entry: { unregister: () => Promise<boolean>; installing: unknown } = { unregister: async () => { live = []; return true; }, installing: worker };
      live = [entry];
      const done = reinstallAppFiles();
      await vi.advanceTimersByTimeAsync(5_000);
      expect(deleted, "the installing worker still writes: nothing is deleted").toEqual([]);
      worker.state = "installed";
      worker.dispatchEvent(new Event("statechange"));
      await vi.advanceTimersByTimeAsync(1_000);
      await done;
      expect(deleted).toEqual(["narrarium-precache-1", "narrarium-runtime-1"]);

      held = ["narrarium-precache-1"];
      deleted = [];
      const stuck = Object.assign(new EventTarget(), { state: "installing", postMessage: vi.fn() });
      live = [{ unregister: async () => { live = []; return true; }, installing: stuck } as never];
      const capped = reinstallAppFiles();
      await vi.advanceTimersByTimeAsync(19_000);
      expect(deleted).toEqual([]);
      await vi.advanceTimersByTimeAsync(2_000);
      await capped;
      expect(deleted).toEqual(["narrarium-precache-1"]);
    } finally {
      vi.useRealTimers();
    }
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
