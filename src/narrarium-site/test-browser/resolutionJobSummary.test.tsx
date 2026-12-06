import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ResolveProposalsStatus } from "narrarium-engine";

const mocks = vi.hoisted(() => ({ runtime: null as unknown as Record<string, ReturnType<typeof vi.fn>>, toast: vi.fn() }));

vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: async () => mocks.runtime }));
vi.mock("@/components/ui/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }), toast: mocks.toast }));

import i18n from "@/i18n";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { identityOf, useProposalsResolution, type ResolutionDelivery } from "@/autopilot/proposalsResolution";
import { resolutionTruth } from "@/autopilot/resolutionTruth";
import { useAutopilotActions } from "@/autopilot/useAutopilotActions";
import { ResolutionJobSummary } from "@/components/autopilot/ResolutionJobSummary";
import { accessibilityProblems } from "./helpers/a11y";

// «The Director decides the drafts»: the one summary of a resolution of the proposals. It says where the job runs in words (this browser, the personal server — never the
// raw value), how far it is, how the Director decides, the older drafts set aside, the way to stop it (what is decided stays), and once it ended what it did and how to close it.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const T0 = "2026-12-06T10:00:00.000Z";

const running = (patch: Partial<ResolveProposalsStatus> = {}): ResolveProposalsStatus => ({
  state: "running", host: "server", jobId: "resolve_1", by: "director", adoptMode: "review", startedAt: T0,
  progress: { index: 2, total: 5 }, active: 1, queued: 3, completed: 1,
  current: { id: "cand-3", target: "chapter 3", step: "comparing" },
  rows: [
    { id: "cand-1", target: "chapter 1", state: "done", outcome: "used" },
    { id: "cand-3", target: "chapter 3", state: "running", step: "comparing" },
    { id: "cand-4", target: "chapter 4", state: "waiting" },
    { id: "cand-5", target: "chapter 5", state: "waiting" },
    { id: "cand-6", target: "chapter 6", state: "waiting" },
  ],
  result: { drafts: [{ id: "cand-1", target: "chapter 1", outcome: "used", detail: "The Director chose the draft and it is now the entry." }], superseded: ["cand-0a", "cand-0b"], problems: [], usage: { calls: 1 } },
  ...patch,
});

const ended = (state: "done" | "cancelled" | "failed", patch: Partial<ResolveProposalsStatus> = {}): ResolveProposalsStatus => ({
  ...running(), state, finishedAt: T0, current: undefined, active: 0, queued: state === "done" ? 0 : 2, completed: state === "done" ? 5 : 3,
  rows: [
    { id: "cand-1", target: "chapter 1", state: "done", outcome: "used" },
    { id: "cand-3", target: "chapter 3", state: "done", outcome: "kept" },
    { id: "cand-4", target: "chapter 4", state: "done", outcome: "left" },
    { id: "cand-5", target: "chapter 5", state: state === "done" ? "done" : "waiting", ...(state === "done" ? { outcome: "merged" as const } : {}) },
    { id: "cand-6", target: "chapter 6", state: state === "done" ? "done" : "waiting", ...(state === "done" ? { outcome: "used" as const } : {}) },
  ],
  ...patch,
});

function show(job: ResolveProposalsStatus | undefined, props: { studioLink?: boolean; compact?: boolean } = {}) {
  return render(<MemoryRouter><ResolutionJobSummary bookId="book-1" {...(job ? { job } : {})} {...props} /></MemoryRouter>);
}

const summary = () => screen.getByRole("region", { name: /Director|Direttore/ });

beforeAll(async () => {
  await loadAutopilotTranslations();
});

beforeEach(async () => {
  await i18n.changeLanguage("en");
  localStorage.clear();
  mocks.toast.mockReset();
  mocks.runtime = { cancelProposalsResolution: vi.fn(async () => undefined), readProposalsResolution: vi.fn(async () => undefined), describeError: vi.fn((error: unknown) => String(error)), deliverResolution: vi.fn(async () => undefined), problemOf: vi.fn(() => ({ kind: "other", message: "x" })) };
  useProposalsResolution.setState({ jobs: {}, deliveries: {} });
});

afterEach(async () => {
  cleanup();
  useProposalsResolution.setState({ jobs: {} });
  await i18n.changeLanguage("en");
});

describe("a job that goes on", () => {
  it("says on the personal server in words, never the raw value; how far it is, the draft it is on, the mode and the older drafts set aside", () => {
    show(running(), { studioLink: true });
    const region = summary();
    expect(region).toHaveAccessibleName(t("autopilot.resolve.job.title"));
    expect(region.querySelector("[data-resolution-host]")).toHaveTextContent(`${t("autopilot.resolve.job.where")}${t("autopilot.host.server")}`);
    expect(region).not.toHaveTextContent(/Host:/);
    expect(within(region).queryByText("server")).toBeNull();
    expect(within(region).getByRole("status")).toHaveTextContent("Draft 2 of 5: Chapter 3");
    const bar = within(region).getByRole("progressbar", { name: t("autopilot.resolve.job.progressLabel") });
    expect(bar).toHaveAttribute("aria-valuenow", "1");
    expect(bar).toHaveAttribute("aria-valuemax", "5");
    expect(bar).toHaveAttribute("aria-valuetext", "1 of 5");
    expect(region).toHaveTextContent("It recommends: every decision stays yours.");
    expect(region).toHaveTextContent("2 older drafts set aside: of each chapter only the newest is judged.");
    expect(region).toHaveTextContent("It runs on your personal server: you can close this page, the work goes on.");
    expect(within(region).getByRole("link", { name: t("autopilot.resolve.job.studio") })).toHaveAttribute("href", "/app/books/book-1/planning/studio");
    expect(within(region).queryByRole("button", { name: t("autopilot.resolve.job.close") }), "a job that goes on is not closed").toBeNull();
    expect(accessibilityProblems(region)).toEqual([]);
  });

  it("stops when asked: the button says it stops and waits, keeps the focus, and says that what is decided stays", async () => {
    const view = show(running());
    const stop = within(summary()).getByRole("button", { name: t("autopilot.resolve.job.stop") });
    expect(stop).toHaveAccessibleDescription(t("autopilot.resolve.job.stopHint"));
    expect(stop.className).toContain("[@media(pointer:coarse)]:h-11");
    stop.focus();
    fireEvent.click(stop);
    await waitFor(() => expect(mocks.runtime.cancelProposalsResolution).toHaveBeenCalledWith("book-1"));
    const stopping = within(summary()).getByRole("button", { name: t("autopilot.resolve.job.stopping") });
    expect(stopping).toHaveAttribute("aria-disabled", "true");
    expect(stopping, "the focus stays on the button while it stops").toHaveFocus();
    fireEvent.click(stopping);
    expect(mocks.runtime.cancelProposalsResolution, "it is asked once").toHaveBeenCalledTimes(1);
    expect(within(summary()).getByRole("status")).toHaveTextContent(t("autopilot.resolve.job.stopping"));
    // The job ends: the button goes, and the focus goes on to «Close», not to the page.
    view.rerender(<MemoryRouter><ResolutionJobSummary bookId="book-1" job={ended("cancelled")} /></MemoryRouter>);
    expect(within(summary()).getByRole("button", { name: t("autopilot.resolve.job.close") })).toHaveFocus();
  });

  it("lets the author stop again when the stop could not be sent, and says why in a toast", async () => {
    mocks.runtime.cancelProposalsResolution.mockRejectedValueOnce(new Error("The server is offline."));
    show(running());
    fireEvent.click(within(summary()).getByRole("button", { name: t("autopilot.resolve.job.stop") }));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalled());
    await waitFor(() => expect(within(summary()).getByRole("button", { name: t("autopilot.resolve.job.stop") })).toBeEnabled());
  });

  it("in this browser says so, and that the tab stays open; before the first draft it says it is starting", () => {
    show(running({ host: "browser", progress: undefined, current: undefined, rows: undefined, completed: 0, result: undefined }));
    const region = summary();
    expect(region.querySelector("[data-resolution-host]")).toHaveTextContent(t("autopilot.host.browser"));
    expect(region).toHaveTextContent(t("autopilot.resolve.job.keepOpen"));
    expect(within(region).getByRole("status")).toHaveTextContent(t("autopilot.resolve.job.starting"));
    expect(within(region).queryByRole("progressbar")).toBeNull();
    expect(region.querySelector("[data-resolution-superseded]")).toBeNull();
  });

  it("in the small form keeps where it runs, how far it is and the way to stop it, without the long hint", () => {
    show(running(), { compact: true, studioLink: true });
    const region = summary();
    expect(region.querySelector("[data-resolution-host]")).toHaveTextContent(t("autopilot.host.server"));
    expect(within(region).getByRole("progressbar")).toBeInTheDocument();
    expect(within(region).getByRole("button", { name: t("autopilot.resolve.job.stop") })).toBeInTheDocument();
    expect(region.querySelector("[data-resolution-where-hint]")).toBeNull();
  });

  it("says it all in Italian: «Il Direttore decide le bozze», «Server personale», «Ferma», «Mi fermo…»", async () => {
    await i18n.changeLanguage("it");
    show(running({ adoptMode: "preapproved" }));
    const region = summary();
    expect(region).toHaveAccessibleName("Il Direttore decide le bozze");
    expect(region.querySelector("[data-resolution-host]")).toHaveTextContent("Server personale");
    expect(within(region).getByRole("status")).toHaveTextContent("Bozza 2 di 5: Capitolo 3");
    expect(region).toHaveTextContent("Adotta le scelte valide che hai preapprovato per questo lavoro.");
    expect(region).toHaveTextContent("2 bozze più vecchie messe da parte");
    const stop = within(region).getByRole("button", { name: "Ferma" });
    expect(stop).toHaveAccessibleDescription("Ciò che è già deciso resta deciso.");
    fireEvent.click(stop);
    expect(await within(summary()).findByRole("button", { name: "Mi fermo…" })).toHaveAttribute("aria-disabled", "true");
    cleanup();
    show(running({ host: "browser", result: { drafts: [], superseded: ["cand-0a"], problems: [], usage: { calls: 0 } } }));
    expect(summary().querySelector("[data-resolution-host]")).toHaveTextContent("Questo browser");
    expect(summary()).toHaveTextContent("1 bozza più vecchia messa da parte");
    expect(summary()).toHaveTextContent("tieni aperta questa scheda");
  });
});

describe("a job that ended", () => {
  it("says what the Director did and is closed by the author, once: the same result is not offered again", async () => {
    const job = ended("done");
    act(() => useProposalsResolution.getState().set("book-1", job));
    show(undefined, { studioLink: true });
    const region = summary();
    expect(region).toHaveAccessibleName(t("autopilot.resolve.job.titleDone"));
    expect(within(region).getByRole("status")).toHaveTextContent("Done: 5 of 5 drafts examined.");
    expect(region.querySelector("[data-resolution-outcomes]")).toHaveTextContent(t("autopilot.resolve.job.outcomesServer", { used: 2, kept: 1, merged: 1, left: 1 }));
    expect(within(region).queryByRole("button", { name: t("autopilot.resolve.job.stop") })).toBeNull();
    fireEvent.click(within(region).getByRole("button", { name: t("autopilot.resolve.job.close") }));
    expect(useProposalsResolution.getState().jobs["book-1"]).toBeUndefined();
    expect(screen.queryByRole("region", { name: /Director/ })).toBeNull();
    expect(localStorage.getItem("narrarium:proposals-resolution-seen:book-1")).toBe(T0);
  });

  it("says where it stopped, and why it failed", () => {
    show(ended("cancelled"));
    expect(summary()).toHaveAccessibleName(t("autopilot.resolve.job.titleCancelled"));
    expect(within(summary()).getByRole("status")).toHaveTextContent("Stopped at 3 of 5: what was already decided stays decided.");
    cleanup();
    show(ended("failed", { error: "The provider is down." }));
    expect(summary()).toHaveAccessibleName(t("autopilot.resolve.job.titleFailed"));
    expect(within(summary()).getByRole("status")).toHaveTextContent("Why: The provider is down.");
  });

  it("says that nothing was waiting when the Director had no draft to judge", () => {
    show({ state: "done", host: "browser", by: "director", startedAt: T0, finishedAt: T0, result: { drafts: [], superseded: [], problems: [], usage: { calls: 0 } } });
    expect(within(summary()).getByRole("status")).toHaveTextContent(t("autopilot.resolve.dialog.none"));
    expect(within(summary()).queryByRole("progressbar")).toBeNull();
  });
});

it("is nothing when the book has no job", () => {
  const { container } = show(undefined);
  expect(container.querySelector("[data-resolution-summary]")).toBeNull();
});

describe("the command that starts it", () => {
  it("passes the drafts the Studio names to the runtime, as they were asked", async () => {
    const resolveProposals = vi.fn(async () => undefined);
    mocks.runtime = { ...mocks.runtime, resolveProposals };
    const { result } = renderHook(() => useAutopilotActions("book-1"));
    let done = false;
    await act(async () => { done = await result.current.commands.resolveProposals({ by: "director", adoptMode: "review", candidateIds: ["cand-aaaaaaaaaaaa", "cand-bbbbbbbbbbbb"] }); });
    expect(done).toBe(true);
    expect(resolveProposals).toHaveBeenCalledWith("book-1", { by: "director", adoptMode: "review", candidateIds: ["cand-aaaaaaaaaaaa", "cand-bbbbbbbbbbbb"] }, {});
  });
});

describe("what a finished job really did to the book", () => {
  const withPublication = (publication: { published: boolean; error?: string } | undefined, host: "server" | "browser" = "server") => {
    const base = ended("done", { host, rows: undefined, counts: undefined });
    return { ...base, result: { ...base.result!, drafts: [{ id: "cand-1", target: "chapter 1", outcome: "used" as const, detail: "x" }, { id: "cand-3", target: "chapter 3", outcome: "kept" as const, detail: "x" }], ...(publication ? { publication } : {}) } };
  };
  const delivered = (job: ResolveProposalsStatus, delivery: Omit<ResolutionDelivery, "job">) => act(() => useProposalsResolution.getState().setDelivery("book-1", { job: identityOf(job), ...delivery }));

  it("computes, per place, what is in the book the author sees: never «applied» for work that is on the server only", () => {
    const job = withPublication({ published: false, error: "conflict" });
    expect(resolutionTruth(job, undefined)).toMatchObject({ where: "server", applied: 2, here: "no", github: "failed", action: "sync" });
    expect(resolutionTruth(job, { job: identityOf(job), phase: "syncing" })).toMatchObject({ here: "syncing", action: null });
    expect(resolutionTruth(job, { job: identityOf(job), phase: "here" })).toMatchObject({ here: "yes", action: null });
    expect(resolutionTruth(job, { job: identityOf(job), phase: "behind", cause: "github-conflict", files: 5 })).toMatchObject({ here: "no", action: "conflict", conflictFiles: 5 });
    expect(resolutionTruth(job, { job: "another job", phase: "here" })).toMatchObject({ here: "no" });
    expect(resolutionTruth(withPublication(undefined, "browser"), undefined)).toMatchObject({ where: "browser", here: "yes", github: "unknown", action: null });
  });

  it("says the choices are applied on the server and not in this browser yet, why, that nothing is lost, and the way out (sync again)", async () => {
    const job = withPublication({ published: false, error: "push rejected" });
    act(() => useProposalsResolution.getState().set("book-1", job));
    delivered(job, { phase: "behind", cause: "failed", message: "The server is offline." });
    show(undefined);
    const region = summary();
    expect(region.querySelector("[data-resolution-applied]")).toHaveTextContent(t("autopilot.resolve.truth.appliedBehind", { count: 2 }));
    expect(region.querySelector("[data-resolution-applied]")).not.toHaveTextContent(t("autopilot.resolve.truth.appliedHere", { count: 2 }));
    expect(region).toHaveTextContent(t("autopilot.resolve.truth.safe"));
    expect(region).toHaveTextContent(t("autopilot.resolve.truth.failedWhy", { message: "The server is offline." }));
    expect(region.querySelector("[data-resolution-github]")).toHaveTextContent(t("autopilot.resolve.truth.github.failedServer", { error: "push rejected" }));
    fireEvent.click(within(region).getByRole("button", { name: t("autopilot.resolve.truth.retry") }));
    await waitFor(() => expect(mocks.runtime.deliverResolution).toHaveBeenCalledWith("book-1"));
    expect(accessibilityProblems(region)).toEqual([]);
  });

  it("says «syncing the Director's choices to this browser» while they come, and «in the book you see» once they are here", () => {
    const job = withPublication({ published: true });
    act(() => useProposalsResolution.getState().set("book-1", job));
    delivered(job, { phase: "syncing" });
    show(undefined);
    expect(summary().querySelector("[data-resolution-applied]")).toHaveTextContent(t("autopilot.resolve.truth.appliedSyncing", { count: 2 }));
    delivered(job, { phase: "here" });
    expect(summary().querySelector("[data-resolution-applied]")).toHaveTextContent(t("autopilot.resolve.truth.appliedHere", { count: 2 }));
    expect(summary().querySelector("[data-resolution-github]")).toHaveTextContent(t("autopilot.resolve.truth.github.published"));
    expect(summary().querySelector("[data-resolution-outcomes]")).toHaveTextContent(t("autopilot.resolve.job.outcomes", { used: 1, kept: 1, merged: 0, left: 0 }));
  });

  it("says where the book went after the job when it was asked to go back, or why it stayed", () => {
    const job = withPublication({ published: true });
    act(() => useProposalsResolution.getState().set("book-1", job));
    delivered(job, { phase: "here", returned: { to: "browser", ok: true } });
    show(undefined);
    expect(summary().querySelector("[data-resolution-returned='ok']")).toHaveTextContent(t("autopilot.resolve.truth.returned.ok", { host: t("directorHost.host.browser") }));
    cleanup();
    delivered(job, { phase: "here", returned: { to: "browser", ok: false, message: "GitHub is down" } });
    show(undefined);
    expect(summary().querySelector("[data-resolution-returned='failed']")).toHaveTextContent(t("autopilot.resolve.truth.returned.failed", { host: t("directorHost.host.server"), message: "GitHub is down" }));
  });
});
