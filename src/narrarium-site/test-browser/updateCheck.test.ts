import { describe, expect, it, vi } from "vitest";
import { INSTALL_STALLED_MS, runUpdateCheck, type InstallReport, type UpdateCheckDeps } from "@/lib/updateCheck";

/** A browser that can keep the app files, online, whose site serves 0.2.0 while the app is 0.1.0, with no worker yet: each test changes what it is about. */
function deps(over: Partial<UpdateCheckDeps> & { waiting?: boolean; installing?: boolean } = {}): UpdateCheckDeps {
  const state = { waiting: over.waiting ?? false, installing: over.installing ?? false };
  return {
    supported: true,
    online: () => true,
    fetchSiteVersion: async () => ({ ok: true, status: 200, version: "0.2.0" }),
    appVersion: "0.1.0",
    registration: () => state,
    waitingVersion: () => (state.waiting ? over.waitingVersion?.() ?? "0.2.0" : null),
    register: vi.fn(async () => undefined),
    refresh: vi.fn(async () => undefined),
    settle: vi.fn(async () => undefined),
    installReport: () => null,
    installingSince: () => null,
    now: () => 1_000_000,
    ...over,
  };
}

describe("the outcome of a check for a new version", () => {
  it("says that the browser cannot keep the app files, and asks nothing of the site", async () => {
    const fetchSiteVersion = vi.fn();
    expect(await runUpdateCheck(deps({ supported: false, fetchSiteVersion }))).toEqual({ kind: "unsupported" });
    expect(fetchSiteVersion).not.toHaveBeenCalled();
  });

  it("says that it is offline, without asking the site", async () => {
    const fetchSiteVersion = vi.fn();
    expect(await runUpdateCheck(deps({ online: () => false, fetchSiteVersion }))).toEqual({ kind: "offline" });
    expect(fetchSiteVersion).not.toHaveBeenCalled();
  });

  it("says why the site could not be asked: the network failed, the site answered an error, or its answer has no version", async () => {
    expect(await runUpdateCheck(deps({ fetchSiteVersion: async () => { throw new TypeError("Failed to fetch"); } }))).toEqual({ kind: "site-unreachable", detail: "Failed to fetch" });
    expect(await runUpdateCheck(deps({ fetchSiteVersion: async () => ({ ok: false, status: 503 }) }))).toEqual({ kind: "site-unreachable", status: 503 });
    expect(await runUpdateCheck(deps({ fetchSiteVersion: async () => ({ ok: true, status: 200 }) }))).toEqual({ kind: "site-unreachable", status: 200, detail: "version.json" });
  });

  it("is up to date when the site serves the version of the app (or an older one), and asks the browser to look at the worker again", async () => {
    const same = deps({ fetchSiteVersion: async () => ({ ok: true, status: 200, version: "0.1.0" }) });
    expect(await runUpdateCheck(same)).toEqual({ kind: "up-to-date", siteVersion: "0.1.0" });
    expect(same.refresh).toHaveBeenCalledTimes(1);
    expect(same.register).not.toHaveBeenCalled();
    expect(await runUpdateCheck(deps({ fetchSiteVersion: async () => ({ ok: true, status: 200, version: "0.0.9" }) }))).toEqual({ kind: "up-to-date", siteVersion: "0.0.9" });
  });

  it("still says that a version waits when the site has nothing newer than the app: the author has not taken it yet", async () => {
    expect(await runUpdateCheck(deps({ waiting: true, fetchSiteVersion: async () => ({ ok: true, status: 200, version: "0.1.0" }) }))).toEqual({ kind: "waiting", siteVersion: "0.1.0" });
  });

  it("registers the new version, waits for its install, and says that it waits for the author", async () => {
    let waiting = false;
    const register = vi.fn(async () => { waiting = true; });
    const found = await runUpdateCheck(deps({ register, registration: () => ({ waiting, installing: false }) }));
    expect(register).toHaveBeenCalledWith("0.2.0");
    expect(found).toEqual({ kind: "waiting", siteVersion: "0.2.0" });
  });

  it("replaces a version that waits with a newer one on the site: the files of the one that waits may be gone", async () => {
    let waiting = true;
    let version = "0.1.5";
    const register = vi.fn(async () => { version = "0.2.0"; });
    const result = await runUpdateCheck(deps({ register, registration: () => ({ waiting, installing: false }), waitingVersion: () => (waiting ? version : null) }));
    expect(register, "the newer version is registered over the one that waits").toHaveBeenCalledWith("0.2.0");
    expect(result).toEqual({ kind: "waiting", siteVersion: "0.2.0" });
    waiting = false;
  });

  it("does not register again a version that already waits", async () => {
    const register = vi.fn();
    expect(await runUpdateCheck(deps({ waiting: true, register }))).toEqual({ kind: "waiting", siteVersion: "0.2.0" });
    expect(register).not.toHaveBeenCalled();
  });

  it("says that the install goes on when it has not finished in time, and that it is stalled when it has gone on for too long", async () => {
    const slow = await runUpdateCheck(deps({ installingSince: () => 990_000 }));
    expect(slow).toEqual({ kind: "installing", siteVersion: "0.2.0", stalled: false });
    const stalled = await runUpdateCheck(deps({ installing: true, installingSince: () => 1_000_000 - INSTALL_STALLED_MS - 1 }));
    expect(stalled).toEqual({ kind: "installing", siteVersion: "0.2.0", stalled: true });
  });

  it("does not skip the check while a worker installs: it waits for it and says what came of it", async () => {
    const settle = vi.fn(async () => undefined);
    const register = vi.fn();
    const result = await runUpdateCheck(deps({ installing: true, settle, register }));
    expect(settle).toHaveBeenCalledTimes(1);
    expect(register, "the install that runs is not started again").not.toHaveBeenCalled();
    expect(result.kind).toBe("installing");
  });

  it("says which file the install failed on, what the site answered and why", async () => {
    const report = (extra: Partial<InstallReport>): InstallReport => ({ version: "0.2.0", phase: "failed", ...extra });
    const http = await runUpdateCheck(deps({ installReport: () => report({ url: "https://x.test/assets/a.js", status: 404, reason: "http" }) }));
    expect(http).toEqual({ kind: "install-failed", siteVersion: "0.2.0", url: "https://x.test/assets/a.js", status: 404, reason: "http" });
    const timeout = await runUpdateCheck(deps({ installReport: () => report({ url: "https://x.test/assets/b.js", status: 0, reason: "timeout" }) }));
    expect(timeout).toMatchObject({ kind: "install-failed", reason: "timeout", status: 0 });
    const other = await runUpdateCheck(deps({ installReport: () => report({ version: "0.1.5" }) }));
    expect(other.kind, "the failure of another version is not this one's").toBe("installing");
  });

  it("says that the browser refused the new service worker", async () => {
    const result = await runUpdateCheck(deps({ register: async () => { throw new Error("The script has an unsupported MIME type"); } }));
    expect(result).toEqual({ kind: "register-failed", siteVersion: "0.2.0", detail: "The script has an unsupported MIME type" });
  });
});
