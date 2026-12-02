import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EDITORIAL_FINAL_STATUSES, candidatePayloadPath, createSandbox, sandboxBookStore, sandboxOverlayPath, type AiPort, type EditorialRunStatus } from "narrarium-engine";
import { createFakeAutopilotAi } from "narrarium-engine/testing";

// An editorial run started inside an alternative is driven here, in the page, on the alternative's own store: the engine's client is the app's (`createBrowserAi`),
// replaced in these tests by the engine's fake.
const mocks = vi.hoisted(() => ({ ai: null as unknown as AiPort }));
vi.mock("@/autopilot/browserAi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/autopilot/browserAi")>()),
  createBrowserAi: () => mocks.ai,
}));

import i18n from "@/i18n";
import "@/i18n/sandbox";
import "@/i18n/editorial";
import AlternativesSection from "@/components/sandbox/AlternativesSection";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS } from "@/types/settings";
import { createLocalOnlyBook, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";
import { assertProvidersClean } from "./helpers/fakeProvider";
import { OTHER, familyRoute, useFamilyProvider } from "./helpers/routedProvider";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const NOW = new Date("2026-12-02T10:00:00.000Z");
const ONE = "001-one";
const SCENE_A = `chapters/${ONE}/001-a.md`;
const scene = (slug: string, number: number, text: string) => `---\ntype: paragraph\nid: paragraph:${ONE}:${slug}\nchapter: chapter:${ONE}\nnumber: ${number}\ntitle: Scene ${number}\nsummary: kept summary\nuid: sc-aaaaaaaaaaa${number}\n---\n\n${text}\n`;
const FILES = [
  { path: `chapters/${ONE}/chapter.md`, content: `---\ntype: chapter\nid: chapter:${ONE}\nnumber: 1\ntitle: The Gate\n---\n\n# The Gate\n` },
  { path: SCENE_A, content: scene("001-a", 1, "The author's first scene.") },
  { path: `chapters/${ONE}/002-b.md`, content: scene("002-b", 2, "The author's second scene.") },
];

const base = (book: LocalFirstBook) => createBrowserBookStore(book.book, book.branch);

async function everything(book: LocalFirstBook): Promise<Record<string, string>> {
  const store = base(book);
  const paths = (await store.list()).map((entry) => entry.path);
  return Object.fromEntries((await store.readMany!(paths)).map((file) => [file.path, file.content]));
}

const outside = (files: Record<string, string>) => Object.fromEntries(Object.entries(files).filter(([path]) => !path.startsWith("editorial/sandboxes/")));

function show(book: LocalFirstBook) {
  render(<MemoryRouter><AlternativesSection book={book.book} branch={book.branch} language="en" refreshKey="" /></MemoryRouter>);
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function open(id: string, title: string): Promise<HTMLElement> {
  await waitFor(() => expect(document.querySelector(`[data-sandbox-alternative="${id}"]`)).not.toBeNull());
  const item = document.querySelector<HTMLElement>(`[data-sandbox-alternative="${id}"]`)!;
  fireEvent.click(within(item).getByRole("button", { name: new RegExp(`^${escape(t("sandbox.item.open"))}`) }));
  return screen.findByRole("region", { name: title });
}

/** «Start an editorial run in this alternative»: the launcher of the editorial runs, filled in for a rewrite of chapter 1 that replaces it. */
async function startRewrite(view: HTMLElement): Promise<void> {
  fireEvent.click(await within(view).findByRole("button", { name: t("sandbox.runs.start") }));
  const dialog = await screen.findByRole("dialog", { name: t("editorialRuns.dialog.title") });
  fireEvent.click(within(dialog).getByRole("radio", { name: t("editorialRuns.preset.chapter-writing.label") }));
  fireEvent.change(within(dialog).getByLabelText(t("editorialRuns.dialog.scope.chapter")), { target: { value: "1" } });
  fireEvent.change(within(dialog).getByLabelText(t("editorialRuns.dialog.mode.label")), { target: { value: "rewrite" } });
  fireEvent.change(within(dialog).getByLabelText(t("editorialRuns.dialog.rounds.count")), { target: { value: "1" } });
  fireEvent.click(within(dialog).getByRole("radio", { name: t("editorialRuns.dialog.rounds.exact") }));
  fireEvent.click(within(dialog).getByRole("radio", { name: t("editorialRuns.apply.replace.label") }));
  fireEvent.click(within(dialog).getByRole("button", { name: t("editorialRuns.dialog.start") }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: t("editorialRuns.dialog.title") })).toBeNull());
}

/** The runs of the alternative, by their state file in its overlay. */
async function runsIn(book: LocalFirstBook, id: string): Promise<Array<{ runId: string; state: { status: EditorialRunStatus; candidates: Array<{ origin: string }> } }>> {
  const files = await everything(book);
  const prefix = sandboxOverlayPath(id, "editorial/runs/");
  return Object.entries(files)
    .filter(([path]) => path.startsWith(prefix) && path.endsWith("/run.json"))
    .map(([path, content]) => ({ runId: path.slice(prefix.length).split("/")[0], state: JSON.parse(content) }));
}

beforeEach(async () => {
  await resetLocalWorkspace();
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  await act(async () => { await i18n.changeLanguage("en"); });
});

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  assertProvidersClean();
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe("an editorial run in an alternative", () => {
  it("runs here with its progress and writes only into the alternative: the book stays as it was", async () => {
    mocks.ai = createFakeAutopilotAi();
    const book = await createLocalOnlyBook("The Glass Harbor", FILES);
    const one = await createSandbox(base(book), { title: "A tragic ending", now: NOW, createdBy: "author" });
    const before = outside(await everything(book));
    show(book);
    const view = await open(one.id, "A tragic ending");
    await startRewrite(view);

    expect(await within(view).findByRole("list", { name: t("sandbox.runs.progress") })).toBeInTheDocument();
    await waitFor(() => expect(view.querySelector("[data-sandbox-drive]")).toHaveAttribute("data-sandbox-drive", "ended"), { timeout: 45_000 });
    const [run] = await runsIn(book, one.id);
    expect(run, "the run is in the alternative's overlay").toBeDefined();
    expect(EDITORIAL_FINAL_STATUSES).toContain(run.state.status);
    // A rewrite that replaces: the alternative's chapter is the run's version, the book's is the author's.
    expect(run.state.status).toBe("applied");
    expect((await sandboxBookStore(base(book), one.id).read(SCENE_A))!.content).not.toContain("The author's first scene.");
    expect((await base(book).read(SCENE_A))!.content).toContain("The author's first scene.");
    expect(within(view.querySelector<HTMLElement>("[data-sandbox-drive]")!).getByText(t(`editorialRuns.status.${run.state.status}`))).toBeInTheDocument();
    const progress = within(view).getByRole("list", { name: t("sandbox.runs.progress") });
    expect(progress).toHaveTextContent(t("editorialRuns.phase.materialize"));
    expect(progress).toHaveTextContent(t("editorialRuns.phase.review"));

    // The book, outside the alternatives, is exactly as it was: no run, no draft, no change to the chapter.
    const after = await everything(book);
    expect(outside(after)).toEqual(before);
    expect(Object.keys(after).some((path) => path.startsWith("editorial/runs/"))).toBe(false);
    expect((mocks.ai as ReturnType<typeof createFakeAutopilotAi>).calls.length).toBeGreaterThan(0);

    // The run is listed in the alternative, with what it used.
    const listed = await waitFor(() => {
      const found = view.querySelector<HTMLElement>(`[data-sandbox-run="${run.runId}"]`);
      if (!found) throw new Error("the run is not listed yet");
      return found;
    });
    expect(listed).toHaveTextContent(t(`editorialRuns.status.${run.state.status}`));
    expect(listed).not.toHaveTextContent(t("sandbox.item.callsUnknown"));
    // And what it changed is listed among the alternative's differences from the book.
    await waitFor(() => expect(view.querySelector(`[data-sandbox-file="${SCENE_A}"]`)).not.toBeNull());
  });

  it("asks each voice of the run through the route of its family, with the app's own client: the Ghostwriter's version, the readers, the Director (B51)", async () => {
    // The app's client itself (not the engine's fake model in its place), over a provider faked only at `fetch`: each family routed to its own integration.
    const { createBrowserAi } = await vi.importActual<typeof import("@/autopilot/browserAi")>("@/autopilot/browserAi");
    mocks.ai = createBrowserAi();
    const fake = createFakeAutopilotAi();
    const ai = useFamilyProvider(["ghostwriter", "director", "reader-evaluation", "brainstormer", "provocateurs", "guardians", "auditors", "review"], (request) => fake.complete({ capability: "", label: "", ...request }));
    const book = await createLocalOnlyBook("The Glass Harbor", FILES);
    const one = await createSandbox(base(book), { title: "A tragic ending", now: NOW, createdBy: "author" });
    show(book);
    const view = await open(one.id, "A tragic ending");
    await startRewrite(view);
    await waitFor(() => expect(view.querySelector("[data-sandbox-drive]")).toHaveAttribute("data-sandbox-drive", "ended"), { timeout: 45_000 });
    const [run] = await runsIn(book, one.id);
    expect(run.state.status).toBe("applied");
    const routeOf = (tool: string) => [...new Set(ai.calls.filter((call) => call.tool === tool).map((call) => `${call.integration}/${call.model}`))];
    const route = (family: string) => `${familyRoute(family).integration}/${familyRoute(family).model}`;
    expect(routeOf("editorial_version"), "the Ghostwriter writes the version").toEqual([route("ghostwriter")]);
    expect(routeOf("editorial_decision"), "the Director decides").toEqual([route("director")]);
    for (const reading of ["editorial_reading", "editorial_idea_votes"]) for (const used of routeOf(reading)) expect(used, reading).toBe(route("reader-evaluation"));
    expect(ai.calls.filter((call) => call.integration === OTHER.integration).map((call) => call.tool), "no voice falls back to the default route").toEqual([]);
  });

  it("Stop cancels the editorial run: the run is cancelled and nothing of the replies on their way is written", async () => {
    const ai = createFakeAutopilotAi({ delayMs: 60_000 });
    mocks.ai = ai;
    const book = await createLocalOnlyBook("The Glass Harbor", FILES);
    const one = await createSandbox(base(book), { title: "A tragic ending", now: NOW, createdBy: "author" });
    const before = outside(await everything(book));
    show(book);
    const view = await open(one.id, "A tragic ending");
    await startRewrite(view);

    await waitFor(() => expect(ai.calls.length).toBeGreaterThan(0));
    fireEvent.click(within(view).getByRole("button", { name: t("sandbox.runs.stop") }));
    await waitFor(() => expect(view.querySelector("[data-sandbox-drive]")).toHaveAttribute("data-sandbox-drive", "ended"));
    expect(within(view.querySelector<HTMLElement>("[data-sandbox-drive]")!).getByText(t("editorialRuns.status.cancelled"))).toBeInTheDocument();

    const [run] = await runsIn(book, one.id);
    expect(run.state.status).toBe("cancelled");
    expect(run.state.candidates.filter((candidate) => candidate.origin !== "base")).toEqual([]);
    const files = Object.keys(await everything(book)).filter((path) => path.startsWith(sandboxOverlayPath(one.id, `editorial/runs/${run.runId}/`)));
    expect(files.sort()).toEqual([sandboxOverlayPath(one.id, `editorial/runs/${run.runId}/run.json`), ...(files.includes(sandboxOverlayPath(one.id, candidatePayloadPath(run.runId, "base"))) ? [sandboxOverlayPath(one.id, candidatePayloadPath(run.runId, "base"))] : [])].sort());
    expect((await base(book).read(SCENE_A))!.content).toContain("The author's first scene.");
    expect(outside(await everything(book))).toEqual(before);
  });
});
