import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AutopilotRuleError, ServerRequestError, serializeOutlineBook, serializeOutlineChapter, type ServerInfo } from "narrarium-engine";
import { MemoryBookStore } from "narrarium-engine/testing";
import { serializeOutlineBrief } from "@/autopilot/outlineBrief";
import { formatWhole } from "@/autopilot/runEstimateFormat";

const mocks = vi.hoisted(() => ({
  book: null as unknown,
  structure: undefined as unknown,
  runtime: null as unknown as Record<string, ReturnType<typeof vi.fn>>,
  local: null as unknown,
  outlineMissing: false,
  toast: vi.fn(),
  save: vi.fn(async () => true),
}));

vi.mock("@/hooks/useBookStructure", () => ({ useBookStructure: () => ({ book: mocks.book, structure: mocks.structure, loading: false, error: undefined, reload: vi.fn() }) }));
vi.mock("@/github/useWorkingBranch", () => ({ useWorkingBranch: () => ({ branch: "main", ready: true, ensuring: false, error: null }) }));
vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: async () => mocks.runtime }));
vi.mock("@/drive/useSettings", () => ({ useSettings: () => ({ save: mocks.save }) }));
vi.mock("@/components/ui/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }), toast: mocks.toast }));
vi.mock("@/autopilot/browserStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/autopilot/browserStore")>()),
  createBrowserBookStore: () => mocks.local,
}));
// The Scaletta is read from the same store the autopilot writes: its brief and its chapter entries.
vi.mock("@/outline/outlineSource", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/outline/outlineSource")>();
  return {
    ...original,
    browserOutlineSource: () => {
      const source = original.storeOutlineSource(mocks.local as never);
      return mocks.outlineMissing ? { ...source, files: async () => { throw new Error("no working copy"); } } : source;
    },
  };
});

import i18n from "@/i18n";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { AutopilotSettingsPage } from "@/pages/AutopilotSettingsPage";
import { emptyView, useAutopilotStore } from "@/autopilot/store";
import { useSettingsStore } from "@/store/settingsStore";
import { triggerCurrentSave, useSaveStore } from "@/store/saveStore";
import { DEFAULT_SETTINGS } from "@/types/settings";
import { runningStep, seedRun } from "./helpers/autopilotBand";
import { SERVER_INFO } from "./helpers/fakeBookServer";
import { GITHUB_BOOK, LOCAL_BOOK, makeRuntime, seedBar, t } from "./helpers/quickCommands";

const ROOT = "/app/books/book-1";
const SETTINGS = `${ROOT}/autopilot/settings`;
const LIVE = runningStep("write", "Writing scene 2 of chapter 5 «Scene 2»", { chapterNumber: 5, sceneNumber: 2 });
const RULES = ["Keep the tone ironic.", "Never name the ledger before chapter 9."];
/** A personal server that announces no feature at all: it is the current one, and the configuration asks nothing of what it announces. */
const PLAIN_SERVER_INFO = { ...SERVER_INFO, features: [] } as ServerInfo;
const IDEA = "A harbor built on glass.";
const SYNOPSIS = "Chapter 1: the wall cracks.\nChapter 2: the council lies.";

function structureOf(patch: Record<string, unknown> = {}) {
  return {
    title: "The Glass Harbor", language: "en", owner: "local", repo: "book-1", defaultBranch: "main", loadedBranch: "main",
    rootFiles: [{ path: "book.md" }, { path: "director.md" }],
    firstClassFiles: [{ path: "evaluation-guidelines.md" }],
    chapters: [{ slug: "001-one", title: "One", paragraphs: [{}] }],
    ghostwriters: [], readerPersonas: [],
    ...patch,
  };
}

/** The Scaletta of the book: its brief, and two chapter entries. */
function scalettaFiles(brief: { idea: string; genre: string; audience: string; wordsPerScene: number; synopsis: string } | null = { idea: IDEA, genre: "mystery", audience: "adults", wordsPerScene: 1400, synopsis: SYNOPSIS }) {
  return {
    ...(brief ? { "outline/book.md": serializeOutlineBook({ body: brief.idea, origin: "author" }), "outline/_brief.md": serializeOutlineBrief({ genre: brief.genre, audience: brief.audience, wordsPerScene: brief.wordsPerScene, synopsis: brief.synopsis }) } : {}),
    "outline/chapters/001.md": serializeOutlineChapter({ number: 1, title: "The wall", origin: "author" }),
    "outline/chapters/002.md": serializeOutlineChapter({ number: 2, title: "The lie", origin: "author" }),
  };
}

function Where() {
  const location = useLocation();
  return <p data-testid="location">{`${location.pathname}${location.hash}`}</p>;
}

function Page({ path = SETTINGS }: { path?: string }) {
  return (
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/app/books/:bookId/autopilot/settings" element={<AutopilotSettingsPage />} />
        <Route path="/app/books/:bookId/autopilot" element={<p>The live page</p>} />
        <Route path="/app/books/:bookId/planning" element={<p>The Planning page</p>} />
      </Routes>
      <Where />
    </MemoryRouter>
  );
}

// The «Pilot plan» (the six stages and their squads) comes after the review: what the autopilot works on, then how it retries and publishes.
const TABS = ["overview", "review", "pilot", "resume", "publishing", "calls", "rules", "profiles", "danger"] as const;
const tabLabel = (key: string) => t(key === "calls" ? "autopilot.callsSettings.tab" : `autopilot.config.tabs.${key}`);
const tab = (key: string) => screen.getByRole("tab", { name: tabLabel(key) });
const choose = (key: string) => fireEvent.click(tab(key));
const panel = (key: string) => document.getElementById(`autopilot-panel-${key}`) as HTMLElement;
const bar = () => document.querySelector<HTMLElement>("[data-autopilot-bar]") as HTMLElement;
const field = (key: string) => screen.getByLabelText(t(key)) as HTMLInputElement;
/** What a person does: the field gets every keystroke, then loses the focus. */
function type(input: HTMLInputElement | HTMLTextAreaElement, text: string) {
  fireEvent.change(input, { target: { value: text } });
  fireEvent.blur(input);
}

beforeAll(async () => {
  await loadAutopilotTranslations();
});

beforeEach(async () => {
  await i18n.changeLanguage("en");
  mocks.runtime = {
    ...makeRuntime(),
    configure: vi.fn(async () => undefined),
    reset: vi.fn(async () => undefined),
    updateRule: vi.fn(async () => undefined),
    removeRule: vi.fn(async () => undefined),
  };
  mocks.book = LOCAL_BOOK;
  mocks.structure = structureOf();
  mocks.outlineMissing = false;
  mocks.local = new MemoryBookStore({ "director.md": "---\nname: Ada\n---\nThe vision.\n", ...scalettaFiles() });
  mocks.toast.mockReset();
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  useAutopilotStore.setState({ views: {}, summaries: {}, live: {}, feed: [], dockOpen: false, pageDockOpen: false, dockTab: "live", whereIntent: null, server: { status: "disabled", info: null, message: null, books: [], updates: null, connection: null } });
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  useSaveStore.setState({ current: null, parts: {} });
  await i18n.changeLanguage("en");
});

describe("the configuration of the autopilot", () => {
  it("is a page of its own with a title, and a way back to what is happening", () => {
    seedRun({ status: "paused" });
    render(<Page />);
    expect(screen.getByRole("heading", { level: 1, name: t("autopilot.config.title") })).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: t("nav.autopilotLive") })[0]).toHaveAttribute("href", `${ROOT}/autopilot`);
  });

  it("has its parts as tabs of one tablist, the overview first, and the panel of each is labelled by its tab", () => {
    mocks.book = GITHUB_BOOK;
    seedRun({ book: GITHUB_BOOK, status: "paused" });
    render(<Page />);
    const tabs = within(screen.getByRole("tablist")).getAllByRole("tab");
    expect(tabs.map((element) => element.textContent)).toEqual(TABS.map((key) => tabLabel(key)));
    expect(tab("overview")).toHaveAttribute("aria-selected", "true");
    expect(tab("review")).toHaveAttribute("aria-selected", "false");
    expect(screen.getByRole("tabpanel", { name: t("autopilot.config.tabs.overview") })).toBe(panel("overview"));
    expect(screen.getAllByRole("tab", { selected: true })).toHaveLength(1);
  });

  it("moves between the tabs with the arrow keys, Home and End, and only the selected tab is in the tab order", () => {
    seedRun({ status: "paused" });
    render(<Page />);
    tab("overview").focus();
    fireEvent.keyDown(tab("overview"), { key: "ArrowRight" });
    expect(tab("review")).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(tab("review"));
    expect(tab("review")).toHaveAttribute("tabindex", "0");
    expect(tab("overview")).toHaveAttribute("tabindex", "-1");
    fireEvent.keyDown(tab("review"), { key: "ArrowLeft" });
    expect(document.activeElement).toBe(tab("overview"));
    fireEvent.keyDown(tab("overview"), { key: "ArrowLeft" });
    expect(document.activeElement, "the first wraps to the last").toBe(tab("danger"));
    fireEvent.keyDown(tab("danger"), { key: "ArrowRight" });
    expect(document.activeElement, "the last wraps to the first").toBe(tab("overview"));
    fireEvent.keyDown(tab("overview"), { key: "End" });
    expect(tab("danger")).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(tab("danger"), { key: "Home" });
    expect(tab("overview")).toHaveAttribute("aria-selected", "true");
  });

  it("keeps what was typed in a tab when another tab is shown, and draws only the selected panel", () => {
    seedRun({ status: "paused" });
    render(<Page />);
    choose("review");
    type(field("autopilot.setup.maxReaders"), "7");
    choose("publishing");
    expect(panel("review")).not.toBeVisible();
    choose("review");
    expect(field("autopilot.setup.maxReaders")).toHaveValue(7);
  });

  it("opens the tab that holds a part the link points at: the rules and the estimate", () => {
    seedRun({ status: "paused", statePatch: { constraints: [...RULES] } });
    render(<Page path={`${SETTINGS}#autopilot-rules`} />);
    expect(tab("rules")).toHaveAttribute("aria-selected", "true");
  });
});

describe("the AI calls tab", () => {
  it("opens from #autopilot-calls, and its card is only drawn once the tab is opened", async () => {
    seedRun({ status: "paused" });
    render(<Page path={`${SETTINGS}#autopilot-calls`} />);
    expect(tab("calls")).toHaveAttribute("aria-selected", "true");
    expect(await within(panel("calls")).findByRole("group", { name: "Also copy to" })).toBeInTheDocument();
  });

  it("does not draw the card, nor look at any connection, until the tab is opened", async () => {
    seedRun({ status: "paused" });
    render(<Page />);
    expect(within(panel("calls")).queryByRole("group")).toBeNull();
    choose("calls");
    expect(await within(panel("calls")).findByRole("group", { name: "Also copy to" })).toBeInTheDocument();
    choose("overview");
    expect(within(panel("calls")).getByRole("group", { name: "Also copy to", hidden: true })).toBeInTheDocument();
  });
});

describe("the overview of the configuration", () => {
  it("shows the brief and the chapter entries of the Scaletta, read only, with a way to the Scaletta where they are written", async () => {
    seedRun({ status: "paused" });
    render(<Page />);
    const overview = panel("overview");
    await waitFor(() => expect(within(overview).getByText(IDEA)).toBeInTheDocument());
    expect(within(overview).getByText("mystery")).toBeInTheDocument();
    expect(within(overview).getByText("adults")).toBeInTheDocument();
    expect(within(overview).getByText(t("autopilot.config.overview.wordsValue", { words: formatWhole(1400, "en") }))).toBeInTheDocument();
    expect(within(overview).getByText(t("autopilot.config.overview.chaptersValue", { count: 2 }))).toBeInTheDocument();
    expect(within(overview).getByText(/Chapter 1: the wall cracks\./)).toBeInTheDocument();
    expect(within(overview).queryAllByRole("textbox")).toEqual([]);
    expect(within(overview).queryAllByRole("spinbutton")).toEqual([]);
    expect(within(overview).getByRole("link", { name: t("autopilot.config.overview.edit") })).toHaveAttribute("href", `${ROOT}/planning`);
  });

  it("says that the entries of the Synopsis bind over the brief's plot, and «Use my Synopsis only» empties that plot once the author confirms (#125)", async () => {
    seedRun({ status: "paused" });
    render(<Page />);
    const overview = panel("overview");
    const note = await waitFor(() => {
      const found = overview.querySelector<HTMLElement>("[data-synopsis-binds]");
      if (!found) throw new Error("not read yet");
      return found;
    });
    expect(note).toHaveTextContent(t("autopilot.config.overview.synopsisBinds"));
    const button = within(note).getByRole("button", { name: t("autopilot.config.overview.synopsisOnly") });
    expect(button).toHaveAccessibleDescription(t("autopilot.config.overview.synopsisOnlyHint"));
    fireEvent.click(button);
    expect(within(note).getByText(t("autopilot.config.overview.synopsisOnlyAsk"))).toBeInTheDocument();
    fireEvent.click(within(note).getByRole("button", { name: t("autopilot.config.overview.synopsisOnlyCancel") }));
    expect((mocks.local as MemoryBookStore).files.get("outline/_brief.md")).toContain("Chapter 1: the wall cracks.");
    fireEvent.click(within(note).getByRole("button", { name: t("autopilot.config.overview.synopsisOnly") }));
    fireEvent.click(within(note).getByRole("button", { name: t("autopilot.config.overview.synopsisOnlyConfirm") }));
    await waitFor(() => expect(overview.querySelector("[data-synopsis-only-outcome]")).toHaveTextContent(t("autopilot.config.overview.synopsisOnlyDone")));
    const brief = (mocks.local as MemoryBookStore).files.get("outline/_brief.md")!;
    expect(brief).not.toContain("the wall cracks");
    expect(brief).toMatch(/genre: mystery\naudience: adults/);
    await waitFor(() => expect(overview.querySelector("[data-synopsis-binds]")).toBeNull());
    expect((mocks.local as MemoryBookStore).files.get("outline/chapters/001.md")).toContain("title: The wall");
  });

  it("says the expected length as the chapter count and the words per scene, and no total of scenes", async () => {
    seedRun({ status: "paused" });
    render(<Page />);
    await waitFor(() => expect(within(panel("overview")).getByText(t("autopilot.config.overview.length", { count: 2, words: formatWhole(1400, "en") }))).toBeInTheDocument());
  });

  it("says that the Synopsis cannot be read here, and that nothing can be saved from this page until it can", async () => {
    mocks.outlineMissing = true;
    seedBar({ noState: true });
    render(<Page />);
    await waitFor(() => expect(within(panel("overview")).getByText(t("autopilot.config.overview.unreadable"))).toBeInTheDocument());
    choose("review");
    fireEvent.click(screen.getByRole("switch", { name: t("autopilot.setup.readers") }));
    expect(within(bar()).getByRole("button", { name: t("autopilot.setup.save") })).toBeDisabled();
    expect(mocks.runtime.configure).not.toHaveBeenCalled();
  });

  it("has no field for chapters, scenes or words anywhere in the configuration", () => {
    seedRun({ status: "paused" });
    render(<Page />);
    for (const id of ["autopilot-chapters", "autopilot-scenes", "autopilot-words", "autopilot-idea", "autopilot-synopsis", "autopilot-book"]) expect(document.getElementById(id), id).toBeNull();
    expect(screen.queryByRole("group", { name: t("autopilot.presets.legend") }), "the sizes are at the creation of a book").not.toBeInTheDocument();
  });
});

describe("the review, the save and the reset", () => {
  it("has what the review of the book and every run use in Review: the readers, the pause after every chapter, the score and the rounds, the caps; and nothing of the classic per-chapter pipeline", async () => {
    seedRun({ status: "paused" });
    render(<Page />);
    choose("review");
    const review = panel("review");
    for (const key of ["readers", "pauseAfterEachChapter"]) expect(within(review).getByRole("switch", { name: t(`autopilot.setup.${key}`) }), key).toBeInTheDocument();
    expect(within(review).getByLabelText(t("autopilot.setup.maxReaders"))).toBeInTheDocument();
    for (const key of ["readersOnPlan", "specialists", "fillOutline", "chaptersPerRun"]) expect(i18n.exists(`autopilot.setup.${key}`), `${key} has no text any more`).toBe(false);
    // The card of the review is a chunk of its own: its fields are there once it is drawn.
    expect(await within(review).findByLabelText(t("autopilot.review.target.label"))).toBeInTheDocument();
    for (const key of ["rounds", "readerRounds", "campaignRounds", "tokens"]) expect(within(review).getByLabelText(t(`autopilot.review.${key}.label`)), key).toBeInTheDocument();
    expect(within(review).getByLabelText(t("autopilot.review.money.label", { currency: "USD" }))).toBeInTheDocument();
  });

  it("has the save and the reset at the top, in a bar that stays on the screen: «Save» is off until something changed", () => {
    seedRun({ status: "paused" });
    render(<Page />);
    expect(bar()).toBeInTheDocument();
    expect(within(bar()).getByRole("button", { name: t("autopilot.setup.save") })).toBeDisabled();
    expect(within(bar()).getByRole("button", { name: t("autopilot.actions.reset") })).toBeEnabled();
    expect(bar().compareDocumentPosition(panel("overview")) & Node.DOCUMENT_POSITION_FOLLOWING, "before the parts").toBeTruthy();
    expect(bar()).toHaveClass("sticky", "top-0");
  });

  it("saves what the review changed with configure, without the brief (the Synopsis owns it), while the autopilot is stopped", async () => {
    seedRun({ status: "paused" });
    render(<Page />);
    await screen.findByText(IDEA);
    choose("review");
    fireEvent.click(screen.getByRole("switch", { name: t("autopilot.setup.readers") }));
    fireEvent.click(within(bar()).getByRole("button", { name: t("autopilot.setup.save") }));
    await waitFor(() => expect(mocks.runtime.configure).toHaveBeenCalledTimes(1));
    expect(mocks.runtime.configure).toHaveBeenCalledWith("book-1", { options: expect.objectContaining({ readers: false }) });
    expect(mocks.runtime.updateOptions).not.toHaveBeenCalled();
    await waitFor(() => expect(within(bar()).getByRole("button", { name: t("autopilot.setup.save") })).toBeDisabled());
  });

  it("registers unsaved review options for Ctrl+S and the navigation guard", async () => {
    seedRun({ status: "paused" });
    render(<Page />);
    await screen.findByText(IDEA);
    choose("review");
    fireEvent.click(screen.getByRole("switch", { name: t("autopilot.setup.readers") }));
    await waitFor(() => expect(useSaveStore.getState().current?.dirty).toBe(true));
    await act(async () => { await triggerCurrentSave(); });
    await waitFor(() => expect(mocks.runtime.configure).toHaveBeenCalledTimes(1));
    expect(useSaveStore.getState().current?.dirty).toBe(false);
  });

  it("resets the autopilot from the bar with the same question as the danger zone, and does nothing when the question is refused", async () => {
    seedRun({ status: "paused" });
    render(<Page />);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(within(bar()).getByRole("button", { name: t("autopilot.actions.reset") }));
    expect(confirm).toHaveBeenCalledWith(t("autopilot.actions.resetConfirm"));
    expect(mocks.runtime.reset).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(within(bar()).getByRole("button", { name: t("autopilot.actions.reset") }));
    await waitFor(() => expect(mocks.runtime.reset).toHaveBeenCalledWith("book-1"));
  });

  it("keeps the save in reach from the bottom of a long tab: the bar is the same element wherever the focus is", () => {
    seedRun({ status: "paused" });
    render(<Page />);
    choose("profiles");
    expect(within(bar()).getByRole("button", { name: t("autopilot.setup.save") })).toBeInTheDocument();
    expect(document.querySelectorAll("[data-autopilot-bar]")).toHaveLength(1);
  });
});

describe("a Scaletta with no chapters", () => {
  const EMPTY = "The Synopsis has no chapters: add them before the pilot starts.";
  const emptyScaletta = () => { mocks.local = new MemoryBookStore({ "director.md": "---\nname: Ada\n---\nThe vision.\n", "outline/book.md": serializeOutlineBook({ body: IDEA, origin: "author" }), "outline/_brief.md": serializeOutlineBrief({ genre: "", audience: "", wordsPerScene: 1400, synopsis: "" }) }); };

  it("says why the pilot has nothing to write, in the overview with a way to the Synopsis, and the page has no start to refuse", async () => {
    emptyScaletta();
    seedBar({ noState: true });
    render(<Page />);
    await screen.findByText(IDEA);
    const overview = panel("overview");
    expect(within(overview).getByText(EMPTY)).toBeInTheDocument();
    expect(within(overview).getAllByRole("link", { name: t("autopilot.config.overview.edit") })[0]).toHaveAttribute("href", `${ROOT}/planning`);
    expect(screen.queryByRole("button", { name: t("autopilot.actions.start") })).not.toBeInTheDocument();
    expect(mocks.runtime.start).not.toHaveBeenCalled();
  });

  it("does not say it of a book that has a plan, whose chapters are in the plan", async () => {
    emptyScaletta();
    seedRun({ status: "paused" });
    render(<Page />);
    await screen.findByText(IDEA);
    expect(screen.queryByText(EMPTY)).not.toBeInTheDocument();
  });

  it("does not say it of a book that has entries in its Synopsis", async () => {
    seedBar({ noState: true });
    render(<Page />);
    await screen.findByText(IDEA);
    expect(screen.queryByText(EMPTY)).not.toBeInTheDocument();
  });
});

describe("a book created from a size", () => {
  it("starts its first configuration with the review options of that size, and the words per scene of its brief", async () => {
    mocks.book = { ...LOCAL_BOOK, startPreset: "novel-draft" };
    seedBar({ noState: true, book: mocks.book as typeof LOCAL_BOOK });
    render(<Page />);
    await screen.findByText(IDEA);
    choose("review");
    expect(field("autopilot.setup.maxReaders")).toHaveValue(3);
    expect(screen.getByRole("switch", { name: t("autopilot.setup.readers") })).toBeChecked();
  });
});

describe("publishing", () => {
  it("is a choice of three for a book on GitHub: every step, every chapter, never", () => {
    mocks.book = GITHUB_BOOK;
    seedRun({ book: GITHUB_BOOK, status: "paused", options: { syncAfterChapter: true } });
    render(<Page />);
    choose("publishing");
    const publish = panel("publishing");
    const choices = within(publish).getAllByRole("radio");
    expect(choices.map((choice) => (choice as HTMLInputElement).labels?.[0]?.textContent?.trim())).toEqual(["step", "chapter", "off"].map((mode) => t(`autopilot.quick.publish.choice.${mode}`)));
    expect(within(publish).getByRole("radio", { name: t("autopilot.quick.publish.choice.chapter") })).toBeChecked();
  });

  it("saves the choice with the settings while the autopilot is stopped, and keeps the older switch in agreement", async () => {
    mocks.book = GITHUB_BOOK;
    seedRun({ book: GITHUB_BOOK, status: "paused", options: { syncAfterChapter: true } });
    render(<Page />);
    await screen.findByText(IDEA);
    choose("publishing");
    fireEvent.click(screen.getByRole("radio", { name: t("autopilot.quick.publish.choice.off") }));
    fireEvent.click(within(bar()).getByRole("button", { name: t("autopilot.setup.save") }));
    await waitFor(() => expect(mocks.runtime.configure).toHaveBeenCalledTimes(1));
    expect(mocks.runtime.configure).toHaveBeenCalledWith("book-1", { options: expect.objectContaining({ publishEvery: "off", syncAfterChapter: false }) });
  });

  it("shows the choice the author made from the quick commands, not an older switch that says otherwise", () => {
    mocks.book = GITHUB_BOOK;
    seedRun({ book: GITHUB_BOOK, status: "paused", options: { syncAfterChapter: false, publishEvery: "step" } });
    render(<Page />);
    choose("publishing");
    expect(screen.getByRole("radio", { name: t("autopilot.quick.publish.choice.step") })).toBeChecked();
  });

  it("says that a book kept in this browser has nothing to publish", () => {
    seedRun({ status: "paused" });
    render(<Page />);
    choose("publishing");
    expect(within(panel("publishing")).queryAllByRole("radio")).toEqual([]);
    expect(within(panel("publishing")).getByText(t("autopilot.config.publishLocal"))).toBeInTheDocument();
  });
});

describe("while the autopilot runs", () => {
  const running = (book = GITHUB_BOOK) => {
    mocks.book = book;
    seedRun({ book, status: "running", running: true, live: { activity: LIVE }, options: { syncAfterChapter: true } });
  };

  it("locks what cannot change during a run, and says why", async () => {
    running();
    render(<Page />);
    expect(screen.getByText(t("autopilot.config.runningNote"))).toBeInTheDocument();
    choose("review");
    expect(field("autopilot.setup.maxReaders")).toBeDisabled();
    expect(await screen.findByLabelText(t("autopilot.review.target.label"))).toBeDisabled();
    for (const key of ["rounds", "tokens"]) expect(field(`autopilot.review.${key}.label`), key).toBeDisabled();
    expect(screen.getByLabelText(t("autopilot.review.money.label", { currency: "USD" }))).toBeDisabled();
    expect(screen.getByRole("switch", { name: t("autopilot.setup.readers") })).toBeDisabled();
  });

  it("changes where it publishes and the pause after every chapter with updateOptions, and nothing else", async () => {
    running();
    render(<Page />);
    choose("review");
    expect(screen.getByRole("switch", { name: t("autopilot.setup.pauseAfterEachChapter") })).toBeEnabled();
    choose("publishing");
    fireEvent.click(screen.getByRole("radio", { name: t("autopilot.quick.publish.choice.step") }));
    choose("review");
    fireEvent.click(screen.getByRole("switch", { name: t("autopilot.setup.pauseAfterEachChapter") }));
    fireEvent.click(within(bar()).getByRole("button", { name: t("autopilot.setup.save") }));
    await waitFor(() => expect(mocks.runtime.updateOptions).toHaveBeenCalledTimes(1));
    expect(mocks.runtime.updateOptions).toHaveBeenCalledWith("book-1", { publishEvery: "step", pauseAfterEachChapter: true });
    expect(mocks.runtime.configure).not.toHaveBeenCalled();
  });

  it("has no danger zone, and no button to start: the way to follow the run instead", () => {
    running();
    render(<Page />);
    expect(screen.queryByRole("tab", { name: t("autopilot.config.tabs.danger") })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: t("autopilot.actions.resume") })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: t("autopilot.config.followLive") })).toHaveAttribute("href", `${ROOT}/autopilot`);
  });

  it("sends nothing when what can change during a run is back as it was: a server refuses an empty change", async () => {
    running();
    render(<Page />);
    choose("review");
    const pause = screen.getByRole("switch", { name: t("autopilot.setup.pauseAfterEachChapter") });
    fireEvent.click(pause);
    fireEvent.click(pause);
    fireEvent.click(within(bar()).getByRole("button", { name: t("autopilot.setup.save") }));
    await waitFor(() => expect(within(bar()).getByRole("button", { name: t("autopilot.setup.save") })).toBeDisabled());
    expect(mocks.runtime.updateOptions).not.toHaveBeenCalled();
  });

  it("changes during a run on a personal server what it changes during any run, whatever the server announces", () => {
    const book = { ...LOCAL_BOOK, autopilotHost: "server" as const };
    mocks.book = book;
    seedRun({ book, status: "running", running: true, live: { activity: LIVE }, server: "online", serverInfo: PLAIN_SERVER_INFO });
    render(<Page />);
    expect(screen.getByText(t("autopilot.config.runningNote"))).toBeInTheDocument();
    choose("review");
    expect(screen.getByRole("switch", { name: t("autopilot.setup.pauseAfterEachChapter") })).toBeEnabled();
  });
});

describe("the permanent rules", () => {
  const withRules = (patch: Parameters<typeof seedRun>[0] = {}) => seedRun({ status: "paused", statePatch: { constraints: [...RULES] }, ...patch });
  const rules = () => { choose("rules"); return panel("rules"); };
  const edit = (number: number) => within(rules()).getByRole("button", { name: t("autopilot.config.rules.editNamed", { number }) });
  const remove = (number: number) => within(rules()).getByRole("button", { name: t("autopilot.config.rules.removeNamed", { number }) });
  const editor = (number: number) => within(rules()).getByRole("textbox", { name: t("autopilot.config.rules.rule", { number }) }) as HTMLTextAreaElement;

  it("are listed, each with a way to change it and to remove it", () => {
    withRules();
    render(<Page />);
    const items = within(rules()).getAllByRole("listitem");
    expect(items.map((item) => item.querySelector("[data-rule-text]")?.textContent)).toEqual(RULES);
    expect(edit(1)).toHaveTextContent(t("autopilot.config.rules.edit"));
    expect(remove(2)).toHaveTextContent(t("autopilot.config.rules.remove"));
  });

  it("are changed with the text the author saw as the guard, and the focus goes back to the rule", async () => {
    withRules();
    render(<Page />);
    fireEvent.click(edit(2));
    expect(editor(2)).toHaveValue(RULES[1]);
    expect(document.activeElement).toBe(editor(2));
    fireEvent.change(editor(2), { target: { value: "Never name the ledger before chapter 10." } });
    fireEvent.click(within(rules()).getByRole("button", { name: t("autopilot.config.rules.save") }));
    await waitFor(() => expect(mocks.runtime.updateRule).toHaveBeenCalledWith("book-1", 1, "Never name the ledger before chapter 10.", RULES[1]));
    await waitFor(() => expect(document.activeElement).toBe(edit(2)));
  });

  it("registers an open rule as a separate save part for the page-wide save", async () => {
    withRules();
    render(<Page />);
    fireEvent.click(edit(1));
    fireEvent.change(editor(1), { target: { value: "Keep the tone dry and precise." } });
    await waitFor(() => expect(Object.values(useSaveStore.getState().parts).some((part) => part.dirty)).toBe(true));
    await act(async () => { await triggerCurrentSave(); });
    await waitFor(() => expect(mocks.runtime.updateRule).toHaveBeenCalledWith("book-1", 0, "Keep the tone dry and precise.", RULES[0]));
  });

  it("are removed after a question, with the same guard", async () => {
    withRules();
    render(<Page />);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(remove(1));
    expect(confirm).toHaveBeenCalledWith(t("autopilot.config.rules.removeConfirm"));
    expect(mocks.runtime.removeRule).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(remove(1));
    await waitFor(() => expect(mocks.runtime.removeRule).toHaveBeenCalledWith("book-1", 0, RULES[0]));
  });

  it("count the characters and never send a rule over the limit, or an empty one", () => {
    withRules();
    render(<Page />);
    fireEvent.click(edit(1));
    fireEvent.change(editor(1), { target: { value: "x".repeat(801) } });
    expect(editor(1)).toHaveAccessibleDescription(new RegExp("801"));
    expect(within(rules()).getByRole("button", { name: t("autopilot.config.rules.save") })).toBeDisabled();
    fireEvent.change(editor(1), { target: { value: "   " } });
    expect(within(rules()).getByRole("button", { name: t("autopilot.config.rules.save") })).toBeDisabled();
  });

  it.each([
    ["rule_changed", new AutopilotRuleError("rule_changed", "The rule changed in the meantime: reload the rules and try again."), true],
    ["rule_not_found", new ServerRequestError("There is no rule number 2.", 404, "rule_not_found"), true],
    ["rule_too_long", new ServerRequestError("The rule is 900 characters long.", 400, "rule_too_long"), false],
    ["rule_duplicate", new AutopilotRuleError("rule_duplicate", "Another rule already says this."), false],
  ] as const)("say in the author's words why a rule was refused (%s), and read the rules again when they changed", async (code, error, reloads) => {
    withRules();
    mocks.runtime.updateRule.mockRejectedValueOnce(error);
    render(<Page />);
    fireEvent.click(edit(2));
    fireEvent.change(editor(2), { target: { value: "Keep the tone ironic." } });
    fireEvent.click(within(rules()).getByRole("button", { name: t("autopilot.config.rules.save") }));
    const alert = await within(rules()).findByRole("alert");
    expect(alert).toHaveTextContent(t(`autopilot.config.rules.errors.${code}`, { max: 800 }));
    expect(mocks.toast).not.toHaveBeenCalled();
    if (reloads) {
      await waitFor(() => expect(mocks.runtime.refresh).toHaveBeenCalledWith("book-1"));
      expect(within(rules()).queryByRole("textbox")).not.toBeInTheDocument();
    } else {
      expect(editor(2), "the author keeps what they wrote, to correct it").toHaveValue("Keep the tone ironic.");
    }
  });

  it("can be changed on a personal server, whatever it announces", () => {
    const book = { ...LOCAL_BOOK, autopilotHost: "server" as const };
    mocks.book = book;
    withRules({ book, server: "online", serverInfo: PLAIN_SERVER_INFO });
    render(<Page />);
    expect(edit(1)).toBeEnabled();
    expect(remove(1)).toBeEnabled();
    expect(within(rules()).queryByRole("link", { name: t("personalServer.title") })).toBeNull();
  });

  it("say how to give one when there are none", () => {
    seedRun({ status: "paused" });
    render(<Page />);
    choose("rules");
    expect(within(panel("rules")).getByText(t("autopilot.config.rules.empty"))).toBeInTheDocument();
    expect(within(panel("rules")).getByRole("link", { name: t("autopilot.config.rules.openLive") })).toHaveAttribute("href", `${ROOT}/autopilot`);
  });
});

describe("the profiles used", () => {
  const profiles = () => { choose("profiles"); return panel("profiles"); };
  const row = (key: string) => within(profiles()).getByRole("link", { name: t(key) }).closest("li") as HTMLElement;
  const status = (key: string) => row(key).querySelector("[data-profile-status]")?.getAttribute("data-profile-status");

  it("lead to the director, Brainstormer, ghostwriters, evaluation style and simulated readers, with the state of each", async () => {
    seedRun({ status: "paused" });
    render(<Page />);
    // The first link is the way to the squads of the team (who is fielded now); then the profiles.
    const links = within(profiles()).getAllByRole("link").slice(1);
    expect(within(profiles()).getAllByRole("link")[0]).toHaveAttribute("href", `${ROOT}/team/squads`);
    expect(links.map((link) => link.getAttribute("href"))).toEqual([`${ROOT}/director`, `${ROOT}/brainstormer`, `${ROOT}/ghostwriters`, `${ROOT}/evaluation-style`, `${ROOT}/simulated-readers`]);
    // Each named in words this page has loaded (the Brainstormer's page's own texts come only with that page: its key would show here).
    expect(links.map((link) => link.textContent)).toEqual([t("director.title"), t("nav.brainstormer"), t("ghostwriters.title"), t("evaluationStyle.title"), t("readerPersonas.title")]);
    await waitFor(() => expect(status("director.title")).toBe("present"));
    expect(within(row("director.title")).getByText(t("autopilot.config.profiles.status.present"))).toBeInTheDocument();
    expect(status("ghostwriters.title")).toBe("default");
    expect(within(row("ghostwriters.title")).getByText(t("autopilot.config.profiles.status.default"))).toBeInTheDocument();
    expect(status("evaluationStyle.title")).toBe("present");
    expect(status("readerPersonas.title")).toBe("default");
  });

  it("say which profile has problems: the ones the engine stopped for, and a file it cannot read as it is written", async () => {
    mocks.structure = structureOf({ readerPersonas: [{ slug: "ada", path: "personas/ada.md", name: "Ada" }] });
    mocks.local = new MemoryBookStore({ "director.md": "---\nname: Ada\nstrictness: lots\n---\nThe vision.\n", "personas/ada.md": "---\nname: Ada\n---\nA reader.\n", ...scalettaFiles() });
    seedRun({ status: "waiting-author", message: "Correct these profiles before resuming: personas/ada.md: the frontmatter is not valid YAML (line 2: bad): correct the file." });
    render(<Page />);
    await waitFor(() => expect(status("director.title")).toBe("problems"));
    expect(within(row("director.title")).getByText(t("autopilot.config.profiles.status.problems"))).toBeInTheDocument();
    expect(status("readerPersonas.title")).toBe("problems");
    expect(status("ghostwriters.title")).toBe("default");
  });
});

describe("the danger zone", () => {
  it("asks before it resets the autopilot", async () => {
    seedRun({ status: "paused" });
    render(<Page />);
    choose("danger");
    const zone = panel("danger");
    expect(within(zone).getByText(t("autopilot.danger.description"))).toBeInTheDocument();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(within(zone).getByRole("button", { name: t("autopilot.actions.reset") }));
    expect(confirm).toHaveBeenCalledWith(t("autopilot.actions.resetConfirm"));
    expect(mocks.runtime.reset).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(within(zone).getByRole("button", { name: t("autopilot.actions.reset") }));
    await waitFor(() => expect(mocks.runtime.reset).toHaveBeenCalledWith("book-1"));
  });
});

describe("the page starts nothing: the pilot is planned and started from the Autopilot page", () => {
  const nothingStarts = () => {
    for (const name of [t("autopilot.actions.start"), t("autopilot.actions.resume"), t("autopilot.actions.retry"), t("autopilot.actions.approvePlan")]) expect(screen.queryByRole("button", { name }), name).not.toBeInTheDocument();
    expect(document.querySelector("[data-autopilot-start] button")).toBeNull();
  };

  it("has no start for a book that never started, and saves its first configuration with the bar", async () => {
    seedBar({ noState: true });
    render(<Page />);
    await screen.findByText(IDEA);
    nothingStarts();
    choose("review");
    type(field("autopilot.setup.maxReaders"), "4");
    fireEvent.click(within(bar()).getByRole("button", { name: t("autopilot.setup.save") }));
    await waitFor(() => expect(mocks.runtime.configure).toHaveBeenCalledWith("book-1", { options: expect.objectContaining({ maxReaders: 4 }) }));
    expect(mocks.runtime.start).not.toHaveBeenCalled();
    expect(screen.getByTestId("location")).toHaveTextContent(SETTINGS);
  });

  it("has no resume for a book that is stopped, a book that failed, or one that is complete", async () => {
    for (const status of ["paused", "error", "completed"] as const) {
      seedRun({ status });
      const view = render(<Page />);
      await screen.findByText(IDEA);
      nothingStarts();
      view.unmount();
    }
    expect(mocks.runtime.start).not.toHaveBeenCalled();
  });

  it("keeps what was typed when the save fails, and does not leave the page", async () => {
    seedBar({ noState: true });
    mocks.runtime.configure.mockRejectedValueOnce(new Error("No working copy."));
    render(<Page />);
    await screen.findByText(IDEA);
    choose("review");
    type(field("autopilot.setup.maxReaders"), "4");
    fireEvent.click(within(bar()).getByRole("button", { name: t("autopilot.setup.save") }));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalled());
    expect(screen.getByTestId("location")).toHaveTextContent(SETTINGS);
    expect(field("autopilot.setup.maxReaders")).toHaveValue(4);
  });
});

it("does not offer to start a book whose autopilot could not be read (the server cannot be reached): it says why instead", () => {
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [LOCAL_BOOK], aiIntegrations: [{ id: "ai-1" } as never] } });
  useAutopilotStore.setState({ views: { "book-1": { ...emptyView("book-1"), error: "Your personal server is not reachable right now." } } });
  render(<Page />);
  expect(screen.getByText("Your personal server is not reachable right now.")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: t("autopilot.actions.start") })).not.toBeInTheDocument();
  expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
});

it("is in Italian when the app is", async () => {
  await i18n.changeLanguage("it");
  mocks.book = GITHUB_BOOK;
  seedRun({ book: GITHUB_BOOK, status: "paused" });
  render(<Page />);
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Configurazione dell'autopilot");
  expect(within(screen.getByRole("tablist")).getAllByRole("tab").map((element) => element.textContent)).toEqual(["Panoramica", "Revisione", "Piano del pilota", "Ripartenza", "Pubblicazione", "Chiamate AI", "Regole", "Profili", "Zona pericolosa"]);
  expect(screen.getAllByRole("link", { name: "In diretta" })[0]).toBeInTheDocument();
  expect(within(bar()).getByRole("button", { name: "Salva" })).toBeInTheDocument();
  expect(within(bar()).getByRole("button", { name: "Azzera" })).toBeInTheDocument();
});

describe("the choices from the director", () => {
  const STAGES = ["planning", "scripting", "writing"] as const;
  const group = (stage: string) => screen.getByRole("radiogroup", { name: t(`autopilot.authorChoices.setting.stages.${stage}`) });
  const mode = (stage: string, name: string) => within(group(stage)).getByRole("radio", { name: t(`autopilot.authorChoices.setting.modes.${name}`) });
  const openReview = () => { choose("review"); return screen.getByRole("group", { name: t("autopilot.authorChoices.setting.title") }); };
  const SERVER_BOOK = { ...LOCAL_BOOK, autopilotHost: "server" as const };

  it("has one choice per stage, never by default, with the help of each in words", () => {
    seedRun({ status: "paused" });
    render(<Page />);
    openReview();
    for (const stage of STAGES) {
      expect(within(group(stage)).getAllByRole("radio"), stage).toHaveLength(3);
      expect(mode(stage, "off"), stage).toBeChecked();
    }
    expect(mode("planning", "chapterPlanning")).toBeInTheDocument();
    expect(mode("scripting", "chapterScripting")).toBeInTheDocument();
    expect(mode("writing", "chapterWriting")).toBeInTheDocument();
    expect(mode("writing", "loop")).toHaveAccessibleDescription(t("autopilot.authorChoices.setting.help.loop"));
    expect(screen.getByText(new RegExp(t("autopilot.authorChoices.setting.loopWord").slice(0, 20)))).toBeInTheDocument();
  });

  it("is sent with the configuration of a run that has not started, only the stages as chosen", async () => {
    seedRun({ status: "paused" });
    render(<Page />);
    await screen.findByText(IDEA);
    openReview();
    fireEvent.click(mode("writing", "loop"));
    fireEvent.click(mode("planning", "chapterPlanning"));
    fireEvent.click(within(bar()).getByRole("button", { name: t("autopilot.setup.save") }));
    await waitFor(() => expect(mocks.runtime.configure).toHaveBeenCalledTimes(1));
    expect(mocks.runtime.configure).toHaveBeenCalledWith("book-1", { options: expect.objectContaining({ authorChoices: { planning: "chapter", scripting: "off", writing: "loop" } }) });
  });

  it("is a live setting: it is changed while the run goes on, with updateOptions and nothing else", async () => {
    mocks.book = GITHUB_BOOK;
    seedRun({ book: GITHUB_BOOK, status: "running", running: true, live: { activity: LIVE }, options: { syncAfterChapter: true } });
    render(<Page />);
    openReview();
    expect(mode("scripting", "loop")).toBeEnabled();
    fireEvent.click(mode("scripting", "loop"));
    fireEvent.click(within(bar()).getByRole("button", { name: t("autopilot.setup.save") }));
    await waitFor(() => expect(mocks.runtime.updateOptions).toHaveBeenCalledTimes(1));
    expect(mocks.runtime.updateOptions).toHaveBeenCalledWith("book-1", { authorChoices: { planning: "off", scripting: "loop", writing: "off" } });
    expect(mocks.runtime.configure).not.toHaveBeenCalled();
  });

  it("shows the state's choices as they are", () => {
    seedRun({ status: "paused", options: { authorChoices: { planning: "off", scripting: "chapter", writing: "loop" } } });
    render(<Page />);
    openReview();
    expect(mode("scripting", "chapterScripting")).toBeChecked();
    expect(mode("writing", "loop")).toBeChecked();
    expect(mode("planning", "off")).toBeChecked();
  });

  it("is disabled on a personal server that does not announce author-choices, with why, and is never sent to it", async () => {
    mocks.book = SERVER_BOOK;
    seedRun({ book: SERVER_BOOK, status: "paused", server: "online", serverInfo: PLAIN_SERVER_INFO, options: { authorChoices: { planning: "off", scripting: "off", writing: "loop" } } });
    render(<Page />);
    await screen.findByText(IDEA);
    openReview();
    for (const stage of STAGES) for (const radio of within(group(stage)).getAllByRole("radio")) expect(radio).toBeDisabled();
    expect(document.querySelector("[data-author-choices-unsupported]")).toHaveTextContent(t("autopilot.authorChoices.setting.unsupported"));
    fireEvent.click(screen.getByRole("switch", { name: t("autopilot.setup.pauseAfterEachChapter") }));
    fireEvent.click(within(bar()).getByRole("button", { name: t("autopilot.setup.save") }));
    await waitFor(() => expect(mocks.runtime.configure).toHaveBeenCalledTimes(1));
    expect(mocks.runtime.configure.mock.calls[0][1].options).not.toHaveProperty("authorChoices");
  });

  it("is offered on a personal server that announces it", async () => {
    mocks.book = SERVER_BOOK;
    seedRun({ book: SERVER_BOOK, status: "paused", server: "online", serverInfo: { ...SERVER_INFO, features: ["author-choices"] } as ServerInfo });
    render(<Page />);
    await screen.findByText(IDEA);
    openReview();
    expect(mode("writing", "loop")).toBeEnabled();
    expect(document.querySelector("[data-author-choices-unsupported]")).toBeNull();
    fireEvent.click(mode("writing", "loop"));
    fireEvent.click(within(bar()).getByRole("button", { name: t("autopilot.setup.save") }));
    await waitFor(() => expect(mocks.runtime.configure).toHaveBeenCalledWith("book-1", { options: expect.objectContaining({ authorChoices: expect.objectContaining({ writing: "loop" }) }) }));
  });
});

void act;
