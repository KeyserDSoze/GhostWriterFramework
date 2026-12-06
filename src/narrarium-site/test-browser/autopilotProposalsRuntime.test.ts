import { cleanup } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "narrarium-engine/testing";
import { chooseSynopsisDraft, parseMarkdown, requestSynopsisEntry, serializeOutlineBook, serializeOutlineChapter, type AiPort, type AiRequest, type AiResponse } from "narrarium-engine";

const mocks = vi.hoisted(() => ({ server: null as unknown as { verified: () => unknown }, local: null as unknown, ai: null as unknown }));

vi.mock("@/autopilot/serverIdentity", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/autopilot/serverIdentity")>()),
  verifiedServer: async () => mocks.server.verified(),
}));
vi.mock("@/autopilot/browserStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/autopilot/browserStore")>()),
  createBrowserBookStore: () => mocks.local,
}));
vi.mock("@/autopilot/browserAi", () => ({ createBrowserAi: () => mocks.ai }));

import i18n from "@/i18n";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { AutopilotOperationBusyError } from "@/autopilot/operations";
import { ProposalsResolveError, resolutionStatusFromEvent, useProposalsResolution } from "@/autopilot/proposalsResolution";
import { BrowserAutopilotRuntime } from "@/autopilot/runtime";
import { emptyView, useAutopilotStore } from "@/autopilot/store";
import { useAuthStore } from "@/store/authStore";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";
import { FakeBookServer, PIN } from "./helpers/fakeBookServer";
import { FakeLockRegistry, installNavigatorLocks } from "./helpers/fakeWebLocks";
import { dropSyncBaseDatabase } from "./helpers/rawSyncBase";

useAuthStore.setState({ user: { provider: "google", providerAccountId: "sub-writer", name: "Writer", email: "writer@example.com", picture: "" } });

// «Resolve the proposals» in the runtime: the Director (or the Director and the Brainstormer) decide the drafts of the Synopsis that wait. A book this browser hosts is
// resolved by the engine's own session over the working copy; a book the personal server hosts is resolved by the server, which the runtime follows until it is over.

const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", activeBranch: "main", addedAt: "2026-11-21T00:00:00.000Z" };
const SERVER_BOOK: BookEntry = { ...BOOK, autopilotHost: "server" };
const CONNECTION = { url: "http://127.0.0.1:24242", token: "nrs_token", fingerprint: PIN };
const NOW = new Date("2026-12-03T10:00:00.000Z");

let runtime: BrowserAutopilotRuntime;
let server: FakeBookServer;
let local: MemoryBookStore;
let calls: string[];
/** A call of the Director can be held (after `skip` that go through), so that a test sees the job in the middle of its work. */
let gate: { hold: Promise<void> | null; skip: number; reached: Promise<void>; reach: () => void };

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const job = () => useProposalsResolution.getState().jobs[BOOK.id];
const operation = () => useAutopilotStore.getState().views[BOOK.id]?.operation ?? null;

/** The Director's blind choice: `pick(user)` says which of the two versions it prefers. */
function directorAi(pick: (user: string) => "draft" | "current" | "needs_author"): AiPort {
  const inner = createFakeAutopilotAi({ answer: () => undefined });
  return {
    async complete(request: AiRequest): Promise<AiResponse> {
      calls.push(request.json?.name ?? request.label ?? "?");
      const held = gate.hold;
      if (held && gate.skip-- <= 0) {
        gate.reach();
        await new Promise<void>((resolve, reject) => {
          void held.then(resolve);
          const abandon = () => reject(request.signal?.reason instanceof Error ? request.signal.reason : new DOMException("Aborted", "AbortError"));
          if (request.signal?.aborted) abandon();
          else request.signal?.addEventListener("abort", abandon, { once: true });
        });
      }
      request.signal?.throwIfAborted();
      if (request.json?.name !== "director_version_choice") return inner.complete(request);
      const draftLabel = /VERSION A:[\s\S]*?DRAFT-MARK[\s\S]*?VERSION B:/.test(request.user) ? "A" : "B";
      const verdict = pick(request.user);
      const choice = verdict === "needs_author" ? "needs_author" : verdict === "draft" ? draftLabel : draftLabel === "A" ? "B" : "A";
      return { text: "", json: { choice, rationale: `Because ${verdict}.`, strengths: { A: [], B: [] }, weaknesses: { A: [], B: [] }, risks: [], evidence: [], decision_applicable: true }, usage: { inputTokens: 10, outputTokens: 5, cachedInputTokens: 0 }, usageKnown: true, cost: 0.001, costKnown: true, currency: "USD" } as unknown as AiResponse;
    },
  };
}

function hold(skip = 0): () => void {
  let release: () => void = () => undefined;
  gate.hold = new Promise<void>((resolve) => { release = resolve; });
  gate.skip = skip;
  gate.reached = new Promise<void>((resolve) => { gate.reach = resolve; });
  return () => { gate.hold = null; release(); };
}

function outlineBook(): MemoryBookStore {
  return new MemoryBookStore({
    ...seedBookFiles(),
    "outline/book.md": serializeOutlineBook({ title: "Glass", body: "A harbour built on glass." }),
    "outline/chapters/001.md": serializeOutlineChapter({ number: 1, title: "The tide", body: "The tide comes in." }),
    "outline/chapters/002.md": serializeOutlineChapter({ number: 2, title: "The pier", body: "Mira waits on the pier." }),
    "outline/chapters/003.md": serializeOutlineChapter({ number: 3, title: "The storm", body: "The storm breaks the wall." }),
  });
}

/** A draft of the Synopsis waits for a choice, as the Studio's «Propose» leaves it. */
async function propose(store: MemoryBookStore, number: number, text: string, at = NOW): Promise<string> {
  const ai = createFakeAutopilotAi({ answer: (request) => (request.json?.name === "synopsis_entry" ? { title: "Again", text, rationale: "As asked." } : undefined) });
  const result = await requestSynopsisEntry({ store, ai: (request) => ai.complete(request), now: () => at }, { target: { kind: "entry", number }, prompt: "Make it sharper." });
  return result.candidate.id;
}

const statusOf = (store: MemoryBookStore, id: string) => /^status: ([a-z_]+)$/m.exec(store.files.get(`editorial/candidates/synopsis/${id}.md`) ?? "")?.[1];

const bodyOf = (store: MemoryBookStore, number: number) => parseMarkdown(store.files.get(`outline/chapters/00${number}.md`) ?? "").body;
const appliedDrafts = (store: MemoryBookStore) => [...store.files].filter(([path, text]) => path.startsWith("editorial/candidates/synopsis/") && /^status: applied$/m.test(text)).length;

function useBook(book: BookEntry) {
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [book], aiIntegrations: [{ id: "ai-1" } as never], defaultGitHubToken: "ghp_token", personalServer: CONNECTION } });
}

beforeAll(async () => {
  await loadAutopilotTranslations();
  await i18n.changeLanguage("en");
});

beforeEach(async () => {
  await dropSyncBaseDatabase();
  localStorage.clear();
  calls = [];
  gate = { hold: null, skip: 0, reached: Promise.resolve(), reach: () => undefined };
  server = new FakeBookServer();
  local = outlineBook();
  mocks.server = server;
  mocks.local = local;
  mocks.ai = directorAi(() => "draft");
  const locks = new FakeLockRegistry().forTab("this-tab") as never;
  installNavigatorLocks(locks);
  runtime = new BrowserAutopilotRuntime({ locks: () => locks, channel: () => null, resolutionPollMs: 20 });
  useBook(BOOK);
  useProposalsResolution.setState({ jobs: {} });
  useAutopilotStore.setState({ views: { [BOOK.id]: emptyView(BOOK.id) }, summaries: {}, live: {}, feed: [], server: { status: "online", info: null, message: null, books: [], updates: null, connection: CONNECTION } });
});

afterEach(async () => {
  cleanup();
  await vi.waitFor(() => expect(operation()).toBeNull(), { timeout: 5000 }).catch(() => undefined);
  delete (navigator as { locks?: unknown }).locks;
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  useProposalsResolution.setState({ jobs: {} });
  useAutopilotStore.setState({ views: {}, summaries: {}, live: {}, feed: [], server: { status: "disabled", info: null, message: null, books: [], updates: null, connection: null } });
});

describe("a book this browser hosts", () => {
  it("resolves the drafts of the Synopsis with the Director: it goes on in the background, says which draft it is on, and ends with what happened to each", async () => {
    const first = await propose(local, 1, "DRAFT-MARK The tide turns on the first night.");
    const second = await propose(local, 3, "DRAFT-MARK The storm spares the wall.");
    mocks.ai = directorAi((user) => (user.includes("The tide turns") ? "draft" : "current"));
    const release = hold();

    // It answers once the work is under way: the progress is read from the job, which is not waited for.
    await runtime.resolveProposals(BOOK.id, { by: "director", adoptMode: "preapproved" });
    expect(job()).toMatchObject({ state: "running", by: "director", adoptMode: "preapproved" });
    await gate.reached;
    expect(job()?.progress).toEqual({ index: 1, total: 2 });
    // The book is held for as long as it goes on: nothing else is started on it meanwhile.
    expect(operation()?.kind).toBe("resolveProposals");
    release();

    await vi.waitFor(() => expect(job()?.state).toBe("done"), { timeout: 15_000 });
    const result = job()?.result;
    expect(Object.fromEntries((result?.drafts ?? []).map((draft) => [draft.id, draft.outcome]))).toEqual({ [first]: "used", [second]: "kept" });
    expect(result?.drafts.every((draft) => /^Because (draft|current)\.$/.test(draft.rationale ?? ""))).toBe(true);
    expect(result?.usage.calls).toBe(2);
    expect(bodyOf(local, 1)).toMatch(/The tide turns/);
    expect(bodyOf(local, 3)).toMatch(/The storm breaks the wall/);
    expect(calls.filter((name) => name === "director_version_choice")).toHaveLength(2);
    await vi.waitFor(() => expect(operation()).toBeNull());
  });

  it("with the Brainstormer too: by the Director alone a draft it cannot choose is left, and with the Brainstormer the two make a version from both", async () => {
    const id = await propose(local, 1, "DRAFT-MARK The tide turns.");
    mocks.ai = directorAi(() => "needs_author");
    await runtime.resolveProposals(BOOK.id, { by: "director" });
    await vi.waitFor(() => expect(job()?.state).toBe("done"), { timeout: 15_000 });
    expect(job()?.result?.drafts).toMatchObject([{ id, outcome: "left" }]);
    expect(calls).toEqual(["director_version_choice"]);

    calls = [];
    await runtime.resolveProposals(BOOK.id, { by: "director-brainstormer", adoptMode: "preapproved" });
    await vi.waitFor(() => expect(job()?.by).toBe("director-brainstormer"));
    await vi.waitFor(() => expect(job()?.state).toBe("done"), { timeout: 15_000 });
    expect(["merged", "left"]).toContain(job()?.result?.drafts[0].outcome);
    expect(calls.length, "the Director and the Brainstormer were asked more than the choice").toBeGreaterThan(1);
  });

  it("with «for all the next ones» the autopilot's policy for what exists becomes «the Director decides», and the view of the book is read again", async () => {
    await propose(local, 1, "DRAFT-MARK The tide turns.");
    const refresh = vi.spyOn(runtime, "refresh");
    await runtime.resolveProposals(BOOK.id, { by: "director", rest: true });
    await vi.waitFor(() => expect(job()?.state).toBe("done"), { timeout: 15_000 });
    expect(job()?.rest).toBe(true);
    expect(job()?.result?.rest).toEqual({ runs: 0 });
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledWith(BOOK.id));
    await vi.waitFor(() => expect(useAutopilotStore.getState().views[BOOK.id]?.snapshot?.state?.options.existing).toMatchObject({ synopsis: "delegate", prose: "delegate", script: "delegate" }));
  });

  it("is stopped by Cancel: what was decided stays decided, and the job says it was cancelled", async () => {
    await propose(local, 1, "DRAFT-MARK The tide turns.");
    await propose(local, 3, "DRAFT-MARK The storm spares the wall.");
    // The first draft is decided; the Director is on the second when the author cancels.
    const release = hold(1);
    await runtime.resolveProposals(BOOK.id, { by: "director", adoptMode: "preapproved" });
    await gate.reached;
    expect(job()?.progress?.index).toBe(2);
    await runtime.cancelProposalsResolution(BOOK.id);
    // The call of the Director that is in flight ends first (the engine looks at the stop when the reply arrives): its reply is not acted on.
    expect(job()?.state).toBe("running");
    release();
    await vi.waitFor(() => expect(job()?.state).toBe("cancelled"), { timeout: 15_000 });
    expect(appliedDrafts(local), "what was decided stays decided, and the draft in hand is not applied").toBe(1);
    await vi.waitFor(() => expect(operation()).toBeNull());
  });

  it("is refused while the autopilot of the book runs here, in the words of the autopilot", async () => {
    await propose(local, 1, "DRAFT-MARK The tide turns.");
    const session = (runtime as unknown as { localSession: (book: BookEntry, branch: string) => object }).localSession(BOOK, "main");
    Object.defineProperty(session, "running", { get: () => true });
    const error = await runtime.resolveProposals(BOOK.id, { by: "director" }).catch((cause: unknown) => cause);
    expect((error as Error).name).toBe("AutopilotBusyError");
    expect(runtime.describeError(error)).toBe(t("autopilot.errors.busy", { label: (error as { runnerLabel: string }).runnerLabel }));
    expect(job()).toBeUndefined();
    expect(calls).toEqual([]);
  });

  it("is refused while another operation holds the book, and the job that goes on is not disturbed", async () => {
    await propose(local, 1, "DRAFT-MARK The tide turns.");
    const release = hold();
    await runtime.resolveProposals(BOOK.id, { by: "director" });
    await gate.reached;
    const second = await runtime.resolveProposals(BOOK.id, { by: "director" }).catch((error: unknown) => error);
    expect(second).toBeInstanceOf(AutopilotOperationBusyError);
    expect(job()?.state).toBe("running");
    release();
    await vi.waitFor(() => expect(job()?.state).toBe("done"), { timeout: 15_000 });
  });

  it("says that nothing waited when the Synopsis has no draft to choose, and asks the Director nothing", async () => {
    await runtime.resolveProposals(BOOK.id, { by: "director" });
    await vi.waitFor(() => expect(job()?.state).toBe("done"), { timeout: 15_000 });
    expect(job()?.result?.drafts).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("resolves only the drafts named (the Studio's selection): the job says how many were asked, and of two drafts of one chapter only the newest is judged", async () => {
    const older = await propose(local, 1, "DRAFT-MARK The tide turns at dawn.", new Date(NOW.getTime() - 60_000));
    const newer = await propose(local, 1, "DRAFT-MARK The tide turns at night.");
    const other = await propose(local, 3, "DRAFT-MARK The storm spares the wall.");
    const release = hold();
    await runtime.resolveProposals(BOOK.id, { by: "director", adoptMode: "preapproved", candidateIds: [older, newer, older] });
    expect(job()).toMatchObject({ state: "running", host: "browser", requested: 2 });
    await gate.reached;
    // From the first draft on, the job says which older drafts were set aside, and keeps how many were asked.
    expect(job()?.result?.superseded).toEqual([older]);
    expect(job()?.requested).toBe(2);
    expect(job()?.rows?.map((row) => row.id)).toEqual([newer]);
    release();
    await vi.waitFor(() => expect(job()?.state).toBe("done"), { timeout: 15_000 });
    expect(job()?.result?.drafts.map((draft) => [draft.id, draft.outcome])).toEqual([[newer, "used"]]);
    expect(job()?.result?.drafts[0].choice?.choice).toBe("draft");
    expect(statusOf(local, older)).toBe("superseded");
    expect(statusOf(local, other), "a draft not named is not touched").toBe("proposed");
    expect(calls.filter((name) => name === "director_version_choice")).toHaveLength(1);
  });

  it("refuses a selection together with «for all the next ones» before anything starts: it is a policy of the whole book", async () => {
    const id = await propose(local, 1, "DRAFT-MARK The tide turns.");
    const error = await runtime.resolveProposals(BOOK.id, { by: "director", rest: true, candidateIds: [id] }).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(TypeError);
    expect(job()).toBeUndefined();
    expect(calls).toEqual([]);
    expect(operation()).toBeNull();
  });

  it("says why it failed, in the words of the app, when the work itself fails", async () => {
    await propose(local, 1, "DRAFT-MARK The tide turns.");
    const reading = vi.spyOn(local, "list").mockRejectedValue(new Error("The working copy is unreadable."));
    await runtime.resolveProposals(BOOK.id, { by: "director" });
    await vi.waitFor(() => expect(job()?.state).toBe("failed"), { timeout: 15_000 });
    expect(job()?.error).toMatch(/unreadable/);
    reading.mockRestore();
  });
});

describe("a book the personal server hosts", () => {
  beforeEach(() => {
    useBook(SERVER_BOOK);
  });

  it("asks the server, follows its job until it is done, and reads the book again", async () => {
    const refresh = vi.spyOn(runtime, "refresh");
    await runtime.resolveProposals(BOOK.id, { by: "director-brainstormer", adoptMode: "preapproved", rest: true });
    expect(server.resolveRequests).toEqual([{ by: "director-brainstormer", adoptMode: "preapproved", rest: true }]);
    expect(job()).toMatchObject({ state: "running", by: "director-brainstormer", adoptMode: "preapproved", rest: true });
    expect(operation()?.kind).toBe("resolveProposals");

    server.resolveProgress(2, 3);
    await vi.waitFor(() => expect(job()?.progress).toEqual({ index: 2, total: 3 }));
    server.resolveDone({ drafts: [{ id: "cand-1", target: "chapter 1", outcome: "used", detail: "The Director chose the draft and it is now the entry.", rationale: "It is sharper." }], superseded: [], problems: [], usage: { calls: 1, cost: 0.002 }, rest: { runs: 2 } });
    await vi.waitFor(() => expect(job()?.state).toBe("done"));
    expect(job()?.result?.rest).toEqual({ runs: 2 });
    await vi.waitFor(() => expect(refresh).toHaveBeenCalled());
    // It stopped asking once it was over.
    const asked = server.count("resolveProposalsStatus");
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(server.count("resolveProposalsStatus")).toBe(asked);
    await vi.waitFor(() => expect(operation()).toBeNull());
  });

  it("shows the job that the server is at already, instead of refusing, when the server says it is busy with the proposals", async () => {
    server.resolveJob = { state: "running", by: "director", startedAt: "2026-12-03T09:00:00.000Z", progress: { index: 1, total: 3 } };
    await runtime.resolveProposals(BOOK.id, { by: "director-brainstormer" });
    expect(server.resolveRequests, "no second job was asked for").toEqual([]);
    expect(job()).toMatchObject({ state: "running", by: "director", progress: { index: 1, total: 3 } });
    server.resolveDone({ drafts: [], superseded: [], problems: [], usage: { calls: 0 } });
    await vi.waitFor(() => expect(job()?.state).toBe("done"));
  });

  it("sends the explicit review mode, without «for all the next ones» unless it is chosen", async () => {
    await runtime.resolveProposals(BOOK.id, { by: "director" });
    expect(server.resolveRequests).toEqual([{ by: "director", adoptMode: "review" }]);
  });

  it("sends the drafts named, each once, to the server", async () => {
    await runtime.resolveProposals(BOOK.id, { by: "director", adoptMode: "preapproved", candidateIds: ["cand-aaaaaaaaaaaa", "cand-bbbbbbbbbbbb", "cand-aaaaaaaaaaaa"] });
    expect(server.resolveRequests).toEqual([{ by: "director", adoptMode: "preapproved", candidateIds: ["cand-aaaaaaaaaaaa", "cand-bbbbbbbbbbbb"] }]);
    expect(job()?.state).toBe("running");
  });

  it("never sends anything to a server older than this release (it would compare every draft of a chapter, and does not know a selection): it asks to update it", async () => {
    server.serverVersion = "0.1.60";
    const error = await runtime.resolveProposals(BOOK.id, { by: "director", candidateIds: ["cand-aaaaaaaaaaaa"] }).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(ProposalsResolveError);
    expect((error as ProposalsResolveError).code).toBe("server-old");
    expect(runtime.describeError(error)).toBe(t("autopilot.resolve.errors.serverOld"));
    expect(server.count("resolveProposals")).toBe(0);
    expect(server.resolveRequests).toEqual([]);
    expect(job()).toBeUndefined();
  });

  it("shows the error of a job that failed on the server", async () => {
    await runtime.resolveProposals(BOOK.id, { by: "director" });
    server.resolveFail("The provider is down.");
    await vi.waitFor(() => expect(job()).toMatchObject({ state: "failed", error: "The provider is down." }));
  });

  it("cancels the job of the server and shows it cancelled", async () => {
    await runtime.resolveProposals(BOOK.id, { by: "director" });
    await runtime.cancelProposalsResolution(BOOK.id);
    expect(server.count("cancelResolveProposals")).toBe(1);
    await vi.waitFor(() => expect(job()?.state).toBe("cancelled"));
  });

  it("says in words that the autopilot must be paused first when the server answers 409 busy", async () => {
    server.running = true;
    const error = await runtime.resolveProposals(BOOK.id, { by: "director" }).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(ProposalsResolveError);
    expect((error as ProposalsResolveError).code).toBe("busy");
    expect(runtime.describeError(error)).toBe(t("autopilot.resolve.errors.busy"));
    expect(job()).toBeUndefined();
  });

  it("asks to update the server when it does not know the route (404), in words and not as a status code", async () => {
    server.resolveRouteMissing = true;
    const error = await runtime.resolveProposals(BOOK.id, { by: "director" }).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(ProposalsResolveError);
    expect((error as ProposalsResolveError).code).toBe("server-old");
    expect(runtime.describeError(error)).toBe(t("autopilot.resolve.errors.serverOld"));
    expect(job()).toBeUndefined();
  });

  it("finds the job again when the page is opened while it goes on (the dialog was closed, or the app was left), and follows it to its end", async () => {
    await runtime.resolveProposals(BOOK.id, { by: "director" });
    // A new page: it has no memory of the job, and the server still has it.
    useProposalsResolution.setState({ jobs: {} });
    const other = new BrowserAutopilotRuntime({ locks: () => undefined, channel: () => null, resolutionPollMs: 20 });
    await other.readProposalsResolution(BOOK.id);
    expect(job()).toMatchObject({ state: "running", by: "director" });
    server.resolveProgress(1, 4);
    await vi.waitFor(() => expect(job()?.progress).toEqual({ index: 1, total: 4 }));
    server.resolveDone({ drafts: [], superseded: [], problems: [], usage: { calls: 0, cost: 0 } });
    await vi.waitFor(() => expect(job()?.state).toBe("done"));
  });

  it("shows a result that came while the page was away, and not again once the author closed it", async () => {
    server.resolveJob = { state: "done", by: "director", startedAt: "2026-12-03T10:00:00.000Z", finishedAt: "2026-12-03T10:05:00.000Z", result: { drafts: [], superseded: [], problems: [], usage: { calls: 0 } } };
    await runtime.readProposalsResolution(BOOK.id);
    expect(job()?.state).toBe("done");
    runtime.dismissProposalsResolution(BOOK.id);
    expect(job()).toBeUndefined();
    await runtime.readProposalsResolution(BOOK.id);
    expect(job(), "the same result is not offered again").toBeUndefined();
    // A job that comes after it is another.
    server.resolveJob = { state: "running", by: "director", startedAt: "2026-12-03T11:00:00.000Z" };
    await runtime.readProposalsResolution(BOOK.id);
    expect(job()?.state).toBe("running");
  });

  it("says nothing of a server that has no such route when it only looks: no error, no job", async () => {
    server.resolveRouteMissing = true;
    await expect(runtime.readProposalsResolution(BOOK.id)).resolves.toBeUndefined();
    expect(job()).toBeUndefined();
  });
});

describe("a job on the personal server, and what the author sees of it", () => {
  beforeEach(() => {
    useBook(SERVER_BOOK);
  });

  const done = (ids: string[], publication?: { published: boolean; error?: string }) => server.resolveDone({
    drafts: ids.map((id) => ({ id, target: "chapter 1", outcome: "used" as const, detail: "x" })), superseded: [], problems: [], usage: { calls: ids.length }, ...(publication ? { publication } : {}),
  });
  const delivery = () => useProposalsResolution.getState().deliveries[BOOK.id];
  /** The Director kept the entry of a draft that only the server's copy has: decided there, not here. */
  const decideOnServer = async () => {
    const id = await propose(server.store, 2, "DRAFT-MARK The pier at dawn.");
    await chooseSynopsisDraft({ store: server.store, now: () => NOW, language: "en" }, { candidateId: id, action: "keep_current", decidedBy: "director", journalBy: "autopilot" });
    return id;
  };

  it("makes the server's copy current before it starts: files that changed on both sides stop it, as a problem the author settles, and nothing is started", async () => {
    local.write("notes.md", "# Notes\n\nWritten in the browser.\n");
    server.store.write("notes.md", "# Notes\n\nWritten on the server.\n");
    const refused = await runtime.resolveProposals(BOOK.id, { by: "director", adoptMode: "preapproved" }).catch((error: unknown) => error);
    expect((refused as Error).name).toBe("AutopilotSyncConflictsError");
    expect(runtime.problemOf(refused)).toEqual({ kind: "file-conflicts", paths: ["notes.md"] });
    expect((refused as Error).message).toBe(t("autopilot.errors.conflictsJob", { count: 1 }));
    expect(server.resolveRequests).toEqual([]);
    expect(job()?.state ?? "idle").not.toBe("running");
  });

  it("brings what the Director decided on the server into this browser's copy when the job ends, waits for it, and checks the copy: «here» only when the drafts are decided here too", async () => {
    await runtime.resolveProposals(BOOK.id, { by: "director", adoptMode: "preapproved" });
    const id = await decideOnServer();
    expect(local.files.has(`editorial/candidates/synopsis/${id}.md`)).toBe(false);
    done([id], { published: true });
    await vi.waitFor(() => expect(delivery()?.phase).toBe("here"), { timeout: 4000 });
    expect(local.files.get(`editorial/candidates/synopsis/${id}.md`)).toMatch(/status: kept_current/);
    expect(delivery()).toMatchObject({ job: job()?.startedAt, phase: "here" });
  });

  it("says the choices are not here when this browser's copy still has the draft waiting (nothing came), and tries again on request: never a silent «applied»", async () => {
    await runtime.resolveProposals(BOOK.id, { by: "director", adoptMode: "preapproved" });
    const id = await propose(local, 2, "DRAFT-MARK Waiting here.");
    done([id], { published: false, error: "The book changed on GitHub" });
    await vi.waitFor(() => expect(delivery()?.phase).toBe("behind"), { timeout: 4000 });
    expect(delivery()).toMatchObject({ cause: "missing", missing: 1 });
    const before = server.count("manifest");
    await runtime.deliverResolution(BOOK.id);
    expect(server.count("manifest")).toBeGreaterThan(before);
    expect(delivery()?.phase).toBe("behind");
  });

  it("says a failure of the sync as a failure, with why, and never as done", async () => {
    await runtime.resolveProposals(BOOK.id, { by: "director", adoptMode: "preapproved" });
    server.failures.manifest = new Error("The server dropped the connection.");
    done(["cand-cccccccccccc"]);
    await vi.waitFor(() => expect(delivery()?.phase).toBe("behind"), { timeout: 4000 });
    expect(delivery()).toMatchObject({ cause: "failed", message: "The server dropped the connection." });
  });

  it("puts a book that moved for the job back where it was when the job is over and its choices are here, and says so", async () => {
    useBook(BOOK);
    await runtime.resolveProposals(BOOK.id, { by: "director", adoptMode: "preapproved" }, { returnTo: "browser" }).catch(() => undefined);
    useBook(SERVER_BOOK);
    await runtime.resolveProposals(BOOK.id, { by: "director", adoptMode: "preapproved" }, { returnTo: "browser" }).catch(() => undefined);
    done([]);
    await vi.waitFor(() => expect(delivery()?.returned).toMatchObject({ to: "browser" }), { timeout: 4000 });
    expect(delivery()?.returned?.ok).toBe(true);
    expect(useSettingsStore.getState().settings.books[0]?.autopilotHost).toBeUndefined();
  });
});

describe("the status of a job, from the events of this browser", () => {
  it("keeps how many drafts were asked, and takes the older drafts set aside from the event, in the shape the server keeps", () => {
    const started = { state: "running" as const, host: "browser" as const, by: "director" as const, requested: 3, startedAt: NOW.toISOString(), active: 0, queued: 0, completed: 0 };
    const event = {
      id: "cand-2", target: "chapter 2", index: 1, total: 2, status: "done" as const, step: "applying" as const, outcome: "used" as const,
      queue: [{ id: "cand-2", target: "chapter 2" }, { id: "cand-4", target: "chapter 4" }],
      result: { drafts: [{ id: "cand-2", target: "chapter 2", outcome: "used" as const, detail: "The Director chose the draft and it is now the entry." }], superseded: ["cand-1"], problems: [], usage: { calls: 1 } },
      usage: { calls: 1 },
    };
    const status = resolutionStatusFromEvent(started, event, "browser");
    expect(status.requested).toBe(3);
    expect(status.result?.superseded).toEqual(["cand-1"]);
    expect(status.rows).toEqual([{ id: "cand-2", target: "chapter 2", state: "done", step: "applying", outcome: "used" }, { id: "cand-4", target: "chapter 4", state: "waiting" }]);
    expect(status).toMatchObject({ host: "browser", progress: { index: 1, total: 2 }, completed: 1, queued: 1, counts: { used: 1 } });
  });
});
