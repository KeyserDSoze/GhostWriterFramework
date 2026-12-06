import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ResolveProposalsStatus } from "narrarium-engine";

const mocks = vi.hoisted(() => ({ runtime: { cancelProposalsResolution: (() => undefined) as (bookId: string) => unknown } }));

vi.mock("@/autopilot/calls/sourceHook", () => ({
  useCallsSource: () => ({ available: false, reason: "no-store", pollMs: 0, listTasks: vi.fn(), readTask: vi.fn(), readText: vi.fn(), keep: vi.fn(), deleteAll: vi.fn() }),
}));
vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: async () => mocks.runtime }));

import i18n from "@/i18n";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import "@/i18n/compare";
import { ResolutionProgressPanel, ResolutionProgressResponsive } from "@/components/autopilot/ResolutionProgressPanel";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;

const job = (current = "cand-1"): ResolveProposalsStatus => ({
  state: "running", host: "server", jobId: "resolve_1", by: "director", startedAt: "2026-12-05T10:00:00.000Z",
  progress: { index: 1, total: 2 }, active: 1, queued: 1, completed: 0,
  counts: { active: 1, queued: 1, completed: 0, errors: 0, used: 0, kept: 0, merged: 0, left: 0 },
  current: { id: current, target: current === "cand-1" ? "chapter 1" : "chapter 2", step: "comparing" },
  rows: [
    { id: "cand-1", target: "chapter 1", state: current === "cand-1" ? "running" : "done", ...(current === "cand-1" ? {} : { outcome: "used" }), step: current === "cand-1" ? "comparing" : "applying" },
    { id: "cand-2", target: "chapter 2", state: current === "cand-2" ? "running" : "waiting" },
  ],
  usage: { calls: 1, tokens: 15, cost: 0.002 },
});

beforeAll(async () => { await loadAutopilotTranslations(); await i18n.changeLanguage("en"); });
beforeEach(async () => { await i18n.changeLanguage("en"); });
afterEach(() => cleanup());

describe("Resolve drafts progress", () => {
  it("shows the operation, where it runs in words, exact counts, live rows and costs without implying author acceptance", () => {
    render(<ResolutionProgressPanel bookId="book-1" job={job()} navigate />);
    expect(screen.getByRole("heading", { name: "Resolve drafts" })).toBeInTheDocument();
    const where = document.querySelector("[data-resolution-host]");
    expect(where).toHaveAttribute("data-resolution-host", "server");
    expect(where).toHaveTextContent(t("autopilot.host.server"));
    expect(screen.queryByText(/Host: /), "never the raw value of the host").toBeNull();
    expect(screen.getByText(/^Elapsed /)).toBeInTheDocument();
    expect(screen.getByText(/Active 1 · queued 1 · completed 0/)).toBeInTheDocument();
    expect(screen.getByText("1 AI calls · 15 tokens · 0.0020 cost")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Follow live" })).not.toBeChecked();
    expect(screen.getByText(/Running · Comparing/)).toBeInTheDocument();
    expect(screen.queryByText(/accepted/i)).not.toBeInTheDocument();
    // How far it is, as the job's summary says it: the draft it is on, and the drafts examined of those it judges.
    expect(screen.getByRole("status")).toHaveTextContent("Draft 1 of 2: Chapter 1");
    const bar = screen.getByRole("progressbar", { name: t("autopilot.resolve.job.progressLabel") });
    expect(bar).toHaveAttribute("aria-valuenow", "0");
    expect(bar).toHaveAttribute("aria-valuemax", "2");
    expect(bar).toHaveAttribute("aria-valuetext", "0 of 2");
  });

  it("has the way to stop it in its header while it goes on, saying that what is decided stays; none once it ended", async () => {
    const cancel = vi.fn(async () => undefined);
    mocks.runtime.cancelProposalsResolution = cancel;
    const view = render(<ResolutionProgressPanel bookId="book-1" job={job()} />);
    const stop = within(document.querySelector("header")!).getByRole("button", { name: t("autopilot.resolve.job.stop") });
    expect(stop).toHaveAccessibleDescription(t("autopilot.resolve.job.stopHint"));
    expect(stop.className).toContain("[@media(pointer:coarse)]:h-11");
    fireEvent.click(stop);
    await waitFor(() => expect(cancel).toHaveBeenCalledWith("book-1"));
    expect(screen.getByRole("button", { name: t("autopilot.resolve.job.stopping") })).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(screen.getByRole("button", { name: t("autopilot.resolve.job.stopping") }));
    expect(cancel, "it is asked once").toHaveBeenCalledTimes(1);
    view.rerender(<ResolutionProgressPanel bookId="book-1" job={{ ...job(), state: "cancelled", current: undefined }} />);
    expect(screen.queryByRole("button", { name: t("autopilot.resolve.job.stop") })).toBeNull();
    expect(screen.queryByRole("button", { name: t("autopilot.resolve.job.stopping") })).toBeNull();
  });

  it("says how many drafts were selected and how many older ones were set aside, in English and in Italian", async () => {
    const selected: ResolveProposalsStatus = { ...job(), host: "browser", requested: 3, result: { drafts: [], superseded: ["cand-0"], problems: [], usage: { calls: 0 } } };
    const view = render(<ResolutionProgressPanel bookId="book-1" job={selected} />);
    expect(document.querySelector("[data-resolution-host]")).toHaveTextContent(t("autopilot.host.browser"));
    expect(document.querySelector("[data-resolution-requested]")).toHaveTextContent("3 drafts selected.");
    expect(document.querySelector("[data-resolution-superseded]")).toHaveTextContent("1 older draft set aside: of each chapter only the newest is judged.");
    await i18n.changeLanguage("it");
    view.rerender(<ResolutionProgressPanel bookId="book-1" job={{ ...selected, requested: 1 }} />);
    expect(document.querySelector("[data-resolution-host]")).toHaveTextContent("Questo browser");
    expect(document.querySelector("[data-resolution-requested]")).toHaveTextContent("1 bozza selezionata.");
    expect(document.querySelector("[data-resolution-superseded]")).toHaveTextContent("1 bozza più vecchia messa da parte");
    expect(screen.getByRole("button", { name: "Ferma" })).toBeInTheDocument();
    view.rerender(<ResolutionProgressPanel bookId="book-1" job={{ ...selected, requested: undefined }} />);
    expect(document.querySelector("[data-resolution-requested]"), "every draft was asked: nothing to count").toBeNull();
  });

  it("next to the job's summary leaves out what the summary says: the title, where, the line and bar of progress, and the stop", () => {
    render(<ResolutionProgressPanel bookId="book-1" job={{ ...job(), result: { drafts: [], superseded: ["cand-0"], problems: [], usage: { calls: 0 } } }} compact summarized />);
    expect(screen.queryByRole("heading", { name: "Resolve drafts" })).toBeNull();
    expect(document.querySelector("[data-resolution-host]")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.queryByRole("button", { name: t("autopilot.resolve.job.stop") })).toBeNull();
    expect(document.querySelector("[data-resolution-superseded]")).toBeNull();
    expect(screen.getByRole("list", { name: "2 drafts" })).toBeInTheDocument();
    expect(screen.getByText(/Active 1 · queued 1 · completed 0/)).toBeInTheDocument();
  });

  it("queues scrolling on click, or after a changed current id when Follow live was chosen", async () => {
    const scroll = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: scroll });
    const view = render(<><div data-draft-candidate="cand-1" tabIndex={-1}>one</div><div data-draft-candidate="cand-2" tabIndex={-1}>two</div><ResolutionProgressPanel bookId="book-1" job={job()} navigate /></>);
    const rows = screen.getByRole("list", { name: "2 drafts" });
    fireEvent.click(rows.querySelectorAll("button")[1]);
    await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
    expect(document.querySelector('[data-draft-candidate="cand-2"]')).toHaveFocus();
    expect(window.location.hash).toBe("#draft-cand-2");
    scroll.mockClear();
    fireEvent.click(screen.getByRole("checkbox", { name: "Follow live" }));
    screen.getByRole("checkbox", { name: "Follow live" }).focus();
    view.rerender(<><div data-draft-candidate="cand-1" tabIndex={-1}>one</div><div data-draft-candidate="cand-2" tabIndex={-1}>two</div><ResolutionProgressPanel bookId="book-1" job={{ ...job("cand-1"), current: { id: "cand-1", target: "chapter 1", step: "applying" } }} navigate /></>);
    expect(scroll).not.toHaveBeenCalled();
    view.rerender(<><div data-draft-candidate="cand-1" tabIndex={-1}>one</div><div data-draft-candidate="cand-2" tabIndex={-1}>two</div><ResolutionProgressPanel bookId="book-1" job={job("cand-2")} navigate /></>);
    await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
  });

  it("does not follow while a draft decision has focus, then uses the queued next target", async () => {
    const scroll = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: scroll });
    const first = <div data-draft-candidate="cand-1" tabIndex={-1}><button type="button">decide first</button></div>;
    const second = <div data-draft-candidate="cand-2" tabIndex={-1}>two</div>;
    const view = render(<>{first}{second}<ResolutionProgressPanel bookId="book-1" job={job()} navigate /></>);
    fireEvent.click(screen.getByRole("checkbox", { name: "Follow live" }));
    expect(screen.getByRole("checkbox", { name: "Follow live" })).toBeChecked();
    screen.getByRole("button", { name: "decide first" }).focus();
    view.rerender(<>{first}{second}<ResolutionProgressPanel bookId="book-1" job={job("cand-2")} navigate /></>);
    expect(scroll).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByText("Queued next: Chapter 2")).toBeInTheDocument());
    const checkbox = screen.getByRole("checkbox", { name: "Follow live" });
    fireEvent.blur(screen.getByRole("button", { name: "decide first" }));
    checkbox.focus();
    await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
  });

  it.each([
    ["en", "Waiting for your decision", "Queued next: Chapter 2", "Decide anyway / merge the two", "Go to next"],
    ["it", "Aspetta una tua decisione", "Prossima in coda: Capitolo 2", "Decidi comunque / unisci le due", "Vai alla prossima"],
  ])("distinguishes blocked and ready-next states in %s", async (language, blocked, queued, mergeLabel, nextLabel) => {
    await i18n.changeLanguage(language);
    const merge = vi.fn();
    const goNext = vi.fn();
    const waiting: ResolveProposalsStatus = {
      ...job("cand-1"), state: "done", current: undefined, active: 0, queued: 1, completed: 1,
      rows: [{ id: "cand-1", target: "chapter 1", state: "done", outcome: "left" }, { id: "cand-2", target: "chapter 2", state: "waiting" }],
      result: { drafts: [{ id: "cand-1", target: "chapter 1", outcome: "left", detail: language === "it" ? "Il Direttore chiede a te di scegliere." : "The Director asks you to choose." }], superseded: [], problems: [], usage: { calls: 1 } },
    };
    render(<ResolutionProgressPanel bookId="book-1" job={waiting} navigate onDecideAnyway={merge} onGoNext={goNext} />);
    expect(document.querySelector("[data-resolution-state='blocked']")).toHaveTextContent(blocked);
    expect(screen.getByText(queued)).toBeInTheDocument();
    expect(document.querySelector("[data-resolution-row-state='ready-next']")).toHaveTextContent(language === "it" ? "Pronto per la prossima bozza" : "Ready for next draft");
    fireEvent.click(screen.getByRole("button", { name: mergeLabel }));
    fireEvent.click(screen.getByRole("button", { name: nextLabel }));
    expect(merge).toHaveBeenCalledWith("cand-1");
    expect(goNext).toHaveBeenCalledWith("cand-1");
  });

  it("keeps a mobile drawer summary and a sticky desktop sidebar with 44px coarse targets", () => {
    const { container } = render(<ResolutionProgressResponsive bookId="book-1" job={job()} navigate />);
    expect(container.querySelector("[data-resolution-drawer] summary")).toHaveTextContent("Resolve drafts");
    expect(container.querySelector("[data-resolution-sidebar]")?.className).toContain("sticky");
    expect(screen.getAllByRole("checkbox", { name: "Follow live" })[0].closest("label")?.className).toContain("min-h-11");
  });
});
