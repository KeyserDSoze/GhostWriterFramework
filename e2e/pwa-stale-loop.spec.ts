import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { openApp, seed, settingsOf } from "./helpers/autopilot";
import { distOfE2e, nextRelease, startSite, versionOf, type StubSite } from "./helpers/site";

// #133: a phone that runs an old release, whose service worker serves its old pages to every reload while the site has moved on and the files of that release are gone, ends in the dialog
// «This page runs an older version» for good: the chunk that would learn of the new release (the update checks) cannot be loaded, and «Reload now» only reloads the same old pages.
// - With PWA_BUILD_OLD and PWA_BUILD_NEW (the `dist` of two real releases, e.g. 0.153.0 and a build of this change) the loop is reproduced with the real old release (it loops without the fix: see
//   REPRODUCE) and shown healed when the site serves the build with the fix: the browser looks at the service worker again on a reload, and the new worker migrates and takes over.
// - Always: a page of this build whose site moved on to a release with other file names ends on the new version after ONE press of the button of the dialog, by the service worker or, when that
//   does not come, by reinstalling the app files; offline nothing is deleted; a loop that survives a reload is detected and healed; books and settings are not touched.

test.use({ serviceWorkers: "allow", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
test.describe.configure({ mode: "serial" });

const OLD = process.env.PWA_BUILD_OLD;
const NEW = process.env.PWA_BUILD_NEW;
const REPRODUCE = process.env.PWA_REPRODUCE === "1";
const CURRENT = distOfE2e();
const [major, minor, patch] = versionOf(CURRENT).split(".").map(Number);
const NEXT_VERSION = `${major}.${minor}.${(patch ?? 0) + 1}`;

let site: StubSite;
let next: string;
test.beforeAll(async () => { next = nextRelease(CURRENT, NEXT_VERSION, { renameAssets: true }); site = await startSite(CURRENT); });
test.afterAll(async () => { await site.close(); });

async function capture(page: Page, name: string, selector: string) {
  const folder = process.env.PWA_SHOTS;
  if (!folder) return;
  mkdirSync(folder, { recursive: true });
  for (const [width, height] of [[390, 844], [1280, 800]] as const) {
    for (const theme of ["light", "dark"] as const) {
      await page.setViewportSize({ width, height });
      await page.evaluate((dark) => document.documentElement.classList.toggle("dark", dark), theme === "dark");
      await page.locator(selector).first().screenshot({ path: `${folder}/${name}-${width}x${height}-${theme}.png` });
    }
  }
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
  await page.setViewportSize({ width: 390, height: 844 });
}

const cacheNames = (page: Page) => page.evaluate(async () => (await caches.keys()).filter((name) => name.startsWith("narrarium-")).sort()).catch(() => [] as string[]);
/** The releases whose app files this device keeps (the suffix of each cache of the app). */
const releasesOf = async (page: Page) => [...new Set((await cacheNames(page)).map((name) => name.replace(/^narrarium-(precache|runtime)-/, "")))];
/** The file of the app's entry this page was loaded from: the release it runs (a release with another set of file names names another one). */
const entryOf = (page: Page) => page.evaluate(() => document.querySelector("script[type=module][src]")?.getAttribute("src") ?? "").catch(() => "");
/** The entry of the page is another one than `before` (a page that is being left does not answer: that is not another release). */
const entryChangedFrom = async (page: Page, before: string) => { const now = await entryOf(page); return now !== "" && now !== before; };
/** The page of the settings of the app, opened again until the service worker and the reload of a takeover are done with the tab, says the version it runs. */
const expectRunning = (page: Page, site: StubSite, version: string) => expect(async () => {
  await page.goto(`${site.url}/app/settings/app`, { waitUntil: "domcontentloaded" });
  await expect(page.locator("[data-app-version]")).toHaveText(`v${version}`, { timeout: 10_000 });
}).toPass({ timeout: 90_000 });
/** What a phone may not have kept: the pages and files of the app it fetched while it ran. (A first install makes the page reload once, so the call is made again until it lands.) */
const dropRuntimeCache = (page: Page) => expect(() => page.evaluate(async () => { for (const key of await caches.keys()) if (key.startsWith("narrarium-runtime-")) await caches.delete(key); })).toPass({ timeout: 30_000 });
const clearHttpCache = async (page: Page) => { await (await page.context().newCDPSession(page)).send("Network.clearBrowserCache"); };

/**
 * The page is still: the worker controls it (a first install claims the page and the page reloads once, `handleServiceWorkerControllerChange`) and the document has not been replaced for a moment.
 * A spec that arms «an update was asked for in this tab» must wait for it: the marker is read, and the healing started, by the first page that opens after it is set, and a reload of the
 * first install that comes right after would take the marker and cut the healing short (the page healed «within ten minutes» then leaves the next page alone, which is the product's own rule).
 */
const STILL_MS = 1_500;
async function stillPage(page: Page): Promise<void> {
  let seen = "";
  let since = 0;
  await expect.poll(async () => {
    const state = await page.evaluate(() => ({ controlled: navigator.serviceWorker.controller !== null, document: performance.timeOrigin })).catch(() => null);
    if (!state?.controlled) { seen = ""; return false; }
    const key = String(state.document);
    if (key !== seen) { seen = key; since = Date.now(); }
    return Date.now() - since >= STILL_MS;
  }, { timeout: 60_000, intervals: [250], message: "the page is controlled by the worker and no longer reloads by itself" }).toBe(true);
}

/** The signed-in app on the stub site, installed (its worker active with the files of this release), and the runtime cache gone: what a phone may not have kept. */
async function installedApp(page: Page, marker: string): Promise<void> {
  site.serve(CURRENT);
  site.clear();
  await seed(page, settingsOf("http://127.0.0.1:9", []), [], { marker });
  await page.addInitScript(() => { window.__NARRARIUM_ENABLE_E2E_BRIDGE__ = true; localStorage.setItem("narrarium-onboarding-completed", "1"); });
  await page.goto(`${site.url}/`, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => (window as unknown as { __seedReady: Promise<void> }).__seedReady);
  await page.goto(`${site.url}/app/settings/app`, { waitUntil: "domcontentloaded" });
  await expect(page.locator("[data-app-version]")).toHaveText(`v${versionOf(CURRENT)}`, { timeout: 30_000 });
  await expect(page.locator("[data-worker-phase]")).toHaveAttribute("data-worker-phase", "active", { timeout: 30_000 });
  await expect.poll(async () => (await cacheNames(page)).includes(`narrarium-precache-${versionOf(CURRENT)}`), { timeout: 30_000 }).toBe(true);
}

/** The page asks for a part of itself that the site no longer has: a lazy page of the app, in the files of the old release. */
async function openALostPage(page: Page): Promise<void> {
  // The page of the costs is a chunk the old release never fetched, and the site that serves the next release has not its name.
  await page.evaluate(() => { history.pushState({}, "", "/app/costs"); dispatchEvent(new PopStateEvent("popstate")); });
}

const stuckDialog = (page: Page) => page.getByRole("dialog", { name: "New version available" });

test("REAL RELEASES: the old release that loops is healed when the site serves a build with the fix: the one press of its dialog ends on the new version", async ({ page }) => {
  test.skip(!OLD || !NEW, "PWA_BUILD_OLD and PWA_BUILD_NEW name the dist of two real releases.");
  test.setTimeout(180_000);
  site.serve(OLD!);
  await page.goto(`${site.url}/`, { waitUntil: "load" });
  await expect.poll(async () => (await cacheNames(page)).includes(`narrarium-precache-${versionOf(OLD!)}`), { timeout: 60_000 }).toBe(true);
  // The first install takes the page over and reloads it: wait for that before changing the site.
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null).catch(() => false), { timeout: 30_000 }).toBe(true);
  // What the phone had kept: no runtime cache. Hours pass, the site moves on, and what the browser kept for ten minutes is not kept any more.
  await dropRuntimeCache(page);
  site.serve(NEW!);
  await clearHttpCache(page);
  await expect(() => page.reload({ waitUntil: "load" })).toPass({ timeout: 30_000 });
  if (REPRODUCE) {
    // Without the fix in the site (NEW is a release that has none) the page is the stale dialog, again and again.
    for (let round = 0; round < 3; round += 1) {
      await clearHttpCache(page);
      await page.reload({ waitUntil: "load" });
      await expect(stuckDialog(page)).toBeVisible({ timeout: 30_000 });
      await page.getByRole("button", { name: "Reload now" }).click();
    }
    return;
  }
  // With the fix the browser, looking at the service worker again on the reload, finds one that migrates to the release of the site and takes over by itself: the old page reloads onto the new one.
  await expect.poll(() => releasesOf(page), { timeout: 90_000, message: "the new release has replaced the old one" }).toEqual([versionOf(NEW!)]);
  // The old page cannot know it: its code is the old release's. It says what it always said (a new version took over; reload), and now that button works: the pages the worker serves are the new ones.
  await expect(stuckDialog(page)).toBeVisible({ timeout: 30_000 });
  await stuckDialog(page).getByRole("button", { name: "Reload now" }).click();
  await expectRunning(page, site, versionOf(NEW!));
  await expect(stuckDialog(page)).toHaveCount(0);
});

test("one press of the button of the dialog ends on the new version: the worker is asked for it, and it takes over", async ({ page }) => {
  test.setTimeout(240_000);
  await installedApp(page, "narrarium-e2e-pwa-loop-1");
  await dropRuntimeCache(page);
  site.serve(next);
  await clearHttpCache(page);
  // What is being edited cannot be saved over by an update that nobody asked for: the page does not mend itself, it asks.
  await page.evaluate(() => window.__narrariumE2e!.markDirty());
  await openALostPage(page);
  const dialog = stuckDialog(page);
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  await expect(dialog).toContainText("This page runs an older version");
  await expect(dialog).toContainText("Your books and settings on this device are not touched.");
  await capture(page, "stale-dialog", '[role="dialog"]');
  const oldEntry = await entryOf(page);
  await dialog.getByRole("button", { name: "Reload now" }).click();
  await expect.poll(() => entryChangedFrom(page, oldEntry), { timeout: 90_000, message: "the page was reloaded on the new release" }).toBe(true);
  await expect.poll(() => releasesOf(page), { timeout: 90_000, message: "one press: the new release replaced the old one" }).toEqual([NEXT_VERSION]);
  await expectRunning(page, site, NEXT_VERSION);
});

test("when no new worker installs, one press reinstalls the app files, says so, and ends on the new version without touching a book or a setting", async ({ page }) => {
  test.setTimeout(240_000);
  await installedApp(page, "narrarium-e2e-pwa-loop-2");
  const stored = () => page.evaluate(async () => ({ scope: localStorage.getItem("narrarium-account-scope-v1"), databases: (await indexedDB.databases()).map((entry) => entry.name).sort() }));
  const before = await stored();
  await dropRuntimeCache(page);
  site.serve(next);
  // The new release cannot be installed next to this one (a page of the app that no page asks for fails), but it is served.
  site.fail("/login/index.html", 404);
  await clearHttpCache(page);
  await page.evaluate(() => window.__narrariumE2e!.markDirty());
  await openALostPage(page);
  const dialog = stuckDialog(page);
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  const oldEntry = await entryOf(page);
  await dialog.getByRole("button", { name: "Reload now" }).click();
  await expect(dialog.locator("[data-updating]")).toBeVisible({ timeout: 30_000 });
  await capture(page, "updating", '[role="dialog"]');
  await expect.poll(() => entryChangedFrom(page, oldEntry), { timeout: 90_000, message: "the app files were replaced and the page was reloaded on the new release" }).toBe(true);
  await expectRunning(page, site, NEXT_VERSION);
  const after = await stored();
  expect(after.scope, "the settings of the account are where they were").toBe(before.scope);
  expect(after.databases, "the books are where they were (a database the new release opens may be added, none is lost)").toEqual(expect.arrayContaining(before.databases));
});

test("offline the press deletes nothing and says so", async ({ page, context }) => {
  test.setTimeout(120_000);
  await installedApp(page, "narrarium-e2e-pwa-loop-3");
  site.serve(next);
  await page.evaluate(() => window.__narrariumE2e!.markDirty());
  await openALostPage(page);
  const dialog = stuckDialog(page);
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  const before = await cacheNames(page);
  await context.setOffline(true);
  await dialog.getByRole("button", { name: "Reload now" }).click();
  await expect(dialog.locator('[data-updating="offline"]')).toHaveText("You are offline, so nothing was changed. Try again when you are connected.");
  expect(await cacheNames(page), "nothing was deleted").toEqual(before);
  await capture(page, "offline", '[role="dialog"]');
  await context.setOffline(false);
});

test("a loop that survives a reload is detected and the app files are replaced by themselves", async ({ page }) => {
  test.setTimeout(180_000);
  await installedApp(page, "narrarium-e2e-pwa-loop-4");
  await dropRuntimeCache(page);
  site.serve(next);
  await clearHttpCache(page);
  // An update was asked for in this tab, and the page that opens is still the release it was asked on: the update did not happen.
  await stillPage(page);
  await page.evaluate((version) => sessionStorage.setItem("narrarium-update-attempt", version), versionOf(CURRENT));
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect.poll(() => releasesOf(page), { timeout: 90_000, message: "the files of the old release were replaced" }).toEqual([NEXT_VERSION]);
  await expectRunning(page, site, NEXT_VERSION);
});

/** The scripts of the registrations of this page's scope, and the state of each: what answers a reload. */
const workersOf = (page: Page) => page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).map((registration) => `${new URL((registration.active ?? registration.waiting ?? registration.installing)?.scriptURL ?? "http://x/none").search}:${registration.active?.state ?? "-"}/${registration.waiting ? "waiting" : "-"}`)).catch(() => [] as string[]);

async function revivedRegistration(page: Page, pinned: boolean, db: string): Promise<void> {
  // The interleaving of a slow machine, made certain (#133, #137): the update check of the very page that heals finds the new release and registers its worker while the registration is being
  // unregistered. Registering a script on a scope that is being unregistered revives that registration with the old worker still active; the old worker then answers the reload and opens its
  // caches again, and the page stays on a release that is never replaced. Here the register comes right after the first unregister, every time; the page must look again and take it away.
  await installedApp(page, db);
  await dropRuntimeCache(page);
  site.serve(next);
  // Only the healing runs: a real site serves its newest worker for the old address too, which then migrates to the new release by itself and may take the page over before the healing starts
  // (the migration is covered by serviceWorkerLogic.test.mjs); here the old address answers with the old worker, byte for byte, so the browser finds nothing new to install there.
  if (pinned) site.pinWorker(versionOf(CURRENT), CURRENT);
  await clearHttpCache(page);
  await page.addInitScript((version) => {
    const original = ServiceWorkerRegistration.prototype.unregister;
    let revived = false;
    ServiceWorkerRegistration.prototype.unregister = async function (this: ServiceWorkerRegistration) {
      const result = await original.call(this);
      if (!revived) {
        revived = true;
        void navigator.serviceWorker.register(`/sw.js?v=${version}`, { scope: "/", updateViaCache: "none" }).catch(() => undefined);
      }
      return result;
    };
  }, NEXT_VERSION);
  await stillPage(page);
  await page.evaluate((version) => sessionStorage.setItem("narrarium-update-attempt", version), versionOf(CURRENT));
  await page.reload({ waitUntil: "domcontentloaded" });
  // The healing is waited for where it runs. A navigation of the test made meanwhile (`expectRunning` opens the page again) cuts the healing short after it has written its «done within ten
  // minutes» guard, and the page that follows then leaves the app alone (the product's own rule): the failure was the test competing with what it checks, not a worker left in charge.
  await expect(page.locator("[data-app-version]")).toHaveText(`v${NEXT_VERSION}`, { timeout: 90_000 });
  await expectRunning(page, site, NEXT_VERSION);
  await expect.poll(() => releasesOf(page), { timeout: 90_000, message: "only the files of the new release are kept: the old worker did not come back and open its caches again" }).toEqual([NEXT_VERSION]);
  await expect.poll(() => workersOf(page), { timeout: 90_000, message: "the worker in charge is the one of the new release, and no old one waits behind it or in front of it" }).toEqual([`?v=${NEXT_VERSION}:activated/-`]);
}

test("a registration brought back while the app files are taken away does not leave the old worker in charge, and the old release's caches stay gone", async ({ page }) => {
  test.setTimeout(180_000);
  await revivedRegistration(page, true, "narrarium-e2e-pwa-loop-5");
});

test("the same with the old address served as a real site serves it (the migration of the old worker may run beside the healing): the new release ends in charge and only its files are kept", async ({ page }) => {
  test.setTimeout(180_000);
  await revivedRegistration(page, false, "narrarium-e2e-pwa-loop-6");
});
