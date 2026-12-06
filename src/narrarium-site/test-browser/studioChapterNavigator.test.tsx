import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import i18n from "@/i18n";
import "@/i18n/shell";
import { StudioChapterNavigator } from "@/components/outline/studio/StudioChapterNavigator";
import { advanceStudioChoiceAfterDecision, publishStudioChapterNavigation, setStudioFollowLive, useStudioChapterNavigationStore } from "@/outline/studioChapterNavigation";

const BOOK = "navigator-book";
const CHAPTERS = [
  { key: "1", number: 1, title: "Arrival", state: "decided" as const, unresolved: false },
  { key: "2", number: 2, title: "Door", state: "active" as const, unresolved: true },
  { key: "3", number: 3, title: "Room", state: "waiting" as const, unresolved: true },
  { key: "4", number: 4, title: "Old", state: "untouched" as const, unresolved: false },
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
    expect(screen.getByRole("button", { name: /2 · Door · Director is active/ })).toHaveAttribute("data-state", "active");
    expect(screen.getByRole("button", { name: /3 · Room · waiting for you/ })).toHaveAttribute("data-state", "waiting");
    expect(screen.getByRole("button", { name: /4 · Old · old or untouched/ })).toHaveAttribute("data-state", "untouched");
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
    await act(() => i18n.changeLanguage("it"));
    expect(screen.getByRole("button", { name: "Chiudi il navigatore dei capitoli dello Studio" })).toBeInTheDocument();
    expect(screen.getByLabelText("Vista dei capitoli")).toBeInTheDocument();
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
