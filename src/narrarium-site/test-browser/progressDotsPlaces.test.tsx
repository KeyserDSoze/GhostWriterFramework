import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ runtime: null as unknown as ReturnType<typeof import("./helpers/quickCommands").makeRuntime>, save: vi.fn(async () => true) }));

vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: async () => mocks.runtime }));
vi.mock("@/drive/useSettings", () => ({ useSettings: () => ({ save: mocks.save }) }));

import i18n from "@/i18n";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { AutopilotDock } from "@/components/autopilot/AutopilotDock";
import { BookCard } from "@/components/autopilot/hub/BookCard";
import { useAutopilotStore } from "@/autopilot/store";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS } from "@/types/settings";
import { longPlan } from "./helpers/autopilotFixtures";
import { runningStep, seedRun } from "./helpers/autopilotBand";
import { LOCAL_BOOK, makeRuntime, t } from "./helpers/quickCommands";

const LIVE = runningStep("write", "Writing scene 2 of chapter 5", { chapterNumber: 5, sceneNumber: 2 });

beforeAll(async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  await loadAutopilotTranslations();
});
beforeEach(async () => {
  await i18n.changeLanguage("en");
  mocks.runtime = makeRuntime();
});
afterEach(async () => {
  cleanup();
  useAutopilotStore.setState({ views: {}, summaries: {}, live: {}, feed: [], dockOpen: false, pageDockOpen: false, dockTab: "live", dockFocusBook: null, whereIntent: null });
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  await i18n.changeLanguage("en");
});

describe("the dots in the mini-player of the dock", () => {
  it("draws the writing of the book tiny, with the chapter that is written now, under the bars", () => {
    seedRun({ status: "running", running: true, dockOpen: true, chapters: longPlan(12, 4), live: { activity: LIVE, characters: 0, preview: "" } });
    useAutopilotStore.setState({ dockTab: "book" });
    render(<MemoryRouter initialEntries={["/app/books/book-1"]}><AutopilotDock /></MemoryRouter>);
    const panel = screen.getByRole("region", { name: t("autopilot.dockTitle") });
    const strip = panel.querySelector("[data-dots-strip]") as HTMLElement;
    expect(strip).not.toBeNull();
    expect(strip.getAttribute("data-dots-strip")).toBe("writing");
    const picture = within(strip).getByRole("img");
    expect(picture.getAttribute("aria-label")).toContain("Writing: 12 chapters.");
    const marks = Array.from(picture.querySelectorAll("[data-dot-tiny]")).map((dot) => dot.getAttribute("data-dot-tiny"));
    expect(marks.slice(0, 5)).toEqual(["done", "done", "done", "done", "working"]);
    expect(marks.slice(5).every((mark) => mark === "todo")).toBe(true);
  });

  it("says it in Italian", async () => {
    await i18n.changeLanguage("it");
    seedRun({ status: "running", running: true, dockOpen: true, chapters: longPlan(12, 4), live: { activity: LIVE, characters: 0, preview: "" } });
    useAutopilotStore.setState({ dockTab: "book" });
    render(<MemoryRouter initialEntries={["/app/books/book-1"]}><AutopilotDock /></MemoryRouter>);
    expect(document.querySelector("[data-dots-strip]")?.textContent).toContain("Scrittura");
  });
});

describe("the dots on the card of a book", () => {
  it("draws the object the autopilot is on, small, in the card", async () => {
    seedRun({ status: "paused", chapters: longPlan(12, 4) });
    render(<MemoryRouter><BookCard book={LOCAL_BOOK} /></MemoryRouter>);
    const strip = await screen.findByRole("img", { name: /Writing: 12 chapters/ });
    expect(strip.querySelectorAll("[data-dot-tiny]")).toHaveLength(12);
  });
});
