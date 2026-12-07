import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import i18n from "@/i18n";
import "@/i18n/shell";
import { StudioChapterNavigator } from "@/components/outline/studio/StudioChapterNavigator";
import { advanceStudioChoiceAfterDecision, publishStudioChapterNavigation, setStudioFollowLive, useStudioChapterNavigationStore } from "@/outline/studioChapterNavigation";

const BOOK = "navigator-book";
const CHAPTERS = [
  { key: "1", number: 1, title: "Arrival", state: "decided" as const, unresolved: false, drafts: 0 },
  { key: "2", number: 2, title: "Door", state: "active" as const, unresolved: true, drafts: 2 },
  { key: "3", number: 3, title: "Room", state: "waiting" as const, unresolved: true, drafts: 1 },
  { key: "4", number: 4, title: "Old", state: "untouched" as const, unresolved: false, drafts: 0 },
  { key: "5", number: 5, title: "Bell", state: "queued" as const, unresolved: true, drafts: 1 },
  { key: "6", number: 6, title: "Tide", state: "pending" as const, unresolved: true, drafts: 2 },
  { key: "7", number: 7, title: "Wall", state: "decided" as const, unresolved: false, drafts: 0 },
];

function page(path = `/app/books/${BOOK}/planning/studio`) {
  return render(<MemoryRouter initialEntries={[path]}><StudioChapterNavigator /></MemoryRouter>);
}

beforeEach(async () => {
  useStudioChapterNavigationStore.setState({ books: {} });
  publishStudioChapterNavigation(BOOK, CHAPTERS);
  await i18n.changeLanguage("en");
});
afterEach(async () => {
  cleanup();
  useStudioChapterNavigationStore.setState({ books: {} });
  await i18n.changeLanguage("en");
});

describe("Studio chapter navigator", () => {
  it("lives only in the Studio and exposes every state with accessible names", () => {
    const other = page(`/app/books/${BOOK}/planning`);
    expect(screen.queryByLabelText("Open Studio chapter navigator")).not.toBeInTheDocument();
    other.unmount();
    page();
    fireEvent.click(screen.getByRole("button", { name: "Open Studio chapter navigator" }));
    expect(screen.getByRole("region", { name: "Studio chapter navigation" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^2 · Door · The Director is working on it$/ })).toHaveAttribute("data-state", "active");
    expect(screen.getByRole("button", { name: /^3 · Room · Waits for you$/ })).toHaveAttribute("data-state", "waiting");
    expect(screen.getByRole("button", { name: /^4 · Old · No draft$/ })).toHaveAttribute("data-state", "untouched");
    expect(screen.getByRole("button", { name: /^5 · Bell · Queued for the Director$/ })).toHaveAttribute("data-state", "queued");
    expect(screen.getByRole("button", { name: /^6 · Tide · To decide$/ })).toHaveAttribute("data-state", "pending");
    expect(screen.getByRole("button", { name: /^7 · Wall · Drafts decided$/ })).toHaveAttribute("data-state", "decided");
  });

  it("says how many chapters are decided of those that had drafts, and what each kind of dot means, with how many there are", () => {
    page();
    fireEvent.click(screen.getByRole("button", { name: "Open Studio chapter navigator" }));
    const panel = screen.getByRole("region", { name: "Studio chapter navigation" });
    // Seven chapters, one never had a draft: two of the six are decided.
    expect(panel.querySelector("[data-studio-chapter-progress]")).toHaveTextContent("Drafts decided: 2 of 6");
    const legend = within(panel).getByRole("list", { name: "What the dots say" });
    expect([...legend.querySelectorAll("[data-legend-state]")].map((item) => [item.getAttribute("data-legend-state"), item.textContent])).toEqual([
      ["active", "The Director is working on it1"],
      ["queued", "Queued for the Director1"],
      ["waiting", "Waits for you1"],
      ["pending", "To decide1"],
      ["decided", "Drafts decided2"],
      ["untouched", "No draft1"],
    ]);
    // Each dot shows its chapter's number, drawn so that it can be read on its fill (never the fill's own colour), with a symbol where the state has one.
    const decided = panel.querySelector("[data-studio-chapter-dot='1'] > span")!;
    expect(decided).toHaveTextContent("1");
    expect(decided.className).toMatch(/text-white/);
    expect(decided.className).not.toMatch(/bg-current/);
    expect(panel.querySelector("[data-studio-chapter-dot='3'] > span")?.className).not.toMatch(/rotate-45/);
    expect(panel.querySelector("[data-studio-chapter-dot='1'] svg")).not.toBeNull();
  });

  it("changes the dots and the count as soon as the values do, without moving the author's view", () => {
    page();
    fireEvent.click(screen.getByRole("button", { name: "Open Studio chapter navigator" }));
    fireEvent.click(screen.getByRole("button", { name: /^6 · Tide/ }));
    fireEvent.click(screen.getByRole("button", { name: "Open Studio chapter navigator" }));
    act(() => publishStudioChapterNavigation(BOOK, CHAPTERS.map((chapter) => (chapter.key === "6" || chapter.key === "3" ? { ...chapter, state: "decided" as const, unresolved: false, drafts: 0 } : chapter))));
    const panel = screen.getByRole("region", { name: "Studio chapter navigation" });
    expect(panel.querySelector("[data-studio-chapter-progress]")).toHaveTextContent("Drafts decided: 4 of 6");
    expect(within(panel).getByRole("button", { name: /^6 · Tide · Drafts decided$/ })).toHaveAttribute("aria-current", "true");
    expect(useStudioChapterNavigationStore.getState().books[BOOK]).toMatchObject({ view: "one", selectedKey: "6" });
  });

  it("switches views, navigates and preserves navigation preferences while values refresh", () => {
    page();
    fireEvent.click(screen.getByRole("button", { name: "Open Studio chapter navigator" }));
    fireEvent.click(screen.getByRole("button", { name: /2 · Door/ }));
    expect(useStudioChapterNavigationStore.getState().books[BOOK]).toMatchObject({ view: "one", selectedKey: "2" });
    fireEvent.click(screen.getByRole("button", { name: "Open Studio chapter navigator" }));
    fireEvent.click(screen.getByLabelText("Follow live through Director decisions"));
    act(() => publishStudioChapterNavigation(BOOK, [...CHAPTERS]));
    expect(useStudioChapterNavigationStore.getState().books[BOOK]).toMatchObject({ view: "one", selectedKey: "2", followLive: true });
    act(() => advanceStudioChoiceAfterDecision(BOOK));
    expect(useStudioChapterNavigationStore.getState().books[BOOK].selectedKey).toBe("2");
  });

  it("uses 44px controls, a mobile drawer and reduced-motion-safe decoration in both languages", async () => {
    page();
    const launcher = screen.getByRole("button", { name: "Open Studio chapter navigator" });
    expect(launcher).toHaveClass("min-h-11", "min-w-11");
    fireEvent.click(launcher);
    const panel = screen.getByRole("region", { name: "Studio chapter navigation" });
    expect(panel).toHaveClass("fixed", "motion-safe:animate-in", "motion-safe:fade-in");
    for (const button of panel.querySelectorAll("button")) expect(button.className).toMatch(/min-h-11|h-11|h-12/);
    // The dot the Director works on pulses only for whoever did not ask for less motion.
    expect(panel.querySelector("[data-studio-chapter-dot='2'] > span")?.className).toMatch(/motion-safe:animate-pulse/);
    expect(panel.querySelector("[data-studio-chapter-dot='2'] > span")?.className).not.toMatch(/(^|\s)animate-pulse/);
    await act(() => i18n.changeLanguage("it"));
    expect(screen.getByRole("button", { name: "Chiudi il navigatore dei capitoli dello Studio" })).toBeInTheDocument();
    expect(screen.getByLabelText("Vista dei capitoli")).toBeInTheDocument();
    expect(panel.querySelector("[data-studio-chapter-progress]")).toHaveTextContent("Bozze decise: 2 di 6");
    expect(screen.getByRole("button", { name: /^2 · Door · Il Direttore ci lavora$/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^3 · Room · Aspetta te$/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^6 · Tide · Da decidere$/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^7 · Wall · Bozze decise$/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^4 · Old · Nessuna bozza$/ })).toBeInTheDocument();
  });

  it("the public actions find the next unresolved choice and can turn Follow live off", () => {
    setStudioFollowLive(BOOK, true);
    act(() => advanceStudioChoiceAfterDecision(BOOK));
    expect(useStudioChapterNavigationStore.getState().books[BOOK]).toMatchObject({ selectedKey: "2", view: "one", followLive: true });
    setStudioFollowLive(BOOK, false);
    act(() => advanceStudioChoiceAfterDecision(BOOK));
    expect(useStudioChapterNavigationStore.getState().books[BOOK].revision).toBe(1);
  });
});
