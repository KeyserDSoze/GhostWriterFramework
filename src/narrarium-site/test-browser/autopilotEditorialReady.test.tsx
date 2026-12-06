import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AutopilotEditorial, ResolveProposalsStatus } from "narrarium-engine";

const mocks = vi.hoisted(() => ({ runtime: null as unknown as Record<string, ReturnType<typeof vi.fn>>, toast: vi.fn() }));

vi.mock("@/hooks/useBookStructure", () => ({ useBookStructure: () => ({ book: { id: "book-1", name: "The Glass Harbor", autopilotHost: "browser" }, structure: undefined, loading: false, error: undefined, reload: vi.fn() }) }));
vi.mock("@/github/useWorkingBranch", () => ({ useWorkingBranch: () => ({ branch: "main", ready: true, ensuring: false, error: null }) }));
vi.mock("@/drive/useSettings", () => ({ useSettings: () => ({ save: vi.fn(async () => true) }) }));
vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: async () => mocks.runtime }));
vi.mock("@/components/ui/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }), toast: mocks.toast }));

import i18n from "@/i18n";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { EditorialReadyCard } from "@/components/autopilot/EditorialReadyCard";
import { ResolutionJobCard } from "@/components/autopilot/ResolutionJobSummary";
import { AutopilotPage } from "@/pages/AutopilotPage";
import { editorialReady, ProposalsResolveError, useProposalsResolution } from "@/autopilot/proposalsResolution";
import { useAutopilotStore } from "@/autopilot/store";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS } from "@/types/settings";
import { accessibilityProblems } from "./helpers/a11y";
import { polyfillRadix } from "./helpers/radix";
import { LOCAL_BOOK, T0, makeRuntime, seedBar, t } from "./helpers/quickCommands";

// The card of an autopilot that stopped on purpose because its editorial runs are over: which rounds ended and how, what happens now (look, decide, the autopilot stays stopped), the
// Studio as the main action, and the two ways to ask the Director (or the Director and the Brainstormer) to think about the proposals instead.

const MESSAGE = "The run on “Chapter 5: The harbour” is over: the proposals wait for you in the Studio, next to the active version. 1 approved by the Director.";
const READY: AutopilotEditorial = { runs: [], done: [{ runId: "run-0001", status: "approved", at: T0, scope: "Chapter 5: The harbour", preset: "chapter-design" }], purpose: "run", startedAt: T0, cursor: 0 };
const STUDIO = "/app/books/book-1/planning/studio";
const STUDIO_RESULT = `${STUDIO}#synopsis-drafts`;
const run = (index: number, patch: Partial<AutopilotEditorial["done"][number]> = {}): AutopilotEditorial["done"][number] => ({ runId: `run-000${index}`, status: "approved", at: T0, scope: `Chapter ${index}: Title ${index}`, preset: "chapter-design", ...patch });
const several = (count: number): AutopilotEditorial => ({ ...READY, done: Array.from({ length: count }, (_, index) => run(index + 1, index === 1 ? { status: "needs_human" } : {})) });
const DRAFTS: NonNullable<ResolveProposalsStatus["result"]> = {
  drafts: [
    { id: "cand-1", target: "chapter 1", outcome: "used", detail: "The Director chose the draft and it is now the entry.", rationale: "The draft is sharper." },
    { id: "cand-2", target: "chapter 3", outcome: "kept", detail: "The Director kept the current entry.", rationale: "The entry already says it." },
    { id: "cand-3", target: "book", outcome: "merged", detail: "The Director and the Brainstormer made a version from both, and the Director adopted it." },
    { id: "cand-4", target: "chapter 2", outcome: "left", detail: "Using it would contradict a locked decision: Elio never dies.", rationale: "It kills Elio." },
  ],
  superseded: [],
  problems: [],
  usage: { calls: 6, cost: 0.012 },
};

function seedReady(patch: { status?: "paused" | "running" | "completed" | "waiting-author"; editorial?: AutopilotEditorial | null; running?: boolean; message?: string | null; operation?: { kind: string; since: string }; host?: "server" } = {}) {
  const editorial = patch.editorial === undefined ? READY : patch.editorial;
  return seedBar({
    ...(patch.host ? { book: { ...LOCAL_BOOK, autopilotHost: patch.host } } : {}),
    status: patch.status ?? "paused",
    running: patch.running ?? false,
    ...(patch.operation ? { operation: patch.operation } : {}),
    statePatch: { message: patch.message === undefined ? MESSAGE : patch.message, ...(editorial ? { editorial } : {}) },
  });
}

function setJob(job: ResolveProposalsStatus | null) {
  act(() => useProposalsResolution.getState().set("book-1", job));
}

const card = () => screen.getByRole("region", { name: t("autopilot.roundDone.card.title") });
const jobCard = () => document.querySelector<HTMLElement>("[data-resolution-job]")!;
const studioLink = () => within(card()).getByRole("link", { name: t("autopilot.roundDone.studio") });
const byDirector = () => within(card()).getByRole("button", { name: t("autopilot.resolve.byDirector") });
const byBoth = () => within(card()).getByRole("button", { name: t("autopilot.resolve.byDirectorBrainstormer") });

/** The two cards as the alerts of the Autopilot page have them: the job of the Director (when there is one), then the card of the round that ended. */
function show() {
  return render(
    <MemoryRouter initialEntries={["/app/books/book-1/autopilot"]}>
      <Routes>
        <Route path="/app/books/:bookId/autopilot" element={<><ResolutionJobCard bookId="book-1" /><EditorialReadyCard bookId="book-1" /></>} />
        <Route path="/app/books/:bookId/planning/studio" element={<p>The Studio page</p>} />
        <Route path="/app/settings/server" element={<p>The server settings</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

const openDialog = async (open: () => HTMLElement = byDirector) => {
  fireEvent.click(open());
  return screen.findByRole("dialog");
};

function runtime() {
  const store = () => useProposalsResolution.getState();
  return {
    ...makeRuntime(),
    resolveProposals: vi.fn(async (bookId: string, request: { by: "director" | "director-brainstormer"; adoptMode?: "review" | "preapproved"; rest?: boolean }) => {
      store().set(bookId, { state: "running", by: request.by, ...(request.adoptMode ? { adoptMode: request.adoptMode } : {}), ...(request.rest ? { rest: true } : {}), startedAt: T0 });
    }),
    cancelProposalsResolution: vi.fn(async () => undefined),
    readProposalsResolution: vi.fn(async () => undefined),
    moveBookForJob: vi.fn(async () => undefined),
    problemOf: (error: unknown) => (error instanceof ProposalsResolveError && error.code === "server-old" ? { kind: "server-old" } : { kind: "other", message: error instanceof Error ? error.message : String(error) }),
  };
}

beforeAll(async () => {
  polyfillRadix();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  await loadAutopilotTranslations();
});

beforeEach(async () => {
  await i18n.changeLanguage("en");
  mocks.runtime = runtime() as never;
  mocks.toast.mockReset();
  useProposalsResolution.setState({ jobs: {} });
});

afterEach(async () => {
  cleanup();
  useProposalsResolution.setState({ jobs: {} });
  useAutopilotStore.setState({ views: {}, summaries: {}, live: {}, feed: [], server: { status: "disabled", info: null, message: null, books: [], updates: null, connection: null } });
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  await i18n.changeLanguage("en");
});

describe("when the card is there", () => {
  it("is for an autopilot that stopped because its editorial runs are over: it says which round ended and how, the three steps, the Studio as the main action, and the two ways to resolve as the alternative", () => {
    seedReady();
    show();
    expect(card().querySelector("h2")).toHaveTextContent("The round is finished: what now?");
    expect(within(card()).getByText("The round on “Chapter 5: The harbour” is over: approved by the Director.")).toBeInTheDocument();
    const steps = within(within(card()).getByRole("list", { name: t("autopilot.roundDone.card.stepsLabel") })).getAllByRole("listitem");
    expect(steps.map((item) => item.textContent)).toEqual([
      "Look at the new drafts in the Studio, next to the active version, and compare them.",
      "Decide: keep one, use one, or merge them.",
      "The autopilot stays stopped on purpose until you resume it. It is not waiting for a check of yours on a step, and nobody decides for you unless you ask the Director.",
    ]);
    expect(card().querySelector("ol")).not.toBeNull();
    expect(studioLink()).toHaveAttribute("href", STUDIO_RESULT);
    expect(studioLink()).toHaveTextContent("See the result in the Studio");
    expect(studioLink().className, "the main action has the colour of the main action").toContain("bg-primary");
    expect(byDirector().className, "the Director is the alternative, not the main path").toContain("border-input");
    expect(byBoth().className).toContain("border-input");
    expect(byDirector()).toBeEnabled();
    expect(byBoth()).toBeEnabled();
    expect(within(card()).getByRole("group", { name: t("autopilot.resolve.actionsLabel") })).toContainElement(studioLink());
    expect(within(card()).getByRole("group", { name: t("autopilot.roundDone.card.alternative") })).toContainElement(byDirector());
    expect(within(card()).getByRole("group", { name: t("autopilot.roundDone.card.alternative") })).toHaveAccessibleDescription(t("autopilot.roundDone.card.alternativeHint"));
    expect(accessibilityProblems(card())).toEqual([]);
  });

  it("names the chapter of one round, and how it ended, in the words of each ending", () => {
    for (const [status, words] of [["needs_human", "needs your decision"], ["completed_proposed", "a version is proposed"], ["applied", "applied to the book"], ["cancelled", "cancelled"], ["failed", "it failed"], ["budget_exhausted", "out of budget"]] as const) {
      seedReady({ editorial: { ...READY, done: [run(5, { status })] } });
      const view = show();
      expect(within(card()).getByText(`The round on “Chapter 5: Title 5” is over: ${words}.`)).toBeInTheDocument();
      view.unmount();
      cleanup();
    }
  });

  it("says how many rounds ended, and lists them by chapter, each with how it ended, when there are several", () => {
    seedReady({ editorial: several(3) });
    show();
    expect(card().querySelector("[data-round-lead]")).toHaveTextContent("3 editorial rounds are over.");
    const list = within(card()).getByRole("list", { name: t("autopilot.roundDone.card.listLabel") });
    expect(within(list).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Chapter 1: Title 1: approved by the Director",
      "Chapter 2: Title 2: needs your decision",
      "Chapter 3: Title 3: approved by the Director",
    ]);
  });

  it("lists the first few and says «and N more» for the rest, singular and plural", () => {
    seedReady({ editorial: several(8) });
    show();
    let items = within(within(card()).getByRole("list", { name: t("autopilot.roundDone.card.listLabel") })).getAllByRole("listitem");
    expect(items).toHaveLength(7);
    expect(items[6]).toHaveTextContent("and 2 more rounds");
    cleanup();
    seedReady({ editorial: several(7) });
    show();
    items = within(within(card()).getByRole("list", { name: t("autopilot.roundDone.card.listLabel") })).getAllByRole("listitem");
    expect(items[6]).toHaveTextContent("and 1 more round");
    expect(items[6]).not.toHaveTextContent("rounds");
  });

  it("says it without chapters for a record that has none (the state of an older engine): one round, or several", () => {
    seedReady({ editorial: { ...READY, done: [{ runId: "run-0001", status: "approved", at: T0 }] } });
    show();
    expect(card().querySelector("[data-round-lead]")).toHaveTextContent("The editorial round is over: approved by the Director.");
    expect(within(card()).queryByText(/Chapter/)).not.toBeInTheDocument();
    cleanup();
    seedReady({ editorial: { ...READY, done: [{ runId: "run-0001", status: "approved", at: T0 }, { runId: "run-0002", status: "needs_human", at: T0 }] } });
    show();
    expect(card().querySelector("[data-round-lead]")).toHaveTextContent("2 editorial rounds are over.");
    expect(within(within(card()).getByRole("list", { name: t("autopilot.roundDone.card.listLabel") })).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Editorial round: approved by the Director", "Editorial round: needs your decision"]);
    cleanup();
    // A selection that ended with no round to name has its own plain sentence.
    seedReady({ editorial: { ...READY, done: [] } });
    show();
    expect(card().querySelector("[data-round-lead]")).toHaveTextContent("The editorial round is over.");
  });

  it.each([
    ["running", { status: "running" as const, running: true }],
    ["waiting for the author", { status: "waiting-author" as const }],
    ["complete", { status: "completed" as const }],
    ["with editorial runs still to do", { editorial: { ...READY, runs: ["run-0002"] } }],
    ["without editorial runs", { editorial: null }],
  ])("is not there when the autopilot is %s", (_name, patch) => {
    seedReady(patch);
    show();
    expect(screen.queryByRole("region", { name: t("autopilot.roundDone.card.title") })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: t("autopilot.resolve.byDirector") })).not.toBeInTheDocument();
  });

  it("knows an editorial run that is over from one that has more to do, or a selection that still has a phase to plan", () => {
    const state = (editorial: AutopilotEditorial | undefined, status = "paused") => ({ editorial, status } as never);
    expect(editorialReady(state(READY), "paused")).toBe(true);
    expect(editorialReady(state(READY), "running")).toBe(false);
    expect(editorialReady(state({ ...READY, runs: ["run-0002"] }), "paused")).toBe(false);
    expect(editorialReady(state(undefined), "paused")).toBe(false);
    expect(editorialReady(null, "paused")).toBe(false);
    expect(editorialReady(state({ ...READY, selection: { phase: "design", next: [] } as never }), "paused")).toBe(false);
  });

  it("is held back while another operation holds the book (a start on its way): the buttons are there, and cannot be pressed", () => {
    seedReady({ operation: { kind: "start", since: T0 } });
    show();
    expect(byDirector()).toBeDisabled();
    expect(byBoth()).toBeDisabled();
    // The way to the Studio is a link: it is never held back.
    expect(studioLink()).toHaveAttribute("href", STUDIO_RESULT);
  });

  it("has targets a finger can hit, and the link and the two buttons are reached with the keyboard in that order", async () => {
    seedReady();
    show();
    for (const control of [studioLink(), byDirector(), byBoth()]) {
      expect(control.className).toContain("[@media(pointer:coarse)]:h-11");
      expect(control).not.toHaveAttribute("tabindex", "-1");
    }
    const order = [...card().querySelectorAll("a[href], button")];
    expect(order.map((element) => element.textContent?.trim())).toEqual([t("autopilot.roundDone.studio"), t("autopilot.resolve.byDirector"), t("autopilot.resolve.byDirectorBrainstormer")]);
    studioLink().focus();
    expect(studioLink()).toHaveFocus();
    fireEvent.click(studioLink());
    expect(await screen.findByText("The Studio page")).toBeInTheDocument();
  });

  it("says it all in Italian: the round, the steps, the main action and the alternative", async () => {
    await i18n.changeLanguage("it");
    seedReady({ message: "Il giro su «Chapter 5: The harbour» è finito: le proposte ti aspettano nello Studio, accanto alla versione attuale. Uno approvato dal Direttore." });
    show();
    expect(card().querySelector("h2")).toHaveTextContent("Giro finito: e adesso?");
    expect(within(card()).getByText("Il giro su «Chapter 5: The harbour» è finito: approvato dal Direttore.")).toBeInTheDocument();
    expect(within(within(card()).getByRole("list", { name: "Cosa succede adesso" })).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Guarda le nuove bozze nello Studio, accanto alla versione attiva, e confrontale.",
      "Decidi: tienine una, usane una, oppure uniscile.",
      "L'autopilot resta fermo apposta finché non lo riprendi. Non aspetta un tuo controllo su un passo, e nessuno decide al posto tuo se non lo chiedi al Direttore.",
    ]);
    expect(screen.getByRole("link", { name: "Guarda il risultato nello Studio" })).toHaveAttribute("href", STUDIO_RESULT);
    expect(screen.getByRole("group", { name: "Oppure chiedi al Direttore di decidere" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Risolvi con il Direttore" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Risolvi con Direttore e Brainstormer" })).toBeInTheDocument();
  });

  it("says several rounds and «and N more» in Italian, singular and plural", async () => {
    await i18n.changeLanguage("it");
    seedReady({ editorial: several(8) });
    show();
    expect(card().querySelector("[data-round-lead]")).toHaveTextContent("8 giri editoriali sono finiti.");
    const items = within(within(card()).getByRole("list", { name: "I giri finiti" })).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("Chapter 1: Title 1: approvato dal Direttore");
    expect(items[1]).toHaveTextContent("Chapter 2: Title 2: chiede una tua decisione");
    expect(items[6]).toHaveTextContent("e altri 2 giri");
    cleanup();
    seedReady({ editorial: several(7) });
    show();
    expect(within(within(card()).getByRole("list", { name: "I giri finiti" })).getAllByRole("listitem")[6]).toHaveTextContent("e un altro giro");
  });

  it("asks the runtime, when the page appears, what the server's job is (a job that goes on, or one that ended while the page was away), whatever the autopilot does", async () => {
    seedReady();
    show();
    await waitFor(() => expect(mocks.runtime.readProposalsResolution).toHaveBeenCalledWith("book-1"));
    cleanup();
    mocks.runtime.readProposalsResolution.mockClear();
    seedReady({ status: "running", running: true });
    show();
    await waitFor(() => expect(mocks.runtime.readProposalsResolution).toHaveBeenCalledWith("book-1"));
  });

  it("does not say the job itself: where it is, and the way to stop it, are the job's card", () => {
    seedReady();
    show();
    setJob({ state: "running", host: "server", by: "director", startedAt: T0, progress: { index: 1, total: 3 } });
    expect(within(card()).queryByRole("status")).toBeNull();
    expect(within(card()).queryByRole("button", { name: t("autopilot.resolve.job.stop") })).toBeNull();
    expect(within(jobCard()).getByRole("button", { name: t("autopilot.resolve.job.stop") })).toBeInTheDocument();
  });
});

describe("on the page of the autopilot", () => {
  function page() {
    return render(<MemoryRouter initialEntries={["/app/books/book-1/autopilot"]}><Routes><Route path="/app/books/:bookId/autopilot" element={<AutopilotPage />} /></Routes></MemoryRouter>);
  }

  it("says what happens now in the card, in the words of the app, and not the message of the engine again in the band", () => {
    seedReady();
    page();
    expect(screen.queryByText(MESSAGE), "the card says it in its own words, the band says the next step").not.toBeInTheDocument();
    expect(card().closest("[data-autopilot-alerts]")).not.toBeNull();
    expect(document.querySelector("[data-autopilot-band] [data-band-message]")).toBeNull();
    expect(document.querySelector("[data-autopilot-band] [data-band-next]")).toHaveTextContent(t("autopilot.roundDone.next"));
    expect(document.querySelector("[data-autopilot-band] [data-band-status]")).toHaveTextContent("Round finished");
  });

  it("keeps the message in the band for a pause that is not this one", () => {
    seedReady({ editorial: null, message: "Paused after chapter 2." });
    page();
    expect(screen.queryByRole("region", { name: t("autopilot.roundDone.card.title") })).not.toBeInTheDocument();
    expect(document.querySelector("[data-autopilot-band] [data-band-message]")).toHaveTextContent("Paused after chapter 2.");
  });

  it("has the card of the Director's job among the alerts whenever the book has one, whatever the autopilot does: where it runs in words, how far, and Stop", async () => {
    seedReady({ editorial: null, message: "Paused after chapter 2." });
    page();
    expect(document.querySelector("[data-resolution-job]")).toBeNull();
    setJob({ state: "running", host: "server", by: "director", adoptMode: "review", startedAt: T0, progress: { index: 2, total: 37 }, completed: 1, current: { id: "cand-2", target: "chapter 2", step: "comparing" }, result: { drafts: [], superseded: ["cand-1"], problems: [], usage: { calls: 1 } } });
    const job = jobCard();
    expect(job.closest("[data-autopilot-alerts]")).not.toBeNull();
    expect(screen.queryByRole("region", { name: t("autopilot.roundDone.card.title") }), "the round is not over: only the job is there").not.toBeInTheDocument();
    const summary = within(job).getByRole("region", { name: t("autopilot.resolve.job.title") });
    expect(summary.querySelector("[data-resolution-host]")).toHaveTextContent(t("autopilot.host.server"));
    expect(within(summary).getByRole("status")).toHaveTextContent(t("autopilot.resolve.job.workingOn", { index: 2, total: 37, target: t("autopilot.resolve.target.chapter", { number: 2 }) }));
    expect(within(summary).getByRole("progressbar")).toHaveAttribute("aria-valuetext", "1 of 37");
    expect(summary).toHaveTextContent(t("autopilot.resolve.job.superseded", { count: 1 }));
    fireEvent.click(within(summary).getByRole("button", { name: t("autopilot.resolve.job.stop") }));
    await waitFor(() => expect(mocks.runtime.cancelProposalsResolution).toHaveBeenCalledWith("book-1"));
    expect(within(job).getByRole("link", { name: t("autopilot.resolve.job.studio") })).toHaveAttribute("href", STUDIO);
    expect(accessibilityProblems(job)).toEqual([]);
  });
});

describe("the dialog", () => {
  it("opens with what the Director does, what it never does, and the choice «for all the next ones», off", async () => {
    seedReady();
    show();
    const shown = await openDialog();
    expect(shown).toHaveAccessibleName(t("autopilot.resolve.live.title"));
    expect(shown).toHaveAccessibleDescription(t("autopilot.resolve.dialog.does.director"));
    expect(within(shown).getByText(t("autopilot.resolve.dialog.never"))).toBeInTheDocument();
    // The words say what stays for the author, and that only the Synopsis is decided.
    expect(t("autopilot.resolve.dialog.never")).toMatch(/locked/i);
    expect(t("autopilot.resolve.dialog.never")).toMatch(/frozen/i);
    expect(t("autopilot.resolve.dialog.never")).toMatch(/deletion/i);
    expect(t("autopilot.resolve.dialog.never")).toMatch(/prose/i);
    expect(t("autopilot.resolve.dialog.never")).toMatch(/Script/);
    const rest = within(shown).getByRole("checkbox", { name: t("autopilot.resolve.dialog.rest") });
    expect(rest).not.toBeChecked();
    expect(rest).toHaveAccessibleDescription(t("autopilot.resolve.dialog.restHelp"));
    const preapproved = within(shown).getByRole("checkbox", { name: t("autopilot.resolve.dialog.preapproved") });
    expect(preapproved).not.toBeChecked();
    expect(preapproved).toHaveAccessibleDescription(t("autopilot.resolve.dialog.reviewHelp"));
    expect(within(shown).getByRole("button", { name: t("autopilot.resolve.dialog.start") })).toBeEnabled();
  });

  it("with the Brainstormer says that the two make a version from both when the Director says neither is right as it is", async () => {
    seedReady();
    show();
    const shown = await openDialog(byBoth);
    expect(shown).toHaveAccessibleName(t("autopilot.resolve.live.title"));
    expect(shown).toHaveAccessibleDescription(t("autopilot.resolve.dialog.does.directorBrainstormer"));
    expect(t("autopilot.resolve.dialog.does.directorBrainstormer")).toMatch(/Brainstormer/);
    expect(t("autopilot.resolve.dialog.does.directorBrainstormer")).toMatch(/valid/);
  });

  it("starts the Director on the proposals, and starts «for all the next ones» only when it is chosen", async () => {
    seedReady();
    show();
    let shown = await openDialog();
    fireEvent.click(within(shown).getByRole("button", { name: t("autopilot.resolve.dialog.start") }));
    await waitFor(() => expect(mocks.runtime.resolveProposals).toHaveBeenCalledWith("book-1", { by: "director", adoptMode: "review" }, expect.any(Object)));

    setJob(null);
    fireEvent.click(within(shown).getByRole("button", { name: t("autopilot.resolve.dialog.close") }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    mocks.runtime.resolveProposals.mockClear();
    shown = await openDialog(byBoth);
    const preapproved = within(shown).getByRole("checkbox", { name: t("autopilot.resolve.dialog.preapproved") });
    fireEvent.click(preapproved);
    expect(preapproved).toHaveAccessibleDescription(t("autopilot.resolve.dialog.preapprovedWarning"));
    fireEvent.click(within(shown).getByRole("checkbox", { name: t("autopilot.resolve.dialog.rest") }));
    fireEvent.click(within(shown).getByRole("button", { name: t("autopilot.resolve.dialog.start") }));
    await waitFor(() => expect(mocks.runtime.resolveProposals).toHaveBeenCalledWith("book-1", { by: "director-brainstormer", adoptMode: "preapproved", rest: true }, expect.any(Object)));
  });

  it("before it starts says where it will run — this browser, to keep open, or the personal server — and that of a chapter's drafts only the newest is judged", async () => {
    seedReady();
    show();
    let shown = await openDialog();
    const where = shown.querySelector<HTMLElement>("[data-resolve-where]")!;
    expect(where).toHaveAttribute("data-resolve-where", "browser");
    expect(within(where).getByRole("radio", { name: t("directorHost.browser.name") })).toBeChecked();
    expect(where).toHaveTextContent(t("directorHost.browser.help"));
    expect(t("directorHost.browser.help")).toMatch(/Keep this tab open/);
    expect(within(shown).getByText(t("autopilot.resolve.dialog.newest"))).toBeInTheDocument();
    expect(accessibilityProblems(shown)).toEqual([]);
    fireEvent.click(within(shown).getByRole("button", { name: t("autopilot.resolve.dialog.close") }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    cleanup();
    await i18n.changeLanguage("it");
    seedReady({ host: "server" });
    show();
    shown = await openDialog(() => screen.getByRole("button", { name: "Risolvi con il Direttore" }));
    expect(within(shown.querySelector<HTMLElement>("[data-resolve-where]")!).getByRole("radio", { name: "Il mio server personale" })).toBeChecked();
    expect(shown.querySelector("[data-resolve-where]")).toHaveTextContent("Puoi chiudere questa pagina");
    expect(shown).toHaveTextContent("il Direttore giudica solo la più recente");
  });

  it("says where the job runs, which draft the Director is on, as a status and a progress bar, and stops it while it goes on", async () => {
    seedReady();
    show();
    const shown = await openDialog();
    setJob({ state: "running", host: "browser", by: "director", adoptMode: "preapproved", startedAt: T0, progress: { index: 2, total: 5 } });
    const status = await within(shown).findByRole("status");
    expect(status).toHaveTextContent(t("autopilot.resolve.job.working", { index: 2, total: 5 }));
    const summary = within(shown).getByRole("region", { name: t("autopilot.resolve.job.title") });
    expect(summary.querySelector("[data-resolution-host]")).toHaveTextContent(t("autopilot.host.browser"));
    expect(summary).toHaveTextContent(t("autopilot.resolve.job.keepOpen"));
    expect(summary).toHaveTextContent(t("autopilot.resolve.job.mode.preapproved"));
    expect(within(shown).getByRole("progressbar", { name: t("autopilot.resolve.job.progressLabel") })).toHaveAttribute("aria-valuenow", "1");
    expect(within(shown).getByRole("progressbar")).toHaveAttribute("aria-valuemax", "5");
    // The options are not offered while it goes on: it is not started twice; and there is one way to stop it.
    expect(within(shown).queryByRole("button", { name: t("autopilot.resolve.dialog.start") })).not.toBeInTheDocument();
    expect(within(shown).getAllByRole("button", { name: t("autopilot.resolve.job.stop") })).toHaveLength(1);
    fireEvent.click(within(shown).getByRole("button", { name: t("autopilot.resolve.job.stop") }));
    await waitFor(() => expect(mocks.runtime.cancelProposalsResolution).toHaveBeenCalledWith("book-1"));
    expect(within(shown).getByRole("button", { name: t("autopilot.resolve.job.stopping") })).toHaveAttribute("aria-disabled", "true");
  });

  it("does not trap the author on a long job: it is closed without stopping it, and shown again, as it is now, when it is opened", async () => {
    seedReady();
    show();
    let shown = await openDialog();
    setJob({ state: "running", by: "director", startedAt: T0, progress: { index: 1, total: 4 } });
    await within(shown).findByRole("status");
    fireEvent.click(within(shown).getByRole("button", { name: t("autopilot.resolve.dialog.close") }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(mocks.runtime.cancelProposalsResolution).not.toHaveBeenCalled();
    // The job's card says it goes on, and where.
    expect(within(jobCard()).getByRole("status")).toHaveTextContent(t("autopilot.resolve.job.working", { index: 1, total: 4 }));

    setJob({ state: "running", by: "director", startedAt: T0, progress: { index: 3, total: 4 } });
    mocks.runtime.readProposalsResolution.mockClear();
    fireEvent.click(within(jobCard()).getByRole("button", { name: t("autopilot.resolve.job.details") }));
    shown = await screen.findByRole("dialog");
    expect(within(shown).getByRole("status")).toHaveTextContent(t("autopilot.resolve.job.working", { index: 3, total: 4 }));
    await waitFor(() => expect(mocks.runtime.readProposalsResolution).toHaveBeenCalledWith("book-1"));
  });

  it("lists what happened to each proposal: where, what, in words, and the Director's reason, and says what it cost", async () => {
    seedReady();
    show();
    const shown = await openDialog();
    setJob({ state: "done", by: "director-brainstormer", startedAt: T0, finishedAt: T0, result: DRAFTS });
    const list = await within(shown).findByRole("list", { name: t("autopilot.resolve.dialog.resultList") });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(4);
    expect(rows[0]).toHaveTextContent(t("autopilot.resolve.target.chapter", { number: 1 }));
    expect(rows[0]).toHaveTextContent(t("autopilot.resolve.outcome.used"));
    expect(rows[0]).toHaveTextContent(t("autopilot.resolve.outcomeText.used"));
    expect(rows[0]).toHaveTextContent("The draft is sharper.");
    expect(rows[1]).toHaveTextContent(t("autopilot.resolve.outcome.kept"));
    expect(rows[2]).toHaveTextContent(t("autopilot.resolve.target.book"));
    expect(rows[2]).toHaveTextContent(t("autopilot.resolve.outcome.merged"));
    expect(rows[3]).toHaveTextContent(t("autopilot.resolve.outcome.left"));
    expect(rows[3]).toHaveTextContent(t("autopilot.resolve.left.locked", { locks: "Elio never dies" }));
    expect(rows[3]).toHaveTextContent("It kills Elio.");
    expect(within(shown).getByText(t("autopilot.resolve.dialog.usage", { count: 6 }), { exact: false })).toBeInTheDocument();
  });

  it("says whether the choices of the Director were published to GitHub, so that the author knows the other devices see them; and why not when they were not", async () => {
    seedReady();
    show();
    const shown = await openDialog();
    setJob({ state: "done", by: "director", host: "browser", startedAt: T0, finishedAt: T0, result: { ...DRAFTS, publication: { published: true } } });
    expect(await within(shown).findByText(t("autopilot.resolve.truth.github.published"))).toBeInTheDocument();
    setJob({ state: "done", by: "director", host: "browser", startedAt: T0, finishedAt: T0, result: { ...DRAFTS, publication: { published: false, error: "GitHub is down" } } });
    expect(await within(shown).findByText(t("autopilot.resolve.truth.github.failedBrowser", { error: "GitHub is down" }))).toBeInTheDocument();
    expect(within(shown).queryByText(t("autopilot.resolve.truth.github.published"))).toBeNull();
    setJob({ state: "done", by: "director", host: "browser", startedAt: T0, finishedAt: T0, result: DRAFTS });
    await within(shown).findByText(t("autopilot.resolve.dialog.usage", { count: 6 }), { exact: false });
    expect(within(shown).queryByText(t("autopilot.resolve.truth.github.published"))).toBeNull();
    expect(shown.querySelector("[data-resolution-github]")).toBeNull();
  });

  it("says in the words of the app what the engine said in another language, and the rest as it was said", async () => {
    seedReady();
    show();
    const shown = await openDialog();
    setJob({
      state: "done", by: "director", startedAt: T0, finishedAt: T0,
      result: {
        drafts: [
          { id: "a", target: "chapter 2", outcome: "left", detail: "Usarla contraddirebbe una decisione bloccata: Elio non muore mai." },
          { id: "b", target: "chapter 4", outcome: "left", detail: "Il capitolo è scritto e congelato: la sua voce cambia solo con la tua approvazione." },
          { id: "c", target: "chapter 5", outcome: "left", detail: "Cancella la voce: la approvi tu." },
          { id: "d", target: "chapter 6", outcome: "left", detail: "Il Direttore chiede a te di scegliere." },
          { id: "e", target: "chapter 7", outcome: "left", detail: "Non risolta: Il fornitore non risponde." },
          { id: "f", target: "chapter 8", outcome: "left", detail: "The Director and the Brainstormer made a version from both, but it was not adopted (it is stale): it waits for you." },
        ],
        superseded: [],
        problems: ["outline/chapters/009.md: the front matter cannot be read."],
        usage: { calls: 3 },
      },
    });
    const rows = within(await within(shown).findByRole("list", { name: t("autopilot.resolve.dialog.resultList") })).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent(t("autopilot.resolve.left.locked", { locks: "Elio non muore mai" }));
    expect(rows[1]).toHaveTextContent(t("autopilot.resolve.left.frozen"));
    expect(rows[2]).toHaveTextContent(t("autopilot.resolve.left.deletion"));
    expect(rows[3]).toHaveTextContent(t("autopilot.resolve.left.asksYou"));
    // What the engine says with the words of a failure is not made up: it is shown as it came.
    expect(rows[4]).toHaveTextContent("Non risolta: Il fornitore non risponde.");
    expect(rows[5]).toHaveTextContent(t("autopilot.resolve.left.mergedNotAdopted", { why: " (it is stale)" }));
    expect(within(shown).getByText("outline/chapters/009.md: the front matter cannot be read.")).toBeInTheDocument();
  });

  it("says the same in Italian, from what the engine said in English", async () => {
    await i18n.changeLanguage("it");
    seedReady({ message: "Il giro editoriale è finito." });
    show();
    const shown = await openDialog(() => screen.getByRole("button", { name: "Risolvi con Direttore e Brainstormer" }));
    expect(shown).toHaveAccessibleName("Risolvi le bozze");
    setJob({ state: "done", by: "director-brainstormer", startedAt: T0, finishedAt: T0, result: { drafts: [{ id: "a", target: "chapter 2", outcome: "left", detail: "The chapter is written and frozen: its entry changes only with your approval." }, { id: "b", target: "chapter 1", outcome: "used", detail: "The Director chose the draft and it is now the entry." }], superseded: [], problems: [], usage: { calls: 2 }, rest: { runs: 2 } } });
    const rows = within(await within(shown).findByRole("list", { name: "Cosa è successo a ogni proposta" })).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Capitolo 2");
    expect(rows[0]).toHaveTextContent("Lasciata a te");
    expect(rows[0]).toHaveTextContent("Il capitolo è scritto e congelato");
    expect(rows[1]).toHaveTextContent("Usata");
    expect(rows[1]).toHaveTextContent("Il Direttore ha scelto la proposta");
    expect(within(shown).getByText(/2 giri in coda/)).toBeInTheDocument();
  });

  it("says that nothing was waiting, that it was stopped, and why it failed", async () => {
    seedReady();
    show();
    const shown = await openDialog();
    setJob({ state: "done", by: "director", startedAt: T0, finishedAt: T0, result: { drafts: [], superseded: [], problems: [], usage: { calls: 0 } } });
    expect(await within(shown).findByText(t("autopilot.resolve.dialog.none"))).toBeInTheDocument();
    setJob({ state: "cancelled", by: "director", startedAt: T0, finishedAt: T0 });
    expect(await within(shown).findByText(t("autopilot.resolve.dialog.cancelled"))).toBeInTheDocument();
    setJob({ state: "failed", by: "director", startedAt: T0, finishedAt: T0, error: "The provider is down." });
    expect(await within(shown).findByRole("alert")).toHaveTextContent(t("autopilot.resolve.dialog.failed", { error: "The provider is down." }));
  });

  it("offers «Resume» at the end, and never resumes the autopilot by itself", async () => {
    seedReady();
    show();
    const shown = await openDialog();
    setJob({ state: "done", by: "director", startedAt: T0, finishedAt: T0, result: DRAFTS });
    const resume = await within(shown).findByRole("button", { name: t("autopilot.actions.resume") });
    expect(mocks.runtime.start).not.toHaveBeenCalled();
    expect(within(shown).getByText(t("autopilot.resolve.dialog.resumeHint"))).toBeInTheDocument();
    // The Studio is the other way on: the proposals that are left to the author are there.
    expect(within(shown).getByRole("link", { name: t("autopilot.resolve.studio") })).toHaveAttribute("href", STUDIO);
    fireEvent.click(resume);
    await waitFor(() => expect(mocks.runtime.start).toHaveBeenCalledWith("book-1"));
    // The author asked, and the dialog goes: it was the one thing it was for.
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("forgets a result once the author closed it: the next time the dialog opens, it is the form again", async () => {
    seedReady();
    show();
    const shown = await openDialog();
    setJob({ state: "done", by: "director", startedAt: T0, finishedAt: T0, result: DRAFTS });
    await within(shown).findByRole("list", { name: t("autopilot.resolve.dialog.resultList") });
    fireEvent.click(within(shown).getByRole("button", { name: t("autopilot.resolve.dialog.close") }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(useProposalsResolution.getState().jobs["book-1"]).toBeUndefined();
    const again = await openDialog();
    expect(within(again).getByRole("button", { name: t("autopilot.resolve.dialog.start") })).toBeInTheDocument();
  });

  it("shows a job that ended while the dialog was closed on the job's card, to be opened, or closed there", async () => {
    seedReady();
    show();
    setJob({ state: "done", by: "director", startedAt: T0, finishedAt: T0, result: DRAFTS });
    const line = within(jobCard()).getByRole("status");
    expect(line).toHaveTextContent(t("autopilot.resolve.job.finished", { done: 4, total: 4 }));
    expect(jobCard().querySelector("[data-resolution-outcomes]")).toHaveTextContent(t("autopilot.resolve.job.outcomes", { used: 1, kept: 1, merged: 1, left: 1 }));
    fireEvent.click(within(jobCard()).getByRole("button", { name: t("autopilot.resolve.job.details") }));
    const shown = await screen.findByRole("dialog");
    expect(within(shown).getByRole("list", { name: t("autopilot.resolve.dialog.resultList") })).toBeInTheDocument();
    fireEvent.click(within(shown).getByRole("button", { name: t("autopilot.resolve.dialog.close") }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(document.querySelector("[data-resolution-job]"), "the author closed the result: it goes from the page").toBeNull();
    setJob({ state: "cancelled", by: "director", startedAt: "2026-11-21T11:00:00.000Z", finishedAt: T0 });
    fireEvent.click(within(jobCard()).getByRole("button", { name: t("autopilot.resolve.job.close") }));
    expect(useProposalsResolution.getState().jobs["book-1"]).toBeUndefined();
  });

  it("says in words that the autopilot must be paused first when the engine refuses because it works, and that nothing started", async () => {
    seedReady();
    mocks.runtime.resolveProposals.mockRejectedValueOnce(new ProposalsResolveError("busy"));
    show();
    const shown = await openDialog();
    fireEvent.click(within(shown).getByRole("button", { name: t("autopilot.resolve.dialog.start") }));
    expect(await within(shown).findByRole("alert")).toHaveTextContent(t("autopilot.resolve.errors.busy"));
    // The form stays, so that it can be asked again once the autopilot is paused.
    expect(within(shown).getByRole("button", { name: t("autopilot.resolve.dialog.start") })).toBeEnabled();
    expect(mocks.toast, "it is said where the author looks, not in a toast that goes").not.toHaveBeenCalled();
  });

  it("asks to update the personal server when it is older than the route, with the way to its settings", async () => {
    seedReady();
    mocks.runtime.resolveProposals.mockRejectedValueOnce(new ProposalsResolveError("server-old"));
    show();
    const shown = await openDialog();
    fireEvent.click(within(shown).getByRole("button", { name: t("autopilot.resolve.dialog.start") }));
    const alert = await within(shown).findByRole("alert");
    expect(alert).toHaveTextContent(t("directorHost.old"));
    expect(within(alert).getByRole("link", { name: t("personalServer.updateRequired.open") })).toHaveAttribute("href", "/app/settings/server");
  });

  it("says any other refusal as the runtime describes it", async () => {
    seedReady();
    mocks.runtime.resolveProposals.mockRejectedValueOnce(new Error("The server is offline."));
    show();
    const shown = await openDialog();
    fireEvent.click(within(shown).getByRole("button", { name: t("autopilot.resolve.dialog.start") }));
    expect(await within(shown).findByRole("alert")).toHaveTextContent("The server is offline.");
  });

  it("does not move or announce anything with a reduced-motion preference: the spinner animates only when motion is welcome", async () => {
    seedReady();
    show();
    const shown = await openDialog();
    setJob({ state: "running", by: "director", startedAt: T0 });
    await within(shown).findByRole("status");
    expect(shown.querySelector(".animate-spin"), "no spinner turns when the author asked for less motion").toBeNull();
    expect(shown.querySelector("[class~='motion-safe:animate-spin']")).not.toBeNull();
  });
});
