import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createAutopilotState, summarizeAutopilotState, type AutopilotEditorial, type AutopilotState } from "narrarium-engine";

const mocks = vi.hoisted(() => ({ book: null as unknown, runtime: null as unknown as ReturnType<typeof import("./helpers/quickCommands").makeRuntime>, toast: vi.fn(), save: vi.fn(async () => true) }));

vi.mock("@/hooks/useBookStructure", () => ({ useBookStructure: () => ({ book: mocks.book, structure: undefined, loading: false, error: undefined, reload: vi.fn() }) }));
vi.mock("@/github/useWorkingBranch", () => ({ useWorkingBranch: () => ({ branch: "main", ready: true, ensuring: false, error: null }) }));
vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: async () => mocks.runtime }));
vi.mock("@/drive/useSettings", () => ({ useSettings: () => ({ save: mocks.save }) }));
vi.mock("@/components/ui/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }), toast: mocks.toast }));

import i18n from "@/i18n";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { AutopilotDock } from "@/components/autopilot/AutopilotDock";
import { QuickCommands } from "@/components/autopilot/QuickCommands";
import { HubStatus } from "@/components/autopilot/hub/BookCard";
import { AutopilotPage } from "@/pages/AutopilotPage";
import { AutopilotHubPage } from "@/pages/AutopilotHubPage";
import { emptyView, useAutopilotStore } from "@/autopilot/store";
import { editorialReady, finishedRounds, studioResultHref } from "@/autopilot/editorialRound";
import { presentFeedEvent } from "@/autopilot/format";
import { LastDone } from "@/components/autopilot/live/LastDone";
import { useSettingsStore } from "@/store/settingsStore";
import { useUiStore } from "@/store/uiStore";
import { DEFAULT_SETTINGS } from "@/types/settings";
import { accessibilityProblems } from "./helpers/a11y";
import { waitingPlanningOf } from "./helpers/autopilotFixtures";
import { activityOf, seedRun, stubWidth } from "./helpers/autopilotBand";
import { LOCAL_BOOK, T0, makeRuntime, openMenu, quickName, t } from "./helpers/quickCommands";

// When a loop ends the autopilot stops on purpose. The page must not say «Paused» and offer «Resume» as the main thing, as if it waited for a human check: it says the round is
// finished, sends the author to the Studio to see the result, and keeps «Resume the autopilot» for after the drafts are decided.

const STUDIO_RESULT = "/app/books/book-1/planning/studio#synopsis-drafts";
const done = (patch: Partial<AutopilotEditorial["done"][number]> = {}): AutopilotEditorial["done"][number] => ({ runId: "run-000000000001", status: "approved", at: T0, scope: "Chapter 5: The harbour", preset: "chapter-design", ...patch });
const editorial = (entries: AutopilotEditorial["done"], patch: Partial<AutopilotEditorial> = {}): AutopilotEditorial => ({ runs: [], done: entries, purpose: "run", startedAt: T0, cursor: 0, ...patch });
const ONE = editorial([done()]);
const MESSAGE = "The run on “Chapter 5: The harbour” is over: the proposals wait for you in the Studio, next to the active version. 1 approved by the Director.";

const seed = (statePatch: Partial<AutopilotState> = { editorial: ONE, message: MESSAGE }, extra: Parameters<typeof seedRun>[0] = {}) => seedRun({ status: "paused", ...extra, statePatch });

function Page() {
  return (
    <MemoryRouter initialEntries={["/app/books/book-1/autopilot"]}>
      <Routes>
        <Route path="/app/books/:bookId/autopilot" element={<AutopilotPage />} />
        <Route path="/app/books/:bookId/planning/studio" element={<p>The Studio page</p>} />
      </Routes>
    </MemoryRouter>
  );
}

const bandOf = () => document.querySelector<HTMLElement>("[data-autopilot-band]") as HTMLElement;
const pillOf = (root: ParentNode = bandOf()) => root.querySelector<HTMLElement>("[data-band-status]") as HTMLElement;

beforeAll(async () => {
  await loadAutopilotTranslations();
});

beforeEach(async () => {
  await i18n.changeLanguage("en");
  mocks.runtime = { ...makeRuntime(), readProposalsResolution: vi.fn(async () => undefined), resolveProposals: vi.fn(async () => undefined), cancelProposalsResolution: vi.fn(async () => undefined) } as never;
  mocks.book = LOCAL_BOOK;
  mocks.toast.mockReset();
});

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  useAutopilotStore.setState({ views: {}, summaries: {}, live: {}, feed: [], dockOpen: false, dockTab: "live", whereIntent: null, server: { status: "disabled", info: null, message: null, books: [], updates: null, connection: null } });
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  useUiStore.setState({ autopilotText: "full" });
  await i18n.changeLanguage("en");
});

describe("what the model says", () => {
  it("knows the round that ended from every other pause, and from a run that goes on", () => {
    const state = (editorialPart: AutopilotEditorial | undefined) => ({ editorial: editorialPart }) as Pick<AutopilotState, "editorial">;
    expect(editorialReady(state(ONE), "paused")).toBe(true);
    expect(editorialReady(state(ONE), "running")).toBe(false);
    expect(editorialReady(state(editorial([done()], { runs: ["run-000000000002"] })), "paused")).toBe(false);
    expect(editorialReady(state(undefined), "paused")).toBe(false);
  });

  it("goes to the drafts of the Synopsis in the Studio of the book, by the id of their section", () => {
    expect(studioResultHref("book-1")).toBe(STUDIO_RESULT);
    expect(studioResultHref("a b")).toBe("/app/books/a%20b/planning/studio#synopsis-drafts");
  });

  it("lists the runs that ended with what they were about and how they ended, and reads a record without a scope (an older engine) as one", () => {
    expect(finishedRounds(editorial([done(), done({ runId: "run-000000000002", status: "needs_human", scope: undefined, preset: undefined })]))).toEqual([
      { runId: "run-000000000001", scope: "Chapter 5: The harbour", preset: "chapter-design", status: "approved" },
      { runId: "run-000000000002", scope: null, preset: null, status: "needs_human" },
    ]);
    expect(finishedRounds(undefined)).toEqual([]);
  });
});

describe.each([
  ["en", "Round finished", "Paused"],
  ["it", "Giro finito", "In pausa"],
] as const)("the state of a book whose editorial round is over, on the page (%s)", (language, finished, paused) => {
  beforeEach(async () => {
    await i18n.changeLanguage(language);
  });

  it.each([[1000, "wide"], [700, "tabs"], [390, "compact"]] as const)("is a state of its own, never «Paused», at %i px (the %s layout): with a check icon, in the tone of a success", (width, _layout) => {
    stubWidth(width);
    seed();
    render(<Page />);
    const pill = pillOf();
    expect(pill).toHaveTextContent(finished);
    expect(pill).not.toHaveTextContent(paused);
    expect(pill).toHaveAttribute("data-round-finished");
    expect(pill.className).toContain("emerald");
    expect(pill.className).not.toMatch(/sky|amber/);
    // The icon is a decoration: the words say it, and a screen reader is told that the autopilot is stopped.
    expect(pill.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(pill).toHaveTextContent(t("autopilot.roundDone.statusStopped"));
  });

  it("is still «" + paused + "» for a pause that is not the end of a round, with the look of a pause: no editorial part, runs still to do, a pause of the author", () => {
    for (const patch of [{ message: "Paused after chapter 2." }, { editorial: editorial([done()], { runs: ["run-000000000002"] }) }] as Array<Partial<AutopilotState>>) {
      seed(patch);
      const view = render(<Page />);
      expect(pillOf()).toHaveTextContent(paused);
      expect(pillOf()).not.toHaveAttribute("data-round-finished");
      expect(pillOf().className).toContain("sky");
      view.unmount();
      cleanup();
    }
  });

  it("is «Running», as ever, once the autopilot is resumed: the record of the round does not hold the pill back", () => {
    seed({ editorial: ONE }, { status: "running", running: true });
    render(<Page />);
    expect(pillOf()).toHaveTextContent(t("autopilot.status.running"));
    expect(pillOf()).not.toHaveAttribute("data-round-finished");
  });
});

describe("what the band says is the real next step", () => {
  it.each([[1000, "wide"], [700, "tabs"], [390, "compact"]] as const)("says it in one line at %i px (the %s layout), and not the engine's message again", (width, _layout) => {
    stubWidth(width);
    seed();
    render(<Page />);
    const next = bandOf().querySelector<HTMLElement>("[data-band-next]");
    expect(next).toHaveTextContent(t("autopilot.roundDone.next"));
    expect(t("autopilot.roundDone.next")).toMatch(/Studio/);
    expect(t("autopilot.roundDone.next")).toMatch(/on purpose/);
    expect(bandOf().querySelector("[data-band-message]")).toBeNull();
  });

  it("is not there for any other pause, which keeps its message", () => {
    seed({ message: "Paused after chapter 2." });
    render(<Page />);
    expect(bandOf().querySelector("[data-band-next]")).toBeNull();
    expect(bandOf().querySelector("[data-band-message]")).toHaveTextContent("Paused after chapter 2.");
  });

  it("is said in Italian", async () => {
    await i18n.changeLanguage("it");
    seed();
    render(<Page />);
    expect(bandOf().querySelector("[data-band-next]")).toHaveTextContent("Il giro è finito e l'autopilot si è fermato apposta. Prossimo passo: guarda il risultato nello Studio, poi riprendi l'autopilot quando vuoi.");
  });
});

describe.each(["page", "dock", "hub"] as const)("the main action of the quick commands (%s)", (variant) => {
  function bar(initial = "/app/books/book-1/autopilot") {
    return render(
      <MemoryRouter initialEntries={[initial]}>
        <Routes>
          <Route path="/app/books/:bookId/planning/studio" element={<p>The Studio page</p>} />
          <Route path="*" element={<QuickCommands bookId="book-1" variant={variant} />} />
        </Routes>
      </MemoryRouter>,
    );
  }
  const name = (label: string) => quickName(label, variant === "dock" ? "dock" : "page");

  it("is «See the result in the Studio», a link to the drafts of the Synopsis, and the first thing of the bar", async () => {
    seed();
    bar();
    const link = screen.getByRole("link", { name: name(t("autopilot.roundDone.studio")) });
    expect(link).toHaveAttribute("href", STUDIO_RESULT);
    expect(link).toHaveTextContent("See the result in the Studio");
    // It has the colour of the main action; «Resume» has not.
    expect(link.className).toContain("bg-primary");
    expect(link.className).toContain("[@media(pointer:coarse)]:min-h-11");
    const group = screen.getByRole("group", { name: t("autopilot.quick.groupLabel", { context: variant === "dock" ? t("autopilot.quick.contextDock", { book: LOCAL_BOOK.name, panel: t("autopilot.dockTitle") }) : LOCAL_BOOK.name }) });
    expect(group.querySelector("a, button")).toBe(link);
    fireEvent.click(link);
    expect(await screen.findByText("The Studio page")).toBeInTheDocument();
  });

  it("makes «Resume» a button without the colour of the main action, says what it does, and ties the words to it", async () => {
    seed();
    bar();
    const resume = screen.getByRole("button", { name: name(t("autopilot.roundDone.resume")) });
    expect(resume).toHaveTextContent("Resume the autopilot");
    expect(resume.className).toContain("border-input");
    expect(resume.className).not.toContain("bg-primary");
    expect(resume.className).toContain("[@media(pointer:coarse)]:h-11");
    expect(resume).toHaveAccessibleDescription(t("autopilot.roundDone.resumeHint"));
    expect(t("autopilot.roundDone.resumeHint")).toMatch(/does not finish or decide anything of the round/);
    const hint = document.getElementById(resume.getAttribute("aria-describedby")!.split(" ")[0]!)!;
    expect(hint).toHaveTextContent(t("autopilot.roundDone.resumeHint"));
    expect(hint.className).toMatch(/\btext-xs\b/);
    // The plain «Resume» is not on the bar any more.
    expect(screen.queryByRole("button", { name: name(t("autopilot.actions.resume")) })).not.toBeInTheDocument();
    fireEvent.click(resume);
    await waitFor(() => expect(mocks.runtime.start).toHaveBeenCalledWith("book-1"));
  });

  it("keeps the menu «Run» of the stopped autopilot", () => {
    seed();
    bar();
    const menu = screen.getByRole("button", { name: name(t("autopilot.quick.run.menu")) });
    openMenu(menu);
    expect(screen.getByRole("menuitem", { name: t("autopilot.quick.run.step") })).toBeInTheDocument();
    expect(menu.className).toContain("[@media(pointer:coarse)]:h-11");
  });

  it("is as ever for an ordinary pause: «Resume» is the main action, there is no link to the result and no words about a round", () => {
    seed({ message: "Paused after chapter 2." });
    bar();
    const resume = screen.getByRole("button", { name: name(t("autopilot.actions.resume")) });
    expect(resume.className).toContain("bg-primary");
    expect(screen.queryByRole("link", { name: new RegExp(t("autopilot.roundDone.studio")) })).not.toBeInTheDocument();
    expect(screen.queryByText(t("autopilot.roundDone.resumeHint"))).not.toBeInTheDocument();
  });

  it("does not take the lead from a plan that waits for the author to approve it: that is what the autopilot asks first", () => {
    seed({ editorial: ONE, planning: waitingPlanningOf() });
    bar();
    expect(screen.getByRole("button", { name: name(t("autopilot.actions.approvePlan")) })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: new RegExp(t("autopilot.roundDone.studio")) })).not.toBeInTheDocument();
    expect(screen.queryByText(t("autopilot.roundDone.resumeHint"))).not.toBeInTheDocument();
  });

  it("says all of it in Italian", async () => {
    await i18n.changeLanguage("it");
    seed();
    bar();
    expect(screen.getByRole("link", { name: name("Guarda il risultato nello Studio") })).toHaveAttribute("href", STUDIO_RESULT);
    const resume = screen.getByRole("button", { name: name("Riprendi l'autopilot") });
    expect(resume).toHaveAccessibleDescription("Prosegue con il libro (le fasi del suo piano) dopo che hai deciso le bozze. Non chiude né decide nulla del giro.");
  });

  it("is held back as the bar always is while the book has no AI model to run with: the link to the result is not", () => {
    seed();
    useSettingsStore.setState((store) => ({ settings: { ...store.settings, aiIntegrations: [] } }));
    bar();
    expect(screen.getByRole("button", { name: name(t("autopilot.roundDone.resume")) })).toBeDisabled();
    expect(screen.getByRole("link", { name: name(t("autopilot.roundDone.studio")) })).toHaveAttribute("href", STUDIO_RESULT);
  });
});

describe("on the page of the autopilot: the whole screen", () => {
  it("has the pill, the line of the next step, the link to the result as the main action and «Resume the autopilot» as the other, and nothing the keyboard or a reader cannot name", () => {
    seed();
    render(<Page />);
    const band = bandOf();
    expect(pillOf()).toHaveTextContent("Round finished");
    expect(within(band).getAllByRole("link", { name: new RegExp(t("autopilot.roundDone.studio")) })).toHaveLength(1);
    expect(within(band).getByRole("button", { name: new RegExp(t("autopilot.roundDone.resume")) })).toBeInTheDocument();
    // What this change draws is named and described as it should be (the rest of the page has its own tests).
    expect(accessibilityProblems(band)).toEqual([]);
    expect(accessibilityProblems(document.querySelector("[data-autopilot-alerts]") as HTMLElement)).toEqual([]);
  });
});

describe("in the live panel", () => {
  it("says «Round finished» in the pill of the book, and the next step in a line, and leads to the result", () => {
    seed({ editorial: ONE }, { dockOpen: true });
    useAutopilotStore.setState({ dockTab: "book" });
    render(<MemoryRouter initialEntries={["/app/books/book-1"]}><AutopilotDock /></MemoryRouter>);
    const panel = screen.getByRole("region", { name: t("autopilot.dockTitle") });
    expect(pillOf(panel)).toHaveTextContent("Round finished");
    expect(pillOf(panel)).not.toHaveTextContent("Paused");
    expect(panel.querySelector("[data-band-next]")).toHaveTextContent(t("autopilot.roundDone.next"));
    expect(within(panel).getByRole("link", { name: quickName(t("autopilot.roundDone.studio"), "dock") })).toHaveAttribute("href", STUDIO_RESULT);
    expect(accessibilityProblems(panel)).toEqual([]);
  });
});

describe("on the page of every book", () => {
  const harbor = { ...LOCAL_BOOK };

  function seedHub(editorialPart: AutopilotEditorial | undefined) {
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [harbor], aiIntegrations: [{ id: "ai-1" } as never] } });
    const state = { ...createAutopilotState(new Date(T0)), phase: "write", status: "paused", updatedAt: T0, ...(editorialPart ? { editorial: editorialPart } : {}) } as AutopilotState;
    const summary = summarizeAutopilotState(state);
    useAutopilotStore.setState({ views: { [harbor.id]: { ...emptyView(harbor.id), snapshot: { bookId: harbor.id, state, summary, activities: [], live: null, running: false, host: null } } }, summaries: { [harbor.id]: summary }, live: {}, feed: [] });
  }
  const hub = () => render(<MemoryRouter initialEntries={["/app/autopilot"]}><Routes><Route path="/app/autopilot" element={<AutopilotHubPage />} /><Route path="*" element={<p>Elsewhere</p>} /></Routes></MemoryRouter>);

  it("has the card of the book say «Round finished», say the next step, and lead to the result with «Resume the autopilot» as the other action", () => {
    seedHub(ONE);
    hub();
    const card = screen.getByRole("article", { name: harbor.name });
    expect(within(card).getByText("Round finished")).toBeInTheDocument();
    expect(within(card).queryByText("Paused")).not.toBeInTheDocument();
    expect(card.querySelector("[data-hub-state]")).toHaveAttribute("data-hub-state", "roundDone");
    expect(card.querySelector("[data-hub-next]")).toHaveTextContent(t("autopilot.roundDone.next"));
    expect(within(card).getByRole("link", { name: quickName(t("autopilot.roundDone.studio")) })).toHaveAttribute("href", STUDIO_RESULT);
    expect(within(card).getByRole("button", { name: quickName(t("autopilot.roundDone.resume")) })).toHaveClass("border-input");
  });

  it("keeps «Paused» and its «Resume» for a book that is only paused", () => {
    seedHub(undefined);
    hub();
    const card = screen.getByRole("article", { name: harbor.name });
    expect(within(card).getByText("Paused")).toBeInTheDocument();
    expect(card.querySelector("[data-hub-next]")).toBeNull();
    expect(within(card).getByRole("button", { name: quickName(t("autopilot.actions.resume")) })).toBeEnabled();
  });

  it("says the state in Italian, with the check icon of a success", async () => {
    await i18n.changeLanguage("it");
    render(<HubStatus state="roundDone" />);
    const pill = document.querySelector<HTMLElement>("[data-hub-state]")!;
    expect(pill).toHaveTextContent("Giro finito");
    expect(pill.className).toContain("emerald");
    expect(pill.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });
});

describe("while the book is being worked on", () => {
  it("does not offer the result as the main action to an autopilot that runs: it has its pause and its stop", async () => {
    seed({ editorial: ONE }, { status: "running", running: true });
    render(<MemoryRouter><QuickCommands bookId="book-1" variant="page" /></MemoryRouter>);
    await waitFor(() => expect(screen.getByRole("button", { name: quickName(t("autopilot.actions.pause")) })).toBeInTheDocument());
    expect(screen.queryByRole("link", { name: new RegExp(t("autopilot.roundDone.studio")) })).not.toBeInTheDocument();
    act(() => undefined);
  });
});

describe("the feed and the list of what was done", () => {
  const ended = (code?: string) => ({ type: "run-ended", runId: "run-1", bookId: "book-1", at: T0, seq: 1, status: "paused", message: MESSAGE, ...(code ? { code } : {}) }) as never;
  const say = i18n.t.bind(i18n) as never;

  it("says «Round finished», in the tone of a success, in the feed when the autopilot stopped at the end of a round, and «Paused» for any other pause", () => {
    expect(presentFeedEvent(say, ended("editorialReady"))).toMatchObject({ tone: "ok", text: "Autopilot: Round finished", detail: MESSAGE });
    expect(presentFeedEvent(say, ended("chapterPause"))).toMatchObject({ tone: "info", text: "Autopilot: Paused" });
    expect(presentFeedEvent(say, ended())).toMatchObject({ tone: "info", text: "Autopilot: Paused" });
  });

  it("says «Giro finito» in the feed, in Italian", async () => {
    await i18n.changeLanguage("it");
    expect(presentFeedEvent(say, ended("editorialReady"))).toMatchObject({ text: "Autopilot: Giro finito" });
    expect(presentFeedEvent(say, ended("chapterPause"))).toMatchObject({ text: "Autopilot: In pausa" });
  });

  it("lists the steps of a round by the run they were about and what they did, and the last one says that the round finished, instead of three identical lines", () => {
    const step = (index: number, title: string) => activityOf("editorial", { id: `editorial-${index}`, title, endedAt: `2026-11-21T10:0${index}:00.000Z` });
    seed({ editorial: ONE }, { activities: [step(1, "Editorial run on “Chapter 5: The harbour”: round 2, review"), step(2, "Editorial run on “Chapter 5: The harbour”: round 2, the Director decides"), step(3, "Editorial run on “Chapter 5: The harbour”: finished")] });
    render(<MemoryRouter><LastDone bookId="book-1" /></MemoryRouter>);
    const lines = within(screen.getByRole("list", { name: t("autopilot.liveText.lastDone") })).getAllByRole("link").filter((link) => link.hasAttribute("data-last-done-item")).map((link) => link.textContent);
    expect(new Set(lines).size).toBe(3);
    expect(lines[0]).toContain("Editorial run on “Chapter 5: The harbour”: finished");
    expect(lines[1]).toContain("the Director decides");
    expect(lines[2]).toContain("review");
  });
});
