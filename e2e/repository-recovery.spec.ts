import { expect, test, type Page } from "@playwright/test";
import { ACCOUNT_IDENTITY, BOOK_ID, mockNetwork, seed, type FakeGitHubControl } from "./helpers/repository-copy";

// The banner and the window of recovery when GitHub and this device both changed the book, with GitHub stubbed: the banner says so, one click opens the window,
// which checks GitHub (never an endless spinner) and offers the way forward; every way ends with the banner and the pill saying the same, and true, thing.

test.use({ serviceWorkers: "block" });

const book = { id: BOOK_ID, owner: "KeyserDSoze", repo: "Jesus", name: "Jesus", tokenIndex: null, activeBranch: "test2", addedAt: "2024-01-01T00:00:00.000Z" };
const repositoryId = `${ACCOUNT_IDENTITY}::keyserdsoze/jesus#test2`;

async function open(page: Page, scenario: { conflicts: boolean; localEdit?: string; remoteMoved?: boolean }): Promise<FakeGitHubControl> {
  const network = await mockNetwork(page, { owner: "KeyserDSoze", repo: "Jesus", branch: "test2", conflicts: scenario.remoteMoved ?? true });
  await seed(page, { repositoryId, owner: "KeyserDSoze", repo: "Jesus", branch: "test2", conflicts: scenario.conflicts, localEdit: scenario.localEdit, book });
  await page.goto(`app/books/${BOOK_ID}/chapters/001-the-arrival/paragraphs/001`);
  await expect(page.getByRole("button", { name: "Edit paragraph" })).toBeVisible({ timeout: 30_000 });
  return network;
}

const banner = (page: Page) => page.locator('[data-repository-sync-banner="diverged"]');
const pill = (page: Page) => page.getByTestId("repository-pill");

test("both sides changed different files: the banner says so, one check says they can be combined, one click combines them, and everything says clean", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const network = await open(page, { conflicts: false, localEdit: "book.md" });

  await expect(banner(page)).toBeVisible({ timeout: 45_000 });
  await expect(banner(page)).toContainText("both changed the book");
  // The pill agrees with the banner: it never says Clean while the two sides differ.
  await expect(pill(page)).not.toHaveText("Clean");
  await expect(pill(page)).toHaveText("Needs attention");

  await banner(page).getByRole("button", { name: "Check and fix" }).click();
  const dialog = page.getByRole("dialog", { name: "Bring GitHub and this device together" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("The two versions can be combined")).toBeVisible({ timeout: 35_000 });
  await dialog.getByRole("button", { name: "Combine and sync", exact: true }).click();
  await expect(dialog.getByText("The two versions are combined")).toBeVisible({ timeout: 45_000 });
  expect(network.pushes.length).toBeGreaterThan(0);
  await dialog.getByRole("button", { name: "Close", exact: true }).click();

  await expect(banner(page)).toHaveCount(0);
  await expect(pill(page)).toHaveText("Clean", { timeout: 15_000 });
});

test("files changed on both sides: the check finds them, the person keeps this device's versions, and the banner and the pill both clear", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page, { conflicts: true });
  await expect(banner(page)).toBeVisible({ timeout: 45_000 });
  await banner(page).getByRole("button", { name: "Check and fix" }).click();

  const dialog = page.getByRole("dialog", { name: "Resolve conflicts with GitHub" });
  await expect(dialog).toBeVisible({ timeout: 35_000 });
  await expect(dialog.getByRole("heading", { name: "3 files changed on both sides" })).toBeVisible();
  // The banner now counts the files, from the same state.
  await dialog.getByRole("button", { name: "Keep this device's versions", exact: true }).click();
  await dialog.getByRole("button", { name: "Apply choices and sync", exact: true }).click();
  await expect(dialog.getByText("Your choices are applied")).toBeVisible({ timeout: 45_000 });
  await dialog.getByRole("button", { name: "Close", exact: true }).click();

  await expect(banner(page)).toHaveCount(0);
  await expect(pill(page)).toHaveText("Clean", { timeout: 15_000 });
});

test("GitHub cannot be asked: the window says so in a sentence, keeps every choice, tries again, and then combines", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const network = await open(page, { conflicts: false, localEdit: "book.md" });
  await expect(banner(page)).toBeVisible({ timeout: 45_000 });

  network.ref = 503;
  await banner(page).getByRole("button", { name: "Check and fix" }).click();
  const dialog = page.getByRole("dialog", { name: "Bring GitHub and this device together" });
  await expect(dialog.getByText("The check could not finish")).toBeVisible({ timeout: 35_000 });
  await expect(dialog.getByText("Nothing was changed on this device or on GitHub.")).toBeVisible();
  expect(await dialog.textContent()).not.toMatch(/Service Unavailable|Octokit|TypeError/);
  await expect(dialog.getByRole("button", { name: /^Use GitHub's version/ })).toBeEnabled();
  await expect(dialog.getByRole("button", { name: /^Use all files from this device/ })).toBeEnabled();
  // The pill and the banner agree while it is unresolved.
  await expect(pill(page)).not.toHaveText("Clean");

  network.ref = "ok";
  await dialog.getByRole("button", { name: "Try the check again", exact: true }).click();
  await expect(dialog.getByText("The two versions can be combined")).toBeVisible({ timeout: 35_000 });
  await dialog.getByRole("button", { name: "Combine and sync", exact: true }).click();
  await expect(dialog.getByText("The two versions are combined")).toBeVisible({ timeout: 45_000 });
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(banner(page)).toHaveCount(0);
  await expect(pill(page)).toHaveText("Clean", { timeout: 15_000 });
});

test("a check that hangs can be cancelled at once, and the person can still use this device's versions", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const network = await open(page, { conflicts: false, localEdit: "book.md" });
  await expect(banner(page)).toBeVisible({ timeout: 45_000 });

  network.ref = "hang";
  await banner(page).getByRole("button", { name: "Check and fix" }).click();
  const dialog = page.getByRole("dialog", { name: "Bring GitHub and this device together" });
  await expect(dialog.getByText("Checking GitHub…").first()).toBeVisible();
  await expect(dialog.locator("[data-check-step]")).toContainText("at most");
  // While it waits the pill says what is happening, not «Clean».
  await expect(pill(page)).toHaveText("Checking GitHub…");
  await dialog.getByRole("button", { name: "Cancel the check", exact: true }).click();
  await expect(dialog.getByText("Check cancelled")).toBeVisible();
  await expect(pill(page)).toHaveText("Needs attention");

  network.ref = "ok";
  await dialog.getByRole("button", { name: /^Use all files from this device/ }).click();
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "Force-publish all local files", exact: true }).click();
  await expect(dialog.getByText("Recovery complete")).toBeVisible({ timeout: 45_000 });
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(banner(page)).toHaveCount(0);
  await expect(pill(page)).toHaveText("Clean", { timeout: 15_000 });
});

test("when the check fails, GitHub's version can still be taken: the book is downloaded again, and the banner and the pill clear", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const network = await open(page, { conflicts: true });
  await expect(banner(page)).toBeVisible({ timeout: 45_000 });

  network.ref = 503;
  await banner(page).getByRole("button", { name: "Check and fix" }).click();
  const dialog = page.getByRole("dialog", { name: "Bring GitHub and this device together" });
  await expect(dialog.getByText("The check could not finish")).toBeVisible({ timeout: 35_000 });

  network.ref = "ok";
  await dialog.getByRole("button", { name: /^Use GitHub's version/ }).click();
  await dialog.getByRole("button", { name: "Download and use GitHub's version", exact: true }).click();
  await expect(dialog.getByText("Recovery complete")).toBeVisible({ timeout: 60_000 });
  await expect(dialog.getByText("GitHub's version is now on this device.")).toBeVisible();
  await expect(banner(page)).toHaveCount(0);
  await dialog.getByRole("button", { name: "Reload now", exact: true }).click();
  await expect(page.getByRole("button", { name: "Edit paragraph" })).toBeVisible({ timeout: 30_000 });
  await expect(banner(page)).toHaveCount(0);
  await expect(pill(page)).toHaveText("Clean", { timeout: 30_000 });
});
