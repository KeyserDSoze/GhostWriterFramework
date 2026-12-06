import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { GithubConflictsResponse } from "narrarium-engine";

const mocks = vi.hoisted(() => ({ runtime: null as unknown as Record<string, ReturnType<typeof vi.fn> | ((error: unknown) => unknown)>, toast: vi.fn() }));

vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: async () => mocks.runtime }));
vi.mock("@/components/ui/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }), toast: mocks.toast }));
vi.mock("@/drive/useSettings", () => ({ saveSettingsNow: vi.fn(async () => true) }));

import i18n from "@/i18n";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { DirectorHostChoice } from "@/components/autopilot/DirectorHostChoice";
import { useDirectorStart } from "@/autopilot/useDirectorStart";
import { useProposalsResolution } from "@/autopilot/proposalsResolution";
import { LOCAL_BOOK, seedBar } from "./helpers/quickCommands";
import { accessibilityProblems } from "./helpers/a11y";

// Where the Director works is chosen where the job is started: the book moves there first (with the checks, the sync and the conflict resolution of the Autopilot's own move), then the job starts.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const REQUEST = { by: "director" as const, adoptMode: "preapproved" as const, candidateIds: ["cand-aaaaaaaaaaaa"] };
const listing = (total: number): GithubConflictsResponse => ({ conflicts: Array.from({ length: total }, (_, index) => ({ path: `outline/chapters/00${index + 1}.md`, server: "modified" as const, github: "modified" as const, serverBytes: 400, githubBytes: 420, resolvable: true })), total, offset: 0, limit: 50, fingerprint: "f".repeat(32), ahead: 1, behind: 1, branch: "main", head: "a", githubHead: "b" });

let started: boolean | null;
let log: string[];

function Harness({ book = LOCAL_BOOK }: { book?: typeof LOCAL_BOOK }) {
  const where = useDirectorStart(book.id, book);
  return (
    <MemoryRouter>
      <DirectorHostChoice bookId={book.id} where={where} />
      <button type="button" onClick={() => void where.start(REQUEST).then((result) => { started = result; })}>Go</button>
    </MemoryRouter>
  );
}

beforeAll(async () => {
  await loadAutopilotTranslations();
});

beforeEach(async () => {
  await i18n.changeLanguage("en");
  started = null;
  log = [];
  mocks.toast.mockReset();
  mocks.runtime = {
    moveBookForJob: vi.fn(async (_id: string, to: string, options?: { consent?: unknown }) => { log.push(`move:${to}:${JSON.stringify(options?.consent ?? {})}`); }),
    resolveProposals: vi.fn(async (_id: string, _request: unknown, options?: { returnTo?: string }) => { log.push(`start:${options?.returnTo ?? "-"}`); }),
    githubConflicts: vi.fn(async () => listing(3)),
    resolveGithubConflicts: vi.fn(async () => ({ counts: { total: 3, server: 0, github: 3, ignored: 0, unresolvable: 0 }, pushed: true })),
    describeError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
    problemOf: (error: unknown) => (error instanceof Error && error.name === "Conflict" ? { kind: "github-conflict", files: 3 } : error instanceof Error && error.name === "Consent" ? { kind: "consent", missing: "ai" } : { kind: "other", message: String(error) }),
  } as never;
  useProposalsResolution.setState({ jobs: {}, deliveries: {} });
});

afterEach(() => cleanup());

describe("where the Director works, chosen where it is started", () => {
  it("follows where the book is, offers the other side, and says that choosing it moves the book first, with the offer to move it back", () => {
    seedBar({ server: "online" });
    render(<Harness />);
    expect(screen.getByRole("radio", { name: t("directorHost.browser.name") })).toBeChecked();
    expect(screen.getByRole("radio", { name: t("directorHost.server.name") })).toBeEnabled();
    expect(document.querySelector("[data-director-host-moves]")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: t("directorHost.server.name") }));
    expect(document.querySelector("[data-director-host-moves='server']")).toHaveTextContent(t("directorHost.moves.server"));
    expect(screen.getByRole("checkbox", { name: t("directorHost.back.browser") })).toBeChecked();
    expect(accessibilityProblems(document.body)).toEqual([]);
  });

  it("disables the server with the reason and the way to the settings when none is configured", () => {
    seedBar({ server: "none" });
    render(<Harness />);
    expect(screen.getByRole("radio", { name: t("directorHost.server.name") })).toBeDisabled();
    const why = document.querySelector("[data-director-host-why='no-server']")!;
    expect(why).toHaveTextContent(t("directorHost.why.no-server"));
    expect(within(why as HTMLElement).getByRole("link", { name: t("directorHost.settings") })).toHaveAttribute("href", "/app/settings/server");
  });

  it("starts in this browser without moving anything when the book is here and the author leaves the choice", async () => {
    seedBar({ server: "online" });
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    await waitFor(() => expect(started).toBe(true));
    expect(log).toEqual(["start:-"]);
  });

  it("moves the book to the server first and then starts the job, and puts it back when the job is over: browser → server", async () => {
    seedBar({ server: "online" });
    render(<Harness />);
    fireEvent.click(screen.getByRole("radio", { name: t("directorHost.server.name") }));
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    await waitFor(() => expect(started).toBe(true));
    expect(log).toEqual(["move:server:{\"sendAiConfiguration\":false,\"sendGitHubToken\":false}", "start:browser"]);
  });

  it("goes the other way too, from the server to this browser, and does not offer to put the book back when the author does not want it", async () => {
    seedBar({ server: "online", book: { ...LOCAL_BOOK, autopilotHost: "server" } });
    render(<Harness book={{ ...LOCAL_BOOK, autopilotHost: "server" }} />);
    expect(screen.getByRole("radio", { name: t("directorHost.server.name") })).toBeChecked();
    fireEvent.click(screen.getByRole("radio", { name: t("directorHost.browser.name") }));
    fireEvent.click(screen.getByRole("checkbox", { name: t("directorHost.back.server") }));
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    await waitFor(() => expect(started).toBe(true));
    expect(log).toEqual(["move:browser:{\"sendAiConfiguration\":false,\"sendGitHubToken\":false}", "start:-"]);
  });

  it("settles the conflicts with GitHub right where the move stopped, and goes on by itself: the move and the job are tried again, once", async () => {
    seedBar({ server: "online" });
    const refusal = Object.assign(new Error("conflict"), { name: "Conflict" });
    (mocks.runtime.moveBookForJob as ReturnType<typeof vi.fn>).mockRejectedValueOnce(refusal);
    render(<Harness />);
    fireEvent.click(screen.getByRole("radio", { name: t("directorHost.server.name") }));
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    const inline = await waitFor(() => { const found = document.querySelector<HTMLElement>("[data-conflicts-inline='list']"); expect(found).not.toBeNull(); return found!; });
    expect(inline).toHaveTextContent(t("githubConflicts.inline.explain", { count: 3 }));
    expect(inline).toHaveTextContent(t("githubConflicts.inline.then", { next: t("directorHost.thenStart") }));
    expect(started).toBe(false);
    expect(log).toEqual([]);
    expect(accessibilityProblems(inline)).toEqual([]);

    fireEvent.click(within(inline).getByRole("button", { name: new RegExp(t("githubConflicts.inline.github")) }));
    await waitFor(() => expect(log).toHaveLength(2));
    expect(mocks.runtime.resolveGithubConflicts).toHaveBeenCalledWith("book-1", { fingerprint: "f".repeat(32), default: "github" });
    expect(log).toEqual(["move:server:{\"sendAiConfiguration\":false,\"sendGitHubToken\":false}", "start:browser"]);
    expect(document.querySelector("[data-conflicts-inline]")).toBeNull();
  });

  it("asks for what the server lacks (the AI configuration) next to the choice, never sends it by itself, and sends it when the author agrees", async () => {
    seedBar({ server: "online" });
    (mocks.runtime.moveBookForJob as ReturnType<typeof vi.fn>).mockRejectedValueOnce(Object.assign(new Error("ai"), { name: "Consent" }));
    render(<Harness />);
    fireEvent.click(screen.getByRole("radio", { name: t("directorHost.server.name") }));
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    const alert = await waitFor(() => { const found = document.querySelector<HTMLElement>("[data-director-host-problem='consent']"); expect(found).not.toBeNull(); return found!; });
    expect(alert).toHaveTextContent(t("directorHost.consent.ai"));
    expect(within(alert).getByRole("checkbox", { name: t("directorHost.consent.aiBox") })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    await waitFor(() => expect(started).toBe(true));
    expect(log).toEqual(["move:server:{\"sendAiConfiguration\":true,\"sendGitHubToken\":false}", "start:browser"]);
    expect(mocks.runtime.moveBookForJob).toHaveBeenNthCalledWith(1, "book-1", "server", expect.objectContaining({ consent: { sendAiConfiguration: false, sendGitHubToken: false } }));
    await act(async () => undefined);
  });
});
