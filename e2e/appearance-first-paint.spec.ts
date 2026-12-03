import { expect, test, type Page } from "@playwright/test";
import { DEVICE_PALETTE_KEY, PALETTE_MIRROR_KEY, PALETTE_STYLE_ID, paletteCss, paletteMirror } from "../src/narrarium-site/src/theme/palette";

// The colours an author chose for the app (Settings › Appearance) are on the page before the app has started — the page was opened with what the app kept — and the app keeps
// them as the device and the account say: a device on the default colours shows none, a device with its own shows its own. In a real browser, with the first page held back so that
// the page can be looked at while the app is still loading.

test.use({ serviceWorkers: "block" });
test.setTimeout(120_000);

const CHOSEN = { primary: "#6d28d9", secondary: "#db2777" };
const MIRROR = paletteMirror(CHOSEN);

/** Holds the page of the route back (its chunk is not answered) until the test lets it go. */
async function holdThePage(page: Page): Promise<() => void> {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route(/\/assets\/PublicDocs-[^/]+\.js$/, async (route) => { await gate; await route.continue(); });
  return release;
}

const token = (page: Page, name: string) => page.evaluate((property) => getComputedStyle(document.documentElement).getPropertyValue(property).trim(), `--${name}`);
const styleSheet = (page: Page) => page.evaluate((id) => document.getElementById(id)?.textContent ?? null, PALETTE_STYLE_ID);

async function keep(page: Page, values: Record<string, string>, theme?: "dark" | "light"): Promise<void> {
  await page.addInitScript(([entries, mode]) => {
    for (const [key, value] of Object.entries(entries as Record<string, string>)) localStorage.setItem(key, value);
    if (mode) localStorage.setItem("narrarium-theme", mode as string);
  }, [values, theme ?? null] as const);
}

for (const theme of ["light", "dark"] as const) {
  test(`the colours the app kept are on the page while it is still loading, and stay when it is open (${theme} theme)`, async ({ page }) => {
    await keep(page, { [PALETTE_MIRROR_KEY]: JSON.stringify(MIRROR) }, theme);
    const release = await holdThePage(page);
    await page.goto("docs", { waitUntil: "commit" });

    await expect(page.locator("#boot-splash")).toHaveAttribute("data-boot-state", "shown", { timeout: 15_000 });
    expect(await styleSheet(page), "the style sheet of the first paint, written by index.html").toBe(paletteCss(MIRROR));
    expect(await token(page, "primary")).toBe(MIRROR[theme].primary);
    expect(await token(page, "accent")).toBe(MIRROR[theme].accent);
    // The screen of the first opening takes the primary colour too.
    const [h, s, l] = MIRROR[theme].primary!.split(/[ %]+/).map(Number);
    const bar = await page.locator("#boot-fill").evaluate((element) => getComputedStyle(element).backgroundColor);
    const probe = await page.evaluate(([hue, sat, light]) => { const element = document.createElement("div"); element.style.color = `hsl(${hue} ${sat}% ${light}%)`; document.body.appendChild(element); const colour = getComputedStyle(element).color; element.remove(); return colour; }, [h, s, l]);
    expect(bar).toBe(probe);

    release();
    await expect(page.locator('[data-route-ready="DocsIndexPage"]')).toBeAttached({ timeout: 60_000 });
    await expect(page.locator("#boot-splash")).toHaveCount(0, { timeout: 15_000 });
    expect(await token(page, "primary"), "the app keeps the colours it was opened with, with no flash of the default").toBe(MIRROR[theme].primary);
    expect(await styleSheet(page)).toBe(paletteCss(MIRROR));
    // A button of the app is painted in it.
    const link = page.locator("a.bg-primary, button.bg-primary").first();
    if (await link.count()) expect(await link.evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe("rgb(15, 118, 110)");
  });
}

test("a device with its own colours shows them (and keeps them for the next first paint); a device on the default shows none, whatever was kept before", async ({ page }) => {
  await keep(page, { [DEVICE_PALETTE_KEY]: JSON.stringify({ mode: "custom", primary: CHOSEN.primary }) });
  await page.goto("docs");
  await expect(page.locator('[data-route-ready="DocsIndexPage"]')).toBeAttached({ timeout: 60_000 });
  const own = paletteMirror({ primary: CHOSEN.primary });
  await expect.poll(() => styleSheet(page)).toBe(paletteCss(own));
  expect(await page.evaluate((key) => localStorage.getItem(key), PALETTE_MIRROR_KEY)).toBe(JSON.stringify(own));

  await page.evaluate(([key]) => localStorage.setItem(key, JSON.stringify({ mode: "default" })), [DEVICE_PALETTE_KEY]);
  await page.evaluate((key) => window.dispatchEvent(new StorageEvent("storage", { key })), DEVICE_PALETTE_KEY);
  await expect.poll(() => styleSheet(page)).toBeNull();
  expect(await page.evaluate((key) => localStorage.getItem(key), PALETTE_MIRROR_KEY)).toBeNull();
});
