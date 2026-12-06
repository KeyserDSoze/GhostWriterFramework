import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newEditorialRunState, resolveEditorialConfig, runStatePath, serializeEditorialRun, stopRun, type EditorialRunState } from "narrarium-engine";

const runtime = vi.hoisted(() => ({ start: vi.fn(async () => undefined) }));
vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: async () => ({ start: runtime.start, assertEditorialStartReady: async () => undefined, describeError: (error: unknown) => String(error), refresh: async () => null }) }));

import i18n from "@/i18n";
import "@/i18n/editorial";
import "@/i18n/researchRuns";
import EditorialRunsSection from "@/components/editorial/EditorialRunsSection";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS } from "@/types/settings";
import { createLocalOnlyBook, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";

// A researcher that runs only with the author's authorisation (§11): the Director's request waits for her answer in the run's detail, with «Authorise» and
// «Refuse»; her answer is written in the run, which goes on (with the research, or without it).

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const AT = "2026-11-30T09:00:00.000Z";
const RUN = "run-aaaaaa111111";

function waitingRun(): EditorialRunState {
  const { config } = resolveEditorialConfig({ request: { preset: "synopsis", scope: { kind: "book", ref: "book:self", label: "The Synopsis" }, research: { enabled: true, maxRequests: 1 }, participants: { researcher: true } }, runId: RUN, now: AT, createdBy: "author" });
  const state = { ...newEditorialRunState(config, AT), round: 1, research: [{ id: "rq-aaaa1111-1-1", round: 1, query: "Meals in Judea", questions: [], context: "", reason: "A dinner.", depth: "low" as const, refs: ["book:self"], status: "needs_approval" as const, researcher: "researcher:historian", researcherName: "Historian", mode: "deep" as const, problem: "the researcher «Historian» runs only when the author authorises it: the run asks her" }] };
  return stopRun(state, "awaiting_human", "research_approval", "The Director asked research of a researcher that runs only with your authorisation.", AT);
}

let book: LocalFirstBook;
async function show(): Promise<HTMLElement> {
  book = await createLocalOnlyBook("The Glass Harbor");
  await createBrowserBookStore(book.book, book.branch).commit([{ path: runStatePath(RUN), content: serializeEditorialRun(waitingRun()), expectedHash: null }], "Editorial: fixture");
  render(<MemoryRouter><EditorialRunsSection book={book.book} branch={book.branch} entries={[]} chapters={[]} language="en" /></MemoryRouter>);
  const item = await waitFor(() => { const found = document.querySelector<HTMLElement>(`[data-editorial-run="${RUN}"]`); expect(found).toBeTruthy(); return found!; });
  fireEvent.click(within(item).getByRole("button", { name: new RegExp(`^${t("editorialRuns.run.details")}`) }));
  return within(item).findByRole("region", { name: t("editorialRuns.view.label") });
}
const readRun = async () => JSON.parse((await createBrowserBookStore(book.book, book.branch).read(runStatePath(RUN)))!.content) as EditorialRunState;

beforeEach(async () => {
  await resetLocalWorkspace();
  runtime.start.mockClear();
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  await act(async () => { await i18n.changeLanguage("en"); });
});
afterEach(() => cleanup());

describe("a research that waits for the author's authorisation", () => {
  it("is authorised from the run's detail: the request runs with her authorisation, and the run goes on", async () => {
    const detail = await show();
    const box = detail.querySelector<HTMLElement>("[data-research-approval]")!;
    expect(box).toHaveTextContent(t("researchRuns.approval.note"));
    expect(detail).toHaveTextContent(t("editorialRuns.researchStatus.needs_approval"));
    fireEvent.click(within(box).getByRole("button", { name: t("researchRuns.approval.approve") }));
    await waitFor(async () => expect((await readRun()).research[0]).toMatchObject({ status: "requested", approved: true }));
    expect((await readRun()).status).toBe("queued");
    await waitFor(() => expect(runtime.start).toHaveBeenCalled());
  });

  it("is refused from the run's detail: the request ends refused by the author, and the run goes on without it", async () => {
    const detail = await show();
    fireEvent.click(within(detail.querySelector<HTMLElement>("[data-research-approval]")!).getByRole("button", { name: t("researchRuns.approval.refuse") }));
    await waitFor(async () => expect((await readRun()).research[0].status).toBe("refused"));
    expect((await readRun()).research[0].problem).toMatch(/author refused/);
    await waitFor(() => expect(runtime.start).toHaveBeenCalled());
  });
});
