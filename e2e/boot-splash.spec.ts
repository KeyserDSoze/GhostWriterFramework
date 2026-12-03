import { expect, test, type Locator, type Page } from "@playwright/test";

// The screen of the first opening: on a slow line, in a real browser, the page shows at once a ghost, three steps that tick from what the page really reports, and a bar; the ghost
// changes colour when it is tapped; the screen gives way to the first page and does not come back. It speaks Italian to an Italian app, follows the dark theme and reduced motion, and
// when the app's own script cannot be downloaded it says so and a button tries again.

test.use({ serviceWorkers: "block" });
test.setTimeout(120_000);

type Sample = { state: string | null; steps: string; percent: number; ready: boolean; touches: string | null };

async function slowLine(page: Page): Promise<void> {
  const session = await page.context().newCDPSession(page);
  await session.send("Network.enable");
  await session.send("Network.emulateNetworkConditions", { offline: false, latency: 120, downloadThroughput: (1.5 * 1024 * 1024) / 8, uploadThroughput: (1024 * 1024) / 8 });
  await session.send("Emulation.setCPUThrottlingRate", { rate: 4 });
}

/** Holds the page of the route back (its own chunk is not answered) until the test lets it go: the screen stays in front of the third step for as long as the test needs, on any machine. */
async function holdThePage(page: Page): Promise<() => void> {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route(/\/assets\/PublicDocs-[^/]+\.js$/, async (route) => { await gate; await route.continue(); });
  return release;
}

async function record(page: Page, options: { language?: string } = {}): Promise<void> {
  await page.addInitScript((language) => {
    if (language) localStorage.setItem("narrarium-language", language);
    const log: Sample[] = [];
    (window as unknown as { __bootLog: Sample[] }).__bootLog = log;
    setInterval(() => {
      const splash = document.getElementById("boot-splash");
      log.push({
        state: splash?.getAttribute("data-boot-state") ?? null,
        steps: [...document.querySelectorAll("#boot-steps li")].map((item) => item.getAttribute("data-state")).join(","),
        percent: Number(document.querySelector("[role=progressbar]")?.getAttribute("aria-valuenow") ?? -1),
        ready: Boolean(document.querySelector("[data-route-ready]")),
        touches: splash ? getComputedStyle(splash).pointerEvents : null,
      });
    }, 40);
  }, options.language ?? null);
}

/** The step as the list shows it (the polite status says the same words, out of sight). */
const stepOf = (splash: Locator, text: string) => splash.getByRole("listitem").filter({ hasText: text });
const log = (page: Page) => page.evaluate(() => (window as unknown as { __bootLog: Sample[] }).__bootLog);
const doneCount = (steps: string) => steps.split(",").filter((state) => state === "done").length;

test("a slow opening shows the ghost, three steps that tick in order and a bar that never says 100 before the page is there; the ghost changes colour; the page replaces it", async ({ page }) => {
  await record(page);
  await slowLine(page);
  const release = await holdThePage(page);
  await page.goto("docs", { waitUntil: "commit" });

  const splash = page.locator("#boot-splash");
  await expect(splash).toHaveAttribute("data-boot-state", "shown", { timeout: 10_000 });
  await expect(splash).toBeVisible();
  await expect(splash.getByText("Loading", { exact: true })).toBeVisible();
  await expect(stepOf(splash, "Downloading the app")).toBeVisible();
  await expect(splash.getByRole("progressbar", { name: "Loading progress" })).toBeVisible();

  // The app is down and started, and waits for its first page (held back): the last step is the one in progress, and the bar is short of the end.
  await expect.poll(() => splash.locator("#boot-steps li").evaluateAll((items) => items.map((item) => item.getAttribute("data-state")).join(",")), { timeout: 60_000 }).toBe("done,done,current");
  expect(Number(await splash.getByRole("progressbar").getAttribute("aria-valuenow"))).toBeLessThan(100);

  const ghost = splash.getByRole("button", { name: "Change the ghost's colour" });
  const colours = new Set<string>();
  for (let tap = 0; tap < 7; tap += 1) {
    colours.add(await ghost.evaluate((element) => getComputedStyle(element).color));
    // (The ghost bobs on purpose, so the browser never finds it still: the tap is made on it as it is.)
    await ghost.click({ force: true });
  }
  expect(colours.size, "each tap gives the ghost another colour").toBe(7);
  expect(await ghost.evaluate((element) => getComputedStyle(element).color)).toBe([...colours][0]);

  release();
  await expect(page.locator('[data-route-ready="DocsIndexPage"]')).toBeAttached({ timeout: 90_000 });
  await expect(splash).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator("html")).toHaveAttribute("data-boot-splash", "shown");

  const samples = (await log(page)).filter((sample) => sample.state !== null);
  const shown = samples.filter((sample) => sample.state === "shown" || sample.state === "finishing" || sample.state === "leaving");
  expect(shown.length, "the screen was seen for some time").toBeGreaterThan(10);
  expect(shown[0].steps).toBe("current,pending,pending");
  const dones = shown.map((sample) => doneCount(sample.steps));
  expect(dones, "the ticks only go forward").toEqual([...dones].sort((left, right) => left - right));
  expect(new Set(dones).size, "every step was ticked, one at a time").toBe(4);
  const percents = shown.map((sample) => sample.percent);
  expect(percents, "the bar only goes forward").toEqual([...percents].sort((left, right) => left - right));
  expect(shown.filter((sample) => !sample.ready).every((sample) => sample.percent < 100), "100 is said only when the page is there").toBe(true);
  expect(shown[shown.length - 1].steps).toBe("done,done,done");
  const finishing = shown.filter((sample) => sample.state === "finishing" || sample.state === "leaving");
  expect(finishing.length, "it finished in front of a page that was already there").toBeGreaterThan(0);
  expect(finishing.every((sample) => sample.touches === "none"), "and then it let the touches through to the page").toBe(true);
  expect(shown.filter((sample) => sample.state === "shown").every((sample) => sample.touches !== "none"), "while the page is not there the screen is in front of it").toBe(true);
  expect(percents[percents.length - 1]).toBe(100);
});

test.describe("on a phone, in Italian, in the dark theme", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: "dark" });

  test("it speaks Italian, follows the theme, fits the screen and has targets a finger can hit", async ({ page }) => {
    await record(page, { language: "it" });
    await slowLine(page);
    const release = await holdThePage(page);
    await page.goto("docs", { waitUntil: "commit" });
    const splash = page.locator("#boot-splash");
    await expect(splash).toHaveAttribute("data-boot-state", "shown", { timeout: 10_000 });
    await expect(splash).toHaveAttribute("lang", "it");
    await expect(splash.getByText("Caricamento", { exact: true })).toBeVisible();
    await expect(stepOf(splash, "Scarico l'app")).toBeVisible();
    await expect(splash.getByText("Tocca il fantasma mentre aspetti.")).toBeVisible();
    await expect(splash.getByRole("button", { name: "Cambia colore al fantasma" })).toBeVisible();
    const background = await splash.evaluate((element) => getComputedStyle(element).backgroundColor);
    const [red, green, blue] = background.match(/\d+/g)!.map(Number);
    expect(red + green + blue, `the dark theme's page colour, not the light one (${background})`).toBeLessThan(150);
    const box = await splash.getByRole("button", { name: "Cambia colore al fantasma" }).boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "nothing spills sideways").toBe(true);
    const texts = await splash.locator("p, li, button").evaluateAll((nodes) => nodes.filter((node) => (node as HTMLElement).offsetParent !== null).map((node) => parseFloat(getComputedStyle(node).fontSize)));
    expect(Math.min(...texts), "no text under 12px").toBeGreaterThanOrEqual(12);
    release();
    await expect(page.locator('[data-route-ready="DocsIndexPage"]')).toBeAttached({ timeout: 90_000 });
    await expect(splash).toHaveCount(0, { timeout: 15_000 });
  });
});

test.describe("with reduced motion", () => {
  test("nothing of it moves, and it still says what it is doing", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await record(page);
    await slowLine(page);
    const release = await holdThePage(page);
    await page.goto("docs", { waitUntil: "commit" });
    const splash = page.locator("#boot-splash");
    await expect(splash).toHaveAttribute("data-boot-state", "shown", { timeout: 10_000 });
    expect(await splash.getByRole("button", { name: "Change the ghost's colour" }).evaluate((element) => getComputedStyle(element).animationName)).toBe("none");
    expect(await splash.locator("li[data-state=current] .boot-mark").evaluate((element) => getComputedStyle(element).animationName)).toBe("none");
    await expect(stepOf(splash, "Downloading the app")).toBeVisible();
    release();
    await expect(page.locator('[data-route-ready="DocsIndexPage"]')).toBeAttached({ timeout: 90_000 });
  });
});

test("when the app's own script cannot be downloaded it says so, and the button tries again", async ({ page }) => {
  let blocked = true;
  await page.route(/\/assets\/index-[^/]+\.js$/, (route) => (blocked ? route.abort("failed") : route.continue()));
  await page.goto("docs", { waitUntil: "commit" });
  const splash = page.locator("#boot-splash");
  await expect(splash).toHaveAttribute("data-boot-state", "failed", { timeout: 30_000 });
  await expect(splash.locator("#boot-failed p")).toHaveText("Could not download the app. Check your connection and try again.");
  await expect(splash.locator("#boot-failed p")).toBeVisible();
  await expect(page.locator("#boot-status")).toHaveText("Could not download the app. Check your connection and try again.");
  blocked = false;
  await splash.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator('[data-route-ready="DocsIndexPage"]')).toBeAttached({ timeout: 60_000 });
  await expect(page.locator("#boot-splash")).toHaveCount(0, { timeout: 15_000 });
});
