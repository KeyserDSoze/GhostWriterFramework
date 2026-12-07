import type { Locator, Page } from "@playwright/test";

/** The row of a chapter of the Synopsis. */
export const entryRow = (page: Page, number: number): Locator => page.locator(`[data-outline-entry='${number}']`);

/** Opens the editor of a chapter (a row is closed until its title is pressed); the chapter that was open closes. Returns its row. */
export async function openEntry(page: Page, number: number): Promise<Locator> {
  const row = entryRow(page, number);
  const toggle = row.locator("[data-outline-toggle]");
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await row.locator("[data-outline-field='title']").waitFor();
  return row;
}

/** The one state a row shows (`approved`, `reopened`, `notApproved`, `empty`, `decide`, `modified`, `unsaved`). */
export const stateChip = (page: Page, number: number, state: string): Locator => page.locator(`[data-outline-entry='${number}'] [data-outline-chip='${state}']`);
