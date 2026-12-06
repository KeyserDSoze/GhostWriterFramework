import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ResolveProposalsStatus } from "narrarium-engine";

vi.mock("@/autopilot/calls/sourceHook", () => ({
  useCallsSource: () => ({ available: false, reason: "no-store", pollMs: 0, listTasks: vi.fn(), readTask: vi.fn(), readText: vi.fn(), keep: vi.fn(), deleteAll: vi.fn() }),
}));

import i18n from "@/i18n";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { ResolutionProgressPanel, ResolutionProgressResponsive } from "@/components/autopilot/ResolutionProgressPanel";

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
afterEach(() => cleanup());

describe("Resolve drafts progress", () => {
  it("shows the operation, host, exact counts, live rows and costs without implying author acceptance", () => {
    render(<ResolutionProgressPanel bookId="book-1" job={job()} navigate />);
    expect(screen.getByRole("heading", { name: "Resolve drafts" })).toBeInTheDocument();
    expect(screen.getByText(/Host: server · Elapsed/)).toBeInTheDocument();
    expect(screen.getByText(/Active 1 · queued 1 · completed 0/)).toBeInTheDocument();
    expect(screen.getByText("1 AI calls · 15 tokens · 0.0020 cost")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Follow live" })).not.toBeChecked();
    expect(screen.getByText(/Running · Comparing/)).toBeInTheDocument();
    expect(screen.queryByText(/accepted/i)).not.toBeInTheDocument();
  });

  it("scrolls and focuses only on click, or after a changed current id when Follow live was chosen", () => {
    const scroll = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: scroll });
    const view = render(<><div data-draft-candidate="cand-1" tabIndex={-1}>one</div><div data-draft-candidate="cand-2" tabIndex={-1}>two</div><ResolutionProgressPanel bookId="book-1" job={job()} navigate /></>);
    const rows = screen.getByRole("list", { name: "2 drafts" });
    fireEvent.click(rows.querySelectorAll("button")[1]);
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-draft-candidate="cand-2"]')).toHaveFocus();
    expect(window.location.hash).toBe("#draft-cand-2");
    scroll.mockClear();
    fireEvent.click(screen.getByRole("checkbox", { name: "Follow live" }));
    view.rerender(<><div data-draft-candidate="cand-1" tabIndex={-1}>one</div><div data-draft-candidate="cand-2" tabIndex={-1}>two</div><ResolutionProgressPanel bookId="book-1" job={{ ...job("cand-1"), current: { id: "cand-1", target: "chapter 1", step: "applying" } }} navigate /></>);
    expect(scroll).not.toHaveBeenCalled();
    view.rerender(<><div data-draft-candidate="cand-1" tabIndex={-1}>one</div><div data-draft-candidate="cand-2" tabIndex={-1}>two</div><ResolutionProgressPanel bookId="book-1" job={job("cand-2")} navigate /></>);
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  it("keeps a mobile drawer summary and a sticky desktop sidebar with 44px coarse targets", () => {
    const { container } = render(<ResolutionProgressResponsive bookId="book-1" job={job()} navigate />);
    expect(container.querySelector("[data-resolution-drawer] summary")).toHaveTextContent("Resolve drafts");
    expect(container.querySelector("[data-resolution-sidebar]")?.className).toContain("sticky");
    expect(screen.getAllByRole("checkbox", { name: "Follow live" })[0].closest("label")?.className).toContain("min-h-11");
  });
});
