import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { openApp, seed, settingsOf } from "./helpers/autopilot";
import { criticalFilesOf, distOfE2e, nextRelease, startSite, versionOf, type StubSite } from "./helpers/site";

// The update of the installed app, in a real browser at 390x844 with touch and a real service worker, against a site whose build is switched while the app runs: the deployment of a new version
// as the author's phone meets it. The page «App and updates» says the version of the app and of the site and what the app files are doing; the check by hand finds the new version, which waits
// in the top bar as a chip and in the prompt; the update takes over and the page runs the new version. The ways it goes wrong are in words: a file of the new version that the site does not
// serve (the install fails as a whole and says which file, then tries again by itself and recovers), a file that is not needed to start (the install does not fail for it), a network that is not
// there, a site that answers an error, and a save that fails before the update. GitHub is blocked. The "next" build is this build with the next version (`nextRelease`); the build of a real
// older release is served too when PWA_PREVIOUS_DIST names one (the real update path of 0.136.0 to this build). With PWA_SHOTS set, the states are captured (390x844 and 1280x800, light and dark).

test.use({ serviceWorkers: "allow", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
test.describe.configure({ mode: "serial" });

const CURRENT = distOfE2e();
const [major, minor, patch] = versionOf(CURRENT).split(".").map(Number);
const NEXT_VERSION = `${major}.${minor}.${(patch ?? 0) + 1}`;

let site: StubSite;
let next: string;

test.beforeAll(async () => {
  next = nextRelease(CURRENT, NEXT_VERSION);
  site = await startSite(CURRENT);
});
test.afterAll(async () => { await site.close(); });

function watchGitHub(page: Page): string[] {
  const github: string[] = [];
  void page.route(/^https:\/\/([a-z-]+\.)?github(usercontent)?\.com\//, (route) => { github.push(route.request().url()); return route.abort("blockedbyclient"); });
  return github;
}

async function capture(page: Page, name: string, selector: string) {
  const folder = process.env.PWA_SHOTS;
  if (!folder) return;
  mkdirSync(folder, { recursive: true });
  for (const [width, height] of [[390, 844], [1280, 800]] as const) {
    for (const theme of ["light", "dark"] as const) {
      await page.setViewportSize({ width, height });
      await page.evaluate((dark) => document.documentElement.classList.toggle("dark", dark), theme === "dark");
      await page.locator(selector).first().scrollIntoViewIfNeeded();
      await page.locator(selector).first().screenshot({ path: `${folder}/${name}-${width}x${height}-${theme}.png` });
    }
  }
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
  await page.setViewportSize({ width: 390, height: 844 });
}

/** The signed-in local workspace on the stub site, the app opened on the page «App and updates», and the app files installed: the service worker active with the shell of this version cached. */
async function openInstalled(page: Page, marker: string): Promise<void> {
  site.serve(CURRENT);
  site.clear();
  const settings = settingsOf("http://127.0.0.1:9", []);
  await seed(page, settings, [], { marker });
  await page.addInitScript(() => {
    window.__NARRARIUM_ENABLE_E2E_BRIDGE__ = true;
    localStorage.setItem("narrarium-onboarding-completed", "1");
  });
  await page.goto(`${site.url}/`, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => (window as unknown as { __seedReady: Promise<void> }).__seedReady);
  await page.goto(`${site.url}/app/settings/app`, { waitUntil: "domcontentloaded" });
  await expect(page.locator("[data-app-update]")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("[data-app-version]")).toHaveText(`v${versionOf(CURRENT)}`);
  await expect(page.locator("[data-worker-phase]")).toHaveAttribute("data-worker-phase", "active", { timeout: 30_000 });
  await expect.poll(() => cachedFiles(page, versionOf(CURRENT)), { timeout: 30_000, message: "the shell of the installed version is in its cache" }).toBeGreaterThanOrEqual(criticalFilesOf(CURRENT).length);
}

/** How many files the precache of a release holds. */
const cachedFiles = (page: Page, version: string) => page.evaluate(async (name) => (await caches.keys()).includes(name) ? (await (await caches.open(name)).keys()).length : 0, `narrarium-precache-${version}`);

const checkNow = (page: Page) => page.locator("[data-check-now]").click();
const result = (page: Page) => page.locator("[data-check-result]");

test("the check by hand finds the new version, which waits in a chip and a prompt that can be closed and reopened, and the update takes over", async ({ page }) => {
  test.setTimeout(180_000);
  const github = watchGitHub(page);
  await openInstalled(page, "narrarium-e2e-pwa-update-1");
  await expect(page.locator("[data-last-check]")).not.toHaveText("never", { timeout: 30_000 });
  await expect(result(page)).toHaveText(`You are on the newest version, v${versionOf(CURRENT)}.`);
  await expect(page.locator("[data-update-chip]")).toHaveCount(0);

  // The site is deployed: it serves the next release.
  site.serve(next);
  await checkNow(page);
  await expect(result(page)).toHaveAttribute("data-check-result", "waiting", { timeout: 60_000 });
  await expect(result(page)).toHaveText(`Version v${NEXT_VERSION} is installed and ready. Update to use it.`);
  await expect(page.locator("[data-site-version]")).toHaveText(`v${NEXT_VERSION}`);
  await expect(page.locator("[data-worker-phase]")).toHaveAttribute("data-worker-phase", "waiting");

  // The rest of the files of the new version follow the install, in the background: the whole precache, one file at a time.
  const precache = JSON.parse(/__NARRARIUM_PRECACHE__=(\[[^;]*\])/.exec(await page.evaluate(async () => await (await fetch("/precache-manifest.js", { cache: "no-store" })).text()) ?? "")?.[1] ?? "[]") as string[];
  await expect.poll(() => cachedFiles(page, NEXT_VERSION), { timeout: 60_000, message: "every file of the new version is kept while it waits" }).toBe(precache.length + 1);

  // The prompt opened when the version was found; it can be closed, and the chip in the top bar brings it back.
  const prompt = page.getByRole("dialog", { name: "New version available" });
  await expect(prompt).toBeVisible();
  await capture(page, "prompt", '[role="dialog"]');
  await page.keyboard.press("Escape");
  await expect(prompt).toHaveCount(0);
  await expect(page.getByRole("button", { name: `Update to v${NEXT_VERSION}` })).toBeVisible();
  const chip = page.locator("[data-update-chip]");
  await expect(chip, "closing the prompt does not take the update away").toBeVisible();
  await expect(chip).toHaveAccessibleName(`Update available: v${NEXT_VERSION}. Open the update.`);
  const box = await chip.boundingBox();
  expect(box!.height, "a target a finger can hit").toBeGreaterThanOrEqual(24);
  await capture(page, "topbar-chip", "header");
  await chip.click();
  await expect(prompt).toBeVisible();
  await prompt.getByRole("button", { name: "Close" }).click();
  await expect(prompt, "the prompt closes again").toHaveCount(0);
  await capture(page, "status-waiting", "[data-app-update]");

  // The update: the new version takes over and the page reloads with it.
  await page.getByRole("button", { name: `Update to v${NEXT_VERSION}` }).click();
  await expect(page.locator("[data-app-version]")).toHaveText(`v${NEXT_VERSION}`, { timeout: 60_000 });
  await expect(page.locator("[data-update-chip]")).toHaveCount(0);
  await expect.poll(async () => page.evaluate(async () => (await caches.keys()).filter((name) => name.startsWith("narrarium-precache-"))), { message: "the files of the old version are gone" }).toEqual([`narrarium-precache-${NEXT_VERSION}`]);
  expect(github, "GitHub was blocked and was not asked for anything").toEqual([]);
});

test("after «Update» a splash with a ghost says what the app is doing and how many files of the new version are in, covers the page, and the app restarts by itself", async ({ page }) => {
  test.setTimeout(240_000);
  await openInstalled(page, "narrarium-e2e-pwa-update-splash");
  // A slow connection: the files of the new version that follow the install are not all in when the author presses «Update».
  site.slow(250);
  site.serve(next);
  await checkNow(page);
  await expect(result(page)).toHaveAttribute("data-check-result", "waiting", { timeout: 120_000 });
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-update-splash]")).toHaveCount(0);
  await page.getByRole("button", { name: `Update to v${NEXT_VERSION}` }).click();

  const splash = page.getByRole("dialog", { name: "Updating the app" });
  await expect(splash).toBeVisible();
  await expect(splash.locator("[data-update-ghost]")).toBeVisible();
  await expect(splash).toContainText("downloads every page of the new version now");
  const bar = splash.getByRole("progressbar", { name: "Files of the new version" });
  await expect(bar).toBeVisible();
  const seen: number[] = [];
  await expect.poll(async () => {
    const now = Number(await bar.getAttribute("aria-valuenow").catch(() => null));
    if (Number.isFinite(now) && now > 0) seen.push(now);
    return seen.length > 0;
  }, { timeout: 60_000, message: "the splash counts the files that are in" }).toBe(true);
  expect(seen, "never backwards").toEqual([...seen].sort((a, b) => a - b));
  await capture(page, "update-splash", "[data-update-splash]");
  // The page behind it cannot be clicked while the new version takes over, and it restarts by itself.
  const box = await splash.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(page.viewportSize()!.width - 1);
  await expect(page.locator("[data-app-version]")).toHaveText(`v${NEXT_VERSION}`, { timeout: 120_000 });
  await expect(page.locator("[data-update-splash]")).toHaveCount(0);
});

test("a file of the new version that the site does not serve fails the install, says which one, and the install tries again by itself and recovers", async ({ page }) => {
  test.setTimeout(240_000);
  const github = watchGitHub(page);
  await openInstalled(page, "narrarium-e2e-pwa-update-2");
  const entry = criticalFilesOf(next).find((file) => /^assets\/index-.*\.js$/.test(file));
  expect(entry, "the entry of the app is one of the files the install waits for").toBeTruthy();
  site.serve(next);
  site.fail(`/${entry}`, 503);
  await checkNow(page);
  await expect(result(page)).toHaveAttribute("data-check-result", "install-failed", { timeout: 90_000 });
  await expect(result(page)).toHaveText(new RegExp(`^The files of version v${NEXT_VERSION.replace(/\./g, "\\.")} could not be installed \\(the site answered 503 for ${entry!.replace(/[.]/g, "\\.")}\\)\\. It is tried again by itself in \\d+ s\\.$`));
  await expect(page.locator("[data-worker-phase]")).toHaveAttribute("data-worker-phase", "redundant");
  await expect(page.locator("[data-update-chip]"), "a release that is not whole is not offered").toHaveCount(0);
  expect(site.requests.filter((request) => request === `GET /${entry}`).length, "a failing request is tried three times before the install gives up").toBeGreaterThanOrEqual(3);
  expect(await cachedFiles(page, versionOf(CURRENT)), "the version in use keeps its files").toBeGreaterThan(0);
  await capture(page, "status-install-failed", "[data-app-update]");

  // The site is fixed: the retry that the page made itself (after 15 seconds) installs the release.
  site.clear();
  await expect(result(page)).toHaveAttribute("data-check-result", "waiting", { timeout: 60_000 });
  await expect(page.locator("[data-update-chip]")).toBeVisible();
  expect(github).toEqual([]);
});

test("a file that is not needed to start does not fail the install: the shell is installed first, and the rest follows", async ({ page }) => {
  test.setTimeout(180_000);
  await openInstalled(page, "narrarium-e2e-pwa-update-3");
  site.serve(next);
  site.fail("/docs/index.html", 500);
  await checkNow(page);
  await expect(result(page)).toHaveAttribute("data-check-result", "waiting", { timeout: 90_000 });
  const precache = JSON.parse(/__NARRARIUM_PRECACHE__=(\[[^;]*\])/.exec(await page.evaluate(async () => await (await fetch("/precache-manifest.js", { cache: "no-store" })).text()) ?? "")?.[1] ?? "[]") as string[];
  await expect.poll(() => cachedFiles(page, NEXT_VERSION), { timeout: 60_000 }).toBe(precache.length);
  expect(precache.length, "the page that failed is the one file that is missing").toBeGreaterThan(100);
});

test("a check that cannot reach the site says why: offline, an error of the site", async ({ page, context }) => {
  test.setTimeout(120_000);
  await openInstalled(page, "narrarium-e2e-pwa-update-4");
  await context.setOffline(true);
  await checkNow(page);
  await expect(result(page)).toHaveAttribute("data-check-result", "offline");
  await expect(result(page)).toHaveText("You are offline, so nothing was checked. Try again when you are connected.");
  await context.setOffline(false);
  site.fail("/version.json", 500);
  await checkNow(page);
  await expect(result(page)).toHaveAttribute("data-check-result", "site-unreachable", { timeout: 30_000 });
  await expect(result(page)).toHaveText("The site could not be asked which version it serves (it answered 500).");
  site.clear();
  await checkNow(page);
  await expect(result(page)).toHaveAttribute("data-check-result", "up-to-date", { timeout: 30_000 });
});

test("a save that fails before the update is said, with what it said, and the update goes on only when the author says «Update anyway»", async ({ page }) => {
  test.setTimeout(180_000);
  await openInstalled(page, "narrarium-e2e-pwa-update-5");
  site.serve(next);
  await checkNow(page);
  await expect(result(page)).toHaveAttribute("data-check-result", "waiting", { timeout: 60_000 });
  // The new files are all on the device before the author updates: on a slow machine «waiting» comes before the last of them is cached.
  const precache = JSON.parse(/__NARRARIUM_PRECACHE__=(\[[^;]*\])/.exec(await page.evaluate(async () => await (await fetch("/precache-manifest.js", { cache: "no-store" })).text()) ?? "")?.[1] ?? "[]") as string[];
  await expect.poll(() => cachedFiles(page, NEXT_VERSION), { timeout: 60_000 }).toBeGreaterThanOrEqual(precache.length);
  await page.keyboard.press("Escape");
  // What is being edited cannot be saved.
  await page.evaluate(() => window.__narrariumE2e!.failNextSave("The commit was rejected"));
  await page.locator("[data-update-chip]").click();
  await page.getByRole("button", { name: "Update", exact: true }).click();
  const alert = page.locator("[data-update-blocked]");
  await expect(alert).toBeVisible();
  await expect(alert).toContainText("What you are editing could not be saved first, so the update did not start.");
  await expect(alert).toContainText("It said: «The commit was rejected».");
  await expect(alert).toContainText("stays in the working copy of the book on this device");
  await expect(page.locator("[data-app-version]"), "nothing was updated").toHaveText(`v${versionOf(CURRENT)}`);
  await capture(page, "update-blocked", '[role="dialog"]');
  await page.getByRole("button", { name: "Update anyway" }).click();
  await expect(page.locator("[data-app-version]")).toHaveText(`v${NEXT_VERSION}`, { timeout: 60_000 });
});

test("reinstalling the app files deletes what the device keeps of the app, loads it again from the site, and touches no book and no setting", async ({ page }) => {
  test.setTimeout(180_000);
  await openInstalled(page, "narrarium-e2e-pwa-update-6");
  const stored = () => page.evaluate(async () => ({ scope: localStorage.getItem("narrarium-account-scope-v1"), databases: (await indexedDB.databases()).map((entry) => entry.name).sort(), caches: (await caches.keys()).length }));
  const before = await stored();
  expect(before.scope).toBeTruthy();
  expect(before.databases).toContain("narrarium-local-repositories");
  expect(before.caches).toBeGreaterThan(0);
  const manifestRequests = () => site.requests.filter((request) => request === "GET /precache-manifest.js").length;
  const requested = manifestRequests();
  await page.getByRole("button", { name: "Reinstall the app files" }).click();
  const dialog = page.getByRole("dialog", { name: "Reinstall the app files" });
  await expect(dialog).toContainText("Your books and settings on this device are not touched.");
  await capture(page, "reinstall", '[role="dialog"]');
  await dialog.getByRole("button", { name: "Reinstall now" }).click();
  // The page loads again with no service worker, and installs the app files from the site as the first visit does.
  await expect(page.locator("[data-worker-phase]")).toHaveAttribute("data-worker-phase", "active", { timeout: 60_000 });
  await expect.poll(manifestRequests, { timeout: 60_000, message: "the app files were fetched again from the site" }).toBeGreaterThan(requested);
  await expect.poll(() => cachedFiles(page, versionOf(CURRENT)), { timeout: 60_000 }).toBeGreaterThanOrEqual(criticalFilesOf(CURRENT).length);
  const after = await stored();
  expect(after.scope, "the settings of the account are where they were").toBe(before.scope);
  // The automatic sync of the account (the Google Drive copy of the seeded sign-in) may open the database of its cloud writes on any load, on either side of the reinstall.
  expect(after.databases, "the books are where they were (a database the app opens may be added, none is lost)").toEqual(expect.arrayContaining(before.databases));
});

test("the real previous release (PWA_PREVIOUS_DIST) updates to this build through its own prompt, and this build then answers for itself", async ({ page }) => {
  test.skip(!process.env.PWA_PREVIOUS_DIST, "The build of an older release is not given: set PWA_PREVIOUS_DIST to its dist.");
  test.setTimeout(240_000);
  const previous = process.env.PWA_PREVIOUS_DIST!;
  site.serve(previous);
  site.clear();
  await page.goto(`${site.url}/`, { waitUntil: "load" });
  await expect.poll(() => cachedFiles(page, versionOf(previous)), { timeout: 60_000, message: "the old release installed its files" }).toBeGreaterThan(50);
  // The site is deployed with this build; the old release finds it by itself and asks.
  site.serve(CURRENT);
  await page.close();
  const reopened = await page.context().newPage();
  await reopened.goto(`${site.url}/`, { waitUntil: "load" });
  const prompt = reopened.getByRole("dialog", { name: "New version available" });
  await expect(prompt).toBeVisible({ timeout: 120_000 });
  await prompt.getByRole("button", { name: "Update", exact: true }).click();
  await expect(reopened.locator("footer").getByText(`v${versionOf(CURRENT)}`).first()).toBeVisible({ timeout: 60_000 });
  await expect.poll(async () => reopened.evaluate(async () => (await caches.keys()).filter((name) => name.startsWith("narrarium-precache-"))), { timeout: 30_000 }).toEqual([`narrarium-precache-${versionOf(CURRENT)}`]);
});
