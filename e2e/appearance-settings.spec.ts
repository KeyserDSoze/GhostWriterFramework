import { expect, test, type Page } from "@playwright/test";
import { DEVICE_PALETTE_KEY, PALETTE_MIRROR_KEY, PALETTE_STYLE_ID } from "../src/narrarium-site/src/theme/palette";

// Settings › Appearance, in a real browser: the author chooses colours for this device only (kept in the browser, the page changes at once and again after a reload), goes back to the
// default, and the colours that came from the page are painted on the app's own buttons. The previews show both themes. Nothing leaves the browser for a device-only choice.

test.use({ serviceWorkers: "block" });
test.setTimeout(120_000);

const DEFAULT_PRIMARY = "174 76% 24%";

async function open(page: Page): Promise<void> {
  // The welcome tour opens a modal a moment after the page loads: it is seen already.
  await page.addInitScript(() => localStorage.setItem("narrarium-onboarding-completed", "1"));
  await page.goto("app/settings/appearance");
  await expect(page.getByRole("heading", { name: "Appearance", level: 1 })).toBeVisible({ timeout: 30_000 });
}

const token = (page: Page, name: string) => page.evaluate((property) => getComputedStyle(document.documentElement).getPropertyValue(property).trim(), `--${name}`);
const sheet = (page: Page) => page.evaluate((id) => document.getElementById(id)?.textContent ?? null, PALETTE_STYLE_ID);
const stored = (page: Page, key: string) => page.evaluate((name) => localStorage.getItem(name), key);

test("colours for this device only: chosen, applied at once, kept after a reload, and taken back to the default", async ({ page }) => {
  const requests: string[] = [];
  // What would carry the choice away: a write to the account's storage or to GitHub (reading the app's own files is not that).
  page.on("request", (request) => { if (request.method() !== "GET" && /^https:\/\/(www\.googleapis\.com|graph\.microsoft\.com|api\.github\.com)\//.test(request.url())) requests.push(`${request.method()} ${request.url()}`); });
  await open(page);
  expect(await token(page, "primary")).toBe(DEFAULT_PRIMARY);
  expect(await sheet(page)).toBeNull();

  // Both themes are previewed, whatever the theme of the app.
  await expect(page.getByRole("group", { name: "Preview, light theme" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Preview, dark theme" })).toBeVisible();

  await page.getByRole("radio", { name: /Colours for this device only/ }).check();
  const apply = page.getByRole("button", { name: "Apply", exact: true });
  await expect(apply).toBeDisabled();
  await page.getByRole("group", { name: "Primary colour", exact: true }).getByRole("button", { name: /Violet/ }).click();
  await page.getByRole("group", { name: "Secondary colour", exact: true }).getByRole("button", { name: /Pink/ }).click();
  await expect(apply).toBeEnabled();
  expect(await sheet(page), "nothing is applied until Apply").toBeNull();
  await apply.click();

  await expect(page.getByRole("status").filter({ hasText: "Colours applied to this device." })).toBeVisible();
  const violet = await token(page, "primary");
  expect(violet).not.toBe(DEFAULT_PRIMARY);
  expect(await sheet(page)).toMatch(/^html:root\{--primary:/);
  expect(JSON.parse((await stored(page, DEVICE_PALETTE_KEY))!)).toMatchObject({ mode: "custom" });
  expect(await stored(page, PALETTE_MIRROR_KEY), "the next first paint is in these colours").not.toBeNull();
  // The app's own buttons are painted in it.
  const filled = page.locator("button.bg-primary").first();
  await expect(filled).toBeVisible();
  expect(await filled.evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe("rgb(15, 109, 101)");

  await page.reload();
  await expect(page.getByRole("heading", { name: "Appearance", level: 1 })).toBeVisible({ timeout: 30_000 });
  expect(await token(page, "primary")).toBe(violet);
  await expect(page.getByRole("radio", { name: /Colours for this device only/ })).toBeChecked();

  await page.getByRole("radio", { name: /Default colours/ }).check();
  await expect(page.getByRole("status").filter({ hasText: "Back to the default colours." })).toBeVisible();
  expect(await token(page, "primary")).toBe(DEFAULT_PRIMARY);
  expect(await sheet(page)).toBeNull();
  expect(await stored(page, PALETTE_MIRROR_KEY)).toBeNull();

  expect(requests, "a choice for this device only never leaves the browser").toEqual([]);
});

test("a colour that is hard to read is shown differently and says so; a colour that is not a colour is not accepted", async ({ page }) => {
  await open(page);
  await page.getByRole("radio", { name: /Colours for this device only/ }).check();
  const primary = page.getByRole("group", { name: "Primary colour", exact: true });
  const hex = primary.getByLabel("Hex code");
  await hex.fill("#ffeb3b");
  await expect(page.getByText(/shown darker in the light theme so that text stays readable/)).toBeVisible();
  await expect(page.getByText(/Primary colour: shown as #[0-9a-f]{6}/).first()).toBeVisible();
  await hex.fill("#zzz");
  await expect(primary.getByText(/This is not a colour/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Apply", exact: true })).toBeDisabled();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true });

  test("the picker fits the screen and every control of it is a target a finger can hit", async ({ page }) => {
    await open(page);
    await page.getByRole("radio", { name: /Colours for this device only/ }).check();
    const picker = page.getByRole("group", { name: "Primary colour", exact: true });
    await expect(picker).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "nothing spills sideways").toBe(true);
    const heights = await picker.locator("button, input[type=range], input[type=text]").evaluateAll((nodes) => nodes.filter((node) => (node as HTMLElement).offsetParent !== null).map((node) => ({ label: (node.getAttribute("aria-label") || node.getAttribute("id") || node.textContent || node.tagName).slice(0, 40), height: node.getBoundingClientRect().height })));
    expect(heights.length).toBeGreaterThan(12);
    for (const { label, height } of heights) expect(height, label).toBeGreaterThanOrEqual(44);
  });
});
