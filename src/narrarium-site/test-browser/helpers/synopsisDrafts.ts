import { fireEvent } from "@testing-library/react";

/**
 * How the tests of the drafts of the Synopsis reach a draft's card, as the author does: the list shows a card for the draft each chapter shows in its mode — the drafts that wait
 * («To decide», «The whole book»), the versions a use replaced («Previous versions»), or a part of the history (used, entry kept, out of date) — and every other draft of a shown
 * chapter is there as a marker that says where it stands. A draft not shown is reached by switching the list to where it is kept, then picking it in its chapter's menu.
 */

export const shownCard = (id: string) => document.querySelector<HTMLElement>(`li[data-draft-candidate='${id}']`);

/** The mode of the list where the draft a marker names is kept. */
export function modeOfMarker(marker: HTMLElement): string | null {
  const state = marker.dataset.draftState;
  if (marker.dataset.draftOrigin === "previous" && (state === "pending" || state === "stale")) return "previous";
  switch (state) {
    case "pending":
      return "pending";
    case "applied":
      return "adopted";
    case "kept_current":
    case "identical":
      return "kept";
    case "stale":
      return "stale";
    default:
      return null;
  }
}

/** Switches the list to a mode: a view of the switch, or a part of the history (in «History and tidying up»). */
export function showMode(mode: string): void {
  const button = document.querySelector<HTMLButtonElement>(`[data-drafts-view='${mode}'], [data-drafts-history-mode='${mode}']`);
  if (!button) throw new Error(`no way to show «${mode}»`);
  if (button.getAttribute("aria-pressed") !== "true") fireEvent.click(button);
}

/** The card of a draft: as it is shown, or after the list switched to where the draft is kept and its chapter's menu picked it (`null` while it cannot be shown yet). */
export function revealDraftCard(id: string): HTMLElement | null {
  const marker = () => document.querySelector<HTMLElement>(`[data-drafts-group] [data-draft-candidate='${id}']`);
  if (shownCard(id)) return shownCard(id);
  // A chapter that is not in the list now is in the whole book.
  if (!marker() && document.querySelector("[data-drafts-view='book']")) showMode("book");
  if (shownCard(id)) return shownCard(id);
  const found = marker();
  const mode = found ? modeOfMarker(found) : null;
  if (mode) showMode(mode);
  const menu = marker()?.closest<HTMLElement>("[data-drafts-group]")?.querySelector<HTMLSelectElement>("[data-draft-select]");
  if (menu && menu.value !== id) fireEvent.change(menu, { target: { value: id } });
  return shownCard(id);
}

/** The section of the drafts once it has read the book: a card, an entry, or the words that no draft waits. */
export function readSection(): HTMLElement {
  const found = document.querySelector<HTMLElement>("[data-synopsis-drafts]");
  if (!found) throw new Error("the drafts are not ready yet");
  if (!found.querySelector("li[data-draft-candidate], [data-active-only], [data-drafts-empty]")) throw new Error("the drafts are not shown yet");
  return found;
}
