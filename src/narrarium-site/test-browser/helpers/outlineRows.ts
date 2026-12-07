import { fireEvent } from "@testing-library/react";

/** The row of a chapter of the Synopsis. */
export const entryRow = (number: number) => document.getElementById(`outline-chapter-${number}`) as HTMLElement;

/** Opens the editor of a chapter (a row is closed until its title is pressed; the chapter that was open closes). */
export function expandEntry(number: number): HTMLButtonElement {
  const toggle = entryRow(number).querySelector<HTMLButtonElement>("[data-outline-toggle]")!;
  if (toggle.getAttribute("aria-expanded") !== "true") fireEvent.click(toggle);
  return toggle;
}
