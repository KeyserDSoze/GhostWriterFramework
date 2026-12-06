import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ServerBookSummary } from "narrarium-engine";

const mocks = vi.hoisted(() => ({ runtime: null as unknown as Record<string, unknown> }));
vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: async () => mocks.runtime }));
vi.mock("@/components/ui/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }), toast: vi.fn() }));
vi.mock("@/drive/useSettings", () => ({ saveSettingsNow: vi.fn(async () => true) }));

import i18n from "@/i18n";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { bookStatus } from "@/autopilot/bookStatus";
import { identityOf, useProposalsResolution } from "@/autopilot/proposalsResolution";
import { useAutopilotStore } from "@/autopilot/store";
import { BookStatusLine } from "@/components/autopilot/BookStatusLine";
import { LOCAL_BOOK, seedBar } from "./helpers/quickCommands";
import { accessibilityProblems } from "./helpers/a11y";

// The one status of a book: where it lives, what works on it, what waits to sync and where, what needs the author.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const base = { host: "server" as const, running: false, operation: null, handover: null, server: null, sync: null, job: undefined, delivery: undefined };
const summary = (lastSync: ServerBookSummary["lastSync"]): ServerBookSummary => ({ bookId: "book-1", title: "x", storage: { kind: "github", owner: "o", repo: "r", branch: "main" }, hasGithubToken: true, ready: true, revision: "r", autopilot: null, running: false, lastSync } as ServerBookSummary);

describe("the model", () => {
  it("is quiet when nothing happens, and says where the book lives", () => {
    expect(bookStatus({ ...base, host: "browser" })).toEqual({ lives: "browser", works: "idle", waiting: [], needs: null });
  });

  it("makes a conflict between GitHub and the server the author's, not a waiting item; another failure of the server's publication waits", () => {
    expect(bookStatus({ ...base, server: summary({ at: "t", ok: false, message: "m", conflicts: 5 }) }).needs).toEqual({ kind: "github-conflict", files: 5 });
    expect(bookStatus({ ...base, server: summary({ at: "t", ok: false, message: "GitHub is down" }) })).toMatchObject({ needs: null, waiting: [{ kind: "server-to-github", state: "failed", detail: "GitHub is down" }] });
  });

  it("says what works: the Director while its job goes on, a move while the book moves", () => {
    const job = { state: "running" as const, startedAt: "t0" };
    expect(bookStatus({ ...base, job }).works).toBe("director");
    expect(bookStatus({ ...base, operation: { kind: "moveToBrowser", since: "t" } }).works).toBe("moving");
    expect(bookStatus({ ...base, running: true }).works).toBe("autopilot");
  });

  it("follows the choices of a job on the server on their way to this browser, and needs the author when they did not come", () => {
    const job = { state: "done" as const, host: "server" as const, startedAt: "t0", result: { drafts: [{ id: "a", target: "chapter 1", outcome: "used" as const, detail: "x" }], superseded: [], problems: [], usage: { calls: 1 } } };
    expect(bookStatus({ ...base, job, delivery: { job: identityOf(job), phase: "syncing" } }).waiting).toEqual([{ kind: "server-to-browser", state: "syncing" }]);
    expect(bookStatus({ ...base, job, delivery: { job: identityOf(job), phase: "behind", cause: "failed", message: "offline" } }).needs).toEqual({ kind: "not-in-browser", applied: 1 });
    expect(bookStatus({ ...base, job, delivery: { job: identityOf(job), phase: "behind", cause: "github-conflict", files: 4 } }).needs).toEqual({ kind: "github-conflict", files: 4 });
    expect(bookStatus({ ...base, job, delivery: { job: "another", phase: "behind", cause: "failed" } }).needs).toBeNull();
  });
});

describe("the line", () => {
  beforeAll(async () => { await loadAutopilotTranslations(); });
  beforeEach(async () => {
    await i18n.changeLanguage("en");
    mocks.runtime = { deliverResolution: vi.fn(async () => undefined), problemOf: vi.fn(), githubConflicts: vi.fn(), refresh: vi.fn(async () => null) };
    useProposalsResolution.setState({ jobs: {}, deliveries: {} });
  });
  afterEach(() => cleanup());

  it("says in one place where the book lives, what works and what waits, with no alarm when all is well", () => {
    seedBar({ book: { ...LOCAL_BOOK, autopilotHost: "server" }, server: "online" });
    render(<BookStatusLine bookId="book-1" />);
    const line = document.querySelector<HTMLElement>("[data-book-status]")!;
    expect(line).toHaveAccessibleName(t("bookStatus.label"));
    expect(line).toHaveTextContent(t("bookStatus.lives.server"));
    expect(line).toHaveTextContent(`${t("bookStatus.works.label")}${t("bookStatus.works.idle")}`);
    expect(line).toHaveTextContent(`${t("bookStatus.waiting.label")}${t("bookStatus.waiting.none")}`);
    expect(line.querySelector("[data-book-status-needs]")).toBeNull();
    expect(accessibilityProblems(line)).toEqual([]);
  });

  it("says what needs the author with the action next to it: the choices that are not in this browser are synced again from here", async () => {
    seedBar({ book: { ...LOCAL_BOOK, autopilotHost: "server" }, server: "online" });
    const job = { state: "done" as const, host: "server" as const, startedAt: "t0", result: { drafts: [{ id: "a", target: "chapter 1", outcome: "used" as const, detail: "x" }], superseded: [], problems: [], usage: { calls: 1 } } };
    act(() => {
      useProposalsResolution.getState().set("book-1", job);
      useProposalsResolution.getState().setDelivery("book-1", { job: identityOf(job), phase: "behind", cause: "failed", message: "offline" });
    });
    render(<BookStatusLine bookId="book-1" />);
    const needs = document.querySelector<HTMLElement>("[data-book-status-needs='not-in-browser']")!;
    expect(needs).toHaveTextContent(t("bookStatus.needs.notInBrowser"));
    fireEvent.click(within(needs).getByRole("button", { name: t("bookStatus.sync") }));
    await vi.waitFor(() => expect((mocks.runtime.deliverResolution as ReturnType<typeof vi.fn>)).toHaveBeenCalledWith("book-1"));
    expect(useAutopilotStore.getState().views["book-1"]).toBeDefined();
  });
});
