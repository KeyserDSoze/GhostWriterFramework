import { isNewerAppVersion } from "@/lib/appVersion";

/**
 * What a check for a new version of the app found, in a form the page says in words (`pwaUpdate.result.*`). The check itself is pure: everything it needs from the browser is given to it
 * (`UpdateCheckDeps`), so that each outcome is tested without a browser and the page never has to guess why nothing happened.
 */
export type UpdateCheckResult =
  /** This browser cannot install the app files (no service worker, or a development build). */
  | { kind: "unsupported" }
  | { kind: "offline" }
  /** The site's `version.json` could not be read: the network failed (`detail`), or the site answered `status`. */
  | { kind: "site-unreachable"; status?: number; detail?: string }
  | { kind: "up-to-date"; siteVersion: string }
  /** The new version is installed and waits for the author. */
  | { kind: "waiting"; siteVersion: string }
  /** The new version is being installed; `stalled`: it has been for longer than an install takes. */
  | { kind: "installing"; siteVersion: string; stalled: boolean }
  /** The service worker could not install the files of the new version: the one that failed, the answer of the site (0: none) and why. */
  | { kind: "install-failed"; siteVersion: string; url?: string; status?: number; reason?: InstallFailureReason }
  /** The browser refused the new service worker (`detail`). */
  | { kind: "register-failed"; siteVersion: string; detail?: string };

export type InstallFailureReason = "http" | "network" | "timeout" | "other";

/** What the service worker said of the install of the newest version (see `public/sw.js`). */
export interface InstallReport {
  version: string;
  phase: "installing" | "installed" | "failed";
  url?: string;
  status?: number;
  reason?: InstallFailureReason;
}

/** The part of a registration the check reads. */
export interface RegistrationView {
  waiting: boolean;
  installing: boolean;
}

export interface UpdateCheckDeps {
  supported: boolean;
  online: () => boolean;
  /** The site's `version.json`: rejects when the network fails. */
  fetchSiteVersion: () => Promise<{ ok: boolean; status: number; version?: string }>;
  appVersion: string;
  registration: () => RegistrationView | null;
  /** The version of the worker that waits, if one does: a newer version on the site replaces it. */
  waitingVersion: () => string | null;
  /** Registers the service worker of `version` (the install starts); rejects when the browser refuses it. */
  register: (version: string) => Promise<void>;
  /** Asks the browser to look at the registered worker again; best effort. */
  refresh: () => Promise<void>;
  /** Waits (at most `timeoutMs`) for the worker that installs to settle. */
  settle: (timeoutMs: number) => Promise<void>;
  installReport: () => InstallReport | null;
  /** When the worker that installs began (ms), if one does. */
  installingSince: () => number | null;
  now: () => number;
}

/** An install that takes longer than this is said to be stalled: a slow connection, or a request that hangs. */
export const INSTALL_STALLED_MS = 2 * 60 * 1000;
export const SETTLE_MS = 25_000;

function afterRegister(siteVersion: string, deps: UpdateCheckDeps): UpdateCheckResult {
  const registration = deps.registration();
  if (registration?.waiting) return { kind: "waiting", siteVersion };
  const report = deps.installReport();
  if (report && report.version === siteVersion && report.phase === "failed") {
    return { kind: "install-failed", siteVersion, ...(report.url ? { url: report.url } : {}), ...(report.status !== undefined ? { status: report.status } : {}), ...(report.reason ? { reason: report.reason } : {}) };
  }
  const since = deps.installingSince();
  return { kind: "installing", siteVersion, stalled: since !== null && deps.now() - since > INSTALL_STALLED_MS };
}

/** The outcome of a check: the site's version against the app's, and what the service worker did about it. Never throws. */
export async function runUpdateCheck(deps: UpdateCheckDeps): Promise<UpdateCheckResult> {
  if (!deps.supported) return { kind: "unsupported" };
  if (!deps.online()) return { kind: "offline" };
  let site: { ok: boolean; status: number; version?: string };
  try {
    site = await deps.fetchSiteVersion();
  } catch (error) {
    return { kind: "site-unreachable", detail: error instanceof Error ? error.message : String(error) };
  }
  if (!site.ok) return { kind: "site-unreachable", status: site.status };
  if (!site.version) return { kind: "site-unreachable", status: site.status, detail: "version.json" };
  const siteVersion = site.version;
  const registration = deps.registration();
  if (!isNewerAppVersion(siteVersion, deps.appVersion)) {
    await deps.refresh().catch(() => undefined);
    // A version that waits (an earlier check found it) is still the thing to say: the author has not taken it yet.
    // (A worker that waits for this very release, which a migration leaves behind, is not a new version.)
    const waitingVersion = deps.waitingVersion();
    return deps.registration()?.waiting && waitingVersion && isNewerAppVersion(waitingVersion, deps.appVersion) ? { kind: "waiting", siteVersion } : { kind: "up-to-date", siteVersion };
  }
  const waitingVersion = deps.waitingVersion();
  // A version that waits is the one to take only while it is the newest: when the site has moved on, the new one replaces it (its files may be gone).
  if (registration?.waiting && !(waitingVersion && isNewerAppVersion(siteVersion, waitingVersion))) return { kind: "waiting", siteVersion };
  if (registration?.installing) {
    await deps.settle(SETTLE_MS);
    return afterRegister(siteVersion, deps);
  }
  try {
    await deps.register(siteVersion);
  } catch (error) {
    return { kind: "register-failed", siteVersion, detail: error instanceof Error ? error.message : String(error) };
  }
  await deps.settle(SETTLE_MS);
  return afterRegister(siteVersion, deps);
}
